import type { Game } from "@forever/game-data";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { get } from "./api";

/**
 * Le site (Forever Roster). L'API dit son nom, son jeu et l'adresse de contact (/api/site) ; avant sa réponse, valeurs
 * par défaut.
 */
export interface SiteData {
  game: Game;
  name: string;
  open: boolean;
  origin: string;
  /** Adresse de contact des mentions légales et de la confidentialité (CONTACT_EMAIL du serveur) ; inconnue avant la réponse. */
  contact?: string;
}

const guess = (): SiteData => ({ game: "forever", name: "Forever Roster", open: true, origin: typeof location !== "undefined" ? location.origin : "" });

export function useSite(): SiteData {
  const q = useQuery({ queryKey: ["site"], queryFn: () => get<SiteData>("/site"), staleTime: Infinity, retry: 1 });
  return q.data ?? guess();
}

/** Titre de l'onglet. */
export function useApplySite(site: SiteData) {
  useEffect(() => {
    if (!document.title || document.title === "Forever Roster") document.title = site.name;
  }, [site.name]);
}
