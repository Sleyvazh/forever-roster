import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, post } from "../api";
import { t } from "../i18n";

/** Formulaire de création (dans la page vide, ou sous le bouton « Créer une guilde »). */
export function CreateForm({ autoFocus, onCancel }: { autoFocus?: boolean; onCancel?: () => void }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const create = async (e: FormEvent) => {
    e.preventDefault(); setError(null);
    try {
      const r = await post<{ group: { id: string } }>("/groups", { name });
      await qc.invalidateQueries({ queryKey: ["groups"] });
      nav(`/groups/${r.group.id}`);
    } catch (err) { setError(err instanceof ApiError ? err.message : t("Création impossible.")); }
  };
  return (
    <form className="g-create" onSubmit={create}>
      <div className="fld"><label htmlFor="g-name">{t("Nom de la guilde")}</label>
        <input id="g-name" type="text" required minLength={2} maxLength={48} autoFocus={autoFocus} value={name} onChange={e => setName(e.target.value)} placeholder={t("Ex. Les Tournicotis")} /></div>
      {error && <div className="alert error" role="alert">{error}</div>}
      <div className="row">
        <button className="btn primary" type="submit">{t("Créer")}</button>
        {onCancel && <button className="btn ghost" type="button" onClick={onCancel}>{t("Annuler")}</button>}
      </div>
    </form>
  );
}
