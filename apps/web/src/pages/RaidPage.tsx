import { RaidLogPanel, RaidLogTabs, type RaidLogView } from "../components/RaidLog";
import { RaidSummaryPanel } from "../components/RaidSummary";
import { effectsOf, computeCoverage, exclusiveBudget, GROUP_SIZE, RAID_EFFECTS, roleCounts, roleOf, type EffectKind } from "@forever/game-data";
import { useGameText } from "../gameText";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ApiError, del, get, patch, post, put, slotKey, type Character, type RaidChar, type RaidSignup, type RaidSlot } from "../api";
import { RaidExport } from "../components/RaidExport";
import { useLiveListener, type LiveEvent } from "../live";
import { useMe } from "../auth";
import { MyAnswer, RaidSignups } from "../components/RaidSignups";
import { LootModePicker, SoftReservePanel } from "../components/Loot";
import { compGroups, compOfGroup, formatLabel, groupInComp, raidGroupsOf, RAID_FORMATS, seatsOf, type LootMode, type RaidFormat, type RaidSize, type RoleTargets, type SeatHold } from "@forever/game-data";
import { CompoBoard, HoldDialog, seatName, useReveal, type Seated, type SeatView } from "../components/CompoBoard";
import { benchList, RaidAssist, type AssistEntry, type BenchHistory } from "../components/RaidAssist";
import { CouncilPicker, RaidPrepPanel } from "../components/RaidPrep";
import { RaidHealsPanel } from "../components/RaidHeals";
import { RaidReach, type Reach } from "../components/RaidReach";
import { SIGNUP_AVAILABLE, SIGNUP_LABEL } from "@forever/game-data";
import { ClassIcon } from "../components/Icons";
import { DateTimeField, longDate, partsOf } from "../components/DateTime";
import { syncAge } from "../addonImport";
import { FloatingTip } from "../components/ItemTooltip";
import { DialogHead, Modal } from "../components/Dialog";
import { RoleIcon, RoleTag, type RoleName } from "../components/RoleIcon";
import { N, t, tn, tx } from "../i18n";
import { lootModeHintText, lootModeName, signupLabel } from "../i18n/game";

/** Carte d'un joueur au survol : spé, inscription, métiers, niveau d'objet moyen et BiS obtenus. */
function PlayerCard({ e, c }: { e: Entry; c?: Character }) {
  const gt = useGameText();
  const cl = { color: gt.color(e.cls) };
  const st = c?.gearStats;
  const profs = c ? [c.professions.prof1, c.professions.prof2].filter(p => p.name) : [];
  return (
    <>
      <div className="t-name" style={{ color: cl?.color }}>{e.name}</div>
      <div className="t-row">{[e.level ? t("Niveau {n}", { n: e.level }) : null, gt.specOrClass(e.cls, e.spec), c?.realm || null, c?.ilvl ? `ilvl ${c.ilvl}` : null].filter(Boolean).join(" · ")}</div>
      <div className="t-dim">{e.guest ? t("Inscrit depuis Discord, sans compte sur le site") : t("Joueur : {name}", { name: e.owner })}</div>
      {e.signup && <div className="t-row">{t("Inscription : {status}", { status: signupLabel(e.signup.status) })}{e.signup.note ? t(" — « {note} »", { note: e.signup.note }) : ""}</div>}
      {profs.length > 0 && <div className="t-row">{t("Métiers : {list}", { list: profs.map(p => `${p.name} ${p.skill}`).join(", ") })}</div>}
      {c && !e.guest && <div className={c.addonSyncedAt ? "t-dim" : "t-warn"}>{t("Addon : {state}", { state: syncAge(c.addonSyncedAt).text })}{!c.addonSyncedAt && t(" (équipement et talents saisis à la main)")}</div>}
      {st && (
        <div className="t-where">
          <div className="t-row t-split"><span>{t("Niveau d'objet moyen")}</span><b className="t-ilvl">{st.ilvl != null ? String(st.ilvl).replace(".", ",") : "—"}</b></div>
          <div className="t-dim">{t("{filled}/{total} emplacements renseignés", { filled: st.filled, total: st.total })}</div>
          <div className="t-row t-split"><span>{t("BiS obtenus")}</span><b>{st.got}/{st.total}</b></div>
          <div className="pbar" aria-hidden="true"><i style={{ width: `${Math.round(st.got / st.total * 100)}%` }} /></div>
          {st.bis < st.total && <div className="t-dim">{tn(st.bis, "{n} objectif BiS choisi", "{n} objectifs BiS choisis")}</div>}
        </div>
      )}
    </>
  );
}

interface RaidResponse { raid: { id: string; name: string; scheduledAt: string | null; description: string; rosterPublished: boolean; lootMode: LootMode; srHidden: boolean; size: RaidSize; comps: number; targets: RoleTargets; customTargets: boolean; holds: SeatHold[] }; version: string; canEdit: boolean; slots: RaidSlot[]; characters: RaidChar[]; signups: RaidSignup[]; log: RaidLogView | null; /** Un bilan par compo (raid « 2 × 10 »). */ logs: (RaidLogView | null)[] }
interface SaveResponse { slots: RaidSlot[]; version: string; merged: boolean; raid: { name: string; scheduledAt: string | null; description: string } }
/** Dernier état connu du serveur : base de la fusion quand deux officiers modifient la compo en même temps. */
interface ServerState { version: string; slots: RaidSlot[]; name: string; scheduledAt: string | null; description: string }

const KIND_LABEL: Record<EffectKind, string> = { buff: N("Buffs de raid"), aura: N("Auras et totems (par groupe)"), debuff: N("Debuffs sur la cible"), utility: N("Utilitaires") };
const EXCL_LABEL: Record<string, string> = { blessing: N("Bénédictions / paladins"), curse: N("Malédictions / démonistes"), judgement: N("Jugements / paladins"), "air-totem": N("Totems d'air / chamans"), "pally-aura": N("Auras / paladins") };

