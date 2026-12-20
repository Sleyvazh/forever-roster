import { instanceMapId } from "./instances";
import { JOURNAL_SHEETS, type MapSheet, type MapTile } from "./journal-maps";
import { bossKey, RAID_INSTANCES } from "./prep";
import { RAID_LOOT, RAID_TOKENS } from "./raid-loot";

/**
 * Journal de raid : catalogue des boss des trois raids suivis (Barrow Deeps, Hyjal Summit, Onyxia), format des
 * tactiques et fichier Lua généré pour l'addon (`addon/ForeverRoster/JournalData.lua`). L'API et le site lisent ce
 * module ; l'addon lit le fichier généré.
 */

/** Les trois raids du Journal (clés de RAID_INSTANCES). */
export const JOURNAL_RAIDS = ["bd", "hyjal", "ony"] as const;
export type JournalRaid = (typeof JOURNAL_RAIDS)[number];
const isJournalRaid = (k: string): k is JournalRaid => (JOURNAL_RAIDS as readonly string[]).includes(k);

export const TACTIC_ROLES = ["tank", "heal", "melee", "ranged"] as const;
export const TACTIC_BLOCKS = [...TACTIC_ROLES, "spells"] as const;
export type TacticRole = (typeof TACTIC_ROLES)[number];
export type TacticBlock = (typeof TACTIC_BLOCKS)[number];

/** Plafonds d'une tactique : 4 phases de 40 caractères, 5 points de 160 caractères par rôle, 8 sorts. */
export const TACTIC_LIMITS = { phases: 4, phase: 40, points: 5, point: 160, spells: 8 } as const;

/** Tactique en clair d'un boss : phases, un bloc de points par rôle, sorts (« Nom : effet » sur une ligne). */
export interface Tactic { phases: string[]; tank: string[]; heal: string[]; melee: string[]; ranged: string[]; spells: string[] }

/** Tactique de base, en deux langues, avec sa référence et la date du relevé. `unsure` : pas encore vérifiée en jeu. */
export interface BaseTactic { fr: Tactic; en: Tactic; ref: string; at: string; unsure?: boolean }

/** Clé d'un boss dans le Journal : « ony:onyxia ». */
export function journalBossKey(raidKey: string, bossName: string): string {
  return `${raidKey}:${bossKey(bossName)}`;
}

/**
 * Noms que le jeu donne à un boss quand ils diffèrent du catalogue (clé du Journal → noms). Vide tant que le relevé
 * des noms en jeu n'est pas fait.
 */
export const BOSS_ALIASES: Record<string, string[]> = {};

/** Clé du Journal d'un boss à partir du nom donné par le jeu (nom du catalogue ou alias) ; null si inconnu. */
export function matchJournalBoss(raidKey: string, gameName: string, aliases: Record<string, string[]> = BOSS_ALIASES): string | null {
  const inst = isJournalRaid(raidKey) ? RAID_INSTANCES.find(i => i.key === raidKey) : undefined;
  const k = bossKey(gameName);
  if (!inst || !k) return null;
  for (const boss of inst.bosses) {
    const key = journalBossKey(raidKey, boss.name);
    if (bossKey(boss.name) === k || (aliases[key] ?? []).some(a => bossKey(a) === k)) return key;
  }
  return null;
}

export interface JournalBoss { key: string; name: string; encounterId: number | null; npcIds: number[]; aliases: string[]; loot: number[] }

/** Boss d'un raid du Journal, dans l'ordre de RAID_INSTANCES ; butin : objets de RAID_LOOT puis jetons de RAID_TOKENS. */
export function journalBosses(raidKey: string): JournalBoss[] {
  const inst = isJournalRaid(raidKey) ? RAID_INSTANCES.find(i => i.key === raidKey) : undefined;
  if (!inst) return [];
  return inst.bosses.map(boss => {
    const key = journalBossKey(raidKey, boss.name);
    const items = RAID_LOOT.filter(e => e.instance === inst.name && bossKey(e.boss) === bossKey(boss.name)).flatMap(e => e.items);
    const tokens = Object.entries(RAID_TOKENS)
      .filter(([, t]) => t.instance === inst.name && t.boss !== undefined && bossKey(t.boss) === bossKey(boss.name))
      .map(([id]) => Number(id)).sort((a, b) => a - b);
    return { key, name: boss.name, encounterId: boss.encounterId, npcIds: [...boss.npcIds], aliases: [...(BOSS_ALIASES[key] ?? [])], loot: [...items, ...tokens] };
  });
}

/**
 * Tactiques de base, par clé du Journal. Textes écrits pour Forever Roster à partir de guides publics (relevé du
 * 2026-12-19, après les baisses de difficulté des 10 et 16 décembre) ; chaque boss a sa référence principale.
 * `unsure` : une seule source, ou des sources qui se contredisent. Le premier point de chaque rôle est celui annoncé
 * au raid.
 */
