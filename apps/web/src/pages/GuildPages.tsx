import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ApiError, del, get, patch, post, type Character, type GroupDetail } from "../api";
import { useMe } from "../auth";
import { rememberGuild } from "../nav";
import { agoText, useGuildLink, useGuildMembers } from "../guild";
import { HomePage } from "./HomePage";
import { GuildHead, InviteButton } from "../components/GuildHead";
import { GroupRaids, type RaidSummary } from "../components/GroupRaids";
import { MyAbsences, type Absence } from "../components/Absences";
import { GroupOutings } from "../components/Outings";
import { AttendanceTab } from "../components/RaidLog";
import { GuildMembersTab, type GuildView } from "../components/GuildMembers";
import { GuildBank } from "../components/GuildBank";
import { GuildLinkSection, RaceAnnounces } from "../components/GuildAdmin";
import { GroupFeedback } from "../components/GroupFeedback";
import { PollsTab } from "../components/Polls";
import { LootSettingsPanel } from "../components/Loot";
import { ConsumablesSettings, useConsumables } from "../components/ConsumablesSettings";
import { TavernPage, TavernSettings, type TavernMode } from "../components/Tavern";
import { factionOf } from "../components/GroupRoster";
import { NumberField } from "../components/NumberField";
import {
  AddBot, BotLanguage, Crafters, CreatorsSettings, DeleteGroup, DiscordChannel, fmt, GroupName, Journal, OrdersChannel, OutingsChannel, PollsChannel, BetsChannel, type Guard, type Invite,
} from "../components/AdminSections";
import { isMany, N, t, tn, tx } from "../i18n";

/**
 * Pages d'une guilde de Forever Roster (refonte du 23/10) : Accueil (/groups/:id), Sorties, Raids (À venir · Passés ·
 * Présence), Guilde (Membres · Artisans · Sondages · Banque · Historique) et Administration. Les anciennes
 * adresses d'onglets redirigent ; /groups/:id/membres/course (ancien lien du bot) mène à Membres et /membres/banque à la
 * banque de guilde (components/GuildBank.tsx).
 */

/** /groups/:groupId/… */
export function GroupRoute({ tab: fixedTab, sub: fixedSub }: { tab?: string; sub?: string }) {
  const params = useParams();
  const groupId = params.groupId ?? "";
  const tab = fixedTab ?? params.tab;
  const sub = fixedSub ?? params.sub;
  const loc = useLocation();
  const [error, setError] = useState<string | null>(null);
  const detail = useQuery({ queryKey: ["group", groupId], queryFn: () => get<GroupDetail>(`/groups/${groupId}`) });
  useEffect(() => { if (detail.data) rememberGuild(groupId); }, [detail.data, groupId]);
  const guard: Guard = async fn => {
    setError(null);
    try { await fn(); } catch (e) { setError(e instanceof ApiError ? e.message : t("Action impossible.")); }
  };
  const base = `/groups/${groupId}`;
  // Anciennes adresses des onglets
  if (tab === "accueil") return <Navigate to={base} replace />;
  if (tab === "artisans") return <Navigate to={`${base}/membres/artisans`} replace />;
  if (tab === "presence") return <Navigate to={`${base}/raids/presence`} replace />;
  if (tab === "persos") return <Navigate to={`${base}/membres/persos${loc.search}`} replace />;

  if (detail.isLoading) return <p className="muted">{t("Chargement…")}</p>;
  if (detail.error || !detail.data) return <div className="panel empty"><h2>{t("Guilde introuvable")}</h2><Link to="/">{t("Retour à l'accueil")}</Link></div>;
  const d = detail.data;
  const err = error && <div className="alert error" role="alert">{error}</div>;
  let page: ReactNode;
  if (!tab) page = <HomePage groupId={groupId} detail={d} />;
  else if (tab === "sorties") page = <OutingsPage groupId={groupId} d={d} creating={sub === "nouvelle"} guard={guard} />;
  else if (tab === "raids") page = <RaidsPage groupId={groupId} d={d} view={sub === "passes" ? "past" : sub === "presence" ? "presence" : "next"} guard={guard} />;
  // Course au 60 retirée (08/12/2026) : son ancienne adresse (annonces Discord, favoris) mène à Membres
  else if (tab === "membres" && sub === "course") return <Navigate to={`${base}/membres`} replace />;
  // Paris de la Taverne (16/12/2026) : /membres/taverne/paris
  else if (tab === "membres" && sub === "taverne-paris") page = <GuildPage groupId={groupId} d={d} view="taverne" tavernMode="paris" guard={guard} />;
  // Suivi JcJ (01/01/2027) : /membres/taverne/jcj
  else if (tab === "membres" && sub === "taverne-jcj") page = <GuildPage groupId={groupId} d={d} view="taverne" tavernMode="jcj" guard={guard} />;
  // Paris en or (17/12/2026) : la caisse du caissier, /membres/taverne/paris/caisse
  else if (tab === "membres" && sub === "taverne-caisse") page = <GuildPage groupId={groupId} d={d} view="taverne" tavernMode="caisse" guard={guard} />;
  else if (tab === "membres") page = <GuildPage groupId={groupId} d={d} view={(["persos", "joueurs", "artisans", "sondages", "banque", "historique", "taverne"].includes(sub ?? "") ? sub : "membres") as GuildPageView} guard={guard} />;
  else if (tab === "admin" && d.role !== "member") page = <AdminPage groupId={groupId} d={d} guard={guard} />;
  else return <Navigate to={base} replace />;
  return <>{err}{page}</>;
}

