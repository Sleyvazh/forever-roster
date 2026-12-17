import { GOLD, moneyParts, type BetSide } from "@forever/game-data";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { get, post, put, type Member } from "../api";
import { dayMonth } from "../guild";
import { dateLocale, t, tn, tx } from "../i18n";
import type { Guard } from "./AdminSections";
import { CharName } from "./CharName";

/**
 * Caisse en or des paris (17/12/2026, maquette or-site-caisse) : le caissier note les dépôts, paie les retraits et règle les
 * plafonds ; les officiers et le propriétaire lisent. Données : GET /groups/:id/tavern/gold/caisse (montants en cuivre).
 */
interface Who { userId: string; name: string; cls: string }
type CaisseLog =
  | { kind: "deposit" | "deposit_cancelled" | "withdrawal_paid"; at: string; moveId: string; who: Who; amount: number; canCancel: boolean }
  | { kind: "bet_resolved" | "bet_cancelled"; at: string; betId: string; question: string; outcome: BetSide | null; pot: number; winners: number; refunded: boolean };
interface CaissePage {
  cashier: Who | null; canAct: boolean; limits: { maxStake: number; maxBalance: number };
  mustHold: number; available: number; engaged: number; toPay: number; kept: number;
  requests: { id: string; who: Who; amount: number; at: string }[];
  wallets: { who: Who; available: number; engaged: number; requested: number; deposited: number; former: boolean }[];
  log: CaisseLog[];
}

export const BLIZZARD_NOTE = () => t("Blizzard ne prend pas en charge les jeux d'argent : une perte n'est jamais remboursée par le support.");
const nf = () => new Intl.NumberFormat(dateLocale());
/** « 38 po 82 pa 97 pc » ; `approx` : arrondi au pa inférieur (« 38 po 82 pa »), pour une estimation. Pièces à zéro omises. */
export function goldText(copper: number, approx = false) {
  const { g, s, c } = moneyParts(Math.max(0, Math.round(copper)));
  return [g && t("{n} po", { n: nf().format(g) }), s && t("{n} pa", { n: s }), !approx && c && t("{n} pc", { n: c })].filter(Boolean).join(" ") || t("{n} po", { n: 0 });
}
const hm = (iso: string) => new Date(iso).toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" });
const when = (iso: string) => `${dayMonth(iso)} ${hm(iso)}`;
export const goldKeys = (groupId: string) => [["gold-caisse", groupId], ["gold", groupId], ["bets", groupId], ["group", groupId]] as const;
/** Un compte supprimé garde sa place dans les comptes, sans nom (userId vide). */
const WhoName = ({ w }: { w: Who }) => (w.userId ? <CharName name={w.name} cls={w.cls} /> : <i>{t("compte supprimé")}</i>);

