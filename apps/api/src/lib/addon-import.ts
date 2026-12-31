/**
 * Import d'un export de l'addon (lot K1) : blocs FRC (persos), FRB (bilans de raid) et FRL (relevé de la guilde du jeu,
 * lot « Guilde »), appliqués côté serveur. Sert au Ctrl+V du site (choix de la fiche par perso) et à Roster Companion
 * (synchro automatique). L'objectif BiS, les intitulés de spé, l'off-spec et les notes ne sont jamais touchés.
 * En-tête FRC de l'addon 1.6.2 : GUID du perso (gardé sur la fiche, clé de la liste de guilde) et nom complet, qui
 * complète une fiche qui n'a que le prénom (un nom saisi à la main, différent, est gardé et signalé).
 */
import {
  addonKeyOf, gameName, GEAR_SLOTS, IMPORT_PARTS, INVTYPE_2H, isValidCombo, linkFromRanks, parseCharacterExports, parseGuildBlocks, parseRaidLogs,
  PROFESSION_SKILL_LINES, professionsFromExport, sameCharacter, withoutCurrent,
  type CharacterExport, type Game, type ImportPart, type ImportResult, type RaidLogExport,
} from "@forever/game-data";
import { and, asc, eq, inArray, max, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { addonIgnored, characters, gameTalents, groupCharacters, groupMembers, raids, raidSignups, users, type Gear } from "../db/schema";
import { itemsById } from "../routes/gamedata";
import { logInput, saveRaidLog } from "../routes/raidlogs";
import { MAX_CHARACTERS } from "../routes/characters";
import { characterFields, crossCheck } from "./character-schema";
import { audit } from "./audit";
import { mayStoreCounts } from "./consumables";
import { charsChanged } from "./events";
import { membership } from "./groups";
import { importGuildExports } from "./guild-import";
import { HttpError } from "./http";
import { applyPvp } from "./pvp";
import { importKnownRecipes, setWantedPatterns } from "./recipes";
import { signUpSiteUser } from "./signups";
import { applyDuels } from "./tavern";
import { addonText, colon, errorText, type Lang, N, tr, trn } from "./i18n";

type CharacterRow = typeof characters.$inferSelect;
type User = { id: string; displayName: string; addonVersion?: string | null };

export interface ImportOptions {
  game: Game;
  /** Ce qu'on reprend (Ctrl+V : « Choisir quoi importer ») ; tout par défaut. */
  parts?: ReadonlySet<ImportPart>;
  /** Fiche choisie par perso (clé « Prénom-Royaume » → id de fiche, « new » ou « skip ») : Ctrl+V du site. */
  targets?: Readonly<Record<string, string>>;
  /** Persos inconnus à créer / à ignorer (réponses données dans Roster Companion). */
  create?: ReadonlySet<string>;
  ignore?: ReadonlySet<string>;
  /** Perso inconnu sans réponse : « ask » (statut unknown, l'appli demande) ou « create ». */
  unknown?: "ask" | "create";
  /** Langue des messages des résultats (français par défaut : Roster Companion). */
  lang?: Lang;
  /** Heure de référence des relevés de guilde et des inscriptions relayées (tests) ; maintenant sinon. */
  now?: Date;
}

const ALL_PARTS: ReadonlySet<ImportPart> = new Set(IMPORT_PARTS);

/** Champs de la fiche à modifier : identité, équipement porté, métiers, talents. Validés comme une modification faite sur le site. */
async function buildPatch(db: Db, c: CharacterRow, d: CharacterExport, parts: ReadonlySet<ImportPart>) {
  const patch: Partial<Pick<CharacterRow, "name" | "level" | "cls" | "race" | "gear" | "professions" | "talentNodes" | "talents" | "talentLink">> = {};
  if (parts.has("identity")) {
    // Nom complet du jeu : complète une fiche qui n'a que le prénom (jamais un nom saisi autrement)
    if (d.fullName && c.name !== d.fullName && !c.name.trim().includes(" ") && sameCharacter(d.fullName, c.name)) patch.name = d.fullName;
    if (d.level !== c.level) patch.level = d.level;
    if (d.cls && !c.cls) patch.cls = d.cls;
    if (d.race && !c.race && isValidCombo(d.race, d.cls ?? c.cls)) patch.race = d.race;
  }
  if (parts.has("gear") && Object.keys(d.gear).length) {
    const items = await itemsById(db, Object.values(d.gear));
    const gear: Gear = { ...c.gear };
    // L'export liste ce qui est porté : un emplacement absent est vide en jeu (objet retiré, main gauche sous une arme à
    // deux mains). L'objectif BiS reste.
    for (const slot of GEAR_SLOTS) {
      const id = d.gear[slot];
      const it = id ? items[id] : undefined;
      if (id) gear[slot] = { ...gear[slot], cur: (it?.name ?? `Objet ${id}`).slice(0, 100), curId: it ? id : null, q: it?.quality ?? null };
      else if (gear[slot]) gear[slot] = withoutCurrent(gear[slot])!;
    }
    const main = d.gear["Main Hand"];
    if (main && items[main]?.inventoryType === INVTYPE_2H && gear["Off Hand"]) gear["Off Hand"] = withoutCurrent(gear["Off Hand"])!;
    patch.gear = gear;
  }
  if (parts.has("professions") && d.professions.length) patch.professions = professionsFromExport(d.professions);
  if (parts.has("talents") && d.talents.length) {
    patch.talentNodes = d.talents;
    const cls = d.cls ?? c.cls;
    if (cls) {
      const talents = await db.select({ id: gameTalents.id, tree: gameTalents.tree, linkIndex: gameTalents.linkIndex, maxRank: gameTalents.maxRank })
        .from(gameTalents).where(eq(gameTalents.cls, cls)).orderBy(asc(gameTalents.tree), asc(gameTalents.linkIndex));
      const build = talents.length ? linkFromRanks(cls, talents, new Map(d.talents.map(t => [t.id, t.rank]))) : null;
      if (build) { patch.talents = build.split; patch.talentLink = build.link; }
    }
  }
  return patch;
}

/** Relais (lignes V) : raid passé depuis moins de 24 h, clic jamais plus de 5 min dans le futur ni de plus de 7 jours dans le passé. */
const RELAY_RAID_GRACE = 24 * 3600e3, RELAY_CLICK_AHEAD = 5 * 60e3, RELAY_CLICK_AGE = 7 * 86400e3;

/**
 * Inscriptions faites en jeu par d'autres joueurs, transmises par l'officier qui envoie ce bloc (lignes V, spec B4).
 * Chaque ligne passe ses gardes dans l'ordre ; rien n'est jamais créé pour un perso inconnu. Renvoie les prénoms des
 * persos inscrits (`sent`), ceux dont le site avait déjà le dernier mot (`kept`) et les lignes refusées, chacune avec le
 * prénom de la ligne et une raison courte (`refused`, dite à l'officier dans le message du bloc).
 */
export async function applyRelayed(db: Db, relayer: User, d: CharacterExport, now: Date) {
  const res = { sent: [] as string[], kept: [] as string[], refused: [] as { name: string; why: string }[] };
  const officer = new Map<string, boolean>();
  const roster = new Map<string, { id: string; name: string; guid: string | null; cls: string; userId: string }[]>();
  /** L'envoyeur est propriétaire ou officier de la guilde ; un non-membre est refusé comme un membre simple. */
  const isOfficer = async (groupId: string) => {
    let ok = officer.get(groupId);
    if (ok === undefined) {
      ok = await membership(db, groupId, relayer.id).then(role => role !== "member", e => { if (e instanceof HttpError) return false; throw e; });
      officer.set(groupId, ok);
    }
    return ok;
  };
  /** Persos rangés dans la guilde. */
  const guildCharacters = async (groupId: string) => {
    let rows = roster.get(groupId);
    if (!rows) {
      rows = await db.select({ id: characters.id, name: characters.name, guid: characters.guid, cls: characters.cls, userId: characters.userId })
        .from(groupCharacters).innerJoin(characters, eq(characters.id, groupCharacters.characterId)).where(eq(groupCharacters.groupId, groupId));
      roster.set(groupId, rows);
    }
    return rows;
  };

  for (const v of d.relayed) {
    const refuse = (why: string) => { res.refused.push({ name: v.name, why }); };
    // 1. L'envoyeur est officier ou propriétaire de la guilde
    if (!await isOfficer(v.groupId)) { refuse(N("pas officier")); continue; }
    // 2. Raid de cette guilde, pas passé depuis plus de 24 h
    const [raid] = await db.select({ id: raids.id, name: raids.name, scheduledAt: raids.scheduledAt }).from(raids)
      .where(and(eq(raids.id, v.raidId), eq(raids.groupId, v.groupId)));
    if (!raid) { refuse(N("raid introuvable")); continue; }
    if (raid.scheduledAt && raid.scheduledAt.getTime() < now.getTime() - RELAY_RAID_GRACE) { refuse(N("raid passé")); continue; }
    // 3. Perso visé rangé dans la guilde : par GUID, à défaut par prénom s'il est seul à le porter (une fiche qui a un autre GUID n'est pas lui).
    // Le prénom de la ligne est celui de l'expéditeur, authentifié par le jeu ; le GUID, lui, est déclaré dans le message et se
    // falsifie : un GUID connu ne vaut que pour le perso qui porte ce prénom.
    const chars = await guildCharacters(v.groupId);
    let target: (typeof chars)[number] | undefined;
    if (v.guid) {
      const hits = chars.filter(c => c.guid === v.guid);
      if (hits.length > 1) { refuse(N("GUID en double")); continue; }
      if (hits.length === 1 && !sameCharacter(v.name, hits[0]!.name)) { refuse(N("GUID d'un autre perso")); continue; }
      target = hits[0];
    }
    if (!target) {
      const hits = chars.filter(c => sameCharacter(v.name, c.name));
      if (!hits.length) { refuse(N("perso introuvable")); continue; }
      if (hits.length > 1) { refuse(N("prénom en double")); continue; }
      if (v.guid && hits[0]!.guid && hits[0]!.guid !== v.guid) { refuse(N("GUID différent sur la fiche")); continue; }
      target = hits[0]!;
    }
    // 4. Pas un perso de l'envoyeur ; son joueur est membre de la guilde et accepte le relais
    if (target.userId === relayer.id) { refuse(N("ton perso")); continue; }
    const [player] = await db.select({ id: users.id, displayName: users.displayName, gameRelay: users.gameRelay }).from(groupMembers)
      .innerJoin(users, eq(users.id, groupMembers.userId)).where(and(eq(groupMembers.groupId, v.groupId), eq(groupMembers.userId, target.userId)));
    if (!player) { refuse(N("pas membre")); continue; }
    if (!player.gameRelay) { refuse(N("relais coupé par le joueur")); continue; }
    // 5. Heure du clic plausible
    const clic = v.at * 1000;
    if (clic > now.getTime() + RELAY_CLICK_AHEAD || clic < now.getTime() - RELAY_CLICK_AGE) { refuse(N("heure du clic")); continue; }
    // 6. Le site a le dernier mot : changement de statut fait au moins aussi tard que le clic, ou même réponse avec le même perso
    const [old] = await db.select({ status: raidSignups.status, characterId: raidSignups.characterId, statusAt: raidSignups.statusAt }).from(raidSignups)
      .where(and(eq(raidSignups.raidId, raid.id), eq(raidSignups.userId, player.id)));
    if (old && (old.statusAt.getTime() >= clic || (old.status === v.status && old.characterId === target.id))) { res.kept.push(gameName(target.name)); continue; }
    // 7. Inscription du joueur visé avec ce perso (un perso sans classe est refusé comme sur le site), puis journal de la guilde
    if (!target.cls) { refuse(N("perso sans classe")); continue; }
    try {
      await signUpSiteUser(db, raid.id, { id: player.id, displayName: player.displayName }, { status: v.status, characterId: target.id });
    } catch (e) {
      if (e instanceof HttpError) { refuse(N("inscription impossible")); continue; }
      throw e;
    }
    await audit(db, null, "signup_relayed", {
      userId: relayer.id, groupId: v.groupId, meta: { character: target.name, raid: raid.name, at: raid.scheduledAt?.toISOString() ?? null, status: v.status },
    });
    res.sent.push(gameName(target.name));
  }
  return res;
}

/**
 * Résumé des lignes V pour le message du bloc : « 2 inscriptions transmises (Greta, Pikou) · 1 gardée · 1 refusée (Kaelys :
 * heure du clic) » (parties à zéro omises ; un même prénom refusé pour la même raison n'est dit qu'une fois).
 */
function relayedText(r: Awaited<ReturnType<typeof applyRelayed>>, lang: Lang) {
  const sent = r.sent.length, kept = r.kept.length, refused = r.refused.length;
  return [
    sent && trn(lang, sent, "{n} inscription transmise ({names})", "{n} inscriptions transmises ({names})", { names: [...new Set(r.sent)].join(", ") }),
    kept && trn(lang, kept, "{n} gardée", "{n} gardées"),
    refused && trn(lang, refused, "{n} refusée ({list})", "{n} refusées ({list})", { list: [...new Set(r.refused.map(x => `${x.name}${colon(lang)}${tr(lang, x.why)}`))].join(", ") }),
  ].filter(Boolean).join(" · ");
}

/** Résumé des duels de la Taverne pour le message du bloc : « 2 duels comptés · 1 refusé (Gorrak : jets) ». */
function duelsText(r: Awaited<ReturnType<typeof applyDuels>>, lang: Lang) {
  const counted = r.counted.length, refused = r.refused.length;
  return [
    counted && trn(lang, counted, "{n} duel compté", "{n} duels comptés"),
    refused && trn(lang, refused, "{n} refusé ({list})", "{n} refusés ({list})", { list: [...new Set(r.refused.map(x => `${x.name}${colon(lang)}${tr(lang, x.why)}`))].join(", ") }),
  ].filter(Boolean).join(" · ");
}

/** Patrons connus et recherchés, inscriptions : enregistrés à part. Renvoie un résumé à afficher. */
async function applyExtras(db: Db, user: User, c: CharacterRow, d: CharacterExport, parts: ReadonlySet<ImportPart>, lang: Lang) {
  const out: string[] = [];
  if (parts.has("recipes") && d.recipes.length) {
    const res = await importKnownRecipes(db, c, {
      spellIds: d.recipes.flatMap(x => (x.spellId ? [x.spellId] : [])).slice(0, 2000),
      itemIds: d.recipes.flatMap(x => (x.itemId ? [x.itemId] : [])).slice(0, 2000),
      professions: d.professions.map(p => p.name).filter(n => n in PROFESSION_SKILL_LINES),
    });
    out.push(trn(lang, res.known, "{n} patron coché", "{n} patrons cochés") + (res.unknown ? `, ${trn(lang, res.unknown, "{n} inconnu de la base", "{n} inconnus de la base")}` : ""));
  }
  if (parts.has("recipes") && d.wanted.length) {
    const res = await setWantedPatterns(db, c.id, d.wanted.filter(w => w.on).map(w => w.itemId).slice(0, 200), d.wanted.filter(w => !w.on).map(w => w.itemId).slice(0, 200));
    if (res.added || res.removed) out.push(trn(lang, res.added, "{n} recherché ajouté", "{n} recherchés ajoutés") + (res.removed ? `, ${trn(lang, res.removed, "{n} retiré", "{n} retirés")}` : ""));
  }
  if (parts.has("signups") && d.signups.length) {
    let ok = 0;
    for (const s of d.signups.slice(0, 30)) {
      try {
        await membership(db, s.groupId, user.id);
        const [r] = await db.select({ id: raids.id }).from(raids).where(and(eq(raids.id, s.raidId), eq(raids.groupId, s.groupId)));
        if (!r) continue;
        await signUpSiteUser(db, s.raidId, user, { status: s.status, characterId: c.id });
        ok++;
      } catch { /* raid supprimé, groupe quitté ou perso sans classe */ }
    }
    const bad = d.signups.length - ok;
    out.push(trn(lang, ok, "{n} inscription aux raids", "{n} inscriptions aux raids") + (bad > 0 ? ` ${trn(lang, bad, "({n} impossible : raid supprimé ou perso sans classe)", "({n} impossibles : raid supprimé ou perso sans classe)")}` : ""));
  }
  return out.join(" · ");
}

/** Message d'un échec : celui de l'erreur, sinon le message prévu ; dans la langue voulue. */
const failure = (e: unknown, fallback: string, lang: Lang) => (e instanceof HttpError ? errorText(lang, e.key, e.vars) : tr(lang, fallback));

/** Applique chaque bloc à sa fiche (retrouvée, choisie, ou créée) ; la date de dernière synchro est notée sur la fiche. */
export async function importCharacters(db: Db, user: User, blocks: CharacterExport[], opts: ImportOptions): Promise<ImportResult[]> {
  const parts = opts.parts ?? ALL_PARTS;
  const now = opts.now ?? new Date();
  const lang = opts.lang ?? "fr";
  const mine = await db.select().from(characters).where(and(eq(characters.userId, user.id), eq(characters.game, opts.game)));
  const ignored = new Set((await db.select({ key: addonIgnored.key }).from(addonIgnored)
    .where(and(eq(addonIgnored.userId, user.id), eq(addonIgnored.game, opts.game)))).map(r => r.key));
  const out: ImportResult[] = [];
  let changed = false;
  // Version de l'addon la plus récente de cet envoi : affichée dans les signalements du joueur
  const version = blocks.map(b => b.addon).filter(Boolean).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  if (version && version !== user.addonVersion) await db.update(users).set({ addonVersion: version.slice(0, 20) }).where(eq(users.id, user.id));

  for (const d of blocks) {
    const key = addonKeyOf(d);
    const base = { key, kind: "character" as const, name: d.name, cls: d.cls, level: d.level };
    const first = out.length;
    try {
      // 1. Fiche visée : choix explicite (Ctrl+V), sinon perso déjà lié, sinon même prénom et même classe
      const target = opts.targets?.[key];
      let c: CharacterRow | undefined;
      let create = false;
      if (target === "skip") { out.push({ ...base, status: "skipped", message: tr(lang, "ignoré") }); continue; }
      if (target === "new") create = true;
      else if (target) {
        c = mine.find(x => x.id === target);
        if (!c) { out.push({ ...base, status: "error", message: tr(lang, "fiche introuvable") }); continue; }
      } else {
        // Le GUID (addon 1.6.2) identifie le perso même si son prénom existe deux fois
        c = (d.guid ? mine.find(x => x.guid === d.guid) : undefined)
          ?? mine.find(x => x.addonKey === key && (!d.guid || !x.guid))
          ?? mine.find(x => !x.addonKey && !x.guid && sameCharacter(d.name, x.name) && (!x.cls || !d.cls || x.cls === d.cls));
        if (!c) {
          if (opts.ignore?.has(key)) {
            await db.insert(addonIgnored).values({ userId: user.id, game: opts.game, key }).onConflictDoNothing();
            ignored.add(key);
          }
          if (opts.create?.has(key) || (opts.unknown === "create" && !ignored.has(key))) create = true;
          else if (ignored.has(key)) { out.push({ ...base, status: "ignored", message: tr(lang, "perso ignoré (à remettre dans les options de l'appli)") }); continue; }
          else { out.push({ ...base, status: "unknown", message: tr(lang, "perso inconnu du site : à créer ou à ignorer") }); continue; }
        }
      }
      if (c && d.cls && c.cls && d.cls !== c.cls) { out.push({ ...base, status: "error", message: tr(lang, "classe différente sur la fiche ({cls})", { cls: c.cls }) }); continue; }

      // 2. Nouvelle fiche : niveau, race et classe toujours repris
      if (create) {
        const [{ n, top }] = await db.select({ n: sql<number>`count(*)::int`, top: max(characters.sortOrder) }).from(characters)
          .where(and(eq(characters.userId, user.id), eq(characters.game, opts.game))) as [{ n: number; top: number | null }];
        if (n >= MAX_CHARACTERS) { out.push({ ...base, status: "error", message: tr(lang, "limite de {n} personnages atteinte", { n: MAX_CHARACTERS }) }); continue; }
        const [row] = await db.insert(characters).values({ userId: user.id, game: opts.game, name: (d.fullName ?? d.name).slice(0, 40), sortOrder: (top ?? -1) + 1 }).returning();
        c = row!;
        mine.push(c);
        if (ignored.has(key)) { await db.delete(addonIgnored).where(and(eq(addonIgnored.userId, user.id), eq(addonIgnored.game, opts.game), eq(addonIgnored.key, key))); ignored.delete(key); }
      }
      const fiche = c!;
      const patch = await buildPatch(db, fiche, d, create ? new Set<ImportPart>([...parts, "identity"]) : parts);
      // Mêmes règles qu'une modification faite sur le site (longueurs, formats, combinaisons race / classe)
      const checked = characterFields.partial().safeParse(patch);
      if (!checked.success) { out.push({ ...base, status: "error", message: tr(lang, "export illisible pour cette fiche") }); continue; }
      const err = crossCheck({ ...fiche, ...patch }, opts.game);
      if (err) { out.push({ ...base, status: "error", message: tr(lang, err.key, err.vars) }); continue; }

      // 3. Lien perso du jeu → fiche (retiré d'une autre fiche si le joueur a changé de cible), GUID compris
      if (fiche.addonKey !== key) {
        const other = mine.find(x => x.addonKey === key && x.id !== fiche.id);
        if (other) { await db.update(characters).set({ addonKey: null }).where(eq(characters.id, other.id)); other.addonKey = null; }
      }
      if (d.guid && fiche.guid !== d.guid) {
        for (const other of mine.filter(x => x.guid === d.guid && x.id !== fiche.id)) {
          await db.update(characters).set({ guid: null }).where(eq(characters.id, other.id)); other.guid = null;
        }
      }
      // Consommables comptés en jeu : gardés seulement si le joueur l'accepte dans une guilde au suivi allumé (lib/consumables.ts)
      const consumables = Object.keys(d.consumables).length && await mayStoreCounts(db, fiche.id) ? Object.fromEntries(Object.entries(d.consumables).slice(0, 60).map(([k, v]) => [k, Math.min(9999, v)])) : null;
      const [row] = await db.update(characters).set({
        ...patch, addonKey: key, ...(d.guid && { guid: d.guid }), addonSyncedAt: new Date(), updatedAt: new Date(),
        // Synchronisée par son joueur : « créée par » / « donnée par » (fiche-transfer.ts) ne s'affiche plus
        originKind: null, originBy: null, originByName: null, originAt: null,
        // Niveau lu en jeu par l'addon du joueur : un niveau fixé par un officier (fiche-levels.ts) n'a plus lieu d'être, et
        // un relevé de la guilde plus ancien ne le baissera pas
        ...(parts.has("identity") && { levelFixedBy: null, levelFixedAt: null, levelSyncedAt: new Date() }),
        // Consommables comptés en jeu (lot G) : ils servent à l'onglet Préparation des raids
        ...(consumables && { consumables, consumablesAt: new Date() }),
      }).where(eq(characters.id, fiche.id)).returning();
      Object.assign(fiche, row);
      changed = true;
      // Suivi JcJ : gardé seulement si le joueur l'a activé dans la Taverne de la guilde de ce perso (lib/pvp.ts)
      const played = await applyPvp(db, fiche.id, d.pvp);
      const extras = [await applyExtras(db, user, fiche, d, parts, lang), played && trn(lang, played, "{n} partie JcJ", "{n} parties JcJ")].filter(Boolean).join(" · ");
      // Nom complet du jeu différent du nom saisi sur la fiche : gardé, mais signalé
      const conflict = d.fullName && parts.has("identity") && !create && fiche.name !== d.fullName ? { fiche: fiche.name, game: d.fullName } : null;
      out.push({
        ...base, status: create ? "created" : "updated", characterId: fiche.id, ...(conflict && { nameConflict: conflict }),
        message: [
          tr(lang, create ? "fiche créée" : "fiche mise à jour"), patch.name && tr(lang, "nom complet : {name}", { name: patch.name }), extras,
          conflict && tr(lang, "nom en jeu « {game} » différent de la fiche (« {fiche} », gardé)", conflict),
        ].filter(Boolean).join(" · "),
      });
    } catch (e) {
      out.push({ ...base, status: "error", message: failure(e, "mise à jour impossible", lang) });
    } finally {
      // Lignes V : des inscriptions d'autres joueurs, qui ne parlent pas du perso porteur du bloc. Elles sont donc transmises
      // quel que soit son sort (inconnu, ignoré, laissé de côté, classe différente, erreur) et le message s'ajoute à son résultat :
      // l'appli accuse réception de ces résultats et l'addon oublie alors ces lignes pour de bon.
      if (parts.has("signups") && d.relayed.length) {
        let note: string | null = null;
        try { note = relayedText(await applyRelayed(db, user, d, now), lang); } catch (e) { out[first] = { ...(out[first] ?? base), status: "error", message: failure(e, "transmission des inscriptions impossible", lang) }; }
        const res = out[first];
        if (note && res) out[first] = { ...res, message: res.message ? `${res.message} · ${note}` : note };
      }
      // Lignes DL (Taverne) : duels confirmés par leur perdant, avec le même sort que les lignes V
      if (parts.has("signups") && d.duels.length) {
        let note: string | null = null;
        try { note = duelsText(await applyDuels(db, user, d.duels, now), lang); } catch (e) { out[first] = { ...(out[first] ?? base), status: "error", message: failure(e, N("transmission des duels impossible"), lang) }; }
        const res = out[first];
        if (note && res) out[first] = { ...res, message: res.message ? `${res.message} · ${note}` : note };
      }
    }
  }
  if (changed) await charsChanged(db, user.id).catch(() => {});
  return out;
}

/** Bilans de raid (FRB) : après les persos, pour que le BiS reçu soit coché sur la fiche à jour. */
export async function importRaidLogs(db: Db, user: User, logs: RaidLogExport[], opts: { auto?: boolean; game?: Game; lang?: Lang } = {}): Promise<ImportResult[]> {
  const out: ImportResult[] = [];
  const lang = opts.lang ?? "fr";
  for (const l of logs) {
    const name = tr(lang, "Bilan de {name}", { name: l.raidName || tr(lang, "raid") });
    const base = { key: `frb:${l.raidId}`, kind: "raidlog" as const, name, raidId: l.raidId };
    try {
      const body = logInput.parse({
        raidId: l.raidId, start: l.start, end: l.end, recorder: l.recorder, instance: l.instance, lead: l.lead,
        attendees: l.attendees, loot: l.loot, kills: l.kills, consumableCall: l.consumableCall,
      });
      const r = await saveRaidLog(db, user.id, body, opts);
      if (r.status === "kept") { out.push({ ...base, status: "kept", message: tr(lang, "le bilan du chef de raid est déjà enregistré") }); continue; }
      const counts = [
        trn(lang, r.attendees, "{n} présent", "{n} présents"), trn(lang, r.loot, "{n} objet", "{n} objets"),
        r.bis && trn(lang, r.bis, "{n} BiS coché", "{n} BiS cochés"),
      ].filter(Boolean).join(", ");
      const unknown = r.unknown.length ? ` · ${tr(lang, "sans fiche : {names}", { names: `${r.unknown.slice(0, 5).join(", ")}${r.unknown.length > 5 ? "…" : ""}` })}` : "";
      out.push({ ...base, status: "updated", message: `${tr(lang, "enregistré")} · ${counts}${unknown}` });
    } catch (e) {
      const refused = e instanceof HttpError && e.status === 403;
      out.push({ ...base, status: refused ? "refused" : "error", message: refused ? tr(lang, "pas officier de la guilde") : failure(e, "enregistrement impossible", lang) });
    }
  }
  return out;
}

/**
 * Texte collé ou envoyé : persos, bilans, puis relevés de guilde (après les persos : leur GUID rapproche les persos de la
 * liste). Les blocs abîmés sont signalés sans bloquer les autres. skipGuild : Ctrl+V sans le relevé de guilde.
 */
export async function importAddonText(db: Db, user: User, text: string, opts: ImportOptions & { skipLogs?: ReadonlySet<string>; auto?: boolean; skipGuild?: boolean }) {
  const errors: string[] = [];
  const lang = opts.lang ?? "fr";
  const raid = parseRaidLogs(text);
  errors.push(...raid.errors.map(x => tr(lang, "Bilan ignoré : {x}", { x: addonText(lang, x) })));
  let blocks: CharacterExport[] = [];
  if (/(^|\n)\s*FRC;/.test(text)) {
    const r = parseCharacterExports(text);
    if (r.ok) { blocks = r.data; errors.push(...r.errors.map(x => tr(lang, "Bloc ignoré : {x}", { x: addonText(lang, x) }))); } else errors.push(addonText(lang, r.error));
  }
  const guild = /(^|\n)\s*FRL;/.test(text) && !opts.skipGuild ? parseGuildBlocks(text) : { blocks: [], errors: [] };
  errors.push(...guild.errors.map(x => tr(lang, "Relevé de guilde ignoré : {x}", { x: addonText(lang, x) })));
  const results = [
    ...await importCharacters(db, user, blocks, opts),
    ...await importRaidLogs(db, user, raid.data.filter(l => !opts.skipLogs?.has(l.raidId)), { auto: opts.auto, game: "forever", lang }),
    ...await importGuildExports(db, user, guild.blocks, opts.now, lang),
  ];
  return { results, errors };
}

/** Persos ignorés (Roster Companion) : liste et retour. */
export async function ignoredKeys(db: Db, userId: string, game: Game) {
  return (await db.select({ key: addonIgnored.key, at: addonIgnored.createdAt }).from(addonIgnored)
    .where(and(eq(addonIgnored.userId, userId), eq(addonIgnored.game, game)))).map(r => ({ key: r.key, at: r.at }));
}
export async function unignore(db: Db, userId: string, game: Game, keys: string[]) {
  if (!keys.length) return 0;
  const rows = await db.delete(addonIgnored).where(and(eq(addonIgnored.userId, userId), eq(addonIgnored.game, game), inArray(addonIgnored.key, keys))).returning({ key: addonIgnored.key });
  return rows.length;
}
