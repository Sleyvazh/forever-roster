-- Relevé du raid : pendant un raid prévu sur le site (données chargées en jeu), l'addon note chaque minute qui est dans
-- le groupe de raid, et le butin de qualité épique ou plus (réglable). Le bilan (bloc FRB) part au site avec la
-- synchro habituelle ; seul celui d'un officier du groupe y est enregistré. Rien à faire pendant le raid.
local _, ns = ...
local L, N = ns.L, ns.N
local R = {}
ns.Recorder = R

local KEEP_DAYS = 30
local QUALITY = { ff8000 = 5, a335ee = 4, ["0070dd"] = 3, ["1eff00"] = 2, ffffff = 1 }
R.QUALITY_LABEL = { [2] = N("Inhabituel"), [3] = N("Rare"), [4] = N("Épique"), [5] = N("Légendaire") } -- traduits à l'affichage

local function db()
  ForeverRosterDB.raidLogs = ForeverRosterDB.raidLogs or {}
  return ForeverRosterDB.raidLogs
end
local function short(name) return (ns.text(name):match("^[^%-%s]+")) or "" end -- prénom seul (royaume et nom de famille retirés)

local AWARD_TTL = 10 * 60          -- une attribution ordinaire attend son objet 10 min
local LOOT_TRADE_WINDOW = 7200     -- fenêtre d'échange du jeu : une attribution « à remettre » attend autant
R.awards = {}
-- Attributions en attente (objet:prénom → méthode, réponse, détail, à remettre, par qui) : dans la sauvegarde, pour
-- survivre à un /reload ; les trop anciennes en sont retirées.
local function A()
  if type(ForeverRosterDB) ~= "table" then return R.awards end
  if type(ForeverRosterDB.awards) ~= "table" then ForeverRosterDB.awards = {} end
  R.awards = ForeverRosterDB.awards
  return R.awards
end
local function pruneAwards()
  local now = ns.Now()
  for k, a in pairs(A()) do
    if type(a) ~= "table" or now - (a.at or 0) >= (a.keep and LOOT_TRADE_WINDOW or AWARD_TTL) then R.awards[k] = nil end
  end
end

function R.Enabled() return not ForeverRosterDB.noRecord end
function R.MinQuality() return ForeverRosterDB.lootQuality or 4 end
function R.Current() return R.current and db()[R.current] or nil end

-- Raid du site en cours : un raid chargé dont l'heure prévue est passée depuis moins de 3 h, ou dans moins de 2 h
function R.SiteRaid(now)
  local best, bestGap
  for _, e in ipairs(ns.Group.Raids()) do
    local t = e.raid.time or 0
    if t > 0 and now >= t - 2 * 3600 then
      local gap = math.abs(now - t)
      if not bestGap or gap < bestGap then best, bestGap = e, gap end
    end
  end
  return best
end

local function stop(msg)
  local log = R.Current()
  R.current = nil
  if log and msg then ns.print(msg) end
  if ns.Minimap and ns.Minimap.Update then ns.Minimap.Update() end
end