export const BASE_TACTICS: Record<string, BaseTactic> = {
  /* ---------- Barrow Deeps ---------- */
  "bd:chillhowl": {
    fr: {
      phases: ["Phase unique : course contre les cumuls"],
      tank: [
        "Changez de tank vers 10 cumuls de Bitter Cold, ils ne partent jamais",
        "Tiens le boss dans un coin et sors-le des plaques de glace laissées au sol",
        "Garde tes gros défensifs pour la fin, quand les cumuls rendent Rime Slam énorme",
      ],
      heal: [
        "Garde des soins rapides prêts sur le tank actif, Rime Slam grossit avec les cumuls",
        "Soigne le raid pendant Frigid Squall, le blizzard touche tout le monde dans les 35 mètres",
        "Reste à plus de 20 mètres du boss quand Frigid Squall se termine",
      ],
      melee: [
        "Pendant Frigid Squall, cours droit à l'opposé du boss pour être à plus de 20 mètres au coup final",
        "Garde 5 mètres entre toi et les autres : rochers et stalagmites touchent autour de leur cible",
        "Sors de la zone d'impact d'un rocher avant qu'il tombe",
      ],
      ranged: [
        "Reste à plus de 20 mètres du boss pour éviter le coup final de Frigid Squall",
        "Garde 5 mètres entre toi et les autres : rochers et stalagmites touchent autour de leur cible",
        "Sors de la zone d'impact d'un rocher et des zones laissées au sol",
      ],
      spells: [
        "Bitter Cold : cumul sur le tank qui augmente les dégâts de Rime Slam, ne s'efface pas",
        "Rime Slam : gros coup sur la cible du boss",
        "Frigid Squall : attire vers le boss pendant 10 s sous un blizzard, puis frappe le sol à 20 mètres",
        "Stalagmite Upheaval : deux stalagmites sur des joueurs au hasard, dégâts à 5 mètres",
      ],
    },
    en: {
      phases: ["Single phase: race against the stacks"],
      tank: [
        "Swap tanks around 10 Bitter Cold stacks, they never fall off",
        "Hold the boss in a corner and move it out of the ice patches left on the floor",
        "Save your big defensives for late in the fight, when the stacks make Rime Slam huge",
      ],
      heal: [
        "Keep fast heals ready on the active tank, Rime Slam grows with the stacks",
        "Heal the raid through Frigid Squall, the blizzard hits everyone within 35 yards",
        "Stay more than 20 yards from the boss when Frigid Squall ends",
      ],
      melee: [
        "During Frigid Squall, run straight away from the boss to be over 20 yards out for the final smash",
        "Keep 5 yards from other players: boulders and stalagmites hit around their target",
        "Leave a boulder's landing spot before it hits",
      ],
      ranged: [
        "Stay more than 20 yards from the boss to avoid the Frigid Squall final smash",
        "Keep 5 yards from other players: boulders and stalagmites hit around their target",
        "Leave a boulder's landing spot and the zones left on the floor",
      ],
      spells: [
        "Bitter Cold: tank stack that raises Rime Slam damage, never falls off",
        "Rime Slam: heavy hit on the boss's target",
        "Frigid Squall: pulls players in for 10 s under a blizzard, then smashes the ground within 20 yards",
        "Stalagmite Upheaval: two stalagmites on random players, damage within 5 yards",
      ],
    },
    ref: "https://www.warcrafttavern.com/forever/guides/chillhowl/",
    at: "2026-12-19",
  },
  "bd:elder tangleclaw": {
    fr: {
      phases: ["Totems par deux jusqu'à 30 %", "Les quatre totems d'un coup à 30 %"],
      tank: [
        "Tiens le boss seul, il n'y a pas de changement de tank",
        "Le totem d'air accélère ses coups : garde un défensif si ses cumuls montent",
        "Second tank : ramasse les Raging Rumblers du totem de terre, ils foncent sur les soigneurs",
      ],
      heal: [
        "Garde le raid haut : Chain Lightning frappe des joueurs au hasard et rebondit à 5 mètres",
        "Prévoyez au moins deux soigneurs, une bulle d'eau peut bloquer l'un de vous",
        "Si une bulle t'enferme, signale-le pour que le raid la casse",
      ],
      melee: [
        "Tue les totems dans cet ordre : feu, air, eau, terre",
        "Casse tout de suite une bulle d'eau sur un joueur",
        "Avant 30 %, feu et air doivent être morts : à 30 % les totems vivants remontent à fond",
        "Les totems ignorent les effets sur la durée : frappe-les en direct",
      ],
      ranged: [
        "Garde 5 mètres entre toi et les autres, Chain Lightning rebondit",
        "Tue les totems dans cet ordre : feu, air, eau, terre",
        "Casse tout de suite une bulle d'eau sur un joueur",
      ],
      spells: [
        "Chain Lightning : sur des joueurs au hasard, rebondit à 5 mètres",
        "Fire Totem : novas de feu de plus en plus fortes, à tuer en premier",
        "Air Totem : cumuls de vitesse d'attaque sur le boss",
        "Water Totem : bulle qui neutralise et blesse un joueur, à casser",
        "Earth Totem : fait venir des Raging Rumblers",
        "Totemic Resurgence : à 30 %, les quatre totems d'un coup",
      ],
    },
    en: {
      phases: ["Totems in pairs until 30%", "All four totems at once at 30%"],
      tank: [
        "Hold the boss alone, there are no tank swaps",
        "The Air totem speeds up his attacks: keep a defensive ready if its stacks climb",
        "Off-tank: pick up the Earth totem's Raging Rumblers, they run at the healers",
      ],
      heal: [
        "Keep the raid topped up: Chain Lightning hits random players and bounces within 5 yards",
        "Bring at least two healers, a Water bubble can lock one of you out",
        "If a bubble traps you, call it out so the raid breaks it",
      ],
      melee: [
        "Kill the totems in this order: Fire, Air, Water, Earth",
        "Break a Water bubble on a player at once",
        "Fire and Air must be dead before 30%: at 30% living totems heal back to full",
        "Totems ignore damage over time: hit them directly",
      ],
      ranged: [
        "Keep 5 yards from other players, Chain Lightning bounces",
        "Kill the totems in this order: Fire, Air, Water, Earth",
        "Break a Water bubble on a player at once",
      ],
      spells: [
        "Chain Lightning: on random players, bounces within 5 yards",
        "Fire Totem: fire novas that keep getting stronger, kill it first",
        "Air Totem: stacking attack speed on the boss",
        "Water Totem: bubble that disables and damages a player, break it",
        "Earth Totem: summons Raging Rumblers",
        "Totemic Resurgence: at 30%, all four totems at once",
      ],
    },
    ref: "https://www.warcrafttavern.com/forever/guides/elder-tangleclaw/",
    at: "2026-12-19",
  },
  "bd:khalith the dreadspinner": {
    fr: {
      phases: ["Phase unique, deux araignées"],
      tank: [
        "Tiens Broodweaver Arrax sur place, personne ne tanke Khalith",
        "Garde un défensif pour Dreadful Pierce, un gros coup environ toutes les 15 secondes",
        "Ne reprends pas Khalith au joueur qu'elle poursuit",
      ],
      heal: [
        "Garde un soin direct prêt sur le tank d'Arrax avant chaque Dreadful Pierce",
        "Remonte le raid après Ruinous Blight, puis retire le poison",
        "Partagez-vous : un soigneur sur le tank, les autres sur les poisons",
      ],
      melee: [
        "Garde Khalith ralentie tout le combat (Hamstring, Crippling Poison, Frost Shock)",
        "Si Khalith te poursuit, arrête de frapper et cours sur un sol libre, loin des autres",
        "Libère tout de suite un joueur pris dans une toile",
        "Frappe les deux araignées avec tes attaques de zone",
      ],
      ranged: [
        "Libère tout de suite un joueur pris dans une toile",
        "Ne marche pas dans les toiles au sol",
        "Laisse un passage libre au joueur poursuivi par Khalith",
        "Si Khalith te poursuit, cours sur un sol libre, loin des autres",
      ],
      spells: [
        "Fixate : Khalith poursuit un joueur et l'emprisonne si elle l'attrape",
        "Coiled Gallows : toile sur un joueur et piège au sol, à détruire pour le libérer",
        "Dreadful Pierce : gros coup physique d'Arrax sur le tank",
        "Ruinous Blight : dégâts de nature sur le raid puis poison, à retirer",
        "Berserk : Arrax frappe beaucoup plus vite et plus fort",
      ],
    },
    en: {
      phases: ["Single phase, two spiders"],
      tank: [
        "Hold Broodweaver Arrax in place, nobody tanks Khalith",
        "Save a defensive for Dreadful Pierce, a big hit about every 15 seconds",
        "Don't take Khalith off the player it is chasing",
      ],
      heal: [
        "Keep a direct heal ready on the Arrax tank before each Dreadful Pierce",
        "Top up the raid after Ruinous Blight, then cure the poison",
        "Split up: one healer on the tank, the others on poisons",
      ],
      melee: [
        "Keep Khalith slowed the whole fight (Hamstring, Crippling Poison, Frost Shock)",
        "If Khalith chases you, stop attacking and run over clear floor, away from others",
        "Free a webbed player at once",
        "Cleave both spiders",
      ],
      ranged: [
        "Free a webbed player at once",
        "Don't step into the webs on the floor",
        "Leave a clear path for the player Khalith is chasing",
        "If Khalith chases you, run over clear floor, away from others",
      ],
      spells: [
        "Fixate: Khalith chases a player and webs them if she catches up",
        "Coiled Gallows: web on a player and a trap on the floor, destroy it to free them",
        "Dreadful Pierce: heavy physical hit from Arrax on the tank",
        "Ruinous Blight: Nature damage to the raid, then a poison to cure",
        "Berserk: Arrax attacks much faster and harder",
      ],
    },
    ref: "https://conquestcapped.com/guides/wow-forever/khalith-the-dreadspinner/",
    at: "2026-12-19",
  },
  "bd:well of sorrow": {
    fr: {
      phases: ["Phase unique"],
      tank: [
        "Hydraulic Press frappe fort en givre : résistance au givre et potions",
        "Un seul tank suffit, il n'y a pas de changement de tank",
      ],
      heal: [
        "Soigne le raid sans arrêt, Merciless Flood touche tout le monde",
        "Si tu reçois Power Overwhelming, enchaîne tes gros soins, ils ne coûtent plus rien",
        "Reste à l'écart des autres, Power Overwhelming touche dans les 8 mètres",
      ],
      melee: [
        "Garde tes cumuls de Power Overwhelming tant que tu tiens, puis efface-les dans une flaque de Corrupted Tears",
        "Répartissez-vous tout autour du boss, pas en tas",
        "Tue les Corrupted Tears, chacun laisse une flaque qui nettoie",
      ],
      ranged: [
        "Écarte-toi des autres : Power Overwhelming touche tout le monde dans les 8 mètres",
        "Efface tes cumuls de Power Overwhelming dans une flaque de Corrupted Tears avant qu'ils te tuent",
        "Tue les Corrupted Tears dès qu'ils apparaissent",
      ],
      spells: [
        "Power Overwhelming : sur 3 joueurs, cumuls de hâte et sorts gratuits, mais dégâts croissants dans les 8 mètres",
        "Corrupted Tears : trois adds, chacun laisse une flaque qui efface les cumuls de Power Overwhelming",
        "Merciless Flood : dégâts de givre sur tout le raid",
        "Hydraulic Press : gros dégâts de givre sur le tank",
      ],
    },
    en: {
      phases: ["Single phase"],
      tank: [
        "Hydraulic Press hits hard with Frost: use Frost resistance and potions",
        "One tank is enough, there are no tank swaps",
      ],
      heal: [
        "Heal the raid nonstop, Merciless Flood hits everyone",
        "If you get Power Overwhelming, chain your big heals, they cost nothing",
        "Stay away from others, Power Overwhelming hits within 8 yards",
      ],
      melee: [
        "Keep your Power Overwhelming stacks while you can, then clear them in a Corrupted Tears puddle",
        "Spread all around the boss, not in a pile",
        "Kill the Corrupted Tears, each one leaves a cleansing puddle",
      ],
      ranged: [
        "Spread out: Power Overwhelming hits everyone within 8 yards",
        "Clear your Power Overwhelming stacks in a Corrupted Tears puddle before they kill you",
        "Kill the Corrupted Tears as soon as they appear",
      ],
      spells: [
        "Power Overwhelming: on 3 players, stacking haste and free spells, but growing damage within 8 yards",
        "Corrupted Tears: three adds, each leaves a puddle that clears Power Overwhelming stacks",
        "Merciless Flood: Frost damage to the whole raid",
        "Hydraulic Press: heavy Frost damage on the tank",
      ],
    },
    ref: "https://www.warcrafttavern.com/forever/guides/well-of-sorrow/",
    at: "2026-12-19",
  },
  "bd:amethrax": {
    fr: {
      phases: ["Cycle qui se répète jusqu'à la fin"],
      tank: [
        "Changez de tank après chaque Crystal Breaker",
        "Tank actif : place-toi dos au mur au bord de la salle, Amethrax tourné vers toi",
        "Second tank : attends derrière le boss, hors du cône, et reprends-le après chaque coup",
      ],
      heal: [
        "Remonte tout le raid avant la seconde Geode Pulse",
        "Garde le tank actif plein avant chaque Crystal Breaker",
        "Prends une potion de soin si une Geode Pulse tombe pendant un changement de tank",
      ],
      melee: [
        "Reste derrière ou sur le côté d'Amethrax, jamais devant",
        "Éloigne-toi tout de suite du grand cristal d'améthyste, puis reviens",
        "Pour sortir d'Unstable Amethyst, contourne le boss, ne passe pas devant",
      ],
      ranged: [
        "Éloigne-toi tout de suite du grand cristal d'améthyste, il brûle autour de lui",
        "Laisse le devant du boss libre",
        "Utilise tes gros sorts tôt, les cristaux remplissent la salle au fil du combat",
      ],
      spells: [
        "Crystal Breaker : cône devant lui qui projette, à encaisser par le tank",
        "Jagged Wounds : le tank touché prend plus du Crystal Breaker suivant",
        "Geode Pulse : dégâts d'arcane sur le raid puis sur la durée, deux fois de suite",
        "Amethyst Attunement : fait apparaître un grand cristal d'améthyste",
        "Unstable Amethyst : dégâts continus près du grand cristal",
      ],
    },
    en: {
      phases: ["Repeating loop until the end"],
      tank: [
        "Swap tanks after every Crystal Breaker",
        "Active tank: stand with your back to the wall at the room's edge, Amethrax facing you",
        "Off-tank: wait behind the boss, out of the cone, and take it back after each hit",
      ],
      heal: [
        "Top up the whole raid before the second Geode Pulse",
        "Keep the active tank full before each Crystal Breaker",
        "Take a healing potion if a Geode Pulse lands during a tank swap",
      ],
      melee: [
        "Stay behind or beside Amethrax, never in front",
        "Step away from the big amethyst crystal at once, then come back",
        "To leave Unstable Amethyst, go around the boss, never across its front",
      ],
      ranged: [
        "Step away from the big amethyst crystal at once, it burns around itself",
        "Keep the boss's front clear",
        "Use your big cooldowns early, crystals fill the room as the fight goes on",
      ],
      spells: [
        "Crystal Breaker: frontal cone with knockback, the tank takes it",
        "Jagged Wounds: the hit tank takes more from the next Crystal Breaker",
        "Geode Pulse: Arcane damage to the raid then over time, twice in a row",
        "Amethyst Attunement: spawns a big amethyst crystal",
        "Unstable Amethyst: constant damage near the big crystal",
      ],
    },
    ref: "https://conquestcapped.com/guides/wow-forever/amethrax/",
    at: "2026-12-19",
  },
  "bd:del lynar songwood": {
    fr: {
      phases: ["Orbes, images et téléportations"],
      tank: [
        "Arcane Orb vole vers toi : laisse les joueurs prévus la traverser avant qu'elle t'atteigne",
        "Reste quelques pas derrière les joueurs qui prennent l'orbe",
        "Quand il se téléporte contre un mur, suis le raid vers le mur opposé",
      ],
      heal: [
        "Chaque charge restante de l'orbe frappe tout le raid : soin de groupe prêt à son arrivée",
        "Soigne le porteur de Runic Tempest et ceux qui sont près de lui",
      ],
      melee: [
        "Une orbe t'a touché : ne prends pas la suivante pendant 30 s, elle te ferait 500 % de dégâts en plus",
        "Quand il se téléporte contre un mur, cours au mur opposé avec le raid",
        "Reste à plus de 8 mètres de ses images et hors des flaques de mana",
        "Avec Runic Tempest, éloigne-toi à plus de 5 mètres des autres",
      ],
      ranged: [
        "Prends l'orbe à ton tour avec ton groupe, jamais deux orbes de suite",
        "Quand il se téléporte contre un mur, cours au mur opposé avec le raid",
        "Reste à plus de 8 mètres de ses images et hors des flaques de mana",
        "Avec Runic Tempest, éloigne-toi à plus de 5 mètres des autres",
      ],
      spells: [
        "Arcane Orb : vole vers le tank, chaque joueur traversé retire une charge, le reste explose sur le raid",
        "Arcane Vulnerability : +500 % de dégâts de l'orbe pendant 30 s",
        "Runic Tempest : rune sur un joueur, dégâts dans les 5 mètres pendant 12 s",
        "Inexorable Advance : il se téléporte avec ses images, qui laissent des flaques de mana",
        "Overflowing Mana : flaque d'arcane de 6 s, à quitter",
        "Time Stop : étourdit tout le raid pendant 12 s",
      ],
    },
    en: {
      phases: ["Orbs, images and teleports"],
      tank: [
        "Arcane Orb flies at you: let the assigned players soak it before it reaches you",
        "Stay a few steps behind the orb soakers",
        "When he teleports to a wall, follow the raid to the opposite wall",
      ],
      heal: [
        "Each charge left on the orb hits the whole raid: have a group heal ready when it lands",
        "Heal the Runic Tempest target and the players near them",
      ],
      melee: [
        "If an orb hit you, skip the next one for 30 s, it would deal 500% more damage to you",
        "When he teleports to a wall, run to the opposite wall with the raid",
        "Stay more than 8 yards from his images and out of the mana pools",
        "With Runic Tempest, move more than 5 yards away from others",
      ],
      ranged: [
        "Soak the orb in turn with your group, never two orbs in a row",
        "When he teleports to a wall, run to the opposite wall with the raid",
        "Stay more than 8 yards from his images and out of the mana pools",
        "With Runic Tempest, move more than 5 yards away from others",
      ],
      spells: [
        "Arcane Orb: flies at the tank, each player it passes removes a charge, the rest explodes on the raid",
        "Arcane Vulnerability: 500% more orb damage for 30 s",
        "Runic Tempest: rune on a player, damage within 5 yards for 12 s",
        "Inexorable Advance: he teleports with his images, which leave mana pools",
        "Overflowing Mana: 6 s Arcane pool, step out",
        "Time Stop: stuns the whole raid for 12 s",
      ],
    },
    ref: "https://kami-labs.fr/en/wow-forever/derniers-boss-des-profondeurs-des-saisons-wow-forever/",
    at: "2026-12-19",
    unsure: true,
  },
  "bd:ravus and darlissa": {
    fr: {
      phases: ["Deux boss, une seule barre de vie"],
      tank: [
        "Gardez les deux boss à plus de 30 mètres l'un de l'autre",
        "Garde un défensif pour Ravish, un gros coup régulier sur toi",
        "Éloigne ton boss d'un joueur charmé qui marche vers lui",
      ],
      heal: [
        "Soigne le tank sur Ravish, un gros coup environ toutes les 13 secondes",
        "Sors du cercle laissé par l'explosion d'Out With a Bang",
        "Ne te place pas entre les deux boss",
      ],
      melee: [
        "Ralentis, étourdis ou gèle un joueur charmé avant qu'il atteigne un boss",
        "Avec la bombe d'Out With a Bang, éloigne-toi du raid avant l'explosion (6 s)",
        "Ne te place pas entre les deux boss",
      ],
      ranged: [
        "Ralentis, étourdis ou gèle un joueur charmé avant qu'il atteigne un boss",
        "Avec la bombe d'Out With a Bang, éloigne-toi du raid avant l'explosion (6 s)",
        "Sors des cercles laissés au sol par les bombes",
      ],
      spells: [
        "Eternal Bondage : les deux boss partagent leur vie",
        "Primal Attraction : un joueur charmé marche vers un boss, perdu s'il l'atteint",
        "Heartbreak : tue un joueur charmé arrivé près de son boss",
        "Out With a Bang : bombe sur un joueur, explose après 6 s et laisse un cercle",
        "Passion Nova : dégâts d'ombre dans les 30 mètres autour des boss",
        "Ravish : gros coup physique sur le tank",
      ],
    },
    en: {
      phases: ["Two bosses, one shared health bar"],
      tank: [
        "Keep the two bosses more than 30 yards apart",
        "Save a defensive for Ravish, a big hit that comes regularly",
        "Move your boss away from a charmed player walking toward it",
      ],
      heal: [
        "Heal the tank through Ravish, a big hit about every 13 seconds",
        "Leave the circle left by an Out With a Bang explosion",
        "Don't stand between the two bosses",
      ],
      melee: [
        "Slow, stun or freeze a charmed player before they reach a boss",
        "With the Out With a Bang bomb, move away from the raid before it blows (6 s)",
        "Don't stand between the two bosses",
      ],
      ranged: [
        "Slow, stun or freeze a charmed player before they reach a boss",
        "With the Out With a Bang bomb, move away from the raid before it blows (6 s)",
        "Leave the circles the bombs leave on the floor",
      ],
      spells: [
        "Eternal Bondage: both bosses share their health",
        "Primal Attraction: a charmed player walks to a boss, lost if they reach it",
        "Heartbreak: kills a charmed player who gets close to their boss",
        "Out With a Bang: bomb on a player, explodes after 6 s and leaves a circle",
        "Passion Nova: Shadow damage within 30 yards of the bosses",
        "Ravish: heavy physical hit on the tank",
      ],
    },
    ref: "https://kami-labs.fr/en/wow-forever/derniers-boss-des-profondeurs-des-saisons-wow-forever/",
    at: "2026-12-19",
    unsure: true,
  },
  "bd:sonya darkhallow": {
    fr: {
      phases: ["Combat et phases sombres", "Avatar of Vengeance vers 20 %"],
      tank: [
        "Changez de tank à chaque Shadow Strike, l'armure du tank touché s'effondre",
        "Second tank : reprends-la tout de suite après le coup de pied qui projette",
      ],
      heal: [
        "Soins de groupe pendant les phases sombres, l'ombre touche tout le monde chaque seconde",
        "Ne meurs pas : dans cette salle, les résurrections échouent souvent",
        "Garde le tank touché par Shadow Strike en vie jusqu'au changement",
      ],
      melee: [
        "Avatar of Vengeance : change de cible et tue-le, Sonya ne prend presque plus de dégâts",
        "Mark of the Raven : cache-toi derrière un obstacle pour couper le rayon",
        "Sors des flaques de Shadow Barrage",
      ],
      ranged: [
        "Avatar of Vengeance : change de cible et tue-le, Sonya ne prend presque plus de dégâts",
        "Écarte-toi des autres, Fan of Knives et Shadow Barrage touchent autour",
        "Mark of the Raven : cache-toi derrière un obstacle pour couper le rayon",
      ],
      spells: [
        "Shadow Strike : l'armure du tank chute, changement de tank",
        "Fan of Knives : bond puis couteaux autour d'elle, avec saignement",
        "Shadow Barrage : dégâts d'ombre, projection et flaque qui reste",
        "Trap of Night : immobilise la cible et ses voisins pendant 6 s",
        "Mark of the Raven : rayon d'une statue sur un joueur, à couper par un obstacle",
        "Avatar of Vengeance : tant qu'il vit, Sonya ne prend presque plus de dégâts",
      ],
    },
    en: {
      phases: ["Fight with dark phases", "Avatar of Vengeance around 20%"],
      tank: [
        "Swap tanks on every Shadow Strike, the hit tank's armor collapses",
        "Off-tank: taunt her right after the kick that knocks the tank back",
      ],
      heal: [
        "Group heals during dark phases, Shadow damage hits everyone every second",
        "Don't die: resurrections often fail in this room",
        "Keep the Shadow Strike tank alive until the swap",
      ],
      melee: [
        "Avatar of Vengeance: switch and kill it, Sonya takes almost no damage while it lives",
        "Mark of the Raven: hide behind an obstacle to break the beam",
        "Leave the Shadow Barrage pools",
      ],
      ranged: [
        "Avatar of Vengeance: switch and kill it, Sonya takes almost no damage while it lives",
        "Spread out, Fan of Knives and Shadow Barrage hit around their target",
        "Mark of the Raven: hide behind an obstacle to break the beam",
      ],
      spells: [
        "Shadow Strike: the tank's armor drops, swap tanks",
        "Fan of Knives: leap then knives around her, with a bleed",
        "Shadow Barrage: Shadow damage, knockback and a lasting pool",
        "Trap of Night: roots the target and nearby players for 6 s",
        "Mark of the Raven: a statue beams a player, break line of sight",
        "Avatar of Vengeance: while it lives, Sonya takes almost no damage",
      ],
    },
    ref: "https://kami-labs.fr/en/wow-forever/derniers-boss-des-profondeurs-des-saisons-wow-forever/",
    at: "2026-12-19",
    unsure: true,
  },

  /* ---------- Hyjal Summit ---------- */
  "hyjal:bandalar": {
    fr: {
      phases: ["Phase unique, vagues de Treants"],
      tank: [
        "Tourne Bandalar pour que son devant ne vise que toi, Wild Slash frappe en cône de 15 mètres",
        "Second tank : ramasse chaque vague de Treants et amène-la sur Bandalar",
      ],
      heal: [
        "Dissipe Entangling Roots, d'abord sur un joueur qui porte aussi Heaven's Wrath",
        "Beaucoup de dégâts de nature : demandez la résistance à la nature (chaman, chasseur)",
        "Garde des soins sur la durée sur les mêlées, Thorns Aura les blesse à chaque coup",
      ],
      melee: [
        "Avec Heaven's Wrath, sors du groupe vers le bord avant l'explosion, puis reviens",
        "Ne te place jamais devant Bandalar",
        "Tue les Treants à chaque vague",
      ],
      ranged: [
        "Avec Heaven's Wrath, sors du groupe vers le bord avant l'explosion, puis reviens",
        "Tue les Treants en premier, tes sorts de zone touchent aussi Bandalar",
        "Ne te place jamais devant Bandalar",
      ],
      spells: [
        "Wild Slash : cône de nature de 15 mètres devant lui",
        "Entangling Roots : enracine des joueurs et les blesse, à dissiper",
        "Heaven's Wrath : 3 joueurs marqués, explosion dans les 10 mètres peu après, non dissipable",
        "Force of Nature : longue canalisation qui réveille des Treants",
        "Thorns Aura : chaque coup de mêlée sur lui renvoie des dégâts de nature",
      ],
    },
    en: {
      phases: ["Single phase, Treant waves"],
      tank: [
        "Turn Bandalar so his front only hits you, Wild Slash is a 15-yard cone",
        "Off-tank: gather each Treant wave and bring it onto Bandalar",
      ],
      heal: [
        "Dispel Entangling Roots, first on a player who also has Heaven's Wrath",
        "Lots of Nature damage: ask for Nature resistance (shaman, hunter)",
        "Keep heals over time on the melee, Thorns Aura hurts them on every swing",
      ],
      melee: [
        "With Heaven's Wrath, leave the group toward the edge before it explodes, then come back",
        "Never stand in front of Bandalar",
        "Kill the Treants every wave",
      ],
      ranged: [
        "With Heaven's Wrath, leave the group toward the edge before it explodes, then come back",
        "Kill the Treants first, your area spells also hit Bandalar",
        "Never stand in front of Bandalar",
      ],
      spells: [
        "Wild Slash: 15-yard Nature cone in front of him",
        "Entangling Roots: roots and damages players, dispel it",
        "Heaven's Wrath: 3 marked players explode within 10 yards shortly after, can't be dispelled",
        "Force of Nature: long channel that wakes Treants",
        "Thorns Aura: every melee hit on him deals Nature damage back",
      ],
    },
    ref: "https://www.warcrafttavern.com/forever/guides/bandalar/",
    at: "2026-12-19",
  },
  "hyjal:ancient of decay": {
    fr: {
      phases: ["Phase unique, le sol propre rétrécit"],
      tank: [
        "Tourne le boss loin du raid : Rotting Breath réduit les soins reçus de 25 %",
        "Changez de tank toutes les 1 à 2 charges de Rotting Breath",
        "À chaque Putrefaction, emmène le boss le premier vers le nouvel endroit",
      ],
      heal: [
        "Ne dissipe Mycosis qu'une fois le joueur sorti du groupe, une zone de champignons reste au sol",
        "Le tank sous Rotting Breath reçoit moins de soins : mettez un second soigneur sur lui",
      ],
      melee: [
        "Avec Mycosis, sors du contact avant d'être dissipé, sinon les champignons chassent les mêlées",
        "Ne marche jamais sur une zone de champignons, elle te remet Mycosis",
        "Éloigne-toi des champignons qui se préparent à exploser",
      ],
      ranged: [
        "Avec Mycosis, va à l'endroit prévu pour te faire dissiper",
        "Ne marche jamais sur une zone de champignons, elle te remet Mycosis",
        "Garde tes gros sorts pour la fin, quand la place manque",
      ],
      spells: [
        "Rotting Breath : souffle devant lui, 25 % de soins reçus en moins pendant 30 s",
        "Putrid Strike : coup sur le tank",
        "Mycosis : nature chaque seconde jusqu'à dissipation, laisse des champignons au sol",
        "Spore-Scarred : +20 % de dégâts de nature subis par cumul, ne s'efface pas",
        "Putrefaction : canalisation, des champignons explosent sous les joueurs, le raid doit bouger",
      ],
    },
    en: {
      phases: ["Single phase, clean floor shrinks"],
      tank: [
        "Face the boss away from the raid: Rotting Breath cuts healing taken by 25%",
        "Swap tanks every 1 to 2 Rotting Breath stacks",
        "On each Putrefaction, move the boss to the new spot first",
      ],
      heal: [
        "Only dispel Mycosis once the player has left the group, a fungus patch stays on the floor",
        "The Rotting Breath tank receives less healing: put a second healer on them",
      ],
      melee: [
        "With Mycosis, leave melee range before the dispel, or the fungus pushes melee off the boss",
        "Never step on a fungus patch, it gives you Mycosis again",
        "Move away from mushrooms that are about to explode",
      ],
      ranged: [
        "With Mycosis, go to the assigned spot to be dispelled",
        "Never step on a fungus patch, it gives you Mycosis again",
        "Save your big cooldowns for the end, when space runs out",
      ],
      spells: [
        "Rotting Breath: frontal breath, 25% less healing taken for 30 s",
        "Putrid Strike: hit on the tank",
        "Mycosis: Nature damage every second until dispelled, leaves fungus on the floor",
        "Spore-Scarred: 20% more Nature damage taken per stack, can't be removed",
        "Putrefaction: channel, mushrooms explode under players, the raid must move",
      ],
    },
    ref: "https://www.method.gg/wow-forever/raids/hyjal-summit/ancient-of-decay",
    at: "2026-12-19",
  },
  "hyjal:time lost battalion": {
    fr: {
      phases: ["Vaelorian, puis Basaltus", "Basaltus, puis Astraea", "Astraea, puis retour des autres"],
      tank: [
        "Deux tanks : le second prend chaque commandant qui entre en jeu",
        "Éloigne Vaelorian de ses flaques de Fel Fire, au bord de la salle",
        "Tourne Basaltus pour que Boulder Toss ne vise pas le raid",
      ],
      heal: [
        "Dissipe Fel Kindling (magie), Curse of the Mountain (malédiction) et Poison Spear (poison)",
        "Remonte tout le raid après Avalanche Wave, impossible à éviter",
        "Soins de groupe pendant Prismatic Aegis",
        "Ne dissipe Arcane Bloom qu'une fois le joueur sorti du groupe",
      ],
      melee: [
        "Prismatic Aegis : frappe le bouclier d'Astraea jusqu'à le briser",
        "Ne te place jamais devant Basaltus",
        "Avec Arcane Bloom ou Chaos Brand, sors du groupe",
        "Frappe les adds en zone au passage",
      ],
      ranged: [
        "Prismatic Aegis : frappe le bouclier d'Astraea jusqu'à le briser",
        "Garde 8 mètres entre toi et les autres pour Chaotic Attack",
        "Avec Arcane Bloom ou Chaos Brand, sors du groupe",
        "Ne te place jamais devant Basaltus",
      ],
      spells: [
        "Chaos Brand (Vaelorian) : feu sur la durée, laisse des flaques de Fel Fire",
        "Fel Kindling (Vaelorian) : feu sur la durée, magie à dissiper",
        "Chaotic Attack (Vaelorian) : météores sur des joueurs au hasard",
        "Boulder Toss (Basaltus) : rocher droit devant lui, qui projette",
        "Avalanche Wave (Basaltus) : dégâts physiques sur tout le raid, inévitables",
        "Curse of the Mountain (Basaltus) : enracine et blesse, malédiction à retirer",
        "Arcane Bloom (Astraea) : explose quand on le dissipe, sors du groupe avant",
        "Prismatic Aegis (Astraea) : bouclier à briser, arcane sur le raid tant qu'il tient",
      ],
    },
    en: {
      phases: ["Vaelorian, then Basaltus", "Basaltus, then Astraea", "Astraea, then the others return"],
      tank: [
        "Two tanks: the off-tank picks up each commander as it joins",
        "Keep Vaelorian away from his Fel Fire patches, at the room's edge",
        "Turn Basaltus so Boulder Toss doesn't aim at the raid",
      ],
      heal: [
        "Dispel Fel Kindling (magic), Curse of the Mountain (curse) and Poison Spear (poison)",
        "Top up the whole raid after Avalanche Wave, it can't be avoided",
        "Group heals during Prismatic Aegis",
        "Only dispel Arcane Bloom once the player has left the group",
      ],
      melee: [
        "Prismatic Aegis: hit Astraea's shield until it breaks",
        "Never stand in front of Basaltus",
        "With Arcane Bloom or Chaos Brand, leave the group",
        "Cleave the adds as you go",
      ],
      ranged: [
        "Prismatic Aegis: hit Astraea's shield until it breaks",
        "Keep 8 yards from other players for Chaotic Attack",
        "With Arcane Bloom or Chaos Brand, leave the group",
        "Never stand in front of Basaltus",
      ],
      spells: [
        "Chaos Brand (Vaelorian): Fire over time, leaves Fel Fire patches",
        "Fel Kindling (Vaelorian): Fire over time, magic to dispel",
        "Chaotic Attack (Vaelorian): meteors on random players",
        "Boulder Toss (Basaltus): boulder straight ahead, knocks back",
        "Avalanche Wave (Basaltus): physical damage to the whole raid, unavoidable",
        "Curse of the Mountain (Basaltus): roots and damages, curse to remove",
        "Arcane Bloom (Astraea): explodes when dispelled, leave the group first",
        "Prismatic Aegis (Astraea): shield to break, Arcane on the raid while it holds",
      ],
    },
    ref: "https://www.warcrafttavern.com/forever/guides/time-lost-battalion/",
    at: "2026-12-19",
    unsure: true,
  },
  "hyjal:sylvestris dusksong": {
    fr: {
      phases: ["Sylvestris seule", "Stormwraith se pose vers 75 %", "Sylvestris en selle, jusqu'à la fin"],
      tank: [
        "Garde un défensif pour Charged Shot, qui projette : l'autre tank la reprend aussitôt",
        "Second tank : prends Stormwraith quand il se pose",
      ],
      heal: [
        "Retire Ruination, la malédiction, avant qu'elle fasse mal (mages, druides)",
        "Remonte le tank avant chaque Charged Shot",
        "Soins de groupe pour Ricochet",
      ],
      melee: [
        "Écarte-toi des autres : Ricochet, Storm Leap et Lightning Aura touchent les voisins",
        "Sors tout de suite de Rain of Arrows",
        "Avec Lightning Aura, éloigne-toi des autres",
        "Ils partagent leur vie : tes dégâts sur l'un comptent pour les deux",
      ],
      ranged: [
        "Écarte-toi des autres : Ricochet, Storm Leap et Lightning Aura touchent les voisins",
        "Sors tout de suite de Rain of Arrows",
        "Avec Lightning Aura, éloigne-toi des autres",
      ],
      spells: [
        "Everlasting Bond : Sylvestris et Stormwraith partagent leur vie",
        "Charged Shot : gros coup sur le tank, qui le projette",
        "Ricochet : flèche qui touche la cible et ses voisins",
        "Rain of Arrows : zone de flèches sous un joueur, à quitter",
        "Ruination : malédiction d'ombre sur des joueurs, à retirer",
        "Lightning Aura : nature sur un joueur, touche ceux qui sont à côté",
        "Storm Leap : Stormwraith charge un joueur et ralentit dans les 10 mètres",
      ],
    },
    en: {
      phases: ["Sylvestris alone", "Stormwraith lands around 75%", "Mounted, to the end"],
      tank: [
        "Save a defensive for Charged Shot, it knocks you back: the other tank picks her up at once",
        "Off-tank: pick up Stormwraith when it lands",
      ],
      heal: [
        "Remove Ruination, the curse, before it hurts (mages, druids)",
        "Top up the tank before each Charged Shot",
        "Group heals for Ricochet",
      ],
      melee: [
        "Spread out: Ricochet, Storm Leap and Lightning Aura hit nearby players",
        "Leave Rain of Arrows at once",
        "With Lightning Aura, move away from others",
        "They share health: your damage on either one counts for both",
      ],
      ranged: [
        "Spread out: Ricochet, Storm Leap and Lightning Aura hit nearby players",
        "Leave Rain of Arrows at once",
        "With Lightning Aura, move away from others",
      ],
      spells: [
        "Everlasting Bond: Sylvestris and Stormwraith share their health",
        "Charged Shot: heavy hit on the tank that knocks them back",
        "Ricochet: arrow that hits the target and players nearby",
        "Rain of Arrows: arrow zone under a player, step out",
        "Ruination: Shadow curse on players, remove it",
        "Lightning Aura: Nature on a player, hits those next to them",
        "Storm Leap: Stormwraith charges a player and slows within 10 yards",
      ],
    },
    ref: "https://www.warcrafttavern.com/forever/guides/sylvestris-dusksong/",
    at: "2026-12-19",
    unsure: true,
  },
  "hyjal:old gloomlurker": {
    fr: {
      phases: ["Phase unique, dans le brouillard"],
      tank: [
        "Le boss te projette souvent hors de vue : reviens vite, le second tank le reprend entre-temps",
        "Entre le premier dans l'eau pour trouver et prendre le boss",
        "Second tank : prends le Foglurker et garde-le loin du boss",
      ],
      heal: [
        "Soins de raid lourds tant qu'un Mist-Forgotten Horror est en vie",
        "Un soigneur dédié au tank du Foglurker, il frappe fort",
        "Reste à vue du groupe dans le brouillard",
      ],
      melee: [
        "Trouve et tue tout de suite chaque Mist-Forgotten Horror",
        "Ne sors jamais de l'eau, le combat se réinitialiserait",
        "Ignore le Foglurker, seul son tank s'en occupe",
        "Reste derrière le boss",
      ],
      ranged: [
        "Trouve et tue tout de suite chaque Mist-Forgotten Horror, signale-le au raid",
        "Ne sors jamais de l'eau, le combat se réinitialiserait",
        "Reste groupé à vue des autres, utilise les signaux si tu te perds",
      ],
      spells: [
        "Unnerving Mist : on ne voit que ce qui est proche, boss compris",
        "Beseech the Mists : fait apparaître un Mist-Forgotten Horror au hasard",
        "Writhing Agony : nature sur tout le raid tant que le Horror vit",
        "Mournful Blow : projette le tank",
      ],
    },
    en: {
      phases: ["Single phase, in the fog"],
      tank: [
        "The boss often knocks you out of sight: come back fast, the off-tank holds it meanwhile",
        "Enter the water first to find and pick up the boss",
        "Off-tank: take the Foglurker and keep it away from the boss",
      ],
      heal: [
        "Heavy raid healing while a Mist-Forgotten Horror is alive",
        "One healer dedicated to the Foglurker tank, it hits hard",
        "Stay in sight of the group in the fog",
      ],
      melee: [
        "Find and kill each Mist-Forgotten Horror at once",
        "Never leave the water, the fight would reset",
        "Ignore the Foglurker, only its tank deals with it",
        "Stay behind the boss",
      ],
      ranged: [
        "Find and kill each Mist-Forgotten Horror at once, ping it for the raid",
        "Never leave the water, the fight would reset",
        "Stay grouped in sight of others, use pings if you get lost",
      ],
      spells: [
        "Unnerving Mist: you only see what is close, the boss included",
        "Beseech the Mists: spawns a Mist-Forgotten Horror at a random spot",
        "Writhing Agony: Nature damage to the whole raid while the Horror lives",
        "Mournful Blow: knocks the tank back",
      ],
    },
    ref: "https://www.warcrafttavern.com/forever/guides/old-gloomlurker/",
    at: "2026-12-19",
  },
  "hyjal:gharalis the abyssal": {
    fr: {
      phases: ["Poser les Pearls of Elune", "Gharalis, puis Kathris", "Gharalis possédé, puis Kathris"],
      tank: [
        "Changez de tank à chaque Vicious Bite",
        "Un tank prend Kathris dès qu'elle apparaît",
        "Tourne Gharalis loin du raid, les flaques de Rotting Spit tombent surtout devant lui",
      ],
      heal: [
        "Soins de groupe en continu : Boiling Scream laisse le raid sous dégâts sur la durée",
        "Ne dissipe pas Reeking Miasma, le joueur saute dans l'eau pour l'effacer",
        "Soigne le tank mordu jusqu'à la fin du saignement",
      ],
      melee: [
        "Garde tes gros sorts pour Gharalis possédé, il prend 20 % de dégâts en plus",
        "Avec Reeking Miasma, saute dans l'eau pour l'effacer",
        "Sors des flaques violettes de Rotting Spit",
      ],
      ranged: [
        "Garde tes gros sorts pour Gharalis possédé, il prend 20 % de dégâts en plus",
        "Avec Reeking Miasma, saute dans l'eau pour l'effacer",
        "Sors des flaques violettes de Rotting Spit",
        "Avant le combat, rapporte les Pearls of Elune du fond de l'eau (forme aquatique)",
      ],
      spells: [
        "Vicious Bite : saignement de 20 s sur le tank",
        "Boiling Scream : dégâts sur le raid puis dégâts sur la durée",
        "Reeking Miasma : ralentit et blesse autour du joueur, l'eau l'efface",
        "Rotting Spit : flaque violette qui reste au sol",
        "Unstable Possession : Gharalis possédé prend 20 % de dégâts en plus",
      ],
    },
    en: {
      phases: ["Place the Pearls of Elune", "Gharalis, then Kathris", "Possessed Gharalis, then Kathris"],
      tank: [
        "Swap tanks on every Vicious Bite",
        "One tank picks up Kathris as soon as she appears",
        "Face Gharalis away from the raid, Rotting Spit pools land mostly in front of him",
      ],
      heal: [
        "Steady group heals: Boiling Scream leaves the raid under damage over time",
        "Don't dispel Reeking Miasma, the player jumps in the water to clear it",
        "Heal the bitten tank until the bleed ends",
      ],
      melee: [
        "Save your big cooldowns for possessed Gharalis, he takes 20% more damage",
        "With Reeking Miasma, jump in the water to clear it",
        "Leave the purple Rotting Spit pools",
      ],
      ranged: [
        "Save your big cooldowns for possessed Gharalis, he takes 20% more damage",
        "With Reeking Miasma, jump in the water to clear it",
        "Leave the purple Rotting Spit pools",
        "Before the pull, bring the Pearls of Elune up from the bottom (aquatic form)",
      ],
      spells: [
        "Vicious Bite: 20 s bleed on the tank",
        "Boiling Scream: damage to the raid, then damage over time",
        "Reeking Miasma: slows and damages around the player, water clears it",
        "Rotting Spit: purple pool that stays on the floor",
        "Unstable Possession: possessed Gharalis takes 20% more damage",
      ],
    },
    ref: "https://www.warcrafttavern.com/forever/guides/gharalis-the-abyssal/",
    at: "2026-12-19",
    unsure: true,
  },
  "hyjal:kathris the haunted": {
    fr: {
      phases: ["Kathris seule", "Vagues d'âmes (Soul Tether)"],
      tank: [
        "Chaque Shrouding Bolt double le suivant : change de tank ou garde un défensif",
        "Protège-toi de la peur avant Aura of Fear (Fear Ward, Tremor Totem)",
        "Éloigne-la du raid avant chaque Soul Tether",
      ],
      heal: [
        "Remonte le raid à chaque vague : chaque âme qui l'atteint ajoute Malady à tout le monde",
        "Shriek réduit au silence 6 s : lance tes gros soins quand une interruption est prête",
        "Soigne à travers Haunt, surtout s'il tombe avec Malady",
      ],
      melee: [
        "Tue les âmes avant qu'elles atteignent Kathris, chacune ajoute Malady au raid",
        "Interromps Shriek à chaque fois",
        "Ralentis et étourdis les âmes, et utilise tes gros sorts tôt",
      ],
      ranged: [
        "Tue les âmes avant qu'elles atteignent Kathris, chacune ajoute Malady au raid",
        "Interromps Shriek à chaque fois",
        "Avec Soul Tether, écarte-toi un peu des autres pour ne pas empiler les flaques",
      ],
      spells: [
        "Soul Tether : des joueurs libèrent des âmes qui marchent vers elle",
        "Malady : cumul d'ombre sur tout le raid à chaque âme qui arrive",
        "Shrouding Bolt : ombre sur le tank, le suivant fait le double",
        "Shriek : silence de zone de 6 s, à interrompre",
        "Haunt : impulsions d'ombre sur le raid",
        "Aura of Fear : peur sur des joueurs",
      ],
    },
    en: {
      phases: ["Kathris alone", "Soul waves (Soul Tether)"],
      tank: [
        "Each Shrouding Bolt doubles the next one: swap tanks or keep a defensive ready",
        "Get fear protection before Aura of Fear (Fear Ward, Tremor Totem)",
        "Move her away from the raid before each Soul Tether",
      ],
      heal: [
        "Top up the raid every wave: each soul that reaches her adds Malady to everyone",
        "Shriek silences for 6 s: start big heals when an interrupt is ready",
        "Heal through Haunt, especially when it lines up with Malady",
      ],
      melee: [
        "Kill the souls before they reach Kathris, each one adds Malady to the raid",
        "Interrupt Shriek every time",
        "Slow and stun the souls, and use your big cooldowns early",
      ],
      ranged: [
        "Kill the souls before they reach Kathris, each one adds Malady to the raid",
        "Interrupt Shriek every time",
        "With Soul Tether, spread a little so the pools don't stack",
      ],
      spells: [
        "Soul Tether: players release souls that walk toward her",
        "Malady: Shadow stack on the whole raid for each soul that arrives",
        "Shrouding Bolt: Shadow on the tank, the next one deals double",
        "Shriek: 6 s area silence, interrupt it",
        "Haunt: Shadow pulses on the raid",
        "Aura of Fear: fears players",
      ],
    },
    ref: "https://www.warcrafttavern.com/forever/guides/kathris-the-haunted/",
    at: "2026-12-19",
    unsure: true,
  },
  "hyjal:anara chillwind": {
    fr: {
      phases: ["Phase lunaire, dégâts d'arcane", "Phase umbrale, dégâts d'ombre"],
      tank: [
        "Avec Lunar Fire ou Umbral Fire, sors du groupe pendant que l'autre tank la reprend",
        "Ne la sors pas de la plateforme, elle se réinitialiserait",
      ],
      heal: [
        "Ne dissipe une marque que sur un joueur parti au bord de la salle, loin du raid",
        "Remonte le raid avant Starfall et Lunar Cascade",
      ],
      melee: [
        "Ne te laisse jamais aspirer par Singularity ou un vide d'Umbral Mark, c'est la mort",
        "Avec une marque, va au bord de la salle avant la dissipation",
        "Évite de la frapper pendant Astral Bulwark, son bouclier",
      ],
      ranged: [
        "Ne te laisse jamais aspirer par Singularity ou un vide d'Umbral Mark, c'est la mort",
        "Avec une marque, va au bord de la salle et attends la dissipation",
        "Évite de la frapper pendant Astral Bulwark, son bouclier",
      ],
      spells: [
        "Lunar Fire / Umbral Fire : sur le tank, explose autour de lui à la fin",
        "Lunar Mark : arcane sur la durée, laisse une étoile qui ralentit à la dissipation",
        "Umbral Mark : ombre sur la durée, laisse un vide qui attire à la dissipation",
        "Starfall : étoiles sur la position des joueurs",
        "Lunar Cascade : au centre, dégâts sur tout le raid et projections",
        "Astral Bulwark : bouclier avant le changement de phase",
        "Singularity : trou noir qui attire, mortel en son centre",
      ],
    },
    en: {
      phases: ["Lunar phase, Arcane damage", "Umbral phase, Shadow damage"],
      tank: [
        "With Lunar Fire or Umbral Fire, walk out of the group while the other tank taunts",
        "Don't pull her off the platform, she would reset",
      ],
      heal: [
        "Only dispel a mark once the player has moved to the room's edge, away from the raid",
        "Top up the raid before Starfall and Lunar Cascade",
      ],
      melee: [
        "Never get pulled into Singularity or an Umbral Mark void, it kills you",
        "With a mark, go to the room's edge before the dispel",
        "Avoid hitting her during Astral Bulwark, her shield",
      ],
      ranged: [
        "Never get pulled into Singularity or an Umbral Mark void, it kills you",
        "With a mark, go to the room's edge and wait for the dispel",
        "Avoid hitting her during Astral Bulwark, her shield",
      ],
      spells: [
        "Lunar Fire / Umbral Fire: on the tank, explodes around them when it ends",
        "Lunar Mark: Arcane over time, leaves a slowing star when dispelled",
        "Umbral Mark: Shadow over time, leaves a pulling void when dispelled",
        "Starfall: stars land on players' positions",
        "Lunar Cascade: from the center, damage to the whole raid and knockbacks",
        "Astral Bulwark: shield before the phase change",
        "Singularity: pulling black hole, deadly at its center",
      ],
    },
    ref: "https://www.warcrafttavern.com/forever/guides/anara-chillwind/",
    at: "2026-12-19",
    unsure: true,
  },
  "hyjal:elder minderel": {
    fr: {
      phases: ["Soigner Ala'ro jusqu'au maximum", "Elder Minderel attaquable"],
      tank: [
        "Prends les adds dès qu'ils apparaissent, y compris les druides qui foncent sur le raid",
        "Changez de tank sur Minderel à cause de Faerie Fire",
        "Garde les deux Huntresses séparées",
      ],
      heal: [
        "Phase 1 : soigne Ala'ro jusqu'à sa vie maximale, c'est ce qui rend Minderel attaquable",
        "Retire vite poisons, malédictions et maladies sur les joueurs",
        "Soigne le raid sous Moonfire",
        "Gère ton mana, le combat est long",
      ],
      melee: [
        "Tue d'abord les deux Huntresses, elles renforcent les autres adds",
        "Fuis une Huntress qui lance Lunar Rage, reviens ensuite",
        "Ne frappe pas Minderel tant qu'Ala'ro n'est pas plein, Thorns Aura renvoie les coups",
        "Ne te place pas devant Minderel quand il lance Cyclone",
      ],
      ranged: [
        "Tue d'abord les deux Huntresses, elles renforcent les autres adds",
        "Sors de Lucent Beam et fuis Lunar Rage",
        "Ralentis et étourdis les Druids of the Claw, ils frappent fort",
      ],
      spells: [
        "Thorns Aura : Minderel ne prend presque rien et renvoie les coups tant qu'Ala'ro n'est pas soigné",
        "Faerie Fire : baisse l'armure du tank, changement de tank",
        "Moonfire : arcane sur la durée sur le raid",
        "Cyclone : tornade lancée devant lui",
        "Lunar Rage (Huntress) : grosse explosion d'arcane autour d'elle, à fuir",
        "Lucent Beam (Huntress) : arcane autour d'un joueur",
      ],
    },
    en: {
      phases: ["Heal Ala'ro to full", "Elder Minderel can be attacked"],
      tank: [
        "Pick up adds as they spawn, including the druids that run at the raid",
        "Swap tanks on Minderel because of Faerie Fire",
        "Keep the two Huntresses apart",
      ],
      heal: [
        "Phase 1: heal Ala'ro to full health, that is what makes Minderel attackable",
        "Quickly remove poisons, curses and diseases from players",
        "Heal the raid through Moonfire",
        "Manage your mana, it is a long fight",
      ],
      melee: [
        "Kill the two Huntresses first, they empower the other adds",
        "Run from a Huntress casting Lunar Rage, come back after",
        "Don't hit Minderel until Ala'ro is full, Thorns Aura reflects damage",
        "Don't stand in front of Minderel when he casts Cyclone",
      ],
      ranged: [
        "Kill the two Huntresses first, they empower the other adds",
        "Leave Lucent Beam and run from Lunar Rage",
        "Slow and stun the Druids of the Claw, they hit hard",
      ],
      spells: [
        "Thorns Aura: Minderel takes almost nothing and reflects hits until Ala'ro is healed",
        "Faerie Fire: lowers the tank's armor, swap tanks",
        "Moonfire: Arcane over time on the raid",
        "Cyclone: tornado sent out in front of him",
        "Lunar Rage (Huntress): big Arcane blast around her, run away",
        "Lucent Beam (Huntress): Arcane around a player",
      ],
    },
    ref: "https://www.warcrafttavern.com/forever/guides/elder-minderel/",
    at: "2026-12-19",
  },
  "hyjal:tracker stillwind": {
    fr: {
      phases: ["Phase unique, sans adds"],
      tank: [
        "Changez de tank à chaque Pierce Armor",
        "Tiens-le au milieu, loin du bord du plateau",
        "Ne le traîne pas sur les pièges de givre",
      ],
      heal: [
        "Soigne d'abord les cibles de Serrated Barb, elles saignent ensuite",
        "Reste près du groupe pour éviter le cône et le vent avec lui",
      ],
      melee: [
        "Howling Wind : reviens au milieu et marche contre le vent, une chute du plateau tue",
        "Sors du cône de Multi-Shot par le côté",
        "Ne marche jamais sur un piège de givre armé",
      ],
      ranged: [
        "Howling Wind : reviens au milieu et marche contre le vent, une chute du plateau tue",
        "Déplace-toi avec le groupe quand Multi-Shot part",
        "Ne marche jamais sur un piège de givre armé",
        "Garde tes gros sorts pour la fin du combat",
      ],
      spells: [
        "Pierce Armor : -75 % d'armure au tank pendant 15 s",
        "Serrated Barb : gros coup sur plusieurs joueurs puis saignement",
        "Multi-Shot : cône canalisé vers un joueur",
        "Freezing Arrow : pièges de givre qui s'arment après quelques secondes",
        "Howling Wind : repousse tout le monde, attention au vide",
      ],
    },
    en: {
      phases: ["Single phase, no adds"],
      tank: [
        "Swap tanks on every Pierce Armor",
        "Hold him in the middle, away from the plateau's edge",
        "Don't drag him over the frost traps",
      ],
      heal: [
        "Heal the Serrated Barb targets first, they bleed afterward",
        "Stay near the group so you dodge the cone and the wind with them",
      ],
      melee: [
        "Howling Wind: get back to the middle and walk into the wind, falling off the plateau kills",
        "Step out of the Multi-Shot cone sideways",
        "Never step on an armed frost trap",
      ],
      ranged: [
        "Howling Wind: get back to the middle and walk into the wind, falling off the plateau kills",
        "Move with the group when Multi-Shot starts",
        "Never step on an armed frost trap",
        "Save your big cooldowns for the end of the fight",
      ],
      spells: [
        "Pierce Armor: -75% armor on the tank for 15 s",
        "Serrated Barb: heavy hit on several players, then a bleed",
        "Multi-Shot: channeled cone aimed at a player",
        "Freezing Arrow: frost traps that arm after a few seconds",
        "Howling Wind: pushes everyone back, mind the drop",
      ],
    },
    ref: "https://www.warcrafttavern.com/forever/guides/tracker-stillwind/",
    at: "2026-12-19",
  },
  "hyjal:council of thorns": {
    fr: {
      phases: ["Quatre druides, une seule barre de vie"],
      tank: [
        "Un tank par druide, chacun à son poste, loin des autres druides",
        "Tiens Baelin Ashleaf derrière un pilier : Empowering Roar ne passe pas les obstacles",
        "Un tank, de préférence paladin protection, ramasse les Treants",
      ],
      heal: [
        "Retire vite poisons et malédictions sur les joueurs",
        "Près de Sendariel, les soins reçus baissent : place un soigneur solide sur son tank",
        "Les dégâts sur les tanks sont lourds, répartissez-vous par tank",
      ],
      melee: [
        "Interromps chaque Tranquility de Mave Whisperwind",
        "Quitte un druide sous Barkskin, frappe-en un autre",
        "La vie est partagée : étale tes frappes de zone sur plusieurs druides",
        "Tue les Treants quand ils arrivent",
      ],
      ranged: [
        "Interromps chaque Tranquility de Mave Whisperwind",
        "Chasseur : retire l'enrage de Baelin avec Tranquilizing Shot",
        "Sors tout de suite de Hurricane",
        "Quitte un druide sous Barkskin, frappe-en un autre",
      ],
      spells: [
        "Tranquility (Mave) : soigne le conseil, à interrompre",
        "Barkskin : un druide prend beaucoup moins de dégâts pendant 30 s",
        "Empowering Roar (Baelin) : augmente les dégâts des druides proches",
        "Emerald Influence (Sendariel) : moins de soins reçus dans les 20 mètres",
        "Astral Influence (Starsong) : plus de dégâts d'arcane et de nature subis dans les 20 mètres",
        "Hurricane (Sendariel) : nuage de nature qui ralentit, à quitter",
        "Forces of Nature : vagues de Treants",
      ],
    },
    en: {
      phases: ["Four druids, one shared health bar"],
      tank: [
        "One tank per druid, each on their own spot, away from the other druids",
        "Hold Baelin Ashleaf behind a pillar: Empowering Roar is blocked by obstacles",
        "One tank, a protection paladin if possible, gathers the Treants",
      ],
      heal: [
        "Quickly remove poisons and curses from players",
        "Near Sendariel, healing taken drops: put a strong healer on that tank",
        "Tank damage is heavy, split up by tank",
      ],
      melee: [
        "Interrupt every Tranquility from Mave Whisperwind",
        "Leave a druid under Barkskin, hit another one",
        "Health is shared: spread your cleaves across several druids",
        "Kill the Treants as they arrive",
      ],
      ranged: [
        "Interrupt every Tranquility from Mave Whisperwind",
        "Hunters: remove Baelin's enrage with Tranquilizing Shot",
        "Leave Hurricane at once",
        "Leave a druid under Barkskin, hit another one",
      ],
      spells: [
        "Tranquility (Mave): heals the council, interrupt it",
        "Barkskin: a druid takes much less damage for 30 s",
        "Empowering Roar (Baelin): raises the damage of nearby druids",
        "Emerald Influence (Sendariel): less healing taken within 20 yards",
        "Astral Influence (Starsong): more Arcane and Nature damage taken within 20 yards",
        "Hurricane (Sendariel): slowing Nature cloud, step out",
        "Forces of Nature: Treant waves",
      ],
    },
    ref: "https://www.warcrafttavern.com/forever/guides/council-of-thorns/",
    at: "2026-12-19",
    unsure: true,
  },
  "hyjal:nythus the dreambound": {
    fr: {
      phases: ["Éclairs et ronces", "Unstable Dream, puis Nythus étourdi"],
      tank: [
        "Changez de tank toutes les 2 charges de Breath of Decay",
        "Tourne Nythus sur le côté, son souffle loin du raid",
        "Reste à l'écart du raid pour qu'Emerald Lightning ne rebondisse pas sur eux",
      ],
      heal: [
        "Garde tout le monde haut avant Emerald Lightning, les joueurs bas meurent aux rebonds",
        "Pendant Unstable Dream, soigne sans compter, le mana revient très vite",
        "Rootbound Agony touche tout le raid en continu",
      ],
      melee: [
        "Casse les ronces dès qu'elles retiennent un joueur, sinon il meurt",
        "Garde tes gros sorts pour l'étourdissement après le rêve, Nythus prend le double",
        "Écarte-toi des autres, Emerald Lightning rebondit d'un joueur à l'autre",
      ],
      ranged: [
        "Casse les ronces dès qu'elles retiennent un joueur, sinon il meurt",
        "Écarte-toi des autres, Emerald Lightning rebondit d'un joueur à l'autre",
        "Garde tes gros sorts pour l'étourdissement après le rêve, Nythus prend le double",
      ],
      spells: [
        "Breath of Decay : cône de nature sur le tank, +60 % de dégâts de nature subis par charge",
        "Emerald Lightning : éclair qui rebondit entre joueurs proches",
        "Crushing Brambles : ronces qui retiennent des joueurs, mortelles si on ne les casse pas",
        "Rootbound Agony : nature sur tout le raid toutes les 2 s",
        "Unstable Dream : à plein mana, mana et hâte pour tout le raid",
        "Dreamless Waking : Nythus étourdi, prend le double de dégâts",
      ],
    },
    en: {
      phases: ["Lightning and brambles", "Unstable Dream, then Nythus stunned"],
      tank: [
        "Swap tanks every 2 Breath of Decay stacks",
        "Face Nythus to the side, his breath away from the raid",
        "Stay apart from the raid so Emerald Lightning doesn't jump into them",
      ],
      heal: [
        "Keep everyone high before Emerald Lightning, low players die to the bounces",
        "During Unstable Dream, heal freely, mana comes back very fast",
        "Rootbound Agony hits the whole raid nonstop",
      ],
      melee: [
        "Break the brambles as soon as they hold a player, or that player dies",
        "Save your big cooldowns for the stun after the dream, Nythus takes double damage",
        "Spread out, Emerald Lightning jumps from player to player",
      ],
      ranged: [
        "Break the brambles as soon as they hold a player, or that player dies",
        "Spread out, Emerald Lightning jumps from player to player",
        "Save your big cooldowns for the stun after the dream, Nythus takes double damage",
      ],
      spells: [
        "Breath of Decay: Nature cone on the tank, 60% more Nature damage taken per stack",
        "Emerald Lightning: lightning that jumps between nearby players",
        "Crushing Brambles: brambles hold players, deadly if not broken",
        "Rootbound Agony: Nature damage to the whole raid every 2 s",
        "Unstable Dream: at full mana, mana and haste for the whole raid",
        "Dreamless Waking: Nythus is stunned and takes double damage",
      ],
    },
    ref: "https://conquestcapped.com/guides/wow-forever/nythus-the-dreambound/",
    at: "2026-12-19",
    unsure: true,
  },
  "hyjal:the wild king": {
    fr: {
      phases: ["Formes animales jusqu'à 45 %", "Wild Form dès 45 %"],
      tank: [
        "Changez de tank à chaque Dire Laceration",
        "Garde le boss hors des flaques d'Assimilation, elles le soignent",
        "En Wild Form, demande un Grounding Totem près de toi contre Chain Lightning",
      ],
      heal: [
        "Remonte le raid avant Dreamfall et soigne pendant",
        "Gros soins sur le tank sous Dire Laceration jusqu'au changement",
        "Économise ton mana pour la dernière phase",
      ],
      melee: [
        "Si un Wild Spirit te poursuit, éloigne-toi des autres, il explose en arrivant",
        "Forme araignée : casse vite les Silken Tomb pour libérer les joueurs",
        "Sors des flaques d'Assimilation",
      ],
      ranged: [
        "Tue les Wild Spirits avant qu'ils atteignent leur cible",
        "Forme araignée : casse vite les Silken Tomb pour libérer les joueurs",
        "En Wild Form, ne te colle pas aux autres, Chain Lightning rebondit",
      ],
      spells: [
        "Dire Laceration : saignement sur le tank, 50 % de soins reçus en moins",
        "Dreamfall : nature sur tout le raid toutes les 2 s",
        "Silken Tomb : cocons qui immobilisent des joueurs",
        "Savage Slam : charge un joueur et frappe autour",
        "Dreadful Screech : peur sur des joueurs",
        "Convoke the Spirits : esprits qui poursuivent un joueur et explosent",
        "Assimilation : flaques qui blessent et soignent le boss",
        "Chain Lightning : éclair qui rebondit d'un joueur à l'autre",
      ],
    },
    en: {
      phases: ["Animal forms until 45%", "Wild Form from 45%"],
      tank: [
        "Swap tanks on every Dire Laceration",
        "Keep the boss out of Assimilation pools, they heal him",
        "In Wild Form, ask for a Grounding Totem near you against Chain Lightning",
      ],
      heal: [
        "Top up the raid before Dreamfall and heal through it",
        "Big heals on the Dire Laceration tank until the swap",
        "Save mana for the last phase",
      ],
      melee: [
        "If a Wild Spirit chases you, move away from others, it explodes when it arrives",
        "Spider form: break the Silken Tombs fast to free players",
        "Leave the Assimilation pools",
      ],
      ranged: [
        "Kill the Wild Spirits before they reach their target",
        "Spider form: break the Silken Tombs fast to free players",
        "In Wild Form, don't stand on other players, Chain Lightning jumps",
      ],
      spells: [
        "Dire Laceration: bleed on the tank, 50% less healing taken",
        "Dreamfall: Nature damage to the whole raid every 2 s",
        "Silken Tomb: cocoons that hold players",
        "Savage Slam: charges a player and hits around them",
        "Dreadful Screech: fears players",
        "Convoke the Spirits: spirits chase a player and explode",
        "Assimilation: pools that damage players and heal the boss",
        "Chain Lightning: lightning that jumps from player to player",
      ],
    },
    ref: "https://conquestcapped.com/guides/wow-forever/the-wild-king/",
    at: "2026-12-19",
    unsure: true,
  },

  /* ---------- Onyxia's Lair ---------- */
  "ony:onyxia": {
    fr: {
      phases: ["Au sol jusqu'à 65 %", "En vol jusqu'à 40 %", "Au sol jusqu'à la fin"],
      tank: [
        "Tiens Onyxia au mur du fond : toi dos au mur, sa tête vers toi, sa queue vers l'entrée",
        "Second tank : reste deuxième en menace, Knock Away fait perdre de la menace au tank",
        "Phase 2 : ramasse les whelps de ton côté de la salle",
        "Phase 3 : reprends-la vite à l'atterrissage, avec Fear Ward ou Tremor Totem contre la peur",
      ],
      heal: [
        "Phase 2 : écarte-toi des autres, Fireball touche aussi les voisins de sa cible",
        "Phase 3 : prévois la peur de Bellowing Roar et les dégâts de la lave",
        "Phase 2 : ne soigne pas le tank trop tôt, tu attirerais les whelps",
      ],
      melee: [
        "Reste sur ses flancs : jamais devant (Flame Breath, Cleave, Wing Buffet) ni derrière (Tail Sweep)",
        "Phase 2 : frappe les whelps une fois que les tanks les tiennent",
        "Phase 3 : ne frappe pas avant que le tank l'ait reprise",
        "Phase 3 : reste hors des fissures du sol",
      ],
      ranged: [
        "Phase 2 : sors tout de suite du chemin de Deep Breath, plus loin que tu ne crois",
        "Phase 2 : écarte-toi des autres pour Fireball et frappe Onyxia",
        "Phase 3 : attends que le tank l'ait reprise et reste hors des fissures",
      ],
      spells: [
        "Flame Breath : cône de feu devant elle",
        "Cleave : frappe le tank et ceux qui sont devant elle",
        "Wing Buffet : dégâts et projection devant elle",
        "Tail Sweep : dégâts et projection derrière elle",
        "Knock Away : projette le tank et réduit sa menace",
        "Fireball : boule de feu sur un joueur, touche aussi ses voisins",
        "Deep Breath : en vol, traverse la salle en ligne droite, dégâts énormes",
        "Bellowing Roar : peur sur tout le raid, puis la lave jaillit des fissures",
      ],
    },
    en: {
      phases: ["On the ground until 65%", "In the air until 40%", "On the ground to the end"],
      tank: [
        "Hold Onyxia at the back wall: your back to the wall, her head toward you, her tail toward the entrance",
        "Off-tank: stay second on threat, Knock Away cuts the main tank's threat",
        "Phase 2: pick up the whelps on your side of the room",
        "Phase 3: grab her fast when she lands, with Fear Ward or Tremor Totem against the fear",
      ],
      heal: [
        "Phase 2: spread out, Fireball also hits the players next to its target",
        "Phase 3: plan for the Bellowing Roar fear and the lava damage",
        "Phase 2: don't heal the tank too early, you would pull the whelps",
      ],
      melee: [
        "Stay on her flanks: never in front (Flame Breath, Cleave, Wing Buffet) or behind (Tail Sweep)",
        "Phase 2: hit the whelps once the tanks hold them",
        "Phase 3: don't attack until the tank has her back",
        "Phase 3: stay off the cracks in the floor",
      ],
      ranged: [
        "Phase 2: get out of the Deep Breath path at once, farther than you think",
        "Phase 2: spread out for Fireball and keep hitting Onyxia",
        "Phase 3: wait until the tank has her back and stay off the cracks",
      ],
      spells: [
        "Flame Breath: fire cone in front of her",
        "Cleave: hits the tank and anyone in front of her",
        "Wing Buffet: damage and knockback in front of her",
        "Tail Sweep: damage and knockback behind her",
        "Knock Away: knocks the tank back and lowers their threat",
        "Fireball: fireball on a player, also hits those next to them",
        "Deep Breath: in the air, she crosses the room in a straight line, huge damage",
        "Bellowing Roar: fears the whole raid, then lava bursts from the cracks",
      ],
    },
    ref: "https://www.method.gg/wow-forever/raids/onyxias-lair/onyxia",
    at: "2026-12-19",
    unsure: true,
  },
};

