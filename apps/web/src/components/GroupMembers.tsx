import { ATTENDED, classColor, type AttendanceStatus } from "@forever/game-data";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { del, get, patch, put, type Character, type GroupDetail, type GroupRole, type Member } from "../api";
import { roleLabel } from "../i18n/game";
import { Portrait } from "./ImageUpload";
import { PlayerSheet } from "./PlayerSheet";
import { RowMenu } from "./RowMenu";
import { GUILD_QUERY_ROOTS } from "../guild";
import { dateLocale, t } from "../i18n";

type Guard = (fn: () => Promise<unknown>) => Promise<void>;
/** « 9 nov. », avec l'année si ce n'est pas celle-ci (« 9 nov. 2025 ») : dates courtes (refonte du 09/11). */
export const shortDate = (iso: string) => {
  const d = new Date(iso);
  return new Intl.DateTimeFormat(dateLocale(), { day: "numeric", month: "short", ...(d.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) }).format(d);
};
const RANK: Record<GroupRole, number> = { member: 0, officer: 1, owner: 2 };

/**
 * Le propriétaire nomme et rétrograde les officiers et transfère la guilde ; on retire un membre de rang inférieur ; les officiers
 * et le propriétaire nomment les banquiers (guildes Forever : un membre, ou quelqu'un resté banquier après un changement de rang).
 * Un compte sans connexion (16/12/2026) n'a ni rôle ni banquier : on peut seulement le supprimer.
 */
export const siteRights = (myRole: GroupRole, myId: string | undefined, m: Pick<Member, "userId" | "role" | "banker" | "bookmaker" | "placeholder">) => ({
  role: myRole === "owner" && m.userId !== myId && !m.placeholder,
  remove: m.userId !== myId && RANK[myRole] > RANK[m.role],
  banker: RANK[myRole] >= 1 && (m.role === "member" || m.banker) && !m.placeholder,
  /** Paris de la Taverne (16/12/2026) : les officiers nomment les bookmakers parmi les membres (pas un compte sans connexion). */
  bookmaker: RANK[myRole] >= 1 && (m.role === "member" || m.bookmaker) && !m.placeholder,
  /** Paris en or (17/12/2026) : les officiers nomment le caissier, n'importe quel membre qui a un vrai compte. */
  cashier: RANK[myRole] >= 1 && !m.placeholder,
});
/** Après le lien d'un inscrit Discord, un rattachement ou un retrait : la guilde, ses membres, ses fiches et ses raids sont à relire. */
export const refreshLinked = (qc: QueryClient, groupId: string) => Promise.all([
  ...GUILD_QUERY_ROOTS.map(k => qc.invalidateQueries({ queryKey: [k, groupId] })),
  ...[["discord-guests", groupId], ["group", groupId], ["group-chars", groupId], ["raids", groupId], ["attendance", groupId], ["raid"], ["reach"], ["week"]]
    .map(queryKey => qc.invalidateQueries({ queryKey })),
]);
/** Retirer un compte sans connexion : ses inscriptions redeviennent ✱ (DELETE /groups/:id/placeholders/:userId). */
export const placeholderRemoveText = (name: string) =>
  t("Supprimer le compte sans connexion de {name} ? Ses inscriptions redeviennent des inscriptions Discord sans compte (✱). Ses fiches de la guilde sont supprimées, et les corrections du compte du butin de ses persos sont perdues.", { name });

/** La Taverne est allumée (détail de la guilde, déjà chargé par la page) : le rôle Bookmaker n'a de sens que dans ce cas. */
export const useTavernOn = (groupId: string) =>
  useQuery({ queryKey: ["group", groupId], queryFn: () => get<GroupDetail>(`/groups/${groupId}`) }).data?.group.tavernEnabled ?? false;

/** Le caissier des paris en or (détail de la guilde, déjà chargé par la page). */
export const useGoldCashier = (groupId: string) =>
  useQuery({ queryKey: ["group", groupId], queryFn: () => get<GroupDetail>(`/groups/${groupId}`) }).data?.group.goldCashierId ?? null;
/** « Nommer caissier » / « Retirer le rôle de caissier » : un seul caissier, nommer quelqu'un remplace l'ancien. */
export const setCashierOf = (groupId: string, m: Member, cashier: boolean) => put(`/groups/${groupId}/members/${m.userId}/cashier`, { cashier });

/** « Nommer bookmaker » / « Retirer bookmaker » ; la page se recharge par l'événement « group ». */
export const setBookmakerOf = (groupId: string, m: Member, bookmaker: boolean) => put(`/groups/${groupId}/members/${m.userId}/bookmaker`, { bookmaker });

