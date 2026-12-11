import { describe, expect, it, vi } from "vitest";
import type { RaidChannelWork } from "../src/api";
import { createRaidChannels, MissingModel, noticeText, raidChannelError, raidChannelOverwrites, type RaidChannelDiscord } from "../src/raid-channels";

/** Un salon par raid, côté bot : création, ligne dans #raids, renommage, suppression, refus (faux Discord, fausse API). */

const R1 = "1b2c3d4e-5555-4a1e-9a55-2f1f1d2c3b4a", R2 = "2b2c3d4e-5555-4a1e-9a55-2f1f1d2c3b4a", G1 = "3b2c3d4e-5555-4a1e-9a55-2f1f1d2c3b4a";
const MODEL = "500000000000000001", GUILD = "500000000000000000";
const quiet = { info: () => {}, warn: () => {} };
const discordError = (code: number, message = "x", raw: unknown = {}) => Object.assign(new Error(message), { code, rawError: raw });
const create = (raidId = R1, over: Partial<RaidChannelWork["create"][number]> = {}): RaidChannelWork["create"][number] => ({
  raidId, groupId: G1, guildId: GUILD, modelChannelId: MODEL, name: "hyjal-jeudi-10-12", raidName: "Hyjal Summit", scheduledAt: "2026-12-10T20:00:00.000Z", lang: "fr", ...over,
});
const empty = (): RaidChannelWork => ({ create: [], rename: [], remove: [] });

function setup(works: RaidChannelWork[], discord: Partial<RaidChannelDiscord> = {}) {
  let clock = Date.parse("2026-12-09T10:00:00Z");
  let n = 0;
  const api = {
    raidChannels: vi.fn(async () => works.shift() ?? empty()),
    raidChannelCreated: vi.fn(async (_b: { raidId: string; guildId: string; channelId: string; name: string; noticeChannelId: string | null; noticeMessageId: string | null }) => ({ kept: true })),
    raidChannelRenamed: vi.fn(async (_id: number, _name: string) => ({ ok: true })),
    raidChannelRemoved: vi.fn(async (_id: number) => ({ ok: true })),
    raidChannelFailed: vi.fn(async (_groupId: string, _error: string) => ({ ok: true })),
  };
  const d = {
    create: vi.fn(async (_c: { guildId: string; modelChannelId: string; name: string }) => `60000000000000000${++n}`),
    send: vi.fn(async (_ch: string, _text: string) => `70000000000000000${++n}`),
    edit: vi.fn(async (_ch: string, _msg: string, _text: string) => {}),
    rename: vi.fn(async (_ch: string, _name: string) => {}),
    removeChannel: vi.fn(async (_ch: string) => {}),
    removeMessage: vi.fn(async (_ch: string, _msg: string) => {}),
  };
  Object.assign(d, discord);
  const rc = createRaidChannels(api, d as RaidChannelDiscord, quiet, () => clock);
  return { api, d, rc, advance: (ms: number) => { clock += ms; } };
}

