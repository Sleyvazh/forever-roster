import { describe, expect, it, vi } from "vitest";
import type { LinkedChannel } from "../src/api";
import { createLinkedNames, type NamedChannel } from "../src/channels";

/** Nom réel des salons liés (groupe, commandes, sorties, sondages), rapporté au site quand il change sur Discord. */

const GUILD = "400000000000000001";
const quiet = { info: () => {}, warn: () => {} };
/** Erreur de l'API de Discord (même forme que DiscordAPIError : un code numérique). */
const discordError = (code: number, message: string) => Object.assign(new Error(message), { code });

/** Faux salon : son nom et son serveur. */
const fakeChannel = (name: string): NamedChannel => ({ name, guildId: GUILD });

function setup(channels: Record<string, NamedChannel | null | Error>, linked: LinkedChannel[] = [], log = quiet) {
  const api = {
    linkedChannels: vi.fn(async () => linked),
    channelName: vi.fn(async (_b: { kind: LinkedChannel["kind"]; id: string; channelId: string; name: string }) => ({ ok: true, changed: true })),
  };
  const fetchChannel = vi.fn(async (id: string) => {
    const c = channels[id];
    if (c instanceof Error) throw c;
    return c ?? null;
  });
  const namer = createLinkedNames(api, fetchChannel, log);
  return { api, fetchChannel, namer };
}

describe("nom des salons liés (groupe, commandes, sorties, sondages)", () => {
  const G1 = "3b2c3d4e-5555-4a1e-9a55-2f1f1d2c3b4a";
  const linked = (over: Partial<LinkedChannel> = {}): LinkedChannel => ({ kind: "group", id: G1, guildId: GUILD, channelId: "400000000000000010", name: "raids", ...over });

  it("nom changé sur Discord : un rapport ; nom identique : aucun", async () => {
    const s = setup({ "400000000000000010": fakeChannel("raids-du-jeudi"), "400000000000000011": fakeChannel("commandes") }, [
      linked(), linked({ kind: "orders", channelId: "400000000000000011", name: "commandes" }),
    ]);
    await s.namer.tick();
    expect(s.api.channelName).toHaveBeenCalledTimes(1);
    expect(s.api.channelName).toHaveBeenCalledWith({ kind: "group", id: G1, channelId: "400000000000000010", name: "raids-du-jeudi" });
  });

  it("nom encore inconnu du site (salon lié avant) : rapporté", async () => {
    const s = setup({ "400000000000000011": fakeChannel("commandes") }, [linked({ kind: "orders", channelId: "400000000000000011", name: null })]);
    await s.namer.tick();
    expect(s.api.channelName).toHaveBeenCalledWith({ kind: "orders", id: G1, channelId: "400000000000000011", name: "commandes" });
  });

  it("salon introuvable, invisible ou d'un autre serveur : aucun rapport, rien au journal ; les autres salons continuent", async () => {
    const warn = vi.fn();
    const elsewhere = { ...fakeChannel("ailleurs"), guildId: "499999999999999999" };
    const list = [
      linked({ channelId: "400000000000000020" }), linked({ channelId: "400000000000000021" }), linked({ channelId: "400000000000000022" }),
      linked({ channelId: "400000000000000023" }), linked({ kind: "polls", channelId: "400000000000000024", name: "sondages" }),
    ];
    const s = setup({
      "400000000000000020": discordError(10003, "Unknown Channel"), "400000000000000021": discordError(50001, "Missing Access"),
      "400000000000000022": null, "400000000000000023": elsewhere, "400000000000000024": fakeChannel("vendredi-16-10"),
    }, list, { info: () => {}, warn });
    await s.namer.tick();
    expect(s.api.channelName).toHaveBeenCalledTimes(1);
    expect(s.api.channelName).toHaveBeenCalledWith({ kind: "polls", id: G1, channelId: "400000000000000024", name: "vendredi-16-10" });
    expect(warn).not.toHaveBeenCalled();
  });

  it("une erreur (réseau, site) sur un salon n'arrête pas les autres", async () => {
    const s = setup({ "400000000000000030": new Error("réseau"), "400000000000000031": fakeChannel("b"), "400000000000000032": fakeChannel("c") }, [
      linked({ channelId: "400000000000000030" }), linked({ channelId: "400000000000000031" }), linked({ channelId: "400000000000000032" }),
    ]);
    s.api.channelName.mockRejectedValueOnce(new Error("site indisponible"));
    await s.namer.tick();
    expect(s.api.channelName.mock.calls.map(([b]) => b.channelId)).toEqual(["400000000000000031", "400000000000000032"]);
  });
});
