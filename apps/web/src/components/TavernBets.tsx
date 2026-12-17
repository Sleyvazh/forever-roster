import { BET_LIMITS, betBuy, betPrice, betSell, GOLD, poolEstimate, type BetBook, type BetSide } from "@forever/game-data";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { del, get, post, type Member } from "../api";
import { dayMonth } from "../guild";
import { dateLocale, t, tn, tx } from "../i18n";
import type { Guard } from "./AdminSections";
import { CharName } from "./CharName";
import { DialogHead, Modal } from "./Dialog";
import { RowMenu } from "./RowMenu";
import { BLIZZARD_NOTE, goldKeys, goldText } from "./TavernCaisse";

/**
 * Paris de la Taverne (16/12/2026, premier essai, maquette-paris) : vue Paris de Guilde › Taverne. Liste à gauche
 * (Ouverts · À trancher · Terminés · Propositions), pari choisi à droite (?pari=<id>). Données : GET /groups/:id/tavern/bets
 * et /bets/:betId ; prix recalculés ici avec packages/game-data/src/bets.ts pour l'estimation avant d'acheter.
 */
export type BetStatus = "proposed" | "open" | "closed" | "resolved" | "cancelled";
export interface BetWho { userId: string; name: string; cls: string }
/** Pari en or (17/12/2026) : mises de chaque côté, pot et cotes, en pièces de cuivre. */
export interface BetPool { yes: number; no: number; pot: number; oddsYes: number | null; oddsNo: number | null }
export interface BetRow {
  id: string; question: string; status: BetStatus; outcome: BetSide | null; startPct: number;
  currency: "tokens" | "gold"; pool: BetPool | null;
  price: number; shares: { yes: number; no: number }; pot: number; bettors: number; closesAt: string; createdAt: string;
  raid: { id: string; name: string; at: string | null } | null;
  createdBy: BetWho | null; proposedBy: BetWho | null;
  mine: { yes: number; no: number; paid: number; value: number; stakeYes: number; stakeNo: number; ifYes: number; ifNo: number; won: number | null };
  canTrade: boolean; why?: "creator" | "excluded" | "closed";
}
export interface BetDetail extends BetRow {
  excluded: BetWho[];
  history: { at: string; price: number }[];
  recent: { who: BetWho; side: BetSide; shares: number; cost: number; at: string }[];
}
export interface GoldInfo { available: number; engaged: number; maxStake: number; maxBalance: number; cashier: BetWho | null; requested: { id: string; amount: number } | null }
interface BetsPage { enabled: boolean; canManage: boolean; balance: number; gold: GoldInfo | null; bets: BetRow[] }
interface RaidSummary { id: string; name: string; scheduledAt: string | null }

type Filter = "open" | "closed" | "done" | "proposed";
const inFilter = (f: Filter, s: BetStatus) => f === "done" ? s === "resolved" || s === "cancelled" : s === f;

const nf = () => new Intl.NumberFormat(dateLocale());
const num = (n: number) => nf().format(n);
const price = (p: number) => new Intl.NumberFormat(dateLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(p);
const pct = (p: number) => Math.round(p * 100);
const hm = (iso: string) => new Date(iso).toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" });
const when = (iso: string) => `${dayMonth(iso)} ${hm(iso)}`;
const bookOf = (b: BetRow): BetBook => ({ yes: b.shares.yes, no: b.shares.no, startPct: b.startPct });
const sideLabel = (s: BetSide) => (s === "yes" ? t("OUI") : t("NON"));
/** « 1 jeton », « 0 jeton », « 1 240 jetons ». */
const jetons = (n: number) => tn(n, "{n} jeton", "{n} jetons", { n: num(n) });
/** Valeur d'un champ datetime-local (heure de l'appareil). */
/** Cote « ×1,62 ». */
const odds = (x: number | null) => (x === null ? "—" : `×${new Intl.NumberFormat(dateLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(x)}`);
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16);

export const betsKey = (groupId: string) => ["bets", groupId] as const;

