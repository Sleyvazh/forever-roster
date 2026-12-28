import { describe, expect, it, vi } from "vitest";
import type { Choices, RaidView } from "../src/api";
import { ApiError, InternalApi } from "../src/api";
import { zonedTime } from "@forever/game-data";
import { parseRaidDate } from "../src/dates";
import { confirmation, guestLabel, onCharPicked, onClassPicked, onStatus } from "../src/flow";
import { decodeId, encodeId, splitValue } from "../src/ids";
import { escapeMd, fitLines, renderAnnouncement, renderMore, renderReminder } from "../src/render";
import { emojiName, iconFiles, makeLookup, snowflakeTime, specEmojiName, syncEmojis } from "../src/emojis";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createSync } from "../src/sync";

const RAID = "0b6f6f3e-3d0a-4a1e-9a55-2f1f1d2c3b4a";
const CHAR = "5f0e8a2c-1111-4a1e-9a55-2f1f1d2c3b4a";
const TZ = "Europe/Paris";

const view = (over: Partial<RaidView> = {}): RaidView => ({
  raid: { id: RAID, name: "Molten Core", description: "RDV à Blackrock", scheduledAt: "2026-11-12T20:00:00.000Z", url: "https://x.test/groups/g/raids/r", changedAt: "2026-10-01T10:00:00.000Z" },
  group: { id: "g", name: "Les Testeurs" },
  channelId: "123456789012345678",
  messageId: null,
  signups: [
    { displayName: "Aldric", characterName: "Tournicoti", cls: "Druid", spec: "Feral Bear", role: "Tank", status: "present", note: "", guest: false, group: null },
    { displayName: "Bob", characterName: null, cls: "Priest", spec: "Holy Heal", role: "Heal", status: "late", note: "", guest: true, group: null },
    { displayName: "Zed_*", characterName: null, cls: "", spec: "", role: null, status: "absent", note: "", guest: true, group: null },
    { displayName: "Ann", characterName: "Annie", cls: "Mage", spec: "Frost", role: "DPS", status: "tentative", note: "", guest: false, group: null },
  ],
  roster: null,
  ...over,
});

describe("identifiants de boutons", () => {
  it("aller-retour et refus des identifiants forgés", () => {
    for (const a of [{ a: "st", raidId: RAID, status: "present" }, { a: "off", raidId: RAID }, { a: "pick", raidId: RAID, status: "bench" }] as const) {
      expect(decodeId(encodeId(a))).toEqual(a);
    }
    expect(decodeId(`fr|st|${RAID}|admin`)).toBeNull();
    expect(decodeId(`fr|st|pas-un-uuid|present`)).toBeNull();
    expect(decodeId(`fr|zz|${RAID}|present`)).toBeNull();
    expect(decodeId(`fr|st|${RAID}|present|x`)).toBeNull();
    expect(decodeId(`autre|st|${RAID}|present`)).toBeNull();
    expect(encodeId({ a: "gspec", raidId: RAID, status: "tentative" }).length).toBeLessThanOrEqual(100);
    expect(splitValue(`${CHAR}:Feral Bear`)).toEqual([CHAR, "Feral Bear"]);
    expect(splitValue("sansdeuxpoints")).toBeNull();
  });
});

