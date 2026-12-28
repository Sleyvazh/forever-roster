import { closestName, gameName, instanceKey } from "@forever/game-data";

export type FoundHow = "exact" | "several" | "near";

/**
 * Retrouve un perso de la guilde d'après un nom écrit à la main (butin noté après coup, liste de Softres.it) : nom entier, sinon
 * prénom exact (plusieurs, sans inscrit ni classe pour trancher : `several`), sinon le plus proche (`near`).
 */
export function personFinder<T extends { id: string; name: string; cls: string }>(chars: readonly T[], signed: ReadonlySet<string | null>) {
  // Inscrits d'abord : deux persos du même prénom, celui du raid l'emporte
  const people = [...chars].sort((a, b) => Number(signed.has(b.id)) - Number(signed.has(a.id)));
  const full = people.map(c => c.name), first = people.map(c => gameName(c.name));
  const same = (a: string, b: string) => instanceKey(a) === instanceKey(b);
  return (s: string, cls = ""): { c: T; how: FoundHow } | null => {
    if (!instanceKey(s)) return null;
    // Nom entier écrit : sans doute possible. Un prénom seul passe par les homonymes, même si une fiche n'a que ce prénom
    const whole = people.filter(c => same(c.name, s) && !same(gameName(c.name), s));
    if (whole.length === 1) return { c: whole[0]!, how: "exact" };
    const all = people.filter((_, i) => same(first[i]!, s)), ofClass = cls ? all.filter(c => c.cls === cls) : [];
    const homonyms = ofClass.length ? ofClass : all;
    if (homonyms.length) return { c: homonyms[0]!, how: homonyms.length > 1 && signed.has(homonyms[0]!.id) === signed.has(homonyms[1]!.id) ? "several" : "exact" };
    const near = closestName(s, first) ?? closestName(s, full);
    return near ? { c: people[near.index]!, how: "near" } : null;
  };
}
