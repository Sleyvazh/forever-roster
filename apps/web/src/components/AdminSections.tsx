import { goldText } from "./TavernCaisse";
import { gameName, SKILL_LINE_NAMES, type RaidChannelError, type SignupStatus } from "@forever/game-data";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { del, get, post, put, type Creators, type CraftersRecipe } from "../api";
import { CRAFTING } from "./GameData";
import { colon, dateLocale, getLang, N, t, tn, tx } from "../i18n";
import { ItemHover, ItemIcon } from "./ItemTooltip";
import { NumberField } from "./NumberField";
import { CraftOrders, type OrderPrefill } from "./CraftOrders";
import { useSite } from "../site";
import { LinkCodeBox, linkCommand } from "./DiscordLink";
import { signupLabel } from "../i18n/game";

/**
 * Sections de l'administration d'une guilde et onglet Artisans, communs à Roster (pages/GroupPage.tsx) et à Forever Roster
 * (pages/GuildPages.tsx) : nom, invitations, salons Discord et relances, qui crée, journal, suppression, « Qui crafte quoi ? ».
 */

export interface Invite { id: string; maxUses: number; uses: number; expiresAt: string; createdAt: string }
export interface GroupEvent { id: number; type: string; actor: string | null; meta: Record<string, unknown>; createdAt: string }

