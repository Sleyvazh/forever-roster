-- Plan des soins (1.8.0) : le plan du raid en cours (lignes G et A du site), le plan affiché (boss ciblé, rencontre,
-- choix du chef, plan de base), ce qui concerne chacun, et les retouches du chef et de ses assistants, partagées par les
-- messages du raid. Rien d'affichage ici : HealsUI.lua s'en sert.
-- Retouches : le plan retouché ENTIER d'un ou plusieurs boss, avec une version GetServerTime() ; acceptées seulement
-- d'un chef ou d'un assistant, pour mon raid, et plus récentes que ce que j'ai. Le plan du site et la retouche se
-- comparent plan par plan : le plus récent l'emporte. Gardées dans la sauvegarde, effacées 12 h après l'heure du raid.
-- Messages (préfixe FRoster) : HR;<raid8>;<version>;<i>;<k>;<morceau> (k morceaux d'un texte de lignes
-- « G;<n>;<boss>;<encounterId>;<npcIds> » et « A;<n>;<prénom>;<tanks>;<groupes>;<lettres>;<d>;<consigne> ») ;
-- HB;<raid8>;<b|p|>;<boss> (plan affiché chez tous : b base, p plan du boss, vide : boss ciblé) ;
-- HQ;<raid8>;<ma version la plus récente> (arrivée en cours de soirée). Les plans sont repérés par leur boss (le
-- numéro n'est qu'un ordre d'affichage : il change quand le site ajoute ou retire un plan propre).
local _, ns = ...
local L, N = ns.L, ns.N
local H = {}
ns.Heals = H

local KEEP = 12 * 3600       -- retouches gardées jusqu'à 12 h après l'heure du raid (comme la compo)
local MAX_PARTS = 40         -- morceaux d'une retouche
local ASK_GAP = 60           -- une demande de retouches au plus par minute
local DISPELS = { "magic", "curse", "poison", "disease" }
local LETTER = { magic = "m", curse = "c", poison = "p", disease = "d" }
H.DISPELS = DISPELS
H.DISPEL_LABEL = { magic = N("Magie"), curse = N("Malédiction"), poison = N("Poison"), disease = N("Maladie") }

local function RA() return ns.Raid end
local function first(n) return ns.Group.First(n) end
local function same(a, b) return first(a) ~= "" and first(a) == first(b) end
local function me() return (ns.text(UnitName and UnitName("player")):match("^[^%-%s]+")) or "" end
local function now() return (GetServerTime and GetServerTime()) or time() end
local function db() ForeverRosterDB.healEdits = ForeverRosterDB.healEdits or {} return ForeverRosterDB.healEdits end
local function copy(t)
  if type(t) ~= "table" then return t end
  local out = {}
  for k, v in pairs(t) do out[k] = copy(v) end
  return out
end
local function clean(s, max) return (ns.text(s):gsub("[;|\r\n]", " "):sub(1, max or 360)) end
-- Clé d'un plan : "" pour le plan de base, sinon le nom du boss sans casse, accents ni ponctuation
local function norm(s)
  s = ns.text(s):lower()
  for a, b in pairs({ ["é"] = "e", ["è"] = "e", ["ê"] = "e", ["à"] = "a", ["â"] = "a", ["ô"] = "o", ["î"] = "i", ["û"] = "u", ["ç"] = "c" }) do s = s:gsub(a, b) end -- nolocale
  return (s:gsub("[^%w]", ""))
end
local function keyOf(p) if not p or p.n == 0 or ns.text(p.boss) == "" then return "" end return norm(p.boss) end
H.KeyOf = keyOf

local listeners = {}
function H.OnChange(fn) listeners[#listeners + 1] = fn end
local function changed() for _, fn in ipairs(listeners) do ns.safe("heals", fn) end end
H.Changed = changed

--------------------------------------------------------------------------------------------------------------------
-- Plan du raid en cours
--------------------------------------------------------------------------------------------------------------------
local session = {}
function H.ResetSession()
  session = { targetK = nil, encounterK = nil, leaderK = nil, work = nil, askedAt = nil, heardHR = 0, inEncounter = false }
end
H.ResetSession()

local function current()
  local d = RA().Current()
  if not d or not d.heals or not d.heals.plans or not d.entry or not d.entry.raid then return nil end
  return d.entry.raid.id, d.heals.plans, d.entry.raid.time or 0
end
local function purge()
  local t = time()
  for id, e in pairs(db()) do if (e.at or 0) > 0 and t > e.at + KEEP then db()[id] = nil end end
end
-- Plans du raid en cours, retouches comprises (repérées par leur boss) : raidId, { [n] = plan }, heure du raid, { [clé] = n }
function H.Plans()
  purge()
  local id, site, at = current()
  if not id then return nil, nil end
  local edits = (db()[id] or {}).plans or {}
  local out, byKey, maxN = {}, {}, 0
  for n, p in pairs(site) do
    local k = keyOf(p)
    local e = edits[k]
    if e and (e.version or 0) > (p.version or 0) then e.n = n out[n] = e else out[n] = p end
    byKey[k] = n
    if n > maxN then maxN = n end
  end
  local extra = {}
  for k in pairs(edits) do if byKey[k] == nil then extra[#extra + 1] = k end end
  table.sort(extra)
  for _, k in ipairs(extra) do maxN = maxN + 1 edits[k].n = maxN out[maxN] = edits[k] byKey[k] = maxN end
  return id, out, at, byKey
end
local function raid8() local id = current() return id and id:sub(1, 8) end
local function bossList(plans)
  local list = {}
  for n, p in pairs(plans) do if n > 0 then list[#list + 1] = { name = p.boss, encounterId = p.encounterId, npcIds = p.npcIds, n = n } end end
  table.sort(list, function(a, b) return a.n < b.n end)
  return list
end
-- Numéro du plan propre d'un boss (nil : pas de plan propre)
local function planOfBoss(name, plans)
  for n, p in pairs(plans) do if n > 0 and keyOf(p) == norm(name) then return n end end
  return nil
end

-- Plan affiché : rencontre en cours, boss ciblé (hors combat, gardé ensuite), choix du chef, sinon la base.
-- mode "base" : toujours le plan de base. Rend n, source ("encounter", "target", "leader", "base"), ou nil sans plan.
function H.Shown(mode)
  local _, plans, _, byKey = H.Plans()
  if not plans or not plans[0] and not next(plans) then return nil end
  if mode == "base" then return plans[0] and 0 or nil, "base" end
  if session.encounterK and byKey[session.encounterK] then return byKey[session.encounterK], "encounter" end
  if session.targetK and byKey[session.targetK] then return byKey[session.targetK], "target" end
  if session.leaderK and byKey[session.leaderK] then return byKey[session.leaderK], "leader" end
  return plans[0] and 0 or nil, "base"
end

--------------------------------------------------------------------------------------------------------------------
-- Ce qui concerne chacun
--------------------------------------------------------------------------------------------------------------------
local function dispelList(set)
  local out = {}
  for _, d in ipairs(DISPELS) do if set and set[d] then out[#out + 1] = d end end
  return out
end
function H.Mine(plan, who)
  for _, l in ipairs(plan and plan.lines or {}) do
    if same(l.name, who) then
      local groups = copy(l.groups)
      table.sort(groups)
      return { tanks = copy(l.tanks), groups = groups, dispels = dispelList(l.dispels), note = l.note or "", dispelOnly = l.dispelOnly == true }
    end
  end
  return nil
end
-- Qui me soigne : un tank, ceux qui le soignent ; les autres, ceux de leur groupe ; et qui dissipe chaque type
function H.Healers(plan, who, isTank, subgroup)
  local out = { healers = {}, dispels = {} }
  for _, d in ipairs(DISPELS) do out.dispels[d] = {} end
  for _, l in ipairs(plan and plan.lines or {}) do
    local mine = false
    if isTank then for _, t in ipairs(l.tanks) do if same(t, who) then mine = true end end
    else for _, g in ipairs(l.groups) do if g == subgroup then mine = true end end end
    if mine then out.healers[#out.healers + 1] = l.name end
    for _, d in ipairs(DISPELS) do if l.dispels[d] then table.insert(out.dispels[d], l.name) end end
  end
  return out
end
-- Le plan entier en lignes courtes : tanks, groupes, dissipations ({ label, names })
function H.RaidRows(plan)
  local rows, tanks, byTank, groups = {}, {}, {}, {}
  for _, l in ipairs(plan and plan.lines or {}) do
    for _, t in ipairs(l.tanks) do
      if not byTank[t] then byTank[t] = {} tanks[#tanks + 1] = t end
      table.insert(byTank[t], l.name)
    end
    for _, g in ipairs(l.groups) do groups[g] = groups[g] or {} table.insert(groups[g], l.name) end
  end
  for _, t in ipairs(tanks) do rows[#rows + 1] = { kind = "tank", label = t, names = byTank[t] } end
  for g = 1, 8 do if groups[g] then rows[#rows + 1] = { kind = "group", label = L("Groupe %d", g), names = groups[g] } end end
  local who = H.Healers(plan, "", false, 0).dispels
  for _, d in ipairs(DISPELS) do if #who[d] > 0 then rows[#rows + 1] = { kind = "dispel", dispel = d, label = L[H.DISPEL_LABEL[d]], names = who[d] } end end
  return rows
end
function H.Title(n, plan)
  if n == 0 then return L["Plan de base"] end
  return plan and plan.boss or "?"
end

--------------------------------------------------------------------------------------------------------------------
-- Retouche (chef et assistants)
--------------------------------------------------------------------------------------------------------------------
function H.CanEdit()
  if RA().test then return true end
  return (UnitIsGroupLeader and UnitIsGroupLeader("player")) or (UnitIsGroupAssistant and UnitIsGroupAssistant("player")) or false
end
local function work()
  local id, plans = H.Plans()
  if not id then return nil end
  if not session.work or session.work.raid ~= id then session.work = { raid = id, plans = {}, original = {}, created = {} } end
  return session.work, plans
end
-- Copie de travail du plan n ; un boss (fiche) sans plan propre : `boss` = { name, encounterId, npcIds } crée son plan
function H.Edit(n, boss)
  local w, plans = work()
  if not w then return nil end
  if not n and boss then
    n = planOfBoss(boss.name, plans)
    for k, p in pairs(w.plans) do if not n and w.created[k] and keyOf(p) == norm(boss.name) then n = k end end
    if not n then
      n = 1
      for k in pairs(plans) do if k >= n then n = k + 1 end end
      for k in pairs(w.plans) do if k >= n then n = k + 1 end end
      local base = plans[0] or { lines = {} }
      w.plans[n] = { n = n, boss = boss.name, encounterId = boss.encounterId, npcIds = copy(boss.npcIds or {}), version = 0, lines = copy(base.lines) }
      w.original[n] = { lines = copy(base.lines) } -- seuls les vrais changements comptent
      w.created[n] = true
      return n, w.plans[n]
    end
  end
  if not w.plans[n] then
    if not plans[n] then return nil end
    w.plans[n] = copy(plans[n])
    w.original[n] = copy(plans[n])
  end
  return n, w.plans[n]
end
local function lineOf(plan, name, create)
  for _, l in ipairs(plan.lines) do if same(l.name, name) then return l end end
  if not create then return nil end
  local l = { name = name, tanks = {}, groups = {}, dispels = {}, dispelOnly = false, note = "" }
  plan.lines[#plan.lines + 1] = l
  return l
end
local function has(l, col)
  if not l then return false end
  local kind, v = col:match("^(%a+):(.+)$")
  if kind == "tank" then for _, t in ipairs(l.tanks) do if same(t, v) then return true end end return false end
  if kind == "group" then for _, g in ipairs(l.groups) do if g == tonumber(v) then return true end end return false end
  if kind == "dispel" then return l.dispels[v] == true end
  return false
end
H.Has = has
-- Coche (value vrai), décoche (faux) ou inverse (nil) une case du plan n
function H.Toggle(n, name, col, value)
  local _, plan = H.Edit(n)
  if not plan then return false end
  local l = lineOf(plan, name, true)
  local on = has(l, col)
  if value == nil then value = not on end
  if value == on then return true end
  local kind, v = col:match("^(%a+):(.+)$")
  if kind == "tank" then
    if value then l.tanks[#l.tanks + 1] = v else for i = #l.tanks, 1, -1 do if same(l.tanks[i], v) then table.remove(l.tanks, i) end end end
  elseif kind == "group" then
    local g = tonumber(v)
    if value then l.groups[#l.groups + 1] = g table.sort(l.groups) else for i = #l.groups, 1, -1 do if l.groups[i] == g then table.remove(l.groups, i) end end end
  elseif kind == "dispel" then
    l.dispels[v] = value or nil
  end
  changed()
  return true
end
-- Un absent remplacé dans tous les plans où il figure (lignes et tanks) : il manque toute la soirée
function H.Replace(absent, who)
  local _, plans = H.Plans()
  if not plans then return 0 end
  local touched = 0
  for n, p in pairs(plans) do
    local found = false
    for _, l in ipairs(p.lines) do
      if same(l.name, absent) then found = true end
      for _, t in ipairs(l.tanks) do if same(t, absent) then found = true end end
    end
    if found then
      local _, plan = H.Edit(n)
      local a = lineOf(plan, absent)
      if a then
        local b = lineOf(plan, who)
        if b and b ~= a then
          for _, t in ipairs(a.tanks) do if not has(b, "tank:" .. t) then b.tanks[#b.tanks + 1] = t end end
          for _, g in ipairs(a.groups) do if not has(b, "group:" .. g) then b.groups[#b.groups + 1] = g end end
          table.sort(b.groups)
          for d in pairs(a.dispels) do b.dispels[d] = true end
          if (b.note or "") == "" then b.note = a.note end
          for i = #plan.lines, 1, -1 do if plan.lines[i] == a then table.remove(plan.lines, i) end end
        else
          a.name = who
        end
      end
      for _, l in ipairs(plan.lines) do for i, t in ipairs(l.tanks) do if same(t, absent) then l.tanks[i] = who end end end
      touched = touched + 1
    end
  end
  changed()
  return touched
end
function H.Add(n, name)
  local _, plan = H.Edit(n)
  if not plan or lineOf(plan, name) then return false end
  lineOf(plan, name, true)
  changed()
  return true
end
-- Cases d'un plan, en texte (« Nom|colonne »), pour compter les changements
local function cells(plan)
  local out = {}
  for _, l in ipairs(plan and plan.lines or {}) do
    local k = first(l.name)
    for _, t in ipairs(l.tanks) do out[k .. "|tank:" .. first(t)] = true end
    for _, g in ipairs(l.groups) do out[k .. "|group:" .. g] = true end
    for d in pairs(l.dispels) do out[k .. "|dispel:" .. d] = true end
    out[k .. "|line"] = true
  end
  return out
end
function H.Pending()
  local w = session.work
  if not w then return 0 end
  local count = 0
  for n, p in pairs(w.plans) do
    local a, b = cells(w.original[n]), cells(p)
    for k in pairs(a) do if not b[k] and not k:find("|line$") then count = count + 1 end end
    for k in pairs(b) do if not a[k] and not k:find("|line$") then count = count + 1 end end
  end
  return count
end
function H.IsChanged(n, name, col)
  local w = session.work
  if not (w and w.plans[n]) then return false end
  return has(lineOf(w.plans[n], name), col) ~= has(w.original[n] and lineOf(w.original[n], name), col)
end
function H.Discard() session.work = nil changed() end
-- Copie de travail d'un plan, s'il y en a une (l'onglet l'affiche sans en créer)
function H.Working(n) local w = session.work return w and w.plans[n] or nil end
function H.WorkPlans() local w = session.work return w and w.plans or {} end
local function notes(p) local t = {} for _, l in ipairs(p and p.lines or {}) do t[#t + 1] = first(l.name) .. "=" .. (l.note or "") .. (l.dispelOnly and "|d" or "") end table.sort(t) return table.concat(t, ";") end
local function differs(a, b)
  local x, y = cells(a), cells(b)
  for k in pairs(x) do if not y[k] then return true end end
  for k in pairs(y) do if not x[k] then return true end end
  return notes(a) ~= notes(b)
end

-- Texte d'une retouche (plans entiers), puis messages HR de 255 octets au plus
local function payload(plans)
  local out, ns_ = {}, {}
  for n in pairs(plans) do ns_[#ns_ + 1] = n end
  table.sort(ns_)
  for _, n in ipairs(ns_) do
    local p = plans[n]
    out[#out + 1] = table.concat({ "G", n, clean(p.boss, 60), p.encounterId or "", table.concat(p.npcIds or {}, ",") }, ";")
    for _, l in ipairs(p.lines) do
      local letters = ""
      for _, d in ipairs(DISPELS) do if l.dispels[d] then letters = letters .. LETTER[d] end end
      local tanks, groups = {}, {}
      for _, t in ipairs(l.tanks) do tanks[#tanks + 1] = clean(t, 40) end
      for _, g in ipairs(l.groups) do groups[#groups + 1] = g end
      out[#out + 1] = table.concat({ "A", n, clean(l.name, 40), table.concat(tanks, ","), table.concat(groups, ","), letters, l.dispelOnly and "d" or "", clean(l.note) }, ";")
    end
  end
  return table.concat(out, "\n")
end
local function pieces(text, room)
  local out, pos, len = {}, 1, #text
  while pos <= len do
    local stop = math.min(pos + room - 1, len)
    while stop < len and stop > pos do
      local b = text:byte(stop + 1)
      if b < 128 or b >= 192 then break end
      stop = stop - 1
    end
    out[#out + 1] = text:sub(pos, stop)
    pos = stop + 1
  end
  return out
end
-- Messages HR d'une retouche (tests compris) ; nil si elle ne tient pas en MAX_PARTS morceaux
function H.Pack(r8, version, plans)
  local text = payload(plans)
  local base = "HR;" .. r8 .. ";" .. version .. ";"
  local list = pieces(text, 255 - #base - 6)
  if #list > MAX_PARTS then return nil end
  local out = {}
  for i, p in ipairs(list) do out[i] = base .. i .. ";" .. #list .. ";" .. p end
  return out
end
local function remember(id, at, plans, version)
  local e = db()[id] or { at = at, plans = {} }
  e.at = at
  for n, p in pairs(plans) do
    local q = copy(p)
    q.n, q.version = n, version
    e.plans[keyOf(q)] = q
  end
  db()[id] = e
end
-- Envoie la retouche en cours au raid (plans entiers) ; elle s'applique aussitôt chez moi
function H.Send()
  local w = session.work
  local id, _, at = H.Plans()
  if not (w and id and w.raid == id) or not H.CanEdit() then return false end
  -- Seulement les plans vraiment changés (un plan regardé dans l'onglet n'est pas renvoyé)
  local send = {}
  for n, p in pairs(w.plans) do if differs(w.original[n], p) then send[n] = p end end
  if not next(send) then session.work = nil changed() return false end
  local version = now()
  local msgs = H.Pack(id:sub(1, 8), version, send)
  if not msgs then ns.print(L["retouche trop longue : envoie-la en deux fois (moins de plans à la fois)."]) return false end
  remember(id, at, send, version)
  session.work = nil
  session.heardHR = time()
  for _, m in ipairs(msgs) do RA().Send(m, "RAID") end
  changed()
  return true
end
-- Plan affiché chez tous (chef et assistants) : n, ou nil pour « Boss ciblé »
function H.SetLeaderPick(n)
  local r8 = raid8()
  local _, plans = H.Plans()
  if not r8 or not H.CanEdit() then return false end
  local p = n and plans[n]
  session.leaderK = p and keyOf(p) or nil
  session.targetK = nil -- le choix du chef passe devant le boss ciblé avant lui
  RA().Send("HB;" .. r8 .. ";" .. (not p and "" or n == 0 and "b" or "p") .. ";" .. (p and n ~= 0 and clean(p.boss, 60) or ""), "RAID")
  changed()
  return true
end

--------------------------------------------------------------------------------------------------------------------
-- Réception
--------------------------------------------------------------------------------------------------------------------
-- Rang d'un joueur du raid : 2 chef, 1 assistant, 0 membre, nil absent
local function rankOf(name)
  for i = 1, (GetNumGroupMembers and GetNumGroupMembers() or 0) do
    local n, rank = GetRaidRosterInfo(i)
    if not ns.secret(n) and same(n, name) then return ns.secret(rank) and nil or rank end
  end
  return nil
end
H.RankOf = rankOf
function H.Accept(sender, r8, version)
  if r8 ~= raid8() then return false end
  if (rankOf(sender) or 0) < 1 then return false end
  return tonumber(version) ~= nil
end
local rx = {}
local function apply(sender, version, text)
  local id, plans, at = H.Plans()
  if not id then return end
  local got, last = {}, nil
  for line in text:gmatch("[^\n]+") do
    local f = ns.Format.split(line)
    if f[1] == "G" then
      local n = tonumber(f[2])
      if n and n >= 0 then
        last = { n = n, boss = ns.text(f[3]):sub(1, 60), encounterId = tonumber(f[4]), npcIds = {}, lines = {} }
        for x in ns.text(f[5]):gmatch("%d+") do last.npcIds[#last.npcIds + 1] = tonumber(x) end
        got[n] = last
      else last = nil end
    elseif f[1] == "A" and last and tonumber(f[2]) == last.n and #last.lines < 24 then
      local l = ns.Format.HealLine(f, 3)
      if l then last.lines[#last.lines + 1] = l end
    end
  end
  local _, _, _, byKey = H.Plans()
  local newer = {}
  for n, p in pairs(got) do
    local cur = byKey[keyOf(p)]
    if version > ((cur and plans[cur] and plans[cur].version) or 0) then newer[n] = p end
  end
  if next(newer) then remember(id, at, newer, version) changed() end
end
local function onHR(sender, f, _, msg)
  if same(sender, me()) then return end -- l'écho de mes propres envois : déjà appliqué
  local r8, version, i, k = f[2], tonumber(f[3]), tonumber(f[4]), tonumber(f[5])
  if not (r8 and version and i and k) or k > MAX_PARTS or i < 1 or i > k then return end
  if not H.Accept(sender, r8, version) then return end
  session.heardHR = time()
  local head = table.concat({ f[1], f[2], f[3], f[4], f[5] }, ";") .. ";"
  local key = first(sender) .. "\1" .. r8 .. "\1" .. version
  local e = rx[key] or { parts = {}, got = 0, k = k }
  rx[key] = e
  if not e.parts[i] then e.parts[i] = msg:sub(#head + 1) e.got = e.got + 1 end
  if e.got == e.k then
    rx[key] = nil
    apply(sender, version, table.concat(e.parts))
  end
end
local function onHB(sender, f)
  if f[2] ~= raid8() or (rankOf(sender) or 0) < 1 then return end
  session.leaderK = (f[3] == "b" and "") or (f[3] == "p" and norm(f[4])) or nil
  session.targetK = nil -- le choix du chef passe devant le boss ciblé avant lui
  changed()
end
-- Arrivée en cours de soirée : le chef répond (1 s), sinon un assistant (3 s et plus), au raid ; on se tait si une
-- retouche vient d'être entendue
local function newest(id)
  local v = 0
  for _, p in pairs(((db()[id] or {}).plans) or {}) do if (p.version or 0) > v then v = p.version end end
  return v
end
local function onHQ(sender, f)
  if same(sender, me()) then return end
  local id, _ = H.Plans()
  if not id or f[2] ~= id:sub(1, 8) then return end
  local mine, theirs = newest(id), tonumber(f[3]) or 0
  if mine <= theirs or not H.CanEdit() then return end
  local asked = time()
  local delay = (UnitIsGroupLeader and UnitIsGroupLeader("player")) and 1 or 3
  C_Timer.After(delay, function()
    if session.heardHR >= asked then return end
    local e = db()[id]
    if not e then return end
    -- Toutes les retouches plus récentes que les siennes, chacune avec sa version (un lot par version)
    local byVersion = {}
    for _, p in pairs(e.plans) do
      if (p.version or 0) > theirs then
        byVersion[p.version] = byVersion[p.version] or {}
        byVersion[p.version][keyOf(p) == "" and 0 or (p.n and p.n > 0 and p.n or 1)] = p
      end
    end
    local versions = {}
    for v in pairs(byVersion) do versions[#versions + 1] = v end
    table.sort(versions)
    session.heardHR = time()
    for _, v in ipairs(versions) do
      for _, m in ipairs(H.Pack(id:sub(1, 8), v, byVersion[v]) or {}) do RA().Send(m, "RAID") end
    end
  end)
end
-- Je demande les retouches de la soirée (entrée en raid, chargement) : une fois par minute au plus
function H.AskEdits()
  local id = H.Plans()
  if not id or not (IsInRaid and IsInRaid()) then return false end
  if session.askedAt and time() - session.askedAt < ASK_GAP then return false end
  session.askedAt = time()
  RA().Send("HQ;" .. id:sub(1, 8) .. ";" .. newest(id), "RAID")
  return true
end

--------------------------------------------------------------------------------------------------------------------
-- Annonce au chat et chuchotements (pour ceux qui n'ont pas l'addon)
--------------------------------------------------------------------------------------------------------------------
local function list(t) return table.concat(t, ", ") end
function H.AnnounceText(n)
  local _, plans = H.Plans()
  local p = plans and plans[n]
  if not p then return nil end
  local parts = { L["Soins"] .. " · " .. H.Title(n, p) }
  for _, r in ipairs(H.RaidRows(p)) do parts[#parts + 1] = r.label .. " : " .. list(r.names) end
  for _, l in ipairs(p.lines) do if (l.note or "") ~= "" then parts[#parts + 1] = l.name .. " : " .. l.note end end
  return table.concat(parts, " · ")
end
local function lineText(title, m)
  local parts = {}
  if #m.tanks > 0 then parts[#parts + 1] = L("tu soignes %s", list(m.tanks)) end
  if #m.groups > 0 then parts[#parts + 1] = L("groupe %s", list(m.groups)) end
  if #m.dispels > 0 then
    local d = {}
    for _, x in ipairs(m.dispels) do d[#d + 1] = L[H.DISPEL_LABEL[x]] end
    parts[#parts + 1] = L("tu dissipes : %s", list(d))
  end
  if m.note ~= "" then parts[#parts + 1] = m.note end
  return L("Soins · %s : %s", title, table.concat(parts, " · "))
end
-- { [prénom] = texte } pour les joueurs du plan, dans le raid, sans l'addon (pas de réponse de version)
function H.WhisperTexts(n)
  local _, plans = H.Plans()
  local p = plans and plans[n]
  local out = {}
  if not p then return out end
  for _, l in ipairs(p.lines) do
    local who = first(l.name)
    local hasAddon = false
    for name in pairs(RA().versions or {}) do if first(name) == who then hasAddon = true end end
    if not hasAddon and not same(l.name, me()) and (RA().test or rankOf(l.name) ~= nil) then
      local m = H.Mine(p, l.name)
      if m then out[l.name] = lineText(H.Title(n, p), m) end
    end
  end
  return out
end
function H.Announce(n)
  local text = H.AnnounceText(n)
  if not text or session.inEncounter then return false end
  RA().Say(text)
  return true
end
-- Demande les versions, attend 3 s, puis chuchote à chacun sa consigne
function H.Whisper(n)
  if session.inEncounter then return false end
  if not RA().test then RA().AskVersions(true) end
  C_Timer.After(RA().test and 0 or 3, function()
    for name, text in pairs(H.WhisperTexts(n)) do
      if RA().test or not SendChatMessage then ns.print("|cffece7d8" .. L["[essai]"] .. "|r " .. name .. " · " .. text)
      else for _, part in ipairs(RA().Chunks(text, 250)) do SendChatMessage(part, "WHISPER", nil, RA().WhisperName(name)) end end
    end
  end)
  return true
end
function H.InEncounter() return session.inEncounter end

--------------------------------------------------------------------------------------------------------------------
-- Événements
--------------------------------------------------------------------------------------------------------------------
ns.on("PLAYER_TARGET_CHANGED", function()
  if (InCombatLockdown and InCombatLockdown()) or (UnitAffectingCombat and UnitAffectingCombat("player")) then return end
  if UnitIsDead and UnitIsDead("target") then return end
  local _, plans = H.Plans()
  if not plans then return end
  local b = RA().BossFor("target", bossList(plans))
  local k = b and keyOf(plans[b.n])
  if k and k ~= session.targetK then session.targetK = k session.leaderK = nil changed() end
end)
ns.on("ENCOUNTER_START", function(encounterId, name)
  session.inEncounter = true
  local _, plans = H.Plans()
  if plans then
    local b = RA().BossForEncounter(not ns.secret(encounterId) and encounterId or nil, ns.str(name), bossList(plans))
    session.encounterK = b and keyOf(plans[b.n]) or nil
  end
  changed()
end)
ns.on("ENCOUNTER_END", function()
  session.inEncounter = false
  session.encounterK = nil
  changed()
end)
ns.on("PLAYER_REGEN_DISABLED", function() changed() end)
ns.on("PLAYER_REGEN_ENABLED", function() changed() end)
ns.on("GROUP_ROSTER_UPDATE", function()
  if not (IsInRaid and IsInRaid()) then session.leaderK, session.targetK, session.encounterK = nil, nil, nil end
  if C_Timer then C_Timer.After(5, function() H.AskEdits() end) end
  changed()
end)
ns.on("PLAYER_ENTERING_WORLD", function() if C_Timer then C_Timer.After(8, function() H.AskEdits() end) end end)
ns.Raid.On("HR", onHR)
ns.Raid.On("HB", onHB)
ns.Raid.On("HQ", onHQ)
