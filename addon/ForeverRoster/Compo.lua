-- Compo de raid venue du site : invitations et placement dans les groupes.
local _, ns = ...
local L = ns.L
local C = {}
ns.Compo = C

-- Fonctions du jeu cherchées au moment de l'appel (API de Retail : C_PartyInfo ; anciennes globales sinon)
local function InviteUnit(name)
  local fn = (C_PartyInfo and C_PartyInfo.InviteUnit) or _G.InviteUnit
  if fn then fn(name) end
end
local function ConvertToRaid()
  local fn = (C_PartyInfo and C_PartyInfo.ConvertToRaid) or _G.ConvertToRaid
  if fn then fn() end
end
C.InviteUnit = InviteUnit
local INVITABLE = { present = true, late = true, tentative = true, alt = true, [""] = true }

local function short(name) return name and (Ambiguate and Ambiguate(name, "none") or name:gsub("%-.*$", "")) end
local function lower(s) return s and s:lower() end

function C.Load(text)
  local raid, members = ns.Format.ParseFRR(text)
  if not raid then return false, members end
  ForeverRosterDB.compo = { raid = raid, members = members, text = text }
  return true
end

-- Une compo s'efface d'elle-même 12 h après l'heure du raid (comme l'annonce Discord) ; sans date, avec « Effacer »
C.KEEP = 12 * 3600
function C.Get()
  local c = ForeverRosterDB and ForeverRosterDB.compo
  if c and c.raid and (c.raid.time or 0) > 0 and time() > c.raid.time + C.KEEP then
    ForeverRosterDB.compo = nil
    return nil, {}
  end
  return c and c.raid, c and c.members or {}
end

function C.Clear()
  if ForeverRosterDB then ForeverRosterDB.compo = nil end
end

-- Groupe actuel : nom en minuscules → { index, subgroup, online }
function C.Roster()
  local roster, counts = {}, { 0, 0, 0, 0, 0, 0, 0, 0 }
  if IsInRaid() then
    for i = 1, GetNumGroupMembers() do
      local name, _, subgroup, _, _, _, _, online = GetRaidRosterInfo(i)
      if ns.secret(subgroup) then subgroup = nil end
      if ns.secret(online) then online = true end
      name = ns.str(name) -- nom secret : membre ignoré
      if name then
        roster[lower(short(name))] = { index = i, subgroup = subgroup, online = online }
        if subgroup then counts[subgroup] = (counts[subgroup] or 0) + 1 end
      end
    end
  else
    roster[lower(UnitName("player"))] = { index = 0, subgroup = 1, online = true }
    for i = 1, GetNumSubgroupMembers() do
      local name, online = ns.str(UnitName("party" .. i)), UnitIsConnected("party" .. i)
      if ns.secret(online) then online = true end
      if name then roster[lower(name)] = { index = 0, subgroup = 1, online = online } end
    end
  end
  return roster, counts
end