/* ---------- Sorties ---------- */

function OutingsPage({ groupId, d, creating, guard }: { groupId: string; d: GroupDetail; creating: boolean; guard: Guard }) {
  const nav = useNavigate();
  const { group } = d;
  const outings = (
    <GroupOutings groupId={groupId} guard={guard} creating={creating} headPlus
      channelName={group.outingsLinked ? group.outingsChannelName : group.discordChannelName} discordLinked={group.outingsLinked || group.discordLinked}
      onCreate={() => nav(`/groups/${groupId}/sorties/nouvelle`)} onClose={() => nav(`/groups/${groupId}/sorties`)} />
  );
  if (creating) return <div className="stack" style={{ gap: 12 }}><Link className="mp-back" to={`/groups/${groupId}/sorties`}>{t("← Sorties")}</Link>{outings}</div>;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <GuildHead groupId={groupId} name={group.name} title={t("Sorties")}
        actions={group.creators.canCreateOuting && <Link className="btn primary" to={`/groups/${groupId}/sorties/nouvelle`}>{t("+ Sortie")}</Link>} />
      {outings}
    </div>
  );
}

/* ---------- Raids : À venir · Passés · Présence ---------- */

/** Un raid est « passé » 6 h après son heure (comme GroupRaids). */
const PAST_AFTER_MS = 6 * 3600e3;

function RaidsPage({ groupId, d, view, guard }: { groupId: string; d: GroupDetail; view: "next" | "past" | "presence"; guard: Guard }) {
  const nav = useNavigate();
  const officer = d.role !== "member";
  const [creating, setCreating] = useState(false);
  const raids = useQuery({ queryKey: ["raids", groupId], queryFn: () => get<{ raids: RaidSummary[] }>(`/groups/${groupId}/raids`) }).data?.raids;
  const now = Date.now();
  const past = (raids ?? []).filter(r => !!r.scheduledAt && Date.parse(r.scheduledAt) < now - PAST_AFTER_MS).length;
  const next = (raids?.length ?? 0) - past;
  const tabs: [typeof view, string, string][] = [["next", raids ? t("À venir ({n})", { n: next }) : t("À venir"), ""], ["past", raids ? t("Passés ({n})", { n: past }) : t("Passés"), "/passes"], ["presence", t("Présence"), "/presence"]];
  // Mes absences (refonte du 09/11) : en haut de la page Raids, là où elles servent (elles quittent Mes persos)
  const absences = useQuery({ queryKey: ["absences"], queryFn: () => get<{ absences: Absence[] }>("/absences") }).data?.absences;
  const [abOpen, setAbOpen] = useState(false);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <GuildHead groupId={groupId} name={d.group.name} title={t("Raids")}
        actions={<>
          <button type="button" className="btn" aria-expanded={abOpen} aria-controls="rp-abs" onClick={() => setAbOpen(o => !o)}>
            {t("Mes absences")}{absences?.length ? ` · ${absences.length}` : ""}</button>
          {d.group.creators.canCreateRaid && view !== "presence" && !creating && <button type="button" className="btn primary" onClick={() => setCreating(true)}>{t("+ Raid")}</button>}
        </>} />
      {abOpen && <div className="panel pad" id="rp-abs"><MyAbsences /></div>}
      <div className="panel lift">
        <div className="tabs" role="tablist">
          {tabs.map(([k, l, path]) => <button key={k} type="button" role="tab" className="tab" aria-selected={view === k} onClick={() => nav(`/groups/${groupId}/raids${path}`)}>{l}</button>)}
        </div>
        <div className="pane">
          {view === "presence" ? <AttendanceTab groupId={groupId} />
            : <GroupRaids groupId={groupId} canEdit={officer} canCreate={d.group.creators.canCreateRaid} guard={guard}
                when={view} creating={creating} onCloseForm={() => setCreating(false)} />}
        </div>
      </div>
    </div>
  );
}

