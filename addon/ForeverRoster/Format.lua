-- Formats d'échange avec le site (une information par ligne, champs séparés par « ; ») :
--   FRR v1 : compo d'un raid, du site vers le jeu (docs/addon-format.md)
--   FRC v2 : un perso, du jeu vers le site (1.6.2 : GUID et nom complet en fin d'en-tête)
--   FRG v1 : données d'un groupe (raids à venir, patrons recherchés), du site vers le jeu ; signé par le site (M, Z)
--   FRL v1 : relève de la guilde (liste, journal, banque, niveaux et XP), du jeu vers le site (lue par le site depuis 1.6.2)
--   Sceau (1.6.5) : FRC, FRL et FRB finissent par « END;<lignes>;<sceau> » (F.Seal) ; le site refuse un bloc sans sceau ou retouché
-- Ce fichier n'utilise aucune fonction du jeu : il est testé hors jeu (addon/tests).
local _, ns = ...
ns = ns or {}
-- Textes des erreurs : traduits par ns.L dans le jeu ; hors du jeu (addon/tests/format_test.lua), en français tels quels
local L = ns.L or setmetatable({}, {
  __index = function(_, key) return key end,
  __call = function(_, key, ...) if select("#", ...) == 0 then return key end return string.format(key, ...) end,
})
-- Texte d'une valeur, "" si absente ou secrète (ns.text, Core.lua) ; hors du jeu, simple tostring
local plain = ns.text or function(v) return tostring(v or "") end
local F = {}
ns.Format = F

local function split(line)
  local out = {}
  for field in (line .. ";"):gmatch("([^;]*);") do out[#out + 1] = field end
  return out
end
F.split = split

-- Texte venu du site, affiché ou annoncé en jeu : sans « | » (codes du jeu : couleurs, liens, textures), longueur bornée.
local function txt(s, max)
  s = plain(s):gsub("|", "")
  return s:sub(1, max or 80)
end
F.txt = txt
-- Texte coupé à n caractères (UTF-8 : jamais au milieu d'une lettre), comme les limites du site
local function cut(s, n)
  s = txt(s, 4 * n)
  local count, stop = 0, 0
  for i = 1, #s do
    local b = s:byte(i)
    if b < 128 or b >= 192 then
      count = count + 1
      if count > n then break end
    end
    stop = i
  end
  return s:sub(1, stop)
end
F.cut = cut

-- Retire ce qui casserait une ligne : « ; », « | » (échappement du chat) et retours à la ligne.
function F.clean(s)
  return (plain(s):gsub("[;|\r\n]", " "))
end

function F.ParseFRR(text)
  local raid, members, count = nil, {}, nil
  for line in plain(text):gmatch("[^\r\n]+") do
    line = line:gsub("^%s+", ""):gsub("%s+$", "")
    local f = split(line)
    if f[1] == "FRR" then
      if tonumber(f[2]) ~= 1 then return nil, L("Version d'export non gérée (%s) : mets l'addon à jour.", tostring(f[2])) end
      raid = { id = txt(f[3], 40), time = tonumber(f[4]) or 0, name = txt(f[5], 60) }
    elseif f[1] == "M" then
      members[#members + 1] = {
        -- Prénom seul : le jeu ignore le nom de famille de Forever (« Greta Coulé » → Greta)
        name = txt(f[2], 40):match("^%S+") or "", class = txt(f[3], 12), role = txt(f[4], 8), spec = txt(f[5], 30),
        group = tonumber(f[6]) or 0, pos = tonumber(f[7]) or 0, status = f[8] or "", source = f[9] or "site", -- nolocale (valeur)
      }
    elseif f[1] == "END" then
      count = tonumber(f[2])
    end
  end
  if not raid then return nil, L["Ce n'est pas un export de compo : copie le texte de « Export pour le jeu » sur la page du raid."] end
  if count ~= #members then return nil, L["Export incomplet : recopie tout le texte, jusqu'à la ligne END."] end
  return raid, members
end

-- Données d'un groupe (FRG v1) : raids à venir (R) et patrons recherchés / connus (P), indexés par l'objet patron.
local function names(field, max)
  local out = {}
  for n in plain(field):gmatch("[^,]+") do if #out < (max or 40) then out[#out + 1] = txt(n, 40) end end
  return out
end
-- Un ou plusieurs groupes à la suite (la page Addon du site donne tous les groupes du joueur d'un coup).
-- Lignes : R raid à venir, P patron suivi (recherché par, connu par), B objet BiS recherché (par qui).
-- Hors du compte de END (un addon plus ancien les ignore) : S réservations (soft reserve, avec bonus SR+),
-- O persos des officiers ; lot G : C consommable demandé, F fiche de boss, T tâche de la fiche, L conseil du raid,
-- I inscrit (rôle et type de DPS, pour les consommables) ; lot I : N objets reçus sur la période (« Nom+Alt:3,Autre:0 ») ;
-- 1.6.1 : X sortie donjon du jour ou de demain (outings, plus haut) ; 1.6.3 : Y liste des inscrits d'un raid (signups) ;
-- 1.6.4 : Q demande de retrait à la banque de la guilde (requests) et H banquiers (bankers) ; 1.7.8 : W liste BiS, V provenance ;
-- 1.7.9 : U persos qui partagent leurs consommables (tracking, sharers). Les lignes J et K (quêtes de guilde, 1.7.8) ne sont
-- plus lues : le site ne les envoie plus depuis l'allègement du 08/12/2026.
-- Partage entre joueurs (1.6) : M (persos du groupe : members) et Z (signature du site : sig = { key }) juste avant END ;
-- un bloc signé garde son texte (text : lignes de l'en-tête à END), relayé tel quel aux autres joueurs (Share.lua). Un
-- bloc sans Z (ancien site, pas de clé, soft reserve cachée) n'a pas de texte : il ne se partage pas.
local function per(t, raidId) t[raidId] = t[raidId] or {} return t[raidId] end
local function ids(field)
  local out = {}
  for id in plain(field):gmatch("%d+") do if #out < 8 then out[#out + 1] = tonumber(id) end end
  return out
end

-- Sorties donjon (1.6.1) : ligne X, hors du compte de END (un addon plus ancien l'ignore), une par sortie du jour ou de
-- demain (docs/addon-format.md) :
--   X;<id>;<heure>;<donjon>;<titre>;<niv min>;<niv max>;<créateur>;<places T/H/D>;<tanks>;<heals>;<dps>;<attente>;<note>
-- heure 0 : « dès que complet ». Inscrits : prénoms séparés par « , » ; « @pseudo » : inscrit Discord sans compte (à
-- inviter à la main). Attente dans l'ordre : « rôle:prénom ». Aucun champ personnel : l'addon reconnaît mes persos.
-- Texte borné en octets sans couper un caractère UTF-8 (notes et titres accentués), sans « | » (codes du jeu)
local function utf8txt(s, max)
  s = plain(s):gsub("|", ""):gsub("^%s+", ""):gsub("%s+$", "")
  if #s > max then s = s:sub(1, max):gsub("[\192-\255][\128-\191]*$", "") end
  return s
end
local ROLE = { tank = "Tank", heal = "Heal", healer = "Heal", dps = "DPS" }
local function people(field, max)
  local out = {}
  for name in plain(field):gmatch("[^,]+") do
    name = utf8txt(name, 40)
    if name ~= "" and #out < max then out[#out + 1] = name end
  end
  return out
end
local function outing(f)
  local id = txt(f[2], 40)
  if id == "" then return nil end
  local t, h, d = plain(f[9]):match("^%s*(%d+)%s*/%s*(%d+)%s*/%s*(%d+)%s*$")
  -- Jusqu'à 10 places par rôle : une sortie fait 5 joueurs, ou 10 (Upper Blackrock Spire, « Autre » au choix)
  local places = t and { math.min(tonumber(t), 10), math.min(tonumber(h), 10), math.min(tonumber(d), 10) } or { 1, 1, 3 }
  local wait = {}
  for part in plain(f[13]):gmatch("[^,]+") do
    local role, name = part:match("^%s*([^:]-)%s*:(.+)$")
    name = name and utf8txt(name, 40) or ""
    if name ~= "" and #wait < 20 then wait[#wait + 1] = { role = ROLE[(role or ""):lower()] or "", name = name } end
  end
  return {
    id = id, time = tonumber(f[3]) or 0, dungeon = txt(f[4], 40), title = utf8txt(f[5], 120),
    min = tonumber(f[6]), max = tonumber(f[7]), creator = utf8txt(f[8], 40), places = places,
    tanks = people(f[10], 10), heals = people(f[11], 10), dps = people(f[12], 10), wait = wait,
    note = utf8txt(f[14], 240),
  }
end
-- Liste des inscrits d'un raid (ligne Y, 1.6.3), hors du compte de END, une par ligne R, même vide (« Y;<raid>; » : liste
-- connue, personne d'inscrit) :
--   Y;<raid>;<prénom>[?]:<statut>:<statut depuis>,…
-- Prénom d'un inscrit avec un compte du site ; « ? » : prénom porté par deux joueurs de la guilde (dup : jamais le mien) ;
-- statut du site (les six) ; heure Unix du dernier changement de statut sur le site. Aucun champ personnel : l'addon
-- reconnaît mes persos (Group.lua, G.SiteSignup). Statut inconnu ou prénom vide : sauté ; 60 inscrits au plus par raid.
local SITE_STATUS = { present = true, late = true, tentative = true, alt = true, bench = true, absent = true }
local function signupList(field)
  local out = {}
  for part in plain(field):gmatch("[^,]+") do
    if #out >= 60 then break end
    local name, status, at = part:match("^([^:]*):([^:]*):([^:]*)$")
    if name then
      name = name:gsub("^%s+", ""):gsub("%s+$", "")
      local dup = name:sub(-1) == "?"
      if dup then name = name:sub(1, -2) end
      name = txt(name, 40)
      status = status:gsub("^%s+", ""):gsub("%s+$", "")
      if name ~= "" and SITE_STATUS[status] then out[#out + 1] = { name = name, status = status, at = tonumber(at), dup = dup } end
    end
  end
  return out
end
-- Demandes de retrait à la banque (ligne Q, 1.6.4), hors du compte de END, une par demande ouverte (la plus ancienne d'abord) :
--   Q;<demande>;<prénom du demandeur>;<objet>;<quantité>;<pending | prepared>;<prénom de celui qui l'a préparée>
-- et banquiers (ligne H) : H;<prénom>,<prénom>… Aucun champ personnel : le même texte pour tous les membres, signé. Ligne sans
-- identifiant ni demandeur, objet ou quantité illisibles, étape inconnue (close : le site ne l'écrit pas) : sautée.
local REQUEST_STATUS = { pending = true, prepared = true }
-- BiS en jeu (1.7.8) : W liste BiS d'un perso (« slot:bis:porté:obtenu », slot 0-16 dans l'ordre de la feuille du site,
-- rangé ici en 1-17), V provenance d'un objet visé
local MAX_BIS_LISTS, MAX_SOURCES = 300, 2000
local SOURCE_KINDS = { drop = true, quest = true, craft = true, vendor = true, reputation = true, pvp = true, world = true, raid = true, other = true }
local function bisList(f)
  local name = utf8txt(f[2], 40)
  if name == "" then return nil end
  local slots, any = {}, false
  for part in plain(f[5]):gmatch("[^,]+") do
    local i, bis, cur, got = part:match("^(%d+):(%d+):(%d+):([01])$")
    i, bis, cur = tonumber(i), tonumber(bis), tonumber(cur)
    if i and i >= 0 and i <= 16 and bis and bis > 0 then
      slots[i + 1] = { bis = bis, cur = (cur and cur > 0) and cur or nil, got = got == "1" }
      any = true
    end
  end
  if not any then return nil end
  return name, { main = f[3] == "m", spec = txt(f[4], 40), slots = slots }
end
local function source(f)
  local id = tonumber(f[2])
  if not id or not SOURCE_KINDS[f[3] or ""] then return nil end
  local map = tonumber(f[4])
  return id, { kind = f[3], mapId = (map and map > 0) and map or nil, where = txt(f[5], 60), npc = txt(f[6], 60), profession = txt(f[7], 40) }
end
-- Suivi des consommables (1.7.9) : U;<prénoms>, seulement quand la guilde l'a activé sur le site (même vide) : les persos des
-- joueurs qui l'acceptent. Rangés par prénom en minuscules (comme G.First) ; 200 au plus.
local MAX_SHARERS = 200
local function sharers(field)
  local out, n = {}, 0
  for name in plain(field):gmatch("[^,]+") do
    local k = (utf8txt(name, 40):match("^[^%-%s]+") or ""):lower()
    if k ~= "" and n < MAX_SHARERS and not out[k] then out[k], n = true, n + 1 end
  end
  return out
end
-- Suivi JcJ (1.14.0) : PV;<prénom>:<activé à>,…, hors du compte de END, seulement quand la guilde l'a ouvert sur le site (même
-- vide) : les persos dont le joueur l'a activé, rangés comme ceux de U. g.pvp = { [prénom] = heure d'activation }
local function pvpPlayers(field)
  local out, n = {}, 0
  for part in plain(field):gmatch("[^,]+") do
    local name, since = part:match("^(.-):(%d+)$")
    local k = name and (utf8txt(name, 40):match("^[^%-%s]+") or ""):lower() or ""
    if k ~= "" and #since <= 12 and n < MAX_SHARERS and not out[k] then out[k], n = tonumber(since), n + 1 end
  end
  return out
end
-- Taverne (1.10.0) : TB;<saison>;<début de saison>;<prochain versement>;<prénom>+<prénom>[?]:<solde>:<duels>,… et
-- TC;<comptés>;<refusés>;<depuis>, hors du compte de END, seulement quand la guilde a allumé la Taverne (docs/addon-format.md).
-- g.tavern = { season, seasonStart, nextGrant, list = { { names, balance, duels, dup } } (un joueur par entrée, ordre du site),
-- players = { [prénom] = { balance, duels, dup, i } } (i : son entrée dans list ; les prénoms d'un même joueur partagent son
-- solde : des tables à part, la sauvegarde du jeu ne garde pas les références partagées), counted, refused (identifiants de
-- duel), since (0 sans 3e champ) }. « ? » : un prénom du joueur est porté par un autre joueur (dup : pas de duel en jetons
-- avec lui) ; un prénom vu dans deux entrées l'est aussi. Bloc sans TB (Taverne coupée) : pas de g.tavern.
local MAX_TAVERN_PLAYERS, MAX_TAVERN_IDS = 1000, 2000
local function tavernBalances(f)
  local t = { season = tonumber(f[2]) or 0, seasonStart = tonumber(f[3]) or 0, nextGrant = tonumber(f[4]) or 0, list = {}, players = {},
    counted = {}, refused = {}, since = 0 }
  for part in plain(f[5]):gmatch("[^,]+") do
    local list, balance, duels = part:match("^(.-):(%-?%d+):(%d+)$")
    if list and #t.list < MAX_TAVERN_PLAYERS then
      local e = { names = {}, balance = tonumber(balance), duels = tonumber(duels), dup = list:find("?", 1, true) ~= nil or nil }
      for name in list:gmatch("[^+]+") do
        name = utf8txt((name:gsub("%?", "")), 40)
        if name ~= "" and #e.names < 12 then e.names[#e.names + 1] = name end
      end
      if #e.names > 0 then t.list[#t.list + 1] = e end
    end
  end
  local owner = {}
  for i, e in ipairs(t.list) do
    for _, n in ipairs(e.names) do
      if owner[n] and owner[n] ~= i then e.dup, t.list[owner[n]].dup = true, true end
      owner[n] = owner[n] or i
    end
  end
  for i, e in ipairs(t.list) do
    for _, n in ipairs(e.names) do if owner[n] == i then t.players[n] = { balance = e.balance, duels = e.duels, dup = e.dup, i = i } end end
  end
  return t
end
local function tavernIds(field)
  local out, n = {}, 0
  for id in plain(field):gmatch("[^,]+") do
    if n < MAX_TAVERN_IDS and #id <= 40 and not id:find("[^A-Za-z0-9_-]") then out[id], n = true, n + 1 end
  end
  return out
end
local MAX_REQUESTS = 40
local function request(f)
  local id, who = utf8txt(f[2], 40), utf8txt(f[3], 40)
  local itemId, qty = tonumber(f[4]), tonumber(f[5])
  local status = plain(f[6]):gsub("^%s+", ""):gsub("%s+$", "")
  if id == "" or who == "" or not (itemId and itemId >= 1) or not (qty and qty >= 1) or not REQUEST_STATUS[status] then return nil end
  return { id = id, who = who, itemId = math.floor(itemId), n = math.floor(qty), status = status, by = status == "prepared" and utf8txt(f[7], 40) or "" }
end
-- Plan des soins (1.8.0) : une ligne A lue à partir du champ du prénom (`first` : 4 dans le FRG, 3 dans une retouche)
-- prénom ; tanks « , » ; groupes « 1,3 » ; dissipations en lettres m c p d ; « d » = dissipations seulement ; consigne
local DISPEL_OF = { m = "magic", c = "curse", p = "poison", d = "disease" }
-- Tâche d'une fiche de boss, champs à partir de i : intitulé, persos (dans l'ordre), consigne, « o » si dans l'ordre (1.9.0).
-- Sert au bloc FRG (lignes T) et aux retouches de la strat (Strat.lua).
function F.TaskRow(f, i)
  -- Intitulé et consigne coupés en lettres (UTF-8), comme le site et la saisie en jeu
  return { label = cut(f[i], 40), names = names(f[i + 1], 10), text = cut(f[i + 2], 120), ordered = f[i + 3] == "o" }
end
function F.HealLine(f, first)
  local name = txt(f[first], 40)
  if name == "" then return nil end
  local groups, dispels = {}, {}
  for g in plain(f[first + 2]):gmatch("%d+") do local n = tonumber(g) if n >= 1 and n <= 8 and #groups < 8 then groups[#groups + 1] = n end end
  for c in plain(f[first + 3]):gmatch("[mcpd]") do dispels[DISPEL_OF[c]] = true end
  return { name = name, tanks = names(f[first + 1], 6), groups = groups, dispels = dispels, dispelOnly = plain(f[first + 4]) == "d",
    note = utf8txt(f[first + 5], 360) }
end
function F.ParseFRG(text)
  local groups, cur, count, n, lines = {}, nil, nil, 0, nil
  local function close()
    if not cur then return true end
    if count ~= n then return false end
    -- Accusé de la Taverne (TC) : seulement avec ses soldes (TB)
    local ack = cur.tavernAck
    if cur.tavern and ack then cur.tavern.counted, cur.tavern.refused, cur.tavern.since = ack.counted, ack.refused, ack.since end
    cur.tavernAck = nil
    if cur.sig then cur.text = table.concat(lines, "\n") end
    groups[#groups + 1] = cur
    return true
  end
  for line in plain(text):gmatch("[^\r\n]+") do
    line = line:gsub("^%s+", ""):gsub("%s+$", "")
    local f = split(line)
    if lines and count == nil and line ~= "" then lines[#lines + 1] = line end
    if f[1] == "FRG" then
      if not close() then return nil, L["Texte incomplet : recopie tout, jusqu'à la dernière ligne END."] end
      if tonumber(f[2]) ~= 1 then return nil, L("Version non gérée (%s) : mets l'addon à jour.", tostring(f[2])) end
      cur, count, n, lines = { id = txt(f[3], 40), at = tonumber(f[4]) or 0, name = txt(f[5], 60), raids = {}, patterns = {}, bis = {},
        reserves = {}, officers = {}, consumables = {}, bosses = {}, council = {}, roster = {}, counts = nil, outings = {}, signups = {},
        requests = {}, bankers = {}, bisLists = {}, sources = {}, sharers = {}, heals = {} }, nil, 0, { line }
    elseif cur and f[1] == "M" and count == nil then
      cur.members = names(f[2], 1000)
    elseif cur and f[1] == "Z" and count == nil then
      cur.sig = { key = txt(f[2], 16) }
    elseif cur and f[1] == "R" then
      n = n + 1
      cur.raids[#cur.raids + 1] = { id = txt(f[2], 40), time = tonumber(f[3]) or 0, name = txt(f[4], 60), status = (f[5] or "") ~= "" and txt(f[5], 12) or nil,
        char = (f[6] or "") ~= "" and txt(f[6], 40) or nil, loot = (f[7] or "") ~= "" and txt(f[7], 12) or nil }
    elseif cur and f[1] == "S" then
      -- Réservations : Nom:bonus,Nom:bonus
      local id = tonumber(f[3])
      if id then
        local list = {}
        for name, bonus in plain(f[4]):gmatch("([^,:]+):(%d+)") do if #list < 40 then list[#list + 1] = { name = txt(name, 40), bonus = tonumber(bonus) or 0 } end end
        per(cur.reserves, txt(f[2], 40))[id] = list
      end
    elseif cur and f[1] == "O" then
      cur.officers = names(f[2])
    elseif cur and f[1] == "C" then
      local id, qty = tonumber(f[3]), tonumber(f[4])
      if id and qty then local l = per(cur.consumables, txt(f[2], 40)) if #l < 30 then l[#l + 1] = { itemId = id, n = qty, target = txt(f[5], 8), name = txt(f[6], 80) } end end
    elseif cur and f[1] == "F" then
      -- Notes de strat (1.9.0) : version de la fiche au bout (0 : ancien site) ; rappel dans les lignes D
      local idx = tonumber(f[3])
      if idx and idx <= 30 then per(cur.bosses, txt(f[2], 40))[idx] = { encounterId = tonumber(f[4]), npcIds = ids(f[5]), name = txt(f[6], 60), version = tonumber(f[7]) or 0, rows = {}, strat = {} } end
    elseif cur and f[1] == "T" then
      local sheet = cur.bosses[txt(f[2], 40)] and cur.bosses[txt(f[2], 40)][tonumber(f[3]) or 0]
      if sheet and #sheet.rows < 12 then sheet.rows[#sheet.rows + 1] = F.TaskRow(f, 4) end
    elseif cur and f[1] == "D" then
      local sheet = cur.bosses[txt(f[2], 40)] and cur.bosses[txt(f[2], 40)][tonumber(f[3]) or 0]
      if sheet and #sheet.strat < 3 then sheet.strat[#sheet.strat + 1] = cut(f[4], 100) end
    elseif cur and f[1] == "G" then
      -- Plan des soins (1.8.0) : en-tête d'un plan, 0 = plan de base ; 31 plans au plus par raid
      local raid, idx = txt(f[2], 40), tonumber(f[3])
      local h = per(cur.heals, raid)
      h.plans = h.plans or {}
      h.count = h.count or 0
      if idx and idx >= 0 and idx == math.floor(idx) and not h.plans[idx] and h.count < 31 then
        h.count = h.count + 1
        h.plans[idx] = { n = idx, boss = utf8txt(f[4], 60), encounterId = tonumber(f[5]), npcIds = ids(f[6]), version = tonumber(f[7]) or 0, lines = {} }
      end
    elseif cur and f[1] == "A" then
      local h = cur.heals[txt(f[2], 40)]
      local p = h and h.plans and h.plans[tonumber(f[3]) or -1]
      local l = p and #p.lines < 24 and F.HealLine(f, 4)
      if l then p.lines[#p.lines + 1] = l end
    elseif cur and f[1] == "L" then
      cur.council[txt(f[2], 40)] = names(f[3])
    elseif cur and f[1] == "I" then
      local r = per(cur.roster, txt(f[2], 40))
      local name = txt(f[3], 40)
      if name ~= "" then r[name] = { role = txt(f[4], 8), dps = txt(f[5], 8) } end
    elseif cur and f[1] == "N" then
      -- Objets reçus : les persos d'un même joueur (séparés par « + ») partagent le compte
      local c, entries = { short = txt(f[2], 20), label = txt(f[3], 60), byName = {} }, 0
      for part in plain(f[4]):gmatch("[^,]+") do
        local list, n = part:match("^(.-):(%-?%d+)$")
        if list and entries < 200 then
          entries = entries + 1
          local e = { names = {}, n = tonumber(n) or 0 }
          for name in list:gmatch("[^+]+") do
            name = txt(name, 40)
            if name ~= "" and #e.names < 12 then e.names[#e.names + 1] = name c.byName[name] = e end
          end
        end
      end
      cur.counts = c
    elseif cur and f[1] == "X" and count == nil then
      -- Sortie donjon (1.6.1), hors du compte de END ; 30 par groupe sur le site
      local o = #cur.outings < 40 and outing(f)
      if o then cur.outings[#cur.outings + 1] = o end
    elseif cur and f[1] == "Y" and count == nil then
      -- Inscrits d'un raid (1.6.3), hors du compte de END : une liste (même vide) = « liste connue »
      local raidId = txt(f[2], 40)
      if raidId ~= "" then cur.signups[raidId] = signupList(f[3]) end
    elseif cur and f[1] == "Q" and count == nil then
      -- Demande de retrait à la banque (1.6.4), hors du compte de END : 40 au plus, un identifiant une seule fois
      local r = #cur.requests < MAX_REQUESTS and request(f)
      if r then
        local again = false
        for _, x in ipairs(cur.requests) do if x.id == r.id then again = true break end end
        if not again then cur.requests[#cur.requests + 1] = r end
      end
    elseif cur and f[1] == "W" and count == nil then
      local name, l = bisList(f)
      local n0 = 0 for _ in pairs(cur.bisLists) do n0 = n0 + 1 end
      if name and n0 < MAX_BIS_LISTS then cur.bisLists[name] = l end
    elseif cur and f[1] == "V" and count == nil then
      local id, v = source(f)
      if id and (cur.nSources or 0) < MAX_SOURCES then cur.sources[id] = v cur.nSources = (cur.nSources or 0) + 1 end
    elseif cur and f[1] == "U" and count == nil then
      -- Suivi des consommables (1.7.9), hors du compte de END : sa présence dit « activé par la guilde »
      cur.tracking, cur.sharers = true, sharers(f[2])
    elseif cur and f[1] == "PV" and count == nil then
      -- Suivi JcJ (1.14.0), hors du compte de END : sa présence dit « ouvert par la guilde »
      cur.pvp = pvpPlayers(f[2])
    elseif cur and f[1] == "H" and count == nil then
      -- Banquiers (1.6.4), hors du compte de END : prénoms
      cur.bankers = people(f[2], 40)
    elseif cur and f[1] == "TB" and count == nil then
      -- Taverne (1.10.0), hors du compte de END : sa présence dit « Taverne allumée »
      cur.tavern = tavernBalances(f)
    elseif cur and f[1] == "TC" and count == nil then
      cur.tavernAck = { counted = tavernIds(f[2]), refused = tavernIds(f[3]), since = tonumber(f[4]) or 0 }
    elseif cur and f[1] == "P" then
      n = n + 1
      local id = tonumber(f[2])
      if id then cur.patterns[id] = { recipe = txt(f[3], 80), wanted = names(f[4]), known = names(f[5]) } end
    elseif cur and f[1] == "B" then
      n = n + 1
      local id = tonumber(f[2])
      if id then cur.bis[id] = names(f[3]) end
    elseif cur and f[1] == "END" then
      count = tonumber(f[2])
    end
  end
  if not cur then return nil, L["Ce ne sont pas les données du site : page Addon du site (ou onglet Raids du groupe), « Copier », puis colle ici."] end
  if not close() then return nil, L["Texte incomplet : recopie tout, jusqu'à la dernière ligne END."] end
  return groups
end

-- Bloc du Journal de raid (FRJ v1, 1.12.0) : placé par le site AVANT les blocs FRG dans le même texte (docs/addon-format.md).
--   FRJ;1;<groupe>;<généré le>;<nom>   puis P (plan d'un boss), Q (position d'un plan), K (place d'un boss sur la carte),
--   C (chances de butin), E (retouche d'un bloc de la tactique), M (persos du groupe), Z (signature), END;<P+Q+K+C+E>.
-- Une ligne inconnue est ignorée (des versions futures en ajouteront) et ne compte pas dans END ; un nombre illisible fait
-- sauter la ligne ; une Q sans son P est sautée. Ne lève jamais : texte illisible → nil, erreur.
-- Résultat : liste de blocs { id, at, name, plans[raid][n] = { boss, version, positions }, edits[boss][bloc] = { version, lines },
-- places[boss] = { sheet, x, y, frame }, chances[boss] = { kills, items[objet] = n }, members, sig, text (texte signé) }.
local FRJ_BLOCKS = { tank = 5, heal = 5, melee = 5, ranged = 5, spells = 8 } -- points au plus par bloc de tactique
local FRJ_ROLES = { t = true, m = true, r = true, h = true, a = true }
local function coord(v)
  local n = tonumber(v)
  if not n then return nil end
  return math.max(0, math.min(1000, n))
end
-- Une position d'un plan de salle lue dans les champs d'une ligne Q, à partir du marqueur (champ i) : marqueur 1 à 8, rôle,
-- x, y, nom (24 caractères, comme le site), prénoms (10 au plus). nil si un champ est illisible. Aussi lue pour les retouches du raid (Plans.lua).
function F.PlanPosition(f, i)
  local marker, x, y, role = tonumber(f[i]), coord(f[i + 2]), coord(f[i + 3]), plain(f[i + 1])
  if marker and marker >= 1 and marker <= 8 and x and y and FRJ_ROLES[role] then
    return { marker = marker, role = role, x = x, y = y, name = cut(f[i + 4], 24), names = names(f[i + 5], 10) }
  end
  return nil
end
local function parseFRJ(text)
  local blocks, cur, count, n, lines, seen = {}, nil, nil, 0, nil, false
  local function close() -- bloc ouvert fini : compte de END juste, sinon refusé
    if not cur then return true end
    if count ~= n then return false end
    if cur.sig then cur.text = table.concat(lines, "\n") end
    blocks[#blocks + 1] = cur
    cur = nil
    return true
  end
  for line in plain(text):gmatch("[^\r\n]+") do
    line = line:gsub("^%s+", ""):gsub("%s+$", "")
    local f = split(line)
    local head = f[1]
    if head == "FRJ" or head == "FRG" then
      if cur then return nil, "incomplet" end -- nolocale
      if head == "FRJ" then
        seen = true
        if tonumber(f[2]) == 1 then
          cur, count, n, lines = { id = txt(f[3], 40), at = tonumber(f[4]) or 0, name = cut(f[5], 60), plans = {}, edits = {}, places = {},
            chances = {}, members = {} }, nil, 0, { line }
        end
      end
    elseif cur then
      if count == nil then lines[#lines + 1] = line end
      if count ~= nil then
        -- après END : rien
      elseif head == "P" then
        n = n + 1
        local raid, num, version = txt(f[2], 40), tonumber(f[3]), tonumber(f[5])
        if raid ~= "" and num and version and cut(f[4], 80) ~= "" then
          per(cur.plans, raid)[num] = { boss = cut(f[4], 80), version = version, positions = {} }
        end
      elseif head == "Q" then
        n = n + 1
        local plan = cur.plans[txt(f[2], 40)]
        plan = plan and plan[tonumber(f[3]) or -1]
        local position = plan and #plan.positions < 8 and F.PlanPosition(f, 4)
        if position then plan.positions[#plan.positions + 1] = position end
      elseif head == "K" then
        n = n + 1
        local boss, sheet, x, y = cut(f[2], 80), tonumber(f[3]), coord(f[4]), coord(f[5])
        if boss ~= "" and sheet and x and y then
          local fx, fy, fw, fh = coord(f[6]), coord(f[7]), coord(f[8]), coord(f[9])
          cur.places[boss] = { sheet = sheet, x = x, y = y, frame = (fx and fy and fw and fh) and { x = fx, y = fy, w = fw, h = fh } or nil }
        end
      elseif head == "C" then
        n = n + 1
        local boss, kills = cut(f[2], 80), tonumber(f[3])
        if boss ~= "" and kills then
          local items = {}
          for id, qty in plain(f[4]):gmatch("(%d+):(%d+)") do items[tonumber(id)] = tonumber(qty) end
          cur.chances[boss] = { kills = kills, items = items }
        end
      elseif head == "E" then
        n = n + 1
        local boss, block, version = cut(f[2], 80), plain(f[3]), tonumber(f[4])
        if boss ~= "" and FRJ_BLOCKS[block] and version then
          local points = {}
          for point in plain(f[5]):gmatch("[^|]+") do
            point = cut(point, 160):gsub("^%s+", ""):gsub("%s+$", "")
            if point ~= "" and #points < FRJ_BLOCKS[block] then points[#points + 1] = point end
          end
          per(cur.edits, boss)[block] = { version = version, lines = points }
        end
      elseif head == "M" then
        cur.members = names(f[2], 1000)
      elseif head == "Z" then
        cur.sig = { key = txt(f[2], 16) }
      elseif head == "END" then
        count = tonumber(f[2]) or -1
        if not close() then return nil, "faux" end -- nolocale
      end
    end
  end
  if cur then return nil, "incomplet" end -- nolocale
  if not seen then return nil, "absent" end -- nolocale
  return blocks
end
function F.ParseFRJ(text)
  local ok, blocks, err = pcall(parseFRJ, text)
  if not ok then return nil, "illisible" end -- nolocale
  return blocks, err
end

-- Jets de dés : motif tiré du texte du jeu (RANDOM_ROLL_RESULT, « %s obtient un %d (%d-%d). » en français),
-- pour lire les jets quelle que soit la langue du client. Renvoie une fonction : message → nom, jet, min, max.
function F.RollParser(fmt)
  fmt = fmt or "%s rolls %d (%d-%d)"
  local parts, order, k, i = {}, {}, 0, 1
  while i <= #fmt do
    local pos, t = fmt:match("^%%(%d)%$([sd])", i)
    if pos then
      order[#order + 1] = tonumber(pos) parts[#parts + 1] = t == "s" and "(.+)" or "(%d+)" i = i + 4
    else
      t = fmt:match("^%%([sd])", i)
      if t then
        k = k + 1 order[#order + 1] = k parts[#parts + 1] = t == "s" and "(.+)" or "(%d+)" i = i + 2
      else
        local c = fmt:sub(i, i)
        parts[#parts + 1] = c:find("^[%(%)%.%[%]%*%+%-%?%^%$%%]$") and ("%" .. c) or c
        i = i + 1
      end
    end
  end
  local pattern = "^" .. table.concat(parts) .. "$"
  return function(msg)
    local caps = { plain(msg):match(pattern) }
    if #caps < 4 then return nil end
    local v = {}
    for j, p in ipairs(order) do v[p] = caps[j] end
    -- Prénom seul : sans royaume ni nom de famille de Forever (« John Poutre obtient un 54 » → John)
    return (tostring(v[1]):match("^[^%-%s]+")), tonumber(v[2]), tonumber(v[3]), tonumber(v[4])
  end
end

-- Un consommable concerne-t-il ce joueur (rôle et type de DPS de son inscription) ? Sans inscription : seulement « all ».
function F.Concerns(target, who)
  if target == "all" or target == "" then return true end
  if not who then return false end
  if target == "tank" then return who.role == "Tank" end
  if target == "heal" then return who.role == "Heal" end
  return who.role == "DPS" and who.dps == target
end

-- Format court (FRC v2) : équipement sur une ligne, patrons regroupés par métier, seulement les talents pris.
-- lines : lignes « longues » (G;emplacement;objet, R;métier;clé, T;nœud;rang;max;x;y;sort;sous-arbre;arbre, …).
function F.Compact(lines)
  local out, gear, recipes, profs, trees, treeOrder = {}, {}, {}, {}, {}, {}
  for _, l in ipairs(lines) do
    local kind = l[1]
    if kind == "G" then gear[#gear + 1] = F.clean(l[2]) .. ":" .. F.clean(l[3])
    elseif kind == "R" then
      local prof = F.clean(l[2])
      if not recipes[prof] then recipes[prof] = {} profs[#profs + 1] = prof end
      local list = recipes[prof]
      list[#list + 1] = F.clean(l[3])
    elseif kind == "T" then
      if (tonumber(l[3]) or 0) > 0 then
        local tree = tostring(l[9] or 0)
        if not trees[tree] then trees[tree] = {} treeOrder[#treeOrder + 1] = tree end
        local list = trees[tree]
        list[#list + 1] = l[2] .. ":" .. l[3]
      end
    else out[#out + 1] = l end
  end
  local compact = {}
  if #gear > 0 then compact[#compact + 1] = { "G", table.concat(gear, ",") } end
  for _, l in ipairs(out) do compact[#compact + 1] = l end
  table.sort(profs)
  for _, p in ipairs(profs) do table.sort(recipes[p]) compact[#compact + 1] = { "R", p, table.concat(recipes[p], ",") } end
  for _, t in ipairs(treeOrder) do compact[#compact + 1] = { "T", t, table.concat(trees[t], ",") } end
  return compact
end

-- Relève de la guilde (FRL v1, 1.6.0 ; envoyée au site depuis 1.6.2) : liste de guilde, journal, banque, niveau et XP
-- des persos du compte, du jeu vers le site (docs/addon-format.md). d = { name, faction, realm, addon, roster, events,
-- bank, chars } (Guild.lua, G.Data) ; chaque partie est facultative (absente : pas de lignes). Chaque champ passe par
-- F.clean (sans « ; », « | » ni retour à la ligne) ; END compte toutes les lignes entre l'en-tête et END. Lignes P et U
-- (1.6.2) : GUID du perso en dernier champ (vide s'il n'est pas encore connu).
-- stable : forme sans ce qui bouge tout seul (heures de relève, qui a relevé, version de l'addon, en ligne, « il y a »
-- des journaux ; dernière connexion au jour près, XP au dixième de niveau près) : son empreinte (F.Hash) décide d'un
-- nouvel envoi (Guild.lua, G.Pending).
local function dayOf(at, hours) return math.floor(((at or 0) - hours * 3600) / 86400) end
function F.BuildFRL(d, stable)
  local c = F.clean
  local function moving(v) if stable then return "" end return v end
  local function join(f)
    local parts = {}
    for i = 1, f.n do parts[i] = c(f[i]) end
    return table.concat(parts, ";")
  end
  local lines = {}
  local function add(...) lines[#lines + 1] = { n = select("#", ...), ... } end
  local r = d.roster
  local head = { n = 11, "FRL", 1, d.name, d.faction, moving(r and r.at or 0), moving(r and r.by), r and r.officer and 1 or 0, moving(r and r.rank),
    r and r.total or 0, d.realm, moving(d.addon) }
  for _, m in ipairs(r and r.members or {}) do
    -- Dernière connexion : heures écoulées au moment de la relève (vide si le jeu ne l'a pas dite)
    local last = m.hours and (stable and dayOf(r.at, m.hours) or m.hours) or ""
    add("M", m.name, m.class, m.level, m.rank, m.rankIndex, moving(m.online and 1 or 0), last, m.note, r.officer and m.onote or "", m.guid)
  end
  local ev = d.events
  if ev then
    add("J", moving(ev.at or 0), moving(ev.by))
    for _, e in ipairs(ev.list or {}) do add("E", e.type, e.p1, e.p2, e.rank, moving(e.hours)) end
  end
  local b = d.bank
  if b then
    add("B", moving(b.at or 0), moving(b.by), b.money, b.ntabs or 0)
    for tab = 1, b.ntabs or 0 do
      local t = b.tabs and b.tabs[tab]
      if t then add("T", tab, t.name, t.visible and 1 or 0, t.read and 1 or 0) end
    end
    for _, it in ipairs(b.items or {}) do add("I", it.tab, it.slot, it.id, it.n) end
    for _, x in ipairs(b.log or {}) do add("X", x.tab, x.type, x.who, x.id, x.n, x.tab1, x.tab2, moving(x.hours)) end
    for _, x in ipairs(b.moneyLog or {}) do add("O", x.type, x.who, x.amount, moving(x.hours)) end
  end
  for _, ch in ipairs(d.chars or {}) do
    local x = ch.xp
    if x and stable then
      add("P", ch.name, x.level, (x.max or 0) > 0 and math.floor((x.xp or 0) * 10 / x.max) or "", "", "", ch.guid)
    elseif x then
      add("P", ch.name, x.level, x.xp, x.max, x.at or 0, ch.guid)
    end
    local levels = {}
    for lvl in pairs(ch.levels or {}) do levels[#levels + 1] = lvl end
    table.sort(levels)
    for _, lvl in ipairs(levels) do add("U", ch.name, lvl, ch.levels[lvl], ch.guid) end
  end
  local out = { join(head) }
  for _, f in ipairs(lines) do out[#out + 1] = join(f) end
  out[#out + 1] = "END;" .. #lines
  if stable then return table.concat(out, "\n") end
  return F.Seal(out)
end

-- Empreinte d'un texte (djb2 et longueur) : savoir si un perso ou un relevé a changé depuis son dernier envoi
function F.Hash(str)
  local h = 5381
  for i = 1, #str do h = (h * 33 + str:byte(i)) % 4294967296 end
  return string.format("%08x", h) .. "-" .. #str
end

-- lines : liste de tables de champs ; la ligne END donne le nombre de lignes utiles (détecte un copier-coller tronqué).
-- En fin d'en-tête (1.6.2, un site plus ancien les ignore) : GUID du perso (UnitGUID) et nom complet (« Prénom Nom »),
-- vides s'ils ne sont pas connus.
function F.BuildFRC(header, lines)
  local out = { table.concat({ "FRC", "2", F.clean(header.name), F.clean(header.realm), header.class or "", header.race or "",
    tostring(header.level or 0), header.faction or "", tostring(header.time or 0), F.clean(header.addon or ""),
    F.clean(header.guid), F.clean(header.fullName) }, ";") }
  for _, fields in ipairs(lines) do
    local parts = {}
    for i, v in ipairs(fields) do parts[i] = F.clean(v) end
    out[#out + 1] = table.concat(parts, ";")
  end
  out[#out + 1] = "END;" .. #lines
  return F.Seal(out)
end

--------------------------------------------------------------------------------------------------------------------
-- Sceau des blocs envoyés au site (1.6.5, packages/game-data/src/seal.ts) : HMAC-SHA256 (ns.Crypto.sha256) du bloc, de
-- l'en-tête à « END;<lignes> », lignes sans blancs de début et de fin, sans lignes vides, jointes par « \n » ; ses 16
-- premiers caractères hexadécimaux s'ajoutent à la ligne END. Le site refuse un bloc sans sceau (addon trop ancien) ou
-- dont le sceau ne correspond plus (texte retouché à la main). La clé n'est pas un secret : elle est ici, chez chaque
-- joueur ; le sceau arrête une retouche du texte, pas une lecture de ce code.
--------------------------------------------------------------------------------------------------------------------
local SEAL_KEY = "fFHqJKgJJdSOroSdClByPgU72Id7t0mP"
local pads -- { ipad, opad } de la clé, au premier usage

-- Ou exclusif de deux octets (sans la bibliothèque bit, absente des tests)
local function xor8(a, b)
  local r, p = 0, 1
  for _ = 1, 8 do
    local x, y = a % 2, b % 2
    if x ~= y then r = r + p end
    a, b, p = (a - x) / 2, (b - y) / 2, p * 2
  end
  return r
end

function F.Hmac(msg)
  local sha = ns.Crypto.sha256
  if not pads then
    local key = SEAL_KEY
    if #key > 64 then key = sha(key) end
    local i, o = {}, {}
    for n = 1, 64 do
      local k = key:byte(n) or 0
      i[n], o[n] = string.char(xor8(k, 0x36)), string.char(xor8(k, 0x5c))
    end
    pads = { table.concat(i), table.concat(o) }
  end
  return ns.Crypto.hex(sha(pads[2] .. sha(pads[1] .. msg)))
end

-- out : lignes du bloc, de l'en-tête à « END;<lignes> » (une ligne peut en contenir plusieurs) ; rend le texte scellé
function F.Seal(out)
  local text = table.concat(out, "\n")
  local kept = {}
  for line in (text .. "\n"):gmatch("([^\n]*)\n") do
    local t = line:match("^%s*(.-)%s*$")
    if t ~= "" then kept[#kept + 1] = t end
  end
  return text .. ";" .. F.Hmac(table.concat(kept, "\n")):sub(1, 16)
end

-- Bloc déjà scellé (texte gardé d'un envoi précédent : celui d'un addon plus ancien est refait)
function F.IsSealed(text)
  return type(text) == "string" and text:match("\nEND;%d+;%x+%s*$") ~= nil
end
return F
