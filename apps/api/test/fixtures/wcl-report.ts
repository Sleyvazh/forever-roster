/** Réponse d'exemple, de la forme de l'API v2 (temps des combats relatifs au début du rapport). */
export function sampleReport(startTime = 1_790_000_000_000) {
  return {
    title: "MC jeudi", startTime, endTime: startTime + 10_800_000, zone: { name: "Molten Core" },
    fights: [
      { id: 1, encounterID: 663, name: "Lucifron", kill: false, startTime: 100_000, endTime: 160_000, friendlyPlayers: [1, 2, 3] },
      { id: 2, encounterID: 663, name: "Lucifron", kill: true, startTime: 300_000, endTime: 400_000, friendlyPlayers: [1, 2, 3] },
    ],
    masterData: { actors: [
      { id: 1, name: "Gorrak", subType: "Warrior", type: "Player" },
      { id: 2, name: "Brindille", subType: "Druid", type: "Player" },
      { id: 3, name: "Thalwen", subType: "Rogue", type: "Player" },
    ] },
    playerDetails: { data: { playerDetails: { tanks: [{ id: 1, name: "Gorrak" }], healers: [{ id: 2, name: "Brindille" }], dps: [{ id: 3, name: "Thalwen" }] } } },
    damageDone: { data: { entries: [{ id: 1, total: 90_000 }, { id: 3, total: 160_000 }], totalTime: 160_000 } },
    healing: { data: { entries: [{ id: 2, total: 50_000 }] } },
    damageTaken: { data: { entries: [{ id: 1, total: 80_000 }] } },
    interrupts: { data: [{ type: "interrupt", sourceID: 3, fight: 1 }], nextPageTimestamp: null },
    dispels: { data: [{ type: "dispel", sourceID: 2, isBuff: false, fight: 2 }, { type: "dispel", sourceID: 3, isBuff: true, fight: 2 }], nextPageTimestamp: null },
    deaths: { data: [{ type: "death", targetID: 3, fight: 1 }], nextPageTimestamp: null },
  };
}