const EMPTY_TACTIC: Tactic = { phases: [], tank: [], heal: [], melee: [], ranged: [], spells: [] };

/** Texte d'une ligne de tactique : sans `;`, `|` ni retour à la ligne (séparateurs du format FRJ). */
const cleanLine = (s: string): string => s.replace(/[;|\r\n]+/g, " ").replace(/\s+/g, " ").trim();

/** Bloc de tactique nettoyé : lignes sans `;` ni `|` ni retour à la ligne, non vides, dans les plafonds. */
export function sanitizeTacticBlock(lines: string[], block: TacticBlock): string[] {
  const max = block === "spells" ? TACTIC_LIMITS.spells : TACTIC_LIMITS.points;
  return lines.map(cleanLine).filter(Boolean).slice(0, max).map(l => Array.from(l).slice(0, TACTIC_LIMITS.point).join("").trim());
}

/** Tactique de base dont les blocs retouchés (rôle ou sorts) sont remplacés ; les autres blocs et les phases restent. */
export function mergeTactic(base: Tactic | null, edits: Partial<Record<TacticBlock, string[]>>): Tactic {
  // Tableaux neufs : celui qui ajoute à la tactique rendue ne doit jamais toucher la base ni la tactique vide
  const src = base ?? EMPTY_TACTIC;
  const out: Tactic = { phases: [...src.phases], tank: [...src.tank], heal: [...src.heal], melee: [...src.melee], ranged: [...src.ranged], spells: [...src.spells] };
  for (const block of TACTIC_BLOCKS) {
    const edit = edits[block];
    if (edit) out[block] = sanitizeTacticBlock(edit, block);
  }
  return out;
}