export const fmt = { format: (d: Date) => new Intl.DateTimeFormat(dateLocale(), { dateStyle: "medium", timeStyle: "short", hourCycle: "h23" }).format(d) };
export const EVENT_LABEL: Record<string, string> = {
  group_created: N("a créé la guilde"), group_renamed: N("a renommé la guilde"), group_joined: N("a rejoint la guilde"), group_left: N("a quitté la guilde"),
  // Quêtes de guilde (retirées le 08/12/2026) : libellés gardés pour les lignes déjà au journal
  group_quests_linked: N("a lié le salon des quêtes"), group_quests_unlinked: N("a délié le salon des quêtes"),
  quest_created: N("a publié une quête"), quest_updated: N("a modifié une quête"), quest_cancelled: N("a annulé une quête"), quest_closed: N("a clos une quête"), quest_taker_removed: N("a retiré un preneur d'une quête"), raid_summary_posted: N("a posé un résumé Warcraft Logs"), raid_summary_removed: N("a retiré un résumé Warcraft Logs"),
  group_member_removed: N("a retiré un membre"), group_role_changed: N("a changé un rôle"), invite_created: N("a créé une invitation"),
  invite_revoked: N("a révoqué une invitation"), raid_created: N("a créé un raid"), raid_deleted: N("a supprimé un raid"),
  raid_template_created: N("a créé un raid récurrent"), raid_template_updated: N("a modifié un raid récurrent"), raid_template_deleted: N("a supprimé un raid récurrent"),
  raid_roster_published: N("a publié une compo sur Discord"), raid_roster_unpublished: N("a retiré une compo de Discord"),
  group_discord_linked: N("a lié un salon Discord"), group_discord_unlinked: N("a délié le salon Discord"),
  template_discord_linked: N("a lié un salon Discord à un raid récurrent"), template_discord_unlinked: N("a rendu un raid récurrent au salon de la guilde"),
  group_character_changed: N("a modifié les persos d'un membre"), group_loot_settings: N("a changé les réglages du butin"), loot_history_imported: N("a importé un historique de butin"),
  group_nudge_settings: N("a changé les relances Discord"), raid_nudged: N("a relancé les sans-réponse"), raid_ask_sent: N("a demandé à un joueur de venir"),
  group_feedback_linked: N("a relié les avis d'un serveur Discord"), group_feedback_unlinked: N("a retiré les avis d'un serveur Discord"),
  group_outings_linked: N("a lié le salon des sorties"), group_outings_unlinked: N("a délié le salon des sorties"), group_polls_linked: N("a lié le salon des sondages"), group_polls_unlinked: N("a délié le salon des sondages"), group_creators: N("a changé qui crée les raids, les sorties ou les sondages"),
  // Lot « Guilde » (Forever) : guilde du jeu, annonces de la course, mains et alts
  guild_linked: N("a lié la guilde du jeu"), guild_unlinked: N("a délié la guilde du jeu"), guild_announces: N("a changé les annonces de la Course au 60"),
  guild_member_linked: N("a rattaché un perso"), guild_member_unlinked: N("a détaché un perso"),
  // Banque de la guilde : un banquier traite les demandes de retrait
  banker_set: N("a nommé un banquier"), banker_unset: N("a retiré un banquier"),
  // Copier-coller facultatif : inscription faite en jeu par un joueur, transmise par un officier (l'acteur est l'officier)
  signup_relayed: N("a transmis une inscription faite en jeu"),
  // Niveau des fiches : une fiche introuvable dans la liste du jeu, niveau fixé par un officier (ou rendu au joueur)
  character_level_fixed: N("a corrigé le niveau d'un perso"), character_level_released: N("a rendu la main sur le niveau d'un perso"),
  // Fiches (8/11) : un officier crée la fiche d'un joueur ; une fiche passe sur le compte d'un autre membre
  character_created_for: N("a créé la fiche d'un joueur"), character_given: N("a donné une fiche"),
  // Version anglaise (lot E6) : langue du bot sur Discord
  group_lang: N("a changé la langue du bot"),
  // Sondages (site, /sondage et /dispos)
  poll_created: N("a posé un sondage"), poll_closed: N("a clos un sondage"), poll_deleted: N("a effacé un sondage"), poll_end_changed: N("a changé la fin d'un sondage"),
  // Suivi des consommables (allègement du 08/12/2026) : réglage de la guilde ; la réponse d'un membre n'est que dans son journal
  group_consumables: N("a changé le suivi des consommables"),
  // Taverne (14/12/2026) : réglage de la guilde, nouvelle saison
  group_tavern: N("a changé le réglage de la Taverne"), tavern_season: N("a lancé une nouvelle saison de la Taverne"),
  group_pvp: N("a changé le suivi JcJ"),
  bet_open: N("a ouvert un pari"), bet_resolve: N("a tranché un pari"), bet_cancel: N("a annulé un pari"),
  bookmaker_set: N("a nommé un bookmaker"), bookmaker_unset: N("a retiré un bookmaker"),
  group_bets_linked: N("a lié le salon des paris"), group_bets_unlinked: N("a délié le salon des paris"),
  gold_cashier_set: N("a nommé le caissier des paris en or"), gold_cashier_unset: N("a retiré le caissier des paris en or"),
  gold_limits_set: N("a changé les plafonds de la caisse en or"),
  tactic_edited: N("a retouché la tactique d'un boss"),
  // Plans de salle du Journal : modèles de la guilde ; place d'un boss sur la carte d'un raid (admins du site, journal du compte)
  plan_template_saved: N("a enregistré un modèle de plan de salle"), plan_template_deleted: N("a supprimé un modèle de plan de salle"),
  journal_place_set: N("a posé un boss sur la carte d'un raid"), journal_place_removed: N("a retiré un boss de la carte d'un raid"),
  group_raid_channels: N("a changé où vont les raids sur Discord"),
  // Inscrits Discord sans compte (16/12/2026) : lien à ses persos (compte sans connexion), retrait, reprise par le joueur,
  // inscriptions libres rattachées au compte d'un membre
  placeholder_linked: N("a lié un inscrit Discord à ses persos"), placeholder_removed: N("a supprimé un compte sans connexion"),
  placeholder_claimed: N("a repris son compte sans connexion"), guest_signups_adopted: N("a rattaché des inscriptions libres (✱) à un compte"),
};
/** Langues du bot, chacune dans sa propre langue (comme le sélecteur FR | EN du site). */
const BOT_LANG: Record<"fr" | "en", string> = { fr: "Français", en: "English" };
const ANNOUNCE_LABEL: Record<string, string> = { none: N("rien"), sixty: N("les 60 seulement"), tens: N("tous les 10 niveaux") };
/** Jour court d'un raid dans le journal (« ven. 14/11 »), à l'heure de Paris. */
const RELAY_DAY = { format: (d: Date) => new Intl.DateTimeFormat(dateLocale(), { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "Europe/Paris" }).format(d) };
/** Détail d'une ligne du journal : nom, guilde du jeu, perso, réglage, inscription transmise. */
export function eventDetail(e: GroupEvent) {
  const m = e.meta;
  const str = (k: string) => (typeof m[k] === "string" ? (m[k] as string) : null);
  if (e.type === "group_renamed" && str("from") && str("to")) return ` · ${str("from")} → ${str("to")}`;
  if (e.type.startsWith("poll_") && str("question")) return ` · ${getLang() === "en" ? `“${str("question")}”` : `« ${str("question")} »`}`;
  if (e.type === "guild_linked") return ` · ${str("guild") ?? "?"}${m.auto === true ? t(" (à son premier relevé)") : ""}${str("replaced") ? t(", à la place de {name}", { name: str("replaced")! }) : ""}`;
  if (e.type === "guild_unlinked") return ` · ${str("guild") ?? "?"}`;
  if (e.type === "group_consumables") return ` · ${m.tracking === true ? t("activé") : t("coupé")}`;
  if (e.type === "group_tavern") return ` · ${m.enabled === true ? t("activé") : t("coupé")}`;
  if (e.type === "group_pvp") return ` · ${m.open === true ? t("ouvert") : t("fermé")}`;
  if (e.type === "tavern_season" && typeof m.number === "number") return ` · ${t("saison {n}", { n: m.number })}`;
  if (e.type === "group_raid_channels") return ` · ${m.each === true ? t("un salon pour chaque raid") : t("tous dans le salon des raids")}`;
  if (e.type === "group_lang") { const l = str("lang"); return ` · ${l === "fr" || l === "en" ? BOT_LANG[l] : l ?? "?"}`; }
  if (e.type === "guild_announces") { const a = ANNOUNCE_LABEL[str("announce") ?? ""]; return ` · ${a ? t(a) : str("announce") ?? ""}`; }
  if (e.type === "guild_member_linked") return ` · ${str("character") ?? "?"}${m.note === true ? t(" (note de guilde)") : str("to") === "new" ? t(" (joueur à part)") : ""}`;
  if (e.type === "guild_member_unlinked") return ` · ${str("character") ?? "?"}`;
  if (e.type === "character_level_fixed") {
    const from = typeof m.from === "number" ? m.from : null, to = typeof m.to === "number" ? m.to : null;
    return ` · ${str("character") ?? "?"}${to !== null ? `${colon()}${from !== null ? `${from} → ` : ""}${to}` : ""}`;
  }
  if (e.type === "character_level_released") return ` · ${str("character") ?? "?"}`;
  if (e.type === "character_created_for") {
    const lv = typeof m.level === "number" ? m.level : null;
    return ` · ${str("character") ?? "?"}${str("cls") || lv !== null ? ` (${[str("cls"), lv].filter(x => x !== null && x !== "").join(" ")})` : ""}${t(", pour {name}", { name: str("targetName") ?? "?" })}`;
  }
  if (e.type === "character_given") return ` · ${str("character") ?? "?"}${colon()}${str("fromName") ?? "?"} → ${str("targetName") ?? "?"}`;
  // Inscrits Discord sans compte : inscriptions reprises (raids et sorties) d'après meta.converted
  const converted = (k: string) => {
    const c = m[k] as { raids?: unknown; outings?: unknown } | undefined;
    return (typeof c?.raids === "number" ? c.raids : 0) + (typeof c?.outings === "number" ? c.outings : 0);
  };
  const names = (k: string) => (Array.isArray(m[k]) ? (m[k] as unknown[]).filter((x): x is string => typeof x === "string").join(", ") : "");
  if (e.type === "placeholder_linked") {
    const n = converted("converted");
    return ` · ${str("discordName") ?? "?"} → ${names("characters") || "?"}${n ? tn(n, " ({n} inscription reprise)", " ({n} inscriptions reprises)") : ""}`;
  }
  if (e.type === "placeholder_removed") {
    const n = typeof m.restored === "number" ? m.restored : 0;
    return ` · ${str("name") ?? "?"}${str("discordName") ? ` (${str("discordName")})` : ""}${n ? tn(n, ", {n} inscription redevenue ✱", ", {n} inscriptions redevenues ✱") : ""}`;
  }
  if (e.type === "placeholder_claimed") {
    const n = typeof m.inscriptions === "number" ? m.inscriptions : 0;
    return ` · ${names("fiches") || "?"}${n ? tn(n, ", {n} inscription", ", {n} inscriptions") : ""}`;
  }
  if (e.type === "guest_signups_adopted") {
    const n = converted("converted");
    return ` · ${str("targetName") ?? "?"}${n ? tn(n, " ({n} inscription)", " ({n} inscriptions)") : ""}`;
  }
  if (e.type === "signup_relayed") {
    // « · Greta : Peut-être (Onyxia, ven. 14/11) » : prénom du perso, réponse, raid et sa date (absente si le raid n'en a pas)
    const status = str("status"), at = str("at");
    const day = at && !Number.isNaN(Date.parse(at)) ? `, ${RELAY_DAY.format(new Date(at))}` : "";
    return ` · ${gameName(str("character") ?? "") || "?"}${colon()}${status ? signupLabel(status as SignupStatus) ?? status : "?"} (${str("raid") ?? "?"}${day})`;
  }
  return str("name") ? ` · ${str("name")}` : "";
}


