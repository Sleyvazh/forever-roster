-- Briques communes (1.9.0) du plan des soins et des notes de strat : un « type de document » par boss du raid en cours
-- (plans des soins, fiches de boss), les retouches du chef et de ses assistants partagées par les messages du raid, le
-- rattrapage de qui arrive en cours de soirée, le document montré à tout le raid par le chef, et le document affiché
-- (rencontre en cours, boss ciblé, choix du chef). Rien d'affichage ni de propre aux soins ou à la strat ici.
-- Retouches : le document retouché ENTIER, avec une version GetServerTime() ; acceptées seulement d'un chef ou d'un
-- assistant, pour mon raid, et plus récentes que ce que j'ai. Le document du site et la retouche se comparent document
-- par document (repérés par leur clé, le boss sans casse ni accents) : le plus récent l'emporte. Gardées dans la
-- sauvegarde, effacées 12 h après l'heure du raid.
-- Messages (préfixe FRoster), codes propres à chaque type : <edit>;<raid8>;<version>;<i>;<k>;<morceau> (k morceaux du texte
-- d'une retouche) ; <pick>;<raid8>;<b|p|>;<boss> (montré à tout le raid : b base, p boss, vide : boss ciblé) ;
-- <ask>;<raid8>;<ma version la plus récente> (arrivée en cours de soirée).
local _, ns = ...
local RD = {}
ns.RaidDocs = RD

local KEEP = 12 * 3600       -- retouches gardées jusqu'à 12 h après l'heure du raid (comme la compo)
local MAX_PARTS = 40         -- morceaux d'une retouche
local ASK_GAP = 60           -- une demande de retouches au plus par minute
local RELAY = 30             -- après MA demande de rattrapage : les retouches reçues sont des réponses, tant que la dernière date de moins de 30 s

local function RA() return ns.Raid end
local function first(n) return ns.Group.First(n) end
local function same(a, b) return first(a) ~= "" and first(a) == first(b) end
local function me() return (ns.text(UnitName and UnitName("player")):match("^[^%-%s]+")) or "" end
local function now() return (GetServerTime and GetServerTime()) or time() end
function RD.copy(t)
  if type(t) ~= "table" then return t end
  local out = {}
  for k, v in pairs(t) do out[k] = RD.copy(v) end
  return out
end
local copy = RD.copy
function RD.clean(s, max) return (ns.text(s):gsub("[;|\r\n]", " "):sub(1, max or 360)) end
local clean = RD.clean
-- Clé d'un document : le nom du boss sans casse, accents ni ponctuation
function RD.norm(s)
  s = ns.text(s):lower()
  for a, b in pairs({ ["é"] = "e", ["è"] = "e", ["ê"] = "e", ["à"] = "a", ["â"] = "a", ["ô"] = "o", ["î"] = "i", ["û"] = "u", ["ç"] = "c" }) do s = s:gsub(a, b) end -- nolocale
  return (s:gsub("[^%w]", ""))
end
local norm = RD.norm
-- Texte en morceaux de room octets au plus, sans couper une lettre (UTF-8)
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
-- Rang d'un joueur du raid : 2 chef, 1 assistant, 0 membre, nil absent
function RD.RankOf(name)
  for i = 1, (GetNumGroupMembers and GetNumGroupMembers() or 0) do
    local n, rank = GetRaidRosterInfo(i)
    if not ns.secret(n) and same(n, name) then return ns.secret(rank) and nil or rank end
  end
  return nil
end
local rankOf = RD.RankOf
function RD.CanEdit()
  if RA().test then return true end
  return (UnitIsGroupLeader and UnitIsGroupLeader("player")) or (UnitIsGroupAssistant and UnitIsGroupAssistant("player")) or false
end

--[[
spec = {
  label,                                 -- nom du type (journal des erreurs)
  codes = { edit, pick, ask },           -- codes de ses messages
  store, field,                          -- clé de ForeverRosterDB où garder les retouches, et champ par raid (« docs »)
  site = fn() -> raidId, docs, raidTime, -- documents du site pour le raid en cours ({ [n] = doc }, n >= 0)
  keyOf = fn(doc) -> clé,                -- "" réservé au plan de base des soins
  bossOf = fn(n, doc) -> { name, encounterId, npcIds } | nil,
  fallback = fn(docs) -> n | nil,        -- document affiché quand rien d'autre
  encode = fn(docs) -> texte, decode = fn(texte) -> docs,
  tooLong = fn() -> texte affiché quand une retouche ne tient pas en MAX_PARTS morceaux,
}
]]
function RD.New(spec)
  local D = {}
  local codes = spec.codes
  local FIELD = spec.field or "docs" -- les soins gardent « plans » (sauvegarde de 1.8)
  local function db() ForeverRosterDB[spec.store] = ForeverRosterDB[spec.store] or {} return ForeverRosterDB[spec.store] end
  local listeners = {}
  function D.OnChange(fn) listeners[#listeners + 1] = fn end
  local function changed() for _, fn in ipairs(listeners) do ns.safe(spec.label, fn) end end
  D.Changed = changed
  D.CanEdit = RD.CanEdit
  D.RankOf = RD.RankOf

  local session
  function D.ResetSession()
    session = { targetK = nil, encounterK = nil, leaderK = nil, work = nil, askedAt = nil, askedServer = nil, heard = 0, relayUntil = 0, inEncounter = false }
  end
  D.ResetSession()
  function D.Session() return session end
  function D.InEncounter() return session.inEncounter end

  local function purge()
    local t = time()
    for id, e in pairs(db()) do if (e.at or 0) > 0 and t > e.at + KEEP then db()[id] = nil end end
  end
  -- Documents du raid en cours, retouches comprises (repérées par leur clé) : raidId, { [n] = doc }, heure du raid,
  -- { [clé] = n }. Une retouche d'un document que le site n'a pas prend le numéro suivant.
  function D.Docs()
    purge()
    local id, site, at = spec.site()
    if not id or not site then return nil, nil end
    local edits = (db()[id] or {})[FIELD] or {}
    local out, byKey, maxN = {}, {}, 0
    for n, p in pairs(site) do
      local k = spec.keyOf(p)
      local e = edits[k]
      if e and (e.version or 0) > (p.version or 0) then e.n = n out[n] = e else out[n] = p end
      byKey[k] = n
      if n > maxN then maxN = n end
    end
    local extra = {}
    for k in pairs(edits) do if byKey[k] == nil then extra[#extra + 1] = k end end
    table.sort(extra)
    for _, k in ipairs(extra) do maxN = maxN + 1 edits[k].n = maxN out[maxN] = edits[k] byKey[k] = maxN end
    return id, out, at or 0, byKey
  end
  local function raid8() local id = spec.site() return id and id:sub(1, 8) end
  D.Raid8 = raid8
  local function bossList(docs)
    local list = {}
    for n, d in pairs(docs) do
      local b = spec.bossOf(n, d)
      if b then list[#list + 1] = { name = b.name, encounterId = b.encounterId, npcIds = b.npcIds, n = n } end
    end
    table.sort(list, function(a, b) return a.n < b.n end)
    return list
  end
  D.BossList = bossList

  -- Document affiché : rencontre en cours, boss ciblé (hors combat, gardé ensuite), choix du chef, sinon spec.fallback.
  -- Rend n, source ("encounter", "target", "leader", "base"), ou nil sans document.
  function D.Shown()
    local _, docs, _, byKey = D.Docs()
    if not docs or not next(docs) then return nil end
    if session.encounterK and byKey[session.encounterK] then return byKey[session.encounterK], "encounter" end
    if session.targetK and byKey[session.targetK] then return byKey[session.targetK], "target" end
    if session.leaderK and byKey[session.leaderK] then return byKey[session.leaderK], "leader" end
    return spec.fallback(docs), "base"
  end

  -- Copie de travail (chef et assistants) : { raid, docs, original, created }, remise à zéro quand le raid change
  function D.Work()
    local id, docs = D.Docs()
    if not id then return nil end
    if not session.work or session.work.raid ~= id then session.work = { raid = id, docs = {}, original = {}, created = {} } end
    return session.work, docs
  end
  function D.Working(n) local w = session.work return w and w.docs[n] or nil end
  function D.WorkDocs() local w = session.work return w and w.docs or {} end
  -- Abandonne les changements pas envoyés : ceux du document only s'il est donné (nombre), sinon tous
  function D.Discard(only)
    local w = session.work
    if w and type(only) == "number" then
      w.docs[only], w.original[only] = nil, nil
      if not next(w.docs) then session.work = nil end
    else session.work = nil end
    changed()
  end

  -- Messages d'une retouche (tests compris) ; nil si elle ne tient pas en MAX_PARTS morceaux
  function D.Pack(r8, version, docs)
    local base = codes.edit .. ";" .. r8 .. ";" .. version .. ";"
    local list = pieces(spec.encode(docs), 255 - #base - 6)
    if #list > MAX_PARTS then return nil end
    local out = {}
    for i, p in ipairs(list) do out[i] = base .. i .. ";" .. #list .. ";" .. p end
    return out
  end
  -- by : le prénom de qui a envoyé la retouche (un champ de plus dans la retouche gardée ; absent des anciennes sauvegardes)
  local function remember(id, at, docs, version, by)
    local e = db()[id] or { at = at, [FIELD] = {} }
    e.at = at
    e[FIELD] = e[FIELD] or {}
    for n, p in pairs(docs) do
      local q = copy(p)
      q.n, q.version = n, version
      if by then q.by = ns.Format.cut(ns.Format.txt((ns.text(by):match("^[^%-%s]+")) or "", 48), 24) end
      e[FIELD][spec.keyOf(q)] = q
    end
    db()[id] = e
  end
  -- Envoie la retouche en cours au raid : seulement les documents vraiment changés (differs(original, doc)) ; elle
  -- s'applique aussitôt chez moi
  -- only (nombre) : seulement ce document ; les autres restent en attente
  function D.Send(differs, only)
    local w = session.work
    local id, _, at = D.Docs()
    if not (w and id and w.raid == id) or not D.CanEdit() then return false end
    if type(only) ~= "number" then only = nil end
    local send = {}
    for n, p in pairs(w.docs) do if (only == nil or n == only) and differs(w.original[n], p) then send[n] = p end end
    -- Ce qui part (ou rien à envoyer) quitte la copie de travail ; avec only, les autres documents y restent
    local function done()
      if only == nil then session.work = nil
      else
        w.docs[only], w.original[only] = nil, nil
        if not next(w.docs) then session.work = nil end
      end
    end
    if not next(send) then done() changed() return false end
    local version = now()
    local msgs = D.Pack(id:sub(1, 8), version, send)
    if not msgs then ns.print(spec.tooLong()) return false end
    remember(id, at, send, version, me())
    done()
    session.heard = time()
    for _, m in ipairs(msgs) do RA().Send(m, "RAID") end
    changed()
    return true
  end
  -- Document montré à tout le raid (chef et assistants) : n, ou nil pour « Boss ciblé »
  function D.SetLeaderPick(n)
    local r8 = raid8()
    local _, docs = D.Docs()
    if not r8 or not D.CanEdit() then return false end
    local p = n and docs[n]
    local base = p and spec.keyOf(p) == ""
    local b = p and not base and spec.bossOf(n, p)
    session.leaderK = p and spec.keyOf(p) or nil
    session.targetK = nil -- le choix du chef passe devant le boss ciblé avant lui
    RA().Send(codes.pick .. ";" .. r8 .. ";" .. (not p and "" or base and "b" or "p") .. ";" .. (b and clean(b.name, 60) or ""), "RAID")
    changed()
    return true
  end

  -- Réception
  function D.Accept(sender, r8, version)
    if r8 ~= raid8() then return false end
    if (rankOf(sender) or 0) < 1 then return false end
    return tonumber(version) ~= nil
  end
  local rx = {}
  local function apply(version, text, sender)
    local id, docs, at, byKey = D.Docs()
    if not id then return end
    local newer = {}
    for n, p in pairs(spec.decode(text)) do
      local cur = byKey[spec.keyOf(p)]
      if version > ((cur and docs[cur] and docs[cur].version) or 0) then newer[n] = p end
    end
    -- Une réponse de rattrapage (<ask>) renvoie des retouches faites par d'autres : celui qui les relaie n'en est pas l'auteur. Le
    -- message ne dit pas qu'il est un relais (format de la 1.11.0 : un champ de plus ne serait plus lu). Seul celui qui a demandé
    -- peut être trompé (un relais d'une version que j'ai déjà est ignoré : pas plus récent), donc seule MA demande ouvre une
    -- fenêtre : les retouches reçues pendant qu'elle dure sont prises sans expéditeur. Elle dure 30 s après ma demande, et chaque
    -- retouche reçue dedans la prolonge de 30 s (une réponse en plusieurs plans passe au débit du jeu). Hors fenêtre l'expéditeur
    -- est gardé, quel que soit l'âge de la version (une retouche d'origine envoyée pendant un combat de boss part à sa fin). Limite :
    -- une réponse retenue des minutes par le combat du relayeur serait créditée à lui (un mauvais prénom, une fois, sur un plan
    -- envoyé des heures avant ; aucune donnée n'est fausse).
    -- Dans la fenêtre, une version postérieure à ma demande garde son expéditeur : version et heure de ma demande sont toutes deux
    -- l'heure du serveur (now()), et un relais ne renvoie que ce que son auteur avait avant ma demande ; une version plus récente
    -- me vient de celui qui l'a faite. Même seconde que ma demande : relais possible, pas d'expéditeur.
    local relayed = time() < session.relayUntil
    if relayed then session.relayUntil = time() + RELAY end
    if relayed and session.askedServer and version > session.askedServer then relayed = false end
    local by = (not relayed) and sender or nil
    if next(newer) then remember(id, at, newer, version, by) changed() end
  end
  local function onEdit(sender, f, _, msg)
    if same(sender, me()) then return end -- l'écho de mes propres envois : déjà appliqué
    local r8, version, i, k = f[2], tonumber(f[3]), tonumber(f[4]), tonumber(f[5])
    if not (r8 and version and i and k) or k > MAX_PARTS or i < 1 or i > k then return end
    if not D.Accept(sender, r8, version) then return end
    session.heard = time()
    local head = table.concat({ f[1], f[2], f[3], f[4], f[5] }, ";") .. ";"
    local key = first(sender) .. "\1" .. r8 .. "\1" .. version
    local e = rx[key] or { parts = {}, got = 0, k = k }
    rx[key] = e
    if not e.parts[i] then e.parts[i] = msg:sub(#head + 1) e.got = e.got + 1 end
    if e.got == e.k then
      rx[key] = nil
      apply(version, table.concat(e.parts), sender)
    end
  end
  local function onPick(sender, f)
    if f[2] ~= raid8() or (rankOf(sender) or 0) < 1 then return end
    session.leaderK = (f[3] == "b" and "") or (f[3] == "p" and norm(f[4])) or nil
    session.targetK = nil -- le choix du chef passe devant le boss ciblé avant lui
    changed()
  end
  -- Arrivée en cours de soirée : le chef répond (1 s), sinon un assistant (3 s et plus), au raid ; on se tait si une
  -- retouche vient d'être entendue
  local function newest(id)
    local v = 0
    for _, p in pairs(((db()[id] or {})[FIELD]) or {}) do if (p.version or 0) > v then v = p.version end end
    return v
  end
  local function onAsk(sender, f)
    if same(sender, me()) then return end
    local id = D.Docs()
    if not id or f[2] ~= id:sub(1, 8) then return end
    local mine, theirs = newest(id), tonumber(f[3]) or 0
    if mine <= theirs or not D.CanEdit() then return end
    local asked = time()
    local delay = (UnitIsGroupLeader and UnitIsGroupLeader("player")) and 1 or 3
    C_Timer.After(delay, function()
      if session.heard >= asked then return end
      local e = db()[id]
      if not e then return end
      -- Toutes les retouches plus récentes que les siennes, chacune avec sa version (un lot par version)
      local byVersion = {}
      for _, p in pairs(e[FIELD] or {}) do
        if (p.version or 0) > theirs then
          byVersion[p.version] = byVersion[p.version] or {}
          byVersion[p.version][spec.keyOf(p) == "" and 0 or (p.n and p.n > 0 and p.n or 1)] = p
        end
      end
      local versions = {}
      for v in pairs(byVersion) do versions[#versions + 1] = v end
      table.sort(versions)
      session.heard = time()
      for _, v in ipairs(versions) do
        for _, m in ipairs(D.Pack(id:sub(1, 8), v, byVersion[v]) or {}) do RA().Send(m, "RAID") end
      end
    end)
  end
  -- Je demande les retouches de la soirée (entrée en raid, chargement) : une fois par minute au plus
  function D.AskEdits()
    local id = D.Docs()
    if not id or not (IsInRaid and IsInRaid()) then return false end
    if session.askedAt and time() - session.askedAt < ASK_GAP then return false end
    session.askedAt = time()
    session.askedServer = now() -- même horloge que les versions des retouches (M3 : voir apply)
    session.relayUntil = time() + RELAY
    RA().Send(codes.ask .. ";" .. id:sub(1, 8) .. ";" .. newest(id), "RAID")
    return true
  end

  -- Événements
  ns.on("PLAYER_TARGET_CHANGED", function()
    if (InCombatLockdown and InCombatLockdown()) or (UnitAffectingCombat and UnitAffectingCombat("player")) then return end
    if UnitIsDead and UnitIsDead("target") then return end
    local _, docs = D.Docs()
    if not docs then return end
    local b = RA().BossFor("target", bossList(docs))
    local k = b and spec.keyOf(docs[b.n])
    if k and k ~= session.targetK then session.targetK = k session.leaderK = nil changed() end
  end)
  ns.on("ENCOUNTER_START", function(encounterId, name)
    session.inEncounter = true
    local _, docs = D.Docs()
    if docs then
      local b = RA().BossForEncounter(not ns.secret(encounterId) and encounterId or nil, ns.str(name), bossList(docs))
      session.encounterK = b and spec.keyOf(docs[b.n]) or nil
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
    if C_Timer then C_Timer.After(5, function() D.AskEdits() end) end
    changed()
  end)
  ns.on("PLAYER_ENTERING_WORLD", function()
    -- Écran de chargement : plus de rencontre en cours (esprit relâché pendant un wipe : ENCOUNTER_END n'arrive pas)
    if session.inEncounter or session.encounterK then
      session.inEncounter, session.encounterK = false, nil
      changed()
    end
    if C_Timer then C_Timer.After(8, function() D.AskEdits() end) end
  end)
  RA().On(codes.edit, onEdit)
  RA().On(codes.pick, onPick)
  RA().On(codes.ask, onAsk)
  return D
end
