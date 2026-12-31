-- Suivi JcJ (1.13.0) : relevé et calculs, aucun cadre (la page est dans PvpUI.lua). Coupé d'office : tant que le joueur n'a pas
-- allumé l'onglet (ForeverRosterDB.pvp.on), rien n'est relevé ni écrit dans le chat.
-- Rang : dans Forever, c'est le renom d'une faction majeure (2800) ; le jeu donne le rang, ses points, le total de chaque rang,
-- le rang le plus haut de la semaine et les récompenses, dans la langue du client (Blizzard_UIPanels_Game/Camelot/PVPRankFrame.lua).
-- Scores d'une partie : cachés aux addons tant qu'elle dure (valeurs secrètes) ; lus après PVP_MATCH_COMPLETE.
-- Points et honneur d'une partie : total après la sortie moins total à l'entrée.
-- Spec : docs/superpowers/specs/2026-12-31-suivi-jcj-design.md
local _, ns = ...
local L = ns.L
local P = {}
ns.Pvp = P

local FACTION = 2800                 -- points de rang (PVP_RANK_POINTS_FACTION_ID chez Blizzard)
local HONOR_IDS = { 1901, 1792 }     -- honneur (Constants.CurrencyConsts) ; celui que prend le marchand l'emporte
local MAX_GAMES = 1000               -- parties détaillées gardées par perso ; au-delà, les totaux restent
local RECENT, ENOUGH = 20, 5         -- parties prises pour l'estimation ; en dessous de 5 : chiffres des guides
local WIN_POINTS, LOSS_POINTS = 100, 25
local SETTLE = 5                     -- secondes laissées au jeu pour donner points et honneur après la sortie
local RESUME = 3 * 3600              -- une partie reprise après une reconnexion : 3 h au plus
P.MAX_RANK = 14