/**
 * Comptes de la guilde du site (onglet Membres de Roster ; sur Forever, sous la liste du jeu) : main, rôle, présence,
 * fiche du joueur, rôles du site et retrait. `only` : seulement ces comptes. `bankers` (guildes Forever) : le rôle « Banquier »,
 * qui traite les demandes de retrait de la banque, se voit et se donne depuis le menu « … ».
 */
export function SiteMembers({ groupId, members, myRole, myId, guard, only, hint, bankers }: {
  groupId: string; members: Member[]; myRole: GroupRole; myId?: string; guard: Guard; only?: ReadonlySet<string>; hint?: string; bankers?: boolean;
}) {
  const qc = useQueryClient();
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["group", groupId] }), qc.invalidateQueries({ queryKey: ["guild", groupId] })]);
  const [sheet, setSheet] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ userId: string; action: "owner" | "remove" } | null>(null);
  // Main de chaque joueur dans la guilde (à la place de Battle.net, presque toujours vide)
  const charsQ = useQuery({ queryKey: ["group-chars", groupId], queryFn: () => get<{ characters: Character[] }>(`/groups/${groupId}/characters`) });
  const mainOf = new Map((charsQ.data?.characters ?? []).filter(c => c.isMain).map(c => [c.userId, c]));
  // Présence sur les derniers raids relevés (lot F) : un raid compte si l'un de ses persos y était (banc compris)
  const attQ = useQuery({ queryKey: ["attendance", groupId], queryFn: () => get<{ raids: { id: string }[]; characters: { userId: string; cells: (AttendanceStatus | null)[] }[] }>(`/groups/${groupId}/attendance`) });
  const nRaids = attQ.data?.raids.length ?? 0;
  const presence = (userId: string) => {
    const mine = (attQ.data?.characters ?? []).filter(c => c.userId === userId);
    return Array.from({ length: nRaids }, (_, i) => mine.some(c => { const s = c.cells[i]; return !!s && ATTENDED.includes(s); })).filter(Boolean).length;
  };
  const setRole = (m: Member, role: GroupRole) => guard(async () => { await patch(`/groups/${groupId}/members/${m.userId}`, { role }); setConfirm(null); await refresh(); });
  const remove = (m: Member) => guard(async () => {
    await del(m.placeholder ? `/groups/${groupId}/placeholders/${m.userId}` : `/groups/${groupId}/members/${m.userId}`);
    setConfirm(null);
    await (m.placeholder ? refreshLinked(qc, groupId) : refresh());
  });
  const setBanker = (m: Member, banker: boolean) => guard(async () => { await put(`/groups/${groupId}/members/${m.userId}/banker`, { banker }); await refresh(); });
  const tavernOn = useTavernOn(groupId);
  const setBookmaker = (m: Member, on: boolean) => guard(async () => { await setBookmakerOf(groupId, m, on); await refresh(); });
  const cashierId = useGoldCashier(groupId);
  const setCashier = (m: Member, on: boolean) => guard(async () => { await setCashierOf(groupId, m, on); await refresh(); });
  const list = only ? members.filter(m => only.has(m.userId)) : members;
  return (
    <div className="stack">
    {hint && <p className="hint" style={{ margin: 0 }}>{hint}</p>}
    <div className="tscroll"><table className="data mb-table">
      <thead><tr><th>{t("Joueur")}</th><th>{t("Main")}</th><th>{t("Rôle")}</th><th title={nRaids ? t("Sur les {n} derniers raids relevés par l'addon", { n: nRaids }) : undefined}>{t("Présence")}</th><th>{t("Depuis")}</th><th /></tr></thead>
      <tbody>{list.map(m => {
        const main = mainOf.get(m.userId);
        const rights = siteRights(myRole, myId, m);
        // Caissier : même Taverne coupée, la caisse continue (relecture finale du 17/12)
        const isCashier = cashierId === m.userId;
        const can = { ...rights, banker: !!bankers && rights.banker, bookmaker: tavernOn && rights.bookmaker, cashier: (tavernOn || isCashier || !!cashierId) && rights.cashier };
        const asking = confirm?.userId === m.userId ? confirm.action : null;
        return (
        <tr key={m.userId} className={[sheet === m.userId ? "ps-sel" : "", m.userId === myId ? "me" : ""].filter(Boolean).join(" ") || undefined}>
          <td><span className="with-icon" style={{ gap: 8 }}><span className="avatar" style={{ width: 26, height: 26 }}><Portrait id={m.avatarId} size={26} fallback={<span className="small">{m.displayName[0]}</span>} /></span>
            <button type="button" className="ps-link stretch" aria-expanded={sheet === m.userId} onClick={() => setSheet(s => (s === m.userId ? null : m.userId))}>{m.displayName}</button>{m.userId === myId && <span className="tag gold">{t("Toi")}</span>}
            {m.placeholder && <span className="tag" title={t("Compte sans connexion créé par un officier")}>{t("sans compte")}</span>}</span></td>
          <td>{main ? <b style={{ color: classColor(main.cls) }}>{main.name}</b> : <span className="muted">—</span>}</td>
          <td>{m.role === "member" ? (bankers && m.banker) || (tavernOn && m.bookmaker) || isCashier
            ? <span className="row" style={{ gap: 4 }}>{bankers && m.banker && <span className="tag">{t("Banquier")}</span>}{tavernOn && m.bookmaker && <span className="tag">{t("Bookmaker")}</span>}{isCashier && <span className="tag gold">{t("Caissier")}</span>}</span>
            : <span className="muted">{roleLabel(m.role)}</span> : <span className="row" style={{ gap: 4 }}><span className={`tag ${m.role === "owner" ? "gold" : ""}`}>{roleLabel(m.role)}</span>{isCashier && <span className="tag gold">{t("Caissier")}</span>}</span>}</td>
          <td className="nowrap">{nRaids ? (() => { const n = presence(m.userId), pct = Math.round(n / nRaids * 100); return <><span className="rl-bar" aria-hidden="true"><i style={{ width: `${pct}%` }} className={pct < 50 ? "low" : ""} /></span><span className="num small">{n}/{nRaids}</span></>; })() : <span className="muted">—</span>}</td>
          <td className="nowrap" title={new Date(m.joinedAt).toLocaleString(dateLocale())}>{shortDate(m.joinedAt)}</td>
          <td className="mb-act">
            {asking === "owner" && <span className="row small">{t("Lui donner la guilde ? Tu deviens officier.")} <button type="button" className="btn danger sm" onClick={() => void setRole(m, "owner")}>{t("Transférer")}</button><button type="button" className="btn ghost sm" onClick={() => setConfirm(null)}>{t("Annuler")}</button></span>}
            {asking === "remove" && (m.placeholder
              ? <span className="row small">{placeholderRemoveText(m.displayName)} <button type="button" className="btn danger sm" onClick={() => void remove(m)}>{t("Supprimer")}</button><button type="button" className="btn ghost sm" onClick={() => setConfirm(null)}>{t("Annuler")}</button></span>
              : <span className="row small">{t("Retirer {name} ?", { name: m.displayName })} <button type="button" className="btn danger sm" onClick={() => void remove(m)}>{t("Retirer")}</button><button type="button" className="btn ghost sm" onClick={() => setConfirm(null)}>{t("Annuler")}</button></span>)}
            {!asking && (can.role || can.remove || can.banker || can.bookmaker || can.cashier) && (
              <RowMenu label={t("Actions pour {name}", { name: m.displayName })}>{close => <>
                {can.role && m.role === "member" && <button type="button" role="menuitem" onClick={() => { close(); void setRole(m, "officer"); }}>{t("Nommer officier")}</button>}
                {can.role && m.role === "officer" && <button type="button" role="menuitem" onClick={() => { close(); void setRole(m, "member"); }}>{t("Repasser membre")}</button>}
                {can.banker && <button type="button" role="menuitem" onClick={() => { close(); void setBanker(m, !m.banker); }}>{m.banker ? t("Retirer banquier") : t("Nommer banquier")}</button>}
                {can.bookmaker && <button type="button" role="menuitem" onClick={() => { close(); void setBookmaker(m, !m.bookmaker); }}>{m.bookmaker ? t("Retirer bookmaker") : t("Nommer bookmaker")}</button>}
                {can.cashier && <button type="button" role="menuitem" onClick={() => { close(); void setCashier(m, !isCashier); }}>{isCashier ? t("Retirer le rôle de caissier") : t("Nommer caissier")}</button>}
                {can.role && <button type="button" role="menuitem" onClick={() => { close(); setConfirm({ userId: m.userId, action: "owner" }); }}>{t("Transférer la propriété…")}</button>}
                {can.remove && <button type="button" role="menuitem" className="bad" onClick={() => { close(); setConfirm({ userId: m.userId, action: "remove" }); }}>{m.placeholder ? t("Supprimer ce compte sans connexion…") : t("Retirer de la guilde…")}</button>}
              </>}</RowMenu>
            )}
          </td>
        </tr>
        );
      })}</tbody>
    </table></div>
    {sheet && <PlayerSheet key={sheet} groupId={groupId} userId={sheet} officer={myRole !== "member"} onClose={() => setSheet(null)} />}
    </div>
  );
}
