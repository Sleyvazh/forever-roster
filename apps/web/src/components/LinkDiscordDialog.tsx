import type { GuildChar, GuildMembersResponse } from "@forever/game-data";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { ApiError, get, linkable, post, type DiscordGuest } from "../api";
import { useGameText } from "../gameText";
import { useGuildMembers } from "../guild";
import { t, tn, tx } from "../i18n";
import { CharName } from "./CharName";
import { DialogHead, Modal } from "./Dialog";
import { refreshLinked, shortDate } from "./GroupMembers";
import { ClassDot } from "./Outings";

/**
 * Inscrits Discord sans compte (16/12/2026, maquette-discord-sans-compte ①) : un officier lie un inscrit libre (✱) à son perso
 * de la liste du jeu. Le site lui crée un compte sans connexion (ou reprend celui d'une autre guilde), avec son Discord et les
 * fiches cochées ; ses ✱ de la guilde passent sur ce compte. Si ce Discord est celui d'un membre, ses ✱ vont sur son compte.
 * Si le perso choisi est à un membre qui a un vrai compte mais n'a pas lié son Discord (maquette-rattacher-compte), ses ✱ vont
 * sur ce compte, sans lier le Discord.
 * Routes : GET /groups/:id/discord-guests, POST …/discord-guests/:discordUserId/link { guids }, …/adopt et …/attach { userId }.
 * CharPicker et AltsBlock servent aussi à ③ (« Créer sa fiche… ») et à « Créer la fiche d'un autre perso… » (Membres).
 */

export const useDiscordGuests = (groupId: string, enabled = true) =>
  useQuery({ queryKey: ["discord-guests", groupId], queryFn: () => get<{ guests: DiscordGuest[] }>(`/groups/${groupId}/discord-guests`), enabled });

const errorOf = (e: unknown) => (e instanceof ApiError ? e.message : t("Action impossible."));

/** « Discord : Gorrak_77 · inscrit à 4 raids depuis le 2 déc. » */
export function guestLine(g: DiscordGuest) {
  const since = shortDate(g.firstAt);
  return `${t("Discord : {name}", { name: g.name })} · ${g.raids
    ? tn(g.raids, "inscrit à {n} raid depuis le {date}", "inscrit à {n} raids depuis le {date}", { date: since })
    : t("inscrit depuis le {date}", { date: since })}`;
}

/**
 * Pourquoi un perso est grisé : il a déjà une fiche sur le site, ou il est à un joueur qui a un compte (même déclaré, sans
 * fiche : on ne prend jamais le perso d'un autre). `self` : le compte à qui on crée la fiche (ses propres persos restent libres).
 */
export function takenText(data: GuildMembersResponse, c: GuildChar, self?: string): string | null {
  const acc = c.player ? data.players.find(p => p.key === c.player)?.account ?? null : null;
  const name = acc?.displayName ?? "";
  if (c.fiche) return !acc ? t("a déjà une fiche sur le site") : acc.placeholder ? t("fiche de {name} (sans compte)", { name }) : t("fiche de {name} (a un compte)", { name });
  if (c.player?.startsWith("u:") && c.player !== `u:${self ?? ""}`) {
    return !acc ? t("joueur qui a un compte") : acc.placeholder ? t("joueur : {name} (sans compte)", { name }) : t("joueur : {name} (a un compte)", { name });
  }
  return null;
}

/**
 * Le membre de la guilde du site, avec un vrai compte (pas un compte sans connexion), à qui est ce perso : par sa fiche ou par
 * son joueur dans Membres. Un joueur de la liste n'a de compte que s'il est membre de la guilde du site.
 */
export function memberAccountOf(data: GuildMembersResponse, c: GuildChar) {
  const acc = c.player?.startsWith("u:") ? data.players.find(p => p.key === c.player)?.account ?? null : null;
  return acc && !acc.placeholder ? acc : null;
}

const SHOWN = 50;

/**
 * Recherche dans les persos de la liste du jeu (persos actifs) : ceux de la classe `cls` d'abord, puis du plus haut niveau au
 * plus bas. Un perso pris (takenText) est grisé. `hide` : persos à ne pas proposer (les alts du perso choisi, cochés à part).
 * `attach` (① seulement) : le perso d'un membre qui a un vrai compte se choisit, avec « compte de {name} ».
 */