-- État de chaque membre de la compo : "ok" (bon groupe), "move" (pas le bon groupe), "missing", "bench" (non placé), "manual" (inscrit Discord)
function C.Status()
  local _, members = C.Get()
  local roster = C.Roster()
  local list = {}
  for _, m in ipairs(members) do
    local r = roster[lower(m.name)]
    local state
    if m.group == 0 then state = "bench"
    elseif r then state = (not IsInRaid() or r.subgroup == m.group) and "ok" or "move"
    elseif m.source == "discord" then state = "manual"
    else state = "missing" end
    list[#list + 1] = { m = m, state = state, online = r and r.online }
  end
  return list
end

-- Invitations : persos placés, pas encore dans le groupe ; passage en raid dès que le groupe est formé.
-- Peut inviter : seul, ou chef du groupe (ou assistant) ; sinon le dit dans le chat (aussi pour les sorties, Outings.lua)
function C.CanInvite()
  if IsInGroup() and not (UnitIsGroupLeader("player") or UnitIsGroupAssistant("player")) then
    ns.print(L["seul le chef du groupe ou un assistant peut inviter."])
    return false
  end
  return true
end

-- File des invitations qui attendent le passage en raid (une seule : la dernière demande remplace la précédente).
-- Elle s'éteint au bout de QUEUE_KEEP secondes : si personne n'a rejoint, un groupe formé plus tard pour autre chose
-- ne doit ni passer en raid ni recevoir ces invitations.
local pending, pendingAt = {}, 0
C.QUEUE_KEEP = 5 * 60
function C.ClearQueue() wipe(pending) pendingAt = 0 end
-- Invite ces persos : tout de suite ce que le groupe permet (tout en raid ; hors raid un groupe ne dépasse pas 5, donc
-- 4 joueurs au plus), le reste en file : il part après le passage en raid (GROUP_ROSTER_UPDATE, plus bas). Rend le
-- nombre d'invitations envoyées et le nombre en file. Sert à la Compo d'un raid et aux sorties à 10 places (Outings.lua).
function C.InviteQueue(names)
  wipe(pending)
  for _, name in ipairs(names) do pending[#pending + 1] = name end
  pendingAt = time()
  local sent = 0
  local room = IsInRaid() and #pending or math.max(0, 5 - math.max(1, GetNumGroupMembers()))
  for _ = 1, math.min(room, #pending) do
    InviteUnit(table.remove(pending, 1)); sent = sent + 1
  end
  -- Groupe déjà formé (2 joueurs ou plus), hors raid : le passage en raid se demande tout de suite, sans attendre
  -- qu'un invité rejoigne (un groupe de 5 n'a plus de place pour personne)
  if #pending > 0 and not IsInRaid() and GetNumGroupMembers() > 1 and UnitIsGroupLeader("player") then ConvertToRaid() end
  return sent, #pending
end
function C.Invite()
  if not C.CanInvite() then return end
  local roster = C.Roster()
  local _, members = C.Get()
  local me, manual, names = lower(UnitName("player")), {}, {}
  for _, m in ipairs(members) do
    local key = lower(m.name)
    if m.group > 0 and key ~= me and not roster[key] and INVITABLE[m.status or ""] then
      if m.source == "discord" then manual[#manual + 1] = m.name else names[#names + 1] = m.name end
    end
  end
  local sent, queued = C.InviteQueue(names)
  ns.print(queued > 0 and L("%d invitation(s) envoyée(s), %d en attente du passage en raid.", sent, queued) or L("%d invitation(s) envoyée(s).", sent))
  if #manual > 0 then ns.print(L("à inviter à la main (inscrits Discord) : %s", table.concat(manual, ", "))) end
end

ns.on("GROUP_ROSTER_UPDATE", function()
  if #pending == 0 then return end
  if time() - pendingAt > C.QUEUE_KEEP then C.ClearQueue() return end
  if not UnitIsGroupLeader("player") then return end
  if not IsInRaid() and GetNumGroupMembers() > 1 then ConvertToRaid() return end
  if IsInRaid() then
    local n = #pending
    while #pending > 0 do InviteUnit(table.remove(pending, 1)) end
    ns.print(L("raid formé : %d invitation(s) de plus.", n))
  end
end)

-- Placement : un déplacement à la fois (le jeu met à jour le raid de façon asynchrone).
local arranging, steps = false, 0
local function step()
  local roster, counts = C.Roster()
  local _, members = C.Get()
  local want = {}
  for _, m in ipairs(members) do if m.group > 0 then want[lower(m.name)] = m.group end end
  for name, g in pairs(want) do
    local r = roster[name]
    if r and r.subgroup ~= g then
      if (counts[g] or 0) < 5 then SetRaidSubgroup(r.index, g) return true end
      -- groupe plein : échange avec quelqu'un qui n'a rien à faire dans ce groupe
      for other, o in pairs(roster) do
        if o.subgroup == g and want[other] ~= g then SwapRaidSubgroup(r.index, o.index) return true end
      end
    end
  end
  return false
end

function C.Arrange()
  if not IsInRaid() then ns.print(L["il faut être en raid pour placer les groupes."]) return end
  if not (UnitIsGroupLeader("player") or UnitIsGroupAssistant("player")) then ns.print(L["il faut être chef du raid ou assistant."]) return end
  if InCombatLockdown() then ns.print(L["impossible en combat."]) return end
  arranging, steps = true, 0
  if not step() then arranging = false ns.print(L["les groupes sont déjà bons."]) end
end

ns.on("GROUP_ROSTER_UPDATE", function()
  if not arranging then return end
  steps = steps + 1
  if InCombatLockdown() or steps > 80 then arranging = false ns.print(L["placement interrompu."]) return end
  -- petit délai : laisse le jeu terminer le déplacement précédent
  C_Timer.After(0.2, function()
    if arranging and not step() then arranging = false ns.print(L["groupes placés."]) end
    if ns.UI and ns.UI.RefreshCompo then ns.UI.RefreshCompo() end
  end)
end)