describe("dates de /raid", () => {
  const now = new Date("2026-09-29T12:00:00Z");
  it("lit l'heure de Paris, heure d'été comme d'hiver", () => {
    expect(parseRaidDate("12/11/2026 21:00", now, TZ)).toEqual({ ok: true, date: new Date("2026-11-12T20:00:00Z") });
    expect(parseRaidDate("02/10 21h", now, TZ)).toEqual({ ok: true, date: new Date("2026-10-02T19:00:00Z") });
    expect(parseRaidDate("2026-10-02 20:45", now, TZ)).toEqual({ ok: true, date: new Date("2026-10-02T18:45:00Z") });
    expect(parseRaidDate("5/11/26 20h30", now, TZ)).toEqual({ ok: true, date: new Date("2026-11-05T19:30:00Z") });
  });
  it("sans année, prend la prochaine occurrence", () => {
    const r = parseRaidDate("15/01 21:00", now, TZ);
    expect(r.ok && r.date.toISOString()).toBe("2027-01-15T20:00:00.000Z");
  });
  it("refuse les dates impossibles, passées ou trop lointaines", () => {
    expect(parseRaidDate("31/02/2027 21:00", now, TZ).ok).toBe(false);
    expect(parseRaidDate("demain soir", now, TZ).ok).toBe(false);
    expect(parseRaidDate("01/09/2026 21:00", now, TZ).ok).toBe(false);
    expect(parseRaidDate("01/09/2030 21:00", now, TZ).ok).toBe(false);
    expect(parseRaidDate("12/11/2026 25:00", now, TZ).ok).toBe(false);
  });
  it("changement d'heure", () => {
    expect(zonedTime(2026, 10, 25, 1, 30, TZ)?.toISOString()).toBe("2026-10-24T23:30:00.000Z");
    expect(zonedTime(2026, 10, 25, 4, 0, TZ)?.toISOString()).toBe("2026-10-25T03:00:00.000Z");
  });
});

