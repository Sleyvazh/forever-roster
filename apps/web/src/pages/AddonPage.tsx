import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { ApiError, get, uploadFile, type CacheResult, type CacheUpload, type Character } from "../api";
import { useMe } from "../auth";
import { ExternalLink } from "../components/ExternalLink";
import { useMyGuilds } from "../nav";
import { openSync } from "../syncPanel";
import { dateLocale, N, t, tn, tx } from "../i18n";

declare const __ADDON_VERSION__: string;
declare const __ADDON_SHA256__: string;
/** Dernière version de Roster Companion, Windows et Linux : copies au nom fixe dans chaque GitHub Release (scripts/companion-release.mjs). */
const COMPANION_URL = "https://github.com/Sleyvazh/forever-roster/releases/latest/download/Roster-Companion-setup.exe";
const COMPANION_LINUX_FILE = "Roster-Companion-x86_64.AppImage";
const COMPANION_LINUX_URL = `https://github.com/Sleyvazh/forever-roster/releases/latest/download/${COMPANION_LINUX_FILE}`;

/** « 1.6.10 » plus récent que « 1.6.9 » : comparaison nombre par nombre. */
export function newerVersion(a: string, b: string) {
  const x = a.split(".").map(n => parseInt(n, 10) || 0), y = b.split(".").map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}
/** Depuis la 1.6.5 (8/11), le site refuse les textes de l'addon sans sceau. */
const SEALED_SINCE = "1.6.5";
const ADDONS_PATH = "World of Warcraft\\_forever_\\Interface\\AddOns";
const CACHE_PATH = "World of Warcraft\\_forever_\\Cache\\ADB\\enUS\\DBCache.bin";
/** Taille maximale d'un cache envoyé (API : CACHE_MAX_BYTES). */
const CACHE_MAX_BYTES = 32 * 1024 * 1024;
const shortDay = (iso: string) => new Intl.DateTimeFormat(dateLocale(), { day: "numeric", month: "short" }).format(new Date(iso));

/**
 * Page Addon de Forever Roster (refonte du 09/11, maquette-addon.png) : ton état en tête (version d'après ta dernière synchro,
 * « ● Mise à jour 1.6.6 disponible » et la conséquence, « Télécharger l'addon » doré, ou « ✓ à jour ») ; deux étapes,
 * Installer (chemin à copier) et Choisir ta touche (la synchro passe ensuite par le bouton Synchro) ; Roster Companion en ligne
 * discrète « facultatif » pour les membres, en carte « recommandé pour toi » pour les officiers ; commandes et sécurité repliées.
 */