-- Un relevé : qui est dans le groupe de raid en ce moment
function R.Sample()
  if not R.Enabled() or not IsInRaid() then
    stop(R.current and L["relevé du raid terminé : il part au site avec ta prochaine synchro (ta touche, Ctrl+C)."])
    return
  end
  local now = ns.Now()
  local log = R.Current()
  if not log then
    local e = R.SiteRaid(now)
    if not e then return end
    log = db()[e.raid.id]
    if not log then
      log = { raidId = e.raid.id, name = e.raid.name, group = e.group.id, start = now, people = {}, loot = {} }
      db()[e.raid.id] = log
    end
    R.current = e.raid.id
    ns.print(L("relevé du raid démarré : |cffe3b54b%s|r (présence et butin, envoyés avec ta synchro). Onglet Options pour le couper.", log.name or "raid"))
  end
  log.recorder = UnitName("player")
  -- Chef de raid (lot K1) : celui qui mène le raid la plupart du temps, ou qui distribue le butin (R.Award)
  log.ticks = (log.ticks or 0) + 1
  if UnitIsGroupLeader and UnitIsGroupLeader("player") then log.leadTicks = (log.leadTicks or 0) + 1 end
  -- Instance réelle (bilan v2) : nom donné par le jeu, pour le catalogue de butin du site
  if GetInstanceInfo then
    local inst, kind = GetInstanceInfo()
    inst, kind = ns.str(inst), ns.str(kind) -- valeurs secrètes : instance pas notée
    if kind == "raid" and inst and inst ~= "" then log.instance = inst end
  end
  for i = 1, GetNumGroupMembers() do
    local name = short(GetRaidRosterInfo(i))
    if name ~= "" then
      local p = log.people[name]
      if not p then p = { first = now, last = now, n = 0 } log.people[name] = p end
      p.last, p.n = now, p.n + 1
    end
  end
  log.stop, log.updated = now, now
  if ns.Minimap and ns.Minimap.Update then ns.Minimap.Update() end
end