/* ---------- Guilde : Membres · Artisans · Sondages · Banque · Historique ---------- */

type GuildPageView = GuildView | "artisans" | "banque" | "sondages" | "taverne";
const GUILD_TABS: [GuildPageView, ReactNode, string][] = [
  ["membres", N("Membres"), ""], ["artisans", N("Artisans"), "/artisans"],
  ["sondages", N("Sondages"), "/sondages"], ["banque", N("Banque"), "/banque"], ["historique", N("Historique"), "/historique"],
  ["taverne", N("Taverne"), "/taverne"],
];
/** « Nouveau » sur l'onglet Taverne pendant un mois après la Nouveauté n°97. */
const TAVERN_NEW_UNTIL = Date.parse("2027-01-14T00:00:00Z");
const tabLabel = (l: ReactNode) => (typeof l === "string" ? t(l) : l);

function GuildPage({ groupId, d, view, guard, tavernMode }: { groupId: string; d: GroupDetail; view: GuildPageView; guard: Guard; tavernMode?: TavernMode }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const me = useMe();
  const myId = me.data?.user?.id;
  const { group, role, members } = d;
  const officer = role !== "member";
  const gm = useGuildMembers(groupId).data;
  const gg = gm?.link;
  const players = gm?.players.length ?? 0;
  // La faction, une fois ici (plus sur chaque ligne) : celle de la guilde du jeu, sinon celle de toutes les fiches du site
  const siteChars = useQuery({ queryKey: ["group-chars", groupId], queryFn: () => get<{ characters: Character[] }>(`/groups/${groupId}/characters`), enabled: !gg }).data?.characters;
  const faction = gg ? (gg.faction === "Horde" || gg.faction === "Alliance" ? gg.faction : null) : siteChars ? factionOf(siteChars) : null;
  const fac = faction && <><span aria-hidden="true">·</span><b className={`g-fac ${faction}`}>{faction}</b></>;
  const meta = gg ? <>
    <span>{tn(players, "{n} joueur", "{n} joueurs")}, {tn(gm!.chars.length, "{n} perso", "{n} persos")}</span>{fac}
    {gg.roster && <><span aria-hidden="true">·</span><span>{t("liste relevée par {name} {ago}", { name: gg.roster.by, ago: agoText(gg.roster.at) })}</span></>}
  </> : <><span>{tn(members.length, "{n} membre sur le site", "{n} membres sur le site")}</span>{fac}</>;
  const leave = () => void guard(async () => { await del(`/groups/${groupId}/members/${myId}`); await qc.invalidateQueries({ queryKey: ["groups"] }); nav("/"); });
  const actions = officer
    // « Inviter » et « Administration » neutres : le doré va à l'action de l'onglet ouvert (refonte du 09/11)
    ? <><InviteButton groupId={groupId} groupName={group.name} /><Link className="btn" to={`/groups/${groupId}/admin`}>{t("Administration")}</Link></>
    : <LeaveButton onLeave={leave} />;
  const tabOn = view === "persos" || view === "joueurs" ? "membres" : view;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <GuildHead groupId={groupId} name={group.name} title={t("Guilde")} meta={meta} actions={actions} />
      <div className="panel lift">
        <div className="tabs bk-five bk-six" role="tablist">
          {GUILD_TABS.filter(([k]) => k !== "taverne" || group.tavernEnabled).map(([k, l, path]) => <button key={k} type="button" role="tab" className="tab" aria-selected={tabOn === k} onClick={() => nav(`/groups/${groupId}/membres${path}`)}>{tabLabel(l)}
            {k === "taverne" && Date.now() < TAVERN_NEW_UNTIL && <span className="tv-new">{t("Nouveau")}</span>}
            {k === "sondages" && !!group.polls.toAnswer && <span className="av-badge" aria-label={tn(group.polls.toAnswer, "{n} sondage où tu n'as pas répondu", "{n} sondages où tu n'as pas répondu")}>{group.polls.toAnswer}</span>}</button>)}
        </div>
        <div className="pane">
          {view === "artisans" ? <Crafters groupId={groupId} myId={myId} />
            : view === "sondages" ? <PollsTab groupId={groupId} guard={guard} />
            : view === "taverne" ? <TavernPage groupId={groupId} enabled={group.tavernEnabled} myId={myId} guard={guard} mode={tavernMode} members={members} officer={d.role !== "member"} />
            : view === "banque" ? <GuildBank groupId={groupId} officer={officer} onAdmin={officer ? () => nav(`/groups/${groupId}/admin?section=guilde`) : undefined} />
            : <GuildMembersTab groupId={groupId} groupName={group.name} view={view} members={members} myRole={role} myId={myId} guard={guard}
                onAdmin={officer ? () => nav(`/groups/${groupId}/admin?section=guilde`) : undefined} />}
        </div>
      </div>
    </div>
  );
}