describe("annonce (piste B, façon Raid-Helper)", () => {
  type S = RaidView["signups"][number];
  const su = (characterName: string, cls: string, spec: string, role: S["role"], status: S["status"] = "present"): S =>
    ({ displayName: characterName, characterName, cls, spec, role, status, note: "", guest: false, group: null });
  /** Inscrits dans l'ordre d'arrivée (comme l'API) : le rang de chacun est sa position. */
  const viewB = (over: Partial<RaidView> = {}): RaidView => view({
    raid: { ...view().raid, name: "Hyjal Summit", description: "", scheduledAt: "2026-12-10T20:00:00.000Z", size: 20, leader: "Tournicoti", lootMode: "softres" },
    signups: [
      su("Brakka", "Warrior", "Protection", "Tank"), su("Odran", "Druid", "Feral Bear", "Tank"), su("Kaelis", "Mage", "Frost", "DPS"),
      su("Tournicoti", "Druid", "Restoration", "Heal"), su("Lysia", "Priest", "Holy Heal", "Heal"), su("Durgan", "Warrior", "Fury", "DPS"),
      su("Kaelith", "Mage", "Fire", "DPS", "tentative"), su("Vorn", "Rogue", "Combat", "DPS", "tentative"), su("Sarn", "Hunter", "Marksmanship", "DPS", "bench"),
      su("A1", "Mage", "Frost", "DPS", "absent"), su("A2", "Mage", "Frost", "DPS", "absent"), su("A3", "Mage", "Frost", "DPS", "absent"),
      su("Thrak", "Warrior", "Arms", "DPS", "late"),
    ],
    ...over,
  });
  const labels = (p: { components: { components: unknown[] }[] }) => p.components.flatMap(r => r.components).map(c => ("label" in (c as object) ? (c as { label: string }).label : ""));

  it("en-tête, bandeau, compte par rôle, une colonne par classe numérotée, pied en petit", () => {
    const e = renderAnnouncement(viewB()).embeds[0]!;
    expect(e.title).toBe("Hyjal Summit");
    expect(e.url).toBe("https://x.test/groups/g/raids/r");
    // Version aérée (choix de Flo, 11/12) : une ligne vide entre les trois blocs, un cadratin entre les infos
    expect(e.description).toBe([
      "Les Testeurs · Soft reserve",
      "👑 **Tournicoti**\u2003📅 **<t:1796932800:D>**\u2003🕘 **<t:1796932800:t>**\u2003⏳ <t:1796932800:R>",
      "👥 **7 / 20**\u2003🛡️ **2**\u2003✚ **2**\u2003⚔️ **3**",
    ].join("\n\n"));
    expect(e.fields!.slice(0, -1).every(f => f.inline)).toBe(true);
    expect(e.fields!.map(f => f.name)).toEqual(["Guerriers (3)", "Prêtres (1)", "Mages (1)", "Druides (2)", "\u200b"]);
    // Absents : les noms au survol, un clic ouvre les inscriptions
    expect(e.fields!.at(-1)).toEqual({ name: "\u200b", value: '❌ [Absents (3)](https://x.test/groups/g/raids/r/inscriptions "A1, A2, A3")', inline: false });
    // Une ligne vide sous chaque colonne : de l'air entre les rangées de classes
    expect(e.fields![0]!.value).toBe("`1` **Brakka** · Protection\n`6` **Durgan** · Fury\n`13` **Thrak** · Arms ⏰\n\u200b");
    expect(e.footer!.text).toBe("🤔 Peut-être (2) Kaelith, Vorn · 🪑 Banc (1) Sarn");
    expect(e.timestamp).toBeUndefined();
  });

  it("absents : un nom avec des guillemets ne casse pas le lien, une longue liste est coupée", () => {
    const last = (signups: ReturnType<typeof su>[]) => renderAnnouncement(viewB({ signups })).embeds[0]!.fields!.at(-1)!.value;
    expect(last([su('Le "Boss"\\', "Mage", "Frost", "DPS", "absent")])).toContain(`"Le 'Boss'")`);
    const long = last(Array.from({ length: 80 }, (_, i) => su(`Absent numéro ${i} au nom long`, "Mage", "Frost", "DPS", "absent")));
    expect(long.length).toBeLessThanOrEqual(1024);
    expect(long).toMatch(/^❌ \[Absents \(80\)\]\(.* "Absent numéro 0 .* … et \d+ autres"\)$/);
  });

  it("avec les émojis : icône de classe en tête de colonne, icône de spé devant le nom", () => {
    const emoji = makeLookup(new Map([["fr_warrior", "7"], ["fr_druid_feral_bear", "1"], ["fr_druid", "2"]]));
    const f = renderAnnouncement(viewB(), emoji).embeds[0]!.fields!;
    expect(f[0]!.name).toBe("<:fr_warrior:7> Guerriers (3)");
    expect(f.find(x => x.name.includes("Druides"))!.value.split("\n")[0]).toBe("`2` <:fr_druid_feral_bear:1> **Odran**");
  });

  it("sans date : seulement l'organisateur ; sans réponse : pas de pied ; colonne trop longue : « … et N autres »", () => {
    const e = renderAnnouncement(viewB({ raid: { ...viewB().raid, scheduledAt: null, leader: null }, signups: [] })).embeds[0]!;
    expect(e.description).not.toContain("📅");
    expect(e.description).not.toContain("👑");
    expect(e.footer).toBeUndefined();
    const many = Array.from({ length: 60 }, (_, i) => su(`Mage numéro ${i} au nom très long pour remplir`, "Mage", "Frost", "DPS"));
    const col = renderAnnouncement(viewB({ signups: many })).embeds[0]!.fields![0]!;
    expect(col.value.length).toBeLessThanOrEqual(1024);
    expect(col.value).toMatch(/… et \d+ autres\n\u200b$/);
  });

  it("5 boutons sur une rangée, « Autre… » ouvre le reste (visible du seul cliqueur)", () => {
    const p = renderAnnouncement(viewB());
    expect(p.components).toHaveLength(1);
    expect(labels(p)).toEqual(["✅ Je viens", "🤔 Peut-être", "Absent", "Autre…", "Voir le raid"]);
    const ids = p.components.flatMap(r => r.components).map(c => ("custom_id" in c ? c.custom_id : "url" in c ? c.url : ""));
    expect(ids).toEqual([`fr|st|${RAID}|present`, `fr|st|${RAID}|tentative`, `fr|st|${RAID}|absent`, `fr|more|${RAID}`, "https://x.test/groups/g/raids/r"]);
    expect(decodeId(encodeId({ a: "more", raidId: RAID }))).toEqual({ a: "more", raidId: RAID });
    expect(labels(renderMore(viewB()))).toEqual(["⏰ En retard", "🔁 Reroll", "🪑 Banc", "Me désinscrire"]);
    expect(p.allowedMentions).toEqual({ parse: [] });
  });

  it("neutralise mentions et mise en forme, et tronque les longues listes", () => {
    expect(escapeMd("@everyone")).toBe("@​everyone");
    const lines = Array.from({ length: 200 }, (_, i) => `**Joueur numéro ${i}** · Frost`);
    const out = fitLines(lines);
    expect(out.length).toBeLessThanOrEqual(1024);
    expect(out).toMatch(/… et \d+ autres$/);
  });
});

