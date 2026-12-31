import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { GUILD_QUERY_ROOTS } from "./guild";

/** Événement envoyé par le serveur quand quelque chose change (voir apps/api/src/lib/events.ts). */
export type LiveEvent =
  | { t: "raid"; g: string; r: string; by?: string | null; byName?: string | null }
  | { t: "raids"; g: string }
  | { t: "group"; g: string }
  | { t: "chars"; g: string }
  | { t: "feedback"; g: string }
  | { t: "outings"; g: string }
  | { t: "polls"; g: string }
  | { t: "tavern"; g: string }
  | { t: "guild"; g: string }
  | { t: "membership" };

const LIVE = "fr-live";

/** Données à recharger pour chaque type d'événement (seules les requêtes affichées se rechargent). */
function refresh(qc: QueryClient, e: LiveEvent) {
  const inv = (queryKey: unknown[]) => void qc.invalidateQueries({ queryKey });
  switch (e.t) {
    case "raid": inv(["guild-home", e.g]); inv(["raids", e.g]); inv(["raid", e.r]); inv(["softres", e.r]); inv(["reach", e.r]); inv(["prep", e.r]); inv(["council", e.r]); inv(["week"]); inv(["attendance", e.g]); break;
    case "raids": inv(["guild-home", e.g]); inv(["raids", e.g]); inv(["raid-templates", e.g]); inv(["raid"]); inv(["week"]); break;
    case "group": inv(["guild", e.g]); inv(["group", e.g]); inv(["orders", e.g]); inv(["outings", e.g]); inv(["groups"]); inv(["invites", e.g]); inv(["group-audit", e.g]); inv(["week"]); inv(["pvp", e.g]); inv(["char-pvp"]); break;
    case "chars": inv(["pvp", e.g]); inv(["char-pvp"]); inv(["guild", e.g]); inv(["guild-home", e.g]); inv(["group-chars", e.g]); inv(["outings", e.g]); inv(["crafters", e.g]); inv(["group", e.g]); inv(["item-sources"]); break;
    case "feedback": inv(["feedback", e.g]); inv(["group", e.g]); inv(["group-audit", e.g]); break;
    case "outings": inv(["outings", e.g]); inv(["guild-home", e.g]); break;
    case "polls": inv(["polls", e.g]); inv(["group", e.g]); break;
    // Paris de la Taverne : liste, pari ouvert, soldes (page Death roll comprise)
    case "tavern": inv(["bets", e.g]); inv(["tavern", e.g]); inv(["group", e.g]); break;
    // Guilde du jeu (Forever) : relevé reçu, rattachements, lien, annonces → Membres, Course, Historique, Accueil, Administration
    case "guild": for (const k of GUILD_QUERY_ROOTS) inv([k, e.g]); inv(["group-audit", e.g]); break;
    case "membership": inv(["groups"]); inv(["week"]); break;
  }
}

/**
 * Connexion en direct au serveur (Server-Sent Events) tant que l'utilisateur est connecté.
 * Le navigateur se reconnecte seul ; au retour, on recharge ce qui est affiché pour rattraper le temps perdu.
 */
export function useLiveEvents(enabled: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    const es = new EventSource("/api/events");
    let opened = false;
    es.onopen = () => { if (opened) void qc.invalidateQueries(); opened = true; };
    es.onmessage = msg => {
      let e: LiveEvent;
      try { e = JSON.parse(msg.data) as LiveEvent; } catch { return; }
      refresh(qc, e);
      window.dispatchEvent(new CustomEvent<LiveEvent>(LIVE, { detail: e }));
    };
    return () => es.close();
  }, [enabled, qc]);
}

/** Pour une page qui veut réagir elle-même à un événement (ex. la compo d'un raid). */
export function useLiveListener(fn: (e: LiveEvent) => void) {
  useEffect(() => {
    const h = (ev: Event) => fn((ev as CustomEvent<LiveEvent>).detail);
    window.addEventListener(LIVE, h);
    return () => window.removeEventListener(LIVE, h);
  }, [fn]);
}
