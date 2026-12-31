-- Simulation minimale de l'API de WoW : charge l'addon dans l'ordre du .toc et lance ses commandes.
-- lua5.1 addon/tests/wow_sim.lua (depuis la racine du dépôt). Échoue si une commande lève une erreur.
-- Textes de l'interface (addon/tests/locale_audit.lua) ; langue du client : WOW_LOCALE (frFR par défaut)
LOCALE_AUDIT = dofile("addon/tests/locale_audit.lua")
function GetLocale() return os.getenv("WOW_LOCALE") or "frFR" end
local printed = {}
function print(...) local t = {} for i = 1, select("#", ...) do t[#t + 1] = tostring(select(i, ...)) end printed[#printed + 1] = table.concat(t, " ") LOCALE_AUDIT.show(printed[#printed]) end

-- Cadres : toute méthode existe et ne fait rien (sauf texte et visibilité, utiles aux vérifications)
-- TEXTS : dernier cadre qui affiche ce texte (boutons). Table ordinaire, pas une table faible : dans le jeu, un cadre vit
-- jusqu'au /reload ; avec une table faible, le ramasse-miettes de Lua en retirait des boutons à un moment qui dépendait
-- de la mémoire utilisée, et une vérification pouvait échouer sans que l'addon ait changé (vu le 12/11/2026).
TEXTS = {}
local function frame()
  -- Comme le vrai client, un cadre créé est montré : seulement quand un test allume SIM_SHOWN_DEFAULT (les autres tests comptent sur « caché »)
  local f = { shown = SIM_SHOWN_DEFAULT == true, text = "", scripts = {} }
  return setmetatable(f, { __index = function(t, k)
    if k == "Show" then return function(self) self.shown = true local h = rawget(self, "scripts").OnShow if h then h(self) end end end
    if k == "Hide" then return function(self) self.shown = false local h = rawget(self, "scripts").OnHide if h then h(self) end end end
    if k == "IsShown" then return function(self) return self.shown end end
    if k == "SetText" then return function(self, v) self.text = v if v then TEXTS[v] = self LOCALE_AUDIT.show(v) end end end
    if k == "AddLine" or k == "AddDoubleLine" then return function(_, x, y) LOCALE_AUDIT.show(x) LOCALE_AUDIT.show(y) end end
    if k == "GetText" then return function(self) return self.text end end
    if k == "SetScript" then return function(self, n, fn) rawget(self, "scripts")[n] = fn end end
    if k == "GetStringHeight" then return function() return 100 end end
    -- Comme le client : une texture masquée (SetMask) refuse SetTexCoord (erreur vue en jeu, Taverne 1.10.0)
    if k == "SetMask" then return function(self) rawset(self, "masked", true) end end
    -- Comme le client : SetTexture(numéro de fichier) peut rendre false quand la tuile ne se charge pas (TEXTURE_FAIL : numéros qui échouent)
    if k == "SetTexture" then return function(self, file) rawset(self, "texture", file) if TEXTURE_FAIL and TEXTURE_FAIL[file] then return false end end end
    if k == "SetTexCoord" then return function(self, ...)
      if rawget(self, "masked") then error("Texture:SetTexCoord(): Cannot set tex coords when texture has mask.") end
      rawset(self, "rec_coord", { ... }) -- derniers arguments reçus (gauche, droite, haut, bas), pour les tests de géométrie
    end end
    -- Derniers arguments de SetPoint, SetSize et SetColorTexture (rien d'autre ne change) : les tests de la carte lisent ce qui part vraiment vers la texture
    -- Les ancrages posés depuis le dernier ClearAllPoints sont aussi gardés (anchors), pour la mise en page simulée (SIM_LAYOUT, plus bas)
    if k == "SetPoint" then return function(self, ...)
      rawset(self, "rec_point", { ... })
      local a = rawget(self, "anchors") or {}
      rawset(self, "anchors", a)
      local args = { ... }
      a[tostring(args[1])] = args
    end end
    if k == "ClearAllPoints" then return function(self) rawset(self, "anchors", {}) end end
    -- Crochets (HookScript) : gardés, lancés seulement par la mise en page simulée (simNextFrame)
    if k == "HookScript" then return function(self, n, fn)
      local h = rawget(self, "hooks") or {}
      rawset(self, "hooks", h)
      h[n] = h[n] or {}
      table.insert(h[n], fn)
    end end
    -- Mise en page simulée, seulement quand un test l'allume (SIM_LAYOUT) : comme le client, lire la largeur ou la hauteur d'un cadre
    -- calcule sa taille d'après ses ancrages ; une taille changée lance OnSizeChanged à l'image suivante (simNextFrame). IsVisible
    -- rend alors l'état affiché. Éteinte : rien ne change pour les autres tests (GetWidth et IsVisible ne rendent rien).
    if (k == "GetWidth" or k == "GetHeight") and SIM_LAYOUT then return function(self) simResolve(self) end end
    if k == "IsVisible" and SIM_LAYOUT then return function(self) return self.shown end end
    if k == "SetSize" then return function(self, w, h) rawset(self, "rec_size", { w, h }) end end
    -- Largeur posée et retour à la ligne coupé (SetWidth, SetWordWrap), gardés ; GetStringWidth ne rend rien sauf si un test allume SIM_TEXTWIDTH :
    -- alors, comme le vrai client, un texte de largeur posée et sans retour à la ligne rend le plus petit de sa largeur propre (simTextW, sinon
    -- 7 px par octet) et de la largeur posée
    if k == "SetWidth" then return function(self, w) rawset(self, "set_width", w) end end
    if k == "SetWordWrap" then return function(self, on) rawset(self, "nowrap", on == false) end end
    if k == "GetStringWidth" and SIM_TEXTWIDTH then return function(self)
      local tw = rawget(self, "simTextW") or #(rawget(self, "text") or "") * 7
      local sw = rawget(self, "set_width")
      if sw and sw > 0 and rawget(self, "nowrap") then return math.min(tw, sw) end
      return tw
    end end
    if k == "SetColorTexture" then return function(self, ...) rawset(self, "rec_color", { ... }) end end
    -- Teinte d'une image (SetVertexColor) : gardée (rec_vertex), comme rec_color pour une couleur unie
    if k == "SetVertexColor" then return function(self, ...) rawset(self, "rec_vertex", { ... }) end end
    -- Bouton sécurisé (Taverne, « Lancer ») : comme dans le jeu, ses attributs ne changent pas en combat (action bloquée)
    if k == "SetAttribute" then return function(self, a, v)
      if InCombatLockdown and InCombatLockdown() then error("SetAttribute en combat (" .. tostring(a) .. ")") end
      local at = rawget(self, "attrs") or {}
      rawset(self, "attrs", at)
      at[a] = v
    end end
    if k == "GetAttribute" then return function(self, a) local at = rawget(self, "attrs") return at and at[a] end end
    -- Couche et sous-couche d'une texture créée (CreateTexture(nom, couche, modèle, sous-couche)) ou changée (SetDrawLayer), gardées
    -- (rec_layer) : les tests de l'empilement des tuiles les lisent
    if k == "CreateTexture" then return function(_, _, layer, _, sub) local t = frame() rawset(t, "rec_layer", { layer, sub or 0 }) return t end end
    if k == "SetDrawLayer" then return function(self, layer, sub) rawset(self, "rec_layer", { layer, sub or 0 }) end end
    if k:match("^Create") then return function() return frame() end end
    return function() end
  end })
end
-- Mise en page simulée (SIM_LAYOUT) : la taille d'un cadre est celle que donnent ses ancrages. simResolve la calcule (comme une
-- lecture de GetWidth dans le client) et note si elle a changé depuis le calcul précédent ; simNextFrame(f) passe à l'image
-- suivante pour ce cadre : taille recalculée, et OnSizeChanged (script et crochets) lancé si elle a changé. Rend vrai si lancé.
local function anchorKey(f)
  local a, keys = rawget(f, "anchors") or {}, {}
  for point, args in pairs(a) do
    local parts = {}
    for i = 1, 5 do parts[i] = tostring(args[i]) end
    keys[#keys + 1] = point .. "=" .. table.concat(parts, ",")
  end
  table.sort(keys)
  return table.concat(keys, ";")
end
function simResolve(f)
  local key = anchorKey(f)
  local laid = rawget(f, "laidKey")
  if laid ~= nil and laid ~= key then rawset(f, "sizeChanged", true) end
  rawset(f, "laidKey", key)
end
function simNextFrame(f)
  simResolve(f)
  if not rawget(f, "sizeChanged") then return false end
  rawset(f, "sizeChanged", nil)
  local s = rawget(f, "scripts").OnSizeChanged
  if s then s(f) end
  for _, fn in ipairs((rawget(f, "hooks") or {}).OnSizeChanged or {}) do fn(f) end
  return true
end
-- Comme le vrai client, un événement inconnu lève une erreur (cas du client Forever avec les événements de métier Classic)
local UNKNOWN = { TRADE_SKILL_UPDATE = true, CRAFT_SHOW = true, CRAFT_UPDATE = true }
local events = {}
function CreateFrame() local f = frame() f.RegisterEvent = function(_, e) if UNKNOWN[e] then error("Attempt to register unknown event \"" .. e .. "\"") end events[e] = f end return f end
local function fire(e, ...) local f = events[e] if f then rawget(f, "scripts").OnEvent(f, e, ...) end end
UIParent, UISpecialFrames, RAID_CLASS_COLORS = frame(), {}, { DRUID = { colorStr = "ffff7c0a" } }
SlashCmdList = {}
function strtrim(s) return (s:gsub("^%s+", ""):gsub("%s+$", "")) end
function wipe(t) for k in pairs(t) do t[k] = nil end return t end
function tinsert(t, v) table.insert(t, v) end
function date(f, t) return os.date(f, t) end
local tickers = {}
C_Timer = { After = function(_, fn) fn() end, NewTicker = function(_, fn) tickers[#tickers + 1] = fn return {} end }
GetAddOnMetadata = function() return "0.1.1" end
function UnitName() return "Tournicoti" end
function GetRealmName() return "Forever EU" end
function UnitClass() return "Druide", "DRUID" end
function UnitRace() return "Tauren", "Tauren" end
function UnitLevel() return 60 end
function UnitFactionGroup() return "Horde", "Horde" end
function GetBuildInfo() return "1.60.1", "70170", "Oct 1 2026", 16001 end
function GetInventoryItemID(_, slot) return slot == 1 and 16866 or nil end
-- Comme le client Forever : pas de liste des compétences (GetNumSkillLines absent)
GetNumCrafts = function() return 0 end
-- Métiers par l'API moderne (pas de GetNumTradeSkills)
C_TradeSkillUI = {
  GetAllRecipeIDs = function() return { 2152, 2153 } end,
  GetRecipeInfo = function(id) return { learned = id == 2152 } end,
  GetBaseProfessionInfo = function() return { professionName = "Leatherworking", skillLevel = 150, maxSkillLevel = 225 } end,
}
-- Sacs, objets, chat, infobulles (API moderne)
local BAG = { [0] = { 15090, 2589, 9999 }, [1] = {} }
C_Container = { GetContainerNumSlots = function(bag) return BAG[bag] and #BAG[bag] or 0 end, GetContainerItemID = function(bag, slot) return BAG[bag] and BAG[bag][slot] end }
NUM_BAG_SLOTS = 4
function GetItemInfo(id) return "Objet " .. id, "|cff0070dd|Hitem:" .. id .. "::::::::60:::::|h[Objet " .. id .. "]|h|r" end
local said = {}
function SendChatMessage(text, channel) LOCALE_AUDIT.show(text) said[#said + 1] = channel .. ":" .. text end
LOOT_ITEM_SELF = "Vous recevez le butin : %s."
Enum = { TooltipDataType = { Item = 0 } }
local tooltipHook
TooltipDataProcessor = { AddTooltipPostCall = function(_, fn) tooltipHook = fn end }
function GetItemInfoInstant(id) return id, "", "", "", 0, (id == 15090 or id == 9999) and 9 or 0 end
Minimap = frame()
function Minimap:GetWidth() return 140 end
GameTooltip = frame()
function IsInRaid() return false end
function IsInGroup() return false end
function GetNumGroupMembers() return 0 end
local ROSTER = {}
function GetRaidRosterInfo(i) return ROSTER[i] end
function GetNumSubgroupMembers() return 0 end
function UnitIsGroupLeader() return true end
function UnitIsGroupAssistant() return false end
function InCombatLockdown() return false end
-- Addons chargés à la demande (ForeverRoster_Data1 à 20) : lus dans ADDONS_DIR quand il est donné (section 9)
local ADDONS_DIR, LOADED = nil, {}
function IsAddOnLoaded(name) return LOADED[name] == true end
function GetAddOnInfo(name)
  local f = ADDONS_DIR and io.open(ADDONS_DIR .. "/" .. name .. "/" .. name .. ".toc")
  if not f then return name, nil, nil, false, "MISSING" end
  f:close()
  return name, name, "", true, "DEMAND_LOADED"
end
function LoadAddOn(name)
  if LOADED[name] then return true end
  local chunk = ADDONS_DIR and loadfile(ADDONS_DIR .. "/" .. name .. "/Data.lua")
  if not chunk then return nil, "MISSING" end
  chunk()
  LOADED[name] = true
  return true
end
function Ambiguate(n) return n end
function time() return 1790000000 end
-- Raccourcis clavier
local BINDS = {}
function GetBindingKey(action) local out = {} for k, a in pairs(BINDS) do if a == action then out[#out + 1] = k end end table.sort(out) return unpack(out) end
function GetBindingAction(key) return BINDS[key] or "" end
function SetBinding(key, action) BINDS[key] = action return true end
function SaveBindings() end
function GetCurrentBindingSet() return 2 end
function GetBindingText(key) return key end
function IsAltKeyDown() return false end
function IsShiftKeyDown() return false end

-- Variables de l'interface de Blizzard : l'addon ne doit jamais les réassigner, même à l'identique (sinon il
-- « contamine » l'interface du jeu : le jeu bloque alors des actions de Blizzard au nom de l'addon)
-- Menus des unités (Taverne, clic droit) : l'addon n'y écrit jamais, il s'accroche (vérifié à la section 17)
local BLIZZARD = { StaticPopupDialogs = {}, UISpecialFrames = UISpecialFrames, UIPanelWindows = {}, GameTooltip = GameTooltip, UIParent = UIParent, Minimap = Minimap,
  UnitPopupButtons = {}, UnitPopupMenus = {} }
for k in pairs(BLIZZARD) do rawset(_G, k, nil) end
local reassigned = {}
setmetatable(_G, { __index = BLIZZARD, __newindex = function(t, k, v)
  if BLIZZARD[k] ~= nil then reassigned[#reassigned + 1] = k end
  rawset(t, k, v)
end })
local ns = {}
LOCALE_AUDIT.install(ns)
-- Fichiers du .toc : ceux de l'addon, sinon ceux communs avec Roster (addon/shared, copiés dans le zip)
local function addonFile(line)
  local own = "addon/ForeverRoster/" .. line
  local f = io.open(own) if f then f:close() return own end
  return "addon/shared/" .. line
end
for line in io.lines("addon/ForeverRoster/ForeverRoster.toc") do
  if line:match("%.lua$") then assert(loadfile(addonFile(line)))("ForeverRoster", ns) end
end
-- Déclenche ADDON_LOADED par le gestionnaire enregistré
fire("ADDON_LOADED", "ForeverRoster")
-- 1.7 : Forever Roster n'a plus qu'un habillage, celui du site (ns.siteOnly) ; la simulation essaie aussi l'autre, celui de la
-- boîte à outils commune avec Roster (Kit.lua), puis celui du site seul (section « Un seul habillage »)
assert(ns.siteOnly == true and ns.target == 28 and ns.fluid == true, "1.7 : habillage du site seul, cibles de 28, listes à la largeur")
ns.siteOnly = nil
assert(#reassigned == 0, "variables de Blizzard réassignées par l'addon : " .. table.concat(reassigned, ", "))
for _, line in ipairs(printed) do assert(not line:find("non chargés"), line) end

local failures = 0
local function run(cmd)
  local before = #printed
  SlashCmdList.FOREVERROSTER(cmd)
  for i = before + 1, #printed do if printed[i]:find("erreur") then failures = failures + 1 io.stderr:write("ÉCHEC /fr " .. cmd .. " : " .. printed[i] .. "\n") end end
end

-- 1. Sans système de talents (C_Traits absent)
run("export")
-- 2. Avec un système de talents simulé
C_ClassTalents = { GetActiveConfigID = function() return 42 end }
C_Traits = {
  GetConfigInfo = function() return { treeIDs = { 7 } } end,
  GetTreeNodes = function() return { 101, 102 } end,
  GetNodeInfo = function(_, id) return { ID = id, posX = 600, posY = 1200, currentRank = id == 101 and 2 or 0, maxRanks = 3, entryIDs = { id * 10 }, isVisible = true } end,
  GetEntryInfo = function(_, e) return { definitionID = e + 1 } end,
  GetDefinitionInfo = function(d) return { spellID = d * 2 } end,
  GetTreeInfo = function() return { ID = 7 } end,
}
function GetSpellInfo(id) return "Talent " .. id, nil, 136000 end
run("export")
assert(#ns.Talents.Capture().nodes == 2, "talents lus")
-- 3. Système de talents qui lève une erreur : l'export continue sans les talents
C_Traits.GetConfigInfo = function() error("API différente") end
run("export")
-- Ouverture d'une fenêtre de métier : patrons relevés par C_TradeSkillUI
fire("TRADE_SKILL_SHOW")
assert(ForeverRosterDB.chars["Tournicoti-Forever EU"].recipes.Leatherworking.s2152 and not ForeverRosterDB.chars["Tournicoti-Forever EU"].recipes.Leatherworking.s2153, "patrons appris seulement")
-- 4. Groupes : données du site, inscription en jeu, infobulle, sacs, butin, patron marqué en jeu, BiS
fire("PLAYER_LOGIN")
run("")
run("raids")
assert(ns.Group.Load("FRG;1;6f1c2a10-0000-4000-8000-000000000001;1789990000;Les Veilleurs\nR;7a1c2a10-0000-4000-8000-000000000002;1790100000;Molten Core;;\nP;15090;Warbear Woolies;Greta,Sley;Tournicoti\nB;16866;Greta\nEND;3"))
ns.UI.Refresh()
local raids = ns.Group.Raids()
assert(#raids == 1 and raids[1].raid.name == "Molten Core", "raid à venir")
ns.Group.SignUp(raids[1].group.id, raids[1].raid.id, "late", raids[1].raid.time)
assert(ns.Export.Build():find("\nS;6f1c2a10%-0000%-4000%-8000%-000000000001;7a1c2a10%-0000%-4000%-8000%-000000000002;late\n"), "inscription dans l'export")
local tracked, others = ns.Group.BagPatterns()
assert(#tracked == 1 and tracked[1].itemId == 15090, "patron suivi dans les sacs")
assert(#others == 1 and others[1].itemId == 9999, "autre patron des sacs")
run("patrons")
-- Marquer un patron recherché en jeu : par la commande (lien) puis l'export
run("cherche |cff1eff00|Hitem:9999::::::::60:::::|h[Recipe: Test]|h|r")
assert(ns.Group.IsWantedHere(9999), "patron marqué recherché")
assert(ns.Export.Build():find("\nW;9999;1\n"), "patron recherché dans l'export")
run("cherche |cff1eff00|Hitem:9999::::::::60:::::|h[Recipe: Test]|h|r")
assert(ns.Export.Build():find("\nW;9999;0\n"), "patron retiré dans l'export")
local tip = { lines = {} }
function tip:AddLine(t) self.lines[#self.lines + 1] = t end
assert(tooltipHook, "infobulles branchées")
tooltipHook(tip, { id = 15090 })
assert(table.concat(tip.lines, "\n"):find("Recherché par : |cff4fd35fGreta, Sley"), "infobulle du patron")
tip.lines = {}
tooltipHook(tip, { id = 16866 })
assert(table.concat(tip.lines, "\n"):find("BiS de : |cff6fb7ffGreta"), "infobulle d'un BiS")
ns.Group.OnLoot("Vous recevez le butin : |cff0070dd|Hitem:15090::::::::60:::::|h[Pattern: Warbear Woolies]|h|r.", "")
assert(printed[#printed]:find("ramassé : .*recherché par Greta, Sley"), "alerte au butin")
ns.Group.OnLoot("Vous recevez le butin : |cffa335ee|Hitem:16866::::::::60:::::|h[Helm]|h|r.", "")
assert(printed[#printed]:find("BiS de Greta"), "alerte au butin (BiS)")
IsInRaid = function() return true end
ns.Group.Announce(15090)
assert(said[1] and said[1]:find("^RAID:.*recherché par Greta, Sley"), "annonce au raid")
IsInRaid = function() return false end
-- Butin d'un autre joueur : pas d'alerte
local before = #printed
ns.Group.OnLoot("Bob reçoit le butin : |cff0070dd|Hitem:15090::::::::60:::::|h[Pattern: Warbear Woolies]|h|r.", "Bob")
assert(#printed == before, "butin d'un autre ignoré")
-- Plusieurs persos : un second perso relevé apparaît dans l'export, puis on l'oublie
ForeverRosterDB.chars["Greta-Forever EU"] = { recipes = {}, snapshot = { header = { name = "Greta", realm = "Forever EU", class = "DRUID", race = "Tauren", level = 20, faction = "Horde" }, lines = { { "G", 1, 16866 } }, at = 1789000000 } }
local all = ns.Export.Build()
assert(all:find("^FRC;2;Tournicoti;") and all:find("\nFRC;2;Greta;Forever EU;DRUID;Tauren;20;Horde;1789000000;"), "export de tous les persos")
assert(not ns.Export.Build(true):find("Greta;Forever"), "export du perso seul")
run("export")
run("oublier Greta-Forever EU")
assert(not ns.Export.Build():find("FRC;2;Greta"), "perso oublié")
-- Relevé automatique quand l'équipement change
ForeverRosterDB.chars["Tournicoti-Forever EU"].snapshot = nil
fire("PLAYER_EQUIPMENT_CHANGED")
assert(ForeverRosterDB.chars["Tournicoti-Forever EU"].snapshot, "relevé automatique")
run("minicarte")
run("minicarte")
-- Synchro : coller les données du site (chargées toutes seules), Ctrl+C = envoyé, changement = à renvoyer
run("synchro")
local sp = ns.UI.pages.synchro
assert(sp, "onglet Synchro")
sp.input:SetText("FRG;1;g9;1789990000;Autre groupe\nR;r9;0;Onyxia;;\nEND;1")
rawget(sp.input, "scripts").OnTextChanged(sp.input, true)
local found = false
for _, g in ipairs(ns.Group.List()) do if g.name == "Autre groupe" then found = true end end
assert(found and ForeverRosterDB.lastLoad and sp.input:GetText() == "", "données du site chargées au collage")
sp.input:SetText("FRR;1;x;0;Raid du soir\nM;Tournicoti;DRUID;Tank;Feral Bear;1;1;present;site\nEND;1")
rawget(sp.input, "scripts").OnTextChanged(sp.input, true)
assert(ns.Compo.Get().name == "Raid du soir", "compo chargée au collage")
assert(#ns.Export.Pending() >= 1, "perso à envoyer")
IsControlKeyDown = function() return true end
ns.UI.Refresh()
rawget(sp.text, "scripts").OnKeyDown(sp.text, "C")
assert(#ns.Export.Pending() == 0, "Ctrl+C : marqué envoyé")
assert(select(2, ns.Export.Build({})) and #select(2, ns.Export.Build({})) == 0, "rien de nouveau")
ns.Group.SignUp("g9", "r9", "present", 0)
assert(#ns.Export.Pending() == 1, "inscription : à renvoyer")
assert(BINDING_NAME_FOREVERROSTER_SYNC and ForeverRoster_Sync and ForeverRoster_Toggle, "raccourcis clavier")
-- Synchro rapide (touche, clic droit minicarte) : une seule case, l'export déjà sélectionné
ForeverRoster_Sync()
local q = ns.UI.quick
assert(q and q:IsShown() and q.box:GetText():find("^FRC;2;Tournicoti;"), "synchro rapide : export prêt")
rawget(q.box, "scripts").OnKeyDown(q.box, "C")
assert(#ns.Export.Pending() == 0 and not q:IsShown(), "synchro rapide : Ctrl+C = envoyé, fenêtre fermée")
ForeverRoster_Sync()
assert(q:IsShown() and q.box:GetText() == "" and q.status:GetText():find("Rien de nouveau"), "synchro rapide : rien à envoyer")
q.box:SetText("n'importe quoi")
rawget(q.box, "scripts").OnTextChanged(q.box, true)
assert(q.box:GetText() == "", "synchro rapide : la frappe ne casse pas l'export")
q.box:SetText("FRG;1;g8;1789990000;Groupe rapide\nR;r8;0;Molten Core;;\nEND;1")
rawget(q.box, "scripts").OnTextChanged(q.box, true)
found = false
for _, g in ipairs(ns.Group.List()) do if g.name == "Groupe rapide" then found = true end end
assert(found and not q:IsShown(), "synchro rapide : données du site collées puis fermeture")
ForeverRoster_Sync() ForeverRoster_Sync()
assert(not q:IsShown(), "synchro rapide : la touche ouvre et ferme")
-- Rappel de raid à la connexion : raid dans les 24 h sans réponse → « Tu viens ? » ; répondu → ligne dans le chat
local soon = time() + 3 * 3600
assert(ns.UI.LoadFromSite("FRG;1;g7;1789990000;Rappel\nR;r7;" .. soon .. ";Blackwing Lair;;\nR;r6;" .. (soon + 600) .. ";Zul'Gurub;present;Tournicoti\nEND;2"))
fire("PLAYER_LOGIN")
local rm = ns.UI.reminder
assert(rm and rm:IsShown() and rm.text:GetText():find("Blackwing Lair") and rm.entry.raid.id == "r7", "rappel : raid sans réponse proposé")
local chat = false
for _, l in ipairs(printed) do if l:find("Zul'Gurub") and l:find("Présent") then chat = true end end
assert(chat, "rappel : raid déjà répondu dans le chat")
rawget(rm.buttons[1], "scripts").OnClick(rm.buttons[1])
-- Retour (refonte du 09/11) : coche (texture du jeu), « Présent » en vert, « noté pour … », puis la fenêtre se ferme seule
-- (minuteries immédiates dans la simulation)
local fb = rm.text:GetText()
assert(ns.charDB().signups.r7.status == "present" and rm.entry == false and fb:find("ReadyCheck%-Ready") and fb:find(ns.UI.kit.hex(ns.Group.STATUSES[1].color) .. "Présent|r", 1, true)
  and fb:find("noté pour Blackwing Lair") and fb:find("Ctrl%+V sur le site"), "rappel : retour « Présent · noté pour … », invitation à synchroniser")
assert(not rm:IsShown(), "rappel : se ferme tout seul")
assert(#select(1, ns.UI.SoonRaids()) == 0, "rappel : plus rien à demander")
-- Réponses 3 + Autre (1.6.6, refonte du 09/11) : Présent, Peut-être, Absent, puis « Autre... » qui ouvre En retard, Reroll, Banc
local picked
local specs = ns.UI.AnswerButtons(nil, function(k) picked = k end)
assert(#specs == 4 and specs[1][1] == "Présent" and specs[2][1] == "Peut-être" and specs[3][1] == "Absent" and specs[4][1] == "Autre...", "3 + Autre")
local menu = specs[4][3](CreateFrame("Button"))
assert(menu and menu:IsShown() and menu.buttons[1].label:GetText() == "En retard" and menu.buttons[3].label:GetText() == "Banc", "Autre : En retard, Reroll, Banc")
rawget(menu.buttons[3], "scripts").OnClick(menu.buttons[3])
assert(picked == "bench" and not menu:IsShown(), "Autre : Banc choisi, menu fermé")
specs = ns.UI.AnswerButtons("alt", function() end)
assert(specs[4][1] == "Reroll" and specs[4][4].selected and not specs[1][4].selected, "réponse Autre choisie : le bouton prend son nom")
assert(#rm.buttons == 4 and rm.buttons[4].label:GetText() == "Autre...", "« Tu viens ? » : 3 + Autre")
-- Rappel de synchro dans le chat (1.6.6) : une ligne, une fois par session, après un changement d'équipement, si le perso
-- a déjà été envoyé et a changé depuis ; lien [Synchro rapide] si le jeu connaît les liens d'addon, sinon le geste en clair
do
  local c = ns.charDB()
  local keep = { sentSig = c.sentSig, sentAt = c.sentAt, companion = ForeverRosterDB.companion, combat = InCombatLockdown, quick = ns.UI.Quick }
  ForeverRosterDB.companion = nil
  local function nudgeLine(from) for i = from + 1, #printed do if printed[i]:find("dernière synchro") then return printed[i] end end end
  ns.UI.ResetNudge()
  c.sentAt, c.sentSig = time(), "envoyé avant ce changement"
  local n = #printed
  fire("PLAYER_EQUIPMENT_CHANGED")
  assert((nudgeLine(n) or ""):find("clic droit sur le bouton FR de la minicarte, Ctrl%+C, puis Ctrl%+V sur le site"), "rappel de synchro : le geste en clair")
  n = #printed
  fire("PLAYER_EQUIPMENT_CHANGED")
  assert(not nudgeLine(n), "rappel de synchro : une fois par session")
  -- Liens d'addon connus du jeu : [Synchro rapide] ouvre la synchro rapide
  ns.UI.ResetNudge()
  local cb, opened
  LinkTypes, EventRegistry = { addon = function() end }, { RegisterCallback = function(_, ev, fn) if ev == "SetItemRef" then cb = fn end end }
  ns.UI.Quick = function() opened = true end
  n = #printed
  fire("PLAYER_EQUIPMENT_CHANGED")
  assert((nudgeLine(n) or ""):find("|Haddon:ForeverRoster:sync|h[Synchro rapide]|h", 1, true) and cb, "rappel de synchro : lien cliquable")
  cb(ns.UI, "addon:ForeverRoster:sync", "[Synchro rapide]", "LeftButton")
  assert(opened, "lien : synchro rapide ouverte")
  LinkTypes, EventRegistry, ns.UI.Quick = nil, nil, keep.quick
  -- Coupé, en combat (attend la fin du combat), perso jamais envoyé, perso à jour
  ns.UI.ResetNudge()
  ForeverRosterDB.noSyncNudge = true
  assert(not ns.UI.SyncNudge(), "rappel coupé dans les Options")
  ForeverRosterDB.noSyncNudge = nil
  InCombatLockdown = function() return true end
  assert(not ns.UI.SyncNudge(), "pas en combat")
  InCombatLockdown = keep.combat
  n = #printed
  fire("PLAYER_REGEN_ENABLED")
  assert(nudgeLine(n), "après le combat")
  ns.UI.ResetNudge()
  c.sentAt = nil
  assert(not ns.UI.SyncNudge(), "jamais envoyé : pas de rappel")
  c.sentAt = time()
  c.sentSig = nil
  ns.Export.MarkSent({ { char = c, snap = c.snapshot, current = true } })
  assert(not ns.UI.SyncNudge(), "à jour : pas de rappel")
  c.sentSig, c.sentAt, ForeverRosterDB.companion = keep.sentSig, keep.sentAt, keep.companion
  ns.UI.ResetNudge()
end
run("rappels")
assert(ForeverRosterDB.noReminder, "/fr rappels coupe")
run("rappels")
assert(not ForeverRosterDB.noReminder, "/fr rappels remet")
-- Onglet Options : touches, minicarte, rappels, persos de l'export
local function errors() local n = 0 for _, l in ipairs(printed) do if l:find("erreur") then n = n + 1 end end return n end
local before = errors()
run("options")
assert(ns.UI.pages.options and ForeverRosterDB.tab == "options", "onglet Options")
ns.UI.StartCapture("FOREVERROSTER_SYNC")
local cap = ns.UI.captureFrame
assert(cap:IsShown() and ns.UI.capturing() == "FOREVERROSTER_SYNC", "attente d'une touche")
rawget(cap, "scripts").OnKeyDown(cap, "LCTRL") -- une touche de modification seule ne compte pas
assert(cap:IsShown(), "modificateur seul ignoré")
IsControlKeyDown = function() return false end
BINDS.F8 = "TOGGLEBAG1"
rawget(cap, "scripts").OnKeyDown(cap, "F8")
assert(BINDS.F8 == "FOREVERROSTER_SYNC" and not cap:IsShown(), "touche F8 enregistrée (et reprise à une autre action)")
ns.UI.StartCapture("FOREVERROSTER_SYNC")
IsShiftKeyDown = function() return true end
rawget(cap, "scripts").OnKeyDown(cap, "G")
IsShiftKeyDown = function() return false end
assert(BINDS["SHIFT-G"] == "FOREVERROSTER_SYNC" and BINDS.F8 == nil, "nouvelle touche : l'ancienne est libérée")
-- Touche de synchro dans l'export (ligne B, 1.6.6) : le site la montre à l'étape 1 ; hors empreinte (le perso ne repart pas)
local pendingBefore = #ns.Export.Pending()
assert(ns.Export.SyncKey() == "SHIFT-G" and ns.Export.Build({ all = true }):find("\nB;SHIFT%-G\nEND;"), "ligne B : la touche de synchro")
assert(#ns.Export.Pending() == pendingBefore, "ligne B hors empreinte")
local keepText = GetBindingText
GetBindingText = function() return "|cffffd200Maj-G|r" end
assert(ns.Export.SyncKey() == "Maj-G", "ligne B : texte du jeu sans code de couleur")
GetBindingText = keepText
ns.UI.StartCapture("FOREVERROSTER_TOGGLE")
rawget(cap, "scripts").OnKeyDown(cap, "ESCAPE")
assert(select("#", GetBindingKey("FOREVERROSTER_TOGGLE")) == 0 and not cap:IsShown(), "Échap annule")
ns.UI.SetBinding("FOREVERROSTER_SYNC", nil)
assert(BINDS["SHIFT-G"] == nil, "touche retirée")
assert(ns.Export.SyncKey() == nil and not ns.Export.Build({ all = true }):find("\nB;"), "sans touche : pas de ligne B")
ns.Minimap.SetShown(false)
assert(ForeverRosterDB.minimap.hidden, "minicarte masquée")
ns.Minimap.SetShown(true)
assert(not ForeverRosterDB.minimap.hidden, "minicarte affichée")
ForeverRosterDB.chars["Greta-Forever EU"] = { recipes = {}, snapshot = { header = { name = "Greta", realm = "Forever EU", class = "DRUID", level = 20 }, lines = {}, at = 1789000000 } }
ns.UI.pages.options.confirm = "Greta-Forever EU"
ns.UI.Refresh()
assert(errors() == before, "onglet Options affiché sans erreur")
-- Langue (Options) : celle du jeu par défaut ; Français ou English, appliquée au rechargement de l'interface
assert(ForeverRosterDB.lang == nil and ns.Lang() == "fr" and TEXTS["Celle du jeu (Français)"], "langue : celle du jeu par défaut")
ns.UI.SetLang("en")
assert(ForeverRosterDB.lang == "en" and ns.Lang() == "en" and ns.L["Synchro"] == "Sync" and TEXTS["Game client (Français)"], "langue : English")
assert(TEXTS["Reload"] and TEXTS["Reload"]:IsShown(), "langue changée : rechargement proposé")
ns.UI.SetLang("fr")
assert(ForeverRosterDB.lang == "fr" and ns.Lang() == "fr" and not TEXTS["Reload"]:IsShown(), "langue : Français, déjà celle de l'interface")
ns.UI.SetLang(nil)
local langReloads, realLangReload = 0, ReloadUI
ReloadUI = function() langReloads = langReloads + 1 end
run("language en")
assert(ForeverRosterDB.lang == "en" and langReloads == 1, "/fr language en : interface rechargée")
run("langue jeu")
assert(ForeverRosterDB.lang == nil and ns.Lang() == "fr" and langReloads == 1, "/fr langue jeu : langue du jeu, rien à recharger")
ReloadUI = realLangReload
assert(errors() == before, "langue changée sans erreur")
-- Relevé du raid : présence chaque minute, butin épique, bilan FRB dans l'export puis marqué envoyé
assert(#tickers >= 1, "relevé programmé chaque minute")
ns.UI.LoadFromSite("FRG;1;g5;1789990000;Relevé\nR;4a1e43ea-54e8-4b49-888f-5e19b5754f61;" .. (time() + 600) .. ";Molten Core;;\nEND;1")
IsInRaid = function() return true end
GetNumGroupMembers = function() return #ROSTER end
ROSTER = { "Tournicoti", "Greta-Forever EU", "Bob" }
tickers[1]()
local R = ns.Recorder
assert(R.Current() and R.Current().name == "Molten Core" and R.Current().people.Greta, "relevé démarré sur le raid du site")
fire("ENCOUNTER_END", 663, "Lucifron", 9, 40, 1)
fire("CHAT_MSG_LOOT", "Bob reçoit le butin : |cffa335ee|Hitem:16833::::::::60:::::|h[Cenarion Vestments]|h|r.", "Bob", "", "", "Bob")
fire("CHAT_MSG_LOOT", "Bob reçoit le butin : |cff0070dd|Hitem:9999::::::::60:::::|h[Bleu]|h|r.", "Bob", "", "", "Bob")
assert(#R.Current().loot == 1 and R.Current().loot[1].boss == "Lucifron" and R.Current().loot[1].who == "Bob", "butin épique noté avec le boss, le rare ignoré")
local text, inc = ns.Export.Build({})
assert(text:find("\nFRB;2;4a1e43ea%-54e8%-4b49%-888f%-5e19b5754f61;") or text:find("^FRB;2;4a1e43ea"), "bilan dans l'export")
assert(text:find("\nA;Greta;") and text:find("\nL;16833;Bob;%d+;Lucifron\nB;Lucifron;%d+;1\nEND;4"), "présence, butin et boss vaincu dans le bilan (B hors du compte de END)")
assert(ns.Export.Size(inc) >= 1 and ns.Export.Names(inc)[#ns.Export.Names(inc)] == "bilan de Molten Core", "bilan nommé dans la synchro")
ns.Minimap.Update()
assert(ns.Minimap.recording, "minicarte : REC")
ns.Export.MarkSent(inc)
assert(#R.Pending() == 0, "bilan envoyé")
local realTime = time
time = function() return realTime() + 60 end
tickers[1]()
assert(#R.Pending() == 1, "nouveau relevé : à renvoyer")
ForeverRosterDB.lootQuality = 3
fire("CHAT_MSG_LOOT", "Bob reçoit le butin : |cff0070dd|Hitem:9999::::::::60:::::|h[Bleu]|h|r.", "Bob", "", "", "Bob")
assert(#R.Current().loot == 2, "seuil réglable (rare)")
ForeverRosterDB.lootQuality = nil
run("options")
IsInRaid = function() return false end
tickers[1]()
assert(not R.Current() and printed[#printed]:find("relevé du raid terminé"), "fin du raid : relevé arrêté")
time = realTime
-- 5. Compo
run("compo")
assert(ns.Compo.Load("FRR;1;x;0;Raid\nM;Tournicoti;DRUID;Tank;Feral Bear;1;1;present;site\nEND;1"))
assert(ns.Compo.Status()[1].state == "ok", "le joueur est dans son propre groupe")
-- Compo d'un raid passé (plus de 12 h) : effacée d'elle-même ; « Effacer la compo » à la main
assert(ns.Compo.Load("FRR;1;y;" .. (time() - 13 * 3600) .. ";Vroum Vroum\nM;Tournicoti;DRUID;Tank;Feral Bear;1;1;present;site\nEND;1"))
assert(ns.Compo.Get() == nil and ForeverRosterDB.compo == nil, "compo d'un raid passé effacée")
assert(ns.Compo.Load("FRR;1;z;" .. (time() - 2 * 3600) .. ";Raid en cours\nM;Tournicoti;DRUID;Tank;Feral Bear;1;1;present;site\nEND;1"))
assert(ns.Compo.Get().name == "Raid en cours", "compo gardée pendant le raid")
ns.UI.Show("compo")
assert(ns.UI.pages.compo.clear:IsShown(), "bouton Effacer visible avec une compo")
ns.Compo.Clear()
ns.UI.Refresh()
assert(ns.Compo.Get() == nil and not ns.UI.pages.compo.clear:IsShown(), "compo effacée à la main")
assert(ns.Compo.Load("FRR;1;x;0;Raid\nM;Tournicoti;DRUID;Tank;Feral Bear;1;1;present;site\nEND;1"))
run("aide")
-- 6. Lot G : réservations au survol, consommables (comptés, appel en raid), versions, fiche du boss, butin, conseil
local sent = {}
C_ChatInfo = { RegisterAddonMessagePrefix = function() return true end, SendAddonMessage = function(prefix, msg, dist, target) sent[#sent + 1] = { prefix = prefix, msg = msg, dist = dist, target = target } end }
local COUNTS = { [13457] = 6, [13510] = 0, [19865] = 0 }
function GetItemCount(id) return COUNTS[id] or 0 end
local TARGET
local realUnitName = UnitName
-- Échange d'objets : partenaire (UnitName("NPC")) et cases des deux côtés (GetTrade…ItemLink)
TRADE = { npc = nil, mine = {}, theirs = {} }
ERR_TRADE_COMPLETE = "Échange terminé."
UnitName = function(u) if u == "target" then return TARGET end if u == "NPC" then return TRADE.npc end return realUnitName(u) end
function GetTradePlayerItemLink(i) return TRADE.mine[i] end
function GetTradeTargetItemLink(i) return TRADE.theirs[i] end
-- Un échange de bout en bout : ouverture, cases posées, acceptation des deux, message de fin (sauf cancel), fermeture
function tradeSim(partner, mine, theirs, how)
  TRADE.npc, TRADE.mine, TRADE.theirs = partner, {}, {}
  fire("TRADE_SHOW")
  for i, l in ipairs(mine or {}) do TRADE.mine[i] = l fire("TRADE_PLAYER_ITEM_CHANGED", i) end
  for i, l in ipairs(theirs or {}) do TRADE.theirs[i] = l fire("TRADE_TARGET_ITEM_CHANGED", i) end
  fire("TRADE_ACCEPT_UPDATE", 1, 1)
  if how ~= "cancel" then fire("UI_INFO_MESSAGE", 0, ERR_TRADE_COMPLETE) end
  TRADE.mine, TRADE.theirs = {}, {} -- le jeu vide les cases à la fermeture
  fire("TRADE_CLOSED")
  TRADE.npc = nil
end
function tradeLink(id, color) return "|cff" .. (color or "a335ee") .. "|Hitem:" .. id .. "::::::::60:::::|h[Objet " .. id .. "]|h|r" end
function UnitGUID(u) if u == "target" and TARGET == "Ragnaros" then return "Creature-0-4372-409-2817-11502-00004A1B2C" end return nil end
function UnitCanAttack() return true end
function UnitIsDead() return false end
function UnitAffectingCombat() return false end
RANDOM_ROLL_RESULT = "%s obtient un %d (%d-%d)."
local traded
function InitiateTrade(unit) traded = unit end
function ClickTradeButton() end
C_Container.PickupContainerItem = function() end
local RID = "5b1e43ea-54e8-4b49-888f-5e19b5754f62"
-- Données du lot G ; u : ligne U du suivi des consommables (1.7.9), nil : suivi coupé par la guilde
local function lotG(u)
  local lines = {
    "FRG;1;g4;1789990000;Lot G", "R;" .. RID .. ";" .. (time() + 300) .. ";Molten Core;;;softres",
    "S;" .. RID .. ";19865;Gorrak:20,Vesper:0", "O;Tournicoti",
    "C;" .. RID .. ";13457;5;all;Greater Fire Protection Potion", "C;" .. RID .. ";13510;1;tank;Flask of the Titans",
    "F;" .. RID .. ";1;672;11502;Ragnaros", "T;" .. RID .. ";1;Tank principal;Tournicoti;", "T;" .. RID .. ";1;Fils de la flamme;;Groupes 3 et 4",
    "I;" .. RID .. ";Tournicoti;Tank;", "I;" .. RID .. ";Gorrak;DPS;melee" }
  if u then lines[#lines + 1] = u end
  lines[#lines + 1] = "END;1"
  return ns.UI.LoadFromSite(table.concat(lines, "\n"))
end
assert(lotG("U;Gorrak,Tournicoti,Vesper"), "données du lot G chargées (tous partagent leurs consommables)")
local RA = ns.Raid
-- Réservations au survol
tip.lines = {}
tooltipHook(tip, { id = 19865 })
assert(table.concat(tip.lines, "\n"):find("SR %(Molten Core%) : |cff4fd35fGorrak %(%+20%), Vesper"), "réservations dans l'infobulle")
-- Consommables comptés à la synchro (ligne K)
assert(ns.Export.Build():find("\nK;13457:6,13510:0\n"), "consommables dans l'export")
-- En raid : relevé démarré sur ce raid
IsInRaid = function() return true end
IsInGroup = function() return true end
ROSTER = { "Tournicoti", "Gorrak", "Vesper" }
GetNumGroupMembers = function() return #ROSTER end
tickers[1]()
assert(R.Current() and R.Current().raidId == RID, "relevé du raid du lot G")
assert(RA.Current() and RA.Current().loot == "softres" and #RA.Current().consumables == 2, "données du raid en cours")
-- Versions de l'addon
RA.AskVersions(true)
assert(sent[#sent].msg == "VQ" and sent[#sent].dist == "RAID", "question des versions")
fire("CHAT_MSG_ADDON", "FRoster", "VQ", "RAID", "Gorrak")
assert(sent[#sent].msg == "VR;" .. ns.version .. ";a", "réponse de version (1.7.7 : « a », accusés du conseil)")
fire("CHAT_MSG_ADDON", "FRoster", "VR;0.0.9", "RAID", "Gorrak-Forever EU") -- plus ancienne que la mienne (0.1.1 dans cette simulation)
local vr = {}
for _, r in ipairs(RA.VersionRows()) do vr[r.name] = r.state end
assert(vr.Tournicoti == "ok" and vr.Gorrak == "old" and vr.Vesper == "wait", "versions dans le raid")
-- Appel aux consommables : je réponds (moi-même), Gorrak répond, Vesper non
assert(RA.CallConsumables(), "appel lancé")
assert(sent[#sent].msg == "CQ;13457,13510", "appel envoyé au raid")
fire("CHAT_MSG_ADDON", "FRoster", "CQ;13457,13510", "RAID", "Tournicoti")
fire("CHAT_MSG_ADDON", "FRoster", "CR;13457:5,13510:0", "WHISPER", "Gorrak")
local sum = RA.CallSummary()
assert(#sum.ready == 1 and sum.ready[1] == "Gorrak", "Gorrak prêt (le flacon de tank ne le concerne pas)")
assert(#sum.missing == 1 and sum.missing[1].name == "Tournicoti" and sum.missing[1].lacks[1] == "Flask of the Titans 0/1", "ce qui manque au tank")
assert(#sum.silent == 1 and sum.silent[1] == "Vesper", "sans réponse")
RA.AnnounceMissing()
assert(said[#said - 1]:find("Consommables manquants : Tournicoti %(Flask of the Titans 0/1%)") and said[#said]:find("Pas de réponse.*Vesper"), "manques annoncés")
local frb = ns.Export.Build({})
assert(frb:find("\nQ;%d+;Tournicoti\n") and frb:find("\nK;Gorrak;13457:5,13510:0\n") and frb:find("\nK;Vesper;%-\n"), "appel gardé avec le bilan")
-- 1.7.9 : suivi des consommables au choix de la guilde (ligne U, allègement du 08/12/2026)
-- Texte affiché en ce moment par un cadre (fenêtre fermée ici : on regarde ce que chaque cadre montre, pas s'il est visible)
local function anyText(text) for t, f in pairs(TEXTS) do if type(t) == "string" and t:find(text, 1, true) and rawget(f, "text") == t then return t end end end
-- Onglet En raid, lu ligne par ligne (textes et boutons) au lieu de la fenêtre
local function enRaid()
  local rows = {}
  RA.FillTab({ Header = function(t) rows[#rows + 1] = { text = t, buttons = {} } end, Add = function(t, b) rows[#rows + 1] = { text = t, buttons = b or {} } end,
    Reset = function() end, Done = function() end })
  local function has(text) for _, r in ipairs(rows) do if r.text:find(text, 1, true) then return true end end return false end
  local function button(label) for _, r in ipairs(rows) do for _, b in ipairs(r.buttons) do if b[1] == label then return true end end end return false end
  local function row(text) for _, r in ipairs(rows) do if r.text:find(text, 1, true) then return r end end end
  return has, button, row
end
-- a. Vesper ne partage pas : à part (ni prêt ni sans réponse), jamais nommé dans le chat ; sa réponse (ancien addon) écartée
assert(lotG("U;Gorrak,Tournicoti"), "Vesper ne partage plus")
assert(RA.CallConsumables(), "appel relancé")
fire("CHAT_MSG_ADDON", "FRoster", "CQ;13457,13510", "RAID", "Tournicoti")
fire("CHAT_MSG_ADDON", "FRoster", "CR;13457:5,13510:0", "WHISPER", "Gorrak")
fire("CHAT_MSG_ADDON", "FRoster", "CR;13457:0,13510:0", "WHISPER", "Vesper")
RA.CloseCall()
local ps = RA.CallSummary()
assert(ps.private and #ps.private == 1 and ps.private[1] == "Vesper" and #ps.silent == 0 and #ps.ready == 1 and #ps.missing == 1, "Vesper à part : ni prêt, ni incomplet, ni sans réponse")
local said0 = #said
RA.AnnounceMissing()
assert(#said > said0, "manques annoncés")
for i = said0 + 1, #said do assert(not said[i]:find("Vesper"), "Vesper jamais nommé dans le chat : " .. said[i]) end
assert(not ns.Export.Build({}):find("\nK;Vesper;"), "sa réponse ne part pas au site")
local has, button = enRaid()
assert(has("Ne partagent pas : Vesper"), "En raid : ceux qui ne partagent pas, à part")
assert(has("1 ne partage pas") and button("Appel aux consommables") and button("Annoncer les manques"), "En raid : le compteur, l'appel et l'annonce")
-- b. Tournicoti ne partage pas : rien compté ni envoyé, pas de réponse à l'appel ; l'onglet Synchro le dit
assert(lotG("U;Gorrak"), "Tournicoti ne partage plus")
assert(not ns.Group.SharesConsumables(), "Tournicoti : pas d'accord")
ns.Group.CountConsumables()
assert(ns.charDB().consumables == nil and not ns.Export.Build({ all = true }):find("\nK;%d"), "rien compté, pas de ligne K")
local cr0 = #sent
fire("CHAT_MSG_ADDON", "FRoster", "CQ;13457", "RAID", "Gorrak")
for i = cr0 + 1, #sent do assert(not sent[i].msg:find("^CR;"), "pas de réponse à l'appel sans accord") end
ns.UI.Show("synchro")
assert(anyText("Consommables : tu ne les partages pas avec Lot G (à changer sur le site : Accueil ou Compte)."), "Synchro : tu ne les partages pas")
-- c. Suivi coupé par la guilde (pas de ligne U) : pas d'appel, une phrase à la place, la liste demandée reste
assert(lotG(nil), "suivi coupé par la guilde")
assert(not RA.CallConsumables(), "suivi coupé : pas d'appel")
assert(printed[#printed]:find("Suivi des consommables coupé par la guilde", 1, true), "suivi coupé : dit au chef")
has, button = enRaid()
assert(has("Suivi des consommables coupé par la guilde : l'addon ne compte rien et il n'y a pas d'appel.") and has("Flask of the Titans ×1"), "En raid : la phrase, et la liste demandée")
assert(not button("Appel aux consommables") and not button("Annoncer les manques"), "En raid : ni appel ni annonce")
assert(lotG("U;Gorrak,Tournicoti,Vesper"), "données du lot G rechargées")
RA.call = nil
ns.Group.CountConsumables()
-- Fiche du boss : en ciblant Ragnaros (avant le pull), fermée au début du combat ; PNJ appris
TARGET = "Ragnaros"
fire("PLAYER_TARGET_CHANGED")
local sw = RA.sheetWindow()
-- Refonte du 09/11 : au ciblage, un bandeau compact « Ta tâche » (« Voir la fiche », « Annoncer en /raid » pour le chef)
assert(sw and sw:IsShown() and sw.mine:GetText():find("Tank principal") and not sw.full and not sw.text:IsShown(), "bandeau « Ta tâche » au ciblage")
assert(sw.more:IsShown() and sw.announce:IsShown(), "bandeau : Voir la fiche, Annoncer (chef de raid)")
rawget(sw.more, "scripts").OnClick(sw.more)
assert(sw.full and sw.text:IsShown() and not sw.more:IsShown() and sw.text:GetText():find("Fils de la flamme : |rGroupes 3 et 4"), "Voir la fiche : la fiche entière")
fire("PLAYER_TARGET_CHANGED")
assert(sw.full, "fiche entière gardée en reciblant le même boss")
-- Membre sans tâche : pas de bandeau ; la fiche entière reste à /fr boss
local leaderFn = UnitIsGroupLeader
UnitIsGroupLeader = function() return false end
sw:Hide()
RA.dismissed = {}
local noTask = { name = "Garr", rows = { { label = "Tank", names = { "Gorrak" }, text = "" } } }
assert(RA.ShowSheet(noTask) == false and not sw:IsShown(), "pas de bandeau pour un membre sans tâche")
assert(RA.ShowSheet(noTask, true) and sw:IsShown() and sw.mine:GetText():find("Pas de tâche pour toi") and not sw.announce:IsShown(), "fiche entière sans tâche, sans Annoncer")
UnitIsGroupLeader = leaderFn
-- Fermée par le joueur : plus proposée pendant 5 min ; fermée au pull : de nouveau au prochain ciblage
sw:Hide()
assert(RA.dismissed.Garr, "fermée à la main : écartée")
RA.dismissed = {}
fire("PLAYER_TARGET_CHANGED")
assert(sw:IsShown() and not sw.full, "bandeau de nouveau")
RA.AnnounceSheet(sw.sheet)
assert(said[#said]:find("^RAID:Ragnaros · Tank principal : Tournicoti · Fils de la flamme : Groupes 3 et 4"), "fiche annoncée en /raid")
fire("ENCOUNTER_START", 672, "Ragnaros", 9, 40)
assert(not sw:IsShown() and ForeverRosterDB.bossNpcs[11502] == 672 and ForeverRosterDB.bossNames[672] == "Ragnaros", "fermée au pull, PNJ appris")
assert(not RA.dismissed.Ragnaros, "fermée au pull : pas écartée")
TARGET = nil
run("boss")
assert(sw:IsShown() and sw.full, "/fr boss : la fiche entière")
-- Butin : jets SR (réservants seulement, bonus ajouté), objet donné puis remis par échange
run("butin |cffa335ee|Hitem:19865::::::::60:::::|h[Band of Accuria]|h|r")
assert(#RA.items == 1 and RA.items[1].itemId == 19865, "objet ajouté à la fenêtre du butin")
assert(RA.StartRoll(RA.items[1], "sr"), "jets SR lancés")
assert(said[#said]:find("réservé %(SR%) par Gorrak %(%+20%), Vesper · /roll 100"), "jets SR annoncés")
fire("CHAT_MSG_SYSTEM", "Gorrak obtient un 61 (1-100).")
fire("CHAT_MSG_SYSTEM", "Vesper obtient un 85 (1-100).")
fire("CHAT_MSG_SYSTEM", "Bob obtient un 99 (1-100).")
fire("CHAT_MSG_SYSTEM", "Vesper obtient un 12 (1-100).")
local rank, tied = RA.Ranking()
assert(not tied and rank[1].name == "Vesper" and rank[1].total == 85 and rank[2].total == 81 and RA.session.ignored.Bob == 99, "classement SR (premier jet seul, Bob ignoré)")
-- Fenêtre du butin (refonte du 09/11) : « Donner à Vesper » doré, « Garder, à remettre » neutre, « Annuler » en lien ;
-- Donner passe toujours par la confirmation (Échap annule, Entrée donne)
RA.ShowLoot()
local LW = RA.lootWindow()
local giveV = LW.list.Button("Donner à Vesper")
assert(giveV and rawget(giveV, "selected") and rawget(giveV, "r") == ns.UI.kit.C.gold[1], "jets : « Donner à Vesper » doré")
assert(LW.list.Button("Garder, à remettre") and not rawget(LW.list.Button("Garder, à remettre"), "selected") and LW.list.Button("Annuler"), "Garder neutre, Annuler en lien")
assert(LW.list.Button("Jets SR") and not rawget(LW.list.Button("Jets SR"), "selected") and LW.list.Button("Conseil") and LW.list.Button("Jet libre"), "pendant les jets : plus rien de doré sur les objets, toutes les actions restent")
rawget(giveV, "scripts").OnClick(giveV)
local gw = RA.giveWindow()
assert(gw:IsShown() and gw.ask:GetText():find("^Donner .*Band of Accuria.* à .*Vesper.* %?$") and gw.what:GetText():find("objets à remettre") and gw.warn:GetText() == "", "confirmation : Donner X à Y ?, ce qui va se passer")
assert(#RA.Handover() == 0 and RA.session, "rien donné avant la confirmation")
rawget(gw, "scripts").OnKeyDown(gw, "ESCAPE")
assert(not gw:IsShown() and RA.session and #RA.Handover() == 0, "Échap : annulé")
assert(RA.AwardSession("Gorrak") == false and RA.session, "classement changé pendant la confirmation : rien donné")
rawget(giveV, "scripts").OnClick(giveV)
rawget(gw, "scripts").OnKeyDown(gw, "ENTER")
assert(not gw:IsShown() and said[#said]:find("pour Vesper %(85%)") and #RA.Handover() == 1 and RA.Handover()[1].winner == "Vesper", "Entrée : objet attribué, à remettre (corps fermé)")
fire("CHAT_MSG_LOOT", "Vous recevez le butin : |cffa335ee|Hitem:19865::::::::60:::::|h[Band of Accuria]|h|r.", "Tournicoti", "", "", "Tournicoti")
COUNTS[19865] = 1
assert(RA.Trade(RA.Handover()[1]) and traded == "raid3", "échange avec le gagnant")
tradeSim("Vesper", { tradeLink(19865) }, {})
assert(#RA.Handover() == 0, "objet remis")
assert(ns.Export.Build({}):find("\nL;19865;Vesper;%d+;[^;\n]*;sr;;85;;;Tournicoti\n"), "butin noté au gagnant, avec la méthode et « remis par »")
-- Suivi du butin : le maître du butin est Thalion ; objets en attente, attributions gardées, remises
do
  local keep = { GetLootMethod = GetLootMethod, GetRaidRosterInfo = GetRaidRosterInfo, time = time, issecretvalue = issecretvalue }
  -- Échange fini alors que le maître du butin (moi, Tournicoti) est connu : l'attribution de la remise est gardée
  do
    GetLootMethod = function() return "master", 0, 1 end
    assert(R.MasterLooter() == "Tournicoti", "je suis le maître du butin")
    local cur = R.Current()
    fire("CHAT_MSG_LOOT", "Vous recevez le butin : |cffa335ee|Hitem:19870::::::::60:::::|h[Objet 19870]|h|r.", "Tournicoti", "", "", "Tournicoti")
    local mine
    for _, l in ipairs(cur.loot) do if l.id == 19870 then mine = l end end
    assert(mine and mine.state == "wait", "mon objet est en attente")
    RA.AddHandover({ itemId = 19870, link = "[Objet 19870]" }, "Vesper", "sr", "", "85")
    COUNTS[19870] = 1
    assert(RA.Trade(RA.Handover()[#RA.Handover()]), "échange avec le gagnant")
    tradeSim("Vesper", { tradeLink(19870) }, {})
    assert(R.Block(cur):find("\nL;19870;Vesper;%d+;[^;\n]*;sr;;85;;;Tournicoti\n"), "maître du butin connu : l'attribution de la remise est gardée")
    GetLootMethod = keep.GetLootMethod
  end
  local ML = "Thalion"
  GetLootMethod = function() return "master", nil, 1 end
  GetRaidRosterInfo = function(i) if i == 1 then return ML end return keep.GetRaidRosterInfo(i) end
  local t0 = keep.time()
  local function link(id) return "|cffa335ee|Hitem:" .. id .. "::::::::60:::::|h[Objet " .. id .. "]|h|r" end
  local function loot(id, who) fire("CHAT_MSG_LOOT", "Vous recevez le butin : " .. link(id) .. ".", who, "", "", who) end
  local log = R.Current()
  local function entries(id) local out = {} for _, l in ipairs(log.loot) do if l.id == id then out[#out + 1] = l end end return out end
  local function line(id) return (ns.Export.Build({}):match("\nL;" .. id .. ";[^\n]*")) end
  assert(R.MasterLooter() == "Thalion", "le maître du butin est lu par GetLootMethod")

  -- objet ramassé par le maître du butin sans attribution → en attente, rien au compte
  loot(30001, "Thalion")
  local e = entries(30001)[1]
  assert(e.state == "wait" and not e.method and not e.want, "objet du ML sans attribution : en attente")
  assert(line(30001):find("^\nL;30001;Thalion;%d+;[^;]*;;;;wait;;$"), "ligne L d'un objet en attente : " .. tostring(line(30001)))
  -- objet reçu par un autre : pas d'état
  loot(30002, "Pikou")
  assert(not entries(30002)[1].state, "objet d'un autre que le ML : pas d'état")

  -- attribution gardée pour Pikou, puis objet chez le ML → à remettre, prévu pour Pikou
  R.Award(30003, "Pikou-Forever EU", "council", "bis", "3 votes", true)
  assert(R.awards == ForeverRosterDB.awards and ForeverRosterDB.awards["30003:Pikou"].keep and ForeverRosterDB.awards["30003:Pikou"].by == "Tournicoti", "attribution gardée dans la sauvegarde, par moi")
  loot(30003, "Thalion")
  e = entries(30003)[1]
  assert(e.state == "hand" and e.want == "Pikou" and e.method == "council" and e.response == "bis" and e.detail == "3 votes", "gardé puis reçu : à remettre à Pikou")
  assert(ForeverRosterDB.awards["30003:Pikou"] == nil, "attribution retirée une fois posée")
  assert(line(30003):find(";council;bis;3 votes;hand;Pikou;$"), "ligne L d'un objet à remettre")

  -- attribution reçue d'un autre addon : log.given inchangé ; locale : il augmente
  local given = log.given or 0
  R.Award(30004, "Vex", "sr", "", "85", false, "Orvane")
  assert((log.given or 0) == given and ForeverRosterDB.awards["30004:Vex"].by == "Orvane", "attribution reçue : log.given inchangé, auteur gardé")
  R.Award(30005, "Vex", "sr", "", "85")
  assert(log.given == given + 1, "attribution locale : log.given augmente")
  ForeverRosterDB.awards["30005:Vex"] = nil

  -- deux exemplaires chez le ML : un « à remettre à Pikou », un en attente
  R.Award(30006, "Pikou", "sr", "", "90", true)
  loot(30006, "Thalion")
  loot(30006, "Thalion")
  local two = entries(30006)
  assert(two[1].state == "hand" and two[1].want == "Pikou" and two[2].state == "wait", "deux exemplaires : un hand, un wait")
  local moved, prev = R.Handed(30006, "Thalion", "Pikou")
  assert(moved == two[1] and prev == "hand" and moved.who == "Pikou" and moved.method == "sr" and moved.detail == "90" and not moved.state and not moved.want, "remise à Pikou d'abord : le hand prévu pour lui, attribution gardée")
  assert(two[2].state == "wait" and two[2].who == "Thalion", "le wait n'a pas bougé")
  moved, prev = R.Handed(30006, "Thalion", "Vex")
  assert(moved == two[2] and prev == "wait" and moved.who == "Vex" and moved.from == "Thalion" and moved.method == "ml" and not moved.state, "remise à Vex : le wait part, méthode ml")
  assert(R.Block(log):find("\nL;30006;Vex;%d+;[^;\n]*;ml;;;;;Thalion\n"), "bloc : L;id;Vex;heure;boss;ml;;;;;Thalion")
  assert(R.Handed(30006, "Thalion", "Greta") == nil, "plus rien à remettre")
  -- un hand prévu pour Pikou remis à un troisième : méthode ml, sans réponse ni détail
  R.Award(30020, "Pikou", "council", "bis", "3 votes", true)
  loot(30020, "Thalion")
  moved, prev = R.Handed(30020, "Thalion", "Greta")
  assert(moved and prev == "hand" and moved.who == "Greta" and moved.method == "ml" and moved.response == nil and moved.detail == nil and not moved.want, "hand pour un autre remis à Greta : ml, sans réponse ni détail")

  -- Objets reçus ce soir : un objet en attente ou à remettre ne compte pour personne, le receveur compte une fois remis
  do
    local _, nightT = RA.Received("Thalion")
    local _, nightV = RA.Received("Vex")
    R.Award(30021, "Vex", "council", "bis", "3 votes", true)
    loot(30021, "Thalion")
    loot(30022, "Thalion")
    local _, afterT = RA.Received("Thalion")
    assert(afterT == nightT, "objets en attente ou à remettre : rien au compte du maître du butin")
    R.Handed(30021, "Thalion", "Vex")
    local _, handT = RA.Received("Thalion")
    local _, handV = RA.Received("Vex")
    assert(handT == nightT and handV == nightV + 1, "remis : compte pour le receveur, une fois")
  end
  -- attribution après l'objet : même résultat que dans l'ordre normal
  loot(30007, "Greta")
  assert(not entries(30007)[1].method, "objet sans attribution")
  R.Award(30007, "Greta", "council", "upgrade", "2 votes", false, "Orvane")
  e = entries(30007)[1]
  assert(e.method == "council" and e.response == "upgrade" and not e.state and ForeverRosterDB.awards["30007:Greta"] == nil, "attribution après l'objet jointe")
  -- gardée après l'objet : l'objet en attente devient à remettre
  loot(30008, "Thalion")
  assert(entries(30008)[1].state == "wait", "en attente")
  R.Award(30008, "Ysalis", "council", "bis", "4 votes", true)
  e = entries(30008)[1]
  assert(e.state == "hand" and e.want == "Ysalis" and e.method == "council", "gardée après l'objet : à remettre à Ysalis")
  -- conseil depuis les sacs 30 min après le ramassage : l'objet en attente devient à remettre
  loot(30009, "Thalion")
  time = function() return t0 + 1800 end
  R.Award(30009, "Gorrak", "council", "bis", "3 votes", true)
  e = entries(30009)[1]
  assert(e.state == "hand" and e.want == "Gorrak", "gardée 30 min après : à remettre")
  -- au-delà de la fenêtre d'échange, plus rien n'est lié
  time = keep.time
  loot(30010, "Thalion")
  time = function() return t0 + 7300 end
  R.Award(30010, "Gorrak", "council", "bis", "3 votes", true)
  assert(entries(30010)[1].state == "wait", "fenêtre d'échange passée : l'objet reste en attente")
  time = keep.time

  -- /reload entre l'attribution et le butin : les attributions viennent de la sauvegarde
  R.Award(30011, "Vex", "sr", "", "70")
  R.awards = {}
  loot(30011, "Vex")
  assert(entries(30011)[1].method == "sr" and entries(30011)[1].detail == "70", "après /reload : méthode notée")
  R.Award(30012, "Pikou", "council", "bis", "5 votes", true)
  R.awards = {}
  loot(30012, "Thalion")
  assert(entries(30012)[1].state == "hand" and entries(30012)[1].want == "Pikou", "après /reload : gardé reconnu")
  -- péremption : 10 min (ordinaire) ; 2 h (gardée) ; la table ne grossit pas
  R.Award(30013, "Vex", "sr", "", "1")
  R.Award(30014, "Vex", "sr", "", "1", true)
  time = function() return t0 + 601 end
  loot(30013, "Vex")
  assert(not entries(30013)[1].method, "attribution ordinaire de plus de 10 min : ignorée")
  R.Award(30015, "Vex", "sr", "", "1")
  assert(ForeverRosterDB.awards["30013:Vex"] == nil and ForeverRosterDB.awards["30014:Vex"] ~= nil, "ordinaire périmée retirée, gardée conservée")
  time = function() return t0 + 7300 end
  R.Award(30016, "Vex", "sr", "", "1")
  assert(ForeverRosterDB.awards["30014:Vex"] == nil, "gardée périmée retirée après 2 h")
  time = keep.time
  for k in pairs(ForeverRosterDB.awards) do ForeverRosterDB.awards[k] = nil end

  -- « Pour moi » : l'objet en attente est au ML, qui le compte
  loot(30017, "Thalion")
  assert(R.Mine(30017, "Thalion") and entries(30017)[1].method == "ml" and entries(30017)[1].detail == "pour lui" and not entries(30017)[1].state, "Pour moi : ml, pour lui")
  assert(line(30017):find(";ml;;pour lui$"), "ligne L « pour lui », sans état")
  assert(R.Mine(30017, "Thalion") == false, "plus d'objet en attente")

  -- ligne sans état : identique à avant
  assert(line(30002):find("^\nL;30002;Pikou;%d+;[^;]*$"), "ligne sans suivi : 5 champs comme avant")

  -- sans maître du butin connu : pas d'attente, et « gardé » suit l'objet de celui qui l'a attribué
  GetLootMethod = function() return "group", nil, nil end
  assert(R.MasterLooter() == nil, "pas de maître du butin en butin de groupe")
  loot(30018, "Thalion")
  assert(not entries(30018)[1].state, "ML inconnu : pas d'attente")
  R.Award(30018, "Pikou", "council", "bis", "3 votes", true, "Thalion")
  assert(entries(30018)[1].state == "hand" and entries(30018)[1].want == "Pikou", "ML inconnu : gardé suit l'objet de celui qui attribue")
  -- valeur illisible (secrète) : on se tait, aucune erreur
  local secret = setmetatable({}, { __index = function() error("secret", 2) end })
  issecretvalue = function(v) return v == secret end
  GetLootMethod = function() return secret, nil, 1 end
  assert(R.MasterLooter() == nil, "méthode illisible : pas de maître du butin")
  GetLootMethod = function() return "master", nil, secret end
  assert(R.MasterLooter() == nil, "indice illisible : pas de maître du butin")
  local before = errors()
  loot(30019, "Thalion")
  assert(errors() == before and not entries(30019)[1].state, "valeur illisible : pas d'attente, pas d'erreur")

  GetLootMethod, GetRaidRosterInfo, time, issecretvalue = keep.GetLootMethod, keep.GetRaidRosterInfo, keep.time, keep.issecretvalue
end
-- Suivi du butin (suite) : attributions, « Pour moi » et échanges partagés entre les addons du raid
do
  local keep = { GetLootMethod = GetLootMethod, GetRaidRosterInfo = GetRaidRosterInfo, GetNumGroupMembers = GetNumGroupMembers, ROSTER = ROSTER,
    GetTime = GetTime, IsInRaid = IsInRaid, IsInGroup = IsInGroup, IsInGuild = IsInGuild, time = time, GetLootSlotLink = GetLootSlotLink,
    GetMasterLootCandidate = GetMasterLootCandidate, GiveMasterLoot = GiveMasterLoot }
  local RANKS = { Pikou = 2, Ysalis = 1 }
  local roster = { "Thalion", "Tournicoti", "Greta", "Vex", "Pikou", "Ysalis" }
  IsInRaid = function() return true end
  IsInGroup = function() return true end
  GetNumGroupMembers = function() return #roster end
  GetRaidRosterInfo = function(i) local n = roster[i] return n, n and (RANKS[n] or 0) end
  local mlName, mlIdx = "master", 1
  GetLootMethod = function() return mlName, nil, mlIdx end
  local ML = function() return R.MasterLooter() end
  local t0 = keep.time()
  local gt = t0 + 100000 -- horloge du jeu : l'allocation des messages se recharge entre deux envois
  GetTime = function() return gt end
  local function mark() gt = gt + 20 return #sent end
  local log = R.Current()
  local function link(id) return "|cffa335ee|Hitem:" .. id .. "::::::::60:::::|h[Objet " .. id .. "]|h|r" end
  local function loot(id, who) fire("CHAT_MSG_LOOT", "Vous recevez le butin : " .. link(id) .. ".", who, "", "", who) end
  local function entries(id) local out = {} for _, l in ipairs(log.loot) do if l.id == id then out[#out + 1] = l end end return out end
  local function chat(pat) for i = #printed, math.max(1, #printed - 5), -1 do if printed[i]:find(pat) then return true end end return false end
  local function msg(m, who, dist) fire("CHAT_MSG_ADDON", "FRoster", m, dist or "RAID", who .. "-Forever EU") end
  local function sentSince(n, pat) local out = {} for i = n + 1, #sent do if sent[i].msg:find(pat) then out[#out + 1] = sent[i] end end return out end
  assert(ML() == "Thalion", "maître du butin : Thalion")
  tickers[1]() -- présence relevée : un échange partagé (LT) n'est cru qu'entre deux joueurs présents au relevé
  assert(log.people.Thalion and log.people.Greta and log.people.Vex, "groupe relevé")

  -- LG du ML : attribution notée (reçue : log.given inchangé) ; LG d'un autre : ignoré
  local given = log.given or 0
  loot(31001, "Greta")
  msg("LG;31001;Greta;council;bis;3 voix;0", "Thalion")
  local e = entries(31001)[1]
  assert(e.method == "council" and e.response == "bis" and e.detail == "3 voix" and (log.given or 0) == given, "LG du maître du butin : attribution notée, log.given inchangé")
  loot(31002, "Greta")
  msg("LG;31002;Greta;council;bis;3 voix;0", "Vex")
  assert(not entries(31002)[1].method and ForeverRosterDB.awards["31002:Greta"] == nil, "LG d'un joueur qui n'est pas le maître du butin : ignoré")
  -- mes propres messages qui reviennent : ignorés
  msg("LG;31002;Greta;council;bis;3 voix;0", "Tournicoti")
  assert(not entries(31002)[1].method, "mon propre LG revenu : ignoré")
  -- gardé (1) : l'objet du ML devient à remettre
  loot(31003, "Thalion")
  msg("LG;31003;Pikou;sr;;85;1", "Thalion")
  e = entries(31003)[1]
  assert(e.state == "hand" and e.want == "Pikou" and e.method == "sr" and e.detail == "85", "LG gardé : à remettre à Pikou")

  -- ML illisible : le chef de raid est cru, un simple membre non
  mlName = "group"
  assert(ML() == nil, "ML inconnu")
  loot(31004, "Greta")
  msg("LG;31004;Greta;roll;;jet 55;0", "Vex")
  assert(not entries(31004)[1].method, "ML inconnu : un simple membre n'est pas cru")
  msg("LG;31004;Greta;roll;;jet 55;0", "Pikou")
  assert(entries(31004)[1].method == "roll", "ML inconnu : le chef de raid est cru")
  loot(31005, "Greta")
  msg("LG;31005;Greta;roll;;jet 61;0", "Ysalis")
  assert(entries(31005)[1].method == "roll", "ML inconnu : un assistant est cru")
  assert(RA.TrustedLooter("Pikou") and not RA.TrustedLooter("Vex") and not RA.TrustedLooter("Inconnu"), "RA.TrustedLooter sans ML")
  -- rang illisible (valeur secrète) : pas cru, pas d'erreur
  local secret = setmetatable({}, { __index = function() error("secret", 2) end })
  local realIssecret = issecretvalue
  issecretvalue = function(v) return v == secret end
  GetRaidRosterInfo = function(i) return secret, secret end
  local before = errors()
  assert(RA.TrustedLooter("Pikou") == false and errors() == before, "rang illisible : pas cru, pas d'erreur")
  issecretvalue = realIssecret
  GetRaidRosterInfo = function(i) local n = roster[i] return n, n and (RANKS[n] or 0) end
  mlName = "master"

  -- LM du ML : « Pour moi » appliqué
  loot(31006, "Thalion")
  assert(entries(31006)[1].state == "wait", "objet en attente")
  msg("LM;31006", "Vex")
  assert(entries(31006)[1].state == "wait", "LM d'un autre que le ML : ignoré")
  msg("LM;31006", "Thalion")
  e = entries(31006)[1]
  assert(e.method == "ml" and e.detail == "pour lui" and not e.state, "LM du ML : l'objet est à lui")

  -- LT : le donneur ou le receveur est cru, un tiers non
  loot(31007, "Thalion")
  msg("LT;31007;Thalion;Greta;1", "Vex")
  assert(entries(31007)[1].who == "Thalion", "LT d'un tiers : ignoré")
  msg("LT;31007;Thalion;Greta;1", "Greta")
  e = entries(31007)[1]
  assert(e.who == "Greta" and e.from == "Thalion" and e.method == "ml", "LT du receveur : objet déplacé")
  -- échange signalé deux fois : un seul déplacement
  loot(31008, "Thalion")
  loot(31008, "Thalion")
  msg("LT;31008;Thalion;Greta;1", "Thalion")
  msg("LT;31008;Thalion;Greta;1", "Greta")
  local two = entries(31008)
  assert(two[1].who == "Greta" and two[2].who == "Thalion", "échange signalé deux fois : un seul objet déplacé")
  -- deux exemplaires dans un échange : deux déplacements, puis le même message ignoré
  loot(31009, "Thalion") loot(31009, "Thalion") loot(31009, "Thalion")
  msg("LT;31009;Thalion;Vex;2", "Thalion")
  msg("LT;31009;Thalion;Vex;2", "Vex")
  two = entries(31009)
  assert(two[1].who == "Vex" and two[2].who == "Vex" and two[3].who == "Thalion", "deux exemplaires : deux déplacements, le 2e message ne bouge rien")
  -- passé 60 s, un nouvel échange identique compte
  time = function() return t0 + 61 end
  msg("LT;31009;Thalion;Vex;1", "Vex")
  assert(two[3].who == "Vex", "après 60 s : un nouvel échange compte")
  time = keep.time
  -- donneur et receveur présents au relevé (sa présence), au raid comme par la guilde
  loot(31013, "Thalion")
  msg("LT;31013;Thalion;Orvane;1", "Thalion")
  assert(entries(31013)[1].who == "Thalion", "RAID : receveur absent du relevé, ignoré")
  msg("LT;31013;Thalion;Orvane;1", "Thalion", "GUILD")
  assert(entries(31013)[1].who == "Thalion", "GUILD : receveur absent du relevé, ignoré")
  -- Orvane passe dans le raid (relevé), puis quitte le groupe : son échange compte encore, au raid
  roster[#roster + 1] = "Orvane"
  tickers[1]()
  roster[#roster] = nil
  assert(log.people.Orvane, "Orvane relevé")
  msg("LT;31013;Thalion;Orvane;1", "Thalion")
  assert(entries(31013)[1].who == "Orvane", "RAID : receveur présent au relevé, parti du groupe depuis : accepté")
  -- par la guilde : donneur absent du relevé, ignoré ; les deux présents, accepté
  loot(31016, "Brindille")
  msg("LT;31016;Brindille;Greta;1", "Brindille", "GUILD")
  assert(entries(31016)[1].who == "Brindille", "GUILD : donneur absent du relevé, ignoré")
  loot(31017, "Thalion")
  msg("LT;31017;Thalion;Greta;1", "Greta", "GUILD")
  assert(entries(31017)[1].who == "Greta", "GUILD : donneur et receveur présents au relevé, accepté")
  msg("LT;;;;", "Thalion") msg("LT;abc;Thalion;Greta;1", "Thalion") msg("LG;abc", "Thalion") msg("LM", "Thalion")
  assert(errors() == before, "messages mal formés : aucune erreur")

  -- ReportTrade : envoyé au raid, et le message de l'autre joueur ne refait pas la remise
  loot(31014, "Thalion")
  local n = mark()
  R.Handed(31014, "Thalion", "Greta")
  RA.ReportTrade(31014, "Thalion", "Greta", 1)
  local s = sentSince(n, "^LT;")
  assert(#s == 1 and s[1].msg == "LT;31014;Thalion;Greta;1" and s[1].dist == "RAID", "ReportTrade : LT au raid")
  loot(31014, "Thalion")
  msg("LT;31014;Thalion;Greta;1", "Greta")
  assert(entries(31014)[2].who == "Thalion", "le message de l'autre joueur ne refait pas la remise")
  -- hors raid : par la guilde
  IsInRaid = function() return false end
  IsInGroup = function() return false end
  IsInGuild = function() return true end
  n = mark()
  RA.ReportTrade(31015, "Thalion", "Greta", 2)
  s = sentSince(n, "^LT;")
  assert(#s == 1 and s[1].msg == "LT;31015;Thalion;Greta;2" and s[1].dist == "GUILD", "ReportTrade hors raid : par la guilde")
  IsInRaid = function() return true end
  IsInGroup = function() return true end

  -- TradeWatch : fin d'échange repérée (cases + ERR_TRADE_COMPLETE) → relevé, LT, chat
  do
    local ME, realPlayer, realSecret = "Thalion", UnitName, issecretvalue
    UnitName = function(u) if u == "player" then return ME end return realPlayer(u) end
    assert(ns.TradeWatch and ns.TradeWatch.Done, "TradeWatch chargé")
    local function lastPrinted(pat) for i = #printed, math.max(1, #printed - 6), -1 do if printed[i]:find(pat) then return true end end return false end
    local function handoverOf(id) local out = {} for _, h in ipairs(RA.Handover()) do if h.itemId == id then out[#out + 1] = h end end return out end
    local function trades() local c = 0 for _, l in ipairs(printed) do if l:find("remis à") or l:find("reçu de") then c = c + 1 end end return c end
    local function who(id) local out = {} for _, x in ipairs(entries(id)) do out[#out + 1] = x.who end return table.concat(out, ",") end
    -- à la main : Thalion donne à Vex
    loot(32001, "Thalion")
    local n = mark()
    tradeSim("Vex", { tradeLink(32001) }, {})
    e = entries(32001)[1]
    s = sentSince(n, "^LT;")
    assert(e.who == "Vex" and e.from == "Thalion" and e.method == "ml", "échange à la main : relevé au nom de Vex, de Thalion")
    assert(#s == 1 and s[1].msg == "LT;32001;Thalion;Vex;1" and s[1].dist == "RAID", "échange à la main : LT envoyé")
    assert(lastPrinted("remis à Vex %(échange à la main%) : noté à son nom au bilan"), "échange à la main : ligne de chat")
    -- par le bouton « Échanger » : attribution de la remise gardée, entrée retirée des objets à remettre
    loot(32002, "Thalion")
    RA.DropHandover(32002, nil) -- 1.11.0 : le ramassage chez le ML ajoute l'attente ; l'attribution (RA.Give) la remplace par « pour Greta »
    local ho = { itemId = 32002, link = link(32002), winner = "Greta", method = "sr", response = "", detail = "85", at = t0 }
    RA.AddHandover(ho, "Greta", "sr", "", "85")
    RA.trading = RA.Handover()[#RA.Handover()]
    tradeSim("Greta", { tradeLink(32002) }, {})
    e = entries(32002)[1]
    assert(e.who == "Greta" and e.method == "sr" and e.detail == "85" and #handoverOf(32002) == 0 and RA.trading == nil, "bouton : attribution gardée, entrée retirée")
    assert(lastPrinted("remis à Greta%."), "bouton : « remis à Greta. »")
    -- bouton, objet absent du relevé (ajouté à la main, banque) ou de qualité non suivie : l'entrée part quand même, sans LT
    for _, c in ipairs({ { 32020, "a335ee" }, { 32021, "ffffff" } }) do
      local id = c[1]
      RA.AddHandover({ itemId = id, link = link(id), winner = "Greta" }, "Greta", "sr", "", "85")
      RA.trading = RA.Handover()[#RA.Handover()]
      assert(#handoverOf(id) == 1, "entrée à remettre posée")
      n = mark()
      local before = trades()
      tradeSim("Greta", { tradeLink(id, c[2]) }, {})
      assert(#handoverOf(id) == 0 and RA.trading == nil, "bouton, objet hors relevé : entrée retirée")
      assert(trades() == before + 1 and lastPrinted("remis à Greta%."), "bouton, objet hors relevé : « remis à Greta. » une fois")
      assert(#sentSince(n, "^LT;") == 0 and not R.Block(log):find("\nL;" .. id .. ";"), "bouton, objet hors relevé : rien envoyé, rien écrit")
    end
    -- objet reçu : Greta reçoit de Thalion
    loot(32003, "Thalion")
    ME = "Greta"
    n = mark()
    tradeSim("Thalion", {}, { tradeLink(32003) })
    ME = "Thalion"
    s = sentSince(n, "^LT;")
    assert(who(32003) == "Greta" and #s == 1 and s[1].msg == "LT;32003;Thalion;Greta;1", "objet reçu : relevé de Greta, LT envoyé")
    assert(lastPrinted("reçu de Thalion : noté pour toi au bilan"), "objet reçu : ligne de chat")
    -- objet pas du raid, qualité basse, échange annulé : rien
    n = mark()
    local p0 = trades()
    tradeSim("Vex", { tradeLink(32004) }, {})
    assert(#sentSince(n, "^LT;") == 0 and trades() == p0 and not R.Block(log):find("\nL;32004;"), "objet pas du raid : rien envoyé, rien écrit")
    loot(32006, "Thalion")
    tradeSim("Vex", { tradeLink(32006) }, {}, "cancel")
    assert(who(32006) == "Thalion" and #sentSince(n, "^LT;") == 0 and trades() == p0, "échange annulé : rien")
    loot(32010, "Thalion")
    tradeSim("Vex", { tradeLink(32010, "ffffff") }, {})
    assert(who(32010) == "Thalion" and #sentSince(n, "^LT;") == 0, "qualité non suivie : rien")
    -- deux exemplaires dans deux cases : deux déplacements, LT avec n = 2
    loot(32007, "Thalion") loot(32007, "Thalion") loot(32007, "Thalion")
    n = mark()
    tradeSim("Vex", { tradeLink(32007), tradeLink(32007) }, {})
    s = sentSince(n, "^LT;")
    assert(who(32007) == "Vex,Vex,Thalion" and #s == 1 and s[1].msg == "LT;32007;Thalion;Vex;2", "deux exemplaires : deux déplacements, LT n = 2")
    -- le LT du partenaire arrive avant la fin de mon échange : un seul exemplaire bouge
    loot(32008, "Thalion") loot(32008, "Thalion")
    msg("LT;32008;Thalion;Vex;1", "Vex")
    assert(who(32008) == "Vex,Thalion", "LT du partenaire : un exemplaire déplacé")
    n = mark()
    tradeSim("Vex", { tradeLink(32008) }, {})
    assert(who(32008) == "Vex,Thalion" and #sentSince(n, "^LT;") == 0, "LT d'abord, puis ma fin d'échange : un seul exemplaire, rien de renvoyé")
    assert(RA.TradeSeen(RA.TradeKey(32008, "Thalion", "Vex")) == 1, "le compte de l'échange reste à 1")
    -- LT n = 1 d'abord, deux exemplaires dans mon échange : le second seulement bouge, LT n = 1
    loot(32009, "Thalion") loot(32009, "Thalion") loot(32009, "Thalion")
    msg("LT;32009;Thalion;Vex;1", "Vex")
    n = mark()
    tradeSim("Vex", { tradeLink(32009), tradeLink(32009) }, {})
    s = sentSince(n, "^LT;")
    assert(who(32009) == "Vex,Vex,Thalion" and #s == 1 and s[1].msg == "LT;32009;Thalion;Vex;1" and RA.TradeSeen(RA.TradeKey(32009, "Thalion", "Vex")) == 2, "LT n = 1 d'abord : 2 exemplaires, un seul de plus, compte 2")
    -- partenaire illisible (secret) : rien, pas d'erreur
    loot(32011, "Thalion")
    local e0 = errors()
    issecretvalue = function(v) return v == "SECRET" end
    n = mark()
    tradeSim("SECRET", { tradeLink(32011) }, {})
    issecretvalue = realSecret
    assert(who(32011) == "Thalion" and #sentSince(n, "^LT;") == 0 and errors() == e0, "partenaire illisible : rien, aucune erreur")
    assert(lastPrinted("Objet 32011.* : échange terminé, mais l'addon n'a pas pu noter à qui il est allé%. Un officier peut corriger le receveur sur le site%."), "partenaire illisible : une ligne le dit")
    -- 2 h 30 après la fin du raid : encore noté ; 3 h 30 après : le relevé n'est plus là, rien
    local realCurrent, oldStop = R.Current, log.stop
    loot(32012, "Thalion")
    log.stop = t0 + 3600 -- fin du raid une heure après le début de la soirée
    R.Current = function() return nil end
    time = function() return log.stop + 2.5 * 3600 end
    tradeSim("Vex", { tradeLink(32012) }, {})
    assert(who(32012):find("Vex"), "2 h 30 après la fin : l'échange est noté")
    n = mark()
    local x = entries(32012)[1]
    x.who = "Thalion"
    time = function() return log.stop + 3.5 * 3600 end
    tradeSim("Vex", { tradeLink(32012) }, {})
    assert(x.who == "Thalion" and #sentSince(n, "^LT;") == 0, "3 h 30 après la fin : relevé introuvable, rien")
    time, R.Current, log.stop = keep.time, realCurrent, oldStop

    -- Échanges joués événement par événement (relecture finale) : ordre des événements du vrai client, minuteries retenues
    -- jusqu'à flush() (la seconde d'attente après la fermeture)
    local held, realAfter = {}, C_Timer.After
    local function hold() C_Timer.After = function(_, fn) held[#held + 1] = fn end end
    local function flush() C_Timer.After = realAfter local list = held held = {} for _, fn in ipairs(list) do fn() end end
    local function open(partner, mine, theirs)
      TRADE.npc, TRADE.mine, TRADE.theirs = partner, mine or {}, theirs or {}
      fire("TRADE_SHOW")
      for i = 1, #TRADE.mine do fire("TRADE_PLAYER_ITEM_CHANGED", i) end
      for i = 1, #TRADE.theirs do fire("TRADE_TARGET_ITEM_CHANGED", i) end
    end
    local function close() TRADE.mine, TRADE.theirs = {}, {} fire("TRADE_CLOSED") TRADE.npc = nil end
    local function done() fire("UI_INFO_MESSAGE", 0, ERR_TRADE_COMPLETE) end
    local function count(pat) local c = 0 for _, l in ipairs(printed) do if l:find(pat) then c = c + 1 end end return c end
    -- (a) cases relues vides après une acceptation : ce qui était posé à l'acceptation compte
    loot(32030, "Thalion")
    n = mark()
    open("Vex", { tradeLink(32030) })
    fire("TRADE_ACCEPT_UPDATE", 1, 0)
    TRADE.mine = {}
    fire("TRADE_PLAYER_ITEM_CHANGED", 1)
    done() close()
    assert(who(32030) == "Vex" and #sentSince(n, "^LT;32030;Thalion;Vex;1$") == 1, "lecture vide après une acceptation : échange noté")
    -- (a) acceptations remises à zéro à la fin, cases déjà vides
    loot(32031, "Thalion")
    open("Vex", { tradeLink(32031) })
    fire("TRADE_ACCEPT_UPDATE", 1, 0) fire("TRADE_ACCEPT_UPDATE", 1, 1)
    TRADE.mine = {}
    fire("TRADE_ACCEPT_UPDATE", 0, 0)
    done() close()
    assert(who(32031) == "Vex", "TRADE_ACCEPT_UPDATE(0, 0) à la fin, cases vides : échange noté")
    -- objet changé après une acceptation : ce qui est posé à la dernière acceptation compte
    loot(32032, "Thalion") loot(32033, "Thalion")
    open("Vex", { tradeLink(32032) })
    fire("TRADE_ACCEPT_UPDATE", 1, 0)
    TRADE.mine = { tradeLink(32033) }
    fire("TRADE_PLAYER_ITEM_CHANGED", 1) fire("TRADE_ACCEPT_UPDATE", 0, 0) fire("TRADE_ACCEPT_UPDATE", 1, 1)
    done() close()
    assert(who(32032) == "Thalion" and who(32033) == "Vex", "objet changé après une acceptation : le dernier posé compte")
    -- message de fin après la fermeture (dans la seconde)
    loot(32034, "Thalion")
    hold()
    open("Vex", { tradeLink(32034) })
    fire("TRADE_ACCEPT_UPDATE", 1, 1)
    close() done()
    flush()
    assert(who(32034) == "Vex", "message de fin après la fermeture : échange noté")
    -- fin lue dans le chat système
    loot(32042, "Thalion")
    open("Vex", { tradeLink(32042) })
    fire("TRADE_ACCEPT_UPDATE", 1, 1) fire("CHAT_MSG_SYSTEM", ERR_TRADE_COMPLETE)
    close()
    assert(who(32042) == "Vex", "fin lue dans CHAT_MSG_SYSTEM : échange noté")
    -- TRADE_CLOSED deux fois : une seule remise
    loot(32043, "Thalion")
    hold()
    n = mark()
    local t0c = trades()
    open("Vex", { tradeLink(32043) })
    fire("TRADE_ACCEPT_UPDATE", 1, 1) done()
    close() fire("TRADE_CLOSED")
    flush()
    assert(who(32043) == "Vex" and #sentSince(n, "^LT;") == 1 and trades() == t0c + 1, "TRADE_CLOSED deux fois : une seule remise, un LT, une ligne")
    -- (d) message de fin en retard alors qu'un autre échange s'est ouvert dans la seconde : il marque l'échange fermé
    loot(32035, "Thalion") loot(32036, "Thalion")
    hold()
    open("Vex", { tradeLink(32035) })
    fire("TRADE_ACCEPT_UPDATE", 1, 1)
    close()
    open("Greta", { tradeLink(32036) })
    fire("TRADE_ACCEPT_UPDATE", 1, 0)
    done() -- celui de l'échange avec Vex
    close() -- Greta annule
    flush()
    assert(who(32035) == "Vex" and who(32036) == "Thalion", "message de fin en retard : l'échange fermé, pas le nouveau")
    -- (d) échange à la main : un clic « Échanger » pendant la seconde d'attente n'est pas pris pour lui
    loot(32037, "Thalion")
    hold()
    open("Vex", { tradeLink(32037) })
    fire("TRADE_ACCEPT_UPDATE", 1, 1) done()
    close()
    RA.AddHandover({ itemId = 32037, link = link(32037) }, "Vex", "council", "bis", "3 voix")
    local click = RA.Handover()[#RA.Handover()]
    RA.trading = click
    flush()
    e = entries(32037)[1]
    assert(e.who == "Vex" and e.method == "ml" and lastPrinted("remis à Vex %(échange à la main%)") and RA.trading == click, "échange à la main : le clic « Échanger » suivant n'est pas pris")
    RA.trading = nil
    while RA.DropHandover(32037, nil) do end
    -- (b) bouton, partenaire illisible : l'échange est avec le gagnant
    loot(32038, "Thalion")
    RA.DropHandover(32038, nil)
    RA.AddHandover({ itemId = 32038, link = link(32038) }, "Greta", "sr", "", "85")
    RA.trading = RA.Handover()[#RA.Handover()]
    n = mark()
    open(nil, { tradeLink(32038) })
    fire("TRADE_ACCEPT_UPDATE", 1, 1) done()
    close()
    e = entries(32038)[1]
    assert(e.who == "Greta" and e.method == "sr" and e.detail == "85" and #handoverOf(32038) == 0 and RA.trading == nil, "bouton, partenaire illisible : remis au gagnant, attribution du bouton")
    assert(#sentSince(n, "^LT;32038;Thalion;Greta;1$") == 1 and lastPrinted("remis à Greta%."), "bouton, partenaire illisible : LT et ligne de chat")
    -- (b) bouton, fin pas vue et cases jamais lues, mais l'objet a quitté les sacs : remis au gagnant
    loot(32039, "Thalion")
    RA.DropHandover(32039, nil)
    RA.AddHandover({ itemId = 32039, link = link(32039) }, "Greta", "council", "upgrade", "2 voix")
    RA.trading = RA.Handover()[#RA.Handover()]
    COUNTS[32039] = 1
    n = mark()
    open("Greta", {})
    COUNTS[32039] = 0
    close()
    e = entries(32039)[1]
    assert(e.who == "Greta" and e.method == "council" and e.response == "upgrade" and #handoverOf(32039) == 0 and RA.trading == nil, "bouton, fin pas vue, objet parti des sacs : remis au gagnant")
    assert(#sentSince(n, "^LT;32039;Thalion;Greta;1$") == 1 and lastPrinted("remis à Greta%."), "bouton, fin pas vue : LT et ligne de chat")
    -- (b) bouton, échange annulé : l'objet est encore dans les sacs, rien ne bouge
    loot(32040, "Thalion")
    RA.DropHandover(32040, nil)
    RA.AddHandover({ itemId = 32040, link = link(32040) }, "Greta", "sr", "", "60")
    RA.trading = RA.Handover()[#RA.Handover()]
    COUNTS[32040] = 1
    n = mark()
    open(nil, { tradeLink(32040) })
    fire("TRADE_ACCEPT_UPDATE", 1, 0)
    close()
    assert(who(32040) == "Thalion" and #handoverOf(32040) == 1 and #sentSince(n, "^LT;") == 0 and RA.trading == nil, "bouton, échange annulé : rien")
    while RA.DropHandover(32040, nil) do end
    COUNTS[32039], COUNTS[32040] = nil, nil
    -- (c) partenaire illisible, objet hors relevé : pas de ligne
    local lines0 = count("pas pu noter à qui")
    open(nil, { tradeLink(32041) })
    fire("TRADE_ACCEPT_UPDATE", 1, 1) done()
    close()
    assert(count("pas pu noter à qui") == lines0, "partenaire illisible, objet hors relevé : pas de ligne")
    UnitName = realPlayer
  end

  -- RA.Give corps fermé : LG gardé (1), objet à remettre au gagnant, objet en attente retiré
  local function handoverOf(id) local out = {} for _, h in ipairs(RA.Handover()) do if h.itemId == id then out[#out + 1] = h end end return out end
  local item = { itemId = 31020, link = link(31020), name = "Objet 31020" }
  RA.AddHandover(item, nil, nil, nil, nil)
  assert(#handoverOf(31020) == 1 and handoverOf(31020)[1].winner == nil, "objet en attente dans la liste")
  n = mark()
  RA.Give(item, "Greta", "council", "bis", "3 voix")
  s = sentSince(n, "^LG;")
  assert(#s == 1 and s[1].msg == "LG;31020;Greta;council;bis;3 voix;1" and s[1].dist == "RAID", "Give corps fermé : LG gardé : " .. tostring(s[1] and s[1].msg))
  local h = handoverOf(31020)
  assert(#h == 1 and h[1].winner == "Greta", "l'objet en attente est retiré, celui du gagnant ajouté")
  assert(ForeverRosterDB.awards["31020:Greta"] and ForeverRosterDB.awards["31020:Greta"].keep, "attribution gardée chez moi")
  -- gagnant = moi, corps fermé : attribution ordinaire
  item = { itemId = 31021, link = link(31021), name = "Objet 31021" }
  n = mark()
  RA.Give(item, "Tournicoti", "sr", "", "90")
  s = sentSince(n, "^LG;")
  assert(#s == 1 and s[1].msg == "LG;31021;Tournicoti;sr;;90;0" and #handoverOf(31021) == 0, "Give pour moi : LG non gardé, rien à remettre")
  -- corps ouvert : LG non gardé
  item = { itemId = 31022, link = link(31022), name = "Objet 31022", slot = 1 }
  GetLootSlotLink = function() return link(31022) end
  GetMasterLootCandidate = function(slot, i) return ({ "Greta-Forever" })[i] end
  local gave
  GiveMasterLoot = function(slot, idx) gave = idx end
  n = mark()
  RA.Give(item, "Greta", "roll", nil, "jet 70")
  s = sentSince(n, "^LG;")
  assert(gave == 1 and #s == 1 and s[1].msg == "LG;31022;Greta;roll;;jet 70;0" and #handoverOf(31022) == 0, "Give corps ouvert : LG non gardé")
  -- RA.Keep : gardé (1) pour un autre, ordinaire pour moi
  item = { itemId = 31023, link = link(31023), name = "Objet 31023" }
  n = mark()
  RA.Keep(item, "Pikou", "council", "bis", "2 voix")
  s = sentSince(n, "^LG;")
  assert(#s == 1 and s[1].msg == "LG;31023;Pikou;council;bis;2 voix;1" and #handoverOf(31023) == 1, "Keep pour un autre : LG gardé, à remettre")
  item = { itemId = 31024, link = link(31024), name = "Objet 31024" }
  n = mark()
  RA.Keep(item, "Tournicoti", "council", "bis", "2 voix")
  s = sentSince(n, "^LG;")
  assert(#s == 1 and s[1].msg == "LG;31024;Tournicoti;council;bis;2 voix;0" and #handoverOf(31024) == 0, "Keep pour moi : LG ordinaire, rien à remettre")

  -- DropHandover
  RA.AddHandover({ itemId = 31025, link = link(31025) }, "Greta", "sr", "", "1")
  RA.AddHandover({ itemId = 31025, link = link(31025) }, nil)
  RA.AddHandover({ itemId = 31025, link = link(31025) }, "Vex", "sr", "", "1")
  assert(RA.DropHandover(31025, "Vex") and #handoverOf(31025) == 2 and handoverOf(31025)[2].winner == nil, "DropHandover : le gagnant demandé")
  assert(RA.DropHandover(31025, "Orvane") and #handoverOf(31025) == 1 and handoverOf(31025)[1].winner == "Greta", "DropHandover : sinon le plus ancien sans gagnant")
  assert(RA.DropHandover(31025, nil) and #handoverOf(31025) == 0 and not RA.DropHandover(31025, nil), "DropHandover : sinon le plus ancien ; plus rien : faux")

  -- RA.Mine (bouton « Pour moi ») : je suis le maître du butin
  mlIdx = 2
  assert(ML() == "Tournicoti", "je suis le maître du butin")
  loot(31026, "Tournicoti")
  assert(#handoverOf(31026) == 1, "le ramassage a mis l'objet en attente (1.11.0)")
  local entry = handoverOf(31026)[1]
  n = mark()
  assert(RA.Mine(entry), "Pour moi")
  s = sentSince(n, "^LM;")
  e = entries(31026)[1]
  assert(#s == 1 and s[1].msg == "LM;31026" and e.method == "ml" and e.detail == "pour lui" and not e.state, "Pour moi : LM envoyé, objet à moi")
  assert(#handoverOf(31026) == 0 and chat("noté pour toi : il compte dans tes objets reçus%."), "Pour moi : entrée retirée, ligne de chat")
  -- 1.11.0 : un objet ramassé chez moi (maître du butin) sans attribution entre seul dans les objets à remettre
  loot(31040, "Tournicoti")
  assert(#handoverOf(31040) == 1 and handoverOf(31040)[1].winner == nil and handoverOf(31040)[1].link == link(31040), "ramassé sans gagnant : en attente, avec son lien")
  loot(31041, "Thalion") -- ramassé par un autre : rien chez moi
  assert(#handoverOf(31041) == 0, "l'objet d'un autre n'entre pas dans mes objets à remettre")
  do
    local _, _, row = enRaid()
    local r = row("Objet 31040")
    local labels = {}
    for _, b in ipairs(r and r.buttons or {}) do labels[#labels + 1] = b[1] end
    assert(r and r.text:find("pour l'échanger", 1, true) and table.concat(labels, ",") == "Pour moi,Retirer", "ligne en attente : « Pour moi » et « Retirer » seulement : " .. table.concat(labels, ","))
    ns.UI.SetLang("en")
    local _, _, rowEn = enRaid()
    local re = rowEn("Objet 31040")
    assert(re and re.text:find("pending, no winner", 1, true), "anglais : « pending, no winner »")
    local en = {}
    for _, b in ipairs(re and re.buttons or {}) do en[#en + 1] = b[1] end
    assert(re and re.text:find("left to trade", 1, true) and table.concat(en, ",") == "Mine,Remove", "ligne en attente en anglais : " .. tostring(re and re.text))
    assert(rowEn("the item counts for you"), "phrase d'aide traduite")
    ns.UI.SetLang(nil)
    local _, _, rowFr = enRaid()
    local rf = rowFr("Objet 31040")
    n = mark()
    for _, b in ipairs(rf.buttons) do if b[1] == "Pour moi" then b[3]() end end
    assert(#handoverOf(31040) == 0 and #sentSince(n, "^LM;31040") == 1, "clic « Pour moi » : l'entrée disparaît, LM envoyé")
  end
  -- « Pour moi » refuse un objet qui a un gagnant, et ne se dit pas réussi si le relevé ne l'a pas noté
  RA.AddHandover({ itemId = 31042, link = link(31042) }, "Greta", "sr", "", "1")
  n = mark()
  assert(RA.Mine(handoverOf(31042)[1]) == false and #handoverOf(31042) == 1 and #sentSince(n, "^LM;") == 0, "Pour moi : refusé s'il y a un gagnant")
  RA.DropHandover(31042, nil)
  RA.AddHandover({ itemId = 31043, link = link(31043) }, nil) -- aucune ligne « en attente » dans le relevé
  n = mark()
  local p0 = #printed
  local okMine = RA.Mine(handoverOf(31043)[1])
  assert(#printed == p0 + 1 and printed[#printed]:find("n'a pas pu être noté pour toi", 1, true), "Pour moi : message court d'échec")
  assert(okMine == false and #handoverOf(31043) == 1 and #sentSince(n, "^LM;") == 0 and not printed[#printed]:find("il compte dans tes objets reçus", 1, true), "Pour moi : pas de succès affiché si le relevé ne l'a pas noté, l'entrée reste")
  RA.DropHandover(31043, nil)
  -- RA.Keep corps fermé : l'objet en attente de ce numéro est retiré, pas listé deux fois
  local kitem = { itemId = 31044, link = link(31044), name = "Objet 31044" }
  RA.AddHandover(kitem, nil)
  RA.Keep(kitem, "Greta", "sr", "", "85")
  assert(#handoverOf(31044) == 1 and handoverOf(31044)[1].winner == "Greta", "Keep corps fermé : l'attente est retirée, seule reste « pour Greta »")
  RA.DropHandover(31044, nil)
  -- mes propres messages qui reviennent (je suis le maître du butin) : ignorés, le 2e exemplaire reste en attente
  loot(31030, "Tournicoti") loot(31030, "Tournicoti")
  msg("LG;31030;Pikou;sr;;85;1", "Tournicoti")
  two = entries(31030)
  assert(two[1].state == "wait" and two[2].state == "wait" and not two[1].want and not two[2].want, "mon LG gardé revenu : rien ne devient à remettre")
  msg("LM;31030", "Tournicoti")
  assert(two[1].state == "wait" and two[2].state == "wait" and not two[1].method, "mon LM revenu : rien ne devient à moi")
  loot(31031, "Tournicoti") loot(31031, "Tournicoti")
  R.Handed(31031, "Tournicoti", "Greta")
  RA.ReportTrade(31031, "Tournicoti", "Greta", 1)
  msg("LT;31031;Tournicoti;Greta;2", "Tournicoti")
  two = entries(31031)
  assert(two[1].who == "Greta" and two[2].who == "Tournicoti", "mon LT revenu : rien de plus ne bouge")

  -- Horloge (relecture finale) : le relevé, les attributions, les objets à remettre et les échanges sont datés par l'heure
  -- du serveur de jeu (ns.Now : GetServerTime, sinon time()), et leurs délais comptés avec elle. Ici l'horloge du PC
  -- (time(), figée) est en avance de 2 h 05 sur le serveur, qui avance seul.
  do
    local keepST, keepCurrent, keepStop = GetServerTime, R.Current, log.stop
    local server = keep.time() - 7500
    GetServerTime = function() return server end
    assert(ns.Now() == server, "ns.Now : heure du serveur")
    tickers[1]()
    assert(log.stop == server and log.updated == server and log.people.Greta.last == server, "relevé daté par l'heure du serveur")
    -- boss vaincu : noté avec le butin des 15 min qui suivent (heure du serveur)
    fire("ENCOUNTER_END", 663, "Lucifron", 9, 40, 1)
    loot(33001, "Greta")
    e = entries(33001)[1]
    assert(e.at == server and e.boss == "Lucifron", "objet daté par l'heure du serveur, avec le boss")
    server = server + 16 * 60
    loot(33005, "Greta")
    assert(entries(33005)[1].boss == "", "16 min après le boss (heure du serveur) : plus de boss")
    -- attribution ordinaire : datée, jointe dans les 10 min, ignorée après
    R.Award(33002, "Vex", "sr", "", "71")
    assert(ForeverRosterDB.awards["33002:Vex"].at == server, "attribution datée par l'heure du serveur")
    server = server + 5 * 60
    loot(33002, "Vex")
    assert(entries(33002)[1].method == "sr" and entries(33002)[1].detail == "71", "attribution jointe 5 min après (heure du serveur)")
    R.Award(33006, "Vex", "sr", "", "72")
    server = server + 11 * 60
    loot(33006, "Vex")
    assert(not entries(33006)[1].method, "attribution de plus de 10 min (heure du serveur) : ignorée")
    -- objet à remettre : daté, gardé 2 h, temps restant affiché, retiré après
    RA.AddHandover({ itemId = 33003, link = link(33003) }, "Greta", "sr", "", "1")
    local h = handoverOf(33003)
    assert(#h == 1 and h[1].at == server, "objet à remettre daté par l'heure du serveur, gardé")
    local _, _, row = enRaid()
    assert(row("Objet 33003") and row("Objet 33003").text:find("2 h 00 pour l'échanger", 1, true), "temps restant : 2 h 00 (heure du serveur)")
    server = server + 7201
    assert(#handoverOf(33003) == 0, "2 h passées (heure du serveur) : retiré")
    -- échange signalé : 60 s à l'heure du serveur
    RA.ReportTrade(33004, "Greta", "Vex", 1)
    assert(RA.TradeSeen(RA.TradeKey(33004, "Greta", "Vex")) == 1, "échange noté")
    server = server + 61
    assert(RA.TradeSeen(RA.TradeKey(33004, "Greta", "Vex")) == 0, "60 s passées (heure du serveur) : oublié")
    -- dernier bilan : 3 h après la fin, à l'heure du serveur
    R.Current = function() return nil end
    log.stop = keep.time() + 100000
    server = log.stop + 2.5 * 3600
    assert(R.Last() == log, "2 h 30 après la fin (heure du serveur) : dernier bilan")
    server = log.stop + 3.5 * 3600
    assert(R.Last() == nil, "3 h 30 après la fin (heure du serveur) : plus de dernier bilan")
    R.Current, log.stop, GetServerTime = keepCurrent, keepStop, keepST
    -- GetServerTime absent, qui échoue ou illisible : time()
    GetServerTime = function() error("pas prêt") end
    assert(ns.Now() == time(), "GetServerTime qui échoue : time()")
    local realIssecret = issecretvalue
    issecretvalue = function(v) return v == 424242 end
    GetServerTime = function() return 424242 end
    assert(ns.Now() == time(), "GetServerTime illisible : time()")
    issecretvalue, GetServerTime = realIssecret, keepST
  end
  mlIdx = 1

  GetLootMethod, GetRaidRosterInfo, GetNumGroupMembers, IsInRaid, IsInGroup, IsInGuild, time = keep.GetLootMethod, keep.GetRaidRosterInfo, keep.GetNumGroupMembers, keep.IsInRaid, keep.IsInGroup, keep.IsInGuild, keep.time
  GetTime = keep.GetTime
  GetLootSlotLink, GetMasterLootCandidate, GiveMasterLoot = keep.GetLootSlotLink, keep.GetMasterLootCandidate, keep.GiveMasterLoot
  for k in pairs(ForeverRosterDB.awards) do ForeverRosterDB.awards[k] = nil end
  local hl = RA.Handover() -- les objets à remettre de ces essais ne restent pas pour la suite
  for i = #hl, 1, -1 do table.remove(hl, i) end
end
-- Égalité en jet libre : relance entre ex æquo
RA.AddItem("|cffa335ee|Hitem:18814::::::::60:::::|h[Choker]|h|r")
RA.StartRoll(RA.items[1], "free")
fire("CHAT_MSG_SYSTEM", "Gorrak obtient un 70 (1-100).")
fire("CHAT_MSG_SYSTEM", "Vesper obtient un 70 (1-100).")
local _, tie = RA.Ranking()
assert(tie and #tie == 2, "égalité détectée")
RA.ShowLoot()
RA.StartRoll(RA.items[1], "free", tie)
fire("CHAT_MSG_SYSTEM", "Tournicoti obtient un 99 (1-100).")
assert(RA.session.ignored.Tournicoti and not RA.session.rolls.Tournicoti, "relance : seuls les ex æquo")
RA.session = nil
-- Conseil du butin : proposé, réponses (la mienne et celle de Gorrak), vote, attribution
RA.StartCouncil(RA.items[1])
local sid = RA.session.sid
assert(sent[#sent].msg == "LO;" .. sid .. ";18814;Choker", "objet proposé au conseil, avec son nom")
fire("CHAT_MSG_ADDON", "FRoster", sent[#sent].msg, "RAID", "Tournicoti")
assert(#RA.asks == 1, "fenêtre de réponse")
-- « Ta réponse » (refonte du 09/11) : l'objet en grand, proposé par, précision avec son libellé, 4 réponses aux couleurs du
-- conseil et « Passer » à part ; pas de compteur pour un seul objet
local AW = RA.askWindow()
assert(AW:IsShown() and AW.item:GetText():find("Hitem:18814") and AW.by:GetText():find("Proposé par Tournicoti") and AW.count:GetText() == ""
  and AW.noteLabel:GetText() == "Une précision ? (facultatif)", "Ta réponse : objet, proposé par, libellé de la précision")
assert(#AW.buttons == 4 and AW.buttons[1].label:GetText() == "BiS" and rawget(AW.buttons[1], "g") == RA.RESPONSE_COLOR.bis[2]
  and AW.buttons[4].label:GetText() == "Transmo" and AW.pass:GetText() == "Passer", "4 réponses colorées, Passer à part")
rawset(AW.note, "text", "pour mon set") -- saisi par le joueur (pas un texte de l'addon)
rawget(AW.buttons[1], "scripts").OnClick(AW.buttons[1])
assert(#RA.asks == 0 and not AW:IsShown(), "réponse envoyée, fenêtre fermée")
fire("CHAT_MSG_ADDON", "FRoster", "LA;" .. sid .. ";upgrade;16866;", "WHISPER", "Gorrak")
assert(RA.councils[sid].cands.Tournicoti.response == "bis" and RA.councils[sid].cands.Gorrak.response == "upgrade", "réponses reçues par le conseil")
-- Réponse chuchotée par un joueur sans addon : mots anglais acceptés aussi
fire("CHAT_MSG_WHISPER", "Transmog!", "Vesper-Forever EU")
assert(RA.councils[sid].cands.Vesper.response == "transmo" and RA.councils[sid].cands.Vesper.note == "chuchoté", "réponse chuchotée en anglais")
RA.Vote(sid, "Gorrak")
assert(RA.Tally(sid).Gorrak == 1, "vote compté")
RA.ShowCouncil(sid)
-- Conseil (refonte du 09/11) : en-tête sur deux lignes et compteurs, réponses en pastilles, « Voté » en état choisi
local CW = RA.councilWindow()
assert(CW.item:GetText():find("Choker") and CW.ml:GetText():find("Maître du butin : Tournicoti %(toi%)") and CW.counts:GetText():find("Réponses 3/%d+")
  and CW.counts:GetText():find("Voix 1/%d"), "conseil : objet, maître du butin, compteurs")
local CG = CW.grid
assert(CG.RowOf("Tournicoti").pills[2].on and CG.RowOf("Vesper").pills[2].on, "réponses en pastilles")
local votedG = CG.Button("Voté", "Gorrak")
assert(votedG and rawget(votedG, "selected") and not rawget(CG.Button("Voter", "Tournicoti"), "selected"), "« Voté » en état choisi")
-- Objets reçus (lot I) : compte du site (ligne N, persos d'un même joueur ensemble) + ce soir, spé principale seulement
local nd = { counts = ns.Format.ParseFRG("FRG;1;g;1;G\nN;saison;depuis le 05/11/2026;Gorrak+Grumalt:2,Tournicoti:0\nEND;0")[1].counts }
assert(nd.counts.short == "saison" and nd.counts.byName.Grumalt.n == 2 and #nd.counts.byName.Gorrak.names == 2, "ligne N lue")
assert(RA.LootCounts({ method = "sr" }) and RA.LootCounts({}) and not RA.LootCounts({ method = "roll", detail = "OS 54" })
  and not RA.LootCounts({ method = "roll", detail = "jet 12" }) and not RA.LootCounts({ method = "council", response = "transmo" }), "règle : spé principale")
local rs, rt = RA.Received("Grumalt", nd)
assert(rs == 2 and rt == 0, "compte du site partagé par les persos du joueur")
local vs, vt = RA.Received("Vesper", nd)
assert(vs == 0 and vt >= 1, "objet de ce soir compté (soft reserve)")
-- Donner à Gorrak alors que Tournicoti (BiS) est premier du classement : avertissement, puis « Donner »
local giveG = CG.Button("Donner", "Gorrak")
rawget(giveG, "scripts").OnClick(giveG)
assert(gw:IsShown() and gw.warn:GetText():find("Tournicoti est premier du classement %(BiS, 0 voix%)"), "avertissement : pas le premier du classement")
rawget(gw.give, "scripts").OnClick(gw.give)
assert(not gw:IsShown() and not RA.councils[sid], "conseil : donné après confirmation")
assert(said[#said]:find("pour Gorrak %(1 voix%)") and RA.Handover()[1].winner == "Gorrak" and RA.Handover()[1].method == "council", "conseil : objet attribué")
-- Onglet En raid et commandes, sans erreur
local beforeG = errors()
run("enraid")
run("conso")
assert(errors() == beforeG and failures == 0, "onglet En raid sans erreur")
IsInRaid = function() return false end
IsInGroup = function() return false end

-- Icônes de rôle : atlas du jeu s'il existe, sinon le rôle en texte
assert(ns.UI.roleIcon("Tank") == "Tank" and ns.UI.roleIcon(nil) == "", "rôle en texte sans atlas")
C_Texture = { GetAtlasInfo = function(a) return a == "UI-LFG-RoleIcon-Tank" and {} or nil end }
GetIconForRole = function(r) if r == "TANK" then return "UI-LFG-RoleIcon-Tank" end error("Unknown role: " .. r) end
assert(ns.UI.roleIcon("Tank") == "|A:UI-LFG-RoleIcon-Tank:14:14|a" and ns.UI.roleIcon("Heal") == "Heal", "icône de rôle du jeu")
C_Texture, GetIconForRole = nil, nil

-- 7. Raid d'essai (/fr test) : 9 joueurs fictifs ; rien n'est envoyé (chat, addons) ni noté pour le site
local sentBefore, saidBefore = #sent, #said
local handBefore, lootBefore = #ForeverRosterDB.handover, #(R.Current() and R.Current().loot or {})
IsInGroup = function() return true end
assert(not RA.StartTest() and not RA.test, "pas de raid d'essai en groupe")
IsInGroup = function() return false end
local simVersion = ns.version
ns.version = "1.1.0" -- Thorn a la 0.9.0 : plus ancienne
run("test")
assert(RA.test and #RA.Members() == 10 and RA.Current().entry.raid.id == "essai", "raid d'essai lancé")
RA.AskVersions(true)
local tv = {}
for _, r in ipairs(RA.VersionRows()) do tv[r.name] = r.state end
assert(tv.Tournicoti == "ok" and tv.Gorrak == "ok" and tv.Thorn == "old" and tv.Mirelle ~= "ok", "versions simulées")
COUNTS[13457], COUNTS[13452] = 6, 0
assert(RA.CallConsumables(), "appel aux consommables (essai)")
local ts = RA.CallSummary()
assert(#ts.ready == 4 and #ts.missing == 4 and #ts.silent == 2, "consommables simulés : 4 prêts, 4 incomplets, 2 sans réponse")
TARGET = "Ragnaros"
RA.dismissed = {}
fire("PLAYER_TARGET_CHANGED")
assert(sw:IsShown() and sw.mine:GetText():find("Fils de la flamme"), "fiche d'essai en ciblant un PNJ")
fire("PLAYER_REGEN_DISABLED")
assert(not sw:IsShown(), "fiche fermée au combat")
TARGET = nil
-- Objet pas encore reçu du serveur : lien construit (nom connu, couleur épique), jamais « [objet N] »
local realGetItemInfo = GetItemInfo
GetItemInfo = function() return nil end
assert(ns.Group.displayLink(17063, "Band of Accuria", 4) == "|cffa335ee|Hitem:17063|h[Band of Accuria]|h|r", "lien d'affichage construit")
GetItemInfo = realGetItemInfo
ns.Test.OpenCorpse("softres")
assert(#RA.items == 4 and RA.Current().loot == "softres", "corps d'essai (soft reserve)")
assert(RA.items[1].itemId == 16866 and RA.items[2].itemId == 18815, "corps d'essai : l'objet porté d'abord, puis ceux de Molten Core")
assert(RA.Current().reserves[16866], "réservations sur l'objet porté")
-- SR avec bonus : mon vrai jet compte, Sylvaë (sans réservation) est ignorée
RA.StartRoll(RA.items[1], "sr")
fire("CHAT_MSG_SYSTEM", "Tournicoti Tournicoton obtient un 90 (1-100).") -- nom de famille de Forever dans le message du jet
local tr = RA.Ranking()
assert(tr[1].name == "Tournicoti" and tr[2].total == 68 and tr[3].total == 61 and RA.session.ignored["Sylvaë"], "jets SR simulés")
RA.AwardSession()
-- Égalité puis relance entre ex æquo
RA.StartRoll(RA.items[1], "sr")
local _, ttie = RA.Ranking()
assert(ttie and #ttie == 2, "égalité simulée")
RA.StartRoll(RA.session.item, "sr", ttie)
local _, ttie2 = RA.Ranking()
assert(not ttie2 and RA.session.reroll, "relance départagée")
local tw = RA.Ranking()[1]
RA.Keep(RA.session.item, tw.name, "sr", nil, RA.RollDetail(RA.session, tw))
assert(#RA.Handover() == 1, "objet à remettre (essai)")
RA.Trade(RA.Handover()[1])
assert(#RA.Handover() == 0, "échange simulé")
-- Personne en MS, puis jets OS (le mauvais dé est ignoré)
RA.StartRoll(RA.items[1], "ms")
assert(#RA.Ranking() == 0, "personne en MS")
RA.StartRoll(RA.items[1], "os")
local to = RA.Ranking()
assert(#to == 2 and to[1].name == "Ilyra", "jets OS simulés")
RA.AwardSession()
RA.StartRoll(RA.items[1], "free")
assert(RA.Ranking()[1].name == "Gorrak" and #RA.Ranking() == 2, "jet libre simulé")
RA.ShowLoot()
RA.AwardSession()
-- Conseil : réponses (dont chuchotées), votes, ma réponse, mon vote, attribution
ns.Test.OpenCorpse("council")
RA.StartCouncil(RA.items[1])
local tsid = RA.session.sid
local tc = RA.councils[tsid]
assert(tc.cands.Mirelle.response == "bis" and tc.cands.Mirelle.note == "chuchoté" and tc.cands.Gorrak.response == "pass", "réponses simulées")
assert(RA.Tally(tsid).Mirelle == 1 and RA.Tally(tsid).Ilyra == 1, "votes simulés")
assert(#RA.asks == 1, "ma fenêtre de réponse")
-- Deux objets à la suite : compteur 1 / 2 puis 2 / 2 (refonte du 09/11)
table.insert(RA.asks, { sid = "x2", itemId = 16866, ml = "Gorrak", at = time() })
RA.ShowAsk()
assert(AW:IsShown() and AW.count:GetText():find("1 / 2"), "compteur 1 / 2")
rawget(AW.buttons[2], "scripts").OnClick(AW.buttons[2])
assert(AW:IsShown() and AW.count:GetText():find("2 / 2"), "compteur 2 / 2")
rawget(AW.pass, "scripts").OnClick(AW.pass)
assert(#RA.asks == 0 and not AW:IsShown(), "file vidée, fenêtre fermée")
RA.Vote(tsid, "Mirelle")
assert(tc.cands.Tournicoti.response == "upgrade" and RA.Tally(tsid).Mirelle == 2, "ma réponse et mon vote")
RA.ShowCouncil(tsid)
RA.AwardCouncil(tsid, "Mirelle")
assert(#RA.test.log.loot == 5, "5 objets attribués pendant l'essai")
local ms, mt = RA.Received("Mirelle", RA.Current())
local is, it = RA.Received("Ilyra", RA.Current())
assert(ms == 1 and mt == 1 and is == 1 and it == 0, "essai : reçus de la saison + ce soir (jet OS non compté)")
-- Objet pas encore renvoyé par le jeu : nom connu (raid d'essai), jamais « objet 16866 »
GetItemInfo = function() return nil end
assert(ns.Group.displayLink(16866):find("%[Objet 16866%]"), "nom de l'objet porté connu avant la réponse du jeu")
GetItemInfo = realGetItemInfo
-- Infobulle au survol d'un lien d'objet dans les fenêtres de l'addon (1.5.2)
do
  local f = CreateFrame("Frame")
  ns.UI.kit.itemTips(f)
  local shown
  rawset(GameTooltip, "SetHyperlink", function(_, l) shown = l end)
  local enter = rawget(f, "scripts").OnHyperlinkEnter
  assert(enter and rawget(f, "scripts").OnHyperlinkLeave, "liens d'objets actifs sur le cadre")
  enter(f, "player:Gorrak", "[Gorrak]")
  assert(shown == nil, "lien de joueur : pas d'infobulle d'objet")
  enter(f, "item:281267", "[Raptorscale Pants]")
  assert(shown == "item:281267", "infobulle de l'objet au survol")
  rawset(GameTooltip, "SetHyperlink", nil)
end
run("objet 16901")
local beforeT = errors()
run("enraid")
run("test")
assert(errors() == beforeT and failures == 0, "onglet En raid et panneau d'essai sans erreur")
assert(#sent == sentBefore and #said == saidBefore, "rien envoyé aux autres joueurs ni au chat du raid")
assert(#ForeverRosterDB.handover == handBefore and #(R.Current() and R.Current().loot or {}) == lootBefore, "rien noté pour le site")
RA.StopTest()
assert(not RA.test and #RA.items == 0 and #RA.asks == 0, "raid d'essai terminé")
ns.version = simVersion
UnitName = realUnitName

-- Un seul habillage (1.7, refonte du 09/11) : celui du site, fenêtres reconstruites (UI rechargée), chaque page de la barre
-- latérale, les deux vues de Synchro, la synchro rapide, le rappel et l'alerte ; /fr habillage n'existe plus
ns.siteOnly = true
assert(loadfile("addon/ForeverRoster/UI.lua"))("ForeverRoster", ns)
assert(ns.UI.site(), "habillage du site")
local beforeSkin = errors()
for _, tab in ipairs({ "accueil", "synchro", "raids", "enraid", "compo", "sorties", "patrons", "options" }) do ns.UI.Show(tab) end
ns.UI.pages.synchro.view = "ch"
ns.UI.Show("synchro")
assert(TEXTS["Persos de l'export"] and ns.UI.pages.synchro.ch:IsShown() and not ns.UI.pages.synchro.ex:IsShown(), "Synchro : vue « Persos de l'export »")
ns.UI.pages.synchro.view = "ex"
ns.UI.Quick()
ns.UI.LootAlert(16833, "|cffa335ee|Hitem:16833::::::::60:::::|h[Cenarion Vestments]|h|r")
assert(errors() == beforeSkin and failures == 0, "habillage du site sans erreur")
local reloaded = false
ReloadUI = function() reloaded = true end
run("habillage")
assert(not reloaded, "/fr habillage : plus de commande (l'aide s'affiche)")
-- Barre latérale (1.7) : Accueil (ce soir, à faire) ; En raid seulement dans un groupe de raid, et la fenêtre s'ouvre dessus ;
-- revenu hors raid, Raids à sa place ; /fr enraid l'ouvre quand même
ns.UI.Show("accueil")
assert(ForeverRosterDB.tab == "accueil" and TEXTS["Ce soir"] and TEXTS["À faire"], "Accueil : ce soir, à faire")
assert(not ns.UI.NavVisible("enraid") and ns.UI.NavVisible("raids") and ns.UI.NavVisible("options"), "hors raid : pas d'En raid")
local realInRaid = IsInRaid
IsInRaid = function() return true end
ns.UI.Show()
assert(ForeverRosterDB.tab == "enraid" and ns.UI.NavVisible("enraid"), "en raid : la fenêtre s'ouvre sur En raid")
IsInRaid = realInRaid
ns.UI.Show()
assert(ForeverRosterDB.tab == "raids", "hors raid : En raid caché, Raids à sa place")
run("enraid")
assert(ForeverRosterDB.tab == "enraid", "/fr enraid : ouvert quand même")
assert(type(ns.UI.Unanswered()) == "number" and errors() == beforeSkin, "pastille des raids sans réponse, sans erreur")
ns.siteOnly = nil

-- Client sans fonctions globales d'objets (GetItemInfo, GetItemInfoInstant, GetItemCount), seulement C_Item : le pire cas (Forever n'a plus GetItemInfo)
do
  local gi, gii, gic = GetItemInfo, GetItemInfoInstant, GetItemCount
  local asked = {}
  GetItemInfo, GetItemInfoInstant, GetItemCount = nil, nil, nil
  C_Item = { GetItemInfo = gi, GetItemInfoInstant = gii, GetItemCount = function() return 4 end, RequestLoadItemDataByID = function(id) asked[#asked + 1] = id end }
  assert(ns.Group.displayLink(16833):find("|Hitem:16833:", 1, true) and ns.ItemCount(13457, true) == 4, "C_Item à la place des fonctions globales")
  assert(#ns.Group.ConsumableIds() == 0 or ns.Group.CountConsumables()[ns.Group.ConsumableIds()[1]] == 4, "consommables comptés par C_Item")
  C_Item.GetItemInfo = function() return nil end
  local before = #printed
  ns.Group.Diagnose(16901)
  assert(#printed > before and asked[#asked] == 16901, "/fr objet : objet demandé au serveur")
  GetItemInfo, GetItemInfoInstant, GetItemCount, C_Item = gi, gii, gic, nil
end

-- 8. Roster Companion (lot K1) : outbox à la déconnexion, données et accusés de l'appli à la connexion
do
  local C = ns.Companion
  assert(not C.Active(), "appli jamais vue : copier-coller")
  -- Le raid du lot G a été relevé par le chef de raid (UnitIsGroupLeader vrai dans la simulation)
  local logs = R.Pending()
  assert(#logs > 0, "bilans à envoyer")
  fire("PLAYER_LOGOUT")
  local out = ForeverRosterDB.outbox
  assert(out and out.v == 1 and out.addon == ns.version, "outbox écrite à la déconnexion")
  local frc, frb
  for _, b in ipairs(out.blocks) do
    if b.kind == "frc" and b.key == "Tournicoti-Forever EU" then frc = b end
    if b.kind == "frb" then frb = frb or b end
  end
  assert(frc and frc.text:match("^FRC;2;Tournicoti;") and frc.sig ~= "", "bloc du perso avec son empreinte")
  assert(frb and frb.lead == true and frb.text:match("^FRB;2;[^\n]*;1\n"), "bilan du chef de raid (9e champ à 1)")
  -- L'appli a envoyé ces blocs et déposé les données du site (ForeverRoster_Data)
  local acks = { [frc.key] = frc.sig }
  for _, b in ipairs(out.blocks) do if b.kind == "frb" then acks[b.key] = b.sig end end
  ForeverRosterData = { v = 1, at = time(), app = "0.1.0", frgAt = time() + 5, acks = acks,
    -- U (1.7.9) : Tournicoti partage toujours ses consommables, sa ligne K reste et l'accusé vaut pour son bloc
    frg = "FRG;1;g1;1790000000;Par l'appli\nR;r1;0;Onyxia;;\nU;Tournicoti\nEND;1",
    report = { at = time(), items = { "Tournicoti", "bilan de « Molten Core » |cffff0000piège" } } }
  local before = #printed
  fire("PLAYER_LOGIN")
  for i = before + 1, #printed do assert(not printed[i]:find("groupe%(s%) chargé"), "chargement silencieux") end
  local names = {}
  for _, e in ipairs(ns.Export.Pending()) do names[#names + 1] = e.key end
  assert(not table.concat(names, ","):find("Tournicoti", 1, true), "perso marqué envoyé par l'accusé")
  assert(#R.Pending() == 0, "bilans marqués envoyés")
  local groups = ns.Group.List()
  assert(#groups == 1 and groups[1].name == "Par l'appli", "données du site : tous les groupes remplacés")
  assert(ForeverRosterDB.lastLoad.companion, "chargement noté comme venant de l'appli")
  assert(C.Active(), "appli active")
  local status = C.StatusText()
  assert(status:find("Roster Companion s'en occupe", 1, true) and status:find("Tournicoti", 1, true) and not status:find("|cffff0000", 1, true), "ligne de l'onglet Synchro, codes du jeu retirés")
  run("synchro")
  -- Un collage manuel plus récent n'est pas écrasé par des données plus anciennes de l'appli
  ns.UI.LoadFromSite("FRG;1;g2;1790000000;Collé à la main\nR;r2;0;Naxxramas;;\nEND;1")
  ForeverRosterDB.lastLoad.at = time() + 60
  ForeverRosterData.frgAt = time() + 30
  fire("PLAYER_LOGIN")
  local found = false
  for _, g in ipairs(ns.Group.List()) do if g.name == "Collé à la main" then found = true end end
  assert(found, "collage manuel plus récent gardé")
  ForeverRosterData = nil
end

-- 8 bis. Inscriptions faites en jeu (1.5.4) : chaque clic part au site, l'inscription est oubliée une fois enregistrée
-- (sans faire repartir le perso), un changement fait ensuite sur le site n'est plus écrasé
do
  local G, E, C = ns.Group, ns.Export, ns.Companion
  local key, c = ns.charKey(), ns.charDB()
  local realTime, clock = time, time() + 600
  time = function() return clock end
  local raidAt = clock + 86400
  local function frg(at, status)
    return "FRG;1;gi;" .. at .. ";Inscriptions\nR;ri;" .. raidAt .. ";Molten Core;" .. (status or "") .. ";" .. (status and "Tournicoti" or "") .. "\nEND;1"
  end
  local function data(acks, at, status)
    ForeverRosterData = { v = 1, at = clock, app = "0.2.2", frgAt = at, acks = acks, frg = frg(at, status) }
    C.Apply()
  end
  local function outboxBlock()
    fire("PLAYER_LOGOUT")
    for _, b in ipairs(ForeverRosterDB.outbox.blocks) do if b.key == key then return b end end
  end
  local function entry() for _, e in ipairs(G.Raids()) do if e.raid.id == "ri" then return e end end end
  ForeverRosterDB.companion.seen = clock
  data({}, clock, "absent")
  E.MarkSent(select(2, E.Build({ all = true })))
  assert(E.IsSent(c) and C.Active(), "départ : tout est envoyé, appli active")
  -- Clic « Présent » : pas encore envoyé, bouton « Envoyer maintenant » (rechargement de l'interface)
  clock = clock + 10
  G.SignUp("gi", "ri", "present", raidAt)
  assert(not E.IsSent(c) and entry().status == "present" and entry().state == "todo", "clic : à envoyer")
  run("raids")
  local send = TEXTS["Envoyer maintenant"]
  assert(send and send:IsShown(), "bouton « Envoyer maintenant » sur la ligne du raid")
  local reloads, realReload = 0, ReloadUI
  ReloadUI = function() reloads = reloads + 1 end
  rawget(send, "scripts").OnClick(send)
  ReloadUI = realReload
  assert(reloads == 1, "« Envoyer maintenant » recharge l'interface")
  -- /reload : bloc du perso avec l'inscription, envoi en cours ; accusé et données du site → oubliée sans renvoi
  local b1 = outboxBlock()
  assert(b1 and b1.text:find("\nS;gi;ri;present\n") and entry().state == "outbox", "écrite pour l'appli : envoi en cours")
  clock = clock + 10
  data({ [key] = b1.sig }, clock + 1, "present")
  assert(c.signups.ri == nil and E.IsSent(c), "enregistrée par le site : oubliée, le perso ne repart pas")
  -- Changement sur le site (Absent) : rien ne repart, le site garde le dernier mot
  clock = clock + 60
  data({ [key] = b1.sig }, clock, "absent")
  assert(E.IsSent(c) and entry().status == nil and entry().onSite == "absent", "changement du site gardé")
  -- Cliquer le statut du site alors que le choix n'est pas parti : annulé, rien à envoyer
  clock = clock + 10
  G.SignUp("gi", "ri", "late", raidAt)
  G.SignUp("gi", "ri", "absent", raidAt)
  assert(c.signups.ri == nil and E.IsSent(c) and printed[#printed]:find("déjà ton statut", 1, true), "statut du site : rien à envoyer")
  -- Remettre « Présent » en jeu (même statut qu'au premier envoi) : repart bien (bug du 07/10)
  clock = clock + 10
  G.SignUp("gi", "ri", "present", raidAt)
  local b2 = outboxBlock()
  assert(b2 and b2.sig ~= b1.sig and b2.text:find("\nS;gi;ri;present\n"), "même statut remis en jeu : repart")
  -- « Présent » en route : revenir au statut du site n'est pas annulé, il doit repartir
  clock = clock + 10
  G.SignUp("gi", "ri", "absent", raidAt)
  assert(c.signups.ri and c.signups.ri.status == "absent" and c.signups.ri.inflight, "choix précédent en route : le statut du site repart")
  -- Reçue, puis changée sur le site avant que l'addon voie la confirmation : données plus récentes que l'accusé → oubliée
  clock = clock + 10
  G.SignUp("gi", "ri", "late", raidAt)
  local b3 = outboxBlock()
  clock = clock + 10
  data({ [key] = b3.sig }, clock - 15, "absent")
  assert(entry().state == "sent", "accusé reçu, données plus anciennes : reçue par le site")
  clock = clock + 60
  data({ [key] = b3.sig }, clock, "tentative")
  assert(c.signups.ri == nil and E.IsSent(c) and entry().onSite == "tentative", "changée sur le site ensuite : le site a le dernier mot")
  -- Sans l'appli : Ctrl+C de l'export = reçue
  ForeverRosterDB.companion.seen = nil
  G.SignUp("gi", "ri", "present", raidAt)
  assert(entry().state == "todo", "copier-coller : à envoyer")
  run("raids")
  E.MarkSent(select(2, E.Build({})))
  assert(entry().state == "sent", "copier-coller : Ctrl+C = reçue")
  -- Inscription d'avant 1.5.4 (sans heure de clic), déjà envoyée, site changé depuis : oubliée au chargement
  c.signups.ri = { group = "gi", status = "late", time = raidAt }
  E.MarkSent(select(2, E.Build({ all = true })))
  c.signups.ri.sent, c.signups.ri.sentAt, c.sentAt = nil, nil, clock
  clock = clock + 60
  assert(G.Load(frg(clock, "absent"), true, true))
  assert(c.signups.ri == nil and E.IsSent(c), "inscription d'avant 1.5.4 : oubliée sans renvoi")
  -- Raid passé depuis plus de 24 h : oubliée
  G.SignUp("gi", "ri", "present", raidAt)
  clock = raidAt + 86400 + 1
  G.Reconcile()
  assert(c.signups.ri == nil, "raid passé : oubliée")
  time = realTime
  ForeverRosterData = nil
end

-- 8 ter. Partage des données du site entre joueurs (protocole de la 1.7.3, addon/tests/fixtures/Share-1.7.3.lua ; file de fond
-- de Raid.lua) : annonces, demandes, morceaux, vraie signature du site (sample.frg, clé de test des fixtures), refus,
-- mes champs personnels et mes inscriptions faites en jeu gardés, raid, relais, option coupée, combat, pas de tempête,
-- Roster Companion. Les autres joueurs sont d'autres exemplaires de Share.lua (même horloge, mêmes minuteurs) reliés
-- par un canal simulé ; Tournicoti (moi) est l'addon complet. Tout est remis en place à la fin (section 9 ensuite).
local function sharing()
  local G, RA, Sh, E = ns.Group, ns.Raid, ns.Share, ns.Export
  local ME = "Tournicoti"
  local c = ns.charDB()
  local keep = { time = time, GetTime = GetTime, C_Timer = C_Timer, C_ChatInfo = C_ChatInfo, IsInGuild = IsInGuild, IsInRaid = IsInRaid,
    IsInGroup = IsInGroup, GetNumGroupMembers = GetNumGroupMembers, InCombatLockdown = InCombatLockdown, random = Sh.random,
    verify = ns.Crypto.VerifyRSA, groups = ForeverRosterDB.groups, lastLoad = ForeverRosterDB.lastLoad, companion = ForeverRosterDB.companion,
    noRecord = ForeverRosterDB.noRecord, signups = c.signups, raidLogs = ForeverRosterDB.raidLogs, handover = ForeverRosterDB.handover,
    greta = ForeverRosterDB.chars["Greta-Forever EU"] }
  -- Tables propres pendant la section (l'horloge y est 46 jours plus loin : les bilans relevés plus haut seraient effacés).
  -- Greta est un autre joueur ici : la ligne de son perso, restée dans la sauvegarde depuis « /fr oublier », la ferait passer pour
  -- un de mes persos (la liste des inscrits de sample.frg lit mon inscription d'après mes persos)
  ForeverRosterDB.groups, ForeverRosterDB.noRecord, c.signups, ForeverRosterDB.raidLogs, ForeverRosterDB.handover = {}, true, {}, {}, {}
  ForeverRosterDB.chars["Greta-Forever EU"] = nil
  local errorsBefore = errors()
  -- Horloge et minuteurs : le temps avance à la demande
  local clock = 1794000000 + 2 * 3600 -- sample.frg : généré à 1794000000
  local timers = {}
  local function schedule(delay, fn) timers[#timers + 1] = { at = clock + math.max(0, delay or 0), fn = fn } end
  local function advance(sec)
    local target = clock + sec
    while true do
      local best, bi
      for i, t in ipairs(timers) do if t.at <= target and (not best or t.at < best.at) then best, bi = t, i end end
      if not best then break end
      table.remove(timers, bi)
      clock = math.max(clock, best.at)
      best.fn()
    end
    clock = target
  end
  time = function() return math.floor(clock) end
  GetTime = function() return clock end
  C_Timer = { After = function(delay, fn) schedule(delay, fn) end, NewTicker = function() return {} end }
  Sh.random = function() return 0.5 end
  local function esc(s) return (tostring(s):gsub("%p", "%%%0")) end
  local function lastPrinted(text) for i = #printed, 1, -1 do if printed[i]:find(text, 1, true) then return printed[i] end end return nil end
  local function received() local n = 0 for _, l in ipairs(printed) do if l:find("reçues de", 1, true) then n = n + 1 end end return n end

  -- Canal simulé : guilde, raid, chuchotements (50 ms de trajet) ; mes messages de guilde et de raid me reviennent (écho,
  -- comme dans le jeu). Le jeu limite les messages d'addon : 10 d'affilée par préfixe, puis 1 par seconde.
  local S = { guild = true, raid = false, members = 0, combat = false }
  IsInGuild = function() return S.guild end
  IsInRaid = function() return S.raid end
  IsInGroup = function() return S.raid end
  GetNumGroupMembers = function() return S.raid and S.members or 0 end
  InCombatLockdown = function() return S.combat end
  local clients, mine, throttled = {}, {}, 0
  local allowance, allowanceAt = 10, clock
  -- Comme le jeu : l'expéditeur arrive avec son royaume (« Greta-Forever EU »), un chuchotement va au joueur dont le prénom
  -- est celui de la cible (« Greta » ou « Greta-Forever EU »)
  local function firstName(n) return (tostring(n):match("^[^%-%s]+")) or "" end
  local function deliver(from, msg, dist, target)
    for _, cl in ipairs(clients) do
      if cl.name ~= from and ((dist == "GUILD" and cl.guild) or (dist == "RAID" and cl.raid) or (dist == "WHISPER" and cl.name == firstName(target))) then
        schedule(0.05, function() cl.Sh.OnMessage(from .. "-Forever EU", msg, dist) end)
      end
    end
    if (dist == "GUILD" and S.guild) or (dist == "RAID" and S.raid) or (dist == "WHISPER" and firstName(target) == ME and from ~= ME) then
      schedule(0.05, function() fire("CHAT_MSG_ADDON", "FRoster", msg, dist, from .. "-Forever EU") end)
    end
  end
  C_ChatInfo = { RegisterAddonMessagePrefix = function() return true end,
    SendAddonMessage = function(prefix, msg, dist, target)
      assert(prefix == "FRoster" and #msg <= 255, "message d'addon de plus de 255 octets : " .. #msg)
      allowance = math.min(10, allowance + (clock - allowanceAt)) allowanceAt = clock
      if allowance < 1 then throttled = throttled + 1 return 3 end
      allowance = allowance - 1
      mine[#mine + 1] = { msg = msg, dist = dist, target = target, t = clock }
      deliver(ME, msg, dist, target)
      return 0
    end }
  local function client(name, opts)
    opts = opts or {}
    local cl = { name = name, guild = opts.guild ~= false, raid = opts.raid, groups = {}, applied = {}, notes = {}, sent = {}, chars = opts.chars or { name } }
    local cns = { L = ns.L, N = ns.N, Crypto = ns.Crypto, SITE_KEYS = ns.SITE_KEYS }
    assert(loadfile("addon/tests/fixtures/Share-1.7.3.lua"))("ForeverRoster", cns)
    cl.Sh = cns.Share
    cl.Sh.random = function() return opts.rand or 0.5 end
    cl.Sh.Setup({
      kind = "FRG",
      send = function(msg, dist, target)
        assert(#msg <= 255, "message de plus de 255 octets : " .. #msg)
        cl.sent[#cl.sent + 1] = { msg = msg, dist = dist, target = target }
        deliver(name, msg, dist, target)
      end,
      blocks = function()
        local out = {}
        for id, g in pairs(cl.groups) do out[id] = { at = g.at, text = g.text } end
        return out
      end,
      apply = function(text, sender, dist)
        local i = cl.Sh.Parse(text, "FRG")
        cl.groups[i.group] = { at = i.at, text = text }
        cl.applied[#cl.applied + 1] = { group = i.group, at = i.at, from = sender, dist = dist }
        return true
      end,
      mine = function(list)
        for _, n in ipairs(list) do for _, m in ipairs(cl.chars) do if n == m then return true end end end
        return false
      end,
      notify = function(text) cl.notes[#cl.notes + 1] = text end,
    })
    clients[#clients + 1] = cl
    return cl
  end
  local function hold(cl, text) local i = cl.Sh.Parse(text, "FRG") cl.groups[i.group] = { at = i.at, text = text } end
  local function count(list, pattern, from)
    local n = 0
    for i = from or 1, #list do if list[i].msg:find(pattern) then n = n + 1 end end
    return n
  end
  local function lastAt(cl, group) return cl.groups[group] and cl.groups[group].at end
  local function myGroup(id) return ForeverRosterDB.groups[id] end
  local function raidOf(g, id) for _, r in ipairs(g and g.raids or {}) do if r.id == id then return r end end end

  -- Clés : la vraie clé de test du site (sample.frg, vérifiée par Crypto.lua) et une clé simulée « test0001 » (somme de
  -- contrôle du texte canonique) pour les versions écrites ici
  assert(loadfile("addon/tests/fixtures/SiteKeyTest.lua"))("ForeverRoster", ns)
  local realVerify, realChecks = ns.Crypto.VerifyRSA, 0
  local function checksum(s)
    local a, b = 1, 0
    for i = 1, #s do a = (a + s:byte(i)) % 65521 b = (b + a) % 65521 end
    return "T" .. (b * 65536 + a) .. "=="
  end
  ns.SITE_KEYS.test0001 = { n = "00", e = 65537 }
  ns.Crypto.VerifyRSA = function(keyId, message, sig)
    if keyId == "test0001" then return sig == checksum(message) end
    local ok, why = realVerify(keyId, message, sig)
    if ok == true then realChecks = realChecks + 1 end
    return ok, why
  end
  -- Bloc FRG comme le site l'écrit : en-tête, lignes (R avec les champs personnels de celui qui l'a copié), M, Z, END
  local function canon(lines)
    local out = {}
    for _, l in ipairs(lines) do
      if l:sub(1, 2) == "R;" then
        local f = {}
        for x in (l .. ";"):gmatch("([^;]*);") do f[#f + 1] = x end
        f[5], f[6] = "", ""
        l = table.concat(f, ";")
      end
      out[#out + 1] = l
    end
    return table.concat(out, "\n")
  end
  local function block(group, at, name, body, members, opts)
    opts = opts or {}
    local lines, n = { "FRG;1;" .. group .. ";" .. at .. ";" .. name }, 0
    for _, l in ipairs(body) do
      lines[#lines + 1] = l
      if l:match("^[RPB];") then n = n + 1 end
    end
    lines[#lines + 1] = "M;" .. table.concat(members, ",")
    if not opts.unsigned then lines[#lines + 1] = "Z;" .. (opts.key or "test0001") .. ";" .. (opts.sig or checksum(canon(lines))) end
    lines[#lines + 1] = "END;" .. n
    return table.concat(lines, "\n")
  end
  -- Vrais blocs du site : sample.frg (deux groupes, signés avec la clé de test)
  local f = assert(io.open("addon/tests/sample.frg")) local SAMPLE = f:read("*a") f:close()
  local REAL = {}
  for blk in (SAMPLE .. "\n"):gmatch("(FRG;.-\nEND;%d+)") do REAL[#REAL + 1] = blk end
  assert(#REAL == 2 and Sh.Verify(REAL[1], "FRG") and Sh.Verify(REAL[2], "FRG"), "sample.frg : deux groupes, vraie signature du site")
  local info1, info2 = Sh.Parse(REAL[1], "FRG"), Sh.Parse(REAL[2], "FRG")
  local G1, G2, AT = info1.group, info2.group, info1.at
  local sg = ns.Format.ParseFRG(REAL[1])[1]
  local R1, R2 = sg.raids[1].id, sg.raids[2].id
  assert(sg.raids[1].name == "Molten Core" and sg.raids[1].status == "present" and sg.raids[1].char == "Greta" and sg.raids[2].name == "Onyxia", "raids de sample.frg")
  local RT1 = sg.raids[1].time

  -- 1. Mes données de G1 (collées, sans signature, plus anciennes) : en retard avec Tournicoti à Molten Core (R1), pas
  -- inscrit à Onyxia (R2), un raid R0 que le site a retiré depuis
  local T0 = AT - 10000
  local R0 = "0a1b2c3d-0000-4000-8000-000000000000"
  assert(ns.UI.LoadFromSite(block(G1, T0, "Les Veilleurs", { "R;" .. R0 .. ";" .. (clock + 3 * 86400) .. ";Zul'Gurub;;;journal",
    "R;" .. R1 .. ";" .. RT1 .. ";Molten Core;late;Tournicoti;softres", "R;" .. R2 .. ";0;Onyxia;;;council" }, { "Greta", "Tournicoti" }, { unsigned = true })))
  local g = myGroup(G1)
  assert(g and g.at == T0 and not g.text and g.origin and not g.origin.from and g.mineAt == T0, "mes données collées, sans signature")
  advance(5)
  assert(count(mine, "^SHV") == 0 and Sh.Announce("GUILD") == 0, "rien de signé : aucune annonce")
  -- Inscriptions faites en jeu : Onyxia reçue par le site après mes données (T0) mais avant la version partagée (AT) ;
  -- Molten Core « Présent » pas encore envoyée
  G.SignUp(G1, R2, "tentative", 0)
  G.MarkReceived(c, nil, T0 + 5000)
  G.SignUp(G1, R1, "present", RT1)
  assert(c.signups[R2].sent and c.signups[R2].sentAt == T0 + 5000 and c.signups[R1] and not c.signups[R1].sent, "inscriptions en jeu : une reçue par le site, une en attente")

  -- 2. Greta annonce la vraie version du site (plus récente que la mienne) : moi, Thalwen et Brindille (membres) et Zephyra
  -- (pas membre, sans données : une fois) demandons ; une seule diffusion en plusieurs morceaux, vérifiée par Crypto.lua
  local greta = client("Greta", { rand = 0 })
  local brindille = client("Brindille", { rand = 0.9 })
  local thalwen = client("Thalwen")
  local zeph = client("Zephyra")
  hold(greta, REAL[1]) hold(brindille, REAL[2])
  local m0 = #mine
  assert(greta.Sh.Announce("GUILD") == 1 and greta.sent[1].msg == "SHV;FRG;" .. G1 .. ";" .. AT .. ";" .. #info1.shared, "annonce SHV de Greta")
  advance(0.3)
  assert(count(mine, "^SHQ;" .. esc(G1) .. ";" .. T0 .. ";GUILD;z$", m0 + 1) == 1 and mine[#mine].dist == "WHISPER" and mine[#mine].target == "Greta-Forever EU", "données plus anciennes : demande chuchotée à Greta, au nom complet")
  assert(count(thalwen.sent, "^SHQ;" .. esc(G1) .. ";0;GUILD$") == 1 and count(zeph.sent, "^SHQ;" .. esc(G1) .. ";0;GUILD$") == 1 and count(brindille.sent, "^SHQ;" .. esc(G1) .. ";0;") == 1, "sans données : demande")
  advance(4)
  local parts = count(greta.sent, "^SHD;" .. esc(G1) .. ";" .. AT .. ";")
  assert(parts >= 4 and parts == #Sh.Chunks(G1, AT, info1.shared) and count(greta.sent, "^SHD;" .. esc(G1) .. ";" .. AT .. ";1;") == 1, "quatre demandes, une seule diffusion (" .. parts .. " morceaux)")
  g = myGroup(G1)
  -- sample.frg a une liste des inscrits (ligne Y) pour chacun des deux raids : mes champs personnels sont aussi frais que le bloc
  assert(g.at == AT and g.text and Sh.Status(g.text, "FRG") == "ok" and g.origin.from == "Greta" and g.mineAt == AT, "reçu de Greta : appliqué et gardé signé")
  assert(realChecks >= 1, "vraie signature vérifiée par Crypto.lua (clé de test)")
  local r1 = raidOf(g, R1)
  -- La liste du site (Greta, Thalwen?, Brindille) dit que je ne suis pas inscrit : ni mes anciennes données ni l'inscription de Greta
  assert(r1.status == nil and r1.char == nil and r1.siteAt == nil and not r1.unknown, "mon inscription lue dans la liste du site : pas inscrit (pas celle de Greta)")
  assert(raidOf(g, R2) and raidOf(g, R2).status == nil and not raidOf(g, R2).unknown and not raidOf(g, R0), "pas inscrit : rien ; raid retiré du site : parti")
  assert(#g.officers == 1 and #g.members == 4 and g.reserves[R1] and g.counts and g.council[R2], "lignes du site (O, S, L, N, M)")
  assert(c.signups[R1] and c.signups[R1].status == "present" and not c.signups[R1].sent, "inscription en jeu en attente : gardée")
  assert(c.signups[R2] == nil, "inscription reçue par le site : oubliée (la liste du site, plus récente que son envoi, dit que je ne suis pas inscrit)")
  assert(E.Build():find("\nS;" .. esc(G1) .. ";" .. esc(R1) .. ";present\n"), "inscription en attente : toujours dans l'export")
  local e1
  for _, e in ipairs(G.Raids()) do if e.raid.id == R1 then e1 = e end end
  -- En guilde sans l'appli (1.6.3) : en attente d'un officier qui l'a (Relay.lua, section 8 octies)
  assert(e1 and e1.status == "present" and e1.state == "waiting" and e1.onSite == nil and e1.siteState == "none" and not e1.unknown, "onglet Raids : en jeu en attente, pas inscrit sur le site")
  assert(lastPrinted("Données de Les Veilleurs reçues de Greta (site : ") and received() == 1, "message dans le chat, une fois")
  assert(thalwen.applied[1] and thalwen.applied[1].at == AT and brindille.applied[1] and brindille.applied[1].group == G1, "Thalwen et Brindille : appliqué")
  assert(#zeph.applied == 0 and zeph.Sh.State().outsider[G1] and zeph.Sh.last.result == "member", "Zephyra pas membre : jamais appliqué")
  for _, x in ipairs(mine) do assert(not (x.dist == "WHISPER" and x.target == ME), "jamais de demande à moi-même (écho filtré)") end

  -- 3. Groupe que je n'avais pas (G2, vraie signature) : demandé une fois, appliqué ; ses raids : inscription inconnue
  local m1 = #mine
  brindille.Sh.Announce("GUILD")
  advance(5)
  local g2 = myGroup(G2)
  assert(count(mine, "^SHQ;" .. esc(G2) .. ";0;GUILD;z$", m1 + 1) == 1, "sans données : demande")
  assert(g2 and g2.at == AT and g2.origin.from == "Brindille" and g2.mineAt == 0 and raidOf(g2, R2).unknown and raidOf(g2, R2).status == nil, "reçu de Brindille ; raid inconnu pour moi")
  assert(myGroup(G1).at == AT and received() == 2, "l'autre groupe ne bouge pas")
  run("raids")
  local unknownShown = false
  for text in pairs(TEXTS) do if type(text) == "string" and text:find("inscription inconnue (données reçues d'un autre joueur)", 1, true) then unknownShown = true end end
  assert(unknownShown, "onglet Raids : inscription inconnue")
  run("synchro")
  local origins = ns.UI.pages.synchro.origins:GetText()
  assert(origins:find("Les Retardataires : reçues de Brindille le ", 1, true) and origins:find("Les Veilleurs : reçues de Greta le ", 1, true)
    and not origins:find("non partagées", 1, true), "onglet Synchro : origine de chaque groupe")

  -- 4. Version plus ancienne annoncée (Mirwen) : pas de demande ; une seule réponse (la première fait taire les autres)
  advance(Sh.QUIET + 1)
  local mirwen = client("Mirwen", { rand = 0.2, chars = { "Mirwen", "Thalwen" } })
  hold(mirwen, block(G1, AT - 500, "Les Veilleurs", { "R;" .. R1 .. ";" .. RT1 .. ";Molten Core;;;softres" }, { "Thalwen", "Tournicoti" }))
  local function snapshot() local s = { [0] = #mine } for _, cl in ipairs(clients) do s[cl] = #cl.sent end return s end
  local function since(snap, pattern)
    local n = count(mine, pattern, snap[0] + 1)
    for _, cl in ipairs(clients) do n = n + count(cl.sent, pattern, (snap[cl] or 0) + 1) end
    return n
  end
  local m2, s2 = #mine, snapshot()
  mirwen.Sh.Announce("GUILD")
  advance(10)
  assert(count(mine, "^SHQ", m2 + 1) == 0, "version plus ancienne que la mienne : pas de demande")
  assert(since(s2, "^SHV;FRG;" .. esc(G1) .. ";" .. AT .. ";") == 1 and lastAt(mirwen, G1) == AT, "une seule réponse à l'annonce ancienne, puis mise à jour")

  -- 5. Moi comme source : collage signé (plus récent, gros) → annonce à la guilde ; demandes → une diffusion, par la file
  -- de fond, au rythme permis ; mes champs personnels ne partent pas ; mes inscriptions suivent mes données
  advance(Sh.QUIET + 1)
  local T2 = AT + 3000
  local MEMBERS = { "Brindille", "Greta", "Ilyra", "Thalwen", "Tournicoti" }
  local body = { "R;" .. R1 .. ";" .. RT1 .. ";Molten Core;absent;Tournicoti;softres", "R;" .. R2 .. ";0;Onyxia;tentative;Tournicoti;council", "O;Greta" }
  for i = 1, 40 do body[#body + 1] = "B;" .. (17000 + i) .. ";Greta,Thalwen,Brindille,Tournicoti" end
  local MINE = block(G1, T2, "Les Veilleurs", body, MEMBERS)
  local mineInfo = Sh.Parse(MINE, "FRG")
  local m3 = #mine
  assert(ns.UI.LoadFromSite(MINE))
  g = myGroup(G1)
  assert(g.at == T2 and g.text and not g.origin.from and g.mineAt == T2 and raidOf(g, R1).status == "absent", "collé : gardé signé, mes champs du site")
  assert(c.signups[R2] == nil and c.signups[R1] and c.signups[R1].status == "present", "mes données : inscription enregistrée par le site oubliée, l'autre gardée")
  advance(4)
  assert(count(mine, "^SHV;FRG;" .. esc(G1) .. ";" .. T2 .. ";", m3 + 1) == 1 and count(mine, "^SHV;FRG;" .. esc(G2) .. ";" .. AT .. ";", m3 + 1) == 1, "annonce à la guilde après le collage (blocs signés)")
  advance(40)
  local chunksT2 = Sh.Chunks(G1, T2, mineInfo.shared)
  assert(#chunksT2 >= 8 and count(mine, "^SHD;" .. esc(G1) .. ";" .. T2 .. ";1;", m3 + 1) == 1 and count(mine, "^SHD;" .. esc(G1) .. ";" .. T2 .. ";", m3 + 1) == #chunksT2, "une diffusion complète (quatre demandes)")
  for i = m3 + 1, #mine do if mine[i].msg:find("^SHD") then assert(mine[i].dist == "GUILD", "diffusion sur la guilde") end end
  assert(lastAt(greta, G1) == T2 and lastAt(thalwen, G1) == T2 and lastAt(brindille, G1) == T2 and lastAt(mirwen, G1) == T2 and not zeph.groups[G1], "reçu par les membres")
  assert(Sh.Canonical(greta.groups[G1].text, "FRG") == mineInfo.canonical and not greta.groups[G1].text:find("absent;Tournicoti", 1, true), "mes champs personnels ne partent pas")
  assert(throttled == 0, "jamais au-delà de la limite du jeu")

  -- 6. Raid : à l'arrivée, annonce au raid ; Ilyra (pas de la guilde) demande et reçoit par le raid. Pendant la diffusion,
  -- les messages du raid (versions : ma question, puis ma réponse à son écho) partent tout de suite : la file en laisse
  -- toujours 6
  local ilyra = client("Ilyra", { guild = false, raid = true })
  advance(Sh.QUIET + 5)
  local m4 = #mine
  S.raid, S.members = true, 2
  fire("GROUP_ROSTER_UPDATE")
  advance(7.6)
  assert(count(mine, "^SHV;FRG;" .. esc(G1) .. ";" .. T2 .. ";", m4 + 1) == 1, "annonce au raid à l'arrivée")
  for i = m4 + 1, #mine do if mine[i].msg:find("^SHV") then assert(mine[i].dist == "RAID", "annonce sur le canal du raid") end end
  assert(count(mine, "^SHD;" .. esc(G1) .. ";" .. T2 .. ";", m4 + 1) >= 1 and #RA.lowQueue > 0, "diffusion au raid commencée, la suite attend")
  local m4b = #mine
  for _ = 1, 3 do RA.AskVersions(true) end
  advance(0.06)
  assert(throttled == 0 and count(mine, "^VQ$", m4b + 1) == 3 and count(mine, "^VR;", m4b + 1) == 3, "messages du raid partis tout de suite pendant la diffusion")
  advance(30)
  assert(lastAt(ilyra, G1) == T2 and ilyra.applied[1].dist == "RAID" and #RA.lowQueue == 0 and throttled == 0, "joueur hors guilde : reçu par le raid")
  -- Reçu par le raid : appliqué, relayé à la guilde (Greta le demande et le reçoit)
  local T3 = T2 + 1000
  hold(ilyra, block(G1, T3, "Les Veilleurs", body, MEMBERS))
  local m5 = #mine
  ilyra.Sh.Announce("RAID")
  advance(30)
  g = myGroup(G1)
  assert(g.at == T3 and g.origin.from == "Ilyra" and g.mineAt == T2 and raidOf(g, R1).status == "absent" and raidOf(g, R1).char == "Tournicoti", "reçu par le raid, mes champs gardés")
  assert(count(mine, "^SHV;FRG;" .. esc(G1) .. ";" .. T3 .. ";", m5 + 1) == 1 and lastAt(greta, G1) == T3, "relayé à la guilde, reçu par Greta")
  for i = m5 + 1, #mine do if mine[i].msg:find("^SHV;FRG;" .. esc(G1)) then assert(mine[i].dist == "GUILD", "relais sur l'autre canal") end end
  -- Le raid s'agrandit : version annoncée il y a moins de 60 s, l'annonce est refaite à la fin du délai
  local m6 = #mine
  S.members = 3
  fire("GROUP_ROSTER_UPDATE")
  advance(10)
  hold(ilyra, block(G1, T3, "Les Veilleurs", body, MEMBERS))
  ilyra.Sh.Announce("RAID")
  advance(10)
  local before6 = count(mine, "^SHV;FRG;" .. esc(G1) .. ";" .. T3 .. ";", m6 + 1)
  advance(Sh.QUIET + 10)
  assert(count(mine, "^SHV;FRG;" .. esc(G1) .. ";" .. T3 .. ";", m6 + 1) == before6 + 1, "raid agrandi : annonce refaite à la fin du délai")
  S.raid, S.members = false, 0
  fire("GROUP_ROSTER_UPDATE")
  advance(Sh.QUIET + 5)
  assert(throttled == 0 and #RA.lowQueue == 0, "raid quitté, file vide")

  -- 7. Refusés, jamais appliqués (messages d'Orvane, hors du canal simulé) : vraie signature sur un texte modifié, sans
  -- signature, clé inconnue, pas membre, plus ancien, chuchoté
  local function feed(text, dist, from)
    local i = Sh.Parse(text, "FRG")
    local shared = i.shared or (i.canonical .. "\n" .. i.endLine)
    for _, m in ipairs(Sh.Chunks(i.group, i.at, shared)) do fire("CHAT_MSG_ADDON", "FRoster", m, dist or "GUILD", (from or "Orvane") .. "-Forever EU") end
  end
  local function try(text, label)
    local before = received()
    feed(text)
    assert(received() == before and myGroup(G1).at == T3, label)
    return Sh.last and Sh.last.result
  end
  local T4 = T3 + 100
  assert(try((REAL[1]:gsub(";" .. AT .. ";Les Veilleurs", ";" .. T4 .. ";Les Veilleurs", 1)), "vraie signature, texte modifié : refusé") == "signature", "signature fausse")
  assert(try(block(G1, T4 + 1, "Les Veilleurs", body, MEMBERS, { unsigned = true }), "sans signature : refusé") == "invalid", "sans signature")
  assert(try(block(G1, T4 + 2, "Les Veilleurs", body, MEMBERS, { key = "deadbeef" }), "clé inconnue : refusé") == "key", "clé inconnue")
  assert(try(block(G1, T4 + 3, "Les Veilleurs", body, { "Brindille", "Thalwen" }), "pas membre : refusé") == "member", "pas membre")
  feed(block(G1, T2 + 10, "Les Veilleurs", body, MEMBERS))
  assert(myGroup(G1).at == T3 and next(Sh.State().rx) == nil, "plus ancien que le mien : ignoré")
  feed(block(G1, T4 + 4, "Les Veilleurs", body, MEMBERS), "WHISPER")
  assert(myGroup(G1).at == T3, "données chuchotées : ignorées (guilde et raid seulement)")
  -- Soft reserve cachée : le site ne signe pas ce bloc (réservations propres à chacun) ; collé, il ne se partage pas, et
  -- une version sans signature reçue d'un autre ne le remplace pas
  local HIDDEN = block("g-sr", clock - 100, "Soft reserve cachée", { "R;rsr;" .. (clock + 86400) .. ";Blackwing Lair;present;Tournicoti;softres",
    "S;rsr;19019;Tournicoti:0" }, { "Tournicoti" }, { unsigned = true })
  assert(ns.UI.LoadFromSite(HIDDEN) and myGroup("g-sr") and not myGroup("g-sr").text and myGroup(G1).at == T3, "soft reserve cachée : collée, les autres groupes restent")
  advance(Sh.QUIET + 5)
  assert(Sh.Announce("GUILD") == 2, "seuls les blocs signés s'annoncent")
  local before7 = received()
  feed(block("g-sr", clock, "Soft reserve cachée", { "R;rsr;" .. (clock + 86400) .. ";Blackwing Lair;;;softres", "S;rsr;19019;Greta:0" }, { "Tournicoti" }, { unsigned = true }))
  assert(received() == before7 and myGroup("g-sr").reserves.rsr[19019][1].name == "Tournicoti", "bloc sans signature reçu : ne remplace rien")
  run("synchro")
  origins = ns.UI.pages.synchro.origins:GetText()
  assert(origins:find("Soft reserve cachée : collées le .- · non partagées : pas signées par le site"), "onglet Synchro : soft reserve cachée non partagée")

  -- 8. Option coupée (onglet Options) : ni annonce ni envoi ; la réception continue ; remise depuis l'onglet Options
  local function optionRow()
    for text, fr in pairs(TEXTS) do
      if type(text) == "string" and fr:GetText() == text and text:find("Partager les données du site avec la guilde et le raid", 1, true) then return text end
    end
  end
  -- Bouton de la ligne du partage (les réglages du relais, en dessous, ont aussi « Couper » / « Activer », 1.6.3)
  local function shareButton()
    local p = ns.UI.pages.options
    local add, spec = p.list.Add, nil
    p.list.Add = function(text, buttons)
      if text:find("Partager les données du site avec la guilde et le raid", 1, true) then spec = buttons and buttons[1] end
      return add(text, buttons)
    end
    ns.UI.Refresh()
    p.list.Add = add
    return spec
  end
  run("options")
  -- Interrupteur (1.7) : le bouton dit l'état, « Activé » ou « Coupé »
  assert(optionRow() and shareButton()[1] == "Activé" and shareButton()[4].selected, "onglet Options : partage activé par défaut")
  shareButton()[3]()
  assert(ForeverRosterDB.share == false and shareButton()[1] == "Coupé" and not shareButton()[4].selected, "partage coupé depuis l'onglet Options")
  advance(Sh.QUIET + 5)
  local m7 = #mine
  assert(ns.UI.LoadFromSite(block(G1, T4 + 10, "Les Veilleurs", body, MEMBERS)))
  fire("PLAYER_LOGIN")
  advance(45)
  assert(count(mine, "^SH[VD]", m7 + 1) == 0 and Sh.Announce("GUILD") == 0 and Sh.Announce("RAID") == 0, "coupé : aucune annonce")
  thalwen.groups[G1] = nil
  thalwen.Sh.Reset()
  thalwen.Sh.OnMessage(ME, "SHV;FRG;" .. G1 .. ";" .. (T4 + 10) .. ";100", "GUILD") -- annonce entendue avant la coupure
  advance(10)
  assert(count(thalwen.sent, "^SHQ;" .. esc(G1) .. ";0;GUILD") >= 1 and count(mine, "^SHD", m7 + 1) == 0, "coupé : demande sans réponse")
  local T5 = T4 + 500
  hold(brindille, block(G1, T5, "Les Veilleurs", body, MEMBERS))
  brindille.Sh.Announce("GUILD")
  advance(10)
  assert(myGroup(G1).at == T5 and count(mine, "^SHQ;" .. esc(G1) .. ";" .. (T4 + 10) .. ";GUILD", m7 + 1) == 1, "coupé : réception (demande et application)")
  assert(count(mine, "^SH[VD]", m7 + 1) == 0, "coupé : rien relayé")
  run("options")
  assert(optionRow() and shareButton()[1] == "Coupé", "onglet Options : partage coupé")
  advance(Sh.QUIET + 5)
  local m8 = #mine
  shareButton()[3]()
  assert(ForeverRosterDB.share == nil, "partage remis (option par défaut)")
  advance(4)
  assert(count(mine, "^SHV;FRG;" .. esc(G1) .. ";" .. T5 .. ";", m8 + 1) == 1, "remis : annonce tout de suite")
  advance(20)

  -- 9. Combat : la diffusion attend la fin du combat (file de fond), puis part
  advance(Sh.QUIET + 5)
  local m9 = #mine
  S.combat = true
  thalwen.groups[G1] = nil
  thalwen.Sh.Reset()
  thalwen.Sh.OnMessage(ME, "SHV;FRG;" .. G1 .. ";" .. T5 .. ";100", "GUILD")
  advance(10)
  assert(count(mine, "^SHD", m9 + 1) == 0 and #RA.lowQueue > 0, "en combat : diffusion retenue")
  S.combat = false
  fire("PLAYER_REGEN_ENABLED")
  advance(20)
  assert(count(mine, "^SHD;" .. esc(G1) .. ";" .. T5 .. ";", m9 + 1) == #Sh.Chunks(G1, T5, Sh.Parse(myGroup(G1).text, "FRG").shared) and lastAt(thalwen, G1) == T5 and #RA.lowQueue == 0, "fin du combat : diffusion partie")

  -- 10. Pas de tempête : deux sources de la même version, une seule diffusion ; pas deux fois en moins de 60 s
  advance(Sh.QUIET + 5)
  local m10, g10 = #mine, #greta.sent
  fire("CHAT_MSG_ADDON", "FRoster", "SHQ;" .. G1 .. ";0;GUILD", "WHISPER", "Sylvane-Forever EU")
  greta.Sh.OnMessage("Ulric", "SHQ;" .. G1 .. ";0;GUILD", "WHISPER")
  advance(10)
  assert(count(greta.sent, "^SHD;" .. esc(G1) .. ";" .. T5 .. ";1;", g10 + 1) == 1 and count(mine, "^SHD", m10 + 1) == 0, "la seconde source voit la diffusion et annule la sienne")
  fire("CHAT_MSG_ADDON", "FRoster", "SHQ;" .. G1 .. ";0;GUILD", "WHISPER", "Sylvane-Forever EU")
  advance(10)
  assert(count(mine, "^SHD", m10 + 1) == 0, "pas deux diffusions en moins de 60 s")
  assert(Sh.Announce("GUILD") >= 1 and Sh.Announce("GUILD") == 0, "pas deux annonces de suite")

  -- 11. Connexion : annonce à la guilde 20 à 40 s après
  advance(Sh.QUIET + 5)
  local m11 = #mine
  fire("PLAYER_LOGIN")
  advance(19)
  assert(count(mine, "^SHV", m11 + 1) == 0, "pas avant 20 s")
  advance(22)
  assert(count(mine, "^SHV;FRG;" .. esc(G1) .. ";" .. T5 .. ";", m11 + 1) == 1 and mine[#mine].dist == "GUILD", "annonce 20 à 40 s après la connexion")
  advance(Sh.QUIET + 5)

  -- 12. Roster Companion : ses blocs (signés par le site) plus récents que les miens remplacent mes groupes et se
  -- partagent ; un groupe absent de ses données disparaît ; mes champs personnels viennent de ses données (les plus
  -- récentes à moi), le reste de la version la plus récente de la guilde. D'abord le vrai texte du site (sample.frg,
  -- généré à AT) : plus ancien que tout ce que j'ai (G1 à T5, G2 à AT) → rien de pris, seul le groupe quitté s'en va
  ForeverRosterDB.companion = {}
  ForeverRosterData = { v = 1, at = clock, app = "0.3.0", frgAt = clock + 1, frg = SAMPLE, acks = {} }
  assert(ns.Companion.Apply() == 0, "Roster Companion : rien de plus récent que mes groupes")
  g = myGroup(G1)
  assert(g.at == T5 and g.origin.from == "Brindille" and g.mineAt == T4 + 10 and myGroup(G2).at == AT and myGroup(G2).origin.from == "Brindille" and not myGroup("g-sr"),
    "versions en place gardées (plus récentes ou aussi récentes), groupe quitté retiré")
  assert(ForeverRosterDB.companion.frgAt == clock + 1 and ForeverRosterDB.lastLoad.at == clock + 1 and ForeverRosterDB.lastLoad.groups == 2 and ForeverRosterDB.lastLoad.companion, "chargement noté quand même (onglet Synchro)")
  -- Puis des données plus récentes : prises, mes champs personnels avec
  local T6 = T5 + 1000
  local body12 = { "R;" .. R1 .. ";" .. RT1 .. ";Molten Core;present;Tournicoti;softres", "R;" .. R2 .. ";0;Onyxia;;;council", "O;Greta" }
  local function app2(at, status) return block(G2, at, "Les Retardataires", { "R;" .. R2 .. ";0;Onyxia;" .. status .. ";Tournicoti;journal" }, { "Brindille", "Tournicoti" }) end
  ForeverRosterData = { v = 1, at = clock, app = "0.3.0", frgAt = clock + 2, frg = block(G1, T6, "Les Veilleurs", body12, MEMBERS) .. "\n" .. app2(T6, "late"), acks = {} }
  assert(ns.Companion.Apply() == 2, "Roster Companion : deux groupes pris")
  g = myGroup(G1)
  assert(g and g.at == T6 and g.text and g.origin.companion and Sh.Status(g.text, "FRG") == "ok" and myGroup(G2).at == T6 and myGroup(G2).text, "Roster Companion : groupes plus récents remplacés, blocs signés gardés")
  assert(g.mineAt == T6 and raidOf(g, R1).status == "present" and raidOf(g, R1).char == "Tournicoti" and not raidOf(myGroup(G2), R2).unknown and raidOf(myGroup(G2), R2).status == "late", "mes champs personnels : ceux de l'appli")
  assert(table.concat(G.Origins(), "\n"):find("Les Veilleurs : chargées par Roster Companion le ", 1, true), "origine : Roster Companion")
  local m12 = #mine
  assert(Sh.Announce("GUILD") == 2, "Roster Companion : les deux groupes s'annoncent")
  advance(30)
  assert(count(mine, "^SHD;" .. esc(G1) .. ";" .. T6 .. ";1;", m12 + 1) == 1 and lastAt(greta, G1) == T6 and lastAt(thalwen, G1) == T6 and lastAt(brindille, G2) == T6, "la guilde reçoit la version de l'appli")
  -- Version plus récente de la guilde reprise ensuite : mes champs de Roster Companion gardés
  advance(Sh.QUIET + 5)
  local T7 = T6 + 500
  hold(greta, block(G1, T7, "Les Veilleurs", body12, MEMBERS))
  local m12b = #mine
  greta.Sh.Announce("GUILD")
  advance(10)
  g = myGroup(G1)
  assert(count(mine, "^SHQ;" .. esc(G1) .. ";" .. T6 .. ";GUILD", m12b + 1) == 1, "demandée à l'annonce d'un autre")
  assert(g.at == T7 and g.origin.from == "Greta" and g.mineAt == T6 and raidOf(g, R1).status == "present" and raidOf(g, R1).char == "Tournicoti", "version plus récente de la guilde reprise, mes champs de Roster Companion")

  -- 13. Appli plus ancienne qu'un groupe reçu par partage (1.5.9) : l'appli a relevé le site avant Greta ; son bloc de G1
  -- (plus ancien que T7) ne remplace pas la version reçue, qui garde son texte signé et son origine ; mes champs
  -- personnels, plus récents que mes derniers à moi, en viennent quand même ; G2 (plus récent que le mien) est pris.
  -- L'annonce qui suit ne dit jamais G1 à l'ancienne date, et la guilde garde T7
  advance(Sh.QUIET + 5)
  local T6b, T8 = T6 + 100, T7 + 300
  local body13 = { "R;" .. R1 .. ";" .. RT1 .. ";Molten Core;late;Tournicoti;softres", "R;" .. R2 .. ";0;Onyxia;;;council", "O;Greta" }
  ForeverRosterData = { v = 1, at = clock, app = "0.3.0", frgAt = clock + 1, acks = {}, frg = block(G1, T6b, "Les Veilleurs", body13, MEMBERS) .. "\n" .. app2(T8, "present") }
  assert(ns.Companion.Apply() == 1, "un seul groupe pris à l'appli")
  g = myGroup(G1)
  assert(g.at == T7 and g.origin.from == "Greta" and g.text and Sh.Parse(g.text, "FRG").at == T7, "G1 : la version reçue de Greta, plus récente, reste (texte signé et origine compris)")
  assert(g.mineAt == T6b and raidOf(g, R1).status == "late" and raidOf(g, R1).char == "Tournicoti" and raidOf(g, R2).status == nil and not raidOf(g, R2).unknown, "G1 gardé : mes champs personnels viennent de l'appli (plus récents que mes derniers)")
  local g2b = myGroup(G2)
  assert(g2b.at == T8 and g2b.origin.companion and g2b.mineAt == T8 and raidOf(g2b, R2).status == "present", "G2 : la version de l'appli, plus récente, prise")
  assert(ForeverRosterDB.companion.frgAt == clock + 1 and ForeverRosterDB.lastLoad.at == clock + 1 and ForeverRosterDB.lastLoad.groups == 2 and ForeverRosterDB.lastLoad.companion, "chargement noté comme avant")
  origins = table.concat(G.Origins(), "\n")
  assert(origins:find("Les Veilleurs : reçues de Greta le ", 1, true) and origins:find("Les Retardataires : chargées par Roster Companion le ", 1, true), "onglet Synchro : origine de chaque groupe")
  local m13 = #mine
  G.ShareNew()
  advance(30)
  assert(count(mine, "^SHV;FRG;" .. esc(G1) .. ";" .. T6b .. ";", m13 + 1) == 0 and count(mine, "^SHV;FRG;" .. esc(G1) .. ";" .. T6 .. ";", m13 + 1) == 0, "jamais d'annonce de G1 à une date ancienne")
  assert(count(mine, "^SHV;FRG;" .. esc(G2) .. ";" .. T8 .. ";", m13 + 1) == 1 and lastAt(greta, G1) == T7 and lastAt(brindille, G2) == T8, "G2 annoncé et reçu par Brindille ; la guilde garde T7")
  -- Relu avec les mêmes données (même frgAt) : rien ne bouge
  assert(ns.Companion.Apply() == nil and myGroup(G1).at == T7 and myGroup(G2).at == T8, "mêmes données de l'appli : rien à faire")
  ForeverRosterData = nil
  ForeverRosterDB.companion = keep.companion

  -- 14. Demande à la connexion (SHW, 1.6.3) : Pikou (client sans données) se connecte après l'annonce de Tournicoti, la demande
  -- et reçoit ; un même joueur n'est écouté qu'une fois par 5 min ; chuchotements au nom complet (Brakka) ; journal du partage
  for _, cl in ipairs(clients) do cl.guild = false end -- les autres clients se taisent : seuls Pikou et Brakka parlent ici
  -- Journal du partage de Tournicoti (session, 40 lignes au plus) : première ligne qui contient tous ces morceaux de texte
  local function journalHas(...)
    for _, e in ipairs(Sh.Journal()) do
      local ok = true
      for _, part in ipairs({ ... }) do if not e.text:find(part, 1, true) then ok = false end end
      if ok then return e end
    end
  end
  advance(Sh.QUIET + 5)
  local T9 = T8 + 1000
  local MEMBERS9 = { "Brakka", "Brindille", "Greta", "Ilyra", "Pikou", "Thalwen", "Tournicoti" }
  local m14 = #mine
  assert(ns.UI.LoadFromSite(block(G1, T9, "Les Veilleurs", body, MEMBERS9)))
  advance(5)
  assert(count(mine, "^SHV;FRG;" .. esc(G1) .. ";" .. T9 .. ";", m14 + 1) == 1, "collage : annonce à la guilde, avant l'arrivée de Pikou")
  local pikou = client("Pikou")
  advance(Sh.QUIET + 5)
  assert(lastAt(pikou, G1) == nil and #pikou.applied == 0, "Pikou connecté après l'annonce : rien")
  -- Il demande ; une seule annonce par groupe sur la guilde, 1 à 5 s plus tard (3 s ici), puis demande, diffusion, réception
  m14 = #mine
  local t14 = clock
  assert(pikou.Sh.Want and pikou.Sh.Want("GUILD") == true and pikou.sent[#pikou.sent].msg == "SHW;FRG" and pikou.sent[#pikou.sent].dist == "GUILD", "Pikou : SHW;FRG sur la guilde")
  advance(1)
  assert(count(mine, "^SHV", m14 + 1) == 0, "pas de réponse avant 1 s")
  advance(4)
  assert(count(mine, "^SHV;FRG;" .. esc(G1) .. ";" .. T9 .. ";", m14 + 1) == 1 and count(mine, "^SHV;FRG;" .. esc(G2) .. ";" .. T8 .. ";", m14 + 1) == 1, "une seule annonce par groupe sur la guilde")
  for i = m14 + 1, #mine do if mine[i].msg:find("^SHV") then assert(mine[i].dist == "GUILD", "annonce sur la guilde") end end
  assert(mine[m14 + 1].t - t14 >= 1 and mine[m14 + 1].t - t14 <= 5.2, "annonce 1 à 5 s après le SHW")
  advance(15)
  assert(count(pikou.sent, "^SHQ;" .. esc(G1) .. ";0;GUILD$") == 1 and lastAt(pikou, G1) == T9 and pikou.applied[1].dist == "GUILD", "Pikou : demande puis réception de la version de Tournicoti")
  assert(count(mine, "^SHV;FRG;" .. esc(G1), m14 + 1) == 1, "toujours une seule annonce de G1")
  assert(journalHas("SHW de Pikou", "GUILD"), "journal : SHW de Pikou entendu")
  -- Deuxième SHW moins de 5 min après : pas de réponse (même si la dernière annonce date de plus de 60 s)
  advance(100)
  local m14b = #mine
  pikou.Sh.Want("GUILD")
  advance(10)
  assert(count(mine, "^SHV", m14b + 1) == 0, "deux SHW en moins de 5 min : une seule réponse")
  assert(journalHas("SHW de Pikou", "ignoré", "déjà répondu"), "journal : deuxième SHW ignoré, avec la raison")
  -- 5 min après la première réponse : de nouveau écouté
  advance(200)
  m14b = #mine
  pikou.Sh.Want("GUILD")
  advance(10)
  assert(count(mine, "^SHV;FRG;" .. esc(G1) .. ";" .. T9 .. ";", m14b + 1) == 1, "SHW de nouveau écouté plus de 5 min après")
  -- Un autre joueur, un autre kind, un chuchotement, le partage coupé, rien de signé : pas de réponse
  advance(Sh.QUIET + 5)
  m14b = #mine
  fire("CHAT_MSG_ADDON", "FRoster", "SHW;RRG", "GUILD", "Nomade-Forever EU")
  fire("CHAT_MSG_ADDON", "FRoster", "SHW;FRG", "WHISPER", "Nomade-Forever EU")
  fire("CHAT_MSG_ADDON", "FRoster", "SHW;FRG", "PARTY", "Nomade-Forever EU")
  advance(10)
  assert(count(mine, "^SHV", m14b + 1) == 0, "SHW d'un autre kind, chuchoté ou hors guilde et raid : ignoré")
  ForeverRosterDB.share = false
  fire("CHAT_MSG_ADDON", "FRoster", "SHW;FRG", "GUILD", "Nomade-Forever EU")
  advance(10)
  assert(count(mine, "^SHV", m14b + 1) == 0 and journalHas("SHW de Nomade", "ignoré", "partage coupé"), "partage coupé : pas de réponse, dit dans le journal")
  ForeverRosterDB.share = nil
  local held14 = ForeverRosterDB.groups
  ForeverRosterDB.groups = {}
  fire("CHAT_MSG_ADDON", "FRoster", "SHW;FRG", "GUILD", "Ulric-Forever EU")
  advance(10)
  assert(count(mine, "^SHV", m14b + 1) == 0 and journalHas("SHW de Ulric", "ignoré", "aucun bloc signé"), "aucun bloc signé : pas de réponse, dit dans le journal")
  ForeverRosterDB.groups = held14
  -- Un SHW entendu alors que mes groupes viennent d'être annoncés : l'annonce est refaite à la fin du délai (later)
  advance(Sh.QUIET + 5)
  assert(Sh.Announce("GUILD") >= 1)
  advance(10)
  m14b = #mine
  fire("CHAT_MSG_ADDON", "FRoster", "SHW;FRG", "GUILD", "Ilyra-Forever EU")
  advance(10)
  assert(count(mine, "^SHV", m14b + 1) == 0, "groupe annoncé il y a moins de 60 s : pas tout de suite")
  advance(Sh.QUIET + 5)
  assert(count(mine, "^SHV;FRG;" .. esc(G1) .. ";" .. T9 .. ";", m14b + 1) == 1, "refaite à la fin du délai")

  -- Brakka annonce une version plus récente : ma demande est chuchotée à son nom complet (royaume compris), il diffuse
  advance(Sh.QUIET + 5)
  local T10 = T9 + 500
  local brakka = client("Brakka")
  hold(brakka, block(G1, T10, "Les Veilleurs", body, MEMBERS9))
  m14 = #mine
  brakka.Sh.Announce("GUILD")
  advance(0.3)
  local ask = mine[#mine]
  assert(#mine > m14 and ask.msg == "SHQ;" .. G1 .. ";" .. T9 .. ";GUILD;z" and ask.dist == "WHISPER" and ask.target == "Brakka-Forever EU", "demande chuchotée à Brakka-Forever EU : " .. tostring(ask and ask.target))
  advance(15)
  g = myGroup(G1)
  assert(g.at == T10 and g.origin.from == "Brakka" and lastPrinted("Données de Les Veilleurs reçues de Brakka (site : "), "reçu de Brakka, affiché au prénom")
  assert(brakka.sent[#brakka.sent].msg:find("^SHD;") and count(brakka.sent, "^SHD;" .. esc(G1) .. ";" .. T10 .. ";1;") == 1, "Brakka a diffusé après la demande")
  local log = Sh.Journal()
  assert(#log >= 5 and #log <= 40 and type(log[1].t) == "number" and type(log[1].text) == "string", "journal : lignes { t, text }")
  for i = 2, #log do assert(log[i].t >= log[i - 1].t, "journal : du plus ancien au plus récent") end
  assert(journalHas("Annonce SHV de Brakka", "GUILD", "Les Veilleurs"), "journal : annonce entendue (qui, canal, groupe)")
  assert(journalHas("Demande SHQ envoyée à Brakka", "Les Veilleurs"), "journal : demande envoyée")
  assert(journalHas("Données de Les Veilleurs appliquées", "Brakka"), "journal : réception, appliquée")
  -- Annonce d'un texte trop gros (plus de Sh.MAX_LEN octets) : pas de demande ; une ligne au journal par groupe et version
  local function bigLines() local n = 0 for _, e in ipairs(Sh.Journal()) do if e.text:find("trop gros", 1, true) then n = n + 1 end end return n end
  m14 = #mine
  local T10b = T10 + 50
  fire("CHAT_MSG_ADDON", "FRoster", "SHV;FRG;" .. G1 .. ";" .. T10b .. ";70000", "GUILD", "Brakka-Forever EU")
  fire("CHAT_MSG_ADDON", "FRoster", "SHV;FRG;" .. G1 .. ";" .. T10b .. ";70000", "GUILD", "Brakka-Forever EU")
  advance(1)
  assert(count(mine, "^SHQ", m14 + 1) == 0, "texte trop gros : pas demandé")
  assert(bigLines() == 1 and journalHas("Annonce SHV de Brakka", "Les Veilleurs", "trop gros : 70000 octets, limite 60000"),
    "journal : trop gros, une fois pour cette version : " .. tostring((Sh.Journal()[#Sh.Journal()] or {}).text))
  fire("CHAT_MSG_ADDON", "FRoster", "SHV;FRG;" .. G1 .. ";" .. (T10b + 1) .. ";61000", "GUILD", "Brakka-Forever EU")
  assert(bigLines() == 2 and journalHas("trop gros : 61000 octets"), "journal : autre version, une autre ligne")
  -- Mon propre SHW (connexion) : 25 à 45 s après PLAYER_LOGIN, une fois, même si le partage est coupé ; pas sans guilde
  advance(Sh.QUIET + 5)
  m14 = #mine
  ForeverRosterDB.share = false
  local t14b = clock
  fire("PLAYER_LOGIN")
  advance(24)
  assert(count(mine, "^SHW", m14 + 1) == 0, "SHW pas avant 25 s")
  advance(21)
  assert(count(mine, "^SHW;FRG$", m14 + 1) == 1, "SHW 25 à 45 s après la connexion")
  for i = m14 + 1, #mine do
    if mine[i].msg:find("^SHW") then assert(mine[i].dist == "GUILD" and mine[i].t - t14b >= 25 and mine[i].t - t14b <= 45, "SHW sur la guilde, 25 à 45 s après") end
  end
  assert(journalHas("Demande SHW envoyée sur GUILD"), "journal : SHW envoyé")
  advance(60)
  assert(count(mine, "^SHW", m14 + 1) == 1, "une seule fois")
  ForeverRosterDB.share = nil
  S.guild = false
  m14 = #mine
  fire("PLAYER_LOGIN")
  advance(60)
  assert(count(mine, "^SHW", m14 + 1) == 0, "pas de guilde : pas de SHW")
  S.guild = true

  advance(Sh.QUIET + 5)
  -- Gestionnaires de Raid.lua : RA.On(code, fn) reçoit (prénom, champs, canal, texte, expéditeur brut)
  local seen14
  RA.On("ZZ", function(...) seen14 = { ... } end)
  fire("CHAT_MSG_ADDON", "FRoster", "ZZ;1;deux", "GUILD", "Zed Trois-Forever EU")
  assert(seen14 and seen14[1] == "Zed" and seen14[2][1] == "ZZ" and seen14[2][3] == "deux" and seen14[3] == "GUILD" and seen14[4] == "ZZ;1;deux" and seen14[5] == "Zed Trois-Forever EU", "RA.On : prénom, champs, canal, texte, expéditeur brut")
  seen14 = nil
  RA.Deliver("Zed", "ZZ;3", "RAID")
  assert(seen14 and seen14[1] == "Zed" and seen14[3] == "RAID" and seen14[5] == "Zed", "RA.Deliver : l'expéditeur est aussi le nom brut")
  -- Anneau du journal : 40 lignes au plus, les plus anciennes d'abord, copie (modifier le résultat ne change rien)
  local ringClient = client("Anneau")
  ringClient.guild = false
  local ring = ringClient.Sh
  for i = 1, 55 do ring.Log("ligne " .. i) end
  local rj = ring.Journal()
  assert(#rj == 40 and rj[1].text == "ligne 16" and rj[40].text == "ligne 55" and rj[40].t == time(), "journal : 40 dernières lignes, plus ancienne d'abord")
  table.remove(rj, 1)
  assert(#ring.Journal() == 40, "journal : copie")

  -- Actualisation de Roster Companion toute seule, toutes les 15 min (et plus toutes les heures) ; la proposition de recharger
  -- reste au plus une fois par heure. Copies simulées par AutoRefresh (le vrai chargement est vérifié à la section 9)
  local Cp = ns.Companion
  local realAuto, autoCalls = Cp.AutoRefresh, {}
  ForeverRosterDB.companion = { seen = time() }
  fire("PLAYER_LOGIN")
  -- Comme un vrai chargement : la dernière actualisation est maintenant (Cp.Received fait la même chose)
  Cp.AutoRefresh = function(reason) autoCalls[#autoCalls + 1] = reason Cp.Received() return true end
  advance(10 * 60)
  Cp.Tick()
  assert(#autoCalls == 0, "Roster Companion : pas d'actualisation à 10 min")
  advance(5 * 60)
  Cp.Tick()
  assert(#autoCalls == 1, "Roster Companion : actualisation toute seule à 15 min")
  -- 1.7.6 (lot C) : des données reçues d'un joueur valent une actualisation, les 15 min repartent (une copie de gagnée)
  Cp.Received()
  advance(14 * 60)
  Cp.Tick()
  assert(#autoCalls == 1 and Cp.LastRefresh() == time() - 14 * 60, "données reçues d'un joueur : pas de copie 14 min après")
  advance(60)
  Cp.Tick()
  assert(#autoCalls == 2 and autoCalls[2] == "passive", "15 min après les données reçues : actualisation toute seule")
  -- 1.7.6 (lot C) : 15 et 2 min avant chacune de mes sorties (créateur, inscrit, en attente), jamais pour celle des autres
  -- ni pour « dès que complet » (pas d'heure) ; une seule fois par moment. Sorties simulées (O.List, O.Me)
  local O, keepList, keepMe = ns.Outings, ns.Outings.List, ns.Outings.Me
  local t0 = time()
  local outs = {
    { o = { id = "o-mienne", time = t0 + 20 * 60 } },
    { o = { id = "o-attente", time = t0 + 20 * 60 + 30 } },
    { o = { id = "o-autre", time = t0 + 18 * 60 } },
    { o = { id = "o-complet", time = 0 } },
  }
  local place = { ["o-mienne"] = { role = "Tank" }, ["o-attente"] = { wait = 1 }, ["o-autre"] = {}, ["o-complet"] = { creator = true } }
  O.List = function() return outs end
  O.Me = function(o) return place[o.id] end
  autoCalls = {}
  Cp.Received()
  advance(4 * 60) Cp.Tick()
  assert(#autoCalls == 0, "sorties : rien 16 min avant")
  advance(60) Cp.Tick()
  assert(#autoCalls == 1 and autoCalls[1] == "outing", "15 min avant la sortie où je suis inscrit : actualisation")
  advance(30) Cp.Tick()
  assert(#autoCalls == 2 and autoCalls[2] == "outing", "15 min avant celle où je suis en attente : actualisation")
  advance(30) Cp.Tick()
  assert(#autoCalls == 2, "une seule fois par moment, rien pour la sortie d'un autre (passée aussi) ni « dès que complet »")
  advance(13 * 60) Cp.Tick()
  assert(#autoCalls == 4, "2 min avant : de nouveau : " .. table.concat(autoCalls, ","))
  advance(10 * 60) Cp.Tick()
  assert(#autoCalls == 4, "sortie commencée : plus rien")
  -- Un moment manqué de plus de 2 min (jeu lancé après) : pas d'actualisation en retard
  outs = { { o = { id = "o-tard", time = time() + 10 * 60 } } }
  place["o-tard"] = { creator = true }
  Cp.Tick()
  assert(#autoCalls == 4, "moment des 15 min manqué de plus de 2 min : rien")
  O.List, O.Me = keepList, keepMe
  Cp.AutoRefresh = realAuto
  ForeverRosterDB.companion = keep.companion

  advance(300)
  assert(#RA.lowQueue == 0 and throttled == 0, "file vide, jamais au-delà de la limite du jeu")
  assert(errors() == errorsBefore, "partage sans erreur : " .. tostring(lastPrinted("erreur")))
  -- Remise en place pour la suite
  time, GetTime, C_Timer, C_ChatInfo = keep.time, keep.GetTime, keep.C_Timer, keep.C_ChatInfo
  IsInGuild, IsInRaid, IsInGroup, GetNumGroupMembers, InCombatLockdown = keep.IsInGuild, keep.IsInRaid, keep.IsInGroup, keep.GetNumGroupMembers, keep.InCombatLockdown
  Sh.random, ns.Crypto.VerifyRSA = keep.random, keep.verify
  ns.SITE_KEYS.test0001, ns.SITE_KEYS.a3de5db8 = nil, nil
  ForeverRosterDB.groups, ForeverRosterDB.lastLoad, ForeverRosterDB.noRecord, ForeverRosterDB.share = keep.groups, keep.lastLoad, keep.noRecord, nil
  ForeverRosterDB.raidLogs, ForeverRosterDB.handover = keep.raidLogs, keep.handover
  ForeverRosterDB.chars["Greta-Forever EU"] = keep.greta
  c.signups = keep.signups
  return realChecks
end
local shareChecks = sharing()

-- 8 quater. Client à valeurs secrètes (Forever, octobre 2026, comme Retail depuis 12.0) : en instance, le jeu cache
-- l'identité du PNJ ciblé et, pendant un combat de boss, le texte du chat. Une valeur secrète ne se lit qu'avec
-- issecretvalue : la comparer, la découper ou la concaténer est une erreur Lua (« attempt to index a secret string value »).
do
  local secrets = setmetatable({}, { __mode = "k" })
  local function secretValue(label)
    local u = newproxy(true)
    local mt = getmetatable(u)
    local function boom() error("attempt to index a secret string value (" .. label .. ")", 2) end
    mt.__index, mt.__newindex, mt.__concat, mt.__lt, mt.__le, mt.__len, mt.__call = boom, boom, boom, boom, boom, boom, boom
    secrets[u] = true
    return u
  end
  local keep = { type = type, tostring = tostring, UnitGUID = UnitGUID, UnitName = UnitName, GetRaidRosterInfo = GetRaidRosterInfo,
    GetInstanceInfo = GetInstanceInfo, GetNumLootItems = GetNumLootItems, GetLootSlotLink = GetLootSlotLink, IsInRaid = IsInRaid,
    IsInGroup = IsInGroup, GetNumGroupMembers = GetNumGroupMembers, roster = ROSTER, boss = R.boss, bossNames = ForeverRosterDB.bossNames,
    bossNpcs = ForeverRosterDB.bossNpcs }
  local before = errors()
  local function quiet(what) assert(errors() == before, what .. " : " .. tostring(printed[#printed])) end
  -- Comme le jeu : issecretvalue, type() d'une chaîne secrète = "string", tostring() la laisse secrète
  issecretvalue = function(v) return secrets[v] == true end
  type = function(v) if secrets[v] then return "string" end return keep.type(v) end
  tostring = function(v) if secrets[v] then return v end return keep.tostring(v) end
  IsInRaid, IsInGroup = function() return true end, function() return true end
  ROSTER = { "Tournicoti", "Gorrak", secretValue("GetRaidRosterInfo") }
  GetNumGroupMembers = function() return #ROSTER end

  -- Ciblage en instance : GUID et nom du PNJ secrets → pas de fiche, pas d'erreur (l'erreur vue en jeu le 13/10)
  if RA.HideSheet then RA.HideSheet() end
  UnitGUID = function(u) if u == "target" or u:match("^boss") then return secretValue("UnitGUID") end end
  UnitName = function(u) if u == "target" then return secretValue("UnitName") end return keep.UnitName(u) end
  fire("PLAYER_TARGET_CHANGED")
  quiet("ciblage d'un PNJ secret")
  local sw = RA.sheetWindow and RA.sheetWindow()
  assert(not (sw and sw:IsShown()), "pas de fiche au ciblage d'un PNJ secret")
  assert(RA.SheetFor("target") == nil, "fiche introuvable sans GUID ni nom lisibles")
  -- Début et fin de combat : nom ou numéro secrets ignorés, rien de secret gardé dans la sauvegarde
  ForeverRosterDB.bossNames, ForeverRosterDB.bossNpcs = { [672] = "Ragnaros" }, {}
  fire("ENCOUNTER_START", 672, secretValue("ENCOUNTER_START name"), 9, 40)
  fire("ENCOUNTER_START", secretValue("encounterID"), "Ragnaros", 9, 40)
  assert(ForeverRosterDB.bossNames[672] == "Ragnaros" and next(ForeverRosterDB.bossNpcs) == nil, "rien de secret appris")
  R.boss = nil
  fire("ENCOUNTER_END", 672, "Ragnaros", 9, 40, secretValue("success"))
  assert(R.boss == nil, "fin de combat illisible ignorée")
  fire("ENCOUNTER_END", 672, secretValue("ENCOUNTER_END name"), 9, 40, 1)
  assert(R.boss and R.boss.name == "", "boss vaincu noté, nom secret laissé vide")
  quiet("début et fin de combat secrets")

  -- Membres : un nom secret est ignoré (raid, compo, relevé)
  local names = table.concat(RA.Members(), ",")
  assert(names == "Tournicoti,Gorrak", "membre au nom secret ignoré : " .. names)
  local roster = ns.Compo.Roster()
  assert(roster.tournicoti and roster.gorrak, "compo sans le membre secret")
  GetInstanceInfo = function() return secretValue("instance"), secretValue("kind") end
  tickers[1]()
  quiet("relevé avec des valeurs secrètes")

  -- Chat caché pendant un combat de boss : jets et chuchotements illisibles, signalés une fois au maître du butin
  RA.AddItem("|cffa335ee|Hitem:18814::::::::60:::::|h[Choker]|h|r")
  assert(RA.StartRoll(RA.items[1], "free"), "jets lancés")
  local mark = #printed
  fire("CHAT_MSG_SYSTEM", secretValue("CHAT_MSG_SYSTEM"))
  fire("CHAT_MSG_SYSTEM", secretValue("CHAT_MSG_SYSTEM"))
  fire("CHAT_MSG_WHISPER", secretValue("CHAT_MSG_WHISPER"), "Gorrak")
  local notes = 0
  for i = mark + 1, #printed do if printed[i]:find("le jeu cache le chat pendant un combat de boss", 1, true) then notes = notes + 1 end end
  assert(notes == 1, "chat caché signalé une fois (" .. notes .. ")")
  fire("CHAT_MSG_SYSTEM", "Gorrak obtient un 42 (1-100).")
  assert(RA.session.rolls.Gorrak and RA.session.rolls.Gorrak.roll == 42, "jet lisible compté après le combat")
  RA.session = nil
  table.remove(RA.items, 1)
  fire("CHAT_MSG_LOOT", secretValue("CHAT_MSG_LOOT"), "Gorrak", "", "", "Gorrak")
  fire("CHAT_MSG_ADDON", "FRoster", "VQ", "RAID", secretValue("sender"))
  fire("CHAT_MSG_ADDON", "FRoster", secretValue("text"), "RAID", "Gorrak")
  quiet("chat et messages d'addon secrets")

  -- Butin et infobulles : lien secret ignoré
  GetNumLootItems = function() return 1 end
  GetLootSlotLink = function() return secretValue("GetLootSlotLink") end
  assert(#RA.ReadLoot() == 0, "objet au lien secret ignoré")
  tip.lines = {}
  tooltipHook(tip, { id = secretValue("tooltip id") })
  quiet("butin et infobulle secrets")

  -- Remise en place
  issecretvalue, type, tostring = nil, keep.type, keep.tostring
  UnitGUID, UnitName, GetRaidRosterInfo, GetInstanceInfo = keep.UnitGUID, keep.UnitName, keep.GetRaidRosterInfo, keep.GetInstanceInfo
  GetNumLootItems, GetLootSlotLink, IsInRaid, IsInGroup, GetNumGroupMembers = keep.GetNumLootItems, keep.GetLootSlotLink, keep.IsInRaid, keep.IsInGroup, keep.GetNumGroupMembers
  ROSTER, R.boss, ForeverRosterDB.bossNames, ForeverRosterDB.bossNpcs = keep.roster, keep.boss, keep.bossNames, keep.bossNpcs
end

-- 8 quinquies. Relève de la guilde (1.6.0) : liste (20 membres, noms avec nom de famille ou royaume, notes d'officier
-- invisibles puis visibles, un champ secret), journal, banque (deux onglets lus, un non visible, un lien secret), XP et
-- montées de niveau ; rien demandé ni relu en combat ou pendant une rencontre ; /fr guilde dans les deux habillages,
-- « Copier le relevé ». 1.6.2 : GUID et nom complet dans l'en-tête FRC ; envoi du relevé (texte de la synchro, boîte
-- d'envoi de Roster Companion, accusé de l'appli), rien envoyé aux autres joueurs.
-- L'horloge est placée après celle du partage (section 8 ter) ; bilans de raid et inscriptions mis de côté (la connexion
-- à cette date les effacerait), tout est remis en place à la fin. La fiche de guilde reste dans la sauvegarde : la
-- section 9 la fait lire par Roster Companion.
do
  local Gd = ns.Guild
  local c = ns.charDB()
  local secrets = setmetatable({}, { __mode = "k" })
  local function secretValue(label)
    local u = newproxy(true)
    local mt = getmetatable(u)
    local function boom() error("attempt to index a secret string value (" .. label .. ")", 2) end
    mt.__index, mt.__newindex, mt.__concat, mt.__lt, mt.__le, mt.__len, mt.__call = boom, boom, boom, boom, boom, boom, boom
    secrets[u] = true
    return u
  end
  local keep = { time = time, type = type, tostring = tostring, UnitLevel = UnitLevel, InCombatLockdown = InCombatLockdown, skin = ForeverRosterDB.skin,
    raidLogs = ForeverRosterDB.raidLogs, signups = c.signups, UnitGUID = UnitGUID }
  ForeverRosterDB.raidLogs, c.signups = {}, {}
  local before, sentBefore, saidBefore = errors(), #sent, #said
  local function quiet(what) assert(errors() == before and failures == 0, what .. " : " .. tostring(printed[#printed])) end
  -- Comme le jeu : issecretvalue, type() d'une chaîne secrète = "string", tostring() la laisse secrète
  issecretvalue = function(v) return secrets[v] == true end
  type = function(v) if secrets[v] then return "string" end return keep.type(v) end
  tostring = function(v) if secrets[v] then return v end return keep.tostring(v) end
  local clock = 1795000000
  time = function() return clock end

  -- Guilde simulée : « Les Veilleurs », Horde ; le joueur y est « Tournicoti Tournicoton » (nom de famille de Forever)
  local S = { combat = false, officer = false, rosterAsks = 0, eventAsks = 0, tabAsks = {}, logAsks = {}, level = 41, xp = 1234, money = 1234567 }
  InCombatLockdown = function() return S.combat end
  IsInGuild = function() return true end
  GetGuildInfo = function(unit) if unit == "player" then return "Les Veilleurs", "Officier", 1 end end
  local RANKS = { [0] = "Guild Master", "Officier", "Veteran", "Member", "Initiate" }
  local NAMES = { "Tournicoti Tournicoton", "Greta Coulé", "Alaric", "Brunehilde", "Cassian", "Dorn", "Elowen", "Fenric", "Gorrak", "Hestia-ForeverEU",
    "Ilyra", "Jorund", "Kaeldra", "Lysandre", "Mirwen", "Nyx", "Orvane", "Perrin", "Quill", "Rhea" }
  local CLASSES = { "DRUID", "DRUID", "WARRIOR", "PALADIN", "MAGE", "PRIEST", "HUNTER", "ROGUE", "WARLOCK", "SHAMAN" }
  local MEMBERS = {}
  for i, name in ipairs(NAMES) do
    local r = math.min(i - 1, 4)
    -- name, rankName, rankIndex, level, classDisplayName, zone, publicNote, officerNote, isOnline, status, class, …, guid
    MEMBERS[i] = { name, RANKS[r], r, 10 + i * 2, "Classe", "Zone", "note " .. i, "officer " .. i, i <= 5, 0, CLASSES[(i - 1) % #CLASSES + 1],
      0, 0, false, false, 0, string.format("Player-4321-%08X", i) }
  end
  MEMBERS[7][7] = secretValue("note publique") -- Elowen : note publique secrète
  GetNumGuildMembers = function() return #MEMBERS, 0, 5 end
  GetGuildRosterInfo = function(i) local m = MEMBERS[i] if m then return unpack(m, 1, 17) end end
  GetGuildRosterLastOnline = function(i) if i > 5 then return 0, 0, i, 3 end end
  C_GuildInfo = { GuildRoster = function() S.rosterAsks = S.rosterAsks + 1 fire("GUILD_ROSTER_UPDATE", true) end, CanViewOfficerNote = function() return S.officer end }
  local EVENTS = { { "join", "Rhea", nil, nil, 0, 0, 2, 5 }, { "promote", "Tournicoti Tournicoton", "Greta Coulé", 1, 0, 0, 0, 3 },
    { "invite", "Greta Coulé", "Rhea", nil, 0, 0, 2, 6 }, { "quit", "Zed", nil, nil, 0, 1, 0, 0 } }
  QueryGuildEventLog = function() S.eventAsks = S.eventAsks + 1 fire("GUILD_EVENT_LOG_UPDATE") end
  GetNumGuildEvents = function() return #EVENTS end
  GetGuildEventInfo = function(i) local e = EVENTS[i] if e then return unpack(e, 1, 8) end end
  -- Banque : « Consumables » et « Mats » visibles, « Officers » non (rang) ; un lien secret dans « Mats »
  local function link(id) return "|cffffffff|Hitem:" .. id .. "::::::::60:::::|h[Objet " .. id .. "]|h|r" end
  local TABS = { { "Consumables", true }, { "Mats", true }, { "Officers", false } }
  local BANK = { { [1] = { 13457, 5 }, [2] = { 13510, 1 }, [98] = { 19019, 1 } }, { [1] = "secret", [5] = { 7078, 20 } }, { [1] = { 18814, 1 } } }
  local TLOG = { { { "deposit", "Rhea", link(13457), 5, nil, nil, 0, 0, 0, 2 }, { "withdraw", "Greta Coulé", link(13510), 1, nil, nil, 0, 0, 1, 0 } },
    { { "move", "Greta Coulé", link(7078), 20, 1, 2, 0, 0, 0, 4 } } }
  GetNumGuildBankTabs = function() return #TABS end
  GetGuildBankTabInfo = function(tab) local t = TABS[tab] if t then return t[1], 134400, t[2], t[2], 0, 0, false end end
  QueryGuildBankTab = function(tab) S.tabAsks[#S.tabAsks + 1] = tab fire("GUILDBANKBAGSLOTS_CHANGED") end
  GetGuildBankItemLink = function(tab, slot)
    local x = BANK[tab] and BANK[tab][slot]
    if x == "secret" then return secretValue("GetGuildBankItemLink") end
    return x and link(x[1])
  end
  GetGuildBankItemInfo = function(tab, slot) local x = BANK[tab] and BANK[tab][slot] if type(x) == "table" then return 133000, x[2], false, false, 1 end end
  GetGuildBankMoney = function() return S.money end
  QueryGuildBankLog = function(tab) S.logAsks[#S.logAsks + 1] = tab fire("GUILDBANKLOG_UPDATE") end
  GetNumGuildBankTransactions = function(tab) return TLOG[tab] and #TLOG[tab] or 0 end
  GetGuildBankTransaction = function(tab, i) local x = TLOG[tab] and TLOG[tab][i] if x then return unpack(x, 1, 10) end end
  GetNumGuildBankMoneyTransactions = function() return 1 end
  GetGuildBankMoneyTransaction = function(i) if i == 1 then return "deposit", "Tournicoti Tournicoton", 500000, 0, 0, 0, 1 end end
  Enum.PlayerInteractionType = { GuildBanker = 10 }
  UnitLevel = function() return S.level end
  UnitXP = function() return S.xp end
  UnitXPMax = function() return 8000 end
  local KEY = "Les Veilleurs-Forever EU-Horde"
  local function guild() return ForeverRosterDB.guilds and ForeverRosterDB.guilds[KEY] end
  local function member(name) for _, m in ipairs(guild().roster.members) do if m.name == name then return m end end end

  -- Connexion en combat, puis pendant une rencontre : rien n'est demandé ni relu ; à la fin de la rencontre, tout part
  S.combat = true
  fire("PLAYER_LOGIN")
  fire("GUILD_ROSTER_UPDATE", true)
  fire("GUILD_EVENT_LOG_UPDATE")
  fire("PLAYER_XP_UPDATE", "player")
  assert(S.rosterAsks == 0 and S.eventAsks == 0 and not guild() and (c.xp == nil or c.xp.level ~= 41), "en combat : rien demandé ni relu")
  fire("ENCOUNTER_START", 672, "Ragnaros", 9, 40)
  S.combat = false
  fire("PLAYER_REGEN_ENABLED")
  assert(S.rosterAsks == 0 and S.eventAsks == 0 and not guild(), "pendant une rencontre (hors combat) : rien non plus")
  fire("ENCOUNTER_END", 672, "Ragnaros", 9, 40, 1)
  quiet("relève remise à la fin de la rencontre")
  local g = guild()
  assert(S.rosterAsks == 1 and S.eventAsks == 1 and g and c.guild == KEY, "fin de la rencontre : liste et journal demandés une fois")
  local r = g.roster
  assert(g.name == "Les Veilleurs" and g.faction == "Horde" and g.realm == "Forever EU" and r.total == 20 and #r.members == 20 and r.by == "Tournicoti"
    and r.rank == "Officier" and r.rankIndex == 1, "liste de guilde relevée")
  assert(member("Tournicoti Tournicoton").key == "tournicoti" and member("Greta Coulé").key == "greta" and member("Hestia-ForeverEU").key == "hestia",
    "nom brut gardé, clé prénom en minuscules")
  assert(not r.officer and member("Greta Coulé").onote == nil and member("Alaric").onote == nil, "notes d'officier non visibles : pas gardées")
  local elowen = member("Elowen")
  assert(elowen.note == "" and elowen.class == "HUNTER" and elowen.level == 24 and elowen.rank == "Initiate" and elowen.rankIndex == 4
    and elowen.hours == 7 * 24 + 3 and not elowen.online, "champ secret laissé vide, le reste lu")
  assert(member("Greta Coulé").online and member("Greta Coulé").hours == 0 and member("Alaric").guid == "Player-4321-00000003", "en ligne, guid")
  assert(#g.events.list == 4 and g.events.list[1].type == "promote" and g.events.list[1].p2 == "Greta Coulé" and g.events.list[1].hours == 3
    and g.events.list[4].type == "quit", "journal : les plus récents d'abord")
  assert(c.xp and c.xp.level == 41 and c.xp.xp == 1234 and c.xp.max == 8000 and c.xp.at == clock, "XP relue à la fin du combat")

  -- Pas plus d'une demande toutes les 10 min ; ensuite les notes d'officier deviennent visibles (promotion)
  clock = clock + 300
  Gd.Tick()
  fire("GUILD_ROSTER_UPDATE", true)
  assert(S.rosterAsks == 1 and S.eventAsks == 1 and g.roster.at == clock - 300, "moins de 10 min : ni demande ni relecture")
  clock = clock + 301
  S.officer = true
  Gd.Tick()
  r = g.roster
  assert(S.rosterAsks == 2 and S.eventAsks == 2 and r.at == clock and r.officer and member("Greta Coulé").onote == "officer 2", "10 min plus tard : relue, notes d'officier visibles")

  -- Banque : en combat, rien ; ouverte : onglets visibles demandés un par un, puis leurs journaux et celui de l'or
  S.combat = true
  fire("PLAYER_INTERACTION_MANAGER_FRAME_SHOW", 10)
  assert(#S.tabAsks == 0 and not g.bank, "banque ouverte en combat : rien relu")
  S.combat = false
  fire("PLAYER_REGEN_ENABLED")
  fire("GUILDBANKFRAME_OPENED") -- même ouverture annoncée deux fois : une seule relève
  local b = g.bank
  assert(table.concat(S.tabAsks, ",") == "1,2" and table.concat(S.logAsks, ",") == "1,2,9", "onglets visibles et journaux demandés une fois, pas l'onglet caché")
  assert(b and b.ntabs == 3 and b.tabs[1].read and b.tabs[2].read and not b.tabs[3].visible and not b.tabs[3].read and b.tabs[3].name == "Officers", "onglets lus, onglet non visible noté")
  assert(#b.items == 4 and b.money == 1234567 and b.by == "Tournicoti", "objets (lien secret ignoré) et or")
  for _, it in ipairs(b.items) do assert(it.tab ~= 3, "rien de l'onglet non visible") end
  assert(#b.log == 3 and #b.moneyLog == 1 and b.moneyLog[1].amount == 500000, "journaux de la banque")
  -- Dépôt, banque toujours ouverte : relu ; fermée : plus rien n'est relu
  BANK[1][3], S.money = { 13458, 2 }, 1300000
  fire("GUILDBANKBAGSLOTS_CHANGED")
  assert(#g.bank.items == 5 and g.bank.money == 1300000 and #S.tabAsks == 2, "dépôt relu sans nouvelle demande")
  fire("PLAYER_INTERACTION_MANAGER_FRAME_HIDE", 10)
  BANK[1][4], S.money = { 13459, 1 }, 1
  fire("GUILDBANKBAGSLOTS_CHANGED")
  fire("GUILDBANK_UPDATE_MONEY")
  assert(#g.bank.items == 5 and g.bank.money == 1300000, "banque fermée : rien relu")
  quiet("banque")

  -- XP : au plus une fois par minute, pas en combat ; montée de niveau : heure exacte, même en combat
  clock, S.xp = clock + 100, 1500
  fire("PLAYER_XP_UPDATE", "player")
  assert(c.xp.xp == 1500 and c.xp.at == clock, "XP relue (plus d'une minute depuis la dernière fois)")
  local t0 = clock
  clock, S.xp = t0 + 10, 2000
  fire("PLAYER_XP_UPDATE", "player")
  assert(c.xp.xp == 1500, "XP : pas deux fois dans la minute")
  clock = t0 + 61
  fire("PLAYER_XP_UPDATE", "player")
  assert(c.xp.xp == 2000, "XP relue après une minute")
  clock, S.combat, S.xp = clock + 61, true, 2500
  fire("PLAYER_XP_UPDATE", "player")
  assert(c.xp.xp == 2000, "XP : pas en combat")
  S.combat = false
  fire("PLAYER_REGEN_ENABLED")
  assert(c.xp.xp == 2500, "XP relue à la fin du combat")
  clock, S.level, S.xp = clock + 100, 42, 100
  fire("PLAYER_LEVEL_UP", 42, 10, 10, 0)
  assert(c.levels[42] == clock and c.xp.level == 42 and c.xp.xp == 100, "niveau 42 : heure exacte, XP relue")
  local up43 = clock + 3600
  clock, S.combat, S.level, S.xp = up43, true, 43, 50
  fire("PLAYER_LEVEL_UP", 43, 10, 10, 0)
  assert(c.levels[43] == up43 and c.xp.level == 42, "niveau 43 en combat : heure notée, XP remise")
  clock, S.combat = clock + 20, false
  fire("PLAYER_REGEN_ENABLED")
  assert(c.xp.level == 43 and c.xp.xp == 50 and c.levels[42] and c.levels[43] == up43, "XP du niveau 43 après le combat")
  quiet("XP et niveaux")

  -- Relevé FRL v1 : en-tête, membres, journal, banque, XP ; forme stable insensible au temps qui passe
  local text = Gd.Text(KEY)
  assert(text:match("^FRL;1;Les Veilleurs;Horde;%d+;Tournicoti;1;Officier;20;Forever EU;" .. ns.version:gsub("%.", "%%.") .. "\n"), "en-tête FRL")
  assert(text:find("\nM;Elowen;HUNTER;24;Initiate;4;0;171;;officer 7;Player%-4321%-00000007\n") and text:find("\nM;Tournicoti Tournicoton;DRUID;12;Guild Master;0;1;0;note 1;officer 1;", 1, true),
    "membres dans le relevé")
  assert(text:find("\nJ;%d+;Tournicoti\nE;promote;Tournicoti Tournicoton;Greta Coulé;1;3\n") and text:find("\nT;3;Officers;0;0\n", 1, true) and not text:find("\nI;3;", 1, true)
    and text:find("\nI;1;98;19019;1\n", 1, true) and text:find("\nO;deposit;Tournicoti Tournicoton;500000;1\n", 1, true), "journal et banque dans le relevé")
  assert(text:find("\nP;Tournicoti;43;50;8000;%d+;\nU;Tournicoti;42;%d+;\nU;Tournicoti;43;" .. up43 .. ";\nEND;"), "XP et niveaux dans le relevé (GUID pas encore connu)")
  local count = 0
  for _ in text:gmatch("\n") do count = count + 1 end
  assert(text:match("\nEND;(%d+);%x+$") == tostring(count - 1) and not text:find("|", 1, true), "END compte les lignes et porte le sceau, aucun « | »")
  local stable = Gd.Text(KEY, true)
  clock = clock + 120
  assert(Gd.ReadRoster() and Gd.Text(KEY) ~= text and Gd.Text(KEY, true) == stable, "relue sans changement : même forme stable")
  -- 1.6.5 : seul ce que le jeu a donné pendant cette session part au site. Niveaux du perso connecté jusqu'à celui du jeu ;
  -- les autres persos du compte envoient les leurs à leur déconnexion ; une fiche de guilde chargée de la sauvegarde
  -- (retouchée entre deux sessions) mais pas relue : ni liste, ni journal, ni banque
  local keepB = ForeverRosterDB.chars["Brindille-Forever EU"]
  c.levels[60] = clock
  ForeverRosterDB.chars["Brindille-Forever EU"] = { recipes = {}, guild = KEY, xp = { level = 60, xp = 0, max = 0, at = clock }, levels = { [60] = clock } }
  local withAlt = Gd.Text(KEY)
  assert(withAlt:find("\nU;Tournicoti;43;", 1, true) and not withAlt:find("\nU;Tournicoti;60;", 1, true) and not withAlt:find("Brindille", 1, true),
    "niveau au-dessus de celui du jeu, autre perso du compte : pas envoyés")
  c.levels[60], ForeverRosterDB.chars["Brindille-Forever EU"] = nil, keepB
  local real, copy = ForeverRosterDB.guilds[KEY], {}
  for k, v in pairs(real) do copy[k] = v end
  ForeverRosterDB.guilds[KEY] = copy
  local stale = Gd.Text(KEY)
  assert(not stale:find("\n[MJEBTIXO];") and stale:find("\nP;Tournicoti;43;", 1, true) and stale:match("\nEND;%d+;%x+$"),
    "fiche de guilde pas relue pendant cette session : ni liste, ni journal, ni banque")
  ForeverRosterDB.guilds[KEY] = real
  assert(Gd.Text(KEY, true) == stable, "fiche relue remise : même relevé")

  -- /fr guilde (habillage Forever puis celui du site) et « Copier le relevé »
  run("guilde")
  local w = Gd.Windows()
  assert(w and w:IsShown() and not w.skin, "/fr guilde : fenêtre ouverte (habillage Forever)")
  local function shownText(pattern) for t in pairs(TEXTS) do if keep.type(t) == "string" and t:find(pattern, 1, true) then return t end end end
  assert(shownText("Membres : 20 lus sur 20") and shownText("Notes d'officier : visibles") and shownText("(clé : tournicoti)")
    and shownText("Onglets : 2 lus, 1 non visibles (rang), 0 pas encore lus") and shownText("Niveaux notés : 2 (dernier : 43"), "diagnostic affiché")
  assert(shownText("Pas encore envoyé : il part avec ta prochaine synchro.") and shownText("Rien ne part aux autres joueurs."), "envoi au site : pas encore envoyé")
  local copyButton = TEXTS["Copier le relevé"]
  assert(copyButton and copyButton:IsShown(), "bouton « Copier le relevé »")
  rawget(copyButton, "scripts").OnClick(copyButton)
  local _, cw = Gd.Windows()
  assert(cw and cw:IsShown() and cw.box:GetText() == Gd.Text(KEY), "relevé dans une boîte à copier")
  cw.box:SetText("frappe")
  rawget(cw.box, "scripts").OnTextChanged(cw.box, true)
  assert(cw.box:GetText() == Gd.Text(KEY), "la frappe ne casse pas le relevé")
  -- Ctrl+C dans la boîte : relevé marqué envoyé (comme dans l'onglet Synchro), la fenêtre le dit ; une autre touche : rien
  assert(#Gd.Pending() == 1 and Gd.Pending()[1].key == KEY, "relevé à envoyer")
  rawget(cw.box, "scripts").OnKeyDown(cw.box, "C")
  assert(#Gd.Pending() == 1, "C sans Ctrl : rien")
  keep.IsControlKeyDown, IsControlKeyDown = IsControlKeyDown, function() return true end
  rawget(cw.box, "scripts").OnKeyDown(cw.box, "C")
  assert(#Gd.Pending() == 0 and guild().sentAt == clock and shownText("rien de nouveau depuis."), "Ctrl+C dans la boîte : relevé envoyé")
  ForeverRosterDB.skin = "site"
  run("guild")
  local w2 = Gd.Windows()
  assert(w2 ~= w and w2.skin and w2:IsShown() and not w:IsShown(), "/fr guild : habillage du site")
  copyButton = TEXTS["Copier le relevé"]
  rawget(copyButton, "scripts").OnClick(copyButton)
  local _, cw2 = Gd.Windows()
  assert(cw2 ~= cw and cw2.skin and cw2:IsShown() and cw2.box:GetText() == Gd.Text(KEY), "boîte à copier, habillage du site")
  ForeverRosterDB.skin = keep.skin
  run("aide")
  assert(printed[#printed - 1]:find("/fr guilde", 1, true), "ligne dans l'aide de /fr") -- l'aide finit par /fr partage (1.6.3)
  quiet("/fr guilde")

  -- En-tête FRC (1.6.2) : GUID du perso et nom complet. GUID secret : champs vides, sans erreur. GUID hors de la liste de
  -- guilde : le nom complet que le jeu donne, seulement s'il a le nom de famille. GUID dans la liste : celui de la liste.
  -- Le perso repart une fois quand son GUID est connu (le site rapproche les persos d'un compte par GUID).
  local E = ns.Export
  local function header() return (E.Build(true):match("^([^\n]*)\n")) end
  UnitGUID = function(u) if u == "player" then return secretValue("UnitGUID") end end
  assert(header():match("^FRC;2;Tournicoti;Forever EU;DRUID;Tauren;43;Horde;%d+;[^;]*;;$") and c.snapshot.header.guid == nil, "GUID secret : champs vides")
  E.MarkSent(select(2, E.Build({ all = true })))
  assert(E.IsSent(c) and #Gd.Pending() == 0, "départ : perso et relevé envoyés")
  UnitGUID = function(u) if u == "player" then return "Player-4321-000000FF" end end
  local gameName = "Tournicoti-ForeverEU"
  UnitFullName = function(u) if u == "player" then return "Tournicoti", "ForeverEU" end end
  GetUnitName = function(u) if u == "player" then return gameName end end
  assert(header():match(";Player%-4321%-000000FF;$"), "prénom seul, ou avec le royaume : pas de nom complet")
  assert(not E.IsSent(c), "GUID connu : le perso repart")
  gameName = "Tournicoti Ventfeuille"
  assert(header():match(";Player%-4321%-000000FF;Tournicoti Ventfeuille$"), "nom complet donné par le jeu")
  UnitGUID = function(u) if u == "player" then return "Player-4321-00000001" end end
  assert(header():match(";Player%-4321%-00000001;Tournicoti Tournicoton$"), "nom complet de la liste de guilde pour ce GUID")
  quiet("en-tête FRC")

  -- Envoi du relevé (1.6.2) : la forme stable a changé (GUID dans les lignes P et U) ; il suit le perso dans le texte de
  -- l'onglet Synchro, Ctrl+C le marque envoyé, il ne repart que s'il change
  assert(#Gd.Pending() == 1 and Gd.Text(KEY):find("\nP;Tournicoti;43;50;8000;%d+;Player%-4321%-00000001\nU;Tournicoti;42;%d+;Player%-4321%-00000001\n"),
    "GUID du perso dans les lignes P et U : relevé à renvoyer")
  run("synchro")
  local sp = ns.UI.pages.synchro
  local value = sp.text:GetText()
  assert(value:match("^FRC;2;Tournicoti;[^\n]*;Player%-4321%-00000001;Tournicoti Tournicoton\n") and value:find("\nEND;%d+;%x+\nFRL;1;Les Veilleurs;Horde;")
    and value:match("\nEND;%d+;%x+$") and sp.status:GetText():find("relevé de la guilde Les Veilleurs", 1, true), "onglet Synchro : le relevé après le perso")
  rawget(sp.text, "scripts").OnKeyDown(sp.text, "C")
  assert(#Gd.Pending() == 0 and E.IsSent(c) and guild().sentSig == ns.Format.Hash(Gd.Text(KEY, true)), "Ctrl+C : perso et relevé envoyés")
  clock = clock + 120
  Gd.ReadRoster()
  assert(not E.Build({}):find("FRL;", 1, true), "relu sans changement : le relevé ne repart pas")
  -- Synchro rapide : un membre a monté de niveau, le relevé repart seul
  MEMBERS[4][4] = MEMBERS[4][4] + 1
  clock = clock + 120
  Gd.ReadRoster()
  if ns.UI.quick and ns.UI.quick:IsShown() then ns.UI.quick:Hide() end
  ForeverRoster_Sync()
  local q = ns.UI.quick
  assert(q:IsShown() and q.box:GetText():match("^FRL;1;Les Veilleurs;") and q.box:GetText():find("\nM;Brunehilde;PALADIN;19;", 1, true)
    and q.status:GetText():find("relevé de la guilde Les Veilleurs", 1, true), "synchro rapide : le relevé changé, seul")
  rawget(q.box, "scripts").OnKeyDown(q.box, "C")
  assert(#Gd.Pending() == 0 and not q:IsShown(), "synchro rapide : Ctrl+C = relevé envoyé")

  -- Boîte d'envoi de Roster Companion : rien tant que le relevé est envoyé ; un bloc « frl » quand il change, gardé tel quel
  -- (même texte) tant que sa forme stable ne change pas, remplacé sinon ; l'accusé de l'appli le marque envoyé
  local function frlBlock()
    local found, n = nil, 0
    for _, blk in ipairs(ForeverRosterDB.outbox.blocks) do if blk.kind == "frl" then found, n = blk, n + 1 end end
    assert(n <= 1, "un bloc par guilde")
    return found
  end
  fire("PLAYER_LOGOUT")
  -- La connexion envoie la demande SHW à la guilde (1.6.3) ; le relevé, lui, ne part jamais aux autres joueurs
  local sentOther = 0
  for i = sentBefore + 1, #sent do if not sent[i].msg:find("^SHW;FRG$") then sentOther = sentOther + 1 end end
  assert(sentOther == 0 and #said == saidBefore, "rien envoyé aux autres joueurs ni au chat (hors la demande SHW de la connexion)")
  assert(not frlBlock(), "relevé déjà envoyé : rien dans la boîte d'envoi")
  MEMBERS[3][4] = MEMBERS[3][4] + 1
  clock = clock + 120
  Gd.ReadRoster()
  fire("PLAYER_LOGOUT")
  local b1 = frlBlock()
  assert(b1 and b1.key == "frl:" .. KEY and b1.sig == ns.Format.Hash(Gd.Text(KEY, true)) and b1.text:match("^FRL;1;Les Veilleurs;Horde;" .. clock .. ";")
    and b1.text:find("\nM;Alaric;WARRIOR;17;", 1, true), "boîte d'envoi : un bloc « frl » après une relève")
  clock = clock + 300
  Gd.ReadRoster()
  fire("PLAYER_LOGOUT")
  local b2 = frlBlock()
  assert(b2 and b2.text == b1.text and b2.sig == b1.sig and Gd.Text(KEY) ~= b1.text, "rien de changé : bloc gardé tel quel")
  MEMBERS[3][4] = MEMBERS[3][4] + 1
  clock = clock + 300
  Gd.ReadRoster()
  fire("PLAYER_LOGOUT")
  local b3 = frlBlock()
  assert(b3 and b3.sig ~= b1.sig and b3.text:find("\nM;Alaric;WARRIOR;18;", 1, true) and b3.text:match("^FRL;1;Les Veilleurs;Horde;" .. clock .. ";"), "relevé changé : bloc remplacé")
  local st = ForeverRosterDB.companion
  local companionBefore = { seen = st.seen, app = st.app, report = st.report }
  ForeverRosterData = { v = 1, at = clock, app = "0.3.1", acks = { [b3.key] = b3.sig }, report = { at = clock, items = { "relevé de la guilde « Les Veilleurs »" } } }
  ns.Companion.Apply()
  assert(#Gd.Pending() == 0 and guild().ackSig == b3.sig and guild().sentAt == clock, "accusé de l'appli : relevé marqué envoyé")
  assert(ns.Companion.StatusText():find("relevé de la guilde « Les Veilleurs »", 1, true), "compte rendu de l'appli : relevé nommé")
  fire("PLAYER_LOGOUT")
  assert(not frlBlock(), "accusé reçu : plus rien dans la boîte d'envoi")
  -- Ctrl+C plus récent, puis le même accusé redonné à la connexion suivante : l'empreinte la plus récente reste
  MEMBERS[3][4] = MEMBERS[3][4] + 1
  Gd.ReadRoster()
  E.MarkSent(select(2, E.Build({})))
  local newer = guild().sentSig
  ns.Companion.Apply()
  assert(newer ~= b3.sig and guild().sentSig == newer and #Gd.Pending() == 0, "accusé déjà vu : pas de retour en arrière")
  ForeverRosterData = nil
  st.seen, st.app, st.report = companionBefore.seen, companionBefore.app, companionBefore.report
  quiet("envoi du relevé")

  -- Remise en place (la fiche de guilde et l'XP restent dans la sauvegarde)
  UnitGUID, UnitFullName, GetUnitName, IsControlKeyDown = keep.UnitGUID, nil, nil, keep.IsControlKeyDown
  issecretvalue, type, tostring, time = nil, keep.type, keep.tostring, keep.time
  UnitLevel, InCombatLockdown, IsInGuild, GetGuildInfo, C_GuildInfo = keep.UnitLevel, keep.InCombatLockdown, nil, nil, nil
  GetNumGuildMembers, GetGuildRosterInfo, GetGuildRosterLastOnline, QueryGuildEventLog, GetNumGuildEvents, GetGuildEventInfo = nil, nil, nil, nil, nil, nil
  GetNumGuildBankTabs, GetGuildBankTabInfo, QueryGuildBankTab, GetGuildBankItemLink, GetGuildBankItemInfo, GetGuildBankMoney = nil, nil, nil, nil, nil, nil
  QueryGuildBankLog, GetNumGuildBankTransactions, GetGuildBankTransaction, GetNumGuildBankMoneyTransactions, GetGuildBankMoneyTransaction = nil, nil, nil, nil, nil
  UnitXP, UnitXPMax, Enum.PlayerInteractionType = nil, nil, nil
  ForeverRosterDB.raidLogs, c.signups = keep.raidLogs, keep.signups
end

-- 8 sexies. Sorties donjon (1.6.1) : bloc FRG avec des lignes X (sorties du jour, de demain, « dès que complet », passées),
-- onglet Sorties dans les deux habillages (états vides compris), bandeau chez le créateur (« Inviter les N », caché en
-- combat et pendant une rencontre, mis à jour quand le groupe change, invitations hors combat seulement, « @pseudo » à
-- inviter à la main) et chez un inscrit (« Chuchoter <créateur> » : saisie ouverte, rien d'envoyé), une fois par sortie.
-- Mes persos : Tournicoti (connecté) et Brindille (autre perso du compte). Guilde et groupe simulés ; tout est remis en
-- place à la fin.
local function sorties()
  local O = ns.Outings
  local keep = { time = time, UnitName = UnitName, InCombatLockdown = InCombatLockdown, IsInGroup = IsInGroup, GetNumGroupMembers = GetNumGroupMembers,
    GetNumSubgroupMembers = GetNumSubgroupMembers, groups = ForeverRosterDB.groups, raidLogs = ForeverRosterDB.raidLogs, skin = ForeverRosterDB.skin,
    lastLoad = ForeverRosterDB.lastLoad, tab = ForeverRosterDB.tab }
  ForeverRosterDB.groups, ForeverRosterDB.raidLogs, ForeverRosterDB.outingsSeen = {}, {}, nil
  ForeverRosterDB.chars["Brindille-Forever EU"] = ForeverRosterDB.chars["Brindille-Forever EU"] or { recipes = {} }
  local before, sentBefore, saidBefore = errors(), #sent, #said
  local function quiet(what) assert(errors() == before and failures == 0, what .. " : " .. tostring(printed[#printed])) end
  local function shownText(...)
    local wanted = { ... }
    for t, f in pairs(TEXTS) do
      if type(t) == "string" and rawget(f, "text") == t then
        local all = true
        for _, w in ipairs(wanted) do if not t:find(w, 1, true) then all = false break end end
        if all then return t end
      end
    end
  end
  local function lastPrinted(text) for i = #printed, 1, -1 do if printed[i]:find(text, 1, true) then return printed[i] end end end

  -- Jeudi 16/10, 20:30 (heure locale) ; groupe généré une heure plus tôt
  local base = os.time({ year = 2026, month = 10, day = 16, hour = 20, min = 30 })
  local clock = base
  time = function() return clock end
  -- Guilde : Bramm et Kaelys en ligne, Zorg hors ligne ; Tiblou n'est pas de la guilde (inconnu)
  local S = { combat = false, party = nil, rosterAsks = 0 }
  C_GuildInfo = { GuildRoster = function() S.rosterAsks = S.rosterAsks + 1 end }
  local GUILD = { { "Bramm", "WARRIOR", true }, { "Kaelys-ForeverEU", "PRIEST", true }, { "Zorg Lebrun", "ROGUE", false }, { "Pikou", "MAGE", true } }
  IsInGuild = function() return true end
  GetNumGuildMembers = function() return #GUILD, 3, 3 end
  GetGuildRosterInfo = function(i) local m = GUILD[i] if m then return m[1], "Membre", 3, 30, "Classe", "Zone", "", "", m[3], 0, m[2] end end
  InCombatLockdown = function() return S.combat end
  UnitName = function(unit) if unit == "party1" then return S.party end return "Tournicoti" end
  UnitIsConnected = function() return true end
  IsInGroup = function() return S.party ~= nil end
  GetNumSubgroupMembers = function() return S.party and 1 or 0 end
  GetNumGroupMembers = function() return S.party and 2 or 0 end
  local invited, tells = {}, {}
  C_PartyInfo = { InviteUnit = function(name) invited[#invited + 1] = name end }
  ChatFrame_SendTell = function(name) tells[#tells + 1] = name end

  local ID = { gnome = "0f6c1d2e-0000-4000-8000-000000000001", elite = "0f6c1d2e-0000-4000-8000-000000000002", mara = "s-mara", brd = "s-brd", old = "s-old", later = "s-later" }
  local function frg(eliteDps)
    return table.concat({
      "FRG;1;g-sorties;" .. (base - 3600) .. ";Les Veilleurs",
      "R;r-mc;" .. (base + 7200) .. ";Molten Core;;;journal",
      "X;" .. ID.gnome .. ";" .. (base + 1800) .. ";gnomeregan;Gnomeregan;29;38;Tournicoti;1/1/3;Bramm;Kaelys;Tournicoti,Zorg,@mirka;DPS:@vex;Toutes les quêtes : prenez-les avant d'entrer.",
      "X;" .. ID.elite .. ";0;other;Élite de la Vallée;;;Torvin;1/1/3;Brindille;Torvin;" .. eliteDps .. ";;",
      "X;" .. ID.mara .. ";" .. (base + 3600) .. ";maraudon;Maraudon;46;55;Pikou;1/1/3;Pikou;;Tournicoti,Tiblou;;",
      "X;" .. ID.brd .. ";" .. (base + 86400 - 1800) .. ";brd;Blackrock Depths;52;60;Pikou;1/1/3;Pikou;Kaelys;Aldo,Bea,Cid;Heal:Brindille;",
      "X;" .. ID.old .. ";" .. (base - 3 * 3600) .. ";wc;Wailing Caverns;17;24;Tournicoti;1/1/3;Tournicoti;;;;",
      "X;s-rfc;" .. (base + 12000) .. ";rfc;Ragefire Chasm;13;18;Torvin;1/1/3;Torvin;;;;",
      "X;" .. ID.later .. ";" .. (base + 2 * 86400) .. ";sm;Scarlet Monastery;30;40;Tournicoti;1/1/3;Tournicoti;;;;",
      "M;Tournicoti,Pikou,Torvin",
      "END;1",
    }, "\n")
  end
  assert(ns.UI.LoadFromSite(frg("Aldo,Bea")), "bloc FRG avec des sorties chargé")
  local list = O.List()
  local order = {}
  for _, e in ipairs(list) do order[#order + 1] = e.day .. ":" .. e.o.title end
  assert(table.concat(order, ",") == "0:Élite de la Vallée,0:Gnomeregan,0:Maraudon,0:Ragefire Chasm,1:Blackrock Depths", "sorties du jour et de demain, dans l'ordre : " .. table.concat(order, ","))
  -- Une sortie commencée juste avant minuit reste du jour après minuit, jusqu'à 2 h après son heure
  local function has(now, title) for _, e in ipairs(O.List(now)) do if e.o.title == title then return e.day end end end
  assert(has(base + 12000 + 3600, "Ragefire Chasm") == 0 and has(base + 12000 + 2 * 3600 + 60, "Ragefire Chasm") == nil, "sortie de 23:50 encore là à 00:50, plus à 01:51")
  assert(has(base + 86400, "Blackrock Depths") == 0 and has(base + 2 * 86400 + 3600, "Élite de la Vallée") == nil, "le lendemain : demain devient aujourd'hui ; « dès que complet » finie")
  local mine = ns.Group.MyChars()
  local me = O.Me(list[2].o, mine)
  assert(me.creator and me.role == "DPS" and O.Me(list[1].o, mine).char == "Brindille" and O.Me(list[5].o, mine).wait == 1, "mes persos reconnus par leur prénom")
  assert(O.Check() == false and not (O.Banner() and O.Banner():IsShown()), "20:30 : pas encore de bandeau")

  -- Onglet Sorties (habillage Forever, celui de la fenêtre construite plus haut)
  ns.UI.Show("sorties")
  assert(ForeverRosterDB.tab == "sorties" and ns.UI.pages.sorties:IsShown(), "onglet Sorties ouvert")
  assert(shownText("Aujourd'hui") and shownText("Demain"), "aujourd'hui et demain")
  assert(shownText("Gnomeregan", "29-38", "21:00", "5/5", "complet", "Bramm", "Kaelys", "@mirka", "En attente : @vex (DPS)", "« Toutes les quêtes", "Créée par Tournicoti", "ta sortie"),
    "sortie du créateur : places, inscrits, attente, note")
  assert(shownText("Maraudon", "21:30", "3/5", "libre", "Créée par Pikou", "tu viens en DPS"), "sortie d'un inscrit")
  assert(shownText("Élite de la Vallée", "dès que complet", "4/5", "tu viens en Tank avec Brindille"), "sortie « dès que complet », autre perso du compte")
  assert(shownText("Blackrock Depths", "tu es en attente (n° 1)"), "en attente demain")
  assert(not shownText("Wailing Caverns") and not shownText("Scarlet Monastery"), "sorties passées ou trop loin : pas affichées")
  assert(TEXTS["Inviter les 2"] and TEXTS["Inviter les 2"]:IsShown() and TEXTS["Chuchoter Pikou"] and TEXTS["Chuchoter Pikou"]:IsShown(), "boutons de l'onglet")
  quiet("onglet Sorties")

  -- 20:46 : bandeau du créateur (Gnomeregan, 21:00) : Bramm et Kaelys en ligne, Zorg hors ligne, @mirka à la main
  clock = base + 16 * 60
  assert(O.Check() == true, "15 min avant : bandeau")
  local b = O.Banner()
  assert(b and b:IsShown() and b.kind == "creator" and b.id == ID.gnome and not b.skin, "bandeau du créateur (habillage Forever)")
  assert(b.head:GetText():find("Gnomeregan", 1, true) and b.head:GetText():find("à 21:00", 1, true) and b.head:GetText():find("complet", 1, true), "Gnomeregan à 21:00, complet")
  local info = b.info:GetText()
  assert(info:find("2 en ligne sur 3", 1, true) and info:find("aucun déjà dans ton groupe", 1, true) and info:find("@mirka", 1, true), "en ligne, déjà là, à inviter à la main : " .. info)
  assert(b.go:GetText() == "Inviter les 2" and b.go:IsShown() and b.later:GetText() == "Plus tard", "Inviter les 2 · Plus tard")
  local names = {}
  for _, s in ipairs(b.slots) do if s.text:IsShown() then names[#names + 1] = s.text:GetText() end end
  local dots = 0
  for _, s in ipairs(b.slots) do if s.dot:IsShown() then dots = dots + 1 end end
  assert(#names == 4 and table.concat(names, ","):find("Bramm", 1, true) and table.concat(names, ","):find("Zorg", 1, true) and table.concat(names, ","):find("@mirka", 1, true)
    and dots == 3, "ligne des inscrits : losange pour les persos, pas pour le pseudo Discord")
  assert(lastPrinted("Gnomeregan à 21:00 : 2 en ligne sur 3."), "ligne dans le chat (pour moi seul)")
  -- Liste de guilde redemandée au jeu une fois ; Zorg se connecte : bandeau à jour, à la même place
  assert(S.rosterAsks == 1, "liste de guilde redemandée à l'ouverture du bandeau")
  GUILD[3][3] = true
  fire("GUILD_ROSTER_UPDATE", true)
  assert(b:IsShown() and b.info:GetText():find("3 en ligne sur 3", 1, true) and b.go:GetText() == "Inviter les 3" and S.rosterAsks == 1, "Zorg en ligne : bandeau à jour")
  GUILD[3][3] = false
  fire("GUILD_ROSTER_UPDATE", true)
  assert(b.go:GetText() == "Inviter les 2", "Zorg reparti")
  -- Combat : bandeau caché, aucune invitation ; il revient après
  S.combat = true
  fire("PLAYER_REGEN_DISABLED")
  assert(not b:IsShown() and not (ForeverRosterDB.outingsSeen or {})[ID.gnome], "combat : bandeau caché, pas oublié")
  assert(O.Check() == false and not b:IsShown(), "pas de bandeau en combat")
  assert(O.Invite(ID.gnome) == 0 and #invited == 0 and lastPrinted("impossible en combat."), "pas d'invitation en combat")
  S.combat = false
  fire("PLAYER_REGEN_ENABLED")
  assert(b:IsShown(), "fin du combat : bandeau revenu")
  -- Rencontre de boss (hors combat) : pareil
  fire("ENCOUNTER_START", 1, "Mekgineer Thermaplugg", 1, 5)
  assert(not b:IsShown(), "rencontre : bandeau caché")
  fire("PLAYER_REGEN_ENABLED")
  assert(not b:IsShown() and O.Invite(ID.gnome) == 0 and #invited == 0, "rencontre en cours : ni bandeau ni invitation")
  fire("ENCOUNTER_END", 1, "Mekgineer Thermaplugg", 1, 5, 1)
  assert(b:IsShown(), "fin de la rencontre : bandeau revenu")
  -- Kaelys rejoint mon groupe : bandeau mis à jour
  S.party = "Kaelys"
  fire("GROUP_ROSTER_UPDATE")
  assert(b:IsShown() and b.info:GetText():find("1 déjà dans ton groupe", 1, true) and b.go:GetText() == "Inviter Bramm", "groupe changé : bandeau à jour")
  -- Pas chef du groupe : rien d'envoyé, le bandeau reste (le chat dit pourquoi)
  local leader = UnitIsGroupLeader
  UnitIsGroupLeader = function() return false end
  rawget(b.go, "scripts").OnClick(b.go)
  assert(#invited == 0 and b:IsShown() and lastPrinted("seul le chef du groupe ou un assistant peut inviter."), "pas chef du groupe : bandeau gardé")
  UnitIsGroupLeader = leader
  -- « Inviter Bramm » : une invitation (Kaelys déjà là, Zorg hors ligne, @mirka à la main), bandeau fermé pour de bon
  rawget(b.go, "scripts").OnClick(b.go)
  assert(table.concat(invited, ",") == "Bramm", "invitations : " .. table.concat(invited, ","))
  assert(lastPrinted("1 invitation(s) envoyée(s).") and lastPrinted("à inviter à la main (inscrits Discord) : @mirka"), "invitations dites dans le chat")
  assert(not b:IsShown() and ForeverRosterDB.outingsSeen[ID.gnome], "bandeau fermé, une fois par sortie")
  clock = clock + 60
  assert(O.Check() == false and not b:IsShown(), "pas deux fois")
  quiet("bandeau du créateur")

  -- 21:16 : bandeau d'un inscrit (Maraudon, 21:30, créée par Pikou) : « Chuchoter Pikou » ouvre la saisie, n'envoie rien
  clock = base + 46 * 60
  assert(O.Check() == true and b:IsShown() and b.kind == "member" and b.id == ID.mara, "bandeau d'un inscrit")
  assert(b.head:GetText():find("Maraudon", 1, true) and b.head:GetText():find("3/5 inscrits", 1, true), "Maraudon à 21:30, 3/5 inscrits")
  assert(b.info:GetText():find("Créée par Pikou · tu viens en DPS", 1, true) and b.go:GetText() == "Chuchoter Pikou" and b.later:GetText() == "OK", "Créée par Pikou · Chuchoter Pikou · OK")
  for _, s in ipairs(b.slots) do assert(not s.text:IsShown(), "pas de ligne des inscrits chez un inscrit") end
  rawget(b.go, "scripts").OnClick(b.go)
  assert(table.concat(tells, ",") == "Pikou" and not b:IsShown() and ForeverRosterDB.outingsSeen[ID.mara], "saisie du chuchotement ouverte, bandeau fermé")
  -- Sans fonction du jeu pour ouvrir la saisie : la commande à taper ; jamais pour un « @pseudo »
  ChatFrame_SendTell = nil
  assert(O.Whisper("Pikou") == false and lastPrinted("pour chuchoter à Pikou : /w Pikou"), "chuchotement : commande donnée")
  assert(O.Whisper("@mirka") == false, "pas de chuchotement à un pseudo Discord")
  -- Pikou dans mon groupe : plus rien à lui dire (pas de bandeau ; ouvert, il se ferme pour de bon)
  ForeverRosterDB.outingsSeen[ID.mara] = nil
  S.party = "Pikou"
  assert(O.Check() == false and not b:IsShown(), "créateur déjà dans mon groupe : pas de bandeau")
  S.party = nil
  assert(O.Check() == true and b:IsShown() and b.id == ID.mara, "bandeau revenu (jamais fermé)")
  S.party = "Pikou"
  fire("GROUP_ROSTER_UPDATE")
  assert(not b:IsShown() and ForeverRosterDB.outingsSeen[ID.mara], "invité par Pikou : bandeau fermé pour de bon")
  S.party = nil
  quiet("bandeau d'un inscrit")

  -- « Dès que complet » : l'Élite se complète (nouvelles données du site) → bandeau tout de suite (Brindille, mon autre perso)
  clock = clock + 60
  assert(ns.UI.LoadFromSite(frg("Aldo,Bea,Cid")), "données mises à jour")
  assert(b:IsShown() and b.id == ID.elite and b.head:GetText():find("Élite de la Vallée", 1, true) and b.head:GetText():find("complet", 1, true)
    and b.info:GetText():find("tu viens en Tank avec Brindille", 1, true) and b.go:GetText() == "Chuchoter Torvin", "sortie complète : bandeau")
  rawget(b.later, "scripts").OnClick(b.later)
  assert(not b:IsShown() and ForeverRosterDB.outingsSeen[ID.elite], "« OK » : fermé")
  assert(ns.UI.LoadFromSite(frg("Aldo,Bea,Cid")) and O.Check() == false and not b:IsShown(), "mêmes données rechargées : pas de nouveau bandeau")
  quiet("dès que complet")

  -- Habillage du site : onglet et bandeau (reconstruits), bouton principal plein doré
  ForeverRosterDB.skin = "site"
  assert(loadfile("addon/ForeverRoster/UI.lua"))("ForeverRoster", ns)
  ns.UI.Show("sorties")
  assert(shownText("Gnomeregan", "ta sortie") and shownText("Maraudon", "tu viens en DPS"), "onglet Sorties, habillage du site")
  ForeverRosterDB.outingsSeen[ID.mara] = nil
  clock = base + 50 * 60
  assert(O.Check() == true, "bandeau, habillage du site")
  local b2 = O.Banner()
  assert(b2 ~= b and b2.skin and b2:IsShown() and b2.go.label:GetText() == "Chuchoter Pikou" and b2.go.selected, "bandeau reconstruit, bouton doré")
  rawget(b2.later, "scripts").OnClick(b2.later)
  -- États vides : aucun groupe, puis un groupe sans sortie ; ancien groupe gardé sans le champ outings
  ForeverRosterDB.groups = {}
  ns.UI.Refresh()
  assert(shownText("Aucun groupe chargé"), "onglet vide : aucun groupe")
  ForeverRosterDB.skin = keep.skin
  assert(loadfile("addon/ForeverRoster/UI.lua"))("ForeverRoster", ns)
  assert(ns.UI.LoadFromSite("FRG;1;g-vide;" .. base .. ";Les Veilleurs\nR;r1;" .. (base + 7200) .. ";Molten Core;;\nEND;1"))
  ForeverRosterDB.groups.ancien = { id = "ancien", at = 1, name = "Ancien", raids = {}, patterns = {}, bis = {} }
  ns.UI.Show("sorties")
  assert(#O.List() == 0 and shownText("Aucune sortie aujourd'hui ni demain.", "inscris-toi sur le site ou sur Discord"), "onglet vide : aucune sortie")
  assert(O.Check() == false, "ancien groupe sans sorties : rien")
  quiet("habillages et états vides")

  -- Rien envoyé aux autres joueurs ni au chat (seulement des lignes pour moi)
  assert(#sent == sentBefore and #said == saidBefore, "rien envoyé aux autres joueurs ni au chat")

  -- Remise en place
  time, UnitName, InCombatLockdown, IsInGroup, GetNumGroupMembers, GetNumSubgroupMembers = keep.time, keep.UnitName, keep.InCombatLockdown, keep.IsInGroup,
    keep.GetNumGroupMembers, keep.GetNumSubgroupMembers
  IsInGuild, GetNumGuildMembers, GetGuildRosterInfo, UnitIsConnected, C_PartyInfo, ChatFrame_SendTell, C_GuildInfo = nil, nil, nil, nil, nil, nil, nil
  ForeverRosterDB.groups, ForeverRosterDB.raidLogs, ForeverRosterDB.lastLoad, ForeverRosterDB.tab = keep.groups, keep.raidLogs, keep.lastLoad, keep.tab
  ForeverRosterDB.outingsSeen, ForeverRosterDB.chars["Brindille-Forever EU"] = nil, nil
end
sorties()

-- 8 sexies bis. Sorties à 10 places (1.12.2 : Upper Blackrock Spire, « Autre » au choix). L'onglet montre les 10 places ;
-- « Inviter les 9 » du créateur : 4 invitations, passage en raid dès qu'un joueur a rejoint, puis les autres (même file
-- que « Inviter » de la Compo d'un raid) ; déjà en raid : tout d'un coup. Une sortie à 5 ne passe jamais en raid, même
-- juste après un clic sur une sortie à 10 dont des invitations attendaient encore.
local function sortiesDix()
  local O = ns.Outings
  local keep = { time = time, UnitName = UnitName, InCombatLockdown = InCombatLockdown, IsInGroup = IsInGroup, IsInRaid = IsInRaid, GetNumGroupMembers = GetNumGroupMembers,
    GetNumSubgroupMembers = GetNumSubgroupMembers, UnitIsGroupLeader = UnitIsGroupLeader, GetRaidRosterInfo = GetRaidRosterInfo, groups = ForeverRosterDB.groups,
    raidLogs = ForeverRosterDB.raidLogs, lastLoad = ForeverRosterDB.lastLoad, tab = ForeverRosterDB.tab }
  ForeverRosterDB.groups, ForeverRosterDB.raidLogs, ForeverRosterDB.outingsSeen = {}, {}, nil
  local before = errors()
  local function quiet(what) assert(errors() == before and failures == 0, what .. " : " .. tostring(printed[#printed])) end
  local function shownText(...)
    local wanted = { ... }
    for t, f in pairs(TEXTS) do
      if type(t) == "string" and rawget(f, "text") == t then
        local all = true
        for _, w in ipairs(wanted) do if not t:find(w, 1, true) then all = false break end end
        if all then return t end
      end
    end
  end
  local function lastPrinted(text) for i = #printed, 1, -1 do if printed[i]:find(text, 1, true) then return printed[i] end end end

  local base = os.time({ year = 2026, month = 12, day = 22, hour = 20, min = 30 })
  local clock = base
  time = function() return clock end
  -- Moi : Tournicoti, créateur. Guilde : les neuf autres inscrits, tous en ligne.
  local S = { group = 0, raid = false, converted = 0 }
  local OTHERS = { "Gorrak", "Ysalis", "Maelis", "Vex", "Kaelda", "Thorn", "Sylwen", "Dorak", "Nyra", "Bramm", "Kaelys" }
  C_GuildInfo = { GuildRoster = function() end }
  IsInGuild = function() return true end
  GetNumGuildMembers = function() return #OTHERS, #OTHERS, #OTHERS end
  GetGuildRosterInfo = function(i) local n = OTHERS[i] if n then return n, "Membre", 3, 60, "Classe", "Zone", "", "", true, 0, "MAGE" end end
  InCombatLockdown = function() return false end
  UnitName = function(unit) if unit == "player" or unit == nil then return "Tournicoti" end end
  UnitIsConnected = function() return true end
  UnitIsGroupLeader = function() return true end
  IsInGroup = function() return S.group > 1 end
  IsInRaid = function() return S.raid end
  GetNumSubgroupMembers = function() return math.max(0, S.group - 1) end
  GetNumGroupMembers = function() return S.group > 1 and S.group or 0 end
  -- En raid : moi et des joueurs qui ne sont pas inscrits à la sortie
  local RAID = { "Tournicoti", "Zed", "Yann", "Xavier", "Wil" }
  GetRaidRosterInfo = function(i) local n = i <= S.group and RAID[i] if n then return n, 0, 1, 60, "Classe", "MAGE", "Zone", true end end
  local invited = {}
  C_PartyInfo = { InviteUnit = function(name) invited[#invited + 1] = name end, ConvertToRaid = function() S.converted = S.converted + 1 end }
  local function reset() invited, S.group, S.raid, S.converted, clock = {}, 0, false, 0, base ns.Compo.ClearQueue() end

  local ID = { ubrs = "s-ubrs", mixte = "s-ubrs-discord", gnome = "s-gnome" }
  assert(ns.UI.LoadFromSite(table.concat({
    "FRG;1;g-dix;" .. (base - 3600) .. ";Kill Brill",
    "X;" .. ID.ubrs .. ";" .. (base + 1800) .. ";upper-blackrock-spire;Upper Blackrock Spire;58;60;Tournicoti;2/2/6;Tournicoti,Gorrak;Ysalis,Maelis;Vex,Kaelda,Thorn,Sylwen,Dorak,Nyra;;",
    "X;" .. ID.mixte .. ";" .. (base + 3600) .. ";other;Élite de la Vallée;;;Tournicoti;2/2/6;Tournicoti,Gorrak;Ysalis,Maelis;Vex,Kaelda,Thorn,Sylwen,Dorak,@vexdiscord;;",
    "X;" .. ID.gnome .. ";" .. (base + 5400) .. ";gnomeregan;Gnomeregan;29;38;Tournicoti;1/1/3;Bramm;Kaelys;Tournicoti,Vex,Thorn;;",
    "M;Tournicoti",
    "END;0",
  }, "\n")), "bloc FRG avec des sorties à 10 chargé")
  local function find(id) local e = O.Find(id) return e and e.o end

  -- Les 10 places et les 10 inscrits sont lus et affichés
  local filled, total, full = O.Count(find(ID.ubrs))
  assert(filled == 10 and total == 10 and full == true, "UBRS : 10 inscrits sur 10, complet (" .. tostring(filled) .. "/" .. tostring(total) .. ")")
  ns.UI.Show("sorties")
  assert(shownText("Upper Blackrock Spire", "58-60", "10/10", "complet", "Gorrak", "Maelis", "Nyra", "ta sortie"), "onglet Sorties : UBRS à 10 places, les six DPS nommés")
  assert(TEXTS["Inviter les 9"] and TEXTS["Inviter les 9"]:IsShown(), "bouton « Inviter les 9 »")
  quiet("onglet Sorties à 10 places")

  -- Seul : 4 invitations, les 5 autres attendent le passage en raid
  reset()
  assert(O.Invite(ID.ubrs) == 4 and #invited == 4, "seul : 4 invitations d'abord (" .. #invited .. ")")
  assert(lastPrinted("4 invitation(s) envoyée(s), 5 en attente du passage en raid."), "le chat dit ce qui attend : " .. tostring(printed[#printed]))
  fire("GROUP_ROSTER_UPDATE")
  assert(S.converted == 0 and #invited == 4, "personne n'a encore rejoint : pas de passage en raid")
  -- Un joueur rejoint : passage en raid demandé, une fois ; devenu raid : les 5 autres invitations
  S.group = 2
  fire("GROUP_ROSTER_UPDATE")
  assert(S.converted == 1 and #invited == 4, "un joueur a rejoint : passage en raid demandé")
  S.raid = true
  fire("GROUP_ROSTER_UPDATE")
  assert(#invited == 9 and lastPrinted("raid formé : 5 invitation(s) de plus."), "raid formé : les 5 autres invitations (" .. #invited .. ")")
  local seen = {}
  for _, n in ipairs(invited) do assert(not seen[n], "invité deux fois : " .. n) seen[n] = true end
  assert(seen.Gorrak and seen.Ysalis and seen.Nyra and not seen.Tournicoti, "les neuf autres, pas moi")
  fire("GROUP_ROSTER_UPDATE")
  assert(#invited == 9 and S.converted == 1, "file vide : plus rien ensuite")

  -- Déjà en raid : tout part d'un coup, sans passage en raid
  reset()
  S.group, S.raid = 3, true
  assert(O.Invite(ID.ubrs) == 9 and #invited == 9 and S.converted == 0 and lastPrinted("9 invitation(s) envoyée(s)."), "déjà en raid : 9 invitations d'un coup")

  -- Un inscrit Discord sans perso : à inviter à la main, jamais dans la file
  reset()
  assert(O.Invite(ID.mixte) == 4 and lastPrinted("à inviter à la main (inscrits Discord) : @vexdiscord"), "inscrit Discord : à la main")
  S.group = 2 fire("GROUP_ROSTER_UPDATE")
  S.raid = true fire("GROUP_ROSTER_UPDATE")
  assert(#invited == 8, "8 persos invités, le pseudo Discord jamais (" .. #invited .. ")")
  for _, n in ipairs(invited) do assert(n:sub(1, 1) ~= "@", "pseudo Discord invité : " .. n) end

  -- Sortie à 5 juste après un clic sur une sortie à 10 qui attendait : la file est vidée, pas de passage en raid
  reset()
  assert(O.Invite(ID.ubrs) == 4, "UBRS : 4 invitations, 5 en attente")
  invited = {}
  assert(O.Invite(ID.gnome) == 4 and #invited == 4 and lastPrinted("4 invitation(s) envoyée(s)."), "Gnomeregan : ses 4 invitations")
  S.group = 2
  fire("GROUP_ROSTER_UPDATE")
  assert(S.converted == 0 and #invited == 4, "sortie à 5 : jamais de passage en raid, la file d'UBRS est oubliée")
  -- Sortie à 5, groupe de 4 : une seule place, le reste nommé
  reset()
  S.group = 4
  assert(O.Invite(ID.gnome) == 1 and #invited == 1 and lastPrinted("groupe complet : pas d'invitation pour"), "sortie à 5 : le groupe s'arrête à 5")
  S.group = 5
  fire("GROUP_ROSTER_UPDATE")
  assert(S.converted == 0, "sortie à 5, groupe complet : pas de passage en raid")
  -- Déjà dans un groupe de 5 (hors raid, avec d'autres joueurs) : aucune place, mais le passage en raid est demandé
  -- tout de suite, sans attendre que quelqu'un rejoigne ; devenu raid : les 9 invitations
  reset()
  S.group = 5
  assert(O.Invite(ID.ubrs) == 0 and #invited == 0 and S.converted == 1, "groupe de 5 : passage en raid demandé au clic (" .. S.converted .. ")")
  assert(lastPrinted("0 invitation(s) envoyée(s), 9 en attente du passage en raid."), "groupe de 5 : le chat dit ce qui attend")
  S.raid = true
  fire("GROUP_ROSTER_UPDATE")
  assert(#invited == 9 and S.converted == 1 and lastPrinted("raid formé : 9 invitation(s) de plus."), "groupe de 5 devenu raid : les 9 invitations (" .. #invited .. ")")
  -- Déjà dans un groupe de 3 : 2 invitations, et le passage en raid demandé au clic
  reset()
  S.group = 3
  assert(O.Invite(ID.ubrs) == 2 and #invited == 2 and S.converted == 1, "groupe de 3 : 2 invitations et passage en raid demandé au clic")
  S.raid = true
  fire("GROUP_ROSTER_UPDATE")
  assert(#invited == 9, "groupe de 3 devenu raid : les 7 autres invitations (" .. #invited .. ")")
  -- Pas chef d'un groupe déjà formé : CanInvite refuse, rien ne part et rien n'est mis en file
  reset()
  S.group = 3
  UnitIsGroupLeader = function() return false end
  assert(O.Invite(ID.ubrs) == 0 and #invited == 0 and S.converted == 0, "pas chef du groupe : ni invitation ni passage en raid")
  UnitIsGroupLeader = function() return true end
  S.raid = true
  fire("GROUP_ROSTER_UPDATE")
  assert(#invited == 0, "pas chef du groupe : aucune file laissée")

  -- Une file que personne n'a servie s'éteint : 4 invitations, personne n'accepte, et un groupe formé plus tard pour
  -- autre chose n'est pas passé en raid et ne reçoit pas les invitations restantes
  reset()
  assert(O.Invite(ID.ubrs) == 4, "seul : 4 invitations, 5 en attente")
  clock = base + ns.Compo.QUEUE_KEEP + 1
  S.group = 2
  fire("GROUP_ROSTER_UPDATE")
  assert(S.converted == 0 and #invited == 4, "file trop ancienne : ni passage en raid ni invitation (" .. S.converted .. ", " .. #invited .. ")")
  clock = base
  S.raid = true
  fire("GROUP_ROSTER_UPDATE")
  assert(#invited == 4, "file trop ancienne : oubliée pour de bon")
  -- Dans le délai, la file sert toujours
  reset()
  assert(O.Invite(ID.ubrs) == 4, "seul : 4 invitations, 5 en attente")
  clock = base + ns.Compo.QUEUE_KEEP - 1
  S.group = 2
  fire("GROUP_ROSTER_UPDATE")
  assert(S.converted == 1, "file encore valable : passage en raid demandé")
  quiet("invitations des sorties à 10 places")

  -- Remise en place
  reset()
  time, UnitName, InCombatLockdown, IsInGroup, IsInRaid, GetNumGroupMembers, GetNumSubgroupMembers, UnitIsGroupLeader, GetRaidRosterInfo = keep.time, keep.UnitName,
    keep.InCombatLockdown, keep.IsInGroup, keep.IsInRaid, keep.GetNumGroupMembers, keep.GetNumSubgroupMembers, keep.UnitIsGroupLeader, keep.GetRaidRosterInfo
  IsInGuild, GetNumGuildMembers, GetGuildRosterInfo, UnitIsConnected, C_PartyInfo, C_GuildInfo = nil, nil, nil, nil, nil, nil
  ForeverRosterDB.groups, ForeverRosterDB.raidLogs, ForeverRosterDB.lastLoad, ForeverRosterDB.tab = keep.groups, keep.raidLogs, keep.lastLoad, keep.tab
  ForeverRosterDB.outingsSeen = nil
end
sortiesDix()

-- 8 septies. Liste des inscrits du site (ligne FRG Y, 1.6.3) : dans un bloc reçu d'un autre joueur, mon inscription se
-- lit dans la liste (sample.frg, vraie signature du site : Greta présente, Thalwen? porté par deux joueurs, Brindille) ;
-- mes propres données gardent leurs champs personnels et prennent l'heure du statut sur le site (r.siteAt) ; le site a
-- le dernier mot sur un clic fait en jeu (G.Reconcile : r.siteAt >= s.at) sans faire repartir le perso ; heure du clic :
-- GetServerTime, sinon time(). Tournicoti (moi) reçoit les blocs d'« Orvane » ; Greta, Thalwen et Brindille sont mes
-- autres persos selon le cas. Chaque cas est indépendant et dit lequel échoue ; tout est remis en place à la fin.
local function siteList()
  local G, E, Sh = ns.Group, ns.Export, ns.Share
  local c = ns.charDB()
  local NAMES = { "Greta", "Thalwen", "Brindille" }
  local keep = { time = time, GetServerTime = GetServerTime, groups = ForeverRosterDB.groups, lastLoad = ForeverRosterDB.lastLoad,
    tab = ForeverRosterDB.tab, signups = c.signups, snapshot = c.snapshot, sentSig = c.sentSig, sentAt = c.sentAt,
    verify = ns.Crypto.VerifyRSA, real = ns.SITE_KEYS.a3de5db8, sum = ns.SITE_KEYS.test0001, chars = {} }
  for _, n in ipairs(NAMES) do keep.chars[n] = ForeverRosterDB.chars[n .. "-Forever EU"] ForeverRosterDB.chars[n .. "-Forever EU"] = nil end
  local errorsBefore = errors()
  local AT = 1794000000 -- sample.frg : généré à AT
  local clock = AT + 7200
  time = function() return clock end
  GetServerTime = nil
  Sh.Reset()

  -- Vrai texte du site (clé de test) et blocs écrits ici, signés par une clé simulée « test0001 » (somme de contrôle du texte
  -- canonique, comme la section 8 ter)
  assert(loadfile("addon/tests/fixtures/SiteKeyTest.lua"))("ForeverRoster", ns)
  ns.SITE_KEYS.test0001 = { n = "00", e = 65537 }
  local realVerify = ns.Crypto.VerifyRSA
  local function checksum(s)
    local a, b = 1, 0
    for i = 1, #s do a = (a + s:byte(i)) % 65521 b = (b + a) % 65521 end
    return "T" .. (b * 65536 + a) .. "=="
  end
  ns.Crypto.VerifyRSA = function(keyId, message, sig)
    if keyId == "test0001" then return sig == checksum(message) end
    return realVerify(keyId, message, sig)
  end
  local function canon(lines)
    local out = {}
    for _, l in ipairs(lines) do
      if l:sub(1, 2) == "R;" then
        local f = {}
        for x in (l .. ";"):gmatch("([^;]*);") do f[#f + 1] = x end
        f[5], f[6] = "", ""
        l = table.concat(f, ";")
      end
      out[#out + 1] = l
    end
    return table.concat(out, "\n")
  end
  local function block(group, at, body, members, unsigned)
    local lines, n = { "FRG;1;" .. group .. ";" .. at .. ";Les Veilleurs" }, 0
    for _, l in ipairs(body) do
      lines[#lines + 1] = l
      if l:match("^[RPB];") then n = n + 1 end
    end
    lines[#lines + 1] = "M;" .. table.concat(members, ",")
    if not unsigned then lines[#lines + 1] = "Z;test0001;" .. checksum(canon(lines)) end
    lines[#lines + 1] = "END;" .. n
    return table.concat(lines, "\n")
  end
  local f = assert(io.open("addon/tests/sample.frg")) local SAMPLE = f:read("*a") f:close()
  local REAL = {}
  for blk in (SAMPLE .. "\n"):gmatch("(FRG;.-\nEND;%d+)") do REAL[#REAL + 1] = blk end
  assert(#REAL == 2 and Sh.Verify(REAL[1], "FRG") and Sh.Verify(REAL[2], "FRG"), "sample.frg : deux groupes, vraie signature du site")
  local sg = ns.Format.ParseFRG(REAL[1])[1]
  local G1, R1, R2, RT1 = sg.id, sg.raids[1].id, sg.raids[2].id, sg.raids[1].time
  assert(sg.raids[1].name == "Molten Core" and sg.raids[2].name == "Onyxia", "raids de sample.frg")

  -- Mes persos en plus de Tournicoti (connecté) ; groupes, inscriptions et état de la synchro remis à zéro
  local function iAm(...)
    for _, n in ipairs(NAMES) do ForeverRosterDB.chars[n .. "-Forever EU"] = nil end
    for _, n in ipairs({ ... }) do ForeverRosterDB.chars[n .. "-Forever EU"] = { recipes = {} } end
  end
  local function fresh()
    ForeverRosterDB.groups, c.signups, GetServerTime = {}, {}, nil
    iAm()
    Sh.Reset()
  end
  local function myGroup(id) return ForeverRosterDB.groups[id] end
  local function raidOf(g, id) for _, r in ipairs(g and g.raids or {}) do if r.id == id then return r end end end
  -- Bloc reçu d'« Orvane » sur la guilde, par morceaux, comme le jeu le livre (vérifié par Share.lua, appliqué par Group.lua)
  local function feed(text)
    local info = Sh.Parse(text, "FRG")
    for _, m in ipairs(Sh.Chunks(info.group, info.at, info.shared)) do fire("CHAT_MSG_ADDON", "FRoster", m, "GUILD", "Orvane-Forever EU") end
    return Sh.last and Sh.last.group == info.group and Sh.last.at == info.at and Sh.last.result or nil
  end
  -- Ce que l'onglet Raids écrit (lignes de la liste, au dernier affichage)
  local function raidRows()
    ns.UI.Show("raids")
    local p = ns.UI.pages.raids
    local rows, add = {}, p.list.Add
    p.list.Add = function(text, ...) rows[#rows + 1] = text return add(text, ...) end
    ns.UI.Refresh()
    p.list.Add = add
    return rows
  end
  local function rowOf(name)
    for _, t in ipairs(raidRows()) do if t:find(name .. "|r", 1, true) then return t end end
  end

  local failed = {}
  local function case(name, fn)
    local ok, err = pcall(fn)
    if not ok then failed[#failed + 1] = name .. " : " .. tostring(err) end
  end

  -- Le bloc de sample.frg reçu par moi sans données : Greta est à moi
  case("bloc reçu, Greta est à moi : « site : Présent (Greta) »", function()
    fresh() iAm("Greta")
    assert(feed(REAL[1]) == "applied", "bloc de sample.frg appliqué : " .. tostring(Sh.last and Sh.last.result))
    local g = myGroup(G1)
    assert(g.signups and #g.signups[R1] == 3 and g.signups[R1][1].name == "Greta" and g.signups[R1][2].dup and #g.signups[R2] == 3, "listes lues")
    assert(g.mineAt == AT, "toutes les listes sont là : mes champs sont aussi frais que le bloc")
    local r = raidOf(g, R1)
    assert(r.status == "present" and r.char == "Greta" and r.siteAt == AT - 3600 and not r.unknown, "mon inscription vient de la liste : " .. tostring(r.status))
    local e, state = G.SiteSignup(g, R1)
    assert(state == "mine" and e.name == "Greta" and e.status == "present", "G.SiteSignup : mon inscription")
    local row = rowOf("Molten Core")
    assert(row and row:find("site : Présent (Greta)", 1, true) and not row:find("inconnue", 1, true), "onglet Raids : site : Présent (Greta) : " .. tostring(row))
  end)
  -- Aucun de mes persos n'y est : pas inscrit (ce n'est pas « inconnu »)
  case("bloc reçu, aucun de mes persos : « site : pas d'inscription »", function()
    fresh()
    assert(feed(REAL[1]) == "applied", "bloc appliqué")
    local g = myGroup(G1)
    local r = raidOf(g, R1)
    assert(r.status == nil and r.char == nil and r.siteAt == nil and not r.unknown, "pas inscrit, pas inconnu")
    local e, state = G.SiteSignup(g, R1)
    assert(e == nil and state == "none", "G.SiteSignup : aucune inscription à moi : " .. tostring(state))
    local row = rowOf("Molten Core")
    assert(row and row:find("site : pas d'inscription", 1, true) and not row:find("inconnue", 1, true), "onglet Raids : site : pas d'inscription : " .. tostring(row))
    local entry
    for _, x in ipairs(G.Raids()) do if x.raid.id == R1 then entry = x end end
    assert(entry and entry.onSite == nil and not entry.unknown and entry.siteState == "none", "G.Raids expose l'état de la liste")
  end)
  -- Thalwen? : prénom porté par deux joueurs, jamais pris pour le mien
  case("bloc reçu, Thalwen? : « inscription inconnue »", function()
    fresh() iAm("Thalwen")
    assert(feed(REAL[1]) == "applied", "bloc appliqué")
    local g = myGroup(G1)
    local r = raidOf(g, R1)
    assert(r.status == nil and r.char == nil and r.unknown == true, "inscription inconnue")
    local e, state = G.SiteSignup(g, R1)
    assert(e == nil and state == "unknown", "G.SiteSignup : Thalwen? n'est jamais le mien : " .. tostring(state))
    local row = rowOf("Molten Core")
    assert(row and row:find("site : inscription inconnue (données reçues d'un autre joueur)", 1, true) and not row:find("pas d'inscription", 1, true), "onglet Raids : inscription inconnue : " .. tostring(row))
    -- Deux de mes persos sur la liste : inconnu aussi (lequel est inscrit ?), qu'un des deux soit « ? » ou non
    iAm("Greta", "Brindille")
    local e2, s2 = G.SiteSignup(g, R1)
    assert(e2 == nil and s2 == "unknown", "deux entrées à moi : inconnu")
    iAm("Greta", "Thalwen")
    local e3, s3 = G.SiteSignup(g, R1)
    assert(e3 == nil and s3 == "unknown", "une entrée à moi et une « ? » : inconnu")
    iAm("Brindille")
    local e4, s4 = G.SiteSignup(g, R1)
    assert(s4 == "mine" and e4.name == "Brindille" and e4.status == "tentative", "une seule entrée à moi : la mienne")
    assert(select(2, G.SiteSignup({ signups = {} }, R1)) == nil and select(2, G.SiteSignup({}, R1)) == nil and select(2, G.SiteSignup(nil, R1)) == nil, "pas de liste : ni inscription ni état")
    assert(select(2, G.SiteSignup({ signups = { [R1] = {} } }, R1)) == "none", "liste vide : pas d'inscription")
  end)
  -- Bloc sans liste (site plus ancien) : comme avant
  case("bloc reçu sans liste : mes champs gardés, raid nouveau inconnu, mineAt d'avant", function()
    fresh()
    local T0, T1 = AT - 5000, AT - 1000
    assert(G.Load(block("g-liste", T0, { "R;ra;" .. (clock + 86400) .. ";Molten Core;late;Tournicoti;journal", "R;rb;0;Onyxia;;;journal" }, { "Tournicoti" }, true), true, true))
    assert(raidOf(myGroup("g-liste"), "ra").siteAt == nil, "données sans liste : pas d'heure du site")
    assert(feed(block("g-liste", T1, { "R;ra;" .. (clock + 86400) .. ";Molten Core;;;journal", "R;rb;0;Onyxia;;;journal", "R;rc;0;Blackwing Lair;;;journal" }, { "Tournicoti" })) == "applied", "bloc appliqué")
    local g = myGroup("g-liste")
    local ra, rb, rc = raidOf(g, "ra"), raidOf(g, "rb"), raidOf(g, "rc")
    assert(ra.status == "late" and ra.char == "Tournicoti" and not ra.unknown and rb.status == nil and not rb.unknown and rc.unknown == true, "champs gardés, raid nouveau inconnu")
    assert(g.at == T1 and g.mineAt == T0, "mineAt : celui de mes dernières données")
    assert(select(2, G.SiteSignup(g, "ra")) == nil, "pas de liste")
  end)
  -- Seuls certains raids ont une liste : ceux-là viennent de la liste, les autres comme avant ; mineAt comme avant
  case("bloc reçu avec une liste pour un raid sur deux", function()
    fresh()
    local T0, T1 = AT - 5000, AT - 1000
    assert(G.Load(block("g-liste", T0, { "R;ra;" .. (clock + 86400) .. ";Molten Core;late;Tournicoti;journal", "R;rb;0;Onyxia;tentative;Tournicoti;journal" }, { "Tournicoti" }, true), true, true))
    assert(feed(block("g-liste", T1, { "R;ra;" .. (clock + 86400) .. ";Molten Core;;;journal", "R;rb;0;Onyxia;;;journal", "Y;ra;Tournicoti:absent:" .. (T1 - 60) }, { "Tournicoti" })) == "applied", "bloc appliqué")
    local g = myGroup("g-liste")
    local ra, rb = raidOf(g, "ra"), raidOf(g, "rb")
    assert(ra.status == "absent" and ra.char == "Tournicoti" and ra.siteAt == T1 - 60, "raid avec liste : la liste")
    assert(rb.status == "tentative" and rb.char == "Tournicoti" and not rb.unknown, "raid sans liste : comme avant")
    assert(g.mineAt == T0, "une liste manque : mineAt comme avant")
  end)
  -- Mes propres données : champs personnels de la ligne R, heure du site de la liste
  case("mes données collées : r.status gardé, r.siteAt pris à la liste", function()
    fresh()
    assert(G.Load(REAL[1], true, true), "sample.frg collé")
    local g = myGroup(G1)
    local r1, r2 = raidOf(g, R1), raidOf(g, R2)
    assert(r1.status == "present" and r1.char == "Greta" and r1.siteAt == AT - 3600, "Greta : statut de la ligne R, heure de la liste")
    assert(r2.status == "late" and r2.char == "Thalwen" and r2.siteAt == nil, "Thalwen? n'est jamais sûr : pas d'heure")
    assert(g.mineAt == AT and not r1.unknown, "mes données : mineAt = at")
    -- Mon statut (ligne R) n'est pas écrasé par la liste, même quand elle dit autre chose
    fresh()
    assert(G.Load((REAL[1]:gsub("Molten Core;present;Greta", "Molten Core;absent;Greta")), true, true))
    local r = raidOf(myGroup(G1), R1)
    assert(r.status == "absent" and r.char == "Greta" and r.siteAt == AT - 3600, "la ligne R garde la main sur mon statut")
    -- Pas inscrit (champs vides) : rien à dater
    fresh()
    assert(G.Load((REAL[1]:gsub("Molten Core;present;Greta", "Molten Core;;")), true, true))
    r = raidOf(myGroup(G1), R1)
    assert(r.status == nil and r.char == nil and r.siteAt == nil, "pas inscrit : pas d'heure")
  end)
  case("Roster Companion : r.siteAt, groupe pris ou groupe gardé", function()
    fresh()
    local list, taken = G.LoadNewer(REAL[1], "companion")
    assert(list and taken == 1, "groupe pris à l'appli")
    local r = raidOf(myGroup(G1), R1)
    assert(r.status == "present" and r.char == "Greta" and r.siteAt == AT - 3600, "groupe pris : r.siteAt")
    -- Un bloc reçu plus récent que l'appli reste ; mes champs viennent de l'appli (plus récents que mes derniers), avec leur heure
    fresh()
    local T0, T1, T2 = AT - 5000, AT - 1000, AT - 3000
    assert(G.Load(block("g-liste", T0, { "R;ra;" .. (clock + 86400) .. ";Molten Core;late;Tournicoti;journal" }, { "Tournicoti" }, true), true, true))
    assert(feed(block("g-liste", T1, { "R;ra;" .. (clock + 86400) .. ";Molten Core;;;journal" }, { "Tournicoti" })) == "applied" and myGroup("g-liste").mineAt == T0, "bloc sans liste reçu")
    local app = block("g-liste", T2, { "R;ra;" .. (clock + 86400) .. ";Molten Core;absent;Tournicoti;journal", "Y;ra;Brindille:present:1,Tournicoti:absent:" .. (T2 - 30) }, { "Tournicoti" }, true)
    local _, took = G.LoadNewer(app, "companion")
    local g = myGroup("g-liste")
    local ra = raidOf(g, "ra")
    assert(took == 0 and g.at == T1 and g.origin.from == "Orvane" and g.mineAt == T2, "groupe reçu gardé, mes champs de l'appli")
    assert(ra.status == "absent" and ra.char == "Tournicoti" and ra.siteAt == T2 - 30, "mes champs et leur heure : ceux de l'appli : " .. tostring(ra.siteAt))
  end)
  -- Heure du clic
  case("heure du clic : GetServerTime, sinon time()", function()
    fresh()
    GetServerTime = function() return AT + 12345 end
    assert(G.Now() == AT + 12345, "GetServerTime")
    GetServerTime = nil
    assert(G.Now() == clock, "sans GetServerTime : time()")
    GetServerTime = function() error("pas prêt") end
    assert(G.Now() == clock, "GetServerTime qui échoue : time()")
    GetServerTime = function() return "tard" end
    assert(G.Now() == clock, "GetServerTime qui ne rend pas un nombre : time()")
    GetServerTime = function() return nil end
    assert(G.Now() == clock, "GetServerTime sans réponse : time()")
    assert(G.Load(block("g-liste", AT, { "R;ra;" .. (clock + 86400) .. ";Molten Core;;;journal" }, { "Tournicoti" }, true), true, true))
    GetServerTime = function() return AT + 5000 end
    G.SignUp("g-liste", "ra", "late", clock + 86400)
    assert(c.signups.ra and c.signups.ra.at == AT + 5000, "le clic est daté par GetServerTime")
    GetServerTime = nil
    clock = clock + 100
    G.SignUp("g-liste", "ra", "present", clock + 86400)
    assert(c.signups.ra.at == clock and c.signups.ra.status == "present", "sans GetServerTime : le clic est daté par time()")
  end)
  -- Le site a le dernier mot : clic en jeu à T, mon statut changé sur le site à T + 60 (oubliée), à T - 60 (gardée)
  local function lastWord(label, siteAt, forgotten)
    case(label, function()
      fresh()
      local T0, T1, T = AT - 5000, AT + 4000, AT + 3000
      local raidAt = clock + 86400
      -- Mes données (le site ne me connaît pas encore à ce raid), puis tout envoyé : le perso n'a rien à renvoyer
      assert(G.Load(block("g-liste", T0, { "R;ra;" .. raidAt .. ";Molten Core;;;journal", "Y;ra;Brindille:present:" .. T0 }, { "Brindille", "Tournicoti" }, true), true, true))
      E.MarkSent(select(2, E.Build({ onlyCurrent = true })))
      assert(E.IsSent(c), "départ : rien à envoyer")
      GetServerTime = function() return T end
      G.SignUp("g-liste", "ra", "late", raidAt)
      assert(c.signups.ra and c.signups.ra.at == T and not c.signups.ra.sent and not E.IsSent(c), "clic en jeu à T : à envoyer")
      -- Bloc du site, plus récent que mes données, avec mon statut « Présent » changé à siteAt
      local text = block("g-liste", T1, { "R;ra;" .. raidAt .. ";Molten Core;;;journal", "Y;ra;Tournicoti:present:" .. siteAt .. ",Brindille:present:" .. T0 }, { "Brindille", "Tournicoti" })
      assert(feed(text) == "applied", "bloc du site appliqué : " .. tostring(Sh.last and Sh.last.result))
      local r = raidOf(myGroup("g-liste"), "ra")
      assert(r.status == "present" and r.char == "Tournicoti" and r.siteAt == siteAt, "mon statut sur le site, à son heure")
      if forgotten then
        assert(c.signups.ra == nil, "le site a changé mon statut après mon clic : l'inscription en jeu est oubliée")
        assert(E.IsSent(c), "oubliée sans faire repartir le perso")
      else
        assert(c.signups.ra and c.signups.ra.status == "late" and c.signups.ra.at == T, "le site date d'avant mon clic : l'inscription en jeu est gardée")
        assert(not E.IsSent(c), "gardée : toujours à envoyer")
      end
    end)
  end
  lastWord("site à T + 60 : l'inscription en jeu est oubliée, le perso ne repart pas", AT + 3000 + 60, true)
  lastWord("site à T : le site a enregistré ce clic, oubliée", AT + 3000, true)
  lastWord("site à T - 60 : l'inscription en jeu est gardée", AT + 3000 - 60, false)
  -- Sans heure du site (Thalwen?, pas de liste) ou sans heure de clic (inscription d'avant 1.6.3) : les règles d'avant seules
  case("règle du site : sans r.siteAt ou sans s.at, rien de nouveau", function()
    fresh()
    local raidAt = clock + 86400
    assert(G.Load(block("g-liste", AT, { "R;ra;" .. raidAt .. ";Molten Core;;;journal" }, { "Tournicoti" }, true), true, true))
    c.signups.ra = { group = "g-liste", status = "late", time = raidAt, at = AT + 10 }
    G.Reconcile()
    assert(c.signups.ra, "pas d'heure du site : gardée")
    raidOf(myGroup("g-liste"), "ra").siteAt = AT + 1000
    c.signups.ra = { group = "g-liste", status = "late", time = raidAt }
    G.Reconcile()
    assert(c.signups.ra, "pas d'heure de clic : gardée (règles d'avant)")
    c.signups.ra.at = AT + 1000
    G.Reconcile()
    assert(c.signups.ra == nil, "heures égales : oubliée")
  end)

  -- Remise en place
  time, GetServerTime = keep.time, keep.GetServerTime
  ns.Crypto.VerifyRSA, ns.SITE_KEYS.a3de5db8, ns.SITE_KEYS.test0001 = keep.verify, keep.real, keep.sum
  for _, n in ipairs(NAMES) do ForeverRosterDB.chars[n .. "-Forever EU"] = keep.chars[n] end
  ForeverRosterDB.groups, ForeverRosterDB.lastLoad, ForeverRosterDB.tab = keep.groups, keep.lastLoad, keep.tab
  c.signups, c.snapshot, c.sentSig, c.sentAt = keep.signups, keep.snapshot, keep.sentSig, keep.sentAt
  Sh.Reset()
  assert(errors() == errorsBefore and failures == 0, "liste des inscrits sans erreur : " .. tostring(printed[#printed]))
  assert(#failed == 0, "section 8 septies :\n  " .. table.concat(failed, "\n  "))
end
siteList()

-- 8 octies. Relais des inscriptions faites en jeu (Relay.lua, 1.6.3). Tournicoti officier avec Roster Companion : il garde
-- les inscriptions confiées par la guilde (SUP), répond à chacun (SUA chuchoté au nom complet), refuse ce qui ne passe pas
-- les contrôles de la spec B3 (raison notée au journal), les écrit dans son bloc FRC (lignes V), les oublie à l'accusé de
-- l'appli ou au Ctrl+C sans faire repartir son perso ; fenêtre « Envoyer au site » ; annonce RLY. Puis Tournicoti joueur
-- sans l'appli : il confie ses clics (SUP), « confiée à Brakka » (SUA), renvoie à l'annonce d'un relais (RLY) et à la
-- connexion ; jamais avec l'appli ni l'option coupée. Les autres joueurs : des CHAT_MSG_ADDON (« Greta-Forever EU »…).
-- Chaque cas est indépendant et dit lequel échoue ; tout est remis en place à la fin.
local function relaying()
  local G, E, Cp, Sh = ns.Group, ns.Export, ns.Companion, ns.Share
  local c, KEY = ns.charDB(), ns.charKey()
  local keep = { time = time, GetTime = GetTime, C_Timer = C_Timer, C_ChatInfo = C_ChatInfo, IsInGuild = IsInGuild, InCombatLockdown = InCombatLockdown,
    IsInInstance = IsInInstance, UnitGUID = UnitGUID, GetServerTime = GetServerTime, ReloadUI = ReloadUI, data = ForeverRosterData, random = Sh.random,
    askReload = ns.UI.AskReload, chars = ForeverRosterDB.chars, groups = ForeverRosterDB.groups, lastLoad = ForeverRosterDB.lastLoad,
    companion = ForeverRosterDB.companion, guilds = ForeverRosterDB.guilds, tab = ForeverRosterDB.tab, raidLogs = ForeverRosterDB.raidLogs,
    handover = ForeverRosterDB.handover, noRecord = ForeverRosterDB.noRecord, outbox = ForeverRosterDB.outbox,
    signups = c.signups, snapshot = c.snapshot, sentSig = c.sentSig, sentAt = c.sentAt, ackSig = c.ackSig, guild = c.guild }
  local errorsBefore = errors()
  -- Horloge et minuteurs : le temps avance à la demande (comme la section 8 ter)
  local clock = 1796000000
  local timers = {}
  local function schedule(delay, fn) timers[#timers + 1] = { at = clock + math.max(0, delay or 0), fn = fn } end
  local function advance(sec)
    local target = clock + sec
    while true do
      local best, bi
      for i, t in ipairs(timers) do if t.at <= target and (not best or t.at < best.at) then best, bi = t, i end end
      if not best then break end
      table.remove(timers, bi)
      clock = math.max(clock, best.at)
      best.fn()
    end
    clock = target
  end
  time = function() return math.floor(clock) end
  GetTime = function() return clock end
  GetServerTime = nil
  C_Timer = { After = function(delay, fn) schedule(delay, fn) end, NewTicker = function() return {} end }
  Sh.random = function() return 0.5 end
  local S = { guild = true, combat = false, instance = false }
  IsInGuild = function() return S.guild end
  InCombatLockdown = function() return S.combat end
  IsInInstance = function() if S.instance then return true, "party" end return false, "none" end
  UnitGUID = function(u) if u == "player" then return "Player-4321-00000001" end end
  -- Messages envoyés par Tournicoti ; ceux des autres arrivent par CHAT_MSG_ADDON, avec le royaume, comme dans le jeu
  local sent = {}
  C_ChatInfo = { RegisterAddonMessagePrefix = function() return true end, SendAddonMessage = function(prefix, msg, dist, target)
    assert(prefix == "FRoster" and #msg <= 255, "message d'addon de plus de 255 octets : " .. #msg)
    sent[#sent + 1] = { msg = msg, dist = dist, target = target, t = clock }
    return 0
  end }
  local function hear(from, msg, dist) fire("CHAT_MSG_ADDON", "FRoster", msg, dist or "GUILD", from .. "-Forever EU") end
  local function esc(v) return (tostring(v):gsub("%p", "%%%0")) end
  local function since(n, pattern)
    local out = {}
    for i = n + 1, #sent do if sent[i].msg:find(pattern) then out[#out + 1] = sent[i] end end
    return out
  end
  local function journalHas(...)
    for _, e in ipairs(Sh.Journal()) do
      local ok = true
      for _, part in ipairs({ ... }) do if not e.text:find(part, 1, true) then ok = false end end
      if ok then return e end
    end
  end
  -- Lignes d'un onglet (texte et boutons), au dernier affichage
  local function rows(tab)
    ns.UI.Show(tab)
    local p = ns.UI.pages[tab]
    local out, add = {}, p.list.Add
    -- 1.7 : le détail d'une ligne est au survol (tip)
    p.list.Add = function(text, buttons, tip) out[#out + 1] = { text = text, buttons = buttons, tip = tip } return add(text, buttons, tip) end
    ns.UI.Refresh()
    p.list.Add = add
    return out
  end
  local function row(tab, part)
    for _, r in ipairs(rows(tab)) do if r.text:find(part, 1, true) or (type(r.tip) == "string" and r.tip:find(part, 1, true)) then return r end end
  end
  -- Fenêtre « Recharger / Plus tard » (UI.AskReload) : chaque appel noté, la vraie fenêtre affichée
  local asks = {}
  ns.UI.AskReload = function(text, go) asks[#asks + 1] = { text = text, go = go } return keep.askReload(text, go) end
  local reloads = 0
  ReloadUI = function() reloads = reloads + 1 end

  -- Données : « Les Veilleurs » (je suis officier : ligne O ; Onyxia à venir, Molten Core passé depuis deux jours) et
  -- « Les Autres » (officier : Brakka seulement). Persos du compte : Tournicoti (connecté) et Brindille. Liste de guilde
  -- relevée : Greta, Ilyra, Jorund avec leur GUID ; Pikou sans GUID connu.
  local GA, GB, GZ = "6a0f3c1e-0000-4000-8000-0000000000a0", "6a0f3c1e-0000-4000-8000-0000000000b0", "6a0f3c1e-0000-4000-8000-0000000000f0"
  local RA1, RA2, RB1 = "6a0f3c1e-0000-4000-8000-0000000000a1", "6a0f3c1e-0000-4000-8000-0000000000a2", "6a0f3c1e-0000-4000-8000-0000000000b1"
  local ONY, PAST = clock + 5 * 86400, clock - 2 * 86400
  local GUID = { greta = "Player-4321-00000002", ilyra = "Player-4321-0000000B", jorund = "Player-4321-0000000C", pikou = "Player-4321-0000000A" }
  ForeverRosterDB.chars = { [KEY] = c, ["Brindille-Forever EU"] = { recipes = {} } }
  ForeverRosterDB.raidLogs, ForeverRosterDB.handover, ForeverRosterDB.noRecord = {}, {}, true
  local GK = "Les Veilleurs-Forever EU-Horde"
  ForeverRosterDB.guilds = { [GK] = { name = "Les Veilleurs", faction = "Horde", realm = "Forever EU", roster = { at = clock, by = "Tournicoti", rank = "Officier", rankIndex = 1, total = 5, members = {
    { name = "Greta Coulé", key = "greta", guid = GUID.greta }, { name = "Ilyra", key = "ilyra", guid = GUID.ilyra },
    { name = "Jorund", key = "jorund", guid = GUID.jorund }, { name = "Pikou", key = "pikou" },
    { name = "Tournicoti Tournicoton", key = "tournicoti", guid = "Player-4321-00000001" } } } } }
  c.guild = GK
  ForeverRosterDB.groups = {}
  assert(G.Load(table.concat({
    "FRG;1;" .. GA .. ";" .. clock .. ";Les Veilleurs", "R;" .. RA1 .. ";" .. ONY .. ";Onyxia;;;journal", "R;" .. RA2 .. ";" .. PAST .. ";Molten Core;;;journal",
    "O;Tournicoti,Brakka", "M;Brakka,Brindille,Greta,Ilyra,Jorund,Pikou,Tournicoti", "END;2",
    "FRG;1;" .. GB .. ";" .. clock .. ";Les Autres", "R;" .. RB1 .. ";" .. ONY .. ";Zul'Gurub;;;journal", "O;Brakka", "M;Brakka,Greta,Tournicoti", "END;1" }, "\n"), true, true))
  local ONY_DAY = date("%d/%m", ONY)

  -- Départ de chaque cas : rien de gardé ni d'inscrit, appli active (officier) ou non (joueur), perso envoyé, journal vide
  local function fresh(app)
    ForeverRosterDB.relayed, ForeverRosterDB.confide, ForeverRosterDB.relaying, ForeverRosterData = nil, nil, nil, nil
    ForeverRosterDB.companion = { seen = app and clock or nil }
    c.signups = {}
    S.guild, S.combat, S.instance = true, false, false
    advance(1900) -- délais de la session écoulés (fenêtre : 30 min ; RLY entendu : 60 s)
    advance(math.ceil(clock) - clock) -- heure ronde : les clics simulés (clock - 60…) sont des secondes entières, comme G.Now()
    ForeverRosterDB.companion.seen = app and clock or nil
    E.MarkSent(select(2, E.Build({ all = true })))
    Sh.Reset()
    asks = {}
  end
  local function kept(name, raid) return (ForeverRosterDB.relayed or {})[name .. "|" .. (raid or RA1)] end
  local function count() local n = 0 for _ in pairs(ForeverRosterDB.relayed or {}) do n = n + 1 end return n end
  local function sup(group, raid, status, clic, guid) return table.concat({ "SUP", group, raid, status, clic, guid or "" }, ";") end
  local function pending() for _, e in ipairs(E.Pending()) do if e.key == KEY then return true end end return false end

  local failed = {}
  local function case(name, fn)
    local ok, err = pcall(fn)
    if not ok then failed[#failed + 1] = name .. " : " .. tostring(err) end
  end

  -- Officier : SUP de Greta (membre, GUID de la liste de guilde) gardée, SUA chuchoté à son nom complet
  case("officier : SUP de Greta gardée, SUA chuchoté à Greta-Forever EU", function()
    fresh(true)
    assert(ns.Relay and ns.Relay.Eligible() and ns.Relay.Officer(ForeverRosterDB.groups[GA]) and not ns.Relay.Officer(ForeverRosterDB.groups[GB]), "éligible, officier des Veilleurs seulement")
    assert(E.IsSent(c), "départ : rien à envoyer")
    local n, T = #sent, clock - 120
    hear("Greta", sup(GA, RA1, "tentative", T, GUID.greta))
    local e = kept("greta")
    assert(e and e.group == GA and e.raid == RA1 and e.status == "tentative" and e.at == T and e.name == "Greta" and e.guid == GUID.greta
      and e.got == time() and e.from == "Greta-Forever EU", "gardée dans ForeverRosterDB.relayed[\"greta|<raid>\"]")
    local a = since(n, "^SUA;")
    assert(#a == 1 and a[1].msg == "SUA;" .. RA1 .. ";" .. T and a[1].dist == "WHISPER" and a[1].target == "Greta-Forever EU", "SUA chuchoté à Greta-Forever EU")
    assert(journalHas("SUP de Greta gardé"), "journal : gardé")
    assert(not E.IsSent(c) and pending(), "le perso de l'officier a de nouveau quelque chose à envoyer (ligne V)")
    -- GUID absent : celui du seul membre à ce prénom ; membre sans GUID relevé : le GUID reçu, tel quel
    hear("Ilyra", sup(GA, RA1, "present", T, ""))
    hear("Pikou", sup(GA, RA1, "late", T, GUID.pikou))
    assert(kept("ilyra") and kept("ilyra").guid == GUID.ilyra and kept("pikou") and kept("pikou").guid == GUID.pikou, "GUID : complété par la liste de guilde, ou gardé")
    -- Sans liste de guilde relevée : accepté tel quel
    local roster = ForeverRosterDB.guilds[GK].roster
    ForeverRosterDB.guilds[GK].roster = nil
    hear("Jorund", sup(GA, RA1, "absent", T, "Player-4321-000000EE"))
    ForeverRosterDB.guilds[GK].roster = roster
    assert(kept("jorund") and kept("jorund").guid == "Player-4321-000000EE", "sans liste de guilde : GUID tel quel")
  end)

  -- Refus : chacun noté au journal avec sa raison, rien de gardé, pas de SUA (msg : fonction qui écrit le message au début
  -- du cas, l'horloge ayant avancé)
  local function refused(label, from, msg, reason, dist)
    case("officier : refusé, " .. label, function()
      fresh(true)
      local n = #sent
      hear(from, msg(), dist)
      assert(count() == 0, "rien de gardé")
      assert(#since(n, "^SUA;") == 0, "pas de SUA")
      if reason then assert(journalHas("SUP de " .. from .. " ignoré", reason), "journal : " .. reason .. " : " .. tostring((Sh.Journal()[1] or {}).text)) end
      -- Témoin : le SUP de Greta, sur la guilde, passe
      hear("Greta", sup(GA, RA1, "present", clock - 60, GUID.greta))
      assert(count() == 1 and kept("greta"), "témoin : SUP de Greta gardé")
    end)
  end
  refused("non-membre de M", "Orvane", function() return sup(GA, RA1, "present", clock - 60, "") end, "pas dans la liste des membres du groupe")
  refused("GUID d'un autre membre", "Ilyra", function() return sup(GA, RA1, "present", clock - 60, GUID.greta) end, "GUID d'un autre membre de la guilde")
  refused("GUID inconnu, le seul Jorund en a un autre", "Jorund", function() return sup(GA, RA1, "present", clock - 60, "Player-4321-000000FF") end, "GUID différent de celui de la liste de guilde")
  refused("groupe où je ne suis pas officier", "Greta", function() return sup(GB, RB1, "present", clock - 60, GUID.greta) end, "je ne suis pas officier de ce groupe")
  refused("groupe inconnu", "Greta", function() return sup(GZ, RA1, "present", clock - 60, GUID.greta) end, "groupe inconnu")
  refused("raid passé depuis plus de 24 h", "Greta", function() return sup(GA, RA2, "present", clock - 60, GUID.greta) end, "raid passé")
  refused("statut inconnu", "Greta", function() return sup(GA, RA1, "dispo", clock - 60, GUID.greta) end, "statut inconnu")
  refused("clic dans 10 min", "Greta", function() return sup(GA, RA1, "present", clock + 600, GUID.greta) end, "heure du clic hors limites")
  refused("clic d'il y a 8 jours", "Greta", function() return sup(GA, RA1, "present", clock - 8 * 86400, GUID.greta) end, "heure du clic hors limites")
  refused("mon propre perso", "Brindille", function() return sup(GA, RA1, "present", clock - 60, "") end, "c'est un de mes persos")
  refused("chuchoté (guilde seulement)", "Greta", function() return sup(GA, RA1, "present", clock - 60, GUID.greta) end, nil, "WHISPER")
  refused("mon propre message (écho de la guilde)", "Tournicoti", function() return sup(GA, RA1, "present", clock - 60, "") end, nil)
  case("pas de relais ici : appli inactive ou option coupée", function()
    fresh(false)
    hear("Greta", sup(GA, RA1, "present", clock - 60, GUID.greta))
    assert(count() == 0 and journalHas("SUP de Greta ignoré", "Roster Companion inactif"), "appli inactive : ignoré, dit au journal")
    fresh(true)
    ForeverRosterDB.relaying = false
    hear("Greta", sup(GA, RA1, "present", clock - 60, GUID.greta))
    assert(count() == 0 and journalHas("SUP de Greta ignoré", "option coupée"), "option coupée : ignoré, dit au journal")
  end)
  -- Membre de la liste de guilde au GUID vide (relevé sans GUID) : son GUID compte comme inconnu, celui reçu est gardé
  case("officier : GUID vide dans la liste de guilde : compte comme inconnu", function()
    fresh(true)
    local pikou = ForeverRosterDB.guilds[GK].roster.members[4]
    assert(pikou.key == "pikou", "Pikou dans la liste de guilde")
    pikou.guid = ""
    local ok, err = pcall(function()
      hear("Pikou", sup(GA, RA1, "late", clock - 60, GUID.pikou))
      assert(kept("pikou") and kept("pikou").guid == GUID.pikou, "gardé avec le GUID reçu : " .. tostring((Sh.Journal()[#Sh.Journal()] or {}).text))
      assert(not journalHas("SUP de Pikou ignoré"), "pas de refus au journal")
    end)
    pikou.guid = nil
    assert(ok, err)
  end)

  -- Deux SUP de Greta : le clic le plus récent l'emporte ; le même clic redit : SUA de nouveau, rien d'autre
  case("officier : deux SUP, la plus récente", function()
    fresh(true)
    local T = clock - 300
    hear("Greta", sup(GA, RA1, "tentative", T, GUID.greta))
    advance(10)
    hear("Greta", sup(GA, RA1, "late", T + 60, GUID.greta))
    assert(kept("greta").status == "late" and kept("greta").at == T + 60, "clic plus récent gardé")
    local n = #sent
    hear("Greta", sup(GA, RA1, "tentative", T, GUID.greta))
    assert(kept("greta").status == "late" and kept("greta").at == T + 60 and #since(n, "^SUA;") == 0, "clic plus ancien : ignoré")
    local got = kept("greta").got
    advance(10)
    hear("Greta", sup(GA, RA1, "late", T + 60, GUID.greta))
    assert(kept("greta").got == got and #since(n, "^SUA;" .. esc(RA1) .. ";" .. (T + 60) .. "$") == 1 and count() == 1, "même clic redit : SUA de nouveau")
  end)

  -- /reload (déconnexion) : lignes V dans le bloc FRC de Tournicoti ; accusé de l'appli : oubliées, le perso ne repart pas ;
  -- accusé revu : rien ; une inscription arrivée après l'envoi reste
  case("officier : PLAYER_LOGOUT, accusé, accusé revu", function()
    fresh(true)
    local T = clock - 100
    hear("Greta", sup(GA, RA1, "late", T, GUID.greta))
    advance(5)
    hear("Ilyra", sup(GA, RA1, "present", T + 2, ""))
    fire("PLAYER_LOGOUT")
    local b
    for _, x in ipairs(ForeverRosterDB.outbox.blocks) do if x.kind == "frc" and x.key == KEY then b = x end end
    assert(b and b.text:find("\nV;" .. GA .. ";" .. RA1 .. ";late;Greta;" .. GUID.greta .. ";" .. T .. "\n", 1, true)
      and b.text:find("\nV;" .. GA .. ";" .. RA1 .. ";present;Ilyra;" .. GUID.ilyra .. ";" .. (T + 2) .. "\n", 1, true), "bloc FRC de Tournicoti avec les lignes V")
    assert(b.text:find("V;[^\n]*Greta.-\nV;[^\n]*Ilyra"), "lignes V dans l'ordre de réception")
    assert(kept("greta").outKey == KEY and kept("greta").outSig == b.sig and kept("ilyra").outSig == b.sig, "écrites pour l'appli (outKey, outSig)")
    -- Accusé de l'appli (empreinte du bloc)
    ForeverRosterData = { v = 1, at = clock, app = "0.3.1", acks = { [KEY] = b.sig } }
    Cp.Apply()
    assert(count() == 0, "accusé : oubliées")
    assert(E.IsSent(c) and not pending(), "accusé : le perso n'est pas « à envoyer »")
    assert(journalHas("inscription(s) relayée(s) reçue(s) par le site"), "journal : accusé")
    -- Nouvelle inscription, puis le même accusé relu (l'appli le redonne à chaque chargement) : elle reste
    advance(5)
    hear("Jorund", sup(GA, RA1, "absent", clock - 10, GUID.jorund))
    Cp.Apply()
    assert(count() == 1 and kept("jorund") and not kept("jorund").outSig, "accusé revu : rien d'oublié")
    assert(not E.IsSent(c) and pending(), "accusé revu : la nouvelle inscription reste à envoyer")
  end)

  -- Accusé lu sur un autre perso (Brakka a écrit son bloc, puis on se connecte avec Tournicoti) : oubliées, Brakka ne
  -- repart pas
  case("officier : accusé lu sur un autre perso du compte", function()
    fresh(true)
    local T = clock - 100
    hear("Greta", sup(GA, RA1, "late", T, GUID.greta))
    fire("PLAYER_LOGOUT")
    local b
    for _, x in ipairs(ForeverRosterDB.outbox.blocks) do if x.kind == "frc" and x.key == KEY then b = x end end
    assert(b and b.text:find("\nV;", 1, true), "bloc avec la ligne V")
    -- Le même bloc vu comme celui d'un autre perso : Tournicoti n'est plus le perso connecté
    local realName = UnitName
    UnitName = function() return "Brakka" end
    ForeverRosterData = { v = 1, at = clock, app = "0.3.1", acks = { [KEY] = b.sig } }
    Cp.Apply()
    UnitName = realName
    ForeverRosterDB.chars["Brakka-Forever EU"] = nil
    assert(count() == 0 and E.IsSent(c) and not pending(), "oubliées, l'autre perso n'est pas « à envoyer »")
  end)

  -- Ctrl+C de l'export qui les contient : oubliées ; une inscription changée entre-temps reste, à envoyer
  case("officier : Ctrl+C", function()
    fresh(true)
    local T = clock - 100
    hear("Greta", sup(GA, RA1, "late", T, GUID.greta))
    hear("Ilyra", sup(GA, RA1, "present", T, ""))
    local text, inc = E.Build({})
    assert(text:find("\nV;" .. GA .. ";" .. RA1 .. ";late;Greta;", 1, true), "export : ligne V")
    E.MarkSent(inc)
    assert(count() == 0 and E.IsSent(c) and not pending(), "Ctrl+C : oubliées, rien à envoyer")
    hear("Greta", sup(GA, RA1, "late", T + 10, GUID.greta))
    hear("Ilyra", sup(GA, RA1, "present", T + 10, ""))
    text, inc = E.Build({})
    advance(5)
    hear("Ilyra", sup(GA, RA1, "absent", T + 20, ""))
    E.MarkSent(inc)
    assert(count() == 1 and kept("ilyra") and kept("ilyra").status == "absent", "clic changé entre-temps : gardée")
    assert(not E.IsSent(c) and pending(), "clic changé entre-temps : toujours à envoyer")
  end)

  -- Fenêtre « Envoyer au site » : 60 s après la première inscription pas encore écrite ; pas en combat ni en instance ;
  -- au plus une fois par 30 min ; texte (singulier, pluriel, 5 lignes puis « et N autres »)
  case("officier : fenêtre", function()
    fresh(true)
    hear("Greta", sup(GA, RA1, "tentative", clock - 100, GUID.greta))
    advance(30)
    ns.Relay.Tick()
    assert(#asks == 0, "pas avant 60 s")
    advance(30)
    assert(#asks == 1 and asks[1].go == "Envoyer au site", "60 s après : fenêtre « Envoyer au site »")
    local text = asks[1].text
    assert(text:find("1 inscription faite en jeu par la guilde t'a été confiée :", 1, true) and text:find("Greta : Peut-être (Onyxia, " .. ONY_DAY .. ")", 1, true)
      and text:find("L'envoyer au site maintenant ? L'interface se recharge (quelques secondes), puis Roster Companion la transmet.", 1, true), "texte au singulier : " .. text)
    local go = TEXTS["Envoyer au site"]
    assert(go and go:GetText() == "Envoyer au site", "bouton « Envoyer au site »")
    rawget(go, "scripts").OnClick(go)
    assert(reloads == 1, "« Envoyer au site » recharge l'interface")
    -- Sans libellé (Roster Companion, copies épuisées) : « Recharger », comme avant
    local w = keep.askReload("Roster Companion")
    assert(w and w.go:GetText() == "Recharger", "AskReload sans libellé : « Recharger »")
    -- Une nouvelle inscription moins de 30 min après : pas de fenêtre ; 30 min après la première : de nouveau
    advance(60)
    hear("Ilyra", sup(GA, RA1, "present", clock - 10, ""))
    advance(90)
    ns.Relay.Tick()
    assert(#asks == 1, "au plus une fois par 30 min")
    advance(1800)
    ns.Relay.Tick()
    assert(#asks == 2 and asks[2].text:find("2 inscriptions faites en jeu par la guilde t'ont été confiées :", 1, true)
      and asks[2].text:find("Les envoyer au site maintenant ? L'interface se recharge (quelques secondes), puis Roster Companion les transmet.", 1, true), "30 min après : de nouveau, au pluriel")
    -- Combat, instance : pas de fenêtre ; à la sortie, elle vient
    advance(1801)
    S.combat = true
    hear("Jorund", sup(GA, RA1, "absent", clock - 10, GUID.jorund))
    advance(61)
    ns.Relay.Tick()
    assert(#asks == 2, "pas en combat")
    S.combat, S.instance = false, true
    ns.Relay.Tick()
    assert(#asks == 2, "pas en instance")
    S.instance = false
    ns.Relay.Tick()
    assert(#asks == 3, "hors combat et hors instance : fenêtre")
    -- Sept inscriptions : 5 lignes, puis « et 2 autres »
    fresh(true)
    for i, name in ipairs({ "Greta", "Ilyra", "Jorund", "Pikou" }) do hear(name, sup(GA, RA1, "present", clock - 10 * i, name == "Greta" and GUID.greta or "")) end
    ForeverRosterDB.groups[GA].members[#ForeverRosterDB.groups[GA].members + 1] = "Ulric"
    ForeverRosterDB.groups[GA].members[#ForeverRosterDB.groups[GA].members + 1] = "Vesna"
    ForeverRosterDB.groups[GA].members[#ForeverRosterDB.groups[GA].members + 1] = "Wendel"
    for _, name in ipairs({ "Ulric", "Vesna", "Wendel" }) do hear(name, sup(GA, RA1, "late", clock - 5, "")) end
    advance(61)
    local last = asks[#asks] and asks[#asks].text or ""
    local lines = 0
    for _ in last:gmatch("\n[^\n]+ : [^\n]+ %(Onyxia, ") do lines = lines + 1 end
    assert(#asks == 1 and last:find("7 inscriptions faites en jeu par la guilde t'ont été confiées :", 1, true) and lines == 5 and last:find("et 2 autres", 1, true), "5 lignes puis « et 2 autres » : " .. last)
  end)

  -- Onglet Synchro (s'il y en a) et onglet Options (deux réglages sous le partage)
  case("officier : onglets Synchro et Options", function()
    fresh(true)
    run("synchro")
    local p = ns.UI.pages.synchro
    assert(p.relay and (p.relay:GetText() or "") == "" and not p.relaySend:IsShown(), "rien de gardé : pas de ligne")
    hear("Greta", sup(GA, RA1, "late", clock - 10, GUID.greta))
    run("synchro")
    assert(p.relay:GetText():find("Relais : 1 inscription confiée par la guilde, envoyée au site au prochain /reload.", 1, true) and p.relaySend:IsShown(), "une : au singulier, « Envoyer maintenant »")
    hear("Ilyra", sup(GA, RA1, "late", clock - 10, ""))
    run("synchro")
    assert(p.relay:GetText():find("Relais : 2 inscriptions confiées par la guilde, envoyées au site au prochain /reload.", 1, true), "deux : au pluriel")
    local before = reloads
    rawget(p.relaySend, "scripts").OnClick(p.relaySend)
    assert(reloads == before + 1, "« Envoyer maintenant » recharge l'interface")
    -- Options : sous le partage, « Confier… » et « Transmettre… », activés d'office ; coupés et remis
    local all = rows("options")
    local share, confide, relay
    for i, r in ipairs(all) do
      if r.text:find("Partager les données du site", 1, true) then share = i end
      if r.text:find("Confier mes inscriptions faites en jeu à un officier qui a Roster Companion", 1, true) then confide = i end
      if r.text:find("Transmettre au site les inscriptions et les duels de la guilde", 1, true) then relay = i end
    end
    assert(share and confide == share + 1 and relay == share + 2, "deux réglages sous le partage")
    -- Interrupteurs (1.7) : le bouton dit l'état
    assert(all[confide].buttons[1][1] == "Activé" and all[confide].text:find("Seulement sans l'appli. Coupé : elles partent avec ton export.", 1, true)
      and all[relay].buttons[1][1] == "Activé" and all[relay].text:find("Officiers avec Roster Companion.", 1, true), "activés d'office, avec leur aide")
    all[relay].buttons[1][3]()
    assert(ForeverRosterDB.relaying == false and not ns.Relay.RelayOn() and not ns.Relay.Eligible(), "relais coupé")
    row("options", "Confier mes inscriptions").buttons[1][3]()
    assert(ForeverRosterDB.confide == false and not ns.Relay.ConfideOn(), "confier coupé")
    local off = row("options", "Transmettre au site les inscriptions et les duels de la guilde")
    assert(off and off.buttons[1][1] == "Coupé" and row("options", "Confier mes inscriptions").buttons[1][1] == "Coupé", "affichés coupés")
    row("options", "Transmettre au site les inscriptions et les duels de la guilde").buttons[1][3]()
    row("options", "Confier mes inscriptions").buttons[1][3]()
    assert(ForeverRosterDB.relaying == nil and ForeverRosterDB.confide == nil, "remis (réglages par défaut)")
  end)

  -- RLY : 30 à 50 s après la connexion (groupes où je suis officier) ; une fois quand l'appli est vue pendant la session
  case("officier : RLY", function()
    fresh(true)
    local n, t0 = #sent, clock
    fire("PLAYER_LOGIN")
    advance(29)
    assert(#since(n, "^RLY") == 0, "pas avant 30 s")
    advance(21)
    local r = since(n, "^RLY")
    assert(#r == 1 and r[1].msg == "RLY;" .. GA and r[1].dist == "GUILD" and r[1].t - t0 >= 30 and r[1].t - t0 <= 50, "RLY;<groupes où je suis officier> sur la guilde, 30 à 50 s après")
    ns.Relay.Tick()
    assert(#since(n, "^RLY") == 1, "une fois")
    -- Connexion sans l'appli : rien ; l'appli vue ensuite (actualisation) : une annonce, une seule
    fresh(false)
    n = #sent
    fire("PLAYER_LOGIN")
    advance(60)
    assert(#since(n, "^RLY") == 0, "appli inactive : pas de RLY")
    ForeverRosterDB.companion.seen = clock
    ns.Relay.Tick()
    ns.Relay.Tick()
    assert(#since(n, "^RLY;" .. esc(GA) .. "$") == 1, "appli vue pendant la session : une annonce")
    -- Officier de rien : rien
    fresh(true)
    ForeverRosterDB.groups[GA].officers = { "Brakka" }
    n = #sent
    fire("PLAYER_LOGIN")
    advance(60)
    ForeverRosterDB.groups[GA].officers = { "Tournicoti", "Brakka" }
    assert(#since(n, "^RLY") == 0, "officier d'aucun groupe : pas de RLY")
  end)

  -- Joueur sans l'appli : clic → SUP sur la guilde (1 à 3 s) ; SUA → « confiée à Brakka »
  case("joueur : clic, SUP, SUA, « confiée à Brakka »", function()
    fresh(false)
    assert(ns.Relay and ns.Relay.CanConfide() and not ns.Relay.Eligible(), "peut confier, pas de relais")
    local n = #sent
    G.SignUp(GA, RA1, "present", ONY)
    local s = c.signups[RA1]
    assert(G.SignupState(s) == "waiting", "état : en attente d'un officier")
    local r = row("raids", "Onyxia|r")
    -- L'export reste une voie : le texte le dit (« ou avec ton export »)
    -- 1.7 : pastille courte, le détail au survol
    assert(r and r.text:find("en jeu : Présent, en attente d'un officier|r", 1, true)
      and r.tip == "en jeu : Présent, aucun officier avec l'appli en ligne : elle partira dès qu'il y en aura un, ou avec ton export", "onglet Raids : en attente : " .. tostring(r and r.text))
    assert(row("raids", "Inscription de Tournicoti : sans Roster Companion, elle est confiée à un officier qui a l'appli (ou part avec ton export)."), "ligne des groupes")
    advance(0.9)
    assert(#since(n, "^SUP") == 0, "pas avant 1 s")
    advance(2.2)
    local m = since(n, "^SUP")
    assert(#m == 1 and m[1].msg == sup(GA, RA1, "present", s.at, "Player-4321-00000001") and m[1].dist == "GUILD", "SUP sur la guilde : " .. tostring(m[1] and m[1].msg))
    -- SUA d'un autre clic, sur la guilde : rien
    hear("Brakka", "SUA;" .. RA1 .. ";" .. (s.at - 1), "WHISPER")
    hear("Brakka", "SUA;" .. RA1 .. ";" .. s.at, "GUILD")
    assert(not s.confided, "SUA d'un autre clic ou pas chuchoté : ignoré")
    hear("Brakka", "SUA;" .. RA1 .. ";" .. s.at, "WHISPER")
    assert(s.confided and s.confided.by == "Brakka" and s.confided.at == time() and G.SignupState(s) == "confided", "confiée à Brakka")
    -- Un autre officier du groupe répond aussi : le premier SUA reçu reste
    ForeverRosterDB.groups[GA].officers = { "Tournicoti", "Brakka", "Kaeldra" }
    hear("Kaeldra", "SUA;" .. RA1 .. ";" .. s.at, "WHISPER")
    ForeverRosterDB.groups[GA].officers = { "Tournicoti", "Brakka" }
    assert(s.confided.by == "Brakka", "le premier SUA reçu")
    r = row("raids", "Onyxia|r")
    assert(r.text:find("en jeu : Présent, confiée à Brakka|r", 1, true) and r.tip:find("confiée à Brakka : part au site à son prochain /reload", 1, true), "onglet Raids : confiée : " .. r.text)
    assert(journalHas("Brakka", "confiée"), "journal : confiée")
    -- Le copier-coller marche toujours : la ligne S part avec l'export
    assert(E.Build({}):find("\nS;" .. GA .. ";" .. RA1 .. ";present\n", 1, true), "ligne S dans l'export")
    -- Nouveau clic : plus confiée, nouveau SUP
    advance(10)
    n = #sent
    G.SignUp(GA, RA1, "late", ONY)
    assert(not c.signups[RA1].confided and G.SignupState(c.signups[RA1]) == "waiting", "nouveau clic : plus confiée")
    advance(3.1)
    assert(#since(n, "^SUP;" .. esc(GA) .. ";" .. esc(RA1) .. ";late;") == 1, "nouveau clic : nouveau SUP")
  end)

  -- SUA : accepté seulement d'un officier du groupe de l'inscription (ligne O) ; d'un simple membre, ou d'un officier d'un
  -- autre groupe seulement : ignoré, noté au journal
  case("joueur : SUA d'un simple membre ignoré, d'un officier accepté", function()
    fresh(false)
    local keepGB = ForeverRosterDB.groups[GB].officers
    local ok, err = pcall(function()
      G.SignUp(GA, RA1, "present", ONY)
      advance(5)
      local s = c.signups[RA1]
      hear("Greta", "SUA;" .. RA1 .. ";" .. s.at, "WHISPER")
      assert(not s.confided and G.SignupState(s) == "waiting", "SUA d'un simple membre : ignoré")
      assert(journalHas("SUA de Greta ignoré", "Les Veilleurs"), "journal : SUA d'un simple membre : " .. tostring((Sh.Journal()[#Sh.Journal()] or {}).text))
      ForeverRosterDB.groups[GB].officers = { "Brakka", "Ulric" }
      hear("Ulric", "SUA;" .. RA1 .. ";" .. s.at, "WHISPER")
      assert(not s.confided and journalHas("SUA de Ulric ignoré"), "SUA d'un officier d'un autre groupe : ignoré")
      hear("Brakka", "SUA;" .. RA1 .. ";" .. s.at, "WHISPER")
      assert(s.confided and s.confided.by == "Brakka" and G.SignupState(s) == "confided", "SUA d'un officier du groupe : accepté")
    end)
    ForeverRosterDB.groups[GB].officers = keepGB
    assert(ok, err)
  end)

  -- Confiée (ou proposée par SUP), puis retour au statut du site : pas annulée, elle repart (l'officier a peut-être déjà
  -- l'autre statut, comme une inscription en route : 1.5.4)
  case("joueur : retour au statut du site après un SUP : repart", function()
    fresh(false)
    local r = ForeverRosterDB.groups[GA].raids[1]
    r.status, r.char = "absent", "Tournicoti"
    G.SignUp(GA, RA1, "present", ONY)
    advance(5)
    local n = #sent
    G.SignUp(GA, RA1, "absent", ONY)
    local s = c.signups[RA1]
    advance(5)
    r.status, r.char = nil, nil
    assert(s and s.status == "absent" and s.inflight, "statut du site remis : gardée, en route")
    assert(#since(n, "^SUP;" .. esc(GA) .. ";" .. esc(RA1) .. ";absent;") == 1, "statut du site remis : SUP")
  end)

  -- RLY entendu : renvoi des inscriptions pas encore confiées (2 à 6 s), au plus une fois par minute ; connexion : 40 à 60 s
  -- après, celles pas confiées ou confiées depuis plus de 6 h ; 10 SUP au plus d'un coup
  case("joueur : RLY et connexion", function()
    fresh(false)
    G.SignUp(GA, RA1, "present", ONY)
    G.SignUp(GB, RB1, "tentative", ONY)
    advance(5)
    hear("Brakka", "SUA;" .. RA1 .. ";" .. c.signups[RA1].at, "WHISPER")
    local n = #sent
    hear("Brakka", "RLY;" .. GA, "GUILD")
    advance(10)
    assert(#since(n, "^SUP") == 0, "RLY d'un groupe sans inscription à confier : rien")
    hear("Brakka", "RLY;" .. GA .. "," .. GB, "GUILD")
    advance(1.9)
    assert(#since(n, "^SUP") == 0, "pas avant 2 s")
    advance(4.2)
    local m = since(n, "^SUP")
    assert(#m == 1 and m[1].msg:find("^SUP;" .. esc(GB) .. ";"), "RLY : renvoi de celle pas confiée seulement")
    hear("Brakka", "RLY;" .. GB, "GUILD")
    advance(10)
    assert(#since(n, "^SUP") == 1, "au plus une fois par minute")
    hear("Brakka", "RLY;" .. GB, "WHISPER")
    advance(60)
    hear("Ulric", "RLY;" .. GB, "WHISPER")
    advance(10)
    assert(#since(n, "^SUP") == 1, "RLY chuchoté : ignoré")
    -- Connexion : 40 à 60 s après, celles pas confiées
    n = #sent
    local t0 = clock
    fire("PLAYER_LOGIN")
    advance(39)
    assert(#since(n, "^SUP") == 0, "pas avant 40 s")
    advance(21)
    m = since(n, "^SUP")
    assert(#m == 1 and m[1].msg:find(RB1, 1, true) and m[1].t - t0 >= 40 and m[1].t - t0 <= 60, "connexion : celle pas confiée")
    -- Confiée depuis plus de 6 h : de nouveau
    advance(6 * 3600 + 60)
    n = #sent
    fire("PLAYER_LOGIN")
    advance(60)
    assert(#since(n, "^SUP") == 2, "confiée depuis plus de 6 h : de nouveau")
    -- 10 SUP au plus d'un coup
    fresh(false)
    for i = 1, 12 do c.signups[string.format("r%02d", i)] = { group = GZ, status = "present", time = ONY, at = clock - i } end
    n = #sent
    fire("PLAYER_LOGIN")
    advance(60)
    assert(#since(n, "^SUP") == 10, "10 SUP au plus : " .. #since(n, "^SUP"))
  end)

  -- Jamais de SUP : appli active ici (la ligne S part par l'appli), option coupée, pas en guilde
  case("joueur : appli active ici, option coupée, pas de guilde : aucun SUP", function()
    -- Témoin : sans l'appli, en guilde, option activée : le clic part (SUP)
    fresh(false)
    local n = #sent
    G.SignUp(GA, RA1, "present", ONY)
    advance(10)
    assert(#since(n, "^SUP") == 1, "témoin : SUP envoyé")
    fresh(true)
    n = #sent
    G.SignUp(GA, RA1, "present", ONY)
    fire("PLAYER_LOGIN")
    advance(60)
    assert(#since(n, "^SUP") == 0 and G.SignupState(c.signups[RA1]) == "todo", "appli active : aucun SUP")
    assert(row("raids", "Inscription de Tournicoti : elle part au site au prochain /reload"), "ligne des groupes avec l'appli : comme avant")
    fresh(false)
    ForeverRosterDB.confide = false
    n = #sent
    G.SignUp(GA, RA1, "present", ONY)
    fire("PLAYER_LOGIN")
    advance(60)
    hear("Brakka", "RLY;" .. GA, "GUILD")
    advance(10)
    assert(#since(n, "^SUP") == 0 and G.SignupState(c.signups[RA1]) == "todo", "option coupée : aucun SUP")
    local r = row("raids", "Onyxia|r")
    assert(r.text:find("en jeu : Présent, part avec ton prochain export", 1, true) and row("raids", "Inscription de Tournicoti, envoyée au site avec l'export."), "option coupée : textes d'avant")
    fresh(false)
    S.guild = false
    n = #sent
    G.SignUp(GA, RA1, "present", ONY)
    advance(10)
    assert(#since(n, "^SUP") == 0, "pas de guilde : aucun SUP")
  end)

  -- Ménage : reçue il y a plus de 7 jours, ou raid passé depuis plus de 24 h ; 200 au plus (la plus ancienne reçue sort)
  case("officier : ménage et 200 au plus", function()
    fresh(true)
    hear("Greta", sup(GA, RA1, "late", clock - 10, GUID.greta))
    ForeverRosterDB.relayed["vieux|" .. RA1] = { group = GA, raid = RA1, status = "present", at = clock - 8 * 86400, name = "Vieux", guid = "", got = clock - 8 * 86400, from = "Vieux" }
    ForeverRosterDB.relayed["passe|" .. RA2] = { group = GA, raid = RA2, status = "present", at = clock - 3 * 86400, name = "Passe", guid = "", got = clock - 100, from = "Passe" }
    ns.Relay.Tick()
    assert(count() == 1 and kept("greta"), "ménage : reçue il y a plus de 7 j, raid passé depuis plus de 24 h")
    for i = 1, 199 do
      ForeverRosterDB.relayed["x" .. i .. "|" .. RA1] = { group = GA, raid = RA1, status = "present", at = clock - 10, name = "X" .. i, guid = "", got = clock - 1000 + i, from = "X" .. i }
    end
    hear("Ilyra", sup(GA, RA1, "present", clock - 5, ""))
    assert(count() == 200 and kept("ilyra") and kept("greta") and not kept("x1"), "200 au plus : la plus ancienne reçue sort")
    local lines = ns.Relay.Lines()
    assert(#lines == 60 and lines[1][1] == "V" and lines[1][5] == "X2", "60 lignes V au plus par bloc, les plus anciennes reçues d'abord")
  end)

  -- Remise en place
  time, GetTime, C_Timer, C_ChatInfo, IsInGuild, InCombatLockdown = keep.time, keep.GetTime, keep.C_Timer, keep.C_ChatInfo, keep.IsInGuild, keep.InCombatLockdown
  IsInInstance, UnitGUID, GetServerTime, ReloadUI, ForeverRosterData, Sh.random = keep.IsInInstance, keep.UnitGUID, keep.GetServerTime, keep.ReloadUI, keep.data, keep.random
  ns.UI.AskReload = keep.askReload
  ForeverRosterDB.chars, ForeverRosterDB.groups, ForeverRosterDB.lastLoad, ForeverRosterDB.companion = keep.chars, keep.groups, keep.lastLoad, keep.companion
  ForeverRosterDB.guilds, ForeverRosterDB.tab, ForeverRosterDB.raidLogs, ForeverRosterDB.handover = keep.guilds, keep.tab, keep.raidLogs, keep.handover
  ForeverRosterDB.noRecord, ForeverRosterDB.outbox = keep.noRecord, keep.outbox
  ForeverRosterDB.relayed, ForeverRosterDB.confide, ForeverRosterDB.relaying = nil, nil, nil
  c.signups, c.snapshot, c.sentSig, c.sentAt, c.ackSig, c.guild = keep.signups, keep.snapshot, keep.sentSig, keep.sentAt, keep.ackSig, keep.guild
  Sh.Reset()
  assert(#failed == 0, "section 8 octies :\n  " .. table.concat(failed, "\n  "))
  local errs = {}
  for _, l in ipairs(printed) do if l:find("erreur") then errs[#errs + 1] = l end end
  assert(errors() == errorsBefore and failures == 0, "relais sans erreur : " .. tostring(errs[#errs]))
end
relaying()

-- 8 nonies. /fr partage (1.6.3) : fenêtre de diagnostic (pas d'onglet), texte brut à copier. Une ligne par groupe chargé
-- (origine, version, signée par le site ou pourquoi pas, liste des inscrits), une ligne de réglages (partage, confier, relais
-- et pourquoi pas), puis le journal de la session. Mêmes données que l'onglet Synchro (Group.Origins), mêmes textes traduits.
local function diagnostic()
  local G, Sh, U = ns.Group, ns.Share, ns.UI
  local keep = { time = time, GetTime = GetTime, C_Timer = C_Timer, IsInGuild = IsInGuild, random = Sh.random, groups = ForeverRosterDB.groups,
    companion = ForeverRosterDB.companion, share = ForeverRosterDB.share, confide = ForeverRosterDB.confide, relaying = ForeverRosterDB.relaying,
    skin = ForeverRosterDB.skin, lang = ForeverRosterDB.lang }
  local errorsBefore = errors()
  local clock = 1796000000
  time = function() return clock end
  GetTime = function() return clock end
  C_Timer = { After = function() end, NewTicker = function() return {} end } -- l'annonce prévue par un SHW entendu n'a pas lieu
  Sh.random = function() return 0.5 end
  local S = { guild = true }
  IsInGuild = function() return S.guild end
  ForeverRosterDB.groups, ForeverRosterDB.share, ForeverRosterDB.confide, ForeverRosterDB.relaying = {}, nil, nil, nil
  ForeverRosterDB.companion = { seen = nil }
  Sh.Reset()
  assert(loadfile("addon/tests/fixtures/SiteKeyTest.lua"))("ForeverRoster", ns)
  local function hhmm(t) return date("%d/%m %H:%M", t) end
  local failed = {}
  local function case(name, fn)
    local ok, err = pcall(fn)
    if not ok then failed[#failed + 1] = name .. " : " .. tostring(err) end
  end
  -- La fenêtre ouverte par la commande : son texte (à copier), ses boutons
  local function opened(cmd)
    run(cmd)
    local w = U.ShareWindow and U.ShareWindow()
    assert(w and w:IsShown(), "/fr " .. cmd .. " : fenêtre du diagnostic ouverte")
    return w, w.box:GetText()
  end
  local function has(text, part) assert(text:find(part, 1, true), "texte attendu : « " .. part .. " » dans\n" .. text) end
  local function hasNot(text, part) assert(not text:find(part, 1, true), "texte inattendu : « " .. part .. " » dans\n" .. text) end
  local f = assert(io.open("addon/tests/sample.frg")) local SAMPLE = f:read("*a") f:close()
  local VEILLEURS = assert(SAMPLE:match("(FRG;.-\nEND;%d+)"), "sample.frg : premier groupe")
  local AT = tonumber(VEILLEURS:match("^FRG;1;[^;]*;(%d+);"))
  local GV = VEILLEURS:match("^FRG;1;([^;]*);")
  local GA, GR = "6a0f3c1e-0000-4000-8000-0000000000d1", "6a0f3c1e-0000-4000-8000-0000000000d2"

  -- Rien de chargé, journal vide : trois lignes
  case("rien de chargé, journal vide", function()
    local w, t = opened("partage")
    has(t, "Aucun groupe chargé.")
    has(t, "Partage : activé · Confier mes inscriptions : activé (pas d'appli ici) · Relais : non (pas d'appli ici, pas officier)")
    has(t, "Rien dans le journal de cette session.")
    assert(not printed[#printed]:find("/fr partage", 1, true), "la commande n'affiche pas l'aide")
    assert(w.box:GetText() == t and TEXTS["Copier"] and TEXTS["Fermer"], "boutons Copier et Fermer")
  end)

  -- Un groupe signé avec la liste des inscrits (sample.frg), un groupe collé sans signature ni liste, un groupe sans raid
  assert(G.Load(VEILLEURS, false, true))
  assert(G.Load(table.concat({ "FRG;1;" .. GA .. ";" .. AT .. ";Les Autres", "R;6a0f3c1e-0000-4000-8000-0000000000d3;" .. (AT + 86400) .. ";Zul'Gurub;;;journal", "M;Tournicoti", "END;1" }, "\n"), false, true))
  assert(G.Load(table.concat({ "FRG;1;" .. GR .. ";" .. AT .. ";Les Retardataires", "M;Tournicoti", "END;0" }, "\n"), false, true))
  ForeverRosterDB.groups[GA].origin = { from = "Greta", at = clock - 600 }
  ForeverRosterDB.groups[GR].origin = { at = clock - 3600, companion = true }
  case("une ligne par groupe : origine, version, signature, liste des inscrits", function()
    local _, t = opened("partage")
    local when, at = hhmm(clock), hhmm(AT)
    has(t, "Les Veilleurs : collées le " .. when .. " · version du " .. at .. " · signée par le site · liste des inscrits : oui")
    has(t, "Les Autres : reçues de Greta le " .. hhmm(clock - 600) .. " · version du " .. at .. " · non partagée : pas de signature du site · liste des inscrits : non")
    has(t, "Les Retardataires : chargées par Roster Companion le " .. hhmm(clock - 3600) .. " · version du " .. at .. " · non partagée : pas de signature du site · liste des inscrits : sans raid")
    -- Dans l'ordre des noms, avant les réglages
    local a, r, v, s = t:find("Les Autres", 1, true), t:find("Les Retardataires", 1, true), t:find("Les Veilleurs", 1, true), t:find("Partage : ", 1, true)
    assert(a < r and r < v and v < s, "groupes par nom, puis les réglages")
    hasNot(t, "Aucun groupe chargé.")
    -- L'onglet Synchro garde ses textes (Group.Origins)
    local origins = table.concat(G.Origins(), "\n")
    has(origins, "Les Autres : reçues de Greta le " .. hhmm(clock - 600) .. " · non partagées : pas signées par le site")
  end)
  case("clé du site inconnue", function()
    local key = ns.SITE_KEYS.a3de5db8
    ns.SITE_KEYS.a3de5db8 = nil
    local ok, t = pcall(function() local _, x = opened("partage") return x end)
    ns.SITE_KEYS.a3de5db8 = key
    assert(ok, t)
    has(t, "Les Veilleurs : collées le " .. hhmm(clock) .. " · version du " .. hhmm(AT) .. " · non partagée : clé du site inconnue · liste des inscrits : oui")
  end)

  -- Réglages : appli active et officier, puis chaque réglage coupé, puis hors guilde
  case("réglages : appli active, officier d'un groupe chargé : relais oui", function()
    ForeverRosterDB.companion = { seen = clock }
    ForeverRosterDB.groups[GV].officers = { "Brakka", "Tournicoti" }
    local _, t = opened("partage")
    has(t, "Partage : activé · Confier mes inscriptions : activé (appli active ici) · Relais : oui")
    hasNot(t, "Relais : oui (")
    ForeverRosterDB.groups[GV].officers = { "Brakka" }
    _, t = opened("partage")
    has(t, "Relais : non (pas officier)")
  end)
  case("réglages : partage, confier et relais coupés ; pas en guilde", function()
    ForeverRosterDB.companion = { seen = clock }
    ForeverRosterDB.groups[GV].officers = { "Tournicoti" }
    ForeverRosterDB.share, ForeverRosterDB.confide, ForeverRosterDB.relaying = false, false, false
    local _, t = opened("partage")
    has(t, "Partage : coupé · Confier mes inscriptions : coupé (appli active ici) · Relais : non (coupé)")
    -- Une signature qui manque reste dite quand le partage est coupé (le diagnostic dit ce qui est, pas ce qui part)
    has(t, "Les Veilleurs : collées le " .. hhmm(clock) .. " · version du " .. hhmm(AT) .. " · signée par le site")
    ForeverRosterDB.share, ForeverRosterDB.confide, ForeverRosterDB.relaying = nil, nil, nil
    S.guild = false
    _, t = opened("partage")
    has(t, "Relais : non (pas en guilde)")
    S.guild = true
    ForeverRosterDB.companion = { seen = nil }
    ForeverRosterDB.groups[GV].officers = { "Brakka" }
    _, t = opened("partage")
    has(t, "Confier mes inscriptions : activé (pas d'appli ici) · Relais : non (pas d'appli ici, pas officier)")
  end)

  -- Heure du serveur (GetServerTime, qui date les clics) : son décalage avec l'horloge du PC (time()), ou absente ; une
  -- ligne juste après les réglages
  case("heure du serveur : décalage avec l'horloge du PC, ou absente", function()
    local keepST = GetServerTime
    local ok, err = pcall(function()
      GetServerTime = nil
      local _, t = opened("partage")
      has(t, "\nHeure du serveur : absente (horloge du PC utilisée)\n")
      assert(t:find("Relais : ", 1, true) < t:find("Heure du serveur", 1, true), "après la ligne des réglages")
      GetServerTime = function() return clock + 3 end
      _, t = opened("partage")
      has(t, "\nHeure du serveur : décalage de 3 s avec l'horloge du PC\n")
      GetServerTime = function() return clock - 42 end
      _, t = opened("partage")
      has(t, "\nHeure du serveur : décalage de -42 s avec l'horloge du PC\n")
      GetServerTime = function() error("pas prêt") end
      _, t = opened("partage")
      has(t, "\nHeure du serveur : absente (horloge du PC utilisée)\n")
      GetServerTime = function() return "tard" end
      _, t = opened("partage")
      has(t, "\nHeure du serveur : absente (horloge du PC utilisée)\n")
    end)
    GetServerTime = keepST
    assert(ok, err)
  end)

  -- Journal de la session (Share.lua), du plus ancien au plus récent : « hh:mm:ss  texte »
  case("journal : une ligne par entrée, la plus ancienne d'abord", function()
    Sh.Reset()
    local t0 = clock
    Sh.OnMessage("Greta-Forever EU", "SHW;FRG", "GUILD")
    clock = clock + 7
    Sh.OnMessage("Greta-Forever EU", "SHW;FRG", "GUILD")
    local _, t = opened("partage")
    local first = date("%H:%M:%S", t0) .. "  SHW de Greta sur GUILD : j'annonce mes groupes dans quelques secondes, si personne ne vient de le faire."
    local second = date("%H:%M:%S", t0 + 7) .. "  SHW de Greta sur GUILD : ignoré, déjà répondu il y a moins de 5 min."
    has(t, first)
    has(t, second)
    assert(t:find(first, 1, true) < t:find(second, 1, true), "la plus ancienne d'abord")
    assert(t:sub(-#second) == second, "le journal finit le texte")
    hasNot(t, "Rien dans le journal de cette session.")
    clock = t0
  end)

  -- Fenêtre : « Copier » sélectionne tout et donne le focus ; la frappe ne change pas le texte ; « Fermer » ; alias ; rouverte ; habillage
  case("fenêtre : Copier, frappe, Fermer, alias share, habillage", function()
    local w, t = opened("share")
    local focused, selected = 0, 0
    w.box.SetFocus = function() focused = focused + 1 end
    w.box.HighlightText = function() selected = selected + 1 end
    local copyBtn = TEXTS["Copier"]
    assert(copyBtn, "bouton Copier")
    rawget(copyBtn, "scripts").OnClick(copyBtn)
    assert(focused == 1 and selected == 1, "Copier : focus et tout sélectionné")
    w.box:SetText("frappe")
    rawget(w.box, "scripts").OnTextChanged(w.box, true)
    assert(w.box:GetText() == t, "la frappe ne change pas le texte")
    local closeBtn = TEXTS["Fermer"]
    rawget(closeBtn, "scripts").OnClick(closeBtn)
    assert(not w:IsShown(), "Fermer")
    local w2 = opened("partage")
    assert(w2 == w and w2:IsShown(), "rouverte : la même fenêtre")
    ForeverRosterDB.skin = "site"
    local w3 = opened("partage")
    assert(w3 ~= w and w3.skin and not w:IsShown(), "habillage du site : nouvelle fenêtre")
    ForeverRosterDB.skin = keep.skin
    w3:Hide()
    run("aide")
    local helped = false
    for _, line in ipairs(printed) do if line:find("/fr partage : ce que l'addon a reçu, partagé, confié ou relayé pendant la session", 1, true) then helped = true end end
    assert(helped, "ligne dans l'aide de /fr")
  end)
  case("anglais : mêmes lignes, traduites", function()
    ForeverRosterDB.lang = "en"
    local keepST = GetServerTime
    GetServerTime = nil
    local ok, t = pcall(function() local _, x = opened("share") return x end)
    GetServerTime = function() return clock + 3 end
    local ok2, t2 = pcall(function() local _, x = opened("share") return x end)
    ForeverRosterDB.lang, GetServerTime = keep.lang, keepST
    assert(ok, t)
    assert(ok2, t2)
    has(t, "\nServer time: missing (PC clock used)\n")
    has(t2, "\nServer time: 3 s offset from the PC clock\n")
    has(t, "Les Veilleurs: pasted on " .. hhmm(clock) .. " · version of " .. hhmm(AT) .. " · signed by the website · sign-up list: yes")
    has(t, "Les Retardataires: loaded by Roster Companion on " .. hhmm(clock - 3600) .. " · version of " .. hhmm(AT) .. " · not shared: no website signature · sign-up list: no raid")
    has(t, "Sharing: on · Hand over my sign-ups: on (no app here) · Relay: no (no app here, not an officer)")
    has(t, "  SHW de Greta sur GUILD : j'annonce mes groupes") -- le journal garde la langue du moment où la ligne a été écrite
  end)

  -- Remise en place
  time, GetTime, C_Timer, IsInGuild, Sh.random = keep.time, keep.GetTime, keep.C_Timer, keep.IsInGuild, keep.random
  ForeverRosterDB.groups, ForeverRosterDB.companion, ForeverRosterDB.share = keep.groups, keep.companion, keep.share
  ForeverRosterDB.confide, ForeverRosterDB.relaying, ForeverRosterDB.skin, ForeverRosterDB.lang = keep.confide, keep.relaying, keep.skin, keep.lang
  Sh.Reset()
  assert(#failed == 0, "section 8 nonies :\n  " .. table.concat(failed, "\n  "))
  assert(errors() == errorsBefore and failures == 0, "diagnostic sans erreur")
end
diagnostic()

-- 8 decies. Demandes de retrait à la banque (BankRequests.lua, addon 1.6.4) : lignes Q (demandes en cours) et H (banquiers) du
-- FRG. Quand la banque de guilde s'ouvre et que mon perso est dans la ligne O (officiers) ou H (banquiers) d'un groupe qui a
-- des demandes, une petite fenêtre « Demandes de retrait (N) » s'ouvre à côté : qui, objet (lien), quantité, onglet (d'après
-- le relevé de la banque en cours), étape ; lecture seule. Un simple membre n'a rien ; en combat ou pendant une rencontre,
-- la fenêtre attend la fin ; fermée avec la banque, ou par le joueur (pas rouverte avant la prochaine ouverture). Guilde,
-- banque et groupe simulés ; la fiche de guilde de la section 8 quinquies est mise de côté et remise en place à la fin.
local function bankRequests()
  local B = ns.BankRequests
  assert(B and B.Window and B.Check, "BankRequests.lua chargé")
  local c0 = ns.charDB()
  local keep = { time = time, UnitName = UnitName, InCombatLockdown = InCombatLockdown, IsInGuild = IsInGuild, GetGuildInfo = GetGuildInfo, C_Timer = C_Timer,
    groups = ForeverRosterDB.groups, guilds = ForeverRosterDB.guilds, guild = c0.guild, skin = ForeverRosterDB.skin, lastLoad = ForeverRosterDB.lastLoad,
    tab = ForeverRosterDB.tab, raidLogs = ForeverRosterDB.raidLogs, chars = ForeverRosterDB.chars }
  ForeverRosterDB.groups, ForeverRosterDB.guilds, ForeverRosterDB.raidLogs = {}, {}, {}
  local charKeys = {}
  for k in pairs(keep.chars) do charKeys[#charKeys + 1] = k end
  table.sort(charKeys)
  local before, sentBefore, saidBefore = errors(), #sent, #said
  local function quiet(what) assert(errors() == before and failures == 0, what .. " : " .. tostring(printed[#printed])) end

  local base = os.time({ year = 2026, month = 11, day = 5, hour = 21, min = 0 })
  time = function() return base end
  local S = { combat = false, me = "Tournicoti", silent = false }
  UnitName = function() return S.me end
  -- Joueur connecté : un autre perso du compte compte aussi (Group.MyChars lit les persos relevés par l'addon, ForeverRosterDB.chars).
  -- Chaque joueur simulé a donc son propre compte, avec seulement les persos donnés ; Tournicoti garde les fiches de la sauvegarde.
  -- La sauvegarde de départ est remise en place à la fin : aucun perso simulé n'y reste.
  local function as(name, ...)
    S.me = name
    if name == "Tournicoti" and select("#", ...) == 0 then ForeverRosterDB.chars = keep.chars return end
    ForeverRosterDB.chars = {}
    for _, other in ipairs({ name, ... }) do ForeverRosterDB.chars[other .. "-Forever EU"] = { recipes = {} } end
  end
  InCombatLockdown = function() return S.combat end
  IsInGuild = function() return true end
  GetGuildInfo = function(unit) if unit == "player" then return "Les Lanternes", "Officier", 1 end end
  -- Banque : « Consommables » et « Matériaux » visibles, « Officiers » non (rang)
  local function link(id) return "|cffffffff|Hitem:" .. id .. "::::::::60:::::|h[Objet " .. id .. "]|h|r" end
  local TABS = { { "Consommables", true }, { "Matériaux", true }, { "Officiers", false } }
  local BANK = {
    { [1] = { 13446, 20 } },                                   -- Consommables : Major Healing Potion ×20
    { [2] = { 13446, 14 }, [3] = { 8170, 14 }, [5] = { 10940, 20 } }, -- Matériaux : potions ×14, Rugged Leather, Strange Dust
    { [1] = { 2589, 5 } },                                     -- Officiers (pas visible) : Linen Cloth
  }
  GetNumGuildBankTabs = function() return #TABS end
  GetGuildBankTabInfo = function(tab) local t = TABS[tab] if t then return t[1], 134400, t[2], t[2], 0, 0, false end end
  QueryGuildBankTab = function() if not S.silent then fire("GUILDBANKBAGSLOTS_CHANGED") end end
  GetGuildBankItemLink = function(tab, slot) local x = BANK[tab] and BANK[tab][slot] return x and link(x[1]) end
  GetGuildBankItemInfo = function(tab, slot) local x = BANK[tab] and BANK[tab][slot] if x then return 133000, x[2], false, false, 1 end end
  GetGuildBankMoney = function() return 1000 end
  QueryGuildBankLog = function() if not S.silent then fire("GUILDBANKLOG_UPDATE") end end
  GetNumGuildBankTransactions, GetNumGuildBankMoneyTransactions = function() return 0 end, function() return 0 end
  Enum.PlayerInteractionType = { GuildBanker = 10 }

  local GID = "4f1e2d3c-b4a5-4697-8a7b-6c5d4e3f2a1b"
  local Q = {
    "Q;0b5a1c2d-0000-4000-8000-000000000001;Nessa;8170;10;pending;",
    "Q;0b5a1c2d-0000-4000-8000-000000000002;Vex;10940;5;prepared;Kaeldra",
    "Q;0b5a1c2d-0000-4000-8000-000000000003;Pikou;13446;20;pending;",
    "Q;0b5a1c2d-0000-4000-8000-000000000004;Zed;2589;1;pending;",
    "Q;0b5a1c2d-0000-4000-8000-000000000005;Tilda;19019;2;pending;",
  }
  local function frg(o)
    o = o or {}
    local lines = { "FRG;1;" .. GID .. ";" .. (o.at or (base - 780)) .. ";Les Lanternes", "R;r-mc;" .. (base + 86400) .. ";Molten Core;;;journal" }
    if o.officers ~= false then lines[#lines + 1] = "O;" .. (o.officers or "Tournicoti,Offa") end
    for i = 1, o.requests or #Q do lines[#lines + 1] = Q[i] end
    if o.bankers ~= false then lines[#lines + 1] = "H;" .. (o.bankers or "Gorrak") end
    lines[#lines + 1] = "M;Tournicoti,Offa,Gorrak,Pikou"
    lines[#lines + 1] = "END;1"
    return table.concat(lines, "\n")
  end
  local function load(o) assert(ns.UI.LoadFromSite(frg(o)), "bloc FRG avec des demandes chargé") end
  local function open() fire("PLAYER_INTERACTION_MANAGER_FRAME_SHOW", 10) end
  local function close() fire("PLAYER_INTERACTION_MANAGER_FRAME_HIDE", 10) end
  local function shown() local w = B.Window() return w ~= nil and w:IsShown() end
  local function rows()
    local w, out = B.Window(), {}
    for k = 1, w.grid.n do
      local r = w.grid.rows[k]
      local row = {}
      for i = 1, 5 do row[i] = rawget(r.cells[i], "text") end
      out[k] = row
    end
    return out
  end
  local function plain(t) return (t:gsub("|c%x%x%x%x%x%x%x%x", ""):gsub("|r", ""):gsub("|H.-|h(.-)|h", "%1")) end

  -- Un simple membre (ni dans O, ni dans H) : la banque s'ouvre, rien de plus
  as("Brindille")
  load()
  open()
  assert(not shown(), "membre : pas de fenêtre")
  close()
  -- Perso inconnu des groupes (aucun groupe chargé) : rien non plus
  as("Tournicoti")
  ForeverRosterDB.groups = {}
  open()
  assert(not shown(), "aucun groupe chargé : pas de fenêtre")
  close()
  -- Groupe sans demande en cours (seulement la ligne H) : pas de fenêtre vide
  load({ requests = 0 })
  open()
  assert(not shown(), "aucune demande en cours : pas de fenêtre")
  close()
  quiet("membre, sans groupe, sans demande")

  -- Officier (ma ligne O) : en combat, la fenêtre attend ; à la fin du combat elle s'ouvre
  load()
  S.combat = true
  open()
  assert(not shown(), "banque ouverte en combat : pas de fenêtre")
  S.combat = false
  fire("PLAYER_REGEN_ENABLED")
  local w = B.Window()
  assert(shown() and not w.skin, "fin du combat : fenêtre ouverte (habillage Forever)")
  assert(w.heading == "Demandes de retrait (5)", "titre avec le nombre de demandes : " .. tostring(w.heading))
  assert(w.sub:GetText():find("Les Lanternes", 1, true) and w.sub:GetText():find("données du site reçues le 05/11 à 20:47", 1, true), "groupe et date des données : " .. w.sub:GetText())
  assert(w.foot:GetText():find("Lecture seule : on marque « Préparée » ou « Remise » sur le site.", 1, true), "pied : lecture seule")
  assert(w.close:GetText() == "Fermer", "bouton Fermer")
  local r = rows()
  assert(#r == 5, "une ligne par demande : " .. #r)
  assert(plain(r[1][1]) == "Nessa" and plain(r[1][2]) == "[Objet 8170]" and r[1][2]:find("|Hitem:8170:", 1, true) and plain(r[1][3]) == "×10" and plain(r[1][4]) == "Matériaux"
    and plain(r[1][5]) == "En attente", "ligne 1 : " .. table.concat(r[1], " / "))
  assert(plain(r[2][1]) == "Vex" and plain(r[2][2]) == "[Objet 10940]" and plain(r[2][3]) == "×5" and plain(r[2][4]) == "Matériaux" and plain(r[2][5]) == "Préparée par Kaeldra",
    "ligne 2 : " .. table.concat(r[2], " / "))
  assert(plain(r[3][1]) == "Pikou" and plain(r[3][3]) == "×20" and plain(r[3][4]) == "Consommables, Matériaux", "objet dans deux onglets : " .. plain(r[3][4]))
  assert(plain(r[4][1]) == "Zed" and plain(r[4][4]) == "—", "objet dans un onglet que mon rang ne voit pas : « — »")
  assert(plain(r[5][1]) == "Tilda" and plain(r[5][4]) == "—", "objet absent de la banque : « — »")
  assert(r[1][5]:find("^|c") and r[2][5]:find("^|c") and r[1][5] ~= r[2][5]:gsub("Préparée par Kaeldra", "En attente"), "étape en attente et préparée : couleurs propres")
  assert(rawget(w.grid.rows[1], "scripts").OnHyperlinkEnter and rawget(w.grid.rows[1], "scripts").OnHyperlinkClick, "liens d'objets actifs (infobulle, Maj+clic)")
  quiet("fenêtre de l'officier")
  -- Rien d'envoyé : ni aux autres joueurs, ni au chat, ni de relevé de plus que d'habitude
  assert(#sent == sentBefore and #said == saidBefore, "rien envoyé")

  -- Combat : la fenêtre se cache, revient à la fin ; rencontre de boss : pareil
  S.combat = true
  fire("PLAYER_REGEN_DISABLED")
  assert(not shown(), "combat : fenêtre cachée")
  S.combat = false
  fire("PLAYER_REGEN_ENABLED")
  assert(shown(), "fin du combat : fenêtre revenue")
  fire("ENCOUNTER_START", 1, "Mekgineer Thermaplugg", 1, 5)
  assert(not shown(), "rencontre : fenêtre cachée")
  fire("PLAYER_REGEN_ENABLED")
  assert(not shown(), "rencontre en cours (hors combat) : toujours cachée")
  fire("ENCOUNTER_END", 1, "Mekgineer Thermaplugg", 1, 5, 1)
  assert(shown(), "fin de la rencontre : fenêtre revenue")
  quiet("combat et rencontre")

  -- Nouvelles données du site pendant que la banque est ouverte : la fenêtre se met à jour (plus que 2 demandes)
  load({ requests = 2 })
  assert(shown() and B.Window().heading == "Demandes de retrait (2)" and #rows() == 2, "données rechargées : fenêtre à jour")
  -- Plus de demande : la fenêtre se ferme toute seule (rien à montrer)
  load({ requests = 0 })
  assert(not shown(), "plus aucune demande en cours : fenêtre fermée")
  load()
  assert(shown() and #rows() == 5, "de nouvelles demandes arrivent : fenêtre rouverte")

  -- Fermer : la fenêtre reste fermée jusqu'à la prochaine ouverture de la banque, même quand le relevé ou les données bougent
  rawget(B.Window().close, "scripts").OnClick(B.Window().close)
  assert(not shown(), "Fermer")
  load()
  BANK[1][2] = { 13458, 1 }
  fire("GUILDBANKBAGSLOTS_CHANGED")
  assert(not shown(), "fermée par le joueur : pas rouverte par une mise à jour")
  fire("PLAYER_REGEN_ENABLED")
  assert(not shown(), "fermée par le joueur : pas rouverte après un combat")
  -- Banque fermée : plus rien ; rouverte : la fenêtre revient
  close()
  assert(not shown(), "banque fermée")
  open()
  assert(shown() and #rows() == 5, "banque rouverte : fenêtre rouverte")
  -- Fermée avec la banque (même événement annoncé deux fois)
  fire("GUILDBANKFRAME_CLOSED")
  assert(not shown(), "banque fermée (ancien événement) : fenêtre fermée avec elle")
  fire("GUILDBANKFRAME_OPENED")
  fire("PLAYER_INTERACTION_MANAGER_FRAME_SHOW", 10)
  assert(shown(), "même ouverture annoncée deux fois : une fenêtre")
  quiet("fermer, rouvrir")

  -- À côté de la banque : sans son cadre (pas encore créé à l'ouverture), en haut de l'écran, puis à côté dès qu'il existe ;
  -- déplacée par le joueur, elle reste où il l'a mise
  assert(B.Window().beside == false, "cadre de la banque absent : fenêtre en haut de l'écran")
  GuildBankFrame = CreateFrame("Frame")
  fire("GUILDBANKBAGSLOTS_CHANGED")
  assert(B.Window().beside == true, "cadre de la banque créé depuis : fenêtre à côté")
  close()
  GuildBankFrame = nil
  open()
  B.Window().moved = true
  GuildBankFrame = CreateFrame("Frame")
  fire("GUILDBANKBAGSLOTS_CHANGED")
  assert(B.Window().beside == false, "fenêtre déplacée par le joueur : elle reste où il l'a mise")
  close()
  open()
  assert(B.Window().beside == true and B.Window().moved == false, "rouverte : à côté du cadre de la banque")
  GuildBankFrame = nil

  -- Relevé en cours : tant que tous les onglets visibles ne sont pas lus, « … » ; ensuite le nom des onglets (ou « — »)
  close()
  local timers = {}
  C_Timer = { After = function(_, fn) timers[#timers + 1] = fn end, NewTicker = keep.C_Timer.NewTicker }
  local function flush() local n = 0 while #timers > 0 and n < 100 do n = n + 1 table.remove(timers, 1)() end end
  S.silent = true
  open()
  assert(shown(), "fenêtre ouverte dès l'ouverture de la banque, avant la fin du relevé")
  local waiting = rows()
  assert(plain(waiting[1][4]) == "…" and plain(waiting[4][4]) == "…" and plain(waiting[5][4]) == "…", "relevé en cours : « … » : " .. plain(waiting[1][4]))
  S.silent = false
  flush()
  C_Timer = keep.C_Timer
  local done = rows()
  assert(plain(done[1][4]) == "Matériaux" and plain(done[3][4]) == "Consommables, Matériaux" and plain(done[4][4]) == "—" and plain(done[5][4]) == "—",
    "relevé fini : onglets d'après le relevé")
  -- Un dépôt pendant que la banque est ouverte (relevé relu) : l'onglet suit
  BANK[1][7] = { 8170, 2 }
  fire("GUILDBANKBAGSLOTS_CHANGED")
  assert(plain(rows()[1][4]) == "Consommables, Matériaux", "dépôt relu : onglet ajouté : " .. plain(rows()[1][4]))
  quiet("relevé en cours")

  -- Banquier (ma ligne H, pas officier) : même fenêtre
  close()
  as("Gorrak")
  load({ officers = "Offa" })
  open()
  assert(shown() and #rows() == 5, "banquier : fenêtre")
  close()
  -- Ni officier ni banquier dans ce groupe (je suis dans M seulement) : rien
  as("Pikou")
  open()
  assert(not shown(), "membre dans M seulement : rien")
  close()
  -- Prénoms comparés sans casse ni nom de famille (le jeu peut donner « Gorrak Fendroc » ou « Gorrak-ForeverEU »)
  as("Gorrak-Forever EU")
  open()
  assert(shown(), "prénom du jeu avec royaume")
  close()
  -- Le banquier ouvre la banque avec un autre perso du compte (la ligne H ne porte que son main) : la fenêtre s'ouvre aussi.
  -- Le main est connu de l'addon (fiche de ForeverRosterDB.chars) ; sans lui, l'autre perso est un simple membre.
  as("Banquiere", "Gorrak")
  open()
  assert(shown() and #rows() == 5 and B.Window().heading == "Demandes de retrait (5)", "banquier sur un autre perso du compte : fenêtre")
  close()
  as("Banquiere")
  open()
  assert(not shown(), "autre perso d'un compte sans le main du banquier : rien")
  close()
  -- Officier sur un autre perso de son compte (ligne O)
  as("Banquiere", "Offa")
  open()
  assert(shown(), "officier sur un autre perso du compte : fenêtre")
  close()
  as("Tournicoti")
  quiet("banquier et simple membre")

  -- Deux groupes ayant des demandes : celui dont le nom est celui de ma guilde du jeu
  local other = frg({ at = base - 600 }):gsub((GID:gsub("%-", "%%-")), "6f1c2a10-0000-4000-8000-0000000000aa"):gsub(";Les Lanternes", ";Les Autres"):gsub("Q;[^\n]*\n", "", 4)
  assert(ns.UI.LoadFromSite(other .. "\n" .. frg()), "deux groupes chargés")
  open()
  assert(shown() and B.Window().heading == "Demandes de retrait (5)" and B.Window().sub:GetText():find("Les Lanternes", 1, true), "plusieurs groupes : celui de ma guilde")
  close()
  GetGuildInfo = function(unit) if unit == "player" then return "Les Autres", "Officier", 1 end end
  open()
  assert(shown() and B.Window().heading == "Demandes de retrait (1)" and B.Window().sub:GetText():find("Les Autres", 1, true), "plusieurs groupes : guilde « Les Autres »")
  close()
  GetGuildInfo = function(unit) if unit == "player" then return "Les Lanternes", "Officier", 1 end end

  -- Habillage du site : fenêtre reconstruite
  load()
  ForeverRosterDB.skin = "site"
  assert(loadfile("addon/ForeverRoster/UI.lua"))("ForeverRoster", ns)
  open()
  local w2 = B.Window()
  assert(w2 ~= w and w2.skin and shown() and #rows() == 5 and w2.heading == "Demandes de retrait (5)", "habillage du site : fenêtre reconstruite")
  assert(not w:IsShown(), "l'ancienne fenêtre est cachée")
  close()
  ForeverRosterDB.skin = keep.skin
  assert(loadfile("addon/ForeverRoster/UI.lua"))("ForeverRoster", ns)

  -- Anciennes données sans les champs requests et bankers (groupe enregistré avant 1.6.4) : rien, sans erreur
  ForeverRosterDB.groups = { vieux = { id = "vieux", at = 1, name = "Vieux", raids = {}, patterns = {}, bis = {}, officers = { "Tournicoti" } } }
  open()
  assert(not shown() and B.Check() == false, "ancien groupe sans demandes : rien")
  close()
  quiet("plusieurs groupes, habillage du site, anciennes données")
  assert(#sent == sentBefore and #said == saidBefore, "rien envoyé aux autres joueurs ni au chat")

  -- Remise en place (la fiche de guilde de la section 8 quinquies reste dans la sauvegarde)
  time, UnitName, InCombatLockdown, IsInGuild, GetGuildInfo, C_Timer = keep.time, keep.UnitName, keep.InCombatLockdown, keep.IsInGuild, keep.GetGuildInfo, keep.C_Timer
  GetNumGuildBankTabs, GetGuildBankTabInfo, QueryGuildBankTab, GetGuildBankItemLink, GetGuildBankItemInfo, GetGuildBankMoney = nil, nil, nil, nil, nil, nil
  QueryGuildBankLog, GetNumGuildBankTransactions, GetNumGuildBankMoneyTransactions, Enum.PlayerInteractionType = nil, nil, nil, nil
  ForeverRosterDB.groups, ForeverRosterDB.guilds, ForeverRosterDB.lastLoad, ForeverRosterDB.tab, ForeverRosterDB.raidLogs = keep.groups, keep.guilds, keep.lastLoad, keep.tab, keep.raidLogs
  c0.guild = keep.guild
  ForeverRosterDB.chars = keep.chars
  local after = {}
  for k in pairs(ForeverRosterDB.chars) do after[#after + 1] = k end
  table.sort(after)
  assert(table.concat(after, "|") == table.concat(charKeys, "|"), "aucun perso simulé ne reste dans la sauvegarde : " .. table.concat(after, ", "))
end
bankRequests()

-- 8 undecies. File des messages du raid (1.7.3, Raid.lua) : le jeu prend 10 messages d'affilée par préfixe puis 1 par
-- seconde (chuchotements compris en instance), et les bloque pendant un combat de boss. Aucun message du raid n'est
-- perdu : refusé, il repart ; l'ordre est gardé ; un destinataire parti ou 15 min d'attente : abandonné. La file de
-- fond du partage passe après. Compteurs dans /fr partage.
local function raidQueue()
  local RA = ns.Raid
  local keep = { time = time, GetTime = GetTime, C_Timer = C_Timer, C_ChatInfo = C_ChatInfo, IsInRaid = IsInRaid, IsInGroup = IsInGroup,
    GetNumGroupMembers = GetNumGroupMembers, InCombatLockdown = InCombatLockdown, UnitAffectingCombat = UnitAffectingCombat,
    council = RA.CouncilNames, asks = RA.asks }
  local errorsBefore = errors()
  local clock = 1798000000
  local timers = {}
  local function advance(sec)
    local target = clock + sec
    while true do
      local best, bi
      for i, t in ipairs(timers) do if t.at <= target and (not best or t.at < best.at) then best, bi = t, i end end
      if not best then break end
      table.remove(timers, bi)
      clock = math.max(clock, best.at)
      best.fn()
    end
    clock = target
  end
  time = function() return math.floor(clock) end
  GetTime = function() return clock end
  C_Timer = { After = function(delay, fn) timers[#timers + 1] = { at = clock + math.max(0, delay or 0), fn = fn } end, NewTicker = function() return {} end }
  IsInRaid = function() return true end
  IsInGroup = function() return true end
  GetNumGroupMembers = function() return 20 end
  InCombatLockdown = function() return false end
  UnitAffectingCombat = function() return false end
  -- Le serveur du jeu : 10 messages d'affilée puis 1 par seconde ; « lock » : combat de boss ; « refuse » : autre réponse
  local bucket, bucketAt, lock, refuse = 10, clock, false, nil
  local taken, refusals = {}, 0
  C_ChatInfo = { RegisterAddonMessagePrefix = function() return true end, SendAddonMessage = function(prefix, msg, dist, target)
    assert(prefix == "FRoster" and #msg <= 255, "message d'addon de plus de 255 octets")
    if lock then return 11 end
    local r = refuse and refuse(msg, dist, target)
    if r then return r end
    bucket = math.min(10, bucket + (clock - bucketAt)) bucketAt = clock
    if bucket < 1 then refusals = refusals + 1 return 3 end
    bucket = bucket - 1
    taken[#taken + 1] = { msg = msg, dist = dist, target = target, t = clock }
    return 0
  end }
  local COUNCIL = { "Gorrak", "Mirelle", "Thorn", "Nyssa", "Ilyra" }
  RA.CouncilNames = function() return COUNCIL end
  RA.asks = {}
  -- Addons du conseil en 1.7.6 (sans accusés de réception, 1.7.7) : chaque réponse part une fois, comme avant ; les
  -- accusés ont leur section (8 terdecies)
  keep.versions = RA.versions
  RA.versions = {}
  for _, n in ipairs({ "Gorrak", "Mirelle", "Thorn", "Nyssa", "Ilyra", "Kaeldra" }) do RA.versions[n] = { v = "1.7.6", at = time() } end
  local function answer(sid) RA.Respond({ sid = sid, itemId = 18814, ml = "Kaeldra", at = time() }, "bis", "") end
  local function stats() return RA.stats.sent, RA.stats.retried, RA.stats.dropped end
  local function full() advance(30) bucket, bucketAt = 10, clock end -- l'allocation de l'addon et celle du jeu sont pleines
  full()
  assert(#RA.queue == 0 and #RA.lowQueue == 0, "files vides au départ")

  -- a. Conseil de 5 et le maître du butin : répondre pour 3 objets d'affilée = 18 chuchotements. 10 partent tout de suite,
  -- les 8 autres au rythme du jeu, dans l'ordre, sans un seul refus : l'addon n'a rien envoyé de trop
  local s0, r0, d0 = stats()
  local n0, t0 = #taken, clock
  answer("s1") answer("s2") answer("s3")
  assert(#taken - n0 == 10 and #RA.queue == 8, "10 chuchotements partis, 8 en file : " .. (#taken - n0) .. " / " .. #RA.queue)
  advance(7.5)
  assert(#taken - n0 == 17 and #RA.queue == 1, "un par seconde ensuite")
  advance(1)
  assert(#taken - n0 == 18 and #RA.queue == 0 and refusals == 0, "les 18 réponses sont parties, sans refus du jeu")
  local order = {}
  for i = n0 + 1, #taken do order[#order + 1] = taken[i].msg:match("^LA;(s%d);bis") .. ":" .. taken[i].target end
  local want = {}
  for _, sid in ipairs({ "s1", "s2", "s3" }) do
    for _, n in ipairs(COUNCIL) do want[#want + 1] = sid .. ":" .. n end
    want[#want + 1] = sid .. ":Kaeldra"
  end
  assert(table.concat(order, " ") == table.concat(want, " "), "ordre gardé : " .. table.concat(order, " "))
  assert(taken[#taken].t - t0 <= 8.5, "tout est parti en 8 s environ")
  local s1, r1, d1 = stats()
  assert(s1 - s0 == 18 and r1 == r0 and d1 == d0, "18 partis, aucun renvoyé, aucun abandonné")

  -- b. Le jeu en accepte moins que prévu (allocation entamée ailleurs) : le message refusé repart 1 s plus tard
  full()
  bucket = 2
  n0 = #taken
  for _ = 1, 5 do RA.AskVersions(true) end
  assert(#taken - n0 == 2 and #RA.queue == 3 and refusals == 1, "2 pris, le 3e refusé par le jeu, gardé en file")
  advance(1.1)
  assert(#taken - n0 == 3, "renvoyé 1 s plus tard")
  advance(3)
  assert(#taken - n0 == 5 and #RA.queue == 0, "les 5 sont partis")
  local s2, r2, d2 = stats()
  assert(s2 - s1 == 5 and r2 > r1 and d2 == d1, "renvoyés comptés, rien d'abandonné")

  -- c. Combat de boss : le jeu bloque tout. Rien n'est perdu ; à la fin de la rencontre, tout part sans attendre
  full()
  lock = true
  n0 = #taken
  RA.AskVersions(true)
  answer("s4")
  assert(#taken == n0 and #RA.queue == 7, "bloqué : 7 messages en file")
  advance(60)
  assert(#taken == n0 and #RA.queue == 7, "toujours bloqué une minute plus tard, rien de perdu")
  lock = false
  bucket, bucketAt = 10, clock
  fire("ENCOUNTER_END", 1, "Lucifron", 9, 40, 1)
  assert(#taken - n0 == 7 and #RA.queue == 0, "fin de la rencontre : les 7 partent tout de suite")
  assert(taken[n0 + 1].msg == "VQ" and taken[n0 + 2].target == "Gorrak" and taken[#taken].target == "Kaeldra", "dans l'ordre")
  local s3, r3, d3 = stats()
  assert(s3 - s2 == 7 and r3 > r2 and d3 == d2, "bloqués puis partis")
  -- Sans l'événement : nouvel essai toutes les 3 s
  full()
  lock = true
  n0 = #taken
  RA.AskVersions(true)
  lock = false
  assert(#taken == n0, "pas encore reparti")
  advance(3.1)
  assert(#taken - n0 == 1 and #RA.queue == 0, "nouvel essai 3 s plus tard")

  -- d. Destinataire parti (réponse 12 du jeu) : abandonné sans bloquer les suivants
  full()
  refuse = function(_, dist, target) if dist == "WHISPER" and target == "Thorn" then return 12 end end
  n0 = #taken
  local _, _, d4 = stats()
  answer("s5")
  assert(#taken - n0 == 5 and #RA.queue == 0, "5 partis, celui de Thorn abandonné")
  for i = n0 + 1, #taken do assert(taken[i].target ~= "Thorn", "rien pour Thorn") end
  local _, _, d5 = stats()
  assert(d5 - d4 == 1, "abandon compté")
  -- Erreur passagère (réponse 9) : deux nouveaux essais, puis parti
  full()
  local fails = 2
  refuse = function() if fails > 0 then fails = fails - 1 return 9 end end
  n0 = #taken
  RA.AskVersions(true)
  assert(#taken == n0 and #RA.queue == 1, "erreur : gardé")
  advance(2.2)
  assert(#taken - n0 == 1 and #RA.queue == 0, "parti au 3e essai")
  -- Erreur qui dure : abandonné au 3e essai
  fails = 99
  local _, _, d6 = stats()
  RA.AskVersions(true)
  advance(5)
  local _, _, d7 = stats()
  assert(#RA.queue == 0 and d7 - d6 == 1, "erreur qui dure : abandonné")
  refuse = nil

  -- e. Bloqué plus de 15 min (raid fini entre-temps) : abandonné
  full()
  lock = true
  n0 = #taken
  RA.AskVersions(true)
  advance(15 * 60 + 5)
  lock = false
  advance(5)
  local _, _, d8 = stats()
  assert(#taken == n0 and #RA.queue == 0 and d8 - d7 == 1, "trop vieux : abandonné, pas envoyé en retard")

  -- f. Le partage (file de fond) passe après les messages du raid, et leur laisse 6 messages de l'allocation
  full()
  n0 = #taken
  for _ = 1, 14 do RA.AskVersions(true) end
  RA.SendLow("SHW;FRG", "GUILD")
  assert(#taken - n0 == 10 and #RA.queue == 4 and #RA.lowQueue == 1, "10 messages du raid partis, le partage attend")
  advance(4.5)
  assert(#RA.queue == 0 and #RA.lowQueue == 1, "file du raid vide ; le partage attend encore que l'allocation remonte")
  for i = n0 + 1, #taken do assert(taken[i].msg == "VQ", "que des messages du raid jusqu'ici") end
  advance(10)
  assert(#RA.lowQueue == 0 and taken[#taken].msg == "SHW;FRG" and taken[#taken].dist == "GUILD", "le partage part ensuite")
  assert(refusals == 1, "en tout, un seul refus du jeu (cas b) : " .. refusals)

  -- g. /fr partage : les compteurs
  local sent, again, dropped = stats()
  local text = ns.UI.ShareDiagText()
  assert(text:find(("Messages du raid : %d partis, %d renvoyés après un refus du jeu, %d abandonnés"):format(sent, again, dropped), 1, true),
    "compteurs dans /fr partage : " .. text)
  assert(not text:find("en attente", 1, true), "rien en attente")
  lock = true
  RA.AskVersions(true)
  assert(ns.UI.ShareDiagText():find(", 1 en attente", 1, true), "un message en attente")
  lock = false
  advance(4)
  assert(#RA.queue == 0, "file vide à la fin")

  assert(errors() == errorsBefore, "aucune erreur Lua pendant la file du raid")
  time, GetTime, C_Timer, C_ChatInfo, IsInRaid, IsInGroup = keep.time, keep.GetTime, keep.C_Timer, keep.C_ChatInfo, keep.IsInRaid, keep.IsInGroup
  GetNumGroupMembers, InCombatLockdown, UnitAffectingCombat = keep.GetNumGroupMembers, keep.InCombatLockdown, keep.UnitAffectingCombat
  RA.CouncilNames, RA.asks, RA.versions = keep.council, keep.asks, keep.versions
end
raidQueue()

-- 8 terdecies. Noms et accusés de réception du conseil (1.7.7, Raid.lua). Sur Forever, un perso a un prénom et un nom de
-- famille : les chuchotements partent à « Prénom-Nom » (le groupe, sinon le dernier nom vu). Mes réponses (LA) et mes votes
-- (LV) partent numérotés ; l'addon qui les reçoit accuse réception (LK, sur le canal du groupe, groupés) ; sans accusé, le
-- message repart (5, 10, 15, 20 s après son départ réel), perdu 20 s après le 5e envoi ; une ligne dans le chat dit où il
-- est arrivé.
local function councilAcks()
  local RA = ns.Raid
  local keep = { time = time, GetTime = GetTime, C_Timer = C_Timer, C_ChatInfo = C_ChatInfo, IsInRaid = IsInRaid, IsInGroup = IsInGroup,
    GetNumGroupMembers = GetNumGroupMembers, UnitName = UnitName, GetRaidRosterInfo = GetRaidRosterInfo, council = RA.CouncilNames,
    asks = RA.asks, councils = RA.councils, versions = RA.versions, askedAt = RA.askedAt, random = math.random }
  local errorsBefore = errors()
  local clock = 1799000000
  local timers = {}
  local function advance(sec)
    local target = clock + sec
    while true do
      local best, bi
      for i, t in ipairs(timers) do if t.at <= target and (not best or t.at < best.at) then best, bi = t, i end end
      if not best then break end
      table.remove(timers, bi)
      clock = math.max(clock, best.at)
      best.fn()
    end
    clock = target
  end
  time = function() return math.floor(clock) end
  GetTime = function() return clock end
  C_Timer = { After = function(delay, fn) timers[#timers + 1] = { at = clock + math.max(0, delay or 0), fn = fn } end, NewTicker = function() return {} end }
  IsInRaid = function() return true end
  IsInGroup = function() return true end
  -- Le raid : prénoms dans la liste ; UnitName donne le nom de famille en second, comme le client de Forever
  local RAID = { { "Tournicoti", "Feuillevent" }, { "Gorrak", "Brisecrâne" }, { "Mirelle", "Douce-Eau" }, { "Thorn", nil }, { "Kaeldra", "Forever EU" } }
  GetNumGroupMembers = function() return #RAID end
  GetRaidRosterInfo = function(i) return RAID[i] and RAID[i][1] end
  UnitName = function(u)
    local i = tonumber(tostring(u):match("^raid(%d+)$"))
    if i and RAID[i] then return RAID[i][1], RAID[i][2] end
    return "Tournicoti"
  end
  math.random = function() return 7 end
  local lock, taken = false, {}
  C_ChatInfo = { RegisterAddonMessagePrefix = function() return true end, SendAddonMessage = function(prefix, msg, dist, target)
    assert(#msg <= 255, "message de plus de 255 octets")
    if lock then return 11 end
    taken[#taken + 1] = { msg = msg, dist = dist, target = target, t = clock }
    return 0
  end }
  local function from(i) local t = {} for k = i + 1, #taken do t[#t + 1] = taken[k] end return t end
  local function lastLine() return printed[#printed] or "" end
  RA.CouncilNames = function() return { "Tournicoti", "Gorrak", "Mirelle", "Thorn" } end
  RA.asks, RA.councils, RA.askedAt = {}, {}, time()
  local ok0, lost0 = RA.wire.stats.ok, RA.wire.stats.lost
  RA.versions = { Gorrak = { v = "1.7.7", ack = true }, Mirelle = { v = "1.7.7", ack = true }, Thorn = { v = "1.7.6" }, Kaeldra = { v = "1.7.7", ack = true } }
  local failed = {}
  local function check(ok, what) if not ok then failed[#failed + 1] = what end end
  advance(30)

  -- a. Noms : le groupe donne « Prénom-Nom » ; un nom de famille qui est mon royaume, ou aucun : le prénom ; « Prénom Nom »
  -- du jeu devient « Prénom-Nom » ; un nom vu dans un message sert hors du groupe
  check(RA.WhisperName("Gorrak") == "Gorrak-Brisecrâne", "nom complet trouvé dans le raid : " .. tostring(RA.WhisperName("Gorrak")))
  check(RA.WhisperName("Mirelle") == "Mirelle-Douce-Eau" and RA.DisplayName("Mirelle") == "Mirelle Douce-Eau", "nom de famille composé : entier")
  check(RA.WhisperName("Thorn") == "Thorn", "sans nom de famille : le prénom")
  check(RA.WhisperName("Kaeldra") == "Kaeldra", "mon royaume à la place du nom de famille : le prénom")
  check(RA.WhisperName("Necko Brisefer") == "Necko-Brisefer", "« Prénom Nom » → « Prénom-Nom »")
  check(RA.WhisperName("Vesper") == "Vesper", "inconnu : le prénom")
  fire("CHAT_MSG_ADDON", "FRoster", "VR;1.7.7;a", "GUILD", "Vesper Lamenoire")
  check(RA.WhisperName("Vesper") == "Vesper-Lamenoire" and RA.DisplayName("Vesper") == "Vesper Lamenoire", "nom vu dans un message, gardé")
  check(RA.versions.Vesper and RA.versions.Vesper.ack, "VR avec « a » : accusés possibles")
  -- Consommables : la réponse part au nom brut de celui qui demande
  -- (1.7.9 : Tournicoti partage ses consommables avec un groupe chargé, ligne U ; sinon il ne répond pas)
  local keepGroups = ForeverRosterDB.groups
  ForeverRosterDB.groups = { gc = { id = "gc", name = "Conso", raids = {}, tracking = true, sharers = { tournicoti = true } } }
  local n0 = #taken
  fire("CHAT_MSG_ADDON", "FRoster", "CQ;13457", "RAID", "Necko Brisefer")
  advance(1)
  check(#taken == n0 + 1 and taken[#taken].msg:match("^CR;") and taken[#taken].target == "Necko-Brisefer", "CR chuchoté à Necko-Brisefer")
  ForeverRosterDB.groups = keepGroups

  -- b. Ma réponse : numérotée pour Gorrak, Mirelle et Kaeldra (maître du butin) ; Thorn (1.7.6) la reçoit une fois, sans numéro
  n0 = #taken
  RA.Respond({ sid = "s1", itemId = 18814, ml = "Kaeldra", at = time() }, "bis", "")
  advance(1)
  local out = from(n0)
  local byTarget = {}
  for _, m in ipairs(out) do byTarget[m.target] = m.msg end
  local id = (byTarget["Gorrak-Brisecrâne"] or ""):match("^LA;s1;bis;[^;]*;;(%w+)$")
  check(#out == 4 and id and byTarget["Mirelle-Douce-Eau"] == byTarget["Gorrak-Brisecrâne"] and byTarget.Kaeldra == byTarget["Gorrak-Brisecrâne"],
    "LA numéroté aux trois addons à jour : " .. #out)
  check(byTarget.Thorn and byTarget.Thorn:match("^LA;s1;bis;[^;]*;$"), "LA sans numéro pour l'ancienne version")
  check(RA.WireStamp(id) == math.floor((clock - 1) * 1000), "numéro : l'heure en millisecondes, puis 2 caractères")
  -- Accusés de Gorrak et Kaeldra (Mirelle tarde) : rien d'écrit encore
  local p0 = #printed
  fire("CHAT_MSG_ADDON", "FRoster", "LK;" .. id, "RAID", "Gorrak Brisecrâne")
  fire("CHAT_MSG_ADDON", "FRoster", "LK;zzzzzz," .. id, "RAID", "Kaeldra")
  fire("CHAT_MSG_ADDON", "FRoster", "LK;" .. id, "RAID", "Vesper Lamenoire") -- pas un destinataire : ignoré
  check(#printed == p0 and #RA.wire.groups == 1, "en attente de Mirelle")
  -- 5 s sans accusé : renvoyé à Mirelle seule
  n0 = #taken
  advance(5.5)
  out = from(n0)
  check(#out == 1 and out[1].target == "Mirelle-Douce-Eau" and out[1].msg == byTarget["Mirelle-Douce-Eau"], "renvoi à Mirelle seule, même numéro")
  fire("CHAT_MSG_ADDON", "FRoster", "LK;" .. id, "RAID", "Mirelle Douce-Eau")
  check(lastLine():find("Ta réponse %(BiS%) pour .* est arrivée chez Gorrak Brisecrâne, Mirelle Douce%-Eau, Kaeldra ; pas d'accusé de réception possible de Thorn %(addon absent ou trop ancien%)%.") ~= nil,
    "ligne : arrivée, et Thorn sans accusé possible : " .. lastLine())
  check(#RA.wire.groups == 0 and RA.wire.stats.ok - ok0 == 3, "suivi terminé, 3 arrivés")

  -- c. Tout le conseil à jour : « est arrivée chez tout le conseil »
  RA.versions.Thorn = { v = "1.7.7", ack = true }
  n0 = #taken
  RA.Respond({ sid = "s2", itemId = 18814, ml = "Kaeldra", at = time() }, "upgrade", "petit gain")
  advance(1)
  id = taken[#taken].msg:match(";(%w+)$")
  fire("CHAT_MSG_ADDON", "FRoster", "LK;" .. id, "RAID", "Gorrak Brisecrâne")
  fire("CHAT_MSG_ADDON", "FRoster", "LK;" .. id, "RAID", "Mirelle Douce-Eau")
  fire("CHAT_MSG_ADDON", "FRoster", "LK;" .. id, "RAID", "Thorn")
  fire("CHAT_MSG_ADDON", "FRoster", "LK;" .. id, "RAID", "Kaeldra")
  check(lastLine():find("Ta réponse %(Upgrade%) pour .* est arrivée chez tout le conseil%.") ~= nil, "tout le conseil : " .. lastLine())

  -- d. Le maître du butin ne répond jamais : 5 envois (à 0, 5, 15, 30 et 50 s), perdu à 70 s : la ligne d'échec, avec le mot
  -- à chuchoter
  n0 = #taken
  RA.Respond({ sid = "s3", itemId = 18814, ml = "Kaeldra", at = time() }, "off", "")
  advance(0.1)
  id = taken[#taken].msg:match(";(%w+)$")
  for _, n in ipairs({ "Gorrak Brisecrâne", "Mirelle Douce-Eau", "Thorn" }) do fire("CHAT_MSG_ADDON", "FRoster", "LK;" .. id, "RAID", n) end
  advance(49)
  local function toML() local n = 0 for _, m in ipairs(from(n0)) do if m.target == "Kaeldra" then n = n + 1 end end return n end
  check(toML() == 4 and #RA.wire.groups == 1, "4 envois au maître du butin après 49 s : " .. toML())
  advance(2)
  check(toML() == 5 and #RA.wire.groups == 1, "5e envoi à 50 s")
  advance(20) -- (le minuteur passe chaque seconde : jusqu'à 1 s après l'heure)
  check(#RA.wire.groups == 0 and RA.wire.stats.lost - lost0 == 1 and toML() == 5, "perdu 20 s après le 5e envoi, sans 6e envoi")
  check(lastLine():find("Ta réponse %(Off%-Spec%) pour .* n'est pas arrivée chez Kaeldra%. Chuchote « os » à Kaeldra, le maître du butin, pour que ta réponse soit notée%.") ~= nil,
    "ligne d'échec : " .. lastLine())

  -- e. Combat de boss : le message attend dans la file, l'horloge des renvois ne tourne pas
  lock = true
  n0 = #taken
  RA.Respond({ sid = "s4", itemId = 18814, ml = "Kaeldra", at = time() }, "pass", "")
  advance(60)
  check(#taken == n0 and #RA.wire.groups == 1, "bloqué une minute : rien d'envoyé, rien de perdu")
  lock = false
  fire("ENCOUNTER_END", 1, "Lucifron", 9, 40, 1)
  check(#taken == n0 + 4, "fin de la rencontre : les 4 partent")
  id = taken[#taken].msg:match(";(%w+)$")
  advance(4)
  check(#taken == n0 + 4, "pas de renvoi 4 s après le vrai départ")
  for _, n in ipairs({ "Gorrak Brisecrâne", "Mirelle Douce-Eau", "Kaeldra" }) do fire("CHAT_MSG_ADDON", "FRoster", "LK;" .. id, "RAID", n) end
  -- Thorn manque : seulement chez un membre du conseil, le maître du butin l'a
  advance(80)
  check(lastLine():find("Ta réponse %(Passer%) pour .* est arrivée chez le maître du butin, mais pas chez Thorn%.") ~= nil, "ligne : pas chez Thorn : " .. lastLine())

  -- f. Mon vote : remplacé par un nouveau avant l'accusé (une seule ligne, celle du dernier) ; fin du conseil : oublié
  RA.councils.s5 = { itemId = 18814, ml = "Kaeldra", cands = { Gorrak = { response = "bis", gear = {}, note = "" }, Mirelle = { response = "bis", gear = {}, note = "" } }, votes = {}, at = time() }
  local p1 = #printed
  RA.Vote("s5", "Gorrak")
  RA.Vote("s5", "Mirelle")
  check(#RA.wire.groups == 1 and RA.councils.s5.votes.Tournicoti == "Mirelle", "un seul vote suivi, le dernier")
  advance(1)
  id = taken[#taken].msg:match("^LV;s5;Mirelle;(%w+)$")
  check(id ~= nil, "LV numéroté : " .. taken[#taken].msg)
  for _, n in ipairs({ "Gorrak Brisecrâne", "Mirelle Douce-Eau", "Thorn", "Kaeldra" }) do fire("CHAT_MSG_ADDON", "FRoster", "LK;" .. tostring(id), "RAID", n) end
  check(#printed == p1 + 1 and lastLine():find("Ton vote pour Mirelle %(.*%) est arrivé chez tout le conseil%.") ~= nil, "une ligne pour le vote : " .. lastLine())
  RA.Vote("s5", "Mirelle") -- retrait
  fire("CHAT_MSG_ADDON", "FRoster", "LC;s5;Gorrak", "RAID", "Kaeldra")
  advance(120)
  check(#RA.wire.groups == 0 and #printed == p1 + 1, "fin du conseil : le retrait n'est plus suivi, pas de ligne")

  -- g. Côté destinataire : je suis au conseil. Réponse numérotée : appliquée, accusé groupé 0,5 s plus tard ; même numéro :
  -- accusé encore, pas réappliquée ; numéro plus ancien qu'un vote déjà lu : ignoré
  RA.councils.s6 = { itemId = 18814, ml = "Kaeldra", cands = {}, votes = {}, at = time() }
  n0 = #taken
  fire("CHAT_MSG_ADDON", "FRoster", "LA;s6;bis;16866;;kq0001aa", "WHISPER", "Gorrak Brisecrâne")
  fire("CHAT_MSG_ADDON", "FRoster", "LV;s6;Gorrak;kq0002aa", "WHISPER", "Mirelle Douce-Eau")
  check(RA.councils.s6.cands.Gorrak.response == "bis" and RA.councils.s6.votes.Mirelle == "Gorrak", "réponse et vote appliqués")
  check(#taken == n0, "accusé pas encore parti")
  advance(0.6)
  check(#taken == n0 + 1 and taken[#taken].msg == "LK;kq0001aa,kq0002aa" and taken[#taken].dist == "RAID", "un seul LK pour les deux : " .. tostring(taken[#taken].msg))
  RA.councils.s6.cands.Gorrak.response = "upgrade"
  fire("CHAT_MSG_ADDON", "FRoster", "LA;s6;bis;16866;;kq0001aa", "WHISPER", "Gorrak Brisecrâne")
  advance(0.6)
  check(RA.councils.s6.cands.Gorrak.response == "upgrade" and taken[#taken].msg == "LK;kq0001aa", "doublon : pas réappliqué, accusé de nouveau")
  fire("CHAT_MSG_ADDON", "FRoster", "LV;s6;Thorn;kq0004aa", "WHISPER", "Mirelle Douce-Eau")
  fire("CHAT_MSG_ADDON", "FRoster", "LV;s6;Gorrak;kq0003aa", "WHISPER", "Mirelle Douce-Eau") -- renvoi en retard d'un vote plus ancien
  check(RA.councils.s6.votes.Mirelle == "Thorn", "vote plus ancien arrivé en retard : ignoré")
  advance(0.6)
  check(taken[#taken].msg == "LK;kq0004aa,kq0003aa", "les deux accusés (l'ancien aussi : son expéditeur arrête d'insister)")
  n0 = #taken
  fire("CHAT_MSG_ADDON", "FRoster", "LV;s6;Gorrak", "WHISPER", "Brakka") -- ancienne version, sans numéro : appliqué, pas d'accusé
  advance(0.6)
  check(RA.councils.s6.votes.Brakka == "Gorrak" and #taken == n0, "sans numéro : appliqué, pas d'accusé")

  -- h. Version inconnue et pas de réponse à la question des versions : compté sans addon, sans 5 envois inutiles
  RA.versions.Thorn = nil
  RA.askedAt = nil
  n0 = #taken
  RA.Respond({ sid = "s7", itemId = 18814, ml = "Kaeldra", at = time() }, "transmo", "")
  advance(0.5)
  check(taken[n0 + 1] and taken[n0 + 1].msg == "VQ", "question des versions envoyée")
  id = taken[#taken].msg:match(";(%w+)$")
  for _, n in ipairs({ "Gorrak Brisecrâne", "Mirelle Douce-Eau", "Kaeldra" }) do fire("CHAT_MSG_ADDON", "FRoster", "LK;" .. id, "RAID", n) end
  advance(9)
  local toThorn = 0
  for _, m in ipairs(from(n0)) do if m.target == "Thorn" then toThorn = toThorn + 1 end end
  check(toThorn == 1 and #RA.wire.groups == 0, "Thorn sans réponse aux versions : un seul envoi : " .. toThorn)
  check(lastLine():find("pas d'accusé de réception possible de Thorn") ~= nil, "ligne : Thorn sans accusé possible")

  -- Version apprise après l'envoi, sans « a » (1.7.6) : plus de renvoi
  RA.versions.Thorn = nil
  RA.askedAt = time()
  n0 = #taken
  RA.Respond({ sid = "s9", itemId = 18814, ml = "Kaeldra", at = time() }, "bis", "")
  advance(0.5)
  id = taken[#taken].msg:match(";(%w+)$")
  fire("CHAT_MSG_ADDON", "FRoster", "VR;1.7.6", "RAID", "Thorn")
  for _, n in ipairs({ "Gorrak Brisecrâne", "Mirelle Douce-Eau", "Kaeldra" }) do fire("CHAT_MSG_ADDON", "FRoster", "LK;" .. id, "RAID", n) end
  advance(30)
  toThorn = 0
  for _, m in ipairs(from(n0)) do if m.target == "Thorn" then toThorn = toThorn + 1 end end
  check(toThorn == 1 and #RA.wire.groups == 0 and lastLine():find("pas d'accusé de réception possible de Thorn") ~= nil,
    "version 1.7.6 apprise après l'envoi : pas de renvoi : " .. toThorn)

  -- i. /fr partage : les compteurs
  check(ns.UI.ShareDiagText():find(("Accusés du conseil : %d arrivés, %d perdus"):format(RA.wire.stats.ok, RA.wire.stats.lost), 1, true) ~= nil,
    "accusés dans /fr partage")

  -- j. Groupe quitté : plus rien en attente
  RA.Respond({ sid = "s8", itemId = 18814, ml = "Kaeldra", at = time() }, "bis", "")
  -- (hors raid aussi : les autres addons qui suivent l'entrée en raid, Companion.lua et Raid.lua, repartent de « pas en
  -- raid », comme avant cette section)
  IsInGroup, IsInRaid = function() return false end, function() return false end
  fire("GROUP_ROSTER_UPDATE")
  check(#RA.wire.groups == 0, "groupe quitté : suivi oublié")
  advance(120)

  check(errors() == errorsBefore, "aucune erreur Lua pendant les accusés")
  time, GetTime, C_Timer, C_ChatInfo, IsInRaid, IsInGroup = keep.time, keep.GetTime, keep.C_Timer, keep.C_ChatInfo, keep.IsInRaid, keep.IsInGroup
  GetNumGroupMembers, UnitName, GetRaidRosterInfo, math.random = keep.GetNumGroupMembers, keep.UnitName, keep.GetRaidRosterInfo, keep.random
  RA.CouncilNames, RA.asks, RA.councils, RA.versions, RA.askedAt = keep.council, keep.asks, keep.councils, keep.versions, keep.askedAt
  assert(#failed == 0, "section 8 terdecies :\n  " .. table.concat(failed, "\n  "))
end
councilAcks()

-- 8 quaterdecies. BiS en jeu (Bis.lua, 1.7.8) : lignes W (listes BiS) et V (provenances) du FRG. Ma liste (prénom du perso
-- connecté), l'équipement lu en direct, les objets qui manquent regroupés par lieu, ce qui tombe dans une instance pour moi
-- et pour mon groupe, la ligne de la fiche du boss, et l'annonce de la BiS complète : par message d'addon à la guilde (BC),
-- une seule fois, jamais si l'option est coupée. Quêtes de guilde retirées (1.7.9) : des lignes J et K d'un vieux texte
-- ne montrent rien, ni à l'Accueil, ni au ramassage, ni dans les infobulles.
local function bisInGame()
  local B, L = ns.Bis, ns.L
  assert(B and B.Mine and B.Count and B.ByPlace and B.ForInstance and B.ForBoss and B.IsMine and B.CheckComplete and not B.QuestsFor, "Bis.lua chargé (sans les quêtes)")
  local keep = { UnitName = UnitName, GetInventoryItemID = GetInventoryItemID, IsInGroup = IsInGroup, GetNumGroupMembers = GetNumGroupMembers,
    groups = ForeverRosterDB.groups, noBisAnnounce = ForeverRosterDB.noBisAnnounce, issecretvalue = issecretvalue, IsInGuild = IsInGuild }
  IsInGuild = function() return true end
  local failed, before = {}, errors()
  local function check(ok, what) if not ok then failed[#failed + 1] = what end end
  ForeverRosterDB.groups = {}
  local S = { me = "Tournicoti", party = {} }
  UnitName = function(u)
    if u == "player" or u == nil then return S.me end
    local i = tonumber((u or ""):match("^party(%d)$"))
    return i and S.party[i] or nil
  end
  IsInGroup = function() return #S.party > 0 end
  GetNumGroupMembers = function() return #S.party > 0 and #S.party + 1 or 0 end
  -- Inventaire : Tête 8345 (objectif), Dos 15138 (pas l'objectif), Taille 16712
  local INV = { [1] = 8345, [15] = 15138, [6] = 16712 }
  GetInventoryItemID = function(_, slot) return INV[slot] end
  local frg = table.concat({
    "FRG;1;g-bis;" .. time() .. ";Les Lanternes",
    "W;Tournicoti;m;Feral Cat;0:8345:8345:0,3:13340:15138:0,7:280051:16712:0,13:13965:0:1",
    "W;Gorrak;m;Fury;3:13340:0:0",
    "V;8345;craft;0;;;Leatherworking",
    "V;13340;drop;329;Stratholme;Baron Rivendare;",
    "V;280051;quest;0;Blackrock Spire;Feralheart;",
    "V;13965;drop;229;Upper Blackrock Spire;General Drakkisath;",
    "J;q-1;collect;20 Cuir épais pour la guilde;Brisa;5 po;0;1;2;8169;20;;0",
    "K;q-1;taken;Tournicoti",
    "J;q-2;help;Escorte;Gorrak;Une bière;0;3;3;0;0;M'escorter en Stratholme;55",
    "M;Tournicoti,Gorrak", "END;0" }, "\n")
  ns.Group.Load(frg, true, true)

  local mine = B.Mine()
  check(mine and mine.spec == "Feral Cat", "ma liste BiS (Tournicoti)")
  local have, total = B.Count()
  check(have == 2 and total == 4, "2 / 4 : Tête portée, bijou obtenu (" .. tostring(have) .. " / " .. tostring(total) .. ")")
  INV[15] = 13340
  have, total = B.Count()
  check(have == 3 and total == 4, "la cape équipée compte tout de suite (lue en direct)")
  INV[15] = 15138
  local places = B.ByPlace()
  check(places[1] and places[1].label == "Stratholme" and places[1].mapId == 329 and #places[1].items == 1 and places[1].items[1].itemId == 13340,
    "par lieu : Stratholme en premier")
  local last = places[#places]
  check(last and last.kind == "quest" and last.items[1].itemId == 280051, "par lieu : les quêtes ensuite")
  check(#B.Missing() == 2, "deux objets manquent")
  S.party = { "Gorrak Fendroc" }
  local m, others = B.ForInstance(329, "Stratholme")
  check(#m == 1 and m[1].itemId == 13340 and others.Gorrak == 1, "Stratholme : 1 objet pour moi, 1 pour Gorrak")
  m = B.ForInstance(nil, "Stratholme")
  check(#m == 1, "instance reconnue au nom quand la carte est inconnue")
  m = B.ForInstance(229, "Pic Blackrock")
  check(#m == 0, "rien qui manque au Pic (le bijou est obtenu)")
  S.party = {}
  check(#B.ForBoss("baron rivendare") == 1 and #B.ForBoss("General Drakkisath") == 0, "fiche du boss : Baron Rivendare, pas Drakkisath (obtenu)")
  check(B.IsMine(13340) == 4 and B.IsMine(999) == nil, "objet de ma BiS : la cape au Dos")

  -- Onglet BiS (par lieu) et Accueil (plus de quêtes)
  local function shown(pattern) for t in pairs(TEXTS) do if type(t) == "string" and t:find(pattern, 1, true) then return t end end end
  ns.UI.Show("bis")
  check(ForeverRosterDB.tab == "bis" and ns.UI.pages.bis and ns.UI.pages.bis:IsShown(), "onglet BiS ouvert")
  check(shown("Stratholme  (1)") and shown(L["Quêtes"] .. "  (1)"), "onglet BiS : par lieu, Stratholme puis les quêtes")
  check(shown("Baron Rivendare") and shown(L["porté :"]), "onglet BiS : provenance et objet porté")
  check(shown("2/4"), "barre latérale : 2/4")
  check(shown(L["Par lieu"]) and shown(L["Il me manque"]) and shown(L["Tout"]), "boutons Par lieu, Il me manque, Tout")
  -- Objet pas encore dans le cache du jeu : lien provisoire, puis l'onglet se redessine quand le jeu l'a reçu
  local savedTexts = {}
  for k, v in pairs(TEXTS) do savedTexts[k] = v end
  local realInfo = GetItemInfo
  GetItemInfo = function() return nil end
  wipe(TEXTS)
  ns.UI.Refresh()
  check(shown("objet 13340") and not shown("[Objet 13340]"), "objet pas en cache : nom provisoire")
  GetItemInfo = realInfo
  wipe(TEXTS)
  fire("GET_ITEM_INFO_RECEIVED", 13340, true)
  check(shown("[Objet 13340]"), "objet reçu du jeu : l'onglet BiS se redessine")
  for k, v in pairs(savedTexts) do if TEXTS[k] == nil then TEXTS[k] = v end end
  ns.UI.pages.bis.view = "all"
  ns.UI.Refresh()
  check(shown(L["Tête"]) and shown(L["Bijou 2"]), "filtre « Tout » : les 4 emplacements")
  local glyph = false
  for t in pairs(TEXTS) do if type(t) == "string" and t:find("\226\156\147", 1, true) then glyph = true end end
  check(not glyph, "pas de caractère ✓ (absent de la police du jeu) : la coche est une texture")
  ns.UI.Show("accueil")
  check(not shown("20 Cuir épais pour la guilde") and not shown("Escorte"), "Accueil : plus de quêtes de guilde")
  ns.UI.Show("options")
  check(shown(L["Bandeau BiS en entrant dans un donjon"]) and shown(L["Annonce de BiS complète"]), "Options : bandeau et annonce")


  -- Les moments du jeu (Hooks.lua) : bandeau d'entrée de donjon, fiche du boss, butin, équipement, vendeur, feuille de
  -- perso, objet de quête ramassé, infobulles
  local H = ns.Hooks
  check(H and H.Banner and H.LootMark and H.MerchantMark and H.SlotMark and H.PaintPaperDoll, "Hooks.lua chargé")
  local hk = { GetInstanceInfo = GetInstanceInfo, GetNumLootItems = GetNumLootItems, GetLootSlotLink = GetLootSlotLink,
    GetMerchantNumItems = GetMerchantNumItems, GetMerchantItemLink = GetMerchantItemLink, MERCHANT_ITEMS_PER_PAGE = MERCHANT_ITEMS_PER_PAGE }
  local function link(id) return "|cff0070dd|Hitem:" .. id .. "::::::::60:::::|h[Objet " .. id .. "]|h|r" end
  local function said(pattern, from)
    for i = from or 1, #printed do if printed[i]:find(pattern, 1, true) then return printed[i] end end
  end
  if H then
    -- Bandeau : Stratholme (donjon, carte 329), avec Gorrak dans le groupe ; se ferme au premier combat ; rien en raid
    S.party = { "Gorrak Fendroc" }
    GetInstanceInfo = function() return "Stratholme", "party", 1, "Normal", 5, 0, false, 329 end
    fire("PLAYER_ENTERING_WORLD")
    local banner = H.Banner()
    local text = banner and banner.text and banner.text:GetText() or ""
    check(banner and banner:IsShown() and text:find("Objet 13340", 1, true) and text:find("Gorrak (1)", 1, true), "bandeau d'entrée : ma cape et Gorrak (" .. text .. ")")
    -- Objet pas encore en cache à l'entrée : le bandeau reprend le vrai nom quand le jeu le reçoit
    local realInfo = GetItemInfo
    GetInstanceInfo = function() return "Kalimdor", "none", 0, "", 0, 0, false, 1 end
    fire("PLAYER_ENTERING_WORLD")
    GetInstanceInfo = function() return "Stratholme", "party", 1, "Normal", 5, 0, false, 329 end
    GetItemInfo = function() return nil end
    fire("PLAYER_ENTERING_WORLD")
    check(banner.text:GetText():find("objet 13340", 1, true), "bandeau : nom provisoire")
    GetItemInfo = realInfo
    fire("GET_ITEM_INFO_RECEIVED", 13340, true)
    check(banner.text:GetText():find("[Objet 13340]", 1, true), "bandeau : vrai nom une fois l'objet reçu")
    fire("PLAYER_REGEN_DISABLED")
    check(not banner:IsShown(), "bandeau fermé au premier combat")
    GetInstanceInfo = function() return "Molten Core", "raid", 9, "Normal", 40, 0, false, 409 end
    fire("PLAYER_ENTERING_WORLD")
    check(not H.Banner():IsShown(), "pas de bandeau en raid")
    ForeverRosterDB.noBisBanner = true
    GetInstanceInfo = function() return "Stratholme", "party", 1, "Normal", 5, 0, false, 329 end
    fire("PLAYER_ENTERING_WORLD")
    check(not H.Banner():IsShown(), "bandeau coupé dans les Options")
    ForeverRosterDB.noBisBanner = nil
    S.party = {}

    -- Fiche du boss : une ligne « Pour ta BiS » quand le boss a quelque chose pour moi
    ns.Raid.ShowSheet({ name = "Baron Rivendare", rows = {} }, true)
    local w = ns.Raid.sheetWindow()
    local sheetText = w and (w.mine:GetText() .. "\n" .. w.text:GetText()) or ""
    check(sheetText:find(L["Pour ta BiS :"], 1, true) and sheetText:find("Objet 13340", 1, true), "fiche du boss : ligne BiS")
    ns.Raid.ShowSheet({ name = "Ragnaros", rows = {} }, true)
    check(not (w.mine:GetText() .. w.text:GetText()):find(L["Pour ta BiS :"], 1, true), "fiche d'un boss sans objet pour moi : pas de ligne")
    ns.Raid.HideSheet()

    -- Butin : « BiS ! » sur le bouton, une ligne dans le chat
    LootButton1, LootButton2 = CreateFrame(), CreateFrame()
    GetNumLootItems = function() return 2 end
    GetLootSlotLink = function(i) return link(i == 1 and 13340 or 2589) end
    local p0 = #printed
    fire("LOOT_OPENED")
    check(H.LootMark(1) and H.LootMark(1):IsShown() and not (H.LootMark(2) and H.LootMark(2):IsShown()), "fenêtre de butin : « BiS ! » sur la cape seulement")
    check(said(L("%s est dans ta BiS : %d / %d", link(13340), 2, 4), p0 + 1), "butin : ligne dans le chat")
    fire("LOOT_OPENED")
    GetLootSlotLink = function(i) return link(i == 1 and 8345 or 2589) end
    fire("LOOT_OPENED")
    check(not H.LootMark(1):IsShown(), "objet déjà porté : pas de « BiS ! »")
    -- Équipement : la ligne dit où en est la BiS
    INV[15] = 13340
    p0 = #printed
    fire("PLAYER_EQUIPMENT_CHANGED", 15)
    check(said("3 / 4", p0 + 1), "cape équipée : 3 / 4 dans le chat")
    INV[15] = 15138

    -- Vendeur : cadre doré sur l'objet de ma BiS, une ligne à l'ouverture
    MerchantItem1ItemButton, MerchantItem2ItemButton, MerchantItem3ItemButton = CreateFrame(), CreateFrame(), CreateFrame()
    MERCHANT_ITEMS_PER_PAGE = 10
    GetMerchantNumItems = function() return 3 end
    GetMerchantItemLink = function(i) return link(({ 2589, 280051, 4304 })[i]) end
    p0 = #printed
    fire("MERCHANT_SHOW")
    check(H.MerchantMark(2) and H.MerchantMark(2):IsShown() and not (H.MerchantMark(1) and H.MerchantMark(1):IsShown()), "vendeur : cadre sur l'objet de ma BiS")
    check(said("Objet 280051", p0 + 1), "vendeur : ligne dans le chat")

    -- Feuille de perso : liseré sur les emplacements déjà BiS (Tête), pas sur les autres (Dos)
    CharacterHeadSlot, CharacterBackSlot, CharacterWaistSlot, CharacterTrinket1Slot = CreateFrame(), CreateFrame(), CreateFrame(), CreateFrame()
    H.PaintPaperDoll()
    check(H.SlotMark(1) and H.SlotMark(1):IsShown() and H.SlotMark(14) and H.SlotMark(14):IsShown() and not (H.SlotMark(4) and H.SlotMark(4):IsShown()),
      "feuille de perso : Tête et Bijou 2 marqués, pas le Dos")

    -- Objet d'une ancienne quête de guilde ramassé : plus aucune ligne
    p0 = #printed
    fire("CHAT_MSG_LOOT", "Vous recevez le butin : " .. link(8169) .. "x5.", "Tournicoti")
    local n = 0
    for i = p0 + 1, #printed do if printed[i]:find("Brisa", 1, true) then n = n + 1 end end
    check(n == 0, "objet d'une ancienne quête ramassé : rien (" .. n .. ")")

    -- Infobulles : ma BiS ; plus de quête
    local lines = {}
    local tip = { AddLine = function(_, t) lines[#lines + 1] = t or "" end, Show = function() end }
    ns.Group.addTooltipLines(tip, 13340)
    local all = table.concat(lines, "\n")
    check(all:find(L("Ta BiS (%s)", L["Dos"]), 1, true), "infobulle : ta BiS (Dos)")
    lines = {}
    ns.Group.addTooltipLines(tip, 8169)
    all = table.concat(lines, "\n")
    check(not all:find("Brisa", 1, true), "infobulle : plus de quête de guilde")
  end
  GetInstanceInfo, GetNumLootItems, GetLootSlotLink, GetMerchantNumItems, GetMerchantItemLink = hk.GetInstanceInfo, hk.GetNumLootItems, hk.GetLootSlotLink, hk.GetMerchantNumItems, hk.GetMerchantItemLink
  MERCHANT_ITEMS_PER_PAGE = hk.MERCHANT_ITEMS_PER_PAGE
  LootButton1, LootButton2, MerchantItem1ItemButton, MerchantItem2ItemButton, MerchantItem3ItemButton = nil, nil, nil, nil, nil
  CharacterHeadSlot, CharacterBackSlot, CharacterWaistSlot, CharacterTrinket1Slot = nil, nil, nil, nil

  -- BiS complète : une seule annonce, par message d'addon à la guilde. On regarde ce que l'addon confie à sa file
  -- d'envoi de basse priorité : la file elle-même (débit, combat, renvois) a ses propres tests, et son allocation
  -- dépend de l'horloge laissée par les sections d'avant
  local realSendLow, sent = ns.Raid.SendLow, {}
  ns.Raid.SendLow = function(msg, dist, target) sent[#sent + 1] = { msg = msg, dist = dist, target = target } return true end
  local sentBefore = #sent
  B.CheckComplete()
  check(#sent == sentBefore, "pas complète : rien ne part")
  INV[15], INV[6] = 13340, 280051
  B.CheckComplete()
  local bc = {}
  for i = sentBefore + 1, #sent do if sent[i].msg:match("^BC;") then bc[#bc + 1] = sent[i] end end
  check(#bc == 1 and bc[1].msg == "BC;Tournicoti;Feral Cat;4" and bc[1].dist == "GUILD", "BiS complète : BC à la guilde (" .. tostring(bc[1] and bc[1].msg) .. ")")
  B.CheckComplete()
  local n = 0 for i = sentBefore + 1, #sent do if sent[i].msg:match("^BC;") then n = n + 1 end end
  check(n == 1, "une seule annonce par perso et par spé")
  -- Reçue d'un guildé : une ligne chez moi ; option coupée : ni envoi ni ligne
  local p0 = #printed
  fire("CHAT_MSG_ADDON", "FRoster", "BC;Gorrak;Fury;16", "GUILD", "Gorrak Fendroc")
  local seen = false
  for i = p0 + 1, #printed do if printed[i]:find("Gorrak") and printed[i]:find("16 / 16") then seen = true end end
  check(seen, "annonce d'un guildé affichée")
  ForeverRosterDB.noBisAnnounce = true
  ns.charDB().bisDone = nil
  sentBefore, p0 = #sent, #printed
  B.CheckComplete()
  fire("CHAT_MSG_ADDON", "FRoster", "BC;Gorrak;Fury;16", "GUILD", "Gorrak Fendroc")
  check(#sent == sentBefore, "option coupée : pas d'envoi")
  seen = false
  for i = p0 + 1, #printed do if printed[i]:find("Gorrak") and printed[i]:find("16 / 16") then seen = true end end
  check(not seen, "option coupée : pas de ligne à la réception")
  ForeverRosterDB.noBisAnnounce = keep.noBisAnnounce
  ns.Raid.SendLow = realSendLow

  -- Valeur cachée du jeu : ignorée
  local SECRET = {}
  issecretvalue = function(v) return v == SECRET end
  GetInventoryItemID = function(_, slot) if slot == 15 then return SECRET end return INV[slot] end
  have = B.Count()
  check(have == 3, "objet porté caché : compté comme absent, sans erreur")
  -- Nom d'instance et lien de butin cachés : rien d'affiché, aucune erreur
  local hk2 = { GetInstanceInfo = GetInstanceInfo, GetNumLootItems = GetNumLootItems, GetLootSlotLink = GetLootSlotLink }
  GetInstanceInfo = function() return SECRET, SECRET, 1, "", 5, 0, false, SECRET end
  GetNumLootItems = function() return 1 end
  GetLootSlotLink = function() return SECRET end
  if ns.Hooks then ns.Hooks.Banner():Hide() end
  local p1, e1 = #printed, errors()
  fire("PLAYER_ENTERING_WORLD")
  fire("LOOT_OPENED")
  check(errors() == e1 and not (ns.Hooks and ns.Hooks.Banner():IsShown()), "instance et butin cachés : ni bandeau ni erreur")
  for i = p1 + 1, #printed do check(not printed[i]:find(L["est dans ta BiS"] or "BiS", 1, true), "butin caché : pas de ligne") end
  GetInstanceInfo, GetNumLootItems, GetLootSlotLink = hk2.GetInstanceInfo, hk2.GetNumLootItems, hk2.GetLootSlotLink
  issecretvalue = keep.issecretvalue
  GetInventoryItemID = function(_, slot) return INV[slot] end

  -- Perso sans liste
  S.me = "Inconnu"
  ns.UI.Show("bis")
  check(shown(L["Pas d'objectif BiS pour ce perso : choisis-le sur la fiche du site (Objectif BiS), puis synchro."]), "onglet BiS sans liste : la consigne")
  check(B.Mine() == nil and select(2, B.Count()) == 0 and #B.ByPlace() == 0 and B.IsMine(13340) == nil, "perso sans liste : rien, sans erreur")

  check(errors() == before, "aucune erreur Lua (BiS en jeu)")
  UnitName, GetInventoryItemID, IsInGroup, GetNumGroupMembers, IsInGuild = keep.UnitName, keep.GetInventoryItemID, keep.IsInGroup, keep.GetNumGroupMembers, keep.IsInGuild
  ForeverRosterDB.groups = keep.groups
  ns.charDB().bisDone = nil
  assert(#failed == 0, "section 8 quaterdecies :\n  " .. table.concat(failed, "\n  "))
end
bisInGame()

-- 8 quindecies pre. Journal de raid, écran : tant que l'onglet n'a pas été ouvert, rien n'est créé (ni région, ni texte, ni dessin).
-- Avant la première entrée dans un raid du Journal (ci-dessous, l'ouverture automatique ouvre l'onglet).
assert(ns.JournalUI and ns.JournalUI.IsBuilt and not ns.JournalUI.IsBuilt() and ns.JournalUI.Draws() == 0 and TEXTS["Carte du raid"] == nil,
  "Journal : rien de créé ni de dessiné avant la première ouverture de l'onglet")

-- 8 quindecies. Journal de raid (Journal.lua, 1.12.0) : les trois raids et leurs boss lus dans JournalData.lua, le raid où
-- je suis (GetInstanceInfo), le boss que le jeu désigne (identifiant, nom, alias), le suivi du run (kills, essais, « ce
-- soir »), la remise à zéro du mercredi 5 h, le verrou du jeu (GetSavedInstanceEncounterInfo, seulement s'il existe).
local function journalLogic()
  local J = ns.Journal
  assert(J and J.Raids and J.Raid and J.Boss and J.Here and J.Match and J.Kill and J.Try and J.Killed and J.Tries and J.Next
    and J.Progress and J.ResetIfDue and J.OnChange and J.Data, "Journal.lua chargé")
  local keep = { GetInstanceInfo = GetInstanceInfo, time = time, issecretvalue = issecretvalue, run = ns.charDB().journalRun,
    journal = ForeverRosterDB.journal, GetServerTime = GetServerTime, GNS = GetNumSavedInstances, GSI = GetSavedInstanceInfo,
    GSE = GetSavedInstanceEncounterInfo }
  local failed, before = {}, errors()
  local function check(ok, what) if not ok then failed[#failed + 1] = what end end
  local function eq(a, b, what) check(a == b, what .. " (obtenu " .. tostring(a) .. ", attendu " .. tostring(b) .. ")") end
  local function inst(name, kind, mapId) GetInstanceInfo = function() return name, kind, 1, "", 40, 0, false, mapId end end
  local function reset() ns.charDB().journalRun = nil end
  reset()
  local NOW = 1790000000
  GetServerTime = function() return NOW end

  -- Catalogue : trois raids, Onyxia a sa carte 249
  eq(#J.Raids(), 3, "trois raids")
  check(J.Raid("ony") and J.Raid("ony").mapId == 249 and J.Raid("zzz") == nil, "raid par clé")
  check(J.Boss("ony", "ony:onyxia") and J.Boss("ony", "bd:chillhowl") == nil, "boss par clé")

  -- Où suis-je
  inst("Onyxia's Lair", "raid", 249)
  eq(J.Here(), "ony", "Here : Onyxia par la carte")
  inst("Nom inconnu", "raid", 249)
  eq(J.Here(), "ony", "Here : la carte prime sur le nom")
  inst("Barrow Deeps", "raid", 9999)
  eq(J.Here(), "bd", "Here : Barrow Deeps par le nom")
  inst("Orgrimmar", "none", 1)
  eq(J.Here(), nil, "Here : hors instance")
  GetInstanceInfo = nil
  eq(J.Here(), nil, "Here : sans GetInstanceInfo")
  issecretvalue = function(v) return v == "SECRET" end
  inst("SECRET", "raid", 249)
  eq(J.Here(), nil, "Here : valeur illisible")
  inst("Onyxia's Lair", "raid", "SECRET")
  eq(J.Here(), nil, "Here : carte illisible")
  issecretvalue = keep.issecretvalue

  -- Onyxia : ENCOUNTER_END réussi (1084)
  inst("Onyxia's Lair", "raid", 249)
  fire("ENCOUNTER_END", 1084, "Onyxia", 9, 40, 1)
  check(J.Killed("ony", "ony:onyxia") == NOW, "Onyxia tuée à l'heure du serveur")
  eq(J.Next("ony"), nil, "plus de boss à tuer")
  local k, total, tonight = J.Progress("ony")
  check(k == 1 and total == 1 and tonight == true, "progression 1/1 ce soir")
  eq(J.Tries("ony", "ony:onyxia"), 1, "un kill = un essai")

  -- Chillhowl : deux échecs puis un kill, par le nom du jeu (pas d'identifiant)
  inst("Barrow Deeps", "raid", 9999)
  fire("ENCOUNTER_END", 5555, "Chillhowl", 9, 10, 0)
  fire("ENCOUNTER_END", 5555, "Chillhowl", 9, 10, 0)
  eq(J.Tries("bd", "bd:chillhowl"), 2, "deux essais ratés")
  eq(J.Next("bd"), "bd:chillhowl", "Chillhowl reste le prochain")
  fire("ENCOUNTER_END", 5555, "Chillhowl", 9, 10, 1)
  eq(J.Tries("bd", "bd:chillhowl"), 3, "trois essais avec le kill")
  eq(J.Next("bd"), "bd:elder tangleclaw", "le prochain boss")

  -- Alias du catalogue (BOSS_ALIASES est vide dans les données livrées : alias ajouté en mémoire le temps du test)
  local boss = J.Boss("bd", "bd:ravus and darlissa")
  local keepAliases = boss.aliases
  boss.aliases = { "Ravus & Darlissa" }
  fire("ENCOUNTER_END", 1, "Ravus & Darlissa", 9, 10, 1)
  check(J.Killed("bd", "bd:ravus and darlissa"), "alias : Ravus and Darlissa coché")
  boss.aliases = keepAliases
  eq(J.Match("bd", nil, "RAVUS and darlissa"), "bd:ravus and darlissa", "nom du catalogue sans tenir compte de la casse")

  -- Rencontre inconnue : rien de coché, aucune erreur ; hors des raids du Journal : rien non plus
  local killsBefore = J.Progress("bd")
  fire("ENCOUNTER_END", 1, "Zzz", 9, 10, 1)
  fire("ENCOUNTER_END", 1, "Zzz", 9, 10, 0)
  eq((J.Progress("bd")), killsBefore, "rencontre inconnue : rien de coché")
  eq(J.Tries("bd", "bd:zzz"), 0, "rencontre inconnue : aucun essai")
  inst("Molten Core", "raid", 409)
  fire("ENCOUNTER_END", 663, "Lucifron", 9, 40, 1)
  check(J.Killed("ony", "ony:lucifron") == nil and J.Raid("mc") == nil, "autre raid : rien")
  local savedRun = ns.charDB().journalRun
  reset()
  issecretvalue = function(v) return v == "SECRET" end
  inst("Onyxia's Lair", "raid", 249)
  fire("ENCOUNTER_END", 1084, "SECRET", 9, 40, "SECRET")
  fire("ENCOUNTER_END", "SECRET", "SECRET", 9, 40, 1)
  issecretvalue = keep.issecretvalue
  check(J.Killed("ony", "ony:onyxia") == nil and J.Tries("ony", "ony:onyxia") == 0, "rencontre illisible : ni kill ni essai")
  ns.charDB().journalRun = savedRun
  -- errors() voit-il ce que ns.safe avale ? (il compte les lignes imprimées avec « erreur », dont celle de ns.safe)
  local e0 = errors()
  ns.safe("test", function() error("boum") end)
  check(errors() == e0 + 1, "errors() compte les erreurs avalées par ns.safe")
  before = before + 1 -- celle-là est voulue

  -- /reload : la sauvegarde est écrite sur disque (copie profonde), la table vivante est jetée, la copie relue
  local function deep(t) if type(t) ~= "table" then return t end local c = {} for k, v in pairs(t) do c[k] = deep(v) end return c end
  local resetBd = ns.charDB().journalRun.bd.resetAt
  local disk = deep(ns.charDB().journalRun)
  ns.charDB().journalRun = nil
  check(J.Killed("ony", "ony:onyxia") == nil, "table vivante jetée : plus de kill")
  ns.charDB().journalRun = disk
  check(J.Tries("bd", "bd:chillhowl") == 3 and J.Tries("bd", "bd:zzz") == 0 and ns.charDB().journalRun.bd.resetAt == resetBd and resetBd,
    "après /reload : essais et resetAt")
  check(J.Killed("ony", "ony:onyxia") == NOW and J.Killed("bd", "bd:chillhowl") == NOW, "après /reload : kills")
  fire("PLAYER_ENTERING_WORLD")
  check(J.Killed("ony", "ony:onyxia") and J.Tries("bd", "bd:chillhowl") == 3, "entrée dans le monde : rien perdu")

  -- OnChange : prévenu d'un kill, d'un essai et d'une remise à zéro
  local changes = 0
  J.OnChange(function() changes = changes + 1 end)
  J.Try("bd", "bd:amethrax")
  J.Kill("bd", "bd:amethrax")
  check(changes == 2, "OnChange : essai et kill (" .. changes .. ")")

  -- Kill de la veille : compté, mais plus « ce soir »
  reset()
  J.Kill("ony", "ony:onyxia", NOW - 20 * 3600)
  k, total, tonight = J.Progress("ony")
  check(k == 1 and total == 1 and tonight == false, "kill de la veille : 1/1, pas ce soir")

  -- Remise à zéro : resetAt = prochain mercredi 5 h (heure de Paris), calculé par la Taverne
  reset()
  J.Kill("ony", "ony:onyxia", NOW)
  local at = ns.charDB().journalRun.ony.resetAt
  check(at and at > NOW and at == ns.TavernCore.NextGrant(NOW) and at - NOW <= 7 * 86400, "resetAt : prochain mercredi 5 h")
  check(not J.ResetIfDue(at - 1) and J.Killed("ony", "ony:onyxia"), "avant l'heure : rien n'est vidé")
  changes = 0
  check(J.ResetIfDue(at + 1) and changes == 1, "après resetAt : remise à zéro annoncée")
  k, total = J.Progress("ony")
  check(k == 0 and total == 1 and J.Killed("ony", "ony:onyxia") == nil, "remise à zéro : 0 / 1")
  -- un kill après le resetAt vide d'abord l'ancien run
  J.Kill("ony", "ony:onyxia", NOW)
  GetServerTime = function() return at + 100 end
  J.Try("bd", "bd:chillhowl")
  check(J.Killed("ony", "ony:onyxia") == nil, "un essai après resetAt remet les anciens kills à zéro")
  GetServerTime = function() return NOW end

  -- Données de guilde : vides sans sauvegarde, fusion sinon
  ForeverRosterDB.journal = nil
  local d = J.Data()
  check(type(d.plans) == "table" and next(d.plans) == nil and next(d.edits) == nil and next(d.places) == nil and next(d.chances) == nil,
    "Data : tables vides")
  ForeverRosterDB.journal = {
    g1 = { plans = { a = 1, b = 1 }, edits = { e = "x" } },
    g2 = { plans = { b = 2 }, places = { p = 3 }, chances = { c = 4 } },
    g3 = "pas une table",
  }
  d = J.Data()
  check(d.plans.a == 1 and d.plans.b == 2 and d.edits.e == "x" and d.places.p == 3 and d.chances.c == 4, "Data : blocs fusionnés")
  ForeverRosterDB.journal = keep.journal

  -- Verrou du jeu : sans les trois fonctions, rien ne se passe ; avec, les boss tués sont cochés, sans erreur sur du secret
  reset()
  GetNumSavedInstances, GetSavedInstanceInfo, GetSavedInstanceEncounterInfo = nil, nil, nil
  inst("Barrow Deeps", "raid", 9999)
  fire("PLAYER_ENTERING_WORLD")
  eq((J.Progress("bd")), 0, "verrou : fonctions absentes, rien de coché")
  GetNumSavedInstances = function() return 2 end
  GetSavedInstanceInfo = function(i)
    if i == 1 then return "Molten Core", 1, 0, 1, true, false, 0, true, 40, "", 1, 1 end
    return "Barrow Deeps", 2, 3600, 1, true, false, 0, true, 10, "", 3, 2
  end
  GetSavedInstanceEncounterInfo = function(i, e)
    if i == 1 then return "Lucifron", 0, true end
    return ({ "Chillhowl", "Elder Tangleclaw", "Khalith the Dreadspinner" })[e], 0, e <= 2
  end
  fire("PLAYER_ENTERING_WORLD")
  check(J.Killed("bd", "bd:chillhowl") and J.Killed("bd", "bd:elder tangleclaw") and not J.Killed("bd", "bd:khalith the dreadspinner"),
    "verrou : les boss tués du jeu sont cochés")
  eq((J.Progress("bd")), 2, "verrou : deux kills")
  local _, _, ceSoir = J.Progress("bd")
  eq(ceSoir, false, "verrou : kills repris du verrou, jamais « ce soir »")
  eq(ns.charDB().journalRun.bd.resetAt, NOW + 3600, "verrou : remise à zéro donnée par le jeu")
  J.Kill("bd", "bd:amethrax")
  J.Kill("bd", "bd:chillhowl") -- vu en vrai : plus « repris »
  eq(ns.charDB().journalRun.bd.synced["bd:chillhowl"], nil, "kill vu en vrai : plus marqué repris")
  -- sans durée lisible (0, absente, illisible) : mercredi 5 h
  reset()
  local realInfo = GetSavedInstanceInfo
  GetSavedInstanceInfo = function(i) local r = { realInfo(i) } r[3] = 0 return unpack(r) end
  fire("PLAYER_ENTERING_WORLD")
  eq(ns.charDB().journalRun.bd.resetAt, ns.TavernCore.NextGrant(NOW), "verrou : durée 0, mercredi 5 h")
  reset()
  issecretvalue = function(v) return v == "SECRET" end
  GetSavedInstanceInfo = function(i) local r = { realInfo(i) } r[3] = "SECRET" return unpack(r) end
  fire("PLAYER_ENTERING_WORLD")
  eq(ns.charDB().journalRun.bd.resetAt, ns.TavernCore.NextGrant(NOW), "verrou : durée illisible, mercredi 5 h")
  issecretvalue = keep.issecretvalue
  GetSavedInstanceInfo = realInfo
  reset()
  issecretvalue = function(v) return v == "SECRET" end
  GetSavedInstanceEncounterInfo = function() return "SECRET", 0, "SECRET" end
  fire("PLAYER_ENTERING_WORLD")
  GetSavedInstanceInfo = function() return "SECRET", 2, 0, 1, "SECRET", false, 0, true, 10, "", "SECRET", 2 end
  fire("PLAYER_ENTERING_WORLD")
  GetSavedInstanceEncounterInfo = function() error("boum") end
  GetSavedInstanceInfo = function() return "Barrow Deeps", 2, 0, 1, true, false, 0, true, 10, "", 3, 2 end
  fire("PLAYER_ENTERING_WORLD")
  eq((J.Progress("bd")), 0, "verrou illisible ou en erreur : rien de coché")
  issecretvalue = keep.issecretvalue

  check(errors() == before, "aucune erreur Lua (Journal)")
  GetInstanceInfo, time, issecretvalue, GetServerTime = keep.GetInstanceInfo, keep.time, keep.issecretvalue, keep.GetServerTime
  GetNumSavedInstances, GetSavedInstanceInfo, GetSavedInstanceEncounterInfo = keep.GNS, keep.GSI, keep.GSE
  ns.charDB().journalRun = keep.run
  ForeverRosterDB.journal = keep.journal
  assert(#failed == 0, "section 8 quindecies (Journal) :\n  " .. table.concat(failed, "\n  "))
end
journalLogic()

-- 8 quindecies bis. Journal de raid, suite (1.12.0) : boss vaincus dans le bilan (ligne B, hors du compte de END), butin tombé par boss (J.Dropped), chances (J.Chance, dès 10 kills) et butin possible (J.Possible).
local function journalLoot()
  local J, R = ns.Journal, ns.Recorder
  assert(J and J.Dropped and J.Chance and J.Possible, "Journal.lua : Dropped, Chance, Possible")
  local keep = { GetInstanceInfo = GetInstanceInfo, time = time, GetServerTime = GetServerTime, journal = ForeverRosterDB.journal,
    run = ns.charDB().journalRun, logs = ForeverRosterDB.raidLogs, current = R.current, boss = R.boss, GID = GetInventoryItemID,
    IsMine = ns.Bis.IsMine, issecretvalue = issecretvalue }
  local failed, before = {}, errors()
  local function check(ok, what) if not ok then failed[#failed + 1] = what end end
  local function eq(a, b, what) check(a == b, what .. " (obtenu " .. tostring(a) .. ", attendu " .. tostring(b) .. ")") end
  local NOW = 1790000000
  time = function() return NOW end
  GetServerTime = function() return NOW end
  ns.charDB().journalRun = nil
  GetInstanceInfo = function() return "Onyxia's Lair", "raid", 1, "", 40, 0, false, 249 end
  ForeverRosterDB.raidLogs = {}
  R.current, R.boss = nil, nil

  -- Pas de relevé : rien à dire du butin tombé
  eq(J.Dropped("ony", "ony:onyxia"), nil, "Dropped : pas de relevé")

  -- Un relevé en cours : un kill d'Onyxia y est noté, après les L
  local log = { raidId = "r-journal", name = "Soirée", group = "g", start = NOW - 600, stop = NOW, recorder = "Tournicoti", people = { Thalion = { first = NOW - 600, last = NOW, n = 3 } },
    loot = {} }
  ForeverRosterDB.raidLogs["r-journal"] = log
  R.current = "r-journal"
  fire("ENCOUNTER_END", 1084, "Onyxia", 9, 40, 0)
  check(log.kills == nil, "un essai raté ne note pas de kill")
  fire("ENCOUNTER_END", 1084, "Onyxia", 9, 40, 1)
  check(log.kills and #log.kills == 1 and log.kills[1].boss == "Onyxia" and log.kills[1].at == NOW and log.kills[1].tries == 2, "kill noté dans le relevé, avec ses deux essais")
  R.current = nil
  fire("ENCOUNTER_END", 1084, "Onyxia", 9, 40, 1)
  eq(#log.kills, 1, "hors relevé : rien de noté")
  R.current = "r-journal"

  -- Limites du site : nom du boss coupé à 60 caractères sans casser une lettre, 60 boss au plus par relevé
  local long = string.rep("é", 70)
  log.kills = nil
  fire("ENCOUNTER_END", 9001, long, 9, 40, 1)
  eq(#log.kills[1].boss, 120, "nom de boss coupé à 60 caractères (UTF-8 entier)")
  for i = 1, 70 do fire("ENCOUNTER_END", 9100 + i, "Boss " .. i, 9, 40, 1) end
  eq(#log.kills, 60, "60 boss au plus dans un relevé")
  log.kills = { { boss = "Onyxia", at = NOW, tries = 2 } }

  -- Butin : deux objets sur Onyxia (dont un gardé à remettre), un sur un autre boss
  log.loot = {
    { id = 17068, who = "Thalion", at = NOW, boss = "Onyxia", method = "sr", response = "", detail = "85" },
    { id = 17064, who = "Thalion", at = NOW, boss = "Onyxia", state = "hand", want = "Greta", method = "council", response = "bis", detail = "3 votes" },
    { id = 19019, who = "Pikou", at = NOW, boss = "Ragnaros" },
  }
  local blk = R.Block(log)
  check(blk:find("\nL;19019;Pikou;%d+;Ragnaros\nB;Onyxia;%d+;2\nEND;4;"), "bloc : B après les L, avant END (compte de END sans B) : " .. blk)
  check(select(2, blk:gsub("\nB;", "")) == 1, "une seule ligne B")
  local drops = J.Dropped("ony", "ony:onyxia")
  check(drops and #drops == 2 and drops[1].id == 17068 and drops[1].method == "sr" and drops[2].id == 17064 and drops[2].state == "hand" and drops[2].want == "Greta",
    "Dropped : les deux objets d'Onyxia, dans l'ordre, avec méthode et état")
  eq(#J.Dropped("ony", "ony:onyxia"), 2, "Dropped : l'autre boss est laissé de côté")
  R.current = nil
  check(J.Dropped("ony", "ony:onyxia") ~= nil, "Dropped : le dernier relevé (moins de 3 h) sert aussi")
  log.stop = NOW - 4 * 3600
  eq(J.Dropped("ony", "ony:onyxia"), nil, "Dropped : relevé trop vieux, rien")
  log.stop = NOW

  -- Chances : sous 10 kills rien ; 14 kills, 4 fois → 4, 14
  ForeverRosterDB.journal = { g = { chances = { ["ony:onyxia"] = { kills = 9, items = { [17068] = 3 } } } } }
  eq(J.Chance("ony:onyxia", 17068), nil, "Chance : 9 kills, rien")
  ForeverRosterDB.journal = { g = { chances = { ["ony:onyxia"] = { kills = 14, items = { [17068] = 4 } } } } }
  local n, kills = J.Chance("ony:onyxia", 17068)
  check(n == 4 and kills == 14, "Chance : 4 fois sur 14 kills")
  n, kills = J.Chance("ony:onyxia", 17064)
  check(n == 0 and kills == 14, "Chance : objet jamais tombé, 0 sur 14")
  eq(J.Chance("ony:inconnu", 17068), nil, "Chance : boss sans données")

  -- Possible : BiS, porté, chances
  ns.Bis.IsMine = function(id) return id == 17068 and 6 or nil end
  GetInventoryItemID = function(_, slot) return slot == 1 and 17064 or nil end
  local poss = J.Possible("ony", "ony:onyxia")
  local by = {}
  for _, e in ipairs(poss or {}) do by[e.id] = e end
  check(#poss == #J.Boss("ony", "ony:onyxia").loot, "Possible : un par objet du catalogue")
  check(by[17068] and by[17068].bis and not by[17068].worn and by[17068].n == 4 and by[17068].kills == 14, "Possible : BiS, chances 4 / 14")
  check(by[17064] and by[17064].worn and not by[17064].bis, "Possible : objet porté")
  ForeverRosterDB.journal = nil
  poss = J.Possible("ony", "ony:onyxia")
  check(poss[1] and poss[1].n == nil and poss[1].kills == nil, "Possible : sans chances, n absent")
  eq(J.Possible("zzz", "zzz:x"), nil, "Possible : raid inconnu")

  check(errors() == before, "aucune erreur Lua (Journal, butin)")
  GetInstanceInfo, time, GetServerTime, GetInventoryItemID, issecretvalue = keep.GetInstanceInfo, keep.time, keep.GetServerTime, keep.GID, keep.issecretvalue
  ns.Bis.IsMine = keep.IsMine
  ForeverRosterDB.journal, ForeverRosterDB.raidLogs = keep.journal, keep.logs
  ns.charDB().journalRun = keep.run
  R.current, R.boss = keep.current, keep.boss
  assert(#failed == 0, "section 8 quindecies bis (Journal, butin) :\n  " .. table.concat(failed, "\n  "))
end
journalLoot()

-- 8 quindecies quater. Journal de raid, données de guilde (1.12.0) : le bloc FRJ du site lu au collage et par Roster
-- Companion (Format.ParseFRJ), gardé dans ForeverRosterDB.journal (J.Load), fusionné par J.Data.
local function journalLoad()
  local J, C = ns.Journal, ns.Companion
  assert(J and J.Load, "Journal.lua : Load")
  local keep = { journal = ForeverRosterDB.journal, groups = ForeverRosterDB.groups, lastLoad = ForeverRosterDB.lastLoad,
    comp = ForeverRosterDB.companion, data = rawget(_G, "ForeverRosterData"), time = time }
  local failed, before = {}, errors()
  local function check(ok, what) if not ok then failed[#failed + 1] = what end end
  local function eq(a, b, what) check(a == b, what .. " (obtenu " .. tostring(a) .. ", attendu " .. tostring(b) .. ")") end
  local function readAll(path) local f = assert(io.open(path)) local t = f:read("*a") f:close() return t end
  local FRJ, FRG = readAll("addon/tests/sample.frj"), readAll("addon/tests/sample.frg")
  local GID = "4f1e2d3c-b4a5-4697-8a7b-6c5d4e3f2a1b"
  local function fresh() ForeverRosterDB.journal = nil ForeverRosterDB.groups = {} ForeverRosterDB.lastLoad = nil ForeverRosterDB.companion = nil end

  -- Collage d'un texte FRJ + FRG : le groupe ET le Journal sont chargés ; chiffres lisibles par J.Chance
  fresh()
  local fired = 0
  J.OnChange(function() fired = fired + 1 end)
  local ok = ns.UI.LoadFromSite(FRJ .. "\n" .. FRG)
  check(ok, "collage FRJ + FRG accepté")
  check(#ns.Group.List() == 2, "collage FRJ + FRG : les deux groupes chargés comme avant")
  local blk = ForeverRosterDB.journal and ForeverRosterDB.journal[GID]
  check(blk and blk.at == 1794000000 and blk.sig and blk.sig.key == "a3de5db8" and blk.text and blk.text:match("^FRJ;1;") and blk.text:match("END;10$"), "bloc gardé avec sa date, sa signature et son texte signé")
  eq(fired, 1, "écouteur de J.OnChange appelé une fois")
  local n, kills = J.Chance("ony:onyxia", 18205)
  check(n == 3 and kills == 12, "J.Chance rend les chiffres du bloc : " .. tostring(n) .. "/" .. tostring(kills))
  local d = J.Data()
  check(d.edits["ony:onyxia"].tank.version == 1765000100 and #d.edits["ony:onyxia"].tank.lines == 2, "J.Data : retouche du bloc")
  check(d.plans["7c4b5a6f-e7d8-49ca-bdae-9f8a7b6c5d4e"][1].positions[3].names[2] == "Thalion", "J.Data : plan du bloc")
  check(d.places["ony:onyxia"].frame.w == 420, "J.Data : place du bloc")
  local tac = J.Tactic("ony", "ony:onyxia")
  check(tac and tac.blocks.tank and tac.blocks.tank.edited and tac.blocks.tank.lines[1] == "Gorrak tient Onyxia dos au mur", "J.Tactic lit la retouche chargée")

  -- Texte FRG seul : le Journal reste intact ; même texte rejoué : rien de neuf, pas d'écouteur
  ok = ns.UI.LoadFromSite(FRG)
  check(ok and ForeverRosterDB.journal[GID] == blk and J.Chance("ony:onyxia", 18205) == 3, "texte FRG seul : Journal inchangé")
  eq(fired, 1, "texte FRG seul : écouteur non appelé")
  eq(J.Load(FRJ, "paste"), 0, "même bloc rejoué : rien de pris")
  eq(fired, 1, "même bloc rejoué : écouteur non appelé")

  -- Bloc plus ancien ignoré ; plus récent pris ; un bloc sans ligne (END;0) plus récent remplace le mien
  local older = FRJ:gsub("^FRJ;1;" .. GID .. ";1794000000", "FRJ;1;" .. GID .. ";1793999999", 1)
  eq(J.Load(older, "paste"), 0, "bloc plus ancien : ignoré")
  eq(ForeverRosterDB.journal[GID].at, 1794000000, "bloc plus ancien : le mien reste")
  local newer = "FRJ;1;" .. GID .. ";1794000500;Les Veilleurs\nK;ony:onyxia;1;100;200;;;;\nC;ony:onyxia;40;17078:9\nEND;2"
  eq(J.Load(newer, "paste"), 1, "bloc plus récent : pris")
  eq(fired, 2, "bloc plus récent : écouteur appelé")
  check(J.Data().places["ony:onyxia"].x == 100 and next(J.Data().edits) == nil, "bloc plus récent : remplace le mien (les retouches s'en vont)")
  eq(select(1, J.Chance("ony:onyxia", 17078)), 9, "bloc plus récent : nouvelles chances")
  eq(J.Load("FRJ;1;" .. GID .. ";1794000900;Les Veilleurs\nEND;0", "paste"), 1, "bloc sans ligne, plus récent : remplace le mien")
  check(next(J.Data().places) == nil and J.Chance("ony:onyxia", 17078) == nil, "bloc sans ligne : Journal vidé de ce groupe")
  -- Texte abîmé ou version inconnue : rien ne bouge, pas d'erreur
  eq(J.Load("FRJ;1;" .. GID .. ";1799999999;X\nK;ony:onyxia;1;1;1;;;;\nEND;5", "paste"), 0, "END faux : refusé")
  eq(J.Load("FRJ;2;" .. GID .. ";1799999999;X\nEND;0", "paste"), 0, "version 2 : ignorée")
  eq(J.Load(nil), 0, "J.Load(nil) : 0")
  eq(J.Load("rien du tout"), 0, "J.Load sans bloc : 0")
  eq(ForeverRosterDB.journal[GID].at, 1794000900, "textes abîmés : mon bloc reste")

  -- Roster Companion : le texte de l'appli met aussi le Journal à jour ; sans FRJ, rien n'est effacé
  ForeverRosterDB.journal = nil
  local t0 = 1794100000
  time = function() return t0 end
  ForeverRosterData = { v = 1, at = t0, app = "0.5.0", frgAt = t0 + 5, frg = FRJ .. "\n" .. FRG }
  C.Apply()
  check(ForeverRosterDB.journal and ForeverRosterDB.journal[GID] and #ns.Group.List() == 2, "Companion : FRJ + FRG chargés")
  check(ForeverRosterDB.journal[GID].origin and ForeverRosterDB.journal[GID].origin.how == "companion", "Companion : origine notée")
  ForeverRosterData = { v = 1, at = t0 + 10, app = "0.5.0", frgAt = t0 + 20, frg = FRG }
  C.Apply()
  check(ForeverRosterDB.journal[GID] and J.Chance("ony:onyxia", 18205) == 3, "Companion : texte sans FRJ, le Journal n'est pas effacé")
  ForeverRosterData = { v = 1, at = t0 + 30, app = "0.5.0", frgAt = t0 + 40, frg = "" }
  C.Apply()
  check(ForeverRosterDB.journal[GID] ~= nil, "Companion : plus aucun groupe, le Journal reste")

  -- Un Journal qui plante ne gêne pas les groupes (collage et Companion)
  local realLoad = J.Load
  J.Load = function() error("boum") end
  fresh()
  ok = ns.UI.LoadFromSite(FRJ .. "\n" .. FRG)
  check(ok and #ns.Group.List() == 2, "collage : Journal en erreur, groupes chargés")
  ForeverRosterData = { v = 1, at = t0 + 50, app = "0.5.0", frgAt = t0 + 60, frg = FRJ .. "\n" .. FRG }
  fresh()
  C.Apply()
  check(#ns.Group.List() == 2, "Companion : Journal en erreur, groupes chargés")
  J.Load = realLoad

  -- Fusion de plusieurs groupes : retouche la plus haute, places et chances du bloc le plus récent, plans par raid
  ForeverRosterDB.journal = {
    a = { at = 100, edits = { b1 = { tank = { version = 50, lines = { "vieux" } }, heal = { version = 10, lines = { "soin a" } } } },
      places = { b1 = { sheet = 1, x = 1, y = 1 } }, chances = { b1 = { kills = 11, items = {} } }, plans = { r1 = { { boss = "b1", version = 1, positions = {} } } } },
    b = { at = 200, edits = { b1 = { tank = { version = 40, lines = { "récent mais version basse" } }, heal = { version = 20, lines = { "soin b" } } } },
      places = { b1 = { sheet = 2, x = 2, y = 2 } }, chances = { b1 = { kills = 22, items = {} } }, plans = { r2 = { { boss = "b1", version = 1, positions = {} } } } },
  }
  d = J.Data()
  eq(d.edits.b1.tank.lines[1], "vieux", "fusion : version la plus haute (tank)")
  eq(d.edits.b1.heal.lines[1], "soin b", "fusion : version la plus haute (heal)")
  check(d.places.b1.sheet == 2 and d.chances.b1.kills == 22, "fusion : places et chances du bloc le plus récent")
  check(d.plans.r1 and d.plans.r2, "fusion : plans de tous les raids")

  -- Fusion gardée : deux appels sans changement rendent la même table ; un nouveau bloc, ou une sauvegarde remplacée, la renouvelle
  local function block(id, at, kills) return "FRJ;1;" .. id .. ";" .. at .. ";G\nC;b1;" .. kills .. ";\nM;Thalion\nEND;1" end
  ForeverRosterDB.journal = nil
  eq(J.Load(block("cache-a", 1000, 11), "collage"), 1, "cache : bloc chargé")
  local d1 = J.Data()
  check(J.Data() == d1, "cache : deux appels sans changement, la même table")
  eq(d1.chances.b1.kills, 11, "cache : données du bloc")
  eq(J.Load(block("cache-a", 1000, 99), "collage"), 0, "cache : bloc pas plus récent, rien de pris")
  check(J.Data() == d1, "cache : rien de pris, la même table")
  eq(J.Load(block("cache-a", 2000, 33), "collage"), 1, "cache : bloc plus récent chargé")
  local d2 = J.Data()
  check(d2 ~= d1 and d2.chances.b1.kills == 33, "cache : après un bloc plus récent, les nouvelles données")
  local saved = ForeverRosterDB.journal
  ForeverRosterDB.journal = { z = { at = 5, chances = { b1 = { kills = 44, items = {} } } } }
  check(J.Data().chances.b1.kills == 44, "cache : sauvegarde remplacée par un test, les données suivent")
  ForeverRosterDB.journal = nil
  eq(next(J.Data().chances), nil, "cache : sauvegarde retirée, plus rien")
  ForeverRosterDB.journal = saved
  eq(J.Data().chances.b1.kills, 33, "cache : sauvegarde d'avant remise, ses données")

  check(errors() == before, "aucune erreur Lua (Journal, chargement)")
  ForeverRosterDB.journal, ForeverRosterDB.groups, ForeverRosterDB.lastLoad, ForeverRosterDB.companion = keep.journal, keep.groups, keep.lastLoad, keep.comp
  ForeverRosterData, time = keep.data, keep.time
  assert(#failed == 0, "section 8 quindecies quater (Journal, chargement) :\n  " .. table.concat(failed, "\n  "))
end
journalLoad()

-- 8 quindecies ter. Journal de raid, écran (JournalUI.lua, 1.12.0) : l'onglet « Journal » (raid, liste des boss, page du boss),
-- le volet Butin (tombé ce soir, peut tomber), l'ouverture automatique en entrant dans un raid, rien de dessiné avant la
-- première ouverture, aucun redessin pendant une rencontre.
local function journalScreen()
  local J, R, U = ns.Journal, ns.Recorder, ns.UI
  local JU = ns.JournalUI
  assert(JU and JU.Open and JU.Select and JU.Model and JU.IsBuilt and JU.Draws and JU.Panes, "JournalUI.lua chargé")
  local keep = { GetInstanceInfo = GetInstanceInfo, time = time, GetServerTime = GetServerTime, journal = ForeverRosterDB.journal,
    run = ns.charDB().journalRun, logs = ForeverRosterDB.raidLogs, current = R.current, boss = R.boss, combat = InCombatLockdown,
    lang = ForeverRosterDB.lang, auto = ForeverRosterDB.journalAutoOpen, last = ForeverRosterDB.journalLast, tab = ForeverRosterDB.tab }
  local failed, before = {}, errors()
  local function check(ok, what) if not ok then failed[#failed + 1] = what end end
  local function eq(a, b, what) check(a == b, what .. " (obtenu " .. tostring(a) .. ", attendu " .. tostring(b) .. ")") end
  local NOW = 1790000000
  -- Ce que le dernier dessin a posé (et non un texte posé un jour : TEXTS ne dit pas ce qui est affiché maintenant)
  local function section(s) for _, t in ipairs(JU.Drawn().sections) do if t == s then return true end end return false end
  local function pill(s) for _, x in ipairs(JU.Drawn().pills) do if x.text == s then return x end end end
  time = function() return NOW end
  GetServerTime = function() return NOW end
  ns.charDB().journalRun = nil
  ForeverRosterDB.raidLogs = {}
  ForeverRosterDB.journal = nil
  ForeverRosterDB.lang, ForeverRosterDB.journalAutoOpen, ForeverRosterDB.journalLast = nil, nil, nil
  R.current, R.boss = nil, nil
  GetInstanceInfo = function() return "Orgrimmar", "none", 1, "", 0, 0, false, 1 end
  local function inOnyxia() GetInstanceInfo = function() return "Onyxia's Lair", "raid", 1, "", 40, 0, false, 249 end end
  local function outside() GetInstanceInfo = function() return "Orgrimmar", "none", 1, "", 0, 0, false, 1 end end

  -- Avant la première ouverture : l'entrée est dans la barre, rien n'est dessiné
  check(U.NavVisible("journal"), "l'entrée « Journal » est toujours visible")

  -- Sans aucune donnée du site (ni FRG ni FRJ) : Onyxia, volet Butin
  JU.Open("ony", "ony:onyxia", "loot")
  check(JU.IsBuilt() and ForeverRosterDB.tab == "journal" and U.pages.journal:IsShown() and U.IsOpen(), "Open : la fenêtre s'ouvre sur le Journal")
  local m = JU.Model()
  local boss = J.Boss("ony", "ony:onyxia")
  check(m and m.key == "ony" and m.bossKey == "ony:onyxia" and m.tab == "loot" and m.title == "Onyxia", "Model : Onyxia, volet Butin")
  eq(#m.possible, #boss.loot, "Peut tomber : un par objet du catalogue")
  check(section("PEUT TOMBER · " .. #boss.loot), "titre de section en capitales : PEUT TOMBER · n")
  local anyChance = false
  for _, e in ipairs(m.possible) do if e.n or e.kills then anyChance = true end end
  check(not anyChance and m.showChances == false, "sans données : aucun n / N")
  check(m.dropped == nil and section("PAS DE RELEVÉ POUR CE RAID"), "sans relevé : « Pas de relevé pour ce raid »")
  check(TEXTS["Moins de 10 kills connus du site : la liste seule, sans chiffres."] ~= nil, "note des moins de 10 kills")
  eq(m.raidLabel, "Onyxia's Lair", "raid choisi")
  eq(ForeverRosterDB.journalLast, "ony", "dernier raid consulté gardé")
  eq(m.progress, "0 boss tué sur 1", "progression sans kill")

  -- Les autres volets : la tactique, un texte d'attente, la carte à la place de la page
  JU.Open("ony", "ony:onyxia", "tactic")
  check(JU.Model().tab == "tactic" and JU.Model().tactic and not JU.Model().tactic.empty, "volet Tactique : la tactique de base d'Onyxia (détail plus bas)")
  JU.Open("ony", "ony:onyxia", "plan")
  check(TEXTS["Pas de plan pour ce boss"] ~= nil and JU.Model().tab == "plan", "volet Plan : texte d'attente")
  -- Carte du raid : le Gouffre (bd) n'a pas encore de feuille (texte d'attente) ; Onyxia a la sienne (relevée), sans texte d'attente
  JU.Open("bd", nil, "map")
  m = JU.Model()
  check(TEXTS["Pas de carte pour ce raid"] ~= nil and m.tab == "map" and m.bossKey == nil and m.title == J.Raid("bd").name, "Carte du raid sans feuille (bd) : texte d'attente, titre du raid")
  JU.Open("ony", nil, "map")
  m = JU.Model()
  local JM, waitText = ns.JournalMap, TEXTS["Pas de carte pour ce raid"]
  check(not (waitText and waitText.text == "Pas de carte pour ce raid" and waitText:IsShown()) and JM.Viewport() and JM.Viewport():IsShown()
    and m.tab == "map" and m.bossKey == nil and m.title == "Onyxia's Lair" and m.map and not m.map.empty,
    "Carte du raid d'Onyxia : sa feuille, pas de texte d'attente, titre du raid")
  check(type(JU.Panes.tactic) == "function" and type(JU.Panes.plan) == "function" and type(JU.Panes.map) == "function" and type(JU.Panes.loot) == "function",
    "un volet se remplace sans toucher au reste (JU.Panes)")

  -- Barre latérale : Select hors raid = dernier raid consulté, boss suivant
  ForeverRosterDB.journalLast = "bd"
  local r, b = JU.Select()
  check(r == "bd" and b == "bd:chillhowl", "Select hors raid : dernier raid consulté, premier boss non tué")
  inOnyxia()
  r, b = JU.Select()
  check(r == "ony" and b == "ony:onyxia", "Select dans Onyxia : le raid d'ici, le prochain boss")
  outside()

  -- Un raid choisi dans le menu : ses boss, la coche et « prochain »
  JU.Open("bd", "bd:khalith the dreadspinner", "loot")
  J.Kill("bd", "bd:chillhowl", NOW - 600)
  J.Kill("bd", "bd:elder tangleclaw", NOW - 300)
  m = JU.Model()
  check(m.bosses[1].killed and m.bosses[2].killed and not m.bosses[3].killed and m.bosses[3].next and not m.bosses[4].next, "liste des boss : coches, prochain")
  eq(m.progress, "2 boss tués sur 9 ce soir", "progression avec « ce soir »")
  eq(#m.bosses, #J.Raid("bd").bosses, "tous les boss du raid")

  -- Kill d'Onyxia avec relevé : coche, « Tombé ce soir · 2 », « à remettre à Pikou »
  ns.charDB().journalRun = nil
  local log = { raidId = "r-ui", name = "Soirée", group = "g", start = NOW - 600, stop = NOW, recorder = "Tournicoti",
    people = { Thalion = { first = NOW - 600, last = NOW, n = 3 } },
    loot = {
      { id = 17068, who = "Thalion", at = NOW, boss = "Onyxia", method = "council", response = "bis", detail = "3 voix" },
      { id = 17064, who = "Thalion", at = NOW, boss = "Onyxia", state = "hand", want = "Pikou", method = "roll", detail = "OS 41" },
      { id = 19019, who = "Greta", at = NOW, boss = "Ragnaros" },
    } }
  ForeverRosterDB.raidLogs["r-ui"] = log
  R.current = "r-ui"
  inOnyxia()
  JU.Open("ony", "ony:onyxia", "loot")
  fire("ENCOUNTER_END", 1084, "Onyxia", 9, 40, 1)
  m = JU.Model()
  check(m.bosses[1].killed and m.subtitle:find("tué", 1, true), "la ligne du boss porte la coche, le sous-titre dit tué")
  eq(#m.dropped, 2, "deux objets d'Onyxia (pas celui de l'autre boss)")
  check(section("TOMBÉ CE SOIR · 2"), "« TOMBÉ CE SOIR · 2 » (capitales accentuées)")
  check(pill("conseil · BiS · 3 voix") and not pill("conseil · BiS · 3 voix").dashed, "pastille du conseil : méthode, réponse, voix")
  local hand = pill("à remettre à Pikou · jet OS 41")
  check(hand and hand.dashed and #hand.pill.dashes > 8 and hand.pill.dashes[1]:IsShown(), "pastille « à remettre à Pikou · jet OS 41 » : contour en pointillés (petits traits)")
  check(pill("conseil · BiS · 3 voix") and #pill("conseil · BiS · 3 voix").pill.dashes == 0 or not pill("conseil · BiS · 3 voix").pill.dashes[1]:IsShown(), "pastille pleine : pas de traits")
  check(m.dropped[2].hand == "Pikou" and m.dropped[1].who == "Thalion", "objet à remettre : le porteur est Thalion, le receveur Pikou")
  check(m.progress == "1 boss tué sur 1 ce soir" or m.progress:find("1 boss tué sur 1", 1, true), "progression : 1 sur 1")

  -- Chances à partir de 10 kills : n / N et barre
  ForeverRosterDB.journal = { g = { chances = { ["ony:onyxia"] = { kills = 14, items = { [boss.loot[1]] = 4 } } } } }
  JU.Open("ony", "ony:onyxia", "loot")
  m = JU.Model()
  check(m.showChances and m.possible[1].n == 4 and m.possible[1].kills == 14, "chances : 4 / 14")
  check(TEXTS["vu sur 14 kills des guildes du site"] ~= nil and TEXTS["4 / 14"] ~= nil and TEXTS["0 / 14"] ~= nil, "chances : « n / N » et la mention du site")
  ForeverRosterDB.journal = nil

  -- Du texte du site à l'écran : un bloc FRJ chargé par J.Load (comme au collage), puis la ligne de l'objet 17068 du volet Butin
  local function frj(kills, at)
    return "FRJ;1;g-chances;" .. at .. ";Les Veilleurs\nC;ony:onyxia;" .. kills .. ";17068:4\nM;Thalion\nEND;1"
  end
  ForeverRosterDB.journal = nil
  eq(J.Load(frj(14, 1794000000), "collage"), 1, "chances : bloc à 14 kills chargé")
  JU.Open("ony", "ony:onyxia", "loot")
  eq(JU.Drawn().chances[17068], "4 / 14", "écran : la ligne de l'objet 17068 affiche « 4 / 14 »")
  eq(JU.Drawn().chances[17064], "0 / 14", "écran : un objet jamais tombé affiche « 0 / 14 »")
  eq(J.Load(frj(9, 1794000100), "collage"), 1, "chances : bloc plus récent à 9 kills chargé")
  JU.Open("ony", "ony:onyxia", "loot")
  eq(JU.Drawn().chances[17068], nil, "écran : sous 10 kills, aucun chiffre sur la ligne")
  check(next(JU.Drawn().chances) == nil and JU.Model().showChances == false, "écran : sous 10 kills, aucun chiffre nulle part")
  ForeverRosterDB.journal = nil

  -- En anglais
  ForeverRosterDB.lang = "en"
  JU.Open("ony", "ony:onyxia", "loot")
  check(section("DROPPED TONIGHT · 2") and section("CAN DROP · " .. #boss.loot), "anglais : Dropped tonight, Can drop")
  check(pill("to hand over to Pikou · roll OS 41") and pill("council · BiS · 3 votes"), "anglais : pastilles de méthode")
  R.current = nil
  ForeverRosterDB.raidLogs = {}
  JU.Open("ony", "ony:onyxia", "loot")
  check(section("NO RECORD FOR THIS RAID"), "anglais : No record for this raid")
  JU.Open("ony", "ony:onyxia", "plan")
  check(TEXTS["No plan for this boss"] ~= nil, "anglais : No plan for this boss")
  JU.Open("bd", nil, "map")
  check(TEXTS["No map for this raid"] ~= nil and TEXTS["Raid map"] ~= nil, "anglais : No map for this raid, Raid map (bd, sans feuille)")
  JU.Open("ony", nil, "map")
  check(TEXTS["wheel: zoom · drag: pan"] ~= nil and TEXTS["wheel: zoom · drag: pan"]:IsShown() and not (TEXTS["No map for this raid"].text == "No map for this raid" and TEXTS["No map for this raid"]:IsShown()), "anglais : la carte d'Onyxia, consigne traduite, pas de texte d'attente")
  eq(JU.Model().subtitle, "1 boss", "anglais : la carte d'Onyxia dit « 1 boss » (pas « 1 bosses »)")
  eq(JU.Model().progress, "1 of 1 boss killed tonight", "anglais : « 1 of 1 boss killed tonight » (pas « 1 bosses »)")
  J.Kill("bd", "bd:chillhowl", NOW - 60) J.Kill("bd", "bd:elder tangleclaw", NOW - 30)
  JU.Open("bd", nil, "map")
  eq(JU.Model().subtitle, "9 bosses", "anglais : « 9 bosses »")
  eq(JU.Model().progress, "2 of 9 bosses killed tonight", "anglais : « 2 of 9 bosses killed tonight »")
  JU.Open("ony", nil, "map")
  ForeverRosterDB.lang = nil

  -- Ouverture automatique (1.12.0) : coupée par défaut (valeur absente ou false : personne n'a de migration à faire) ; en entrant dans
  -- un des trois raids, une ligne dans le chat (/fr journal), une fois par raid et par session de jeu, même en combat. Cochée dans
  -- les Options (true) : la fenêtre s'ouvre, hors combat, une fois par raid et par session de jeu (relecture finale, F6), sans ligne.
  local function closeAll() if U.IsOpen() then U.Toggle() end end
  local LINE_FR = "Journal de raid : tactique, plan et butin de ce raid avec /fr journal."
  local LINE_EN = "Raid Journal: tactics, plan and loot of this raid with /fr journal."
  local function said(txt) local n = 0 for _, l in ipairs(printed) do if l:find(txt, 1, true) then n = n + 1 end end return n end
  local function inBD() GetInstanceInfo = function() return "Barrow Deeps", "raid", 1, "", 20, 0, false, 9001 end end
  local function login() outside() fire("PLAYER_ENTERING_WORLD", true) end -- connexion : session neuve
  ns.charDB().journalRun = nil

  -- Par défaut (valeur absente) : rien ne s'ouvre, une ligne dans le chat par raid et par session
  ForeverRosterDB.journalAutoOpen = nil
  login()
  U.Show("accueil")
  closeAll()
  inOnyxia()
  local n0 = said(LINE_FR)
  fire("PLAYER_ENTERING_WORLD")
  check(not U.IsOpen(), "par défaut : entrer dans Onyxia n'ouvre rien")
  eq(said(LINE_FR) - n0, 1, "par défaut : une ligne dans le chat en entrant dans Onyxia")
  eq(printed[#printed], "|cffe3b54bForever Roster|r : " .. LINE_FR, "par défaut : la ligne, avec le préfixe et la couleur de l'addon")
  check(JU.Model().key == "ony" and JU.Model().bossKey == "ony:onyxia", "par défaut : le Journal choisit tout de même le raid d'ici et le prochain boss")
  outside() fire("PLAYER_ENTERING_WORLD") inOnyxia() fire("PLAYER_ENTERING_WORLD") -- cimetière, puis retour dans le raid
  eq(said(LINE_FR) - n0, 1, "par défaut : retour du cimetière, pas de seconde ligne")
  fire("PLAYER_ENTERING_WORLD", false, true) -- /reload dans le raid
  eq(said(LINE_FR) - n0, 1, "par défaut : /reload dans le raid, pas de ligne")
  login() inOnyxia() fire("PLAYER_ENTERING_WORLD") -- nouvelle connexion
  eq(said(LINE_FR) - n0, 2, "par défaut : après une nouvelle connexion, une ligne de nouveau")
  inBD() fire("PLAYER_ENTERING_WORLD") -- un autre des trois raids
  eq(said(LINE_FR) - n0, 3, "par défaut : un autre des trois raids : une ligne pour ce raid")
  check(not U.IsOpen(), "par défaut : rien ne s'est ouvert, dans aucun des deux raids")
  outside() fire("PLAYER_ENTERING_WORLD")
  fire("PLAYER_REGEN_ENABLED")
  eq(said(LINE_FR) - n0, 3, "par défaut : dehors, pas de ligne")
  -- Connexion directement dans le raid
  login() -- (login sort d'abord : la session repart de zéro)
  inOnyxia() fire("PLAYER_ENTERING_WORLD", true)
  eq(said(LINE_FR) - n0, 4, "par défaut : connexion dans le raid : une ligne")
  -- En combat : la ligne est dite aussitôt, et rien ne s'ouvre à la fin du combat
  login() inOnyxia()
  InCombatLockdown = function() return true end
  fire("PLAYER_ENTERING_WORLD")
  eq(said(LINE_FR) - n0, 5, "par défaut, en combat : la ligne est dite aussitôt")
  check(not U.IsOpen(), "par défaut, en combat : rien ne s'ouvre")
  InCombatLockdown = keep.combat
  fire("PLAYER_REGEN_ENABLED")
  check(not U.IsOpen(), "par défaut : à la fin du combat, rien ne s'ouvre")
  eq(said(LINE_FR) - n0, 5, "par défaut : à la fin du combat, pas de seconde ligne")

  -- Valeur false (un joueur qui avait coupé l'ancienne case) : comme par défaut ; le Journal choisit quand même le raid et le boss,
  -- un raid pris à la main reste pris jusqu'à la prochaine entrée
  ForeverRosterDB.journalAutoOpen = false
  login() inOnyxia()
  local n1 = said(LINE_FR)
  JU.Open("bd", nil, "loot")
  closeAll()
  fire("PLAYER_ENTERING_WORLD")
  check(not U.IsOpen(), "valeur false : rien ne s'ouvre")
  eq(said(LINE_FR) - n1, 1, "valeur false : une ligne dans le chat")
  check(JU.Model().key == "ony" and JU.Model().bossKey == "ony:onyxia", "valeur false : le raid d'ici et le prochain boss sont tout de même choisis")
  JU.Open("bd", nil, "loot")
  closeAll()
  fire("PLAYER_ENTERING_WORLD")
  eq(JU.Model().key, "bd", "raid pris à la main : il reste pris jusqu'à la prochaine entrée")
  eq(said(LINE_FR) - n1, 1, "valeur false : pas de seconde ligne dans le même raid")
  outside() fire("PLAYER_ENTERING_WORLD") inOnyxia()
  fire("PLAYER_ENTERING_WORLD")
  eq(JU.Model().key, "ony", "nouvelle entrée : le raid d'ici est de nouveau choisi")
  eq(said(LINE_FR) - n1, 1, "valeur false : nouvelle entrée, même session : pas de seconde ligne")

  -- Client en anglais : la ligne anglaise
  ForeverRosterDB.journalAutoOpen = nil
  ForeverRosterDB.lang = "en"
  login() inOnyxia()
  local nEn = said(LINE_EN)
  fire("PLAYER_ENTERING_WORLD")
  eq(said(LINE_EN) - nEn, 1, "anglais : la ligne anglaise, une fois")
  eq(printed[#printed], "|cffe3b54bForever Roster|r: " .. LINE_EN, "anglais : la ligne, avec le préfixe et la couleur de l'addon")
  ForeverRosterDB.lang = nil

  -- Case cochée (true) : la fenêtre s'ouvre en entrant, hors combat, une fois par raid et par session ; aucune ligne dans le chat
  ForeverRosterDB.journalAutoOpen = true
  outside()
  fire("PLAYER_ENTERING_WORLD", true) -- connexion : session neuve (F6 : l'ouverture automatique est gardée pour la session)
  U.Show("accueil")
  closeAll()
  inOnyxia()
  local n2 = said(LINE_FR)
  InCombatLockdown = function() return true end
  fire("PLAYER_ENTERING_WORLD")
  check(not U.IsOpen(), "en combat : rien ne s'ouvre")
  fire("PLAYER_REGEN_ENABLED") -- toujours en combat pour le jeu : rien
  check(not U.IsOpen(), "fin de combat annoncée mais combat encore là : rien")
  InCombatLockdown = keep.combat
  fire("PLAYER_REGEN_ENABLED")
  check(U.IsOpen() and ForeverRosterDB.tab == "journal", "ouverture bloquée par un combat : retentée à la fin du combat")
  closeAll()
  fire("PLAYER_REGEN_ENABLED")
  check(not U.IsOpen(), "ouverte une fois par entrée : la fin d'un autre combat ne la rouvre pas")
  outside() fire("PLAYER_ENTERING_WORLD") inOnyxia()
  JU.Open("bd", nil, "loot")
  closeAll()
  outside() fire("PLAYER_ENTERING_WORLD", true) inOnyxia() -- reconnexion (F6)
  fire("PLAYER_ENTERING_WORLD")
  check(U.IsOpen() and ForeverRosterDB.tab == "journal" and U.pages.journal:IsShown(), "entrée dans Onyxia : la fenêtre s'ouvre sur le Journal")
  check(JU.Model().key == "ony" and JU.Model().bossKey == "ony:onyxia", "ouverture automatique : le raid d'ici, le prochain boss")
  U.Show("accueil")
  fire("PLAYER_ENTERING_WORLD")
  eq(ForeverRosterDB.tab, "accueil", "une fois par entrée : pas de réouverture au changement de zone")
  outside() fire("PLAYER_ENTERING_WORLD") inOnyxia()
  fire("PLAYER_ENTERING_WORLD")
  eq(ForeverRosterDB.tab, "accueil", "nouvelle entrée, même session : il ne s'ouvre plus (F6 : une fois par raid et par session)")
  -- /reload dans le raid : rien ne s'ouvre
  U.Show("accueil") closeAll()
  fire("PLAYER_ENTERING_WORLD", false, true)
  check(not U.IsOpen(), "/reload dans le raid : rien ne s'ouvre")
  eq(said(LINE_FR) - n2, 0, "case cochée : aucune ligne dans le chat")

  -- Rencontre : aucun redessin pendant le combat, un seul à la fin
  U.Show("journal")
  JU.Open("ony", "ony:onyxia", "loot")
  local d0 = JU.Draws()
  fire("ENCOUNTER_START", 1084, "Onyxia", 9, 40)
  J.Try("ony", "ony:onyxia")
  J.Notify()
  U.Refresh()
  eq(JU.Draws(), d0, "pendant la rencontre : aucun redessin")
  fire("ENCOUNTER_END", 1084, "Onyxia", 9, 40, 0)
  eq(JU.Draws(), d0 + 1, "à la fin de la rencontre : un seul redessin")

  -- Option « Ouvrir le Journal en entrant dans un raid » : coupée par défaut, cochée d'un clic (true), recoupée d'un autre
  ForeverRosterDB.journalAutoOpen = nil
  local added
  JU.FillOptions({ Header = function() end, Add = function(text, buttons) added = { text = text, buttons = buttons } end })
  check(added and added.text:find("Ouvrir le Journal en entrant dans un raid", 1, true) and added.buttons[1][1] == "Coupé", "Options : case décochée par défaut")
  added.buttons[1][3]()
  eq(ForeverRosterDB.journalAutoOpen, true, "Options : un clic active l'ouverture automatique")
  JU.FillOptions({ Header = function() end, Add = function(text, buttons) added = { text = text, buttons = buttons } end })
  check(added.buttons[1][1] == "Activé", "Options : case cochée")
  added.buttons[1][3]()
  eq(ForeverRosterDB.journalAutoOpen, nil, "Options : un second clic la coupe de nouveau")
  ForeverRosterDB.journalAutoOpen = false
  JU.FillOptions({ Header = function() end, Add = function(text, buttons) added = { text = text, buttons = buttons } end })
  check(added.buttons[1][1] == "Coupé", "Options : l'ancienne valeur false (case décochée) reste coupée")
  ForeverRosterDB.journalAutoOpen = nil

  -- /fr journal : la fenêtre sur le Journal, au raid d'ici et à son prochain boss ; hors raid, le Journal comme laissé ; même en combat
  inOnyxia()
  JU.Open("bd", nil, "loot")
  closeAll()
  SlashCmdList.FOREVERROSTER("journal")
  check(U.IsOpen() and ForeverRosterDB.tab == "journal", "/fr journal dans Onyxia : la fenêtre s'ouvre sur le Journal")
  check(JU.Model().key == "ony" and JU.Model().bossKey == "ony:onyxia", "/fr journal dans Onyxia : le raid d'ici et son prochain boss")
  closeAll()
  InCombatLockdown = function() return true end
  JU.Open("bd", nil, "loot")
  closeAll()
  SlashCmdList.FOREVERROSTER("journal")
  InCombatLockdown = keep.combat
  check(U.IsOpen() and ForeverRosterDB.tab == "journal" and JU.Model().key == "ony", "/fr journal en combat : s'ouvre aussi, comme les autres sous-commandes")
  closeAll()
  outside()
  JU.Open("bd", nil, "loot")
  U.Show("accueil")
  closeAll()
  SlashCmdList.FOREVERROSTER("journal")
  check(U.IsOpen() and ForeverRosterDB.tab == "journal", "/fr journal hors raid : l'onglet Journal s'ouvre")
  eq(JU.Model().key, "bd", "/fr journal hors raid : le Journal comme il était resté")
  closeAll()

  -- Journal ouvert ou cliqué par le joueur pendant une rencontre : dessiné ; ce que les données déclenchent attend la fin
  U.Show("accueil")
  fire("ENCOUNTER_START", 1084, "Onyxia", 9, 40)
  local d1 = JU.Draws()
  JU.Open("ony", "ony:onyxia", "loot")
  eq(JU.Draws(), d1 + 1, "Journal ouvert pendant une rencontre : dessiné (pas de page vide)")
  J.Try("ony", "ony:onyxia")
  J.Notify()
  eq(JU.Draws(), d1 + 1, "rencontre : un changement de données ne redessine pas")
  local mapRow = JU.BossRow(1)
  rawget(mapRow, "scripts").OnClick(mapRow)
  eq(JU.Draws(), d1 + 2, "rencontre : un clic du joueur dans la liste redessine")
  eq(JU.Model().tab, "map", "rencontre : le clic a bien changé la page")
  fire("ENCOUNTER_END", 1084, "Onyxia", 9, 40, 0)
  eq(JU.Draws(), d1 + 3, "fin de rencontre : le redessin reporté a lieu une fois")

  -- Fenêtre au minimum (640 × 480) : rien ne casse
  for _, raidKey in ipairs({ "bd", "hyjal", "ony" }) do
    for _, tab in ipairs({ "tactic", "plan", "loot", "map" }) do JU.Open(raidKey, nil, tab) end
  end
  -- Le choix du raid porte le chevron bas de l'addon (encre, 16 px), plus la flèche de la barre de défilement du jeu
  do
    local _, v = debug.getupvalue(JU.IsBuilt, 1)
    local t = v and v.pick and v.pick:GetText() or ""
    check(t:find("Media\\ChevronDown", 1, true) and not t:find("UI-ScrollBar", 1, true), "choix du raid : ChevronDown, pas la flèche du jeu (" .. t .. ")")
    check(t:find("ChevronDown:16:16:0:0:32:32:0:32:0:32:236:231:216|t$") ~= nil, "choix du raid : chevron à l'encre (K.C.ink), boîte de 16 px")
  end
  check(errors() == before, "aucune erreur Lua (Journal, écran)")

  time, GetServerTime, GetInstanceInfo, InCombatLockdown = keep.time, keep.GetServerTime, keep.GetInstanceInfo, keep.combat
  ForeverRosterDB.journal, ForeverRosterDB.raidLogs = keep.journal, keep.logs
  ForeverRosterDB.lang, ForeverRosterDB.journalAutoOpen, ForeverRosterDB.journalLast = keep.lang, keep.auto, keep.last
  ns.charDB().journalRun = keep.run
  R.current, R.boss = keep.current, keep.boss
  closeAll()
  assert(#failed == 0, "section 8 quindecies ter (Journal, écran) :\n  " .. table.concat(failed, "\n  "))
end
journalScreen()

-- 8 quindecies ter bis. Journal de raid, l'état livré d'Onyxia (20/12/2026) : la vraie feuille relevée (JournalData.lua : 11 tuiles) et aucun
-- boss posé sur la carte (pas de « places »). Le plan montre son fond uni (aucune tuile sous le carré) ; la carte du raid montre ses 11 tuiles
-- et aucun point ; la feuille montrée est la première.
local function journalShipped()
  local J, U, JU, RA, P = ns.Journal, ns.UI, ns.JournalUI, ns.Raid, ns.Plans
  local JM, JP = ns.JournalMap, ns.JournalPlan
  local keep = { journal = ForeverRosterDB.journal, lang = ForeverRosterDB.lang, last = ForeverRosterDB.journalLast, Current = RA.Current, test = RA.test,
    IsInRaid = IsInRaid, UnitIsGroupLeader = UnitIsGroupLeader, run = ns.charDB().journalRun, time = time, GetServerTime = GetServerTime, tab = ForeverRosterDB.tab }
  local failed, before = {}, errors()
  local function check(ok, what) if not ok then failed[#failed + 1] = what end end
  local function eq(a, b, what) check(a == b, what .. " (obtenu " .. tostring(a) .. ", attendu " .. tostring(b) .. ")") end
  local function shown(f) return f ~= nil and f:IsShown() end
  local clock = 1799000000
  time, GetServerTime = function() return clock end, function() return clock end
  IsInRaid = function() return true end
  UnitIsGroupLeader = function() return false end
  local RID, GID = "5c2e43ea-54e8-4b49-888f-5e19b5754f66", "6b1e2d3c-b4a5-4697-8a7b-6c5d4e3f2a1d"
  RA.test = nil
  RA.Current = function() return { entry = { raid = { id = RID, time = clock + 600, name = "Onyxia's Lair" } }, bosses = {} } end
  ForeverRosterDB.journal, ForeverRosterDB.lang, ForeverRosterDB.planEdits = nil, nil, nil
  ns.charDB().journalRun = nil
  P.ResetSession()
  local lines = { "FRJ;1;" .. GID .. ";1798600500;Les Veilleurs", "P;" .. RID .. ";1;ony:onyxia;" .. (clock - 3600),
    "Q;" .. RID .. ";1;1;t;500;120;Tank;Gorrak", "Q;" .. RID .. ";1;2;m;250;400;Mêlée gauche;Tournicoti,Greta" }
  local count = #lines - 1
  lines[#lines + 1] = "M;Tournicoti"
  lines[#lines + 1] = "END;" .. count
  assert(J.Load(table.concat(lines, "\n"), "collage") == 1, "bloc FRJ chargé")
  local real = J.Raid("ony").sheets
  check(real and real[1] and #real[1].tiles == 11, "Onyxia : la vraie feuille (11 tuiles) est là, non remplacée")
  check(type(J.Data().places) == "table" and J.Data().places["ony:onyxia"] == nil, "Onyxia : aucun boss posé sur la carte")
  -- Plan : fond uni, aucune tuile sous le carré
  JU.Open("ony", "ony:onyxia", "plan")
  local tilesShown = 0
  for _, e in ipairs(JM.Tiles(JP.Square())) do if e.tex:IsShown() then tilesShown = tilesShown + 1 end end
  check(shown(JP.Flat()), "plan d'Onyxia : le fond uni est montré")
  eq(tilesShown, 0, "plan d'Onyxia : aucune tuile sous le carré")
  -- Carte du raid : 11 tuiles, aucun point, première feuille
  JU.Open("ony", nil, "map")
  local n = 0
  for _, e in ipairs(JM.Tiles(JM.Viewport())) do if e.tex:IsShown() then n = n + 1 end end
  eq(n, 11, "carte d'Onyxia : 11 tuiles montrées")
  check(JM.Dot(1) == nil, "carte d'Onyxia : aucun point (le boss n'est pas posé)")
  eq(JM.State().sheet, 1, "carte d'Onyxia : la feuille montrée est la première")
  for _, k in ipairs({ "IsInRaid", "UnitIsGroupLeader", "time", "GetServerTime" }) do _G[k] = keep[k] end
  RA.Current, RA.test = keep.Current, keep.test
  ForeverRosterDB.journal, ForeverRosterDB.lang, ForeverRosterDB.journalLast, ForeverRosterDB.planEdits = keep.journal, keep.lang, keep.last, nil
  ForeverRosterDB.tab = keep.tab
  ns.charDB().journalRun = keep.run
  P.ResetSession()
  if U.IsOpen() then U.Toggle() end
  check(errors() == before, "aucune erreur Lua (Journal, état livré d'Onyxia)")
  assert(#failed == 0, "section 8 quindecies ter bis (Journal, état livré d'Onyxia) :\n  " .. table.concat(failed, "\n  "))
end
journalShipped()

-- 8 quindecies quater. Journal de raid, volet Tactique (Journal.lua, JournalTactic.lua, 1.12.0) : la tactique du boss par phase et par
-- rôle (mon rôle ouvert, les autres repliés), les retouches de la guilde, les consignes de la guilde en tête, le résumé
-- de cinq lignes annoncé au raid par le chef (raid d'essai : « [essai] », rien au chat).
local function journalTactic()
  local J, U, JU, RA = ns.Journal, ns.UI, ns.JournalUI, ns.Raid
  local JT = ns.JournalTactic
  assert(JT and JT.Header and JT.Toggle, "JournalTactic.lua chargé")
  local keep = { GetInstanceInfo = GetInstanceInfo, time = time, GetServerTime = GetServerTime, journal = ForeverRosterDB.journal,
    lang = ForeverRosterDB.lang, last = ForeverRosterDB.journalLast, test = RA.test, print = ns.print, say = SendChatMessage,
    stratEdits = ForeverRosterDB.stratEdits }
  local failed, before = {}, errors()
  local function check(ok, what) if not ok then failed[#failed + 1] = what end end
  local function eq(a, b, what) check(a == b, what .. " (obtenu " .. tostring(a) .. ", attendu " .. tostring(b) .. ")") end
  local function pill(s) for _, x in ipairs(JU.Drawn().pills) do if x.text == s then return x end end end
  local NOW = 1790000000
  time = function() return NOW end
  GetServerTime = function() return NOW end
  GetInstanceInfo = function() return "Orgrimmar", "none", 1, "", 0, 0, false, 1 end
  ForeverRosterDB.journal, ForeverRosterDB.lang = nil, nil
  local boss = J.Boss("ony", "ony:onyxia")
  local base = boss.tactic

  -- Raid du site (raid d'essai) : Tournicoti est inscrit « DPS mêlée », fiche d'Onyxia avec rappel et tâche
  local roster = { Tournicoti = { role = "DPS", dps = "melee" }, Thalion = { role = "Tank", dps = "" } }
  local sheet = { name = "Onyxia", encounterId = 1084, npcIds = {}, rows = { { label = "Dragonnets ouest", names = { "Tournicoti", "Vex" }, text = "" } },
    strat = { "Stop DPS à 67 %", "Pas de DoT avant la phase 2" } }
  RA.test = { members = { "Tournicoti", "Thalion", "Vex" }, send = function() end,
    data = { entry = { raid = { id = "essai-journal", name = "Soirée", time = NOW }, group = { name = "Groupe" } }, bosses = { sheet }, roster = roster } }

  -- Mon rôle : tank, heal, dps mêlée ; dps à distance ou lanceur de sorts → distance
  eq(J.MyRole(), "melee", "MyRole : DPS mêlée")
  roster.Tournicoti = { role = "DPS", dps = "caster" }
  eq(J.MyRole(), "ranged", "MyRole : lanceur de sorts → distance")
  roster.Tournicoti = { role = "DPS", dps = "ranged" }
  eq(J.MyRole(), "ranged", "MyRole : DPS à distance")
  roster.Tournicoti = { role = "Tank", dps = "" }
  eq(J.MyRole(), "tank", "MyRole : tank")
  roster.Tournicoti = { role = "Heal", dps = "" }
  eq(J.MyRole(), "heal", "MyRole : soigneur")
  roster.Tournicoti = nil
  eq(J.MyRole(), nil, "MyRole : pas inscrit, pas de spé connue → rien")
  roster.Tournicoti = { role = "DPS", dps = "melee" }

  -- Volet en français : base, 3 phases, 4 blocs de rôle + sorts ; mon rôle (DPS mêlée) ouvert, les autres repliés
  local t = J.Tactic("ony", "ony:onyxia")
  check(t and #t.phases == 3 and t.phases[1] == base.fr.phases[1] and t.unsure == true and t.ref == base.ref and not t.editedAt, "Tactic : base en français, à confirmer")
  check(t.blocks.tank.lines[1] == base.fr.tank[1] and not t.blocks.tank.edited, "Tactic : bloc de base non retouché")
  JU.Open("ony", "ony:onyxia", "tactic")
  local m = JU.Model()
  local tm = m.tactic
  check(tm and #tm.blocks == 5, "Model : cinq blocs (tanks, soigneurs, mêlée, distance, sorts)")
  local keys = {}
  for _, b in ipairs(tm.blocks) do keys[#keys + 1] = b.key end
  eq(table.concat(keys, ","), "tank,heal,melee,ranged,spells", "ordre des blocs")
  eq(tm.blocks[1].label .. "|" .. tm.blocks[2].label .. "|" .. tm.blocks[3].label .. "|" .. tm.blocks[4].label .. "|" .. tm.blocks[5].label,
    "Tanks|Soigneurs|DPS mêlée|DPS à distance|Les sorts d'Onyxia", "libellés des blocs (français, élision d')")
  check(tm.blocks[3].open and tm.blocks[3].mine and not tm.blocks[1].open and not tm.blocks[2].open and not tm.blocks[4].open and not tm.blocks[5].open,
    "mon rôle ouvert, les autres repliés")
  eq(tm.blocks[1].countText, #base.fr.tank .. " points", "bloc replié : nombre de points")
  eq(tm.blocks[5].countText, #base.fr.spells .. " sorts", "bloc des sorts : nombre de sorts")
  check(tm.unsure and pill("à confirmer"), "« à confirmer » : pastille, car la tactique est incertaine")
  eq(#tm.phases, 3, "trois phases")
  check(tm.phases[1] == "P1 · " .. base.fr.phases[1] and pill("P1 · " .. base.fr.phases[1]), "phases en pastilles : P1 · …")
  check(not tm.empty and not m.subtitle:find("retouchée", 1, true), "pas de retouche : le sous-titre garde l'état du boss")

  -- Chevrons : fermé ▶ (ChevronRight), ouvert ▼ (ChevronDown), jamais les boutons + et − du jeu ; dorés, 14 px, suivis d'une espace
  local function blockTitle(label) -- le titre posé en ce moment (TEXTS garde aussi les anciens textes : on garde ceux que le cadre affiche encore)
    for t, f in pairs(TEXTS) do
      if type(t) == "string" and rawget(f, "text") == t and t:sub(-(#label + 3)) == "|t " .. label then return t end
    end
  end
  local GOLDESC = "|TInterface\\AddOns\\ForeverRoster\\Media\\Chevron%s:14:14:0:0:32:32:0:32:0:32:230:191:87|t " -- (K.C.gold en 0-255)
  local closedTitle, openTitle = blockTitle("Tanks"), blockTitle("DPS mêlée")
  check(closedTitle and closedTitle:find("Media\\ChevronRight", 1, true) and not closedTitle:find("UI-PlusButton", 1, true),
    "bloc replié : chevron droit (ChevronRight), pas le bouton + du jeu (" .. tostring(closedTitle) .. ")")
  check(openTitle and openTitle:find("Media\\ChevronDown", 1, true) and not openTitle:find("UI-MinusButton", 1, true),
    "bloc ouvert : chevron bas (ChevronDown), pas le bouton − du jeu (" .. tostring(openTitle) .. ")")
  eq(closedTitle, GOLDESC:format("Right") .. "Tanks", "bloc replié : chevron doré de 14 px, une espace, le titre")
  eq(openTitle, GOLDESC:format("Down") .. "DPS mêlée", "bloc ouvert : chevron doré de 14 px, une espace, le titre")
  check(not closedTitle:find("UI-", 1, true) and not openTitle:find("UI-", 1, true), "titres de blocs : plus aucune image du jeu")

  -- Un clic sur l'en-tête plie ou déplie le bloc (clic du joueur : redessine)
  local d0 = JU.Draws()
  rawget(JT.Header(3), "scripts").OnClick(JT.Header(3))
  local foldedTitle = blockTitle("DPS mêlée")
  check(foldedTitle and foldedTitle:find("Media\\ChevronRight", 1, true) and not foldedTitle:find("UI-MinusButton", 1, true), "clic : le bloc replié passe au chevron droit")
  check(not JU.Model().tactic.blocks[3].open, "clic : le bloc de mon rôle se replie")
  rawget(JT.Header(1), "scripts").OnClick(JT.Header(1))
  check(JU.Model().tactic.blocks[1].open and not JU.Model().tactic.blocks[1].mine, "clic : un autre bloc s'ouvre")
  local unfolded = blockTitle("Tanks")
  check(unfolded and unfolded:find("Media\\ChevronDown", 1, true) and not unfolded:find("UI-MinusButton", 1, true), "clic : le bloc ouvert passe au chevron bas")
  check(JU.Draws() > d0, "les clics redessinent")
  JU.Open("ony", "ony:onyxia", "tactic")
  check(JU.Model().tactic.blocks[1].open and not JU.Model().tactic.blocks[3].open, "le pli choisi est gardé en rouvrant")
  JT.Toggle("ony:onyxia", "tank") JT.Toggle("ony:onyxia", "melee") -- retour à l'état de départ

  -- L'assistant K.chevron(sens, côté, couleur) : le code |T de l'image Media/Chevron<Sens>, côté × côté, teinté de trois entiers 0-255
  do
    local Kit = ns.Kit
    local function byte(v) return math.floor(v * 255 + 0.5) end
    for _, name in ipairs({ "gold", "ink" }) do
      local c = Kit.C[name]
      local esc = Kit.chevron("down", 12, c)
      eq(esc, ("|TInterface\\AddOns\\ForeverRoster\\Media\\ChevronDown:12:12:0:0:32:32:0:32:0:32:%d:%d:%d|t"):format(byte(c[1]), byte(c[2]), byte(c[3])),
        "K.chevron down 12 " .. name .. " : le code attendu")
    end
    local r, g, b = Kit.chevron("right", 20, Kit.C.gold):match(":(%d+):(%d+):(%d+)|t$")
    check(tonumber(r) == byte(Kit.C.gold[1]) and tonumber(g) == byte(Kit.C.gold[2]) and tonumber(b) == byte(Kit.C.gold[3]), "K.chevron : se termine par les trois entiers de K.C.gold")
    check(Kit.chevron("right", 20, Kit.C.gold):find("ChevronRight:20:20:0:0:32:32:", 1, true), "K.chevron right 20 : ChevronRight, côté 20")
    eq(Kit.chevron("left", 14, Kit.C.ink), "|TInterface\\AddOns\\ForeverRoster\\Media\\ChevronLeft:14:14:0:0:32:32:0:32:0:32:236:231:216|t", "K.chevron left 14 ink : le code attendu (image à part, sans texcoords inversées)")
    check(Kit.chevron("down", 16, { 0, 0, 0 }):find(":0:0:0|t$") and Kit.chevron("down", 16, { 1, 1, 1 }):find(":255:255:255|t$"), "K.chevron : bornes 0 et 255")
  end

  -- Les deux images : TGA 32 × 32, 32 bits, sans compression, descripteur 8 (origine en bas à gauche : la première ligne du fichier est le BAS de
  -- l'image), blanches, coins transparents ; la forme est juste telle que le jeu l'affiche (▼ pointe vers le bas, ▶ vers la droite)
  do
    local function load(name)
      local fh = assert(io.open("addon/ForeverRoster/Media/" .. name .. ".tga", "rb"))
      local data = fh:read("*a") fh:close()
      eq(#data, 18 + 32 * 32 * 4, name .. ".tga : 18 octets d'en-tête + 32 × 32 × 4")
      local head = { data:byte(1, 18) }
      check(table.concat(head, ",") == "0,0,2,0,0,0,0,0,0,0,0,0,32,0,32,0,32,8", name .. ".tga : en-tête 32 × 32, 32 bits, type 2, descripteur 8")
      local function px(x, y, k) return data:byte(18 + ((31 - y) * 32 + x) * 4 + k) end -- (x, y) : écran, y = 0 en haut (origine du fichier en bas)
      local white = true
      for y = 0, 31 do for x = 0, 31 do if px(x, y, 1) ~= 255 or px(x, y, 2) ~= 255 or px(x, y, 3) ~= 255 then white = false end end end
      check(white, name .. ".tga : tous les pixels sont blancs (seul l'alpha dessine)")
      local function alpha(x, y) return px(x, y, 4) end
      local edge = 0
      for i = 0, 31 do for k = 0, 1 do edge = edge + alpha(i, k) + alpha(i, 31 - k) + alpha(k, i) + alpha(31 - k, i) end end
      eq(edge, 0, name .. ".tga : deux pixels transparents sur chaque bord (la teinte ne déborde pas)")
      check(alpha(0, 0) == 0 and alpha(31, 0) == 0 and alpha(0, 31) == 0 and alpha(31, 31) == 0, name .. ".tga : les coins sont transparents")
      local partial = 0
      local x0, x1, y0, y1 = 99, -1, 99, -1
      for y = 0, 31 do for x = 0, 31 do
        local a = alpha(x, y)
        if a > 0 and a < 255 then partial = partial + 1 end
        if a > 127 then x0, x1, y0, y1 = math.min(x0, x), math.max(x1, x), math.min(y0, y), math.max(y1, y) end
      end end
      check(partial > 20, name .. ".tga : bords lissés (" .. partial .. " pixels à demi transparents)")
      check(x0 >= 4 and x1 <= 27 and y0 >= 4 and y1 <= 27, name .. ".tga : une marge vide autour du chevron")
      return alpha, { x0 = x0, x1 = x1, y0 = y0, y1 = y1 }
    end
    local function span(alpha, y) -- plus petit et plus grand x opaques de la ligne d'écran y (nil si aucun)
      local a, b
      for x = 0, 31 do if alpha(x, y) > 127 then a = a or x b = x end end
      return a, b
    end
    local function spanCol(alpha, x) -- idem pour la colonne x
      local a, b
      for y = 0, 31 do if alpha(x, y) > 127 then a = a or y b = y end end
      return a, b
    end
    -- ▼ : la ligne opaque la plus BASSE de l'écran est au milieu, les plus hautes aux deux bouts
    local dn, bb = load("ChevronDown")
    local lo1, lo2 = span(dn, bb.y1)
    check(lo1 and (lo1 + lo2) / 2 >= 14.5 and (lo1 + lo2) / 2 <= 17.5, "ChevronDown : la pointe (ligne la plus basse) est au milieu en largeur")
    local hi1, hi2 = span(dn, bb.y0)
    check(hi1 and hi1 <= 10 and hi2 >= 21 and hi2 - hi1 >= 12, "ChevronDown : les bouts (ligne la plus haute) sont près de la gauche et de la droite")
    check(dn(16, bb.y0) < 128, "ChevronDown : le haut est ouvert au milieu")
    check(bb.x1 - bb.x0 + 1 >= 22 and bb.x1 - bb.x0 + 1 <= 26 and bb.y1 - bb.y0 + 1 >= 11 and bb.y1 - bb.y0 + 1 <= 15, "ChevronDown : environ 24 px de large et 13 de haut")
    -- ▶ : la colonne opaque la plus à DROITE est au milieu en hauteur, les plus à gauche aux deux bouts
    local rt, rb = load("ChevronRight")
    local ri1, ri2 = spanCol(rt, rb.x1)
    check(ri1 and (ri1 + ri2) / 2 >= 14.5 and (ri1 + ri2) / 2 <= 17.5, "ChevronRight : la pointe (colonne la plus à droite) est au milieu en hauteur")
    local le1, le2 = spanCol(rt, rb.x0)
    check(le1 and le1 <= 10 and le2 >= 21 and le2 - le1 >= 12, "ChevronRight : les bouts (colonne la plus à gauche) sont en haut et en bas")
    check(rt(rb.x0, 16) < 128, "ChevronRight : la gauche est ouverte au milieu")
    check(rb.y1 - rb.y0 + 1 >= 22 and rb.y1 - rb.y0 + 1 <= 26 and rb.x1 - rb.x0 + 1 >= 11 and rb.x1 - rb.x0 + 1 <= 15, "ChevronRight : environ 13 px de large et 24 de haut")
    -- ◀ : la colonne opaque la plus à GAUCHE est au milieu en hauteur, les plus à droite aux deux bouts ; miroir exact de ▶
    local lf, lb = load("ChevronLeft")
    local lf1, lf2 = spanCol(lf, lb.x0)
    check(lf1 and (lf1 + lf2) / 2 >= 14.5 and (lf1 + lf2) / 2 <= 17.5, "ChevronLeft : la pointe (colonne la plus à gauche) est au milieu en hauteur")
    local lr1, lr2 = spanCol(lf, lb.x1)
    check(lr1 and lr1 <= 10 and lr2 >= 21 and lr2 - lr1 >= 12, "ChevronLeft : les bouts (colonne la plus à droite) sont en haut et en bas")
    check(lf(lb.x1, 16) < 128, "ChevronLeft : la droite est ouverte au milieu")
    local mirror = true
    for y = 0, 31 do for x = 0, 31 do if lf(x, y) ~= rt(31 - x, y) then mirror = false end end end
    check(mirror, "ChevronLeft est le miroir de ChevronRight")
    -- Les trois ne sont pas la même image
    local same = true
    for y = 0, 31 do for x = 0, 31 do if dn(x, y) ~= rt(x, y) then same = false end end end
    check(not same, "ChevronDown et ChevronRight sont deux images différentes")
    local sameL = true
    for y = 0, 31 do for x = 0, 31 do if lf(x, y) ~= rt(x, y) or lf(x, y) ~= dn(x, y) then sameL = false end end end
    check(not sameL, "ChevronLeft est différent des deux autres")
  end

  -- Consignes de la guilde : rappel de strat et « Ta tâche » de la fiche du raid en cours
  local g = J.Guild("ony", "ony:onyxia")
  check(g and #g.strat == 2 and g.strat[1] == "Stop DPS à 67 %" and g.task and g.task:find("Dragonnets ouest", 1, true), "Guild : rappel et tâche de la fiche")
  check(JU.Model().tactic.guild and JU.Model().tactic.guild.task == g.task, "Model : consignes de la guilde en tête")
  check(J.Guild("bd", "bd:chillhowl") == nil, "Guild : rien pour un boss sans fiche")
  sheet.rows, sheet.strat = {}, {}
  check(J.Guild("ony", "ony:onyxia") == nil and JU.Model().tactic.guild == nil, "Guild : fiche vide, aucune boîte")
  sheet.rows = { { label = "Dragonnets ouest", names = { "Tournicoti", "Vex" }, text = "" } }
  sheet.strat = { "Stop DPS à 67 %", "Pas de DoT avant la phase 2" }

  -- Résumé : 5 lignes, la deuxième commence par « Tanks : »
  local sum = J.Summary("ony", "ony:onyxia")
  eq(#sum, 5, "Summary : cinq lignes")
  eq(sum[1], table.concat(base.fr.phases, " · "), "Summary : les phases jointes par ·")
  eq(sum[2], "Tanks : " .. base.fr.tank[1], "Summary : « Tanks : » + premier point")
  eq(sum[3], "Soigneurs : " .. base.fr.heal[1], "Summary : soigneurs")
  eq(sum[4], "DPS mêlée : " .. base.fr.melee[1], "Summary : mêlée")
  eq(sum[5], "DPS à distance : " .. base.fr.ranged[1], "Summary : distance")

  -- Annonce : le chef (ici le raid d'essai) ; une ligne « [essai] » par ligne du résumé, rien au chat
  local out, chat = {}, {}
  ns.print = function(s) out[#out + 1] = s end
  SendChatMessage = function(...) chat[#chat + 1] = { ... } end
  check(tm.canAnnounce and JU.Model().tactic.canAnnounce and J.CanAnnounce(), "le raid d'essai peut annoncer : bouton présent")
  check(JT.AnnounceButton() and JT.AnnounceButton():IsShown(), "bouton « Annoncer le résumé au raid » affiché")
  check(J.Announce("ony", "ony:onyxia"), "Announce : part")
  eq(#out, 5, "Announce (essai) : cinq lignes dans ta fenêtre de chat")
  local allEssai = #out == 5
  for _, line in ipairs(out) do if not line:find("[essai]", 1, true) then allEssai = false end end
  check(allEssai and out[2]:find("Tanks : ", 1, true), "Announce (essai) : chaque ligne marquée [essai]")
  eq(#chat, 0, "Announce (essai) : rien au chat du raid")
  -- Pendant une rencontre : on se tait
  fire("ENCOUNTER_START", 1084, "Onyxia", 9, 40)
  out = {}
  check(not J.Announce("ony", "ony:onyxia") and #out == 0, "Announce : pas pendant une rencontre")
  local dE = JU.Draws()
  J.Notify()
  eq(JU.Draws(), dE, "rencontre : un changement de données ne redessine pas le volet")
  rawget(JT.Header(1), "scripts").OnClick(JT.Header(1))
  eq(JU.Draws(), dE + 1, "rencontre : un clic du joueur sur un bloc redessine")
  fire("ENCOUNTER_END", 1084, "Onyxia", 9, 40, 0)
  JT.Toggle("ony:onyxia", "tank")

  -- Un simple membre n'annonce pas : pas de bouton
  RA.test = nil
  local keepLeader, keepIn, keepRaid = UnitIsGroupLeader, IsInGroup, IsInRaid
  UnitIsGroupLeader = function() return false end
  out = {}
  check(not J.CanAnnounce() and not J.Announce("ony", "ony:onyxia") and #out == 0, "simple membre : Announce refusé")
  JU.Open("ony", "ony:onyxia", "tactic")
  check(not JU.Model().tactic.canAnnounce and not (JT.AnnounceButton() and JT.AnnounceButton():IsShown()), "simple membre : bouton absent")
  check(JU.Model().tactic.guild == nil, "sans raid du site : pas de boîte de la guilde")
  -- Chef (hors raid d'essai) : le bouton apparaît et l'annonce part au chat du raid, par morceaux
  UnitIsGroupLeader = function() return true end
  IsInGroup, IsInRaid = function() return true end, function() return true end
  JU.Open("ony", "ony:onyxia", "tactic")
  check(JU.Model().tactic.canAnnounce, "chef : bouton présent")
  chat = {}
  check(J.Announce("ony", "ony:onyxia") and #chat == 5 and chat[1][2] == "RAID" and chat[2][1]:find("^Tanks : "), "chef : cinq lignes au chat de raid")
  UnitIsGroupLeader, IsInGroup, IsInRaid = keepLeader, keepIn, keepRaid
  RA.test = { members = { "Tournicoti", "Thalion", "Vex" }, send = function() end,
    data = { entry = { raid = { id = "essai-journal", name = "Soirée", time = NOW }, group = { name = "Groupe" } }, bosses = { sheet }, roster = roster } }

  -- Client en anglais : la base en anglais, libellés anglais
  ForeverRosterDB.lang = "en"
  JU.Open("ony", "ony:onyxia", "tactic")
  tm = JU.Model().tactic
  eq(tm.blocks[3].label, "Melee DPS", "anglais : Melee DPS")
  eq(tm.blocks[4].label .. "|" .. tm.blocks[5].label .. "|" .. tm.blocks[2].label, "Ranged DPS|Onyxia's spells|Healers", "anglais : libellés")
  eq(tm.blocks[3].lines[1], base.en.melee[1], "anglais : la base en anglais")
  eq(tm.blocks[1].countText, #base.en.tank .. " points", "anglais : « n points »")
  check(pill("to be confirmed") and tm.phases[1] == "P1 · " .. base.en.phases[1], "anglais : pastille et phases")
  eq(J.Summary("ony", "ony:onyxia")[2], "Tanks: " .. base.en.tank[1], "anglais : résumé « Tanks: »")
  eq(J.Guild("ony", "ony:onyxia").task ~= nil and true or false, true, "anglais : la tâche de la fiche")

  -- Bloc retouché par la guilde : affiché tel quel (même en anglais) ; l'en-tête dit la date de la retouche la plus récente
  local V1, V2 = NOW - 5 * 86400, NOW - 2 * 86400
  ForeverRosterDB.journal = { g = { edits = { ["ony:onyxia"] = {
    melee = { version = V1, lines = { "Reste au flanc, jamais devant." } },
    spells = { version = V2, lines = { "Souffle : sors du cône." } } } } } }
  JU.Open("ony", "ony:onyxia", "tactic")
  m = JU.Model()
  tm = m.tactic
  check(tm.blocks[3].edited and tm.blocks[3].lines[1] == "Reste au flanc, jamais devant.", "retouche : le bloc est celui de la guilde, tel quel")
  check(tm.blocks[5].edited and #tm.blocks[5].lines == 1 and not tm.blocks[1].edited, "retouche : seuls les blocs retouchés changent")
  eq(tm.editedAt, V2, "retouche : date la plus récente du boss")
  eq(m.subtitle, "edited by your guild on " .. date("%m/%d", V2), "anglais : « edited by your guild on <date> »")
  eq(J.Tactic("ony", "ony:onyxia").blocks.melee.lines[1], "Reste au flanc, jamais devant.", "Tactic : bloc retouché à la place du bloc de base")
  eq(J.Summary("ony", "ony:onyxia")[4], "Melee DPS: Reste au flanc, jamais devant.", "Summary : premier point du bloc retouché")
  ForeverRosterDB.lang = nil
  JU.Open("ony", "ony:onyxia", "tactic")
  m = JU.Model()
  eq(m.subtitle, "retouchée par ta guilde le " .. date("%d/%m", V2), "français : « retouchée par ta guilde le <date> »")
  eq(m.tactic.blocks[3].lines[1], "Reste au flanc, jamais devant.", "français : bloc retouché tel quel")

  -- Boss sans tactique de base ni retouche : « Pas encore de tactique pour ce boss » ; le raid sans données du site non plus
  ForeverRosterDB.journal = nil
  local other = J.Boss("bd", "bd:chillhowl")
  local keepTactic = other.tactic
  other.tactic = nil
  check(J.Tactic("bd", "bd:chillhowl") == nil, "Tactic : rien sans base ni retouche")
  eq(#J.Summary("bd", "bd:chillhowl"), 0, "Summary : rien sans tactique")
  JU.Open("bd", "bd:chillhowl", "tactic")
  m = JU.Model()
  check(m.tactic.empty and m.tactic.emptyText == "Pas encore de tactique pour ce boss" and #m.tactic.blocks == 0 and not m.tactic.canAnnounce, "boss sans tactique : texte d'attente, pas de bouton")
  -- Sans base mais avec une retouche : les blocs retouchés seuls
  ForeverRosterDB.journal = { g = { edits = { ["bd:chillhowl"] = { tank = { version = V1, lines = { "Tournez le boss." } } } } } }
  JU.Open("bd", "bd:chillhowl", "tactic")
  tm = JU.Model().tactic
  check(not tm.empty and #tm.blocks == 1 and tm.blocks[1].key == "tank" and tm.blocks[1].edited, "retouche sans base : le bloc retouché seul")
  other.tactic = keepTactic
  ForeverRosterDB.journal = nil

  -- Tous les boss, les deux langues, fenêtre au minimum : rien ne casse
  for _, lang in ipairs({ "fr", "en" }) do
    ForeverRosterDB.lang = lang
    for _, raid in ipairs(J.Raids()) do
      for _, b in ipairs(raid.bosses) do JU.Open(raid.key, b.key, "tactic") end
    end
  end
  check(errors() == before, "aucune erreur Lua (Journal, volet Tactique)")

  ns.print, SendChatMessage = keep.print, keep.say
  time, GetServerTime, GetInstanceInfo = keep.time, keep.GetServerTime, keep.GetInstanceInfo
  ForeverRosterDB.journal, ForeverRosterDB.lang, ForeverRosterDB.journalLast = keep.journal, keep.lang, keep.last
  RA.test = keep.test
  if U.IsOpen() then U.Toggle() end
  assert(#failed == 0, "section 8 quindecies quater (Journal, Tactique) :\n  " .. table.concat(failed, "\n  "))
end
journalTactic()

-- 8 quindecies quinquies. Journal de raid, volet Plan (JournalPlan.lua, 1.12.0) : « Ta place : … », le carré aux marqueurs, la liste des
-- positions aux couleurs de classe ; chef et assistants : déplacer un joueur (clic sur lui puis sur une position ou un marqueur),
-- croix, Annoncer, « n changements », Annuler, Envoyer au raid, toujours aux mêmes places ; fond remplaçable par la carte ; 640 × 480.
local function journalPlan()
  local J, U, JU, RA, P = ns.Journal, ns.UI, ns.JournalUI, ns.Raid, ns.Plans
  local JP = ns.JournalPlan
  assert(JP and JP.Banner and JP.Button and JP.Row, "JournalPlan.lua chargé : ns.JournalPlan")
  local keep = { IsInRaid = IsInRaid, GetNumGroupMembers = GetNumGroupMembers, GetRaidRosterInfo = GetRaidRosterInfo, C_ChatInfo = C_ChatInfo,
    GetServerTime = GetServerTime, time = time, InCombatLockdown = InCombatLockdown, UnitIsGroupLeader = UnitIsGroupLeader,
    UnitIsGroupAssistant = UnitIsGroupAssistant, SendChatMessage = SendChatMessage, CreateFrame = CreateFrame, Current = RA.Current,
    journal = ForeverRosterDB.journal, lang = ForeverRosterDB.lang, last = ForeverRosterDB.journalLast, test = RA.test }
  local failed, before = {}, errors()
  local function check(ok, what) if not ok then failed[#failed + 1] = what end end
  local function eq(a, b, what) check(a == b, what .. " (obtenu " .. tostring(a) .. ", attendu " .. tostring(b) .. ")") end
  local function click(f) rawget(f, "scripts").OnClick(f) end
  local clock = 1798800000
  time, GetServerTime = function() return clock end, function() return clock end
  InCombatLockdown = function() return false end
  IsInRaid = function() return true end
  -- Moi (Tournicoti, chef), Gorrak, Lysia (assistante), Vex, Brakka
  local roster = { { "Tournicoti", 2, 1, "DRUID" }, { "Gorrak", 0, 1, "WARRIOR" }, { "Lysia", 1, 2, "PRIEST" }, { "Vex", 0, 3, "ROGUE" }, { "Brakka", 0, 3, "WARRIOR" } }
  GetNumGroupMembers = function() return #roster end
  GetRaidRosterInfo = function(i) local r = roster[i] if r then return r[1], r[2], r[3], 60, nil, r[4] end end
  UnitIsGroupLeader = function() return roster[1][2] == 2 end
  UnitIsGroupAssistant = function() return roster[1][2] == 1 end
  local said = {}
  C_ChatInfo = { RegisterAddonMessagePrefix = function() return true end, SendAddonMessage = function() return 0 end }
  SendChatMessage = function(text) said[#said + 1] = text end
  for i = #RA.queue, 1, -1 do RA.queue[i] = nil end
  local RID, GID, at = "7d1e43ea-54e8-4b49-888f-5e19b5754f66", "8a1e2d3c-b4a5-4697-8a7b-6c5d4e3f2a1d", 1798000000
  local function site(left, who2)
    at = at + 1
    local text = table.concat({ "FRJ;1;" .. GID .. ";" .. at .. ";Les Veilleurs",
      "P;" .. RID .. ";1;ony:onyxia;" .. (clock - 3600),
      "Q;" .. RID .. ";1;1;t;500;120;Tank;Gorrak",
      "Q;" .. RID .. ";1;2;m;250;400;" .. (left or "Mêlée gauche") .. ";" .. (who2 or "Tournicoti,Greta"),
      "Q;" .. RID .. ";1;3;h;480;300;Soins;Ysalis,Thalion",
      "Q;" .. RID .. ";1;4;r;700;400;Distance;Vex,Pikou",
      "Q;" .. RID .. ";1;5;a;520;760;Adds;Brakka", "END;6" }, "\n")
    assert(J.Load(text, "collage") == 1, "bloc FRJ chargé")
  end
  RA.test = nil
  RA.Current = function() return { entry = { raid = { id = RID, time = clock + 600, name = "Onyxia's Lair" } }, bosses = {} } end
  ForeverRosterDB.journal, ForeverRosterDB.lang, ForeverRosterDB.planEdits = nil, nil, nil
  P.ResetSession()
  -- Aucun bouton sécurisé : tout CreateFrame du volet est relevé, avec son gabarit
  local templates = {}
  CreateFrame = function(kind, name, parent, template)
    if template then templates[#templates + 1] = template end
    return keep.CreateFrame(kind, name, parent, template)
  end
  site()
  local shown = function(f) return f and f:IsShown() end
  local function names(marker)
    for _, p in ipairs(P.Doc(1).positions) do if p.marker == marker then return table.concat(p.names, ",") end end
  end
  local function plan() JU.Open("ony", "ony:onyxia", "plan") return JU.Model().plan end

  -- Simple membre : bandeau « Ta place : Mêlée gauche. », ma position entourée d'or, pas un bouton
  roster[1][2] = 0
  local pm = plan()
  check(pm.n == 1 and not pm.empty and #pm.positions == 5 and not pm.canEdit, "membre : le plan d'Onyxia, sans droit de retouche")
  eq(pm.placeText, "Ta place : Mêlée gauche.", "texte de ma place")
  check(shown(JP.Banner()) and JP.Banner().text:GetText() == "Ta place : Mêlée gauche.", "bandeau « Ta place : Mêlée gauche. » affiché")
  check(shown(JP.Ring()) and shown(JP.Square()), "carré du plan, ma place entourée d'or")
  check(shown(JP.Marker(1)) and shown(JP.Marker(5)) and not JP.Marker(6), "un marqueur par position")
  check(pm.positions[2].mine and not pm.positions[1].mine, "seule ma position est la mienne")
  check(shown(JP.Row(2)) and shown(JP.Row(5)) and #pm.positions[3].players == 2, "une ligne par position, ses joueurs")
  eq(pm.positions[1].players[1].class, "WARRIOR", "joueur du raid : sa classe")
  check(JP.Row(1).plain:GetText():find("Gorrak", 1, true) and JP.Row(2).plain:GetText():find("|cffff7c0aTournicoti|r", 1, true),
    "joueurs écrits à la couleur de leur classe")
  for _, key in ipairs({ "move", "announce", "cancel", "send" }) do check(not shown(JP.Button(key)), "membre : bouton « " .. key .. " » absent") end
  check(not pm.canMove and not pm.canSend and not shown(JP.Keys()), "membre : aucune commande")
  -- Joueur absent de tout plan : pas de bandeau
  site(nil, "Greta")
  pm = plan()
  check(pm.mine == nil and not shown(JP.Banner()) and not shown(JP.Ring()), "absent du plan : ni bandeau ni anneau")
  site()
  -- Anglais
  ForeverRosterDB.lang = "en"
  site("Left melee")
  pm = plan()
  check(pm.placeText == "Your spot: Left melee." and JP.Banner().text:GetText() == "Your spot: Left melee.", "anglais : « Your spot: Left melee. »")
  ForeverRosterDB.lang = nil
  site()

  -- Chef : commandes aux mêmes places, grisées quand elles ne servent à rien
  roster[1][2] = 2
  pm = plan()
  check(pm.canEdit and pm.canMove and pm.canAnnounce and not pm.canSend, "chef : déplacer et annoncer permis, envoyer non")
  for _, key in ipairs({ "move", "announce", "cancel", "send" }) do check(shown(JP.Button(key)), "chef : bouton « " .. key .. " » présent") end
  check(JP.Button("move").frEnabled and JP.Button("announce").frEnabled and not JP.Button("cancel").frEnabled and not JP.Button("send").frEnabled,
    "Annuler et Envoyer grisés sans changement (mais présents)")
  eq(JP.Counter():GetText(), "Aucun changement", "compteur sans changement")
  -- Les boutons grisés ne font rien
  click(JP.Button("send")) click(JP.Button("cancel"))
  check(P.Pending() == 0 and #said == 0, "boutons grisés : rien ne part")
  -- Hors du mode, les joueurs ne se choisissent pas
  check(JP.Player("Vex") == nil, "hors du mode : pas de bouton par joueur")
  click(JP.Button("move"))
  check(JU.Model().plan.moving and JP.Player("Vex") ~= nil, "« Déplacer un joueur » : chaque joueur devient cliquable")
  eq(JP.Hint():GetText(), "Clique sur un joueur, puis sur la position où le mettre.", "consigne du mode")
  -- Vex (position 4) vers la position 3 : choisi, visiblement, puis un clic sur la ligne
  local vex = JP.Player("Vex")
  click(vex)
  check(JU.Model().plan.selected == "Vex" and JP.Player("Vex").sel:IsShown(), "Vex choisi, surligné")
  check(JP.Hint():GetText():find("Vex", 1, true), "la consigne nomme Vex")
  click(JP.Row(3))
  eq(P.Pending(), 1, "Vex déplacé : un changement")
  eq(names(3), "Ysalis,Thalion", "le plan reçu n'a pas bougé avant l'envoi")
  pm = JU.Model().plan
  eq(pm.changesText, "1 changement", "« 1 changement »")
  eq(JP.Counter():GetText(), "1 changement", "compteur à l'écran : 1 changement")
  check(pm.selected == nil and JP.Button("send").frEnabled and JP.Button("cancel").frEnabled, "choix levé ; Annuler et Envoyer dégrisés")
  local at3 = false
  for _, pl in ipairs(pm.positions[3].players) do if pl.name == "Vex" then at3 = true end end
  check(at3 and #pm.positions[4].players == 1, "l'écran montre déjà Vex en position 3")
  -- Envoyer au raid : 0 changement, le plan envoyé s'applique
  click(JP.Button("send"))
  eq(P.Pending(), 0, "Envoyer : plus de changement")
  eq(JP.Counter():GetText(), "Aucun changement", "compteur après envoi")
  eq(names(3), "Ysalis,Thalion,Vex", "retouche appliquée")
  check(not JP.Button("send").frEnabled, "Envoyer regrisé")
  -- Annuler remet le plan reçu ; clic sur le marqueur du plan
  click(JP.Player("Greta")) -- choisi
  click(JP.Marker(1))
  eq(P.Pending(), 1, "clic sur le marqueur du plan : déplacé aussi")
  click(JP.Button("cancel"))
  eq(P.Pending(), 0, "Annuler : plus de changement")
  eq(names(1) .. "|" .. names(2), "Gorrak|Tournicoti,Greta", "Annuler remet le plan reçu")
  -- Trois changements : « 3 changements » / « 3 changes »
  for _, who in ipairs({ "Greta", "Pikou", "Brakka" }) do click(JP.Player(who)) click(JP.Row(1)) end
  eq(P.Pending(), 3, "trois joueurs déplacés")
  eq(JP.Counter():GetText(), "3 changements", "« 3 changements »")
  ForeverRosterDB.lang = "en"
  plan()
  eq(JP.Counter():GetText(), "3 changes", "anglais : « 3 changes »")
  ForeverRosterDB.lang = nil
  plan()
  click(JP.Button("cancel"))
  -- Un second clic sur le joueur choisi, et Échap, lèvent le choix
  click(JP.Player("Vex"))
  check(JU.Model().plan.selected == "Vex", "Vex choisi")
  click(JP.Player("Vex"))
  check(JU.Model().plan.selected == nil and P.Pending() == 0, "second clic sur le joueur choisi : choix levé, rien ne bouge")
  click(JP.Player("Vex"))
  check(shown(JP.Keys()), "choix en cours : la touche Échap est écoutée")
  rawget(JP.Keys(), "scripts").OnKeyDown(JP.Keys(), "ESCAPE")
  check(JU.Model().plan.selected == nil and P.Pending() == 0 and JU.Model().plan.moving, "Échap : choix levé, le mode reste")
  rawget(JP.Keys(), "scripts").OnKeyDown(JP.Keys(), "A")
  check(JU.Model().plan.selected == nil, "une autre touche ne change rien")
  -- Croix : le joueur sort du plan
  local _, cross = JP.Player("Pikou")
  click(cross)
  eq(P.Pending(), 1, "croix : Pikou retiré du plan (un changement)")
  check(JP.Player("Pikou") == nil, "Pikou n'est plus dans aucune position")
  click(JP.Button("cancel"))
  -- Position pleine : le choix reste, la consigne le dit
  for i = 1, 10 do P.Move(1, "B" .. i, 4) end
  plan()
  click(JP.Player("Brakka")) click(JP.Row(4))
  check(JU.Model().plan.selected == "Brakka" and JP.Hint():GetText() == "Cette position est pleine (10 joueurs au plus).", "position pleine : refus dit à l'écran")
  click(JP.Button("cancel"))
  -- Quitter le mode
  click(JP.Button("move"))
  check(not JU.Model().plan.moving and JP.Player("Vex") == nil and JU.Model().plan.selected == nil, "second clic : on sort du mode")

  -- Annoncer : une ligne par position au chat du raid ; rien pendant une rencontre
  said = {}
  click(JP.Button("announce"))
  check(#said == 5 and said[1] == "{rt1} Tank : Gorrak", "Annoncer : cinq lignes au raid")
  fire("ENCOUNTER_START", 1084, "Onyxia", 9, 40)
  said = {}
  local d0 = JU.Draws()
  click(JP.Button("move"))
  eq(JU.Draws(), d0 + 1, "rencontre : un clic du joueur redessine")
  check(not JU.Model().plan.canAnnounce and not JP.Button("announce").frEnabled and shown(JP.Button("announce")), "rencontre : Annoncer grisé, à sa place")
  click(JP.Button("announce"))
  eq(#said, 0, "rencontre : rien au chat")
  click(JP.Button("move"))
  fire("ENCOUNTER_END", 1084, "Onyxia", 9, 40, 0)

  -- Assistant : mêmes commandes
  roster[1][2] = 1
  check(plan().canEdit and shown(JP.Button("send")), "assistant : les commandes sont là")

  -- Boss sans plan : « Pas de plan pour ce boss », ni bandeau ni commande
  JU.Open("ony", nil, "plan")
  JU.Open("bd", "bd:chillhowl", "plan")
  pm = JU.Model().plan
  check(pm.empty and pm.emptyText == "Pas de plan pour ce boss" and #pm.positions == 0, "boss sans plan : texte d'attente")
  check(not shown(JP.Button("move")) and not shown(JP.Button("send")), "boss sans plan : pas de commande")
  check(not shown(JP.Banner()) and not shown(JP.Square()), "boss sans plan : ni bandeau ni carré")
  ForeverRosterDB.lang = "en"
  JU.Open("bd", "bd:chillhowl", "plan")
  eq(JU.Model().plan.emptyText, "No plan for this boss", "anglais : « No plan for this boss »")
  ForeverRosterDB.lang = nil
  roster[1][2] = 2

  -- Le fond : ns.JournalMap.Draw s'il existe ; faux (ou erreur), le fond uni reste
  local calls, realMap = {}, ns.JournalMap
  ns.JournalMap = { Draw = function(frame, raidKey) calls[#calls + 1] = { frame = frame, raid = raidKey } return false end }
  plan()
  check(#calls == 1 and calls[1].raid == "ony" and calls[1].frame == JP.Square(), "JournalMap.Draw appelé avec le cadre du plan et le raid")
  check(shown(JP.Flat()), "Draw rend faux : le fond uni reste")
  ns.JournalMap.Draw = function() return true end
  plan()
  check(not shown(JP.Flat()), "Draw rend vrai : le fond uni se cache")
  ns.JournalMap.Draw = function() error("tuile illisible") end
  plan()
  check(shown(JP.Flat()) and shown(JP.Marker(1)), "Draw plante : fond uni, plan intact")
  ns.JournalMap = nil
  plan()
  check(shown(JP.Flat()), "sans JournalMap : fond uni, boss au centre")
  ns.JournalMap = realMap -- (rendu pour la section suivante, la carte)

  -- Combat : on dessine, rien de sécurisé, aucune erreur
  InCombatLockdown = function() return true end
  plan() click(JP.Button("move"))
  InCombatLockdown = function() return false end
  click(JP.Button("move"))
  local secure = false
  for _, tpl in ipairs(templates) do if tostring(tpl):find("Secure") then secure = true end end
  check(not secure, "aucun bouton sécurisé n'est créé par le volet Plan")

  -- Fenêtre au minimum (640 × 480 : un volet d'environ 260 px) puis très large : rien ne casse, dans les deux langues
  local _, view = debug.getupvalue(JU.IsBuilt, 1)
  check(view and view.sf, "vue du Journal retrouvée pour le test de taille")
  for _, w in ipairs({ 274, 420, 560, 900 }) do
    rawset(view.sf, "GetWidth", function() return w end)
    for _, lang in ipairs({ "fr", "en" }) do
      ForeverRosterDB.lang = lang
      for _, raid in ipairs(J.Raids()) do
        for _, b in ipairs(raid.bosses) do JU.Open(raid.key, b.key, "plan") end
      end
      plan()
      click(JP.Button("move")) click(JP.Player("Vex")) click(JP.Button("move"))
      click(JP.Button("move")) click(JP.Player("Vex")) click(JP.Row(3))
      click(JP.Button("cancel"))
      click(JP.Button("move"))
    end
  end
  rawset(view.sf, "GetWidth", nil)
  ForeverRosterDB.lang = nil
  check(errors() == before, "aucune erreur Lua (Journal, volet Plan)")

  ------------------------------------------------------------------------------------------------------------------
  -- Correction 1 : clavier, pied fixe, géométrie, liste large, expéditeur du plan, boutons grisés
  ------------------------------------------------------------------------------------------------------------------
  local R8 = RID:sub(1, 8)
  local function siteN(count)
    at = at + 1
    local lines = { "FRJ;1;" .. GID .. ";" .. at .. ";Les Veilleurs", "P;" .. RID .. ";1;ony:onyxia;" .. (clock - 3600) }
    local who = { "Tournicoti,Gorrak", "Vex,Pikou", "Greta", "Ysalis,Thalion", "Brakka", "Orson", "Mirelle", "Dorine" }
    for i = 1, count do
      lines[#lines + 1] = "Q;" .. RID .. ";1;" .. i .. ";m;" .. (80 + 110 * (i - 1)) .. ";" .. (200 + 70 * ((i - 1) % 4)) .. ";Position avec un nom de vingt-quatre;" .. who[i]
    end
    lines[#lines + 1] = "END;" .. (count + 1)
    assert(J.Load(table.concat(lines, "\n"), "collage") == 1, "bloc FRJ chargé")
  end
  -- Largeur du défilant à 760 × 560 et à 640 × 480, tirée de la mise en page : page = fenêtre − (NAV_W 150 + 14 + 12), volet = page −
  -- colonne des boss (JU.LIST_W), défilant = volet − barre (16)
  local function sfWidth(win) return win - 176 - JU.LIST_W - 16 end
  eq(sfWidth(640), 272, "640 × 480 : défilant de 272 px")
  local function rectsOverlap(a, b) return a.x < b.x + b.w and b.x < a.x + a.w and a.y < b.y + b.h and b.y < a.y + a.h end
  local function inside(r, w) return r.x >= 0 and r.y >= 0 and r.x + r.w <= w end
  local function sameRects(a, b)
    for k, r in pairs(a) do
      local s = b[k]
      if not s or s.x ~= r.x or s.y ~= r.y or s.w ~= r.w or s.h ~= r.h then return false end
    end
    for k in pairs(b) do if not a[k] then return false end end
    return true
  end

  -- 1. Clavier : rien en combat, rien sans joueur choisi
  ForeverRosterDB.planEdits = nil -- (les essais précédents ont laissé une retouche envoyée et une copie de travail)
  P.ResetSession()
  site()
  roster[1][2] = 2
  pm = plan()
  local keys, kb, prop = JP.Keys(), false, {}
  rawset(keys, "EnableKeyboard", function(_, on) kb = on end)
  rawset(keys, "SetPropagateKeyboardInput", function(_, on) prop[#prop + 1] = on end)
  click(JP.Button("move"))
  eq(kb, false, "mode Déplacer sans joueur choisi : le clavier n'est pas capté")
  click(JP.Player("Vex"))
  eq(kb, true, "joueur choisi hors combat : le clavier est capté")
  rawget(keys, "scripts").OnKeyDown(keys, "A")
  check(#prop == 1 and prop[1] == true and JU.Model().plan.selected == "Vex", "une autre touche : rendue au jeu, choix gardé")
  rawget(keys, "scripts").OnKeyDown(keys, "ESCAPE")
  check(prop[2] == false and JU.Model().plan.selected == nil, "Échap : consommée, choix levé")
  eq(kb, false, "choix levé : plus de clavier")
  -- Combat qui commence avec un joueur choisi : choix et clavier lâchés
  click(JP.Player("Vex"))
  eq(kb, true, "Vex rechoisi : clavier capté")
  InCombatLockdown = function() return true end
  fire("PLAYER_REGEN_DISABLED")
  check(JU.Model().plan.selected == nil and kb == false, "entrée en combat : choix levé, clavier lâché")
  -- Touche pendant le blocage : rien d'appelé, rien levé
  prop = {}
  rawget(keys, "scripts").OnKeyDown(keys, "A")
  rawget(keys, "scripts").OnKeyDown(keys, "ESCAPE")
  eq(#prop, 0, "touche en combat : la fonction protégée n'est pas appelée")
  click(JP.Player("Vex"))
  eq(kb, false, "joueur choisi en combat : jamais de clavier")
  InCombatLockdown = function() return false end
  click(JP.Player("Vex")) -- lève le choix
  click(JP.Button("move"))
  check(not JU.Model().plan.moving, "mode quitté")

  -- 2. Pied au bas du volet : mêmes places avant et après le mode Déplacer, 1 ou 8 positions, 760 × 560 comme 640 × 480
  local _, view = debug.getupvalue(JU.IsBuilt, 1)
  for _, win in ipairs({ 760, 640 }) do
    rawset(view.sf, "GetWidth", function() return sfWidth(win) end)
    for _, count in ipairs({ 1, 8 }) do
      siteN(count)
      plan()
      local g0 = JP.Geometry()
      check(g0.footer and g0.footer.h > 0 and g0.reserved == g0.footer.h, win .. " / " .. count .. " : pied réservé au bas du volet")
      local rects0 = g0.footer.items
      click(JP.Button("move"))
      click(JP.Player("Vex") and JP.Player("Vex") or JP.Player("Tournicoti"))
      local g1 = JP.Geometry()
      check(sameRects(rects0, g1.footer.items) and g1.footer.h == g0.footer.h and g1.reserved == g0.reserved,
        win .. " / " .. count .. " : le pied ne bouge pas en mode Déplacer")
      rawget(JP.Keys(), "scripts").OnKeyDown(JP.Keys(), "ESCAPE")
      if count > 1 then click(JP.Player("Gorrak")) click(JP.Row(count)) end -- un vrai changement (pas sur place)
      click(JP.Button("move"))
      local g2 = JP.Geometry()
      check(sameRects(rects0, g2.footer.items), win .. " / " .. count .. " : le pied ne bouge pas avec des changements")
      P.Discard()
      plan()
      -- Géométrie : tout dans le volet, rien ne se recouvre
      local W = sfWidth(win) - 4
      local g = JP.Geometry()
      local parts = { banner = g.banner, hint = g.hint, square = g.square }
      for name, r in pairs(parts) do check(inside(r, W), win .. " / " .. count .. " : " .. name .. " dans le volet") end
      for _, r in ipairs(g.rows) do check(inside(r, W), win .. " / " .. count .. " : ligne de la liste dans le volet") end
      check(not rectsOverlap(g.banner, g.hint) and not rectsOverlap(g.banner, g.square) and not rectsOverlap(g.hint, g.square),
        win .. " / " .. count .. " : bandeau, consigne et plan séparés")
      for i, r in ipairs(g.rows) do
        check(not rectsOverlap(r, g.square) and not rectsOverlap(r, g.banner) and not rectsOverlap(r, g.hint), win .. " / " .. count .. " : ligne " .. i .. " hors du plan")
        for j = i + 1, #g.rows do check(not rectsOverlap(r, g.rows[j]), win .. " / " .. count .. " : lignes " .. i .. " et " .. j .. " séparées") end
      end
      check(g.bodyHeight >= g.square.y + g.square.h and (#g.rows == 0 or g.bodyHeight >= g.rows[#g.rows].y + g.rows[#g.rows].h),
        win .. " / " .. count .. " : tout tient dans la hauteur du défilant (le pied est hors du défilant)")
      -- Pied : rien ne se recouvre, tout dans le volet, lignes croissantes
      local items, order = g.footer.items, { "role", "move", "announce", "counter", "cancel", "send" }
      for i, a in ipairs(order) do
        check(inside(items[a], g.footer.w), win .. " : « " .. a .. " » dans le pied")
        for j = i + 1, #order do check(not rectsOverlap(items[a], items[order[j]]), win .. " : « " .. a .. " » et « " .. order[j] .. " » séparés") end
      end
      check(items.send.y >= items.move.y and items.cancel.y >= items.announce.y - 1, win .. " : lignes du pied dans l'ordre")
      if win == 640 then
        check(g.stacked and g.list.y >= g.square.y + g.square.h, "640 × 480 : liste sous le plan")
      else
        check(not g.stacked and g.list.x >= g.square.x + g.square.w and g.list.w >= JP.LIST_FLOOR, "760 × 560 : liste à droite du plan, assez large")
      end
    end
  end
  rawset(view.sf, "GetWidth", nil)

  -- 3. Plan sans position : « Déplacer un joueur » grisé, et le garde de clic y tient (P.Move ne dirait rien : seul le mode changerait)
  at = at + 1
  assert(J.Load(table.concat({ "FRJ;1;" .. GID .. ";" .. at .. ";Les Veilleurs", "P;" .. RID .. ";1;ony:onyxia;" .. (clock - 3600), "END;1" }, "\n"), "collage") == 1)
  pm = plan()
  check(pm.n == 1 and #pm.positions == 0 and not pm.canMove and not JP.Button("move").frEnabled, "plan sans position : Déplacer grisé")
  click(JP.Button("move"))
  check(not JU.Model().plan.moving, "plan sans position : un clic sur le bouton grisé ne lance pas le mode")
  site()

  -- 4. Sous le titre : « plan envoyé par X à hh:mm » pour une retouche du raid, rien pour le plan du site
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  plan()
  check(not (JU.Model().subtitle or ""):find("plan envoy", 1, true) and not (JU.Model().subtitle or ""):find("retouch", 1, true), "plan du site : pas de ligne d'expéditeur")
  check(P.Retouch(1) == nil, "plan du site : pas de retouche")
  roster[1][2] = 2
  clock = clock + 100
  check(P.Move(1, "Vex", 3) and P.Send(), "retouche du chef")
  local hhmm = date("%H:%M", clock)
  eq(plan() and JU.Model().subtitle, "plan envoyé par Tournicoti à " .. hhmm, "ma retouche : « plan envoyé par moi à hh:mm »")
  ForeverRosterDB.lang = "en"
  eq(plan() and JU.Model().subtitle, "plan sent by Tournicoti at " .. hhmm, "anglais : « plan sent by … at … »")
  ForeverRosterDB.lang = nil
  -- Reçue de Lysia (assistante)
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  clock = clock + 100
  local forged = ns.RaidDocs.copy(P.Doc(1))
  forged.positions[3].names = { "Ysalis", "Thalion", "Pikou" }
  for _, msg in ipairs(P.Pack(R8, clock, { [1] = forged })) do fire("CHAT_MSG_ADDON", "FRoster", msg, "RAID", "Lysia-Forever EU") end
  hhmm = date("%H:%M", clock)
  eq(plan() and JU.Model().subtitle, "plan envoyé par Lysia à " .. hhmm, "retouche reçue : le prénom de l'expéditeur, sans royaume")
  check(P.Retouch(1) and P.Retouch(1).by == "Lysia" and P.Retouch(1).at == clock, "P.Retouch : qui et quand")
  -- Retouche gardée avant ce changement (sans le champ) : l'heure seule
  for _, e in pairs(ForeverRosterDB.planEdits[RID].docs) do e.by = nil end
  eq(plan() and JU.Model().subtitle, "plan retouché à " .. hhmm, "retouche sans expéditeur : l'heure seule")
  ForeverRosterDB.lang = "en"
  eq(plan() and JU.Model().subtitle, "plan edited at " .. hhmm, "anglais : « plan edited at … »")
  ForeverRosterDB.lang = nil
  -- Un nom abîmé dans la sauvegarde est nettoyé à l'affichage
  for _, e in pairs(ForeverRosterDB.planEdits[RID].docs) do e.by = "Mal|cffff0000Nom" end
  eq(plan() and JU.Model().subtitle, "plan envoyé par Malcffff0000Nom à " .. hhmm, "nom nettoyé : aucun « | »")
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  site()

  CreateFrame = keep.CreateFrame
  for _, k in ipairs({ "IsInRaid", "GetNumGroupMembers", "GetRaidRosterInfo", "C_ChatInfo", "GetServerTime", "time", "InCombatLockdown",
    "UnitIsGroupLeader", "UnitIsGroupAssistant", "SendChatMessage" }) do _G[k] = keep[k] end
  RA.Current, RA.test = keep.Current, keep.test
  ForeverRosterDB.journal, ForeverRosterDB.lang, ForeverRosterDB.journalLast, ForeverRosterDB.planEdits = keep.journal, keep.lang, keep.last, nil
  P.ResetSession()
  if U.IsOpen() then U.Toggle() end
  assert(#failed == 0, "section 8 quindecies quinquies (Journal, Plan) :\n  " .. table.concat(failed, "\n  "))
end
journalPlan()

-- 8 quindecies sexies. Journal de raid, la carte du raid et le fond du plan (JournalMap.lua, 1.12.0) : les tuiles de la minicarte posées
-- à l'échelle du cadre (rognées au besoin par SetTexCoord), le recadrage d'une salle, une tuile qui ne se charge pas, la carte des boss
-- (feuilles en onglets, boss numérotés, molette, glisser, clic), le fond du plan. Toutes les données sont posées ici : aucun raid n'a de
-- feuille dans JournalData.lua pour l'instant.
local function journalMap()
  local J, JU, RA, P = ns.Journal, ns.JournalUI, ns.Raid, ns.Plans
  local JM, JP = ns.JournalMap, ns.JournalPlan
  assert(JM and JM.Draw and JM.Point and JM.Tiles, "JournalMap.lua chargé : ns.JournalMap")
  local failed, before = {}, errors()
  local function check(ok, what) if not ok then failed[#failed + 1] = what end end
  local function eq(a, b, what) check(a == b, what .. " (obtenu " .. tostring(a) .. ", attendu " .. tostring(b) .. ")") end
  local function near(a, b, what) check(type(a) == "number" and math.abs(a - b) < 0.01, what .. " (obtenu " .. tostring(a) .. ", attendu " .. tostring(b) .. ")") end
  local function click(f) rawget(f, "scripts").OnClick(f) end
  local function shown(f) return f ~= nil and f:IsShown() end
  local keep = { CreateFrame = CreateFrame, Data = J.Data, GetCursorPosition = GetCursorPosition, time = time, GetServerTime = GetServerTime,
    IsInRaid = IsInRaid, GetNumGroupMembers = GetNumGroupMembers, GetRaidRosterInfo = GetRaidRosterInfo, Current = RA.Current, test = RA.test,
    journal = ForeverRosterDB.journal, lang = ForeverRosterDB.lang, last = ForeverRosterDB.journalLast, run = ns.charDB().journalRun,
    sheets = {}, UnitIsGroupLeader = UnitIsGroupLeader }
  for _, raid in ipairs(J.Raids()) do keep.sheets[raid.key] = raid.sheets end
  local ony, bd = J.Raid("ony"), J.Raid("bd")
  local function sheet(name) return { name = name, w = 512, h = 512, tiles = { { file = 111, x = 0, y = 0, w = 256, h = 256 }, { file = 222, x = 256, y = 0, w = 256, h = 256 } } } end
  local places = {}
  J.Data = function() local d = keep.Data() return setmetatable({ places = places }, { __index = d }) end

  ------------------------------------------------------------------------------------------------------------------
  -- 0. La vraie feuille d'Onyxia (JournalData.lua, relevé du 20/12/2026) dans un cadre à sa taille (771 × 636) : chaque texture
  -- reçoit exactement le rectangle de sa tuile et la forme tournée entière de SetTexCoord (rendu hors jeu comparé à l'aperçu du relevé)
  ------------------------------------------------------------------------------------------------------------------
  do
    local real = keep.sheets.ony and keep.sheets.ony[1]
    check(real and real.name == "Onyxia's Lair" and real.w == 771 and real.h == 636 and #real.tiles == 11, "Onyxia : la feuille relevée est dans JournalData.lua")
    local f0 = CreateFrame("Frame")
    check(JM.Draw(f0, "ony", 1, nil, 771, 636) == true, "Onyxia : la vraie feuille se dessine")
    local n = 0
    for i, e in ipairs(JM.Tiles(f0)) do
      local tile, tx = real.tiles[i], e.tex
      local pt, sz, co = rawget(tx, "rec_point") or {}, rawget(tx, "rec_size") or {}, rawget(tx, "rec_coord") or {}
      if tx:IsShown() and tile and tx.texture == tile.file and pt[1] == "TOPLEFT" and pt[3] == "TOPLEFT" and pt[4] == tile.x and pt[5] == -tile.y
        and sz[1] == tile.w and sz[2] == tile.h and #co == 8 and co[1] == 0 and co[2] == 1 and co[3] == 1 and co[4] == 1 and co[5] == 0 and co[6] == 0
        and co[7] == 1 and co[8] == 0 then n = n + 1 end
    end
    eq(n, 11, "Onyxia : 11 textures à la place et à la taille de leur tuile, SetTexCoord(0,1, 1,1, 0,0, 1,0)")
    -- Empilement (M1) : chaque tuile a sa sous-couche, croissante avec son rang dans sheet.tiles (les tuiles d'Onyxia se
    -- recouvrent : la suivante passe dessus), toutes dans ce que le client permet (−8 à 7), au-dessus du fond uni
    local back = rawget(JM.Back(f0), "rec_layer") or {}
    local prev, ok = back[2], back[1] == "BACKGROUND" and back[2] ~= nil and back[2] >= -8
    for i, e in ipairs(JM.Tiles(f0)) do
      local l = rawget(e.tex, "rec_layer") or {}
      if not (l[1] == "BACKGROUND" and type(l[2]) == "number" and l[2] >= -8 and l[2] <= 7 and prev and l[2] > prev) then
        ok = false
        failed[#failed + 1] = "Onyxia : tuile " .. i .. " : sous-couche " .. tostring(l[2]) .. " (précédente " .. tostring(prev) .. ")"
      end
      prev = l[2]
    end
    check(ok, "Onyxia : fond uni puis tuiles dans l'ordre de sheet.tiles, une sous-couche croissante chacune (−8 à 7)")
  end

  ------------------------------------------------------------------------------------------------------------------
  -- 0b. Vecteurs partagés avec le site : mêmes entrées, mêmes nombres que apps/web/src/journalMap.test.ts (planCrop). La vraie
  -- feuille d'Onyxia (771 × 636), un carré de 250 px (celui du plan), trois cadres : large, haut, collé aux bords de la feuille.
  -- Attendu : le rectangle de l'image (la fenêtre du cadre) et celui de toute la feuille dans le carré, en pixels du carré, et la
  -- place du boss (tenu à 11 px des bords, la moitié de son point). JM.Point donne les coins ; le boss vient de JP.DrawBackground.
  -- Toute la géométrie est en flottants des deux côtés (rien n'est arrondi) : égalité à 0,001 px près.
  ------------------------------------------------------------------------------------------------------------------
  do
    local SHARED = {
      { name = "large", frame = { x = 100, y = 300, w = 600, h = 200 }, boss = { 250, 350 },
        image = { 0, 90.6291, 250, 68.7419 }, sheet = { -41.6667, -12.4838, 416.6667, 343.7095 }, at = { 62.5, 107.8146 } },
      { name = "haut", frame = { x = 500, y = 100, w = 349, h = 572 }, boss = { 650, 380 },
        image = { 32.5437, 0, 184.9127, 250 }, sheet = { -232.3742, -43.7063, 529.8357, 437.0629 }, at = { 112.019, 122.3776 } },
      { name = "bord", frame = { x = 700, y = 700, w = 300, h = 300 }, boss = { 1000, 1000 },
        image = { 0, 21.8872, 250, 206.2257 }, sheet = { -583.3333, -459.3061, 833.3333, 687.4189 }, at = { 239, 228.1128 } },
    }
    local function close(a, b, what) check(type(a) == "number" and math.abs(a - b) < 0.001, what .. " (obtenu " .. tostring(a) .. ", attendu " .. tostring(b) .. ")") end
    local mine = ony.sheets
    ony.sheets = keep.sheets.ony
    local u = { square = CreateFrame("Frame") }
    u.flat = u.square:CreateTexture(nil, "BACKGROUND")
    u.boss = CreateFrame("Frame", nil, u.square)
    u.boss.num, u.boss.label = u.boss:CreateFontString(), u.square:CreateFontString()
    for _, v in ipairs(SHARED) do
      local what = "vecteur partagé « " .. v.name .. " »"
      local sq = CreateFrame("Frame")
      check(JM.Draw(sq, "ony", 1, v.frame, 250, 250) == true, what .. " : se dessine")
      local x0, y0 = JM.Point(sq, v.frame, v.frame.x, v.frame.y)
      local x1, y1 = JM.Point(sq, v.frame, v.frame.x + v.frame.w, v.frame.y + v.frame.h)
      close(x0, v.image[1], what .. " : image, x") close(y0, v.image[2], what .. " : image, y")
      close(x1 - x0, v.image[3], what .. " : image, largeur") close(y1 - y0, v.image[4], what .. " : image, hauteur")
      local s0, t0 = JM.Point(sq, v.frame, 0, 0)
      local s1, t1 = JM.Point(sq, v.frame, 1000, 1000)
      close(s0, v.sheet[1], what .. " : feuille, x") close(t0, v.sheet[2], what .. " : feuille, y")
      close(s1 - s0, v.sheet[3], what .. " : feuille, largeur") close(t1 - t0, v.sheet[4], what .. " : feuille, hauteur")
      -- Chaque tuile par son rang (la table des textures a des trous : seules les tuiles qui touchent une fenêtre en ont une), d'après
      -- ce qui part vraiment vers la texture (derniers SetPoint et SetSize) : toutes dans l'image ; « large » et « haut » la couvrent
      -- d'un bord à l'autre (« bord » : l'image a des zones sans tuile)
      local tiles, ux0, uy0, ux1, uy1, nShown = JM.Tiles(sq), math.huge, math.huge, -math.huge, -math.huge, 0
      for i = 1, #keep.sheets.ony[1].tiles do
        local e = tiles[i]
        if e and e.tex:IsShown() then
          local pt, sz = rawget(e.tex, "rec_point") or {}, rawget(e.tex, "rec_size") or {}
          local tx, ty, tw, th = pt[4], pt[5] and -pt[5], sz[1], sz[2]
          if tx and ty and tw and th then
            nShown = nShown + 1
            check(tx >= x0 - 0.001 and ty >= y0 - 0.001 and tx + tw <= x1 + 0.001 and ty + th <= y1 + 0.001, what .. " : tuile " .. i .. " dans l'image")
            ux0, uy0, ux1, uy1 = math.min(ux0, tx), math.min(uy0, ty), math.max(ux1, tx + tw), math.max(uy1, ty + th)
          else
            check(false, what .. " : tuile " .. i .. " montrée sans place ni taille")
          end
        end
      end
      check(nShown > 0, what .. " : au moins une tuile montrée")
      if v.name ~= "bord" then
        close(ux0, x0, what .. " : tuiles, bord gauche = image") close(uy0, y0, what .. " : tuiles, bord haut = image")
        close(ux1, x1, what .. " : tuiles, bord droit = image") close(uy1, y1, what .. " : tuiles, bord bas = image")
      end
      places["ony:onyxia"] = { sheet = 1, x = v.boss[1], y = v.boss[2], frame = v.frame }
      check(JP.DrawBackground(u, 250, "ony", "ony:onyxia", 1, "Onyxia") == true, what .. " : fond du plan dessiné")
      close(JP.Geometry().boss.x, v.at[1], what .. " : boss, x") close(JP.Geometry().boss.y, v.at[2], what .. " : boss, y")
    end
    places["ony:onyxia"] = nil
    ony.sheets = mine
  end

  ------------------------------------------------------------------------------------------------------------------
  -- 0c. Un dessin raté après un dessin cadré ne laisse AUCUNE tuile montrée (N1). La table des textures d'un cadre a des trous
  -- (seules les tuiles qui ont touché une fenêtre en ont une) : le cadre { 0, 0, 300, 400 } d'Onyxia ne montre que les tuiles 8 à
  -- 11. On passe en revue chaque texture que le carré a jamais créée, pas la table des tuiles.
  ------------------------------------------------------------------------------------------------------------------
  do
    local mine = ony.sheets
    ony.sheets = keep.sheets.ony
    local HOLE, OTHER = { x = 0, y = 0, w = 300, h = 400 }, { x = 100, y = 300, w = 600, h = 200 }
    -- Un carré qui garde toutes ses textures
    local function square()
      local sq = CreateFrame("Frame")
      local made, orig = {}, sq.CreateTexture
      rawset(sq, "CreateTexture", function(self, ...) local t = orig(self, ...) made[#made + 1] = t return t end)
      return sq, made
    end
    local function tilesShown(sq, made)
      local n, back = 0, JM.Back(sq)
      for _, t in ipairs(made) do if t ~= back and t:IsShown() then n = n + 1 end end
      return n
    end
    -- La table a bien des trous : premières tuiles absentes, dernières montrées
    local sq, made = square()
    check(JM.Draw(sq, "ony", 1, HOLE, 250, 250) == true, "0c cadre 0/0/300×400 : se dessine")
    local tt = JM.Tiles(sq)
    check(tt[1] == nil and tt[11] ~= nil and tt[11].tex:IsShown(), "0c cadre 0/0/300×400 : pas de texture pour la tuile 1, la tuile 11 montrée (table à trous)")
    -- (a) puis un dessin sans feuille ni cadre sur le même carré
    check(JM.Draw(sq, "ony", nil, nil, 250, 250) == false, "0c (a) dessin sans feuille : faux")
    eq(tilesShown(sq, made), 0, "0c (a) après un dessin cadré, un dessin sans feuille : aucune tuile montrée")
    -- (c) un dessin cadré, puis un autre cadre aux tuiles différentes : rien de l'ancien ne reste hors de la nouvelle fenêtre
    sq, made = square()
    JM.Draw(sq, "ony", 1, HOLE, 250, 250)
    check(JM.Draw(sq, "ony", 1, OTHER, 250, 250) == true, "0c (c) second cadre : se dessine")
    local stray = 0
    for i = 1, #keep.sheets.ony[1].tiles do
      local e = JM.Tiles(sq)[i]
      if e and e.tex:IsShown() then
        local t = keep.sheets.ony[1].tiles[i]
        local vx, vy, vw, vh = 100 / 1000 * 771, 300 / 1000 * 636, 600 / 1000 * 771, 200 / 1000 * 636
        if not (math.min(t.x + t.w, vx + vw) > math.max(t.x, vx) and math.min(t.y + t.h, vy + vh) > math.max(t.y, vy)) then stray = stray + 1 end
      end
    end
    eq(stray, 0, "0c (c) second cadre : aucune tuile hors de sa fenêtre montrée")
    -- (d) un dessin cadré puis une tuile illisible : tout se cache
    sq, made = square()
    JM.Draw(sq, "ony", 1, HOLE, 250, 250)
    TEXTURE_FAIL = { [keep.sheets.ony[1].tiles[11].file] = true }
    check(JM.Draw(sq, "ony", 1, HOLE, 250, 250) == false, "0c (d) tuile illisible : faux")
    TEXTURE_FAIL = nil
    eq(tilesShown(sq, made), 0, "0c (d) après un dessin cadré, une tuile illisible : aucune tuile montrée")
    -- (b) par le fond du plan : Onyxia cadrée, puis placée sans cadre, puis un boss d'un raid sans feuille (Hyjal)
    sq, made = square()
    local u = { square = sq }
    u.flat = sq:CreateTexture(nil, "BACKGROUND")
    u.flat:Show()
    u.boss = CreateFrame("Frame", nil, sq)
    u.boss.num, u.boss.label = u.boss:CreateFontString(), sq:CreateFontString()
    local function plainOnly(what)
      local n = 0
      for _, t in ipairs(made) do if t ~= u.flat and t:IsShown() then n = n + 1 end end
      eq(n, 0, what .. " : aucune texture de tuile ni fond d'image montrés")
      check(u.flat:IsShown(), what .. " : le fond uni est visible")
    end
    places["ony:onyxia"] = { sheet = 1, x = 100, y = 100, frame = HOLE }
    check(JP.DrawBackground(u, 250, "ony", "ony:onyxia", 1, "Onyxia") == true, "0c (b) Onyxia cadrée : image")
    places["ony:onyxia"] = { sheet = 1, x = 100, y = 100 }
    check(JP.DrawBackground(u, 250, "ony", "ony:onyxia", 1, "Onyxia") == false, "0c (b) Onyxia sans cadre : fond uni")
    plainOnly("0c (b) après Onyxia cadrée, Onyxia sans cadre")
    places["ony:onyxia"] = { sheet = 1, x = 100, y = 100, frame = HOLE }
    JP.DrawBackground(u, 250, "ony", "ony:onyxia", 1, "Onyxia")
    local hy = J.Raid("hyjal")
    local hkey = hy.bosses[1].key
    places[hkey] = { sheet = 1, x = 500, y = 500, frame = { x = 0, y = 0, w = 500, h = 500 } }
    local hsheets = hy.sheets
    hy.sheets = {}
    check(JP.DrawBackground(u, 250, "hyjal", hkey, 1, "Hyjal") == false, "0c (b) boss d'un raid sans feuille : fond uni")
    plainOnly("0c (b) après Onyxia cadrée, un boss de Hyjal (raid sans feuille)")
    hy.sheets = hsheets
    places[hkey], places["ony:onyxia"] = nil, nil
    ony.sheets = mine
  end

  ------------------------------------------------------------------------------------------------------------------
  -- 1. JM.Draw : deux tuiles dans un cadre de 250 px
  ------------------------------------------------------------------------------------------------------------------
  ony.sheets = { sheet("Cavern") }
  local f = CreateFrame("Frame")
  check(JM.Draw(f, "ony", 1, nil, 250, 250) == true, "Draw : la feuille d'essai se dessine")
  local t = JM.Tiles(f)
  eq(#t, 2, "deux tuiles, deux textures")
  eq(t[1].file, 111, "tuile 1 : numéro de fichier") eq(t[2].file, 222, "tuile 2 : numéro de fichier")
  eq(t[1].tex.texture, 111, "tuile 1 : SetTexture(111)") eq(t[2].tex.texture, 222, "tuile 2 : SetTexture(222)")
  check(shown(t[1].tex) and shown(t[2].tex), "les deux textures sont affichées")
  -- toute la feuille (512 px) dans 250 px : une tuile de 256 px fait 125 px
  check(t[1].x == 0 and t[1].y == 0 and t[1].w == 125 and t[1].h == 125, "tuile 1 : 0, 0, 125 × 125")
  check(t[2].x == 125 and t[2].y == 0 and t[2].w == 125 and t[2].h == 125, "tuile 2 : 125, 0, 125 × 125")
  check(t[1].l == 0 and t[1].r == 1 and t[1].t == 0 and t[1].b == 1, "tuile entière : texcoords 0 1 0 1")
  -- quart haut gauche : la première tuile occupe tout le cadre
  check(JM.Draw(f, "ony", 1, { x = 0, y = 0, w = 500, h = 500 }, 250, 250), "Draw : quart haut gauche")
  t = JM.Tiles(f)
  check(t[1].x == 0 and t[1].y == 0 and t[1].w == 250 and t[1].h == 250 and shown(t[1].tex), "quart haut gauche : la première tuile occupe tout le cadre")
  check(not shown(t[2].tex), "quart haut gauche : la seconde tuile est cachée")
  -- recadrage au milieu d'une tuile : la tuile est rognée (texcoords) et reste dans le cadre
  check(JM.Draw(f, "ony", 1, { x = 250, y = 0, w = 500, h = 500 }, 250, 250), "Draw : cadre à cheval sur deux tuiles")
  t = JM.Tiles(f)
  check(t[1].x == 0 and t[1].w == 125 and t[1].y == 0 and t[1].h == 250, "à cheval : tuile 1 rognée, 0 → 125 px de large, toute la hauteur")
  near(t[1].l, 0.5, "à cheval : tuile 1 commence à mi-tuile") near(t[1].r, 1, "à cheval : tuile 1 va jusqu'au bord") near(t[1].b, 1, "à cheval : tuile 1 jusqu'en bas")
  check(t[2].x == 125 and t[2].w == 125 and t[2].l == 0 and t[2].r == 0.5, "à cheval : tuile 2 rognée à sa moitié gauche")
  for _, tile in ipairs(t) do check(tile.x >= 0 and tile.y >= 0 and tile.x + tile.w <= 250 and tile.y + tile.h <= 250, "aucune tuile ne sort du cadre") end
  -- millièmes → pixels (d'après le dernier dessin du cadre : ici la feuille entière)
  JM.Draw(f, "ony", 1, nil, 250, 250)
  local px, py = JM.Point(f, nil, 500, 250)
  check(px == 125 and py == 62.5, "Point sans cadre : (500, 250) → (125, 62,5) dans 250 px")
  JM.Draw(f, "ony", 1, { x = 0, y = 0, w = 500, h = 500 }, 250, 250)
  px, py = JM.Point(f, { x = 0, y = 0, w = 500, h = 500 }, 250, 250)
  check(px == 125 and py == 125, "Point, quart haut gauche : (250, 250) → (125, 125)")
  JM.Draw(f, "ony", 1, { x = 500, y = 500, w = 500, h = 500 }, 250, 250)
  px, py = JM.Point(f, { x = 500, y = 500, w = 500, h = 500 }, 750, 750)
  check(px == 125 and py == 125, "Point, quart bas droit : (750, 750) → (125, 125)")

  -- 1b. Ce qui part vraiment vers les textures (derniers SetPoint, SetSize, SetTexCoord reçus par le simulateur), pas la comptabilité du module
  local function rec(tile)
    local tx = tile.tex
    local pt, sz, co = rawget(tx, "rec_point"), rawget(tx, "rec_size"), rawget(tx, "rec_coord")
    if not (pt and sz and co) then return {} end
    return { corner = pt[1], rel = pt[2], relCorner = pt[3], x = pt[4], y = -pt[5], w = sz[1], h = sz[2], l = co[1], r = co[2], t = co[3], b = co[4] }
  end
  local function want(r, what, x, y, w, h, l, rt, t, b)
    check(r.corner == "TOPLEFT" and r.relCorner == "TOPLEFT", what .. " : accrochée au coin haut gauche du cadre")
    near(r.x, x, what .. " : x envoyé à SetPoint") near(r.y, y, what .. " : y envoyé à SetPoint")
    near(r.w, w, what .. " : largeur envoyée à SetSize") near(r.h, h, what .. " : hauteur envoyée à SetSize")
    near(r.l, l, what .. " : gauche (SetTexCoord 1)") near(r.r, rt, what .. " : droite (SetTexCoord 2)")
    near(r.t, t, what .. " : haut (SetTexCoord 3)") near(r.b, b, what .. " : bas (SetTexCoord 4)")
  end
  JM.Draw(f, "ony", 1, nil, 250, 250)
  t = JM.Tiles(f)
  want(rec(t[1]), "1b entière, tuile 1", 0, 0, 125, 125, 0, 1, 0, 1)
  want(rec(t[2]), "1b entière, tuile 2", 125, 0, 125, 125, 0, 1, 0, 1)
  JM.Draw(f, "ony", 1, { x = 250, y = 0, w = 500, h = 500 }, 250, 250)
  t = JM.Tiles(f)
  want(rec(t[1]), "1b à cheval, tuile 1", 0, 0, 125, 250, 0.5, 1, 0, 1)
  want(rec(t[2]), "1b à cheval, tuile 2", 125, 0, 125, 250, 0, 0.5, 0, 1)
  -- coupée par le haut : t > 0
  JM.Draw(f, "ony", 1, { x = 0, y = 250, w = 500, h = 500 }, 250, 250)
  t = JM.Tiles(f)
  want(rec(t[1]), "1b coupée en haut, tuile 1", 0, 0, 250, 125, 0, 1, 0.5, 1)
  check(not shown(t[2].tex), "1b coupée en haut : la tuile 2 est cachée")
  -- Feuille qui n'est pas carrée (512 × 256) entière dans un carré de 250 px : image de 250 × 125 centrée, une seule échelle
  local function wide() return { name = "Wide", w = 512, h = 256, tiles = { { file = 333, x = 0, y = 0, w = 256, h = 256 }, { file = 444, x = 256, y = 0, w = 256, h = 256 } } } end
  ony.sheets = { wide() }
  local w1 = CreateFrame("Frame")
  check(JM.Draw(w1, "ony", 1, nil, 250, 250), "1b feuille 512 × 256 : se dessine")
  t = JM.Tiles(w1)
  want(rec(t[1]), "1b feuille large, tuile 1", 0, 62.5, 125, 125, 0, 1, 0, 1)
  want(rec(t[2]), "1b feuille large, tuile 2", 125, 62.5, 125, 125, 0, 1, 0, 1)
  check(shown(JM.Back(w1)), "1b feuille large : fond uni derrière l'image (bandes)")
  px, py = JM.Point(w1, nil, 0, 0) check(px == 0 and py == 62.5, "1b feuille large, Point (0, 0) → coin haut gauche de l'image (0 ; 62,5)")
  px, py = JM.Point(w1, nil, 500, 500) check(px == 125 and py == 125, "1b feuille large, Point (500, 500) → centre (125 ; 125)")
  px, py = JM.Point(w1, nil, 1000, 1000) check(px == 250 and py == 187.5, "1b feuille large, Point (1000, 1000) → coin bas droit de l'image (250 ; 187,5)")
  -- Cadre qui n'est pas carré en pixels (feuille carrée, cadre 1000 × 500 millièmes = 512 × 256 px)
  ony.sheets = { sheet("Cavern") }
  local c1 = { x = 0, y = 0, w = 1000, h = 500 }
  local w2 = CreateFrame("Frame")
  check(JM.Draw(w2, "ony", 1, c1, 250, 250), "1b cadre 1000 × 500 : se dessine")
  t = JM.Tiles(w2)
  want(rec(t[1]), "1b cadre large, tuile 1", 0, 62.5, 125, 125, 0, 1, 0, 1)
  want(rec(t[2]), "1b cadre large, tuile 2", 125, 62.5, 125, 125, 0, 1, 0, 1)
  px, py = JM.Point(w2, c1, 0, 0) check(px == 0 and py == 62.5, "1b cadre large, Point (0, 0) → (0 ; 62,5)")
  px, py = JM.Point(w2, c1, 500, 250) check(px == 125 and py == 125, "1b cadre large, Point au centre du cadre → (125 ; 125)")
  px, py = JM.Point(w2, c1, 1000, 500) check(px == 250 and py == 187.5, "1b cadre large, Point (1000, 500) → (250 ; 187,5)")
  -- Cadre haut et étroit : bandes à gauche et à droite
  local c2 = { x = 0, y = 0, w = 500, h = 1000 }
  check(JM.Draw(w2, "ony", 1, c2, 250, 250), "1b cadre 500 × 1000 : se dessine")
  px, py = JM.Point(w2, c2, 250, 500) check(px == 125 and py == 125, "1b cadre haut, Point au centre → (125 ; 125)")
  px, py = JM.Point(w2, c2, 0, 0) check(px == 62.5 and py == 0, "1b cadre haut, Point (0, 0) → (62,5 ; 0)")
  local fb = CreateFrame("Frame")
  TEXTURE_FAIL = { [222] = true }
  JM.Draw(fb, "ony", 1, nil, 250, 250)
  check(not shown(JM.Back(fb)), "1b tuile illisible : pas de fond uni d'image non plus")
  TEXTURE_FAIL = nil

  -- 1c. Tuiles tournées d'un quart de tour (rot = 90) : coins UL, LL, UR, LR en SetTexCoord à huit arguments ; rot = 0 ou absent : quatre arguments
  local function mixed(rotB)
    return { name = "Mixed", w = 512, h = 512, tiles = {
      { file = 501, x = 0, y = 0, w = 256, h = 256, rot = 0 }, -- A : telle quelle
      { file = 502, x = 256, y = 0, w = 128, h = 256, rot = rotB }, -- B : tournée, rectangle 128 × 256 (image 256 × 128)
      { file = 503, x = 0, y = 256, w = 256, h = 256 }, -- C : sans rot (= 0)
    } }
  end
  local function coords(tile) return rawget(tile.tex, "rec_coord") or {} end
  local function eqList(got, exp, what)
    check(#got == #exp, what .. " : " .. #exp .. " arguments (obtenu " .. #got .. ")")
    for i, v in ipairs(exp) do near(got[i], v, what .. " : argument " .. i) end
  end
  ony.sheets = { mixed(90) }
  local m1 = CreateFrame("Frame")
  check(JM.Draw(m1, "ony", 1, nil, 250, 250), "1c feuille mêlée : se dessine")
  t = JM.Tiles(m1)
  local sc1 = 250 / 512
  eqList(coords(t[2]), { 0, 1, 1, 1, 0, 0, 1, 0 }, "1c tuile tournée entière : (0,1, 1,1, 0,0, 1,0)")
  eqList(coords(t[1]), { 0, 1, 0, 1 }, "1c tuile rot = 0 : quatre arguments inchangés")
  eqList(coords(t[3]), { 0, 1, 0, 1 }, "1c tuile sans rot : comme rot = 0")
  -- Le rectangle à l'écran est celui d'une tuile non tournée de mêmes x, y, w, h
  local m2 = CreateFrame("Frame")
  ony.sheets = { mixed(0) }
  JM.Draw(m2, "ony", 1, nil, 250, 250)
  local ra, rb = rec(JM.Tiles(m1)[2]), rec(JM.Tiles(m2)[2])
  check(ra.x == rb.x and ra.y == rb.y and ra.w == rb.w and ra.h == rb.h, "1c tuile tournée : même rectangle à l'écran qu'une tuile non tournée")
  near(ra.x, 256 * sc1, "1c tuile tournée : x") near(ra.w, 128 * sc1, "1c tuile tournée : largeur 128 pour une image de 256 × 128") near(ra.h, 256 * sc1, "1c tuile tournée : hauteur")
  eqList(coords(JM.Tiles(m2)[2]), { 0, 1, 0, 1 }, "1c même tuile en rot = 0 : quatre arguments")
  ony.sheets = { mixed(90) }
  -- coupée à gauche (l = 0,25) : le cadre commence à x = 288
  JM.Draw(m1, "ony", 1, { x = 562.5, y = 0, w = 437.5, h = 500 }, 250, 250)
  t = JM.Tiles(m1)
  eqList(coords(t[2]), { 0, 0.75, 1, 0.75, 0, 0, 1, 0 }, "1c tournée coupée à gauche")
  -- coupée en haut (t = 0,5)
  JM.Draw(m1, "ony", 1, { x = 500, y = 250, w = 500, h = 500 }, 250, 250)
  t = JM.Tiles(m1)
  eqList(coords(t[2]), { 0.5, 1, 1, 1, 0.5, 0, 1, 0 }, "1c tournée coupée en haut")
  -- coupée à droite et en bas : r = 0,5, b = 0,5 → UL (0, 1), LL (0,5, 1), UR (0, 0,5), LR (0,5, 0,5)
  JM.Draw(m1, "ony", 1, { x = 500, y = 0, w = 125, h = 250 }, 250, 250)
  t = JM.Tiles(m1)
  eqList(coords(t[2]), { 0, 1, 0.5, 1, 0, 0.5, 0.5, 0.5 }, "1c tournée coupée à droite et en bas")
  -- Rotation inconnue : la feuille n'est pas dessinable (plutôt qu'une image fausse)
  ony.sheets = { mixed(45) }
  check(JM.Draw(m1, "ony", 1, nil, 250, 250) == false, "1c rot = 45 : Draw rend faux")
  for _, tile in ipairs(JM.Tiles(m1)) do check(not shown(tile.tex), "1c rot = 45 : textures cachées") end
  -- Une texture masquée refuse aussi la forme à huit arguments
  local mt = CreateFrame("Frame"):CreateTexture()
  mt:SetMask("x")
  check(not pcall(mt.SetTexCoord, mt, 0, 1, 1, 1, 0, 0, 1, 0), "1c texture masquée : SetTexCoord à huit arguments refusé")
  check(not pcall(mt.SetTexCoord, mt, 0, 1, 0, 1), "1c texture masquée : SetTexCoord à quatre arguments refusé")
  ony.sheets = { sheet("Cavern") }

  -- Tuile qui ne se charge pas : faux, textures cachées
  TEXTURE_FAIL = { [222] = true }
  check(JM.Draw(f, "ony", 1, nil, 250, 250) == false, "tuile illisible : Draw rend faux")
  for _, tile in ipairs(JM.Tiles(f)) do check(not shown(tile.tex), "tuile illisible : aucune texture ne reste affichée") end
  TEXTURE_FAIL = nil
  check(JM.Draw(f, "ony", 1, nil, 250, 250) == true and shown(JM.Tiles(f)[2].tex), "tuile revenue : Draw rend vrai, textures revenues")
  -- Un SetTexture qui ne rend rien (versions du client sans valeur de retour) compte comme réussi : déjà le cas ci-dessus (111)
  -- Sans feuille, sans tuile, mauvais numéro : faux sans lever
  check(JM.Draw(f, "ony", 2, nil, 250, 250) == false, "feuille 2 absente : faux")
  check(JM.Draw(f, "ony", nil, nil, 250, 250) == false, "pas de feuille demandée : faux")
  check(JM.Draw(f, "nope", 1, nil, 250, 250) == false, "raid inconnu : faux")
  check(JM.Draw(f, nil, nil, nil, nil, nil) == false, "tout nil : faux, sans erreur")
  ony.sheets = {}
  check(JM.Draw(f, "ony", 1, nil, 250, 250) == false, "raid sans feuille : faux")
  for _, tile in ipairs(JM.Tiles(f)) do check(not shown(tile.tex), "raid sans feuille : textures cachées") end
  ony.sheets = { { name = "Vide", w = 512, h = 512, tiles = {} } }
  check(JM.Draw(f, "ony", 1, nil, 250, 250) == false, "feuille sans tuile : faux")
  ony.sheets = { { name = "Abîmée", w = 0, h = 0, tiles = { { file = 1, x = 0, y = 0, w = 0, h = 0 } } } }
  check(JM.Draw(f, "ony", 1, nil, 250, 250) == false, "feuille de taille nulle : faux, sans erreur")
  ony.sheets = { sheet("Cavern") }

  -- Pas de fuite : dix redessins ne créent aucune texture de plus
  local nTex, nFrames = 0, 0
  CreateFrame = function(...)
    local fr = keep.CreateFrame(...)
    nFrames = nFrames + 1
    local orig = fr.CreateTexture
    rawset(fr, "CreateTexture", function(self, ...) nTex = nTex + 1 return orig(self, ...) end)
    return fr
  end
  local g = CreateFrame("Frame")
  JM.Draw(g, "ony", 1, nil, 250, 250)
  local base = nTex
  for _ = 1, 10 do JM.Draw(g, "ony", 1, nil, 250, 250) JM.Draw(g, "ony", 1, { x = 0, y = 0, w = 500, h = 500 }, 250, 250) end
  eq(nTex, base, "dix redessins : aucune texture créée")
  eq(#JM.Tiles(g), 2, "dix redessins : toujours deux textures")

  ------------------------------------------------------------------------------------------------------------------
  -- 2. La carte du raid : onyxia, une feuille, un boss
  ------------------------------------------------------------------------------------------------------------------
  ForeverRosterDB.journal, ForeverRosterDB.lang = nil, nil
  ns.charDB().journalRun = nil
  J.Notify()
  local _, view = debug.getupvalue(JU.IsBuilt, 1)
  JU.Open("ony", "ony:onyxia", "plan")
  ony.sheets = {}
  JU.Open("ony", nil, "map")
  check(shown(TEXTS["Pas de carte pour ce raid"]) and JU.Model().map.empty, "raid sans feuille : « Pas de carte pour ce raid »")
  check(not shown(JM.Viewport()), "raid sans feuille : pas de carte")
  ony.sheets = { sheet("Cavern") }
  JU.Open("ony", nil, "map")
  check(not shown(TEXTS["Pas de carte pour ce raid"]), "raid avec feuille : plus de texte d'attente")
  check(shown(JM.Viewport()) and not shown(JM.Dot(1)), "boss sans place : la carte, sans ce boss")
  check(not shown(JM.Tab(1)), "une seule feuille : pas d'onglets")
  check(JM.Note() == nil or not shown(JM.Note()), "aucun boss placé : pas de « sans place »")
  places["ony:onyxia"] = { sheet = 1, x = 250, y = 500 }
  JU.Open("ony", nil, "map")
  local vg = JM.Geometry()
  check(shown(JM.Dot(1)) and JM.Dot(1).state == "next", "Onyxia placée : point 1, bleu (prochain)")
  check(JM.Dot(1).num:GetText() == "1", "le point porte le numéro du run")
  local d1 = JM.Dot(1)
  local DISC = "Interface\\AddOns\\ForeverRoster\\Media\\Disc"
  -- Un disque est l'image ronde Disc.tga teintée : jamais masqué, jamais recoloré en couleur unie (carré), sans SetTexCoord
  local function isDisc(t, r, g, b, msg)
    local v = rawget(t, "rec_vertex")
    check(rawget(t, "texture") == DISC and rawget(t, "masked") == nil and rawget(t, "rec_color") == nil and rawget(t, "rec_coord") == nil,
      msg .. " : image Disc, ni masque ni couleur unie ni SetTexCoord")
    check(v and math.abs(v[1] - r) < 0.001 and math.abs(v[2] - g) < 0.001 and math.abs(v[3] - b) < 0.001 and v[4] == 1, msg .. " : teinte attendue")
  end
  isDisc(d1.ring, 0.44, 0.72, 1, "point rond, anneau (prochain)")
  isDisc(d1.inner, 0.063, 0.094, 0.2, "point rond, disque intérieur")
  check(rawget(d1, "edges") == nil, "point rond : plus de contour carré")
  isDisc(JM.Swatch(1), 0.31, 0.83, 0.37, "pastille de la légende (tué)")
  isDisc(JM.Swatch(2), 0.44, 0.72, 1, "pastille de la légende (prochain)")
  -- Recolorer l'anneau garde l'image ronde (régression : K.solid remettait un carré uni)
  local probe = CreateFrame("Frame") JM.RoundDot(probe, 22)
  JM.RingColor(probe, { 0.2, 0.9, 0.3 })
  isDisc(probe.ring, 0.2, 0.9, 0.3, "RingColor sur un point rond")
  -- Client sans SetVertexColor ni SetTexture : pas d'erreur
  local fakeTex = { SetSize = function() end }
  local made = JM.Disc({ CreateTexture = function() return fakeTex end }, "ARTWORK", 1, 8, { 1, 0, 0 })
  check(made == fakeTex, "Disc sans SetVertexColor ni SetTexture : pas d'erreur")
  -- Le fichier de l'image : TGA 64 × 64, 32 bits, sans compression, coin transparent, centre opaque
  do
    local fh = assert(io.open("addon/ForeverRoster/Media/Disc.tga", "rb"))
    local data = fh:read("*a") fh:close()
    eq(#data, 18 + 64 * 64 * 4, "Disc.tga : 18 octets d'en-tête + 64 × 64 × 4")
    eqList({ data:byte(1, 18) }, { 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 64, 0, 64, 0, 32, 8 }, "Disc.tga : en-tête 64 × 64, 32 bits, type 2")
    local function alpha(x, y) return data:byte(18 + (y * 64 + x) * 4 + 4) end
    check(alpha(0, 0) == 0 and alpha(63, 63) == 0, "Disc.tga : les coins sont transparents")
    check(alpha(32, 32) == 255 and alpha(32, 0) > 200 and alpha(0, 32) > 200, "Disc.tga : centre opaque, le disque touche les bords")
  end
  near(vg.dots[1].x, vg.viewport.w * 0.25, "Onyxia à 250 millièmes de la largeur") near(vg.dots[1].y, vg.viewport.h * 0.5, "Onyxia à 500 millièmes de la hauteur")
  check(shown(JM.Tiles(JM.Viewport())[1].tex), "la carte pose ses tuiles dans la fenêtre de la carte")
  -- Clic sur le boss : sa page, au dernier volet utilisé (Plan)
  click(JM.Dot(1))
  check(JU.Model().bossKey == "ony:onyxia" and JU.Model().tab == "plan", "clic sur le boss 1 : la page d'Onyxia, volet Plan")
  JU.Open("ony", nil, "map")
  -- Couleurs : tué, prochain, neutre
  J.Kill("ony", "ony:onyxia", 1790000000 - 60)
  JU.Open("ony", nil, "map")
  eq(JM.Dot(1).state, "killed", "boss tué : point vert")
  isDisc(JM.Dot(1).ring, 0.31, 0.83, 0.37, "boss tué : anneau vert, après redessin")
  isDisc(JM.Dot(1).inner, 0.063, 0.094, 0.2, "boss tué : disque intérieur après redessin")
  ns.charDB().journalRun = nil
  J.Notify()

  ------------------------------------------------------------------------------------------------------------------
  -- 3. Deux feuilles (Barrow Deeps) : onglets, boss par feuille, « sans place »
  ------------------------------------------------------------------------------------------------------------------
  bd.sheets = { sheet("Cavern"), sheet("Depths") }
  places["bd:chillhowl"] = { sheet = 1, x = 100, y = 100 }
  places["bd:elder tangleclaw"] = { sheet = 1, x = 800, y = 600 }
  places["bd:khalith the dreadspinner"] = { sheet = 2, x = 500, y = 500 }
  places["bd:amethrax"] = { sheet = 3, x = 500, y = 500 } -- feuille qui n'existe pas : comme sans place
  JU.Open("bd", nil, "map")
  check(shown(JM.Tab(1)) and shown(JM.Tab(2)) and not shown(JM.Tab(3)), "deux feuilles : deux onglets")
  check(shown(JM.Dot(1)) and shown(JM.Dot(2)) and not shown(JM.Dot(3)), "feuille 1 : les boss 1 et 2 seulement")
  eq(JM.Note() and JM.Note():GetText(), "6 boss sans place", "légende : 6 boss sans place (9 boss, 3 placés sur une feuille qui existe)")
  check(JM.Dot(1).state == "next" and JM.Dot(2).state == "idle", "prochain en bleu, les autres neutres")
  click(JM.Tab(2))
  check(shown(JM.Dot(3)) and not shown(JM.Dot(1)) and not shown(JM.Dot(2)), "feuille 2 : le boss 3 seulement")
  eq(JM.Dot(3).num:GetText(), "3", "le numéro suit l'ordre du run (3e boss)")
  eq(JM.State().sheet, 2, "onglet 2 choisi")
  ForeverRosterDB.lang = "en"
  JU.Open("bd", nil, "map")
  eq(JM.Note():GetText(), "6 bosses not placed", "anglais : « 6 bosses not placed »")
  ForeverRosterDB.lang = nil
  places["bd:chillhowl"], places["bd:elder tangleclaw"], places["bd:khalith the dreadspinner"], places["bd:amethrax"] = nil, nil, nil, nil
  places["bd:chillhowl"] = { sheet = 1, x = 100, y = 100 }
  for _, k in ipairs({ "bd:elder tangleclaw", "bd:khalith the dreadspinner", "bd:well of sorrow", "bd:amethrax", "bd:del lynar songwood", "bd:ravus and darlissa", "bd:sonya darkhallow" }) do places[k] = { sheet = 1, x = 500, y = 500 } end
  JU.Open("bd", nil, "map")
  eq(JM.Note() and JM.Note():GetText(), "1 boss sans place", "un seul boss sans place : « 1 boss sans place »")
  places["bd:umbrinoth"] = { sheet = 1, x = 500, y = 500 }
  JU.Open("bd", nil, "map")
  check(JM.Note() == nil or not shown(JM.Note()), "tous les boss placés : aucune mention")
  JU.Open("ony", nil, "map")
  JU.Open("bd", nil, "map")
  check(JM.State().sheet == 1, "le raid a changé : retour à la première feuille")

  ------------------------------------------------------------------------------------------------------------------
  -- 4. Zoom, glisser, bords de la feuille, remise à zéro au changement de raid
  ------------------------------------------------------------------------------------------------------------------
  JU.Open("ony", nil, "map")
  local st = JM.State()
  check(st.zoom == 1 and st.view.x == 0 and st.view.y == 0 and st.view.w == 512 and st.view.h == 512, "départ : zoom 1×, toute la feuille")
  local vp = JM.Geometry().viewport
  JM.Zoom(1, vp.w * 0.75, vp.h * 0.5)
  st = JM.State()
  check(st.zoom > 1, "molette vers l'avant : on zoome")
  near(st.view.x + 0.75 * st.view.w, 384, "le point sous le curseur ne bouge pas (x)") near(st.view.y + 0.5 * st.view.h, 256, "le point sous le curseur ne bouge pas (y)")
  for _ = 1, 30 do JM.Zoom(1, 10, 10) end
  eq(JM.State().zoom, 4, "zoom plafonné à 4×") eq(JM.State().view.w, 128, "à 4× la fenêtre montre 128 px de la feuille")
  JM.Pan(-100000, -100000)
  st = JM.State()
  check(st.view.x + st.view.w == 512 and st.view.y + st.view.h == 512, "glisser trop loin : on s'arrête au bord bas droit de la feuille")
  JM.Pan(100000, 100000)
  st = JM.State()
  check(st.view.x == 0 and st.view.y == 0, "glisser trop loin : on s'arrête au bord haut gauche de la feuille")
  check(shown(JM.Tiles(JM.Viewport())[1].tex) and not shown(JM.Tiles(JM.Viewport())[2].tex), "zoomé en haut à gauche : la tuile 1 seule")
  -- Seules les textures affichées comptent : la fenêtre a déjà servi à la vraie feuille d'Onyxia (11 tuiles, section 8 quindecies ter),
  -- ses textures 3 à 11 restent créées, cachées, avec leur dernière place
  for _, tile in ipairs(JM.Tiles(JM.Viewport())) do
    if shown(tile.tex) then
      check(tile.x >= 0 and tile.y >= 0 and tile.x + tile.w <= JM.Geometry().viewport.w + 0.001, "zoomé : aucune tuile affichée ne sort de la fenêtre")
    end
  end
  for _ = 1, 40 do JM.Zoom(-1, 50, 50) end
  st = JM.State()
  check(st.zoom == 1 and st.view.x == 0 and st.view.w == 512, "molette vers l'arrière : retour à 1×, bords tenus")
  -- Les gestes du jeu : molette et glisser par les scripts de la fenêtre de la carte
  local vf = JM.Viewport()
  local cx, cy = 400, 300
  GetCursorPosition = function() return cx, cy end
  rawset(vf, "GetLeft", function() return 100 end) rawset(vf, "GetTop", function() return 500 end) rawset(vf, "GetEffectiveScale", function() return 1 end)
  rawget(vf, "scripts").OnMouseWheel(vf, 1)
  check(JM.State().zoom > 1, "OnMouseWheel : zoom")
  rawget(vf, "scripts").OnMouseWheel(vf, -1)
  eq(JM.State().zoom, 1, "OnMouseWheel arrière : 1×")
  JM.Zoom(2, 10, 10)
  local x0 = JM.State().view.x
  rawget(vf, "scripts").OnMouseDown(vf, "LeftButton")
  check(rawget(vf, "scripts").OnUpdate ~= nil, "glisser : suivi du curseur pendant le geste")
  cx = cx - 40
  rawget(vf, "scripts").OnUpdate(vf, 0.016)
  check(JM.State().view.x > x0, "glisser vers la gauche : la carte avance vers la droite de la feuille")
  rawget(vf, "scripts").OnMouseUp(vf, "LeftButton")
  check(rawget(vf, "scripts").OnUpdate == nil, "geste fini : plus de suivi du curseur")
  GetCursorPosition = keep.GetCursorPosition
  rawset(vf, "GetLeft", nil) rawset(vf, "GetTop", nil) rawset(vf, "GetEffectiveScale", nil)
  -- Carte zoomée et déplacée : ce que reçoivent les textures correspond à la fenêtre (calcul refait ici, indépendamment du module)
  JU.Open("bd", nil, "map") JU.Open("ony", nil, "map")
  JM.Zoom(4, 30, 40) JM.Pan(-17, -9)
  do
    local st2, g3 = JM.State(), JM.Geometry().viewport
    local view2 = st2.view
    check(st2.zoom > 2 and view2.x > 0 and view2.x + view2.w < 512, "carte zoomée et déplacée sans toucher un bord")
    local sc = math.min(g3.w / view2.w, g3.h / view2.h)
    local ox, oy = (g3.w - view2.w * sc) / 2, (g3.h - view2.h * sc) / 2
    for i, tile in ipairs(ony.sheets[1].tiles) do
      local x0, y0, x1, y1 = math.max(tile.x, view2.x), math.max(tile.y, view2.y), math.min(tile.x + tile.w, view2.x + view2.w), math.min(tile.y + tile.h, view2.y + view2.h)
      local e = JM.Tiles(JM.Viewport())[i]
      if x1 > x0 and y1 > y0 then
        check(e and shown(e.tex), "zoomée : tuile " .. i .. " visible")
        if e then want(rec(e), "zoomée, tuile " .. i, ox + (x0 - view2.x) * sc, oy + (y0 - view2.y) * sc, (x1 - x0) * sc, (y1 - y0) * sc,
          (x0 - tile.x) / tile.w, (x1 - tile.x) / tile.w, (y0 - tile.y) / tile.h, (y1 - tile.y) / tile.h) end
      else
        check(not e or not shown(e.tex), "zoomée : tuile " .. i .. " cachée")
      end
    end
  end
  -- Carte zoomée et déplacée sur une feuille aux tuiles tournées : valeurs recalculées ici par la formule (u = q, v = 1 − p)
  ony.sheets = { mixed(90) }
  JU.Open("bd", nil, "map") JU.Open("ony", nil, "map")
  JM.Zoom(5, 100, 60) JM.Pan(-12, -7)
  do
    local view2 = JM.State().view
    local sawTurned = false
    for i, tile in ipairs(ony.sheets[1].tiles) do
      local x0, y0, x1, y1 = math.max(tile.x, view2.x), math.max(tile.y, view2.y), math.min(tile.x + tile.w, view2.x + view2.w), math.min(tile.y + tile.h, view2.y + view2.h)
      local e = JM.Tiles(JM.Viewport())[i]
      if x1 > x0 and y1 > y0 and tile.rot == 90 then
        sawTurned = true
        local l, r, tt, b = (x0 - tile.x) / tile.w, (x1 - tile.x) / tile.w, (y0 - tile.y) / tile.h, (y1 - tile.y) / tile.h
        check(l > 0 or tt > 0 or r < 1 or b < 1, "zoomée, tuile tournée : coupée par la fenêtre")
        eqList(coords(e), { tt, 1 - l, b, 1 - l, tt, 1 - r, b, 1 - r }, "zoomée, tuile tournée " .. i)
      elseif x1 > x0 and y1 > y0 then
        eqList(coords(e), { (x0 - tile.x) / tile.w, (x1 - tile.x) / tile.w, (y0 - tile.y) / tile.h, (y1 - tile.y) / tile.h }, "zoomée, tuile non tournée " .. i)
      end
    end
    check(sawTurned, "zoomée : la tuile tournée est dans la fenêtre")
  end
  ony.sheets = { mixed(45) }
  JU.Open("bd", nil, "map") JU.Open("ony", nil, "map")
  check(JU.Model().map.empty and not shown(JM.Viewport()), "rot inconnu : la carte du raid dit qu'il n'y a pas de carte")
  ony.sheets = { sheet("Cavern") }
  JU.Open("bd", nil, "map") JU.Open("ony", nil, "map")
  -- Carte d'une feuille 512 × 256 : la fenêtre garde le format de la feuille
  ony.sheets = { wide() }
  JU.Open("bd", nil, "map") JU.Open("ony", nil, "map")
  do
    local g3 = JM.Geometry()
    near(g3.viewport.h / g3.viewport.w, 0.5, "feuille large : fenêtre de la carte en 2 pour 1")
    near(g3.dots[1].x, g3.viewport.w * 0.25, "feuille large : Onyxia à 250 millièmes de la largeur") near(g3.dots[1].y, g3.viewport.h * 0.5, "feuille large : Onyxia à 500 millièmes de la hauteur")
    local e = JM.Tiles(JM.Viewport())[1]
    want(rec(e), "feuille large, carte, tuile 1", 0, 0, g3.viewport.w / 2, g3.viewport.h, 0, 1, 0, 1)
  end
  ony.sheets = { sheet("Cavern") }
  JU.Open("bd", nil, "map") JU.Open("ony", nil, "map")

  -- La molette qui ne change pas le zoom passe au défilant du volet
  local fwd = {}
  rawset(view.sf, "GetScript", function(_, name) if name == "OnMouseWheel" then return function(_, d) fwd[#fwd + 1] = d end end end)
  vf = JM.Viewport()
  rawget(vf, "scripts").OnMouseWheel(vf, -1)
  check(#fwd == 1 and fwd[1] == -1, "molette arrière à 1× : transmise au défilant")
  rawget(vf, "scripts").OnMouseWheel(vf, 1)
  check(#fwd == 1 and JM.State().zoom > 1, "molette avant à 1× : zoom, rien transmis")
  rawget(vf, "scripts").OnMouseWheel(vf, -1)
  eq(#fwd, 1, "molette arrière à 2× : zoom arrière, rien transmis")
  for _ = 1, 10 do rawget(vf, "scripts").OnMouseWheel(vf, 1) end
  eq(JM.State().zoom, 4, "molette avant : 4×")
  local nfwd = #fwd
  rawget(vf, "scripts").OnMouseWheel(vf, 1)
  check(#fwd == nfwd + 1 and fwd[#fwd] == 1, "molette avant à 4× : transmise au défilant")
  rawset(view.sf, "GetScript", nil)
  rawget(vf, "scripts").OnMouseWheel(vf, 1) -- défilant sans gestionnaire : rien ne casse
  JM.Zoom(-20, 10, 10)

  -- Remise à zéro au changement de raid
  JM.Zoom(3, 10, 10)
  check(JM.State().zoom > 1, "zoom avant le changement de raid")
  JU.Open("bd", nil, "map")
  JU.Open("ony", nil, "map")
  check(JM.State().zoom == 1 and JM.State().view.x == 0, "changement de raid : zoom et déplacement remis à zéro")

  ------------------------------------------------------------------------------------------------------------------
  -- 5. Pas de fuite : dix redessins de la carte ne créent ni cadre ni texture
  ------------------------------------------------------------------------------------------------------------------
  JU.Open("ony", nil, "map")
  local f0, t0 = nFrames, nTex
  for _ = 1, 10 do J.Notify() JU.Open("ony", nil, "map") end
  eq(nFrames, f0, "dix redessins de la carte : aucun cadre créé") eq(nTex, t0, "dix redessins de la carte : aucune texture créée")
  CreateFrame = keep.CreateFrame

  ------------------------------------------------------------------------------------------------------------------
  -- 6. Tailles : 760 × 560 (défilant de 392 px) et 640 × 480 (272 px)
  ------------------------------------------------------------------------------------------------------------------
  for _, win in ipairs({ 640, 760 }) do
    local sw = win - 176 - JU.LIST_W - 16
    rawset(view.sf, "GetWidth", function() return sw end)
    for _, lang in ipairs({ "fr", "en" }) do
      ForeverRosterDB.lang = lang
      JU.Open("ony", nil, "map")
      local g2 = JM.Geometry()
      local avail = sw - 4
      check(g2.box.w == avail, win .. " : la carte prend toute la largeur du volet")
      check(g2.viewport.x >= 0 and g2.viewport.x + g2.viewport.w <= avail + 0.001, win .. " : la fenêtre de la carte tient dans le volet")
      check(g2.viewport.w <= avail - 2 * JM.PAD + 0.001 and g2.viewport.h <= JM.MAX_H, win .. " : fenêtre de la carte à la largeur du volet")
      near(g2.viewport.h / g2.viewport.w, 1, win .. " : feuille carrée, fenêtre carrée")
      local d = g2.dots[1]
      check(d and d.x >= 0 and d.x <= g2.viewport.w and d.y >= 0 and d.y <= g2.viewport.h, win .. " : le boss est dans la fenêtre")
      check(g2.legend.y >= g2.viewport.y + g2.viewport.h and g2.legend.y + g2.legend.h <= g2.box.h, win .. " : la légende sous la carte, dans le cadre")
      check(g2.hint.y + g2.hint.h <= g2.viewport.y, win .. " : la consigne au-dessus de la carte")
      check(g2.box.h > 0 and g2.box.y == 0, win .. " : cadre de la carte posé en haut du volet")
    end
  end
  -- La carte et sa légende tiennent dans le volet sans défiler (une feuille) : hauteur du défilant = fenêtre − 162
  for _, win in ipairs({ 480, 560 }) do
    local sh2 = win - 162
    rawset(view.sf, "GetWidth", function() return win == 480 and 272 or 392 end)
    rawset(view.sf, "GetHeight", function() return sh2 end)
    for _, case in ipairs({ "sans mention", "avec mention" }) do
      bd.sheets = { sheet("Cavern") }
      if case == "avec mention" then
        for k in pairs(places) do if k:find("^bd:") then places[k] = nil end end
        places["bd:chillhowl"] = { sheet = 1, x = 100, y = 100 }
        JU.Open("bd", nil, "map")
      else
        JU.Open("ony", nil, "map")
      end
      local g4 = JM.Geometry()
      check(g4.box.h + 4 <= sh2, win .. " (" .. case .. ") : carte et légende tiennent dans le défilant (" .. g4.box.h .. " + 4 ≤ " .. sh2 .. ")")
      near(g4.viewport.h / g4.viewport.w, 1, win .. " (" .. case .. ") : format de la feuille gardé")
      check(g4.viewport.h > 100, win .. " (" .. case .. ") : la carte reste lisible")
    end
  end
  rawset(view.sf, "GetHeight", nil)
  bd.sheets = { sheet("Cavern"), sheet("Depths") }
  ForeverRosterDB.lang = nil
  rawset(view.sf, "GetWidth", nil)

  ------------------------------------------------------------------------------------------------------------------
  -- 7. Le fond du plan : feuille et cadre de la place du boss
  ------------------------------------------------------------------------------------------------------------------
  local RID, GID = "7d1e43ea-54e8-4b49-888f-5e19b5754f66", "8a1e2d3c-b4a5-4697-8a7b-6c5d4e3f2a1d"
  local clock = 1798800000
  time, GetServerTime = function() return clock end, function() return clock end
  IsInRaid = function() return true end
  GetNumGroupMembers = function() return 1 end
  GetRaidRosterInfo = function(i) if i == 1 then return "Tournicoti", 2, 1, 60, nil, "DRUID" end end
  UnitIsGroupLeader = function() return true end
  RA.test = nil
  RA.Current = function() return { entry = { raid = { id = RID, time = clock + 600, name = "Onyxia's Lair" } }, bosses = {} } end
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  assert(J.Load(table.concat({ "FRJ;1;" .. GID .. ";1798000001;Les Veilleurs", "P;" .. RID .. ";1;ony:onyxia;" .. (clock - 3600),
    "Q;" .. RID .. ";1;1;t;500;120;Tank;Gorrak", "END;2" }, "\n"), "collage") == 1, "bloc FRJ chargé")
  local function plan() JU.Open("ony", "ony:onyxia", "plan") return JU.Model().plan end
  local side = JP.Geometry().square and JP.Geometry().square.w
  places["ony:onyxia"] = nil
  plan()
  side = JP.Geometry().square.w
  check(shown(JP.Flat()) and #JM.Tiles(JP.Square()) == 0, "boss sans place : le plan garde son fond uni")
  near(JP.Geometry().boss.x, side / 2, "boss sans place : au centre (x)") near(JP.Geometry().boss.y, side / 2, "boss sans place : au centre (y)")
  places["ony:onyxia"] = { sheet = 1, x = 250, y = 125, frame = { x = 0, y = 0, w = 500, h = 500 } }
  plan()
  side = JP.Geometry().square.w
  t = JM.Tiles(JP.Square())
  check(shown(t[1].tex) and (t[2] == nil or not shown(t[2].tex)) and t[1].w == side and t[1].h == side, "place avec cadre : le quart haut gauche de la feuille remplit le plan")
  check(not shown(JP.Flat()), "place avec cadre : le fond uni se cache")
  near(JP.Geometry().boss.x, side / 2, "place avec cadre : le boss à sa place dans le cadre (x)") near(JP.Geometry().boss.y, side / 4, "place avec cadre : le boss à sa place dans le cadre (y)")
  -- Fond du plan avec une tuile tournée : SetTexCoord à huit arguments
  local WHOLE = { x = 0, y = 0, w = 1000, h = 1000 } -- cadre de toute la feuille
  ony.sheets = { mixed(90) }
  places["ony:onyxia"] = { sheet = 1, x = 500, y = 500, frame = WHOLE }
  plan()
  eqList(coords(JM.Tiles(JP.Square())[2]), { 0, 1, 1, 1, 0, 0, 1, 0 }, "plan : tuile tournée, huit arguments")
  ony.sheets = { sheet("Cavern") }
  check(rawget(JP.Boss(), "edges") == nil, "plan : le point du boss est rond (même disque que la carte)")
  isDisc(JP.Boss().ring, 0.44, 0.72, 1, "plan : anneau bleu du badge du boss")
  isDisc(JP.Boss().inner, 0.063, 0.094, 0.2, "plan : disque intérieur du badge du boss")
  -- Feuille large dans le plan carré : image centrée en bande, le boss reste sur l'image ; les marqueurs restent en millièmes du carré
  ony.sheets = { wide() }
  places["ony:onyxia"] = { sheet = 1, x = 500, y = 500, frame = WHOLE }
  plan()
  side = JP.Geometry().square.w
  t = JM.Tiles(JP.Square())
  want(rec(t[1]), "plan, feuille large, tuile 1", 0, side / 4, side / 2, side / 2, 0, 1, 0, 1)
  near(JP.Geometry().boss.x, side / 2, "plan, feuille large : boss au centre de l'image (x)") near(JP.Geometry().boss.y, side / 2, "plan, feuille large : boss au centre de l'image (y)")
  places["ony:onyxia"] = { sheet = 1, x = 0, y = 0, frame = WHOLE }
  plan()
  near(JP.Geometry().boss.x, 11, "plan, feuille large : boss en haut à gauche de l'image, tenu à 11 px du bord (x)")
  near(JP.Geometry().boss.y, side / 4 + 0, "plan, feuille large : boss en haut à gauche de l'image (y, sous la bande)")
  ony.sheets = { sheet("Cavern") }
  places["ony:onyxia"] = { sheet = 1, x = 250, y = 125 }
  plan()
  t = JM.Tiles(JP.Square())
  -- Place sans cadre : fond uni et boss au centre, comme sans place (le site montre le même carré uni)
  local anyTile = false
  for _, e in ipairs(t) do if shown(e.tex) then anyTile = true end end
  check(not anyTile and shown(JP.Flat()), "place sans cadre : aucune tuile, le plan garde son fond uni")
  near(JP.Geometry().boss.x, side / 2, "place sans cadre : le boss au centre (x)") near(JP.Geometry().boss.y, side / 2, "place sans cadre : le boss au centre (y)")
  places["ony:onyxia"] = { sheet = 1, x = 250, y = 125, frame = WHOLE }
  plan()
  t = JM.Tiles(JP.Square())
  check(shown(t[1].tex) and shown(t[2].tex) and t[1].w == side / 2, "cadre de toute la feuille : toute la feuille")
  near(JP.Geometry().boss.x, side / 4, "cadre de toute la feuille : le boss à sa place (x)") near(JP.Geometry().boss.y, side / 8, "cadre de toute la feuille : le boss à sa place (y)")
  TEXTURE_FAIL = { [111] = true }
  plan()
  check(shown(JP.Flat()), "tuile illisible : le plan garde son fond uni")
  near(JP.Geometry().boss.x, side / 2, "tuile illisible : boss au centre")
  TEXTURE_FAIL = nil
  ony.sheets = {}
  plan()
  check(shown(JP.Flat()), "raid sans feuille : fond uni")
  ony.sheets = { sheet("Cavern") }
  -- dix redessins du plan : aucune texture de plus
  CreateFrame = keep.CreateFrame
  local n1 = #JM.Tiles(JP.Square())
  for _ = 1, 10 do plan() end
  eq(#JM.Tiles(JP.Square()), n1, "dix redessins du plan : toujours le même nombre de textures")
  -- La molette ne zoome pas le fond du plan
  check(rawget(JP.Square(), "scripts").OnMouseWheel == nil, "fond du plan : pas de zoom")

  ------------------------------------------------------------------------------------------------------------------
  -- Remise en état
  ------------------------------------------------------------------------------------------------------------------
  CreateFrame, J.Data = keep.CreateFrame, keep.Data
  time, GetServerTime, IsInRaid, GetNumGroupMembers, GetRaidRosterInfo, UnitIsGroupLeader = keep.time, keep.GetServerTime, keep.IsInRaid, keep.GetNumGroupMembers, keep.GetRaidRosterInfo, keep.UnitIsGroupLeader
  RA.Current, RA.test = keep.Current, keep.test
  for _, raid in ipairs(J.Raids()) do raid.sheets = keep.sheets[raid.key] end
  ForeverRosterDB.journal, ForeverRosterDB.lang, ForeverRosterDB.journalLast, ForeverRosterDB.planEdits = keep.journal, keep.lang, keep.last, nil
  ns.charDB().journalRun = keep.run
  P.ResetSession()
  if ns.UI.IsOpen() then ns.UI.Toggle() end
  check(errors() == before, "aucune erreur Lua (Journal, carte)")
  assert(#failed == 0, "section 8 quindecies sexies (Journal, carte) :\n  " .. table.concat(failed, "\n  "))
end
journalMap()

-- 8 quindecies septies. Journal de raid, relecture finale (19/12/2026) : volet Plan qui se redessinait à chaque image (F1), page du
-- boss qui suit la rencontre, le kill et la cible (F2), limites du site en caractères (F3), bloc de tactique vidé (F4), copie de
-- travail périmée (F5), ouverture automatique une fois par raid et par session (F6), rencontre manquée en relâchant son esprit (F7),
-- expéditeur d'une réponse de rattrapage (F8), classe illisible (F9).
local function journalReview()
  local J, U, JU, RA, P = ns.Journal, ns.UI, ns.JournalUI, ns.Raid, ns.Plans
  local JP = ns.JournalPlan
  local keep = { IsInRaid = IsInRaid, GetNumGroupMembers = GetNumGroupMembers, GetRaidRosterInfo = GetRaidRosterInfo, C_ChatInfo = C_ChatInfo,
    GetServerTime = GetServerTime, time = time, InCombatLockdown = InCombatLockdown, UnitIsGroupLeader = UnitIsGroupLeader,
    UnitIsGroupAssistant = UnitIsGroupAssistant, SendChatMessage = SendChatMessage, Current = RA.Current, GetInstanceInfo = GetInstanceInfo,
    UnitName = UnitName, UnitExists = UnitExists, UnitIsDead = UnitIsDead, UnitAffectingCombat = UnitAffectingCombat,
    journal = ForeverRosterDB.journal, lang = ForeverRosterDB.lang, last = ForeverRosterDB.journalLast, test = RA.test, run = ns.charDB().journalRun,
    auto = ForeverRosterDB.journalAutoOpen, tab = ForeverRosterDB.tab }
  local failed, before = {}, errors()
  local function check(ok, what) if not ok then failed[#failed + 1] = what end end
  local function eq(a, b, what) check(a == b, what .. " (obtenu " .. tostring(a) .. ", attendu " .. tostring(b) .. ")") end
  local function click(f) rawget(f, "scripts").OnClick(f) end
  local clock = 1799000000
  time, GetServerTime = function() return clock end, function() return clock end
  InCombatLockdown = function() return false end
  IsInRaid = function() return true end
  local roster = { { "Tournicoti", 2, 1, "DRUID" }, { "Gorrak", 0, 1, "WARRIOR" }, { "Lysia", 1, 2, "PRIEST" }, { "Vex", 0, 3, "ROGUE" } }
  GetNumGroupMembers = function() return #roster end
  GetRaidRosterInfo = function(i) local r = roster[i] if r then return r[1], r[2], r[3], 60, nil, r[4] end end
  UnitIsGroupLeader = function() return roster[1][2] == 2 end
  UnitIsGroupAssistant = function() return roster[1][2] == 1 end
  C_ChatInfo = { RegisterAddonMessagePrefix = function() return true end, SendAddonMessage = function() return 0 end }
  local said = {}
  SendChatMessage = function(text) said[#said + 1] = text end
  for i = #RA.queue, 1, -1 do RA.queue[i] = nil end
  local RID, GID, at = "5c2e43ea-54e8-4b49-888f-5e19b5754f66", "6b1e2d3c-b4a5-4697-8a7b-6c5d4e3f2a1d", 1798500000
  local function site(extra, left)
    at = at + 1
    local lines = { "FRJ;1;" .. GID .. ";" .. at .. ";Les Veilleurs",
      "P;" .. RID .. ";1;ony:onyxia;" .. (clock - 3600),
      "Q;" .. RID .. ";1;1;t;500;120;Tank;Gorrak",
      "Q;" .. RID .. ";1;2;m;250;400;" .. (left or "Mêlée gauche") .. ";Tournicoti,Greta",
      "Q;" .. RID .. ";1;3;h;480;300;Soins;Lysia,Thalion",
      "Q;" .. RID .. ";1;4;r;700;400;Distance;Vex,Pikou" }
    for _, l in ipairs(extra or {}) do lines[#lines + 1] = l end
    local count = #lines - 1
    lines[#lines + 1] = "M;Tournicoti"
    lines[#lines + 1] = "END;" .. count
    assert(J.Load(table.concat(lines, "\n"), "collage") == 1, "bloc FRJ chargé")
  end
  RA.test = nil
  RA.Current = function() return { entry = { raid = { id = RID, time = clock + 600, name = "Onyxia's Lair" } }, bosses = {} } end
  ForeverRosterDB.journal, ForeverRosterDB.lang, ForeverRosterDB.planEdits = nil, nil, nil
  ns.charDB().journalRun = nil
  P.ResetSession()
  site()
  local _, view = debug.getupvalue(JU.IsBuilt, 1)
  local function plan() JU.Open("ony", "ony:onyxia", "plan") return JU.Model().plan end

  ------------------------------------------------------------------------------------------------------------------
  -- F1. Volet Plan du chef : le défilant ne change de taille qu'une fois, le dessin se stabilise
  ------------------------------------------------------------------------------------------------------------------
  JU.Open("ony", "ony:onyxia", "loot")
  view = view or select(2, debug.getupvalue(JU.IsBuilt, 1))
  SIM_LAYOUT = true
  for _ = 1, 3 do simNextFrame(view.sf) end
  local d0 = JU.Draws()
  plan()
  local d1 = JU.Draws()
  for _ = 1, 20 do simNextFrame(view.sf) end
  check(JU.Draws() - d1 <= 2, "F1 : volet Plan du chef, 20 images après l'ouverture : au plus 2 dessins de plus (obtenu " .. (JU.Draws() - d1) .. ", ouverture : " .. (d1 - d0) .. ")")
  check(not simNextFrame(view.sf), "F1 : après 20 images, la taille du défilant ne change plus")
  local br = (rawget(view.sf, "anchors") or {}).BOTTOMRIGHT
  check(br and br[3] == JP.Geometry().reserved and JP.Geometry().reserved > 0 and view.foot:IsShown(), "F1 : volet Plan du chef, défilant raccourci de la hauteur du pied")
  for _, tab in ipairs({ "loot", "tactic", "map" }) do
    JU.Open("ony", tab ~= "map" and "ony:onyxia" or nil, tab)
    for _ = 1, 5 do simNextFrame(view.sf) end
    br = (rawget(view.sf, "anchors") or {}).BOTTOMRIGHT
    check(br and br[3] == 0 and view.reserved == 0 and not view.foot:IsShown(), "F1 : volet " .. tab .. ", défilant à pleine hauteur, sans pied")
  end
  plan()
  for _ = 1, 5 do simNextFrame(view.sf) end
  local d2 = JU.Draws()
  click(JP.Button("move"))
  for _ = 1, 10 do simNextFrame(view.sf) end
  eq(JU.Draws() - d2, 1, "F1 : un clic dans le volet Plan, puis 10 images : un seul dessin")
  click(JP.Button("move"))
  SIM_LAYOUT = nil

  ------------------------------------------------------------------------------------------------------------------
  -- F3. Nom de position de 24 caractères accentués (accepté par le site) : entier à l'écran, dans une retouche reçue et à l'annonce
  ------------------------------------------------------------------------------------------------------------------
  local R8 = RID:sub(1, 8)
  local NAME24 = "Mêlée côté entrée gauche"
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  site(nil, NAME24)
  roster[1][2] = 2
  local pm = plan()
  eq(pm.positions[2] and pm.positions[2].name, NAME24, "F3 : nom de position du site, 24 caractères accentués, entier")
  clock = clock + 100
  local forged = ns.RaidDocs.copy(P.Doc(1))
  forged.positions[2].names = { "Tournicoti", "Greta", "Vex" }
  forged.positions[4].names = { "Pikou" }
  for _, msg in ipairs(P.Pack(R8, clock, { [1] = forged })) do fire("CHAT_MSG_ADDON", "FRoster", msg, "RAID", "Lysia-Forever EU") end
  pm = plan()
  check(pm.positions[2] and #pm.positions[2].players == 3 and pm.positions[2].name == NAME24 and JP.Row(2) and JP.Row(2).name:GetText() == NAME24,
    "F3 : retouche reçue (Vex en position 2) : le nom de la position reste entier à l'écran")
  eq((P.AnnounceText(1) or {})[2], "{rt2} " .. NAME24 .. " : Tournicoti, Greta, Vex", "F3 : « Annoncer » : le nom entier part au chat")
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  site()

  ------------------------------------------------------------------------------------------------------------------
  -- F2. Barrow Deeps (plusieurs boss) : la page suit la rencontre, le kill et la cible ; un choix à la main est respecté
  ------------------------------------------------------------------------------------------------------------------
  local function outside() GetInstanceInfo = function() return "Orgrimmar", "none", 1, "", 0, 0, false, 1 end end
  local function inBD() GetInstanceInfo = function() return "Barrow Deeps", "raid", 1, "", 20, 0, false, 9001 end end
  local target = nil
  UnitExists = function(u) return u == "target" and target ~= nil end
  UnitName = function(u) if u == "target" then return target end return keep.UnitName(u) end
  local dead = false
  UnitIsDead = function(u) return u == "target" and dead end
  local function aim(name) target = name fire("PLAYER_TARGET_CHANGED") end
  local function page() return JU.Model().bossKey end
  local function title() return view.title:GetText() end
  ns.charDB().journalRun = nil
  ForeverRosterDB.journalAutoOpen = false
  outside() fire("PLAYER_ENTERING_WORLD")
  inBD() fire("PLAYER_ENTERING_WORLD")
  U.Show("journal")
  eq(page(), "bd:chillhowl", "F2 : entrée dans Barrow Deeps : page du premier boss")
  -- (b) kill de Chillhowl : page du boss suivant
  fire("ENCOUNTER_START", 0, "Chillhowl", 14, 20)
  fire("ENCOUNTER_END", 0, "Chillhowl", 14, 20, 1)
  eq(page(), "bd:elder tangleclaw", "F2 (b) : Chillhowl tué : la page passe à Elder Tangleclaw")
  eq(title(), "Elder Tangleclaw", "F2 (b) : la page dessinée est celle d'Elder Tangleclaw")
  -- (a) un boss choisi à la main, puis la rencontre d'Elder Tangleclaw : sa page, sans dessin pendant la rencontre
  click(JU.BossRow(6)) -- Amethrax
  eq(page(), "bd:amethrax", "F2 : clic sur Amethrax : sa page")
  local dA = JU.Draws()
  fire("ENCOUNTER_START", 0, "Elder Tangleclaw", 14, 20)
  eq(JU.Draws(), dA, "F2 (a) : début de rencontre : rien n'est dessiné")
  eq(page(), "bd:elder tangleclaw", "F2 (a) : la rencontre qui commence choisit son boss (même après un choix à la main)")
  fire("ENCOUNTER_END", 0, "Elder Tangleclaw", 14, 20, 0)
  eq(JU.Draws(), dA + 1, "F2 (a) : fin de rencontre ratée : un dessin")
  eq(title(), "Elder Tangleclaw", "F2 (a) : la page dessinée à la fin est celle de la rencontre")
  -- (b) un choix à la main pendant la rencontre l'emporte sur le kill
  fire("ENCOUNTER_START", 0, "Elder Tangleclaw", 14, 20)
  click(JU.BossRow(9)) -- Sonya Darkhallow, à la main pendant la rencontre
  fire("ENCOUNTER_END", 0, "Elder Tangleclaw", 14, 20, 1)
  check(J.Killed("bd", "bd:elder tangleclaw") ~= nil, "F2 : Elder Tangleclaw noté tué")
  eq(page(), "bd:sonya darkhallow", "F2 (b) : choix à la main depuis la dernière sélection automatique : le kill ne change pas la page")
  -- (c) hors combat, cibler un boss du raid choisit sa page
  aim("Amethrax")
  eq(page(), "bd:amethrax", "F2 (c) : cibler Amethrax hors combat : sa page")
  eq(title(), "Amethrax", "F2 (c) : la page dessinée est celle d'Amethrax")
  aim(nil)
  aim("Gorrak")
  eq(page(), "bd:amethrax", "F2 (c) : cibler un joueur ne change rien")
  -- (c) un clic l'emporte sur la cible jusqu'au prochain début de rencontre ou kill
  click(JU.BossRow(4)) -- Khalith
  aim("Well of Sorrow")
  eq(page(), "bd:khalith the dreadspinner", "F2 (c) : après un clic, la cible ne change plus la page")
  fire("ENCOUNTER_START", 0, "Khalith the Dreadspinner", 14, 20)
  fire("ENCOUNTER_END", 0, "Khalith the Dreadspinner", 14, 20, 1)
  eq(page(), "bd:well of sorrow", "F2 (b) : Khalith tué : boss suivant (Well of Sorrow)")
  -- en combat, ou sur un boss mort : rien
  UnitAffectingCombat = function() return true end
  aim("Amethrax")
  eq(page(), "bd:well of sorrow", "F2 (c) : en combat, cibler un boss ne change rien")
  UnitAffectingCombat = keep.UnitAffectingCombat
  dead = true
  aim("Khalith the Dreadspinner")
  eq(page(), "bd:well of sorrow", "F2 (c) : cibler un boss mort (le corps) ne change rien")
  dead = false
  aim("Amethrax")
  eq(page(), "bd:amethrax", "F2 (c) : hors combat, de nouveau : la page suit la cible")
  -- Hors du raid : cibler un nom de boss ne change rien
  outside() fire("PLAYER_ENTERING_WORLD")
  JU.Open("ony", "ony:onyxia", "loot")
  aim("Amethrax")
  eq(page(), "ony:onyxia", "F2 (c) : hors du raid, la cible ne change rien")
  aim(nil)
  ns.charDB().journalRun = nil

  ------------------------------------------------------------------------------------------------------------------
  -- F5. Un déplacement qui ne change rien (sur place, ou aller-retour) ne laisse pas de copie de travail : une retouche reçue
  -- ensuite se voit dans le volet du chef
  ------------------------------------------------------------------------------------------------------------------
  local function holds(pm, marker, who)
    for _, p in ipairs(pm.positions) do
      if p.marker == marker then for _, pl in ipairs(p.players) do if pl.name == who then return true end end end
    end
    return false
  end
  local function receive(move, to)
    clock = clock + 100
    local doc = ns.RaidDocs.copy(P.Doc(1))
    for _, pos in ipairs(doc.positions) do
      for i = #pos.names, 1, -1 do if pos.names[i] == move then table.remove(pos.names, i) end end
      if pos.marker == to then pos.names[#pos.names + 1] = move end
    end
    for _, msg in ipairs(P.Pack(R8, clock, { [1] = doc })) do fire("CHAT_MSG_ADDON", "FRoster", msg, "RAID", "Lysia-Forever EU") end
  end
  for _, how in ipairs({ "sur place", "aller-retour" }) do
    ForeverRosterDB.planEdits = nil
    P.ResetSession()
    site()
    roster[1][2] = 2
    plan()
    click(JP.Button("move"))
    if how == "sur place" then
      click(JP.Player("Vex")) click(JP.Row(4)) -- Vex est déjà en position 4
    else
      click(JP.Player("Vex")) click(JP.Row(3))
      eq(P.Pending(), 1, "F5 (" .. how .. ") : Vex déplacé, un changement")
      click(JP.Player("Vex")) click(JP.Row(4)) -- remis à sa place
    end
    click(JP.Button("move"))
    eq(P.Pending(), 0, "F5 (" .. how .. ") : aucun changement")
    check(P.Working(1) == nil, "F5 (" .. how .. ") : pas de copie de travail gardée")
    receive("Pikou", 1)
    pm = plan()
    check(holds(pm, 1, "Pikou") and not holds(pm, 4, "Pikou"), "F5 (" .. how .. ") : la retouche reçue ensuite (Pikou en position 1) se voit dans le volet du chef")
  end
  -- Croix sur un joueur absent : pas de copie non plus
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  check(not P.Remove(1, "Personne") and P.Working(1) == nil, "F5 : retirer un joueur absent ne crée pas de copie de travail")
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  site()

  ------------------------------------------------------------------------------------------------------------------
  -- F4. Bloc de tactique vidé par la guilde (ligne « E;<boss>;tank;<version>; ») : il remplace la base et n'affiche rien
  ------------------------------------------------------------------------------------------------------------------
  local baseTank = J.Tactic("ony", "ony:onyxia").blocks.tank
  check(baseTank and #baseTank.lines > 0 and not baseTank.edited, "F4 : sans retouche, le bloc Tanks d'Onyxia est celui de la base")
  site({ "E;ony:onyxia;tank;" .. (clock - 50) .. ";" })
  local t = J.Tactic("ony", "ony:onyxia")
  local tank = t and t.blocks.tank
  check(tank and tank.edited == true and #tank.lines == 0, "F4 : bloc Tanks vidé : retouche vide, edited vrai (pas la base)")
  eq(t and t.editedAt, clock - 50, "F4 : la retouche vide compte pour « retouchée par ta guilde »")
  JU.Open("ony", "ony:onyxia", "tactic")
  local shownTank = false
  for _, blk in ipairs(JU.Model().tactic.blocks) do if blk.key == "tank" then shownTank = true end end
  check(not shownTank, "F4 : volet Tactique : le bloc Tanks vidé n'affiche rien (ni la base)")
  for _, line in ipairs(J.Summary("ony", "ony:onyxia")) do
    check(not line:find(baseTank.lines[1], 1, true), "F4 : le résumé annoncé ne reprend pas la base du bloc vidé")
  end
  site()

  ------------------------------------------------------------------------------------------------------------------
  -- F6. Ouverture automatique : une fois par raid et par session de jeu (pas à chaque retour du cimetière)
  ------------------------------------------------------------------------------------------------------------------
  local function closeAll() if U.IsOpen() then U.Toggle() end end
  local function inOny() GetInstanceInfo = function() return "Onyxia's Lair", "raid", 1, "", 40, 0, false, 249 end end
  ForeverRosterDB.journalAutoOpen = true
  closeAll()
  inBD() fire("PLAYER_ENTERING_WORLD", true) -- connexion dans le raid : session neuve
  check(U.IsOpen() and ForeverRosterDB.tab == "journal", "F6 : connexion dans Barrow Deeps : le Journal s'ouvre")
  closeAll()
  outside() fire("PLAYER_ENTERING_WORLD") -- relâché, au cimetière
  inBD() fire("PLAYER_ENTERING_WORLD") -- de retour dans le raid
  check(not U.IsOpen(), "F6 : entrer, fermer, sortir, rentrer : la fenêtre reste fermée")
  U.Show("accueil")
  outside() fire("PLAYER_ENTERING_WORLD") inBD() fire("PLAYER_ENTERING_WORLD")
  eq(ForeverRosterDB.tab, "accueil", "F6 : fenêtre ouverte sur un autre onglet : l'onglet n'est pas changé au retour dans le raid")
  closeAll()
  inOny() fire("PLAYER_ENTERING_WORLD")
  check(U.IsOpen() and ForeverRosterDB.tab == "journal", "F6 : un autre des trois raids : il s'ouvre une fois")
  closeAll()
  outside() fire("PLAYER_ENTERING_WORLD") inOny() fire("PLAYER_ENTERING_WORLD")
  check(not U.IsOpen(), "F6 : Onyxia, retour : fermée")
  inBD() fire("PLAYER_ENTERING_WORLD", false, true) -- /reload dans le raid : rien ne s'ouvre
  check(not U.IsOpen(), "F6 : /reload dans le raid : rien ne s'ouvre")
  outside() fire("PLAYER_ENTERING_WORLD", true) inBD() fire("PLAYER_ENTERING_WORLD")
  check(U.IsOpen() and ForeverRosterDB.tab == "journal", "F6 : après une reconnexion, la prochaine entrée l'ouvre de nouveau")
  closeAll()
  outside() fire("PLAYER_ENTERING_WORLD")

  ------------------------------------------------------------------------------------------------------------------
  -- F7. Esprit relâché pendant un wipe : ENCOUNTER_END manqué ; au retour (PLAYER_ENTERING_WORLD), le Journal ne se croit plus
  -- en rencontre et montre le plan envoyé par le chef entre deux tentatives
  ------------------------------------------------------------------------------------------------------------------
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  site()
  roster[1][2] = 0 -- simple membre
  inOny() fire("PLAYER_ENTERING_WORLD")
  plan()
  fire("ENCOUNTER_START", 1084, "Onyxia", 9, 40)
  outside() fire("PLAYER_ENTERING_WORLD") -- relâché : au cimetière, pas d'ENCOUNTER_END
  inOny() fire("PLAYER_ENTERING_WORLD") -- de retour dans le raid, entre deux tentatives
  check(not P.InEncounter() and not ns.Strat.InEncounter(), "F7 : retour dans le monde : les plans et les fiches ne se croient plus en rencontre")
  plan()
  local dW = JU.Draws()
  receive("Gorrak", 3)
  check(JU.Draws() > dW, "F7 : le plan envoyé par le chef entre deux tentatives redessine le volet")
  local pmW = JU.Model().plan
  check(holds(pmW, 3, "Gorrak") and JP.Row(3) and JP.Row(3).plain:GetText():find("Gorrak", 1, true), "F7 : le volet montre Gorrak à sa nouvelle place")
  roster[1][2] = 2
  check(not JU.Model().plan.inEncounter and JU.Model().plan.canAnnounce, "F7 : chef : « Annoncer » permis de nouveau")
  outside() fire("PLAYER_ENTERING_WORLD")
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  site()

  ------------------------------------------------------------------------------------------------------------------
  -- F8. Réponse de rattrapage (PQ) : une retouche ancienne renvoyée par Lysia n'est pas attribuée à Lysia
  ------------------------------------------------------------------------------------------------------------------
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  site()
  roster[1][2] = 0
  clock = clock + 100
  local old = clock - 900 -- retouche envoyée il y a 15 min (par quelqu'un d'autre), renvoyée maintenant par Lysia
  check(P.AskEdits(), "F8 : ma demande de rattrapage (PQ) est partie : la réponse de Lysia arrive pendant elle") -- 1.12.x : on reconnaît le relais à la demande, pas à l'âge
  local docOld = ns.RaidDocs.copy(P.Doc(1))
  docOld.positions[1].names = { "Gorrak", "Vex" }
  for _, msg in ipairs(P.Pack(R8, old, { [1] = docOld })) do fire("CHAT_MSG_ADDON", "FRoster", msg, "RAID", "Lysia-Forever EU") end
  local rt = P.Retouch(1)
  check(rt and rt.at == old and rt.by == nil, "F8 : réponse de rattrapage reçue de Lysia : pas d'expéditeur gardé (obtenu " .. tostring(rt and rt.by) .. ")")
  eq(plan() and JU.Model().subtitle, "plan retouché à " .. date("%H:%M", old), "F8 : sous le titre, l'heure seule")
  -- M3 : dans la fenêtre de ma demande, une retouche dont la version (heure du serveur) est postérieure à ma demande ne peut pas être
  -- un relais (on ne relaie que ce qu'on avait avant ma demande) : son expéditeur est gardé. Version égale à l'heure de ma demande : relais.
  clock = clock + 5
  local docAfter = ns.RaidDocs.copy(P.Doc(1))
  docAfter.positions[1].names = { "Gorrak", "Vex", "Lysia" }
  for _, msg in ipairs(P.Pack(R8, clock, { [1] = docAfter })) do fire("CHAT_MSG_ADDON", "FRoster", msg, "RAID", "Lysia-Forever EU") end
  rt = P.Retouch(1)
  check(rt and rt.at == clock and rt.by == "Lysia", "M3 : pendant ma demande, retouche plus récente que ma demande : « plan envoyé par Lysia » (obtenu " .. tostring(rt and rt.by) .. ")")
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  site()
  clock = clock + 100
  check(P.AskEdits(), "M3 : nouvelle demande de rattrapage")
  local docSame = ns.RaidDocs.copy(P.Doc(1))
  docSame.positions[1].names = { "Gorrak", "Lysia" }
  for _, msg in ipairs(P.Pack(R8, clock, { [1] = docSame })) do fire("CHAT_MSG_ADDON", "FRoster", msg, "RAID", "Lysia-Forever EU") end
  rt = P.Retouch(1)
  check(rt and rt.at == clock and rt.by == nil, "M3 : version de la seconde même de ma demande : relais possible, pas d'expéditeur (obtenu " .. tostring(rt and rt.by) .. ")")
  -- Une retouche reçue hors de toute demande (même ancienne : file d'un combat de boss) garde son expéditeur
  clock = clock + 100
  local docNew = ns.RaidDocs.copy(P.Doc(1))
  docNew.positions[1].names = { "Gorrak" }
  for _, msg in ipairs(P.Pack(R8, clock - 30, { [1] = docNew })) do fire("CHAT_MSG_ADDON", "FRoster", msg, "RAID", "Lysia-Forever EU") end
  rt = P.Retouch(1)
  check(rt and rt.at == clock - 30 and rt.by == "Lysia", "F8 : retouche reçue hors d'une demande : « plan envoyé par Lysia »")
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  site()

  ------------------------------------------------------------------------------------------------------------------
  -- F9. Classe illisible (valeur secrète rendue par GetRaidRosterInfo) : couleur neutre, rien de secret gardé ni affiché
  ------------------------------------------------------------------------------------------------------------------
  local secretFile = newproxy(true)
  local smt = getmetatable(secretFile)
  local function boom() error("attempt to index a secret string value (classe)", 2) end
  smt.__index, smt.__newindex, smt.__concat, smt.__len, smt.__call = boom, boom, boom, boom, boom
  local keepSecret = issecretvalue
  issecretvalue = function(v) return v == secretFile end
  local keepRoster = GetRaidRosterInfo
  GetRaidRosterInfo = function(i) local r = roster[i] if r then return r[1], r[2], r[3], 60, nil, r[1] == "Gorrak" and secretFile or r[4] end end
  eq(JU.Kit.classOf("Gorrak"), nil, "F9 : classe secrète : pas de classe (couleur neutre)")
  eq(JU.Kit.classOf("Vex"), "ROGUE", "F9 : classe lisible : gardée")
  roster[1][2] = 0
  pm = plan()
  eq(pm.positions[1].players[1].class, nil, "F9 : volet Plan : Gorrak sans couleur de classe")
  check(JP.Row(1) and JP.Row(1).plain:GetText() == "Gorrak", "F9 : volet Plan : « Gorrak » écrit en couleur neutre")
  GetRaidRosterInfo = keepRoster
  issecretvalue = keepSecret

  ------------------------------------------------------------------------------------------------------------------
  -- F10. Chef en train de retoucher un plan (mode « Déplacer un joueur » ou changements pas envoyés) : un kill ou une cible ne
  -- changent pas la page sous lui ; le compteur du pied ne compte que le plan montré ; Annuler et Envoyer n'agissent que sur lui
  ------------------------------------------------------------------------------------------------------------------
  -- Le jeu refuse les envois (verrou) : rien ne part, le débit du jeu (compté en temps réel) n'est pas entamé pour les tests suivants
  local LOCK10 = (Enum and Enum.SendAddonMessageResult and Enum.SendAddonMessageResult.AddOnMessageLockdown) or 11
  C_ChatInfo = { RegisterAddonMessagePrefix = function() return true end, SendAddonMessage = function() return LOCK10 end }
  local function siteBD()
    local lines = {}
    for n2, key in ipairs({ "bd:chillhowl", "bd:elder tangleclaw" }) do
      lines[#lines + 1] = "P;" .. RID .. ";" .. (n2 + 1) .. ";" .. key .. ";" .. (clock - 3600)
      lines[#lines + 1] = "Q;" .. RID .. ";" .. (n2 + 1) .. ";1;t;500;120;Tank;Gorrak"
      lines[#lines + 1] = "Q;" .. RID .. ";" .. (n2 + 1) .. ";2;m;250;400;Mêlée;Vex"
    end
    site(lines)
  end
  local function freshBD(rank)
    ForeverRosterDB.planEdits = nil
    P.ResetSession()
    ns.charDB().journalRun = nil
    ForeverRosterDB.journalAutoOpen = false
    UnitAffectingCombat = function() return false end
    target, dead = nil, false
    roster[1][2] = rank
    siteBD()
    outside() fire("PLAYER_ENTERING_WORLD")
    inBD() fire("PLAYER_ENTERING_WORLD")
    JU.Open("bd", "bd:chillhowl", "plan")
  end
  local nA, nB = 2, 3 -- plans de Chillhowl et d'Elder Tangleclaw
  local function kill(name) fire("ENCOUNTER_START", 0, name, 14, 20) fire("ENCOUNTER_END", 0, name, 14, 20, 1) end
  -- D1 au niveau du volet : un clic sur une position pleine, puis une retouche reçue : le volet la montre
  freshBD(2)
  do
    local full = ns.RaidDocs.copy(P.Doc(nA))
    full.positions[2].names = { "A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10" }
    clock = clock + 10
    for _, m in ipairs(P.Pack(R8, clock, { [nA] = full })) do fire("CHAT_MSG_ADDON", "FRoster", m, "RAID", "Lysia-Forever EU") end
    check(not P.Move(nA, "Vex", 2) and P.Working(nA) == nil, "F10 : position pleine : refusé, pas de copie de travail")
    local late = ns.RaidDocs.copy(P.Doc(nA))
    late.positions[1].names = { "Gorrak", "Zed" }
    clock = clock + 10
    for _, m in ipairs(P.Pack(R8, clock, { [nA] = late })) do fire("CHAT_MSG_ADDON", "FRoster", m, "RAID", "Lysia-Forever EU") end
    JU.Open("bd", "bd:chillhowl", "plan")
    local seen = false
    for _, pl in ipairs(JU.Model().plan.positions[1].players) do if pl.name == "Zed" then seen = true end end
    check(seen and JP.Row(1) and JP.Row(1).plain:GetText():find("Zed", 1, true), "F10 : après un refus et une retouche reçue, le volet Plan montre la retouche")
    check(JU.Model().plan.pending == 0, "F10 : ... sans changement fantôme")
  end
  -- Un changement pas envoyé sur le plan montré : la page reste après le kill
  freshBD(2)
  eq(page(), "bd:chillhowl", "F10 : page de départ : Chillhowl")
  check(P.Move(nA, "Vex", 1), "F10 : Vex déplacé sur le plan de Chillhowl")
  kill("Chillhowl")
  eq(page(), "bd:chillhowl", "F10 : un changement pas envoyé : le kill ne change pas la page")
  eq(P.Pending(nA), 1, "F10 : le changement est toujours là")
  -- Mode « Déplacer un joueur » seul
  freshBD(2)
  click(JP.Button("move"))
  check(JU.Model().plan.moving, "F10 : mode Déplacer actif")
  kill("Chillhowl")
  eq(page(), "bd:chillhowl", "F10 : mode Déplacer actif : le kill ne change pas la page")
  check(JU.Model().plan.moving, "F10 : le mode Déplacer n'a pas été coupé")
  -- Un simple membre : la page suit
  freshBD(0)
  kill("Chillhowl")
  eq(page(), "bd:elder tangleclaw", "F10 : simple membre : la page suit le kill")
  -- M4 : un assistant rétrogradé qui garde une copie de travail ne peut plus rien envoyer : la page suit le kill
  freshBD(1)
  check(P.Move(nA, "Vex", 1), "M4 : l'assistant déplace Vex sur Chillhowl")
  roster[1][2] = 0
  kill("Chillhowl")
  eq(page(), "bd:elder tangleclaw", "M4 : assistant rétrogradé avec une copie de travail : la page suit le kill")
  -- Chef sans retouche ni mode : la page suit
  freshBD(2)
  kill("Chillhowl")
  eq(page(), "bd:elder tangleclaw", "F10 : chef sans retouche : la page suit le kill")
  -- Cible hors combat
  freshBD(2)
  check(P.Move(nA, "Vex", 1), "F10 : changement pas envoyé")
  aim("Elder Tangleclaw")
  eq(page(), "bd:chillhowl", "F10 : un changement pas envoyé : cibler un autre boss ne change pas la page")
  freshBD(2)
  click(JP.Button("move"))
  aim("Elder Tangleclaw")
  eq(page(), "bd:chillhowl", "F10 : mode Déplacer actif : cibler un autre boss ne change pas la page")
  freshBD(0)
  aim("Elder Tangleclaw")
  eq(page(), "bd:elder tangleclaw", "F10 : simple membre : la page suit la cible")
  freshBD(2)
  aim("Elder Tangleclaw")
  eq(page(), "bd:elder tangleclaw", "F10 : chef sans retouche : la page suit la cible")
  -- Le début d'une rencontre choisit toujours son boss
  freshBD(2)
  check(P.Move(nA, "Vex", 1), "F10 : changement pas envoyé")
  fire("ENCOUNTER_START", 0, "Elder Tangleclaw", 14, 20)
  eq(page(), "bd:elder tangleclaw", "F10 : le début d'une rencontre choisit son boss malgré la retouche")
  fire("ENCOUNTER_END", 0, "Elder Tangleclaw", 14, 20, 0)
  -- Compteur et boutons : le plan montré seulement
  freshBD(2)
  check(P.Move(nA, "Vex", 1), "F10 : Vex déplacé sur Chillhowl")
  JU.Open("bd", "bd:elder tangleclaw", "plan")
  eq(JU.Model().plan.pending, 0, "F10 : sur Elder Tangleclaw : 0 changement (celui de Chillhowl n'est pas compté)")
  eq(JP.Counter():GetText(), "Aucun changement", "F10 : compteur d'Elder Tangleclaw : « Aucun changement »")
  check(not JP.Button("send").frEnabled and not JP.Button("cancel").frEnabled, "F10 : Envoyer et Annuler grisés sur un plan sans changement")
  check(P.Move(nB, "Vex", 1), "F10 : Vex déplacé aussi sur Elder Tangleclaw")
  JU.Open("bd", "bd:elder tangleclaw", "plan")
  eq(JP.Counter():GetText(), "1 changement", "F10 : compteur d'Elder Tangleclaw : 1 changement (pas 2)")
  click(JP.Button("cancel"))
  eq(P.Pending(nB), 0, "F10 : Annuler sur Elder Tangleclaw défait ses changements")
  eq(P.Pending(nA), 1, "F10 : ... mais pas ceux de Chillhowl")
  check(P.Move(nB, "Vex", 1), "F10 : Vex de nouveau déplacé sur Elder Tangleclaw")
  JU.Open("bd", "bd:elder tangleclaw", "plan")
  click(JP.Button("send"))
  eq(P.Pending(nB), 0, "F10 : Envoyer sur Elder Tangleclaw : plan envoyé")
  eq(P.Pending(nA), 1, "F10 : ... le changement de Chillhowl reste en attente, pas envoyé")
  JU.Open("bd", "bd:chillhowl", "plan")
  eq(JP.Counter():GetText(), "1 changement", "F10 : de retour sur Chillhowl : son changement est là")
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  ns.charDB().journalRun = nil
  outside() fire("PLAYER_ENTERING_WORLD")
  site()

  ------------------------------------------------------------------------------------------------------------------
  -- Fin
  ------------------------------------------------------------------------------------------------------------------
  SIM_LAYOUT = nil
  for _, k in ipairs({ "IsInRaid", "GetNumGroupMembers", "GetRaidRosterInfo", "C_ChatInfo", "GetServerTime", "time", "InCombatLockdown",
    "UnitIsGroupLeader", "UnitIsGroupAssistant", "SendChatMessage", "GetInstanceInfo", "UnitName", "UnitExists", "UnitIsDead", "UnitAffectingCombat" }) do _G[k] = keep[k] end
  RA.Current, RA.test = keep.Current, keep.test
  ForeverRosterDB.journal, ForeverRosterDB.lang, ForeverRosterDB.journalLast, ForeverRosterDB.planEdits = keep.journal, keep.lang, keep.last, nil
  for i = #RA.queue, 1, -1 do RA.queue[i] = nil end -- les envois de F10 attendent le débit du jeu (horloge réelle) : on ne les laisse pas aux tests suivants
  ForeverRosterDB.journalAutoOpen, ForeverRosterDB.tab = keep.auto, keep.tab
  ns.charDB().journalRun = keep.run
  P.ResetSession()
  if U.IsOpen() then U.Toggle() end
  check(errors() == before, "aucune erreur Lua (Journal, relecture finale)")
  assert(#failed == 0, "section 8 quindecies septies (Journal, relecture finale) :\n  " .. table.concat(failed, "\n  "))
end
journalReview()

-- 8 quindecies octies. Journal de raid, 640 × 480 (S3, 20/12/2026) : sous 720 px de fenêtre, la liste des boss devient un menu déroulant
-- sur une ligne au-dessus de la page (raid, boss en cours, progression) ; la page prend toute la largeur ; le volet Butin perd son
-- titre et serre ses lignes (21 px), le pied du volet Plan perd « chef » (police 12, marges 7, carré de 240). Au-delà : rien ne change.
local realViewport
local function journalNarrow()
  local J, U, JU, RA, P = ns.Journal, ns.UI, ns.JournalUI, ns.Raid, ns.Plans
  local JP, JN = ns.JournalPlan, ns.JournalNarrow
  assert(JN and JN.Toggle and JN.IsOpen and JU.Narrow, "JournalNarrow.lua chargé : ns.JournalNarrow, JU.Narrow")
  local keep = { IsInRaid = IsInRaid, GetNumGroupMembers = GetNumGroupMembers, GetRaidRosterInfo = GetRaidRosterInfo, C_ChatInfo = C_ChatInfo,
    GetServerTime = GetServerTime, time = time, InCombatLockdown = InCombatLockdown, UnitIsGroupLeader = UnitIsGroupLeader,
    UnitIsGroupAssistant = UnitIsGroupAssistant, SendChatMessage = SendChatMessage, Current = RA.Current, GetInstanceInfo = GetInstanceInfo,
    CreateFrame = CreateFrame, journal = ForeverRosterDB.journal, lang = ForeverRosterDB.lang, last = ForeverRosterDB.journalLast,
    test = RA.test, run = ns.charDB().journalRun, auto = ForeverRosterDB.journalAutoOpen, tab = ForeverRosterDB.tab }
  local failed, before = {}, errors()
  local function check(ok, what) if not ok then failed[#failed + 1] = what end end
  local function eq(a, b, what) check(a == b, what .. " (obtenu " .. tostring(a) .. ", attendu " .. tostring(b) .. ")") end
  local function click(f) rawget(f, "scripts").OnClick(f) end
  local function shown(f) return f ~= nil and f:IsShown() end
  local clock = 1799000000
  time, GetServerTime = function() return clock end, function() return clock end
  GetInstanceInfo = function() return "Orgrimmar", "none", 1, "", 0, 0, false, 1 end
  InCombatLockdown = function() return false end
  IsInRaid = function() return true end
  local roster = { { "Tournicoti", 2, 1, "DRUID" }, { "Gorrak", 0, 1, "WARRIOR" }, { "Lysia", 1, 2, "PRIEST" }, { "Vex", 0, 3, "ROGUE" } }
  GetNumGroupMembers = function() return #roster end
  GetRaidRosterInfo = function(i) local r = roster[i] if r then return r[1], r[2], r[3], 60, nil, r[4] end end
  UnitIsGroupLeader = function() return roster[1][2] == 2 end
  UnitIsGroupAssistant = function() return false end
  C_ChatInfo = { RegisterAddonMessagePrefix = function() return true end, SendAddonMessage = function() return 0 end }
  SendChatMessage = function() end
  for i = #RA.queue, 1, -1 do RA.queue[i] = nil end
  local RID, GID, at = "5c2e43ea-54e8-4b49-888f-5e19b5754f66", "6b1e2d3c-b4a5-4697-8a7b-6c5d4e3f2a1d", 1798600000
  local function site(five)
    at = at + 1
    local lines = { "FRJ;1;" .. GID .. ";" .. at .. ";Les Veilleurs",
      "P;" .. RID .. ";1;ony:onyxia;" .. (clock - 3600),
      "Q;" .. RID .. ";1;1;t;500;120;Tank;Gorrak", "Q;" .. RID .. ";1;2;m;250;400;Mêlée gauche;Tournicoti,Greta",
      "Q;" .. RID .. ";1;3;h;480;300;Soins;Lysia,Thalion", "Q;" .. RID .. ";1;4;r;700;400;Distance;Vex,Pikou" }
    if five then lines[#lines + 1] = "Q;" .. RID .. ";1;5;r;300;200;Renforts;Orson" end
    local count = #lines - 1
    lines[#lines + 1] = "M;Tournicoti"
    lines[#lines + 1] = "END;" .. count
    assert(J.Load(table.concat(lines, "\n"), "collage") == 1, "bloc FRJ chargé")
  end
  RA.test = nil
  RA.Current = function() return { entry = { raid = { id = RID, time = clock + 600, name = "Onyxia's Lair" } }, bosses = {} } end
  ForeverRosterDB.journal, ForeverRosterDB.lang, ForeverRosterDB.planEdits = nil, nil, nil
  ForeverRosterDB.journalLast, ForeverRosterDB.journalAutoOpen = nil, false
  ns.charDB().journalRun = nil
  P.ResetSession()
  site()
  -- Hyjal Summit (13 boss) : 1 et 3 vaincus ce soir, 2 repris du verrou du jeu (sans heure), 4 vaincu il y a plus de 12 h
  local hy = J.Raid("hyjal")
  eq(#hy.bosses, 13, "Hyjal Summit : 13 boss")
  J.Kill("hyjal", hy.bosses[1].key, clock - 3000)
  J.Kill("hyjal", hy.bosses[2].key, clock - 2000, true)
  J.Kill("hyjal", hy.bosses[3].key, clock - 1000)
  J.Kill("hyjal", hy.bosses[4].key, clock - 13 * 3600)

  -- Compte des cadres et des défilants créés (preuve : aucun cadre de plus à la seconde ouverture, à la seconde bascule)
  local nFrames, scrolls, mouse, failOnce, failAt = 0, {}, {}, nil, nil
  local function reloadNarrow() -- (le module repart à neuf : ni bouton, ni menu, ni échec gardé)
    assert(loadfile("addon/ForeverRoster/JournalNarrow.lua"))("ForeverRoster", ns)
    JN = ns.JournalNarrow
  end
  CreateFrame = function(kind, ...)
    if failOnce and kind == "Frame" then failOnce = nil error("échec simulé de CreateFrame") end
    if failAt then
      failAt.n = failAt.n - 1
      if failAt.n <= 0 then failAt.fired = true error("échec simulé du n-ième CreateFrame") end
    end
    local f = keep.CreateFrame(kind, ...)
    if failAt then failAt.frames[#failAt.frames + 1] = f end
    nFrames = nFrames + 1
    rawset(f, "EnableMouse", function(self, on) mouse[self] = on end)
    if kind == "ScrollFrame" then
      local rec = { frame = f }
      scrolls[#scrolls + 1] = rec
      rawset(f, "SetScrollChild", function(_, child) rec.child = child end)
    end
    return f
  end

  JU.Open("hyjal", hy.bosses[3].key, "loot")
  local _, view = debug.getupvalue(JU.IsBuilt, 1)
  check(view and view.page and view.sf, "vue du Journal retrouvée")
  -- Hauteur du défilant d'après les ancrages réels de la page, du volet et du défilant (fenêtre de hauteur winH) : rien d'inventé
  function realViewport(winH)
    local pa, pn, sa = rawget(U.pages.journal, "anchors"), rawget(view.pane, "anchors"), rawget(view.sf, "anchors")
    local pageH = winH + pa.TOPLEFT[3] - pa.BOTTOMRIGHT[3]
    return pageH + pn.TOPLEFT[3] + sa.TOPLEFT[3] - sa.BOTTOMRIGHT[3]
  end
  -- Fenêtre de 640 (page de 464), 719, 720 et 760 : la page vaut la fenêtre moins 176 (barre latérale 150, marges 14 et 12)
  local function setWin(win)
    rawset(view.page, "GetWidth", function() return win - 176 end)
    rawset(view.sf, "GetWidth", function() return JU.Narrow() and win - 176 - 16 or win - 176 - JU.LIST_W - 16 end)
    rawset(view.sf, "GetHeight", function() return realViewport(win == 640 and 480 or 560) end)
    U.Refresh()
  end
  local pg = rawget(U.pages.journal, "anchors") or {}
  check(pg.TOPLEFT and pg.BOTTOMRIGHT and pg.TOPLEFT[2] - pg.BOTTOMRIGHT[2] == 176, "la page du Journal est 176 px plus étroite que la fenêtre (seuil de JU.Narrow)")
  for win, narrow in pairs({ [640] = true, [700] = true, [719] = true, [720] = false, [760] = false, [1200] = false }) do
    rawset(view.page, "GetWidth", function() return win - 176 end)
    eq(JU.Narrow(), narrow, "JU.Narrow() : fenêtre de " .. win .. " px")
  end
  rawset(view.page, "GetWidth", nil)
  eq(JU.Narrow(), false, "largeur inconnue : mise en page normale")

  ------------------------------------------------------------------------------------------------------------------
  -- 1. Rencontre : rien n'est créé dans la mise en page étroite (le bouton, le menu et ses lignes se créent au premier dessin étroit, hors rencontre)
  ------------------------------------------------------------------------------------------------------------------
  setWin(760)
  check(not JN.Button() or not shown(JN.Button()), "760 : pas de bouton du boss")
  fire("ENCOUNTER_START", 1084, "Onyxia", 9, 40)
  local f0 = nFrames
  setWin(640) -- (dessin reporté : on est en rencontre)
  JU.Open("hyjal", hy.bosses[3].key, "loot") -- le clic du joueur force un dessin
  eq(nFrames, f0, "rencontre : premier dessin étroit : aucun cadre créé")
  check(JN.Button() == nil and JN.Panel() == nil, "rencontre : ni bouton ni menu créés")
  fire("ENCOUNTER_END", 1084, "Onyxia", 9, 40, 0)
  check(JN.Button() and shown(JN.Button()) and JN.Panel(), "fin de rencontre : le dessin reporté crée le bouton et le menu")
  check(JN.Capacity() >= 13, "le menu a déjà toutes les lignes du plus grand raid (" .. tostring(JN.Capacity()) .. ")")
  -- Menu construit sur Barrow Deeps, raid changé pour Hyjal Summit, rencontre, menu ouvert : aucun cadre créé, 13 lignes
  JU.Open("bd", nil, "loot")
  JU.Open("hyjal", hy.bosses[3].key, "loot")
  fire("ENCOUNTER_START", 1084, "Onyxia", 9, 40)
  local f1 = nFrames
  click(JN.Button())
  check(JN.IsOpen(), "rencontre : le menu déjà construit s'ouvre")
  eq(#JN.Rows(), 13, "rencontre : les 13 boss de Hyjal Summit sont là")
  eq(nFrames, f1, "rencontre : ouvrir le menu sur un raid plus grand : aucun cadre créé")
  click(JN.Button())
  fire("ENCOUNTER_END", 1084, "Onyxia", 9, 40, 0)
  U.Refresh()
  JU.Open("hyjal", hy.bosses[3].key, "loot")

  ------------------------------------------------------------------------------------------------------------------
  -- 2. Ligne du haut et page à 640 × 480
  ------------------------------------------------------------------------------------------------------------------
  check(not shown(view.col), "640 : la colonne des boss est cachée")
  local an = rawget(view.pane, "anchors") or {}
  check(an.TOPLEFT and an.TOPLEFT[2] == 0 and an.BOTTOMRIGHT and an.BOTTOMRIGHT[2] == 0, "640 : la page prend toute la largeur (ancrée à gauche à 0)")
  eq(view.progress:GetText(), "4 / 13", "ligne du haut : progression « 4 / 13 »")
  local b = JN.Button()
  eq(b.label:GetText(), "|cffe6bf573|r · Time-Lost Battalion", "bouton : « 3 · Time-Lost Battalion » (numéro doré)")
  eq(b.state:GetText(), "— vaincu ce soir", "bouton : état « vaincu ce soir »")
  check(view.pick:GetText():find("Hyjal Summit", 1, true) ~= nil, "le choix du raid reste sur la ligne")
  check(view.pick:GetText():find("Media\\ChevronDown", 1, true) and not view.pick:GetText():find("UI-ScrollBar", 1, true), "étroit : choix du raid avec le chevron de l'addon")
  check(b.arrow:GetText():find("Media\\ChevronDown", 1, true) and not b.arrow:GetText():find("UI-ScrollBar", 1, true), "étroit : flèche du bouton du boss = ChevronDown, pas celle du jeu")
  check(b.arrow:GetText() == JU.ARROW and b.arrow:GetText():find(":16:16:", 1, true), "étroit : la flèche du bouton est JU.ARROW, boîte de 16 px (ARROW_W)")
  JU.Open("hyjal", hy.bosses[4].key, "loot")
  eq(JN.Button().state:GetText(), "— vaincu", "boss vaincu il y a plus de 12 h : « vaincu »")
  JU.Open("hyjal", hy.bosses[2].key, "loot")
  eq(JN.Button().state:GetText(), "— vaincu", "kill repris du verrou du jeu : « vaincu »")
  JU.Open("hyjal", hy.bosses[5].key, "loot")
  eq(JN.Button().state:GetText(), "— prochain", "premier boss pas tué : « prochain »")
  JU.Open("hyjal", hy.bosses[8].key, "loot")
  eq(JN.Button().state:GetText(), "", "boss quelconque : pas d'état")
  JU.Open("hyjal", nil, "map")
  eq(JN.Button().label:GetText(), "Carte du raid", "carte du raid : « Carte du raid »")
  eq(JN.Button().state:GetText(), "", "carte du raid : pas d'état")
  JU.Open("hyjal", hy.bosses[3].key, "loot")

  ------------------------------------------------------------------------------------------------------------------
  -- 3. Le menu : Carte du raid d'abord, les boss dans l'ordre, mêmes marques que la liste, défilant
  ------------------------------------------------------------------------------------------------------------------
  click(JN.Button())
  check(JN.IsOpen() and JN.Panel() and shown(JN.Panel()), "un clic sur le bouton ouvre le menu")
  local rows = JN.Rows()
  eq(rows.map.name:GetText(), "Carte du raid", "menu : « Carte du raid » en premier")
  eq(#rows, 13, "menu : 13 boss")
  for i, bs in ipairs(hy.bosses) do
    local r = rows[i]
    check(r and r.name:GetText() == bs.name and r.num:GetText() == tostring(i), "menu : ligne " .. i .. " = « " .. i .. " " .. bs.name .. " »")
  end
  for i = 1, 4 do check(shown(rows[i].check), "menu : boss " .. i .. " vaincu : coche") end
  check(not shown(rows[5].check) and not shown(rows[6].check), "menu : boss pas tué : pas de coche")
  eq(rows[5].tail:GetText(), "prochain", "menu : « prochain » sur le boss 5")
  eq(rows[6].tail:GetText(), "", "menu : rien sur le boss 6")
  check(shown(rows[3].bg) and not shown(rows[4].bg) and not shown(rows.map.bg), "menu : le boss choisi est en surbrillance")
  local g = JN.Geometry()
  check(g.content > g.viewport and g.viewport > 0, "menu : 13 boss ne tiennent pas, le contenu défile (" .. tostring(g.content) .. " > " .. tostring(g.viewport) .. ")")
  check(g.panel.h <= 306 and g.panel.h >= 200, "menu : hauteur bornée (" .. tostring(g.panel.h) .. ")")
  check(g.panel.y + g.panel.h <= 480 - 36 - 22 - 40, "menu : tient dans la page à 640 × 480")
  check(g.sticky and g.sticky.y < g.scroll.y, "menu : « Carte du raid » est au-dessus du défilant, hors de lui")
  check(#scrolls >= 1 and scrolls[#scrolls].child ~= nil and scrolls[#scrolls].frame == JN.Scroll(), "menu : le défilant du Kit (K.scrollFrame) porte la liste")
  -- M2 : la barre du défilant (dessinée à DROITE du défilant par les deux modèles du Kit) reste dans le panneau : le défilant
  -- s'arrête à 1 + barre du bord droit, et son contenu a exactement la largeur qui reste
  do
    local br = (rawget(JN.Scroll(), "anchors") or {}).BOTTOMRIGHT or {}
    local pw, bw = (rawget(JN.Panel(), "rec_size") or {})[1], (rawget(scrolls[#scrolls].child, "rec_size") or {})[1]
    local bar = pw and bw and pw - 2 - bw
    check(bar and bar > 0 and br[2] == JN.Panel() and br[4] == -1 - bar, "menu : la barre du défilant dans le panneau (ancre droite à −1 − barre ; obtenu "
      .. tostring(br[4]) .. ", barre " .. tostring(bar) .. ")")
  end
  check(shown(JN.Scrim()) and rawget(JN.Scrim(), "scripts").OnMouseDown ~= nil, "menu : page voilée, un clic dessus est écouté")
  -- Clavier : capté seulement pendant que le menu est ouvert, jamais en combat
  local keys, kb, prop = JN.Keys(), nil, {}
  rawset(keys, "EnableKeyboard", function(_, on) kb = on end)
  rawset(keys, "SetPropagateKeyboardInput", function(_, on) prop[#prop + 1] = on end)
  click(JN.Button())
  check(not JN.IsOpen() and not shown(JN.Panel()), "un second clic sur le bouton ferme le menu")
  eq(kb, false, "menu fermé : plus de clavier")
  click(JN.Button())
  eq(kb, true, "menu ouvert hors combat : clavier capté")
  rawget(keys, "scripts").OnKeyDown(keys, "A")
  check(JN.IsOpen() and prop[#prop] == true, "une autre touche est rendue au jeu, le menu reste ouvert")
  rawget(keys, "scripts").OnKeyDown(keys, "ESCAPE")
  check(not JN.IsOpen() and prop[#prop] == false, "Échap : consommée, menu fermé")
  eq(kb, false, "Échap : clavier lâché")
  eq(JU.Model().bossKey, hy.bosses[3].key, "Échap : le boss n'a pas changé")
  click(JN.Button())
  rawget(JN.Scrim(), "scripts").OnMouseDown(JN.Scrim())
  check(not JN.IsOpen(), "un clic en dehors du menu le ferme")
  eq(JU.Model().bossKey, hy.bosses[3].key, "clic en dehors : le boss n'a pas changé")
  -- Combat : un menu ouvert se ferme et lâche le clavier ; ouvert en combat, il ne capte rien
  click(JN.Button())
  eq(kb, true, "menu rouvert : clavier capté")
  InCombatLockdown = function() return true end
  fire("PLAYER_REGEN_DISABLED")
  check(not JN.IsOpen() and kb == false, "entrée en combat : menu fermé, clavier lâché")
  local n0 = #prop
  click(JN.Button())
  check(JN.IsOpen() and kb == false, "menu ouvert pendant un combat : jamais de clavier")
  rawget(keys, "scripts").OnKeyDown(keys, "ESCAPE")
  eq(#prop, n0, "touche en combat : la propagation n'est pas touchée")
  click(JN.Button())
  InCombatLockdown = function() return false end
  -- Un choix : la page change et le menu se ferme
  click(JN.Button())
  click(JN.Rows()[6])
  check(not JN.IsOpen(), "un clic sur un boss ferme le menu")
  eq(JU.Model().bossKey, hy.bosses[6].key, "un clic sur le boss 6 : sa page")
  eq(JU.Model().tab, "loot", "un clic sur un boss garde le volet")
  eq(JN.Button().label:GetText(), "|cffe6bf576|r · Gharalis the Abyssal", "le bouton suit : « 6 · Gharalis the Abyssal »")
  click(JN.Button())
  click(JN.Rows().map)
  check(not JN.IsOpen() and JU.Model().tab == "map" and JU.Model().bossKey == nil, "« Carte du raid » du menu : la carte")
  JU.Open("ony", nil, "map")
  eq(ns.JournalMap.Geometry().box and ns.JournalMap.Geometry().box.w, 444, "la carte d'Onyxia est dessinée à la largeur de la page (448 − 4)")
  JU.Open("hyjal", hy.bosses[3].key, "loot")

  ------------------------------------------------------------------------------------------------------------------
  -- 4. Butin : pas de titre, lignes de 21 px (23 et 26 à 760)
  ------------------------------------------------------------------------------------------------------------------
  local function rowYs()
    local ys = {}
    for i = 1, view.pool.rows.used or 0 do
      local a = rawget(view.pool.rows[i], "anchors")
      ys[#ys + 1] = -a.TOPLEFT[3]
    end
    return ys
  end
  JU.Open("hyjal", hy.bosses[5].key, "loot")
  check(not shown(view.title) and not shown(view.sub), "640 : le volet Butin n'a pas de titre")
  local ys = rowYs()
  check(#ys >= 3, "Butin : des lignes posées")
  local same = true
  for i = 2, #ys do if ys[i] - ys[i - 1] ~= 21 and ys[i] - ys[i - 1] ~= 21 + 30 + 8 then same = false end end
  check(same, "640 : lignes du volet Butin de 21 px (y : " .. table.concat(ys, ",") .. ")")
  local tab1 = (rawget(view.segs[1], "anchors") or {}).TOPLEFT
  check(tab1 and tab1[3] == 0, "640 sans titre : les onglets sont en haut de la page")
  JU.Open("hyjal", hy.bosses[5].key, "plan")
  check(shown(view.title), "640 : le titre reste sur les volets Tactique et Plan")
  tab1 = (rawget(view.segs[1], "anchors") or {}).TOPLEFT
  check(tab1 and tab1[3] == -30, "640 avec titre : onglets sous le titre")
  setWin(760)
  JU.Open("hyjal", hy.bosses[5].key, "loot")
  check(shown(view.title) and shown(view.col), "760 : titre et colonne des boss")
  ys = rowYs()
  local wide = true
  for i = 2, #ys do local d = ys[i] - ys[i - 1] if d ~= 23 and d ~= 26 and d < 30 then wide = false end end
  check(wide, "760 : lignes du volet Butin à 23 et 26 px (y : " .. table.concat(ys, ",") .. ")")
  setWin(640)

  ------------------------------------------------------------------------------------------------------------------
  -- 5. Plan : pied sans « chef », police 12, marges 7, carré de 240, positions à côté, une ligne
  ------------------------------------------------------------------------------------------------------------------
  local function plan() JU.Open("ony", "ony:onyxia", "plan") return JU.Model().plan end
  roster[1][2] = 2
  plan()
  local geo = JP.Geometry()
  check(geo.footer and geo.footer.rows == 1, "640 : le pied du volet Plan tient sur une ligne (lignes : " .. tostring(geo.footer and geo.footer.rows) .. ")")
  eq(geo.footer.w, 464, "640 : pied de 464 px (page entière)")
  check(geo.footer.items.role == nil and not shown(JP.Role()), "640 : pas d'étiquette « chef »")
  local order, items = { "move", "announce", "counter", "cancel", "send" }, geo.footer.items
  local total = 0
  for i, k in ipairs(order) do
    local it = items[k]
    check(it ~= nil and it.x >= 0 and it.x + it.w <= geo.footer.w, "640 : « " .. k .. " » dans le pied")
    for j = i + 1, #order do
      local o = items[order[j]]
      check(it.x + it.w <= o.x or o.x + o.w <= it.x, "640 : « " .. k .. " » et « " .. order[j] .. " » ne se recouvrent pas")
    end
    total = total + it.w
  end
  local ysf = {}
  for _, k in ipairs({ "move", "announce", "cancel", "send" }) do ysf[items[k].y] = true end
  local nys = 0 for _ in pairs(ysf) do nys = nys + 1 end
  eq(nys, 1, "640 : boutons du pied sur une seule ligne")
  eq(total, 432, "640 : largeurs des cinq éléments du pied : 116 + 70 + 84 + 56 + 106")
  check(total + 4 * 5 <= geo.footer.w, "640 : cinq éléments et quatre écarts de 5 px (" .. (total + 20) .. " px) tiennent dans les " .. geo.footer.w .. " px du pied")
  eq(geo.square.w, 240, "640 : carré du plan de 240 px")
  check(not geo.stacked and geo.list.x >= geo.square.x + geo.square.w and geo.list.w >= JP.LIST_FLOOR, "640 : la liste des positions est à côté du plan")
  local sizes = {}
  local btn = JP.Button("move")
  rawset(btn.label, "GetFont", function() return "Fonts\\Test.ttf", 13, "" end)
  rawset(btn.label, "SetFont", function(_, _, size) sizes[#sizes + 1] = size end)
  setWin(760) plan() setWin(640) plan() setWin(760) plan() setWin(640) plan()
  eq(sizes[1], 12, "640 : boutons du pied en police 12")
  eq(sizes[2], 13, "760 : police de base rendue")
  eq(sizes[3], 12, "640 de nouveau : police 12")
  setWin(760)
  plan()
  geo = JP.Geometry()
  check(geo.footer.items.role ~= nil and shown(JP.Role()), "760 : l'étiquette « chef » est là")
  eq(geo.square.w, 230, "760 : carré du plan inchangé")
  setWin(640)

  ------------------------------------------------------------------------------------------------------------------
  -- 6. Redimensionner 760 → 640 → 760 : sélection, volet, mode Déplacer et changements gardés ; aucun cadre de plus la seconde fois
  ------------------------------------------------------------------------------------------------------------------
  P.ResetSession()
  site()
  plan()
  click(JP.Button("move"))
  click(JP.Player("Greta"))
  click(JP.Row(3))
  local nOny = P.For("ony:onyxia")
  eq(P.Pending(nOny), 1, "un changement en attente")
  click(JP.Button("move")) click(JP.Button("move")) -- (mode Déplacer encore actif à la fin)
  local function cycle()
    setWin(760) setWin(640)
    click(JN.Button()) click(JN.Button())
    setWin(760)
  end
  cycle()
  local fc = nFrames
  cycle()
  eq(nFrames, fc, "760 → 640 → 760 une seconde fois : aucun cadre créé")
  setWin(640)
  local m = JU.Model()
  check(m.key == "ony" and m.bossKey == "ony:onyxia" and m.tab == "plan", "après la bascule : raid, boss et volet gardés")
  eq(P.Pending(nOny), 1, "après la bascule : changement en attente gardé")
  check(JP.Moving("ony:onyxia"), "après la bascule : mode Déplacer gardé")
  click(JN.Button())
  check(JN.IsOpen(), "menu ouvert")
  setWin(760)
  check(not JN.IsOpen() and not shown(JN.Panel()), "retour à 760 : le menu est fermé")
  check(shown(view.col) and not shown(JN.Button()), "retour à 760 : colonne des boss, plus de bouton du boss")
  setWin(640)
  click(JP.Button("move")) -- quitte le mode Déplacer
  click(JP.Button("cancel"))
  eq(P.Pending(nOny), 0, "changement défait")

  ------------------------------------------------------------------------------------------------------------------
  -- 7. Mise en page simulée : chaque volet se dessine un nombre borné de fois à 640 × 480, puis se stabilise
  ------------------------------------------------------------------------------------------------------------------
  SIM_LAYOUT = true
  for _, case in ipairs({ { "ony", "ony:onyxia", "tactic" }, { "ony", "ony:onyxia", "plan" }, { "hyjal", hy.bosses[3].key, "loot" }, { "hyjal", nil, "map" },
    { "ony", "ony:onyxia", "plan" } }) do
    for _ = 1, 3 do simNextFrame(view.sf) end
    local d0 = JU.Draws()
    JU.Open(case[1], case[2], case[3])
    for _ = 1, 20 do simNextFrame(view.sf) end
    local used = JU.Draws() - d0
    check(used <= 3, "mise en page simulée à 640 × 480, volet " .. case[3] .. " : au plus 3 dessins (obtenu " .. used .. ")")
    check(not simNextFrame(view.sf), "mise en page simulée, volet " .. case[3] .. " : la taille du défilant ne change plus")
  end
  local d1 = JU.Draws()
  click(JN.Button()) click(JN.Button())
  for _ = 1, 10 do simNextFrame(view.sf) end
  eq(JU.Draws(), d1, "ouvrir et fermer le menu ne redessine pas la page")
  SIM_LAYOUT = nil

  ------------------------------------------------------------------------------------------------------------------
  -- 8. Anglais
  ------------------------------------------------------------------------------------------------------------------
  ForeverRosterDB.lang = "en"
  JU.Open("hyjal", hy.bosses[3].key, "loot")
  eq(JN.Button().state:GetText(), "— killed tonight", "anglais : « — killed tonight »")
  JU.Open("hyjal", hy.bosses[4].key, "loot")
  eq(JN.Button().state:GetText(), "— killed", "anglais : « — killed »")
  JU.Open("hyjal", hy.bosses[5].key, "loot")
  eq(JN.Button().state:GetText(), "— next", "anglais : « — next »")
  click(JN.Button())
  eq(JN.Rows().map.name:GetText(), "Raid map", "anglais : « Raid map » dans le menu")
  eq(JN.Rows()[5].tail:GetText(), "next", "anglais : « next » dans le menu")
  click(JN.Button())
  JU.Open("hyjal", nil, "map")
  eq(JN.Button().label:GetText(), "Raid map", "anglais : carte du raid")
  ForeverRosterDB.lang = nil

  ------------------------------------------------------------------------------------------------------------------
  -- 9. Fix 1 : raid changé menu ouvert ; redimensionnement en rencontre ; clic dans le menu ; molette ; largeur du bouton
  ------------------------------------------------------------------------------------------------------------------
  JU.Open("hyjal", hy.bosses[3].key, "loot")
  click(JN.Button())
  check(JN.IsOpen(), "menu ouvert sur Hyjal Summit")
  JU.Open("bd", nil, "loot") -- un autre raid (sélection automatique en entrant dans un raid, par exemple)
  check(not JN.IsOpen() and not shown(JN.Panel()), "fix 6 : le raid change menu ouvert : le menu se ferme")
  click(JN.Button())
  eq(#JN.Rows(), #J.Raid("bd").bosses, "fix 6 : rouvert, le menu montre les boss du nouveau raid")
  eq(JN.Rows()[1].name:GetText(), J.Raid("bd").bosses[1].name, "fix 6 : première ligne : premier boss de Barrow Deeps")
  click(JN.Button())
  JU.Open("hyjal", hy.bosses[3].key, "loot")
  -- Un clic sur le panneau n'est pas un clic sur la page voilée
  click(JN.Button())
  check(mouse[JN.Panel()] == true and mouse[JN.Scrim()] == true, "le panneau et la page voilée captent la souris")
  check(rawget(JN.Panel(), "scripts").OnMouseDown == nil, "un clic sur le panneau lui-même ne ferme rien (le voile n'en reçoit pas)")
  check(JN.IsOpen(), "le menu est resté ouvert")
  -- Molette : la liste de 13 boss défile, la dernière ligne devient atteignable
  local sf = JN.Scroll()
  local wheel = rawget(sf, "scripts").OnMouseWheel
  check(wheel ~= nil, "la liste du menu écoute la molette")
  local g9 = JN.Geometry()
  local last = g9.content - g9.viewport
  for _ = 1, 20 do if wheel then wheel(sf, -1) end end
  eq(JN.ScrollOffset(), last, "molette vers le bas : la dernière ligne est atteignable (défilement " .. tostring(last) .. ")")
  for _ = 1, 20 do if wheel then wheel(sf, 1) end end
  eq(JN.ScrollOffset(), 0, "molette vers le haut : retour en haut")
  click(JN.Button())
  -- Largeur du bouton : « n · nom — état ▾ » d'une seule coulée, aussi large que son texte, au plus ce qui laisse la place à la progression
  local function textW(label, state)
    rawset(JN.Button().label, "GetStringWidth", function() return label end)
    rawset(JN.Button().state, "GetStringWidth", function() return state end)
    JU.Open("hyjal", hy.bosses[3].key, "loot")
    U.Refresh()
    return JN.ButtonGeometry()
  end
  local bg = textW(120, 80)
  eq(bg.w, 10 + 120 + 4 + 80 + 2 + 16 + 8, "bouton : aussi large que son texte (10 + nom 120 + 4 + état 80 + 2 + flèche 16 + 8)")
  eq(bg.labelW, 120, "bouton : le nom garde sa largeur")
  bg = textW(400, 80)
  eq(bg.w, 464 - 124 - 8 - 8 - 56, "bouton : au plus la place laissée à la progression (268)")
  eq(bg.labelW, 268 - 10 - 4 - 80 - 2 - 16 - 8, "bouton : trop long, le nom est coupé, l'état reste")
  rawset(JN.Button().label, "GetStringWidth", nil) rawset(JN.Button().state, "GetStringWidth", nil)

  -- Redimensionnement pendant une rencontre : la mise en page rattrape à la fin du combat (par le crochet du défilant aussi)
  setWin(760)
  JU.Open("hyjal", hy.bosses[3].key, "loot")
  SIM_LAYOUT = true
  fire("ENCOUNTER_START", 1084, "Onyxia", 9, 40)
  rawset(view.page, "GetWidth", function() return 640 - 176 end)
  rawset(view.sf, "GetWidth", function() return 640 - 176 - 16 end)
  rawget(view.sf, "hooks").OnSizeChanged[1](view.sf) -- le défilant change de taille pendant la rencontre
  local dEnc = JU.Draws()
  fire("ENCOUNTER_END", 1084, "Onyxia", 9, 40, 0)
  SIM_LAYOUT = nil
  eq(JU.Draws(), dEnc + 1, "redimensionné en rencontre : un redessin à la fin du combat")
  check(not shown(view.col) and shown(JN.Button()), "redimensionné en rencontre : mise en page étroite à la fin du combat")
  setWin(640)

  ------------------------------------------------------------------------------------------------------------------
  -- 10. Fix 3 : volet Plan du chef à 640 × 480 : tout tient dans la hauteur réelle du défilant, avec ou sans mode Déplacer
  ------------------------------------------------------------------------------------------------------------------
  P.ResetSession()
  site(true)
  roster[1][2] = 2
  local function calm() -- polices du jeu : une ligne de texte par nom et par liste de joueurs (le simulateur en compte 100 px)
    for k = 1, 5 do
      local r = JP.Row(k)
      if r then
        rawset(r.name, "GetStringHeight", function() return 16 end)
        rawset(r.plain, "GetStringHeight", function() return 14 end)
      end
    end
  end
  JU.Open("ony", "ony:onyxia", "plan") calm() U.Refresh()
  eq(#JU.Model().plan.positions, 5, "plan de 5 positions")
  local vh = realViewport(480)
  eq(vh, 280, "défilant à 640 × 480 : 280 px (422 − 40 − 64 − 38, d'après les ancrages)")
  local gA = JP.Geometry()
  check(gA.bodyHeight <= vh, "chef, 5 positions, hors mode Déplacer : contenu " .. tostring(gA.bodyHeight) .. " ≤ défilant " .. vh)
  check(type(view.bodyH) == "number" and view.bodyH <= vh, "chef : le corps du défilant ne dépasse pas la hauteur (pas de défilement de 10 px)")
  local keepA = { square = gA.square, items = gA.footer.items, banner = gA.banner }
  click(JP.Button("move"))
  calm() U.Refresh()
  local gB = JP.Geometry()
  check(gB.bodyHeight <= vh, "chef, mode Déplacer : contenu " .. tostring(gB.bodyHeight) .. " ≤ défilant " .. vh)
  local function same(a, b) return a.x == b.x and a.y == b.y and a.w == b.w and a.h == b.h end
  check(same(keepA.square, gB.square), "mode Déplacer : le carré ne bouge pas")
  local okFoot = true
  for k, r in pairs(keepA.items) do if not gB.footer.items[k] or not same(r, gB.footer.items[k]) then okFoot = false end end
  check(okFoot, "mode Déplacer : le pied ne bouge pas")
  check(same(keepA.banner, gB.banner) and gB.hint.h == 0, "mode Déplacer : pas de ligne de consigne à part, la même ligne que le bandeau")
  eq(JP.Banner().text:GetText(), "Clique sur un joueur, puis sur la position où le mettre.", "mode Déplacer : la consigne remplace « Ta place » dans le bandeau")
  click(JP.Button("move"))
  eq(JP.Banner().text:GetText(), "Ta place : Mêlée gauche.", "fin du mode Déplacer : « Ta place » revient")
  -- Chef sans place à lui : la ligne est quand même réservée, rien ne bouge au début du mode
  local realName = UnitName
  UnitName = function() return "Zed" end
  U.Refresh()
  local gC = JP.Geometry()
  check(same(gC.square, keepA.square), "chef sans place : le carré est au même endroit")
  UnitName = realName
  U.Refresh()

  ------------------------------------------------------------------------------------------------------------------
  -- 11. Fix 4 : mise en page simulée de part et d'autre du seuil : 760 → 640 → 760, bornée et stable à chaque pas
  ------------------------------------------------------------------------------------------------------------------
  SIM_LAYOUT = true
  for _, case in ipairs({ { "ony", "ony:onyxia", "plan" }, { "hyjal", hy.bosses[3].key, "loot" }, { "ony", "ony:onyxia", "tactic" }, { "hyjal", nil, "map" } }) do
    JU.Open(case[1], case[2], case[3])
    for _, win in ipairs({ 760, 640, 760, 640 }) do
      for _ = 1, 3 do simNextFrame(view.sf) end
      local dd = JU.Draws()
      setWin(win)
      for _ = 1, 20 do simNextFrame(view.sf) end
      local used = JU.Draws() - dd
      check(used <= 4, "mise en page simulée, volet " .. case[3] .. " : passage à " .. win .. " : au plus 4 dessins (obtenu " .. used .. ")")
      check(not simNextFrame(view.sf), "mise en page simulée, volet " .. case[3] .. " à " .. win .. " : la taille du défilant ne change plus")
    end
  end
  SIM_LAYOUT = nil
  setWin(640)

  ------------------------------------------------------------------------------------------------------------------
  -- 12. Fix 5 : le clavier du volet Plan (joueur choisi) et celui du menu : Échap ferme le menu d'abord, puis lève le choix
  ------------------------------------------------------------------------------------------------------------------
  P.ResetSession()
  site(true)
  JU.Open("ony", "ony:onyxia", "plan")
  click(JP.Button("move"))
  click(JP.Player("Vex"))
  eq(JU.Model().plan.selected, "Vex", "joueur choisi")
  local pk = JP.Keys()
  rawset(pk, "SetPropagateKeyboardInput", function() end)
  click(JN.Button())
  check(JN.IsOpen(), "menu ouvert avec un joueur choisi")
  rawget(JN.Keys(), "scripts").OnKeyDown(JN.Keys(), "ESCAPE")
  check(not JN.IsOpen(), "Échap : le menu se ferme")
  eq(JU.Model().plan.selected, "Vex", "Échap : le joueur choisi reste choisi")
  rawget(pk, "scripts").OnKeyDown(pk, "ESCAPE")
  eq(JU.Model().plan.selected, nil, "second Échap : le choix est levé")
  click(JP.Button("move"))

  ------------------------------------------------------------------------------------------------------------------
  -- 13. Fix 2.1 : une construction qui échoue ne laisse rien de bancal (une seule tentative depuis le correctif 3) ; fix 2.2 : le bouton coupé regrandit
  ------------------------------------------------------------------------------------------------------------------
  setWin(640)
  reloadNarrow() -- (repart d'un Journal sans bouton ni menu)
  local e0 = errors()
  failOnce = true
  JU.Open("hyjal", hy.bosses[3].key, "loot")
  eq(errors(), e0, "construction ratée : aucune erreur n'arrive au joueur")
  check(JN.Button() == nil and not failOnce, "construction ratée : ni bouton ni menu à moitié faits")
  check(JN.Unavailable(), "construction ratée : une seule tentative, la mise en page étroite est indisponible")
  reloadNarrow() -- (la suite repart d'un module neuf)
  setWin(640)
  JU.Open("hyjal", hy.bosses[3].key, "loot")
  eq(errors(), e0, "module neuf : aucune erreur")
  check(JN.Button() and shown(JN.Button()) and JN.Panel() and JN.Capacity() >= 13, "module neuf : tout est construit")
  click(JN.Button())
  check(JN.IsOpen(), "le menu s'ouvre")
  click(JN.Button())
  -- Le nom coupé, puis court, puis long dans une fenêtre plus large : le bouton prend sa pleine largeur à chaque fois
  SIM_TEXTWIDTH = true
  local function widths(win, nameW)
    rawset(JN.Button().label, "simTextW", nameW)
    rawset(JN.Button().state, "simTextW", 80)
    setWin(win)
    JU.Open("hyjal", hy.bosses[3].key, "loot")
    return JN.ButtonGeometry()
  end
  local w1 = widths(640, 400)
  eq(w1.w, 268, "nom long à 640 : bouton de 268 px") eq(w1.labelW, 268 - 120, "nom long à 640 : nom coupé à 148 px")
  eq(rawget(JN.Button().label, "set_width"), 148, "nom long : le texte est coupé à la largeur laissée")
  local w2 = widths(640, 120)
  eq(w2.w, 240, "nom court ensuite : bouton de 240 px") eq(w2.labelW, 120, "nom court : largeur entière")
  -- M7 : un nom qui tient reçoit sa largeur arrondie au pixel au-dessus, plus un (aux échelles non entières, une largeur égale à la
  -- largeur mesurée donne « Onyxi… »)
  eq(rawget(JN.Button().label, "set_width"), 121, "nom court : largeur posée 121 (120 mesurés + 1)")
  widths(640, 120.4)
  eq(rawget(JN.Button().label, "set_width"), 122, "nom de 120,4 px : largeur posée 122")
  local w3 = widths(700, 400)
  eq(w3.w, 524 - 124 - 8 - 8 - 56, "nom long dans une fenêtre de 700 : le bouton regrandit (328 px)")
  eq(w3.labelW, 328 - 120, "nom long dans une fenêtre de 700 : nom coupé à 208 px")
  SIM_TEXTWIDTH = nil
  rawset(JN.Button().label, "simTextW", nil) rawset(JN.Button().state, "simTextW", nil)
  setWin(640)

  ------------------------------------------------------------------------------------------------------------------
  -- 14. Fix 3 : une construction qui échoue (cadres créés montrés, comme dans le client) ne laisse rien de visible, ne lève rien, garde son
  -- message et rend la page à la liste des boss ; une seule tentative, aucun cadre créé ensuite
  ------------------------------------------------------------------------------------------------------------------
  setWin(640)
  reloadNarrow()
  local e14 = errors()
  SIM_SHOWN_DEFAULT = true
  failAt = { n = 6, frames = {} }
  JU.Open("hyjal", hy.bosses[3].key, "loot")
  SIM_SHOWN_DEFAULT = nil
  local made = failAt
  failAt = nil
  check(made.fired and #made.frames >= 3, "échec injecté au 6e CreateFrame, dans une étape tardive de la construction (" .. #made.frames .. " cadres faits avant)")
  local visible = 0
  for _, f in ipairs(made.frames) do if f:IsShown() or mouse[f] == true then visible = visible + 1 end end
  eq(visible, 0, "construction ratée : aucun cadre de la mise en page étroite montré ni sensible à la souris")
  eq(errors(), e14, "construction ratée : rien n'arrive au joueur")
  check(type(JN.Failure()) == "string" and JN.Failure():find("échec simulé", 1, true), "construction ratée : le message est gardé (" .. tostring(JN.Failure()) .. ")")
  check(JN.Unavailable() and not JU.Narrow(), "construction ratée : la mise en page étroite est indisponible, JU.Narrow() rend faux")
  check(JN.Button() == nil and shown(view.col), "construction ratée : pas de bouton, la colonne des boss est là (liste)")
  local rowFor6 = JU.BossRow(1 + 6)
  check(rowFor6 and shown(rowFor6), "construction ratée : la liste montre ses boss à 640 × 480")
  if rowFor6 then click(rowFor6) end
  eq(JU.Model().bossKey, hy.bosses[6].key, "construction ratée : un boss se choisit dans la liste")
  local fN = nFrames
  for _ = 1, 10 do JU.Open("hyjal", hy.bosses[6].key, "loot") U.Refresh() end
  eq(nFrames, fN, "construction ratée : dix dessins de plus ne créent aucun cadre")
  -- Construction reportée par une rencontre : pas un échec, elle se fait à la fin du combat
  setWin(760)
  reloadNarrow()
  fire("ENCOUNTER_START", 1084, "Onyxia", 9, 40)
  setWin(640)
  JU.Open("hyjal", hy.bosses[3].key, "loot")
  check(not JN.Unavailable() and JN.Button() == nil, "rencontre : construction reportée, pas échouée")
  fire("ENCOUNTER_END", 1084, "Onyxia", 9, 40, 0)
  check(JN.Button() and shown(JN.Button()) and JN.Panel() and not JN.Unavailable() and JU.Narrow(), "fin de rencontre : la construction reportée s'achève")
  setWin(640)

  ------------------------------------------------------------------------------------------------------------------
  -- 15. Fix 4 : le chemin normal avec des cadres créés montrés (comme le client) : rien ne couvre la page avant un clic, le menu s'ouvre,
  -- choisit, se ferme ; une construction reportée par une rencontre ne montre rien pendant le combat
  ------------------------------------------------------------------------------------------------------------------
  local function nothingCovers(what)
    -- Seuls le bouton, le défilant et son corps (enfants du panneau caché) peuvent être montrés ; seuls le voile et le panneau (cachés)
    -- prennent la souris
    local sc, body = JN.Scroll(), scrolls[#scrolls] and scrolls[#scrolls].child
    check(not shown(JN.Scrim()) and not shown(JN.Panel()), what .. " : ni voile ni panneau montrés")
    check(not shown(JN.Rows().map) and #JN.Rows() == 0, what .. " : ni « Carte du raid » ni ligne de boss montrées")
    local bad = 0
    for _, f in ipairs(failAt.frames) do
      if f:IsShown() and f ~= JN.Button() and f ~= sc and f ~= body then bad = bad + 1 end
      if mouse[f] == true and f ~= JN.Scrim() and f ~= JN.Panel() then bad = bad + 1 end
    end
    eq(bad, 0, what .. " : aucun cadre du menu montré ni sensible à la souris hors du voile et du panneau cachés")
  end
  setWin(760)
  reloadNarrow()
  SIM_SHOWN_DEFAULT = true
  failAt = { n = math.huge, frames = {} }
  local e15 = errors()
  setWin(640)
  JU.Open("hyjal", hy.bosses[3].key, "loot")
  check(JN.Button() and shown(JN.Button()) and rawget(JN.Button(), "scripts").OnClick ~= nil, "montrés par défaut : le bouton du boss est montré et cliquable")
  check(not JN.Unavailable() and JU.Narrow() and not shown(view.col), "montrés par défaut : mise en page étroite")
  check(#failAt.frames >= 6, "montrés par défaut : la construction a créé ses cadres (" .. #failAt.frames .. ")")
  nothingCovers("montrés par défaut, page dessinée")
  click(JN.Button())
  check(JN.IsOpen() and shown(JN.Scrim()) and shown(JN.Panel()), "montrés par défaut : un clic ouvre le menu (voile et panneau montrés)")
  local rows15 = JN.Rows()
  check(shown(rows15.map) and rows15.map.name:GetText() == "Carte du raid", "montrés par défaut : « Carte du raid » montrée")
  eq(#rows15, 13, "montrés par défaut : 13 lignes de boss montrées")
  for i, bs in ipairs(hy.bosses) do
    local r = rows15[i]
    check(r and shown(r) and r.name:GetText() == bs.name and r.num:GetText() == tostring(i), "montrés par défaut : ligne " .. i .. " = « " .. i .. " " .. bs.name .. " »")
  end
  click(JN.Rows()[6])
  check(not JN.IsOpen() and not shown(JN.Scrim()) and not shown(JN.Panel()), "montrés par défaut : un choix ferme le menu (voile et panneau cachés)")
  eq(JU.Model().bossKey, hy.bosses[6].key, "montrés par défaut : la page montre le boss 6")
  eq(JN.Button().label:GetText(), "|cffe6bf576|r · Gharalis the Abyssal", "montrés par défaut : le bouton suit")
  click(JN.Button())
  check(JN.IsOpen() and shown(JN.Scrim()) and shown(JN.Panel()), "montrés par défaut : le menu se rouvre")
  rawget(JN.Scrim(), "scripts").OnMouseDown(JN.Scrim())
  check(not JN.IsOpen() and not shown(JN.Scrim()) and not shown(JN.Panel()), "montrés par défaut : un clic sur le voile ferme le menu")
  eq(JU.Model().bossKey, hy.bosses[6].key, "montrés par défaut : clic sur le voile, le boss n'a pas changé")
  eq(errors(), e15, "montrés par défaut : aucune erreur")
  -- Construction reportée par une rencontre, cadres montrés par défaut
  setWin(760)
  reloadNarrow()
  failAt = { n = math.huge, frames = {} }
  fire("ENCOUNTER_START", 1084, "Onyxia", 9, 40)
  setWin(640)
  JU.Open("hyjal", hy.bosses[3].key, "loot")
  check(JN.Button() == nil and JN.Panel() == nil and #failAt.frames == 0, "montrés par défaut, rencontre : rien de la mise en page étroite n'est créé ni visible (" .. #failAt.frames .. " cadres)")
  check(not JN.Unavailable(), "montrés par défaut, rencontre : reportée, pas ratée")
  fire("ENCOUNTER_END", 1084, "Onyxia", 9, 40, 0)
  check(JN.Button() and shown(JN.Button()) and not JN.IsOpen(), "montrés par défaut, fin de rencontre : bouton montré, menu fermé")
  nothingCovers("montrés par défaut, fin de rencontre")
  eq(errors(), e15, "montrés par défaut, rencontre : aucune erreur")
  failAt = nil
  SIM_SHOWN_DEFAULT = nil
  setWin(640)

  ------------------------------------------------------------------------------------------------------------------
  -- Fin
  ------------------------------------------------------------------------------------------------------------------
  CreateFrame = keep.CreateFrame
  rawset(view.page, "GetWidth", nil) rawset(view.sf, "GetWidth", nil) rawset(view.sf, "GetHeight", nil)
  for _, k in ipairs({ "IsInRaid", "GetNumGroupMembers", "GetRaidRosterInfo", "C_ChatInfo", "GetServerTime", "time", "InCombatLockdown",
    "UnitIsGroupLeader", "UnitIsGroupAssistant", "SendChatMessage", "GetInstanceInfo" }) do _G[k] = keep[k] end
  RA.Current, RA.test = keep.Current, keep.test
  ForeverRosterDB.journal, ForeverRosterDB.lang, ForeverRosterDB.journalLast, ForeverRosterDB.planEdits = keep.journal, keep.lang, keep.last, nil
  ForeverRosterDB.journalAutoOpen, ForeverRosterDB.tab = keep.auto, keep.tab
  ns.charDB().journalRun = keep.run
  for i = #RA.queue, 1, -1 do RA.queue[i] = nil end
  P.ResetSession()
  if U.IsOpen() then U.Toggle() end
  check(errors() == before, "aucune erreur Lua (Journal, 640 × 480)")
  assert(#failed == 0, "section 8 quindecies octies (Journal, 640 × 480) :\n  " .. table.concat(failed, "\n  "))
end
journalNarrow()

-- 8 duodecies. Partage compressé (1.7.4 : copie de Share.lua de Forever Roster, LibDeflate, Inflate.lua, préfixes
-- réservés de Raid.lua). Tournicoti (moi) est l'addon complet ; les autres joueurs sont soit la nouvelle version (même
-- fichier, mêmes fonctions de compression), soit l'ancienne (addon/tests/fixtures/Share-1.7.3.lua, celle de la 1.7.3),
-- qui n'écoute pas les préfixes réservés. Compressé entre nouvelles versions, en clair dès qu'une ancienne demande,
-- repli sur le clair si le compressé est illisible, « bombe » refusée, débit plafonné, rien en combat.
local function sharingZ()
  local G, RA, Sh = ns.Group, ns.Raid, ns.Share
  local LD = assert(LibStub("LibDeflate"), "LibDeflate chargée avec l'addon")
  local ME = "Tournicoti"
  local c = ns.charDB()
  local keep = { time = time, GetTime = GetTime, C_Timer = C_Timer, C_ChatInfo = C_ChatInfo, IsInGuild = IsInGuild, IsInRaid = IsInRaid,
    IsInGroup = IsInGroup, GetNumGroupMembers = GetNumGroupMembers, InCombatLockdown = InCombatLockdown, UnitAffectingCombat = UnitAffectingCombat,
    random = Sh.random, verify = ns.Crypto.VerifyRSA, groups = ForeverRosterDB.groups, lastLoad = ForeverRosterDB.lastLoad,
    noRecord = ForeverRosterDB.noRecord, signups = c.signups, raidLogs = ForeverRosterDB.raidLogs, handover = ForeverRosterDB.handover,
    greta = ForeverRosterDB.chars["Greta-Forever EU"], libstub = LibStub }
  ForeverRosterDB.groups, ForeverRosterDB.noRecord, c.signups, ForeverRosterDB.raidLogs, ForeverRosterDB.handover = {}, true, {}, {}, {}
  ForeverRosterDB.chars["Greta-Forever EU"] = nil
  local errorsBefore = errors()
  local clock = 1799000000
  local timers = {}
  local function schedule(delay, fn) timers[#timers + 1] = { at = clock + math.max(0, delay or 0), fn = fn } end
  local function advance(sec)
    local target = clock + sec
    while true do
      local best, bi
      for i, t in ipairs(timers) do if t.at <= target and (not best or t.at < best.at) then best, bi = t, i end end
      if not best then break end
      table.remove(timers, bi)
      clock = math.max(clock, best.at)
      best.fn()
    end
    clock = target
  end
  time = function() return math.floor(clock) end
  GetTime = function() return clock end
  C_Timer = { After = function(delay, fn) schedule(delay, fn) end, NewTicker = function() return {} end }
  Sh.random = function() return 0.5 end
  Sh.Reset()
  local S = { guild = true, raid = false, combat = false, lock = false }
  IsInGuild = function() return S.guild end
  IsInRaid = function() return S.raid end
  IsInGroup = function() return S.raid end
  GetNumGroupMembers = function() return S.raid and 10 or 0 end
  InCombatLockdown = function() return S.combat end
  UnitAffectingCombat = function() return S.combat end
  local function esc(v) return (tostring(v):gsub("%p", "%%%0")) end
  local function firstName(n) return (tostring(n):match("^[^%-%s]+")) or "" end
  local function isBulk(prefix) return prefix:match("^FRosterS[123]$") ~= nil end

  -- Canal simulé. Une ancienne version n'a pas enregistré les préfixes réservés : elle ne reçoit rien de ce qui y passe.
  local peers, mine, throttled = {}, {}, 0
  local function deliver(from, prefix, msg, dist, target)
    for _, cl in ipairs(peers) do
      if cl.name ~= from and (prefix == "FRoster" or cl.new) and ((dist == "GUILD" and cl.guild) or (dist == "RAID" and cl.raid) or (dist == "WHISPER" and cl.name == firstName(target))) then
        schedule(0.05, function() cl.Sh.OnMessage(from .. "-Forever EU", msg, dist) end)
      end
    end
    if (dist == "GUILD" and S.guild) or (dist == "RAID" and S.raid) or (dist == "WHISPER" and firstName(target) == ME and from ~= ME) then
      schedule(0.05, function() fire("CHAT_MSG_ADDON", prefix, msg, dist, from .. "-Forever EU") end)
    end
  end
  -- Le jeu, pour mes envois : 10 d'affilée puis 1 par seconde, pour chaque préfixe ; jamais d'octet nul
  local buckets = {}
  C_ChatInfo = { RegisterAddonMessagePrefix = function() return true end,
    SendAddonMessage = function(prefix, msg, dist, target)
      assert((prefix == "FRoster" or isBulk(prefix)) and #msg <= 255 and not msg:find("%z"), "message d'addon invalide sur " .. tostring(prefix))
      if S.lock then return 11 end
      local b = buckets[prefix] or { n = 10, at = clock }
      buckets[prefix] = b
      b.n = math.min(10, b.n + (clock - b.at)) b.at = clock
      if b.n < 1 then throttled = throttled + 1 return 3 end
      b.n = b.n - 1
      mine[#mine + 1] = { prefix = prefix, msg = msg, dist = dist, target = target, t = clock }
      deliver(ME, prefix, msg, dist, target)
      return 0
    end }
  local function pack(text) return LD:EncodeForWoWAddonChannel((LD:CompressDeflate(text, { level = 5 }))) end -- comme Group.lua
  local function peer(name, opts)
    opts = opts or {}
    local cl = { name = name, new = opts.new or false, guild = opts.guild ~= false, raid = opts.raid, groups = {}, applied = {}, sent = {}, bulk = {}, chars = opts.chars or { name } }
    local cns = { L = ns.L, N = ns.N, Crypto = ns.Crypto, SITE_KEYS = ns.SITE_KEYS, Inflate = ns.Inflate }
    assert(loadfile(cl.new and "addon/ForeverRoster/Share.lua" or "addon/tests/fixtures/Share-1.7.3.lua"))("ForeverRoster", cns)
    cl.Sh = cns.Share
    cl.Sh.random = function() return opts.rand or 0.5 end
    local adapter = {
      kind = "FRG",
      send = function(msg, dist, target)
        assert(#msg <= 255, "message de plus de 255 octets")
        cl.sent[#cl.sent + 1] = { msg = msg, dist = dist, target = target }
        deliver(name, "FRoster", msg, dist, target)
      end,
      blocks = function()
        local out = {}
        for id, g in pairs(cl.groups) do out[id] = { at = g.at, text = g.text } end
        return out
      end,
      apply = function(text, sender, dist)
        local i = cl.Sh.Parse(text, "FRG")
        cl.groups[i.group] = { at = i.at, text = text }
        cl.applied[#cl.applied + 1] = { group = i.group, at = i.at, from = sender, dist = dist, text = text }
        return true
      end,
      mine = function(list)
        for _, n in ipairs(list) do for _, m in ipairs(cl.chars) do if n == m then return true end end end
        return false
      end,
      notify = function() end,
    }
    if cl.new then
      adapter.pack = pack
      adapter.unpack = function(data)
        local raw = LD:DecodeForWoWAddonChannel(data)
        return raw and (ns.Inflate(raw, cl.Sh.MAX_LEN)) or nil
      end
      adapter.sendBulk = function(msg, dist)
        assert(#msg <= 255 and not msg:find("%z"), "morceau compressé invalide")
        cl.bulk[#cl.bulk + 1] = { msg = msg, dist = dist }
        if opts.mangle then msg = opts.mangle(msg, #cl.bulk) end
        -- Morceaux remis dans le désordre (opts.shuffle) : le dernier parti arrive le premier
        local prefix = "FRosterS" .. ((#cl.bulk - 1) % 3 + 1)
        if opts.shuffle then
          local delay = 2 - #cl.bulk * 0.01
          for _, x in ipairs(peers) do
            if x ~= cl and x.new and ((dist == "GUILD" and x.guild) or (dist == "RAID" and x.raid)) then schedule(delay, function() x.Sh.OnMessage(name .. "-Forever EU", msg, dist) end) end
          end
          schedule(delay, function() fire("CHAT_MSG_ADDON", prefix, msg, dist, name .. "-Forever EU") end)
        else
          deliver(name, prefix, msg, dist)
        end
      end
    end
    cl.Sh.Setup(adapter)
    peers[#peers + 1] = cl
    return cl
  end
  local function hold(cl, text) local i = cl.Sh.Parse(text, "FRG") cl.groups[i.group] = { at = i.at, text = text } end
  local function count(list, pattern, from, bulkOnly)
    local n = 0
    for i = from or 1, #list do
      if list[i].msg:find(pattern) and (bulkOnly == nil or (bulkOnly == isBulk(list[i].prefix or "FRoster"))) then n = n + 1 end
    end
    return n
  end
  local function myGroup(id) return ForeverRosterDB.groups[id] end
  local function journalHas(...)
    for _, e in ipairs(Sh.Journal()) do
      local ok = true
      for _, part in ipairs({ ... }) do if not e.text:find(part, 1, true) then ok = false end end
      if ok then return e end
    end
  end

  -- Clé simulée « test0001 » (somme de contrôle du texte canonique), comme la section 8 ter
  local function checksum(str)
    local a, b = 1, 0
    for i = 1, #str do a = (a + str:byte(i)) % 65521 b = (b + a) % 65521 end
    return "T" .. (b * 65536 + a) .. "=="
  end
  ns.SITE_KEYS.test0001 = { n = "00", e = 65537 }
  ns.Crypto.VerifyRSA = function(keyId, message, sig) return keyId == "test0001" and sig == checksum(message) end
  local seed = 7
  local function hexId() seed = (seed * 16807) % 2147483647 return ("%08x"):format(seed) end
  -- Bloc signé de `lines` lignes de patrons (identifiants au hasard : comme un vrai bloc, il ne se compresse qu'à moitié)
  local function block(group, at, lines, members)
    local t = { "FRG;1;" .. group .. ";" .. at .. ";Les Veilleurs" }
    for i = 1, lines do t[#t + 1] = "P;" .. (20000 + i) .. ";" .. hexId() .. "-" .. hexId() .. ";Alchimie;" .. (i % 7) .. ";Greta,Tournicoti" end
    t[#t + 1] = "M;" .. table.concat(members, ",")
    t[#t + 1] = "Z;test0001;" .. checksum(table.concat(t, "\n"))
    t[#t + 1] = "END;" .. lines
    return table.concat(t, "\n")
  end
  local G1 = "7d0c5a11-aaaa-4bbb-8ccc-000000000001"
  local MEMBERS = { "Greta", "Tournicoti", "Nova", "Vex", "Oldie", "Late", "Zia", "Kor", "Bomb", "Big" }
  local T1 = clock - 5000

  -- a. Deux nouvelles versions demandent : diffusion compressée, sur les préfixes réservés, d'un seul coup
  local nova, vex = peer("Nova", { new = true }), peer("Vex", { new = true, rand = 0.2 })
  local b1 = block(G1, T1, 75, MEMBERS)
  assert(#b1 > 3500 and #b1 < 6000, "bloc de la taille de celui de Flo : " .. #b1)
  assert(ns.UI.LoadFromSite(b1), "mes données, signées")
  advance(10)
  local info = Sh.Parse(myGroup(G1).text, "FRG")
  assert(count(mine, "^SHV;FRG;" .. esc(G1) .. ";" .. T1 .. ";" .. #info.shared .. ";" .. Sh.Print(info.canonical) .. "$") == 1, "annonce après le collage, avec l'empreinte des données (1.7.5)")
  assert(count(nova.sent, "^SHQ;" .. esc(G1) .. ";0;GUILD;z$") == 1 and count(vex.sent, "^SHQ;" .. esc(G1) .. ";0;GUILD;z$") == 1, "les nouvelles versions demandent avec « z »")
  local plain, zdata = Sh.Chunks(G1, T1, info.shared), pack(info.shared)
  local zlist = Sh.ChunksZ(G1, T1, zdata)
  assert(#zlist * 2 <= #plain + 1, ("deux fois moins de morceaux : %d compressés, %d en clair"):format(#zlist, #plain))
  assert(count(mine, "^SHZ;", 1, true) == #zlist and count(mine, "^SHD;") == 0 and count(mine, "^SHZ;", 1, false) == 0, "diffusion compressée seule, sur les préfixes réservés")
  local first, last, used = nil, nil, {}
  for _, m in ipairs(mine) do
    if m.msg:find("^SHZ;") then first, last = first or m.t, m.t used[m.prefix] = true assert(m.dist == "GUILD", "sur le canal de l'annonce") end
  end
  assert(last - first < 0.01, ("tous les morceaux partent d'un coup : %.2f s"):format(last - first))
  assert(used.FRosterS1 and used.FRosterS2 and used.FRosterS3, "répartis sur les trois préfixes")
  assert(#nova.applied == 1 and nova.applied[1].text == info.shared and nova.applied[1].from == "Tournicoti-Forever EU", "Nova : reçu, texte identique")
  assert(#vex.applied == 1 and vex.applied[1].text == info.shared, "Vex : reçu")
  assert(journalHas("diffusées sur GUILD", #zlist .. " morceau(x) compressé(s)", #zdata .. " octets au lieu de " .. #info.shared), "journal : diffusion compressée")
  assert(throttled == 0 and #RA.bulkQueue == 0 and #RA.lowQueue == 0, "file vide, sans refus du jeu")
  assert(RA.bulkStats.sent >= #zlist, "morceaux compressés comptés")
  assert(ns.UI.ShareDiagText():find(("Partage compressé : %d morceau(x) parti(s)"):format(RA.bulkStats.sent), 1, true), "/fr partage : morceaux compressés")

  -- b. Une nouvelle et une ancienne version demandent en même temps : diffusion en clair, lue par les deux
  advance(Sh.QUIET + 5)
  local T2 = T1 + 100
  local nova2, oldie = peer("Nova2", { new = true, chars = { "Nova" } }), peer("Oldie")
  assert(ns.UI.LoadFromSite(block(G1, T2, 75, MEMBERS)), "version suivante")
  local m1 = #mine
  advance(40) -- en clair : 22 morceaux, 4 d'affilée puis 1 par seconde
  info = Sh.Parse(myGroup(G1).text, "FRG")
  assert(count(oldie.sent, "^SHQ;" .. esc(G1) .. ";0;GUILD$") == 1 and count(nova2.sent, "^SHQ;" .. esc(G1) .. ";0;GUILD;z$") == 1, "une demande sans « z », une avec")
  assert(count(mine, "^SHD;" .. esc(G1) .. ";" .. T2 .. ";", m1 + 1) == #Sh.Chunks(G1, T2, info.shared) and count(mine, "^SHZ;", m1 + 1) == 0, "une ancienne version demande : en clair, une seule diffusion")
  advance(120)
  assert(#oldie.applied == 1 and oldie.applied[1].at == T2 and #nova2.applied == 1 and nova2.applied[1].at == T2, "reçu par l'ancienne et par la nouvelle")
  assert(nova.applied[#nova.applied].at == T2 and vex.applied[#vex.applied].at == T2, "et par ceux qui avaient l'ancienne version")

  -- c. Diffusion compressée, puis une ancienne version demande dans la minute : diffusion en clair pour elle
  advance(Sh.QUIET + 5)
  local T3 = T2 + 100
  assert(ns.UI.LoadFromSite(block(G1, T3, 75, MEMBERS)), "version suivante")
  -- Oldie n'entend pas cette annonce (déconnectée) : seules les nouvelles versions demandent
  oldie.guild = false
  m1 = #mine
  advance(12)
  info = Sh.Parse(myGroup(G1).text, "FRG")
  assert(count(mine, "^SHZ;" .. esc(G1) .. ";" .. T3 .. ";", m1 + 1, true) > 0 and count(mine, "^SHD;", m1 + 1) == 0, "que des nouvelles versions : compressé")
  oldie.guild = true
  local m2 = #mine
  fire("CHAT_MSG_ADDON", "FRoster", "SHQ;" .. G1 .. ";" .. T2 .. ";GUILD", "WHISPER", "Oldie-Forever EU")
  advance(40)
  assert(count(mine, "^SHD;" .. esc(G1) .. ";" .. T3 .. ";", m2 + 1) == #Sh.Chunks(G1, T3, info.shared), "l'ancienne version demande après coup : diffusion en clair")
  -- Une demande « z » juste après : déjà diffusé en clair il y a moins de 60 s, rien de plus
  m2 = #mine
  fire("CHAT_MSG_ADDON", "FRoster", "SHQ;" .. G1 .. ";" .. T2 .. ";GUILD;z", "WHISPER", "Nova-Forever EU")
  advance(5)
  assert(count(mine, "^SH[DZ];", m2 + 1) == 0 and journalHas("Demande SHQ de Nova", "ignorée", "diffusée il y a moins de 60 s"), "diffusée il y a moins de 60 s : pas de seconde diffusion")
  advance(120)
  assert(oldie.applied[#oldie.applied].at == T3, "l'ancienne version a reçu")

  -- d. Je reçois d'une nouvelle version, morceaux dans le désordre (l'ancienne version est déconnectée : sinon sa
  -- demande ferait diffuser en clair, comme en b)
  oldie.guild = false
  advance(Sh.QUIET + 5)
  local T4 = T3 + 100
  local zia = peer("Zia", { new = true, shuffle = true })
  local b4 = block(G1, T4, 75, MEMBERS)
  hold(zia, b4)
  m1 = #mine
  ns.Companion.Received()
  local refreshed = ns.Companion.LastRefresh()
  advance(1)
  zia.Sh.Announce("GUILD")
  advance(0.3)
  assert(count(mine, "^SHQ;" .. esc(G1) .. ";" .. T3 .. ";GUILD;z$", m1 + 1) == 1 and mine[#mine].target == "Zia-Forever EU", "ma demande, avec « z »")
  advance(10)
  assert(#zia.bulk > 5 and count(zia.sent, "^SHD;") == 0, "Zia diffuse en compressé")
  local g = myGroup(G1)
  assert(g.at == T4 and g.origin.from == "Zia" and Sh.Parse(g.text, "FRG").shared == Sh.Parse(b4, "FRG").shared, "reçu de Zia, dans le désordre, texte identique")
  assert(journalHas("Réception de", "morceau(x) compressé(s) attendu(s)"), "journal : réception compressée")
  -- 1.7.6 (lot C) : données reçues d'un joueur = actualisation faite pour Roster Companion (les 15 min repartent)
  assert(ns.Companion.LastRefresh() > refreshed, "données reçues : Roster Companion compte une actualisation")

  -- e. Compressé illisible (un morceau abîmé en route) : l'ancien format est redemandé, une fois, et arrive
  advance(Sh.QUIET + 5)
  local T5 = T4 + 100
  local kor = peer("Kor", { new = true, mangle = function(msg, i)
    if i ~= 3 then return msg end
    local head, body = msg:match("^(SHZ;[^;]+;%d+;%d+;%d+;)(.*)$")
    return head .. ("\255"):rep(#body)
  end })
  hold(kor, block(G1, T5, 75, MEMBERS))
  m1 = #mine
  kor.Sh.Announce("GUILD")
  advance(30)
  assert(count(mine, "^SHQ;" .. esc(G1) .. ";" .. T4 .. ";GUILD;z$", m1 + 1) == 1 and count(mine, "^SHQ;" .. esc(G1) .. ";" .. T4 .. ";GUILD$", m1 + 1) == 1, "demande avec « z », puis une seule demande en clair")
  assert(journalHas("Données compressées de", "illisibles", "ancien format redemandé"), "journal : compressé illisible")
  assert(count(kor.sent, "^SHD;" .. esc(G1) .. ";" .. T5 .. ";") > 0 and myGroup(G1).at == T5 and myGroup(G1).origin.from == "Kor", "reçu en clair")

  -- e bis. Compressé lisible mais faux (la compression de l'expéditeur a changé un mot : la signature ne tient plus) :
  -- refusé, puis redemandé en clair, où le vrai texte arrive
  advance(Sh.QUIET + 5)
  local T5b = T5 + 50
  local fal = peer("Fal", { new = true })
  hold(fal, block(G1, T5b, 75, MEMBERS))
  local setup = fal.Sh.Setup
  do
    -- Même adaptateur, compression fautive : le texte compressé n'est pas le texte signé
    local blocksOf = function() local out = {} for id, x in pairs(fal.groups) do out[id] = { at = x.at, text = x.text } end return out end
    setup({ kind = "FRG", blocks = blocksOf, apply = function() return true end, mine = function() return true end, notify = function() end,
      send = function(msg, dist, target) fal.sent[#fal.sent + 1] = { msg = msg, dist = dist, target = target } deliver("Fal", "FRoster", msg, dist, target) end,
      pack = function(text) return pack((text:gsub("Alchimie", "Alchimia", 1))) end,
      unpack = function() return nil end,
      sendBulk = function(msg, dist) fal.bulk[#fal.bulk + 1] = { msg = msg, dist = dist } deliver("Fal", "FRosterS2", msg, dist) end })
  end
  m1 = #mine
  fal.Sh.Announce("GUILD")
  advance(40)
  assert(#fal.bulk > 0 and count(mine, "^SHQ;" .. esc(G1) .. ";" .. T5 .. ";GUILD;z$", m1 + 1) == 1, "demande avec « z », réponse compressée")
  assert(journalHas("refusées (reçues de Fal)", "signature fausse") and count(mine, "^SHQ;" .. esc(G1) .. ";" .. T5 .. ";GUILD$", m1 + 1) == 1, "texte faux : refusé, puis redemandé en clair")
  assert(myGroup(G1).at == T5b and myGroup(G1).origin.from == "Fal", "le vrai texte est arrivé en clair")
  fal.guild = false -- déconnecté pour la suite (il ne sait pas lire le compressé : sa demande ferait diffuser en clair)

  -- f. « Bombe » : 8 Mo de zéros compressés, annoncés comme une version plus récente. Refusée tout de suite, sans erreur
  advance(Sh.QUIET + 5)
  local T6 = T5 + 100
  T5 = T5b -- ma version courante
  local bomb = pack(("\0"):rep(8 * 1024 * 1024))
  local bombList = Sh.ChunksZ(G1, T6, bomb)
  assert(#bomb < 25000 and #bombList < 150, "la bombe tient en " .. #bombList .. " messages")
  m1 = #mine
  local started = os.clock()
  for i, msg in ipairs(bombList) do fire("CHAT_MSG_ADDON", "FRosterS" .. (i % 3 + 1), msg, "GUILD", "Bomb-Forever EU") end
  assert(os.clock() - started < 1, ("bombe traitée en %.2f s"):format(os.clock() - started))
  assert(myGroup(G1).at == T5 and journalHas("Données compressées de", "reçues de Bomb"), "bombe refusée, mes données intactes")
  assert(count(mine, "^SHQ;" .. esc(G1) .. ";" .. T5 .. ";GUILD$", m1 + 1) == 1 and mine[#mine].target == "Bomb-Forever EU", "ancien format redemandé une fois")
  -- La même bombe une seconde fois : plus rien n'est demandé
  m1 = #mine
  for i, msg in ipairs(bombList) do fire("CHAT_MSG_ADDON", "FRosterS" .. (i % 3 + 1), msg, "GUILD", "Bomb-Forever EU") end
  assert(count(mine, "^SHQ;", m1 + 1) == 0, "seconde bombe : aucune demande")
  -- Un morceau compressé sur le préfixe ordinaire, ou autre chose qu'un morceau compressé sur un préfixe réservé : ignoré
  local buffers = 0
  for _ in pairs(Sh.State().rx) do buffers = buffers + 1 end
  fire("CHAT_MSG_ADDON", "FRoster", Sh.ChunksZ(G1, T6 + 1, pack(b4))[1], "GUILD", "Zia-Forever EU")
  fire("CHAT_MSG_ADDON", "FRosterS1", "SHV;FRG;" .. G1 .. ";" .. (T6 + 50) .. ";4000", "GUILD", "Zia-Forever EU")
  local after = 0
  for _ in pairs(Sh.State().rx) do after = after + 1 end
  assert(after == buffers and count(mine, "^SHQ;", m1 + 1) == 0, "mauvais préfixe : ignoré")
  advance(Sh.TIMEOUT * 9)

  -- g. Gros groupe (20 000 octets) : d'abord 4 000 octets d'affilée, puis 800 par seconde ; jamais de refus du jeu
  local T7 = T6 + 100
  local big = peer("Big", { new = true })
  local b7 = block(G1, T7, 370, MEMBERS)
  assert(#b7 > 19000 and #b7 < 24000, "gros bloc : " .. #b7)
  assert(ns.UI.LoadFromSite(b7), "gros bloc chargé")
  m1 = #mine
  throttled = 0
  advance(60)
  info = Sh.Parse(myGroup(G1).text, "FRG")
  zlist = Sh.ChunksZ(G1, T7, pack(info.shared))
  plain = Sh.Chunks(G1, T7, info.shared)
  assert(count(mine, "^SHZ;" .. esc(G1) .. ";" .. T7 .. ";", m1 + 1, true) == #zlist and count(mine, "^SHD;", m1 + 1) == 0, "gros bloc : compressé")
  local t0, tEnd, burstBytes, total, run, maxRun, lastPrefix = nil, nil, 0, 0, 0, 0, nil
  for i = m1 + 1, #mine do
    local m = mine[i]
    if m.msg:find("^SHZ;") then
      t0, tEnd = t0 or m.t, m.t
      total = total + #m.msg + 40
      if m.t - t0 < 0.01 then burstBytes = burstBytes + #m.msg + 40 end
    end
  end
  local took = tEnd - t0
  assert(burstBytes <= 4000 and burstBytes > 2500, "au plus 4 000 octets d'affilée : " .. burstBytes)
  assert(took >= (total - 4000) / 800 - 0.5 and took <= (total - 4000) / 800 + 3, ("ensuite 800 octets par seconde : %d octets en %.1f s"):format(total, took))
  assert(took < 16 and (#plain - 4) > took * 5, ("%d morceaux en %.1f s ; en clair : %d morceaux, %d s"):format(#zlist, took, #plain, #plain - 4))
  assert(throttled == 0, "le jeu n'a jamais eu à refuser : " .. throttled)
  assert(#big.applied == 1 and big.applied[1].text == info.shared, "gros bloc reçu, identique")

  -- h. En combat, puis jeu bloqué (combat de boss) : rien ne part, tout part ensuite
  advance(Sh.QUIET + 5)
  local T8 = T7 + 100
  assert(ns.UI.LoadFromSite(block(G1, T8, 75, MEMBERS)), "version suivante")
  S.combat = true
  m1 = #mine
  advance(20)
  assert(count(mine, "^SHZ;", m1 + 1) == 0 and #RA.bulkQueue + #RA.lowQueue > 0, "en combat : rien ne part")
  S.combat = false
  S.lock = true
  fire("PLAYER_REGEN_ENABLED")
  advance(20)
  assert(count(mine, "^SHZ;", m1 + 1) == 0, "jeu bloqué : rien ne part")
  S.lock = false
  advance(30)
  assert(count(mine, "^SHZ;" .. esc(G1) .. ";" .. T8 .. ";", m1 + 1, true) > 0 and #RA.bulkQueue == 0, "débloqué : la diffusion part")
  advance(60)
  assert(big.applied[#big.applied].at == T8 and nova.applied[#nova.applied].at == T8, "reçue après le combat")

  -- i. Sans LibDeflate (bibliothèque absente) : partage en clair, comme avant, même si seules des nouvelles versions
  -- demandent (l'ancienne est toujours déconnectée) ; et mes demandes ne disent plus « z »
  advance(Sh.QUIET + 5)
  local T9 = T8 + 100
  LibStub = nil
  assert(ns.UI.ShareDiagText():find("Partage compressé : impossible (LibDeflate absente)", 1, true), "/fr partage : bibliothèque absente")
  assert(ns.UI.LoadFromSite(block(G1, T9, 75, MEMBERS)), "version suivante")
  m1 = #mine
  advance(20)
  assert(count(nova.sent, "^SHQ;" .. esc(G1) .. ";" .. T8 .. ";GUILD;z$") == 1, "Nova demande avec « z »")
  assert(count(mine, "^SHD;" .. esc(G1) .. ";" .. T9 .. ";", m1 + 1) > 0 and count(mine, "^SHZ;", m1 + 1) == 0, "sans LibDeflate : en clair")
  advance(120)
  assert(nova.applied[#nova.applied].at == T9 and big.applied[#big.applied].at == T9, "reçue en clair par les nouvelles versions")
  local T10 = T9 + 100
  hold(nova, block(G1, T10, 75, MEMBERS))
  m1 = #mine
  local novaZ, novaD = #nova.bulk, #nova.sent
  nova.Sh.Announce("GUILD")
  advance(0.3)
  assert(count(mine, "^SHQ;" .. esc(G1) .. ";" .. T9 .. ";GUILD$", m1 + 1) == 1 and count(mine, "^SHQ;.*;z$", m1 + 1) == 0, "sans LibDeflate : ma demande sans « z »")
  advance(60)
  assert(#nova.bulk == novaZ and count(nova.sent, "^SHD;" .. esc(G1) .. ";" .. T10 .. ";", novaD + 1) > 0, "Nova me répond en clair")
  assert(myGroup(G1).at == T10 and myGroup(G1).origin.from == "Nova", "reçu en clair, sans LibDeflate")
  LibStub = keep.libstub
  advance(120)

  -- j. Un joueur fabrique des versions illisibles à la chaîne (un message chacune, groupes et dates tous différents) :
  -- une demande en clair pour chacune, jusqu'à Sh.Z_FAILS dans la session ; ensuite plus rien (ni demande, ni mémoire),
  -- et je ne lis plus que l'ancien format
  advance(Sh.QUIET + 5)
  local failsBefore = Sh.State().zFails
  assert(failsBefore == 3, "versions illisibles jusqu'ici (e, e bis, f) : " .. failsBefore)
  m1 = #mine
  for k = 1, 200 do
    fire("CHAT_MSG_ADDON", "FRosterS" .. (k % 3 + 1), ("SHZ;faux-%d;%d;1;1;%s"):format(k, T10 + k, ("\255"):rep(40)), "GUILD", "Bomb-Forever EU")
  end
  advance(Sh.TIMEOUT * 2)
  local st = Sh.State()
  local groupsFailed, buffersLeft = 0, 0
  for _ in pairs(st.zFailed) do groupsFailed = groupsFailed + 1 end
  for _ in pairs(st.rx) do buffersLeft = buffersLeft + 1 end
  assert(st.zFails == Sh.Z_FAILS, "versions illisibles comptées, pas plus que la limite : " .. st.zFails)
  assert(count(mine, "^SHQ;faux%-", m1 + 1) == Sh.Z_FAILS - failsBefore, "une demande en clair par version illisible, puis plus aucune : " .. count(mine, "^SHQ;faux%-", m1 + 1))
  assert(groupsFailed <= Sh.Z_FAILS and buffersLeft == 0, "mémoire bornée : " .. groupsFailed .. " groupes retenus")
  assert(journalHas("Format compressé coupé", Sh.Z_FAILS .. " versions illisibles"), "journal : format compressé coupé")
  assert(#RA.lowQueue == 0, "demandes parties")
  -- Une vraie version arrive ensuite : demandée sans « z », reçue en clair
  local T11 = T10 + 1000
  hold(nova, block(G1, T11, 75, MEMBERS))
  m1 = #mine
  novaZ, novaD = #nova.bulk, #nova.sent
  nova.Sh.Announce("GUILD")
  advance(0.3)
  assert(count(mine, "^SHQ;" .. esc(G1) .. ";" .. T10 .. ";GUILD$", m1 + 1) == 1, "format compressé coupé : ma demande sans « z »")
  advance(60)
  assert(#nova.bulk == novaZ and myGroup(G1).at == T11, "reçu en clair après la coupure")
  -- Mes diffusions, elles, restent compressées pour ceux qui le lisent
  advance(Sh.QUIET + 5)
  local T12 = T11 + 100
  assert(ns.UI.LoadFromSite(block(G1, T12, 75, MEMBERS)), "version suivante")
  m1 = #mine
  advance(20)
  assert(count(mine, "^SHZ;" .. esc(G1) .. ";" .. T12 .. ";", m1 + 1, true) > 0 and count(mine, "^SHD;", m1 + 1) == 0, "après la coupure : je diffuse toujours en compressé")
  advance(60)
  assert(nova.applied[#nova.applied].at == T12, "et Nova le reçoit")

  -- k. Mêmes données, dates différentes (1.7.5). La date d'un bloc est l'heure où le joueur l'a pris sur le site : deux
  -- joueurs qui chargent les mêmes données à quelques secondes d'écart ont deux « versions », et toute la guilde
  -- téléchargeait la seconde (relevé de Necko, 12/11). L'annonce porte maintenant une empreinte des données sans leur
  -- date : celui qui a déjà les mêmes ne demande rien, et ne répond pas à une annonce plus ancienne des mêmes données.
  for _, cl in ipairs(peers) do cl.guild = false end
  Sh.Reset() -- nouvelle session : le format compressé est de nouveau lu
  advance(Sh.QUIET + 5)
  local function redate(text, at)
    local body = (text:gsub("\nZ;[^\n]*\nEND;[^\n]*$", ""))
    body = (body:gsub("^(FRG;1;[^;]*;)%d+", "%1" .. at))
    return body .. "\nZ;test0001;" .. checksum(body) .. "\nEND;" .. text:match("\nEND;(%d+)$")
  end
  local printOf = function(text) return Sh.Print(Sh.Parse(text, "FRG").canonical) end
  local T20 = T12 + 1000
  local c20 = block(G1, T20, 75, MEMBERS)
  local c23 = redate(c20, T20 + 3)
  assert(Sh.Parse(c23, "FRG").at == T20 + 3 and Sh.Parse(c23, "FRG").shared ~= Sh.Parse(c20, "FRG").shared, "même bloc, daté 3 s plus tard")
  local print20 = printOf(c20)
  assert(#print20 == 8 and print20:match("^%x+$"), "empreinte : 8 caractères hexadécimaux : " .. tostring(print20))
  assert(printOf(c23) == print20, "mêmes données, autre date : même empreinte")
  assert(printOf(block(G1, T20, 75, MEMBERS)) ~= print20, "autres données : autre empreinte")
  local mira = peer("Mira", { new = true, chars = { "Nova" } })
  hold(mira, c23)
  assert(ns.UI.LoadFromSite(c20), "mes données")
  m1 = #mine
  advance(10)
  -- Mon annonce porte l'empreinte. Mira a les mêmes données, datées 3 s plus tard : elle ne répond pas par son annonce
  assert(count(mine, "^SHV;FRG;" .. esc(G1) .. ";" .. T20 .. ";%d+;" .. print20 .. "$", m1 + 1) == 1, "mon annonce porte l'empreinte")
  assert(count(mira.sent, "^SHV;") == 0 and count(mira.sent, "^SHQ;") == 0, "Mira : mêmes données, ni annonce en réponse ni demande")
  -- Mira annonce sa version, plus récente de 3 s : je n'ai rien à demander
  advance(Sh.QUIET + 5)
  m1 = #mine
  assert(mira.Sh.Announce("GUILD") == 1, "Mira annonce")
  advance(10)
  assert(count(mira.sent, "^SHV;FRG;" .. esc(G1) .. ";" .. (T20 + 3) .. ";%d+;" .. print20 .. "$") == 1, "l'annonce de Mira porte la même empreinte")
  assert(count(mine, "^SHQ;", m1 + 1) == 0 and count(mine, "^SHV;", m1 + 1) == 0 and myGroup(G1).at == T20, "mêmes données à une autre date : pas de demande")
  assert(journalHas("Annonce SHV de Mira", "mêmes données que les miennes"), "journal : mêmes données")
  -- Un joueur sans données : une seule demande, à la première annonce ; la seconde (mêmes données) ne lui fait rien demander
  local neo = peer("Neo", { new = true, chars = { "Vex" } })
  advance(Sh.QUIET + 5)
  assert(Sh.Announce("GUILD") == 1, "j'annonce")
  advance(20)
  assert(count(neo.sent, "^SHQ;" .. esc(G1) .. ";0;GUILD;z$") == 1 and #neo.applied == 1 and neo.applied[1].at == T20, "Neo : demandé et reçu une fois")
  advance(Sh.QUIET + 5)
  assert(mira.Sh.Announce("GUILD") == 1, "Mira annonce de nouveau")
  advance(20)
  assert(count(neo.sent, "^SHQ;") == 1 and #neo.applied == 1, "Neo : mêmes données chez Mira, pas de seconde demande")
  -- Une ancienne version (sans empreinte) qui a les mêmes données lit l'annonce malgré le champ en plus, et demande
  -- comme avant ; la diffusion passe sur le canal, tout le monde la prend au passage (elle ne coûte rien de plus)
  local vieux = peer("Vieux", { chars = { "Oldie" } })
  hold(vieux, c20)
  advance(Sh.QUIET + 5)
  assert(mira.Sh.Announce("GUILD") == 1, "Mira annonce")
  advance(60)
  assert(count(vieux.sent, "^SHQ;" .. esc(G1) .. ";" .. T20 .. ";GUILD$") == 1 and vieux.applied[#vieux.applied].at == T20 + 3, "ancienne version : annonce lue, demande comme avant")
  assert(myGroup(G1).at == T20 + 3 and count(mine, "^SHQ;", m1 + 1) == 0, "diffusion prise au passage, sans rien demander")
  -- Autres données, plus récentes : demandées (les empreintes diffèrent)
  local c30 = block(G1, T20 + 10, 75, MEMBERS)
  hold(mira, c30)
  advance(Sh.QUIET + 5)
  m1 = #mine
  assert(mira.Sh.Announce("GUILD") == 1, "Mira annonce d'autres données")
  advance(60)
  assert(count(mine, "^SHQ;" .. esc(G1) .. ";" .. (T20 + 3) .. ";GUILD", m1 + 1) == 1 and myGroup(G1).at == T20 + 10, "autres données : demandées et reçues")
  -- Annonce sans empreinte (ancienne version), mêmes données à une date plus récente : demandée, comme avant
  hold(vieux, redate(c30, T20 + 15))
  advance(Sh.QUIET + 5)
  m1 = #mine
  assert(vieux.Sh.Announce("GUILD") == 1, "l'ancienne version annonce")
  advance(60)
  assert(count(mine, "^SHQ;" .. esc(G1) .. ";" .. (T20 + 10) .. ";GUILD", m1 + 1) == 1 and myGroup(G1).at == T20 + 15, "annonce sans empreinte : demandée, comme avant")
  -- Empreinte mal formée (pas de l'hexadécimal, ou pas 8 caractères) : lue comme une annonce sans empreinte
  advance(Sh.TIMEOUT + 5)
  m1 = #mine
  fire("CHAT_MSG_ADDON", "FRoster", "SHV;FRG;" .. G1 .. ";" .. (T20 + 50) .. ";4000;zz" .. printOf(myGroup(G1).text), "GUILD", "Mira-Forever EU")
  fire("CHAT_MSG_ADDON", "FRoster", "SHV;FRG;" .. G1 .. ";" .. (T20 + 51) .. ";4000;" .. printOf(myGroup(G1).text):sub(1, 6), "GUILD", "Mira-Forever EU")
  fire("CHAT_MSG_ADDON", "FRoster", "SHV;FRG;" .. G1 .. ";" .. (T20 + 52) .. ";4000;" .. printOf(myGroup(G1).text) .. "0", "GUILD", "Mira-Forever EU")
  advance(1)
  assert(count(mine, "^SHQ;", m1 + 1) == 3, "empreinte mal formée : demandes comme sans empreinte : " .. count(mine, "^SHQ;", m1 + 1))
  -- La bonne empreinte, elle, arrête la demande, quelle que soit la date annoncée
  m1 = #mine
  fire("CHAT_MSG_ADDON", "FRoster", "SHV;FRG;" .. G1 .. ";" .. (T20 + 60) .. ";4000;" .. printOf(myGroup(G1).text), "GUILD", "Mira-Forever EU")
  advance(1)
  assert(count(mine, "^SHQ;", m1 + 1) == 0, "bonne empreinte : pas de demande")
  advance(Sh.TIMEOUT * 2)

  assert(errors() == errorsBefore, "aucune erreur Lua pendant le partage compressé")
  assert(#RA.bulkQueue == 0 and #RA.lowQueue == 0 and #RA.queue == 0, "files vides à la fin")
  time, GetTime, C_Timer, C_ChatInfo = keep.time, keep.GetTime, keep.C_Timer, keep.C_ChatInfo
  IsInGuild, IsInRaid, IsInGroup, GetNumGroupMembers, InCombatLockdown = keep.IsInGuild, keep.IsInRaid, keep.IsInGroup, keep.GetNumGroupMembers, keep.InCombatLockdown
  UnitAffectingCombat = keep.UnitAffectingCombat
  Sh.random, ns.Crypto.VerifyRSA = keep.random, keep.verify
  ns.SITE_KEYS.test0001 = nil
  ForeverRosterDB.groups, ForeverRosterDB.lastLoad, ForeverRosterDB.noRecord, ForeverRosterDB.share = keep.groups, keep.lastLoad, keep.noRecord, nil
  ForeverRosterDB.raidLogs, ForeverRosterDB.handover = keep.raidLogs, keep.handover
  ForeverRosterDB.chars["Greta-Forever EU"] = keep.greta
  c.signups = keep.signups
  Sh.Reset()
end
sharingZ()

-- 8 duodecies bis. Le bloc du Journal (FRJ) partagé entre joueurs, à côté de celui de la guilde (FRG) : même préfixe,
-- mêmes files, deux instances de Share.lua (ns.Share, ns.ShareJ). Vraies signatures du site (sample.frj et sample.frg,
-- clé de test). Reçu, vérifié, un de mes persos dans M : appliqué par J.Load ; falsifié ou pas membre : refusé ; une
-- ancienne version (1.7.3) n'applique rien du Journal et échange toujours le bloc de la guilde ; les deux blocs d'un même
-- joueur se demandent l'un après l'autre.
local function sharingJ()
  local RA, Sh, Sj, J = ns.Raid, ns.Share, ns.ShareJ, ns.Journal
  local LD = assert(LibStub("LibDeflate"), "LibDeflate chargée avec l'addon")
  local ME = "Tournicoti"
  local c = ns.charDB()
  assert(Sj and Sj ~= Sh and Sj.CODES.q == "SJQ" and Sh.CODES.q == "SHQ", "ns.ShareJ : une seconde instance, à côté de ns.Share")
  local keep = { time = time, GetTime = GetTime, C_Timer = C_Timer, C_ChatInfo = C_ChatInfo, IsInGuild = IsInGuild, IsInRaid = IsInRaid,
    IsInGroup = IsInGroup, GetNumGroupMembers = GetNumGroupMembers, InCombatLockdown = InCombatLockdown, UnitAffectingCombat = UnitAffectingCombat,
    random = Sh.random, randomJ = Sj.random, groups = ForeverRosterDB.groups, lastLoad = ForeverRosterDB.lastLoad, noRecord = ForeverRosterDB.noRecord,
    signups = c.signups, raidLogs = ForeverRosterDB.raidLogs, handover = ForeverRosterDB.handover, journal = ForeverRosterDB.journal,
    greta = ForeverRosterDB.chars["Greta-Forever EU"] }
  ForeverRosterDB.groups, ForeverRosterDB.noRecord, c.signups, ForeverRosterDB.raidLogs, ForeverRosterDB.handover = {}, true, {}, {}, {}
  ForeverRosterDB.journal = {}
  ForeverRosterDB.chars["Greta-Forever EU"] = nil
  local errorsBefore = errors()
  local clock = 1794000000 + 2 * 3600
  local timers = {}
  local function schedule(delay, fn) timers[#timers + 1] = { at = clock + math.max(0, delay or 0), fn = fn } end
  local function advance(sec)
    local target = clock + sec
    while true do
      local best, bi
      for i, t in ipairs(timers) do if t.at <= target and (not best or t.at < best.at) then best, bi = t, i end end
      if not best then break end
      table.remove(timers, bi)
      clock = math.max(clock, best.at)
      best.fn()
    end
    clock = target
  end
  time = function() return math.floor(clock) end
  GetTime = function() return clock end
  C_Timer = { After = function(delay, fn) schedule(delay, fn) end, NewTicker = function() return {} end }
  Sh.random = function() return 0.5 end
  Sj.random = function() return 0.5 end
  Sh.Reset() Sj.Reset()
  local S = { guild = true, raid = false }
  IsInGuild = function() return S.guild end
  IsInRaid = function() return S.raid end
  IsInGroup = function() return S.raid end
  GetNumGroupMembers = function() return S.raid and 10 or 0 end
  InCombatLockdown = function() return false end
  UnitAffectingCombat = function() return false end
  local function esc(v) return (tostring(v):gsub("%p", "%%%0")) end
  local function firstName(n) return (tostring(n):match("^[^%-%s]+")) or "" end
  local function isBulk(prefix) return prefix:match("^FRosterS[123]$") ~= nil end

  -- Canal simulé (comme la section 8 duodecies) : un joueur reçoit le message dans l'instance FRG et dans l'instance FRJ,
  -- chacune ne gardant que le sien ; une ancienne version n'a que l'ancien Share.lua et n'écoute pas les préfixes réservés
  local peers, mine = {}, {}
  -- Une version publiée (1.7.3, 1.11.0) ne voit que ce que son Raid.lua lui remet : SHV, SHQ, SHD et SHW sur le préfixe
  -- FRoster, SHZ sur les préfixes réservés (1.11.0 seulement) ; tout autre code est jeté sans rien lire
  local function hear(cl, from, msg, dist, prefix)
    local who, code = from .. "-Forever EU", msg:sub(1, 4)
    if cl.release then
      cl.offered[code] = (cl.offered[code] or 0) + 1 -- ce que le jeu lui livre (avant le tri de son Raid.lua)
      if isBulk(prefix) then
        if cl.release == "1.11.0" and code == "SHZ;" then cl.Sh.OnMessage(who, msg, dist) end
      elseif code == "SHV;" or code == "SHQ;" or code == "SHD;" or code == "SHW;" then
        cl.Sh.OnMessage(who, msg, dist)
      end
      return
    end
    cl.Sh.OnMessage(who, msg, dist)
    if cl.ShJ then cl.ShJ.OnMessage(who, msg, dist) end
  end
  local function deliver(from, prefix, msg, dist, target)
    for _, cl in ipairs(peers) do
      if cl.name ~= from and (prefix == "FRoster" or cl.new or cl.release == "1.11.0") and ((dist == "GUILD" and cl.guild) or (dist == "RAID" and cl.raid) or (dist == "WHISPER" and cl.name == firstName(target))) then
        schedule(0.05, function() hear(cl, from, msg, dist, prefix) end)
      end
    end
    if (dist == "GUILD" and S.guild) or (dist == "RAID" and S.raid) or (dist == "WHISPER" and firstName(target) == ME and from ~= ME) then
      schedule(0.05, function() fire("CHAT_MSG_ADDON", prefix, msg, dist, from .. "-Forever EU") end)
    end
  end
  local buckets = {}
  C_ChatInfo = { RegisterAddonMessagePrefix = function() return true end,
    SendAddonMessage = function(prefix, msg, dist, target)
      assert((prefix == "FRoster" or isBulk(prefix)) and #msg <= 255 and not msg:find("%z"), "message d'addon invalide sur " .. tostring(prefix))
      local b = buckets[prefix] or { n = 10, at = clock }
      buckets[prefix] = b
      b.n = math.min(10, b.n + (clock - b.at)) b.at = clock
      if b.n < 1 then return 3 end
      b.n = b.n - 1
      mine[#mine + 1] = { prefix = prefix, msg = msg, dist = dist, target = target, t = clock }
      deliver(ME, prefix, msg, dist, target)
      return 0
    end }
  local function pack(text) return LD:EncodeForWoWAddonChannel((LD:CompressDeflate(text, { level = 5 }))) end
  local function peer(name, opts)
    opts = opts or {}
    -- release : "1.7.3" ou "1.11.0" (le Share.lua publié, addon/tests/fixtures) ; sans lui, la version d'ici (1.12.1)
    local cl = { name = name, new = opts.new or false, release = opts.release, guild = opts.guild ~= false, raid = opts.raid, groups = {}, applied = {},
      jgroups = {}, japplied = {}, sent = {}, jsent = {}, jbulk = {}, offered = {}, chars = opts.chars or { name } }
    local zcap = cl.new or cl.release == "1.11.0" -- lit et écrit le format compressé
    local cns = { L = ns.L, N = ns.N, Crypto = ns.Crypto, SITE_KEYS = ns.SITE_KEYS, Inflate = ns.Inflate }
    local file = cl.release == "1.11.0" and "addon/tests/fixtures/Share-1.11.0.lua" or cl.new and "addon/ForeverRoster/Share.lua" or "addon/tests/fixtures/Share-1.7.3.lua"
    assert(loadfile(file))("ForeverRoster", cns)
    cl.Sh = cns.Share
    cl.Sh.random = function() return opts.rand or 0.5 end
    local function member(list)
      for _, n in ipairs(list) do for _, m in ipairs(cl.chars) do if n == m then return true end end end
      return false
    end
    cl.Sh.Setup({
      kind = "FRG",
      send = function(msg, dist, target) cl.sent[#cl.sent + 1] = { msg = msg, dist = dist, target = target } deliver(name, "FRoster", msg, dist, target) end,
      blocks = function() local out = {} for id, g in pairs(cl.groups) do out[id] = { at = g.at, text = g.text } end return out end,
      apply = function(text, sender, dist)
        local i = cl.Sh.Parse(text, "FRG")
        cl.groups[i.group] = { at = i.at, text = text }
        cl.applied[#cl.applied + 1] = { group = i.group, at = i.at, from = sender, dist = dist, text = text }
        return true
      end,
      mine = member,
      notify = function() end,
      pack = zcap and pack or nil,
      unpack = zcap and function(data) local raw = LD:DecodeForWoWAddonChannel(data) return raw and (ns.Inflate(raw, cl.Sh.MAX_LEN)) or nil end or nil,
      sendBulk = zcap and function(msg, dist) deliver(name, "FRosterS1", msg, dist) end or nil,
    })
    if cl.new then
      cl.ShJ = cns.ShareJ
      cl.ShJ.random = function() return opts.rand or 0.5 end
      cl.ShJ.Setup({
        kind = "FRJ",
        send = function(msg, dist, target) cl.jsent[#cl.jsent + 1] = { msg = msg, dist = dist, target = target } deliver(name, "FRoster", msg, dist, target) end,
        blocks = function() local out = {} for id, g in pairs(cl.jgroups) do out[id] = { at = g.at, text = g.text } end return out end,
        apply = function(text, sender, dist)
          local i = cl.ShJ.Parse(text, "FRJ")
          cl.jgroups[i.group] = { at = i.at, text = text }
          cl.japplied[#cl.japplied + 1] = { group = i.group, at = i.at, from = sender, dist = dist, text = text }
          return true
        end,
        mine = member,
        notify = function() end,
        pack = not opts.jplain and pack or nil, -- jplain : sans compression, il diffuse le Journal en clair (SJD)
        unpack = not opts.jplain and function(data) local raw = LD:DecodeForWoWAddonChannel(data) return raw and (ns.Inflate(raw, cl.ShJ.MAX_LEN)) or nil end or nil,
        sendBulk = not opts.jplain and function(msg, dist) cl.jbulk[#cl.jbulk + 1] = msg deliver(name, "FRosterS2", msg, dist) end or nil,
      })
    end
    peers[#peers + 1] = cl
    return cl
  end
  local function count(list, pattern, from)
    local n = 0
    for i = from or 1, #list do if list[i].msg:find(pattern) then n = n + 1 end end
    return n
  end
  local function journalHas(...)
    for _, e in ipairs(Sh.Journal()) do
      local ok = true
      for _, part in ipairs({ ... }) do if not e.text:find(part, 1, true) then ok = false end end
      if ok then return e end
    end
  end

  assert(loadfile("addon/tests/fixtures/SiteKeyTest.lua"))("ForeverRoster", ns) -- la clé de test du site : les vraies signatures de sample.*
  local function slurp(path) local f = assert(io.open(path)) local t = f:read("*a") f:close() return t end
  local FRJ = slurp("addon/tests/sample.frj")
  local FRG1 = (slurp("addon/tests/sample.frg") .. "\n"):match("(FRG;.-\nEND;%d+)")
  local jinfo, ginfo = Sj.Parse(FRJ, "FRJ"), Sh.Parse(FRG1, "FRG")
  assert(Sj.Verify(FRJ, "FRJ") and Sh.Verify(FRG1, "FRG") and jinfo.group == ginfo.group, "sample.frj et sample.frg : vraies signatures, même groupe")
  local G1, AT = jinfo.group, jinfo.at
  local function journalBlock() return ForeverRosterDB.journal[G1] end
  local function reset() ForeverRosterDB.journal = {} ForeverRosterDB.groups = {} advance(Sh.QUIET + Sh.TIMEOUT) Sh.Reset() Sj.Reset() end

  -- 1. Gorrak détient le Journal, annonce sur le raid : je le demande (chuchoté, SJQ), je le reçois, la signature
  -- est vérifiée, J.Data() se remplit ; rien du bloc de la guilde ne bouge
  S.guild, S.raid = false, true
  local gorrak = peer("Gorrak", { new = true, raid = true, guild = false })
  gorrak.jgroups[G1] = { at = AT, text = jinfo.shared }
  assert(gorrak.ShJ.Announce("RAID") == 1 and gorrak.Sh.Announce("RAID") == 0, "Gorrak annonce son Journal, et rien pour la guilde")
  advance(40)
  assert(count(gorrak.jsent, "^SHV;FRJ;" .. esc(G1) .. ";" .. AT .. ";") == 1, "annonce SHV de sorte FRJ")
  assert(count(mine, "^SJQ;" .. esc(G1) .. ";0;RAID;z$") == 1 and count(mine, "^SHQ;" .. esc(G1)) == 0, "ma demande : code SJQ, un seul, aucune pour le bloc de la guilde")
  local blk = journalBlock()
  assert(blk and blk.at == AT and blk.text == jinfo.shared, "le bloc signé est rangé, avec son texte signé")
  assert(blk.origin and blk.origin.how == "partage" and blk.origin.from == "Gorrak", "origine : reçu par le partage, de Gorrak")
  assert(next(J.Data().edits) ~= nil or next(J.Data().plans) ~= nil, "J.Data() rempli")
  assert(next(ForeverRosterDB.groups) == nil and #gorrak.applied == 0, "le bloc de la guilde n'a pas bougé")
  assert(journalHas("[FRJ]", "appliquées"), "journal du partage : ligne du Journal")
  -- Un second joueur qui a déjà tout n'est pas redemandé ; Gorrak, de son côté, ne reçoit rien de moi (mêmes données)
  advance(Sh.QUIET + 5)
  local m1 = #mine
  assert(Sj.Announce("RAID") == 1, "j'annonce à mon tour mon bloc reçu (signé)")
  advance(20)
  assert(count(gorrak.jsent, "^SHQ") == 0 and #gorrak.japplied == 0 and count(mine, "^SHQ", m1 + 1) == 0, "mêmes données : rien à demander")

  -- 2. Bloc falsifié (un octet changé, signature d'origine) : refusé, rien rangé
  reset()
  local forged = FRJ:gsub("Gorrak tient", "Gorrak tiens", 1)
  local fi = Sj.Parse(forged, "FRJ")
  assert(fi and fi.shared and not Sj.Verify(forged, "FRJ"), "bloc falsifié : signature fausse")
  for _, m in ipairs(Sj.Chunks(G1, AT, fi.shared)) do fire("CHAT_MSG_ADDON", "FRoster", m, "RAID", "Orvane-Forever EU") end
  advance(5)
  assert(journalBlock() == nil, "falsifié : rien rangé")
  assert(journalHas("[FRJ]", "refusées (reçues de Orvane)", "signature fausse"), "journal : refusé, signature fausse")

  -- 3. Je ne suis dans aucun M : refusé (Vex, lui, n'est pas dans M non plus)
  reset()
  local vex = peer("Vex", { new = true, raid = true, guild = false, chars = { "Vex" } })
  gorrak.japplied = {}
  advance(Sh.QUIET + 5)
  assert(gorrak.ShJ.Announce("RAID") == 1, "Gorrak annonce de nouveau")
  advance(40)
  assert(#vex.japplied == 0 and vex.jgroups[G1] == nil, "Vex n'est dans aucun M : refusé")
  assert(count(vex.jsent, "^SJQ;" .. esc(G1) .. ";0;RAID") == 1, "(Vex avait demandé, sans savoir : il n'a pas encore le bloc)")
  assert(journalBlock() and journalBlock().at == AT, "moi, membre : reçu")

  -- 4. Une ancienne version (1.7.3) entend les messages du Journal : rien appliqué ; elle échange le bloc de la guilde
  -- avec un joueur récent qui détient les deux blocs (même identifiant de groupe) ; les deux se demandent l'un après l'autre
  reset()
  S.guild, S.raid = true, false
  local oldie = peer("Oldie", { release = "1.7.3", chars = { "Oldie", "Tournicoti" } })
  local nova = peer("Nova", { new = true })
  nova.groups[G1] = { at = ginfo.at, text = ginfo.shared }
  nova.jgroups[G1] = { at = AT, text = jinfo.shared }
  m1 = #mine
  assert(nova.Sh.Announce("GUILD") == 1 and nova.ShJ.Announce("GUILD") == 1, "Nova annonce les deux blocs")
  advance(120)
  assert(#oldie.japplied == 0 and #oldie.sent >= 1 and count(oldie.sent, "^SJQ;") == 0, "l'ancienne version ne demande rien du Journal")
  assert(#oldie.applied == 1 and oldie.applied[1].group == G1 and oldie.applied[1].text == ginfo.shared and oldie.applied[1].from == "Nova-Forever EU", "…et échange le bloc de la guilde")
  assert(ForeverRosterDB.groups[G1] and ForeverRosterDB.groups[G1].at == ginfo.at, "moi : le bloc de la guilde reçu")
  assert(journalBlock() and journalBlock().at == AT and journalBlock().origin.from == "Nova", "moi : le Journal aussi, de Nova")
  local tG, tJ, tApplied
  for i = m1 + 1, #mine do
    local m = mine[i]
    if m.msg:find("^SHQ;" .. esc(G1)) then tG = tG or m.t end
    if m.msg:find("^SJQ;" .. esc(G1)) then tJ = tJ or m.t end
  end
  for _, e in ipairs(Sh.Journal()) do if e.text:find("^Données de .* appliquées") then tApplied = e.t end end
  assert(tG and tJ and tApplied and tJ > tG and tJ >= tApplied, ("le Journal est demandé après le bloc de la guilde : %s, %s, %s"):format(tostring(tG), tostring(tJ), tostring(tApplied)))
  assert(count(mine, "^SJQ;" .. esc(G1), m1 + 1) == 1 and count(mine, "^SHQ;" .. esc(G1), m1 + 1) == 1, "une demande de chaque")
  -- Un message du Journal ne touche pas l'instance de la guilde, et inversement
  assert(#nova.japplied == 0 and #nova.applied == 0, "Nova n'a rien reçu de plus")

  -- 5. Un joueur en 1.11.0 (le Share.lua publié, avec ses préfixes réservés et son format compressé) entend annoncer et
  -- diffuser le Journal : il n'envoie rien, ne garde rien en mémoire, ne note rien et ne compte aucun échec de décompression ;
  -- l'expéditeur ne diffuse le Journal qu'une fois, compressé. Le bloc de la guilde, lui, passe toujours dans les deux sens
  reset()
  local FRG2 = (slurp("addon/tests/sample.frg") .. "\n"):match("FRG;.-\nEND;%d+.-\n(FRG;.-\nEND;%d+)")
  local g2info = Sh.Parse(FRG2, "FRG")
  assert(g2info and g2info.group ~= G1 and Sh.Verify(FRG2, "FRG"), "sample.frg : second groupe")
  local rel = peer("Rel", { release = "1.11.0", chars = { "Thalwen", "Brindille" } })
  local sela = peer("Sela", { new = true, chars = { "Tournicoti", "Brindille" } })
  sela.jgroups[G1] = { at = AT, text = jinfo.shared }
  m1 = #mine
  assert(sela.ShJ.Announce("GUILD") == 1, "Sela annonce le Journal sur la guilde")
  advance(120)
  assert(journalBlock() and journalBlock().at == AT and journalBlock().origin.from == "Sela", "moi : le Journal reçu de Sela")
  local st = rel.Sh.State()
  assert(#rel.sent == 0, "1.11.0 : rien envoyé (ni chuchotement ni demande) : " .. #rel.sent .. " " .. tostring(rel.sent[1] and rel.sent[1].msg))
  assert(next(st.rx) == nil and next(st.asked) == nil and next(st.askedEmpty) == nil, "1.11.0 : rien en cours de réception, aucune demande")
  assert(st.zFails == 0 and #rel.Sh.Journal() == 0 and #rel.applied == 0, "1.11.0 : aucun échec de décompression, rien noté dans son journal du partage, rien appliqué")
  assert(count(sela.jsent, "^S[HJ]D;") == 0 and #sela.jbulk > 0, "Sela diffuse le Journal compressé seulement")
  local firsts = 0
  for _, m in ipairs(sela.jbulk) do if m:find("^S[HJ]Z;[^;]+;" .. AT .. ";1;") then firsts = firsts + 1 end end
  assert(firsts == 1, "…une seule fois : " .. firsts)
  -- Le bloc de la guilde entre la 1.11.0 et la nouvelle version, dans les deux sens
  sela.groups[G1] = { at = ginfo.at, text = ginfo.shared }
  rel.groups[g2info.group] = { at = g2info.at, text = g2info.shared }
  advance(Sh.QUIET + 5)
  assert(sela.Sh.Announce("GUILD") == 1 and rel.Sh.Announce("GUILD") == 1, "Sela et Rel annoncent leur bloc de la guilde")
  advance(120)
  assert(#rel.applied == 1 and rel.applied[1].group == G1 and rel.applied[1].text == ginfo.shared and rel.applied[1].from == "Sela-Forever EU", "1.11.0 : reçoit le bloc de la guilde de la nouvelle version")
  assert(#sela.applied == 1 and sela.applied[1].group == g2info.group and sela.applied[1].text == g2info.shared and sela.applied[1].from == "Rel-Forever EU", "la nouvelle version reçoit celui de la 1.11.0")
  assert(rel.Sh.State().zFails == 0 and #sela.japplied == 0 and #rel.jgroups == 0, "…sans que le Journal s'en mêle")

  -- 6. Le Journal diffusé en clair (SJD) devant les anciennes versions : la 1.7.3 et la 1.11.0 le reçoivent du jeu, leur
  -- Raid.lua le jette ; elles n'envoient rien, ne gardent rien et ne notent rien
  reset()
  local brut = peer("Brut", { new = true, jplain = true })
  local neuf = peer("Neuf", { new = true, chars = { "Thalwen" } })
  brut.jgroups[G1] = { at = AT, text = jinfo.shared }
  local sent0, log0 = { oldie = #oldie.sent, rel = #rel.sent }, { oldie = #oldie.Sh.Journal(), rel = #rel.Sh.Journal() }
  assert(brut.ShJ.Announce("GUILD") == 1, "Brut annonce le Journal")
  advance(120)
  assert(neuf.jgroups[G1] and neuf.jgroups[G1].at == AT and count(brut.jsent, "^SJD;") > 3, "Neuf reçoit le Journal en clair (SJD)")
  assert((oldie.offered["SJD;"] or 0) > 3 and (rel.offered["SJD;"] or 0) > 3, "les deux anciennes versions reçoivent les morceaux en clair")
  assert(#oldie.sent == sent0.oldie and #rel.sent == sent0.rel, "…et n'envoient rien")
  assert(#oldie.Sh.Journal() == log0.oldie and #rel.Sh.Journal() == log0.rel and next(oldie.Sh.State().rx) == nil and next(rel.Sh.State().rx) == nil, "…ne notent ni ne gardent rien")
  assert(rel.Sh.State().zFails == 0 and oldie.Sh.State().zFails == nil or oldie.Sh.State().zFails == 0, "…aucun échec de décompression")

  assert(errors() == errorsBefore, "aucune erreur Lua pendant le partage du Journal")
  advance(Sh.TIMEOUT * 2)
  assert(#RA.bulkQueue == 0 and #RA.lowQueue == 0 and #RA.queue == 0, "files vides à la fin")
  time, GetTime, C_Timer, C_ChatInfo = keep.time, keep.GetTime, keep.C_Timer, keep.C_ChatInfo
  IsInGuild, IsInRaid, IsInGroup, GetNumGroupMembers, InCombatLockdown = keep.IsInGuild, keep.IsInRaid, keep.IsInGroup, keep.GetNumGroupMembers, keep.InCombatLockdown
  UnitAffectingCombat = keep.UnitAffectingCombat
  Sh.random, Sj.random = keep.random, keep.randomJ
  ForeverRosterDB.groups, ForeverRosterDB.lastLoad, ForeverRosterDB.noRecord, ForeverRosterDB.share = keep.groups, keep.lastLoad, keep.noRecord, nil
  ForeverRosterDB.raidLogs, ForeverRosterDB.handover, ForeverRosterDB.journal = keep.raidLogs, keep.handover, keep.journal
  ForeverRosterDB.chars["Greta-Forever EU"] = keep.greta
  c.signups = keep.signups
  Sh.Reset() Sj.Reset()
end
sharingJ()

-- 9. Aller-retour avec Roster Companion (lancé par le test Rust de l'appli : RC_HELPER = son exécutable).
-- L'addon écrit sa sauvegarde, l'appli (Rust) la lit et écrit ForeverRoster_Data, l'addon relit ce fichier.
local helper = os.getenv("RC_HELPER")
if helper and helper ~= "" then
  local function esc(str) return (str:gsub("\\", "\\\\"):gsub("\"", "\\\""):gsub("\n", "\\n"):gsub("\r", "\\r")) end
  -- Sauvegarde au format du jeu : ["clé"] = valeur, tableaux suivis de « -- [n] »
  local function ser(v, out, depth)
    local t = type(v)
    if t == "string" then out[#out + 1] = "\"" .. esc(v) .. "\""
    elseif t == "number" or t == "boolean" then out[#out + 1] = tostring(v)
    elseif t == "table" then
      out[#out + 1] = "{\n"
      local n = #v
      for i = 1, n do ser(v[i], out, depth + 1) out[#out + 1] = ", -- [" .. i .. "]\n" end
      local keys = {}
      for k in pairs(v) do if not (type(k) == "number" and k >= 1 and k <= n and k % 1 == 0) then keys[#keys + 1] = k end end
      table.sort(keys, function(a, b) return tostring(a) < tostring(b) end)
      for _, k in ipairs(keys) do
        out[#out + 1] = "[" .. (type(k) == "string" and ("\"" .. esc(k) .. "\"") or tostring(k)) .. "] = "
        ser(v[k], out, depth + 1)
        out[#out + 1] = ",\n"
      end
      out[#out + 1] = "}"
    else out[#out + 1] = "nil" end
  end
  -- Quelque chose à envoyer : le perso et un bilan du chef de raid repassent « non envoyés »
  ForeverRosterDB.chars["Tournicoti-Forever EU"].sentSig = nil
  local logId
  for id, log in pairs(ForeverRosterDB.raidLogs) do if next(log.people) then log.sentAt = nil log.given = 1 logId = id end end
  assert(logId, "un bilan à envoyer")
  -- Relève de la guilde (section 8 quinquies) dans la sauvegarde, à renvoyer : un bloc « frl » dans la boîte d'envoi (1.6.2)
  local guildKey = "Les Veilleurs-Forever EU-Horde"
  local guild = ForeverRosterDB.guilds and ForeverRosterDB.guilds[guildKey]
  assert(guild and guild.roster and ForeverRosterDB.chars["Tournicoti-Forever EU"].levels, "relève de la guilde dans la sauvegarde")
  guild.sentSig = nil
  -- Une inscription faite en jeu par Greta, confiée à Tournicoti (officier) : une ligne V dans son bloc (Relay.lua, 1.6.3)
  local relayRaid = "6a0f3c1e-0000-4000-8000-0000000000c1"
  ForeverRosterDB.relayed = { ["greta|" .. relayRaid] = { group = "6a0f3c1e-0000-4000-8000-0000000000c0", raid = relayRaid, status = "late",
    at = time() - 60, name = "Greta", guid = "Player-4321-00000002", got = time() - 30, from = "Greta-Forever EU" } }
  fire("PLAYER_LOGOUT")
  local frl, frc
  for _, b in ipairs(ForeverRosterDB.outbox.blocks) do
    if b.kind == "frl" then frl = b end
    if b.kind == "frc" and b.key == "Tournicoti-Forever EU" then frc = b end
  end
  assert(frl and frl.key == "frl:" .. guildKey and frl.text:match("^FRL;1;Les Veilleurs;"), "relevé de la guilde dans la boîte d'envoi")
  assert(frc and frc.text:find("\nV;6a0f3c1e-0000-4000-8000-0000000000c0;" .. relayRaid .. ";late;Greta;Player-4321-00000002;" .. (time() - 60) .. "\n", 1, true)
    and ForeverRosterDB.relayed["greta|" .. relayRaid].outSig == frc.sig, "inscription relayée dans le bloc du perso (ligne V)")
  local out = { "\nForeverRosterDB = " }
  ser(ForeverRosterDB, out, 0)
  out[#out + 1] = "\n"
  local sv, dir = os.tmpname(), os.tmpname()
  os.remove(dir)
  assert(os.execute("mkdir -p '" .. dir .. "'") == 0, "dossier des addons")
  local f = assert(io.open(sv, "wb")) f:write(table.concat(out)) f:close()
  -- L'appli lit la sauvegarde et écrit ForeverRoster_Data et ses copies (étape 1), puis de nouvelles données (étape 2)
  local function app(step)
    local cmd = string.format("RC_SV='%s' RC_ADDONS='%s' RC_STEP=%d '%s' --exact helper_ecrit_data_lua --nocapture --quiet > /dev/null", sv, dir, step, helper)
    local ok = os.execute(cmd)
    assert(ok == 0 or ok == true, "l'appli a lu la sauvegarde et écrit ForeverRoster_Data (étape " .. step .. ")")
  end
  app(1)
  -- Le jeu charge Data.lua comme un fichier d'addon
  ForeverRosterData = nil
  dofile(dir .. "/ForeverRoster_Data/Data.lua")
  assert(type(ForeverRosterData) == "table" and ForeverRosterData.v == 1, "Data.lua chargé")
  fire("PLAYER_LOGIN")
  for _, e in ipairs(ns.Export.Pending()) do assert(e.key ~= "Tournicoti-Forever EU", "perso marqué envoyé par l'accusé de l'appli") end
  assert(next(ForeverRosterDB.relayed) == nil, "inscription relayée oubliée à l'accusé de l'appli")
  assert(ForeverRosterDB.raidLogs[logId].sentAt, "bilan marqué envoyé par l'accusé de l'appli")
  assert(guild.ackSig == frl.sig and guild.sentSig == frl.sig, "relevé de la guilde marqué envoyé par l'accusé de l'appli")
  local function groupNames()
    local names = {}
    for _, g in ipairs(ns.Group.List()) do names[#names + 1] = g.name end
    return table.concat(names, ",")
  end
  assert(groupNames():find("Les \"Veilleurs\"", 1, true), "données du site chargées, guillemets compris")
  assert(ns.Companion.StatusText():find("bilan de", 1, true) and ns.Companion.StatusText():find("relevé de la guilde « Les Veilleurs »", 1, true),
    "compte rendu de l'appli affiché")

  -- Actualisation sans /reload : l'appli dépose de nouvelles données, l'addon charge la copie suivante
  ADDONS_DIR = dir
  local function left() return ns.Companion.SlotsLeft() end
  assert(left() == 20, "20 copies chargeables")
  local ok, msg, changed = ns.Companion.Refresh()
  assert(ok and not changed and msg:find("rien de nouveau", 1, true) and msg:find("Encore 19 actualisations possibles", 1, true), msg)
  app(2)
  ok, msg, changed = ns.Companion.Refresh()
  assert(ok and changed and msg:find("actualisées", 1, true) and msg:find("Encore 18", 1, true), msg)
  assert(groupNames():find("Les Retardataires", 1, true), "nouvelles données chargées sans /reload")
  -- Étape 2 : l'accusé, redonné avec les nouvelles données, ne fait rien de plus ; le perso n'est pas « à envoyer »
  assert(next(ForeverRosterDB.relayed) == nil, "inscription relayée toujours oubliée")
  for _, e in ipairs(ns.Export.Pending()) do assert(e.key ~= "Tournicoti-Forever EU", "accusé revu : le perso n'est pas « à envoyer »") end
  -- En combat : remis à la fin du combat
  InCombatLockdown = function() return true end
  ok, msg = ns.Companion.Refresh()
  assert(not ok and msg:find("fin du combat", 1, true), msg)
  InCombatLockdown = function() return false end
  fire("PLAYER_REGEN_ENABLED")
  assert(left() == 17, "chargée après le combat")
  -- Toute seule aux moments utiles, jamais deux fois en moins de 2 min
  local realTime, clock = time, time()
  time = function() return clock end
  assert(not ns.Companion.AutoRefresh("window") and left() == 17, "pas d'actualisation trop rapprochée")
  clock = clock + 3 * 60
  assert(ns.Companion.AutoRefresh("window") and left() == 16, "fenêtre ouverte : chargée toute seule")
  clock = clock + 3 * 60
  fire("READY_CHECK")
  assert(left() == 15, "appel : chargée toute seule")
  clock = clock + 3 * 60
  IsInRaid = function() return true end
  fire("GROUP_ROSTER_UPDATE")
  assert(left() == 14, "entrée dans un groupe de raid : chargée toute seule")
  clock = clock + 3 * 60
  fire("GROUP_ROSTER_UPDATE")
  assert(left() == 14, "déjà en raid : rien")
  IsInRaid = function() return false end
  fire("GROUP_ROSTER_UPDATE")
  local realInstance = IsInInstance
  IsInInstance = function() return true, "raid" end
  fire("PLAYER_ENTERING_WORLD")
  assert(left() == 13, "entrée dans une instance de raid : chargée toute seule")
  IsInInstance = realInstance
  -- 30 et 5 min avant un raid (vérifié toutes les 30 s), une fois chacun
  clock = clock + 3 * 60
  assert(ns.Group.Load("FRG;1;g9;" .. clock .. ";Soirée\nR;r9;" .. (clock + 29 * 60) .. ";Onyxia;;;journal\nEND;1", true, true))
  ns.Companion.Tick()
  assert(left() == 12, "30 min avant le raid : chargée toute seule")
  ns.Companion.Tick()
  assert(left() == 12, "une seule fois par moment")
  clock = clock + 25 * 60
  ns.Companion.Tick()
  assert(left() == 11, "5 min avant le raid : chargée toute seule")
  -- Synchroniser : recharge l'interface (bouton, commande, touche), jamais en combat
  local reloads, realReload = 0, ReloadUI
  ReloadUI = function() reloads = reloads + 1 end
  InCombatLockdown = function() return true end
  assert(not ns.Companion.Reload() and reloads == 0, "pas de rechargement en combat")
  InCombatLockdown = function() return false end
  run("synchroniser")
  ForeverRoster_Reload()
  assert(reloads == 2, "commande et touche rechargent l'interface")
  ReloadUI = realReload
  ForeverRoster_Refresh()
  assert(left() == 10, "touche « Charger les nouveautés »")
  -- Mode passif : au moins une actualisation toutes les 15 min (1.6.3 : 60 min avant)
  clock = clock + 10 * 60
  ns.Companion.Tick()
  assert(left() == 10, "pas avant 15 min")
  clock = clock + 5 * 60
  ns.Companion.Tick()
  assert(left() == 9, "15 min sans actualisation : chargée toute seule")
  for _ = 1, 9 do ok, msg = ns.Companion.Refresh() end
  assert(ok and msg:find("dernière actualisation", 1, true), msg)
  ok, msg = ns.Companion.Refresh()
  assert(not ok and msg:find("/reload", 1, true), msg)
  -- Plus de copie : fenêtre de l'addon « Recharger / Plus tard », hors combat, au plus une fois par heure ; le clic recharge
  clock = clock + 3 * 60
  local before = #printed
  local asks, realAsk, shown = 0, ns.UI.AskReload, nil
  ns.UI.AskReload = function(text) asks = asks + 1 shown = realAsk(text) return shown end
  InCombatLockdown = function() return true end
  fire("READY_CHECK")
  assert(asks == 0, "pas de fenêtre en combat")
  InCombatLockdown = function() return false end
  fire("READY_CHECK")
  fire("READY_CHECK")
  assert(asks == 1 and shown and shown.text.text:find("20 actualisations", 1, true), "proposé une seule fois")
  local said = 0
  for k = before + 1, #printed do if printed[k]:find("20 actualisations", 1, true) then said = said + 1 end end
  assert(said == 1, "copies épuisées : dit une seule fois dans le chat")
  clock = clock + 16 * 60
  ns.Companion.Tick()
  assert(asks == 1, "mode passif toutes les 15 min, mais la proposition reste au plus une fois par heure")
  clock = clock + 40 * 60
  ns.Companion.Tick()
  assert(asks == 1, "pas de nouvelle proposition avant une heure")
  clock = clock + 5 * 60
  ns.Companion.Tick()
  assert(asks == 2, "reproposé au bout d'une heure (mode passif)")
  local reloads2, realReload2 = 0, ReloadUI
  ReloadUI = function() reloads2 = reloads2 + 1 end
  rawget(shown.go, "scripts").OnClick(shown.go)
  ReloadUI = realReload2
  ns.UI.AskReload = realAsk
  assert(reloads2 == 1, "« Recharger » recharge l'interface")
  run("actualiser")
  time = realTime
  ADDONS_DIR = nil
  os.remove(sv)
  assert(os.execute("rm -rf '" .. dir .. "'") == 0)
  ForeverRosterData = nil
  -- Écrit directement sur la sortie (lue par le test Rust) : print reste celui qui note les lignes de l'addon, que les
  -- sections suivantes comptent (Taverne, 1.10.0)
  io.stdout:write("aller-retour avec Roster Companion : bon\n")
end

if failures > 0 then os.exit(1) end
local export = ns.Export.Build()
assert(export:find("\nP;Leatherworking;150;225\n"), "compétence lue dans la fenêtre de métier")
-- API moderne des métiers : GetProfessions (indices avec des trous) + GetProfessionInfo
function GetProfessions() return 1, nil, nil, 4, 5, nil end
function GetProfessionInfo(i)
  if i == 1 then return "Leatherworking", 0, 150, 225, 0, 0, 165 elseif i == 4 then return "Pêche", 0, 75, 150 elseif i == 5 then return "Cooking", 0, 120, 150 end
end
export = ns.Export.Build()
assert(export:find("\nP;Pêche;75;150\n") and export:find("\nP;Cooking;120;150\n"), "métiers par GetProfessions")
assert(export:match("^FRC;2;Tournicoti;") and export:find("\nG;1:16866\n"), "export de base")
assert(export:find("\nR;Leatherworking;s2152\n"), "patron dans l'export")
-- Patrons (1.7.10, patrons « connus » à tort) : seulement la fenêtre ouverte d'un métier du perso, pas celle d'un autre
-- joueur ni d'un métier qu'il n'a pas ; chaque relevé remplace la liste du métier ; l'export n'a que ses métiers
do
  local me = ForeverRosterDB.chars["Tournicoti-Forever EU"]
  local realT = C_TradeSkillUI
  local base = { professionName = "Leatherworking", professionID = 165, skillLevel = 150, maxSkillLevel = 225 }
  local learned = { [2152] = true, [2160] = true }
  C_TradeSkillUI = {
    GetAllRecipeIDs = function() return { 2152, 2153, 2160 } end,
    GetRecipeInfo = function(id) return { learned = learned[id] == true } end,
    GetBaseProfessionInfo = function() return base end,
  }
  me.recipes.Leatherworking.s9999 = true -- relevé faux d'avant
  fire("TRADE_SKILL_SHOW")
  local lw = me.recipes.Leatherworking
  assert(lw.s2152 and lw.s2160 and not lw.s2153 and not lw.s9999, "le relevé remplace la liste du métier")
  fire("TRADE_SKILL_CLOSE")
  -- Fenêtre fermée (chargement, changement de perso) : une mise à jour de la liste n'est pas relevée
  learned = { [2153] = true }
  fire("TRADE_SKILL_LIST_UPDATE")
  assert(me.recipes.Leatherworking.s2152 and not me.recipes.Leatherworking.s2153, "fenêtre fermée : rien relevé")
  -- Métier que le perso n'a pas (Enchantement) : rien
  base = { professionName = "Enchanting", professionID = 333, skillLevel = 300, maxSkillLevel = 300 }
  fire("TRADE_SKILL_SHOW")
  assert(not me.recipes.Enchanting, "métier que le perso n'a pas : rien relevé")
  fire("TRADE_SKILL_CLOSE")
  -- Son métier, mais la liste d'un autre joueur (lien de métier) : rien
  base = { professionName = "Leatherworking", professionID = 165, skillLevel = 300, maxSkillLevel = 300 }
  C_TradeSkillUI.IsTradeSkillLinked = function() return true end
  fire("TRADE_SKILL_SHOW")
  assert(me.recipes.Leatherworking.s2152 and not me.recipes.Leatherworking.s2153, "liste d'un autre joueur : rien relevé")
  fire("TRADE_SKILL_CLOSE")
  C_TradeSkillUI.IsTradeSkillLinked = nil
  -- Liste pas encore prête (chargement, changement de métier) : rien ; prête, fenêtre ouverte : relevée
  base = { professionName = "Leatherworking", professionID = 165, skillLevel = 150, maxSkillLevel = 225 }
  local ready = false
  C_TradeSkillUI.IsTradeSkillReady = function() return ready end
  fire("TRADE_SKILL_SHOW")
  assert(me.recipes.Leatherworking.s2152 and not me.recipes.Leatherworking.s2153, "liste pas prête : rien relevé")
  ready = true
  fire("TRADE_SKILL_LIST_UPDATE")
  assert(me.recipes.Leatherworking.s2153 and not me.recipes.Leatherworking.s2152, "liste prête, fenêtre ouverte : relevée")
  fire("TRADE_SKILL_CLOSE")
  -- Reconnu par sa ligne de compétence quand le nom diffère : rangé sous le nom du métier du perso
  base = { professionName = "Leatherworking (Forever)", professionID = 165, skillLevel = 150, maxSkillLevel = 225 }
  learned = { [2152] = true }
  fire("TRADE_SKILL_SHOW")
  assert(me.recipes.Leatherworking.s2152 and not me.recipes["Leatherworking (Forever)"], "reconnu par la ligne : nom du métier du perso")
  fire("TRADE_SKILL_CLOSE")
  -- Métier secondaire absent de GetProfessions (Secourisme) : relevé quand même
  base = { professionName = "First Aid", professionID = 129, skillLevel = 225, maxSkillLevel = 300 }
  learned = { [3275] = true }
  C_TradeSkillUI.GetAllRecipeIDs = function() return { 3275, 3276 } end
  fire("TRADE_SKILL_SHOW")
  assert(me.recipes["First Aid"] and me.recipes["First Aid"].s3275, "métier secondaire relevé")
  fire("TRADE_SKILL_CLOSE")
  -- Export : seulement ses métiers (patrons et niveaux ; un ancien relevé d'un autre métier n'est pas envoyé)
  me.recipes.Enchanting = { s7777 = true }
  me.skills.Enchanting = { 300, 300 }
  local out = ns.Export.Build()
  assert(out:find("\nR;Leatherworking;s2152\n") and out:find("\nR;First Aid;s3275\n"), "export : ses métiers")
  assert(not out:find("Enchanting"), "export : ni patrons ni niveau d'un métier qu'il n'a pas")
  C_TradeSkillUI = realT
end
-- 10. Plan des soins (1.8.0, Heals.lua) : plan affiché (base, boss ciblé, rencontre, choix du chef), vues « moi » et
-- « qui me soigne », retouches (chef ou assistant seulement, plus récente, plan par plan), arrivée en cours de soirée,
-- annonce et chuchotements. Raid du site simulé : RA.Current() remplacé le temps du test.
local function healsSim()
  local RA, H = ns.Raid, ns.Heals
  assert(H, "module Heals chargé")
  local keep = { IsInRaid = IsInRaid, IsInGroup = IsInGroup, GetNumGroupMembers = GetNumGroupMembers, GetRaidRosterInfo = GetRaidRosterInfo,
    C_ChatInfo = C_ChatInfo, UnitName = UnitName, UnitGUID = UnitGUID, GetServerTime = GetServerTime, time = time, GetTime = GetTime,
    C_Timer = C_Timer, Current = RA.Current, InCombatLockdown = InCombatLockdown, UnitAffectingCombat = UnitAffectingCombat,
    UnitIsDead = UnitIsDead, UnitIsGroupLeader = UnitIsGroupLeader, UnitIsGroupAssistant = UnitIsGroupAssistant, versions = RA.versions }
  local clock = 1798500000
  local timers = {}
  local function advance(sec)
    clock = clock + sec
    local due = {}
    for i = #timers, 1, -1 do if timers[i].at <= clock then due[#due + 1] = table.remove(timers, i) end end
    table.sort(due, function(a, b) return a.at < b.at end)
    for _, t in ipairs(due) do t.fn() end
  end
  time = function() return clock end
  GetTime = function() return clock end
  GetServerTime = function() return clock end
  C_Timer = { After = function(delay, fn) timers[#timers + 1] = { at = clock + (delay or 0), fn = fn } end, NewTicker = function() return {} end }
  InCombatLockdown = function() return false end
  UnitAffectingCombat = function() return false end
  UnitIsDead = function() return false end
  IsInRaid = function() return true end
  IsInGroup = function() return true end
  -- Le raid : moi (Tournicoti, chef), Gorrak (tank), Lysia (assistante), Vesper (groupe 2), Kaelis
  local roster = { { "Tournicoti", 2, 1 }, { "Gorrak", 0, 1 }, { "Lysia", 1, 2 }, { "Vesper", 0, 2 }, { "Kaelis", 0, 3 } }
  GetNumGroupMembers = function() return #roster end
  GetRaidRosterInfo = function(i) local r = roster[i] if r then return r[1], r[2], r[3], 60, nil, r[4] end end
  UnitIsGroupLeader = function() return roster[1][2] == 2 end
  UnitIsGroupAssistant = function() return roster[1][2] == 1 end
  local hsent = {}
  C_ChatInfo = { RegisterAddonMessagePrefix = function() return true end, SendAddonMessage = function(prefix, msg, dist, target) hsent[#hsent + 1] = { prefix = prefix, msg = msg, dist = dist, target = target } return 0 end }
  for i = #RA.queue, 1, -1 do RA.queue[i] = nil end
  local TGT
  UnitName = function(u) if u == "target" then return TGT end return keep.UnitName(u) end
  UnitGUID = function(u) if u == "target" and TGT == "Ragnaros" then return "Creature-0-4372-409-2817-11502-00004A1B2C" end return nil end
  local RID = "9c1e43ea-54e8-4b49-888f-5e19b5754f63"
  local R8 = RID:sub(1, 8)
  local function site(v0, v1)
    local gs = assert(ns.Format.ParseFRG(table.concat({
      "FRG;1;gh;1;Soins", "R;" .. RID .. ";" .. (clock + 600) .. ";Molten Core;;",
      "G;" .. RID .. ";0;;;;" .. v0,
      "A;" .. RID .. ";0;Tournicoti;Gorrak;1;c;;Innervation pour Lysia",
      "A;" .. RID .. ";0;Lysia;Gorrak;2;md;;Bouclier sur Gorrak",
      "A;" .. RID .. ";0;Dorine;;2;c;;",
      "A;" .. RID .. ";0;Kaelis;;;c;d;Décurse le groupe 2",
      "G;" .. RID .. ";1;Ragnaros;672;11502;" .. v1,
      "A;" .. RID .. ";1;Tournicoti;;3,4;;;",
      "A;" .. RID .. ";1;Dorine;Gorrak;;;;",
      "END;1" }, "\n")))
    return { entry = { raid = { id = RID, time = clock + 600, name = "Molten Core" }, group = gs[1] }, heals = gs[1].heals[RID], bosses = {} }
  end
  local data = site(100, 100)
  RA.Current = function() return data end
  ForeverRosterDB.healEdits = nil
  H.ResetSession()
  -- Garde des briques communes (1.9.0, RaidDocs.lua) : messages des soins identiques à ceux de 1.8.1 (un addon 1.8.1 et un
  -- addon 1.9.0 dans le même raid s'échangent les retouches)
  do
    local _, plans = H.Plans()
    local msgs = H.Pack(R8, 1765000000, { [0] = plans[0], [1] = plans[1] })
    local FROZEN = table.concat({ "HR;9c1e43ea;1765000000;1;1;G;0;;;", "A;0;Tournicoti;Gorrak;1;c;;Innervation pour Lysia",
      "A;0;Lysia;Gorrak;2;md;;Bouclier sur Gorrak", "A;0;Dorine;;2;c;;", "A;0;Kaelis;;;c;d;Décurse le groupe 2", "G;1;Ragnaros;672;11502",
      "A;1;Tournicoti;;3,4;;;", "A;1;Dorine;Gorrak;;;;" }, "\n")
    assert(#msgs == 1 and msgs[1] == FROZEN, "messages HR identiques à 1.8.1")
    local h0 = #hsent
    H.SetLeaderPick(0) advance(1)
    H.SetLeaderPick(1) advance(1)
    H.SetLeaderPick(nil) advance(1)
    local picks = {}
    for i = h0 + 1, #hsent do picks[#picks + 1] = hsent[i].msg end
    assert(table.concat(picks, "|") == "HB;" .. R8 .. ";b;|HB;" .. R8 .. ";p;Ragnaros|HB;" .. R8 .. ";;", "messages HB identiques à 1.8.1 : " .. table.concat(picks, "|"))
    local q0 = #hsent
    assert(H.AskEdits(), "demande des retouches")
    advance(1)
    assert(hsent[q0 + 1] and hsent[q0 + 1].msg == "HQ;" .. R8 .. ";0" and hsent[q0 + 1].dist == "RAID", "message HQ identique à 1.8.1")
    H.ResetSession()
  end
  -- Deux types de documents (soins et un autre) ne se mélangent pas : retouches, sauvegarde et choix du chef séparés
  do
    local RD = ns.RaidDocs
    assert(RD and RD.New, "module RaidDocs chargé")
    local zsite = { [1] = { name = "Ragnaros", encounterId = 672, npcIds = { 11502 }, text = "site", version = 100 } }
    local Z = RD.New({ label = "z", codes = { edit = "ZR", pick = "ZB", ask = "ZQ" }, store = "zEdits",
      site = function() return RID, zsite, clock + 600 end,
      keyOf = function(d) return RD.norm(d.name) end,
      bossOf = function(_, d) return d end,
      fallback = function() return nil end,
      encode = function(docs)
        local out = {}
        for n, d in pairs(docs) do out[#out + 1] = table.concat({ "Z", n, d.name, d.encounterId or "", d.text }, ";") end
        table.sort(out)
        return table.concat(out, "\n")
      end,
      decode = function(text)
        local out = {}
        for line in text:gmatch("[^\n]+") do
          local f = ns.Format.split(line)
          if f[1] == "Z" then out[tonumber(f[2])] = { name = f[3], encounterId = tonumber(f[4]), npcIds = {}, text = f[5] } end
        end
        return out
      end,
      tooLong = "trop long" })
    for _, m in ipairs(Z.Pack(R8, clock + 5, { [1] = { name = "Ragnaros", encounterId = 672, npcIds = {}, text = "retouche" } })) do
      fire("CHAT_MSG_ADDON", "FRoster", m, "RAID", "Lysia")
    end
    local _, zd = Z.Docs()
    assert(zd[1].text == "retouche", "retouche de l'autre type reçue")
    assert(ForeverRosterDB.healEdits == nil or next(ForeverRosterDB.healEdits) == nil, "les soins n'ont rien reçu")
    local _, plans = H.Plans()
    for _, m in ipairs(H.Pack(R8, clock + 6, { [1] = plans[1] })) do fire("CHAT_MSG_ADDON", "FRoster", m, "RAID", "Lysia") end
    local _, zd2 = Z.Docs()
    assert(zd2[1].text == "retouche" and ForeverRosterDB.zEdits and ForeverRosterDB.healEdits, "chacun sa sauvegarde")
    fire("CHAT_MSG_ADDON", "FRoster", "ZB;" .. R8 .. ";p;Ragnaros", "RAID", "Lysia")
    local zn, zsrc = Z.Shown()
    assert(zn == 1 and zsrc == "leader" and select(2, H.Shown("auto")) == "base", "choix du chef : chacun le sien")
    ForeverRosterDB.zEdits, ForeverRosterDB.healEdits = nil, nil
    H.ResetSession() Z.ResetSession()
  end
  local function shown() local n, src = H.Shown("auto") return n, src end
  -- a. Plan affiché
  local n, src = shown()
  assert(n == 0 and src == "base", "sans cible : plan de base")
  TGT = "Ragnaros"
  fire("PLAYER_TARGET_CHANGED")
  n, src = shown()
  assert(n == 1 and src == "target", "boss ciblé hors combat : son plan propre")
  assert(H.Shown("base") == 0, "réglage « Toujours le plan de base »")
  fire("ENCOUNTER_START", 672, "Ragnaros", 9, 40)
  n, src = shown()
  assert(n == 1 and src == "encounter", "rencontre : son plan")
  fire("ENCOUNTER_END", 672, "Ragnaros", 9, 40, 1)
  TGT = nil
  H.ResetSession()
  fire("CHAT_MSG_ADDON", "FRoster", "HB;" .. R8 .. ";p;Ragnaros", "RAID", "Lysia")
  n, src = shown()
  assert(n == 1 and src == "leader", "choix d'une assistante : affiché chez tous")
  fire("CHAT_MSG_ADDON", "FRoster", "HB;" .. R8 .. ";b;", "RAID", "Vesper")
  assert(shown() == 1, "choix d'un simple membre ignoré")
  -- b. Vues
  local plans = select(2, H.Plans())
  local mine = H.Mine(plans[0], "Tournicoti")
  assert(mine and mine.tanks[1] == "Gorrak" and mine.groups[1] == 1 and mine.dispels[1] == "curse" and mine.note == "Innervation pour Lysia", "ma consigne")
  local k = H.Mine(plans[0], "Kaelis")
  assert(k and k.dispelOnly and k.dispels[1] == "curse" and #k.tanks == 0, "dissipations seulement")
  assert(H.Mine(plans[0], "Vesper") == nil, "pas dans le plan")
  local forTank = H.Healers(plans[0], "Gorrak", true, 1)
  assert(table.concat(forTank.healers, ",") == "Tournicoti,Lysia", "qui soigne le tank")
  local forDps = H.Healers(plans[0], "Vesper", false, 2)
  assert(table.concat(forDps.healers, ",") == "Lysia,Dorine", "qui soigne le groupe 2")
  assert(table.concat(forDps.dispels.curse, ",") == "Tournicoti,Dorine,Kaelis" and table.concat(forDps.dispels.magic, ",") == "Lysia", "qui dissipe")
  assert(#H.RaidRows(plans[1]) > 0, "plan du raid en lignes")
  -- c. Retouche envoyée par le chef (moi)
  advance(30)
  H.Edit(0)
  H.Toggle(0, "Lysia", "group:3", true)
  assert(H.Pending() == 1 and H.IsChanged(0, "Lysia", "group:3"), "un changement, marqué")
  local before = #hsent
  assert(H.Send(), "envoyé")
  assert(#hsent > before, "messages HR partis")
  for i = before + 1, #hsent do assert(hsent[i].msg:find("^HR;" .. R8 .. ";") and #hsent[i].msg <= 255 and hsent[i].dist == "RAID", "HR ≤ 255 octets, au raid") end
  plans = select(2, H.Plans())
  assert(table.concat(plans[0].lines[2].groups, ",") == "2,3" and H.Pending() == 0, "retouche appliquée chez moi")
  -- d. Retouches reçues : assistante plus récente acceptée ; simple membre et version plus ancienne ignorés
  local mod = { n = 1, boss = "Ragnaros", encounterId = 672, npcIds = { 11502 }, lines = {
    { name = "Tournicoti", tanks = {}, groups = { 4 }, dispels = {}, dispelOnly = false, note = "" } } }
  local function deliver(sender, version, plan)
    for _, m in ipairs(H.Pack(R8, version, { [plan.n] = plan })) do fire("CHAT_MSG_ADDON", "FRoster", m, "RAID", sender) end
  end
  deliver("Lysia", clock + 5, mod)
  plans = select(2, H.Plans())
  assert(#plans[1].lines == 1 and plans[1].lines[1].groups[1] == 4, "retouche d'une assistante appliquée")
  local mod2 = { n = 1, boss = "Ragnaros", encounterId = 672, npcIds = { 11502 }, lines = { { name = "Vesper", tanks = {}, groups = { 1 }, dispels = {}, dispelOnly = false, note = "" } } }
  deliver("Vesper", clock + 50, mod2)
  assert(select(2, H.Plans())[1].lines[1].name == "Tournicoti", "retouche d'un simple membre ignorée")
  deliver("Lysia", clock - 50, mod2)
  assert(select(2, H.Plans())[1].lines[1].name == "Tournicoti", "retouche plus ancienne ignorée")
  -- e. Plan du site plus récent que la retouche du plan 0 : il l'emporte ; le plan 1 garde sa retouche
  data = site(clock + 1000, 100)
  plans = select(2, H.Plans())
  assert(table.concat(plans[0].lines[2].groups, ",") == "2" and plans[1].lines[1].groups[1] == 4, "le plus récent, plan par plan")
  -- f. Remplacer un absent dans tous les plans
  advance(2000)
  H.Replace("Dorine", "Vesper")
  assert(H.Send(), "remplacement envoyé")
  plans = select(2, H.Plans())
  local function names(p) local t = {} for _, l in ipairs(p.lines) do t[#t + 1] = l.name end return table.concat(t, ",") end
  assert(not names(plans[0]):find("Dorine") and names(plans[0]):find("Vesper"), "remplacé dans la base")
  -- g. Gardé au /reload ; effacé 12 h après l'heure du raid
  H.ResetSession()
  assert(names(select(2, H.Plans())[0]):find("Vesper"), "retouche gardée")
  assert(ForeverRosterDB.healEdits[RID], "retouches dans la sauvegarde")
  local savedClock = clock
  clock = clock + 600 + 13 * 3600
  H.Plans()
  assert(ForeverRosterDB.healEdits[RID] == nil, "retouches effacées 12 h après le raid")
  clock = savedClock
  -- h. Arrivée en cours de soirée : un assistant se tait si le chef a répondu ; sinon il répond, au raid
  H.Edit(1)
  H.Toggle(1, "Tournicoti", "group:2", true)
  H.Send()
  roster[1][2], roster[2][2] = 1, 2 -- je deviens assistant, Gorrak chef
  advance(30)
  before = #hsent
  fire("CHAT_MSG_ADDON", "FRoster", "HQ;" .. R8 .. ";0", "RAID", "Newbie")
  deliver("Gorrak", clock - 1, mod)
  advance(10)
  for i = before + 1, #hsent do assert(not hsent[i].msg:find("^HR;"), "assistant silencieux : le chef a répondu") end
  fire("CHAT_MSG_ADDON", "FRoster", "HQ;" .. R8 .. ";0", "RAID", "Newbie")
  advance(10)
  local answered = false
  for i = before + 1, #hsent do if hsent[i].msg:find("^HR;") and hsent[i].dist == "RAID" then answered = true end end
  assert(answered, "personne d'autre n'a répondu : l'assistant répond au raid")
  roster[1][2], roster[2][2] = 2, 0
  -- i. Annonce et chuchotements
  local text = H.AnnounceText(1)
  assert(text:find("Ragnaros") and text:find("Tournicoti"), "annonce du plan de Ragnaros")
  RA.versions = { Lysia = { v = "1.8.0" } }
  local w = H.WhisperTexts(0)
  assert(w.Kaelis and w.Kaelis:find("Décurse le groupe 2") and not w.Lysia and not w.Tournicoti, "chuchotement à ceux sans l'addon seulement")
  -- Rien de cassé : fiches de boss toujours reconnues
  TGT = "Ragnaros"
  assert(RA.BossFor("target", { { name = "Ragnaros", encounterId = 672, npcIds = { 11502 } } }), "reconnaissance commune des boss")
  -- k. Relecture finale (12/12) : plans repérés par leur boss, envoi des seuls plans changés, choix du chef plus fort que la
  -- cible, arrivée en cours de soirée (toutes les retouches plus récentes), plan propre créé en jeu, tank absent, chuchotements
  ForeverRosterDB.healEdits = nil
  H.ResetSession()
  H.Discard()
  data = site(100, 100)
  local function packed(from)
    local text = {}
    for i = from + 1, #hsent do
      local m = hsent[i].msg
      if m:find("^HR;") then local f = {} for x in m:gmatch("[^;]*") do f[#f + 1] = x end text[#text + 1] = m:match("^HR;[^;]*;[^;]*;[^;]*;[^;]*;(.*)$") end
    end
    return table.concat(text)
  end
  -- Regarder un plan sans le changer, puis retoucher la base : seule la base part
  advance(30)
  H.Edit(1)
  H.Toggle(0, "Lysia", "group:4", true)
  local b0 = #hsent
  assert(H.Send(), "base envoyée")
  local p0 = packed(b0)
  assert(p0:find("^G;0;") and not p0:find("\nG;") and not p0:find("Ragnaros"), "seule la base part (pas le plan seulement regardé)")
  -- Deux lots de retouches, puis un arrivant : il reçoit les deux
  advance(30)
  H.Toggle(1, "Tournicoti", "group:1", true)
  assert(H.Send(), "Ragnaros envoyé")
  advance(30)
  b0 = #hsent
  fire("CHAT_MSG_ADDON", "FRoster", "HQ;" .. R8 .. ";0", "RAID", "Newbie")
  advance(10)
  local p1 = packed(b0)
  assert(p1:find("G;0;") and p1:find("Ragnaros"), "l'arrivant reçoit toutes les retouches plus récentes que les siennes")
  -- Le site renumérote (un plan propre ajouté avant Ragnaros) : la retouche de Ragnaros reste sur Ragnaros
  local renum = assert(ns.Format.ParseFRG(table.concat({
    "FRG;1;gh;1;Soins", "R;" .. RID .. ";" .. (clock + 600) .. ";Molten Core;;",
    "G;" .. RID .. ";0;;;;100", "A;" .. RID .. ";0;Tournicoti;Gorrak;1;c;;",
    "G;" .. RID .. ";1;Golemagg the Incinerator;670;11988;100", "A;" .. RID .. ";1;Lysia;;1;;;",
    "G;" .. RID .. ";2;Ragnaros;672;11502;100", "A;" .. RID .. ";2;Dorine;;;;;",
    "END;1" }, "\n")))
  data = { entry = { raid = { id = RID, time = clock + 600, name = "Molten Core" }, group = renum[1] }, heals = renum[1].heals[RID], bosses = {} }
  local plans2 = select(2, H.Plans())
  local function who(p) local t = {} for _, l in ipairs(p.lines) do t[#t + 1] = l.name end return table.concat(t, ",") end
  assert(plans2[1].boss == "Golemagg the Incinerator" and who(plans2[1]) == "Lysia", "Golemagg : son plan du site, intact")
  assert(plans2[2].boss == "Ragnaros" and who(plans2[2]):find("Tournicoti"), "Ragnaros : la retouche suit le boss")
  local count = 0
  for _ in pairs(plans2) do count = count + 1 end
  assert(count == 3, "pas de plan fantôme")
  -- Cible collante puis choix du chef : le choix du chef l'emporte
  TGT = "Ragnaros"
  fire("PLAYER_TARGET_CHANGED")
  assert(select(2, H.Shown("auto")) == "target", "boss ciblé")
  fire("CHAT_MSG_ADDON", "FRoster", "HB;" .. R8 .. ";p;Golemagg the Incinerator", "RAID", "Lysia")
  local sn, ssrc = H.Shown("auto")
  assert(sn == 1 and ssrc == "leader", "le choix du chef passe devant la cible d'avant")
  TGT = nil
  -- Plan propre créé en jeu pour un boss qui n'en a pas : seuls les vrais changements comptent
  local gn = H.Edit(nil, { name = "Garr", encounterId = 666, npcIds = { 12057 } })
  assert(gn and gn > 2 and H.Pending() == 0, "plan propre créé (copie de la base), rien à envoyer encore")
  H.Toggle(gn, "Tournicoti", "group:3", true)
  assert(H.Pending() == 1, "un seul changement")
  b0 = #hsent
  assert(H.Send(), "plan propre envoyé")
  assert(packed(b0):find("Garr"), "le plan de Garr part")
  local found = false
  for _, p in pairs(select(2, H.Plans())) do if p.boss == "Garr" then found = true end end
  assert(found, "plan de Garr gardé chez moi")
  -- Tank absent (pas dans le raid) : remplacé dans les plans
  roster[2][1] = "Gorrok"
  assert(H.Replace("Gorrak", "Vesper") >= 1, "tank absent remplacé")
  local base = select(2, H.Plans())[0]
  H.Send()
  base = select(2, H.Plans())[0]
  assert(base.lines[1].tanks[1] == "Vesper", "le tank remplacé dans la base")
  roster[2][1] = "Gorrak"
  -- Chuchotement long : découpé en messages de 255 octets au plus
  local whispers = {}
  local realChat = SendChatMessage
  SendChatMessage = function(text, kind) if kind == "WHISPER" then whispers[#whispers + 1] = text end end
  data = site(clock + 5000, 100)
  ForeverRosterDB.healEdits = nil
  data.heals.plans[0].lines[4].note = string.rep("é", 120)
  data.heals.plans[0].lines[4].tanks = { "Gorrak", "Vesper", "Lysia" }
  RA.versions = {}
  assert(H.Whisper(0), "chuchotements demandés")
  advance(5)
  assert(#whispers >= 2, "chuchotement long découpé")
  for _, w in ipairs(whispers) do assert(#w <= 255, "chuchotement ≤ 255 octets") end
  SendChatMessage = realChat
  data = site(clock + 5000, 100)
  -- j. Le cadre (HealsUI.lua, NoteFrame.lua) : masqué par défaut, contenu selon le rôle, apparence, Options, onglet
  local HU, NF = ns.HealsUI, ns.NoteFrame
  local function readRows(fill)
    local out = {}
    fill({ Header = function(t) out[#out + 1] = { text = t, buttons = {} } end, Add = function(t, b) out[#out + 1] = { text = t or "", buttons = b or {} } end, Reset = function() end, Done = function() end })
    return out
  end
  local function hasRow(rows, text) for _, r in ipairs(rows) do if r.text:find(text, 1, true) then return r end end end
  local function hasButton(rows, label) for _, r in ipairs(rows) do for _, b in ipairs(r.buttons) do if b[1] == label then return b end end end end
  ForeverRosterDB.heals, ForeverRosterDB.looks = nil, nil
  H.ResetSession()
  TGT = nil
  HU.Preview(false)
  HU.Update()
  assert(not HU.Note():IsShown(), "cadre masqué par défaut, même avec un plan")
  HU.Config().shown = true
  HU.Update()
  assert(HU.Note():IsShown() and HU.Note().frame.title:GetText() == "Soins · Plan de base", "cadre activé : plan de base")
  TGT = "Ragnaros"
  fire("PLAYER_TARGET_CHANGED")
  assert(HU.Note().frame.title:GetText() == "Soins · Ragnaros", "le cadre suit le boss ciblé")
  H.ResetSession()
  local title, source, rows = HU.Content()
  assert(rows[1].label == "Tu soignes" and rows[1].value:find("Gorrak") and source == "plan de base", "soigneur : ma consigne")
  local realName = UnitName
  UnitName = function(u) if u == "player" then return "Vesper" end return realName(u) end
  title, source, rows = HU.Content()
  assert(rows[1].label == "Te soignent" and rows[1].value:find("Lysia"), "DPS du groupe 2 : qui le soigne")
  UnitName = realName
  rows = select(3, HU.Content("raid"))
  assert(#rows >= 3, "plan du raid en lignes")
  HU.Config().shown = nil
  -- Apparence : un réglage à la main passe en « Personnalisé » ; « Réinitialiser l'apparence » remet tout
  NF.Set("heals", "bgAlpha", 0.3)
  assert(NF.Look("heals").theme == "custom" and NF.Look("heals").bgAlpha == 0.3, "réglage à la main : Personnalisé")
  NF.Step("heals", "size", 100)
  assert(NF.Look("heals").size == 24, "taille bornée")
  NF.ApplyTheme("heals", "epure")
  assert(NF.Look("heals").bgAlpha == 0 and NF.Look("heals").border == "none", "thème Épuré")
  NF.Reset("heals")
  assert(NF.Look("heals").theme == "forever" and NF.Look("heals").bgAlpha == NF.DEFAULT.bgAlpha and ForeverRosterDB.looks.heals == nil, "apparence réinitialisée")
  -- Options : section du plan des soins et aperçu ; l'aperçu s'arrête en quittant les Options
  local opts = readRows(HU.FillOptions)
  assert(hasRow(opts, "Plan des soins") and hasRow(opts, "Afficher le cadre") and hasRow(opts, "Opacité du fond : 94 %") and hasButton(opts, "Réinitialiser l'apparence"), "Options du plan des soins")
  do -- le choix de la police : deux boutons à chevrons de l'addon (encre, 14 px), plus les glyphes ◀ ▶ que les polices du jeu n'ont pas forcément
    local police
    for _, r in ipairs(opts) do if r.text:find("Police :", 1, true) then police = r end end
    local b1, b2 = police and police.buttons[1], police and police.buttons[2]
    assert(b1 and b2 and #police.buttons == 2, "Options : la ligne « Police » a ses deux boutons")
    assert(b1[1] == "|TInterface\\AddOns\\ForeverRoster\\Media\\ChevronLeft:14:14:0:0:32:32:0:32:0:32:236:231:216|t", "police précédente : chevron gauche de 14 px à l'encre : " .. tostring(b1[1]))
    assert(b2[1] == "|TInterface\\AddOns\\ForeverRoster\\Media\\ChevronRight:14:14:0:0:32:32:0:32:0:32:236:231:216|t", "police suivante : chevron droit de 14 px à l'encre : " .. tostring(b2[1]))
    assert(b1[2] == 40 and b2[2] == 40, "boutons de la police : toujours 40 px")
  end
  HU.Preview(true)
  assert(HU.Note():IsShown(), "aperçu pendant les Options")
  HU.Preview(false)
  assert(not HU.Note():IsShown(), "aperçu arrêté")
  -- Onglet « Soins » en grille (1.8.1, maquette jeu v5, piste A) : modèle (données) puis dessin
  H.Discard()
  roster[1][4], roster[2][4], roster[3][4], roster[4][4], roster[5][4] = "DRUID", "WARRIOR", "PRIEST", "ROGUE", "MAGE"
  local m = HU.TabModel()
  local function col(mm, key) for _, c in ipairs(mm.columns) do if c.key == key then return c end end end
  local function row(mm, name) for _, r in ipairs(mm.rows) do if r.name == name then return r end end end
  assert(m.canEdit and m.title == "Plan de base", "modèle : plan de base, chef")
  assert(col(m, "tank:Gorrak") and col(m, "tank:Gorrak").kind == "tank" and col(m, "tank:Gorrak").sub == "tank 1", "colonne de tank titrée")
  assert(col(m, "group:1") and col(m, "group:2") and col(m, "group:3") and not col(m, "group:4"), "5 joueurs, Kaelis assise dans le groupe 3 : groupes 1 à 3")
  assert(col(m, "dispel:magic").label == "Magie" and col(m, "dispel:curse").dispel == "curse", "colonnes des dissipations")
  assert(row(m, "Tournicoti").cells["dispel:magic"].state == "na" and row(m, "Tournicoti").cells["dispel:curse"].state == "on", "druide : pas de magie")
  assert(row(m, "Lysia").cells["dispel:curse"].state == "na" and row(m, "Lysia").cells["tank:Gorrak"].state == "on", "prêtre : pas de malédiction")
  local dor = row(m, "Dorine")
  assert(dor.absent and dor.cells["group:2"].state == "warn" and dor.cells["dispel:magic"].state == "off", "absent : « ! » ; classe inconnue : tout est permis")
  local kae = row(m, "Kaelis")
  assert(kae.dispelOnly and kae.cells["group:1"].state == "none" and kae.cells["dispel:magic"].state == "na" and kae.cells["dispel:curse"].state == "on", "dissipations seulement")
  assert(m.absents[1] == "Dorine", "absent signalé sous la grille")
  -- 20 et 40 joueurs : 4 et 8 groupes
  local realCount = GetNumGroupMembers
  GetNumGroupMembers = function() return 20 end
  assert(col(HU.TabModel(), "group:4") and not col(HU.TabModel(), "group:5"), "20 joueurs : 4 groupes")
  GetNumGroupMembers = function() return 40 end
  assert(col(HU.TabModel(), "group:8"), "40 joueurs : 8 groupes")
  GetNumGroupMembers = realCount
  -- Un joueur assis dans le groupe 5, ou un groupe 6 dans le plan : leur colonne existe même à 5 joueurs
  roster[4][3] = 5
  assert(col(HU.TabModel(), "group:5") and not col(HU.TabModel(), "group:6"), "groupe 5 occupé : sa colonne")
  roster[4][3] = 2
  H.Toggle(0, "Lysia", "group:6", true)
  assert(col(HU.TabModel(), "group:6"), "groupe 6 dans le plan : sa colonne")
  H.Discard()
  -- Case assignée que la classe ne peut pas faire (remplaçant d'une autre classe) : dorée, signalée, et on peut l'enlever
  H.Toggle(0, "Tournicoti", "dispel:magic", true)
  local odd = row(HU.TabModel(), "Tournicoti").cells["dispel:magic"]
  assert(odd.state == "on" and odd.odd, "druide chargé de la magie : case cochée et signalée")
  assert(HU.TabModel().odd[1] == "Tournicoti", "signalé sous la grille")
  HU.Click("Tournicoti", "dispel:magic")
  assert(row(HU.TabModel(), "Tournicoti").cells["dispel:magic"].state == "na", "case impossible enlevée : grise")
  H.Discard()
  -- Venue du site (le druide devient prêtre : sa malédiction est impossible) : enlevée, elle reste grise avec le contour vert
  roster[1][4] = "PRIEST"
  assert(row(HU.TabModel(), "Tournicoti").cells["dispel:curse"].odd, "malédiction du site impossible : signalée")
  HU.Click("Tournicoti", "dispel:curse")
  local gone = row(HU.TabModel(), "Tournicoti").cells["dispel:curse"]
  assert(gone.state == "na" and gone.changed, "enlevée : grise, contour vert (changement pas encore envoyé)")
  roster[1][4] = "DRUID"
  assert(not H.Has(H.Working(0) and (function() for _, l in ipairs(H.Working(0).lines) do if l.name == "Tournicoti" then return l end end end)(), "dispel:magic"), "case impossible enlevée d'un clic")
  H.Discard()
  -- Mise à jour en direct : un changement du plan redessine l'onglet
  local redraws, realUI = 0, ns.UI
  ns.UI = setmetatable({ RefreshSoins = function() redraws = redraws + 1 end }, { __index = realUI })
  H.Discard()
  assert(redraws == 1, "changement du plan : onglet redessiné")
  ns.UI = realUI
  -- Clic : changé (contour), compte des changements ; une case impossible ne change rien
  assert(H.Working(0) == nil, "l'onglet affiche sans créer de copie de travail")
  HU.Click("Lysia", "group:1")
  m = HU.TabModel()
  assert(row(m, "Lysia").cells["group:1"].state == "on" and row(m, "Lysia").cells["group:1"].changed and m.pending == 1, "clic : coché, changé, 1 changement")
  HU.Click("Lysia", "dispel:curse")
  assert(HU.TabModel().pending == 1, "case impossible : rien")
  -- Joueurs sans l'addon (dans le raid seulement)
  RA.versions = { Lysia = { v = "1.8.1" } }
  assert(table.concat(HU.TabModel().noAddon, ",") == "Kaelis", "sans l'addon : Kaelis")
  -- Liste des plans : base, Ragnaros, et un boss de fiche sans plan propre ; son premier changement crée son plan
  local realSheets = RA.Sheets
  RA.Sheets = function() return { { name = "Garr", encounterId = 666, npcIds = { 12057 }, rows = { {} } } } end
  m = HU.TabModel()
  local labels = {}
  for _, e in ipairs(m.entries) do labels[#labels + 1] = e.label end
  assert(table.concat(labels, "|") == "Plan de base|Ragnaros|Garr", "plans proposés (" .. table.concat(labels, "|") .. ")")
  HU.SelectPlan(3)
  m = HU.TabModel()
  assert(m.title == "Garr" and row(m, "Lysia").cells["tank:Gorrak"].state == "on", "boss sans plan propre : le plan de base")
  -- « Montrer à tout le raid » : seulement pour un plan déjà envoyé (sinon le raid perdrait le plan affiché)
  local hbBefore = #hsent
  assert(not HU.TabModel().canShowToAll and HU.SetShownToAll(true) == false, "boss sans plan envoyé : pas d'affichage chez tous")
  advance(1)
  assert(#hsent == hbBefore, "rien envoyé au raid")
  HU.Click("Tournicoti", "group:2")
  assert(H.Pending() == 2, "plan propre de Garr créé au premier clic")
  assert(not HU.TabModel().canShowToAll, "plan créé en jeu, pas encore envoyé : pas d'affichage chez tous")
  RA.Sheets = realSheets
  HU.SelectPlan(1)
  -- Tank absent : signalé
  roster[2][1] = "Gorrok"
  assert(HU.TabModel().absentTanks[1] == "Gorrak", "tank absent signalé")
  roster[2][1] = "Gorrak"
  -- « Montrer ce plan à tout le raid »
  local hb0 = #hsent
  HU.SetShownToAll(true)
  advance(1)
  assert(HU.TabModel().shownToAll and hsent[#hsent].msg:find("^HB;" .. R8 .. ";b;"), "plan montré à tout le raid")
  HU.SetShownToAll(false)
  advance(1)
  assert(not HU.TabModel().shownToAll, "plus montré")
  -- Dessin : titres et boutons affichés
  local page = CreateFrame("Frame")
  HU.BuildTab(page)
  HU.RefreshTab(page)
  assert(anyText("Tanks") and anyText("Groupes") and anyText("Dissipations") and anyText("Envoyer au raid") and anyText("Plan de base"), "grille dessinée avec ses titres")
  -- Menus : la liste des plans s'ouvre et change de plan ; « Remplacer par… » remplace l'absent
  local realChoices, lastMenu = ns.Kit.choices, nil
  ns.Kit.choices = function(a, items) lastMenu = realChoices(a, items) return lastMenu end
  do
    local t = page.planBtn:GetText() or ""
    assert(t:find("Media\\ChevronDown", 1, true) and not t:find("UI-ScrollBar", 1, true), "choix du plan des soins : chevron de l'addon, pas la flèche du jeu (" .. t .. ")")
  end
  rawget(page.planBtn, "scripts").OnClick(page.planBtn)
  assert(lastMenu and lastMenu.buttons[2]:IsShown(), "liste des plans ouverte")
  rawget(lastMenu.buttons[2], "scripts").OnClick()
  assert(HU.TabModel().title == "Ragnaros", "plan choisi dans la liste")
  HU.SelectPlan(1)
  HU.RefreshTab(page)
  local replaceBtn
  for _, b in ipairs(page.pool.buttons) do if b:IsShown() and rawget(b.label, "text") == "Remplacer par…" then replaceBtn = b end end
  assert(replaceBtn, "bouton « Remplacer par… » pour l'absent")
  lastMenu = nil
  rawget(replaceBtn, "scripts").OnClick(replaceBtn)
  assert(lastMenu, "menu des remplaçants ouvert")
  rawget(lastMenu.buttons[1], "scripts").OnClick()
  assert(H.Pending() >= 1 and not HU.TabModel().absents[1], "absent remplacé")
  H.Discard()
  ns.Kit.choices = realChoices
  -- Textes réutilisés : un nom reprend l'alignement à gauche même si le texte servait avant à un titre centré
  local justify = {}
  for _, t in ipairs(page.pool.texts) do justify[t] = "CENTER" t.SetJustifyH = function(self, j) justify[self] = j end end
  HU.RefreshTab(page)
  for _, t in ipairs(page.pool.texts) do
    if rawget(t, "text") == "Soigneur" then assert(justify[t] == "LEFT", "texte réutilisé : aligné à gauche") end
    t.SetJustifyH = nil
  end
  -- Largeurs : la grille tient dans la fenêtre, même à 40 joueurs (8 groupes) et 3 tanks, fenêtre par défaut ou au plus étroit
  for _, case in ipairs({ { 556, 3, 8 }, { 430, 3, 8 }, { 556, 2, 4 }, { 430, 4, 8 }, { 1000, 2, 8 } }) do
    local width, nT, nG = case[1], case[2], case[3]
    local lay = HU.Layout(width, nT, nG)
    local total = lay.name + nT * lay.tank + nG * lay.group + 4 * lay.dispel + 2 * lay.gap
    assert(total <= width, ("grille de %d px pour %d px (%d tanks, %d groupes)"):format(total, width, nT, nG))
    assert(lay.group >= 16 and lay.tank >= 26 and lay.dispel >= 26, ("colonnes trop étroites à %d px"):format(width))
    assert(lay.cell <= lay.group - 2 and lay.cell >= 14, ("case de %d px pour une colonne de %d px"):format(lay.cell, lay.group))
  end
  assert(HU.Layout(1000, 2, 8).name == 170 and HU.Layout(1000, 2, 8).dispel >= 80, "fenêtre large : mise en page complète, nom des dissipations en tête")
  -- Barre d'envoi : sur une ligne si la place suffit, sinon « + Ajouter » au-dessus
  assert(HU.Layout(556, 3, 8).footOneLine and not HU.Layout(430, 3, 8).footOneLine, "barre d'envoi : une ligne seulement si elle tient")
  -- Fenêtre étroite : pastilles seules en tête des dissipations, leurs noms sur une ligne à part
  page.sf.GetWidth = function() return 438 end
  RA.test = { members = {} } for i = 1, 40 do RA.test.members[i] = "J" .. i end
  HU.RefreshTab(page)
  assert(anyText("|t Magie   |T"), "fenêtre étroite : ligne des dissipations")
  RA.test = nil page.sf.GetWidth = nil
  -- Sans droit : rien ne change
  roster[1][2] = 0
  H.Discard()
  m = HU.TabModel()
  assert(not m.canEdit, "sans droit : lecture seule")
  HU.Click("Lysia", "group:1")
  assert(H.Pending() == 0, "sans droit : clic sans effet")
  HU.RefreshTab(page)
  roster[1][2] = 2
  for name, v in pairs(keep) do
    if name == "Current" then RA.Current = v elseif name == "versions" then RA.versions = v else _G[name] = v end
  end
  ForeverRosterDB.healEdits = nil
end
healsSim()
-- 10 bis. Raid d'essai : un plan des soins d'exemple, l'onglet « Soins » et « Envoyer au raid » sans rien envoyer
do
  local RA, H, HU = ns.Raid, ns.Heals, ns.HealsUI
  local keepG, keepR = IsInGroup, IsInRaid
  IsInGroup, IsInRaid = function() return false end, function() return false end
  assert(RA.StartTest(), "raid d'essai lancé")
  local id, plans = H.Plans()
  assert(id == "essai" and plans[0] and plans[1] and plans[1].boss == "Ragnaros", "plan d'exemple du raid d'essai")
  assert(ns.UI.NavVisible("soins"), "onglet Soins visible pendant le raid d'essai")
  local sentBefore = 0
  local realSend = C_ChatInfo
  C_ChatInfo = { RegisterAddonMessagePrefix = function() return true end, SendAddonMessage = function() sentBefore = sentBefore + 1 return 0 end }
  H.Edit(0)
  H.Toggle(0, "Mirelle", "group:2")
  assert(H.Send(), "envoyé (raid d'essai)")
  assert(sentBefore == 0, "rien ne part aux autres joueurs pendant le raid d'essai")
  C_ChatInfo = realSend
  RA.StopTest()
  IsInGroup, IsInRaid = keepG, keepR
  ForeverRosterDB.healEdits, ForeverRosterDB.heals = nil, nil
end
-- 11. Copies d'un même perso (rapport de Flo, 12/12/2026) : les vieilles copies gardées sous « nom + royaume » (avant que le
-- jeu ne cesse de donner le royaume) ne partent plus avec « Tout renvoyer », et le relevé du perso efface la sienne
do
  local E = ns.Export
  local keepChars, keepGUID = ForeverRosterDB.chars, UnitGUID
  ForeverRosterDB.chars = {
    ["Dëap-CAMWOW EU4 Realm 3 PvE"] = { recipes = {}, snapshot = { header = { name = "Dëap", guid = "Player-6937-01311CF1" }, lines = {}, at = 100 } },
    ["Dëap-"] = { recipes = {}, snapshot = { header = { name = "Dëap", guid = "Player-6937-01311CF1" }, lines = {}, at = 200 } },
    ["Sley-"] = { recipes = {}, snapshot = { header = { name = "Sley" }, lines = {}, at = 50 } },
    ["Tournicoti-CAMWOW EU4 Realm 3 PvE"] = { recipes = {}, snapshot = { header = { name = "Tournicoti", guid = "Player-6937-00667019" }, lines = {}, at = 10 } },
  }
  local keys = {}
  for _, e in ipairs(E.Characters()) do keys[#keys + 1] = e.key end
  table.sort(keys)
  assert(table.concat(keys, "|") == "Dëap-|Sley-|Tournicoti-CAMWOW EU4 Realm 3 PvE", "une seule copie par perso : la plus récente (" .. table.concat(keys, "|") .. ")")
  UnitGUID = function(u) if u == "player" then return "Player-6937-00667019" end return nil end
  E.Snapshot(true)
  assert(ForeverRosterDB.chars["Tournicoti-CAMWOW EU4 Realm 3 PvE"].snapshot == nil, "relevé du perso : sa vieille copie effacée")
  assert(ForeverRosterDB.chars[ns.charKey()].snapshot, "relevé du perso gardé")
  ForeverRosterDB.chars, UnitGUID = keepChars, keepGUID
end
-- 14. Notes de strat (1.9.0) : une fiche avec seulement un rappel compte parmi les fiches du raid ; une fiche vide non
do
  local realCur = RA.Current
  RA.Current = function() return { entry = { raid = { id = "r-rappel", time = 0 } }, bosses = { [1] = { name = "Garr", rows = {}, strat = { "Bannir les adds" } }, [2] = { name = "Vide", rows = {}, strat = {} } } } end
  local list = RA.Sheets()
  assert(#list == 1 and list[1].name == "Garr", "fiche avec seulement un rappel : parmi les fiches du raid")
  RA.Current = realCur
end
-- 15. Notes de strat (1.9.0, Strat.lua) : fiches de la soirée, ma tâche, fiche affichée, retouche, annonce
local function stratSim()
  local RA, S = ns.Raid, ns.Strat
  assert(S, "module Strat chargé")
  local keep = { IsInRaid = IsInRaid, GetNumGroupMembers = GetNumGroupMembers, GetRaidRosterInfo = GetRaidRosterInfo, C_ChatInfo = C_ChatInfo,
    UnitName = UnitName, UnitGUID = UnitGUID, GetServerTime = GetServerTime, time = time, GetTime = GetTime, C_Timer = C_Timer, Current = RA.Current,
    InCombatLockdown = InCombatLockdown, UnitAffectingCombat = UnitAffectingCombat, UnitIsDead = UnitIsDead, UnitIsGroupLeader = UnitIsGroupLeader,
    UnitIsGroupAssistant = UnitIsGroupAssistant, versions = RA.versions, SendChatMessage = SendChatMessage }
  local clock = 1798600000
  local timers = {}
  local function advance(sec)
    clock = clock + sec
    local due = {}
    for i = #timers, 1, -1 do if timers[i].at <= clock then due[#due + 1] = table.remove(timers, i) end end
    table.sort(due, function(a, b) return a.at < b.at end)
    for _, t in ipairs(due) do t.fn() end
  end
  time, GetTime, GetServerTime = function() return clock end, function() return clock end, function() return clock end
  C_Timer = { After = function(delay, fn) timers[#timers + 1] = { at = clock + (delay or 0), fn = fn } end, NewTicker = function() return {} end }
  InCombatLockdown, UnitAffectingCombat, UnitIsDead, IsInRaid = function() return false end, function() return false end, function() return false end, function() return true end
  -- Moi (Tournicoti, chef), Gorrak, Lysia (assistante), Vesper, Kaelis, Brakka (sans l'addon)
  local roster = { { "Tournicoti", 2, 1 }, { "Gorrak", 0, 1 }, { "Lysia", 1, 2 }, { "Vesper", 0, 2 }, { "Kaelis", 0, 3 }, { "Brakka", 0, 3 } }
  GetNumGroupMembers = function() return #roster end
  GetRaidRosterInfo = function(i) local r = roster[i] if r then return r[1], r[2], r[3], 60, nil, nil end end
  UnitIsGroupLeader = function() return roster[1][2] == 2 end
  UnitIsGroupAssistant = function() return roster[1][2] == 1 end
  local sent, said, whispers = {}, {}, {}
  C_ChatInfo = { RegisterAddonMessagePrefix = function() return true end, SendAddonMessage = function(_, msg, dist) sent[#sent + 1] = { msg = msg, dist = dist } return 0 end }
  SendChatMessage = function(text, chan, _, target) if chan == "WHISPER" then whispers[#whispers + 1] = { text = text, to = target } else said[#said + 1] = text end end
  for i = #RA.queue, 1, -1 do RA.queue[i] = nil end
  local TGT
  UnitName = function(u) if u == "target" then return TGT end return keep.UnitName(u) end
  UnitGUID = function(u) if u == "target" and TGT == "Ragnaros" then return "Creature-0-4372-409-2817-11502-00004A1B2C" end return nil end
  local RID = "5d1e43ea-54e8-4b49-888f-5e19b5754f64"
  local R8 = RID:sub(1, 8)
  local function site(v)
    local gs = assert(ns.Format.ParseFRG(table.concat({ "FRG;1;gs;1;Strat", "R;" .. RID .. ";" .. (clock + 600) .. ";Molten Core;;",
      "F;" .. RID .. ";1;672;11502;Ragnaros;" .. v, "T;" .. RID .. ";1;Kick;Gorrak,Vesper,Kaelis;;o", "T;" .. RID .. ";1;Tank principal;Gorrak;",
      "D;" .. RID .. ";1;Fils à la submersion", "F;" .. RID .. ";2;;;Bandalar;" .. v, "T;" .. RID .. ";2;Décurse;Tournicoti;",
      "F;" .. RID .. ";3;663;12118;Lucifron", "END;1" }, "\n")))
    return { entry = { raid = { id = RID, time = clock + 600, name = "Molten Core" }, group = gs[1] }, bosses = gs[1].bosses[RID], heals = nil }
  end
  local data = site(100)
  RA.Current = function() return data end
  ForeverRosterDB.stratEdits = nil
  S.ResetSession()
  local function sheetNamed(name) for _, x in ipairs(S.Sheets()) do if x.name == name then return x end end end
  local function nOf(name) local _, docs = S.Docs() for n, d in pairs(docs) do if d.name == name then return n end end end
  -- Fiches du raid : celles qui ont du contenu (Lucifron, vide, n'y est pas mais reste dans S.Docs pour être rempli en jeu)
  assert(sheetNamed("Ragnaros") and sheetNamed("Bandalar") and not sheetNamed("Lucifron") and nOf("Lucifron"), "fiches du raid et boss vide")
  assert(RA.Sheets()[1] == S.Sheets()[1], "RA.Sheets rend les fiches de la soirée")
  -- Ma tâche : place dans la rotation, voisins
  local rag = sheetNamed("Ragnaros")
  local t = S.Tasks(rag, "Vesper")
  assert(#t == 1 and t[1].place == 2 and S.TaskText(t[1]) == "Kick : 2e (après Gorrak, puis Kaelis)", "Vesper : 2e de la rotation : " .. tostring(t[1] and S.TaskText(t[1])))
  local g = S.Tasks(rag, "Gorrak")
  assert(#g == 2 and S.TaskText(g[1]) == "Kick : 1er (puis Vesper)" and S.TaskText(g[2]) == "Tank principal", "Gorrak : 1er, et tank")
  assert(S.TaskText(S.Tasks(rag, "Kaelis")[1]) == "Kick : 3e (après Vesper)", "Kaelis : dernier")
  local plain = { rows = { { label = "Kick", names = { "Gorrak", "Vesper" }, text = "", ordered = false } }, strat = {} }
  assert(S.TaskText(S.Tasks(plain, "Vesper")[1]) == "Kick", "ligne sans ordre : l'intitulé seul")
  assert(#S.Tasks(rag, "Lysia") == 0, "pas de tâche")
  assert(table.concat(RA.MyTasks(rag, "Vesper"), "|") == "Kick : 2e (après Gorrak, puis Kaelis)", "bandeau : place dans la rotation")
  local lines = RA.SheetLines(rag)
  assert(lines[1].label == "Kick" and lines[1].value == "1 Gorrak, 2 Vesper, 3 Kaelis" and lines[2].value == "Gorrak", "fiche entière : rotation numérotée")
  ForeverRosterDB.lang = "en"
  assert(S.TaskText(S.Tasks(rag, "Vesper")[1]) == "Kick: 2nd (after Gorrak, then Kaelis)", "en anglais")
  local ords = {}
  for _, n in ipairs({ 1, 2, 3, 4, 11, 12, 13, 21, 22 }) do ords[#ords + 1] = S.Ordinal(n) end
  assert(table.concat(ords, ",") == "1st,2nd,3rd,4th,11th,12th,13th,21st,22nd", "rangs en anglais : " .. table.concat(ords, ","))
  ForeverRosterDB.lang = nil
  assert(S.Ordinal(1) == "1er" and S.Ordinal(2) == "2e", "rangs en français")
  -- Fiche affichée : rien, puis boss ciblé, rencontre, choix du chef ; boss sans identifiants reconnu par son nom
  assert(S.Shown() == nil, "rien d'affiché sans cible ni choix")
  TGT = "Ragnaros"
  fire("PLAYER_TARGET_CHANGED")
  local n, src = S.Shown()
  assert(n == nOf("Ragnaros") and src == "target", "boss ciblé")
  fire("ENCOUNTER_START", 672, "Ragnaros", 9, 40)
  n, src = S.Shown()
  assert(n == nOf("Ragnaros") and src == "encounter", "rencontre en cours")
  fire("ENCOUNTER_END", 672, "Ragnaros", 9, 40, 1)
  TGT = "Bandalar"
  fire("PLAYER_TARGET_CHANGED")
  n, src = S.Shown()
  assert(n == nOf("Bandalar") and src == "target", "boss sans identifiants : reconnu par son nom")
  TGT = nil
  S.ResetSession()
  fire("CHAT_MSG_ADDON", "FRoster", "NB;" .. R8 .. ";p;Bandalar", "RAID", "Lysia")
  n, src = S.Shown()
  assert(n == nOf("Bandalar") and src == "leader", "choix d'une assistante")
  S.ResetSession()
  -- Retouche : ordre changé, texte nettoyé, envoi NR, réception chez les autres, version du site plus récente
  local rn = nOf("Ragnaros")
  S.Move(rn, 1, "Vesper", -1)
  assert(S.IsChanged(rn, 1, "names") and S.Pending() == 1, "ordre changé : 1 changement")
  S.SetText(rn, 2, "a;b|c\nd")
  S.SetStrat(rn, 2, "Reculer avant le knockback")
  assert(S.Pending() == 3 and S.IsChanged(rn, "strat", 2), "consigne et rappel changés")
  local s0 = #sent
  assert(S.Send(), "retouche envoyée")
  advance(1)
  local nr, hr = 0, 0
  for i = s0 + 1, #sent do if sent[i].msg:find("^NR;") then nr = nr + 1 elseif sent[i].msg:find("^HR;") then hr = hr + 1 end end
  assert(nr >= 1 and hr == 0, "messages NR, aucun HR")
  rag = sheetNamed("Ragnaros")
  assert(rag.rows[1].names[1] == "Vesper" and rag.rows[2].text == "a b c d" and rag.strat[2] == "Reculer avant le knockback", "retouche appliquée chez moi, texte nettoyé")
  -- Chez un autre joueur : la retouche reçue d'une assistante remplace la fiche du site
  local msgs = {}
  for i = s0 + 1, #sent do if sent[i].msg:find("^NR;") then msgs[#msgs + 1] = sent[i].msg end end
  ForeverRosterDB.stratEdits = nil
  S.ResetSession()
  assert(sheetNamed("Ragnaros").rows[1].names[1] == "Gorrak", "sans retouche : la fiche du site")
  for _, m in ipairs(msgs) do fire("CHAT_MSG_ADDON", "FRoster", m, "RAID", "Lysia") end
  assert(sheetNamed("Ragnaros").rows[1].names[1] == "Vesper" and sheetNamed("Ragnaros").rows[2].text == "a b c d", "retouche reçue d'une assistante")
  -- Une fiche du site plus récente l'emporte
  data = site(clock + 100)
  assert(sheetNamed("Ragnaros").rows[1].names[1] == "Gorrak", "fiche du site plus récente : elle l'emporte")
  data = site(100)
  -- Sans droit : rien ne change
  roster[1][2] = 0
  S.Move(rn, 1, "Vesper", 1)
  S.SetText(rn, 2, "rien")
  assert(S.Pending() == 0, "sans droit : retouche sans effet")
  roster[1][2] = 2
  -- Remplacement d'un absent dans toutes les fiches ; boss vide rempli en jeu
  S.Replace("Kaelis", "Brakka")
  local _, w = S.Docs()
  assert(S.Working(rn) and S.Working(rn).rows[1].names[3] == "Brakka", "Kaelis remplacé par Brakka")
  local ln = nOf("Lucifron")
  local row = S.AddRow(ln)
  S.SetLabel(ln, row, "Kick")
  S.AddName(ln, row, "Gorrak")
  S.SetOrdered(ln, row, true)
  assert(S.Send(), "fiches retouchées envoyées")
  advance(1)
  assert(sheetNamed("Lucifron") and sheetNamed("Lucifron").rows[1].ordered == true, "boss vide rempli en jeu : parmi les fiches")
  -- Annonce et chuchotements (ceux qui n'ont pas l'addon et ont une tâche)
  RA.versions = { Gorrak = { v = "1.9.0" }, Vesper = { v = "1.9.0" } }
  local rn2 = nOf("Ragnaros")
  local text = S.AnnounceText(rn2)
  assert(text:find("^Strat · Ragnaros · Kick : 1 Vesper, 2 Gorrak, 3 Brakka") and text:find("Fils à la submersion", 1, true), "annonce : " .. text)
  local wt = S.WhisperTexts(rn2)
  assert(wt.Brakka and wt.Brakka:find("Kick : 3e", 1, true) and not wt.Vesper and not wt.Gorrak and not wt.Kaelis, "chuchotement : seulement Brakka")
  for name, v in pairs(keep) do
    if name == "Current" then RA.Current = v elseif name == "versions" then RA.versions = v else _G[name] = v end
  end
  ForeverRosterDB.stratEdits = nil
  S.ResetSession()
end
stratSim()
-- 15 bis. Journal de raid : le plan de salle partagé en raid (1.12.0, Plans.lua), troisième type de RaidDocs : ma place, retouche
-- des joueurs d'une position par le chef et ses assistants, version la plus récente, rattrapage, /reload, annonce, chuchotements,
-- file pendant un combat de boss. Raid du site simulé : RA.Current() remplacé le temps du test.
local function plansSim()
  local RA, P, J = ns.Raid, ns.Plans, ns.Journal
  assert(P and P.For and P.Doc and P.Mine and P.Move and P.Remove and P.Pending and P.Send and P.Discard and P.AnnounceText
    and P.Announce and P.WhisperTexts and P.Whisper, "Plans.lua chargé : ns.Plans")
  local keep = { IsInRaid = IsInRaid, GetNumGroupMembers = GetNumGroupMembers, GetRaidRosterInfo = GetRaidRosterInfo, C_ChatInfo = C_ChatInfo,
    UnitName = UnitName, GetServerTime = GetServerTime, time = time, GetTime = GetTime, C_Timer = C_Timer, Current = RA.Current,
    InCombatLockdown = InCombatLockdown, UnitAffectingCombat = UnitAffectingCombat, UnitIsDead = UnitIsDead, UnitIsGroupLeader = UnitIsGroupLeader,
    UnitIsGroupAssistant = UnitIsGroupAssistant, versions = RA.versions, SendChatMessage = SendChatMessage, journal = ForeverRosterDB.journal,
    test = RA.test }
  local clock = 1798700000
  local timers = {}
  local function advance(sec)
    clock = clock + sec
    local due = {}
    for i = #timers, 1, -1 do if timers[i].at <= clock then due[#due + 1] = table.remove(timers, i) end end
    table.sort(due, function(a, b) return a.at < b.at end)
    for _, t in ipairs(due) do t.fn() end
  end
  time, GetTime, GetServerTime = function() return clock end, function() return clock end, function() return clock end
  C_Timer = { After = function(delay, fn) timers[#timers + 1] = { at = clock + (delay or 0), fn = fn } end, NewTicker = function() return {} end }
  InCombatLockdown, UnitAffectingCombat, UnitIsDead, IsInRaid = function() return false end, function() return false end, function() return false end, function() return true end
  -- Moi (Tournicoti, chef), Gorrak, Lysia (assistante), Vesper, Brakka (sans l'addon), Vex (sans l'addon)
  local roster = { { "Tournicoti", 2, 1 }, { "Gorrak", 0, 1 }, { "Lysia", 1, 2 }, { "Vesper", 0, 2 }, { "Brakka", 0, 3 }, { "Vex", 0, 3 } }
  GetNumGroupMembers = function() return #roster end
  GetRaidRosterInfo = function(i) local r = roster[i] if r then return r[1], r[2], r[3], 60, nil, nil end end
  UnitIsGroupLeader = function() return roster[1][2] == 2 end
  UnitIsGroupAssistant = function() return roster[1][2] == 1 end
  local LOCK = (Enum and Enum.SendAddonMessageResult and Enum.SendAddonMessageResult.AddOnMessageLockdown) or 11
  local sent, said, whispers, result = {}, {}, {}, 0
  C_ChatInfo = { RegisterAddonMessagePrefix = function() return true end, SendAddonMessage = function(_, msg, dist) if result ~= 0 then return result end sent[#sent + 1] = { msg = msg, dist = dist } return 0 end }
  SendChatMessage = function(text, chan, _, target) if chan == "WHISPER" then whispers[#whispers + 1] = { text = text, to = target } else said[#said + 1] = text end end
  for i = #RA.queue, 1, -1 do RA.queue[i] = nil end
  local RID = "7d1e43ea-54e8-4b49-888f-5e19b5754f65"
  local R8 = RID:sub(1, 8)
  local GID = "8a1e2d3c-b4a5-4697-8a7b-6c5d4e3f2a1c"
  local at = 1798000000
  -- Bloc FRJ du site : plan d'Onyxia (5 positions), version v ; at croît à chaque chargement
  local function site(v, who3, who2)
    at = at + 1
    local text = table.concat({ "FRJ;1;" .. GID .. ";" .. at .. ";Les Veilleurs",
      "P;" .. RID .. ";1;ony:onyxia;" .. v,
      "Q;" .. RID .. ";1;1;t;500;120;Tank;Gorrak",
      "Q;" .. RID .. ";1;2;m;250;400;Mêlée gauche;" .. (who2 or "Tournicoti,Greta"),
      "Q;" .. RID .. ";1;3;h;480;300;Soins;" .. (who3 or "Ysalis,Thalion"),
      "Q;" .. RID .. ";1;4;r;700;400;Distance;Vex,Pikou",
      "Q;" .. RID .. ";1;5;a;520;760;Adds;Brakka",
      "END;6" }, "\n")
    assert(J.Load(text, "collage") == 1, "bloc FRJ chargé")
  end
  local data = { entry = { raid = { id = RID, time = clock + 600, name = "Onyxia's Lair" } }, bosses = {} }
  RA.Current = function() return data end
  RA.test = nil
  ForeverRosterDB.journal = nil
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  local errs = 0
  for _, l in ipairs(printed) do if l:find("erreur") then errs = errs + 1 end end
  local function names(n, marker)
    for _, p in ipairs(P.Doc(n).positions) do if p.marker == marker then return table.concat(p.names, ",") end end
  end
  local function lastEdit(from) -- messages PR partis depuis from
    local out = {}
    for i = from + 1, #sent do if sent[i].msg:find("^PR;") then out[#out + 1] = sent[i].msg end end
    return out
  end

  -- 1. Plan du site pour Onyxia ; ma place : « Mêlée gauche », marqueur 2 ; « prénom + nom » reconnu
  site(clock - 3600)
  local n = P.For("ony:onyxia")
  assert(n == 1 and P.For("ony:inconnu") == nil, "P.For : le plan du boss, nil pour un boss sans plan")
  local mine = P.Mine(n)
  assert(mine and mine.name == "Mêlée gauche" and mine.marker == 2, "ma place : Mêlée gauche, marqueur 2")
  assert(P.Mine(99) == nil, "pas de plan, pas de place")
  -- « prénom + nom » : Tournicoti n'est que dans la position 3, écrit avec son nom de famille → c'est ma place
  site(clock - 3600, "Tournicoti Tournicoton,Ysalis", "Greta")
  local full = P.Mine(n)
  assert(full and full.marker == 3 and full.name == "Soins", "plan « Tournicoti Tournicoton » : ma place, position 3")
  -- l'autre sens : le plan a le prénom seul, le joueur du raid s'appelle « Tournicoti Tournicoton »
  site(clock - 3600, "Ysalis,Thalion", "Tournicoti,Greta")
  local long = P.Mine(n, "Tournicoti Tournicoton")
  assert(long and long.marker == 2 and P.Mine(n, "Tournicoti-Forever EU").marker == 2, "nom complet du raid : la position du prénom")
  assert(P.Mine(n, "Tournicotin") == nil, "un autre prénom : pas ma place")
  site(clock - 3600, "Ysalis,Thalion")
  assert(P.Mine(n).marker == 2, "retour au plan d'origine")
  assert(P.Pending() == 0 and not P.Send(), "rien à envoyer sans retouche")

  -- 2. Chef : Vex passe en position 3 ; Send, les autres le voient en 3 ; simple membre refusé
  roster[1][2] = 0
  assert(P.Move(n, "Vex", 3) == false and P.Pending() == 0 and not P.Send(), "simple membre : rien ne bouge, Send refusé")
  roster[1][2] = 2
  assert(P.Move(n, "Vex", 9) == false, "position inconnue : refusé")
  assert(P.Move(n, "Vex", 3) == true, "chef : Vex en position 3")
  assert(P.Pending() == 1, "un seul changement : Vex a changé de position")
  advance(30)
  local s0 = #sent
  assert(P.Send(), "retouche envoyée")
  local msgs = lastEdit(s0)
  assert(#msgs >= 1, "messages PR partis")
  for _, m in ipairs(msgs) do assert(#m <= 255 and m:find("^PR;" .. R8 .. ";") and sent[s0 + 1].dist == "RAID", "PR ≤ 255 octets, au raid") end
  assert(names(n, 3) == "Ysalis,Thalion,Vex" and names(n, 4) == "Pikou" and P.Pending() == 0, "retouche appliquée chez moi")
  -- chez un autre joueur : la retouche reçue de Lysia (assistante)
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  assert(names(n, 4) == "Vex,Pikou", "sans retouche : le plan du site")
  for _, m in ipairs(msgs) do fire("CHAT_MSG_ADDON", "FRoster", m, "RAID", "Lysia") end
  assert(names(n, 3) == "Ysalis,Thalion,Vex" and names(n, 4) == "Pikou", "les autres voient Vex en position 3")
  -- un simple membre ne retouche pas
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  for _, m in ipairs(msgs) do fire("CHAT_MSG_ADDON", "FRoster", m, "RAID", "Vesper") end
  assert(names(n, 4) == "Vex,Pikou", "retouche d'un simple membre ignorée")

  -- 3. La version la plus récente l'emporte : retouche 21:00 contre bloc du site 20:00, puis site 22:00
  for _, m in ipairs(msgs) do fire("CHAT_MSG_ADDON", "FRoster", m, "RAID", "Lysia") end
  local editedAt = clock
  site(editedAt - 3600)
  assert(names(n, 3) == "Ysalis,Thalion,Vex", "retouche à 21:00, site à 20:00 : la retouche reste")
  site(editedAt + 3600)
  assert(names(n, 3) == "Ysalis,Thalion" and names(n, 4) == "Vex,Pikou", "site à 22:00 : le site l'emporte")
  site(editedAt - 3600)
  assert(names(n, 3) == "Ysalis,Thalion,Vex", "et la retouche plus récente que le site de nouveau")

  -- 4. Place, nom et rôle viennent du site ; seules les personnes d'une retouche reçue comptent (positions par marqueur)
  local forged = ns.RaidDocs.copy(P.Doc(n))
  forged.positions[1].name, forged.positions[1].role, forged.positions[1].x = "Pirate", "h", 5
  forged.positions[1].names = { "Gorrak", "Brakka" }
  forged.positions[2].marker = 7 -- marqueur que le site n'a pas : ignoré
  forged.positions[3].names = { "A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10", "A11", "A12" }
  forged.positions[#forged.positions + 1] = { marker = 4, role = "r", x = 1, y = 1, name = "Doublon", names = { "Zorg" } } -- marqueur déjà pris
  for _, m in ipairs(P.Pack(R8, clock + 100, { [n] = forged })) do fire("CHAT_MSG_ADDON", "FRoster", m, "RAID", "Lysia") end
  local got = P.Doc(n)
  assert(got.positions[1].name == "Tank" and got.positions[1].role == "t" and got.positions[1].x == 500, "nom, rôle et place restent ceux du site")
  assert(names(n, 1) == "Gorrak,Brakka", "mais ses joueurs changent")
  assert(#got.positions == 5 and names(n, 2) == "Tournicoti,Greta", "marqueur inconnu ignoré : la position 2 garde ses joueurs")
  assert(select(2, names(n, 3):gsub(",", ",")) == 9 and names(n, 3):find("^A1,A2"), "10 joueurs au plus par position")
  assert(names(n, 4) == "Pikou", "un marqueur n'est lu qu'une fois")
  -- texte illisible : rien de cassé
  fire("CHAT_MSG_ADDON", "FRoster", "PR;" .. R8 .. ";" .. (clock + 200) .. ";1;1;P;x;;oups\nQ;1;99;z;a;b;;", "RAID", "Lysia")
  fire("CHAT_MSG_ADDON", "FRoster", "PR;" .. R8 .. ";" .. (clock + 200) .. ";1;1;Q;1;1;t;1;1;Pirate;Zed", "RAID", "Lysia")
  assert(names(n, 1) == "Gorrak,Brakka", "texte illisible ou Q sans P : ignoré")
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  site(clock - 3600)

  -- 5. Joueur arrivé en cours de soirée : il demande, le chef répond au raid
  advance(30)
  assert(P.Move(n, "Vex", 3) and P.Send(), "retouche du chef")
  advance(30)
  s0 = #sent
  fire("CHAT_MSG_ADDON", "FRoster", "PQ;" .. R8 .. ";0", "RAID", "Newbie")
  advance(10)
  local answer = lastEdit(s0)
  assert(#answer >= 1 and sent[s0 + 1].dist == "RAID", "le chef répond au raid")
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  assert(names(n, 3) == "Ysalis,Thalion", "le nouveau n'a que le plan du site")
  for _, m in ipairs(answer) do fire("CHAT_MSG_ADDON", "FRoster", m, "RAID", "Lysia") end
  assert(names(n, 3) == "Ysalis,Thalion,Vex", "il reçoit la retouche")
  -- il demande de lui-même : message PQ au raid, une fois par minute
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  advance(100)
  s0 = #sent
  assert(P.AskEdits() and sent[s0 + 1].msg == "PQ;" .. R8 .. ";0" and not P.AskEdits(), "demande PQ, une fois par minute")

  -- 6. /reload : la retouche reçue est toujours là
  for _, m in ipairs(answer) do fire("CHAT_MSG_ADDON", "FRoster", m, "RAID", "Lysia") end
  P.ResetSession()
  assert(names(n, 3) == "Ysalis,Thalion,Vex" and ForeverRosterDB.planEdits[RID], "après /reload, la retouche reçue est toujours là")

  -- 7. Annonce : une ligne par position, « {rt1} Tank : Gorrak » ; raid d'essai : rien au chat
  local lines = P.AnnounceText(n)
  assert(#lines == 5 and lines[1] == "{rt1} Tank : Gorrak" and lines[3] == "{rt3} Soins : Ysalis, Thalion, Vex", "5 lignes : " .. table.concat(lines, " | "))
  assert(P.AnnounceText(99) == nil, "pas de plan, pas d'annonce")
  ForeverRosterDB.lang = "en"
  assert(P.AnnounceText(n)[1] == "{rt1} Tank: Gorrak", "annonce dans la langue du joueur : " .. tostring(P.AnnounceText(n)[1]))
  ForeverRosterDB.lang = nil
  assert(P.Announce(n) and #said == 5 and said[1] == "{rt1} Tank : Gorrak", "annoncé au raid : " .. #said)
  said = {}
  RA.test = { send = function() return true end, data = data }
  assert(P.Announce(n) and #said == 0, "raid d'essai : rien au chat")
  RA.test = nil

  -- 8. Chuchotements : ceux qui n'ont pas l'addon, une ligne par joueur, jamais en combat de boss ni en raid d'essai
  RA.versions = { Gorrak = { v = "1.12.0" }, Lysia = { v = "1.12.0" } }
  local w = P.WhisperTexts(n)
  assert(w.Brakka == "Ta place : {rt5} Adds" and w.Vex == "Ta place : {rt3} Soins" and not w.Gorrak and not w.Tournicoti and not w.Pikou,
    "chuchotement : seulement ceux du raid sans l'addon : " .. tostring(w.Vex))
  assert(P.Whisper(n), "chuchotements lancés")
  advance(4)
  local to = {}
  for _, x in ipairs(whispers) do to[#to + 1] = x.to end
  table.sort(to)
  assert(#whispers == 2 and to[1] == "Brakka" and to[2] == "Vex", "un chuchotement par joueur sans l'addon : " .. #whispers)
  whispers = {}
  RA.test = { send = function() return true end, data = data }
  P.Whisper(n)
  advance(4)
  assert(#whispers == 0, "raid d'essai : aucun chuchotement")
  RA.test = nil
  fire("ENCOUNTER_START", 1084, "Onyxia", 9, 40)
  assert(not P.Whisper(n) and not P.Announce(n) and #whispers == 0, "pas de chuchotement ni d'annonce pendant le combat de boss")
  fire("ENCOUNTER_END", 1084, "Onyxia", 9, 40, 1)

  -- 9. Retouche envoyée pendant un combat de boss : mise en file, partie après
  advance(30)
  fire("ENCOUNTER_START", 1084, "Onyxia", 9, 40)
  result = LOCK
  assert(P.Move(n, "Pikou", 3) and P.Send(), "retouche faite pendant le combat")
  assert(names(n, 3):find("Pikou"), "appliquée chez moi tout de suite")
  s0 = #sent
  assert(#lastEdit(s0) == 0 and #RA.queue >= 1, "mise en file pendant le combat")
  result = 0
  fire("ENCOUNTER_END", 1084, "Onyxia", 9, 40, 1)
  advance(5)
  assert(#lastEdit(s0) >= 1 and #RA.queue == 0, "partie après le combat")

  -- 10. Retirer un joueur ; abandon des changements ; 10 joueurs au plus
  assert(P.Remove(n, "Pikou") and P.Pending() == 1 and not table.concat(P.Working(n).positions[3].names, ","):find("Pikou"), "joueur retiré (copie de travail)")
  assert(not P.Remove(n, "Inconnu"), "joueur absent : rien à retirer")
  P.Discard()
  assert(P.Pending() == 0 and names(n, 3):find("Pikou"), "changements abandonnés")
  assert(names(n, 4) == "", "la position 4 est vide")
  for i = 1, 10 do assert(P.Move(n, "B" .. i, 4), "B" .. i .. " tient dans la position") end
  assert(not P.Move(n, "B11", 4), "10 joueurs au plus par position")
  P.Discard()

  -- 11. Position pleine ou marqueur inconnu : aucune copie de travail ne reste (sinon Annuler et Envoyer grisés et les retouches
  -- reçues ensuite cachées)
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  roster[1][2] = 2
  site(clock - 3600, "A1,A2,A3,A4,A5,A6,A7,A8,A9,A10")
  assert(names(n, 3) == "A1,A2,A3,A4,A5,A6,A7,A8,A9,A10", "position 3 pleine")
  assert(P.Move(n, "Vex", 3) == false, "position pleine : refusé")
  assert(P.Working(n) == nil and P.Pending() == 0, "position pleine : pas de copie de travail oubliée (obtenu " .. tostring(P.Working(n)) .. ")")
  assert(P.Move(n, "Vex", 9) == false, "marqueur inconnu : refusé")
  assert(P.Working(n) == nil, "marqueur inconnu : pas de copie de travail oubliée")
  assert(P.Remove(n, "Inconnu") == false and P.Working(n) == nil, "retrait d'un absent : pas de copie de travail oubliée")
  clock = clock + 100
  local late = ns.RaidDocs.copy(P.Doc(n))
  late.positions[1].names = { "Gorrak", "Zed" }
  for _, m in ipairs(P.Pack(R8, clock, { [n] = late })) do fire("CHAT_MSG_ADDON", "FRoster", m, "RAID", "Lysia") end
  assert(names(n, 1) == "Gorrak,Zed", "retouche reçue après un clic sur une position pleine : visible (obtenu " .. tostring(names(n, 1)) .. ")")
  assert(P.Move(n, "Vex", 9) == false and P.Working(n) == nil, "marqueur inconnu puis retouche : toujours rien de caché")
  late.positions[1].names = { "Gorrak", "Zed", "Yara" }
  clock = clock + 100
  for _, m in ipairs(P.Pack(R8, clock, { [n] = late })) do fire("CHAT_MSG_ADDON", "FRoster", m, "RAID", "Lysia") end
  assert(names(n, 1) == "Gorrak,Zed,Yara", "deuxième retouche reçue : visible aussi")

  -- 12. Expéditeur d'une retouche : gardé quel que soit son âge, sauf une réponse de rattrapage (reçue pendant qu'une demande est en cours)
  local function receiveFrom(who, version, names1)
    local d = ns.RaidDocs.copy(P.Doc(n))
    d.positions[1].names = names1
    for _, m in ipairs(P.Pack(R8, version, { [n] = d })) do fire("CHAT_MSG_ADDON", "FRoster", m, "RAID", who) end
  end
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  site(clock - 3600)
  -- (a) envoyée par un assistant pendant un combat de boss, partie à la fin, reçue 5 minutes plus tard : l'expéditeur reste
  local sentAt = clock
  advance(300)
  receiveFrom("Lysia-Forever EU", sentAt, { "Gorrak", "Tard" })
  assert(P.Retouch(n) and P.Retouch(n).at == sentAt and P.Retouch(n).by == "Lysia",
    "retouche envoyée pendant un combat, reçue 5 minutes après : « plan envoyé par Lysia » (obtenu " .. tostring(P.Retouch(n) and P.Retouch(n).by) .. ")")
  -- (b) réponse de rattrapage à MA demande : le relayeur n'est pas crédité
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  advance(100)
  assert(P.AskEdits(), "ma demande de rattrapage")
  advance(2)
  receiveFrom("Lysia-Forever EU", clock - 900, { "Gorrak", "Ancien" })
  assert(P.Retouch(n) and P.Retouch(n).by == nil, "réponse à ma demande : pas d'expéditeur (obtenu " .. tostring(P.Retouch(n) and P.Retouch(n).by) .. ")")
  -- (c) la demande d'un AUTRE ne touche pas mon jugement : une retouche d'origine du chef, juste après, garde son expéditeur
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  advance(100)
  fire("CHAT_MSG_ADDON", "FRoster", "PQ;" .. R8 .. ";0", "RAID", "Newbie")
  advance(2)
  receiveFrom("Lysia-Forever EU", clock - 1, { "Gorrak", "Origine" })
  assert(P.Retouch(n) and P.Retouch(n).by == "Lysia", "retouche d'origine juste après la demande d'un autre : expéditeur gardé (obtenu " .. tostring(P.Retouch(n) and P.Retouch(n).by) .. ")")
  -- (c2) ma demande, puis trois plans relayés à 10 s d'écart (le dernier à plus de 20 s de la demande) : aucun n'a d'expéditeur ;
  -- 31 s après le dernier, une retouche d'origine garde le sien
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  advance(100)
  assert(P.AskEdits(), "ma demande")
  for i = 1, 3 do
    advance(10)
    receiveFrom("Lysia-Forever EU", clock - 60 * (4 - i), { "Gorrak", "Relais" .. i })
    assert(P.Retouch(n) and P.Retouch(n).by == nil, "plan relayé n°" .. i .. " (" .. (10 * i) .. " s après ma demande) : pas d'expéditeur (obtenu " .. tostring(P.Retouch(n) and P.Retouch(n).by) .. ")")
  end
  advance(31)
  receiveFrom("Lysia-Forever EU", clock - 5, { "Gorrak", "Origine2" })
  assert(P.Retouch(n) and P.Retouch(n).by == "Lysia", "31 s après le dernier plan relayé : l'expéditeur est gardé (obtenu " .. tostring(P.Retouch(n) and P.Retouch(n).by) .. ")")
  -- (d) rien ne vient après ma demande : fenêtre fermée 30 s plus tard ; retouche ancienne (file d'un combat) : expéditeur gardé
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  advance(100)
  assert(P.AskEdits(), "ma demande")
  advance(31)
  receiveFrom("Lysia-Forever EU", clock - 300, { "Gorrak", "Plustard" })
  assert(P.Retouch(n) and P.Retouch(n).by == "Lysia", "hors d'une demande : l'expéditeur est gardé")
  -- (e) mon propre envoi garde mon nom, même pendant une demande
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  advance(100)
  assert(P.AskEdits() and P.Move(n, "Vex", 3) and P.Send(), "mon envoi pendant ma demande")
  assert(P.Retouch(n) and P.Retouch(n).by == "Tournicoti", "mon propre envoi garde mon nom")

  -- Remise en place
  for name, v in pairs(keep) do
    if name == "Current" then RA.Current = v elseif name == "versions" then RA.versions = v elseif name == "journal" then ForeverRosterDB.journal = v
    elseif name == "test" then RA.test = v else _G[name] = v end
  end
  ForeverRosterDB.planEdits = nil
  P.ResetSession()
  local after = 0
  for _, l in ipairs(printed) do if l:find("erreur") then after = after + 1 end end
  assert(after == errs, "aucune erreur Lua (plans)")
end
plansSim()
-- 16. Notes de strat (1.9.0, StratUI.lua) : cadre « Strat », Options, sous-onglet de retouche, raid d'essai
local function stratUISim()
  local RA, S, SU, NF = ns.Raid, ns.Strat, ns.StratUI, ns.NoteFrame
  assert(SU, "module StratUI chargé")
  local keep = { IsInRaid = IsInRaid, IsInGroup = IsInGroup, GetNumGroupMembers = GetNumGroupMembers, GetRaidRosterInfo = GetRaidRosterInfo, C_ChatInfo = C_ChatInfo,
    UnitName = UnitName, UnitGUID = UnitGUID, Current = RA.Current, InCombatLockdown = InCombatLockdown, UnitAffectingCombat = UnitAffectingCombat,
    UnitIsDead = UnitIsDead, UnitIsGroupLeader = UnitIsGroupLeader, UnitIsGroupAssistant = UnitIsGroupAssistant, versions = RA.versions }
  InCombatLockdown, UnitAffectingCombat, UnitIsDead, IsInRaid, IsInGroup = function() return false end, function() return false end, function() return false end, function() return true end, function() return true end
  local roster = { { "Tournicoti", 2, 1 }, { "Gorrak", 0, 1 }, { "Lysia", 1, 2 }, { "Vesper", 0, 2 }, { "Kaelis", 0, 3 }, { "Brakka", 0, 3 } }
  GetNumGroupMembers = function() return #roster end
  GetRaidRosterInfo = function(i) local r = roster[i] if r then return r[1], r[2], r[3], 60, nil, nil end end
  UnitIsGroupLeader = function() return roster[1][2] == 2 end
  UnitIsGroupAssistant = function() return roster[1][2] == 1 end
  C_ChatInfo = { RegisterAddonMessagePrefix = function() return true end, SendAddonMessage = function() return 0 end }
  local TGT
  UnitName = function(u) if u == "target" then return TGT end return keep.UnitName(u) end
  UnitGUID = function(u) if u == "target" and TGT == "Ragnaros" then return "Creature-0-4372-409-2817-11502-00004A1B2C" end return nil end
  local RID = "7a1e43ea-54e8-4b49-888f-5e19b5754f65"
  local gs = assert(ns.Format.ParseFRG(table.concat({ "FRG;1;gu;1;StratUI", "R;" .. RID .. ";" .. (time() + 600) .. ";Molten Core;;",
    "F;" .. RID .. ";1;672;11502;Ragnaros;100", "T;" .. RID .. ";1;Kick;Gorrak,Tournicoti,Dorine;;o", "T;" .. RID .. ";1;Tank principal;Gorrak;",
    "D;" .. RID .. ";1;Fils à la submersion", "D;" .. RID .. ";1;Reculer avant le knockback",
    "F;" .. RID .. ";2;666;12057;Garr;100", "D;" .. RID .. ";2;Bannir les adds",
    "F;" .. RID .. ";3;;;Bandalar;100", "T;" .. RID .. ";3;Décurse;Vesper;", "D;" .. RID .. ";3;Rester groupés",
    "F;" .. RID .. ";4;663;12118;Lucifron", "END;1" }, "\n")))
  local data = { entry = { raid = { id = RID, time = time() + 600, name = "Molten Core" }, group = gs[1] }, bosses = gs[1].bosses[RID] }
  RA.Current = function() return data end
  ForeverRosterDB.stratEdits, ForeverRosterDB.strat = nil, nil
  S.ResetSession()
  local function nOf(name) local _, docs = S.Docs() for n, d in pairs(docs) do if d.name == name then return n end end end
  local function rowsText(rows) local t = {} for _, r in ipairs(rows) do t[#t + 1] = (r.label or "") .. "=" .. (r.value or "") end return table.concat(t, "\n") end
  -- Cadre masqué par défaut, même avec une fiche
  TGT = "Ragnaros"
  fire("PLAYER_TARGET_CHANGED")
  SU.Update()
  assert(not SU.Note():IsShown(), "cadre « Strat » masqué par défaut")
  SU.Config().shown = true
  SU.Update()
  assert(SU.Note():IsShown() and SU.Note().frame.title:GetText() == "Strat · Ragnaros", "cadre activé : Strat · Ragnaros")
  local title, source, rows = SU.Content()
  assert(source == "boss ciblé", "source : boss ciblé")
  local txt = rowsText(rows)
  assert(rows[1].label == "Ta tâche" and rows[1].value:find("Kick : 2e (après Gorrak, puis Dorine)", 1, true) and txt:find("Fils à la submersion", 1, true) and txt:find("Reculer avant le knockback", 1, true), "ma tâche puis le rappel :\n" .. txt)
  -- Sans tâche : une phrase, puis le rappel ; fiche qui n'a que le rappel : le rappel seul
  TGT = "Bandalar"
  fire("PLAYER_TARGET_CHANGED")
  title, source, rows = SU.Content()
  assert(title == "Strat · Bandalar" and rows[1].value:find("Pas de tâche pour toi sur ce boss.", 1, true) and rowsText(rows):find("Rester groupés", 1, true), "sans tâche : la phrase puis le rappel")
  S.SetLeaderPick(nOf("Garr"))
  title, source, rows = SU.Content()
  assert(title == "Strat · Garr" and source == "choix du chef" and #rows == 1 and rows[1].value:find("Bannir les adds", 1, true), "fiche avec seulement un rappel : le rappel seul")
  -- Fiche entière : rotation numérotée, mon nom surligné
  TGT = "Ragnaros"
  fire("PLAYER_TARGET_CHANGED")
  SU.Config().content = "all"
  title, source, rows = SU.Content()
  txt = rowsText(rows)
  assert(txt:find("Kick=1 Gorrak, 2 ", 1, true) and txt:find(ns.Kit.GOLD .. "Tournicoti|r", 1, true) and txt:find("Tank principal=Gorrak", 1, true), "fiche entière :\n" .. txt)
  SU.Config().content = nil
  -- Combat : gardé affiché par défaut ; caché si le joueur l'a choisi, puis réaffiché
  fire("PLAYER_REGEN_DISABLED")
  assert(SU.Note():IsShown(), "pendant le combat : gardé affiché")
  fire("PLAYER_REGEN_ENABLED")
  SU.Config().combat = false
  fire("PLAYER_REGEN_DISABLED")
  assert(not SU.Note():IsShown(), "pendant le combat : caché au choix du joueur")
  fire("PLAYER_REGEN_ENABLED")
  assert(SU.Note():IsShown(), "après le combat : réaffiché")
  SU.Config().combat = nil
  -- Cadre activé : pas de bandeau « Ta tâche » au ciblage ; /fr boss montre toujours la fiche entière
  if RA.sheetWindow() then RA.HideSheet() end
  TGT = nil fire("PLAYER_TARGET_CHANGED") TGT = "Ragnaros" fire("PLAYER_TARGET_CHANGED")
  assert(not (RA.sheetWindow() and RA.sheetWindow():IsShown()), "cadre activé : pas de bandeau au ciblage")
  RA.ShowSheetCommand()
  assert(RA.sheetWindow() and RA.sheetWindow():IsShown() and RA.sheetWindow().full, "/fr boss : la fiche entière")
  RA.HideSheet()
  -- Options et aperçu
  local opts = {}
  SU.FillOptions({ Header = function(t) opts[#opts + 1] = { text = t, buttons = {} } end, Add = function(t, b) opts[#opts + 1] = { text = t or "", buttons = b or {} } end })
  local function optRow(text) for _, r in ipairs(opts) do if r.text:find(text, 1, true) then return r end end end
  local function optButton(label) for _, r in ipairs(opts) do for _, b in ipairs(r.buttons) do if b[1] == label then return b end end end end
  assert(optRow("Notes de strat") and optRow("Afficher le cadre « Strat » en raid") and optButton("Ma tâche et le rappel") and optButton("Fiche entière")
    and optRow("Pendant le combat : le garder affiché") and optRow("Apparence des notes de strat") and optButton("Réinitialiser l'apparence"), "Options des notes de strat")
  SU.Config().shown = nil
  SU.Update()
  SU.Preview(true)
  assert(SU.Note():IsShown(), "aperçu pendant les Options")
  SU.Preview(false)
  assert(not SU.Note():IsShown(), "aperçu arrêté")
  -- Sous-onglet : modèle
  local m = SU.TabModel()
  local labels = {}
  for _, e in ipairs(m.entries) do labels[#labels + 1] = e.label end
  assert(table.concat(labels, "|") == "Ragnaros|Garr|Bandalar|Lucifron", "fiches proposées : " .. table.concat(labels, "|"))
  assert(m.title == "Ragnaros" and m.canEdit and m.canShowToAll, "fiche affichée, retouche permise")
  assert(m.rows[1].label == "Kick" and m.rows[1].ordered and m.rows[1].names[3].name == "Dorine" and m.rows[1].names[3].absent and not m.rows[1].names[1].absent, "ligne : persos, absent repéré")
  assert(m.absents[1] == "Dorine" and #m.strat == 3 and m.strat[1].text == "Fils à la submersion" and m.strat[3].text == "", "absents et rappel")
  S.Move(m.entry.n, 1, "Tournicoti", -1)
  m = SU.TabModel()
  assert(m.rows[1].changed.names and m.pending == 1 and m.rows[1].names[1].name == "Tournicoti", "changement repéré")
  S.Discard()
  SU.SelectSheet(4)
  m = SU.TabModel()
  assert(m.title == "Lucifron" and not m.canShowToAll and #m.rows == 0, "boss vide : pas d'affichage chez tous")
  SU.SelectSheet(1)
  -- Sous-onglet : dessin, listes, champs de saisie
  local page = CreateFrame("Frame")
  SU.BuildTab(page)
  SU.RefreshTab(page)
  assert(anyText("Fiche :") and anyText("Montrer cette fiche à tout le raid") and anyText("Rappel de strat") and anyText("+ Ajouter une ligne")
    and anyText("Envoyer au raid") and anyText("Annoncer au raid") and anyText("Leur chuchoter leur tâche"), "sous-onglet dessiné")
  local realChoices, lastMenu = ns.Kit.choices, nil
  ns.Kit.choices = function(a, items) lastMenu = realChoices(a, items) return lastMenu end
  do
    local t = page.planBtn:GetText() or ""
    assert(t:find("Media\\ChevronDown", 1, true) and not t:find("UI-ScrollBar", 1, true), "choix de la fiche de strat : chevron de l'addon, pas la flèche du jeu (" .. t .. ")")
  end
  rawget(page.planBtn, "scripts").OnClick(page.planBtn)
  rawget(lastMenu.buttons[3], "scripts").OnClick()
  assert(SU.TabModel().title == "Bandalar", "fiche choisie dans la liste")
  SU.SelectSheet(1)
  SU.RefreshTab(page)
  do -- flèches de l'ordre de la rotation (Kick : Gorrak, Tournicoti, Dorine) : « < » sur les 2e et 3e, « > » sur les 1er et 2e, en chevrons de l'addon à l'encre, 12 px
    local lefts, rights, plain = 0, 0, 0
    local L12 = "|TInterface\\AddOns\\ForeverRoster\\Media\\Chevron%s:12:12:0:0:32:32:0:32:0:32:236:231:216|t"
    for _, b in ipairs(page.pool.buttons) do
      local t = b:IsShown() and rawget(b.label, "text")
      if t == L12:format("Left") then lefts = lefts + 1 elseif t == L12:format("Right") then rights = rights + 1 elseif t == "<" or t == ">" then plain = plain + 1 end
    end
    assert(lefts == 2 and rights == 2 and plain == 0, ("rotation : 2 chevrons gauches, 2 droits, aucun « < » ni « > » (%d, %d, %d)"):format(lefts, rights, plain))
    local legend = anyText("ordre de la rotation")
    assert(legend and legend:find("Media\\ChevronLeft", 1, true) and legend:find("Media\\ChevronRight", 1, true) and not legend:find("< >", 1, true)
      and legend:find("joueur pas dans le raid · |T", 1, true), "légende : les deux chevrons à la place de « < > » : " .. tostring(legend))
  end
  local function button(label) for _, b in ipairs(page.pool.buttons) do if b:IsShown() and rawget(b.label, "text") == label then return b end end end
  lastMenu = nil
  local add = button("+ perso")
  rawget(add, "scripts").OnClick(add)
  assert(lastMenu, "liste des joueurs du raid ouverte")
  rawget(lastMenu.buttons[1], "scripts").OnClick()
  assert(S.Pending() == 1, "perso ajouté depuis la liste")
  S.Discard()
  SU.RefreshTab(page)
  lastMenu = nil
  local rep = button("Remplacer par…")
  rawget(rep, "scripts").OnClick(rep)
  rawget(lastMenu.buttons[1], "scripts").OnClick()
  assert(not SU.TabModel().absents[1], "absent remplacé")
  S.Discard()
  ns.Kit.choices = realChoices
  SU.RefreshTab(page)
  local label
  for _, e in ipairs(page.pool.edits) do if e:IsShown() and rawget(e, "text") == "Kick" then label = e end end
  assert(label, "champ de l'intitulé")
  label:SetText("Interruptions")
  rawget(label, "scripts").OnEditFocusLost(label)
  assert(S.Working(SU.TabModel().entry.n).rows[1].label == "Interruptions", "intitulé changé en jeu")
  S.Discard()
  -- Un champ en cours de saisie : un redessin (joueur qui rejoint, message du raid) attend la fin de la saisie
  SU.RefreshTab(page)
  local typing
  for _, e in ipairs(page.pool.edits) do if e:IsShown() and rawget(e, "text") == "Kick" then typing = e end end
  -- Comme le jeu : un champ caché perd la saisie (OnEditFocusLost)
  local focused = true
  typing.HasFocus = function() return focused end
  typing.Hide = function(self)
    rawset(self, "shown", false)
    if focused then focused = false rawget(self, "scripts").OnEditFocusLost(self) end
  end
  typing:SetText("Kick en cours")
  SU.RefreshTab(page)
  assert(typing:IsShown() and rawget(typing, "text") == "Kick en cours" and S.Pending() == 0, "redessin repoussé pendant la saisie")
  focused = false
  typing.HasFocus, typing.Hide = nil, nil
  rawget(typing, "scripts").OnEditFocusLost(typing)
  assert(S.Working(SU.TabModel().entry.n).rows[1].label == "Kick en cours", "saisie enregistrée en quittant le champ")
  S.Discard()
  -- Fenêtre étroite : les persos d'une ligne passent à la ligne sans déborder
  for _, width in ipairs({ 430, 556 }) do
    local widths = {}
    for i = 1, 10 do widths[i] = 132 end
    for _, pos in ipairs(SU.Flow(width, 166, widths)) do assert(pos.x + 132 <= width, ("persos dans %d px"):format(width)) end
  end
  -- Sans droit : lecture seule (pas de champ, pas d'envoi)
  roster[1][2] = 0
  m = SU.TabModel()
  assert(not m.canEdit, "sans droit : lecture seule")
  SU.RefreshTab(page)
  local editsShown = 0
  for _, e in ipairs(page.pool.edits) do if e:IsShown() then editsShown = editsShown + 1 end end
  assert(editsShown == 0 and not button("Envoyer au raid"), "sans droit : ni champ ni envoi")
  roster[1][2] = 2
  for name, v in pairs(keep) do
    if name == "Current" then RA.Current = v elseif name == "versions" then RA.versions = v else _G[name] = v end
  end
  ForeverRosterDB.stratEdits, ForeverRosterDB.strat = nil, nil
  S.ResetSession()
  -- Raid d'essai : la fiche de Ragnaros a une rotation de kicks (avec moi) et un rappel
  local keepG, keepR = IsInGroup, IsInRaid
  IsInGroup, IsInRaid = function() return false end, function() return false end
  assert(RA.StartTest(), "raid d'essai lancé")
  local rag
  for _, x in ipairs(S.Sheets()) do if x.name == "Ragnaros" then rag = x end end
  local kick
  for _, r in ipairs(rag and rag.rows or {}) do if r.ordered then kick = r end end
  assert(kick and #S.Tasks(rag) >= 1 and #(rag.strat or {}) == 2, "raid d'essai : rotation avec moi et rappel")
  assert(ns.UI.NavVisible("strat"), "onglet Strat visible pendant le raid d'essai")
  RA.StopTest()
  IsInGroup, IsInRaid = keepG, keepR
end
stratUISim()
-- 17. Taverne (1.10.0, Tavern.lua) : le moteur du duel (TavernCore.lua) branché au jeu. Tournicoti joue contre Gorrak, dont
-- l'addon est un second moteur TavernCore : ses messages m'arrivent par RA.Deliver, les miens lui sont livrés depuis
-- C_ChatInfo.SendAddonMessage ; chaque /roll passe par le chat (CHAT_MSG_SYSTEM, RANDOM_ROLL_RESULT) chez moi, par
-- OnChatRoll chez lui. Officiers et autres membres : des CHAT_MSG_ADDON. Chaque cas est indépendant et dit lequel échoue ;
-- tout est remis en place à la fin.
local function tavernSim()
  local T, Core, G, E, Sh, RA = ns.Tavern, ns.TavernCore, ns.Group, ns.Export, ns.Share, ns.Raid
  assert(T and Core and T.Engine and T.Reset, "modules Taverne chargés (TavernCore.lua, Tavern.lua)")
  local c, KEY = ns.charDB(), ns.charKey()
  local GLOBALS = { "time", "GetTime", "GetServerTime", "C_Timer", "C_ChatInfo", "IsInGuild", "InCombatLockdown", "UnitAffectingCombat", "UnitGUID",
    "UnitName", "GetGuildInfo", "UnitIsPlayer", "InitiateTrade", "SetTradeMoney", "GetPlayerTradeMoney", "GetTargetTradeMoney", "GetMoney",
    "ERR_TRADE_COMPLETE", "RANDOM_ROLL_RESULT", "ChatFrame_SendTell", "ChatFrame_OpenChat", "ChatEdit_GetActiveWindow", "ChatFrameUtil", "issecretvalue",
    "IsInRaid", "IsInGroup", "GetNumGroupMembers", "GetNumSubgroupMembers", "ForeverRosterData", "IsEncounterInProgress",
    "Menu", "hooksecurefunc", "UnitPopup_ShowMenu", "UIDropDownMenu_AddButton", "UIDropDownMenu_CreateInfo", "UIDROPDOWNMENU_MENU_LEVEL", "UnitClass",
    "PlaySound", "SOUNDKIT", "SetPortraitTexture" }
  local keep = {}
  for _, k in ipairs(GLOBALS) do keep[k] = _G[k] end
  -- Fenêtres de la Taverne (TavernUI.lua) : habillage du site, comme dans le jeu (1.7)
  local keepSite = ns.siteOnly
  ns.siteOnly = true
  local DBKEYS = { "chars", "groups", "guilds", "companion", "tavern", "outbox", "relayed", "lastLoad", "confide", "relaying" }
  local keepDB = {}
  for _, k in ipairs(DBKEYS) do keepDB[k] = ForeverRosterDB[k] end
  local keepC = { guild = c.guild, snapshot = c.snapshot, sentSig = c.sentSig, sentAt = c.sentAt, ackSig = c.ackSig, signups = c.signups }
  local keepRandom = Sh.random
  local errorsBefore = errors()

  -- Horloge et minuteurs à la demande (comme la section 8 octies), minuteurs répétés compris (le Tick de la Taverne)
  local clock = 1796000000
  local timers = {}
  local pump
  local function schedule(delay, fn, every)
    local t = { at = clock + math.max(0, delay or 0), fn = fn, every = every }
    timers[#timers + 1] = t
    return t
  end
  local function advance(sec)
    local target = clock + sec
    while true do
      local best, bi
      for i, t in ipairs(timers) do if not t.cancelled and t.at <= target and (not best or t.at < best.at) then best, bi = t, i end end
      if not best then break end
      clock = math.max(clock, best.at)
      if best.every then best.at = best.at + best.every else table.remove(timers, bi) end
      best.fn()
      pump()
    end
    clock = target
    pump()
  end
  -- Minuteurs répétés de la Taverne en marche (Tick chaque seconde)
  local function ticking() local n = 0 for _, t in ipairs(timers) do if t.every == 1 and not t.cancelled then n = n + 1 end end return n end
  time = function() return math.floor(clock) end
  GetTime = function() return clock end
  GetServerTime = nil
  C_Timer = { After = function(delay, fn) schedule(delay, fn) end,
    NewTicker = function(delay, fn) local t = schedule(delay, fn, delay) t.Cancel = function(self) self.cancelled = true end return t end }
  Sh.random = function() return 0.5 end
  IsInGuild = function() return true end
  IsInRaid, IsInGroup, GetNumGroupMembers, GetNumSubgroupMembers = function() return false end, function() return false end, function() return 0 end, function() return 0 end
  GetGuildInfo = function(u) if u == "player" then return "Les Veilleurs", "Membre", 3 end end
  ChatFrameUtil, IsEncounterInProgress = nil, nil
  local GUID = { me = "Player-4321-00000001", gorrak = "Player-4321-0000000D", greta = "Player-4321-00000002", brakka = "Player-4321-0000000E" }
  UnitGUID = function(u) if u == "player" then return GUID.me end end
  -- Cible, partenaire d'échange (unité « NPC » du jeu) et joueur connecté
  local S = { target = nil, npc = nil, player = "Tournicoti" }
  local baseName = keep.UnitName
  UnitName = function(u)
    if u == "player" then return S.player end
    if u == "target" then return S.target, S.targetSurname end
    if u == "NPC" then return S.npc, S.npcSurname end
    return baseName(u)
  end

  -- Réseau : mes messages (sent) ; ceux pour Gorrak lui sont livrés, les siens m'arrivent par RA.Deliver
  local sent, toGorrak, toMe = {}, {}, {}
  local gorrak
  C_ChatInfo = { RegisterAddonMessagePrefix = function() return true end, SendAddonMessage = function(prefix, msg, dist, target)
    assert(prefix == "FRoster" and #msg <= 255, "message d'addon de plus de 255 octets : " .. #msg)
    sent[#sent + 1] = { msg = msg, dist = dist, target = target, t = clock }
    if gorrak and msg:find("^TV") and (dist == "GUILD" or G.First(target) == "gorrak") then toGorrak[#toGorrak + 1] = { msg = msg, dist = dist } end
    return 0
  end }
  function pump()
    if gorrak then gorrak.e:Tick() end
    for _ = 1, 200 do
      if #toGorrak == 0 and #toMe == 0 then return end
      local q = table.remove(toGorrak, 1)
      if q and gorrak then gorrak.e:OnMessage("Tournicoti-Forever EU", ns.Format.split(q.msg), q.dist) end
      local m = table.remove(toMe, 1)
      if m then RA.Deliver("Gorrak-Forever EU", m.msg, m.dist) end
    end
  end
  local function newGorrak()
    local g = { store = {}, balances = { Tournicoti = 1000, Gorrak = 1000 } }
    g.e = Core.New({ me = "Gorrak", now = function() return clock end, store = g.store,
      send = function(msg, dist, target) assert(#msg <= 255, "message de Gorrak trop long") toMe[#toMe + 1] = { msg = msg, dist = dist, target = target } end,
      canDuel = function() return true end, tokens = function(n) return g.balances[n or "Gorrak"] end })
    return g
  end
  local function hear(from, msg, dist) fire("CHAT_MSG_ADDON", "FRoster", msg, dist or "GUILD", from .. "-Forever EU") end
  -- Expéditeur tel que le jeu le donne sur Forever : « Prénom-Nom »
  local function hearRaw(sender, msg, dist) fire("CHAT_MSG_ADDON", "FRoster", msg, dist or "GUILD", sender) end
  local function esc(v) return (tostring(v):gsub("%p", "%%%0")) end
  local function since(n, pattern)
    local out = {}
    for i = n + 1, #sent do if sent[i].msg:find(pattern) then out[#out + 1] = sent[i] end end
    return out
  end
  local function journalHas(...)
    for _, e in ipairs(Sh.Journal()) do
      local ok = true
      for _, part in ipairs({ ... }) do if not e.text:find(part, 1, true) then ok = false end end
      if ok then return e end
    end
  end
  -- Un /roll : le message du jeu dans mon chat, et chez Gorrak
  RANDOM_ROLL_RESULT = "%s obtient un %d (%d-%d)."
  local function roll(full, v, max)
    fire("CHAT_MSG_SYSTEM", RANDOM_ROLL_RESULT:format(full, v, 1, max))
    if gorrak then gorrak.e:OnChatRoll(full, v, 1, max) end
    pump()
  end

  -- Données de la guilde « Les Veilleurs » : Taverne allumée (TB, TC), officier Brakka (ou moi), liste de guilde avec les GUID
  local GA = "7b2e4f10-0000-4000-8000-0000000000c0"
  local GK = "Les Veilleurs-Forever EU-Horde"
  local function frg(o)
    o = o or {}
    local lines = { "FRG;1;" .. GA .. ";" .. clock .. ";Les Veilleurs", "R;7b2e4f10-0000-4000-8000-0000000000c1;0;Onyxia;;;journal", "O;" .. (o.officers or "Brakka") }
    if not o.off then
      lines[#lines + 1] = "TB;1;" .. (o.seasonStart or (clock - 30 * 86400)) .. ";" .. Core.NextGrant(clock) .. ";"
        .. (o.tb or ("Tournicoti+Brindille:1000:0," .. (o.gorrak or "Gorrak") .. ":1000:0,Greta:800:2,Brakka:1500:4"))
      lines[#lines + 1] = "TC;" .. (o.counted or "") .. ";" .. (o.refused or "") .. ";" .. (o.since or (clock - 14 * 86400))
    end
    lines[#lines + 1] = "M;Brakka,Brindille,Greta,Gorrak,Tournicoti"
    lines[#lines + 1] = "END;1"
    assert(G.Load(table.concat(lines, "\n"), true, true), "données de la Taverne chargées")
  end
  -- Départ de chaque cas : rien de gardé, Gorrak avec l'addon, données chargées, perso à jour, journal vide
  local function fresh(o)
    o = o or {}
    ForeverRosterDB.tavern, ForeverRosterDB.relayed, ForeverRosterDB.confide, ForeverRosterDB.relaying, ForeverRosterData = nil, nil, nil, nil, nil
    ForeverRosterDB.chars = { [KEY] = c, ["Brindille-Forever EU"] = { recipes = {} } }
    ForeverRosterDB.guilds = { [GK] = { name = "Les Veilleurs", faction = "Horde", realm = "Forever EU", roster = { at = clock, by = "Tournicoti", rank = "Membre", rankIndex = 3, total = 4, members = {
      { name = "Greta Coulé", key = "greta", guid = GUID.greta }, { name = "Gorrak Martel", key = "gorrak", guid = GUID.gorrak },
      { name = "Brakka", key = "brakka", guid = GUID.brakka }, { name = "Tournicoti Tournicoton", key = "tournicoti", guid = GUID.me } } } } }
    c.guild, c.signups = GK, {}
    InCombatLockdown, UnitAffectingCombat, issecretvalue = function() return false end, function() return false end, nil
    S.target, S.npc, S.player, S.targetSurname, S.npcSurname = nil, nil, "Tournicoti", nil, nil
    RANDOM_ROLL_RESULT = "%s obtient un %d (%d-%d)."
    gorrak, toGorrak, toMe = nil, {}, {}
    T.Reset()
    if ns.TavernUI and ns.TavernUI.Reset then ns.TavernUI.Reset() end
    ForeverRosterDB.companion = { seen = o.app and clock or nil }
    advance(120) -- délais de la session écoulés, messages en file partis
    advance(math.ceil(clock) - clock) -- heure ronde : les heures écrites dans les messages simulés sont des secondes entières
    ForeverRosterDB.companion.seen = o.app and clock or nil
    frg(o)
    gorrak = newGorrak()
    T.OnGroups()
    E.MarkSent(select(2, E.Build({ all = true })))
    Sh.Reset()
  end
  local function entry(id) for _, e in ipairs(T.Engine():Ledger()) do if e.id == id then return e end end end
  -- Un duel contre Gorrak (il accepte) ; jets à tour de rôle depuis 1000, moi d'abord
  local function duel(kind, stake, rolls, opp)
    local d, why = T.Engine():Challenge(opp or "Gorrak", 1000, kind, stake)
    assert(d, "défi lancé : " .. tostring(why))
    pump()
    assert(gorrak.e:Accept(), "Gorrak accepte")
    pump()
    assert(d.state == "rolling", "duel commencé : " .. tostring(d.state))
    local max = 1000
    for i, v in ipairs(rolls or {}) do
      roll(i % 2 == 1 and "Tournicoti" or "Gorrak Martel", v, max)
      max = v
      advance(1)
    end
    return d
  end
  local function dl(id) return "DL;" .. GA .. ";" .. id .. ";" end

  local failed = {}
  local function case(name, fn)
    local ok, err = pcall(fn)
    if not ok then failed[#failed + 1] = name .. " : " .. tostring(err) end
  end

  -- Review Focus 1 : le jeu écrit « Prénom Nom » (Forever), « Prénom-Royaume » ou le prénom, en français comme en anglais
  case("jet lu dans le chat : « Gorrak Martel obtient un 87 (1-523). » (frFR) et « Gorrak rolls 87 (1-523) » (enUS) : à Gorrak", function()
    fresh()
    local d = duel("r", 0)
    roll("Tournicoti", 523, 1000)
    roll("Gorrak Martel", 87, 523)
    assert(#d.rolls == 2 and d.rolls[2].who == "Gorrak" and d.rolls[2].v == 87 and #d.struck == 0, "frFR, « Prénom Nom » : jet de Gorrak")
    RANDOM_ROLL_RESULT = "%s rolls %d (%d-%d)"
    roll("Tournicoti", 12, 87)
    roll("Gorrak", 9, 12)
    roll("Tournicoti", 4, 9)
    fire("CHAT_MSG_SYSTEM", "Gorrak-Forever EU rolls 3 (1-4)")
    gorrak.e:OnChatRoll("Gorrak-Forever EU", 3, 1, 4)
    pump()
    assert(#d.rolls == 6 and d.rolls[4].who == "Gorrak" and d.rolls[4].v == 9 and d.rolls[6].who == "Gorrak" and d.rolls[6].v == 3, "enUS, prénom seul et « Prénom-Royaume » : jets de Gorrak")
    -- Un tiers qui jette dans la fourchette : barré, pas compté
    fire("CHAT_MSG_SYSTEM", "Greta Coulé rolls 2 (1-3)")
    assert(#d.rolls == 6 and d.struck[1] and d.struck[1].who == "Greta" and d.struck[1].why == "other", "jet d'un tiers barré")
    roll("Tournicoti", 1, 3)
    advance(2)
    assert(d.state == "finished" and d.loser == "Tournicoti" and d.settled, "fin du duel")
  end)

  -- Duel en jetons perdu : ligne DL dans le bloc du perso connecté ; elle reste après l'accusé de l'appli et le Ctrl+C, et
  -- part quand TC la liste (sans faire repartir le perso)
  case("duel en jetons perdu : ligne DL ; gardée au Ctrl+C et à l'accusé de l'appli, retirée par TC", function()
    fresh()
    assert(T.Tokens() == 1000 and T.Tokens("Gorrak") == 1000, "soldes de départ")
    local d = duel("j", 100, { 523, 87, 1 })
    advance(3)
    local e = entry(d.id)
    assert(e and e.state == "lost" and gorrak.e:Current().result == "won", "perdu chez moi, gagné chez Gorrak")
    assert(T.Tokens() == 900 and T.Tokens("Gorrak") == 1100, "soldes en jeu : 900 et 1100")
    local line = dl(d.id) .. "Tournicoti;" .. GUID.me .. ";Gorrak;" .. GUID.gorrak .. ";l;100;1000;ej,2f,1;" .. e.ended
    assert(#T.Lines() == 1 and table.concat(T.Lines()[1], ";") == line, "T.Lines : " .. table.concat(T.Lines()[1] or {}, ";"))
    assert(not E.IsSent(c), "le perso a quelque chose à envoyer")
    -- /reload : bloc de l'appli avec la ligne DL, puis accusé de l'appli : la ligne reste, le perso est à jour
    ForeverRosterDB.companion.seen = clock
    fire("PLAYER_LOGOUT")
    local b
    for _, x in ipairs(ForeverRosterDB.outbox.blocks) do if x.kind == "frc" and x.key == KEY then b = x end end
    assert(b and b.text:find("\n" .. line .. "\n", 1, true), "bloc FRC de l'appli avec la ligne DL")
    ForeverRosterData = { v = 1, at = clock, app = "0.3.1", acks = { [KEY] = b.sig } }
    ns.Companion.Apply()
    assert(E.IsSent(c) and E.Build({ all = true }):find("\n" .. line .. "\n", 1, true), "accusé de l'appli : ligne gardée, perso à jour")
    ForeverRosterDB.companion.seen = nil
    -- Ctrl+C : la ligne reste, rien de nouveau
    local text, inc = E.Build({ all = true })
    assert(text:find("\n" .. line .. "\n", 1, true), "export : ligne DL")
    E.MarkSent(inc)
    assert(E.IsSent(c) and E.Build({ all = true }):find("\n" .. line .. "\n", 1, true), "Ctrl+C : ligne gardée, rien de nouveau")
    -- Le site l'a comptée (TC) : la ligne part, le perso reste à jour, le solde est celui du site
    frg({ counted = d.id, tb = "Tournicoti+Brindille:900:1,Gorrak:1100:1,Greta:800:2,Brakka:1500:4" })
    assert(not E.Build({ all = true }):find("\nDL;", 1, true) and #T.Lines() == 0, "TC : ligne retirée")
    assert(E.IsSent(c), "TC : le perso ne repart pas")
    assert(entry(d.id).state == "counted" and T.Tokens() == 900, "compté : solde du site")
  end)

  -- Sans l'appli : TVL en guilde à la fin, à la connexion (40 à 60 s), de nouveau 6 h après ; TVK d'un officier
  case("sans l'appli : TVL à la fin, à la connexion, après 6 h ; TVK d'un officier : « confié à Brakka »", function()
    fresh()
    local n = #sent
    local d = duel("j", 100, { 523, 87, 1 })
    advance(5)
    local e = entry(d.id)
    local m = since(n, "^TVL;")
    assert(#m == 1 and m[1].dist == "GUILD" and m[1].msg == Core.LossMessage(e), "TVL en guilde à la fin : " .. tostring(m[1] and m[1].msg))
    assert(T.StateText(e) == "en attente d'un officier ou de ton export", "état : en attente : " .. T.StateText(e))
    n = #sent
    local t0 = clock
    fire("PLAYER_LOGIN")
    advance(39)
    assert(#since(n, "^TVL;") == 0, "pas avant 40 s")
    advance(21)
    m = since(n, "^TVL;")
    assert(#m == 1 and m[1].msg == Core.LossMessage(e) and m[1].t - t0 >= 40 and m[1].t - t0 <= 60, "connexion : TVL de nouveau, 40 à 60 s après")
    -- TVK d'un simple membre, ou pas chuchoté : ignoré
    hear("Greta", "TVK;" .. d.id, "WHISPER")
    hear("Brakka", "TVK;" .. d.id, "GUILD")
    assert(T.StateText(e) == "en attente d'un officier ou de ton export", "TVK d'un membre ou sur la guilde : ignoré")
    assert(journalHas("TVK de Greta ignoré"), "journal : TVK d'un membre")
    hear("Brakka", "TVK;" .. d.id, "WHISPER")
    assert(T.StateText(e) == "confié à Brakka", "TVK de l'officier : « confié à Brakka » (" .. T.StateText(e) .. ")")
    -- Connexion moins de 6 h après : rien ; plus de 6 h après, toujours pas compté : de nouveau
    n = #sent
    fire("PLAYER_LOGIN")
    advance(60)
    assert(#since(n, "^TVL;") == 0, "confié il y a moins de 6 h : pas de TVL")
    advance(6 * 3600)
    n = #sent
    fire("PLAYER_LOGIN")
    advance(60)
    assert(#since(n, "^TVL;" .. esc(d.id)) == 1, "6 h sans accusé : TVL de nouveau")
    -- Un officier annonce son relais (RLY) : seulement les duels pas encore confiés repartent
    hear("Brakka", "TVK;" .. d.id, "WHISPER")
    n = #sent
    hear("Brakka", "RLY;" .. GA, "GUILD")
    advance(10)
    assert(#since(n, "^TVL;") == 0, "RLY : duel déjà confié, rien")
    -- Avec l'appli ici : la ligne DL part par l'appli, pas de TVL à la connexion
    advance(6 * 3600 + 60)
    ForeverRosterDB.companion.seen = clock
    n = #sent
    fire("PLAYER_LOGIN")
    advance(60)
    assert(#since(n, "^TVL;") == 0, "appli ici : pas de TVL")
    assert(T.StateText(e) == "part au site par ton appli", "état avec l'appli : " .. T.StateText(e))
    ForeverRosterDB.companion.seen = nil
    -- Compté par le site : plus de TVL
    frg({ counted = d.id })
    n = #sent
    fire("PLAYER_LOGIN")
    advance(60)
    assert(#since(n, "^TVL;") == 0 and T.StateText(entry(d.id)) == "compté par le site", "compté : plus rien")
  end)

  -- RLY entendu : un duel perdu pas encore confié repart 2 à 6 s après
  case("sans l'appli : RLY d'un officier, le duel pas encore confié repart", function()
    fresh()
    local d = duel("j", 100, { 523, 87, 1 })
    advance(5)
    local n = #sent
    hear("Brakka", "RLY;" .. GA, "GUILD")
    advance(1.9)
    assert(#since(n, "^TVL;") == 0, "pas avant 2 s")
    advance(4.2)
    assert(#since(n, "^TVL;" .. esc(d.id)) == 1, "RLY : TVL renvoyé")
    hear("Brakka", "RLY;" .. GA, "GUILD")
    advance(10)
    assert(#since(n, "^TVL;") == 1, "au plus une fois par minute")
  end)

  -- Officier avec l'appli : TVL d'un membre (prénom donné par le jeu, GUID de la liste de guilde) → ligne DL relayée, TVK
  case("officier avec l'appli : TVL de Greta → ligne DL relayée et TVK ; non-membre, gagnant moi, chuchoté : ignorés", function()
    fresh({ app = true, officers = "Tournicoti,Brakka" })
    assert(ns.Relay.Eligible() and ns.Relay.Officer(ForeverRosterDB.groups[GA]), "officier éligible")
    local id, ended = "Greta0abc1", clock - 30
    local tvl = "TVL;" .. id .. ";Gorrak;l;100;1000;ej,2f,1;" .. ended
    local n = #sent
    hear("Greta", tvl)
    advance(1)
    local k = since(n, "^TVK;")
    assert(#k == 1 and k[1].msg == "TVK;" .. id and k[1].dist == "WHISPER" and k[1].target == "Greta-Forever EU", "TVK chuchoté à Greta-Forever EU")
    -- GUID du gagnant vide : le TVL ne donne que son prénom (jamais deviné ; le site refuse un prénom porté par deux joueurs)
    local line = dl(id) .. "Greta;" .. GUID.greta .. ";Gorrak;;l;100;1000;ej,2f,1;" .. ended
    assert(E.Build({ all = true }):find("\n" .. line .. "\n", 1, true), "ligne DL relayée dans le bloc du perso connecté")
    assert(not E.IsSent(c), "le perso de l'officier a quelque chose à envoyer")
    assert(journalHas("TVL de Greta gardé"), "journal : gardé")
    assert(T.Tokens("Greta") == 700 and T.Tokens("Gorrak") == 1100, "soldes des autres : TVL du perdant appliqué")
    -- Redit (connexion de Greta) : TVK de nouveau, une seule ligne
    hear("Greta", tvl)
    advance(1)
    local _, lines = E.Build({ all = true }):gsub("\nDL;", "")
    assert(#since(n, "^TVK;") == 2 and lines == 1, "redit : TVK de nouveau, une seule ligne")
    -- Non-membre du groupe, gagnant moi (règle R4), chuchoté, illisible : ignorés, sans TVK
    n = #sent
    hear("Orvane", "TVL;Orvane0x1;Gorrak;l;100;1000;ej,2f,1;" .. ended)
    hear("Gorrak", "TVL;Gorrak0x2;Tournicoti;l;50;1000;ej,2f,1;" .. ended)
    hear("Brakka", "TVL;Brakka0x3;Gorrak;l;100;1000;ej,2f,1;" .. ended, "WHISPER")
    hear("Brakka", "TVL;Brakka0x4;Gorrak;l;100;1000;ej,2f,2;" .. ended)
    advance(1)
    assert(#since(n, "^TVK;") == 0, "pas de TVK")
    local all = E.Build({ all = true })
    assert(not all:find("Orvane0x1", 1, true) and not all:find("Gorrak0x2", 1, true) and not all:find("Brakka0x3", 1, true) and not all:find("Brakka0x4", 1, true), "pas de ligne DL")
    assert(journalHas("TVL de Orvane ignoré", "pas dans la liste des membres du groupe") and journalHas("TVL de Gorrak ignoré", "je suis le gagnant"), "journal : refus")
    -- Ctrl+C : gardée (jusqu'à TC)
    local _, inc = E.Build({})
    E.MarkSent(inc)
    assert(E.IsSent(c) and E.Build({ all = true }):find("\n" .. line .. "\n", 1, true), "Ctrl+C : ligne relayée gardée")
    -- TC la liste : retirée, le perso ne repart pas
    frg({ officers = "Tournicoti,Brakka", counted = id })
    assert(not E.Build({ all = true }):find(id, 1, true) and E.IsSent(c), "TC : ligne relayée retirée sans renvoi")
    -- Pas d'appli ici : pas de relais
    ForeverRosterDB.companion.seen = nil
    n = #sent
    hear("Greta", "TVL;Greta0abc2;Gorrak;l;100;1000;ej,2f,1;" .. ended)
    advance(1)
    assert(#since(n, "^TVK;") == 0 and not E.Build({ all = true }):find("Greta0abc2", 1, true), "sans l'appli : pas de relais")
  end)

  -- Homonymes (Forever : deux persos peuvent porter le même prénom). Le jeu donne le nom complet de l'expéditeur
  -- (« Greta-Martel ») : un membre de ce prénom dans la liste de guilde (Greta Coulé), mais pas lui → TVL refusé, rien au
  -- site sous le GUID d'un autre ; Greta-Coulé : son GUID. Et ma propre perte contre « Gorrak Martel » : GUID du gagnant pris
  -- au membre de ce nom complet, vide si la liste n'a qu'un autre Gorrak.
  case("homonyme : TVL de Greta-Martel (la liste n'a que Greta Coulé) refusé ; GUID du gagnant d'après son nom complet", function()
    fresh({ app = true, officers = "Tournicoti,Brakka" })
    local ended = clock - 30
    local n = #sent
    hearRaw("Greta-Martel", "TVL;Greta0hom1;Gorrak;l;100;1000;ej,2f,1;" .. ended)
    advance(1)
    assert(#since(n, "^TVK;") == 0 and not E.Build({ all = true }):find("Greta0hom1", 1, true), "homonyme : ni TVK ni ligne DL")
    assert(journalHas("TVL de Greta ignoré", "GUID d'un autre membre de la guilde"), "journal : homonyme refusé")
    hearRaw("Greta-Coulé", "TVL;Greta0hom2;Gorrak;l;100;1000;ej,2f,1;" .. ended)
    advance(1)
    local k = since(n, "^TVK;")
    assert(#k == 1 and k[1].target == "Greta-Coulé", "Greta Coulé : TVK à Greta-Coulé")
    assert(E.Build({ all = true }):find("\n" .. dl("Greta0hom2") .. "Greta;" .. GUID.greta .. ";Gorrak;", 1, true), "Greta Coulé : son GUID")
    -- Ma perte contre « Gorrak Martel » : son GUID (membre de ce nom) ; la liste n'a qu'un Gorrak Coulé : GUID vide
    ForeverRosterDB.companion.seen = nil
    local d = duel("j", 100, { 523, 87, 1 }, "Gorrak Martel")
    advance(3)
    local first
    for _, l in ipairs(T.Lines()) do if l[3] == d.id then first = table.concat(l, ";") end end
    assert(first and first:find(dl(d.id) .. "Tournicoti;" .. GUID.me .. ";Gorrak;" .. GUID.gorrak .. ";", 1, true), "gagnant Gorrak Martel : son GUID : " .. tostring(first))
    ForeverRosterDB.guilds[GK].roster.members[2].name = "Gorrak Coulé"
    advance(61)
    local d2 = duel("j", 100, { 523, 87, 1 }, "Gorrak Martel")
    advance(3)
    local line
    for _, l in ipairs(T.Lines()) do if l[3] == d2.id then line = table.concat(l, ";") end end
    assert(line and line:find(dl(d2.id) .. "Tournicoti;" .. GUID.me .. ";Gorrak;;", 1, true), "la liste n'a qu'un autre Gorrak : GUID du gagnant vide : " .. tostring(line))
  end)

  -- Adversaire absent de la liste de guilde relevée : GUID vide, jamais celui d'un de mes persos du même prénom
  case("GUID de l'adversaire absent de la liste de guilde : vide, pas celui de mon perso homonyme", function()
    fresh()
    table.remove(ForeverRosterDB.guilds[GK].roster.members, 2) -- plus de Gorrak dans la liste
    ForeverRosterDB.chars["Gorrak-Autre Royaume"] = { recipes = {}, snapshot = { header = { name = "Gorrak", guid = "Player-4321-000000AA" }, lines = {}, at = 1 } }
    local d = duel("j", 100, { 523, 87, 1 })
    advance(3)
    local line
    for _, l in ipairs(T.Lines()) do if l[3] == d.id then line = table.concat(l, ";") end end
    assert(line and line:find(dl(d.id) .. "Tournicoti;" .. GUID.me .. ";Gorrak;;", 1, true), "GUID du gagnant vide : " .. tostring(line))
  end)

  -- Nouvelle saison (début dans TB) après un duel pas encore compté : il ne s'ajoute plus aux 1 000 de la nouvelle saison
  case("nouvelle saison : un duel de la saison d'avant pas encore compté n'est plus dans les soldes en jeu", function()
    fresh()
    duel("j", 100, { 523, 87, 1 })
    advance(3)
    assert(T.Tokens() == 900 and T.Tokens("Gorrak") == 1100, "avant : 900 et 1100")
    advance(60)
    frg({ seasonStart = clock - 10 })
    T.OnGroups()
    assert(T.Tokens() == 1000 and T.Tokens("Gorrak") == 1000, "nouvelle saison : 1 000 chacun (" .. tostring(T.Tokens()) .. ", " .. tostring(T.Tokens("Gorrak")) .. ")")
  end)

  -- Compte avec deux guildes à Taverne : le solde de l'une ne compte pas les duels joués dans l'autre
  case("deux guildes à Taverne : mon solde ne compte que les duels de mon groupe", function()
    fresh()
    local GB = "7b2e4f10-0000-4000-8000-0000000000d0"
    assert(G.Load(table.concat({ "FRG;1;" .. GB .. ";" .. clock .. ";Les Autres", "O;Brakka",
      "TB;1;" .. (clock - 30 * 86400) .. ";" .. Core.NextGrant(clock) .. ";Brindille:1000:0,Ulric:1000:0",
      "TC;;;" .. (clock - 14 * 86400), "M;Brindille,Ulric", "END;0" }, "\n"), false, true), "seconde guilde chargée")
    duel("j", 100, { 523, 87, 1 })
    advance(3)
    assert(T.Group().id == GA and T.Tokens() == 900, "groupe des Veilleurs : 900")
    -- Une perte de Brindille dans l'autre guilde (registre commun au compte)
    local L0 = T.Store().ledger
    L0[#L0 + 1] = { id = "Brindille0x1", kind = "j", a = "Brindille", b = "Ulric", opp = "Ulric", start = 1000, stake = 300, rolls = { 523, 87, 1 },
      n = 3, loser = "Brindille", winner = "Ulric", lw = "l", ended = time(), state = "lost", group = GB }
    assert(T.Tokens() == 900, "perte de Brindille chez Les Autres : pas dans mon solde des Veilleurs (" .. tostring(T.Tokens()) .. ")")
    local _, mine = T.Ranking()
    assert(mine and mine.balance == 900, "classement des Veilleurs : 900")
    -- Un gain confirmé par le TVL du perdant (sans duel en cours chez moi) : rangé dans mon groupe
    hear("Gorrak", "TVL;Gorrak0won1;Tournicoti;w;50;1000;ej,1;" .. (time() - 5))
    advance(1)
    local won = entry("Gorrak0won1")
    assert(won and won.state == "won" and won.group == GA and T.Tokens() == 950, "gain entendu : rangé dans mon groupe, compté")
  end)

  -- Review Focus 3 : prénom en double dans la guilde
  case("TB où Gorrak est « Gorrak? » : pas de duel en jetons avec lui, l'or reste possible", function()
    fresh({ gorrak = "Gorrak?" })
    assert(T.Tokens("Gorrak") == nil and T.Tokens() == 1000, "pas de solde pour un prénom en double")
    local d, why = T.Engine():Challenge("Gorrak", 1000, "j", 100)
    assert(d == nil and why == "notokens", "défi en jetons impossible : " .. tostring(why))
    -- Son défi en jetons : refusé tout seul
    assert(gorrak.e:Challenge("Tournicoti", 1000, "j", 100), "défi de Gorrak")
    pump()
    assert(gorrak.e:Current().state == "cancelled" and gorrak.e:Current().reason == "notokens" and T.Engine():Current() == nil, "son défi en jetons : refusé (notokens)")
    advance(61)
    d = T.Engine():Challenge("Gorrak", 1000, "o", 5)
    assert(d and d.kind == "o", "en or : possible")
    T.Engine():Cancel("cancel")
  end)

  -- Rencontre de boss, chat caché, combat
  case("rencontre de boss en plein duel : annulé sans perte ; chat caché et combat : pas de défi", function()
    fresh()
    local d = duel("j", 100, { 523 })
    local n = #sent
    fire("ENCOUNTER_START", 672, "Ragnaros", 9, 40)
    pump()
    assert(d.state == "cancelled" and d.reason == "boss", "duel annulé (boss)")
    assert(#since(n, "^TVX;" .. esc(d.id) .. ";boss$") == 1, "Gorrak prévenu (TVX)")
    assert(gorrak.e:Current().state == "cancelled" and entry(d.id) == nil and T.Tokens() == 1000, "sans perte")
    local x, why = T.Engine():Challenge("Gorrak", 1000, "r")
    assert(x == nil and why == "boss", "pas de défi pendant la rencontre : " .. tostring(why))
    fire("ENCOUNTER_END", 672, "Ragnaros", 9, 40, 1)
    x = T.Engine():Challenge("Gorrak", 1000, "r")
    assert(x, "après la rencontre : défi possible")
    T.Engine():Cancel("cancel")
    advance(61)
    -- Chat caché par le jeu (valeur secrète) : pas de défi, un défi reçu est refusé
    local SECRET = {}
    issecretvalue = function(v) return v == SECRET end
    fire("CHAT_MSG_SYSTEM", SECRET)
    -- 1.10.1 (champ de bataille : messages système cachés, retour de Flo) : le défi n'est plus refusé d'avance ; si les
    -- jets eux-mêmes sont cachés, le duel s'annule sans perte (« jet pas vu ») et la raison le dit
    assert(T.ChatHidden() == true, "chat caché noté")
    x, why = T.Engine():Challenge("Gorrak", 1000, "r")
    assert(x, "chat caché : défi quand même possible : " .. tostring(why))
    T.Engine():Cancel("cancel")
    issecretvalue = nil
    advance(61)
    assert(T.ChatHidden() == false, "chat caché oublié après 60 s")
    x = T.Engine():Challenge("Gorrak", 1000, "r")
    assert(x, "chat de nouveau lisible : défi possible")
    T.Engine():Cancel("cancel")
    advance(61)
    -- Combat
    InCombatLockdown = function() return true end
    x, why = T.Engine():Challenge("Gorrak", 1000, "r")
    assert(x == nil and why == "combat", "en combat : pas de défi")
    InCombatLockdown = function() return false end
    UnitAffectingCombat = function(u) return u == "player" end
    x, why = T.Engine():Challenge("Gorrak", 1000, "r")
    assert(x == nil and why == "combat", "en combat (UnitAffectingCombat) : pas de défi")
    UnitAffectingCombat = function() return false end
    -- Option « Recevoir les défis » coupée : défi reçu refusé (off)
    T.SetOpt("receive", false)
    assert(gorrak.e:Challenge("Tournicoti", 1000, "r"), "défi de Gorrak")
    pump()
    assert(gorrak.e:Current().reason == "off" and T.Opt("receive") == false, "option coupée : refusé")
    T.SetOpt("receive", nil)
    assert(T.Opt("receive") == true and T.Opt("spectate") == true and T.Opt("sound") == true and T.Opt("oldMenu") == true, "options par défaut")
  end)

  -- L'or : « Payer » ouvre l'échange (cible), somme posée à TRADE_SHOW ; payé quand l'échange finit avec la somme
  case("or perdu : « Payer » → InitiateTrade, SetTradeMoney à TRADE_SHOW ; échange fini avec la somme → payé", function()
    fresh()
    local n0 = #sent
    local traded, money = {}, {}
    local PM, TM, MONEY = 0, 0, 10000000
    InitiateTrade = function(u) traded[#traded + 1] = u end
    SetTradeMoney = function(v) money[#money + 1] = v end
    GetPlayerTradeMoney, GetTargetTradeMoney, GetMoney = function() return PM end, function() return TM end, function() return MONEY end
    UnitIsPlayer = function(u) return u == "target" end
    ERR_TRADE_COMPLETE = "Échange terminé."
    local d = duel("o", 50, { 523, 87, 1 })
    advance(3)
    local debts = T.Debts()
    assert(#debts == 1 and debts[1].who == "Gorrak" and debts[1].copper == 500000 and debts[1].owe and not debts[1].paid and debts[1].id == d.id, "dette notée : 50 po à Gorrak")
    local debt = debts[1]
    local ok, why = T.Pay(debt)
    assert(not ok and why == "target" and #traded == 0, "sans cible : « cible Gorrak pour ouvrir l'échange »")
    S.target = "Gorrak"
    assert(T.Pay(debt) and traded[1] == "target", "Payer : échange ouvert avec la cible")
    S.npc = "Gorrak"
    fire("TRADE_SHOW")
    assert(money[1] == 500000, "somme posée (SetTradeMoney)")
    -- Échange fermé sans finir : pas payé
    fire("TRADE_CLOSED")
    advance(2)
    assert(not debt.paid, "échange annulé : pas payé")
    -- Fini avec moins que la somme : pas payé
    fire("TRADE_SHOW")
    PM = 100000
    fire("TRADE_MONEY_CHANGED")
    fire("TRADE_ACCEPT_UPDATE", 1, 1)
    fire("UI_INFO_MESSAGE", 0, ERR_TRADE_COMPLETE)
    fire("TRADE_CLOSED")
    advance(2)
    assert(not debt.paid, "moins que la somme : pas payé")
    -- Annulé avec la somme posée, sans message de fin, or inchangé : pas payé
    fire("TRADE_SHOW")
    PM = 500000
    fire("TRADE_MONEY_CHANGED")
    fire("TRADE_ACCEPT_UPDATE", 1, 0)
    fire("TRADE_CLOSED")
    advance(2)
    assert(not debt.paid, "échange annulé avec la somme posée, or inchangé : pas payé")
    -- Avec un autre joueur, même avec la somme : pas payé, et la somme n'est pas posée chez lui
    S.npc = "Greta"
    local posed = #money
    fire("TRADE_SHOW")
    assert(#money == posed, "TRADE_SHOW avec un autre joueur : pas de SetTradeMoney")
    PM = 500000
    fire("TRADE_ACCEPT_UPDATE", 1, 1)
    fire("TRADE_CLOSED")
    fire("UI_INFO_MESSAGE", 0, ERR_TRADE_COMPLETE)
    advance(2)
    assert(not debt.paid, "échange avec un autre joueur : pas payé")
    -- Avec Gorrak et la somme (message de fin après la fermeture) : payé
    S.npc = "Gorrak"
    fire("TRADE_SHOW")
    PM = 500000
    fire("TRADE_ACCEPT_UPDATE", 1, 1)
    fire("TRADE_CLOSED")
    fire("UI_INFO_MESSAGE", 0, ERR_TRADE_COMPLETE)
    advance(2)
    assert(debt.paid, "échange fini avec la somme : payé")
    -- Gagné : « Gorrak te doit 20 po », payé quand il me donne la somme (sans message de fin : l'or reçu le dit)
    advance(61)
    local d2 = duel("o", 20, { 523, 1 })
    advance(3)
    local owed
    for _, x in ipairs(T.Debts()) do if x.id == d2.id then owed = x end end
    assert(owed and not owed.owe and owed.copper == 200000 and owed.who == "Gorrak", "gagné : Gorrak me doit 20 po")
    PM, TM = 0, 200000
    fire("TRADE_SHOW")
    fire("TRADE_ACCEPT_UPDATE", 1, 1)
    MONEY = MONEY + 200000
    fire("TRADE_CLOSED")
    advance(2)
    assert(owed.paid, "il m'a donné la somme : payé")
    -- Payé à la main
    advance(61)
    local d3 = duel("o", 7, { 523, 87, 1 })
    advance(3)
    local third
    for _, x in ipairs(T.Debts()) do if x.id == d3.id then third = x end end
    assert(third and not third.paid and T.MarkPaid(third) and third.paid, "« Payé » à la main")
    -- Défié par son nom complet (« Gorrak Martel ») : un homonyme (Gorrak Coulé) n'est ni la cible de « Payer », ni payé
    advance(61)
    local d4 = duel("o", 30, { 523, 87, 1 }, "Gorrak Martel")
    advance(3)
    local fourth
    for _, x in ipairs(T.Debts()) do if x.id == d4.id then fourth = x end end
    assert(fourth and fourth.owe and fourth.to == "Gorrak Martel", "dette envers Gorrak Martel")
    S.target, S.targetSurname = "Gorrak", "Coulé"
    local tradedBefore = #traded
    local okH, whyH = T.Pay(fourth)
    assert(not okH and whyH == "target" and #traded == tradedBefore, "cible : un homonyme (Gorrak Coulé) : pas d'échange")
    S.targetSurname = "Martel"
    assert(T.Pay(fourth) and traded[#traded] == "target", "cible : Gorrak Martel : échange ouvert")
    S.npc, S.npcSurname = "Gorrak", "Coulé"
    local posed2 = #money
    fire("TRADE_SHOW")
    assert(#money == posed2, "échange avec l'homonyme : somme pas posée")
    PM, TM = 300000, 0
    fire("TRADE_ACCEPT_UPDATE", 1, 1)
    fire("UI_INFO_MESSAGE", 0, ERR_TRADE_COMPLETE)
    fire("TRADE_CLOSED")
    advance(2)
    assert(not fourth.paid, "échange fini avec l'homonyme : pas payé")
    S.npcSurname = "Martel"
    fire("TRADE_SHOW")
    assert(money[#money] == 300000 and #money == posed2 + 1, "échange avec Gorrak Martel : somme posée")
    fire("TRADE_ACCEPT_UPDATE", 1, 1)
    fire("UI_INFO_MESSAGE", 0, ERR_TRADE_COMPLETE)
    fire("TRADE_CLOSED")
    advance(2)
    assert(fourth.paid, "échange fini avec Gorrak Martel : payé")
    S.target, S.targetSurname, S.npc, S.npcSurname = nil, nil, nil, nil
    assert(#since(n0, "^TVL;") == 0 and #T.Lines() == 0, "un duel en or ne part jamais au site")
  end)

  -- « Prévenir » : la zone de saisie s'ouvre en chuchotement, le texte prêt ; rien n'est envoyé
  case("« Prévenir » ouvre la saisie du chat, n'envoie rien", function()
    fresh()
    local tells, inserted, opened = {}, {}, {}
    local said0 = #said
    ChatFrame_SendTell = function(name) tells[#tells + 1] = name end
    ChatEdit_GetActiveWindow = function() return { Insert = function(_, text) inserted[#inserted + 1] = text end } end
    assert(T.Warn("Gorrak Martel", "Death roll ! /roll 1000 (pour rien)"), "Prévenir")
    assert(tells[1] == "Gorrak-Martel" and inserted[1] == "Death roll ! /roll 1000 (pour rien)", "chuchotement ouvert, texte prêt")
    ChatFrame_SendTell, ChatEdit_GetActiveWindow = nil, nil
    ChatFrame_OpenChat = function(text) opened[#opened + 1] = text end
    assert(T.Warn("Gorrak Martel", "Death roll ! À toi : /roll 87"), "Prévenir (repli)")
    assert(opened[1] == "/w Gorrak-Martel Death roll ! À toi : /roll 87", "repli : ChatFrame_OpenChat : " .. tostring(opened[1]))
    assert(#said == said0, "rien d'envoyé dans le chat")
  end)

  -- Classement : 10 premiers et ma place ; mon solde = solde du site + mes duels pas encore comptés
  case("classement : ma place avec MyBalance, le gain de Gorrak vu tout de suite", function()
    fresh()
    duel("j", 100, { 523, 87, 1 })
    advance(3)
    local top, mine = T.Ranking()
    assert(#top == 4 and top[1].names[1] == "Brakka" and top[2].names[1] == "Gorrak" and top[2].balance == 1100, "classement : Brakka, Gorrak")
    assert(mine and mine.rank == 3 and mine.balance == 900 and top[4].names[1] == "Greta", "ma place : 3e, 900")
    local p = T.Pending()
    assert(#p == 1 and p[1].state == "lost", "duels pas encore comptés")
  end)

  -- Tick chaque seconde, seulement pendant un duel ou un défi lancé
  case("Tick chaque seconde seulement pendant un duel", function()
    fresh()
    assert(ticking() == 0, "pas de Tick sans duel")
    local d = assert(T.Engine():Challenge("Gorrak", 1000, "r"))
    assert(ticking() == 1, "défi lancé : Tick")
    advance(61)
    assert(d.state == "cancelled" and d.reason == "timeout" and ticking() == 0, "défi tombé à 60 s, Tick arrêté")
    d = duel("r", 0, { 523, 1 })
    advance(3)
    assert(d.state == "finished" and d.settled and ticking() == 0, "duel fini et réglé : Tick arrêté")
  end)

  -- /reload en plein duel : le duel est repris (TVQ, TVS de Gorrak)
  case("/reload en plein duel : reprise", function()
    fresh()
    local d = duel("r", 0, { 523 })
    T.Reset()
    local n = #sent
    fire("PLAYER_LOGIN")
    pump()
    assert(#since(n, "^TVQ;" .. esc(d.id) .. "$") == 1, "TVQ à Gorrak")
    local cur = T.Engine():Current()
    assert(cur.id == d.id and cur.state == "rolling" and not cur.resume and ticking() == 1, "repris, Tick relancé")
    roll("Gorrak Martel", 87, 523)
    assert(#cur.rolls == 2, "jet suivant compté")
    T.Engine():Cancel("cancel")
  end)

  -- Connexion avec un autre perso du compte pendant un duel : annulé ici, sans perte
  case("autre perso du compte : le duel en cours est annulé sans perte", function()
    fresh()
    local d = duel("j", 100, { 523 })
    S.player = "Brindille"
    T.Reset()
    fire("PLAYER_LOGIN")
    local cur = T.Engine():Current()
    assert(T.Engine().me == "Brindille" and cur.id == d.id and cur.state == "cancelled" and entry(d.id) == nil, "annulé, rien au registre")
    S.player = "Tournicoti"
    ForeverRosterDB.chars["Brindille-Forever EU"] = { recipes = {} }
  end)

  ------------------------------------------------------------------------------------------------------------------
  -- Taverne, fenêtres (1.10.0, TavernUI.lua) : défi, défi reçu, duel animé (aiguille), spectateur, combat, adversaire sans
  -- l'addon, onglet, clic droit, duel d'essai. Mêmes Gorrak, horloge et réseau que plus haut ; l'animation avance par le
  -- script OnUpdate de la fenêtre (animate).
  ------------------------------------------------------------------------------------------------------------------
  local TU = ns.TavernUI
  local W = TU and TU.W or {}
  local TRAIL_SEP = " |TInterface\\AddOns\\ForeverRoster\\Media\\ChevronRight:12:12:0:0:32:32:0:32:0:32:236:231:216|t " -- (le trait des jets : un petit chevron droit, à l'encre)
  local function click(b, ...) assert(b, "bouton absent") rawget(b, "scripts").OnClick(b, ...) end
  local function animate(f, secs) local h = rawget(f, "scripts").OnUpdate for _ = 1, math.ceil((secs or 3) / 0.05) do h(f, 0.05) end end
  local function dr(msg) SlashCmdList.FOREVERROSTERDR(msg) end
  -- Texte affiché en ce moment par le dernier cadre qui l'a montré
  local function showing(text) local f = TEXTS[text] return f ~= nil and f:GetText() == text end
  local function optionRows()
    local rows = {}
    TU.FillOptions({ Header = function(t) rows[#rows + 1] = { text = t, buttons = {} } end, Add = function(t, b) rows[#rows + 1] = { text = t or "", buttons = b or {} } end })
    return rows
  end
  local function optRow(rows, text) for _, r in ipairs(rows) do if r.text:find(text, 1, true) then return r end end end
  -- Rectangle (gauche, bas, droite, haut) d'un bouton de la fenêtre du duel, d'après l'ancre et la taille posées (b.rect)
  local function rectOf(b, w)
    local p, x, y, bw, bh = unpack(b.rect)
    local W, H = w.size[1], w.size[2]
    local l, bt
    if p == "BOTTOMRIGHT" then l, bt = W + x - bw, y
    elseif p == "BOTTOMLEFT" then l, bt = x, y
    elseif p == "TOP" then l, bt = W / 2 + x - bw / 2, H + y - bh
    else error("ancre inattendue : " .. tostring(p)) end
    return { l, bt, l + bw, bt + bh }
  end
  local function overlap(a, b) return a[1] < b[3] and b[1] < a[3] and a[2] < b[4] and b[2] < a[4] end
  -- Les boutons cliquables affichés ne se chevauchent pas (et restent dans la fenêtre)
  local function noOverlap(w, label)
    local shown = {}
    for _, k in ipairs({ "rollVis", "warn", "primary", "pay", "link" }) do if w[k]:IsShown() then shown[#shown + 1] = { k, rectOf(w[k], w) } end end
    for i = 1, #shown do
      local r = shown[i][2]
      assert(r[1] >= 0 and r[2] >= 0 and r[3] <= w.size[1] and r[4] <= w.size[2], label .. " : " .. shown[i][1] .. " hors de la fenêtre")
      for j = i + 1, #shown do assert(not overlap(r, shown[j][2]), label .. " : " .. shown[i][1] .. " chevauche " .. shown[j][1]) end
    end
    return #shown
  end
  local function has(list, ...)
    for _, s in ipairs(list or {}) do
      local text, ok = type(s) == "table" and s.text or s, true
      for _, part in ipairs({ ... }) do if not tostring(text):find(part, 1, true) then ok = false end end
      if ok then return s end
    end
  end

  case("fenêtres : /dr Gorrak ouvre « Défier Gorrak » (départ 1000, Jetons / Or / Pour rien) ; Jetons grisé sans TB ; premier défi en jetons : la ligne du site", function()
    assert(TU and TU.OpenChallenge and SlashCmdList.FOREVERROSTERDR, "module TavernUI et /dr")
    fresh()
    dr("Gorrak")
    local cw = W.challenge
    assert(cw and cw:IsShown() and cw.titleText:GetText() == "Défier Gorrak", "fenêtre « Défier Gorrak »")
    assert(cw.name == "Gorrak Martel", "nom du jeu (liste de guilde) : " .. tostring(cw.name))
    assert(cw.start:GetText() == "1000" and cw.kinds.j.label:GetText() == "Jetons" and cw.kinds.o.label:GetText() == "Or" and cw.kinds.r.label:GetText() == "Pour rien", "départ 1000 ; Jetons, Or, Pour rien")
    assert(cw.kind == "j" and not cw.kinds.j.off and cw.balances:GetText() == "toi : 1 000 · Gorrak : 1 000", "jetons possibles, les deux soldes : " .. tostring(cw.balances:GetText()))
    assert(cw.notice:IsShown() and cw.notice:GetText() == "Le résultat part au site de la guilde, par ton appli ou un officier.", "premier duel en jetons : la ligne du site")
    -- Prénom tapé en minuscules : retrouvé ; inconnu : une ligne dans le chat, pas de fenêtre
    cw:Hide()
    dr("gorrak")
    assert(cw:IsShown() and cw.name == "Gorrak Martel", "prénom en minuscules : Gorrak Martel")
    cw:Hide()
    local n = #printed
    dr("Inconnu")
    assert(not cw:IsShown() and #printed == n + 1 and printed[#printed]:find("Joueur introuvable : cible-le d'abord.", 1, true), "inconnu : une ligne, rien d'autre")
    -- /dr seul et le raccourci : ma cible (nom donné par le jeu)
    S.target, S.targetSurname = "Gorrak", "Martel"
    UnitIsPlayer = function(u) return u == "target" end
    dr("")
    assert(cw:IsShown() and cw.name == "Gorrak-Martel", "/dr seul : ma cible")
    cw:Hide()
    local xml = io.open("addon/ForeverRoster/Bindings.xml"):read("*a")
    assert(xml:find('name="FOREVERROSTER_DEATHROLL"', 1, true) and xml:find("ForeverRoster_DeathRoll()", 1, true) and BINDING_NAME_FOREVERROSTER_DEATHROLL == "Défier ma cible au death roll", "raccourci déclaré")
    ForeverRoster_DeathRoll()
    assert(cw:IsShown() and cw.name == "Gorrak-Martel", "raccourci : défier ma cible")
    S.target, S.targetSurname = nil, nil
    -- Défi en jetons envoyé (au nom complet) : la fenêtre du duel s'ouvre ; la ligne du site ne revient plus
    dr("Gorrak")
    cw.stake:SetText("100")
    local s0 = #sent
    click(cw.go)
    local tvi = since(s0, "^TVI;")
    assert(#tvi == 1 and tvi[1].msg:find(";1000;j;100$") and tvi[1].target == "Gorrak-Martel", "TVI au nom complet : " .. tostring(tvi[1] and tvi[1].target))
    assert(not cw:IsShown() and W.duel and W.duel:IsShown(), "fenêtre du duel ouverte")
    T.Engine():Cancel("cancel")
    pump()
    dr("Gorrak")
    assert(cw.kind == "j" and cw.stake:GetText() == "100" and not cw.notice:IsShown(), "ligne du site : une fois seulement ; enjeu gardé")
    -- Sans TB : Jetons grisé, pas choisi
    fresh({ off = true })
    dr("Gorrak")
    assert(cw.kinds.j.off and cw.kind == "r", "sans TB : Jetons grisé")
    click(cw.kinds.j)
    assert(cw.kind == "r", "Jetons grisé : pas choisi")
    -- Gorrak sans solde (prénom en double) : grisé aussi
    fresh({ gorrak = "Gorrak?" })
    dr("Gorrak")
    assert(cw.kinds.j.off and cw.kind == "r" and cw.balances:GetText() == "Pas de jetons avec Gorrak.", "adversaire sans jetons : grisé")
  end)

  case("fenêtres : duel animé (aiguille, tête de mort, cadre tendu sous 20), puis « Revanche » rouvre le même défi", function()
    fresh()
    dr("Gorrak")
    local cw = W.challenge
    cw.stake:SetText("100")
    click(cw.go)
    pump()
    assert(gorrak.e:Accept(), "Gorrak accepte")
    pump()
    local w = W.duel
    assert(w:IsShown() and w.tag:GetText() == "enjeu : 100 jetons" and w.oppName:GetText() == "Gorrak", "enjeu : 100 jetons, contre Gorrak")
    assert(w.roll:IsShown() and w.roll:GetAttribute("type") == "macro" and w.roll:GetAttribute("macrotext") == "/roll 1 1000", "Lancer : bouton sécurisé, /roll 1 1000")
    assert(w.rollVis.label:GetText() == "Lancer (1-1000)" and w.msg:GetText() == "À toi de lancer.", "à toi de lancer")
    roll("Tournicoti", 523, 1000)
    assert(not w.roll:IsShown(), "pendant l'aiguille : Lancer caché")
    animate(w, 0.5)
    assert(w.dial.big:GetText() == "?" and w.msg:GetText() == "Tu lances /roll 1-1000…", "l'aiguille balaie : « ? »")
    animate(w, 1.2)
    assert(w.dial.big:GetText() == "523" and w.dial.who:GetText() == "Tu obtiens 523 (1-1000)", "posée sur 523")
    animate(w, 1)
    assert(w.dial.hi:GetText() == "523" and w.dial.trail:GetText() == "départ 1000" .. TRAIL_SEP .. "523", "fourchette remise à 1 – 523 : " .. tostring(w.dial.trail:GetText()))
    assert(not w.roll:IsShown() and w.msg:GetText() == "Au tour de Gorrak…", "au tour de Gorrak")
    roll("Gorrak Martel", 87, 523)
    animate(w, 3)
    assert(w.roll:IsShown() and w.roll:GetAttribute("macrotext") == "/roll 1 87" and w.dial.who:GetText() == "Gorrak obtient 87 (1-523)", "à moi : /roll 1 87")
    roll("Tournicoti", 12, 87)
    animate(w, 3)
    assert(w.tense and w.dial.big:GetText() == "12", "sous 20 : le cadre se tend")
    roll("Gorrak Martel", 1, 12)
    animate(w, 1)
    assert(w.dial.big:GetText() == "?", "sous 20 : l'aiguille tourne plus longtemps (2 s)")
    animate(w, 3)
    assert(w.dial.skull:IsShown() and not w.dial.big:IsShown() and w.msg:GetText() == "Gorrak a fait 1 ! Tu gagnes 100 jetons.", "tête de mort, message du gagnant : " .. tostring(w.msg:GetText()))
    assert(not w.tense and not w.roll:IsShown() and w.primary:IsShown() and w.primary.label:GetText() == "Revanche", "fin : Revanche")
    click(w.primary)
    assert(cw:IsShown() and cw.titleText:GetText() == "Défier Gorrak" and cw.start:GetText() == "1000" and cw.kind == "j" and cw.stake:GetText() == "100", "Revanche : le même défi")
  end)

  case("fenêtres : spectateur : TVD d'un membre puis ses jets vus dans le chat → « Death roll · à côté » ; option coupée ou combat : rien", function()
    fresh()
    hear("Greta", "TVD;Greta0sp1;Greta;Brakka;j;200;240")
    assert(not (W.spectator and W.spectator:IsShown()), "rien avant un jet vu")
    fire("CHAT_MSG_SYSTEM", "Greta Coulé obtient un 37 (1-240).")
    local sw = W.spectator
    assert(sw and sw:IsShown() and sw.titleText:GetText() == "Death roll · à côté" and sw.tag:GetText() == "200 jetons", "petite fenêtre « Death roll · à côté »")
    animate(sw, 3)
    assert(sw.dial.big:GetText() == "37" and sw.dial.who:GetText() == "Greta obtient 37 (1-240)", "Greta obtient 37 (1-240)")
    sw:Hide()
    T.SetOpt("spectate", false)
    hear("Greta", "TVD;Greta0sp2;Greta;Brakka;r;0;300")
    fire("CHAT_MSG_SYSTEM", "Greta Coulé obtient un 50 (1-300).")
    assert(not sw:IsShown(), "option coupée : rien")
    T.SetOpt("spectate", nil)
    InCombatLockdown = function() return true end
    hear("Greta", "TVD;Greta0sp3;Greta;Brakka;r;0;400")
    fire("CHAT_MSG_SYSTEM", "Greta Coulé obtient un 50 (1-400).")
    assert(not sw:IsShown(), "en combat : rien")
  end)

  case("fenêtres : défi reçu en combat : refusé tout seul, aucune fenêtre ; hors combat : « Gorrak te défie »", function()
    fresh()
    InCombatLockdown = function() return true end
    assert(gorrak.e:Challenge("Tournicoti", 1000, "r"), "défi de Gorrak")
    pump()
    assert(gorrak.e:Current().state == "cancelled" and gorrak.e:Current().reason == "combat", "refusé tout seul (combat)")
    assert(not (W.incoming and W.incoming:IsShown()) and not (W.duel and W.duel:IsShown()), "aucune fenêtre")
    InCombatLockdown = function() return false end
    advance(61)
    assert(gorrak.e:Challenge("Tournicoti", 1000, "j", 200), "défi de Gorrak en jetons")
    pump()
    local iw = W.incoming
    assert(iw and iw:IsShown() and iw.who:GetText() == "Gorrak" and iw.sub:GetText() == "te défie", "Gorrak te défie")
    assert(iw.what:GetText() == "Départ 1000, enjeu 200 jetons." and iw.bal:GetText() == "Ton solde : 1 000 jetons." and iw.left:GetText() == "tombe dans 60 s", "départ, enjeu, mon solde, délai")
    click(iw.accept)
    pump()
    assert(not iw:IsShown() and W.duel:IsShown() and T.Engine():Current().state == "rolling", "accepté : fenêtre du duel")
    assert(not W.duel.roll:IsShown() and W.duel.msg:GetText() == "Au tour de Gorrak…", "Gorrak lance le premier")
  end)

  -- Review Focus 2 : le bouton sécurisé ne change jamais en combat (le stub de SetAttribute échoue en combat)
  case("fenêtres : combat en plein duel : aucun SetAttribute en combat, « Lancer » grisé et fenêtre cachée, rétablis à PLAYER_REGEN_ENABLED", function()
    fresh()
    local e0 = errors()
    local d = duel("r", 0, { 523 })
    local w = W.duel
    assert(w and w:IsShown() and w.roll:GetAttribute("macrotext") == "/roll 1 1000", "duel en cours")
    fire("PLAYER_REGEN_DISABLED") -- le jeu prévient juste avant le verrouillage du combat
    InCombatLockdown = function() return true end
    assert(not w:IsShown() and w.greyed, "combat : fenêtre cachée, Lancer grisé")
    roll("Gorrak Martel", 87, 523)
    TU.ShowDuel(d)
    assert(not w:IsShown() and w.roll:GetAttribute("macrotext") == "/roll 1 1000" and errors() == e0, "en combat : rien d'ouvert, aucun SetAttribute")
    InCombatLockdown = function() return false end
    fire("PLAYER_REGEN_ENABLED")
    assert(w:IsShown() and not w.greyed and w.roll:IsShown() and w.roll:GetAttribute("macrotext") == "/roll 1 87" and errors() == e0, "après le combat : rétabli, /roll 1 87")
    -- Verrouillage déjà là quand le jeu prévient (la fenêtre n'a pas pu se cacher) : l'aiguille finit son tour en combat,
    -- le bouton sécurisé n'est pas touché ; il l'est après le combat
    roll("Tournicoti", 12, 87)
    roll("Gorrak Martel", 5, 12)
    InCombatLockdown = function() return true end
    fire("PLAYER_REGEN_DISABLED")
    assert(w:IsShown(), "verrouillage déjà là : fenêtre restée ouverte")
    animate(w, 8)
    assert(w.msg:GetText() == "À toi de lancer." and w.roll:GetAttribute("macrotext") == "/roll 1 87" and errors() == e0, "aiguille finie en combat : aucun SetAttribute")
    InCombatLockdown = function() return false end
    fire("PLAYER_REGEN_ENABLED")
    assert(w.roll:IsShown() and w.roll:GetAttribute("macrotext") == "/roll 1 5" and errors() == e0, "après le combat : /roll 1 5")
    -- Fenêtre jamais construite (duel commencé pendant le combat) : elle s'ouvre après le combat, réglée hors combat
    W.duel = nil
    InCombatLockdown = function() return true end
    TU.ShowDuel(d)
    assert(W.duel == nil and errors() == e0, "en combat : la fenêtre n'est pas construite")
    InCombatLockdown = function() return false end
    fire("PLAYER_REGEN_ENABLED")
    assert(W.duel and W.duel:IsShown() and W.duel.d == d and W.duel.roll:GetAttribute("type") == "macro" and W.duel.roll:GetAttribute("macrotext") == "/roll 1 5",
      "après le combat : fenêtre construite et ouverte")
    -- Un défi reçu ne s'ouvre jamais en combat, même appelé directement
    InCombatLockdown = function() return true end
    assert(TU.ShowIncoming({ id = "Gorrak0x9", state = "invited", opp = "Gorrak", start = 1000, kind = "r", stake = 0, rolls = {} }) == nil
      and not (W.incoming and W.incoming:IsShown()), "défi reçu : pas de fenêtre en combat")
    InCombatLockdown = function() return false end
    T.Engine():Cancel("cancel")
  end)

  case("fenêtres : adversaire sans l'addon : ligne grise, jet non valable barré, « Prévenir Gorrak » ouvre la saisie (jamais SendChatMessage)", function()
    fresh()
    gorrak = nil
    local tells, inserted = {}, {}
    ChatFrame_SendTell = function(name) tells[#tells + 1] = name end
    ChatEdit_GetActiveWindow = function() return { Insert = function(_, text) inserted[#inserted + 1] = text end } end
    local said0 = #said
    dr("Gorrak")
    local cw = W.challenge
    click(cw.kinds.o)
    cw.gold:SetText("50")
    click(cw.go)
    advance(3)
    local w, d = W.duel, T.Engine():Current()
    assert(d.state == "rolling" and d.oppAddon == false, "parti sans l'addon")
    assert(w.noaddon:IsShown() and w.noaddon:GetText() == "Gorrak n'a pas l'addon : ton addon suit ses /roll." and w.tag:GetText() == "enjeu : 50 po", "ligne grise, enjeu 50 po")
    assert(w.warn:IsShown() and w.warn.label:GetText() == "Prévenir Gorrak", "bouton « Prévenir Gorrak »")
    click(w.warn)
    assert(tells[1] == "Gorrak-Martel" and inserted[1] == "Death roll ! /roll 1000 (enjeu 50 po)", "avant le premier jet : " .. tostring(inserted[1]))
    roll("Tournicoti", 523, 1000)
    animate(w, 3)
    assert(w.msg:GetText() == "En attente du /roll 1-523 de Gorrak…", "en attente de son /roll")
    click(w.warn)
    assert(inserted[2] == "Death roll ! À toi : /roll 523 (enjeu 50 po)", "à lui : " .. tostring(inserted[2]))
    fire("CHAT_MSG_SYSTEM", "Gorrak Martel obtient un 100 (1-1000).")
    assert(w.dial.strike:IsShown() and w.dial.struck:GetText() == "100", "jet non valable barré : " .. tostring(w.dial.struck:GetText()))
    -- « Prévenir » et « Annuler le duel » ne se chevauchent pas ; le bouton sécurisé est à la place du bouton visible
    assert(w.warn:IsShown() and w.link:IsShown() and w.link:GetText() == "Annuler le duel" and noOverlap(w, "pendant le duel") == 3, "trois boutons, sans chevauchement")
    assert(w.link.rect[4] < w.warn.rect[4], "lien à la largeur de son texte (" .. w.link.rect[4] .. ")")
    local a, b = rectOf(w.roll, w), rectOf(w.rollVis, w)
    assert(a[1] == b[1] and a[2] == b[2] and a[3] == b[3] and a[4] == b[4] and w.roll.rect[1] == "BOTTOMRIGHT", "bouton sécurisé ancré à la fenêtre, à la place de Lancer")
    roll("Gorrak Martel", 87, 523)
    animate(w, 3)
    roll("Tournicoti", 1, 87)
    animate(w, 4)
    assert(w.primary:IsShown() and w.pay:IsShown() and w.pay.label:GetText() == "Payer 50 po" and w.link:IsShown() and w.link:GetText() == "Plus tard", "fin : Revanche, Payer 50 po, Plus tard")
    assert(noOverlap(w, "fin, or perdu") == 3 and w.link.rect[4] < 100, "Payer, Plus tard et Revanche sans chevauchement ; « Plus tard » à la largeur de son texte")
    assert(#said == said0, "rien d'envoyé dans le chat")
  end)

  -- Échap (ou ×) ferme la fenêtre du duel à mon tour : /dr, la touche et « Reprendre le duel » la rouvrent (même duel)
  case("fenêtres : fenêtre du duel fermée à mon tour : /dr, la touche ou « Reprendre le duel » la rouvrent ; pas dans UISpecialFrames", function()
    fresh()
    local function registered(name) for _, n in ipairs(UISpecialFrames) do if n == name then return true end end return false end
    TU.OpenChallenge("Gorrak Martel")
    W.challenge:Hide()
    local d = duel("r", 0, {})
    local w = W.duel
    assert(w:IsShown() and w.d == d and w.msg:GetText() == "À toi de lancer.", "à moi de lancer")
    assert(not registered("ForeverRosterDuel") and registered("ForeverRosterDuelChallenge"), "Échap ne ferme pas la fenêtre du duel (les autres, si)")
    w:Hide()
    dr("")
    assert(w:IsShown() and w.d == d and not W.challenge:IsShown(), "/dr : le duel en cours, pas un nouveau défi")
    w:Hide()
    dr("Greta")
    assert(w:IsShown() and w.d == d and not W.challenge:IsShown(), "/dr <nom> : le duel en cours")
    w:Hide()
    ForeverRoster_DeathRoll()
    assert(w:IsShown() and w.d == d, "la touche : le duel en cours")
    w:Hide()
    run("taverne")
    local p = ns.UI.pages.taverne
    assert(TU.TabModel().running and p.challenge.label:GetText() == "Reprendre le duel", "onglet : « Reprendre le duel »")
    click(p.challenge)
    assert(w:IsShown() and w.d == d and not W.challenge:IsShown(), "« Reprendre le duel » : le duel en cours")
    T.Engine():Cancel("cancel")
    pump()
    assert(not TU.TabModel().running and p.challenge.label:GetText() == "Défier ma cible", "duel fini : « Défier ma cible »")
  end)

  -- Début de saison le premier du mois : « 1er »
  case("fenêtres : onglet : « Saison 1, depuis le 1er décembre » ; « le 9 décembre »", function()
    fresh({ seasonStart = os.time({ year = 2026, month = 12, day = 1, hour = 12 }) })
    assert(TU.TabModel().season == "Saison 1, depuis le 1er décembre", "1er : " .. tostring(TU.TabModel().season))
    fresh({ seasonStart = os.time({ year = 2026, month = 12, day = 9, hour = 12 }) })
    assert(TU.TabModel().season == "Saison 1, depuis le 9 décembre", "9 : " .. tostring(TU.TabModel().season))
  end)

  case("fenêtres : onglet Taverne : solde, « +1 000 à chaque reset du mercredi, sans plafond », derniers duels, carnet, classement 10 + ma place, duels pas encore envoyés", function()
    local tb = { "Tournicoti+Brindille:1000:0", "Gorrak:1000:0", "Greta:800:2", "Brakka:1500:4" }
    for i, n in ipairs({ "Kaelis", "Lysia", "Vesper", "Thurgrim", "Nyx", "Orla", "Pip", "Quinn", "Rook", "Sova" }) do tb[#tb + 1] = n .. ":" .. (5000 - i * 100) .. ":3" end
    fresh({ tb = table.concat(tb, ",") })
    ns.UI.Show("accueil")
    local badge = "|cffe3b54bNOUVEAU|r"
    assert(showing(badge), "badge « NOUVEAU » sur l'onglet")
    duel("j", 100, { 523, 87, 1 })
    advance(3)
    advance(61)
    duel("o", 50, { 523, 87, 1 })
    advance(3)
    run("taverne")
    assert(ForeverRosterDB.tab == "taverne" and not showing(badge) and T.Store().opts.seenTab, "onglet ouvert : badge retiré")
    local m = TU.TabModel()
    assert(m.balance == 900 and m.grant == "+1 000 à chaque reset du mercredi, sans plafond" and m.season:find("Saison 1, depuis le ", 1, true), "mes jetons : " .. tostring(m.balance))
    local p = ns.UI.pages.taverne
    assert(p.balance:GetText() == "900" and showing("+1 000 à chaque reset du mercredi, sans plafond"), "carte « Tes jetons »")
    assert(has(m.duels, "Perdu", "contre Gorrak · 100 jetons · 3 jets", "en attente d'un officier ou de ton export") and has(m.duels, "Perdu", "contre Gorrak · 50 po"), "derniers duels :\n" .. table.concat(m.duels, "\n"))
    local debt = has(m.debts, "Tu dois ", "50 po", " à Gorrak")
    assert(debt and debt.buttons[1][1] == "Payer" and debt.buttons[2][1] == "Payé", "carnet : Tu dois 50 po à Gorrak, Payer, Payé")
    assert(m.rankTitle == "Classement de la guilde · saison 1" and #m.ranking == 12, "classement : 10 premiers, « … », ma place (" .. #m.ranking .. ")")
    assert(m.ranking[1]:find("1. Kaelis", 1, true) and m.ranking[10]:find("10. Sova", 1, true) and m.ranking[11] == "|cffece7d8…|r" and m.ranking[12]:find("13. Tournicoti", 1, true) and m.ranking[12]:find("(toi)", 1, true) and m.ranking[12]:find("900", 1, true), "10 premiers + ma place (13e) :\n" .. table.concat(m.ranking, "\n"))
    assert(not has(m.ranking, "Brakka") and not has(m.ranking, "Gorrak"), "personne d'autre après le 10e")
    assert(m.pending and m.pending.text == "1 duel pas encore envoyé au site : il part avec ton export, ou par un officier qui a l'appli." and m.pending.buttons[1][1] == "Synchro", "duels pas encore envoyés")
    assert(showing(m.pending.text) and p.list.Button("Synchro") and p.list.Button("Payer"), "rendu dans la liste")
    -- Payer sans cible : la consigne
    local n = #printed
    click(p.list.Button("Payer"))
    assert(#printed == n + 1 and printed[#printed]:find("Cible Gorrak pour ouvrir l'échange.", 1, true), "Payer sans cible")
    -- Défier ma cible
    S.target, S.targetSurname = "Gorrak", "Martel"
    UnitIsPlayer = function(u) return u == "target" end
    click(p.challenge)
    assert(W.challenge:IsShown() and W.challenge.name == "Gorrak-Martel", "Défier ma cible")
    -- Valeurs proposées : bornées (départ de 2 à 1 000 000, enjeu de 1 au moins), le champ montre la valeur gardée
    local function propose(edit, text) edit:SetText(text) rawget(edit, "scripts").OnEditFocusLost(edit) return edit:GetText() end
    local o = T.Store().opts
    assert(propose(p.start, "1") == "2" and o.start == 2, "départ 1 : 2 (" .. tostring(o.start) .. ")")
    assert(propose(p.start, "5000000") == "1000000" and o.start == 1000000, "départ 5 000 000 : 1 000 000")
    assert(propose(p.start, "750.6") == "750" and o.start == 750, "départ 750,6 : 750")
    assert(propose(p.start, "abc") == "750" and o.start == 750, "départ illisible : rien de changé")
    assert(propose(p.stake, "0") == "1" and o.stake == 1, "enjeu 0 : 1")
    assert(propose(p.stake, "-40") == "1" and o.stake == 1, "enjeu négatif : 1")
    assert(propose(p.stake, "250") == "250" and o.stake == 250, "enjeu 250")
    -- Taverne coupée : pas de jetons ni de classement, l'or reste
    fresh({ off = true })
    m = TU.TabModel()
    assert(m.balance == nil and m.off and m.rankTitle == nil and #m.ranking == 0, "Taverne coupée : ni jetons ni classement")
    assert(m.off == "Pas de jetons : Taverne coupée par la guilde, ou données du site pas chargées. L'or et « pour rien » marchent toujours.", "Taverne coupée : la raison")
    -- Taverne allumée, mais mon prénom marqué « ? » (porté par un autre joueur) : la raison, pas « coupée »
    fresh({ tb = "Tournicoti+Brindille?:1000:0,Gorrak:1000:0,Greta:800:2,Brakka:1500:4" })
    m = TU.TabModel()
    assert(m.balance == nil and m.rankTitle and m.off == "Pas de jetons : ton prénom est porté par un autre joueur de la guilde. L'or et « pour rien » marchent toujours.", "prénom en double : " .. tostring(m.off))
    -- TB sans moi (joueurs coupés par la taille du bloc) : resynchroniser
    fresh({ tb = "Gorrak:1000:0,Greta:800:2,Brakka:1500:4" })
    m = TU.TabModel()
    assert(m.balance == nil and m.rankTitle and m.off == "Pas de jetons : ton solde n'est pas dans les données du site ; resynchronise. L'or et « pour rien » marchent toujours.", "absent de TB : " .. tostring(m.off))
  end)

  case("fenêtres : clic droit : Menu.ModifyMenu → « Défier au death roll » ; sans lui, UnitPopup_ShowMenu et réglage ; action bloquée → repli coupé, une ligne", function()
    fresh()
    local mods, made = {}, {}
    Menu = { ModifyMenu = function(tag, fn) mods[tag] = fn end }
    fire("PLAYER_LOGIN")
    for _, tag in ipairs({ "MENU_UNIT_PLAYER", "MENU_UNIT_TARGET", "MENU_UNIT_PARTY", "MENU_UNIT_RAID_PLAYER", "MENU_UNIT_FRIEND", "MENU_UNIT_CHAT_ROSTER" }) do
      assert(mods[tag], "Menu.ModifyMenu : " .. tag)
    end
    local root = { CreateDivider = function() end, CreateButton = function(_, text, fn) made[#made + 1] = { text = text, fn = fn } return {} end }
    mods.MENU_UNIT_CHAT_ROSTER(nil, root, { name = "Gorrak", server = "Martel" })
    assert(#made == 1 and made[1].text == "Défier au death roll", "ligne « Défier au death roll »")
    made[1].fn()
    assert(W.challenge:IsShown() and W.challenge.name == "Gorrak-Martel", "défi ouvert pour Gorrak-Martel")
    local SECRET = {}
    issecretvalue = function(v) return v == SECRET end
    mods.MENU_UNIT_PLAYER(nil, root, { name = SECRET })
    mods.MENU_UNIT_PLAYER(nil, root, { name = 42 })
    mods.MENU_UNIT_PLAYER(nil, root, { name = "Tournicoti" })
    issecretvalue = nil
    assert(#made == 1, "nom caché, pas une chaîne, ou moi : pas de ligne")
    local opts = optionRows()
    assert(optRow(opts, "Taverne") and optRow(opts, "Recevoir les défis") and optRow(opts, "Voir les duels de la guilde à côté") and optRow(opts, "Sons du duel"), "Options › Taverne")
    assert(not optRow(opts, "Clic droit par l'ancienne méthode"), "nouveau menu : pas de réglage « ancienne méthode »")
    -- Sans Menu.ModifyMenu : accroche sur UnitPopup_ShowMenu, ligne ajoutée au menu déjà construit
    Menu = nil
    TU.Reset()
    local hooks, added = {}, {}
    hooksecurefunc = function(name, fn) hooks[name] = fn end
    UnitPopup_ShowMenu = function() end
    UIDropDownMenu_CreateInfo = function() return {} end
    UIDropDownMenu_AddButton = function(info) added[#added + 1] = info end
    fire("PLAYER_LOGIN")
    assert(hooks.UnitPopup_ShowMenu, "accroche sur UnitPopup_ShowMenu")
    hooks.UnitPopup_ShowMenu({}, "PLAYER", nil, "Gorrak")
    assert(#added == 1 and added[1].text == "Défier au death roll" and added[1].notCheckable, "ligne ajoutée au menu")
    added[1].func()
    assert(W.challenge:IsShown() and W.challenge.name == "Gorrak", "défi ouvert")
    hooks.UnitPopup_ShowMenu({}, "SELF", "player")
    assert(#added == 1, "mon menu : rien")
    opts = optionRows()
    local r = optRow(opts, "Clic droit par l'ancienne méthode")
    assert(r and r.buttons[1][1] == "Activé", "réglage visible, activé")
    -- Action bloquée au nom de l'addon : repli coupé pour de bon, une ligne
    local n = #printed
    fire("ADDON_ACTION_BLOCKED", "AutreAddon", "CastSpellByName")
    assert(T.Opt("oldMenu") == true and #printed == n, "action bloquée d'un autre addon : rien")
    fire("ADDON_ACTION_BLOCKED", "ForeverRoster", "UIDropDownMenu_AddButton")
    fire("ADDON_ACTION_FORBIDDEN", "ForeverRoster", "FocusUnit")
    assert(T.Opt("oldMenu") == false and #printed == n + 1 and printed[#printed]:find("Défier au death roll", 1, true), "bloqué : repli coupé, une ligne")
    hooks.UnitPopup_ShowMenu({}, "PLAYER", nil, "Gorrak")
    assert(#added == 1, "coupé : plus de ligne")
    r = optRow(optionRows(), "Clic droit par l'ancienne méthode")
    assert(r and r.buttons[1][1] == "Coupé", "réglage décoché")
    -- Rétabli dans les Options ; une erreur à l'ajout le coupe aussi
    r.buttons[1][3]()
    assert(T.Opt("oldMenu") == true, "rétabli dans les Options")
    TU.Reset()
    UIDropDownMenu_AddButton = function() error("action bloquée") end
    n = #printed
    hooks.UnitPopup_ShowMenu({}, "PLAYER", nil, "Gorrak")
    assert(T.Opt("oldMenu") == false and #printed == n + 1, "erreur à l'ajout : coupé, une ligne")
    -- Menu.ModifyMenu présent mais en échec pour chaque menu : l'ancienne méthode reste (réglage visible, ligne ajoutée)
    T.SetOpt("oldMenu", nil)
    TU.Reset()
    Menu = { ModifyMenu = function() error("refusé") end }
    UIDropDownMenu_AddButton = function(info) added[#added + 1] = info end
    fire("PLAYER_LOGIN")
    r = optRow(optionRows(), "Clic droit par l'ancienne méthode")
    assert(r and r.buttons[1][1] == "Activé", "ModifyMenu en échec : réglage « ancienne méthode » visible")
    local k = #added
    hooks.UnitPopup_ShowMenu({}, "PLAYER", nil, "Gorrak")
    assert(#added == k + 1 and added[#added].text == "Défier au death roll", "ModifyMenu en échec : ligne par l'ancienne méthode")
    -- Un seul menu accepté : le nouveau système suffit, pas de doublon par l'ancienne méthode
    TU.Reset()
    local one = {}
    Menu = { ModifyMenu = function(tag, fn) if tag ~= "MENU_UNIT_PLAYER" then error("refusé") end one[tag] = fn end }
    fire("PLAYER_LOGIN")
    assert(one.MENU_UNIT_PLAYER and not optRow(optionRows(), "Clic droit par l'ancienne méthode"), "un menu accepté : nouveau système, pas de réglage")
    k = #added
    hooks.UnitPopup_ShowMenu({}, "PLAYER", nil, "Gorrak")
    assert(#added == k, "un menu accepté : pas de ligne par l'ancienne méthode")
    Menu = nil
  end)

  case("garde anti-taint : UnitPopupButtons et UnitPopupMenus surveillés, jamais touchés", function()
    assert(rawget(_G, "UnitPopupButtons") == nil and type(UnitPopupButtons) == "table" and type(UnitPopupMenus) == "table", "tables du jeu surveillées par la garde")
    assert(next(UnitPopupButtons) == nil and next(UnitPopupMenus) == nil and #reassigned == 0, "jamais écrites ni réassignées")
  end)

  case("fenêtres : /dr essai : duel animé complet contre Mannequin ; aucune ligne DL, aucun message d'addon, rien au registre", function()
    fresh()
    local s0, l0 = #sent, #T.Store().ledger
    local keepRnd = math.random
    math.random = function(a, b) return math.max(a, math.floor(b / 4)) end
    local ok, err = pcall(function()
      dr("essai")
      local w = W.duel
      assert(w and w:IsShown() and w.oppName:GetText() == "Mannequin" and w.tag:GetText() == "essai", "fenêtre d'essai contre Mannequin")
      assert(not w.roll:IsShown() and w.rollVis:IsShown() and w.rollVis.label:GetText() == "Lancer (1-1000)", "essai : Lancer sans /roll")
      for _ = 1, 3 do click(w.rollVis) animate(w, 7) end -- 250, 62 ; 15, 3 ; 1
      assert(w.dial.skull:IsShown() and w.msg:GetText() == "Tu as fait 1 ! Mannequin gagne.", "fin de l'essai : " .. tostring(w.msg:GetText()))
      assert(w.dial.trail:GetText() == "départ 1000" .. TRAIL_SEP .. "250" .. TRAIL_SEP .. "62" .. TRAIL_SEP .. "15" .. TRAIL_SEP .. "3" .. TRAIL_SEP .. "1", "les jets : " .. tostring(w.dial.trail:GetText()))
    end)
    math.random = keepRnd
    assert(ok, err)
    assert(#sent == s0 and #T.Store().ledger == l0 and T.Engine():Current() == nil, "aucun message d'addon, rien au registre")
    assert(#T.Lines() == 0 and not E.Build({ all = true }):find("\nDL;", 1, true), "aucune ligne DL")
  end)

  -- Remise en place : files de messages vidées, minuteurs du jeu rendus
  T.Reset()
  gorrak = nil
  advance(700)
  for _, k in ipairs(GLOBALS) do _G[k] = keep[k] end
  for _, k in ipairs(DBKEYS) do ForeverRosterDB[k] = keepDB[k] end
  for k, v in pairs(keepC) do c[k] = v end
  Sh.random = keepRandom
  Sh.Reset()
  T.Reset()
  if ns.TavernUI and ns.TavernUI.Reset then ns.TavernUI.Reset() end
  ns.siteOnly = keepSite
  assert(#failed == 0, "section 17 (Taverne) :\n  " .. table.concat(failed, "\n  "))
  local errs = {}
  for _, l in ipairs(printed) do if l:find("erreur") then errs[#errs + 1] = l end end
  assert(errors() == errorsBefore and failures == 0, "Taverne sans erreur : " .. tostring(errs[#errs]))
end
tavernSim()
-- Données des tests affichées telles quelles : noms de groupes et de raids, textes collés, joueurs fictifs du raid d'essai,

-- Suivi JcJ (1.13.0) dans la vraie fenêtre : coupé d'office (pas d'entrée dans la barre), /fr jcj l'explique, « Activer » l'allume,
-- Options le coupe. Le relevé et la page ont leurs propres tests : addon/tests/pvp_test.lua
do
  assert(not ns.Pvp.Enabled() and not ns.UI.NavVisible("jcj"), "JcJ : coupé d'office, absent de la barre")
  run("jcj")
  local o = ns.UI.pages.jcj.jcj
  assert(ForeverRosterDB.tab == "jcj" and o.off:IsShown() and not o.main:IsShown(), "JcJ : la page coupée s'explique")
  rawget(o.off.go, "scripts").OnClick(o.off.go)
  assert(ns.Pvp.Enabled() and ns.UI.NavVisible("jcj") and o.main:IsShown(), "JcJ : Activer")
  assert(o.main.title:GetText() == "Rang inconnu", "JcJ : client sans rang JcJ, pas d'erreur")
  run("options")
  run("pvp")
  -- Envoi au site (1.14.0) : 450 parties notées ; rien tant que le site ne cite pas le perso (PV), puis trois paquets
  do
    local E, me, groups = ns.Export, ns.charKey(), ForeverRosterDB.groups
    local c = ns.Pvp.Char(me)
    c.rank, c.tot[0] = { level = 5, total = 5850, cap = 14, max = 14, season = 0 }, { w = 450, l = 0, d = 0, q = 0, bg = { [489] = { w = 450, l = 0, d = 0 } } }
    for i = 1, 450 do c.games[i] = { t = 1798000000 + i, s = 0, m = 489, r = "w", p = 100, with = { "Tharok" } } end
    local function games(text) local n = 0 for _ in text:gmatch("\nPG;") do n = n + 1 end return n end
    assert(not E.Build({ onlyCurrent = true }):find("\nP[RUBMG];"), "JcJ : pas activé sur le site, rien ne part")
    E.MarkSent(select(2, E.Build({ all = true })))
    assert(E.IsSent(ns.charDB()), "JcJ : perso à jour")
    groups.jcj = { id = "jcj", name = "Les Lanternes", pvp = { [UnitName("player"):lower()] = 1798900000 } }
    assert(not E.IsSent(ns.charDB()), "JcJ : activé sur le site, le perso repart")
    local first, inc = E.Build({})
    assert(first:find("\nPR;0;5;5850;14;14;", 1, true) and first:find("\nPB;0;0;489:450:0:0\n", 1, true) and games(first) == 200, "JcJ : résumé et premier paquet")
    assert(not first:find("Tharok", 1, true), "JcJ : jamais le nom des joueurs du groupe")
    if os.getenv("PVP_OUT") then local f = io.open(os.getenv("PVP_OUT"), "w") f:write(first) f:close() end
    E.MarkSent(inc)
    assert(not E.IsSent(ns.charDB()), "JcJ : il reste des parties")
    -- Deuxième paquet par Roster Companion : l'accusé du site avance l'envoi, une seule fois
    local entry for _, o in ipairs(E.Outbox()) do if o.key == me then entry = o end end
    assert(entry and games(entry.text) == 200 and entry.text:find("\nPG;1798000201;", 1, true), "JcJ : deuxième paquet")
    assert(c.sent == 1798000200, "JcJ : pas avancé sans accusé")
    ns.Pvp.Ack(me, entry.sig)
    assert(c.sent == 1798000400, "JcJ : avancé par l'accusé")
    local last, inc3 = E.Build({})
    assert(games(last) == 50, "JcJ : dernier paquet")
    E.MarkSent(inc3)
    assert(E.IsSent(ns.charDB()) and games(E.Build({})) == 0, "JcJ : tout est parti")
    local again, inc4 = E.Build({ all = true })
    assert(games(again) == 200, "JcJ : Tout renvoyer repart de la première")
    E.MarkSent(inc4)
    assert(not E.IsSent(ns.charDB()) and games(E.Build({})) == 200, "JcJ : et la suite part aussi")
    groups.jcj = nil
  end
  ns.Pvp.SetEnabled(false)
  assert(not ns.UI.NavVisible("jcj"), "JcJ : coupé de nouveau")
  ns.UI.Show()
  assert(ForeverRosterDB.tab ~= "jcj", "JcJ : la fenêtre ne se rouvre pas sur l'onglet coupé")
  assert(failures == 0, "JcJ : commandes sans erreur")
end
-- groupes écrits par Roster Companion dans l'aller-retour de la section 9 (test Rust de l'appli : RC_HELPER)
local FIXTURES = { "Raid du soir", "Autre groupe", "Groupe rapide", "Les Veilleurs", "Relevé", "present;site", "Nyssaël", "Sylvaë", "Groupes 3 et 4",
  "Les Retardataires", "Soirée", "Soft reserve cachée", "Greta Coulé", "Élite de la Vallée", "Toutes les quêtes : prenez-les avant d'entrer.", "Les Autres",
  "Les Lanternes", "Matériaux", "20 Cuir épais pour la guilde", "Escorte", "Une bière", "Innervation pour Lysia", "Bouclier sur Gorrak",
  "Décurse le groupe 2", "Décurse", "Fils à la submersion", "Bannir les adds", "Reculer avant le knockback", "Rester groupés" }
LOCALE_AUDIT.check("ForeverRoster", FIXTURES)
print = function(...) io.stdout:write(table.concat({ ... }, " ") .. "\n") end
print("wow_sim : tout est bon ; partage : vraie signature du site vérifiée (" .. shareChecks .. " fois)")