-- Valeur lisible du jeu, sinon nil (fonction absente, en erreur, valeur secrète ou d'un autre type)
local function num(v)
  if ns.secret(v) or type(v) ~= "number" then return nil end
  return v
end
local function call(fn, ...)
  if type(fn) ~= "function" then return nil end
  local out = { pcall(fn, ...) }
  if not out[1] then return nil end
  return unpack(out, 2, 12)
end
local function api(space, name) local t = _G[space] return type(t) == "table" and t[name] or nil end
local function readable(t) return not ns.secret(t) and type(t) == "table" end

--------------------------------------------------------------------------------------------------------------------
-- Sauvegarde : ForeverRosterDB.pvp = { on, chat, season, steps, maps, prices, rewards, honorId, chars = { [perso] = … } }
--------------------------------------------------------------------------------------------------------------------
local function store()
  local db = ForeverRosterDB
  if type(db.pvp) ~= "table" then db.pvp = {} end
  local s = db.pvp
  for _, k in ipairs({ "steps", "maps", "prices", "rewards", "chars" }) do if type(s[k]) ~= "table" then s[k] = {} end end
  return s
end
P.Store = store
function P.Enabled() return type(ForeverRosterDB) == "table" and type(ForeverRosterDB.pvp) == "table" and ForeverRosterDB.pvp.on == true end

function P.Char(key)
  local s = store()
  local mine = ns.charKey()
  key = key or mine
  local c = s.chars[key]
  if not c and key ~= mine then return nil end
  if not c then c = {} s.chars[key] = c end
  for _, k in ipairs({ "games", "tot", "ups", "have", "goals", "marks" }) do if type(c[k]) ~= "table" then c[k] = {} end end
  return c
end
-- Persos à montrer : celui qui joue d'abord, puis les autres par nom
function P.Chars()
  local mine, out = ns.charKey(), {}
  for key, c in pairs(store().chars) do if key ~= mine and (c.rank or (c.games and #c.games > 0)) then out[#out + 1] = key end end
  table.sort(out)
  table.insert(out, 1, mine)
  return out
end
function P.Name(key)
  local c = store().chars[key]
  return (c and c.name) or (key:match("^[^%-%s]+")) or key
end

local function season()
  local s = store()
  local n = num(call(GetCurrentArenaSeason))
  if n and n > 0 then s.season = n end -- 0 juste après la connexion : la dernière connue reste
  return s.season or 0
end
P.Season = season

local function changed() if ns.UI and ns.UI.RefreshJcj then ns.UI.RefreshJcj() end end

--------------------------------------------------------------------------------------------------------------------
-- Rang, honneur, récompenses
--------------------------------------------------------------------------------------------------------------------
-- Total de points de chaque rang (gardé : sert aussi aux autres persos)
function P.Steps() return store().steps end
local function readSteps(max)
  local s = store().steps
  for r = 1, max do
    local v = num(call(api("C_MajorFactions", "GetTotalReputationForRenownLevel"), FACTION, r))
    if v and v > 0 then s[r] = v end
  end
end

local function totals(c, sea)
  local t = c.tot[sea]
  if not t then t = { w = 0, l = 0, d = 0, q = 0, bg = {} } c.tot[sea] = t end
  return t
end

-- Relève le rang ; un rang gagné depuis le dernier relevé est daté, avec le nombre de parties de la saison
local function readRank()
  local info = call(api("C_MajorFactions", "GetMajorFactionProgressionInfo"), FACTION)
  if not readable(info) then return nil end
  local level, earned = num(info.renownLevel), num(info.renownReputationEarned)
  if not level or not earned then return nil end
  local max = num(info.maxLevel) or 0
  if max <= 0 then max = P.MAX_RANK end
  readSteps(math.min(max, 40))
  local c, sea = P.Char(), season()
  local base = level == 0 and 0 or store().steps[level]
  if not base then return nil end -- total du rang illisible : ce relevé ne vaut rien
  local old = c.rank
  if old and old.base and old.season == sea and level > old.level then
    c.ups[sea] = c.ups[sea] or {}
    local t = totals(c, sea)
    local games = t.w + t.l + t.d + ((c.live and not c.live.done) and 1 or 0)
    for r = old.level + 1, level do c.ups[sea][r] = { t = ns.Now(), g = games } end
  end
  c.rank = { level = level, total = base + earned, cap = num(info.currentWeekProgressiveMaxLevel) or 0, max = max, season = sea, base = true }
  return c.rank
end

local function currency(id)
  local info = call(api("C_CurrencyInfo", "GetCurrencyInfo"), id)
  if not readable(info) then return nil end
  return num(info.quantity)
end
local function readHonor()
  local s = store()
  local best
  if s.honorId then best = currency(s.honorId)
  else for _, id in ipairs(HONOR_IDS) do local q = currency(id) if q and (not best or q > best) then best = q end end end
  if best then P.Char().honor = best end
  return best
end

-- Rang de cette saison d'un perso, sinon nil (jamais relevé, ou d'une saison passée)
function P.Rank(key)
  local c = P.Char(key)
  local r = c and c.rank
  if r and r.season == (store().season or 0) then return r end
end
function P.Up(key, rank)
  local c = P.Char(key)
  local ups = c and c.ups[store().season or 0]
  return ups and ups[rank]
end

-- Titre d'un rang, dans la langue du jeu (« Garde de pierre »), sinon nil
function P.Title(rank, faction)
  if not rank or rank < 1 then return ns.str(_G.PVP_RANK_0_NAME) end
  local first = type(Enum) == "table" and type(Enum.PvPRanks) == "table" and num(Enum.PvPRanks.Rank_1) or 5
  local key = "PVP_RANK_" .. (first + rank - 1) .. "_" .. (faction == "Alliance" and 1 or 0)
  local text = ns.str(call(GetText, key, num(call(UnitSex, "player"))))
  if not text or text == "" or text == key then text = ns.str(_G[key]) end
  return text
end

local function faction() return ns.str((call(UnitFactionGroup, "player"))) or "Horde" end
P.Faction = faction

-- Récompenses d'un rang : { n = nom, d = description, i = objet, m = monture, icon, got } ; relues dans le jeu pour la faction du
-- perso connecté, gardées pour les autres
function P.Rewards(rank, side)
  local mine = faction()
  side = side or mine
  local cache = store().rewards
  cache[side] = cache[side] or {}
  if side == mine then
    local list = call(api("C_MajorFactions", "GetRenownRewardsForLevel"), FACTION, rank)
    if readable(list) and #list > 0 then
      local out = {}
      for _, r in ipairs(list) do
        local item, desc = num(r.itemID), ns.str(r.description)
        local name = ns.str(r.name)
        if not name or name == "" then name = item and ns.str((ns.ItemInfo(item))) end
        if item and not name then ns.RequestItem(item) end
        if (name and name ~= "") or (desc and desc ~= "") or item then
          out[#out + 1] = { n = name, d = desc, i = item, m = num(r.mountID), icon = num(r.icon), got = not ns.secret(r.isCollected) and r.isCollected == true or nil }
        end
      end
      cache[side][rank] = out
    end
  end
  return cache[side][rank] or {}
end

local function consumable(item)
  local class = select(6, call(ns.ItemInfoInstant, item))
  return num(class) == 0
end
-- Déjà obtenue ? true, false, ou nil quand la question n'a pas de sens (potions, titre…). Vu une fois, coché pour de bon
function P.Owned(key, rw)
  local mine = ns.charKey()
  key = key or mine
  local c = P.Char(key)
  if not c or not rw then return nil end
  local id = rw.i or (rw.m and "m" .. rw.m)
  if not id or (rw.i and consumable(rw.i)) then return nil end
  if key == mine and not c.have[id] then
    if rw.got or (rw.i and (num(ns.ItemCount(rw.i, true)) or 0) > 0) then c.have[id] = true
    elseif rw.m then
      local got = select(11, call(api("C_MountJournal", "GetMountInfoByID"), rw.m))
      if not ns.secret(got) and got == true then c.have[id] = true end
    end
  end
  return c.have[id] == true
end

--------------------------------------------------------------------------------------------------------------------
-- Marchand et honneur à économiser : prix lus à l'ouverture de sa fenêtre, jamais devinés
--------------------------------------------------------------------------------------------------------------------
function P.Prices() return store().prices end
local function isHonor(id) for _, h in ipairs(HONOR_IDS) do if h == id then return true end end return false end
local function readMerchant()
  local s, found = store(), false
  for i = 1, num(call(GetMerchantNumItems)) or 0 do
    local link = ns.str(call(GetMerchantItemLink, i))
    local item = num(call(GetMerchantItemID, i)) or (link and tonumber(link:match("item:(%d+)")))
    local entry
    for k = 1, item and num(call(GetMerchantItemCostInfo, i)) or 0 do
      local _, amount, cost = call(GetMerchantItemCostItem, i, k)
      amount, cost = num(amount), ns.str(cost)
      if amount and amount > 0 and cost then
        entry = entry or { h = 0 }
        local money, mark = tonumber(cost:match("currency:(%d+)")), tonumber(cost:match("item:(%d+)"))
        if money and isHonor(money) then entry.h = entry.h + amount s.honorId = money
        elseif mark then entry.m = entry.m or {} entry.m[mark] = (entry.m[mark] or 0) + amount end
      end
    end
    if entry and entry.h > 0 then
      entry.n = (link and link:match("%[(.-)%]")) or ns.str((ns.ItemInfo(item)))
      s.prices[item] = entry
      found = true
    end
  end
  return found
end

local function readMarks()
  local c = P.Char()
  for _, price in pairs(store().prices) do
    for mark in pairs(price.m or {}) do c.marks[mark] = num(ns.ItemCount(mark, true)) or c.marks[mark] or 0 end
  end
end

function P.IsGoal(item) return P.Char().goals[item] == true end
function P.ToggleGoal(item)
  local c = P.Char()
  if c.goals[item] then c.goals[item] = nil elseif P.Prices()[item] then c.goals[item] = true end
  changed()
end
-- Ce qu'un perso économise : { honor = total, have, items = { objet… }, marks = { { id, need, have } … } }, ou nil sans objectif
function P.Goals(key)
  local c = P.Char(key)
  if not c then return nil end
  local out, need = { honor = 0, have = c.honor or 0, items = {}, marks = {} }, {}
  for item in pairs(c.goals) do
    local price = P.Prices()[item]
    if price then
      out.items[#out.items + 1] = item
      out.honor = out.honor + price.h
      for mark, n in pairs(price.m or {}) do need[mark] = (need[mark] or 0) + n end
    end
  end
  if #out.items == 0 then return nil end
  table.sort(out.items)
  for mark, n in pairs(need) do out.marks[#out.marks + 1] = { id = mark, need = n, have = c.marks[mark] or 0 } end
  table.sort(out.marks, function(a, b) return a.id < b.id end)
  return out
end

-- Objets achetés : récompenses des rangs passés et objets visés (un objet visé et obtenu quitte la liste)
local function readOwned()
  if call(InCombatLockdown) == true then return end -- les sacs changent beaucoup en combat : au prochain changement
  local c, rank = P.Char(), P.Rank()
  for r = 1, rank and rank.level or 0 do for _, rw in ipairs(P.Rewards(r)) do P.Owned(nil, rw) end end
  for item in pairs(c.goals) do
    if P.Owned(nil, { i = item }) then c.goals[item] = nil end
  end
end

--------------------------------------------------------------------------------------------------------------------
-- Parties
--------------------------------------------------------------------------------------------------------------------
local queued, popped, party = {}, nil, {} -- début d'attente par file ; dernière attente { s, at } ; groupe avant l'entrée

local function inBattleground()
  local _, kind = call(IsInInstance)
  return ns.str(kind) == "pvp"
end

local function readQueue()
  local now = ns.Now()
  for i = 1, num(call(GetMaxBattlefieldID)) or 3 do
    local status = ns.str((call(GetBattlefieldStatus, i)))
    if status == "queued" then
      local waited = num(call(GetBattlefieldTimeWaited, i)) -- en millisecondes ; garde l'attente d'avant un /reload
      queued[i] = math.min(queued[i] or now, waited and now - math.floor(waited / 1000) or now)
    elseif status == "confirm" and queued[i] then
      popped = { s = now - queued[i], at = now }
      queued[i] = nil
    elseif status == "none" then queued[i] = nil end
  end
end

-- Mon groupe d'avant l'entrée : une fois dedans, le groupe est celui du champ de bataille (catégorie 2)
local function readParty()
  if inBattleground() or call(IsInGroup, 2) == true then return end
  party = {}
  if call(IsInGroup) ~= true then return end
  local raid = call(IsInRaid) == true
  for i = 1, raid and 40 or 4 do
    local unit = (raid and "raid" or "party") .. i
    local name = ns.str((call(UnitName, unit)))
    if name and name ~= "" and not (raid and call(UnitIsUnit, unit, "player") == true) and #party < 14 then party[#party + 1] = name end
  end
  table.sort(party)
end

local function capped(rank) return rank ~= nil and rank.cap > 0 and rank.level >= rank.cap and rank.level < rank.max end

local function matchState() return num(call(api("C_PvP", "GetActiveMatchState"))) end
local COMPLETE = 5 -- Enum.PvPMatchState.Complete

-- Une partie entre dans l'historique et dans les totaux de sa saison
local function record(c, live, result, duration)
  local sea = season()
  local t = totals(c, sea)
  t[result] = t[result] + 1
  if live.m and result ~= "q" then
    local b = t.bg[live.m] or { w = 0, l = 0, d = 0 }
    t.bg[live.m] = b
    b[result] = b[result] + 1
  end
  c.games[#c.games + 1] = { t = ns.Now(), s = sea, m = live.m, r = result, dur = duration, wait = live.wait, with = live.with }
  while #c.games > MAX_GAMES do table.remove(c.games, 1) end
  live.done = true
end

-- Scores de la partie finie : cachés tant qu'elle dure, parfois encore un instant après
local function readScores()
  local c = P.Char()
  local g = c.live and c.live.done and c.games[#c.games]
  if not g or g.r == "q" or g.kb then return end
  local info = call(api("C_PvP", "GetScoreInfoByPlayerGuid"), call(UnitGUID, "player"))
  if not readable(info) then return end
  g.kb, g.dt, g.hk = num(info.killingBlows), num(info.deaths), num(info.honorableKills)
  g.dmg, g.heal, g.score = num(info.damageDone), num(info.healingDone), num(info.honorGained)
end

local function complete(winner, duration)
  local c = P.Char()
  local live = c.live
  if not live or live.done then return end
  winner = num(winner) or num(call(api("C_PvP", "GetActiveMatchWinner")))
  local mine = num(call(GetBattlefieldArenaFaction))
  -- 0 : Horde, 1 : Alliance, 255 : match nul. Résultat illisible : comptée à part, comme une partie quittée
  local result = "q"
  if winner and mine then result = winner == mine and "w" or (winner == 0 or winner == 1) and "l" or "d" end
  record(c, live, result, num(duration) or num(call(api("C_PvP", "GetActiveMatchDuration"))))
  call(RequestBattlefieldScoreData)
  readScores()
  C_Timer.After(1, function() if P.Enabled() then readScores() end end)
  changed()
end

local function games(n) return n == 1 and L["1 partie"] or L("%d parties", n) end
P.GamesText = games

local function thousands(n)
  n = math.floor(tonumber(n) or 0)
  local s = tostring(math.abs(n)):reverse():gsub("(%d%d%d)", "%1" .. (ns.Lang() == "fr" and " " or ",")):reverse()
  return (n < 0 and "-" or "") .. s:gsub("^[ ,]", "")
end
P.Number = thousands

local function announce(c, g)
  if store().chat == false or g.r == "q" then return end
  local parts = { g.r == "w" and L["victoire"] or g.r == "l" and L["défaite"] or L["match nul"], store().maps[g.m] }
  if g.p then parts[#parts + 1] = L("+%s points de rang", thousands(g.p)) end
  if g.h then parts[#parts + 1] = L("+%s honneur", thousands(g.h)) end
  local line, rank = table.concat(parts, ", ") .. ".", c.rank
  if rank and rank.level < rank.max then
    local e = P.Estimate(nil, rank.level + 1)
    if e and e.capped then line = line .. " " .. L["Plafond de la semaine atteint."]
    elseif e then line = line .. " " .. L("Encore %s environ avant le rang %d.", games(e.games), rank.level + 1) end
  end
  ns.print(line)
end

-- Ce que la partie finie a rapporté : lu quelques secondes après la sortie, ou à l'entrée de la suivante
local function gains(c)
  local live = c.live
  c.live = nil
  local g, before = c.games[#c.games], live.before or {}
  local rank, honor = readRank(), readHonor()
  if not g then return end
  if rank and before.p and rank.season == g.s and rank.total >= before.p then g.p = rank.total - before.p end
  if honor and before.h and honor >= before.h then g.h = honor - before.h else g.h = g.score end
  g.score = nil
  if live.cap or capped(rank) then g.cap = true end -- points coupés par le plafond : hors de l'estimation
  readMarks()
  announce(c, g)
  changed()
end
local function settle()
  local c = P.Char()
  if c.live and c.live.done and not inBattleground() then gains(c) end
end

local function leave()
  local c = P.Char()
  if not c.live then return end
  if not c.live.done then record(c, c.live, "q") end
  C_Timer.After(SETTLE, function() if P.Enabled() then settle() end end)
end

local function enter(resumed)
  local c, now = P.Char(), ns.Now()
  local name, _, _, _, _, _, _, map = call(GetInstanceInfo)
  name, map = ns.str(name), num(map)
  if map and name and name ~= "" then store().maps[map] = name end
  local live = c.live
  if live and not (resumed and live.m == map and now - (live.at or 0) < RESUME) then
    if not live.done then record(c, live, "q") end
    gains(c)
    live = nil
  end
  if not live then
    if matchState() == COMPLETE then return end -- arrivé après la fin : ce n'est pas ma partie
    local rank, honor = readRank() or P.Rank(), readHonor()
    live = { m = map, at = now, before = { p = rank and rank.total, h = honor }, cap = capped(rank) or nil }
    if #party > 0 then live.with = party end
    if popped and now - popped.at < 300 then live.wait = popped.s end
    popped = nil
    c.live = live
  elseif matchState() == COMPLETE then complete() end -- finie pendant le rechargement
end

--------------------------------------------------------------------------------------------------------------------
-- Lecture pour la page ; key : un perso, nil : tous
--------------------------------------------------------------------------------------------------------------------
local function keysOf(key)
  if key then return { key } end
  return P.Chars()
end
function P.Record(key)
  local out, sea = { w = 0, l = 0, d = 0, q = 0, bg = {} }, store().season or 0
  for _, k in ipairs(keysOf(key)) do
    local c = P.Char(k)
    local t = c and c.tot[sea]
    if t then
      for _, r in ipairs({ "w", "l", "d", "q" }) do out[r] = out[r] + t[r] end
      for map, b in pairs(t.bg) do
        local o = out.bg[map] or { w = 0, l = 0, d = 0 }
        out.bg[map] = o
        o.w, o.l, o.d = o.w + b.w, o.l + b.l, o.d + b.d
      end
    end
  end
  return out
end
-- Parties de la saison, la plus récente d'abord : { g = partie, key = perso }
function P.Games(key)
  local out, sea = {}, store().season or 0
  for _, k in ipairs(keysOf(key)) do
    local c = P.Char(k)
    for i = c and #c.games or 0, 1, -1 do if c.games[i].s == sea then out[#out + 1] = { g = c.games[i], key = k, i = i } end end
  end
  table.sort(out, function(a, b)
    if a.g.t ~= b.g.t then return a.g.t > b.g.t end
    if a.key ~= b.key then return a.key < b.key end
    return a.i > b.i
  end)
  return out
end
-- Avec qui : { { name, w, l } … } du plus fréquent au moins fréquent, puis mes parties seul { w, l }
function P.Mates(key)
  local by, list, solo = {}, {}, { w = 0, l = 0 }
  for _, e in ipairs(P.Games(key)) do
    local r = e.g.r
    if r == "w" or r == "l" then
      if e.g.with and #e.g.with > 0 then
        for _, name in ipairs(e.g.with) do
          if not by[name] then by[name] = { name = name, w = 0, l = 0 } list[#list + 1] = by[name] end
          by[name][r] = by[name][r] + 1
        end
      else solo[r] = solo[r] + 1 end
    end
  end
  table.sort(list, function(a, b)
    if a.w + a.l ~= b.w + b.l then return a.w + a.l > b.w + b.l end
    return a.name < b.name
  end)
  return list, solo
end
-- Combien de parties avant un rang : { games, wins, rough, beyond }, { capped = true }, ou nil (passé, ou rang inconnu)
function P.Estimate(key, rank)
  local r, need = P.Rank(key), P.Steps()[rank]
  if not r or not need or rank <= r.level then return nil end
  if capped(r) then return { capped = true } end
  local n, sum, wins, won = 0, 0, 0, 0
  for _, e in ipairs(P.Games(key or ns.charKey())) do
    local g = e.g
    if n >= RECENT then break end
    if g.r ~= "q" and g.p and not g.cap then
      n, sum = n + 1, sum + g.p
      if g.r == "w" then wins, won = wins + 1, won + g.p end
    end
  end
  local rough = n < ENOUGH or sum <= 0
  local average = rough and (WIN_POINTS + LOSS_POINTS) / 2 or sum / n
  local win = (not rough and won > 0) and won / wins or WIN_POINTS
  local missing = math.max(1, need - r.total)
  return { games = math.ceil(missing / average), wins = math.ceil(missing / win), rough = rough, missing = missing,
    beyond = r.cap > 0 and rank > r.cap or nil }
end

--------------------------------------------------------------------------------------------------------------------
-- Envoi au site (1.14.0) : seulement pour un perso dont le joueur a activé le suivi dans la Taverne du site (ligne PV), et onglet
-- allumé ici. Le résumé (PR, PU, PB, PM) part avec le perso ; les parties (PG) par paquets de 200, de la plus ancienne à la plus
-- récente : c.sent = heure de la dernière partie envoyée. Jamais envoyés : les joueurs du groupe, l'honneur possédé, les objets
-- visés. Format : docs/addon-format.md
--------------------------------------------------------------------------------------------------------------------
local PACK = 200
-- Perso suivi par le site ? Rend sa sauvegarde ; une nouvelle activation (ou un arrêt) remet l'envoi au début
local function shared(key)
  local c = P.Enabled() and key and store().chars[key] or nil
  if not c then return nil end
  local since = ns.Group and ns.Group.PvpSince(key) or nil
  if not since then c.sent, c.sentSince = nil, nil return nil end
  if c.sentSince ~= since then c.sent, c.sentSince = nil, since end
  return P.Char(key)
end
P.Shared = function(key) return shared(key) ~= nil end
-- Parties à envoyer (la partie dont les points ne sont pas encore connus attend) ; all : depuis le début
local function unsent(c, all)
  local out, from = {}, all and 0 or c.sent or 0
  for i, g in ipairs(c.games) do
    local waiting = c.live and c.live.done and i == #c.games
    if g.t > from and not waiting then out[#out + 1] = g end
  end
  return out
end
local function sorted(t) local out = {} for k in pairs(t) do out[#out + 1] = k end table.sort(out) return out end

function P.SummaryLines(key)
  local c, out = shared(key), {}
  local r = c and P.Rank(key)
  if not r then return out end
  local sea, steps = r.season, {}
  for i = 1, P.MAX_RANK do if not P.Steps()[i] then break end steps[i] = P.Steps()[i] end
  out[1] = { "PR", sea, r.level, r.total, r.cap, r.max, table.concat(steps, ",") }
  local ups = {}
  for _, rank in ipairs(sorted(c.ups[sea] or {})) do local u = c.ups[sea][rank] ups[#ups + 1] = rank .. ":" .. u.t .. ":" .. u.g end
  if #ups > 0 then out[#out + 1] = { "PU", sea, table.concat(ups, ",") } end
  local t = c.tot[sea]
  if t then
    local maps = {}
    for _, map in ipairs(sorted(t.bg)) do local b = t.bg[map] maps[#maps + 1] = map .. ":" .. b.w .. ":" .. b.l .. ":" .. b.d end
    out[#out + 1] = { "PB", sea, t.q, table.concat(maps, ",") }
    for _, map in ipairs(sorted(t.bg)) do if store().maps[map] then out[#out + 1] = { "PM", map, store().maps[map] } end end
  end
  return out
end
-- Lignes des parties à envoyer, et l'heure de la dernière
function P.GameLines(key, all)
  local c, out, last = shared(key), {}, nil
  if not c then return out end
  for _, g in ipairs(unsent(c, all)) do
    if #out >= PACK then break end
    out[#out + 1] = { "PG", g.t, g.s, g.m or 0, g.r, g.dur or "", g.wait or "", g.p or "", g.h or "", g.kb or "", g.dt or "", g.dmg or "", g.heal or "", g.cap and 1 or 0 }
    last = g.t
  end
  return out, last
end
-- Reste-t-il des parties à envoyer ?
function P.More(key)
  local c = shared(key)
  return c ~= nil and #unsent(c) > 0
end
-- Ce qui fait repartir le perso en plus de son résumé : une nouvelle activation, chaque paquet tant qu'il en reste d'autres, et
-- la fin de l'attente des points (jouée au plafond : ni les points ni le bilan ne changent plus)
function P.Stamp(key)
  local c = shared(key)
  if not c then return "" end
  return "pvp;" .. c.sentSince .. (#unsent(c) > PACK and ";" .. (c.sent or 0) or "") .. (c.live and c.live.done and ";~" or "")
end
function P.Sent(key, last)
  local c = last and shared(key)
  if c then c.sent = last end
end
-- Roster Companion : paquet écrit dans le bloc d'empreinte sig, puis accusé du site
function P.MarkOut(key, sig, last)
  local c = shared(key)
  if c then c.out = last and { sig = sig, t = last } or nil end
end
function P.Ack(key, sig)
  local c = store().chars[key]
  if c and c.out and c.out.sig == sig then P.Sent(key, c.out.t) c.out = nil end
end

--------------------------------------------------------------------------------------------------------------------
-- Allumer, couper, événements
--------------------------------------------------------------------------------------------------------------------
local function capture()
  local c = P.Char()
  c.name, c.fac = ns.str((call(UnitName, "player"))) or c.name, faction()
  season()
  readRank() readHonor() readMarks() readOwned()
end
function P.SetEnabled(on)
  local s = store()
  s.on = on and true or nil
  -- Rang gagné pendant la pause : pas de date inventée
  for _, c in pairs(s.chars) do if c.rank then c.rank.base = nil end c.live = nil end
  if on then
    readParty()
    capture()
    if inBattleground() then enter(false) end
  end
end

local function on(event, fn) ns.on(event, function(...) if P.Enabled() then fn(...) end end) end
on("PLAYER_ENTERING_WORLD", function(login, reload)
  if inBattleground() then enter((login or reload) and true or false) else capture() leave() readParty() end
  changed()
end)
on("PVP_MATCH_COMPLETE", complete)
ns.onSecret("PVP_MATCH_COMPLETE", function() if P.Enabled() then complete() end end)
on("UPDATE_BATTLEFIELD_SCORE", readScores)
on("UPDATE_BATTLEFIELD_STATUS", readQueue)
on("GROUP_ROSTER_UPDATE", readParty)
local function rankChanged() if readRank() then changed() end end
on("UPDATE_FACTION", rankChanged)
on("MAJOR_FACTION_RENOWN_LEVEL_CHANGED", rankChanged)
on("CURRENCY_DISPLAY_UPDATE", function() readHonor() changed() end)
on("BAG_UPDATE_DELAYED", function() readMarks() readOwned() changed() end)
on("BANKFRAME_OPENED", function() readMarks() readOwned() changed() end)
local function merchant() if readMerchant() then readHonor() readMarks() readOwned() changed() end end
on("MERCHANT_SHOW", merchant)
on("MERCHANT_UPDATE", merchant)