/* ---------- Fichier Lua généré ---------- */

/** Chaîne Lua entre guillemets (`\`, `"` et retours à la ligne échappés). */
const q = (s: string): string => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r/g, "\\r").replace(/\n/g, "\\n")}"`;
const list = (xs: string[]): string => `{ ${xs.map(q).join(", ")} }`;
const nums = (xs: number[]): string => `{ ${xs.join(", ")} }`;

/**
 * Feuilles de carte d'un raid : `{ { name, w, h, tiles = { { file, x, y, w, h, rot }, … } }, … }` (`{}` sans feuille).
 * `rot` : 0 ou 90 (degrés, sens horaire) ; voir `MapTile` pour les coordonnées de texture d'une tuile tournée.
 */
export function sheetsLua(sheets: MapSheet[]): string {
  if (sheets.length === 0) return "{}";
  const tile = (t: MapTile) => `{ file = ${t.file}, x = ${t.x}, y = ${t.y}, w = ${t.w}, h = ${t.h}, rot = ${t.rot} }`;
  return `{ ${sheets.map(s => `{ name = ${q(s.name)}, w = ${s.w}, h = ${s.h}, tiles = { ${s.tiles.map(tile).join(", ")} } }`).join(", ")} }`;
}

function tacticLua(t: Tactic): string {
  return `{ ${(["phases", ...TACTIC_BLOCKS] as const).map(k => `${k} = ${list(t[k])}`).join(", ")} }`;
}