describe("parcours d'inscription", () => {
  const specs = [{ name: "Balance", role: "DPS" }, { name: "Feral Cat", role: "DPS" }, { name: "Feral Bear", role: "Tank" }, { name: "Restoration", role: "Heal" }] as const;
  const member = (current: Choices["current"], n = 1): Choices => ({
    mode: "member", linked: true, current,
    characters: Array.from({ length: n }, (_, k) => ({ id: k ? `${CHAR.slice(0, -1)}${k}` : CHAR, name: `Perso${k}`, cls: "Druid", spec1: "Feral Cat", spec2: "Feral Bear", specs: [...specs] })),
  });

  it("déjà inscrit avec un perso : un clic change juste le statut", () => {
    const s = onStatus(RAID, "late", member({ status: "present", characterId: CHAR, cls: "Druid", spec: "Feral Bear" }));
    expect(s).toEqual({ kind: "signup", body: { status: "late", characterId: CHAR, spec: "Feral Bear" }, label: "Perso0 (Feral Bear)" });
  });
  it("première inscription : menu unique perso + spé, ou en deux temps s'il y a trop de choix", () => {
    const s = onStatus(RAID, "present", member(null));
    expect(s.kind).toBe("reply");
    const opts = s.kind === "reply" ? (s.components[0]!.components[0] as { options: { value: string }[] }).options : [];
    expect(opts.map(o => o.value)).toContain(`${CHAR}:Feral Bear`);
    const many = onStatus(RAID, "present", member(null, 7));
    expect(many.kind === "reply" && (many.components[0]!.components[0] as { custom_id: string }).custom_id).toBe(`fr|char|${RAID}|present`);
    const spec = onCharPicked(RAID, "present", member(null, 7), CHAR);
    expect(spec.kind === "reply" && (spec.components[0]!.components[0] as { custom_id: string }).custom_id).toBe(`fr|pick|${RAID}|present`);
  });
  it("absent sans perso, et « changer de perso » force le menu", () => {
    expect(onStatus(RAID, "absent", member(null))).toMatchObject({ kind: "signup", body: { status: "absent", characterId: null } });
    expect(onStatus(RAID, "present", member({ status: "present", characterId: CHAR, cls: "Druid", spec: "Feral Bear" }), true).kind).toBe("reply");
  });
  it("aucun perso sur le site", () => {
    const s = onStatus(RAID, "present", { mode: "member", linked: true, current: null, characters: [] });
    expect(s.kind === "reply" && s.content).toContain("Mes persos");
  });
  it("inscription libre : classe puis spé, puis simple changement de statut", () => {
    const s = onStatus(RAID, "present", { mode: "guest", linked: false, current: null });
    expect(s.kind === "reply" && s.content).toContain("sans compte");
    const sp = onClassPicked(RAID, "present", "Priest");
    const opts = sp.kind === "reply" ? (sp.components[0]!.components[0] as { options: { value: string }[] }).options : [];
    expect(opts[0]?.value).toBe("Priest:Discipline Heal");
    expect(onStatus(RAID, "bench", { mode: "guest", linked: true, current: { status: "present", characterId: null, cls: "Priest", spec: "Shadow" } }))
      .toEqual({ kind: "signup", body: { status: "bench", cls: "Priest", spec: "Shadow" }, label: "Shadow Priest" });
    expect(onClassPicked(RAID, "present", "Chevalier de la mort").kind).toBe("reply");
  });
  it("aucune option présélectionnée : la spé ou le perso actuel reste choisissable", () => {
    const cur = { status: "present" as const, characterId: CHAR, cls: "Druid", spec: "Feral Bear" };
    const steps = [
      onStatus(RAID, "present", member(cur), true), onStatus(RAID, "present", member(cur, 7), true),
      onCharPicked(RAID, "present", member(cur, 7), CHAR),
      onStatus(RAID, "present", { mode: "guest", linked: false, current: cur }, true),
    ];
    for (const s of steps) {
      const opts = s.kind === "reply" ? (s.components[0]!.components[0] as { options: { default?: boolean; description?: string; value: string }[] }).options : [];
      expect(opts.length).toBeGreaterThan(0);
      expect(opts.some(o => o.default)).toBe(false);
    }
    const spec = onCharPicked(RAID, "present", member(cur, 7), CHAR);
    const opts = spec.kind === "reply" ? (spec.components[0]!.components[0] as { options: { description?: string; value: string }[] }).options : [];
    expect(opts.find(o => o.value === `${CHAR}:Feral Bear`)?.description).toBe("Tank · off-spec · actuelle");
    expect(opts.find(o => o.value === `${CHAR}:Feral Cat`)?.description).toBe("DPS · spé principale");
  });
  it("confirmation", () => {
    const c = confirmation(RAID, "present", "Perso0 (Feral Bear)", "https://x.test");
    expect(c.content).toBe("✅ C'est noté : **Présent** avec Perso0 (Feral Bear).");
    expect(confirmation(RAID, "absent", "", "https://x.test").components[0]!.components).toHaveLength(1);
  });
  it("confirmation sans lien vers le site", () => {
    const c = confirmation(RAID, "present", "Gorrak (Protection)", null).components[0]!.components;
    expect(c).toHaveLength(1);
    expect((c[0] as { label: string }).label).toBe("Changer de perso / spé");
  });
  // Dernier choix retenu (21/12/2026) : `last` vient de la route choices (raid du même nom, sinon guilde)
  it("nouveau raid : un clic reprend le dernier choix", () => {
    const c: Choices = { ...member(null), last: { characterId: CHAR, cls: "Druid", spec: "Feral Bear" } };
    expect(onStatus(RAID, "present", c)).toEqual({ kind: "signup", again: true, body: { status: "present", characterId: CHAR, spec: "Feral Bear" }, label: "Perso0 (Feral Bear)" });
    expect(onStatus(RAID, "alt", c)).toMatchObject({ kind: "signup", again: true, body: { status: "alt", characterId: CHAR } });
    // « Changer de perso / spé » ouvre toujours le menu
    expect(onStatus(RAID, "present", c, true).kind).toBe("reply");
  });
  it("« Absent » n'utilise jamais le dernier choix", () => {
    const c: Choices = { ...member(null), last: { characterId: CHAR, cls: "Druid", spec: "Feral Bear" } };
    expect(onStatus(RAID, "absent", c)).toEqual({ kind: "signup", body: { status: "absent", characterId: null }, label: "" });
  });
  it("dernier choix absent, nul ou d'un perso qui n'est plus proposé : le menu", () => {
    expect(onStatus(RAID, "present", { ...member(null), last: null }).kind).toBe("reply");
    expect(onStatus(RAID, "present", { ...member(null), last: { characterId: "inconnu", cls: "Druid", spec: "Feral Bear" } }).kind).toBe("reply");
  });
  it("dernier choix sans spé : inscrit avec le perso, la spé laissée au site", () => {
    const s = onStatus(RAID, "bench", { ...member(null), last: { characterId: CHAR, cls: "Druid", spec: "" } });
    expect(s).toEqual({ kind: "signup", again: true, body: { status: "bench", characterId: CHAR, spec: undefined }, label: "Perso0" });
  });
  it("le choix déjà fait pour ce raid passe avant le dernier choix", () => {
    const cur = { status: "present" as const, characterId: CHAR, cls: "Druid", spec: "Feral Cat" };
    const s = onStatus(RAID, "late", { ...member(cur, 2), last: { characterId: `${CHAR.slice(0, -1)}1`, cls: "Druid", spec: "Balance" } });
    expect(s).toEqual({ kind: "signup", body: { status: "late", characterId: CHAR, spec: "Feral Cat" }, label: "Perso0 (Feral Cat)" });
  });
  it("sans compte : un clic reprend la classe et la spé", () => {
    const g: Choices = { mode: "guest", linked: false, current: null, last: { characterId: null, cls: "Priest", spec: "Shadow" } };
    expect(onStatus(RAID, "late", g)).toEqual({ kind: "signup", again: true, body: { status: "late", cls: "Priest", spec: "Shadow" }, label: "Shadow Priest" });
    expect(onStatus(RAID, "absent", g)).toEqual({ kind: "signup", body: { status: "absent" }, label: "" });
    expect(onStatus(RAID, "late", g, true).kind).toBe("reply");
  });
  it("confirmation « comme la dernière fois »", () => {
    expect(confirmation(RAID, "present", "Perso0 (Feral Bear)", "https://x.test", "fr", true).content)
      .toBe("✅ C'est noté : **Présent** avec Perso0 (Feral Bear), comme la dernière fois.");
    expect(confirmation(RAID, "present", "Perso0 (Feral Bear)", "https://x.test", "en", true).content)
      .toBe("✅ Got it: **Present** with Perso0 (Feral Bear), like last time.");
    // Le bouton « Changer de perso / spé » reste
    expect(confirmation(RAID, "present", "Perso0 (Feral Bear)", "https://x.test", "fr", true).components[0]!.components).toHaveLength(2);
  });
});

