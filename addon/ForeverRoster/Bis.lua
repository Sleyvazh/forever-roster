-- BiS et quêtes de guilde en jeu (1.7.8) : listes BiS des persos (lignes W du FRG), provenances des objets visés (V),
-- quêtes ouvertes (J, K). Ma liste (prénom du perso connecté), l'équipement lu en direct, ce qui manque par lieu, ce qui
-- tombe dans une instance pour moi et mon groupe, la ligne de la fiche du boss, les quêtes qui demandent un objet, et
-- l'annonce « BiS complète » façon Curator : message d'addon à la guilde (BC), affiché par l'addon de chaque guildé ;
-- rien n'est écrit au nom du joueur dans le chat. Option : ForeverRosterDB.noBisAnnounce (envoi et réception).
local _, ns = ...
local L, N = ns.L, ns.N
local B = {}
ns.Bis = B

local GOLD = "|cffe3b54b"
-- Emplacements dans l'ordre de la feuille du site (1 Tête … 17 À distance / Relique) → emplacements d'inventaire du jeu
local INV = { 1, 2, 3, 15, 5, 9, 10, 6, 7, 8, 11, 12, 13, 14, 16, 17, 18 }
B.INV = INV
B.SLOT_LABELS = { N("Tête"), N("Cou"), N("Épaules"), N("Dos"), N("Torse"), N("Poignets"), N("Mains"), N("Taille"), N("Jambes"), N("Pieds"),
  N("Doigt 1"), N("Doigt 2"), N("Bijou 1"), N("Bijou 2"), N("Main droite"), N("Main gauche"), N("À distance") }

local function groups() return ForeverRosterDB.groups or {} end
local function first(name) return ns.Group.First(name) end
-- Compare deux noms de lieu ou de boss : minuscules, sans accents courants ni ponctuation
-- (lettres accentuées en octets UTF-8 : à â ä é è ê ë î ï ô ö ù û ü ç É È)
local char = string.char
local FOLD = { [char(195, 160)] = "a", [char(195, 162)] = "a", [char(195, 164)] = "a", [char(195, 169)] = "e", [char(195, 168)] = "e", [char(195, 170)] = "e", [char(195, 171)] = "e", [char(195, 174)] = "i", [char(195, 175)] = "i", [char(195, 180)] = "o", [char(195, 182)] = "o", [char(195, 185)] = "u", [char(195, 187)] = "u", [char(195, 188)] = "u", [char(195, 167)] = "c", [char(195, 137)] = "e", [char(195, 136)] = "e" }
local function norm(s)
  s = ns.text(s):lower()
  for a, b in pairs(FOLD) do s = s:gsub(a, b) end
  return (s:gsub("[%s%p]", ""))
end
B.norm = norm

-- Liste d'un prénom dans les groupes chargés (le bloc le plus récent l'emporte), avec les provenances de ce groupe
local function listOf(name)
  local key = first(name)
  if key == "" then return nil end
  local best, bestAt, bestGroup
  for _, g in pairs(groups()) do
    for n, l in pairs(g.bisLists or {}) do
      if first(n) == key and (not best or (g.at or 0) > bestAt) then best, bestAt, bestGroup = l, g.at or 0, g end
    end
  end
  if not best then return nil end
  return { name = key, spec = best.spec, main = best.main, slots = best.slots, sources = bestGroup.sources or {}, group = bestGroup }
end

function B.Mine() return listOf(UnitName("player")) end

-- Objet porté à l'emplacement i (1-17), lu dans le jeu ; une valeur cachée du jeu compte comme rien
function B.Equipped(i)
  if not INV[i] or not GetInventoryItemID then return nil end
  local v = GetInventoryItemID("player", INV[i])
  if ns.secret(v) then return nil end
  return tonumber(v)
end

local function have(i, e) return e.got or B.Equipped(i) == e.bis end

function B.Count()
  local mine = B.Mine()
  if not mine then return 0, 0 end
  local h, t = 0, 0
  for i = 1, 17 do
    local e = mine.slots[i]
    if e then t = t + 1 if have(i, e) then h = h + 1 end end
  end
  return h, t
end