export function CharPicker({ data, cls, value, onChange, self, hide, label, attach }: {
  data: GuildMembersResponse; cls?: string | null; value: string | null; onChange: (guid: string) => void; self?: string; hide?: ReadonlySet<string>; label: string; attach?: boolean;
}) {
  const gt = useGameText();
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const list = data.chars
    .filter(c => !hide?.has(c.guid) && (!needle || c.name.toLowerCase().includes(needle)))
    .sort((a, b) => Number(b.cls === cls && !!cls) - Number(a.cls === cls && !!cls) || b.level - a.level || a.name.localeCompare(b.name));
  const shown = list.slice(0, SHOWN);
  return (
    <div className="stack" style={{ gap: 6 }}>
      <label className="lbl" htmlFor="ld-q">{label}</label>
      <input id="ld-q" type="search" placeholder={t("Chercher un perso…")} value={q} onChange={e => setQ(e.target.value)} />
      <ul className="gd-list" aria-label={t("Persos de la guilde")}>
        {shown.map(c => {
          const member = attach ? memberAccountOf(data, c) : null;
          const taken = member ? null : takenText(data, c, self);
          const clsName = c.cls ? gt.cls(c.cls) : t("Classe inconnue");
          return (
            <li key={c.guid}><label className="gd-opt">
              <input type="radio" name="ld-char" value={c.guid} checked={value === c.guid} disabled={!!taken} onChange={() => onChange(c.guid)} />
              <ClassDot cls={c.cls} />
              <span className="t"><span className="nm"><CharName name={c.name} cls={c.cls} /><span className="lvn">{c.level}</span>
                {member && <span className="gd-acc">{t("compte de {name}", { name: member.displayName })}</span>}</span>
                <small>{member ? `${clsName} · ${c.fiche ? t("fiche de {name}, membre de la guilde", { name: member.displayName }) : t("joueur : {name}, membre de la guilde", { name: member.displayName })}`
                  : taken ? `${clsName} · ${taken}` : [clsName, c.rank, t("pas de fiche sur le site")].filter(Boolean).join(" · ")}</small></span>
            </label></li>
          );
        })}
        {!list.length && <li className="muted small">{t("Aucun perso ne correspond.")}</li>}
      </ul>
      {list.length > shown.length && <p className="hint" style={{ margin: 0 }}>{tn(list.length - shown.length, "{n} autre perso : affine la recherche.", "{n} autres persos : affine la recherche.")}</p>}
    </div>
  );
}

/** Ses autres persos : les persos du même joueur de la guilde (Membres) que `guid`, sans fiche. */
export function siblingsOf(data: GuildMembersResponse, guid: string | null): GuildChar[] {
  const c = guid ? data.chars.find(x => x.guid === guid) : undefined;
  const p = c?.player ? data.players.find(x => x.key === c.player) : undefined;
  if (!c || !p) return [];
  const byGuid = new Map(data.chars.map(x => [x.guid, x]));
  return [p.main, ...p.alts].filter(g => g !== c.guid).map(g => byGuid.get(g)).filter((x): x is GuildChar => !!x && !x.fiche);
}

/** « Ses autres persos (alts rattachés dans Membres) » : cochés d'office ; `off` : ceux que l'officier a décochés. */
export function AltsBlock({ list, off, onToggle }: { list: GuildChar[]; off: ReadonlySet<string>; onToggle: (guid: string) => void }) {
  const gt = useGameText();
  if (!list.length) return null;
  return (
    <div className="stack" style={{ gap: 4 }} role="group" aria-labelledby="ld-alts">
      <p className="gd-group" id="ld-alts">{t("Ses autres persos (alts rattachés dans Membres)")}</p>
      {list.map(a => (
        <label key={a.guid} className="gd-opt">
          <input type="checkbox" checked={!off.has(a.guid)} onChange={() => onToggle(a.guid)} />
          <ClassDot cls={a.cls} />
          <span className="t"><span className="nm"><CharName name={a.name} cls={a.cls} /><span className="lvn">{a.level}</span></span>
            <small>{a.cls ? gt.cls(a.cls) : t("Classe inconnue")} · {t("créer aussi sa fiche")}</small></span>
        </label>
      ))}
    </div>
  );
}

