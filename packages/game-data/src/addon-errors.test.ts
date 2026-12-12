import { describe, expect, it } from "vitest";
import { ADDON_ERROR_TEXTS, matchAddonError } from "./addon-errors";
import { parseCharacterExports } from "./charexport";
import { parseGuildExports } from "./guild";
import { parseRaidLogs } from "./raidlog";
import { sealText } from "./seal";

const ID = "8a6f0c1e-1b2c-4d3e-8f90-123456789abc";
const errorOf = (r: { ok: true } | { ok: false; error: string }) => (r.ok ? "" : r.error);

describe("erreurs de lecture d'un texte de l'addon : chaque message a son motif", () => {
  it("les messages produits par les lecteurs sont reconnus", () => {
    const messages = [
      errorOf(parseCharacterExports("FRL;1;x")),
      errorOf(parseCharacterExports("FRC;9;Kaeldra;Forever EU;MAGE;Gnome;60;Alliance;1;1.7.1\nEND;0")),
      errorOf(parseCharacterExports("FRC;2;Kaeldra;Forever EU;MAGE;Gnome;60;Alliance;1;1.7.1\nEND;5")),
      errorOf(parseCharacterExports("FRC;2;Kaeldra;Forever EU;MAGE;Gnome;60;Alliance;1;1.7.1\nEND;0")),
      ...parseGuildExports("FRL;7;Les Lanternes\nEND;0").errors,
      ...parseGuildExports(sealText("FRL;1;Les Lanternes;Horde;1;Morwen;1;Officier;3;Forever EU;1.6.2\nEND;9")).errors,
      ...parseRaidLogs(sealText("FRB;9;x;1;2;X;Y\nEND;0")).errors,
      ...parseRaidLogs(sealText("FRB;1;pas-un-id;1;2;X;Y\nEND;0")).errors,
      ...parseRaidLogs(sealText(`FRB;1;${ID};9;2;X;Y\nEND;0`)).errors,
      ...parseRaidLogs(sealText(`FRB;1;${ID};1;2;X;Y\nA;;;\nEND;1`)).errors,
    ];
    expect(messages.filter(m => !m).length).toBe(0);
    for (const m of messages) expect(matchAddonError(m), m).not.toBeNull();
  });

  it("partie variable et prénom d'un bloc", () => {
    expect(matchAddonError("Version d'export non gérée (9) : mets le site ou l'addon à jour.")).toEqual({ key: ADDON_ERROR_TEXTS[1], v: "9" });
    expect(matchAddonError("Kaeldra : Export incomplet : recopie tout le texte, jusqu'à la ligne END."))
      .toEqual({ key: "Export incomplet : recopie tout le texte, jusqu'à la ligne END.", v: "", name: "Kaeldra" });
    expect(matchAddonError("Un autre message")).toBeNull();
  });
});

describe("copies d'un même perso dans un envoi (même GUID) : seule la plus récente compte", () => {
  // Rapport de Flo (12/12) : « Tout renvoyer » envoyait aussi les vieilles copies gardées sous « nom + royaume » (avant que
  // le jeu ne cesse de donner le royaume), et la vieille copie, appliquée après la bonne, remettait d'anciennes données.
  const G = "Player-6937-01311CF1";
  const block = (realm: string, level: number, at: number) => sealText(`FRC;2;Dëap;${realm};WARLOCK;Scourge;${level};Horde;${at};1.7.10;${G};Dëap Purple\nEND;0`);
  it("la plus récente gardée, même placée avant ; l'autre signalée", () => {
    const r = parseCharacterExports([block("", 25, 1796328400), block("CAMWOW EU4 Realm 3 PvE", 21, 1795054968)].join("\n"));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.map(d => d.level)).toEqual([25]);
    expect(r.errors).toEqual(["Dëap : copie plus ancienne du même perso (même identifiant de jeu), ignorée."]);
    expect(matchAddonError(r.errors[0]!)).toMatchObject({ name: "Dëap" });
    const reversed = parseCharacterExports([block("CAMWOW EU4 Realm 3 PvE", 21, 1795054968), block("", 25, 1796328400)].join("\n"));
    expect(reversed.ok && reversed.data.map(d => d.level)).toEqual([25]);
  });
  it("sans GUID ou avec deux GUID différents : rien d'écarté", () => {
    const other = sealText(`FRC;2;Dëap;;WARLOCK;Scourge;30;Horde;1796328500;1.7.10;Player-6937-00000001;Dëap Autre\nEND;0`);
    const r = parseCharacterExports([block("", 25, 1796328400), other].join("\n"));
    expect(r.ok && r.data).toHaveLength(2);
  });
});