function LeaveButton({ onLeave }: { onLeave: () => void }) {
  const [ask, setAsk] = useState(false);
  return ask
    ? <span className="row small">{t("Quitter la guilde ?")} <button type="button" className="btn danger sm" onClick={onLeave}>{t("Quitter")}</button><button type="button" className="btn ghost sm" onClick={() => setAsk(false)}>{t("Annuler")}</button></span>
    : <button type="button" className="btn ghost sm" onClick={() => setAsk(true)}>{t("Quitter la guilde")}</button>;
}

/* ---------- Administration : 7 sections ---------- */

type AdminKey = "invitations" | "guilde" | "discord" | "butin" | "addon" | "avis" | "journal";
const ADMIN: [AdminKey, string][] = [["invitations", N("Invitations")], ["guilde", N("Guilde")], ["discord", "Discord"], ["butin", N("Butin")], ["addon", N("Addon")], ["avis", N("Avis")], ["journal", N("Journal")]];

function AdminPage({ groupId, d, guard }: { groupId: string; d: GroupDetail; guard: Guard }) {
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();
  const nav = useNavigate();
  const me = useMe();
  const myId = me.data?.user?.id;
  const hasDiscord = !!me.data?.user?.discordUsername;
  const { group, role } = d;
  // Lien « Voir sur le site » d'un avis dans Discord : ?avis=<id> ; anciens noms de section gardés
  const avis = params.has("avis") ? params.get("avis") || null : undefined;
  const raw = avis !== undefined ? "avis" : params.get("section");
  const picked = (raw === "guild" ? "guilde" : ADMIN.some(([k]) => k === raw) ? raw : null) as AdminKey | null;
  const cur: AdminKey = picked ?? "invitations";
  const go = (k: AdminKey) => setParams({ section: k }, { replace: false });
  const unseen = d.feedback?.unseen ?? 0;
  const invites = useQuery({ queryKey: ["invites", groupId], queryFn: () => get<{ invites: Invite[] }>(`/groups/${groupId}/invites`) }).data?.invites;
  const link = useGuildLink(groupId).data?.link;
  const cons = useConsumables(groupId).data;
  const subs: Record<AdminKey, string> = {
    invitations: invites ? (invites.length ? tn(invites.length, "{n} lien actif", "{n} liens actifs") : t("aucun lien actif")) : t("liens d'invitation"),
    guilde: link ? (role === "owner" ? t("nom, guilde du jeu {name}, suppression", { name: link.name }) : t("nom, guilde du jeu {name}", { name: link.name })) : t("nom, guilde du jeu, suppression"),
    discord: t("salons, relances, annonces des niveaux"),
    butin: t("compte des objets reçus"),
    addon: cons ? (cons.tracking ? t("suivi des consommables : activé") : t("suivi des consommables : coupé")) : t("suivi des consommables"),
    avis: unseen ? t("{n} à lire", { n: unseen }) : t("avis du Discord"),
    journal: t("qui a fait quoi"),
  };
  const sections: Record<AdminKey, ReactNode> = {
    invitations: <ForeverInvites groupId={groupId} guard={guard} invites={invites} />,
    guilde: <>
      <section className="stack admin-sec" aria-labelledby="gn-t">
        <h3 id="gn-t">{t("Nom de la guilde")}</h3>
        <GroupName key={group.name} name={group.name} onSave={name => guard(async () => {
          await patch(`/groups/${groupId}`, { name });
          await Promise.all([qc.invalidateQueries({ queryKey: ["group", groupId] }), qc.invalidateQueries({ queryKey: ["groups"] }), qc.invalidateQueries({ queryKey: ["group-audit", groupId] })]);
        })} />
      </section>
      <GuildLinkSection groupId={groupId} guard={guard} />
      {role === "owner" ? (
        <section className="stack admin-sec danger-zone">
          <h3>{t("Zone sensible")}</h3>
          <p className="hint" style={{ margin: 0 }}>{t("Supprime la guilde du site, ses raids, ses invitations et la liaison Discord. Les persos des membres restent.")}</p>
          <div><DeleteGroup goldHeld={d.group.goldHeld} onDelete={() => guard(async () => { await del(`/groups/${groupId}`); await qc.invalidateQueries({ queryKey: ["groups"] }); nav("/"); })} /></div>
        </section>
      ) : (
        <section className="stack admin-sec"><div><LeaveButton onLeave={() => void guard(async () => { await del(`/groups/${groupId}/members/${myId}`); await qc.invalidateQueries({ queryKey: ["groups"] }); nav("/"); })} /></div></section>
      )}
    </>,
    discord: <>
      {!group.discordLinked && <AddBot />}
      <DiscordChannel groupId={groupId} linked={group.discordLinked} name={group.discordChannelName} hasDiscord={hasDiscord} guard={guard} />
      <OutingsChannel groupId={groupId} linked={group.outingsLinked} name={group.outingsChannelName} hasDiscord={hasDiscord} guard={guard} />
      <RaceAnnounces groupId={groupId} linked={group.discordLinked} guard={guard} />
      <OrdersChannel groupId={groupId} linked={group.ordersLinked} name={group.ordersChannelName} hasDiscord={hasDiscord} guard={guard} />
      <PollsChannel groupId={groupId} linked={group.pollsLinked} name={group.pollsChannelName} hasDiscord={hasDiscord} guard={guard} />
      <BetsChannel groupId={groupId} linked={group.betsLinked} name={group.betsChannelName} hasDiscord={hasDiscord} tavernOn={group.tavernEnabled} guard={guard} />
      <CreatorsSettings groupId={groupId} creators={group.creators} guard={guard} />
      <BotLanguage groupId={groupId} lang={group.lang} guard={guard} />
    </>,
    butin: <LootSettingsPanel groupId={groupId} />,
    addon: <><ConsumablesSettings groupId={groupId} guard={guard} /><TavernSettings groupId={groupId} guard={guard} /></>,
    avis: <GroupFeedback groupId={groupId} groupName={group.name} focus={avis ?? null} />,
    journal: <section className="stack admin-sec"><h3>{t("Journal de la guilde")}</h3><Journal groupId={groupId} /></section>,
  };
  return (
    <div className="stack" style={{ gap: 16 }}>
      <GuildHead groupId={groupId} name={group.name} title={t("Administration")} actions={<Link className="btn ghost sm" to={`/groups/${groupId}/membres`}>{t("← Guilde")}</Link>} />
      <div className={`adm adm-f${picked ? " picked" : ""}`}>
        <nav className="adm-nav" aria-label={t("Sections de l'administration")}>
          {ADMIN.map(([k, l]) => (
            <button key={k} type="button" className={cur === k ? "on" : ""} aria-current={cur === k ? "true" : undefined} onClick={() => go(k)}>
              <b>{l === "Discord" ? l : t(l)}</b>{k === "avis" && !!unseen && <span className="av-badge">{unseen}</span>}<small>{subs[k]}</small><span className="adm-go" aria-hidden="true">›</span>
            </button>
          ))}
        </nav>
        <div className="adm-body admin">
          {picked && <button type="button" className="mp-back adm-back" onClick={() => setParams({}, { replace: false })}>{t("← Administration")}</button>}
          {sections[cur]}
        </div>
      </div>
    </div>
  );
}