/** Titre du groupe, modifiable sur place par les officiers et le propriétaire. */
export function GroupName({ name, onSave }: { name: string; onSave: (name: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [saving, setSaving] = useState(false);
  const cancel = () => { setValue(name); setEditing(false); };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next = value.trim();
    if (next === name) { setEditing(false); return; }
    setSaving(true);
    try { await onSave(next); } finally { setSaving(false); }
  };
  if (!editing) return (
    <div className="row" style={{ alignItems: "baseline" }}>
      <h1>{name}</h1>
      <button className="btn ghost sm" type="button" onClick={() => setEditing(true)}>{t("Renommer")}</button>
    </div>
  );
  return (
    <form className="row" onSubmit={e => void submit(e)} style={{ alignItems: "flex-end", marginTop: 6 }}>
      <div className="fld" style={{ flex: "1 1 240px" }}>
        <label htmlFor="g-name">{t("Nom de la guilde")}</label>
        <input id="g-name" type="text" required minLength={2} maxLength={48} autoFocus value={value}
          onChange={e => setValue(e.target.value)} onKeyDown={e => { if (e.key === "Escape") cancel(); }} />
      </div>
      <button className="btn primary sm" type="submit" disabled={saving || value.trim().length < 2}>{t("Enregistrer")}</button>
      <button className="btn ghost sm" type="button" onClick={cancel}>{t("Annuler")}</button>
    </form>
  );
}

export function DeleteGroup({ onDelete, goldHeld = 0 }: { onDelete: () => void; goldHeld?: number }) {
  const [confirm, setConfirm] = useState(false);
  return confirm
    ? <span className="row small">{t("Supprimer la guilde, ses raids et ses invitations ?")}{goldHeld > 0 && <> {t("La caisse en or des paris ({n}) disparaîtra avec la guilde : rends l'or aux joueurs avant.", { n: goldText(goldHeld) })}</>} <button className="btn danger sm" type="button" onClick={onDelete}>{t("Supprimer")}</button><button className="btn ghost sm" type="button" onClick={() => setConfirm(false)}>{t("Annuler")}</button></span>
    : <button className="btn ghost sm" type="button" onClick={() => setConfirm(true)}>{t("Supprimer la guilde")}</button>;
}

export type Guard = (fn: () => Promise<unknown>) => Promise<void>;

/** « Qui crafte quoi ? » : les patrons connus et recherchés par les persos du groupe. */
export function Crafters({ groupId, myId }: { groupId: string; myId?: string }) {
  const [input, setInput] = useState(""), [q, setQ] = useState(""), [prof, setProf] = useState("");
  const [prefill, setPrefill] = useState<OrderPrefill | null>(null);
  useEffect(() => { const timer = window.setTimeout(() => setQ(input.trim()), 300); return () => window.clearTimeout(timer); }, [input]);
  const params = new URLSearchParams({ ...(q.length >= 2 && { q }), ...(prof && { profession: prof }) });
  const { data, isLoading } = useQuery({
    queryKey: ["crafters", groupId, q, prof],
    queryFn: () => get<{ recipes: CraftersRecipe[]; total: number }>(`/groups/${groupId}/crafters?${params}`),
  });
  const names = (list: { name: string; owner: string }[]) => list.map(w => `${w.name} (${w.owner})`).join(", ");
  return (
    <div className="sec">
      <CraftOrders groupId={groupId} myId={myId} prefill={prefill} />
      <h3 style={{ margin: "8px 0 0" }}>{t("Qui crafte quoi ?")}</h3>
      <div className="row" style={{ alignItems: "flex-end" }}>
        <div className="fld" style={{ flex: "2 1 220px" }}><label htmlFor="cr-q">{t("Recette ou objet")}</label>
          <input id="cr-q" type="search" placeholder={t("Warbear Woolies, Flask…")} value={input} onChange={e => setInput(e.target.value)} />
        </div>
        <div className="fld" style={{ flex: "1 1 160px" }}><label htmlFor="cr-p">{t("Métier")}</label>
          <select id="cr-p" value={prof} onChange={e => setProf(e.target.value)}>
            <option value="">{t("Tous")}</option>{[...CRAFTING].map(p => <option key={p}>{p}</option>)}
          </select>
        </div>
      </div>
      {isLoading ? <p className="muted">{t("Chargement…")}</p> : !data?.recipes.length ? (
        <p className="muted">{q || prof ? t("Aucun membre n'a renseigné cette recette.") : t("Aucun patron renseigné pour l'instant. Chaque joueur les coche dans l'onglet Métiers de ses persos.")}</p>
      ) : (
        <div className="tscroll"><table className="data">
          <thead><tr><th>{t("Recette")}</th><th>{t("Métier")}</th><th>{t("Sait la faire")}</th><th>{t("La recherche")}</th><th /></tr></thead>
          <tbody>{data.recipes.map(r => (
            <tr key={r.spellId}>
              <td><ItemHover item={r.item} className="with-icon" link>{r.item && <ItemIcon item={r.item} size={22} />}<span className={r.item ? `q${r.item.quality}` : ""}>{r.name}</span></ItemHover>{r.enchant && <span className="muted small"> · {r.enchant}</span>}</td>
              <td className="small">{SKILL_LINE_NAMES[r.skillLine] ?? "?"} <span className="muted num">{r.reqSkill}</span></td>
              <td>{r.known.length ? names(r.known) : <span className="muted">—</span>}</td>
              <td className="small">{r.wanted.length ? names(r.wanted) : <span className="muted">—</span>}</td>
              <td>{r.known.length > 0 && <button type="button" className="btn ghost sm" onClick={() => { setPrefill({ spellId: r.spellId, name: r.item?.name ?? r.name, key: Date.now() }); window.scrollTo({ top: 0, behavior: "smooth" }); }}>{t("Commander")}</button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {data && data.total > data.recipes.length && <p className="hint">{tn(data.total, "{n} recette : affine la recherche pour voir la suite.", "{n} recettes : affine la recherche pour voir la suite.")}</p>}
    </div>
  );
}

export function Journal({ groupId }: { groupId: string }) {
  const { data } = useQuery({ queryKey: ["group-audit", groupId], queryFn: () => get<{ events: GroupEvent[] }>(`/groups/${groupId}/audit`) });
  if (!data) return <p className="muted">{t("Chargement…")}</p>;
  if (!data.events.length) return <p className="muted" style={{ margin: 0 }}>{t("Rien pour l'instant : les actions des officiers (invitations, raids, réglages) s'afficheront ici.")}</p>;
  return (
    <div className="tscroll"><table className="data">
      <thead><tr><th>{t("Date")}</th><th>{t("Qui")}</th><th>{t("Action")}</th></tr></thead>
      <tbody>{data.events.map(e => (
        <tr key={e.id}><td className="small muted">{fmt.format(new Date(e.createdAt))}</td><td>{e.actor ?? (typeof e.meta.by === "string" ? `${e.meta.by} (Discord)` : t("Compte supprimé"))}</td><td>{EVENT_LABEL[e.type] ? t(EVENT_LABEL[e.type]!) : e.type}{eventDetail(e)}</td></tr>
      ))}</tbody>
    </table></div>
  );
}

export function Invites({ groupId, guard }: { groupId: string; guard: Guard }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["invites", groupId], queryFn: () => get<{ invites: Invite[] }>(`/groups/${groupId}/invites`) });
  const [maxUses, setMaxUses] = useState(5), [hours, setHours] = useState(72);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ["invites", groupId] });

  return (
    <section className="stack admin-sec">
      <h3>{t("Invitations")}</h3>
      <div className="row" style={{ alignItems: "flex-end" }}>
        <div className="fld" style={{ width: 140 }}><label htmlFor="i-uses">{t("Utilisations max")}</label><NumberField id="i-uses" min={1} max={100} value={maxUses} onChange={setMaxUses} /></div>
        <div className="fld" style={{ width: 140 }}><label htmlFor="i-h">{t("Valable (heures)")}</label><NumberField id="i-h" min={1} max={720} step={24} value={hours} onChange={setHours} /></div>
        <button className="btn primary" type="button" onClick={() => void guard(async () => {
          const r = await post<{ invite: { url: string } }>(`/groups/${groupId}/invites`, { maxUses, expiresInHours: hours });
          setLink(r.invite.url); setCopied(false); await refresh();
        })}>{t("Créer un lien")}</button>
      </div>
      {link && (
        <div className="alert info stack" style={{ gap: 8 }}>
          <span>{t("Copie ce lien maintenant : pour des raisons de sécurité, il ne sera plus affiché.")}</span>
          <div className="row"><input type="text" readOnly value={link} onFocus={e => e.currentTarget.select()} aria-label={t("Lien d'invitation")} style={{ flex: 1 }} />
            <button className="btn sm" type="button" onClick={() => { void navigator.clipboard.writeText(link).then(() => setCopied(true), () => setCopied(false)); }}>{copied ? t("Copié") : t("Copier")}</button></div>
        </div>
      )}
      {!!data?.invites.length && (
        <div className="tscroll"><table className="data">
          <thead><tr><th>{t("Créée")}</th><th>{t("Utilisations")}</th><th>{t("Expire")}</th><th /></tr></thead>
          <tbody>{data.invites.map(i => (
            <tr key={i.id}><td className="small">{fmt.format(new Date(i.createdAt))}</td><td className="num">{i.uses}/{i.maxUses}</td><td className="small">{fmt.format(new Date(i.expiresAt))}</td>
              <td><button className="btn ghost sm" type="button" onClick={() => void guard(async () => { await del(`/groups/${groupId}/invites/${i.id}`); await refresh(); })}>{t("Révoquer")}</button></td></tr>
          ))}</tbody>
        </table></div>
      )}
    </section>
  );
}

/** État d'un salon lié : son nom (#raids) quand le site le connaît, sinon « Lié ». */
export function ChannelTag({ linked, name }: { linked: boolean; name: string | null }) {
  if (!linked) return <span className="tag">{t("Non lié")}</span>;
  return name ? <span className="tag ok chan" title={`#${name}`}>#{name}</span> : <span className="tag ok">{t("Lié")}</span>;
}

/**
 * En tête de l'administration Discord : le lien pour inviter le bot sur son serveur (GET /api/discord/invite, qui renvoie
 * vers Discord), puis la suite : lier un salon avec le code du bouton juste en dessous. À n'afficher que tant que le salon
 * des raids du groupe n'est pas lié : le bot est alors déjà sur le serveur, et le bouton du dessous s'appelle « Changer de salon ».
 */
export function AddBot() {
  const game = useSite().game;
  return (
    <section className="stack admin-sec" aria-label={t("Ajouter le bot à ton serveur Discord")}>
      <div className="av-src">
        <span className="av-ico" aria-hidden="true">D</span>
        <div className="stack" style={{ flex: "1 1 260px", minWidth: 0, gap: 3 }}>
          <b>{t("Le bot n'est pas encore sur ton serveur Discord ?")}</b>
          <p className="small muted" style={{ margin: 0 }}>
            {tx("Ensuite, tape {el} dans le salon voulu : le code vient de « Générer un code de liaison », juste en dessous.", { el: <code>{linkCommand(game)} &lt;code&gt;</code> })}</p>
        </div>
        <a className="btn discord" href="/api/discord/invite" target="_blank" rel="noopener noreferrer">{t("Ajouter le bot")}</a>
      </div>
    </section>
  );
}

/** Liaison du groupe à un salon Discord : code à usage unique à taper avec /forever-lier dans le salon voulu. */
export function DiscordChannel({ groupId, linked, name, hasDiscord, guard }: { groupId: string; linked: boolean; name: string | null; hasDiscord: boolean; guard: Guard }) {
  const game = useSite().game;
  const qc = useQueryClient();
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [wantCode, setWantCode] = useState(false);
  return (
    <section className="stack admin-sec" aria-labelledby="dc-title">
      <div className="row between">
        <h3 id="dc-title" style={{ margin: 0 }}>{t("Salon Discord")}</h3>
        <ChannelTag linked={linked} name={name} />
      </div>
      <p className="hint" style={{ margin: 0 }}>
        {t("Le bot publie chaque raid à venir dans ce salon, avec des boutons d'inscription. Les inscriptions faites sur Discord et sur le site sont les mêmes. Les joueurs sans compte peuvent aussi s'inscrire (classe et spé), marqués ✱.")}</p>
      {game === "forever" && <p className="hint" style={{ margin: 0 }}>{t("Les sorties donjon y sont aussi annoncées tant que leur salon n'est pas lié.")}</p>}
      {!hasDiscord && (!linked || wantCode) && <div className="alert info">{tx("Pour lier un salon, lie d'abord ton propre Discord dans {el} : le bot vérifie que c'est bien un officier qui tape la commande.", { el: <Link to="/account">{t("Compte & sécurité")}</Link> })}</div>}
      <div className="row">
        <button className="btn primary sm" type="button" onClick={() => { setWantCode(true); if (hasDiscord) void guard(async () => {
          setCode(await post<{ code: string; expiresAt: string }>(`/groups/${groupId}/discord/code`));
        }); }}>{linked ? t("Changer de salon") : t("Générer un code de liaison")}</button>
        {linked && <button className="btn ghost sm" type="button" onClick={() => void guard(async () => {
          await del(`/groups/${groupId}/discord`); setCode(null);
          await qc.invalidateQueries({ queryKey: ["group", groupId] });
        })}>{t("Délier le salon")}</button>}
      </div>
      {code && <LinkCodeBox key={code.code} game={game} code={code} intro={t("Dans le salon Discord voulu, tape cette commande")} label={t("Commande de liaison")}
        footer={<span className="small muted">{t("Une fois le salon lié, recharge cette page.")}</span>} />}
      {linked && <RaidChannelsSetting groupId={groupId} channelName={name} guard={guard} />}
      <NudgeSettings groupId={groupId} linked={linked} guard={guard} />
    </section>
  );
}

interface RaidChannelSettings { each: boolean; error: RaidChannelError | null; retryAt: string | null; open: string[] }
/** Refus de Discord à la création du salon d'un raid (code rapporté par le bot). */
const RAID_CHANNEL_ERROR_TEXT: Record<RaidChannelError, string> = {
  permission: N("Le bot n'a pas le droit de créer le salon du raid : donne-lui « Gérer les salons » sur la catégorie de {channel}. Les raids sont publiés dans {channel} en attendant ; il réessaie toutes les heures."),
  full: N("La catégorie de {channel} est pleine (50 salons au plus) : fais-y de la place. Les raids sont publiés dans {channel} en attendant ; le bot réessaie toutes les heures."),
  missing: N("Le bot ne trouve plus {channel} : lie à nouveau le salon des raids avec « Changer de salon »."),
  other: N("Le salon du raid n'a pas pu être créé. Les raids sont publiés dans {channel} en attendant ; le bot réessaie toutes les heures."),
};

/**
 * Un salon Discord par raid (11/12/2026, maquette validée par Flo) : « Où vont les raids », salons ouverts (noms
 * seulement), refus du bot. Seulement quand le salon des raids est lié : les salons se créent à côté de lui.
 */
export function RaidChannelsSetting({ groupId, channelName, guard }: { groupId: string; channelName: string | null; guard: Guard }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["raid-channels", groupId], queryFn: () => get<{ settings: RaidChannelSettings }>(`/groups/${groupId}/raid-channels`) });
  const s = q.data?.settings;
  if (!s) return null;
  const channel = `#${channelName ?? "raids"}`;
  const save = (each: boolean) => void guard(async () => {
    await put(`/groups/${groupId}/raid-channels`, { each });
    await qc.invalidateQueries({ queryKey: ["raid-channels", groupId] });
  });
  return (
    <div className="stack" style={{ gap: 8, borderTop: "1px dashed var(--line-2)", paddingTop: 12 }}>
      <h4 id="rch-title" className="gm-sec" style={{ margin: 0 }}>{t("Où vont les raids")}</h4>
      <fieldset className="ann" aria-labelledby="rch-title">
        <label><input type="radio" name={`rch-${groupId}`} checked={s.each} onChange={() => save(true)} />
          <b>{t("Un salon pour chaque raid")}</b>
          <small>{t("Le bot crée le salon du raid à côté de {channel} (même catégorie, mêmes droits), y pose l'annonce et le signale d'une ligne dans {channel}. Il le supprime 24 h après le raid, ou dès que le raid est supprimé.", { channel })}</small></label>
        <label><input type="radio" name={`rch-${groupId}`} checked={!s.each} onChange={() => save(false)} />
          <b>{t("Tous dans {channel}", { channel })}</b>
          <small>{t("Comme avant : une annonce par raid dans ce salon.")}</small></label>
      </fieldset>
      {s.open.length > 0 && <p className="ann-prev" style={{ margin: 0 }}>{t("Salons ouverts :")} {s.open.map((n, i) => <span key={n}>{i ? " · " : ""}<b>#{n}</b></span>)}</p>}
      {s.each && s.error && <div className="alert error" role="alert" style={{ margin: 0 }}>{t(RAID_CHANNEL_ERROR_TEXT[s.error], { channel })}</div>}
      <p className="hint" style={{ margin: 0 }}>{t("Le bot a besoin de « Gérer les salons » sur la catégorie de {channel}. Plus de salon à part par raid récurrent : chaque raid a le sien.", { channel })}</p>
    </div>
  );
}

/** Salon Discord des commandes d'artisanat (lot F) : même liaison par code que le salon des raids. */
export function OrdersChannel({ groupId, linked, name, hasDiscord, guard }: { groupId: string; linked: boolean; name: string | null; hasDiscord: boolean; guard: Guard }) {
  const game = useSite().game;
  const qc = useQueryClient();
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [wantCode, setWantCode] = useState(false);
  return (
    <section className="stack admin-sec" aria-labelledby="oc-title">
      <div className="row between">
        <h3 id="oc-title" style={{ margin: 0 }}>{t("Salon des commandes d'artisanat")}</h3>
        <ChannelTag linked={linked} name={name} />
      </div>
      <p className="hint" style={{ margin: 0 }}>{t("Facultatif. Le bot y poste chaque commande de l'onglet Artisans avec un bouton « Je m'en charge », et met le message à jour quand elle est prise ou faite.")}</p>
      {!hasDiscord && wantCode && <div className="alert info">{tx("Lie d'abord ton propre Discord dans {el} : le bot vérifie que c'est bien un officier qui tape la commande.", { el: <Link to="/account">{t("Compte & sécurité")}</Link> })}</div>}
      <div className="row">
        <button className="btn sm" type="button" onClick={() => { setWantCode(true); if (hasDiscord) void guard(async () => {
          setCode(await post<{ code: string; expiresAt: string }>(`/groups/${groupId}/discord/orders-code`));
        }); }}>{linked ? t("Changer de salon") : t("Générer un code de liaison")}</button>
        {linked && <button className="btn ghost sm" type="button" onClick={() => void guard(async () => {
          await del(`/groups/${groupId}/discord/orders`); setCode(null);
          await qc.invalidateQueries({ queryKey: ["group", groupId] });
        })}>{t("Délier le salon")}</button>}
      </div>
      {code && <LinkCodeBox key={code.code} game={game} code={code} intro={t("Dans le salon Discord des commandes, tape cette commande")} label={t("Commande de liaison du salon des commandes")} />}
    </section>
  );
}

/** Salon des sorties donjon (Forever) : facultatif, lié par code comme celui des commandes ; sans lui, le salon du groupe. */
export function OutingsChannel({ groupId, linked, name, hasDiscord, guard }: { groupId: string; linked: boolean; name: string | null; hasDiscord: boolean; guard: Guard }) {
  const qc = useQueryClient();
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [wantCode, setWantCode] = useState(false);
  return (
    <section className="stack admin-sec" aria-labelledby="sc-title">
      <div className="row between">
        <h3 id="sc-title" style={{ margin: 0 }}>{t("Salon des sorties")}</h3>
        <ChannelTag linked={linked} name={name} />
      </div>
      <p className="hint" style={{ margin: 0 }}>{linked
        ? t("Une annonce par sortie donjon, avec des boutons pour s'inscrire ; elle est effacée 2 h après l'heure de la sortie.")
        : t("Facultatif. Sans lui, les sorties vont dans le salon de la guilde.")}</p>
      {!hasDiscord && wantCode && <div className="alert info">{tx("Lie d'abord ton propre Discord dans {el} : le bot vérifie que c'est bien un officier qui tape la commande.", { el: <Link to="/account">{t("Compte & sécurité")}</Link> })}</div>}
      <div className="row">
        <button className="btn sm" type="button" onClick={() => { setWantCode(true); if (hasDiscord) void guard(async () => {
          setCode(await post<{ code: string; expiresAt: string }>(`/groups/${groupId}/discord/outings-code`));
        }); }}>{linked ? t("Changer de salon") : t("Générer un code de liaison")}</button>
        {linked && <button className="btn ghost sm" type="button" onClick={() => void guard(async () => {
          await del(`/groups/${groupId}/discord/outings`); setCode(null);
          await qc.invalidateQueries({ queryKey: ["group", groupId] });
        })}>{t("Délier le salon")}</button>}
      </div>
      {code && <LinkCodeBox key={code.code} game="forever" code={code} intro={t("Dans le salon Discord des sorties, tape cette commande")} label={t("Commande de liaison du salon des sorties")} />}
    </section>
  );
}

/**
 * Salon des sondages (Forever et Roster, demande de Flo du 27/11/2026) : facultatif, lié par code comme celui des
 * commandes. Lié, tous les sondages y vont ; sinon /sondage pose le sondage là où il est tapé, le site dans le salon Discord.
 */
export function PollsChannel({ groupId, linked, name, hasDiscord, guard }: { groupId: string; linked: boolean; name: string | null; hasDiscord: boolean; guard: Guard }) {
  const game = useSite().game;
  const qc = useQueryClient();
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [wantCode, setWantCode] = useState(false);
  return (
    <section className="stack admin-sec" aria-labelledby="pc-title">
      <div className="row between">
        <h3 id="pc-title" style={{ margin: 0 }}>{t("Salon des sondages")}</h3>
        <ChannelTag linked={linked} name={name} />
      </div>
      <p className="hint" style={{ margin: 0 }}>{linked
        ? t("Tous les sondages de la guilde y sont posés : /sondage et /dispos, où que la commande soit tapée, et ceux posés sur le site.")
        : t("Facultatif. Sans lui, /sondage et /dispos posent le sondage dans le salon où la commande est tapée, et ceux posés sur le site vont dans le salon Discord de la guilde.")}</p>
      {!hasDiscord && wantCode && <div className="alert info">{tx("Lie d'abord ton propre Discord dans {el} : le bot vérifie que c'est bien un officier qui tape la commande.", { el: <Link to="/account">{t("Compte & sécurité")}</Link> })}</div>}
      <div className="row">
        <button className="btn sm" type="button" onClick={() => { setWantCode(true); if (hasDiscord) void guard(async () => {
          setCode(await post<{ code: string; expiresAt: string }>(`/groups/${groupId}/discord/polls-code`));
        }); }}>{linked ? t("Changer de salon") : t("Générer un code de liaison")}</button>
        {linked && <button className="btn ghost sm" type="button" onClick={() => void guard(async () => {
          await del(`/groups/${groupId}/discord/polls`); setCode(null);
          await qc.invalidateQueries({ queryKey: ["group", groupId] });
          await qc.invalidateQueries({ queryKey: ["polls", groupId] });
        })}>{t("Délier le salon")}</button>}
      </div>
      {code && <LinkCodeBox key={code.code} game={game} code={code} intro={t("Dans le salon Discord des sondages, tape cette commande")} label={t("Commande de liaison du salon des sondages")}
        footer={<span className="small muted">{t("Les sondages en cours y sont déplacés dès que le salon est lié ; les sondages clos restent où ils sont.")}</span>} />}
    </section>
  );
}

/**
 * Salon des paris de la Taverne (17/12/2026) : facultatif, lié par code. Lié, chaque pari ouvert y a son message (carte,
 * cotes, boutons pour parier, « Mes parts ») ; sinon les paris restent sur le site.
 */
export function BetsChannel({ groupId, linked, name, hasDiscord, tavernOn, guard }: { groupId: string; linked: boolean; name: string | null; hasDiscord: boolean; tavernOn: boolean; guard: Guard }) {
  const game = useSite().game;
  const qc = useQueryClient();
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [wantCode, setWantCode] = useState(false);
  return (
    <section className="stack admin-sec" aria-labelledby="bc-title">
      <div className="row between">
        <h3 id="bc-title" style={{ margin: 0 }}>{t("Salon des paris")}</h3>
        <ChannelTag linked={linked} name={name} />
      </div>
      <p className="hint" style={{ margin: 0 }}>{linked
        ? t("Chaque pari ouvert de la Taverne y a son message : cotes, courbe et pot, des boutons pour parier et voir ses parts. On les crée et on les tranche sur le site.")
        : t("Facultatif. Sans lui, les paris de la Taverne se font sur le site seulement.")}
        {!tavernOn && ` ${t("La Taverne est coupée : rien n'y sera posté tant qu'elle ne sera pas allumée (Administration › Addon).")}`}</p>
      {!hasDiscord && wantCode && <div className="alert info">{tx("Lie d'abord ton propre Discord dans {el} : le bot vérifie que c'est bien un officier qui tape la commande.", { el: <Link to="/account">{t("Compte & sécurité")}</Link> })}</div>}
      <div className="row">
        <button className="btn sm" type="button" onClick={() => { setWantCode(true); if (hasDiscord) void guard(async () => {
          setCode(await post<{ code: string; expiresAt: string }>(`/groups/${groupId}/discord/bets-code`));
        }); }}>{linked ? t("Changer de salon") : t("Générer un code de liaison")}</button>
        {linked && <button className="btn ghost sm" type="button" onClick={() => void guard(async () => {
          await del(`/groups/${groupId}/discord/bets`); setCode(null);
          await qc.invalidateQueries({ queryKey: ["group", groupId] });
        })}>{t("Délier le salon")}</button>}
      </div>
      {code && <LinkCodeBox key={code.code} game={game} code={code} intro={t("Dans le salon Discord des paris, tape cette commande")} label={t("Commande de liaison du salon des paris")}
        footer={<span className="small muted">{t("Les paris en cours y sont reposés dès que le salon est lié ; ceux déjà tranchés restent où ils sont.")}</span>} />}
    </section>
  );
}

/** Qui peut créer les raids, les sorties et les sondages (site, /raid, /sortie, /sondage et /dispos) : les officiers, ou tous les membres. */
export function CreatorsSettings({ groupId, creators, guard }: { groupId: string; creators: { raids: Creators; outings: Creators; polls: Creators }; guard: Guard }) {
  const qc = useQueryClient();
  const forever = useSite().game === "forever";
  const save = (b: Partial<{ raids: Creators; outings: Creators; polls: Creators }>) => void guard(async () => {
    await put(`/groups/${groupId}/creators`, b);
    await qc.invalidateQueries({ queryKey: ["group", groupId] });
  });
  const seg = (label: string, value: Creators, on: (v: Creators) => void) => (
    <div className="seg" role="group" aria-label={label}>
      {([["officers", t("Officiers")], ["members", t("Tous les membres")]] as const).map(([k, l]) => (
        <button key={k} type="button" className={value === k ? "on" : ""} aria-pressed={value === k} onClick={() => value !== k && on(k)}>{l}</button>
      ))}
    </div>
  );
  return (
    <section className="stack admin-sec" aria-labelledby="cr-title">
      <h3 id="cr-title" style={{ margin: 0 }}>{forever ? t("Qui crée les raids, les sorties et les sondages") : t("Qui crée les raids et les sondages")}</h3>
      <div className="cr-set">
        <span>{t("Qui peut créer des raids")}</span>{seg(t("Qui peut créer des raids"), creators.raids, v => save({ raids: v }))}
        {forever && <><span>{t("Qui peut créer des sorties")}</span>{seg(t("Qui peut créer des sorties"), creators.outings, v => save({ outings: v }))}</>}
        <span>{t("Qui peut créer des sondages")}</span>{seg(t("Qui peut créer des sondages"), creators.polls, v => save({ polls: v }))}
      </div>
      <p className="hint" style={{ margin: 0 }}>
        {forever ? tx("Sur le site comme sur Discord ({raid}, {outing}, {poll} et {dates}).", { raid: "/raid", outing: "/sortie", poll: "/sondage", dates: "/dispos" })
          : tx("Sur le site comme sur Discord ({raid}, {poll} et {dates}).", { raid: "/raid", poll: "/sondage", dates: "/dispos" })}
        {forever && t(" Une sortie se modifie ou s'annule par son créateur et par les officiers.")} {t("Un raid se modifie par les officiers ; un raid récurrent se crée par les officiers.")}
        {" "}{t("Un sondage se clôt par son créateur et par les officiers.")}
      </p>
    </section>
  );
}

/**
 * Langue du bot (version anglaise, lot E6) : annonces des raids, des sorties et des commandes, MP et réponses aux boutons, pour
 * toute la guilde. Les annonces déjà publiées sont redessinées dans la nouvelle langue.
 */
export function BotLanguage({ groupId, lang, guard }: { groupId: string; lang: "fr" | "en"; guard: Guard }) {
  const qc = useQueryClient();
  const forever = useSite().game === "forever";
  const save = (v: "fr" | "en") => void guard(async () => {
    await put(`/groups/${groupId}/lang`, { lang: v });
    await qc.invalidateQueries({ queryKey: ["group", groupId] });
  });
  return (
    <section className="stack admin-sec" aria-labelledby="bl-title">
      <h3 id="bl-title" style={{ margin: 0 }}>{t("Langue du bot")}</h3>
      <div>
        <div className="seg" role="group" aria-label={t("Langue du bot")}>
          {(["fr", "en"] as const).map(k => (
            <button key={k} type="button" lang={k} className={lang === k ? "on" : ""} aria-pressed={lang === k} onClick={() => lang !== k && save(k)}>{BOT_LANG[k]}</button>
          ))}
        </div>
      </div>
      <p className="hint" style={{ margin: 0 }}>
        {forever ? t("Annonces des raids, des sorties et des commandes, messages privés et réponses du bot, pour toute la guilde.")
          : t("Annonces des raids et des commandes, messages privés et réponses du bot, pour toute la guilde.")}
        {" "}{t("Les annonces déjà publiées passent dans la nouvelle langue en quelques secondes. Hors des salons de la guilde, le bot répond dans la langue du Discord de chacun.")}
      </p>
    </section>
  );
}

/** Relance en MP des membres qui n'ont pas répondu (lot D2), et liste envoyée aux officiers. */
export function NudgeSettings({ groupId, linked, guard }: { groupId: string; linked: boolean; guard: Guard }) {
  const qc = useQueryClient();
  type S = { hours: 24 | 48 | 72 | null; officers: boolean };
  const q = useQuery({ queryKey: ["nudge-settings", groupId], queryFn: () => get<{ settings: S }>(`/groups/${groupId}/nudge-settings`) });
  const s = q.data?.settings;
  if (!s) return null;
  const save = (b: Partial<S>) => void guard(async () => {
    await put(`/groups/${groupId}/nudge-settings`, b);
    await qc.invalidateQueries({ queryKey: ["nudge-settings", groupId] });
  });
  return (
    <div className="stack" style={{ gap: 8, borderTop: "1px dashed var(--line-2)", paddingTop: 12 }}>
      <h4 style={{ margin: 0 }}>{t("Relances")}</h4>
      <div className="rr-set">
        <label className="row" style={{ gap: 8 }}>
          <input type="checkbox" checked={s.hours !== null} disabled={!linked} onChange={e => save({ hours: e.target.checked ? 48 : null })} />
          {t("Relancer en MP ceux qui n'ont pas répondu")}</label>
        <select aria-label={t("Délai de la relance")} value={s.hours ?? ""} disabled={!linked || s.hours === null} onChange={e => save({ hours: Number(e.target.value) as 24 | 48 | 72 })}>
          {s.hours === null && <option value="">—</option>}
          <option value={24}>{t("24 h avant")}</option><option value={48}>{t("48 h avant")}</option><option value={72}>{t("72 h avant")}</option>
        </select>
        <label className="row" style={{ gap: 8 }}>
          <input type="checkbox" checked={s.officers} disabled={!linked || s.hours === null} onChange={e => save({ officers: e.target.checked })} />
          {t("Prévenir les officiers (liste des sans-réponse en MP)")}</label>
      </div>
      <p className="hint" style={{ margin: 0 }}>
        {t("Une relance automatique par raid, aux membres sans aucune réponse qui ont lié leur Discord. Sur la page d'un raid, « Relancer maintenant » est possible une fois par heure, et la compo assistée propose « Demander » pour inviter un joueur précis.")}{!linked && t(" Il faut d'abord lier un salon.")}
      </p>
    </div>
  );
}
