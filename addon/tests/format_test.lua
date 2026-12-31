-- Tests hors jeu des formats d'échange : lua5.1 addon/tests/format_test.lua (depuis la racine du dépôt)
-- Le sceau des blocs envoyés au site (1.6.5) passe par la cryptographie de l'addon (SHA-256)
local ns = {}
assert(loadfile("addon/shared/Crypto.lua"))("ForeverRoster", ns)
local F = assert(loadfile("addon/ForeverRoster/Format.lua"))("ForeverRoster", ns)
local failures = 0
local function check(cond, msg) if not cond then failures = failures + 1 print("ÉCHEC : " .. msg) end end

-- FRR : export de compo du site
local raid, members = F.ParseFRR("FRR;1;4a1e;1794513600;Molten Core\r\nM;Tournicoti;DRUID;Tank;Feral Bear;1;1;present;site\nM;Bob;PRIEST;Heal;Holy Heal;0;0;tentative;discord\nEND;2\n")
check(raid and raid.name == "Molten Core" and raid.time == 1794513600, "en-tête FRR")
check(members and #members == 2 and members[1].group == 1 and members[2].source == "discord", "membres FRR")
-- Données des groupes (FRG v1) : un ou plusieurs groupes à la suite
local gs = F.ParseFRG("FRG;1;6f1c2a10-0000-4000-8000-000000000001;1791000000;Les Veilleurs\nR;7a1c2a10-0000-4000-8000-000000000002;1791100000;Molten Core;present;Greta\nR;8a1c2a10-0000-4000-8000-000000000003;0;Onyxia;;\nP;15090;Warbear Woolies;Greta,Sley;Tournicoti\nB;16866;Greta\nEND;4\nFRG;1;g2;1791000000;Autre\nP;15090;Warbear Woolies;Bob;\nEND;1")
local g = gs and gs[1]
check(gs and #gs == 2 and gs[2].name == "Autre", "deux groupes")
check(g and g.name == "Les Veilleurs" and #g.raids == 2, "groupe et raids")
check(g and g.raids[1].status == "present" and g.raids[1].char == "Greta" and g.raids[2].status == nil, "inscription du site")
check(g and g.patterns[15090] and #g.patterns[15090].wanted == 2 and g.patterns[15090].known[1] == "Tournicoti", "patrons suivis")
check(g and g.bis[16866] and g.bis[16866][1] == "Greta", "BiS recherchés")
check(not F.ParseFRG("FRG;1;x;0;G\nR;a;0;b;;\nEND;2"), "FRG tronqué refusé")
check(not F.ParseFRG("FRG;1;x;0;G\nEND;0\nFRG;1;y;0;H\nP;1;r;;\nEND;3"), "second groupe tronqué refusé")
check(not F.ParseFRG("FRR;1;x;0;Raid\nEND;0"), "une compo n'est pas un groupe")
-- Texte venu du site : les codes du jeu (« | » : couleurs, liens, textures) sont retirés
local evil = F.ParseFRG("FRG;1;g;0;|cffff0000Rouge|r |TInterface\\Icons\\X:0|t\nP;1;|Hitem:1|h[Faux]|h;Bob|r,Al;\nEND;1")
check(evil and not evil[1].name:find("|", 1, true) and not evil[1].patterns[1].recipe:find("|", 1, true) and evil[1].patterns[1].wanted[1] == "Bobr", "codes du jeu retirés")
local _, evilM = F.ParseFRR("FRR;1;x;0;Raid\nM;|cffffffffBob;DRUID;Tank;Feral Bear;1;1;present;site\nEND;1")
check(evilM and evilM[1].name == "cffffffffBob", "nom sans code du jeu")
local r3, m3 = F.ParseFRR("FRR;1;x;0;Raid\nM;Greta Coulé;DRUID;DPS;Feral Cat;1;1;present;site\nEND;1")
check(r3 and m3[1].name == "Greta", "nom de famille retiré pour le jeu")
local r2, err = F.ParseFRR("FRR;1;x;0;Raid\nM;A;MAGE;DPS;Frost;1;1;present;site\nEND;2")
check(r2 == nil and err:find("incomplet"), "export tronqué détecté")
local r3, err3 = F.ParseFRR("FRR;2;x;0;Raid\nEND;0")
check(r3 == nil and err3:find("Version"), "version inconnue refusée")
local r4 = F.ParseFRR("M;A;MAGE;DPS;Frost;1;1;present;site")
check(r4 == nil, "texte sans en-tête refusé")
local r5, m5 = F.ParseFRR("FRR;1;x;0;Raid vide\nEND;0")
check(r5 and #m5 == 0, "raid sans membre")

-- FRC : export du perso (sert aussi de jeu d'essai au test du site). En fin d'en-tête (1.6.2) : GUID et nom complet
local text = F.BuildFRC(
  { name = "Tournicoti", realm = "Forever EU", class = "DRUID", race = "Tauren", level = 60, faction = "Horde", time = 1790000000, addon = "0.1.0",
    guid = "Player-5826-0A1B2C3D", fullName = "Tournicoti Ventfeuille" },
  F.Compact({
    { "G", 1, 16866 }, { "G", 7, 15065 },
    { "P", "Leatherworking", 300, 300 }, { "P", "Skinning", 295, 300 }, { "P", "Cooking", 150, 225 }, { "P", "Unarmed", 300, 300 },
    { "R", "Leatherworking", "s2152" }, { "R", "Leatherworking", "i15065" },
    { "T", 104938, 5, 5, 5620, 2130, 16934, 0, 1089 }, { "T", 104939, 3, 5, 6220, 2130, 24894, 0, 1089 },
    { "T", 104940, 0, 3, 5620, 2730, 16947, 0, 1089 },
    { "G", 13, "piège;|cff" },
    -- Relais (1.6.3) : inscription faite en jeu par Greta, confiée à ce perso d'officier (Relay.lua, R.Lines)
    { "V", "6f1c2a10-0000-4000-8000-000000000001", "7a1c2a10-0000-4000-8000-000000000002", "late", "Greta", "Player-5826-0A1B2C3E", 1794000100 },
  }))
check(text:match("^FRC;2;Tournicoti;Forever EU;DRUID;Tauren;60;Horde;1790000000;0%.1%.0;Player%-5826%-0A1B2C3D;Tournicoti Ventfeuille\n"), "en-tête FRC (GUID et nom complet)")
check(text:find("\nG;1:16866,7:15065,13:piège  cff\n", 1, true), "équipement sur une ligne")
check(text:find("\nR;Leatherworking;i15065,s2152\n", 1, true), "patrons regroupés par métier")
check(text:find("\nT;1089;104938:5,104939:3\n", 1, true), "seulement les talents pris")
check(text:find("\nV;6f1c2a10-0000-4000-8000-000000000001;7a1c2a10-0000-4000-8000-000000000002;late;Greta;Player-5826-0A1B2C3E;1794000100\n", 1, true), "ligne V (inscription relayée) telle quelle")
check(text:match("\nEND;8;%x+$") and #text:match(";(%x+)$") == 16, "ligne END scellée")
check(text:find("piège  cff", 1, true), "« ; » et « | » retirés des valeurs")
local out = io.open("addon/tests/sample.frc", "w") out:write(text) out:close()
-- Sans GUID ni nom complet (relevé d'avant 1.6.2, valeur secrète) : les deux champs sont là, vides ; « ; » et « | » retirés
local bare = F.BuildFRC({ name = "Greta", realm = "Forever EU", class = "DRUID", race = "Tauren", level = 20, faction = "Horde", time = 1790000500, addon = "1.6.2" }, {})
check(bare:match("^FRC;2;Greta;Forever EU;DRUID;Tauren;20;Horde;1790000500;1%.6%.2;;\nEND;0;%x+$"), "en-tête FRC sans GUID ni nom complet : champs vides")
local evilFull = F.BuildFRC({ name = "Greta", realm = "Forever EU", guid = "Player-1-0A", fullName = "Greta;Cou|lé\nX" }, {})
check(evilFull:match("^FRC;2;Greta;Forever EU;;;0;;0;;Player%-1%-0A;Greta Cou lé X\nEND;0;%x+$"), "nom complet échappé")

-- Lot G : lignes hors du compte de END (réservations, officiers, consommables, fiches de boss, conseil, inscrits)
local lg = F.ParseFRG("FRG;1;g;1;G\nR;r1;2;Molten Core;;;council\nS;r1;19865;Gorrak:20,Vesper:0\nO;Thalwen,Brunehilde\nC;r1;13457;5;all;Fire Prot\nF;r1;1;672;11502,11503;Ragnaros\nT;r1;1;Tank principal;Grumdal;\nT;r1;1;Fils;;Groupes 3 et 4\nT;r9;1;Orpheline;;\nL;r1;Thalwen\nI;r1;Gorrak;DPS;melee\nEND;1")
local x = lg and lg[1]
check(x and x.raids[1].loot == "council", "mode de butin du raid")
check(x and x.reserves.r1[19865][1].name == "Gorrak" and x.reserves.r1[19865][1].bonus == 20 and x.reserves.r1[19865][2].bonus == 0, "réservations avec bonus")
check(x and x.officers[2] == "Brunehilde" and x.council.r1[1] == "Thalwen", "officiers et conseil du raid")
check(x and x.consumables.r1[1].itemId == 13457 and x.consumables.r1[1].n == 5 and x.consumables.r1[1].target == "all", "consommables")
check(x and x.bosses.r1[1].encounterId == 672 and x.bosses.r1[1].npcIds[2] == 11503 and #x.bosses.r1[1].rows == 2 and x.bosses.r1[1].rows[1].names[1] == "Grumdal", "fiche de boss")
check(x and x.roster.r1.Gorrak.role == "DPS" and F.Concerns("melee", x.roster.r1.Gorrak) and not F.Concerns("tank", x.roster.r1.Gorrak) and F.Concerns("all", nil), "inscrits et consommables concernés")
check(x and x.bosses.r1[1].version == 0 and x.bosses.r1[1].rows[1].ordered == false and #x.bosses.r1[1].strat == 0, "ancienne fiche : version 0, pas d'ordre, pas de rappel")
-- Notes de strat (1.9.0) : version au bout de F, « o » au bout de T, lignes D (3 au plus, 100 caractères) ; fiche avec seulement un rappel
local st = F.ParseFRG("FRG;1;g;1;G\nR;r1;2;Molten Core;;;\nF;r1;1;672;11502;Ragnaros;1765000000\nT;r1;1;Kick;Vesper,Gorrak;;o\nT;r1;1;Tank;Brakka;\nD;r1;1;Fils à la submersion\nD;r1;1;" .. string.rep("x", 150) .. "\nD;r1;1;Trois\nD;r1;1;Quatre de trop\nF;r1;2;666;12057;Garr\nD;r1;2;Bannir les adds\nD;r9;1;Orpheline\nEND;1")
local rag, garr = st and st[1].bosses.r1[1], st and st[1].bosses.r1[2]
check(rag and rag.version == 1765000000, "fiche : version lue")
check(rag and rag.rows[1].ordered == true and rag.rows[1].names[1] == "Vesper" and rag.rows[1].names[2] == "Gorrak" and rag.rows[2].ordered == false, "ligne dans l'ordre : « o », prénoms dans l'ordre")
check(rag and #rag.strat == 3 and rag.strat[1] == "Fils à la submersion" and #rag.strat[2] == 100 and rag.strat[3] == "Trois", "rappel : 3 lignes au plus, 100 caractères")
check(garr and #garr.rows == 0 and garr.strat[1] == "Bannir les adds", "fiche avec seulement un rappel")
-- Rappel accentué : coupé à 100 caractères, jamais au milieu d'une lettre (le site compte en caractères)
local acc = F.ParseFRG("FRG;1;g;1;G\nF;r1;1;672;11502;Ragnaros\nD;r1;1;" .. string.rep("é", 120) .. "\nEND;0")
check(acc and acc[1].bosses.r1[1].strat[1] == string.rep("é", 100), "rappel accentué : 100 lettres entières")
local row = F.TaskRow({ "T", "r1", "1", "Kick", "Vesper,Gorrak", "Une consigne", "o" }, 4)
check(row and row.label == "Kick" and row.names[2] == "Gorrak" and row.text == "Une consigne" and row.ordered == true, "TaskRow : intitulé, persos, consigne, ordre")
-- Intitulé de 40 lettres et consigne de 120 lettres accentués (comptés en lettres par le site et en jeu) : entiers
local label40, text120 = "Kick du prêtre : groupe 2 puis groupe ét", string.rep("é", 120)
local accRow = F.TaskRow({ "T", "r1", "1", label40, "Vesper", text120, "" }, 4)
check(accRow.label == label40 and accRow.text == text120, "TaskRow : intitulé et consigne accentués entiers (lettres, pas octets)")
-- Partage entre joueurs : lignes M (persos du groupe, prénoms) et Z (signature du site) avant END, hors du compte ; un
-- bloc signé garde son texte (lignes de l'en-tête à END) pour être relayé ; un bloc sans Z (soft reserve cachée, ancien
-- site) n'en garde pas : il ne se partage pas
local SIGNED = table.concat({
  "FRG;1;g1;1791000000;Les Veilleurs",
  "R;r1;1791100000;Molten Core;present;Greta;softres",
  "B;16866;Thalwen",
  "S;r1;18814;Greta:10",
  "M;Brindille,Greta, Thalwen",
  "Z;a3de5db8;c2lnbmF0dXJl",
  "END;2",
  "après END : ignoré",
  "FRG;1;g2;1791000000;Soft reserve cachée",
  "R;r2;0;Onyxia;;;softres",
  "M;Greta",
  "END;1",
}, "\r\n")
local sg = F.ParseFRG(SIGNED)
check(sg and #sg == 2 and #sg[1].raids == 1 and sg[1].raids[1].status == "present" and sg[1].raids[1].char == "Greta", "bloc signé lu (M et Z hors du compte de END)")
check(sg and #sg[1].members == 3 and sg[1].members[1] == "Brindille" and sg[1].sig and sg[1].sig.key == "a3de5db8", "lignes M et Z")
check(sg and sg[1].text == table.concat({ "FRG;1;g1;1791000000;Les Veilleurs", "R;r1;1791100000;Molten Core;present;Greta;softres", "B;16866;Thalwen",
  "S;r1;18814;Greta:10", "M;Brindille,Greta, Thalwen", "Z;a3de5db8;c2lnbmF0dXJl", "END;2" }, "\n"), "texte du bloc signé gardé, sans ce qui suit END")
check(sg and sg[2].text == nil and sg[2].sig == nil and #sg[2].members == 1, "bloc sans signature : pas de texte gardé")
local many = {}
for i = 1, 120 do many[i] = "Perso" .. i end
local big = F.ParseFRG("FRG;1;g;1;G\nM;" .. table.concat(many, ",") .. "\nEND;0")
check(big and #big[1].members == 120, "ligne M : plus de 40 persos")

-- sample.frg écrit par le test du site (packages/game-data/src/share.test.ts), signé avec la clé de test : signature
-- valide sur le texte canonique calculé par Share.lua (même règle que le site), fausse si le texte change, et les champs
-- personnels (5 et 6 des lignes R) hors de la signature
local function read(path) local f = io.open(path) if not f then return nil end local t = f:read("*a") f:close() return t end
local SNS = {}
for _, path in ipairs({ "addon/shared/Crypto.lua", "addon/shared/SiteKey.lua", "addon/tests/fixtures/SiteKeyTest.lua", "addon/tests/fixtures/Share-1.7.3.lua" }) do
  assert(loadfile(path))("ForeverRoster", SNS)
end
-- 1.7.8 : une ligne W, V, J ou K abîmée est ignorée sans erreur
do
  local list = F.ParseFRG("FRG;1;g-1;0;Essai\nW;Bob;m;Fury;zz\nW;;m;Fury;0:1:0:0\nW;Ana;a;Frost;99:5:0:0,2:7:0:1\nV;abc;drop\nV;7;inconnu;0;;;\nJ;;collect\nJ;q1;bizarre;T\nK;q2;taken;Ana\nEND;0")
  local g = list and list[1]
  check(g and g.bisLists.Bob == nil and g.bisLists[""] == nil, "W abîmée ignorée")
  check(g and g.bisLists.Ana and g.bisLists.Ana.slots[3] and g.bisLists.Ana.slots[3].got == true and g.bisLists.Ana.slots[100] == nil, "W : emplacement hors liste ignoré")
  check(g and next(g.sources) == nil and g.quests == nil, "V abîmée ignorée ; J et K ignorées (quêtes de guilde retirées en 1.7.9)")
end
-- 1.7.9 : ligne U (suivi des consommables, allègement du 08/12/2026) : g.tracking et g.sharers (prénoms en minuscules) ;
-- sans U, le suivi est coupé dans la guilde, mais la liste C reste ; plus de quêtes de guilde (J, K ignorées)
do
  local with = F.ParseFRG("FRG;1;g-u;0;Essai\nC;r1;13457;5;all;Potion\nU;Greta,Thalwen Coulé\nM;Greta,Thalwen\nEND;0")
  local g = with and with[1]
  check(g and g.tracking == true and g.sharers.greta and g.sharers.thalwen and not g.sharers.brindille, "U : persos qui partagent")
  local empty = F.ParseFRG("FRG;1;g-u;0;Essai\nU;\nEND;0")
  check(empty and empty[1].tracking == true and next(empty[1].sharers) == nil, "U vide : suivi activé, personne n'a accepté")
  local none = F.ParseFRG("FRG;1;g-u;0;Essai\nC;r1;13457;5;all;Potion\nEND;0")
  check(none and not none[1].tracking and next(none[1].sharers) == nil and #none[1].consumables.r1 == 1, "sans U : suivi coupé, la liste C reste")
  local q = F.ParseFRG("FRG;1;g-q;0;Essai\nJ;q1;collect;T;Bob;5 po;0;1;1;0;0;;0\nK;q1;taken;Ana\nEND;0")
  check(q and q[1].quests == nil, "J et K ignorées")
end
-- Taverne (1.10.0) : lignes TB (soldes) et TC (accusé des duels), après les autres et avant M, hors du compte de END. Un
-- joueur par entrée : les prénoms de ses persos joints par « + » partagent son solde ; « ? » : un de ses prénoms est porté
-- par un autre joueur (dup : pas de duel en jetons avec lui) ; TC sans 3e champ : since = 0 ; bloc sans TB : g.tavern nil
do
  local tg = F.ParseFRG("FRG;1;g-t;1790000000;Les Veilleurs\nR;r1;0;Molten Core;;\nTB;2;1789000000;1790300400;Tournicoti+Brindille:1200:3,Greta?:900:1,Gorrak:-50:2,:5:0,Bob:x:1,Ana+Greta?:700:0\n"
    .. "TC;Vesp0z8kg1,Gorrak0z9;Bad0z1,b@d;1788900000\nM;Tournicoti,Brindille,Greta,Gorrak\nEND;1")
  local t = tg and tg[1].tavern
  check(t and t.season == 2 and t.seasonStart == 1789000000 and t.nextGrant == 1790300400, "TB : saison, début, prochain versement")
  -- (pas une même table : la sauvegarde du jeu ne garde pas les références partagées ; i : l'entrée du joueur dans list)
  check(t and t.players.Tournicoti and t.players.Brindille and t.players.Tournicoti.i == 1 and t.players.Brindille.i == 1
    and t.players.Brindille.balance == 1200 and t.players.Tournicoti.duels == 3 and not t.players.Tournicoti.dup
    and t.list[1].balance == 1200, "deux prénoms d'un même joueur : un seul solde")
  check(t and t.players.Greta and t.players.Greta.dup and t.players.Ana and t.players.Ana.dup, "Greta? : prénom en double (dup), et tout son joueur")
  check(t and t.players.Gorrak and t.players.Gorrak.balance == -50 and t.players.Gorrak.duels == 2, "solde négatif lu tel quel")
  check(t and #t.list == 4 and not t.players.Bob and t.list[1].names[2] == "Brindille", "entrées illisibles sautées, ordre gardé")
  check(t and t.counted.Vesp0z8kg1 and t.counted.Gorrak0z9 and t.refused.Bad0z1 and not t.refused["b@d"] and t.since == 1788900000, "TC : comptés, refusés, depuis")
  check(tg and #tg[1].raids == 1 and tg[1].members and #tg[1].members == 4, "END toujours bon (TB et TC hors du compte)")
  local nt = F.ParseFRG("FRG;1;g-t;1;G\nR;r1;0;MC;;\nTC;a1;;5\nEND;1")
  check(nt and nt[1].tavern == nil, "bloc sans TB (Taverne coupée) : g.tavern nil")
  local old = F.ParseFRG("FRG;1;g-t;1;G\nTB;1;1;2;\nTC;a1;\nEND;0")
  check(old and old[1].tavern and #old[1].tavern.list == 0 and old[1].tavern.counted.a1 and next(old[1].tavern.refused) == nil
    and old[1].tavern.since == 0, "TB sans joueur : Taverne allumée ; TC sans 3e champ : since = 0")
  local after = F.ParseFRG("FRG;1;g-t;1;G\nEND;0\nTB;1;1;2;Bob:5:1")
  check(after and after[1].tavern == nil, "TB après END ignorée")
end
local verified = 0
local siteFRG = read("addon/tests/sample.frg")
if siteFRG then
  local list, e = F.ParseFRG(siteFRG)
  check(list and #list >= 1, "sample.frg du site lu : " .. tostring(e))
  for _, grp in ipairs(list or {}) do
    check(grp.members and #grp.members >= 1, "persos du groupe (M) : " .. grp.id)
    for _, n in ipairs(grp.members or {}) do check(not n:find("[%-%s]"), "prénoms seuls dans M : " .. n) end
    -- Sorties donjon (1.6.1) : si le site en met dans l'exemple, chaque ligne X est lue
    local xs = select(2, ("\n" .. (grp.text or "")):gsub("\nX;", ""))
    check(#grp.outings == xs, "sample.frg : lignes X lues (" .. grp.id .. ")")
    -- Demandes de retrait (1.6.4) : chaque ligne Q est lue, et la ligne H (banquiers)
    local qs = select(2, ("\n" .. (grp.text or "")):gsub("\nQ;", ""))
    local hs = ("\n" .. (grp.text or "")):match("\nH;([^\n]*)")
    check(#grp.requests == qs, "sample.frg : lignes Q lues (" .. grp.id .. ")")
    check(#grp.bankers == (hs and select(2, hs:gsub("[^,]+", "")) or 0), "sample.frg : ligne H lue (" .. grp.id .. ")")
    if grp.id == "4f1e2d3c-b4a5-4697-8a7b-6c5d4e3f2a1b" then
      local a, b = grp.requests[1], grp.requests[2]
      check(#grp.requests == 2 and a and a.who == "Nessa" and a.itemId == 8170 and a.n == 10 and a.status == "pending" and a.by == ""
        and b and b.who == "Vex" and b.itemId == 10940 and b.n == 5 and b.status == "prepared" and b.by == "Kaeldra"
        and #grp.bankers == 1 and grp.bankers[1] == "Gorrak", "sample.frg : demandes de retrait et banquier du site")
    end
    -- BiS en jeu (1.7.8) : W listes BiS, V provenances ; tables vides sans elles. Plus de quêtes (1.7.9)
    check(type(grp.bisLists) == "table" and type(grp.sources) == "table" and grp.quests == nil, "sample.frg : tables W, V (" .. grp.id .. ")")
    if grp.id == "4f1e2d3c-b4a5-4697-8a7b-6c5d4e3f2a1b" then
      local t = grp.bisLists.Thalwen
      check(t and t.main == true and t.spec == "Feral Cat", "sample.frg : liste W de Thalwen")
      check(t and t.slots[1] and t.slots[1].bis == 8345 and t.slots[1].cur == 8345 and t.slots[4].bis == 13340 and t.slots[4].cur == 15138
        and t.slots[14].bis == 13965 and t.slots[14].cur == nil and t.slots[14].got == true and t.slots[2] == nil, "sample.frg : emplacements de Thalwen (1 = Tête, 4 = Dos)")
      check(grp.bisLists.Brindille and grp.bisLists.Brindille.slots[4].cur == nil, "sample.frg : objet porté 0 = rien")
      local v = grp.sources[13340]
      check(v and v.kind == "drop" and v.mapId == 329 and v.where == "Stratholme" and v.npc == "Baron Rivendare", "sample.frg : provenance V de la cape")
      check(grp.sources[8345] and grp.sources[8345].mapId == nil and grp.sources[8345].profession == "Leatherworking", "sample.frg : provenance d'artisanat")
      -- Suivi des consommables (1.7.9) : ligne U de l'échantillon (Thalwen et Greta Coulé)
      check(grp.pvp and grp.pvp.thalwen == 1798800000 and grp.pvp.greta == 1798700000 and not grp.pvp.brindille, "sample.frg : ligne PV")
      check(grp.tracking == true and grp.sharers.thalwen and grp.sharers.greta and not grp.sharers.brindille, "sample.frg : ligne U")
    else
      check(next(grp.bisLists) == nil and next(grp.sources) == nil and not grp.tracking, "sample.frg : groupe sans BiS ni suivi des consommables")
    end
    if grp.text and SNS.Crypto and SNS.Crypto.VerifyRSA then
      local ok, why = SNS.Share.Verify(grp.text, "FRG")
      check(ok, "signature du site de sample.frg (" .. grp.id .. ") : " .. tostring(why))
      check(not SNS.Share.Verify(grp.text:gsub("\nR;", "\nR;x", 1), "FRG"), "sample.frg modifié : signature refusée")
      local mine = grp.text:gsub("(\nR;[^;\n]*;[^;\n]*;[^;\n]*;)[^;\n]*;[^;\n]*;", "%1absent;Autre;")
      check(mine ~= grp.text and SNS.Share.Verify(mine, "FRG"), "sample.frg : champs personnels hors de la signature")
      verified = verified + 1
    end
  end
end

-- Joueur resté en 1.7.8 (addon/tests/fixtures/Format-1.7.8.lua) : il lit les données du site de l'allègement (ligne U,
-- plus de J ni K) sans erreur, avec les mêmes groupes, raids, consommables demandés et listes BiS
if siteFRG then
  local OF = assert(loadfile("addon/tests/fixtures/Format-1.7.8.lua"))("ForeverRoster", {})
  local old, oe = OF.ParseFRG(siteFRG)
  local new = F.ParseFRG(siteFRG)
  check(old and new and #old == #new, "1.7.8 lit le sample.frg de la 1.7.9 : " .. tostring(oe))
  for i, og in ipairs(old or {}) do
    local ng = new and new[i]
    check(ng and og.id == ng.id and #og.raids == #ng.raids and #og.members == #ng.members and og.text == ng.text, "1.7.8 : même groupe " .. tostring(og.id))
    check(og.quests and #og.quests == 0 and og.tracking == nil, "1.7.8 : ni quête ni suivi des consommables (U ignorée)")
  end
end

-- Sorties donjon (1.6.1) : lignes X (les deux lignes d'échantillon du contrat du lot), après les lignes non comptées et
-- avant M et Z, hors du compte de END, gardées telles quelles dans le texte signé (texte canonique de Share.lua)
local X1 = "X;0f6c1d2e-0000-4000-8000-000000000001;1792105200;gnomeregan;Gnomeregan;29;38;Pikou;1/1/3;Bramm;Kaelys;Pikou,Tiblou,@mirka;Heal:Brindille;Toutes les quêtes : prenez-les avant d'entrer."
local X2 = "X;0f6c1d2e-0000-4000-8000-000000000002;0;other;Élite de la Vallée;;;Torvin;1/1/3;Torvin;;;;"
local XBLOCK = table.concat({ "FRG;1;g1;1792100000;Les Veilleurs", "R;r1;1792200000;Molten Core;present;Greta;journal", "N;saison;depuis le 05/11/2026;Greta:1",
  X1, X2, "M;Pikou,Torvin", "Z;a3de5db8;c2lnbmF0dXJl", "END;1" }, "\n")
local xg = F.ParseFRG(XBLOCK)
local o1, o2 = xg and xg[1].outings[1], xg and xg[1].outings[2]
check(xg and #xg == 1 and #xg[1].raids == 1 and #xg[1].outings == 2, "lignes X lues, hors du compte de END")
check(o1 and o1.id == "0f6c1d2e-0000-4000-8000-000000000001" and o1.time == 1792105200 and o1.dungeon == "gnomeregan" and o1.title == "Gnomeregan"
  and o1.min == 29 and o1.max == 38 and o1.creator == "Pikou", "sortie : en-tête")
check(o1 and table.concat(o1.places, "/") == "1/1/3" and o1.tanks[1] == "Bramm" and #o1.tanks == 1 and o1.heals[1] == "Kaelys"
  and table.concat(o1.dps, ",") == "Pikou,Tiblou,@mirka", "sortie : places et inscrits par rôle, « @pseudo » gardé")
check(o1 and #o1.wait == 1 and o1.wait[1].role == "Heal" and o1.wait[1].name == "Brindille" and o1.note == "Toutes les quêtes : prenez-les avant d'entrer.",
  "sortie : attente et note")
check(o2 and o2.time == 0 and o2.dungeon == "other" and o2.title == "Élite de la Vallée" and o2.min == nil and o2.max == nil and o2.creator == "Torvin"
  and o2.tanks[1] == "Torvin" and #o2.heals == 0 and #o2.dps == 0 and #o2.wait == 0 and o2.note == "", "sortie « dès que complet », autre, champs vides")
check(xg and xg[1].text and xg[1].text:find("\n" .. X1 .. "\n", 1, true) and xg[1].text:find("\n" .. X2 .. "\n", 1, true), "lignes X dans le texte signé gardé")
-- Sorties à 10 places (1.12.2 : Upper Blackrock Spire, « Autre » au choix) : jusqu'à 10 places et 10 noms par rôle
local function x10(places, tanks, heals, dps)
  local g = F.ParseFRG("FRG;1;g;1;G\nX;s10;1792105200;upper-blackrock-spire;Upper Blackrock Spire;58;60;Brindille;" .. places .. ";" .. tanks .. ";" .. heals .. ";" .. dps .. ";;\nEND;0")
  return g and g[1].outings[1]
end
local u = x10("2/2/6", "Brindille,Gorrak", "Ysalis,Maelis", "Vex,Kaelda,Thorn,Sylwen,Dorak,Nyra")
check(u and table.concat(u.places, "/") == "2/2/6" and #u.tanks == 2 and #u.heals == 2 and table.concat(u.dps, ",") == "Vex,Kaelda,Thorn,Sylwen,Dorak,Nyra",
  "sortie à 10 : places 2/2/6, six DPS lus")
u = x10("0/2/8", "", "Ysalis,Maelis", "A,B,C,D,E,F,G,H")
check(u and table.concat(u.places, "/") == "0/2/8" and #u.tanks == 0 and #u.dps == 8 and u.dps[8] == "H", "sortie à 10 sans tank : 0/2/8, huit DPS lus")
u = x10("12/0/0", "A,B,C,D,E,F,G,H,I,J,K,L", "", "")
check(u and table.concat(u.places, "/") == "10/0/0" and #u.tanks == 10, "places et noms hors norme ramenés à 10 par rôle")
u = x10("1/1/3", "Brindille", "Ysalis", "Vex")
check(u and table.concat(u.places, "/") == "1/1/3", "sortie à 5 : inchangée")
-- Attente dans l'ordre, rôles écrits autrement, inscrit Discord ; ligne courte (site plus ancien) ; champs abîmés
local xw = F.ParseFRG("FRG;1;g;1;G\nX;s1;0;other;|cffff0000Titre|r;;;Bob;x;;;;DPS:@vex,heal:Kaelys, Tank :Bramm,:Zed,Sans rôle;\nX;s2;1792105200;rfc\nX;;0;other;Sans id\nEND;0")
local w1, w2 = xw and xw[1].outings[1], xw and xw[1].outings[2]
check(xw and #xw[1].outings == 2, "ligne X sans identifiant ignorée")
check(w1 and not w1.title:find("|", 1, true) and table.concat(w1.places, "/") == "1/1/3", "titre sans codes du jeu, places illisibles : 1/1/3")
check(w1 and #w1.wait == 4 and w1.wait[1].role == "DPS" and w1.wait[1].name == "@vex" and w1.wait[2].role == "Heal" and w1.wait[3].role == "Tank"
  and w1.wait[3].name == "Bramm" and w1.wait[4].role == "" and w1.wait[4].name == "Zed", "attente : ordre, rôles, « @pseudo »")
check(w2 and w2.time == 1792105200 and w2.title == "" and w2.creator == "" and #w2.tanks == 0 and w2.note == "", "ligne X courte : champs vides")
-- Note de 80 caractères accentués : bornée sans couper un caractère
local long = F.ParseFRG("FRG;1;g;1;G\nX;s;0;other;T;;;Bob;1/1/3;;;;;" .. string.rep("é", 200) .. "\nEND;0")
local ln = long and long[1].outings[1].note
check(ln and #ln <= 240 and #ln % 2 == 0 and ln:match("^[\195\169]+$"), "note bornée sans couper un caractère")
-- Ligne X après END (hors du bloc) : ignorée ; bloc d'un site plus ancien : aucune sortie
local after = F.ParseFRG("FRG;1;g;1;G\nEND;0\nX;s;0;other;Hors bloc;;;Bob;1/1/3;;;;;")
check(after and #after[1].outings == 0, "ligne X après END ignorée")
check(gs and #gs[1].outings == 0, "bloc sans ligne X : aucune sortie")
-- Lignes X : dans le texte canonique (ce que le site signe), telles quelles ; une sortie changée change ce texte
local canon = SNS.Share and SNS.Share.Canonical(XBLOCK, "FRG")
check(canon and canon:find("\n" .. X1 .. "\n", 1, true) and canon:find("\n" .. X2 .. "\nM;", 1, true), "lignes X dans le texte canonique")
local changed = SNS.Share and SNS.Share.Canonical((XBLOCK:gsub("Bramm", "Brammo")), "FRG")
check(canon and changed and changed ~= canon and changed:find("\nX;[^\n]*;Brammo;"), "sortie changée : autre texte canonique")

-- Liste des inscrits (1.6.3) : ligne Y, une par ligne R, même vide ; après X, avant M ; hors du compte de END ; signée.
-- g.signups[raid] = { { name, status, at, dup } } : « ? » après le prénom = porté par deux joueurs (dup), statut inconnu
-- sauté, 60 entrées au plus, jamais lue après END ; pas de ligne Y (site plus ancien) : g.signups[raid] absent
local Y1 = "Y;r1;Greta:present:1793996400,Thalwen?:late:1793998200,Brindille:tentative:1793999400"
local YBLOCK = table.concat({ "FRG;1;g1;1794000000;Les Veilleurs", "R;r1;1794086400;Molten Core;present;Greta;journal", "R;r2;0;Onyxia;;;journal",
  "R;r3;0;Blackwing Lair;;;journal", X1, Y1, "Y;r2;", "Y;r3;Zed:bench:1793990000,Ana:alt:1793990100,Bob:absent:1793990200",
  "M;Brindille,Greta,Thalwen", "Z;a3de5db8;c2lnbmF0dXJl", "END;3" }, "\n")
local yg = F.ParseFRG(YBLOCK)
local ys = yg and yg[1] and yg[1].signups
check(yg and #yg == 1 and #yg[1].raids == 3 and #yg[1].outings == 1 and ys, "lignes Y lues, hors du compte de END")
local y1 = ys and ys.r1
check(y1 and #y1 == 3 and y1[1].name == "Greta" and y1[1].status == "present" and y1[1].at == 1793996400 and not y1[1].dup, "liste : un inscrit")
check(y1 and y1[2].name == "Thalwen" and y1[2].dup == true and y1[2].status == "late" and y1[2].at == 1793998200, "liste : « ? » = prénom porté par deux joueurs, sans le « ? »")
check(y1 and y1[3].name == "Brindille" and y1[3].status == "tentative" and not y1[3].dup, "liste : l'ordre du site")
check(ys and type(ys.r2) == "table" and #ys.r2 == 0, "Y;<raid>; vide : liste connue, sans inscrit")
local y3 = ys and ys.r3
check(y3 and #y3 == 3 and y3[1].status == "bench" and y3[2].status == "alt" and y3[3].status == "absent", "statuts du site : banc, reroll, absent")
check(yg and yg[1].text and yg[1].text:find("\n" .. Y1 .. "\nY;r2;\n", 1, true), "lignes Y dans le texte signé gardé")
local ycanon = SNS.Share and SNS.Share.Canonical(YBLOCK, "FRG")
check(ycanon and ycanon:find("\n" .. X1 .. "\n" .. Y1 .. "\nY;r2;\nY;r3;", 1, true) and ycanon:find("\nY;r3;[^\n]*\nM;"), "lignes Y dans le texte canonique, entre X et M")
check(gs and gs[1].signups and next(gs[1].signups) == nil, "bloc sans ligne Y : aucune liste")
local ym = F.ParseFRG("FRG;1;g;1;G\nR;r1;0;Molten Core;;;journal\nY;r1;Greta:present:100,Bob:dormant:5,|cffff0000Eve|r:late:7,:late:9,Ann:absent:oups,Cid:tentative\nEND;1")
local m1 = ym and ym[1].signups.r1
check(m1 and #m1 == 3 and m1[1].name == "Greta" and m1[2].name == "cffff0000Ever" and not m1[2].name:find("|", 1, true) and m1[3].name == "Ann", "statut inconnu et prénom vide sautés, codes du jeu retirés")
check(m1 and m1[3].status == "absent" and m1[3].at == nil, "heure illisible : l'inscrit reste, sans heure")
local manyY = {}
for i = 1, 80 do manyY[i] = "P" .. i .. ":present:" .. (1000 + i) end
local ymany = F.ParseFRG("FRG;1;g;1;G\nR;r1;0;X;;;journal\nY;r1;" .. table.concat(manyY, ",") .. "\nEND;1")
check(ymany and #ymany[1].signups.r1 == 60 and ymany[1].signups.r1[60].name == "P60", "60 inscrits au plus par raid")
local yafter = F.ParseFRG("FRG;1;g;1;G\nR;r1;0;X;;;journal\nEND;1\nY;r1;Greta:present:100")
check(yafter and next(yafter[1].signups) == nil, "ligne Y après END ignorée")

-- Demandes de retrait à la banque (1.6.4) : lignes Q (une par demande ouverte) et H (prénoms des banquiers), après X et avant Y
-- et M, hors du compte de END (un addon plus ancien les ignore), signées, les mêmes pour tous les membres (aucun champ personnel).
-- g.requests = { { id, who, itemId, n, status, by } } (la plus ancienne d'abord, 40 au plus), g.bankers = { prénoms }.
local Q1 = "Q;0b5a1c2d-0000-4000-8000-000000000001;Nessa;8170;10;pending;"
local Q2 = "Q;0b5a1c2d-0000-4000-8000-000000000002;Vex;10940;5;prepared;Kaeldra"
local H1 = "H;Gorrak,Kaeldra"
local QBLOCK = table.concat({ "FRG;1;g1;1794000000;Les Lanternes", "R;r1;1794086400;Molten Core;present;Greta;journal", "P;15090;Warbear Woolies;Greta;",
  X1, Q1, Q2, H1, Y1, "M;Gorrak,Greta,Kaeldra", "Z;a3de5db8;c2lnbmF0dXJl", "END;2" }, "\n")
local qg = F.ParseFRG(QBLOCK)
local qa, qb = qg and qg[1].requests[1], qg and qg[1].requests[2]
check(qg and #qg == 1 and #qg[1].raids == 1 and #qg[1].requests == 2 and #qg[1].bankers == 2, "lignes Q et H lues, hors du compte de END")
check(qa and qa.id == "0b5a1c2d-0000-4000-8000-000000000001" and qa.who == "Nessa" and qa.itemId == 8170 and qa.n == 10 and qa.status == "pending" and qa.by == "",
  "demande en attente : qui, objet, quantité, étape, personne n'a préparé")
check(qb and qb.who == "Vex" and qb.itemId == 10940 and qb.n == 5 and qb.status == "prepared" and qb.by == "Kaeldra", "demande préparée par Kaeldra")
check(qg and qg[1].bankers[1] == "Gorrak" and qg[1].bankers[2] == "Kaeldra", "banquiers")
check(qg and qg[1].text and qg[1].text:find("\n" .. X1 .. "\n" .. Q1 .. "\n" .. Q2 .. "\n" .. H1 .. "\n" .. Y1 .. "\n", 1, true), "lignes Q et H dans le texte signé gardé, entre X et Y")
local qcanon = SNS.Share and SNS.Share.Canonical(QBLOCK, "FRG")
check(qcanon and qcanon:find("\n" .. Q1 .. "\n" .. Q2 .. "\n" .. H1 .. "\n", 1, true), "lignes Q et H dans le texte canonique")
local qchanged = SNS.Share and SNS.Share.Canonical((QBLOCK:gsub("prepared;Kaeldra", "prepared;Intrus")), "FRG")
check(qcanon and qchanged and qchanged ~= qcanon, "demande changée : autre texte canonique")
-- Un lecteur d'avant (1.6.3) ne connaît pas les types Q et H : pour lui ce sont des lignes inconnues. Émulé avec le vrai
-- analyseur, en donnant à ces lignes un type que personne ne connaît : le bloc est lu comme avant (END accepté, mêmes raids,
-- sorties et inscrits), sans demande ni banquier, et le texte signé gardé garde ces lignes telles quelles (signature valide).
local OLD = (QBLOCK:gsub("\nQ;", "\nJ;"):gsub("\nH;", "\nJ;"))
check(OLD ~= QBLOCK and select(2, OLD:gsub("\nJ;", "")) == 3, "bloc d'avant : Q et H renommés en type inconnu (3 lignes)")
local og, oerr = F.ParseFRG(OLD)
check(og and #og == 1 and #og[1].raids == 1 and #og[1].outings == 1 and next(og[1].signups) ~= nil and og[1].raids[1].status == "present" and og[1].sig,
  "lecteur d'avant : lignes inconnues ignorées, END accepté, reste du bloc lu (" .. tostring(oerr) .. ")")
check(og and #og[1].requests == 0 and #og[1].bankers == 0, "lecteur d'avant : aucune demande ni banquier")
check(og and og[1].text and og[1].text:find("\nJ;0b5a1c2d-0000-4000-8000-000000000001;Nessa;8170;10;pending;\nJ;0b5a1c2d-0000-4000-8000-000000000002;Vex;10940;5;prepared;Kaeldra\nJ;Gorrak,Kaeldra\n", 1, true),
  "lecteur d'avant : le texte signé garde les lignes inconnues, dans l'ordre")
local ocanon = SNS.Share and SNS.Share.Canonical(OLD, "FRG")
check(ocanon and qcanon and ocanon == (qcanon:gsub("\nQ;", "\nJ;"):gsub("\nH;", "\nJ;")), "lecteur d'avant : même forme canonique (la signature reste valide)")
-- Et ce que END compte n'a pas changé : seul R, P et B, avec ou sans Q et H
local NOQH = (QBLOCK:gsub("\nQ;[^\n]*", ""):gsub("\nH;[^\n]*", ""))
local ng = F.ParseFRG(NOQH)
check(ng and #ng[1].raids == 1 and #ng[1].requests == 0 and #ng[1].bankers == 0, "même bloc sans Q ni H : END;2 accepté aussi")
check(qg and qg[1].raids[1].status == "present" and #qg[1].outings == 1 and next(qg[1].signups) ~= nil, "les autres lignes du bloc sont lues comme avant")
-- Bloc sans ligne Q ni H (site plus ancien, aucune demande) : listes vides
check(gs and type(gs[1].requests) == "table" and #gs[1].requests == 0 and type(gs[1].bankers) == "table" and #gs[1].bankers == 0, "bloc sans Q ni H : aucune demande, aucun banquier")
-- Lignes abîmées : étape inconnue, objet ou quantité illisibles, identifiant manquant ou répété sautés ; codes du jeu retirés ;
-- étape « en attente » : préparée par ignoré ; H seule (aucune demande en cours)
local qm = F.ParseFRG(table.concat({ "FRG;1;g;1;G",
  "Q;a1;|cffff0000Nessa|r;8170;10;pending;Intrus", "Q;a2;Vex;10940;5;done;Kaeldra", "Q;a3;Vex;0;5;pending;", "Q;a4;Vex;10940;0;pending;", "Q;a5;Vex;abc;5;pending;",
  "Q;;Vex;10940;5;pending;", "Q;a7;;10940;5;pending;", "Q;a1;Doublon;8170;1;pending;", "Q;a8;Zed;2589;1;prepared;", "Q;a9;Ana;2592;3.7;prepared;|cff00ff00Bob|r", "Q;b0;Cid;2592",
  "H;Gorrak,,|cffff0000Kael|r, Brakka ", "END;0" }, "\n"))
local ql = qm and qm[1].requests
check(ql and #ql == 3, "lignes Q abîmées sautées (" .. tostring(ql and #ql) .. ")")
check(ql and ql[1].id == "a1" and ql[1].who == "cffff0000Nessar" and not ql[1].who:find("|", 1, true) and ql[1].status == "pending" and ql[1].by == "", "codes du jeu retirés, en attente : pas de préparée par")
check(ql and ql[2].id == "a8" and ql[2].status == "prepared" and ql[2].by == "", "préparée sans nom de préparateur : champ vide")
check(ql and ql[3].id == "a9" and ql[3].n == 3 and ql[3].by == "cff00ff00Bobr", "quantité entière, préparée par sans code du jeu")
check(qm and table.concat(qm[1].bankers, ",") == "Gorrak,cffff0000Kaelr,Brakka", "H : prénoms sans code du jeu, vides sautés, espaces retirés")
-- 40 demandes au plus par bloc, 40 banquiers au plus
local lots = { "FRG;1;g;1;G" }
for i = 1, 45 do lots[#lots + 1] = "Q;id" .. i .. ";P" .. i .. ";" .. (1000 + i) .. ";" .. i .. ";pending;" end
local names40 = {}
for i = 1, 50 do names40[i] = "B" .. i end
lots[#lots + 1] = "H;" .. table.concat(names40, ",")
lots[#lots + 1] = "END;0"
local ql40 = F.ParseFRG(table.concat(lots, "\n"))
check(ql40 and #ql40[1].requests == 40 and ql40[1].requests[1].id == "id1" and ql40[1].requests[40].id == "id40" and #ql40[1].bankers == 40, "40 demandes et 40 banquiers au plus")
-- Lignes Q et H après END (hors du bloc) : ignorées
local qafter = F.ParseFRG("FRG;1;g;1;G\nEND;0\nQ;a;Nessa;8170;10;pending;\nH;Gorrak")
check(qafter and #qafter[1].requests == 0 and #qafter[1].bankers == 0, "lignes Q et H après END ignorées")

-- FRL v1 (relève de la guilde, 1.6.0, en essai) : chaque partie, échappement, notes d'officier, forme stable, parties absentes
local function frlData()
  return {
    name = "Les;Veilleurs|", faction = "Horde", realm = "Forever EU", addon = "1.6.0",
    roster = { at = 1790000000, by = "Tournicoti", officer = true, rank = "Officier", rankIndex = 1, total = 3, members = {
      { name = "Greta Coulé", key = "greta", class = "DRUID", level = 60, rank = "Officier", rankIndex = 1, online = true, hours = 0,
        note = "Main;|cffff0000rouge\nligne", onote = "fiable", guid = "Player-1-0A" },
      { name = "Bob", key = "bob", class = "MAGE", level = 12, rank = "Recrue", rankIndex = 4, hours = 50, note = "", onote = "", guid = "Player-1-0B" },
      { name = "Zed", key = "zed", class = "ROGUE", level = 30, rank = "Membre", rankIndex = 3, note = "", onote = "" }, -- dernière connexion et guid inconnus
    } },
    events = { at = 1790000000, by = "Tournicoti", total = 2, list = { { type = "promote", p1 = "Tournicoti", p2 = "Greta Coulé", rank = 1, hours = 3 },
      { type = "join", p1 = "Bob", p2 = "", hours = 30 } } },
    bank = { at = 1790000100, by = "Tournicoti", money = 1234567, ntabs = 3,
      tabs = { { name = "Conso", visible = true, read = true }, { name = "Compos;", visible = true, read = true }, { name = "Officiers" } },
      items = { { tab = 1, slot = 1, id = 13457, n = 5 }, { tab = 2, slot = 5, id = 7078, n = 20 } },
      log = { { tab = 1, type = "deposit", who = "Bob", id = 13457, n = 5, hours = 2 }, { tab = 2, type = "move", who = "Greta Coulé", id = 7078, n = 20, tab1 = 1, tab2 = 2, hours = 4 } },
      moneyLog = { { type = "deposit", who = "Tournicoti", amount = 500000, hours = 1 } } },
    chars = { { name = "Tournicoti", guid = "Player-1-0C", xp = { level = 41, xp = 1234, max = 8000, at = 1790000050 }, levels = { [41] = 1789990000, [40] = 1789900000 } } },
  }
end
local frl = F.BuildFRL(frlData())
check(frl:match("^FRL;1;Les Veilleurs ;Horde;1790000000;Tournicoti;1;Officier;3;Forever EU;1%.6%.0\n"), "en-tête FRL : « ; » et « | » retirés")
check(frl:find("\nM;Greta Coulé;DRUID;60;Officier;1;1;0;Main  cffff0000rouge ligne;fiable;Player-1-0A\n", 1, true), "membre : note échappée, note d'officier")
check(frl:find("\nM;Bob;MAGE;12;Recrue;4;0;50;;;Player-1-0B\n", 1, true) and frl:find("\nM;Zed;ROGUE;30;Membre;3;0;;;;\n", 1, true), "membres : hors ligne, champs inconnus vides")
check(frl:find("\nJ;1790000000;Tournicoti\nE;promote;Tournicoti;Greta Coulé;1;3\nE;join;Bob;;;30\n", 1, true), "journal de guilde")
check(frl:find("\nB;1790000100;Tournicoti;1234567;3\nT;1;Conso;1;1\nT;2;Compos ;1;1\nT;3;Officiers;0;0\nI;1;1;13457;5\nI;2;5;7078;20\n", 1, true), "banque : onglets lus et non visible, objets")
check(frl:find("\nX;1;deposit;Bob;13457;5;;;2\nX;2;move;Greta Coulé;7078;20;1;2;4\nO;deposit;Tournicoti;500000;1\n", 1, true), "journaux de la banque")
check(frl:find("\nP;Tournicoti;41;1234;8000;1790000050;Player%-1%-0C\nU;Tournicoti;40;1789900000;Player%-1%-0C\nU;Tournicoti;41;1789990000;Player%-1%-0C\nEND;18;%x+$"),
  "XP, niveaux (dans l'ordre) avec le GUID en dernier champ, et END qui compte les lignes")
check(not frl:find("|", 1, true) and select(2, frl:gsub("\n", "")) == 19, "aucun « | », une ligne par information")
-- Notes d'officier : jamais sans le droit de les voir, même présentes dans les données
local hidden = frlData()
hidden.roster.officer = false
check(F.BuildFRL(hidden):find("\nM;Greta Coulé;DRUID;60;Officier;1;1;0;Main  cffff0000rouge ligne;;Player-1-0A\n", 1, true)
  and F.BuildFRL(hidden):match("^FRL;1;[^\n]*;Tournicoti;0;"), "notes d'officier non visibles : vides")
-- Forme stable : relue 30 min plus tard par un autre, Greta déconnectée depuis, XP dans le même dixième, addon mis à jour :
-- même empreinte ; un vrai changement (niveau, objet de la banque) en donne une autre
local later = frlData()
later.addon, later.roster.at, later.roster.by, later.roster.rank = "1.6.1", 1790001800, "Greta", "Maître"
later.roster.members[1].online, later.roster.members[2].hours = nil, 50
later.events.at, later.events.list[1].hours, later.bank.at, later.bank.by = 1790001800, 4, 1790001900, "Greta"
later.bank.log[1].hours, later.chars[1].xp = 3, { level = 41, xp = 1500, max = 8000, at = 1790001850 }
local s1, s2 = F.BuildFRL(frlData(), true), F.BuildFRL(later, true)
check(s1 == s2 and F.BuildFRL(later) ~= frl, "forme stable : même empreinte quand seul le temps a passé")
check(s1:match("^FRL;1;Les Veilleurs ;Horde;;;1;;3;Forever EU;\n") and s1:find("\nP;Tournicoti;41;1;;;Player-1-0C\n", 1, true) and s1:find("\nE;promote;Tournicoti;Greta Coulé;1;\n", 1, true)
  and s1:find("\nU;Tournicoti;40;1789900000;Player-1-0C\n", 1, true), "forme stable : valeurs mouvantes vides, GUID gardé")
later.roster.members[2].level = 13
check(F.BuildFRL(later, true) ~= s1, "forme stable : un niveau change l'empreinte")
later.roster.members[2].level = 12
later.bank.items[1].n = 4
check(F.BuildFRL(later, true) ~= s1, "forme stable : la banque change l'empreinte")
-- Perso dont le GUID n'est pas encore connu (pas reconnecté depuis 1.6.2) : dernier champ vide
local noGuid = frlData()
noGuid.chars[1].guid = nil
check(F.BuildFRL(noGuid):find("\nP;Tournicoti;41;1234;8000;1790000050;\nU;Tournicoti;40;1789900000;\n", 1, true), "P et U sans GUID : dernier champ vide")
-- Parties absentes : pas de lignes, END;0 ; liste seule : ni journal, ni banque, ni XP
check(F.BuildFRL({ name = "Solo" }):match("^FRL;1;Solo;;0;;0;;0;;\nEND;0;%x+$"), "relevé vide")
local only = frlData()
only.events, only.bank, only.chars = nil, nil, nil
local onlyText = F.BuildFRL(only)
check(not onlyText:find("\n[JEBTIXOPU];") and onlyText:match("\nEND;3;%x+$"), "liste seule")

-- Sceau (1.6.5) : mêmes vecteurs que le site (packages/game-data/src/seal.test.ts) ; forme stable sans sceau
check(F.Seal({ "FRL;1;Les Veilleurs;Horde;1790000000;Tournicoti;0;Officier;1;Forever EU;1.6.5", "M;Zélie Ombrelune;DRUID;38;Officier;1;1;0;;;Player-4321-00000001", "END;1" }):match(";9eb5ddd1965a4476$"), "sceau d'un relevé (vecteur du site)")
check(F.Seal({ "FRC;2;Tournicoti;Forever EU;DRUID;Tauren;12;Horde;1790000000;1.6.5;;", "END;0" }):match("\nEND;0;1aab5ef540298168$"), "sceau d'un perso (vecteur du site)")
check(F.Seal({ "  FRC;2;Tournicoti;Forever EU;DRUID;Tauren;12;Horde;1790000000;1.6.5;;\r", "", "END;0" }):match(";1aab5ef540298168$"), "blancs et lignes vides hors du sceau")
check(F.BuildFRL(frlData(), true):match("\nEND;18$"), "forme stable : pas de sceau")
check(F.IsSealed(frl) and not F.IsSealed("FRL;1;X\nEND;0") and not F.IsSealed(nil), "bloc scellé reconnu")

-- Jets de dés lus d'après le texte du jeu, en français, en anglais ou positionnel
local fr = F.RollParser("%s obtient un %d (%d-%d).")
local n1, r1, lo1, hi1 = fr("Gorrak obtient un 61 (1-100).")
check(n1 == "Gorrak" and r1 == 61 and lo1 == 1 and hi1 == 100, "jet en français")
check(fr("Gorrak dit : obtient un 61 (1-100)") == nil, "un message de chat n'est pas un jet")
local n2, r2, _, hi2 = F.RollParser("%s rolls %d (%d-%d)")("Vesper-Forever EU rolls 78 (1-99)")
check(n2 == "Vesper" and r2 == 78 and hi2 == 99, "jet en anglais, royaume retiré")
local n3, r3b = F.RollParser("%1$s würfelt. Ergebnis: %2$d (%3$d-%4$d)")("Nyx würfelt. Ergebnis: 5 (1-100)")
check(n3 == "Nyx" and r3b == 5, "jet positionnel")

-- Plan des soins (lignes G et A, addon 1.8.0) : plan de base (0) et plans propres, hors du compte de END
local longNote = string.rep("é", 200) -- 400 octets
local hs = F.ParseFRG(table.concat({
  "FRG;1;g;0;Les Veilleurs", "R;R1;1791100000;Hyjal Summit;;",
  "G;R1;0;;;;7", "G;R1;1;Bandalar;672;11502,12;9",
  "A;R1;0;Nyssaël;Brakka,Odran;1,3;md;;Bouclier |cffff0000avant le pull",
  "A;R1;1;Kaelis;;;c;d;", "A;R1;1;Lysia;;2;;;" .. longNote, "A;R2;0;Perdu;;;m;;",
  "END;1" }, "\n"))
local hp = hs and hs[1].heals and hs[1].heals.R1
check(hp and hp.plans[0] and hp.plans[0].version == 7 and hp.plans[0].boss == "", "plan de base : version")
check(hp and hp.plans[1].boss == "Bandalar" and hp.plans[1].encounterId == 672 and hp.plans[1].npcIds[2] == 12 and hp.plans[1].version == 9, "plan propre : boss, rencontre, PNJ")
local l0 = hp and hp.plans[0].lines[1]
check(l0 and l0.name == "Nyssaël" and l0.tanks[2] == "Odran" and l0.groups[2] == 3 and l0.dispels.magic and l0.dispels.disease and not l0.dispels.curse, "ligne A : tanks, groupes, dissipations")
check(l0 and not l0.note:find("|", 1, true) and not l0.dispelOnly, "consigne sans code du jeu")
check(hp and hp.plans[1].lines[1].dispelOnly == true and hp.plans[1].lines[1].dispels.curse, "dissipations seulement")
local long = hp and hp.plans[1].lines[2].note
check(long and #long <= 360 and #long > 0 and not long:find("[\192-\255]$"), "consigne coupée sans casser un caractère")
check(hs and hs[1].heals.R2 == nil, "ligne A sans G ignorée")
-- Bornes : 31 plans par raid, 24 lignes par plan
local many = { "FRG;1;g;0;G", "R;R1;0;Hyjal;;" }
for n = 0, 40 do many[#many + 1] = "G;R1;" .. n .. ";Boss " .. n .. ";;;1" end
for i = 1, 30 do many[#many + 1] = "A;R1;0;Joueur" .. i .. ";;1;;;" end
many[#many + 1] = "END;1"
local hm = F.ParseFRG(table.concat(many, "\n"))
local count = 0
for _ in pairs(hm and hm[1].heals.R1.plans or {}) do count = count + 1 end
check(count == 31, "31 plans au plus")
check(hm and #hm[1].heals.R1.plans[0].lines == 24, "24 lignes au plus par plan")
-- Ligne lue seule (retouches en jeu) : à partir de l'indice du prénom
local one = F.HealLine({ "A", "1", "Mirelle", "Gorrak", "2", "pd", "", "Totem" }, 3)
check(one and one.name == "Mirelle" and one.tanks[1] == "Gorrak" and one.groups[1] == 2 and one.dispels.poison and one.dispels.disease and one.note == "Totem", "HealLine")
check(F.HealLine({ "A", "1", "" }, 3) == nil, "HealLine sans prénom")

-- Journal de raid (1.12.0), « parseur actuel » : le bloc FRJ du site est placé AVANT les blocs FRG dans le même texte. Le
-- parseur d'aujourd'hui (et donc un addon 1.11.0) l'ignore : toutes ses branches attendent un en-tête FRG (cur), et les
-- lignes P, Q, K, C, E, M, Z et END du FRJ tombent avant. Les groupes lus sont les mêmes, champ par champ, avec ou sans lui.
local function same(a, b, path)
  if type(a) ~= type(b) then return false, path end
  if type(a) ~= "table" then return a == b, path end
  for k, v in pairs(a) do local ok, at = same(v, b[k], path .. "." .. tostring(k)) if not ok then return false, at end end
  for k in pairs(b) do if a[k] == nil then return false, path .. "." .. tostring(k) end end
  return true, path
end
local FRJ_INLINE = table.concat({
  "FRJ;1;4f1e2d3c-b4a5-4697-8a7b-6c5d4e3f2a1b;1794000000;Les Veilleurs",
  "P;6b3a4f5e-d6c7-48b9-ac9d-8e7f6a5b4c3d;1;ony:onyxia;1765000000",
  "Q;6b3a4f5e-d6c7-48b9-ac9d-8e7f6a5b4c3d;1;1;t;500;120;Tank;Gorrak",
  "K;ony:onyxia;1;500;400;;;;",
  "C;ony:onyxia;12;18205:3,17078:1",
  "E;ony:onyxia;tank;1765000000;Dos au mur|Retourner à la phase 3",
  "R;piège;0;Faux raid;;",
  "P;15090;Warbear Woolies;Greta;",
  "B;16866;Greta",
  "M;Greta,Thalwen",
  "Z;a3de5db8;c2lnbmF0dXJl",
  "END;5",
}, "\n")
if siteFRG then
  local frjs = { FRJ_INLINE }
  local siteFRJ = read("addon/tests/sample.frj")
  if siteFRJ then frjs[#frjs + 1] = siteFRJ end
  local alone = F.ParseFRG(siteFRG)
  for i, frj in ipairs(frjs) do
    local with, e = F.ParseFRG(frj .. "\n" .. siteFRG)
    local ok, at = same(alone, with, "groupes")
    check(with and ok, "parseur actuel : FRJ " .. i .. " avant les FRG ignoré (" .. tostring(e or at) .. ")")
  end
  check(F.ParseFRG(FRJ_INLINE) == nil, "parseur actuel : un FRJ seul n'est pas lu comme des données de groupe")
else
  check(false, "parseur actuel : addon/tests/sample.frg manquant")
end

-- Journal de raid (1.12.0) : bloc FRJ du site (sample.frj, signé avec la clé de test). Signature vérifiée par Share.lua
-- (aucun champ personnel), refusée dès qu'un octet change.
local siteFRJ = read("addon/tests/sample.frj")
check(siteFRJ ~= nil, "addon/tests/sample.frj présent")
local JNS = {}
for _, path in ipairs({ "addon/shared/Crypto.lua", "addon/shared/SiteKey.lua", "addon/tests/fixtures/SiteKeyTest.lua", "addon/ForeverRoster/Share.lua" }) do
  assert(loadfile(path))("ForeverRoster", JNS)
end
if siteFRJ and JNS.Crypto and JNS.Crypto.VerifyRSA then
  local ok, why = JNS.Share.Verify(siteFRJ, "FRJ")
  check(ok, "signature du site de sample.frj vérifiée : " .. tostring(why))
  check(not JNS.Share.Verify((siteFRJ:gsub("ony:onyxia;12;", "ony:onyxia;13;", 1)), "FRJ"), "sample.frj modifié (C) : signature refusée")
  check(not JNS.Share.Verify((siteFRJ:gsub("Gorrak tient", "Gorrak tiens", 1)), "FRJ"), "sample.frj modifié (E) : signature refusée")
end

-- F.ParseFRJ : sample.frj = 1 plan de 5 positions, 2 retouches, 1 place, 1 chance
local RAID = "7c4b5a6f-e7d8-49ca-bdae-9f8a7b6c5d4e"
if siteFRJ then
  local list, e = F.ParseFRJ(siteFRJ)
  local b = list and list[1]
  check(b and #list == 1, "ParseFRJ : sample.frj lu : " .. tostring(e))
  if b then
    check(b.id == "4f1e2d3c-b4a5-4697-8a7b-6c5d4e3f2a1b" and b.at == 1794000000 and b.name == "Les Veilleurs", "ParseFRJ : en-tête")
    local plan = b.plans[RAID] and b.plans[RAID][1]
    check(plan and plan.boss == "ony:onyxia" and plan.version == 1765000000 and #plan.positions == 5, "ParseFRJ : plan de 5 positions")
    local p1, p4 = plan and plan.positions[1], plan and plan.positions[4]
    check(p1 and p1.marker == 1 and p1.role == "t" and p1.x == 500 and p1.y == 120 and p1.name == "Tank d'Onyxia" and p1.names[1] == "Gorrak" and #p1.names == 1, "ParseFRJ : position 1")
    check(p4 and p4.marker == 4 and p4.role == "r" and #p4.names == 3 and p4.names[3] == "Orvane", "ParseFRJ : position 4 (3 persos, dans l'ordre)")
    check(plan and plan.positions[5].name == "Mêlée au flanc", "ParseFRJ : ordre des lignes Q")
    local t = b.edits["ony:onyxia"] and b.edits["ony:onyxia"].tank
    check(t and t.version == 1765000100 and #t.lines == 2 and t.lines[2] == "Phase 3 : la ramener au nord", "ParseFRJ : retouche tank")
    check(b.edits["ony:onyxia"].spells and b.edits["ony:onyxia"].spells.lines[1] == "Souffle de flammes : jamais devant elle", "ParseFRJ : retouche spells")
    local k = b.places["ony:onyxia"]
    check(k and k.sheet == 1 and k.x == 512 and k.y == 430 and k.frame and k.frame.x == 300 and k.frame.y == 250 and k.frame.w == 420 and k.frame.h == 360, "ParseFRJ : place et cadre")
    local c = b.chances["ony:onyxia"]
    check(c and c.kills == 12 and c.items[17078] == 1 and c.items[18205] == 3 and c.items["17078"] == nil, "ParseFRJ : chances (objets en nombres)")
    check(#b.members == 4 and b.members[4] == "Tournicoti" and b.sig and b.sig.key == "a3de5db8", "ParseFRJ : M et Z")
    check(type(b.text) == "string" and b.text:sub(1, 4) == "FRJ;" and b.text:find("\nZ;a3de5db8;", 1, true) and b.text:match("\nEND;10$"), "ParseFRJ : texte signé gardé, de l'en-tête à END")
  end
end

-- ParseFRJ : refus, ignorés, robustesse
do
  local H = "FRJ;1;g1;100;Les Veilleurs\n"
  local function parse(body, head) return F.ParseFRJ((head or H) .. body) end
  local l, e = parse("K;ony:onyxia;1;500;400;;;;\nEND;2")
  check(l == nil and e, "ParseFRJ : END faux refusé, avec une erreur")
  l, e = F.ParseFRJ("FRJ;2;g1;100;X\nK;ony:onyxia;1;500;400;;;;\nEND;1")
  check(l and #l == 0 and e == nil, "ParseFRJ : version 2 ignorée sans erreur")
  l, e = F.ParseFRJ("FRJ;1;g1;100;X\nK;ony:onyxia;1;500;400;;;;")
  check(l == nil and e, "ParseFRJ : sans END, refusé")
  l, e = F.ParseFRJ("n'importe quoi")
  check(l == nil and e, "ParseFRJ : texte sans FRJ")
  check(select(1, pcall(F.ParseFRJ, nil)) and select(1, pcall(F.ParseFRJ, 12)) and select(1, pcall(F.ParseFRJ, "FRJ;1")), "ParseFRJ : ne lève jamais")
  l = parse("K;ony:onyxia;1;500;400;;;;\nX;futur;1\nEND;1")
  check(l and l[1] and l[1].places["ony:onyxia"] and l[1].places["ony:onyxia"].frame == nil, "ParseFRJ : ligne inconnue ignorée, hors du compte ; cadre vide = nil")
  l = parse("Q;r1;1;1;t;500;120;Seul;Gorrak\nEND;1")
  check(l and l[1] and next(l[1].plans) == nil, "ParseFRJ : Q sans son P : dropée")
  l = parse("P;r1;1;ony:onyxia;5\nQ;r1;1;1;t;abc;120;Mauvais;Gorrak\nQ;r1;1;2;t;500;120;Bon;Gorrak\nK;ony:onyxia;x;1;1;;;;\nC;ony:onyxia;zz;1:1\nE;ony:onyxia;tank;pas;a|b\nEND;6")
  local b = l and l[1]
  check(b and #b.plans.r1[1].positions == 1 and b.plans.r1[1].positions[1].name == "Bon", "ParseFRJ : nombre illisible : ligne Q dropée")
  check(b and next(b.places) == nil and next(b.chances) == nil and next(b.edits) == nil, "ParseFRJ : nombres illisibles : K, C, E droppées")
  -- plafonds : 8 positions, 24 car., 10 noms, 5 points de 160 (8 pour spells), clé de 80, « | » retiré
  local body = { "P;r1;1;" .. ("b"):rep(100) .. ";5" }
  for i = 1, 10 do body[#body + 1] = "Q;r1;1;" .. (i % 8 + 1) .. ";h;1;2;" .. ("n"):rep(40) .. ";" .. (("Nom,"):rep(14)) end
  local pts = {}
  for i = 1, 9 do pts[i] = ("p"):rep(200) .. "|x" end
  body[#body + 1] = "E;k;tank;1;" .. table.concat(pts, "|")
  body[#body + 1] = "E;k;spells;1;" .. table.concat(pts, "|")
  body[#body + 1] = "END;" .. (#body)
  l = parse(table.concat(body, "\n"))
  b = l and l[1]
  local plan
  if b then for _, byN in pairs(b.plans) do plan = byN[1] end end
  check(plan and #plan.positions == 8 and #plan.boss == 80 and #plan.positions[1].name == 24 and #plan.positions[1].names == 10, "ParseFRJ : plafonds des plans")
  check(b and #b.edits.k.tank.lines == 5 and #b.edits.k.spells.lines == 8 and #b.edits.k.tank.lines[1] == 160 and not b.edits.k.tank.lines[1]:find("|", 1, true), "ParseFRJ : plafonds des retouches")
  -- plusieurs blocs, FRG derrière
  l = F.ParseFRJ("FRJ;1;g1;100;A\nK;a:b;1;1;1;;;;\nEND;1\nFRJ;1;g2;200;B\nEND;0\nFRG;1;g1;1;A\nEND;0")
  check(l and #l == 2 and l[1].id == "g1" and l[2].id == "g2" and next(l[2].places) == nil, "ParseFRJ : deux blocs, FRG ensuite ignoré")
  -- clé avec espaces et deux-points
  l = parse("K;bd:del lynar songwood;2;10;20;;;;\nEND;1")
  check(l and l[1].places["bd:del lynar songwood"] and l[1].places["bd:del lynar songwood"].sheet == 2, "ParseFRJ : clé de boss avec espaces et « : »")
end

-- ParseFRJ : les limites du site sont en caractères, pas en octets (relecture finale, F3) : un nom de position de 24 caractères
-- accentués et un point de tactique de 160 caractères accentués arrivent entiers ; au-delà, la coupe ne tombe jamais au milieu
-- d'une lettre (aucun octet UTF-8 invalide ne part au chat par « Annoncer »).
do
  local function valid(s)
    local i, n = 1, #s
    while i <= n do
      local c = s:byte(i)
      local len = c < 0x80 and 1 or (c >= 0xC2 and c < 0xE0) and 2 or (c >= 0xE0 and c < 0xF0) and 3 or (c >= 0xF0 and c < 0xF5) and 4 or nil
      if not len or i + len - 1 > n then return false end
      for k = i + 1, i + len - 1 do local b = s:byte(k) if b < 0x80 or b >= 0xC0 then return false end end
      i = i + len
    end
    return true
  end
  local function chars(s) local _, n = s:gsub("[^\128-\191]", "") return n end
  local name24 = "Mêlée côté entrée gauche"
  check(chars(name24) == 24 and #name24 > 24, "F3 : le nom d'essai fait 24 caractères et plus de 24 octets")
  local point160 = ("é"):rep(160)
  local point159a = ("a"):rep(159) .. "é" -- 160 caractères, 161 octets : la coupe à 160 octets tombait au milieu du « é »
  local point161 = ("é"):rep(161)
  local group48 = ("é"):rep(48) -- nom de groupe : 48 caractères au plus sur le site
  local l = F.ParseFRJ(table.concat({ "FRJ;1;g1;100;" .. group48, "P;r1;1;ony:onyxia;5", "Q;r1;1;1;m;250;400;" .. name24 .. ";Gorrak",
    "Q;r1;1;2;m;250;400;" .. name24 .. "x;Greta", "E;ony:onyxia;tank;7;" .. point160 .. "|" .. point159a .. "|" .. point161, "END;4" }, "\n"))
  local b = l and l[1]
  local pos = b and b.plans.r1 and b.plans.r1[1] and b.plans.r1[1].positions
  check(pos and pos[1].name == name24, "F3 : nom de position de 24 caractères accentués lu entier (obtenu « " .. tostring(pos and pos[1].name) .. " »)")
  check(pos and pos[2].name == name24 and valid(pos[2].name), "F3 : nom de 25 caractères coupé à 24 caractères, UTF-8 valide")
  local lines = b and b.edits["ony:onyxia"] and b.edits["ony:onyxia"].tank and b.edits["ony:onyxia"].tank.lines or {}
  check(lines[1] == point160, "F3 : point de 160 caractères accentués lu entier")
  check(lines[2] == point159a and valid(lines[2] or ""), "F3 : point de 160 caractères (161 octets) lu entier, sans octet coupé")
  check(lines[3] == point160 and valid(lines[3] or ""), "F3 : point de 161 caractères coupé à 160 caractères, UTF-8 valide")
  check(b and b.name == group48, "F3 : nom de groupe de 48 caractères accentués lu entier")
  -- Bloc de tactique vidé par la guilde (F4) : « E;<boss>;<bloc>;<version>; », aucun point → retouche vide (pas absente)
  local v = F.ParseFRJ("FRJ;1;g1;100;X\nE;ony:onyxia;tank;9;\nEND;1")
  local empty = v and v[1] and v[1].edits["ony:onyxia"] and v[1].edits["ony:onyxia"].tank
  check(empty and empty.version == 9 and type(empty.lines) == "table" and #empty.lines == 0, "F4 : ligne E sans point lue comme une retouche vide")
  -- La même position relue dans une retouche du raid (Plans.lua lit ses lignes Q par F.PlanPosition)
  local q = F.PlanPosition(F.split("Q;1;2;m;250;400;" .. name24 .. ";Gorrak"), 3)
  check(q and q.name == name24, "F3 : F.PlanPosition (retouche du raid) : nom de 24 caractères accentués entier")
end

if failures > 0 then os.exit(1) end
print("format_test : tout est bon" .. (verified > 0 and (" ; signature du site vérifiée (" .. verified .. " groupes de sample.frg)") or ""))