export function TavernCaisse({ groupId, members, guard }: { groupId: string; members: Member[]; guard: Guard }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["gold-caisse", groupId], queryFn: () => get<CaissePage>(`/groups/${groupId}/tavern/gold/caisse`), retry: false });
  const refresh = () => Promise.all(goldKeys(groupId).map(queryKey => qc.invalidateQueries({ queryKey })));
  const act = (fn: () => Promise<unknown>) => guard(async () => { await fn(); await refresh(); });
  const back = <Link className="btn" to={`/groups/${groupId}/membres/taverne/paris`}>{t("← Retour aux paris")}</Link>;
  const d = q.data;
  if (!d) return (
    <div className="stack pg">
      <div className="pg-head"><h2>{t("Caisse en or")}</h2>{back}</div>
      <p className="hint">{q.isError ? (q.error as Error).message : t("Chargement…")}</p>
    </div>
  );
  const names = new Map(members.map(m => [m.userId, m.displayName]));
  return (
    <div className="stack pg">
      <div className="pg-head">
        <div className="stack" style={{ gap: 4 }}>
          <h2>{t("Caisse en or")}</h2>
          <p className="tv-lead">{d.canAct
            ? t("Tu tiens l'or des paris de la guilde. Le site fait les comptes ; les PO passent de main en main en jeu, par échange ou par courrier.")
            : d.cashier ? tx("Lecture seule : le caissier, {who}, note les dépôts et paie les retraits.", { who: <CharName name={d.cashier.name} cls={d.cashier.cls} /> })
            : t("Pas encore de caissier : un officier le nomme dans Membres, avec le menu « … » d'un joueur.")}</p>
        </div>
        {back}
      </div>

      <div className="pg-kpis">
        <div className="pg-kpi main"><span className="k">{d.canAct ? t("Tu dois avoir sur toi") : t("Le caissier doit avoir")}</span><span className="v">{goldText(d.mustHold)}</span>
          <span className="s">{t("dépôts notés − retraits payés")}{d.kept > 0 && t(" · dont {n} d'arrondis", { n: goldText(d.kept) })}</span></div>
        <div className="pg-kpi"><span className="k">{t("Disponible chez les joueurs")}</span><span className="v">{goldText(d.available)}</span>
          <span className="s">{tn(d.wallets.length, "{n} joueur", "{n} joueurs")}</span></div>
        <div className="pg-kpi"><span className="k">{t("Engagé dans les paris")}</span><span className="v">{goldText(d.engaged)}</span><span className="s">{t("mises des paris pas encore tranchés")}</span></div>
        <div className="pg-kpi"><span className="k">{t("À payer")}</span><span className={`v${d.toPay ? " bad" : ""}`}>{goldText(d.toPay)}</span>
          <span className="s">{tn(d.requests.length, "{n} retrait demandé", "{n} retraits demandés")}</span></div>
      </div>

      <div className="pg-cols">
        <div className="stack" style={{ gap: 16 }}>
          <section className="tv-card"><h3>{t("Retraits à payer")}</h3>
            {d.requests.length ? (
              <ul className="pg-todo">
                {d.requests.map(r => (
                  <li key={r.id}>
                    <span className="w"><span><WhoName w={r.who} /> · <b className="pg-gold">{goldText(r.amount)}</b></span>
                      <small>{t("demandé le {when} · à envoyer par courrier ou par échange", { when: when(r.at) })}</small></span>
                    {d.canAct && <button type="button" className="btn primary sm" onClick={() => void act(() => post(`/groups/${groupId}/tavern/gold/withdrawals/${r.id}/paid`, {}))}>{t("Payé")}</button>}
                  </li>
                ))}
              </ul>
            ) : <p className="tv-mut">{t("Aucun retrait à payer.")}</p>}
            {d.canAct && d.requests.length > 0 && <p className="pg-hint" style={{ marginTop: 8 }}>{t("Marque « Payé » seulement une fois l'or envoyé. Jusque-là, la somme reste bloquée chez le joueur.")}</p>}
          </section>
          {d.canAct && <Deposit groupId={groupId} members={members} act={act} />}
          {d.canAct && <PayBack groupId={groupId} wallets={d.wallets} act={act} />}
          <section className="tv-card"><h3>{t("Journal de la caisse")}</h3>
            {d.log.length ? (
              <ul className="pg-log">
                {d.log.map(l => <li key={"moveId" in l ? `${l.kind}${l.moveId}` : `${l.kind}${l.betId}`}><span>{logText(l)}
                  {"canCancel" in l && l.canCancel && <> · <button type="button" className="ps-link" onClick={() => void act(() => post(`/groups/${groupId}/tavern/gold/deposits/${l.moveId}/cancel`, {}))}>{t("Annuler")}</button></>}</span>
                  <span className="d">{when(l.at)}</span></li>)}
              </ul>
            ) : <p className="tv-mut">{t("Rien pour l'instant.")}</p>}
          </section>
        </div>
        <div className="stack" style={{ gap: 16 }}>
          <section className="tv-card"><h3>{t("Soldes des joueurs")}</h3>
            {d.wallets.length ? (
              <div className="tscroll"><table className="pg-tbl">
                <thead><tr><th>{t("Joueur")}</th><th className="n">{t("Disponible")}</th><th className="n">{t("Engagé")}</th><th className="n">{t("Déposé en tout")}</th></tr></thead>
                <tbody>{d.wallets.map(w => (
                  <tr key={w.who.userId}>
                    <td><WhoName w={w.who} />{names.get(w.who.userId) && names.get(w.who.userId) !== w.who.name && <span className="pg-hint"> · {names.get(w.who.userId)}</span>}
                      {w.former && <span className="tag">{t("ancien membre")}</span>}</td>
                    <td className="n">{goldText(w.available)}{w.requested > 0 && <small className="pg-hint"> {t("(+ {n} demandés)", { n: goldText(w.requested) })}</small>}</td>
                    <td className="n">{goldText(w.engaged)}</td>
                    <td className="n">{goldText(w.deposited)}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            ) : <p className="tv-mut">{t("Personne n'a encore déposé d'or.")}</p>}
          </section>
          <Limits limits={d.limits} canAct={d.canAct} onSave={l => act(() => put(`/groups/${groupId}/tavern/gold/limits`, l))} />
          <div className="pg-warn">{BLIZZARD_NOTE()} {d.canAct && t("Tout l'or passe par toi : garde des sommes raisonnables.")}</div>
        </div>
      </div>
    </div>
  );
}

function logText(l: CaisseLog) {
  const side = (s: BetSide | null) => (s === "yes" ? t("OUI") : t("NON"));
  switch (l.kind) {
    case "deposit": return tx("{amount} · dépôt de {who}", { amount: <span className="pg-in">+{goldText(l.amount)}</span>, who: <WhoName w={l.who} /> });
    case "deposit_cancelled": return tx("Dépôt de {who} annulé ({amount})", { who: <WhoName w={l.who} />, amount: goldText(l.amount) });
    case "withdrawal_paid": return tx("{amount} · retrait payé à {who}", { amount: <span className="pg-out">−{goldText(l.amount)}</span>, who: <WhoName w={l.who} /> });
    case "bet_resolved": return l.refunded
      ? t("« {q} » tranché {side} : personne de ce côté, chacun a récupéré sa mise", { q: l.question, side: side(l.outcome) })
      : tn(l.winners, "« {q} » tranché {side} : {n} gagnant reçoit {pot}", "« {q} » tranché {side} : {n} gagnants se partagent {pot}", { q: l.question, side: side(l.outcome), pot: goldText(l.pot) });
    case "bet_cancelled": return t("« {q} » annulé : chacun a récupéré sa mise", { q: l.question });
  }
}

function Deposit({ groupId, members, act }: { groupId: string; members: Member[]; act: (fn: () => Promise<unknown>) => Promise<void> }) {
  const list = [...members].sort((a, b) => a.displayName.localeCompare(b.displayName));
  const [who, setWho] = useState("");
  const [g, setG] = useState("");
  const [s, setS] = useState("");
  const [busy, setBusy] = useState(false);
  const amount = Math.floor(Number(g || 0)) * GOLD.copperPerGold + Math.floor(Number(s || 0)) * 100;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    // Un double clic ne crédite pas deux fois (relecture finale du 17/12)
    setBusy(true);
    void act(async () => { await post(`/groups/${groupId}/tavern/gold/deposits`, { userId: who, amount }); setG(""); setS(""); }).finally(() => setBusy(false));
  };
  return (
    <section className="tv-card"><h3>{t("Noter un dépôt")}</h3>
      <form className="pg-form" onSubmit={submit}>
        <div className="fld"><label htmlFor="pg-dep-who">{t("Joueur")}</label>
          <select id="pg-dep-who" required value={who} onChange={e => setWho(e.target.value)}>
            <option value="">{t("Choisir…")}</option>
            {list.map(m => <option key={m.userId} value={m.userId}>{m.displayName}</option>)}
          </select></div>
        <div className="row">
          <div className="fld"><label htmlFor="pg-dep-g">{t("Pièces d'or (po)")}</label>
            <input id="pg-dep-g" type="number" min={0} step={1} value={g} onChange={e => setG(e.target.value)} style={{ width: 110 }} /></div>
          <div className="fld"><label htmlFor="pg-dep-s">{t("Pièces d'argent (pa)")}</label>
            <input id="pg-dep-s" type="number" min={0} max={99} step={1} value={s} onChange={e => setS(e.target.value)} style={{ width: 90 }} /></div>
          <button type="submit" className="btn primary" disabled={busy || !who || amount < 100}>{t("Noter le dépôt")}</button>
        </div>
        <p className="pg-hint">{t("Seulement quand l'or est dans ton sac. Le joueur le voit tout de suite dans « Ton or » ; une erreur se corrige par « Annuler » dans le journal.")}</p>
      </form>
    </section>
  );
}

/** Rendre de l'or sans demande : un joueur qui a quitté la guilde n'en fait plus (relecture finale du 17/12). */
function PayBack({ groupId, wallets, act }: { groupId: string; wallets: CaissePage["wallets"]; act: (fn: () => Promise<unknown>) => Promise<void> }) {
  const list = wallets.filter(w => w.who.userId && w.available >= GOLD.copperPerGold);
  const [who, setWho] = useState("");
  const [g, setG] = useState("");
  const [busy, setBusy] = useState(false);
  const w = list.find(x => x.who.userId === who);
  const n = Math.floor(Number(g || 0));
  if (!list.length) return null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    void act(async () => { await post(`/groups/${groupId}/tavern/gold/withdrawals/direct`, { userId: who, amount: n * GOLD.copperPerGold }); setG(""); }).finally(() => setBusy(false));
  };
  return (
    <section className="tv-card"><h3>{t("Rendre de l'or")}</h3>
      <form className="pg-form" onSubmit={submit}>
        <div className="row">
          <div className="fld"><label htmlFor="pg-pb-who">{t("Joueur")}</label>
            <select id="pg-pb-who" required value={who} onChange={e => setWho(e.target.value)}>
              <option value="">{t("Choisir…")}</option>
              {list.map(x => <option key={x.who.userId} value={x.who.userId}>{x.former ? t("{name} (ancien membre)", { name: x.who.name }) : x.who.name}</option>)}
            </select></div>
          <div className="fld"><label htmlFor="pg-pb-g">{t("Pièces d'or rendues (po)")}</label>
            <input id="pg-pb-g" type="number" min={1} max={w ? Math.floor(w.available / GOLD.copperPerGold) : undefined} step={1} value={g} onChange={e => setG(e.target.value)} style={{ width: 110 }} /></div>
          <button type="submit" className="btn" disabled={busy || !w || n < 1 || n * GOLD.copperPerGold > w.available}>{t("Noter le retrait payé")}</button>
        </div>
        <p className="pg-hint">{t("Quand tu as rendu de l'or en jeu sans demande : un joueur qui a quitté la guilde, par exemple.")}</p>
      </form>
    </section>
  );
}