/** Alts cochés d'office, que l'officier peut décocher : ensemble des décochés et son interrupteur. */
export function useAltsOff() {
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const toggle = (g: string) => setOff(s => { const n = new Set(s); if (n.has(g)) n.delete(g); else n.add(g); return n; });
  return { off, toggle };
}

/** ① « Lier <pseudo> à son perso » : depuis l'inscription ✱ d'un raid (officiers). `cls` : la classe de l'inscription. */
export function LinkDiscordDialog({ groupId, discordUserId, cls, onClose }: { groupId: string; discordUserId: string; cls?: string; onClose: () => void }) {
  const qc = useQueryClient();
  const guests = useDiscordGuests(groupId);
  const guild = useGuildMembers(groupId);
  const [guid, setGuid] = useState<string | null>(null);
  const alts = useAltsOff();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const data = guild.data;
  const guest = guests.data?.guests.find(g => g.discordUserId === discordUserId);
  const c = data && guid ? data.chars.find(x => x.guid === guid) ?? null : null;
  // Un Discord qu'aucun compte ne porte : le perso choisi peut être celui d'un membre qui n'a pas lié son Discord
  const member = data && c && guest && !guest.account ? memberAccountOf(data, c) : null;
  const siblings = useMemo(() => (data && !member ? siblingsOf(data, guid) : []), [data, guid, member]);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null);
    try { await fn(); await refreshLinked(qc, groupId); onClose(); }
    catch (x) { setErr(errorOf(x)); setBusy(false); }
  };
  const shell = (title: string, sub: ReactNode, body: ReactNode, action?: ReactNode) => (
    <Modal label="ld-t" onClose={onClose}>
      <form onSubmit={e => e.preventDefault()}>
        <DialogHead id="ld-t" title={title} sub={sub} onClose={onClose} />
        {body}
        {err && <div className="alert error" role="alert">{err}</div>}
        <div className="row sg-actions">
          <button type="button" className="btn ghost" onClick={onClose}>{action ? t("Annuler") : t("Fermer")}</button>
          {action}
        </div>
      </form>
    </Modal>
  );

  if (!guests.data || !data) {
    const failed = guests.error || guild.error;
    return shell(t("Lier à son perso"), undefined, <p className="muted" style={{ margin: 0 }}>{failed ? errorOf(failed) : t("Chargement…")}</p>);
  }
  if (!guest) return shell(t("Lier à son perso"), undefined, <p style={{ margin: 0 }}>{t("Ce Discord n'a plus d'inscription libre dans la guilde.")}</p>);
  const title = t("Lier {name} à son perso", { name: guest.name });
  const sub = guestLine(guest);
  const acc = guest.account;

  // Le Discord d'un membre de la guilde (lié par OAuth, ou son compte sans connexion) : ses ✱ vont sur son compte
  if (acc?.member) {
    return shell(t("Ce Discord est celui de {name}", { name: acc.displayName }), sub,
      <p className="ld-note">{t("Ses inscriptions libres de la guilde (✱) passent sur son compte, avec son perso de la même classe. Noté au journal de la guilde.")}</p>,
      <button type="button" className="btn primary" disabled={busy} onClick={() => void run(() => post(`/groups/${groupId}/discord-guests/${discordUserId}/adopt`))}>{t("Rattacher ses inscriptions libres à son compte")}</button>);
  }
  // Un vrai compte du site qui n'est pas dans la guilde
  if (!linkable(guest)) return shell(title, sub, <div className="alert info">{t("Ce Discord a un compte sur le site : invite-le dans la guilde.")}</div>);

  // Pas encore de liste du jeu : rien à lier
  if (!data.link) {
    return shell(title, sub, <p style={{ margin: 0 }}><b>{t("Pas encore de liste de guilde")}</b> · {t("Elle arrive à la première synchro d'un officier de la guilde qui a l'addon à jour, puis se tient à jour toute seule.")}</p>);
  }
  const picked = siblings.filter(a => !alts.off.has(a.guid));
  const fiches = picked.length ? t("ces fiches") : t("cette fiche");
  const help = !c ? <p className="hint" style={{ margin: 0 }}>{t("Choisis son perso : ses autres persos rattachés dans Membres suivront.")}</p>
    : member ? <AttachNote name={member.displayName} char={c.name} raids={guest.raids} />
    : acc?.placeholder
      ? <p className="ld-note">{tx("Ce Discord a déjà un {account} « {name} », créé dans une autre guilde : il entre dans celle-ci avec {fiches}. Ses inscriptions depuis Discord, passées et à venir, prennent {char} ; sa présence et son butin comptent comme pour un membre. Noté au journal de la guilde.",
        { account: <b>{t("compte sans connexion")}</b>, name: acc.displayName, fiches, char: c.firstName })}</p>
      : <p className="ld-note">{tx("Le site crée pour lui un {account} « {name} », avec son Discord et {fiches}. Ses inscriptions depuis Discord, passées et à venir, prennent {name} ; sa présence et son butin comptent comme pour un membre. S'il crée un jour son compte et lie son Discord, il récupère tout. Noté au journal de la guilde.",
        { account: <b>{t("compte sans connexion")}</b>, name: c.firstName, fiches })}</p>;
  const link = () => { if (c) void run(() => post(`/groups/${groupId}/discord-guests/${discordUserId}/link`, { guids: [c.guid, ...picked.map(a => a.guid)] })); };
  const attach = () => { if (member) void run(() => post(`/groups/${groupId}/discord-guests/${discordUserId}/attach`, { userId: member.userId })); };
  return shell(title, sub, <>
    <CharPicker data={data} cls={cls} value={guid} onChange={setGuid} hide={new Set(siblings.map(a => a.guid))} label={t("Son perso dans la liste de la guilde")} attach={!acc} />
    {!member && <AltsBlock list={siblings} off={alts.off} onToggle={alts.toggle} />}
    {help}
  </>, member
    ? <button type="button" className="btn primary" disabled={busy} onClick={() => attach()}>{t("Rattacher au compte de {name}", { name: member.displayName })}</button>
    : <button type="button" className="btn primary" disabled={!c || busy} onClick={() => link()}>{c ? t("Lier à {name}", { name: c.firstName }) : t("Lier")}</button>);
}