/** Invitations : un lien en un clic (5 utilisations, 3 jours), réglages repliés ; les liens actifs, à révoquer. */
function ForeverInvites({ groupId, guard, invites }: { groupId: string; guard: Guard; invites?: Invite[] }) {
  const qc = useQueryClient();
  const [maxUses, setMaxUses] = useState(5), [days, setDays] = useState(3);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ["invites", groupId] });
  const create = () => void guard(async () => {
    const r = await post<{ invite: { url: string } }>(`/groups/${groupId}/invites`, { maxUses, expiresInHours: days * 24 });
    setLink(r.invite.url); setCopied(false); await refresh();
  });
  return (
    <section className="stack admin-sec" aria-labelledby="inv-t">
      <h3 id="inv-t">{t("Invitations")}</h3>
      {link ? (
        <div className="inv-row">
          <div className="row nowrap"><input type="text" readOnly value={link} onFocus={e => e.currentTarget.select()} aria-label={t("Lien d'invitation")} />
            <button className="btn primary sm" type="button" onClick={() => { void navigator.clipboard.writeText(link).then(() => setCopied(true), () => setCopied(false)); }}>{copied ? t("Copié") : t("Copier")}</button></div>
          <p className="hint" style={{ margin: 0 }}>{t("Copie-le maintenant : il ne sera plus affiché.")}</p>
        </div>
      ) : <div><button type="button" className="btn primary" onClick={create}>{t("Créer un lien")}</button> <span className="hint">{tn(maxUses, "{n} utilisation", "{n} utilisations")} · {tn(days, "{n} jour", "{n} jours")}</span></div>}
      <details className="ad-more">
        <summary>{t("Réglages du lien")}</summary>
        <div className="row" style={{ padding: "0 14px 14px", alignItems: "flex-end" }}>
          <div className="fld" style={{ width: 140 }}><label htmlFor="i-uses">{t("Utilisations")}</label><NumberField id="i-uses" min={1} max={100} value={maxUses} onChange={setMaxUses} /></div>
          <div className="fld" style={{ width: 140 }}><label htmlFor="i-days">{t("Durée (jours)")}</label><NumberField id="i-days" min={1} max={30} value={days} onChange={setDays} /></div>
          {link && <button type="button" className="btn" onClick={create}>{t("Nouveau lien")}</button>}
        </div>
      </details>
      {!!invites?.length && (
        <ul className="inv-list" aria-label={t("Liens actifs")}>{invites.map(i => (
          <li key={i.id}><span>{tx(isMany(i.uses) ? "{n} utilisés · expire {when}" : "{n} utilisé · expire {when}", { n: <b className="num">{i.uses}/{i.maxUses}</b>, when: fmt.format(new Date(i.expiresAt)) })}</span>
            <button className="btn ghost sm" type="button" onClick={() => void guard(async () => { await del(`/groups/${groupId}/invites/${i.id}`); await refresh(); })}>{t("Révoquer")}</button></li>
        ))}</ul>
      )}
    </section>
  );
}
