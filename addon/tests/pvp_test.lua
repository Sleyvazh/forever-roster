-- Tests hors jeu du suivi JcJ (Pvp.lua, PvpUI.lua) : lua5.1 addon/tests/pvp_test.lua (depuis la racine du dépôt)
-- Faux jeu : rang (faction majeure 2800), honneur, champs de bataille, marchand ; horloge et minuteries à la main ; cadres qui
-- gardent leurs textes, leurs tailles et leur visibilité. Les fichiers de l'addon sont les vrais (langue, socle, boîte à outils).
local failures, checks = 0, 0
local function check(cond, msg)
  checks = checks + 1
  if not cond then failures = failures + 1 io.stderr:write("ÉCHEC : " .. msg .. "\n") end
end
local function eq(got, want, msg) check(got == want, msg .. " : attendu « " .. tostring(want) .. " », reçu « " .. tostring(got) .. " »") end

-- Faux jeu ---------------------------------------------------------------------------------------------------------
local SECRET = setmetatable({}, { __tostring = function() error("valeur secrète lue") end })
function issecretvalue(v) return v == SECRET end
local W -- monde courant
local printed, timers, registered = {}, {}, {}
local realPrint = print
function print(...) local t = {} for i = 1, select("#", ...) do t[i] = tostring(select(i, ...)) end printed[#printed + 1] = table.concat(t, " ") end
function GetLocale() return W and W.locale or "frFR" end
function time() return W.now end
function GetServerTime() return W.now end
date = os.date
function strtrim(s) return (s:gsub("^%s+", ""):gsub("%s+$", "")) end
function tinsert(t, v) table.insert(t, v) end
C_Timer = { After = function(s, fn) timers[#timers + 1] = { at = W.now + s, fn = fn } end }
local function pass(seconds)
  W.now = W.now + seconds
  local due = timers
  timers = {}
  for _, t in ipairs(due) do if t.at <= W.now then t.fn() else timers[#timers + 1] = t end end
end

local function frame(kind)
  local f = { shown = true, text = "", scripts = {}, kind = kind }
  return setmetatable(f, { __index = function(_, k)
    if k == "Show" then return function(s) s.shown = true end end
    if k == "Hide" then return function(s) s.shown = false end end
    if k == "IsShown" then return function(s) return s.shown end end
    if k == "SetText" then return function(s, v) s.text = tostring(v or "") end end
    if k == "GetText" then return function(s) return s.text end end
    if k == "SetScript" then return function(s, n, fn) s.scripts[n] = fn end end
    if k == "SetWidth" then return function(s, w) assert(type(w) == "number" and w == w and w >= 0, "largeur invalide") s.width = w end end
    if k == "SetSize" then return function(s, w, h) assert(type(w) == "number" and type(h) == "number") s.width, s.height = w, h end end
    if k == "GetWidth" then return function(s) return rawget(s, "width") end end
    if k == "GetHeight" then return function(s) return rawget(s, "height") end end
    if k == "SetPoint" then return function(s, p, a, b, c, d) if type(a) == "number" then s.x, s.y = a, b else s.x, s.y = c, d end end end
    if k == "SetColorTexture" then return function(s, r, g, b) s.color = { r, g, b } end end
    if k == "SetTextColor" then return function(s, r, g, b) s.color = { r, g, b } end end
    if k == "GetStringWidth" then return function(s) return #s.text * 7 end end
    if k == "SetFontString" then return function(s, fs) s.fs = fs end end
    if k == "GetFontString" then return function(s) return rawget(s, "fs") end end
    if k == "RegisterEvent" then return function(s, e) registered[e] = s end end
    if k:match("^Create") then return function() return frame(k) end end
    return function() end
  end })
end
CreateFrame = frame
UIParent, UISpecialFrames, SlashCmdList, Enum = frame(), {}, {}, { PvPRanks = { Rank_1 = 5 }, PvPMatchState = { Complete = 5 } }
local tip
GameTooltip = { SetOwner = function() tip = {} end, AddLine = function(_, t) tip[#tip + 1] = t end, Show = function() end, Hide = function() end }
local function fire(e, ...) local f = registered[e] if f then f.scripts.OnEvent(f, e, ...) end end

local STEPS = { 750, 1650, 2700, 3900, 5250, 6750, 8400, 10200, 12150, 14250, 16600, 19100, 21750, 24750 }
local TITLES = { "Éclaireur", "Grunt", "Sergent", "Sergent-chef", "Adjudant", "Garde de pierre", "Garde de sang", "Légionnaire", "Centurion", "Champion",
  "Lieutenant général", "Général", "Seigneur de guerre", "Grand seigneur de guerre" }
for i, t in ipairs(TITLES) do _G["PVP_RANK_" .. (4 + i) .. "_0"] = t end
function GetText(k) return _G[k] end
C_MajorFactions = {
  GetMajorFactionProgressionInfo = function(id)
    if id ~= 2800 or W.noRank then return nil end
    local level = 0
    for r, v in ipairs(STEPS) do if W.points >= v then level = r end end
    return { renownLevel = W.secretRank and SECRET or level, renownReputationEarned = W.points - (STEPS[level] or 0), renownLevelThreshold = 1, currentWeekProgressiveMaxLevel = W.cap, maxLevel = 14 }
  end,
  GetTotalReputationForRenownLevel = function(_, r) return STEPS[r] or 0 end,
  GetRenownRewardsForLevel = function(_, r) return W.rewards[r] or {} end,
}
C_CurrencyInfo = { GetCurrencyInfo = function(id) return { quantity = id == 1901 and W.honor or 0 } end }
C_PvP = {
  GetActiveMatchState = function() return W.state end, GetActiveMatchWinner = function() return W.winner end, GetActiveMatchDuration = function() return 600 end,
  GetScoreInfoByPlayerGuid = function() return W.score end,
}
function GetBattlefieldArenaFaction() return W.side end
function GetCurrentArenaSeason() return W.season end
function UnitGUID() return "Player-1" end
function UnitSex() return 2 end
function UnitName(u) if u == "player" then return W.me end local i = tonumber(u:match("^party(%d)")) return i and W.party[i] end
function GetRealmName() return "Forever EU" end
function UnitFactionGroup() return "Horde" end
function IsInInstance() if W.map then return true, "pvp" end return false, "none" end
function GetInstanceInfo() return W.maps[W.map] or "Orgrimmar", "pvp", 0, "", 10, 0, false, W.map or 1 end
function IsInGroup(c) if c == 2 then return W.map ~= nil end return #W.party > 0 end
function IsInRaid() return false end
function InCombatLockdown() return false end
function GetMaxBattlefieldID() return 1 end
function GetBattlefieldStatus() return W.queue end
function GetItemInfo(id) return W.items[id], "|Hitem:" .. id .. "|h[" .. tostring(W.items[id]) .. "]|h" end
function GetItemInfoInstant(id) return id, "", "", "", 0, id == 500 and 0 or 4 end
function GetItemCount(id) return W.bags[id] or 0 end
function GetMerchantNumItems() return #W.shop end
function GetMerchantItemID(i) return W.shop[i].id end
function GetMerchantItemLink(i) return "|Hitem:" .. W.shop[i].id .. "|h[" .. W.items[W.shop[i].id] .. "]|h" end
function GetMerchantItemCostInfo(i) return #W.shop[i].cost end
function GetMerchantItemCostItem(i, k) local c = W.shop[i].cost[k] return 1, c[2], c[1], "" end

local function world(over)
  W = { now = 1798750000, locale = "frFR", me = "Tournicoti", points = 5725, cap = 14, honor = 8400, season = 1, side = 0, state = 0, party = {}, bags = {}, queue = "none", shop = {},
    maps = { [489] = "Goulet des Chanteguerres", [529] = "Bassin d'Arathi" },
    items = { [101] = "Tabard de la Horde", [103] = "Cape de sergent", [500] = "Potion de combat", [700] = "Gants", [701] = "Brassards", [20558] = "Marque du Goulet" },
    rewards = { [1] = { { itemID = 101, name = "", description = "Tabard" } }, [3] = { { itemID = 103, name = "Cape", description = "Cape de sergent" } },
      [5] = { { itemID = 500, name = "Potions de combat" } }, [6] = { { description = "Tabard d'élite" } } } }
  for k, v in pairs(over or {}) do W[k] = v end
  printed, timers = {}, {}
end
local ns
-- Charge les vrais fichiers ; db : sauvegarde (nil : première installation)
local function boot(db)
  registered = {}
  ns = {}
  ForeverRosterDB = db
  for _, f in ipairs({ "shared/Locale", "shared/Locale_en_Kit", "ForeverRoster/Locale_en", "ForeverRoster/Core", "shared/Kit" }) do assert(loadfile("addon/" .. f .. ".lua"))("ForeverRoster", ns) end
  ns.UI = { Refresh = function() end, RefreshJcj = function() end, switch = function(on, fn) return { on and "Activé" or "Coupé", 110, fn, { color = { 1, 1, 1 }, selected = on } } end }
  for _, f in ipairs({ "Pvp", "PvpUI" }) do assert(loadfile("addon/ForeverRoster/" .. f .. ".lua"))("ForeverRoster", ns) end
  ForeverRosterDB = ForeverRosterDB or {}
  ns.LocaleReady()
  printed = {}
end
local function start(over) world(over) boot() ns.Pvp.SetEnabled(true) fire("PLAYER_ENTERING_WORLD", true, false) end
local function enter(map) W.map, W.state = map or 489, 3 fire("PLAYER_ENTERING_WORLD", false, false) end
local function finish(winner, duration) W.state, W.winner = 5, winner fire("PVP_MATCH_COMPLETE", winner, duration or 840) end
local function leave(points, honor)
  W.points, W.honor = W.points + (points or 0), W.honor + (honor or 0)
  W.map, W.state = nil, 0
  fire("PLAYER_ENTERING_WORLD", false, false)
  pass(5)
end
local function play(result, points, honor, map) enter(map) finish(result == "w" and 0 or result == "l" and 1 or 255) leave(points, honor) pass(60) end
local function last() local g = ns.Pvp.Char().games return g[#g] end
-- Copie de la sauvegarde comme la fait le jeu : sans références partagées
local function saved(v) if type(v) ~= "table" then return v end local o = {} for k, x in pairs(v) do o[k] = saved(x) end return o end

-- Relevé -----------------------------------------------------------------------------------------------------------
world() boot()
fire("PLAYER_ENTERING_WORLD", true, false)
play("w", 100, 400)
check(ForeverRosterDB.pvp == nil or next(ForeverRosterDB.pvp.chars or {}) == nil, "coupé d'office : rien n'est relevé")
eq(#printed, 0, "coupé d'office : rien dans le chat")

start()
W.score = { killingBlows = 1, deaths = 2, honorableKills = 9, damageDone = 1200, healingDone = 38200, honorGained = 400 }
W.party = { "Tharok", "Miravel" } fire("GROUP_ROSTER_UPDATE")
W.queue = "queued" fire("UPDATE_BATTLEFIELD_STATUS", 1) pass(180) W.queue = "confirm" fire("UPDATE_BATTLEFIELD_STATUS", 1)
W.map, W.party = 489, { "Inconnu" } fire("GROUP_ROSTER_UPDATE") enter() finish(0, 840) leave(100, 412)
local g = last()
eq(g.r, "w", "victoire") eq(g.p, 100, "points de la partie") eq(g.h, 412, "honneur de la partie") eq(g.dur, 840, "durée") eq(g.wait, 180, "attente")
eq(g.heal, 38200, "soins") eq(g.kb, 1, "coups fatals") eq(table.concat(g.with, ","), "Miravel,Tharok", "groupe d'avant l'entrée seulement")
eq(printed[1], "|cffe3b54bForever Roster|r : victoire, Goulet des Chanteguerres, +100 points de rang, +412 honneur. Encore 15 parties environ avant le rang 6.", "ligne de fin de partie")
eq(#printed, 1, "une seule ligne")
W.party = {} fire("GROUP_ROSTER_UPDATE")
play("l", 25, 168, 529) eq(last().r, "l", "défaite") check(last().with == nil, "joué seul")
play("d", 25, 100) eq(last().r, "d", "match nul (255)")
enter() leave() eq(last().r, "q", "partie quittée")
local t = ns.Pvp.Record()
eq(t.w .. t.l .. t.d .. t.q, "1111", "totaux") eq(t.bg[529].l, 1, "défaite rangée à Arathi")
W.side = 1 enter() finish(0) leave(25) eq(last().r, "l", "dans l'équipe 1, la victoire de l'équipe 0 est une défaite") W.side = 0

-- Scores : cachés à la fin, lisibles ensuite ; jamais lisibles
start() enter() W.score = SECRET finish(0) check(last().kb == nil, "scores secrets laissés") W.score = { killingBlows = 3, deaths = SECRET, damageDone = 10, healingDone = 0 }
fire("UPDATE_BATTLEFIELD_SCORE") eq(last().kb, 3, "scores complétés") check(last().dt == nil, "champ secret laissé vide")
leave(100, 0) eq(last().r, "w", "partie comptée")
start() enter() W.state, W.winner = 5, 0 fire("PVP_MATCH_COMPLETE", SECRET, SECRET) eq(last().r, "w", "vainqueur caché dans l'événement : relu dans le jeu")

-- /reload pendant la partie, puis après la fin
start() enter() pass(300)
boot(saved(ForeverRosterDB)) fire("PLAYER_ENTERING_WORLD", false, true) finish(1) leave(25, 50)
eq(#ns.Pvp.Char().games, 1, "/reload : une seule partie") eq(last().r, "l", "/reload : son résultat") eq(last().p, 25, "/reload : ses points")
enter() finish(0) boot(saved(ForeverRosterDB)) fire("PLAYER_ENTERING_WORLD", false, true) leave(100, 300)
eq(#ns.Pvp.Char().games, 2, "/reload après la fin : pas de doublon") eq(last().p, 100, "/reload après la fin : points")
enter() W.state, W.winner = 5, 0 boot(saved(ForeverRosterDB)) fire("PLAYER_ENTERING_WORLD", false, true) eq(last().r, "w", "finie pendant le rechargement") leave()
-- Déconnecté en partie, revenu dehors
enter() W.map, W.state = nil, 0 boot(saved(ForeverRosterDB)) fire("PLAYER_ENTERING_WORLD", true, false) pass(5) eq(last().r, "q", "déconnecté : quittée")
-- Enchaîner deux parties en moins de 5 s
start() enter() finish(0) W.points = W.points + 100 W.map, W.state = nil, 0 fire("PLAYER_ENTERING_WORLD", false, false) enter(529)
eq(ns.Pvp.Char().games[1].p, 100, "partie suivante tout de suite : points de la première gardés") finish(1) leave(25) eq(last().p, 25, "et de la seconde") eq(#ns.Pvp.Char().games, 2, "deux parties")

-- Rangs datés
start({ points = 5200 }) check(ns.Pvp.Up(nil, 4) == nil, "rang d'avant le suivi : pas de date")
play("w", 100) check(ns.Pvp.Up(nil, 5) ~= nil, "rang 5 daté") eq(ns.Pvp.Up(nil, 5).g, 1, "après 1 partie")
W.points = 8400 fire("UPDATE_FACTION") check(ns.Pvp.Up(nil, 6) and ns.Pvp.Up(nil, 7), "deux rangs d'un coup")
ns.Pvp.SetEnabled(false) W.points = 10200 ns.Pvp.SetEnabled(true) check(ns.Pvp.Up(nil, 8) == nil, "rang gagné pendant une pause : pas de fausse date")
W.secretRank = true fire("UPDATE_FACTION") eq(ns.Pvp.Rank().level, 8, "rang caché : le dernier connu reste") W.secretRank = nil

-- Estimation
start() local e = ns.Pvp.Estimate(nil, 6) eq(e.missing, 1025, "points manquants") eq(e.games, 17, "sans partie : 62,5 points de moyenne") eq(e.wins, 11, "victoires de suite") check(e.rough, "estimation grossière")
for i = 1, 5 do play(i <= 3 and "w" or "l", i <= 3 and 100 or 25) end
e = ns.Pvp.Estimate(nil, 6) eq(e.missing, 675, "675 points") eq(e.games, 10, "moyenne de 70") eq(e.wins, 7, "7 victoires") check(not e.rough, "5 parties : estimation franche")
check(ns.Pvp.Estimate(nil, 5) == nil, "rang passé : pas d'estimation")
start({ points = 5250, cap = 5 }) play("w", 0) check(last().cap, "partie au plafond marquée") check(ns.Pvp.Estimate(nil, 6).capped, "plafond de la semaine")
check(printed[1]:find("Plafond de la semaine atteint.", 1, true), "plafond dit dans le chat")
W.cap = 8 fire("UPDATE_FACTION") check(ns.Pvp.Estimate(nil, 9).beyond, "rang au-delà du plafond") check(ns.Pvp.Estimate(nil, 6).rough, "partie au plafond hors de la moyenne")

start({ points = 5000 }) for _ = 1, 5 do play("w", 50) end
eq(ns.Pvp.Rank().level, 5, "rang 5 à 5 250") W.cap = 5 fire("UPDATE_FACTION") for _ = 1, 5 do play("w", 0) end W.cap = 6 fire("UPDATE_FACTION")
eq(ns.Pvp.Estimate(nil, 6).games, 30, "1 500 points à 50 de moyenne : les parties à 0 du plafond ne comptent pas")

-- Saison suivante, 1 001 parties
start() play("w", 100) W.season, W.points = 2, 0 fire("PLAYER_ENTERING_WORLD", true, false)
eq(ns.Pvp.Record().w, 0, "nouvelle saison : compteurs à zéro") eq(#ns.Pvp.Char().games, 1, "anciennes parties gardées") eq(ns.Pvp.Rank().level, 0, "rang remis à zéro")
W.season = 0 fire("PLAYER_ENTERING_WORLD", true, false) eq(ns.Pvp.Season(), 2, "saison pas encore donnée : la dernière connue")
start() for _ = 1, 1001 do play("w", 0) end eq(#ns.Pvp.Char().games, 1000, "1 000 parties au plus") eq(ns.Pvp.Record().w, 1001, "les totaux restent")

-- Envoi au site (1.14.0) : seulement si le site cite le perso (PV) ; par paquets de 200 ; les mêmes lignes sont relues par pvp.test.ts
start() W.score = { killingBlows = 1, deaths = 2, honorableKills = 9, damageDone = 1200, healingDone = 38200, honorGained = 400 }
local me, since = "Tournicoti-Forever EU", nil
ns.Group = { PvpSince = function(name) return name == me and since or nil end }
local function text(lines) local o = {} for i, l in ipairs(lines) do local f = {} for k, v in ipairs(l) do f[k] = tostring(v) end o[i] = table.concat(f, ";") end return table.concat(o, "\n") end
W.party = { "Tharok" } fire("GROUP_ROSTER_UPDATE") play("w", 100, 412) play("l", 25, 168, 529) local t0 = ns.Pvp.Char().games[1].t
eq(#ns.Pvp.SummaryLines(me) + #ns.Pvp.GameLines(me), 0, "pas activé sur le site : rien ne part") eq(ns.Pvp.Stamp(me), "", "ni dans l'empreinte")
since = 100
eq(text(ns.Pvp.SummaryLines(me)), "PR;1;5;5850;14;14;750,1650,2700,3900,5250,6750,8400,10200,12150,14250,16600,19100,21750,24750\nPB;1;0;489:1:0:0,529:0:1:0\nPM;489;Goulet des Chanteguerres\nPM;529;Bassin d'Arathi", "résumé")
local lines, lastT = ns.Pvp.GameLines(me)
eq(text({ lines[1] }), "PG;" .. t0 .. ";1;489;w;840;;100;412;1;2;1200;38200;0", "une partie, sans le nom des joueurs du groupe") eq(#lines, 2, "les deux parties") check(not text(lines):find("Tharok"), "groupe jamais envoyé")
eq(ns.Pvp.Stamp(me), "pvp;100", "activation dans l'empreinte") ns.Pvp.Sent(me, lastT) eq(#ns.Pvp.GameLines(me), 0, "déjà envoyées") eq(#ns.Pvp.GameLines(me, true), 2, "Tout renvoyer")
enter() finish(0) eq(#ns.Pvp.GameLines(me), 0, "points pas encore connus : la partie attend") eq(ns.Pvp.Stamp(me), "pvp;100;~", "l'attente est dans l'empreinte") leave(100, 0) eq(ns.Pvp.Stamp(me), "pvp;100", "puis plus") check(ns.Pvp.More(me), "il en reste") eq(#ns.Pvp.GameLines(me), 1, "puis elle part")
since = 200 eq(#ns.Pvp.GameLines(me), 3, "réactivé sur le site : tout repart") since = nil eq(#ns.Pvp.GameLines(me), 0, "arrêté : plus rien") since = 200
for _ = 1, 448 do play("w", 0) end
local seen, stamps = {}, {}
for i = 1, 3 do
  local l, last = ns.Pvp.GameLines(me) stamps[i] = ns.Pvp.Stamp(me) eq(#l, i < 3 and 200 or 51, "paquet " .. i)
  for _, x in ipairs(l) do check(not seen[x[2]], "pas deux fois la même") seen[x[2]] = true end
  ns.Pvp.MarkOut(me, "s" .. i, last) ns.Pvp.Ack(me, "vieux") eq(ns.Pvp.GameLines(me)[1][2], l[1][2], "vieil accusé ignoré") ns.Pvp.Ack(me, "s" .. i) ns.Pvp.Ack(me, "s" .. i)
end
eq(#ns.Pvp.GameLines(me), 0, "tout est parti") check(stamps[1] ~= stamps[2] and stamps[2] ~= stamps[3] and stamps[3] == ns.Pvp.Stamp(me), "chaque paquet change l'empreinte, sauf le dernier")
ns.Pvp.SetEnabled(false) eq(#ns.Pvp.SummaryLines(me), 0, "onglet coupé en jeu : rien ne part")

-- Marchand, objets visés, déjà obtenus
start()
W.shop = { { id = 700, cost = { { "|Hcurrency:1901|h", 7500 }, { "|Hitem:20558|h", 10 } } }, { id = 701, cost = { { "|Hcurrency:1901|h", 4500 }, { "|Hitem:20558|h", 10 } } }, { id = 500, cost = {} } }
W.bags[20558] = 14 fire("MERCHANT_SHOW")
eq(ns.Pvp.Prices()[700].h, 7500, "prix lu") check(ns.Pvp.Prices()[500] == nil, "sans prix en honneur : ignoré")
ns.Pvp.ToggleGoal(700) ns.Pvp.ToggleGoal(701) ns.Pvp.ToggleGoal(999)
local goals = ns.Pvp.Goals() eq(goals.honor, 12000, "total visé") eq(goals.have, 8400, "honneur possédé") eq(goals.marks[1].need .. "/" .. goals.marks[1].have, "20/14", "marques") eq(#goals.items, 2, "objet sans prix refusé")
W.bags[701] = 1 fire("BAG_UPDATE_DELAYED") eq(ns.Pvp.Goals().honor, 7500, "objet acheté : retiré des objectifs")
eq(ns.Pvp.Owned(nil, ns.Pvp.Rewards(3)[1]), false, "cape pas achetée") W.bags[103] = 1 fire("BAG_UPDATE_DELAYED") W.bags[103] = nil
eq(ns.Pvp.Owned(nil, ns.Pvp.Rewards(3)[1]), true, "vue une fois : reste cochée") eq(ns.Pvp.Owned(nil, ns.Pvp.Rewards(5)[1]), nil, "potions : pas de case")

-- Page -------------------------------------------------------------------------------------------------------------
local page
local function open(w, h) page = frame() page.width, page.height = w or 584, h or 502 ns.PvpUI.BuildTab(page) ns.PvpUI.RefreshTab(page) return page.jcj end
local function draw() ns.PvpUI.RefreshTab(page) end
local function click(b) b.scripts.OnClick(b) draw() end
start() local o = open()
ns.UI.RefreshJcj = draw
eq(o.main.title.text, "Adjudant", "titre du rang") eq(o.main.sub.text, "rang 5", "numéro du rang")
eq(o.main.head.text, "Au rang 6, Garde de pierre", "rang suivant choisi") eq(o.main.name.text, "Tabard d'élite", "sa récompense")
eq(o.main.big.text, "Environ 17 parties", "sans historique : environ") eq(o.main.small.text, "ou 11 victoires de suite", "au plus vite")
click(o.main.ranks[3]) eq(o.main.head.text, "Rang 3, Sergent", "clic sur le rang 3") eq(o.main.name.text, "Cape", "sa récompense") eq(o.main.state.text, "à acheter", "pas achetée") eq(o.main.big.text, "Déjà passé", "sans date")
click(o.main.ranks[5]) eq(o.main.state.text, "", "potions : pas d'état")
check(o.main.ranks[14].x + o.main.ranks[14].width / 2 <= 584, "la frise tient dans la page") check(o.main.done.width > 4 * (584 - 44) / 13, "trait doré au-delà du rang 5")
o.main.ranks[6].scripts.OnEnter(o.main.ranks[6]) eq(tip[1], "Garde de pierre  ·  rang 6", "survol d'un rang")
ns.PvpUI.V.rank = nil
for i = 1, 5 do play(i <= 3 and "w" or "l", i <= 3 and 100 or 25, 400, i == 1 and 529 or 489) end draw()
eq(o.main.big.text, "Encore 10 parties", "avec 5 parties") eq(o.main.w.text .. "-" .. o.main.l.text, "3-2", "victoires et défaites")
check(o.main.goal.name.text:find("marchand"), "sans prix : inviter chez le marchand")
click(o.main.games) check(o.games.shown and not o.main.shown, "Mes parties") eq(o.games.maps[1].name.text, "Goulet des Chanteguerres", "le plus joué d'abord") eq(o.games.maps[1].score.text, "2 – 2", "son bilan")
eq(o.games.grid.n, 5, "5 lignes") o.games.grid.rows[5].tip(1, frame()) eq(tip[1], "Bassin d'Arathi, 14 min", "survol d'une partie")
click(o.back) check(o.main.shown, "retour")
W.shop = { { id = 700, cost = { { "|Hcurrency:1901|h", 7500 }, { "|Hitem:20558|h", 10 } } } } fire("MERCHANT_SHOW") draw()
click(o.main.goal) check(o.goals.shown, "objets à viser") local b = o.goals.list.Button("Choisir") check(b, "bouton Choisir") click(b) check(o.goals.list.Button("Choisi"), "objet choisi")
click(o.back) eq(o.main.goal.name.text, "Gants", "objet visé") eq(o.main.goal.sum.text, "10 400 / 7 500 honneur", "honneur visé") check(o.main.goal.bar.width <= 568, "barre pleine au plus")
-- Autre perso, puis tous
W.me, W.points = "Orson", 0 fire("PLAYER_ENTERING_WORLD", true, false) draw()
eq(o.main.title.text, "Rang 0", "aucun rang : pas d'erreur") eq(o.main.sub.text, "pas encore de rang", "dit en clair") eq(o.main.head.text, "Au rang 1, Éclaireur", "premier rang visé") check(not o.main.done.shown, "pas de trait doré")
ns.PvpUI.V.key = "Tournicoti-Forever EU" draw() eq(o.main.title.text, "Adjudant", "autre perso") eq(o.main.w.text, "3", "ses victoires")
ns.PvpUI.V.key = "*" draw() check(o.all.shown, "tous mes persos") eq(o.all.hint.text, "3 victoires, 2 défaites", "total") click(o.all.list.Button("Mes parties")) eq(o.games.grid.n, 5, "parties de tous les persos")
-- Rang 14, rang inconnu, page étroite et large, page coupée
start({ points = 24750 }) o = open() eq(o.main.head.text, "Rang 14, Grand seigneur de guerre", "rang 14 : dernier rang choisi") eq(o.main.name.text, "récompense inconnue", "récompense pas donnée par le jeu") eq(o.main.big.text, "Déjà passé", "plus rien à jouer")
play("w", 0) check(not printed[1]:find("rang 15"), "pas de rang 15")
start({ noRank = true }) o = open() eq(o.main.title.text, "Rang inconnu", "rang inconnu") eq(o.main.big.text, "", "pas d'estimation sans rang")
start() o = open(464, 422) check(o.main.goal.y - 38 >= -422, "tout tient à 640 × 480") o = open(1024, 842) check(o.main.goal.y - 38 >= -842, "et en grand")
ns.Pvp.SetEnabled(false) draw() check(o.off.shown and not o.main.shown, "coupé : page d'explication") click(o.off.go) check(ns.Pvp.Enabled(), "Activer")
ns.PvpUI.FillOptions({ Header = function() end, Add = function(_, bs) if bs then o.switch = bs[1] end end }) o.switch[3]() check(ForeverRosterDB.pvp.chat == false, "ligne du chat coupée")
play("w", 100) eq(#printed, 0, "plus de ligne dans le chat")
ns.PvpUI.FillOptions({ Header = function() end, Add = function(_, bs) if bs then o.switch = bs[1] end end }) o.switch[3]() check(ForeverRosterDB.pvp.chat == nil, "et remise")

-- Anglais
start({ locale = "enUS" }) o = open() eq(o.main.sub.text, "rank 5", "anglais : rang") eq(o.main.small.text, "or 11 wins in a row", "anglais : victoires") eq(o.games.title.text, "My games", "anglais : parties")
play("w", 100, 1412) check(printed[1]:find("win, .-, %+100 rank points, %+1,412 honor%. About 15 games left before rank 6%."), "anglais : ligne du chat : " .. tostring(printed[1]))
for _ = 1, 5 do play("w", 100) end W.points = 6750 fire("UPDATE_FACTION") draw() check(o.main.ranks[6].date.text:match("^%a%a%a %d+$"), "anglais : date en toutes lettres")

realPrint(("pvp_test : %d vérifications, %d échec%s"):format(checks, failures, failures > 1 and "s" or ""))
os.exit(failures == 0 and 0 or 1)