export function AddonPage() {
  const me = useMe();
  const mine = me.data?.user?.addonVersion ?? null;
  const officer = (useMyGuilds().data?.groups ?? []).some(g => g.role !== "member");
  const chars = useQuery({ queryKey: ["characters"], queryFn: () => get<{ characters: Character[] }>("/characters"), enabled: !!me.data?.user }).data?.characters ?? [];
  const lastSync = chars.map(c => c.addonSyncedAt).filter((x): x is string => !!x).sort().at(-1) ?? null;
  const latest = __ADDON_VERSION__;
  const old = !!mine && newerVersion(latest, mine);
  const unsealed = !!mine && newerVersion(SEALED_SINCE, mine);
  const [copied, setCopied] = useState(false);
  const download = (primary: boolean) => <a className={`btn${primary ? " primary" : ""} ad-dl`} href="/downloads/ForeverRoster.zip" download>{tx("Télécharger l'addon {latest}", { latest: latest })}</a>;
  const companion = (
    <div className="ad-cdl">
      <div className="ad-cdl-b">
        <a className="btn" href={COMPANION_URL}>{t("Télécharger pour Windows")}</a>
        <a className="btn" href={COMPANION_LINUX_URL}>{t("Télécharger pour Linux (AppImage)")}</a>
      </div>
      <p className="hint">{tx("Linux : rends le fichier exécutable une fois ({el}), puis lance-le.", { el: <code>chmod +x {COMPANION_LINUX_FILE}</code> })}</p>
    </div>
  );
  return (
    <div className="stack ad" style={{ gap: 16 }}>
      <div className="page-head"><div className="ph-t"><span className="eyebrow">{t("Addon Forever Roster")}</span><h1>{t("Installer l'addon")}</h1></div></div>
      <div className="alert info ad-pc">{t("L'addon s'installe sur ton PC : ouvre cette page sur ton ordinateur.")}</div>
      <section className={`ad-state${old || !mine ? " todo" : " ok"}`} aria-label={t("Ton addon")}>
        <div className="ad-state-t">
          {mine ? <>
            <span>{t("Ton addon, d'après ta synchro")}{lastSync ? t(" du {date}", { date: shortDay(lastSync) }) : ""}</span>
            <span className="ad-ver"><b className="num">{mine}</b>{old ? <span className="ad-up">{tx("● Mise à jour {latest} disponible", { latest: latest })}</span> : <span className="ad-ok">{t("✓ à jour")}</span>}</span>
            {old && <span>{unsealed ? t("Sans la {latest}, le site refuse tes persos et tes relevés (textes non scellés).", { latest: latest }) : t("La {latest} apporte les dernières nouveautés : remplace le dossier de l'addon.", { latest: latest })}</span>}
          </> : <>
            <span className="ad-ver"><b>{t("Pas encore d'addon sur ce compte")}</b></span>
            <span>{tx("Version {latest}, pour WoW Forever : un zip de fichiers texte.", { latest: latest })}</span>
          </>}
        </div>
        {old || !mine ? download(true) : download(false)}
      </section>
      <ol className="ad-steps two">
        <li className="ad-step"><h2><span className="n">1</span>{t("Installer")}</h2>
          <p>{tx("Dézippe et remplace le dossier {el} dans :", { el: <b>ForeverRoster</b> })}</p>
          <div className="ad-path">
            <code>{ADDONS_PATH}</code>
            <button type="button" className="btn" onClick={() => { void navigator.clipboard.writeText(ADDONS_PATH).then(() => setCopied(true), () => setCopied(false)); }}>{copied ? t("Copié") : t("Copier le chemin")}</button>
          </div>
          <p>{t("puis relance le jeu.")}</p></li>
        <li className="ad-step"><h2><span className="n">2</span>{t("Choisir ta touche de synchro")}</h2>
          <p>{tx("En jeu : {el} › Touches › Synchro rapide.", { el: <code>/fr options</code> })}</p>
          <p>{tx("Ensuite, la synchro se fait avec le bouton {el} en haut de chaque page du site.", { el: <button type="button" className="link" onClick={openSync}>{t("⟳ Synchro")}</button> })}</p></li>
      </ol>
      {officer ? (
        <section className="ad-app rec" aria-labelledby="ad-app-t">
          <div className="stack" style={{ gap: 4 }}>
            <h2 id="ad-app-t">{t("Roster Companion · recommandé pour toi")}</h2>
            <p>{t("Tu es officier : avec l'appli, toute la guilde reçoit les données du site sans copier-coller, et les inscriptions faites en jeu arrivent sur le site.")}</p>
            <p className="ad-warn">{t("Sous Windows, SmartScreen peut afficher « Windows a protégé votre ordinateur » : « Informations complémentaires », puis « Exécuter quand même ». L'appli te donne ensuite un code à valider sur le site.")}</p>
          </div>
          {companion}
        </section>
      ) : (
        <details className="ad-more ad-line">
          <summary><b>{t("Roster Companion")}</b> <span className="ad-opt">{t("facultatif")}</span> <span>{t("L'appli de synchro automatique, surtout utile aux officiers : un ou deux suffisent pour toute la guilde.")}</span> <span className="ad-more-l">{t("En savoir plus ›")}</span></summary>
          <div className="stack" style={{ padding: "0 14px 14px", gap: 8 }}>
            <p style={{ margin: 0 }}>{t("L'appli, pour Windows et Linux, fait la synchro toute seule, sans copier-coller, et se met à jour toute seule. Les officiers qui l'ont transmettent les données à toute la guilde par l'addon.")}</p>
            <p className="ad-warn" style={{ margin: 0 }}>{t("Sous Windows, SmartScreen peut afficher « Windows a protégé votre ordinateur » : « Informations complémentaires », puis « Exécuter quand même ».")}</p>
            <div>{companion}</div>
          </div>
        </details>
      )}
      <GameCacheCard />
      <details className="ad-more">
        <summary>{tx("Commandes en jeu · {length}", { length: COMMANDS.length })}</summary>
        <div className="tscroll" style={{ padding: "0 14px 14px" }}><table className="data">
          <tbody>{COMMANDS.map(([c, d]) => <tr key={c}><td><code>{t(c)}</code></td><td>{t(d)}</td></tr>)}</tbody>
        </table></div>
      </details>
      <details className="ad-more">
        <summary>{t("Sécurité : ce que fait (et ne fait pas) l'addon")}</summary>
        <ul className="addon-list" style={{ padding: "0 14px 14px 32px", margin: 0 }}>
          <li>{tx("Le zip ne contient que des fichiers texte ({el}, {el2}, {el3}) et la police des titres du site (licence libre OFL) : rien à installer ni à lancer sur ton PC.", { el: <code>.lua</code>, el2: <code>.toc</code>, el3: <code>.xml</code> })}</li>
          <li>{t("Un addon tourne dans le jeu, sans accès à internet, à tes fichiers ou à ton compte : les échanges passent uniquement par ton copier-coller.")}</li>
          <li>{t("Il n'envoie rien dans le chat sans un clic de ta part et n'agit pas à ta place en combat.")}</li>
          <li>{tx("Le code est public : {el}.", { el: <ExternalLink href="https://github.com/Sleyvazh/forever-roster/tree/main/addon/ForeverRoster">{t("addon/ForeverRoster sur GitHub")}</ExternalLink> })}</li>
          {__ADDON_SHA256__ && <li>{tx("Empreinte SHA-256 du zip (PowerShell : {el}) :", { el: <code>Get-FileHash ForeverRoster.zip</code> })} <code className="sha">{__ADDON_SHA256__}</code></li>}
        </ul>
      </details>
    </div>
  );
}

