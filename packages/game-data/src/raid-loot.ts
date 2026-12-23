import type { BisSource } from "./bis";

/**
 * Butin des nouveaux raids de Forever (ouverts le 09/12/2026) : Barrow Deeps, Hyjal Summit et le nouvel Onyxia.
 * Relevé du 10/12/2026 recoupé avec le cache du jeu de Flo, complété le 14/12/2026, le 21/12/2026 (Method, boss derrière la porte de Barrow Deeps) et le 23/12/2026 (Umbrinoth ; rapport : projet, `claude/butin-raids-rapport.md`) :
 * CoachCarry (numéros et boss), wowtbc.gg (noms par boss), Umbral Market (données du serveur). Règle : rien sans
 * référence, rien sans numéro ; la base du jeu l'emporte toujours, une correction d'admin l'emporte sur tout.
 * Mis à jour par la tâche du lundi « Provenances BiS Forever Roster ».
 */

export type TokenFamily = "Warden" | "Sentinel" | "Harbinger";
export type TokenSlot = "Head" | "Shoulder" | "Chest" | "Hands" | "Legs" | "Feet";

/** Butin des boss (boss "" : trash). Les jetons et les pièces de set n'y sont pas (RAID_TOKENS, TIER1_SETS). */
export const RAID_LOOT: { instance: string; boss: string; ref: string; items: number[] }[] = [
  { instance: "Barrow Deeps", boss: "Chillhowl", ref: "https://coachcarry.com/blog/wow-forever-barrow-deeps-loot", items: [
    279493, // Chillhowl's Dominion
    278555, // Deepscar Knucklebreaker
    278611, // Legguards of Bitter Cold
    278657, // Deepwell Armguards
    278607, // Auroral Epaulets
    278615, // Crown of the Hollow Queen
    278616, // Winterhide Cinch
    278656, // Snowrunners
    278666, // Crystalstring Hornbow
    18204, // Eskhandar's Pelt
  ] },
  { instance: "Barrow Deeps", boss: "Khalith the Dreadspinner", ref: "https://coachcarry.com/blog/wow-forever-barrow-deeps-loot", items: [
    278664, // Gallowsbough
    278934, // Dreadspun Legwraps
    278936, // Mask of the Dreadmother
    278938, // Venomclasp Gauntlets
    278939, // The Hanging Thread
    278942, // Gravesilk Mantle
    279496, // Broodweaver's Sabatons
    278659, // Webwoven Sash
    278660, // Twin Fang Mantle
    278935, // Scarletfang Vest
  ] },
  { instance: "Barrow Deeps", boss: "Amethrax", ref: "https://coachcarry.com/blog/wow-forever-barrow-deeps-loot", items: [
    278914, // Crystalheart Skullcap
    278918, // Gemcutter's Grips
    278920, // Talusguard Legplates
    278921, // Ring of Violet Diamonds
    278614, // Strataspike
    278658, // Crystalline Rampart
    278662, // Garb of Endless Gleam
    278919, // Pulsewalker Boots
    279494, // Vambraces of Echoing Stone
    278663, // Cabochon-Stitched Leggings
  ] },
  { instance: "Barrow Deeps", boss: "Elder Tangleclaw", ref: "https://coachcarry.com/blog/wow-forever-barrow-deeps-loot", items: [
    278668, // The Tangleclaw
    278669, // Blackmaw Chopper
    278958, // Greatbear Legguards
    278960, // Crown of the Blackmaw
    278962, // Omenfur Pelt
    278963, // Totem of Elders
    279497, // Warbelt of the Wildlord
    278947, // Hands of the Ancestors
    278961, // Earthshaker Sabatons
    278959, // Skyhowl Spaulder
  ] },
  { instance: "Barrow Deeps", boss: "Well of Sorrow", ref: "https://coachcarry.com/blog/wow-forever-barrow-deeps-loot", items: [
    278932, // Undertow Legplates
    278661, // Hexcalibur
    278933, // Riptide Pendant
    278931, // Breastplate of the Drowned Moon
    279495, // Leggings of Overwhelming Power
    278667, // Sorrow's Reflection
    278927, // Purified Loop
    278928, // Manaflow Bracers
    278929, // Moonmist Mask
    278930, // Stillwater Striders
  ] },
  // Relevé du 21/12/2026 : boss derrière la porte, Method (19/12, numéros Wowhead) ; wowtbc.gg donne les mêmes listes (sauf Doomwarden Spaulders, Method seul)
  { instance: "Barrow Deeps", boss: "Del'lynar Songwood", ref: "https://www.method.gg/wow-forever/all-wow-forever-phase-1-raid-loot-hyjal-summit-the-barrow-deeps-and-onyxias-lair", items: [
    278940, // Circlet of Preserved Moments
    278943, // Bracers of Elsewhere
    278971, // Gloves of Distant Self
    278941, // Songwood Grasps
    278937, // Flickerstep Treads
    279499, // Paradox Band
    278945, // The Uncertain Circle
    278975, // Inverted Stopwatch
    278671, // Parallax
    278665, // Riftbite
  ] },
  { instance: "Barrow Deeps", boss: "Ravus and Darlissa", ref: "https://www.method.gg/wow-forever/all-wow-forever-phase-1-raid-loot-hyjal-summit-the-barrow-deeps-and-onyxias-lair", items: [
    279498, // Locket of Forbidden Love
    278968, // Mantle of Desire
    278964, // Darlissa's Embrace
    278965, // Lover's Guile
    278916, // Waistguard of Hidden Splendor
    278967, // Kilt of Eternal Devotion
    278556, // Sayaadstep Sandals
    278966, // Footpads of Secret Trysts
    278670, // Edge of Obsession
    278969, // Idol of Primal Attraction
  ] },
  { instance: "Barrow Deeps", boss: "Sonya Darkhallow", ref: "https://www.method.gg/wow-forever/all-wow-forever-phase-1-raid-loot-hyjal-summit-the-barrow-deeps-and-onyxias-lair", items: [
    278980, // Hunter's Trophy
    278987, // Doomwarden Spaulders
    278979, // Warden's Resolve
    278977, // Nightwarden Bindings
    278978, // Bracers of Unending Watch
    279503, // Talons of the Iron Raven
    278944, // Waistguard of the Inexorable
    278976, // Footpads of Final Judgment
    278981, // Signet of Darkhallow
    276786, // Quel'Shalla, the Perfect Darkness
    269027, // Sonya's Darkened Glaive
    278957, // Buriza-Do Kyanon
  ] },
  // Relevé du 23/12/2026 : boss caché (9e). Page de Method (22/12), recoupée avec AtlasLoot Forever (22 objets sur 23 ; il
  // laisse Pauldrons of Shattered Summits sans boss) et BiS Planner (22 sur 23, sans Worldbreaker Belt). Laissé de côté :
  // Armplates of Dominion (278685), donné par BiS Planner et ConquestCapped seulement.
  { instance: "Barrow Deeps", boss: "Umbrinoth", ref: "https://www.method.gg/wow-forever/raids/the-barrow-deeps/umbrinoth", items: [
    278913, // Umbrinoth's Heart
    278946, // Deepburn Mantle
    278922, // Legion Commander Mantle
    278925, // Skullforged Pauldrons
    278613, // Pit Lord Pauldrons
    278915, // Pauldrons of Shattered Summits
    278917, // Drape of the Black March
    278608, // Demonhide Harness
    278956, // Doomseer Breastplate
    278973, // Warhide Vest
    278923, // Grips of Tortured Worlds
    278924, // Mooncrusher Handguards
    278655, // Felclaw Gauntlets
    278988, // Legionmaster's Handgrips
    278986, // Defiance Waistcord
    278951, // Darklash Girdle
    278926, // Fallen World Girdle
    278989, // Worldbreaker Belt
    278970, // Legwraps of Gathering Flame
    278990, // Left Tusk of Umbrinoth
    280573, // Right Tusk of Umbrinoth
    278678, // Drazhuul, Harvester of Empires
    278985, // Felbrand
  ] },
  // Relevé du 21/12/2026 : trash, Method et wowtbc.gg
  { instance: "Barrow Deeps", boss: "", ref: "https://www.method.gg/wow-forever/all-wow-forever-phase-1-raid-loot-hyjal-summit-the-barrow-deeps-and-onyxias-lair", items: [
    278991, // Ancient Verdict
  ] },
  { instance: "Barrow Deeps", boss: "", ref: "https://coachcarry.com/blog/wow-forever-barrow-deeps-loot", items: [
    278992, // Barrow Bastion
    279512, // Ring of Feral Hunger
    279511, // Rootsilk Cuffs
  ] },
  { instance: "Hyjal Summit", boss: "Bandalar", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278202, // Dreampiercer
    278203, // Moonwoven Leggings
    278204, // Wildkeeper's Cord
    278205, // Longwatch Handguards
    278206, // Dreamcaller's Visage
    278207, // Ironoak Breastplate
    278208, // Seed of Eternity
    278209, // Bandalar's Grasp
    278210, // Moonwake Bands
    278211, // Grovewalker Treads
    278212, // Mantle of the Greatstag
    278509, // Vest of the Lightless Sky
    278519, // Votive Ring
    278496, // Starbreaker Gauntlets
    278215, // Drape of the Black Thorn
    278513, // Belt of Fallen Kingdoms
    278214, // Rootbreaker Boots
    278213, // Stormroot Bindings
  ] },
  // CoachCarry le range parmi les objets sans boss confirmé ; wowtbc.gg le donne à Bandalar (relevé du 14/12/2026)
  { instance: "Hyjal Summit", boss: "Bandalar", ref: "https://wowtbc.gg/warcraftforever/loot-tables/raids/hyjal-summit/", items: [
    18202, // Eskhandar's Left Claw
  ] },
  { instance: "Hyjal Summit", boss: "Ancient of Decay", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278251, // Blightbark Hauberk
    279485, // Gloves of Unbound Thought
    278217, // Wyr'raendor, the Rotcleaver
    278271, // Seed of Unreason
    278270, // Decayer's Drape
    278247, // Hood of Twisted Renewal
    279484, // Shawl of the Seventh Vision
    278236, // Robe of Withered Boughs
    278237, // Mask of Festering Madness
    278250, // Sporebloom Bracers
    278248, // Leggings of Forgotten Duty
    278511, // Kaldorei Resistance Leggings
    278238, // Thornrot Treads
    279486, // Dynastic Breastplate
    278239, // Grips of Fading Life
    278253, // Fallen Grove Sabatons
    278497, // Cord of Ancient Burden
    278216, // Bulwark of Lost Seasons
  ] },
  { instance: "Hyjal Summit", boss: "Ancient of Decay", ref: "https://umbralmarket.com/forever/guides/hyjal-summit", items: [
    278240, // Rootbound Girdle
  ] },
  { instance: "Hyjal Summit", boss: "Time-Lost Battalion", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278264, // Vaelorian's Clutches
    278266, // Legionstriders
    278267, // Legguards of the Last Stand
    278269, // Basaltus' Seal
    278526, // Pauldrons of Zin-Azshari
    278520, // Moonscribe Trousers
    278256, // Belt of Endless Marches
    278257, // Spiritbound Wristguards
    279489, // Starcaller Cord
    278218, // Rumination
    278260, // Wraithfang Knives
    278259, // Phantom Commander Cloak
    278254, // Footwraps of the Fallen Watch
    278255, // Echoesworn Brigandine
    278258, // Greathelm of the Colossus
    278263, // Spritewing Mantle
    278268, // Girdle of Living Granite
    278498, // Astraea's Promise
    278539, // Astral Veil
  ] },
  { instance: "Hyjal Summit", boss: "Sylvestris Dusksong", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278278, // Libram of the Wild Sky
    278272, // Belt of Restorative Gales
    278294, // Dusksong Dungarees
    278273, // Roostkeeper's Visage
    278220, // Stormwraith's Talon
    278219, // Featherstorm Longbow
    278546, // Shockseed Amulet
    278280, // Tempestwing Circlet
    278275, // Cuirass of the Broken Oath
    18203, // Eskhandar's Right Claw
    278277, // Huntmaster's Gauntlets
    278295, // Girdle of Soothing Winds
    278296, // Aerieguard Breastplate
    278274, // Summitrider Footpads
    278297, // Thundercrest Pauldrons
    278298, // Skywarden Pendant
    278537, // Great-Horn Gauntlets
    278547, // Nighthunt Signet
  ] },
  // Relevé du 21/12/2026 : Method (19/12, numéros Wowhead), recoupé avec wowtbc.gg
  { instance: "Hyjal Summit", boss: "Sylvestris Dusksong", ref: "https://www.method.gg/wow-forever/all-wow-forever-phase-1-raid-loot-hyjal-summit-the-barrow-deeps-and-onyxias-lair", items: [
    278499, // Kindred Bands
  ] },
  { instance: "Hyjal Summit", boss: "Old Gloomlurker", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278226, // Wand of Forgotten Wails
    278227, // Dreadmire Hatchet
    278413, // Mirewoven Mitts
    278414, // Miststalker Leggings
    278416, // Belt of Faded Steps
    278417, // Helm of the Murkwatch
    278418, // Suffocating Gauntlets
    278419, // Old Gloomlurker Eye
    278420, // Robe of Unseen Whispers
    278421, // Spaulders of Lost Paths
    278422, // Gloomhide Chestguard
    278424, // Girdle of the Drowned
    278425, // Patient Terror Pauldrons
    278426, // Gloomrunner's Ring
    278514, // Shroud of Bygone Thrones
    278510, // Thunderwake Handguards
    278508, // Last Seer's Handwraps
    278503, // Boots of Hidden Tracks
  ] },
  { instance: "Hyjal Summit", boss: "Gharalis the Abyssal", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278504, // Gharalis' Nightmare
    278228, // Halberd of Regret
    278428, // Cincture of Possession
    278430, // Rothide Handguards
    278431, // Pauldrons of the Hollow God
    278432, // Helm of the Empty Vessel
    278433, // Loop of Lingering Echoes
    278434, // Specterskin Bracers
    278435, // Bands of the Abyss
    278436, // Leggings of Borrowed Flesh
    278438, // Soulwake Gauntlets
    278439, // Monolith Sabatons
    278440, // Totem of The Undergrove
    278442, // Sunken Spaulders
    279491, // Stagspeaker Sash
    280206, // Abysswalker Greathammer
    279492, // Boots of Gentle Rain
    278545, // Dawnbloom Bracers
    278441, // Dreamless Sky Epaulets
  ] },
  { instance: "Hyjal Summit", boss: "Kathris the Haunted", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278449, // Tunic of the Restless
    278450, // Phantomspeaker Mask
    278463, // Shriekstep Slippers
    278445, // Vambraces of Bound Spirit
    278453, // Whisperchain Amulet
    278229, // Soulrip Staff
    278474, // Legplates of Mourning
    278505, // Shackles of Lost Sisters
  ] },
  { instance: "Hyjal Summit", boss: "Anara Chillwind", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278299, // Robe of Veiled Stars
    278301, // Phasewalkers
    278302, // Crown of the Crescent Hunt
    278303, // Shattering Star Girdle
    278304, // Prism of Duality
    278305, // Wand of Pale Light
    278306, // Moonstep Slippers
    278309, // Starfall Leggings
    278500, // Convergence Plate
    278221, // Eventide Blade
    278311, // Ring of Last Light
    278307, // Starshaper Vestments
    278300, // Astral Bindings
    278524, // Moon Guard Warhelm
    278310, // Gauntlets of Lunar Resolve
    278308, // Moonsplitter Cord
    278538, // Oath of Elune
  ] },
  // Relevé du 21/12/2026 : Method (19/12, numéros Wowhead), recoupé avec wowtbc.gg
  { instance: "Hyjal Summit", boss: "Anara Chillwind", ref: "https://www.method.gg/wow-forever/all-wow-forever-phase-1-raid-loot-hyjal-summit-the-barrow-deeps-and-onyxias-lair", items: [
    279487, // Shoulders of the First Priestess
    278540, // Starlight Throwing Knives
  ] },
  { instance: "Hyjal Summit", boss: "Elder Minderel", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278312, // Frozen Shoulderpads
    278480, // Foreststalker Treads
    278542, // Dreamsap Wristguards
    278313, // Cowl of Winter's Grace
    278541, // Vest of Unshackled Beasts
    278320, // Waistband of Ala'ro
    278317, // Shroud of Vitality
    278318, // Headdress of Enduring Faith
    278319, // Leggings of the White Summit
    278314, // Chain of the Dark Elder
    278315, // Helm of the Unbreakable
    278316, // Froststride Sabatons
    278501, // Blackthorne Boots
    278222, // Beastbreaker
  ] },
  // Relevé du 21/12/2026 : Method (19/12, numéros Wowhead), recoupé avec wowtbc.gg
  { instance: "Hyjal Summit", boss: "Elder Minderel", ref: "https://www.method.gg/wow-forever/all-wow-forever-phase-1-raid-loot-hyjal-summit-the-barrow-deeps-and-onyxias-lair", items: [
    278323, // Great Bear's Mark
    278544, // Wildfang Chainmail
    278321, // Snowdrift Bindings
    278322, // Bearclaw Bracers
    278223, // Fang of the Forlorn
  ] },
  { instance: "Hyjal Summit", boss: "Tracker Stillwind", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278224, // Yjn'raathma, Sword of the Still Wind
    278451, // Crown of Vigilance
    278389, // Wildweave Pants
    278412, // Cloak of the Unerring
    278390, // Godhunter Grips
    278502, // Stillwind's Bindings
    278410, // Spaulders of the King's Hunt
  ] },
  // Relevé du 21/12/2026 : Method (19/12, numéros Wowhead), recoupé avec wowtbc.gg
  { instance: "Hyjal Summit", boss: "Tracker Stillwind", ref: "https://www.method.gg/wow-forever/all-wow-forever-phase-1-raid-loot-hyjal-summit-the-barrow-deeps-and-onyxias-lair", items: [
    278393, // Primeval Beast Girdle
  ] },
  { instance: "Hyjal Summit", boss: "Council of Thorns", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278443, // Leggings of Ancient Council
    278456, // Rootbinder's Boots
    278455, // Footwraps of Serenity
    278506, // Ring of Root and Star
    279490, // Vanguard Greathelm
    279488, // Nightsaber Leggings
  ] },
  // Relevé du 21/12/2026 : Method (19/12, numéros Wowhead), recoupé avec wowtbc.gg ; Legplates of Predatory Instinct : Council of Thorns chez Method et wowtbc.gg (CoachCarry : Tracker Stillwind)
  { instance: "Hyjal Summit", boss: "Council of Thorns", ref: "https://www.method.gg/wow-forever/all-wow-forever-phase-1-raid-loot-hyjal-summit-the-barrow-deeps-and-onyxias-lair", items: [
    278457, // Starsong Circlet
    278446, // Cloak of the Verdant Conclave
    278458, // Bracers of Natural Order
    278407, // Gloves of Flourishing Grace
    278392, // Grovemender's Cinch
    278408, // Chaps of Faded Reverie
    278409, // Ashleaf Treads
    278522, // Footpads of the Sisterhood
    278459, // Direclaw Greaves
    278454, // Astralthorn Dagger
    278447, // Sacred Glade Talwar
    278460, // Idol of the Wild Court
    278411, // Legplates of Predatory Instinct
  ] },
  { instance: "Hyjal Summit", boss: "Nythus the Dreambound", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    278464, // Gloves of Bitter Service
    278405, // Despair's End
    278475, // Gorget of Remorse
    278429, // Dreambound Husk
    278473, // Sky-Shorn Bracers
    278394, // Drake Root Pauldrons
    278395, // Band of the Bound Wyrm
    278461, // Secare'alas, Edge of Shattering Skies
  ] },
  // Relevé du 21/12/2026 : Method (19/12, numéros Wowhead), recoupé avec wowtbc.gg
  { instance: "Hyjal Summit", boss: "Nythus the Dreambound", ref: "https://www.method.gg/wow-forever/all-wow-forever-phase-1-raid-loot-hyjal-summit-the-barrow-deeps-and-onyxias-lair", items: [
    278452, // Warplate of Burden
    278507, // Dream Prison Shackles
    278448, // Lucid Slumber Leggings
    278444, // Boots of Emerald Lightning
    278476, // Bark of the Scale
    266152, // Bough of the World Tree
    266151, // Twisted Bough of the World Tree
  ] },
  { instance: "Hyjal Summit", boss: "The Wild King", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    280213, // Darkened Apotheosis Signet
    278477, // Sorlandris, Branch of a Thousand Shapes
    278488, // Thaloruun, Crown of the Wild King
  ] },
  // Relevé du 21/12/2026 : Method (19/12, numéros Wowhead), recoupé avec wowtbc.gg
  { instance: "Hyjal Summit", boss: "The Wild King", ref: "https://www.method.gg/wow-forever/all-wow-forever-phase-1-raid-loot-hyjal-summit-the-barrow-deeps-and-onyxias-lair", items: [
    278495, // King's Covenant
    279482, // Mantle of Malignant Ascension
    278481, // Final Bloom Spaulders
    280205, // Cloak of Wild Majesty
    280210, // Ritualforged Breastplate
    280208, // Bracers of the Unmade King
    280211, // Bracers of Borrowed Power
    280209, // Gloves of Stolen Divinity
    278486, // Mortal King Legguards
    280212, // Band of Fallen Ambition
    291869, // Wild God's Blessing
    278487, // Wild God's Favor
    280207, // Amalgamation Splitter
    278478, // Temerabor, Greatsword of Reckoning
    278427, // Worldspine Maul
  ] },
  { instance: "Hyjal Summit", boss: "", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot", items: [
    279513, // Dream's Divide
    279514, // Springtide Sash
    279515, // Howling Peak Helm
    279516, // Overgrowth Leggings
    279517, // Frost Giant Belt
    279518, // Nordrassil's Ward
  ] },
  { instance: "Onyxia's Lair", boss: "Onyxia", ref: "https://coachcarry.com/blog/wow-forever-onyxia-lair-loot", items: [
    17064, // Shard of the Scale
    17068, // Deathbringer
    17075, // Vis'kag the Bloodletter
    228166, // Key to the Kingdom
    278548, // Sash of the Broodmother
    278549, // Bracers of Royal Authority
    278550, // Regent's Veil
    278551, // Matron's Call
    278552, // Grips of Influence
    278553, // Prestor's Stride
    228162, // Deceit
    228165, // Dragonslayer's Javelin
    18205, // Eskhandar's Collar
    17078, // Sapphiron Drape
    279047, // Black Court Bindings
    18813, // Ring of Binding
    17067, // Ancient Cornerstone Grimoire
  ] },
];