/** Contenu de `addon/ForeverRoster/JournalData.lua` : boss, butin et tactiques de base des trois raids. */
export function journalLua(): string {
  const out: string[] = [
    "-- Fichier généré par packages/game-data (journal.ts) : ne pas modifier à la main.",
    "local _, ns = ...",
    "",
    "ns.JournalData = { raids = {",
  ];
  for (const raidKey of JOURNAL_RAIDS) {
    const inst = RAID_INSTANCES.find(i => i.key === raidKey)!;
    const mapId = instanceMapId(inst.name);
    out.push(`  { key = ${q(raidKey)}, name = ${q(inst.name)},${mapId === null ? "" : ` mapId = ${mapId},`} bosses = {`);
    for (const boss of journalBosses(raidKey)) {
      const tactic = BASE_TACTICS[boss.key];
      const t = tactic
        ? `, tactic = { fr = ${tacticLua(tactic.fr)}, en = ${tacticLua(tactic.en)}, ref = ${q(tactic.ref)}, at = ${q(tactic.at)}, unsure = ${tactic.unsure ? "true" : "false"} }`
        : "";
      out.push(`    { key = ${q(boss.key)}, name = ${q(boss.name)}, encounterId = ${boss.encounterId ?? "nil"}, npcIds = ${nums(boss.npcIds)}, aliases = ${list(boss.aliases)}, loot = ${nums(boss.loot)}${t} },`);
    }
    out.push(`  }, sheets = ${sheetsLua(JOURNAL_SHEETS[raidKey] ?? [])} },`);
  }
  out.push("} }", "");
  return out.join("\n");
}
