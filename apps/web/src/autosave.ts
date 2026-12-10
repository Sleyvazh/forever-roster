import { useEffect, useRef, useState } from "react";
import { ApiError, patch, type Character } from "./api";
import { t } from "./i18n";

/**
 * Enregistrements automatiques en attente (fiche de perso, 0,7 s après la dernière modification).
 * Un import de l'addon (Ctrl+V) les envoie d'abord : sinon une modification encore en attente, partie après l'import,
 * remettrait l'ancien équipement par-dessus celui du jeu.
 */
const flushers = new Set<() => Promise<void>>();
export function registerAutosave(flush: () => Promise<void>) {
  flushers.add(flush);
  return () => { flushers.delete(flush); };
}
export async function flushAutosaves() {
  await Promise.all([...flushers].map(f => f().catch(() => undefined)));
}

const TALENTS_RE = /^(\d{1,2}\/\d{1,2}\/\d{1,2})?$/;
const LINK_RE = /^(https:\/\/\S+)?$/;

/** Sauvegarde automatique : regroupe les modifications et n'envoie que les champs valides. */
export function useAutosave(id: string | null, onSaved: (c: Character) => void) {
  const pending = useRef<Partial<Character>>({});
  const timer = useRef<number | undefined>(undefined);
  const [status, setStatus] = useState<{ kind: "idle" | "saving" | "saved" | "error" | "held"; msg?: string }>({ kind: "idle" });

  const flush = async () => {
    if (!id) return;
    const body = { ...pending.current };
    const held: string[] = [];
    if (body.talents !== undefined && !TALENTS_RE.test(body.talents)) { held.push(t("répartition des talents")); delete body.talents; }
    if (body.talentLink !== undefined && !LINK_RE.test(body.talentLink)) { held.push(t("lien du build (https)")); delete body.talentLink; }
    if (body.talents2 !== undefined && !TALENTS_RE.test(body.talents2)) { held.push(t("répartition de l'off-spec")); delete body.talents2; }
    if (body.talentLink2 !== undefined && !LINK_RE.test(body.talentLink2)) { held.push(t("lien du build off-spec (https)")); delete body.talentLink2; }
    if (body.name !== undefined && !body.name.trim()) { held.push(t("nom")); delete body.name; }
    pending.current = Object.fromEntries(Object.entries(pending.current).filter(([k]) => !(k in body)));
    if (!Object.keys(body).length) { setStatus(held.length ? { kind: "held", msg: t("À corriger avant enregistrement : {list}.", { list: held.join(", ") }) } : { kind: "idle" }); return; }
    setStatus({ kind: "saving" });
    try {
      const r = await patch<{ character: Character }>(`/characters/${id}`, body);
      onSaved(r.character);
      setStatus(held.length ? { kind: "held", msg: t("À corriger avant enregistrement : {list}.", { list: held.join(", ") }) } : { kind: "saved" });
    } catch (e) {
      setStatus({ kind: "error", msg: e instanceof ApiError ? e.message : t("Enregistrement impossible.") });
    }
  };
  const queue = (p: Partial<Character>) => {
    pending.current = { ...pending.current, ...p };
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 700);
    setStatus({ kind: "saving" });
  };
  useEffect(() => () => { window.clearTimeout(timer.current); void flush(); /* enregistre avant de changer de perso */ }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Import de l'addon (Ctrl+V) : ce qui attend part tout de suite, avant l'import
  const latest = useRef(flush);
  latest.current = flush;
  useEffect(() => registerAutosave(async () => {
    if (!Object.keys(pending.current).length) return;
    window.clearTimeout(timer.current);
    await latest.current();
  }), []);
  return { queue, status };
}