type RaidTab = "compo" | "inscriptions" | "soins" | "preparation" | "butin" | "bilan" | "reglages";
type Pick = { kind: "bench"; key: string } | { kind: "slot"; group: number; pos: number } | null;

/** Ce qu'on peut placer : un perso du site, ou un inscrit sans compte (classe et spé choisies sur Discord). */
interface Entry {
  key: string; ref: { characterId: string } | { signupId: string };
  name: string; cls: string; spec: string; signup?: RaidSignup; guest: boolean;
  /** Joueur propriétaire du perso (site) ; niveau du perso si connu. */
  owner: string; level: number | null;
}

export function RaidPage() {
  const { groupId = "", raidId = "", tab: tabParam } = useParams();
  const qc = useQueryClient();
  const nav = useNavigate();
  const gt = useGameText();
  const raidQ = useQuery({ queryKey: ["raid", raidId], queryFn: () => get<RaidResponse>(`/groups/${groupId}/raids/${raidId}`) });
  const charsQ = useQuery({ queryKey: ["group-chars", groupId], queryFn: () => get<{ characters: Character[] }>(`/groups/${groupId}/characters`) });

  const [slots, setSlots] = useState<RaidSlot[]>([]);
  const [name, setName] = useState("");
  const [when, setWhen] = useState<string | null>(null);
  const [desc, setDesc] = useState("");
  const [pick, setPick] = useState<Pick>(null);
  // Glisser-déposer (refonte du 09/11) : ce qui est glissé, et la place survolée
  const [drag, setDrag] = useState<Pick>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  // Téléphone : « Placer X dans… » (feuille par groupe)
  const [sheet, setSheet] = useState<string | null>(null);
  const [status, setStatus] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const [filter, setFilter] = useState("");
  // Panneaux sous les compos : qui peut venir, couverture (numéro de la compo) ; place libre à réserver ; persos non inscrits
  const [assistPick, setAssistOf] = useState<number | null>(null);
  const [coverPick, setCoverOf] = useState<number | null>(null);
  const [holdAt, setHoldAt] = useState<{ g: number; p: number } | null>(null);
  const [showOthers, setShowOthers] = useState<boolean | null>(null);
  const historyQ = useQuery({ queryKey: ["bench-history", raidId], queryFn: () => get<BenchHistory>(`/groups/${groupId}/raids/${raidId}/bench-history`) });
  const [notice, setNotice] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const server = useRef<ServerState | null>(null);
  /** Numéro de la dernière modification locale ; « pending » tant qu'elle n'est pas enregistrée. */
  const edit = useRef(0);
  const pending = useRef(false);
  const myId = useMe().data?.user?.id;
  // Mes persos pour réserver : ceux rangés dans le groupe (main en tête), puis ceux sans groupe
  const myAllQ = useQuery({ queryKey: ["characters"], queryFn: () => get<{ characters: Character[] }>("/characters"), staleTime: 60_000 });
  const myLootChars = useMemo(() => {
    const here = (charsQ.data?.characters ?? []).filter(c => c.userId === myId && c.cls).sort((a, b) => Number(!!b.isMain) - Number(!!a.isMain));
    return [...here, ...(myAllQ.data?.characters ?? []).filter(c => c.cls && !c.group && !here.some(h => h.id === c.id))];
  }, [charsQ.data, myAllQ.data, myId]);

  const applyServer = (st: ServerState) => {
    server.current = st;
    setSlots(st.slots); setName(st.name); setWhen(st.scheduledAt); setDesc(st.description);
  };
  const fromResponse = (d: RaidResponse): ServerState =>
    ({ version: d.version, slots: d.slots, name: d.raid.name, scheduledAt: d.raid.scheduledAt, description: d.raid.description });

  // Premier chargement, puis chaque nouvelle version venue d'ailleurs (autre officier, autre onglet),
  // sauf pendant une modification locale en cours : elle sera fusionnée à l'enregistrement.
  useEffect(() => {
    const d = raidQ.data;
    if (!d || pending.current || d.version === server.current?.version) return;
    applyServer(fromResponse(d));
  }, [raidQ.data]); // eslint-disable-line react-hooks/exhaustive-deps

  useLiveListener(useCallback((e: LiveEvent) => {
    if (e.t !== "raid" || e.r !== raidId || !e.by || e.by === myId || !e.byName) return;
    setNotice(t("{name} vient de modifier ce raid.", { name: e.byName }));
    window.setTimeout(() => setNotice(null), 5000);
  }, [raidId, myId]));

  const canEdit = !!raidQ.data?.canEdit;
  // Sans-réponse, relances et demandes (officiers)
  const reachQ = useQuery({ queryKey: ["reach", raidId], queryFn: () => get<Reach>(`/groups/${groupId}/raids/${raidId}/reach`), enabled: canEdit });
  const chars = useMemo(() => new Map((charsQ.data?.characters ?? []).map(c => [c.id, c])), [charsQ.data]);
  // Spé et statut choisis à l'inscription, par perso
  const signupByChar = useMemo(() => new Map((raidQ.data?.signups ?? []).filter(s => s.characterId).map(s => [s.characterId!, s])), [raidQ.data]);
  const entries = useMemo(() => {
    const m = new Map<string, Entry>();
    for (const c of charsQ.data?.characters ?? []) {
      const su = signupByChar.get(c.id);
      m.set(`c:${c.id}`, { key: `c:${c.id}`, ref: { characterId: c.id }, name: c.name, cls: c.cls, spec: su?.spec || c.spec1, owner: c.owner ?? "", level: c.level, signup: su, guest: false });
    }
    for (const su of raidQ.data?.signups ?? []) {
      if (su.userId || !su.cls) continue; // inscrit sans compte (un « absent » n'a pas de classe)
      m.set(`s:${su.id}`, { key: `s:${su.id}`, ref: { signupId: su.id }, name: su.displayName, cls: su.cls, spec: su.spec, owner: "Discord", level: null, signup: su, guest: true });
    }
    return m;
  }, [charsQ.data, raidQ.data, signupByChar]); // eslint-disable-line react-hooks/exhaustive-deps
  const entryAt = (s: RaidSlot) => entries.get(slotKey(s));
  const [hover, setHover] = useState<{ key: string; rect: DOMRect } | null>(null);
  const hoverProps = (e: Entry) => ({
    onMouseEnter: (ev: React.MouseEvent<HTMLElement>) => setHover({ key: e.key, rect: ev.currentTarget.getBoundingClientRect() }),
    onMouseLeave: () => setHover(null),
    onFocus: (ev: React.FocusEvent<HTMLElement>) => setHover({ key: e.key, rect: ev.currentTarget.getBoundingClientRect() }),
    onBlur: () => setHover(null),
  });
  const hovered = hover ? entries.get(hover.key) : undefined;
  const placed = new Set(slots.map(slotKey));
  const matches = (e: Entry) => !filter || `${e.name} ${e.owner} ${e.cls} ${e.spec} ${gt.cls(e.cls)} ${gt.spec(e.cls, e.spec)}`.toLowerCase().includes(filter.toLowerCase());
  const allChars = charsQ.data?.characters ?? [];
  const available = (e: Entry) => !!e.signup && SIGNUP_AVAILABLE.includes(e.signup.status);
  const order = (e: Entry) => SIGNUP_AVAILABLE.indexOf(e.signup!.status);
  const free = [...entries.values()].filter(e => !placed.has(e.key) && matches(e));
  const benchSigned = free.filter(available).sort((a, b) => order(a) - order(b));
  const benchOthers = free.filter(e => !e.guest && !e.signup);
  const bench = [...benchSigned, ...benchOthers];
  const size = raidQ.data?.raid.size ?? 40, comps = raidQ.data?.raid.comps ?? 1;
  const format: RaidFormat = { size, comps };
  // Un seul raid depuis (format changé) : les panneaux de la compo 2 se ferment
  const assistOf = assistPick && assistPick <= comps ? assistPick : null, coverOf = coverPick && coverPick <= comps ? coverPick : null;
  // Chaque compo comptée de son côté : places, couverture, sources limitées (raid « 2 × 10 » : groupes aux numéros du jeu)
  const boards = Array.from({ length: comps }, (_, i) => i + 1).map(comp => {
    const mine = slots.flatMap(s => { const e = compOfGroup(s.group, format) === comp ? entryAt(s) : undefined; return e ? [{ s, e }] : []; });
    const members = mine.map(({ s, e }) => ({ characterId: e.key, cls: e.cls, spec: e.spec || null, group: groupInComp(s.group, format) }));
    return {
      comp, seats: new Map<string, Seated>(mine.map(({ s, e }) => [`${s.group}:${s.pos}`, e])), keys: new Set(mine.map(({ e }) => e.key)),
      coverage: computeCoverage(members, effectsOf(gt.game)), budget: exclusiveBudget(members, effectsOf(gt.game)).filter(b => b.available > 0 || members.length),
    };
  });

  const persist = (next: RaidSlot[], meta = { name, when, desc }) => {
    setSlots(next);
    if (!canEdit) return;
    window.clearTimeout(timer.current);
    const mine = ++edit.current;
    pending.current = true;
    setStatus(t("Enregistrement…"));
    timer.current = window.setTimeout(async () => {
      const base = server.current;
      try {
        const res = await put<SaveResponse>(`/groups/${groupId}/raids/${raidId}`, {
          name: meta.name.trim() || "Raid", scheduledAt: meta.when, description: meta.desc, slots: next,
          ...(base && { base }),
        });
        const st: ServerState = { version: res.version, slots: res.slots, ...res.raid };
        if (edit.current === mine) {
          pending.current = false;
          // Fusion avec les changements d'un autre officier : on affiche le résultat
          if (res.merged) applyServer(st); else server.current = st;
        } else server.current = st;
        setStatus(res.merged ? t("Enregistré (fusionné avec les changements d'un autre officier).") : t("Enregistré.")); setError(null);
      } catch (e) {
        if (edit.current === mine) pending.current = false;
        setStatus("");
        if (e instanceof ApiError && e.status === 409) {
          const fresh = await raidQ.refetch();
          if (fresh.data) applyServer(fromResponse(fresh.data));
        }
        setError(e instanceof ApiError ? e.message : t("Enregistrement impossible."));
      }
    }, 600);
  };

  const at = (g: number, p: number) => slots.find(s => s.group === g && s.pos === p);
  /** Pose ce qui est choisi (clic) ou glissé sur une place : depuis le banc, ou déplace / échange deux places. */
  const move = (src: Pick, g: number, p: number) => {
    if (!canEdit || !src) return false;
    const here = at(g, p);
    if (src.kind === "bench") {
      const e = entries.get(src.key);
      if (!e) return false;
      const next = slots.filter(s => !(s.group === g && s.pos === p));
      next.push({ group: g, pos: p, ...e.ref });
      persist(next); return true;
    }
    if (src.group === g && src.pos === p) return false;
    const from = at(src.group, src.pos);
    const next = slots.filter(s => s !== from && s !== here);
    if (from) next.push({ ...from, group: g, pos: p });
    if (here) next.push({ ...here, group: src.group, pos: src.pos });
    persist(next); return true;
  };
  const clickSlot = (g: number, p: number) => {
    if (!canEdit) return;
    if (pick) {
      if (!(pick.kind === "slot" && pick.group === g && pick.pos === p)) move(pick, g, p);
      setPick(null); return;
    }
    if (at(g, p)) setPick({ kind: "slot", group: g, pos: p });
    else setHoldAt({ g, p }); // place libre : la réserver (classe, spé, note)
  };
  const endDrag = () => { setDrag(null); setDropOn(null); };
  /** Une place accepte un dépôt (glisser-déposer à la souris) ; le clic-clic reste pour le clavier et le tactile. */
  const dropProps = (g: number, p: number) => canEdit ? {
    onDragOver: (ev: React.DragEvent) => { if (!drag) return; ev.preventDefault(); ev.dataTransfer.dropEffect = "move"; setDropOn(`${g}:${p}`); },
    onDragLeave: () => setDropOn(d => (d === `${g}:${p}` ? null : d)),
    onDrop: (ev: React.DragEvent) => { ev.preventDefault(); move(drag, g, p); setPick(null); endDrag(); },
  } : {};
  const dragProps = (src: NonNullable<Pick>, label: string) => canEdit ? {
    draggable: true,
    onDragStart: (ev: React.DragEvent) => { ev.dataTransfer.effectAllowed = "move"; ev.dataTransfer.setData("text/plain", label); setPick(null); setHover(null); setDrag(src); },
    onDragEnd: endDrag,
  } : {};
  const dragged = drag ? (drag.kind === "bench" ? entries.get(drag.key) : (() => { const s = at(drag.group, drag.pos); return s ? entryAt(s) : undefined; })()) : undefined;
  /** Téléphone : un perso du banc ouvre « Placer X dans… » ; ordinateur : il est choisi, puis la place. */
  const phone = () => typeof window !== "undefined" && window.matchMedia("(max-width: 720px)").matches;
  const firstFree = (groups: readonly number[]) => {
    for (const g of groups) for (let p = 1; p <= GROUP_SIZE; p++) if (!at(g, p)) return { g, p };
    return null;
  };
  const allGroups = Array.from({ length: raidGroupsOf(format) }, (_, i) => i + 1);
  const addToRaid = (e: Entry, groups: readonly number[] = allGroups) => { const f = firstFree(groups); if (f) persist([...slots, { group: f.g, pos: f.p, ...e.ref }]); else setError(t("Plus de place libre : retire d'abord quelqu'un.")); };
  const removeFrom = (g: number, p: number) => { setPick(null); persist(slots.filter(s => !(s.group === g && s.pos === p))); };

  if (raidQ.isLoading || charsQ.isLoading) return <p className="muted">{t("Chargement…")}</p>;
  if (!raidQ.data) return <div className="panel empty"><h2>{t("Raid introuvable")}</h2><Link to={`/groups/${groupId}`}>{t("Retour à la guilde")}</Link></div>;

  const r = raidQ.data.raid;
  const forever = gt.game === "forever";
  // Inscrits qui viennent (présent, en retard), par rôle : pour tout le monde (refonte du 09/11) ; placés / visés : Compo › Besoins
  const comingSignups = raidQ.data.signups.filter(x => x.status === "present" || x.status === "late");
  const comingRoles = roleCounts(comingSignups.map(x => ({ characterId: x.id, cls: x.cls, spec: x.spec || null, group: 0 })));
  const answered = raidQ.data.signups.filter(x => x.status !== "absent").length;
  // Onglets selon le moment (refonte du 09/11) : avant le raid, les inscriptions d'abord ; après (bilan reçu, ou 3 h après
  // l'heure), le bilan d'abord. Butin : seulement en soft reserve ou en conseil ; le mode de butin se règle dans Réglages.
  // Raid « 2 × 10 » : le bilan d'abord quand les deux compos ont fini (l'autre joue peut-être encore)
  const after = (raidQ.data.logs.length > 0 && raidQ.data.logs.every(l => l?.addon)) || (!!when && Date.now() > Date.parse(when) + 3 * 3600e3);
  // Rempli à la main (22/12/2026) : un officier a l'onglet dès l'heure du raid, tous dès qu'il y a une saisie ; pendant les 3 h,
  // les onglets d'avant le raid restent (Soins, Préparation). Raid sans date : pas d'onglet tant qu'il n'a pas de bilan
  const past = !when || Date.parse(when) <= Date.now();
  const lootTab = r.lootMode === "softres" || r.lootMode === "council";
  const ins: [RaidTab, string] = ["inscriptions", t("Inscriptions · {n}", { n: answered })];
  const tabs: [RaidTab, string][] = [
    ...(after ? [["bilan", t("Bilan")], ins, ["compo", t("Compo")]] as [RaidTab, string][] : [ins, ["compo", t("Compo")]] as [RaidTab, string][]),
    // Plan des soins (addon 1.8.0) : juste après la compo, comme la Préparation (Forever, avant le raid)
    ...(!after && forever ? [["soins", t("Soins")], ["preparation", t("Préparation")]] as [RaidTab, string][] : []),
    ...(lootTab ? [["butin", t("Butin")]] as [RaidTab, string][] : []),
    ...(!after && (raidQ.data.logs.some(l => l) || (!!when && past && canEdit)) ? [["bilan", t("Bilan")]] as [RaidTab, string][] : []),
    ...(canEdit ? [["reglages", t("Réglages")]] as [RaidTab, string][] : []),
  ];
  const tab: RaidTab = tabs.some(([k]) => k === tabParam) ? tabParam as RaidTab : tabs[0]![0];
  const setTab = (k: RaidTab) => nav(`/groups/${groupId}/raids/${raidId}${k === tabs[0]![0] ? "" : `/${k}`}`, { replace: true });
  const publish = () => void (async () => {
    try {
      if (r.rosterPublished) await del(`/groups/${groupId}/raids/${raidId}/roster`);
      else await post(`/groups/${groupId}/raids/${raidId}/roster`);
      await qc.invalidateQueries({ queryKey: ["raid", raidId] });
    } catch (e) { setError(e instanceof ApiError ? e.message : t("Action impossible.")); }
  })();
  const sheetEntry = sheet ? entries.get(sheet) : undefined;
  const seatView = (g: number, p: number, c: Seated | undefined): SeatView => {
    const e = c ? entries.get(c.key) : undefined;
    const sel = pick?.kind === "slot" && pick.group === g && pick.pos === p, over = dropOn === `${g}:${p}`, moving = drag?.kind === "slot" && drag.group === g && drag.pos === p;
    return {
      cls: `${(pick || drag) && !sel && !moving ? " target" : ""}${sel ? " selected" : ""}${over ? " over" : ""}${moving ? " moving" : ""}`,
      dropName: over && dragged ? dragged.name : null, disabled: !canEdit && !c,
      props: { onClick: () => clickSlot(g, p), ...(e && !drag ? hoverProps(e) : {}), ...dropProps(g, p), ...(e ? dragProps({ kind: "slot", group: g, pos: p }, e.name) : {}) },
    };
  };
  const assistEntries = (comp: number): AssistEntry[] => [...entries.values()].map(e => ({ key: e.key, name: e.name, cls: e.cls, spec: e.spec, owner: e.owner, signup: e.signup,
    characterId: "characterId" in e.ref ? e.ref.characterId : null, placed: boards[comp - 1]!.keys.has(e.key), elsewhere: placed.has(e.key) && !boards[comp - 1]!.keys.has(e.key) }));
  const seats = seatsOf(format);
  const benchItem = (c: Entry) => {
    const on = pick?.kind === "bench" && pick.key === c.key, su = c.signup, role = roleOf(c.spec);
    return (
      <div key={c.key} className={`rp-bi${drag?.kind === "bench" && drag.key === c.key ? " moving" : ""}`}>
        <button type="button" className={`slot filled${on ? " selected" : ""}`} style={{ ["--cc" as string]: gt.color(c.cls) ?? "var(--line-2)" }}
          onClick={() => { if (phone()) { setPick(null); setSheet(c.key); } else setPick(on ? null : { kind: "bench", key: c.key }); }}
          {...(drag ? {} : hoverProps(c))} {...dragProps({ kind: "bench", key: c.key }, c.name)}>
          <ClassIcon cls={c.cls} size={20} />
          <span className="who">{c.name}{c.guest && <span className="su-guest" title={t("Inscrit depuis Discord, sans compte sur le site")}> ✱</span>}
            {(!su || su.status !== "present") && <small>{su ? signupLabel(su.status) : c.owner}</small>}</span>
          {!c.guest && "characterId" in c.ref && chars.get(c.ref.characterId) && !chars.get(c.ref.characterId)!.addonSyncedAt && <span className="rp-nosync" title={t("Jamais synchronisé avec l'addon")}>⚠</span>}
          {role && <RoleIcon role={role} size={18} pill={{ padding: "3px 4px", fontSize: 9 }} />}
        </button>
        <button type="button" className="btn rp-add" title={t("Placer à la première place libre")} aria-label={t("Ajouter {name} au raid", { name: c.name })} onClick={() => addToRaid(c)}>+</button>
      </div>
    );
  };
  const toBench = benchList({ seats, comps, targets: r.targets, entries: assistEntries(1), groupChars: allChars, history: historyQ.data });
  const compName = (comp: number) => (comps > 1 ? t("Compo {n}", { n: comp }) : t("Compo"));
  const shownCover = coverOf !== null ? boards[coverOf - 1] : undefined;
  const others = showOthers ?? (benchSigned.length === 0 || !!filter);
  const lootPicker = canEdit && (
    <section className="stack" aria-labelledby="rp-loot"><h3 id="rp-loot" style={{ margin: 0 }}>{t("Mode de butin")}</h3>
      <LootModePicker mode={r.lootMode} hidden={r.srHidden} idPrefix="rp"
        onChange={(lootMode, srHidden) => void patch(`/groups/${groupId}/raids/${raidId}/loot`, { lootMode, srHidden })
          .then(() => qc.invalidateQueries({ queryKey: ["raid", raidId] })).catch(e => setError(e instanceof ApiError ? e.message : t("Changement impossible.")))} />
    </section>
  );

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head rp-head">
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow"><Link to={`/groups/${groupId}/raids`}>{forever ? t("← Raids") : t("Retour à la guilde")}</Link></div>
          <h1>{name || t("Raid")}</h1>
          <p className="rp-meta">
            <span>{longDate(partsOf(when))}</span>
            <span aria-hidden="true">·</span><span>{comps > 1 ? t("{format} joueurs", { format: formatLabel(format) }) : t("{n} joueurs", { n: size })}</span>
            <span aria-hidden="true">·</span><span>{lootModeName(r.lootMode, gt.game)}</span>
            {r.rosterPublished && <span className="tag ok" title={t("L'annonce Discord affiche la compo")}>{t("Compo publiée")}</span>}
          </p>
          <div className="rp-coming" aria-label={t("Inscrits qui viennent")}>
            <b>{tn(comingSignups.length, "{n} vient", "{n} viennent")}</b>
            <RoleTag role="Tank" text={tn(comingRoles.Tank, "{n} tank", "{n} tanks")}>{comingRoles.Tank}</RoleTag>
            <RoleTag role="Heal" text={tn(comingRoles.Heal, "{n} heal", "{n} heals")}>{comingRoles.Heal}</RoleTag>
            <RoleTag role="DPS" text={`${comingRoles.DPS} DPS`}>{comingRoles.DPS}</RoleTag>
          </div>
        </div>
        {canEdit && <button type="button" className="btn rp-gear" aria-label={t("Réglages du raid")} aria-pressed={tab === "reglages"} onClick={() => setTab("reglages")}>⚙</button>}
      </div>
      {desc && <p className="rp-desc">{desc}</p>}
      {forever && !after && <MyAnswer groupId={groupId} raidId={raidId} raidName={name || r.name} signups={raidQ.data.signups} groupChars={allChars} />}
      {error && <div className="alert error" role="alert">{error}</div>}
      {notice && <div className="alert info" role="status">{notice}</div>}
      {hover && hovered && !drag && (
        <FloatingTip rect={hover.rect}><PlayerCard e={hovered} c={"characterId" in hovered.ref ? chars.get(hovered.ref.characterId) : undefined} /></FloatingTip>
      )}

      <div className="panel lift">
        <div className="rp-tabbar">
        <div className="tabs rp-tabs" role="tablist" style={{ ["--n" as string]: tabs.length } as React.CSSProperties}>
          {tabs.map(([k, l]) => <button key={k} type="button" role="tab" className={`tab${k === "reglages" ? " rp-settab" : ""}`} aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        {tab === "compo" && canEdit && <button type="button" className={`btn sm${r.rosterPublished ? "" : " primary"} rp-pub`} onClick={publish}
          title={r.rosterPublished ? t("L'annonce Discord revient aux colonnes par rôle") : t("L'annonce Discord affichera les groupes, mis à jour à chaque changement")}>
          {r.rosterPublished ? t("Retirer de Discord") : comps > 1 ? t("Publier les compos") : t("Publier la compo")}</button>}
        </div>
        <div className="pane stack">
          {tab === "compo" && <>
      <div className={`raid${canEdit ? " editing" : ""}`}>
        <div className="cb-list">
          {boards.map(b => (
            <CompoBoard key={b.comp} format={format} comp={b.comp} targets={r.targets} seats={b.seats} coverage={b.coverage} holds={r.holds} canEdit={canEdit} seat={seatView} onRemove={removeFrom}
              assist={canEdit ? { open: assistOf === b.comp, toggle: () => setAssistOf(assistOf === b.comp ? null : b.comp) } : undefined}
              cover={{ open: coverOf === b.comp, toggle: () => setCoverOf(coverOf === b.comp ? null : b.comp) }} />
          ))}
        </div>

        {canEdit && (
          <aside className="rp-bench" aria-label={t("Banc")}
            onDragOver={ev => { if (drag?.kind === "slot") { ev.preventDefault(); ev.dataTransfer.dropEffect = "move"; } }}
            onDrop={ev => { if (drag?.kind === "slot") { ev.preventDefault(); removeFrom(drag.group, drag.pos); } endDrag(); }}>
            <h3>{t("Banc")} <span className="num">{benchSigned.length}</span></h3>
            <input type="text" aria-label={t("Filtrer le banc")} placeholder={t("Filtrer : nom, classe…")} value={filter} onChange={e => setFilter(e.target.value)} />
            {toBench.keys.length > 0 && <button type="button" className="link" onClick={() => setAssistOf(assistOf ?? 1)}>{tn(toBench.keys.length, "{n} inscrit de trop : qui mettre au banc ?", "{n} inscrits de trop : qui mettre au banc ?")}</button>}
            {bench.length === 0 && <p className="small" style={{ margin: 0 }}>{t("Tous les persos de la guilde sont placés.")}</p>}
            {benchSigned.length > 0 && <><div className="lbl">{t("Inscrits")}</div><div className="bench">{benchSigned.map(benchItem)}</div></>}
            {benchOthers.length > 0 && <button type="button" className="link" aria-expanded={others} onClick={() => setShowOthers(!others)}>{t("Autres persos de la guilde · {n}", { n: benchOthers.length })}</button>}
            {others && benchOthers.length > 0 && <div className="bench">{benchOthers.map(benchItem)}</div>}
          </aside>
        )}
      </div>
            {canEdit && assistOf !== null && boards[assistOf - 1] && (
              <RaidAssist key={assistOf} title={comps > 1 ? t("Qui peut venir · {compo}", { compo: compName(assistOf) }) : t("Qui peut venir")} seats={seats} targets={r.targets} bench={toBench} onClose={() => setAssistOf(null)}
                groupChars={allChars} signups={raidQ.data.signups} history={historyQ.data} reach={reachQ.data} entries={assistEntries(assistOf)}
                onAsk={(characterId, spec) => void post(`/groups/${groupId}/raids/${raidId}/asks`, { characterId, spec })
                  .then(() => qc.invalidateQueries({ queryKey: ["reach", raidId] })).catch(e => setError(e instanceof ApiError ? e.message : t("Demande impossible.")))}
                onPlace={key => { const e = entries.get(key); if (e) addToRaid(e, comps > 1 ? compGroups(assistOf, format) : allGroups); }}
                onSpec={(signupId, spec) => void patch(`/groups/${groupId}/raids/${raidId}/signups/${signupId}`, { spec })
                  .then(() => qc.invalidateQueries({ queryKey: ["raid", raidId] })).catch(e => setError(e instanceof ApiError ? e.message : t("Changement impossible.")))}
                onBench={ids => void (async () => {
                  try {
                    for (const id of ids) await patch(`/groups/${groupId}/raids/${raidId}/signups/${id}`, { status: "bench" });
                    // Les persos mis sur le banc quittent la compo
                    const benched = new Set([...entries.values()].filter(e => e.signup && ids.includes(e.signup.id)).map(e => e.key));
                    if (slots.some(s => benched.has(slotKey(s)))) persist(slots.filter(s => !benched.has(slotKey(s))));
                    await qc.invalidateQueries({ queryKey: ["raid", raidId] });
                  } catch (e) { setError(e instanceof ApiError ? e.message : t("Changement impossible.")); }
                })()} />
            )}
            {shownCover && <CoverPanel title={comps > 1 ? t("Couverture · {compo}", { compo: compName(shownCover.comp) }) : t("Couverture")} coverage={shownCover.coverage} budget={shownCover.budget} onClose={() => setCoverOf(null)} />}
            <p className="hint rp-foot" style={{ margin: 0 }}>
              {canEdit ? (pick ? t("Choisis maintenant une place (clique à nouveau pour annuler).") : t("Glisse un perso du banc vers une place, ou clique le perso puis la place. Clique un perso placé pour le déplacer ou l'échanger, une place libre pour la réserver.")) : t("Compo préparée par les officiers.")}
              {canEdit && <span className="rp-status" role="status"> {status}</span>}
            </p>
            <RaidExport raid={{ id: raidId, name: name || raidQ.data.raid.name, scheduledAt: when }} format={format} slots={slots} chars={chars} signups={raidQ.data.signups} />
            {sheetEntry && (
              <PlaceSheet name={sheetEntry.name} groups={allGroups.map(g => ({ g, filled: slots.filter(x => x.group === g).length,
                label: comps > 1 ? t("Compo {comp} · groupe {n}", { comp: compOfGroup(g, format), n: groupInComp(g, format) }) : t("Groupe {n}", { n: g }) }))}
                onPick={g => { addToRaid(sheetEntry, [g]); setSheet(null); }} onFirst={() => { addToRaid(sheetEntry); setSheet(null); }} onClose={() => setSheet(null)} />
            )}
            {holdAt && <HoldDialog groupId={groupId} raidId={raidId} group={holdAt.g} pos={holdAt.p} where={seatName(holdAt.g, holdAt.p, compOfGroup(holdAt.g, format), format)}
              hold={r.holds.find(h => h.group === holdAt.g && h.pos === holdAt.p)} onClose={() => setHoldAt(null)}
              onSaved={holds => qc.setQueryData<RaidResponse>(["raid", raidId], d => d && { ...d, raid: { ...d.raid, holds } })} />}
          </>}

          {tab === "inscriptions" && <>
            <RaidSignups groupId={groupId} raidId={raidId} signups={raidQ.data.signups} groupChars={allChars} canEdit={canEdit} />
            {canEdit && reachQ.data && <RaidReach groupId={groupId} raidId={raidId} reach={reachQ.data} onChanged={() => void qc.invalidateQueries({ queryKey: ["reach", raidId] })} />}
          </>}

          {tab === "butin" && <>
            <p style={{ margin: 0 }}>{tx("Butin : {mode}", { mode: <b>{lootModeName(r.lootMode, gt.game)}</b> })} · {lootModeHintText(r.lootMode, gt.game)}{canEdit && <> · <button type="button" className="link" onClick={() => setTab("reglages")}>{t("changer dans Réglages")}</button></>}</p>
            {r.lootMode === "softres" && <SoftReservePanel groupId={groupId} raidId={raidId} officer={canEdit} myChars={myLootChars} />}
            {r.lootMode === "council" && <CouncilPicker groupId={groupId} raidId={raidId} />}
          </>}

          {comps > 1 && (tab === "soins" || tab === "preparation") && <p className="alert info" style={{ margin: 0 }}>{t("Pour l'instant, les soins et la préparation sont communs aux deux compos.")}</p>}
          {tab === "soins" && <RaidHealsPanel groupId={groupId} raidId={raidId} />}
          {tab === "preparation" && <RaidPrepPanel groupId={groupId} raidId={raidId} />}

          {tab === "bilan" && <><RaidSummaryPanel groupId={groupId} raidId={raidId} />{comps > 1
            ? <RaidLogTabs logs={raidQ.data.logs} groupId={groupId} raidId={raidId} officer={canEdit} past={past} />
            : <RaidLogPanel log={raidQ.data.log} groupId={groupId} raidId={raidId} officer={canEdit} past={past} />}</>}

          {tab === "reglages" && canEdit && (
            <div className="rp-set">
              <div className="fld"><label htmlFor="rn">{t("Nom")}</label><input id="rn" type="text" maxLength={60} value={name} onChange={e => { setName(e.target.value); persist(slots, { name: e.target.value, when, desc }); }} /></div>
              <div className="fld"><label htmlFor="rw">{t("Date et heure (Paris)")}</label>
                <DateTimeField id="rw" value={when} onChange={iso => { setWhen(iso); persist(slots, { name, when: iso, desc }); }} /></div>
              <div className="fld rp-wide"><label htmlFor="rd">{t("Description (visible par la guilde et sur Discord)")}</label>
                <textarea id="rd" maxLength={1000} style={{ minHeight: 70 }} placeholder={t("Ex. Pull à 21 h, flasques obligatoires, loot council.")} value={desc} onChange={e => { setDesc(e.target.value); persist(slots, { name, when, desc: e.target.value }); }} />
              </div>
              <div className="rp-wide">
                <FormatPicker size={size} comps={comps} targets={r.targets} custom={r.customTargets}
                  onChange={body => void patch(`/groups/${groupId}/raids/${raidId}/format`, body).then(() => qc.invalidateQueries({ queryKey: ["raid", raidId] }))
                    .catch(e => setError(e instanceof ApiError ? e.message : t("Changement impossible.")))} />
              </div>
              <div className="rp-wide">{lootPicker}</div>
              <div className="row between rp-wide">
                <span className="small" role="status">{status || t("Les modifications sont enregistrées automatiquement.")}</span>
                {confirmDel
                  ? <span className="row small">{t("Supprimer ce raid ?")} <button className="btn danger sm" type="button" onClick={() => void del(`/groups/${groupId}/raids/${raidId}`).then(() => nav(`/groups/${groupId}`))}>{t("Supprimer")}</button><button className="btn ghost sm" type="button" onClick={() => setConfirmDel(false)}>{t("Annuler")}</button></span>
                  : <button className="btn danger sm" type="button" onClick={() => setConfirmDel(true)}>{t("Supprimer le raid…")}</button>}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Téléphone : « Placer X dans… » (refonte du 09/11) : les groupes du format avec leur remplissage, un groupe plein est
 * désactivé, « Premier groupe libre » en tête.
 */
function PlaceSheet({ name, groups, onPick, onFirst, onClose }: { name: string; groups: { g: number; label: string; filled: number }[]; onPick: (g: number) => void; onFirst: () => void; onClose: () => void }) {
  const full = groups.every(x => x.filled >= GROUP_SIZE);
  return (
    <Modal label="ps-t" onClose={onClose}>
      <div className="gd-body rp-sheet">
        <DialogHead id="ps-t" title={t("Placer {name} dans…", { name })} onClose={onClose} />
        <button type="button" className="btn primary" disabled={full} onClick={onFirst}>{full ? t("Tous les groupes sont pleins") : t("Premier groupe libre")}</button>
        <div className="ps-groups">
          {groups.map(x => (
            <button key={x.g} type="button" className="btn" disabled={x.filled >= GROUP_SIZE} onClick={() => onPick(x.g)}
              aria-label={x.filled >= GROUP_SIZE ? t("{label}, {filled} sur {size}, plein", { label: x.label, filled: x.filled, size: GROUP_SIZE }) : t("{label}, {filled} sur {size}", { label: x.label, filled: x.filled, size: GROUP_SIZE })}>
              <b>{x.label}</b><span className="num">{x.filled}/{GROUP_SIZE}</span>
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}

/** Couverture d'une compo : chaque effet, ses sources, les groupes sans aura ; puis les sources limitées. */
function CoverPanel({ title, coverage, budget, onClose }: { title: string; coverage: ReturnType<typeof computeCoverage>; budget: ReturnType<typeof exclusiveBudget>; onClose: () => void }) {
  const gt = useGameText();
  return (
    <section ref={useReveal()} className="panel pad stack" aria-label={title}>
      <div className="row between"><h3 style={{ margin: 0 }}>{title}</h3><button type="button" className="btn ghost sm" onClick={onClose}>{t("Fermer")}</button></div>
      <div className="cov cb-covl">
        {(["buff", "aura", "debuff", "utility"] as EffectKind[]).map(k => (
          <div key={k} className="stack" style={{ gap: 4 }}>
            <h4>{t(KIND_LABEL[k])}</h4>
            {coverage.filter(c => c.effect.kind === k).map(c => {
              const partial = c.effect.scope === "party" && c.sources > 0 && !c.covered;
              return (
                <div key={c.effect.id} className={`it ${c.covered ? "on" : partial ? "part" : "off"}`} title={c.effect.note ?? ""}>
                  <span className="dot" aria-hidden="true" />
                  <span title={"effect" in c.effect ? (c.effect as { effect: Record<string, string> }).effect[gt.lang] : undefined}>{gt.effect(c.effect)}{partial && <span className="small">{t(" · manque G{list}", { list: c.missingGroups.join(", G") })}</span>}</span>
                  <span className="num small">{c.sources || ""}</span>
                </div>
              );
            })}
          </div>
        ))}
        {budget.some(b => b.available < b.wanted && b.available > 0) && (
          <div className="stack" style={{ gap: 4 }}>
            <h4>{t("Sources limitées")}</h4>
            {budget.filter(b => b.available > 0 && b.available < b.wanted).map(b => (
              <div key={b.group} className="small">{tx("{label} : {available} pour {wanted} effets", { label: EXCL_LABEL[b.group] ? t(EXCL_LABEL[b.group]!) : b.group, available: <span className="num">{b.available}</span>, wanted: b.wanted })}</div>
            ))}
          </div>
        )}
      </div>
      <p className="hint" style={{ margin: 0 }}>{t("Règles de WoW Classic ({n} effets), à ajuster selon les changements de Forever. Spé choisie à l'inscription, sinon spé principale.", { n: RAID_EFFECTS.length })}</p>
    </section>
  );
}

/** Format du raid (10, 2 × 10, 20, 40) et rôles visés d'une compo ; « par défaut » reprend ceux du format. */
function FormatPicker({ size, comps, targets, custom, onChange }: {
  size: number; comps: number; targets: RoleTargets; custom: boolean;
  onChange: (b: { size?: number; comps?: number; targets?: RoleTargets | null }) => void;
}) {
  const [tg, setTg] = useState(targets);
  useEffect(() => setTg(targets), [targets.tank, targets.heal, targets.dps]); // eslint-disable-line react-hooks/exhaustive-deps
  const field = (k: keyof RoleTargets, role: RoleName, label: string) => (
    <label className="ra-t"><span title={label}><RoleTag plain role={role} text={label} /></span>
      <input type="number" min={0} max={40} value={tg[k]} onChange={e => setTg({ ...tg, [k]: Math.max(0, Math.min(40, Number(e.target.value) || 0)) })}
        onBlur={() => { if (tg[k] !== targets[k]) onChange({ targets: tg }); }} /></label>
  );
  return (
    <div className="fld ra-format" style={{ flex: "1 1 100%" }}>
      <span className="lbl">{t("Format et rôles visés")}</span>
      <div className="row" style={{ alignItems: "center" }}>
        <div className="seg" role="group" aria-label={t("Format du raid")}>
          {RAID_FORMATS.map(f => { const on = size === f.size && comps === f.comps; return <button key={f.label} type="button" className={on ? "on" : ""} aria-pressed={on} onClick={() => !on && onChange({ size: f.size, comps: f.comps })}>{f.label}</button>; })}
        </div>
        {field("tank", "Tank", t("Tanks"))}{field("heal", "Heal", t("Heals"))}{field("dps", "DPS", "DPS")}
        {custom
          ? <button type="button" className="btn ghost sm" onClick={() => onChange({ targets: null })}>{t("Par défaut")}</button>
          : <span className="hint">{t("par défaut pour un raid à {n}", { n: size })}</span>}
      </div>
      <p className="hint" style={{ margin: 0 }}>{comps > 1 ? t("Deux raids de 10 avec la même page d'inscription : rôles visés dans chaque compo.") : t("2 × 10 : deux raids de 10 avec la même page d'inscription. D'un raid à 20, les groupes 1 et 2 deviennent la compo 1, les groupes 3 et 4 la compo 2.")}</p>
    </div>
  );
}