function B.Missing()
  local mine, out = B.Mine(), {}
  if not mine then return out end
  for i = 1, 17 do
    local e = mine.slots[i]
    if e and not have(i, e) then out[#out + 1] = { slot = i, itemId = e.bis, cur = B.Equipped(i) or e.cur, source = mine.sources[e.bis] } end
  end
  return out
end

-- Ce qui manque, par lieu : les instances (butin) d'abord, la plus fournie en tête ; puis quêtes, artisanat, vendeurs, le reste
local KIND_ORDER = { quest = 1, craft = 2, vendor = 3, other = 4 }
local KIND_LABEL = { quest = N("Quêtes"), craft = N("Artisanat"), vendor = N("Vendeurs"), other = N("Autres") }
function B.ByPlace()
  local byKey, out = {}, {}
  for _, it in ipairs(B.Missing()) do
    local s = it.source
    local key, label, kind, mapId
    if s and (s.kind == "drop" or s.kind == "raid") and (s.where or "") ~= "" then
      key, label, kind, mapId = "i:" .. norm(s.where), s.where, "instance", s.mapId
    else
      kind = (s and KIND_ORDER[s.kind] and s.kind) or "other"
      key, label = "k:" .. kind, L[KIND_LABEL[kind]]
    end
    local p = byKey[key]
    if not p then p = { label = label, kind = kind, mapId = mapId, items = {} } byKey[key] = p out[#out + 1] = p end
    p.items[#p.items + 1] = it
  end
  table.sort(out, function(a, b)
    if (a.kind == "instance") ~= (b.kind == "instance") then return a.kind == "instance" end
    if a.kind == "instance" then
      if #a.items ~= #b.items then return #a.items > #b.items end
      return a.label < b.label
    end
    return KIND_ORDER[a.kind] < KIND_ORDER[b.kind]
  end)
  return out
end

local function inInstance(s, mapId, name)
  if not s or not (s.kind == "drop" or s.kind == "raid") then return false end
  if mapId and s.mapId then return s.mapId == mapId end
  return name ~= nil and name ~= "" and norm(s.where) == norm(name)
end

-- Ce qui tombe ici : mes objets qui manquent, et pour chaque membre du groupe (d'après le site) le nombre des siens
function B.ForInstance(mapId, name)
  local mine = {}
  for _, it in ipairs(B.Missing()) do if inInstance(it.source, mapId, name) then mine[#mine + 1] = it end end
  local others = {}
  if IsInGroup and IsInGroup() then
    for k = 1, 4 do
      local who = UnitName("party" .. k)
      if who and not ns.secret(who) then
        local l = listOf(who)
        local n = 0
        for _, e in pairs(l and l.slots or {}) do
          if not e.got and e.cur ~= e.bis and inInstance(l.sources[e.bis], mapId, name) then n = n + 1 end
        end
        if n > 0 then others[(ns.text(who):match("^[^%-%s]+"))] = n end
      end
    end
  end
  return mine, others
end

-- Fiche du boss : mes objets qui manquent et que ce boss (ou PNJ) donne
function B.ForBoss(name)
  local out, key = {}, norm(name)
  if key == "" then return out end
  for _, it in ipairs(B.Missing()) do
    if it.source and norm(it.source.npc) == key then out[#out + 1] = it end
  end
  return out
end

-- Emplacement (1-17) de ma BiS qui vise cet objet
function B.IsMine(itemId)
  local mine = B.Mine()
  if not mine or not itemId then return nil end
  for i = 1, 17 do if mine.slots[i] and mine.slots[i].bis == itemId then return i end end
  return nil
end

-- Quêtes ouvertes de mes groupes qui demandent cet objet (mine : prise par un de mes persos)
function B.QuestsFor(itemId)
  local out, me = {}, first(UnitName("player"))
  if not itemId then return out end
  for _, g in pairs(groups()) do
    for _, q in ipairs(g.quests or {}) do
      if q.itemId == itemId then
        local mine = false
        for _, t in ipairs(q.takers or {}) do for _, n in ipairs(t.names or {}) do if first(n) == me then mine = true end end end
        out[#out + 1] = { id = q.id, title = q.title, giver = q.giver, reward = q.reward, due = q.due, qty = q.qty, free = q.free, mine = mine, group = g }
      end
    end
  end
  return out
end

-- BiS complète : encart chez moi et annonce à la guilde, une fois par perso et par spé
function B.CheckComplete()
  local mine = B.Mine()
  local h, t = B.Count()
  if not mine or t == 0 or h < t then return false end
  local c = ns.charDB()
  c.bisDone = c.bisDone or {}
  local key = mine.name .. "|" .. (mine.spec or "")
  if c.bisDone[key] then return false end
  c.bisDone[key] = time()
  local me = (ns.text(UnitName("player")):match("^[^%-%s]+")) or mine.name
  ns.print(GOLD .. L("BiS complète ! %s, %d / %d.", mine.spec ~= "" and mine.spec or me, t, t) .. "|r")
  if not ForeverRosterDB.noBisAnnounce and IsInGuild and IsInGuild() and ns.Raid and ns.Raid.SendLow then
    ns.Raid.SendLow(table.concat({ "BC", me, mine.spec or "", t }, ";"), "GUILD")
  end
  return true
end

-- Annonce d'un guildé (affichée par mon addon, jamais écrite dans le chat de guilde)
if ns.Raid and ns.Raid.On then
  ns.Raid.On("BC", function(who, f)
    if ForeverRosterDB.noBisAnnounce then return end
    if who == "" or first(who) == first(UnitName("player")) then return end
    local n = tonumber(f[4])
    if not n or n <= 0 or n > 17 then return end
    local spec = ns.Format.txt(f[3], 40)
    ns.print(GOLD .. L("%s a complété sa BiS (%s, %d / %d) !", ns.Format.txt(f[2], 40), spec, n, n) .. "|r")
  end)
end