const TOKEN_REF = "https://coachcarry.com/blog/wow-forever-raid-loot-tables";
const TOKEN_NAME: Record<TokenSlot, string> = { Head: "Helm", Shoulder: "Pauldrons", Chest: "Chestguard", Hands: "Gloves", Legs: "Leggings", Feet: "Boots" };
/** Boss qui donne chaque jeton, et la page qui l'affirme si ce n'est pas TOKEN_REF (tous connus au 21/12). */
const TOKEN_BOSS: Partial<Record<TokenSlot, { instance: string; boss: string; ref?: string }>> = {
  Head: { instance: "Onyxia's Lair", boss: "Onyxia" },
  Shoulder: { instance: "Hyjal Summit", boss: "Kathris the Haunted" },
  // Relevé du 14/12/2026 : CoachCarry (table de The Wild King, numéros 279024–279026), wowtbc.gg et Umbral Market d'accord
  Chest: { instance: "Hyjal Summit", boss: "The Wild King", ref: "https://coachcarry.com/blog/wow-forever-hyjal-summit-loot" },
  Feet: { instance: "Hyjal Summit", boss: "Tracker Stillwind" },
  // Relevé du 21/12/2026 : Method (19/12, numéros 279034–279039 dans les tables de ces boss) et wowtbc.gg d'accord
  Hands: { instance: "Barrow Deeps", boss: "Ravus and Darlissa", ref: "https://www.method.gg/wow-forever/all-wow-forever-phase-1-raid-loot-hyjal-summit-the-barrow-deeps-and-onyxias-lair" },
  Legs: { instance: "Barrow Deeps", boss: "Sonya Darkhallow", ref: "https://www.method.gg/wow-forever/all-wow-forever-phase-1-raid-loot-hyjal-summit-the-barrow-deeps-and-onyxias-lair" },
};
/** Premier numéro de chaque emplacement : Warden, puis Sentinel, puis Harbinger. */
const TOKEN_FIRST: Record<TokenSlot, number> = { Chest: 279024, Shoulder: 279028, Head: 279031, Hands: 279034, Legs: 279037, Feet: 279040 };
const FAMILIES: TokenFamily[] = ["Warden", "Sentinel", "Harbinger"];

