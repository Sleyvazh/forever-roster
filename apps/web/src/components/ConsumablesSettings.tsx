import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { get, put } from "../api";
import { t, tn } from "../i18n";
import type { Guard } from "./AdminSections";

/**
 * Suivi des consommables par l'addon (allègement du 08/12/2026, maquettes du 08/12) : réglage de la guilde
 * (Administration › Addon, officiers), coupé d'office, et accord de chaque membre (Accueil, Compte).
 */
export interface ConsumablesState { tracking: boolean; consent: boolean | null; counts?: { accepted: number; refused: number; pending: number } }
export interface AccountConsumables { groups: { id: string; name: string; tracking: boolean; consent: boolean | null }[] }

export const consumablesKey = (groupId: string) => ["consumables", groupId] as const;
export const useConsumables = (groupId: string, enabled = true) =>
  useQuery({ queryKey: consumablesKey(groupId), queryFn: () => get<ConsumablesState>(`/groups/${groupId}/consumables`), enabled });
export const useAccountConsumables = () =>
  useQuery({ queryKey: ["account-consumables"], queryFn: () => get<AccountConsumables>("/account/consumables") });

/** Tout ce qui montre le réglage ou les quantités : rechargé après un changement. */
export const refreshConsumables = (qc: QueryClient, groupId: string) => Promise.all([
  qc.invalidateQueries({ queryKey: consumablesKey(groupId) }), qc.invalidateQueries({ queryKey: ["account-consumables"] }),
  qc.invalidateQueries({ queryKey: ["week"] }), qc.invalidateQueries({ queryKey: ["prep"] }), qc.invalidateQueries({ queryKey: ["group-audit", groupId] }),
]);

/** Accepter ou refuser pour une guilde (Accueil, Compte). */
export async function answerConsumables(qc: QueryClient, groupId: string, consent: boolean) {
  await put<ConsumablesState>(`/groups/${groupId}/consumables/consent`, { consent });
  await refreshConsumables(qc, groupId);
}

/** Administration › Addon : « Activé, avec l'accord de chacun » ou « Coupé », et le décompte des réponses (nombres seulement). */
export function ConsumablesSettings({ groupId, guard }: { groupId: string; guard: Guard }) {
  const qc = useQueryClient();
  const d = useConsumables(groupId).data;
  const save = (tracking: boolean) => void guard(async () => {
    qc.setQueryData(consumablesKey(groupId), await put<ConsumablesState>(`/groups/${groupId}/consumables`, { tracking }));
    await refreshConsumables(qc, groupId);
  });
  const c = d?.counts;
  return (
    <section className="stack admin-sec" aria-labelledby="cs-t">
      <h3 id="cs-t" style={{ margin: 0 }}>{t("Suivi des consommables par l'addon")}</h3>
      <p className="hint" style={{ margin: 0 }}>{t("Flacons, potions et nourriture demandés dans l'onglet Préparation des raids : l'addon de chaque joueur les compte dans ses sacs et sa banque, et répond à l'« Appel aux consommables » en raid.")}</p>
      {d && <>
        <fieldset className="ann" aria-labelledby="cs-t">
          <label><input type="radio" name="cs" checked={d.tracking} onChange={() => save(true)} /><b>{t("Activé, avec l'accord de chacun")}</b>
            <small>{t("Chaque membre accepte ou refuse (Accueil, puis Compte). Sans son accord, son addon ne compte rien et ne répond pas à l'appel.")}</small></label>
          <label><input type="radio" name="cs" checked={!d.tracking} onChange={() => save(false)} /><b>{t("Coupé")}</b>
            <small>{t("Aucun addon ne compte ni ne répond ; pas d'appel en raid. La liste demandée reste visible, pour savoir quoi apporter.")}</small></label>
        </fieldset>
        {d.tracking && c && <p className="ann-prev cs-counts">{t("Accord des membres :")} <b>{tn(c.accepted, "{n} accepte", "{n} acceptent")}</b> · {tn(c.refused, "{n} refuse", "{n} refusent")} · {tn(c.pending, "{n} n'a pas encore répondu", "{n} n'ont pas encore répondu")}</p>}
        {d.tracking && <p className="hint" style={{ margin: 0 }}>{t("Passer à « Coupé » efface les quantités déjà comptées.")}</p>}
      </>}
    </section>
  );
}