describe("synchronisation", () => {
  const setup = () => {
    const api = { outbox: vi.fn(), published: vi.fn(async () => ({ ok: true as const })), deletionDone: vi.fn(async () => ({ ok: true as const })) };
    const pub = { upsert: vi.fn(async (_v: RaidView, m: string | null) => ({ channelId: "123456789012345678", messageId: m ?? "999999999999999999" })), remove: vi.fn(async () => {}) };
    const log = { info: vi.fn(), warn: vi.fn() };
    let t = 0;
    const sync = createSync(api, pub, log, () => t);
    return { api, pub, sync, advance: (ms: number) => { t += ms; } };
  };

  it("publie, confirme la version, et ne double pas un message pas encore enregistré", async () => {
    const { api, pub, sync } = setup();
    await Promise.all([sync.publish(view()), sync.publish(view())]);
    expect(pub.upsert).toHaveBeenNthCalledWith(1, expect.anything(), null);
    expect(pub.upsert).toHaveBeenNthCalledWith(2, expect.anything(), "999999999999999999");
    expect(api.published).toHaveBeenCalledWith(RAID, { channelId: "123456789012345678", messageId: "999999999999999999", changedAt: "2026-10-01T10:00:00.000Z" });
  });

  it("supprime les messages en file et réessaie plus tard en cas d'échec", async () => {
    const { api, pub, sync, advance } = setup();
    api.outbox.mockResolvedValue({ raids: [view()], deletions: [{ id: 7, channelId: "1", messageId: "2" }] });
    pub.upsert.mockRejectedValueOnce(new Error("Missing Access"));
    await sync.tick();
    expect(pub.remove).toHaveBeenCalledWith("1", "2");
    expect(api.deletionDone).toHaveBeenCalledWith(7);
    expect(api.published).not.toHaveBeenCalled();
    await sync.tick(); // encore en attente
    expect(pub.upsert).toHaveBeenCalledTimes(1);
    advance(16e3);
    await sync.tick();
    expect(pub.upsert).toHaveBeenCalledTimes(2);
    expect(api.published).toHaveBeenCalledTimes(1);
  });
});

