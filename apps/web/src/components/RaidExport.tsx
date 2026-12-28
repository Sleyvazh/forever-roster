import { addonExport, compOfGroup, groupInComp, inviteMacros, roleOf, type ExportMember, type RaidFormat } from "@forever/game-data";
import { useState } from "react";
import { Link } from "react-router-dom";
import type { Character, RaidSignup, RaidSlot } from "../api";
import { t, tx } from "../i18n";

/**
 * Export du raid pour l'addon (format FRR v1, voir docs/addon-format.md) et macros « /inv ».
 * Calculé dans le navigateur à partir de la compo affichée (y compris les changements non encore enregistrés).
 * Raid « 2 × 10 » : un texte par compo, groupes aux numéros du jeu ; « Inviter » n'appelle alors que ses joueurs.
 */
export function RaidExport({ raid, format, slots, chars, signups }: {
  format: RaidFormat;
  raid: { id: string; name: string; scheduledAt: string | null };
  slots: RaidSlot[]; chars: Map<string, Character>; signups: RaidSignup[];
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const [picked, setComp] = useState(1), comp = Math.min(picked, format.comps);
  const byChar = new Map(signups.filter(s => s.characterId).map(s => [s.characterId!, s]));
  const members: ExportMember[] = [];
  const byId = new Map(signups.map(s => [s.id, s]));
  const placedSignups = new Set<string>();
  // L'autre compo n'est ni placée ni « inscrits non placés » dans ce texte
  for (const s of slots.filter(x => compOfGroup(x.group, format) !== comp)) { const su = s.signupId ? byId.get(s.signupId) : byChar.get(s.characterId!); if (su) placedSignups.add(su.id); }
  for (const s0 of slots.filter(x => compOfGroup(x.group, format) === comp)) {
    const s = { ...s0, group: groupInComp(s0.group, format) };
    if (s.signupId) {
      // Inscrit sans compte placé dans la compo
      const su = byId.get(s.signupId);
      if (!su || su.userId) continue;
      placedSignups.add(su.id);
      members.push({ name: su.displayName, cls: su.cls, spec: su.spec || null, role: su.role, group: s.group, pos: s.pos, status: su.status, source: "discord" });
      continue;
    }
    const c = chars.get(s.characterId!);
    if (!c) continue;
    const su = byChar.get(c.id);
    if (su) placedSignups.add(su.id);
    const spec = su?.spec || c.spec1 || null;
    members.push({ name: c.name, cls: c.cls, spec, role: roleOf(spec), group: s.group, pos: s.pos, status: su?.status ?? null, source: "site" });
  }
  for (const su of signups) {
    if (su.status === "absent" || placedSignups.has(su.id)) continue;
    members.push({
      name: su.characterName ?? su.displayName, cls: su.cls, spec: su.spec || null, role: su.role, group: 0, pos: 0, status: su.status,
      source: su.userId ? "site" : "discord",
    });
  }
  const text = addonExport(format.comps > 1 ? { ...raid, name: t("{name} · compo {n}", { name: raid.name, n: comp }) } : raid, members);
  // Invitations : persos placés du site seulement (le pseudo Discord d'un inscrit sans compte n'est pas un nom de perso)
  const placed = members.filter(m => m.group > 0 && m.source === "site").sort((a, b) => a.group - b.group || a.pos - b.pos);
  const macros = inviteMacros(placed.map(m => m.name));
  const guestsPlaced = members.filter(m => m.group > 0 && m.source === "discord").map(m => m.name);

  const copy = (key: string, value: string) => {
    void navigator.clipboard.writeText(value).then(() => { setCopied(key); window.setTimeout(() => setCopied(null), 1500); }, () => setCopied(null));
  };

  return (
    <details className="panel pad export">
      <summary><h3 style={{ display: "inline", margin: 0 }}>{t("Export pour le jeu")}</h3> <span className="muted small">{t("addon et macros d'invitation")}</span></summary>
      <div className="stack" style={{ marginTop: 12 }}>
        {format.comps > 1 && <><div className="seg" style={{ justifySelf: "start" }} role="group" aria-label={t("Compo")}>{[1, 2].map(n => <button key={n} type="button" className={comp === n ? "on" : ""} aria-pressed={comp === n} onClick={() => setComp(n)}>{t("Compo {n}", { n })}</button>)}</div>
          <p className="hint" style={{ margin: 0 }}>{t("Chaque chef de raid colle le texte de sa compo : « Inviter » et « Placer les groupes » ne touchent que ses joueurs.")}</p></>}
        <div className="fld">
          <div className="row between"><label htmlFor="ex-addon">{t("Texte pour l'addon Forever Roster (format FRR v1)")}</label>
            <button className="btn sm" type="button" onClick={() => copy("addon", text)}>{copied === "addon" ? t("Copié") : t("Copier")}</button></div>
          <textarea id="ex-addon" readOnly className="num" rows={Math.min(12, text.split("\n").length)} value={text} onFocus={e => e.currentTarget.select()} />
          <p className="hint" style={{ margin: 0 }}>{tx("Placés (groupe 1 à 8), puis inscrits non placés (groupe 0). En jeu : {cmd}, onglet {compo}, colle ce texte, « Charger », puis « Inviter » et « Placer les groupes ». Seul le prénom est envoyé (le jeu ignore le nom de famille). Inscriptions et patrons suivis : page {addon}.", {
                cmd: <code>/fr</code>, compo: <strong>{t("Compo")}</strong>, addon: <Link to="/addon">{t("Addon")}</Link> })}</p>
        </div>
        <div className="stack" style={{ gap: 8 }}>
          <span className="lbl">{t("Macros d'invitation ({n})", { n: macros.length })}</span>
          {macros.length === 0 ? <p className="muted small" style={{ margin: 0 }}>{t("Place des persos dans la compo pour générer les macros.")}</p> : macros.map((m, i) => (
            <div key={i} className="row" style={{ alignItems: "flex-start" }}>
              <textarea readOnly aria-label={t("Macro d'invitation {n}", { n: i + 1 })} className="num" rows={Math.min(8, m.split("\n").length)} value={m} style={{ flex: 1 }} onFocus={e => e.currentTarget.select()} />
              <button className="btn sm" type="button" onClick={() => copy(`m${i}`, m)}>{copied === `m${i}` ? t("Copié") : t("Copier")}</button>
            </div>
          ))}
          {guestsPlaced.length > 0 && <p className="hint" style={{ margin: 0 }}>{t("À inviter à la main (inscrits sans compte, pseudo Discord) : {names}.", { names: guestsPlaced.join(", ") })}</p>}
          {macros.length > 0 && <p className="hint" style={{ margin: 0 }}>{t("Une macro WoW fait 255 caractères au plus : colle chacune dans une macro (Échap → Macros), puis clique-les une à une.")}</p>}
        </div>
      </div>
    </details>
  );
}