-- Butin vu dans le chat pendant le relevé (le sien et celui des autres)
function R.OnLoot(msg, playerName, _, _, playerName2)
  local log = R.Current()
  if not log or type(msg) ~= "string" then return end
  local color, id = msg:match("|cff(%x%x%x%x%x%x)|Hitem:(%d+)")
  id = tonumber(id)
  if not id or (QUALITY[(color or ""):lower()] or 0) < R.MinQuality() then return end
  local who = short((playerName2 ~= nil and playerName2 ~= "" and playerName2) or (playerName ~= nil and playerName ~= "" and playerName) or UnitName("player"))
  local now = ns.Now()
  local boss = (R.boss and now - R.boss.at < 15 * 60) and R.boss.name or ""
  local entry = { id = id, who = who, at = now, boss = boss }
  -- Attribution décidée dans la fenêtre du butin (jets SR, MS/OS, conseil) : notée avec l'objet
  local key = id .. ":" .. who
  local award = A()[key]
  local ml = R.MasterLooter()
  if award and not award.keep and now - award.at < AWARD_TTL then
    entry.method, entry.response, entry.detail = award.method, award.response, award.detail
    A()[key] = nil
  else
    -- Objet gardé par le maître du butin pour un gagnant : « à remettre » (le gagnant est le « prévu pour »)
    local gk, ga
    for k, a in pairs(A()) do
      if a.keep and tonumber(k:match("^(%d+):")) == id and now - a.at < LOOT_TRADE_WINDOW
        and ((ml and who == ml) or (not ml and who == a.by)) and (not ga or a.at < ga.at) then gk, ga = k, a end
    end
    if ga then
      entry.state, entry.want = "hand", short(gk:match(":(.*)$"))
      entry.method, entry.response, entry.detail = ga.method, ga.response, ga.detail
      A()[gk] = nil
    elseif ml and who == ml then
      entry.state = "wait" -- le maître du butin le garde, sans gagnant pour l'instant
      -- c'est moi : l'objet attend aussi dans mes objets à remettre (« Pour moi », échange, ou gardé)
      if who == short(UnitName("player")) and ns.Raid and ns.Raid.AddHandover then
        ns.Raid.AddHandover({ itemId = id, link = msg:match("(|c%x+|Hitem:.-|h%[.-%]|h|r)") }, nil)
      end
    end
  end
  log.loot[#log.loot + 1] = entry
  log.updated = now
  if ns.Minimap and ns.Minimap.Update then ns.Minimap.Update() end
end

-- Prénom du maître du butin (nil : méthode pas « maître du butin », ou valeur illisible)
function R.MasterLooter()
  if not GetLootMethod then return nil end
  local ok, method, partyIdx, raidIdx = pcall(GetLootMethod)
  if not ok or ns.secret(method) or ns.secret(partyIdx) or ns.secret(raidIdx) or method ~= "master" then return nil end
  local name
  if IsInRaid and IsInRaid() then
    if raidIdx and GetRaidRosterInfo then name = short(GetRaidRosterInfo(raidIdx)) end
  elseif partyIdx == 0 then name = short(UnitName("player"))
  elseif partyIdx then name = short(UnitName("party" .. partyIdx)) end
  if name == "" then return nil end
  return name
end

-- L'attribution trouve son objet dans le bilan en cours : vrai si elle y est notée (elle est alors retirée)
function R.ApplyAward(itemId, who, method, response, detail, keep)
  local log = R.Current()
  if not log then return false end
  who = short(who)
  local now, found = ns.Now(), nil
  if keep then
    -- objet gardé par le maître du butin : le plus ancien encore sans gagnant devient « à remettre » à who
    local ml = R.MasterLooter()
    local award = A()[itemId .. ":" .. who]
    local holder = ml or (award and award.by)
    for _, e in ipairs(log.loot) do
      if e.id == itemId and not e.want and not e.method and now - e.at < LOOT_TRADE_WINDOW and e.who == holder
        and (e.state == "wait" or (not ml and not e.state)) then found = e break end
    end
    if found then found.state, found.want = "hand", who end
  else
    for i = #log.loot, 1, -1 do
      local e = log.loot[i]
      if e.id == itemId and e.who == who and ((not e.method and not e.state and now - e.at < AWARD_TTL)
        or (e.state == "wait" and now - e.at < LOOT_TRADE_WINDOW)) then found = e break end
    end
    if found then found.state = nil end
  end
  if not found then return false end
  found.method, found.response, found.detail = method, response, detail
  A()[itemId .. ":" .. who] = nil
  log.updated = now
  return true
end

function R.Award(itemId, who, method, response, detail, keep, by)
  local name = short(who)
  pruneAwards()
  A()[itemId .. ":" .. name] = { method = method, response = response, detail = detail, keep = keep and true or nil,
    by = by and short(by) or short(UnitName("player")), at = ns.Now() }
  local log = R.Current()
  if log and not by then log.given = (log.given or 0) + 1 end
  R.ApplyAward(itemId, name, method, response, detail, keep)
end
-- Relevé par le chef de raid : il a distribué du butin, ou menait le raid au moins la moitié du temps.
-- Roster Companion n'envoie tout seul que ce bilan-là (les autres officiers peuvent envoyer le leur à la main).
function R.IsLead(log)
  if not log then return false end
  if (log.given or 0) > 0 then return true end
  return (log.leadTicks or 0) * 2 >= math.max(1, log.ticks or 0) and (log.leadTicks or 0) > 0
end
-- Objet remis (échange) de from à to : le butin noté change de main. Rend l'entrée déplacée et son état d'avant, ou nil.
function R.Handed(itemId, from, to)
  local log = R.Current() or R.Last()
  if not log then return nil end
  from, to = short(from), short(to)
  local hand, wait, last
  for _, e in ipairs(log.loot) do
    if e.id == itemId and e.who == from then
      if e.state == "hand" and e.want == to and not hand then hand = e end
      if e.state == "wait" and not wait then wait = e end
      last = e
    end
  end
  local e = hand or wait or last
  if not e then return nil end
  local prev = e.state
  if e.state == "wait" or (e.state == "hand" and e.want ~= to) then e.method, e.response, e.detail = "ml", nil, nil end
  e.who, e.from, e.state, e.want = to, from, nil, nil
  log.updated = ns.Now()
  return e, prev -- prev : état d'avant la remise (« wait », « hand » ou nil)
end
-- « Pour moi » du maître du butin : l'objet en attente est à lui (le plus ancien de ce numéro)
function R.Mine(itemId, who)
  local log = R.Current() or R.Last()
  if not log then return false end
  who = short(who)
  for _, e in ipairs(log.loot) do
    if e.id == itemId and e.who == who and e.state == "wait" then
      e.method, e.response, e.detail, e.state = "ml", nil, "pour lui", nil -- nolocale : donnée du bilan, reste en français
      log.updated = ns.Now()
      return true
    end
  end
  return false
end
-- Le relevé que suivent les échanges (R.Handed, R.Mine) : celui en cours, sinon le dernier bilan
local function tradeLog() return R.Current() or R.Last() end
-- Tous ces joueurs sont dans la présence de ce relevé (vus dans le groupe pendant le raid, même partis depuis)
function R.Attended(...)
  local log = tradeLog()
  if not log then return false end
  for i = 1, select("#", ...) do
    if not log.people[short(select(i, ...))] then return false end
  end
  return true
end
-- Un objet de ce numéro est noté pour ce joueur dans ce relevé
function R.Holds(itemId, who)
  local log = tradeLog()
  if not log then return false end
  who = short(who)
  for _, e in ipairs(log.loot) do if e.id == itemId and e.who == who then return true end end
  return false
end
-- Dernier bilan (raid fini depuis peu) : un échange après la fin du relevé y est encore noté
function R.Last()
  local best
  for _, log in pairs(db()) do if not best or (log.stop or 0) > (best.stop or 0) then best = log end end
  return best and ns.Now() - (best.stop or 0) < 3 * 3600 and best or nil
end

-- Appel aux consommables lancé en raid : gardé avec le bilan (lignes Q et K), le dernier remplace le précédent
function R.SetCall(call)
  local log = R.Current()
  if not log then return false end
  log.call, log.updated = call, ns.Now()
  return true
end

-- Bilans pas encore envoyés au site (ou modifiés depuis)
function R.Pending()
  local out = {}
  for _, log in pairs(db()) do
    if (log.updated or 0) > (log.sentAt or 0) and next(log.people) then out[#out + 1] = log end
  end
  table.sort(out, function(a, b) return (a.start or 0) < (b.start or 0) end)
  return out
end
function R.Recent(days)
  local out, since = {}, ns.Now() - (days or 3) * 86400
  for _, log in pairs(db()) do if (log.stop or 0) >= since and next(log.people) then out[#out + 1] = log end end
  table.sort(out, function(a, b) return (a.start or 0) < (b.start or 0) end)
  return out
end
function R.MarkSent(logs)
  for _, log in ipairs(logs or {}) do log.sentAt = log.updated or ns.Now() end
end

-- Bloc FRB d'un bilan (version 2 : instance réelle, attribution de chaque objet, appel aux consommables)
function R.Block(log)
  local F = ns.Format
  -- 9e champ (lot K1) : 1 si relevé par le chef de raid ; un site plus ancien l'ignore
  local lines = { "FRB;2;" .. F.clean(log.raidId) .. ";" .. (log.start or 0) .. ";" .. (log.stop or log.start or 0) .. ";" .. F.clean(log.recorder) .. ";" .. F.clean(log.name) .. ";" .. F.clean(log.instance) .. ";" .. (R.IsLead(log) and "1" or "0") }
  local names = {}
  for name in pairs(log.people) do names[#names + 1] = name end
  table.sort(names)
  for _, name in ipairs(names) do
    local p = log.people[name]
    lines[#lines + 1] = "A;" .. F.clean(name) .. ";" .. p.first .. ";" .. p.last .. ";" .. p.n
  end
  for _, l in ipairs(log.loot) do
    local line = "L;" .. l.id .. ";" .. F.clean(l.who) .. ";" .. l.at .. ";" .. F.clean(l.boss)
    if l.method or l.state or l.want or l.from then line = line .. ";" .. F.clean(l.method) .. ";" .. F.clean(l.response) .. ";" .. F.clean(l.detail) end
    -- 9e à 11e champs (suivi du butin) : état, prévu pour, remis par — seulement si l'un est rempli
    if l.state or l.want or l.from then line = line .. ";" .. F.clean(l.state) .. ";" .. F.clean(l.want) .. ";" .. F.clean(l.from) end
    lines[#lines + 1] = line
  end
  -- Hors du compte de END : boss vaincus (Journal de raid, 1.12.0), puis appel aux consommables (un site plus ancien ignore ces lignes)
  for _, k in ipairs(log.kills or {}) do
    lines[#lines + 1] = "B;" .. F.clean(k.boss) .. ";" .. (k.at or 0) .. ";" .. (k.tries or 1)
  end
  if log.call then
    lines[#lines + 1] = "Q;" .. (log.call.at or 0) .. ";" .. F.clean(log.call.by)
    local who = {}
    for name in pairs(log.call.counts or {}) do who[#who + 1] = name end
    table.sort(who)
    for _, name in ipairs(who) do
      local c, items = log.call.counts[name], {}
      if c then
        local idList = {}
        for id in pairs(c) do idList[#idList + 1] = id end
        table.sort(idList)
        for _, id in ipairs(idList) do items[#items + 1] = id .. ":" .. c[id] end
      end
      lines[#lines + 1] = "K;" .. F.clean(name) .. ";" .. (c and table.concat(items, ",") or "-")
    end
  end
  lines[#lines + 1] = "END;" .. (#names + #log.loot)
  return F.Seal(lines) -- sceau (1.6.5, Format.lua)
end

function R.Prune()
  local limit = ns.Now() - KEEP_DAYS * 86400
  for id, log in pairs(db()) do if (log.stop or log.start or 0) < limit then db()[id] = nil end end
end

-- Relevé chaque minute ; aussi dès que le groupe change (début de raid), au plus une fois toutes les 10 s
local lastRoster = 0
local function tick() ns.safe(N("relevé du raid"), R.Sample) end
ns.on("PLAYER_LOGIN", function()
  ns.safe(N("relevé du raid"), R.Prune)
  ns.safe(N("relevé du raid"), pruneAwards)
  if C_Timer.NewTicker then C_Timer.NewTicker(60, tick) else
    local function loop() tick() C_Timer.After(60, loop) end
    C_Timer.After(60, loop)
  end
end)
ns.on("GROUP_ROSTER_UPDATE", function()
  if time() - lastRoster < 10 then return end
  lastRoster = time()
  tick()
end)
ns.on("CHAT_MSG_LOOT", function(...) ns.safe(N("butin"), R.OnLoot, ...) end)
-- Boss vaincu pendant un relevé : nom du jeu, heure, essais (ceux du Journal, kill compris). Rien hors relevé.
function R.NoteKill(encounterId, name, at)
  local log = R.Current()
  name = ns.Format.cut(name, 60) -- mêmes limites que le site : 60 caractères (UTF-8 entier), 60 boss
  if not log or name == "" or #(log.kills or {}) >= 60 then return end
  local J, tries = ns.Journal, 1
  local raidKey = J and J.Here()
  local bossKey = raidKey and J.Match(raidKey, encounterId, name)
  if bossKey then
    -- Le Journal compte le kill dans J.Tries une fois qu'il l'a noté ; avant, il manque cet essai-là
    tries = J.Tries(raidKey, bossKey) + (J.Killed(raidKey, bossKey) and 0 or 1)
  end
  log.kills = log.kills or {}
  log.kills[#log.kills + 1] = { boss = name, at = at, tries = math.max(1, tries) }
  log.updated = ns.Now()
end
-- Dernier boss vaincu : noté avec le butin des 15 minutes qui suivent
ns.on("ENCOUNTER_END", function(id, name, _, _, success)
  if ns.secret(success) then return end
  if success == 1 or success == true then
    R.boss = { name = ns.text(name), at = ns.Now() }
    ns.safe(N("relevé du raid"), R.NoteKill, id, R.boss.name, R.boss.at)
  end
end)