/** Jetons du Tier 1 (« Corrupted Helm of the Warden »…), par numéro. Familles : Warden (druide, chasseur, mage), Sentinel (paladin, prêtre, voleur), Harbinger (chaman, démoniste, guerrier). */
export const RAID_TOKENS: Record<number, { name: string; family: TokenFamily; slot: TokenSlot; instance?: string; boss?: string; ref: string }> = Object.fromEntries(
  (Object.keys(TOKEN_FIRST) as TokenSlot[]).flatMap(slot => FAMILIES.map((family, i) => {
    const b = TOKEN_BOSS[slot];
    return [TOKEN_FIRST[slot] + i, {
      name: `Corrupted ${TOKEN_NAME[slot]} of the ${family}`, family, slot, ...(b ? { instance: b.instance, boss: b.boss } : {}), ref: b?.ref ?? TOKEN_REF,
    }];
  })),
);

/** Les 18 sets du Tier 1 (sets 2098 à 2115 du jeu, cache de Flo du 10/12) : six pièces, échangées contre les jetons de leur famille. */
export const TIER1_SETS: { id: number; name: string; family: TokenFamily; items: number[] }[] = [
  { id: 2098, name: "Manaflare", family: "Warden", items: [280450, 280451, 280452, 280453, 280454, 280455] },
  { id: 2099, name: "Grimstitch", family: "Sentinel", items: [280872, 280875, 280876, 280877, 280878, 280879] },
  { id: 2100, name: "Demonheart", family: "Harbinger", items: [280882, 280883, 280886, 280887, 280888, 280889] },
  { id: 2101, name: "Wildstalker", family: "Warden", items: [280893, 280894, 280895, 280896, 280897, 280898] },
  { id: 2102, name: "Glory", family: "Harbinger", items: [280899, 280900, 280901, 280902, 280903, 280904] },
  { id: 2103, name: "Glory", family: "Harbinger", items: [280905, 280906, 280907, 280908, 280909, 280910] },
  { id: 2104, name: "Conviction", family: "Sentinel", items: [280912, 280913, 280914, 280915, 280917, 280918] },
  { id: 2105, name: "Conviction", family: "Sentinel", items: [280919, 280920, 280921, 280922, 280923, 280924] },
  { id: 2106, name: "Justice", family: "Sentinel", items: [280925, 280926, 280927, 280928, 280929, 280930] },
  { id: 2107, name: "Justice", family: "Sentinel", items: [280931, 280932, 280933, 280934, 280935, 280936] },
  { id: 2108, name: "Justice", family: "Sentinel", items: [280937, 280938, 280939, 280940, 280941, 280942] },
  { id: 2109, name: "Spiritcaller", family: "Harbinger", items: [280944, 280945, 280947, 280949, 280950, 280951] },
  { id: 2110, name: "Spiritcaller", family: "Harbinger", items: [280952, 280953, 280954, 280955, 280956, 280957] },
  { id: 2111, name: "Spiritcaller", family: "Harbinger", items: [280958, 280959, 280960, 280961, 280962, 280963] },
  { id: 2112, name: "Grovekeeper", family: "Warden", items: [280965, 280967, 280971, 280974, 280976, 280977] },
  { id: 2113, name: "Grovekeeper", family: "Warden", items: [280986, 280987, 280988, 280989, 280990, 280991] },
  { id: 2114, name: "Grovekeeper", family: "Warden", items: [280998, 280999, 281000, 281001, 281002, 281003] },
  { id: 2115, name: "Grovekeeper", family: "Warden", items: [280992, 280993, 280994, 280995, 280996, 280997] },
];