describe("client de l'API interne", () => {
  it("envoie le secret et relaie les messages d'erreur du site", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ error: "Réservé aux officiers de la guilde." }), { status: 403 }));
    const api = new InternalApi("http://api:3001", "s".repeat(40), f as unknown as typeof fetch);
    await expect(api.view(RAID)).rejects.toEqual(new ApiError(403, "Réservé aux officiers de la guilde."));
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`http://api:3001/internal/discord/raids/${RAID}/view`);
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${"s".repeat(40)}`);
    const down = new InternalApi("http://api:3001", "x", (async () => { throw new TypeError("fetch failed"); }) as typeof fetch);
    await expect(down.outbox()).rejects.toMatchObject({ status: 503 });
  });
});

describe("compo publiée, rappels et émojis", () => {
  const emoji = makeLookup(new Map([["fr_druid", "11"], ["fr_druid_2", "22"], ["fr_mage", "33"], ["fr_druid_feral_cat", "44"]]));

  it("émoji de la spé, sinon de la classe", () => {
    expect(emojiName("Druid", 1)).toBe("fr_druid_2");
    expect(emoji("Druid", "Feral Bear")).toBe("<:fr_druid_2:22>"); // repli sur l'ancien émoji d'arbre
    expect(emoji("Druid", "Feral Cat")).toBe("<:fr_druid_feral_cat:44>");
    expect(specEmojiName("Shaman", "Enhancement Tank")).toBe("fr_shaman_enhancement_tank");
    expect(emoji("Druid", "Balance")).toBe("<:fr_druid:11>");
    expect(emoji("Mage", "Frost")).toBe("<:fr_mage:33>");
    expect(emoji("Priest", "Shadow")).toBe("");
  });

  it("l'annonce montre les groupes de la compo validée et les inscrits non placés", () => {
    const base = view();
    const v = view({
      signups: base.signups.map(s => (s.characterName === "Tournicoti" ? { ...s, group: 2 } : s)),
      roster: { groups: [{ group: 2, members: [{ name: "Tournicoti", cls: "Druid", spec: "Feral Bear", role: "Tank" }] }] },
    });
    const f = renderAnnouncement(v, emoji).embeds[0]!.fields!;
    expect(f[0]).toMatchObject({ name: "✅ Compo validée — 1/40", value: "🛡️ 1 Tank · ✚ 0 Heal · ⚔️ 0 DPS" });
    expect(f[1]).toEqual({ name: "Groupe 2", value: "<:fr_druid_2:22> **Tournicoti**\n\u200b", inline: true });
    expect(f[2]).toMatchObject({ name: "Inscrits non placés — 1", value: "**Bob** · Holy Heal ⏰" });
    expect(f.some(x => x.name.startsWith("🛡️ Tank"))).toBe(false);
  });

  it("raid « 2 × 10 » : une compo après l'autre, groupes aux numéros du jeu ; le rappel dit laquelle", () => {
    const m = (name: string, role: "Tank" | "Heal") => ({ name, cls: "Druid", spec: role === "Tank" ? "Feral Bear" : "Restoration", role });
    const two = { ...view().raid, size: 10, comps: 2 };
    const v = view({ raid: two, signups: [], roster: { groups: [{ group: 1, members: [m("Elka", "Tank")] }, { group: 3, members: [m("Dare", "Tank")] }, { group: 4, members: [m("Look", "Heal")] }] } });
    const e = renderAnnouncement(v).embeds[0]!;
    expect(e.description).toContain("👥 **0 / 2 × 10**");
    expect(e.fields!.map(f => f.name)).toEqual(["✅ Compo 1 — 1/10", "Groupe 1", "✅ Compo 2 — 2/10", "Groupe 1", "Groupe 2"]);
    expect(e.fields![2]!.value).toBe("🛡️ 1 Tank · ✚ 1 Heal · ⚔️ 0 DPS");
    const r = renderReminder(v, { discordUserId: "1", status: "present", name: "Look", cls: "Druid", spec: "Restoration", guest: false, group: 4 });
    expect(r.embeds[0]!.description).toContain("Tu es dans la **compo 2**, groupe 2.");
  });

  it("rappel en message privé", () => {
    const r = renderReminder(view({ roster: { groups: [] } }), { discordUserId: "1", status: "present", name: "Tournicoti", cls: "Druid", spec: "Feral Bear", guest: false, group: 3 }, emoji);
    const d = r.embeds[0]!.description!;
    expect(r.embeds[0]!.title).toBe("Rappel : Molten Core");
    expect(d).toContain("Tu es inscrit : **Présent** avec <:fr_druid_2:22> **Tournicoti** (Feral Bear).");
    expect(d).toContain("groupe 3");
    expect(r.components.flatMap(c => c.components)).toHaveLength(5);
    const g = renderReminder(view(), { discordUserId: "2", status: "late", name: "Bob", cls: "Priest", spec: "Shadow", guest: true, group: null });
    expect(g.embeds[0]!.footer!.text).toContain("Me désinscrire");
  });

  it("icônes de rôle du jeu en émojis, sinon les émojis habituels", async () => {
    const withRoles = makeLookup(new Map([["fr_druid_2", "22"], ["fr_role_tank", "61"], ["fr_role_heal", "62"], ["fr_role_dps", "63"]]));
    expect(withRoles.role?.("Tank")).toBe("<:fr_role_tank:61>");
    expect(emoji.role?.("Tank")).toBe("");
    expect(renderAnnouncement(view(), withRoles).embeds[0]!.description).toContain("<:fr_role_tank:61> **1**\u2003<:fr_role_heal:62> **1**\u2003<:fr_role_dps:63> **0**");
    const v = view({ roster: { groups: [{ group: 1, members: [{ name: "Tournicoti", cls: "Druid", spec: "Feral Bear", role: "Tank" }] }] } });
    expect(renderAnnouncement(v, withRoles).embeds[0]!.fields![0]!.value).toBe("<:fr_role_tank:61> 1 · <:fr_role_heal:62> 0 · <:fr_role_dps:63> 0");
    const dir = await mkdtemp(path.join(tmpdir(), "roles-"));
    await mkdir(path.join(dir, "roles"));
    for (const f of ["dps.png", "heal.png", "tank.png", "autre.png"]) await writeFile(path.join(dir, "roles", f), "png");
    expect((await iconFiles(dir)).map(x => x.name)).toEqual(["fr_role_dps", "fr_role_heal", "fr_role_tank"]);
  });

  it("envoie à Discord les icônes manquantes, une seule fois", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "icons-"));
    await mkdir(path.join(dir, "class")); await mkdir(path.join(dir, "tree")); await mkdir(path.join(dir, "spec"));
    await writeFile(path.join(dir, "spec", "druid-feral-bear.png"), "png");
    await writeFile(path.join(dir, "spec", "druid-inconnue.png"), "png");
    await writeFile(path.join(dir, "class", "warlock.png"), "png");
    await writeFile(path.join(dir, "tree", "warlock-1.png"), "png");
    await writeFile(path.join(dir, "tree", "inconnu-1.png"), "png");
    await writeFile(path.join(dir, "class", "druid.png"), Buffer.alloc(300 * 1024));
    expect((await iconFiles(dir)).map(f => f.name)).toEqual(["fr_druid", "fr_warlock", "fr_druid_feral_bear", "fr_warlock_1"]);
    const created: string[] = [];
    const api = { list: vi.fn(async () => [{ id: "9", name: "fr_warlock" }, { id: "8", name: "autre" }]), create: vi.fn(async (name: string) => { created.push(name); return { id: "10", name }; }) };
    const log = vi.fn();
    const ids = await syncEmojis(dir, api, log);
    expect(created).toEqual(["fr_druid_feral_bear", "fr_warlock_1"]); // warlock déjà là, druid trop lourd
    expect([...ids]).toEqual([["fr_warlock", "9"], ["fr_druid_feral_bear", "10"], ["fr_warlock_1", "10"]]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("trop lourde"));
    expect(await iconFiles(path.join(dir, "absent"))).toEqual([]);
  });

  it("remplace un émoji dont l'icône a changé depuis son envoi", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "icons-"));
    await mkdir(path.join(dir, "class"));
    await writeFile(path.join(dir, "class", "mage.png"), "nouvelle");
    await writeFile(path.join(dir, "class", "rogue.png"), "même");
    // mage : émoji envoyé en 2020, avant l'icône ; rogue : émoji envoyé après l'icône
    const at = (ms: number) => String((BigInt(ms) - 1420070400000n) << 22n);
    const oldId = at(Date.UTC(2020, 0, 1)), freshId = at(Date.now() + 3600e3);
    expect(snowflakeTime(oldId)).toBe(Date.UTC(2020, 0, 1));
    const removed: string[] = [];
    const api = {
      list: async () => [{ id: oldId, name: "fr_mage" }, { id: freshId, name: "fr_rogue" }],
      create: vi.fn(async (name: string) => ({ id: "77", name })),
      remove: async (id: string) => { removed.push(id); },
    };
    const log = vi.fn();
    const ids = await syncEmojis(dir, api, log);
    expect(removed).toEqual([oldId]);
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(ids.get("fr_mage")).toBe("77");
    expect(ids.get("fr_rogue")).toBe(freshId);
    expect(log).toHaveBeenCalledWith("1 émoji(s) remplacé(s) par une icône plus récente.");
  });
});
