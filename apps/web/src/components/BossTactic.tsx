import { TACTIC_BLOCKS, TACTIC_LIMITS, type Tactic, type TacticBlock } from "@forever/game-data";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, get, put } from "../api";
import { dateLocale, getLang, N, t } from "../i18n";

/**
 * Onglet « Tactique » de la fiche d'un boss des trois raids du Journal (Barrow Deeps, Hyjal Summit, Onyxia's Lair) : la
 * tactique de base livrée avec le produit, retouchée bloc par bloc par les officiers (une zone de texte par bloc, un point
 * par ligne). Les membres lisent le résultat. Classes CSS « bt- ».
 */

export interface TacticRow {
  key: string; name: string; raid: string; base: Tactic | null; unsure: boolean; ref: string | null;
  edits: Partial<Record<TacticBlock, { lines: string[]; by: string; at: string }>>;
}
export interface TacticsData { canEdit: boolean; bosses: TacticRow[] }

export const useTactics = (groupId: string) =>
  useQuery({ queryKey: ["tactics", groupId, getLang()], queryFn: () => get<TacticsData>(`/groups/${groupId}/tactics`) });

const BLOCK_LABEL: Record<TacticBlock, string> = {
  tank: N("Tank"), heal: N("Soigneurs"), melee: N("Corps à corps"), ranged: N("Distance"), spells: N("Sorts du boss"),
};
/** Brouillons par groupe, boss et bloc (texte pas encore enregistré) : gardés en changeant d'onglet ou de boss, comme ceux du
 * plan (BossPlan.tsx), jusqu'à l'enregistrement ou au retour à la base. */
const drafts = new Map<string, string>();
let warnOn = false;
const warnUnsaved = () => {
  if (warnOn || typeof window === "undefined") return;
  warnOn = true;
  window.addEventListener("beforeunload", e => { if (drafts.size > 0) e.preventDefault(); });
};

const when = (iso: string) => new Intl.DateTimeFormat(dateLocale(), { day: "numeric", month: "long", year: "numeric" }).format(new Date(iso));

export function BossTactic({ groupId, bossKey }: { groupId: string; bossKey: string }) {
  const q = useTactics(groupId);
  if (!q.data) return null;
  const row = q.data.bosses.find(b => b.key === bossKey);
  if (!row) return null;
  return (
    <div className="bt">
      {row.unsure && <p className="hint bt-unsure">{t("Tactique à vérifier en jeu : une seule source, ou des sources qui se contredisent.")}</p>}
      {row.base && row.base.phases.length > 0 && (
        <div className="bt-block"><div className="bt-h"><b>{t("Phases")}</b></div>
          <ol className="bt-list">{row.base.phases.map((p, i) => <li key={i}>{p}</li>)}</ol></div>
      )}
      {TACTIC_BLOCKS.map(block => <Block key={`${block}:${row.edits[block]?.at ?? ""}`} groupId={groupId} row={row} block={block} canEdit={q.data.canEdit} />)}
      {row.ref && <p className="hint bt-ref">{t("Référence : {ref}", { ref: row.ref })}</p>}
      <p className="hint bt-foot">{t("Sans retouche, chacun lit la base dans la langue de son jeu. Une retouche s'affiche telle que tu l'as écrite.")}</p>
    </div>
  );
}

function Block({ groupId, row, block, canEdit }: { groupId: string; row: TacticRow; block: TacticBlock; canEdit: boolean }) {
  const qc = useQueryClient();
  const edit = row.edits[block];
  const base = row.base?.[block] ?? [];
  const shown = edit ? edit.lines : base;
  const saved = shown.join("\n");
  const draftKey = `${groupId}|${row.key}|${block}`;
  const [text, setTextState] = useState(() => drafts.get(draftKey) ?? saved);
  const setText = (next: string) => {
    if (next === saved) drafts.delete(draftKey);
    else { drafts.set(draftKey, next); warnUnsaved(); }
    setTextState(next);
  };
  const [showBase, setShowBase] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const max = block === "spells" ? TACTIC_LIMITS.spells : TACTIC_LIMITS.points;
  const send = async (lines: string[] | null) => {
    setError(null); setBusy(true);
    try {
      await put(`/groups/${groupId}/tactics/${encodeURIComponent(row.key)}`, { block, lines });
      drafts.delete(draftKey);
      await qc.invalidateQueries({ queryKey: ["tactics", groupId] });
      setTextState(lines === null ? base.join("\n") : lines.join("\n"));
    } catch (e) { setError(e instanceof ApiError ? e.message : t("Enregistrement impossible.")); }
    setBusy(false);
  };
  return (
    <div className="bt-block">
      <div className="bt-h"><b>{t(BLOCK_LABEL[block])}</b>
        {edit && <small className="muted">{edit.by ? t("retouchée le {date} par {name}", { date: when(edit.at), name: edit.by }) : t("retouchée le {date}", { date: when(edit.at) })}</small>}</div>
      {canEdit ? (
        <>
          <textarea className="bt-text" rows={Math.max(3, Math.min(max, text.split("\n").length + 1))} value={text} disabled={busy}
            aria-label={t(BLOCK_LABEL[block])} onChange={e => setText(e.target.value)}
            placeholder={t("Un point par ligne ({n} au plus, {len} caractères chacun)", { n: max, len: TACTIC_LIMITS.point })} />
          <div className="row bt-actions" style={{ gap: 6, flexWrap: "wrap" }}>
            <button type="button" className="btn sm" disabled={busy || text === saved} onClick={() => void send(text.split("\n"))}>{t("Enregistrer")}</button>
            {base.length > 0 && <button type="button" className="btn ghost sm" aria-pressed={showBase} onClick={() => setShowBase(!showBase)}>{showBase ? t("Masquer la base") : t("Voir la base")}</button>}
            {edit && <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void send(null)}>{t("Revenir à la base")}</button>}
            {text !== saved && <small className="muted">{t("Changements non enregistrés.")}</small>}
          </div>
          {showBase && <ul className="bt-list bt-base" aria-label={t("Base")}>{base.map((l, i) => <li key={i}>{l}</li>)}</ul>}
          {error && <div className="alert error" role="alert">{error}</div>}
        </>
      ) : shown.length ? <ul className="bt-list">{shown.map((l, i) => <li key={i}>{l}</li>)}</ul> : <p className="hint" style={{ margin: 0 }}>—</p>}
    </div>
  );
}