const LOOT_BY_ITEM = new Map(RAID_LOOT.flatMap(e => e.items.map(id => [id, e] as const)));
const SET_BY_ITEM = new Map(TIER1_SETS.flatMap(s => s.items.map(id => [id, s] as const)));
/** Emplacement du jeton d'après l'InventoryType de la pièce (5 plastron et 20 robe : torse). */
const SLOT_OF: Record<number, TokenSlot> = { 1: "Head", 3: "Shoulder", 5: "Chest", 20: "Chest", 10: "Hands", 7: "Legs", 8: "Feet" };

/** Provenance relevée d'un objet de boss (ou de trash) des nouveaux raids ; null : pas dans la table. */
export function raidSource(itemId: number): BisSource | null {
  const e = LOOT_BY_ITEM.get(itemId);
  if (!e) return null;
  return { kind: "raid", where: e.instance, ...(e.boss ? { npc: e.boss } : {}), ref: e.ref };
}

/** Provenance d'une pièce du Tier 1 : le jeton de sa famille pour son emplacement, et le boss qui le donne s'il est connu. */
export function tierSource(itemId: number, inventoryType: number): BisSource | null {
  const set = SET_BY_ITEM.get(itemId), slot = SLOT_OF[inventoryType];
  if (!set || !slot) return null;
  const token = RAID_TOKENS[TOKEN_FIRST[slot] + FAMILIES.indexOf(set.family)]!;
  return { kind: "raid", ...(token.instance ? { where: token.instance, npc: token.boss } : {}), token: token.name, ref: token.ref };
}
