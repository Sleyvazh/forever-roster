import { describe, expect, it } from "vitest";
import type { RaidSummaryView } from "../src/api";
import { renderLogsCard } from "../src/logs-core";

/** /logs (podium Warcraft Logs, 30/11/2026) : la carte du bot, sans Discord. */

const view = (over: Partial<RaidSummaryView> = {}, summary: Partial<RaidSummaryView["summary"]> = {}): RaidSummaryView => ({
  id: "s1", slug: "abcDEF234567", url: "https://x.test/resume/abcDEF234567", reportUrl: "https://forever.warcraftlogs.com/reports/aBcD1234eFgH5678",
  raidId: "r1", raidName: "Molten Core", group: { id: "g", name: "Amis Forever", lang: "fr", game: "forever" },
  present: [], loot: [], createdAt: "2026-11-26T23:00:00.000Z", updatedAt: "2026-11-26T23:00:00.000Z", canManage: false,
  summary: {
    title: "MC jeudi", zone: "Molten Core", startTime: Date.parse("2026-11-26T20:00:00Z"), endTime: Date.parse("2026-11-26T23:00:00Z"),
    durationMs: (2 * 60 + 14) * 60_000,
    bosses: [{ name: "Lucifron", kill: true, tries: 2 }, { name: "Magmadar", kill: true, tries: 1 }, { name: "Ragnaros", kill: false, tries: 2 }],
    kills: 2, wipes: 3, deaths: 7,
    podium: [{ name: "Tardif", cls: "Warlock", dps: 2012.4, damage: 201_240 }, { name: "Yara", cls: "Mage", dps: 1200, damage: 312_000 }, { name: "Thalwen", cls: "Rogue", dps: 999.6, damage: 260_000 }],
    prizes: [
      { key: "guardian", names: [{ name: "Brindille", cls: "Druid" }], value: 500_000 },
      { key: "silence", names: [{ name: "Thalwen", cls: "Rogue" }], value: 4 },
      { key: "standing", names: [{ name: "Brindille", cls: "Druid" }, { name: "Gorrak", cls: "Warrior" }], value: 2 },
    ],
    players: [],
    ...summary,
  },
  ...over,
});

const text = (p: ReturnType<typeof renderLogsCard>) => [p.embeds[0]!.title, p.embeds[0]!.description, p.embeds[0]!.footer?.text].join("\n");
const links = (p: ReturnType<typeof renderLogsCard>) => p.components.flatMap(r => r.components as { label?: string; url?: string }[]);

describe("carte /logs", () => {
  it("titre, podium avec le DPS, prix, ligne des boss, deux boutons", () => {
    const p = renderLogsCard(view());
    const t = text(p);
    expect(p.embeds[0]!.title).toBe("🏆 Molten Core · jeudi 26/11");
    expect(t).toContain("🥇 **Tardif** · 2 012 DPS");
    expect(t).toContain("🥈 **Yara** · 1 200 DPS");
    expect(t).toContain("🥉 **Thalwen** · 1 000 DPS");
    expect(t).toContain("Ange gardien : **Brindille**");
    expect(t).toContain("Silence ! : **Thalwen**");
    expect(t).toContain("Toujours debout : **Brindille**, **Gorrak**");
    expect(t).toContain("2 / 3 boss · 3 essais · 2 h 14 · 7 morts");
    expect(t).not.toMatch(/Rempart|Purge|Antidote/);
    expect(links(p).map(b => [b.label, b.url])).toEqual([
      ["Voir le résumé", "https://x.test/resume/abcDEF234567"], ["Rapport Warcraft Logs", "https://forever.warcraftlogs.com/reports/aBcD1234eFgH5678"],
    ]);
    expect(p.allowedMentions).toEqual({ parse: [] });
  });

  it("en anglais, au singulier, sans raid du site ni prix", () => {
    const p = renderLogsCard(view({ raidName: null, group: { id: "g", name: "Friends", lang: "en", game: "forever" } }, {
      prizes: [], wipes: 1, deaths: 1, durationMs: 45 * 60_000, podium: [], bosses: [{ name: "Lucifron", kill: true, tries: 2 }],
    }));
    const t = text(p);
    expect(p.embeds[0]!.title).toBe("🏆 Molten Core · Thursday 26/11");
    expect(t).toContain("1 / 1 boss · 1 wipe · 45 min · 1 death");
    expect(links(p).map(b => b.label)).toEqual(["See the summary", "Warcraft Logs report"]);
  });

  it("noms échappés (pas de Markdown ni de mention)", () => {
    const p = renderLogsCard(view({}, { podium: [{ name: "*Gras*", cls: "Mage", dps: 1, damage: 1 }] }));
    expect(text(p)).toContain("\\*Gras\\*");
  });
});