/**
 * Le perso choisi est à un membre qui a un compte, sans son Discord : ses inscriptions faites depuis ce Discord (`raids` : ses
 * raids) passent sur son compte ; ses prochains clics sur Discord restent ✱ tant qu'il n'a pas lié son Discord.
 */
function AttachNote({ name, char, raids }: { name: string; char: string; raids: number }) {
  const vars = { name, char, account: <b>{t("son compte")}</b> };
  return (
    <p className="ld-note">{raids === 1
      ? tx("{name} a un compte sur le site, mais son Discord n'y est pas lié. Sa {count} faite depuis ce Discord passe sur {account}, avec {char} (ou son perso de la même classe). Ses prochains clics sur Discord resteront ✱ tant qu'il n'a pas lié son Discord dans Compte & sécurité. Noté au journal de la guilde.",
        { ...vars, count: <b>{t("seule inscription")}</b> })
      : raids
        ? tx("{name} a un compte sur le site, mais son Discord n'y est pas lié. Ses {count} faites depuis ce Discord passent sur {account}, avec {char} (ou son perso de la même classe). Ses prochains clics sur Discord resteront ✱ tant qu'il n'a pas lié son Discord dans Compte & sécurité. Noté au journal de la guilde.",
          { ...vars, count: <b>{t("{n} inscriptions", { n: raids })}</b> })
        // Pas de raid : des sorties ou des votes
        : tx("{name} a un compte sur le site, mais son Discord n'y est pas lié. Ses inscriptions et votes faits depuis ce Discord passent sur {account}, avec {char} (ou son perso de la même classe). Ses prochains clics sur Discord resteront ✱ tant qu'il n'a pas lié son Discord dans Compte & sécurité. Noté au journal de la guilde.", vars)}</p>
  );
}