describe("salon du raid", () => {
  it("crée le salon, pose la ligne dans #raids, rapporte au site", async () => {
    const s = setup([{ ...empty(), create: [create()] }]);
    await s.rc.tick();
    expect(s.d.create).toHaveBeenCalledWith({ guildId: GUILD, modelChannelId: MODEL, name: "hyjal-jeudi-10-12" });
    const ch = await s.d.create.mock.results[0]!.value;
    expect(s.d.send).toHaveBeenCalledWith(MODEL, `📅 Nouveau raid : <#${ch}> · Hyjal Summit, <t:1796932800:F>`);
    const msg = await s.d.send.mock.results[0]!.value;
    expect(s.api.raidChannelCreated).toHaveBeenCalledWith({ raidId: R1, guildId: GUILD, channelId: ch, name: "hyjal-jeudi-10-12", noticeChannelId: MODEL, noticeMessageId: msg });
  });

  it("ligne refusée dans #raids : salon rapporté quand même, sans ligne", async () => {
    const s = setup([{ ...empty(), create: [create()] }], { send: vi.fn(async () => { throw discordError(50013); }) });
    await s.rc.tick();
    expect(s.api.raidChannelCreated).toHaveBeenCalledWith(expect.objectContaining({ noticeChannelId: null, noticeMessageId: null }));
  });

  it("rapport au site perdu : au tour suivant, le même salon est rapporté, jamais un second créé", async () => {
    // Le site ne répond pas deux fois : le raid attend toujours son salon, le bot ne le recrée pas
    const s = setup([{ ...empty(), create: [create()] }, { ...empty(), create: [create()] }, empty()]);
    s.api.raidChannelCreated.mockRejectedValueOnce(new Error("site indisponible")).mockRejectedValueOnce(new Error("site indisponible"));
    await s.rc.tick();
    await s.rc.tick();
    await s.rc.tick();
    expect(s.d.create).toHaveBeenCalledTimes(1);
    expect(s.api.raidChannelCreated).toHaveBeenCalledTimes(3);
    expect(s.api.raidChannelCreated.mock.calls[2]![0].channelId).toBe(await s.d.create.mock.results[0]!.value);
  });

  it("rapport perdu, puis le raid quitte la liste : le salon est quand même rapporté au tour suivant", async () => {
    const s = setup([{ ...empty(), create: [create()] }, empty()]);
    s.api.raidChannelCreated.mockRejectedValueOnce(new Error("site indisponible"));
    await s.rc.tick();
    await s.rc.tick();
    expect(s.d.create).toHaveBeenCalledTimes(1);
    expect(s.api.raidChannelCreated).toHaveBeenCalledTimes(2);
    await s.rc.tick();
    expect(s.api.raidChannelCreated).toHaveBeenCalledTimes(2);
  });

  it("renommages rapprochés : au plus un toutes les 5 minutes par salon (Discord : 2 par 10 minutes)", async () => {
    const r = (name: string) => ({ id: 8, channelId: "600000000000000008", name, raidName: "Hyjal", scheduledAt: null, lang: "fr" as const, notice: null });
    const s = setup([{ ...empty(), rename: [r("a")] }, { ...empty(), rename: [r("b")] }, { ...empty(), rename: [r("b")] }]);
    await s.rc.tick();
    await s.rc.tick();
    expect(s.d.rename.mock.calls.map(([, n]) => n)).toEqual(["a"]);
    s.advance(5 * 60e3 + 1);
    await s.rc.tick();
    expect(s.d.rename.mock.calls.map(([, n]) => n)).toEqual(["a", "b"]);
  });

  it("droits du salon : ceux de la catégorie si #raids les suit, sinon ceux de #raids limités à ce que le bot a, plus les siens", () => {
    const ALL = 0xffffn, ME = "900";
    expect(raidChannelOverwrites({ locked: true, me: ME, botInModel: ALL, botInParent: ALL, overwrites: [{ id: "1", type: 0, allow: 1n, deny: 2n }] })).toBeUndefined();
    const out = raidChannelOverwrites({ locked: false, me: ME, botInModel: 0b0111n, botInParent: 0b0011n, rights: 0b1011n,
      overwrites: [{ id: "1", type: 0, allow: 0b1100n, deny: 0b0011n }, { id: ME, type: 1, allow: 0b0100n, deny: 0b1000n }] })!;
    expect(out).toEqual([{ id: "1", type: 0, allow: 0b0100n, deny: 0b0011n }, { id: ME, type: 1, allow: 0b0111n, deny: 0n }]);
  });

  it("refus de Discord : une erreur pour la guilde, les autres raids de la guilde attendent", async () => {
    const s = setup([{ ...empty(), create: [create(R1), create(R2, { name: "onyxia" })] }], { create: vi.fn(async () => { throw discordError(50013, "Missing Permissions"); }) });
    await s.rc.tick();
    expect(s.d.create).toHaveBeenCalledTimes(1);
    expect(s.api.raidChannelFailed).toHaveBeenCalledWith(G1, "permission");
    expect(s.api.raidChannelFailed).toHaveBeenCalledTimes(1);
  });

  it("codes d'erreur de Discord", () => {
    expect(raidChannelError(discordError(50013))).toBe("permission");
    expect(raidChannelError(discordError(50001))).toBe("permission");
    expect(raidChannelError(discordError(30013))).toBe("full");
    expect(raidChannelError(discordError(50035, "Invalid Form Body", { errors: { parent_id: { _errors: [{ code: "CHANNEL_PARENT_MAX_CHANNELS" }] } } }))).toBe("full");
    expect(raidChannelError(discordError(10003))).toBe("missing");
    expect(raidChannelError(new MissingModel())).toBe("missing");
    expect(raidChannelError(new Error("réseau"))).toBe("other");
  });

  it("renomme, refait la ligne, rapporte ; refusé : pas de nouvel essai avant une heure", async () => {
    const r = { id: 7, channelId: "600000000000000009", name: "hyjal-summit-jeudi-10-12", raidName: "Hyjal Summit", scheduledAt: "2026-12-10T20:00:00.000Z", lang: "fr" as const, notice: { channelId: MODEL, messageId: "700000000000000009" } };
    const s = setup([{ ...empty(), rename: [r] }, { ...empty(), rename: [r] }, { ...empty(), rename: [r] }, { ...empty(), rename: [r] }]);
    await s.rc.tick();
    expect(s.d.rename).toHaveBeenCalledWith(r.channelId, r.name);
    expect(s.d.edit).toHaveBeenCalledWith(MODEL, "700000000000000009", noticeText({ channelId: r.channelId, raidName: "Hyjal Summit", scheduledAt: r.scheduledAt, lang: "fr" }));
    expect(s.api.raidChannelRenamed).toHaveBeenCalledWith(7, r.name);
    s.d.rename.mockRejectedValueOnce(discordError(50013));
    s.advance(5 * 60e3 + 1);
    await s.rc.tick();
    await s.rc.tick();
    expect(s.d.rename).toHaveBeenCalledTimes(2);
    s.advance(3600e3 + 1);
    await s.rc.tick();
    expect(s.d.rename).toHaveBeenCalledTimes(3);
  });

  it("supprime la ligne puis le salon, rapporte ; salon déjà supprimé : rapporté quand même", async () => {
    const s = setup([{ ...empty(), remove: [{ id: 3, channelId: "600000000000000003", notice: { channelId: MODEL, messageId: "700000000000000003" } }, { id: 4, channelId: "600000000000000004", notice: null }] }]);
    await s.rc.tick();
    expect(s.d.removeMessage).toHaveBeenCalledWith(MODEL, "700000000000000003");
    expect(s.d.removeChannel.mock.calls.map(([c]) => c)).toEqual(["600000000000000003", "600000000000000004"]);
    expect(s.api.raidChannelRemoved.mock.calls.map(c => c[0])).toEqual([3, 4]);
  });

  it("texte de la ligne dans #raids", () => {
    expect(noticeText({ channelId: "1", raidName: "Hyjal Summit", scheduledAt: "2026-12-10T20:00:00.000Z", lang: "fr" })).toBe("📅 Nouveau raid : <#1> · Hyjal Summit, <t:1796932800:F>");
    expect(noticeText({ channelId: "1", raidName: "Hyjal Summit", scheduledAt: "2026-12-10T20:00:00.000Z", lang: "en" })).toBe("📅 New raid: <#1> · Hyjal Summit, <t:1796932800:F>");
    expect(noticeText({ channelId: "1", raidName: "Hyjal Summit", scheduledAt: null, lang: "fr" })).toBe("📅 Nouveau raid : <#1> · Hyjal Summit");
    expect(noticeText({ channelId: "1", raidName: "**Gras** @everyone", scheduledAt: null, lang: "fr" })).toBe("📅 Nouveau raid : <#1> · \\*\\*Gras\\*\\* @​everyone");
  });
});
