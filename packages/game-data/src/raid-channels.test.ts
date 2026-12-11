import { describe, expect, it } from "vitest";
import { RAID_CHANNEL_ERRORS, RAID_CHANNEL_KEEP_MS, raidChannelName } from "./raid-channels";

describe("nom du salon d'un raid", () => {
  const thu = new Date("2026-12-10T20:00:00Z"), sat = new Date("2026-12-12T19:30:00Z");
  it("nom du raid, jour et date dans la langue de la guilde", () => {
    expect(raidChannelName("Hyjal", thu, "Europe/Paris", "fr")).toBe("hyjal-jeudi-10-12");
    expect(raidChannelName("Onyxia's Lair", sat, "Europe/Paris", "en")).toBe("onyxias-lair-saturday-12-12");
  });
  it("sans date, accents, ligatures et ponctuation", () => {
    expect(raidChannelName("Cœur du Magma — 2e soir", null)).toBe("coeur-du-magma-2e-soir");
    expect(raidChannelName("!!!", null)).toBe("raid");
  });
  it("90 caractères au plus, la date gardée", () => {
    const long = raidChannelName("x".repeat(200), thu);
    expect(long.length).toBeLessThanOrEqual(90);
    expect(long.endsWith("-jeudi-10-12")).toBe(true);
  });
  it("constantes", () => {
    expect(RAID_CHANNEL_ERRORS).toEqual(["permission", "full", "missing", "other"]);
    expect(RAID_CHANNEL_KEEP_MS).toBe(24 * 3600e3);
  });
});