export function TavernBets({ groupId, myId, members, guard, officer = false }: { groupId: string; myId: string | undefined; members: Member[]; guard: Guard; officer?: boolean }) {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<Filter>("open");
  const [dialog, setDialog] = useState<null | { kind: "new" } | { kind: "approve"; bet: BetDetail } | { kind: "sell"; bet: BetDetail } | { kind: "confirm"; bet: BetDetail; action: "resolve-yes" | "resolve-no" | "cancel" | "close" }>(null);
  const page = useQuery({ queryKey: betsKey(groupId), queryFn: () => get<BetsPage>(`/groups/${groupId}/tavern/bets`) });
  const d = page.data;
  const bets = d?.bets ?? [];
  const counts = (f: Filter) => bets.filter(b => inFilter(f, b.status)).length;
  const list = bets.filter(b => inFilter(filter, b.status));
  const picked = params.get("pari");
  const selected = (picked && bets.find(b => b.id === picked)) || list[0];
  const detail = useQuery({
    queryKey: [...betsKey(groupId), selected?.id], enabled: !!selected,
    queryFn: () => get<BetDetail>(`/groups/${groupId}/tavern/bets/${selected!.id}`),
  });
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: betsKey(groupId) }), qc.invalidateQueries({ queryKey: ["tavern", groupId] }),
    ...goldKeys(groupId).map(queryKey => qc.invalidateQueries({ queryKey }))]);
  const pick = (id: string) => setParams(p => { p.set("pari", id); return p; }, { replace: true });
  const act = (path: string, body: unknown = {}) => guard(async () => { await post(`/groups/${groupId}/tavern/bets/${path}`, body); setDialog(null); await refresh(); });

  if (!d) return <p className="hint">{page.isError ? t("Action impossible.") : t("Chargement…")}</p>;
  const b = detail.data && detail.data.id === selected?.id ? detail.data : undefined;
  const FILTERS: [Filter, string][] = [["open", t("Ouverts")], ["closed", t("À trancher")], ["done", t("Terminés")], ["proposed", t("Propositions")]];

  return (
    <div className="stack pm">
      <div className="pm-hd">
        <p className="tv-lead">{t("Mise tes jetons, ou ton or déposé chez le caissier. En jetons, le prix bouge et tu peux revendre. En or, c'est un pot commun : les gagnants se partagent toutes les mises.")}</p>
        <div className="row">
          {(officer || (!!myId && d.gold?.cashier?.userId === myId)) && <Link className="btn" to={`/groups/${groupId}/membres/taverne/paris/caisse`}>{t("🪙 Caisse")}</Link>}
          <button type="button" className={`btn${d.canManage ? " primary" : ""}`} onClick={() => setDialog({ kind: "new" })}>{d.canManage ? t("+ Pari") : t("Proposer un pari")}</button>
        </div>
      </div>
      <div className="pm-wip">{t("Version de départ : le fonctionnement des paris n'est pas encore définitif.")}</div>
      <div className="pm-grid">
        <div className="stack" style={{ gap: 10 }}>
          <div className="row pm-filters" role="group" aria-label={t("Paris")}>
            {FILTERS.map(([k, l]) => <button key={k} type="button" className="btn sm" aria-pressed={filter === k} onClick={() => { setFilter(k); setParams(p => { p.delete("pari"); return p; }, { replace: true }); }}>{l} · {counts(k)}</button>)}
          </div>
          {list.length ? (
            <ul className="pm-list">
              {list.map(x => (
                <li key={x.id}>
                  <button type="button" className="pm-item" aria-current={x.id === selected?.id} onClick={() => pick(x.id)}>
                    <span className="q">{x.question}</span>
                    <span className="pm-mini" aria-hidden="true"><span className="y" style={{ width: `${pct(x.price)}%` }} /><span className="n" style={{ width: `${100 - pct(x.price)}%` }} /></span>
                    <span className="m"><span className="l">{x.currency === "gold"
                      ? <><span className="pg-cur or">{t("Or")}</span>{t("Pot {pot}", { pot: goldText(x.pot) })} · {tn(x.bettors, "{n} parieur", "{n} parieurs")}</>
                      : <><span className="pg-cur jt">{t("Jetons")}</span>{t("OUI {p} %", { p: pct(x.price) })} · {tn(x.bettors, "{n} parieur", "{n} parieurs")}</>}</span><StatusTag b={x} /></span>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="tv-mut">{filter === "proposed" ? t("Aucune proposition en attente.") : t("Aucun pari ici pour l'instant.")}</p>}
          {/* Ton or, toujours visible dès qu'il y a un caissier ou de l'or (relecture finale du 17/12) */}
          {d.gold && (d.gold.cashier || d.gold.available || d.gold.engaged || d.gold.requested) && <GoldWallet gold={d.gold} groupId={groupId} guard={guard} onDone={refresh} />}
        </div>
        <div className="stack" style={{ gap: 16 }}>
          {!selected ? <section className="pm-card"><p className="tv-mut">{d.canManage ? t("Ouvre un premier pari avec « + Pari ».") : t("Pas encore de pari : propose-en un au bookmaker.")}</p></section>
            : !b ? <section className="pm-card"><p className="tv-mut">{detail.isError ? t("Action impossible.") : t("Chargement…")}</p></section>
            : <BetCard b={b} canManage={d.canManage} myId={myId} balance={d.balance} gold={d.gold} groupId={groupId} guard={guard} onDone={refresh}
                onSell={() => setDialog({ kind: "sell", bet: b })} onApprove={() => setDialog({ kind: "approve", bet: b })}
                onAsk={action => setDialog({ kind: "confirm", bet: b, action })} />}
          {b && (
            <div className={`pm-two${b.currency === "gold" ? " pg-one" : ""}`}>
              <section className="tv-card"><h3>{b.currency === "gold" ? t("Dernières mises") : t("Derniers mouvements")}</h3>
                {b.recent.length ? (
                  <ul className="pm-who">
                    {b.recent.map((r, i) => (
                      <li key={i}><span>{b.currency === "gold"
                        ? tx("{who} · {amount} sur {side}", { who: <CharName name={r.who.name} cls={r.who.cls} />, amount: goldText(r.cost), side: sideLabel(r.side) })
                        : r.shares > 0
                        ? tx("{who} · {n} {side} pour {cost}", { who: <CharName name={r.who.name} cls={r.who.cls} />, n: num(r.shares), side: sideLabel(r.side), cost: num(r.cost) })
                        : tx("{who} a revendu {n} {side} pour {cost}", { who: <CharName name={r.who.name} cls={r.who.cls} />, n: num(-r.shares), side: sideLabel(r.side), cost: num(-r.cost) })}</span>
                        <span className="d">{when(r.at)}</span></li>
                    ))}
                  </ul>
                ) : <p className="tv-mut">{t("Personne n'a encore parié.")}</p>}
              </section>
              {b.currency !== "gold" && (
              <section className="tv-card"><h3>{t("Tes jetons")}</h3>
                <div className="tv-sol">{num(d.balance)}<small>{t("jetons")}</small></div>
                <p className="tv-mut" style={{ marginTop: 8 }}>{t("Les mêmes que pour le death roll.")}</p>
              </section>)}
            </div>
          )}
        </div>
      </div>
      {dialog?.kind === "new" && <NewBet groupId={groupId} canManage={d.canManage} members={members} myId={myId} guard={guard}
        onClose={() => setDialog(null)} onDone={async id => { setDialog(null); await refresh(); setFilter(d.canManage ? "open" : "proposed"); pick(id); }} />}
      {dialog?.kind === "approve" && <NewBet groupId={groupId} canManage members={members} myId={myId} guard={guard} approve={dialog.bet}
        onClose={() => setDialog(null)} onDone={async () => { setDialog(null); await refresh(); setFilter("open"); }} />}
      {dialog?.kind === "sell" && <SellDialog b={dialog.bet} onClose={() => setDialog(null)} onSell={(side, shares) => act(`${dialog.bet.id}/trade`, { action: "sell", side, shares })} />}
      {dialog?.kind === "confirm" && (
        <Modal label="pm-ask-t" className="tv-ask" onClose={() => setDialog(null)}>
          <h2 id="pm-ask-t">{dialog.action === "resolve-yes" ? t("Trancher : OUI ?") : dialog.action === "resolve-no" ? t("Trancher : NON ?") : dialog.action === "close" ? t("Fermer les achats maintenant ?") : t("Annuler ce pari ?")}</h2>
          <p className="tv-mut">{dialog.action === "cancel" ? t("Chacun récupère ce qu'il a payé, moins ce qu'il a reçu en revendant. Cette action ne s'annule pas.")
            : dialog.action === "close" ? t("Plus personne ne pourra acheter ni revendre. Tu trancheras ensuite le résultat.")
            : t("Chaque part {side} rapporte 1 jeton. Cette action ne s'annule pas.", { side: dialog.action === "resolve-yes" ? t("OUI") : t("NON") })}</p>
          <div className="row tv-ask-b">
            <button type="button" className="btn sm" onClick={() => setDialog(null)}>{t("Retour")}</button>
            <button type="button" className="btn primary sm" onClick={() => void (dialog.action === "cancel" ? act(`${dialog.bet.id}/cancel`)
              : dialog.action === "close" ? act(`${dialog.bet.id}/close`) : act(`${dialog.bet.id}/resolve`, { outcome: dialog.action === "resolve-yes" ? "yes" : "no" }))}>{t("Confirmer")}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function StatusTag({ b }: { b: BetRow }) {
  const [cls, label] = b.status === "open" ? ["open", t("Ouvert")] : b.status === "closed" ? ["frozen", t("Fermé")]
    : b.status === "proposed" ? ["prop", t("Proposé")] : b.status === "cancelled" ? ["done", t("Annulé")]
    : ["done", b.outcome === "yes" ? t("OUI gagne") : t("NON gagne")];
  return <span className={`pm-tag ${cls}`}>{label}</span>;
}

function Chart({ history }: { history: BetDetail["history"] }) {
  const W = 600, H = 120, pad = 8;
  const pts = history.length > 1 ? history : [...history, history[0]!];
  const x = (i: number) => (i / (pts.length - 1)) * W;
  const y = (p: number) => pad + (1 - p) * (H - 2 * pad);
  return (
    <svg className="pm-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={t("Évolution du prix de OUI")}>
      <line x1="0" y1={y(0.5)} x2={W} y2={y(0.5)} stroke="var(--line-2)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
      <polyline fill="none" stroke="var(--ok)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" points={pts.map((h, i) => `${x(i)},${y(h.price)}`).join(" ")} />
    </svg>
  );
}

function BetCard({ b, canManage, myId, balance, gold, groupId, guard, onDone, onSell, onApprove, onAsk }: {
  b: BetDetail; canManage: boolean; myId: string | undefined; balance: number; gold: GoldInfo | null; groupId: string; guard: Guard; onDone: () => Promise<unknown>;
  onSell: () => void; onApprove: () => void; onAsk: (a: "resolve-yes" | "resolve-no" | "cancel" | "close") => void;
}) {
  const [side, setSide] = useState<BetSide>("yes");
  const [amount, setAmount] = useState("100");
  const n = Math.floor(Number(amount));
  const est = n >= 1 ? betBuy(bookOf(b), side, n) : null;
  const nextBook = est ? { ...bookOf(b), [side]: bookOf(b)[side] + est.shares } : null;
  const yesNow = b.price;
  const buy = (e: FormEvent) => {
    e.preventDefault();
    void guard(async () => { await post(`/groups/${groupId}/tavern/bets/${b.id}/trade`, { action: "buy", side, amount: n }); await onDone(); });
  };
  const proposal = b.status === "proposed";
  // Un bookmaker qui a parié ne gère pas ce pari (refusé par le site) : pas de menu « … » pour lui
  const traded = b.recent.some(r => r.who.userId === myId) || b.mine.yes > 0 || b.mine.no > 0 || b.mine.paid !== 0;
  const mineAny = b.mine.yes > 0 || b.mine.no > 0;
  const delta = b.mine.value - b.mine.paid;
  return (
    <section className="pm-card">
      <div className="row between" style={{ alignItems: "flex-start" }}>
        <div className="stack" style={{ gap: 4 }}>
          <h3>{b.question}</h3>
          <div className="pm-sub">
            {b.currency === "gold" && <span className="pg-cur or">{t("Pari en or · pot commun")}</span>}
            {b.raid && <><span>{b.raid.at ? t("Raid {name} · {when}", { name: b.raid.name, when: when(b.raid.at) }) : t("Raid {name}", { name: b.raid.name })}</span><span aria-hidden="true">·</span></>}
            <span>{b.currency === "gold"
              ? (b.status === "open" || b.status === "proposed" ? t("Fin des mises : {when}", { when: when(b.closesAt) }) : t("Mises fermées le {when}", { when: when(b.closesAt) }))
              : (b.status === "open" || b.status === "proposed" ? t("Fin des achats : {when}", { when: when(b.closesAt) }) : t("Achats fermés le {when}", { when: when(b.closesAt) }))}</span>
            {b.createdBy && <><span aria-hidden="true">·</span><span>{tx("Bookmaker : {who}", { who: <CharName name={b.createdBy.name} cls={b.createdBy.cls} /> })}</span></>}
            {proposal && b.proposedBy && <><span aria-hidden="true">·</span><span>{tx("Proposé par {who}", { who: <CharName name={b.proposedBy.name} cls={b.proposedBy.cls} /> })}</span></>}
          </div>
          {b.excluded.length > 0 && <div className="pm-sub"><span>{tx("Ne parient pas : {who}", { who: <>{b.excluded.map((w, i) => <span key={w.userId}>{i > 0 && ", "}<CharName name={w.name} cls={w.cls} /></span>)}</> })}</span></div>}
        </div>
        {canManage && !proposal && !traded && (b.status === "open" || b.status === "closed") && (
          <RowMenu label={t("Gérer le pari")}>{close => <>
            {b.status === "open" && <button type="button" role="menuitem" onClick={() => { close(); onAsk("close"); }}>{t("Fermer maintenant")}</button>}
            {b.status === "closed" && <button type="button" role="menuitem" onClick={() => { close(); onAsk("resolve-yes"); }}>{t("Trancher : OUI")}</button>}
            {b.status === "closed" && <button type="button" role="menuitem" onClick={() => { close(); onAsk("resolve-no"); }}>{t("Trancher : NON")}</button>}
            <button type="button" role="menuitem" className="bad" onClick={() => { close(); onAsk("cancel"); }}>{t("Annuler et rembourser…")}</button>
          </>}</RowMenu>
        )}
      </div>

      {proposal ? (
        <div className="row">
          <p className="tv-mut" style={{ flex: "1 1 260px" }}>{canManage ? t("Proposition : valide-la pour l'ouvrir aux paris (tu pourras régler la fin, la cote et les exclus), ou refuse-la.") : t("Proposition en attente d'un bookmaker.")}</p>
          {canManage && <button type="button" className="btn primary sm" onClick={onApprove}>{t("Valider…")}</button>}
          {(canManage || b.proposedBy?.userId === myId) && <button type="button" className="btn sm" onClick={() => void guard(async () => { await del(`/groups/${groupId}/tavern/bets/${b.id}`); await onDone(); })}>{canManage && b.proposedBy?.userId !== myId ? t("Refuser") : t("Retirer")}</button>}
        </div>
      ) : b.currency === "gold" ? <GoldBody b={b} gold={gold} canManage={canManage} traded={traded} groupId={groupId} guard={guard} onDone={onDone} /> : <>
        <div className="pm-odds">
          <div className={`pm-side y${b.outcome === "yes" ? " won" : ""}`}><span className="k">{t("OUI")}</span><span className="p">{price(yesNow)}</span><span className="c">{t("jeton la part · {p} %", { p: pct(yesNow) })}</span></div>
          <div className={`pm-side n${b.outcome === "no" ? " won" : ""}`}><span className="k">{t("NON")}</span><span className="p">{price(1 - yesNow)}</span><span className="c">{t("jeton la part · {p} %", { p: 100 - pct(yesNow) })}</span></div>
        </div>
        <Chart history={b.history} />
        <div className="pm-sub"><span>{tx("Pot : {n}", { n: <b className="num">{jetons(b.pot)}</b> })}</span><span aria-hidden="true">·</span><span>{tn(b.bettors, "{n} parieur", "{n} parieurs")}</span><span aria-hidden="true">·</span><span>{t("Prix de OUI depuis l'ouverture ({when})", { when: when(b.createdAt) })}</span></div>

        {b.status === "open" && (b.canTrade ? (
          <form className="pm-buy" onSubmit={buy}>
            <div className="row">
              <div className="pm-seg" role="group" aria-label={t("Côté")}>
                <button type="button" className="y" aria-pressed={side === "yes"} onClick={() => setSide("yes")}>{t("OUI")}</button>
                <button type="button" className="n" aria-pressed={side === "no"} onClick={() => setSide("no")}>{t("NON")}</button>
              </div>
              <input type="number" min={1} max={balance} step={1} value={amount} onChange={e => setAmount(e.target.value)} aria-label={t("Jetons à miser")} style={{ width: 120 }} />
              <span>{t("jetons")}</span>
              <button type="submit" className="btn primary" disabled={!est || est.cost > balance}>{t("Acheter")}</button>
            </div>
            <p className="pm-sum" style={{ margin: 0 }}>{!est ? t("Pas assez pour une part.")
              : est.cost > balance ? tn(balance, "Tu n'as que {n} jeton.", "Tu n'as que {n} jetons.", { n: num(balance) })
              : tx("Environ {parts} pour {cost} (prix moyen {avg}). Si {side} gagne : {gain}. Le prix de {side} passerait à {next}.", {
                parts: <b>{tn(est.shares, "{n} part {side}", "{n} parts {side}", { n: num(est.shares), side: sideLabel(side) })}</b>,
                side: sideLabel(side), cost: <b>{jetons(est.cost)}</b>, gain: <b>{jetons(est.shares)}</b>, avg: price(est.cost / est.shares),
                next: price(side === "yes" ? betPrice(nextBook!) : 1 - betPrice(nextBook!)),
              })}</p>
          </form>
        ) : <p className="tv-mut">{b.why === "creator" ? t("Tu as ouvert ce pari : tu ne peux pas parier dessus.") : b.why === "excluded" ? t("Tu es concerné par ce pari : tu ne peux pas parier dessus.") : null}</p>)}
        {b.status === "closed" && <p className="tv-mut">{canManage && !traded ? t("Achats fermés : tranche le résultat dans le menu « … ».") : t("Achats fermés : le bookmaker va trancher.")}</p>}
        {b.status === "cancelled" && <p className="tv-mut">{t("Pari annulé : tout le monde a été remboursé.")}</p>}

        {mineAny && (
          <div className="pm-mine">
            <span>{tx("Tes parts : {parts}, payées {paid} · {value}", {
              parts: <b>{[b.mine.yes > 0 && `${num(b.mine.yes)} ${t("OUI")}`, b.mine.no > 0 && `${num(b.mine.no)} ${t("NON")}`].filter(Boolean).join(" + ")}</b>,
              paid: jetons(b.mine.paid),
              value: b.status === "resolved" ? t("rapportent {n}", { n: num(b.mine.value) }) : b.status === "cancelled" ? t("remboursées") : t("valent {n} aujourd'hui", { n: num(b.mine.value) }),
            })} {b.status !== "cancelled" && <span className={delta >= 0 ? "pm-up" : "pm-down"}>({delta >= 0 ? "+" : "−"}{num(Math.abs(delta))})</span>}</span>
            {b.status === "open" && <button type="button" className="btn sm" onClick={onSell}>{t("Revendre…")}</button>}
          </div>
        )}
      </>}
    </section>
  );
}

function SellDialog({ b, onClose, onSell }: { b: BetDetail; onClose: () => void; onSell: (side: BetSide, shares: number) => void }) {
  const first: BetSide = b.mine.yes > 0 ? "yes" : "no";
  const [side, setSide] = useState<BetSide>(first);
  const own = b.mine[side];
  const [count, setCount] = useState(String(own));
  const n = Math.min(own, Math.floor(Number(count)));
  const got = n >= 1 ? betSell(bookOf(b), side, n) : 0;
  return (
    <Modal label="pm-sell-t" className="tv-ask" onClose={onClose}>
      <DialogHead id="pm-sell-t" title={t("Revendre des parts")} sub={b.question} onClose={onClose} />
      {b.mine.yes > 0 && b.mine.no > 0 && (
        <div className="pm-seg" role="group" aria-label={t("Côté")}>
          <button type="button" className="y" aria-pressed={side === "yes"} onClick={() => { setSide("yes"); setCount(String(b.mine.yes)); }}>{t("OUI")}</button>
          <button type="button" className="n" aria-pressed={side === "no"} onClick={() => { setSide("no"); setCount(String(b.mine.no)); }}>{t("NON")}</button>
        </div>
      )}
      <div className="fld"><label htmlFor="pm-sell-n">{t("Parts {side} à revendre (tu en as {n})", { side: sideLabel(side), n: num(own) })}</label>
        <input id="pm-sell-n" type="number" min={1} max={own} step={1} value={count} onChange={e => setCount(e.target.value)} /></div>
      <p className="tv-mut">{n >= 1 ? tn(got, "Tu recevrais {n} jeton au prix du moment.", "Tu recevrais {n} jetons au prix du moment.", { n: num(got) }) : t("Choisis au moins une part.")}</p>
      <div className="row tv-ask-b">
        <button type="button" className="btn sm" onClick={onClose}>{t("Retour")}</button>
        <button type="button" className="btn primary sm" disabled={n < 1} onClick={() => onSell(side, n)}>{t("Revendre")}</button>
      </div>
    </Modal>
  );
}

function NewBet({ groupId, canManage, members, myId, guard, approve, onClose, onDone }: {
  groupId: string; canManage: boolean; members: Member[]; myId: string | undefined; guard: Guard; approve?: BetDetail;
  onClose: () => void; onDone: (id: string) => Promise<void>;
}) {
  const raids = useQuery({ queryKey: ["raids", groupId], queryFn: () => get<{ raids: RaidSummary[] }>(`/groups/${groupId}/raids`) }).data?.raids ?? [];
  const upcoming = raids.filter(r => r.scheduledAt && new Date(r.scheduledAt) > new Date()).sort((a, b) => a.scheduledAt!.localeCompare(b.scheduledAt!));
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(21, 0, 0, 0);
  const [question, setQuestion] = useState(approve?.question ?? "");
  const [raidId, setRaidId] = useState(approve?.raid?.id ?? "");
  const [closes, setCloses] = useState(localInput(approve ? new Date(approve.closesAt) : tomorrow));
  const [start, setStart] = useState(String(approve?.startPct ?? 50));
  const [excluded, setExcluded] = useState<string[]>(approve?.excluded.map(w => w.userId) ?? []);
  const [currency, setCurrency] = useState<"tokens" | "gold">(approve?.currency ?? "tokens");
  const chooseRaid = (id: string) => {
    setRaidId(id);
    const r = upcoming.find(x => x.id === id);
    if (r?.scheduledAt) setCloses(localInput(new Date(new Date(r.scheduledAt).getTime() + 15 * 60e3)));
  };
  const others = members.filter(m => m.userId !== myId).sort((a, b) => a.displayName.localeCompare(b.displayName));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void guard(async () => {
      const closesAt = new Date(closes).toISOString();
      if (approve) {
        await post(`/groups/${groupId}/tavern/bets/${approve.id}/approve`, { closesAt, ...(currency === "tokens" && { startPct: Number(start) }), excluded });
        await onDone(approve.id);
      } else {
        const r = await post<BetDetail>(`/groups/${groupId}/tavern/bets`, {
          question, closesAt, raidId: raidId || null, currency, ...(canManage && { excluded, ...(currency === "tokens" && { startPct: Number(start) }) }),
        });
        await onDone(r.id);
      }
    });
  };
  const title = approve ? t("Valider la proposition") : canManage ? t("Nouveau pari") : t("Proposer un pari");
  return (
    <Modal label="pm-new-t" className="pm-new" onClose={onClose}>
      <DialogHead id="pm-new-t" title={title} sub={canManage ? undefined : t("Un bookmaker la validera avant qu'on puisse parier.")} onClose={onClose} />
      <form className="stack" onSubmit={submit}>
        <div className="fld"><label htmlFor="pm-q">{t("Question (réponse oui ou non)")}</label>
          <input id="pm-q" type="text" required minLength={BET_LIMITS.questionMin} maxLength={BET_LIMITS.questionMax} value={question} disabled={!!approve}
            placeholder={t("Le tank meurt-il sur Onyxia ?")} onChange={e => setQuestion(e.target.value)} /></div>
        <div className="fld"><span className="lbl" id="pm-cur-l">{t("Monnaie")}</span>
          {approve ? <p className="tv-mut" style={{ margin: 0 }}>{currency === "gold" ? t("Or : pot commun, l'or est tenu par le caissier.") : t("Jetons de la Taverne : le prix bouge.")}</p> : <>
            <div className="pm-seg" role="group" aria-labelledby="pm-cur-l">
              <button type="button" aria-pressed={currency === "tokens"} onClick={() => setCurrency("tokens")}>{t("Jetons")}</button>
              <button type="button" aria-pressed={currency === "gold"} onClick={() => setCurrency("gold")}>{t("Or")}</button>
            </div>
            <small className="tv-mut">{currency === "gold" ? t("Pot commun : les gagnants se partagent toutes les mises ; l'or est tenu par le caissier.") : t("Le prix bouge à chaque achat ; on peut revendre.")}</small></>}
        </div>
        {!approve && (
          <div className="fld"><label htmlFor="pm-raid">{t("Lié à un raid (facultatif)")}</label>
            <select id="pm-raid" value={raidId} onChange={e => chooseRaid(e.target.value)}>
              <option value="">{t("Aucun")}</option>
              {upcoming.map(r => <option key={r.id} value={r.id}>{`${r.name} · ${when(r.scheduledAt!)}`}</option>)}
            </select></div>
        )}
        <div className="pm-r2">
          <div className="fld"><label htmlFor="pm-end">{t("Fin des achats")}</label>
            <input id="pm-end" type="datetime-local" required value={closes} onChange={e => setCloses(e.target.value)} /></div>
          {canManage && currency === "tokens" && <div className="fld"><label htmlFor="pm-start">{t("Cote de départ de OUI (%)")}</label>
            <input id="pm-start" type="number" min={BET_LIMITS.startMin} max={BET_LIMITS.startMax} step={1} value={start} onChange={e => setStart(e.target.value)} /></div>}
        </div>
        {canManage && (
          <fieldset className="pm-ex">
            <legend className="lbl">{t("Ne parient pas (concernés par la question)")}</legend>
            <div className="pm-ex-list">
              {others.map(m => (
                <label key={m.userId}><input type="checkbox" checked={excluded.includes(m.userId)}
                  onChange={e => setExcluded(x => e.target.checked ? [...x, m.userId] : x.filter(id => id !== m.userId))} /> {m.displayName}</label>
              ))}
            </div>
            <small className="tv-mut">{t("Toi, tu ne peux pas parier sur un pari que tu ouvres.")}</small>
          </fieldset>
        )}
        <div className="row tv-ask-b">
          <button type="button" className="btn sm" onClick={onClose}>{t("Retour")}</button>
          <button type="submit" className="btn primary sm">{approve ? t("Ouvrir le pari") : canManage ? t("Ouvrir le pari") : t("Envoyer la proposition")}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- Paris en or (17/12/2026, maquette or-site-membre) ---------- */

/** Le corps d'un pari en or : cotes du pot commun, mise, ta mise. */
function GoldBody({ b, gold, canManage, traded, groupId, guard, onDone }: {
  b: BetDetail; gold: GoldInfo | null; canManage: boolean; traded: boolean; groupId: string; guard: Guard; onDone: () => Promise<unknown>;
}) {
  const [side, setSide] = useState<BetSide>("yes");
  const [amount, setAmount] = useState("25");
  const [busy, setBusy] = useState(false);
  const pool = b.pool ?? { yes: 0, no: 0, pot: 0, oddsYes: null, oddsNo: null };
  const n = Math.floor(Number(amount));
  const copper = n >= 1 ? n * GOLD.copperPerGold : 0;
  const mineTotal = b.mine.stakeYes + b.mine.stakeNo;
  const left = gold ? Math.max(0, gold.maxStake - mineTotal) : 0;
  const est = copper ? poolEstimate([{ userId: "y", side: "yes", amount: pool.yes }, { userId: "n", side: "no", amount: pool.no }], side, copper) : null;
  const short = !!gold && copper > gold.available, over = copper > left;
  const share = (x: number) => (pool.pot ? Math.round(x / pool.pot * 100) : 0);
  const stake = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    // Un double clic ne mise pas deux fois (relecture finale du 17/12)
    void guard(async () => { await post(`/groups/${groupId}/tavern/bets/${b.id}/trade`, { action: "stake", side, amount: copper }); await onDone(); }).finally(() => setBusy(false));
  };
  const mineParts = [b.mine.stakeYes > 0 && t("{n} sur OUI", { n: goldText(b.mine.stakeYes) }), b.mine.stakeNo > 0 && t("{n} sur NON", { n: goldText(b.mine.stakeNo) })].filter(Boolean).join(" + ");
  return <>
    <div className="pm-odds">
      <div className={`pm-side y${b.outcome === "yes" ? " won" : ""}`}><span className="k">{t("Si OUI gagne")}</span><span className="pg-x">{odds(pool.oddsYes)}</span>
        <span className="c">{tx("{n} misés sur OUI · {p} % du pot", { n: <b className="pg-gold">{goldText(pool.yes)}</b>, p: share(pool.yes) })}</span></div>
      <div className={`pm-side n${b.outcome === "no" ? " won" : ""}`}><span className="k">{t("Si NON gagne")}</span><span className="pg-x">{odds(pool.oddsNo)}</span>
        <span className="c">{tx("{n} misés sur NON · {p} % du pot", { n: <b className="pg-gold">{goldText(pool.no)}</b>, p: share(pool.no) })}</span></div>
    </div>
    <div className="pm-bar" aria-hidden="true"><span className="y" style={{ width: `${pool.pot ? share(pool.yes) : 50}%` }} /><span className="n" style={{ width: `${pool.pot ? 100 - share(pool.yes) : 50}%` }} /></div>
    <div className="pm-sub"><span>{tx("Pot : {n}", { n: <b className="pg-gold">{goldText(pool.pot)}</b> })}</span><span aria-hidden="true">·</span><span>{tn(b.bettors, "{n} parieur", "{n} parieurs")}</span><span aria-hidden="true">·</span><span>{t("Les gagnants se partagent tout le pot, au prorata de leur mise")}</span></div>

    {b.status === "open" && (!gold?.cashier ? <p className="tv-mut">{t("Un officier doit d'abord nommer le caissier.")}</p> : b.canTrade ? (
      <form className="pm-buy" onSubmit={stake}>
        <div className="row">
          <div className="pm-seg" role="group" aria-label={t("Côté")}>
            <button type="button" className="y" aria-pressed={side === "yes"} onClick={() => setSide("yes")}>{t("OUI")}</button>
            <button type="button" className="n" aria-pressed={side === "no"} onClick={() => setSide("no")}>{t("NON")}</button>
          </div>
          <input type="number" min={1} step={1} value={amount} onChange={e => setAmount(e.target.value)} aria-label={t("Pièces d'or à miser")} style={{ width: 100 }} />
          <span>{t("po")}</span>
          <button type="submit" className="btn primary" disabled={busy || !est || short || over}>{t("Miser")}</button>
        </div>
        <p className="pm-sum" style={{ margin: 0 }}>{!est ? t("Mise au moins 1 po.")
          : short ? t("Tu n'as que {n} disponibles.", { n: goldText(gold!.available) })
          : over ? t("Au plus {max} par pari : il te reste {left} sur celui-ci.", { max: goldText(gold!.maxStake), left: goldText(left) })
          : tx("Si {side} gagne : environ {gain} pour ta mise de {stake} (cote {odds} après elle). La cote bouge avec les mises suivantes : le gain exact est fixé quand le pari est tranché.", {
            side: sideLabel(side), gain: <b>{goldText(est.gain, true)}</b>, stake: goldText(copper), odds: odds(est.oddsAfter),
          })}</p>
        <p className="pg-hint">{tx("Tu as {n} disponibles · au plus {max} par pari{left} · pas de revente en or", {
          n: <b className="pg-gold">{goldText(gold.available)}</b>, max: goldText(gold.maxStake),
          left: mineTotal > 0 ? t(" (il te reste {n} sur celui-ci)", { n: goldText(left) }) : "",
        })}</p>
      </form>
    ) : <p className="tv-mut">{b.why === "creator" ? t("Tu as ouvert ce pari : tu ne peux pas parier dessus.") : b.why === "excluded" ? t("Tu es concerné par ce pari : tu ne peux pas parier dessus.") : null}</p>)}
    {b.status === "closed" && <p className="tv-mut">{canManage && !traded ? t("Mises fermées : tranche le résultat dans le menu « … ».") : t("Mises fermées : le bookmaker va trancher.")}</p>}
    {b.status === "cancelled" && <p className="tv-mut">{t("Pari annulé : chacun a récupéré sa mise.")}</p>}

    {mineTotal > 0 && (
      <div className="pm-mine">
        <span>{tx("Ta mise : {stake}", { stake: <b>{mineParts}</b> })}{" · "}
          {b.status === "resolved" ? (b.mine.won ? tx("tu as reçu {n}", { n: <b className="pg-gold">{goldText(b.mine.won)}</b> }) : t("perdue"))
            : b.status === "cancelled" ? t("remboursée")
            : <>{b.mine.stakeYes > 0 && tx("si OUI gagne maintenant : {n}", { n: <b className="pg-gold">≈ {goldText(b.mine.ifYes, true)}</b> })}
              {b.mine.stakeYes > 0 && b.mine.stakeNo > 0 && " · "}
              {b.mine.stakeNo > 0 && tx("si NON gagne maintenant : {n}", { n: <b className="pg-gold">≈ {goldText(b.mine.ifNo, true)}</b> })}</>}</span>
      </div>
    )}
  </>;
}

/**
 * Carte « Ton or » : solde, demande de retrait en cours, caissier ; « Déposer… » et « Retirer… ». Toujours dans la vue
 * Paris, et aussi Taverne coupée (TavernGoldOff) : chacun doit pouvoir récupérer son or.
 */
export function GoldWallet({ gold, groupId, guard, onDone, caisseLink = false }: {
  gold: GoldInfo; groupId: string; guard: Guard; onDone: () => Promise<unknown>; caisseLink?: boolean;
}) {
  const [dialog, setDialog] = useState<null | "deposit" | "withdraw">(null);
  const onDeposit = () => setDialog("deposit"), onWithdraw = () => setDialog("withdraw");
  const whole = Math.floor(gold.available / GOLD.copperPerGold);
  return (
    <section className="tv-card pg-wallet-card"><h3>{t("Ton or")}</h3>
      {dialog === "deposit" && <DepositInfo gold={gold} onClose={() => setDialog(null)} />}
      {dialog === "withdraw" && <WithdrawDialog gold={gold} onClose={() => setDialog(null)}
        onAsk={amount => guard(async () => { await post(`/groups/${groupId}/tavern/gold/withdrawals`, { amount }); setDialog(null); await onDone(); })} />}
      <div className="tv-sol">{num(whole)}<small>{t("po disponibles")}</small></div>
      {gold.available % GOLD.copperPerGold > 0 && <p className="pg-hint">{t("{n} en tout", { n: goldText(gold.available) })}</p>}
      <div className="pg-wallet" style={{ marginTop: 8 }}>
        <div className="l"><span>{t("Engagé dans des paris")}</span><b>{goldText(gold.engaged)}</b></div>
        {gold.requested && <div className="l"><span>{t("Retrait demandé : {n}", { n: goldText(gold.requested.amount) })}</span>
          <button type="button" className="ps-link" onClick={() => void guard(async () => { await post(`/groups/${groupId}/tavern/gold/withdrawals/${gold.requested!.id}/cancel`, {}); await onDone(); })}>{t("Annuler la demande")}</button></div>}
        <div className="l"><span>{t("Caissier")}</span><b>{gold.cashier ? <CharName name={gold.cashier.name} cls={gold.cashier.cls} /> : t("pas encore nommé")}</b></div>
      </div>
      <div className="pg-btns">
        <button type="button" className="btn sm" disabled={!gold.cashier} onClick={onDeposit}>{t("Déposer…")}</button>
        <button type="button" className="btn sm" disabled={!gold.cashier || !!gold.requested || gold.available < GOLD.copperPerGold} onClick={onWithdraw}>{t("Retirer…")}</button>
      </div>
      <p className="tv-mut" style={{ marginTop: 8 }}>{gold.cashier
        ? t("Déposer : donne tes PO à {who} en jeu, il les note ici. Retirer : il te les renvoie en jeu.", { who: gold.cashier.name })
        : t("Un officier doit d'abord nommer le caissier.")}</p>
      {caisseLink && <Link className="btn sm" to={`/groups/${groupId}/membres/taverne/paris/caisse`} style={{ marginTop: 8 }}>{t("🪙 Caisse")}</Link>}
    </section>
  );
}

function DepositInfo({ gold, onClose }: { gold: GoldInfo; onClose: () => void }) {
  return (
    <Modal label="pg-dep-t" className="tv-ask" onClose={onClose}>
      <DialogHead id="pg-dep-t" title={t("Déposer de l'or")} onClose={onClose} />
      <p>{t("Donne tes PO à {who} en jeu, par échange ou par courrier. Il les note sur le site : elles arrivent alors dans « Ton or ».", { who: gold.cashier?.name ?? "?" })}</p>
      <p className="tv-mut">{t("Ton solde est limité à {bal} et tes mises à {n} par pari. Tu peux reprendre ton or disponible quand tu veux avec « Retirer… ».", { bal: goldText(gold.maxBalance), n: goldText(gold.maxStake) })}</p>
      <div className="pg-warn">{BLIZZARD_NOTE()}</div>
      <div className="row tv-ask-b"><button type="button" className="btn primary sm" onClick={onClose}>{t("Compris")}</button></div>
    </Modal>
  );
}

function WithdrawDialog({ gold, onClose, onAsk }: { gold: GoldInfo; onClose: () => void; onAsk: (amount: number) => Promise<void> }) {
  const max = Math.floor(gold.available / GOLD.copperPerGold);
  const [count, setCount] = useState(String(max));
  const [busy, setBusy] = useState(false);
  const n = Math.floor(Number(count));
  const ok = n >= 1 && n <= max;
  return (
    <Modal label="pg-wd-t" className="tv-ask" onClose={onClose}>
      <DialogHead id="pg-wd-t" title={t("Retirer de l'or")} onClose={onClose} />
      <div className="fld"><label htmlFor="pg-wd-n">{t("Pièces d'or à retirer")}</label>
        <input id="pg-wd-n" type="number" min={1} max={max} step={1} value={count} onChange={e => setCount(e.target.value)} /></div>
      <p className="tv-mut">{t("Tu as {n} disponibles. La somme reste bloquée jusqu'à ce que {who} te l'envoie en jeu.", { n: goldText(gold.available), who: gold.cashier?.name ?? "?" })}</p>
      <div className="row tv-ask-b">
        <button type="button" className="btn sm" onClick={onClose}>{t("Retour")}</button>
        <button type="button" className="btn primary sm" disabled={!ok || busy} onClick={() => { setBusy(true); void onAsk(n * GOLD.copperPerGold).finally(() => setBusy(false)); }}>{t("Demander le retrait")}</button>
      </div>
    </Modal>
  );
}

/** Taverne coupée (relecture finale du 17/12) : la caisse continue, chacun voit son or et peut demander à le récupérer. */
export function TavernGoldOff({ groupId, guard, officer, myId }: { groupId: string; guard: Guard; officer: boolean; myId: string | undefined }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["gold", groupId], queryFn: () => get<{ available: number; engaged: number; requested: GoldInfo["requested"]; cashier: BetWho | null; limits: { maxStake: number; maxBalance: number } }>(`/groups/${groupId}/tavern/gold`) });
  const g = q.data;
  if (!g) return null;
  const isCashier = !!myId && g.cashier?.userId === myId;
  if (!g.cashier && !g.available && !g.engaged && !g.requested && !officer) return null;
  const gold: GoldInfo = { available: g.available, engaged: g.engaged, requested: g.requested, cashier: g.cashier, maxStake: g.limits.maxStake, maxBalance: g.limits.maxBalance };
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["gold", groupId] }), ...goldKeys(groupId).map(queryKey => qc.invalidateQueries({ queryKey }))]);
  return <div style={{ maxWidth: 420 }}><GoldWallet gold={gold} groupId={groupId} guard={guard} onDone={refresh} caisseLink={officer || isCashier} /></div>;
}