function Limits({ limits, canAct, onSave }: { limits: CaissePage["limits"]; canAct: boolean; onSave: (l: CaissePage["limits"]) => Promise<void> }) {
  const po = (c: number) => String(c / GOLD.copperPerGold);
  const [stake, setStake] = useState(po(limits.maxStake));
  const [bal, setBal] = useState(po(limits.maxBalance));
  useEffect(() => { setStake(po(limits.maxStake)); setBal(po(limits.maxBalance)); }, [limits.maxStake, limits.maxBalance]);
  const save = (e: FormEvent) => {
    e.preventDefault();
    void onSave({ maxStake: Math.floor(Number(stake)) * GOLD.copperPerGold, maxBalance: Math.floor(Number(bal)) * GOLD.copperPerGold });
  };
  return (
    <section className="tv-card"><h3>{t("Plafonds")}</h3>
      <form onSubmit={save}>
        <div className="pg-set">
          <label htmlFor="pg-l-stake">{t("Mise maximale par joueur et par pari")}</label>
          <span className="row" style={{ gap: 6 }}><input id="pg-l-stake" type="number" min={1} max={10000} step={1} value={stake} disabled={!canAct} onChange={e => setStake(e.target.value)} /> {t("po")}</span>
          <label htmlFor="pg-l-bal">{t("Solde maximal par joueur (dépôts refusés au-delà)")}</label>
          <span className="row" style={{ gap: 6 }}><input id="pg-l-bal" type="number" min={1} max={10000} step={1} value={bal} disabled={!canAct} onChange={e => setBal(e.target.value)} /> {t("po")}</span>
        </div>
        {canAct && <div className="row" style={{ justifyContent: "flex-end", marginTop: 10 }}><button type="submit" className="btn sm">{t("Enregistrer")}</button></div>}
      </form>
    </section>
  );
}