/**
 * Contributeurs des données du jeu (lot D2, nommés par un admin du site) : envoyer le cache de son jeu (DBCache.bin),
 * qui apporte au site les objets vus en jeu, leurs effets, les sets et les talents modifiés par Forever. Rien pour les
 * autres joueurs. Roster Companion enverra le même fichier tout seul.
 */
function GameCacheCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["game-cache"], queryFn: () => get<{ contributor: boolean; last: CacheUpload | null }>("/gamedata/cache") });
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  if (!q.data?.contributor) return null;
  const last = q.data.last;
  const send = async (file: File | undefined) => {
    if (!file) return;
    setMsg(null);
    if (file.size > CACHE_MAX_BYTES) { setMsg({ ok: false, text: t("Fichier trop lourd (32 Mo au plus).") }); return; }
    setBusy(true);
    try {
      const r = await uploadFile<CacheResult>("/gamedata/cache", file);
      setMsg({ ok: true, text: r.already ? t("Déjà reçu : c'est le même fichier que ton dernier envoi.")
        : r.newRows ? tn(r.newRows, "Reçu : {n} nouveauté pour le site, importée cette nuit.", "Reçu : {n} nouveautés pour le site, importées cette nuit.", { n: r.newRows.toLocaleString(dateLocale()) })
        : t("Reçu : rien de nouveau pour le site.") });
      await qc.invalidateQueries({ queryKey: ["game-cache"] });
    } catch (err) { setMsg({ ok: false, text: err instanceof ApiError ? err.message : t("Envoi impossible.") }); }
    finally { setBusy(false); if (input.current) input.current.value = ""; }
  };
  return (
    <section className="ad-app ad-cache" aria-labelledby="ad-gc-t">
      <div className="stack" style={{ gap: 6 }}>
        <h2 id="ad-gc-t">{t("Données du jeu · tu es contributeur")}</h2>
        <p>{t("Ton cache du jeu apporte au site les objets que tu as vus, leurs effets, les sets et les talents modifiés par Forever. Quitte le jeu, puis envoie ce fichier :")}</p>
        <div className="ad-path">
          <code>{CACHE_PATH}</code>
          <button type="button" className="btn" onClick={() => { void navigator.clipboard.writeText(CACHE_PATH).then(() => setCopied(true), () => setCopied(false)); }}>{copied ? t("Copié") : t("Copier le chemin")}</button>
        </div>
        <p className="small">{last
          ? t("Dernier envoi le {date} ({via}) : {n}.", { date: shortDay(last.at), via: last.via === "app" ? t("par Roster Companion") : t("depuis cette page"),
            n: tn(last.newRows, "{n} nouveauté", "{n} nouveautés", { n: last.newRows.toLocaleString(dateLocale()) }) })
          : t("Aucun envoi pour l'instant.")} {t("Le site importe les nouveautés chaque nuit.")}</p>
        {msg && <p className={`ad-cache-msg ${msg.ok ? "ok" : "bad"}`} role="status">{msg.text}</p>}
      </div>
      <div>
        <input ref={input} type="file" accept=".bin" hidden onChange={e => void send(e.target.files?.[0])} />
        <button type="button" className="btn primary" disabled={busy} onClick={() => input.current?.click()}>{busy ? t("Envoi…") : t("Envoyer mon cache…")}</button>
      </div>
    </section>
  );
}

const COMMANDS: [string, string][] = [
  [N("Ta touche de synchro"), N("Synchro rapide : ton export déjà sélectionné (Ctrl+C), ou tu y colles les données du site (Ctrl+V).")],
  ["/fr", N("Ouvrir ou fermer la fenêtre (clic droit sur le bouton de la minicarte : synchro rapide)")],
  [N("/fr accueil · raids · sorties · synchro · patrons · options"), N("Ouvrir directement une page (aussi enraid et compo)")],
  [N("/fr butin · /fr boss · /fr conso"), N("Maître du butin, fiche du boss, appel aux consommables (en raid)")],
  ["/fr test", N("Raid d'essai avec 9 joueurs fictifs, sans rien envoyer")],
  [N("/fr cherche + Maj+clic sur un objet"), N("Marquer un patron comme recherché, ou l'en retirer")],
];
