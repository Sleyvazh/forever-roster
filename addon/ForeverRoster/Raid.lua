-- En raid (lot G) : messages entre addons, qui a l'addon, appel aux consommables, fiches de boss (en ciblant le boss,
-- avant le pull), butin du maître du butin (soft reserve avec bonus SR+, jets MS / OS ou libre, conseil du butin),
-- objets à remettre par échange. Tout ce qui dépend du client de Forever est protégé : sans l'API, la fonction se tait.
-- Raid d'essai (Test.lua) : RA.test remplace le raid, ses membres et les messages ; rien ne part au site ni au chat.
local _, ns = ...
local L, N = ns.L, ns.N
local RA = {}
ns.Raid = RA

local PREFIX = "FRoster"
local TRADE_WINDOW = 2 * 3600

-- Prénom seul : sans royaume (« -Royaume ») ni nom de famille de Forever (« John Poutre » → « John »)
local function short(n) return (ns.text(n):match("^[^%-%s]+")) or "" end
local function me() return UnitName("player") or "?" end
local function channel()
  if RA.test then return "RAID" end
  return (IsInRaid and IsInRaid() and "RAID") or (IsInGroup and IsInGroup() and "PARTY") or nil
end
local function refresh() if ns.UI and ns.UI.Refresh then ns.UI.Refresh() end if RA.RefreshWindows then RA.RefreshWindows() end end
local function linkFor(id) return ns.Group.linkFor(id) end
-- Lien d'un objet pour une annonce : le vrai lien ; raid d'essai (annonce dans ta fenêtre seulement) : lien d'affichage
local function sayLink(item)
  if item.link then return item.link end
  if RA.test then return ns.Group.displayLink(item.itemId, item.name, item.quality) end
  return linkFor(item.itemId)
end
local function db(key) ForeverRosterDB[key] = ForeverRosterDB[key] or {} return ForeverRosterDB[key] end
-- Comparaison de noms (boss) : casse, accents et ponctuation ignorés
local function norm(s)
  s = ns.text(s):lower()
  for a, b in pairs({ ["é"] = "e", ["è"] = "e", ["ê"] = "e", ["à"] = "a", ["â"] = "a", ["ô"] = "o", ["î"] = "i", ["û"] = "u", ["ç"] = "c", ["œ"] = "oe" }) do s = s:gsub(a, b) end -- nolocale
  return (s:gsub("[^%w]", ""))
end

-- Message découpé pour le chat (255 caractères au plus), sur les séparateurs « · »
function RA.Chunks(text, max)
  max = max or 250
  local out, cur = {}, ""
  for part in (text .. " · "):gmatch("(.-) · ") do
    local add = cur == "" and part or (cur .. " · " .. part)
    if #add > max and cur ~= "" then out[#out + 1] = cur cur = part else cur = add end
  end
  if cur ~= "" then out[#out + 1] = cur end
  return out
end
function RA.Say(text)
  if RA.test then -- raid d'essai : dans ta fenêtre de chat seulement
    for _, line in ipairs(RA.Chunks(text)) do ns.print("|cffece7d8" .. L["[essai]"] .. "|r " .. line) end
    return
  end
  local ch = channel()
  for _, line in ipairs(RA.Chunks(text)) do
    if ch and SendChatMessage then SendChatMessage(line, ch) else ns.print(line) end
  end
end
local function isLeader()
  if RA.test then return true end
  if not (IsInGroup and IsInGroup()) then return true end
  return (UnitIsGroupLeader and UnitIsGroupLeader("player")) or (UnitIsGroupAssistant and UnitIsGroupAssistant("player")) or false
end
RA.isLeader = isLeader

-- Membres du groupe de raid (ou du groupe), prénoms seuls
function RA.Members()
  if RA.test then return { unpack(RA.test.members) } end
  local out = {}
  if IsInRaid and IsInRaid() then
    for i = 1, (GetNumGroupMembers and GetNumGroupMembers() or 0) do
      local n = ns.str(GetRaidRosterInfo(i)) -- nom secret : membre ignoré
      if n then out[#out + 1] = short(n) end
    end
  else
    out[1] = me()
    for i = 1, (GetNumSubgroupMembers and GetNumSubgroupMembers() or 0) do
      local n = ns.str(UnitName("party" .. i))
      if n then out[#out + 1] = short(n) end
    end
  end
  return out
end
local function inGroup(name)
  for _, n in ipairs(RA.Members()) do if n == name then return true end end
  return false
end
local function unitFor(name)
  if IsInRaid and IsInRaid() then
    for i = 1, (GetNumGroupMembers and GetNumGroupMembers() or 0) do
      if short(GetRaidRosterInfo(i)) == name then return "raid" .. i end
    end
  end
  for i = 1, 4 do if ns.str(UnitName("party" .. i)) == name then return "party" .. i end end
  return nil
end

-- Noms pour chuchoter (1.7.7). Sur WoW Forever, chaque perso a un prénom et un nom de famille, sans royaume : le jeu écrit
-- « Prénom Nom » et joint un perso par « Prénom-Nom » ; un prénom seul ne le joint pas à coup sûr (relevé par l'addon
-- Curator, 1.13.1, et deux prénoms pareils sont possibles). L'addon garde les prénoms pour l'affichage et les données du
-- site ; au moment de chuchoter, RA.WhisperName retrouve le nom complet : dans le groupe (nom de famille de l'unité, ou
-- liste du raid), sinon le dernier nom complet vu dans un message de ce joueur ; à défaut, le prénom, comme avant.
local fullNames = {} -- [prénom] = « Prénom-Nom » vu dans un message d'addon de ce joueur
local function realmKey(s) return (ns.text(s):gsub("[%s%-]", ""):lower()) end
-- Mon royaume écrit à la place d'un nom de famille (le jeu le fait parfois à la connexion, d'après Curator 1.15.3)
local function isRealm(s)
  local r = ns.str(GetRealmName and GetRealmName())
  return r ~= nil and r ~= "" and realmKey(s) == realmKey(r)
end
-- « Prénom Nom » ou « Prénom-Nom » → « Prénom-Nom » (le nom de famille entier) ; un prénom seul (ou suivi de mon royaume) → nil
local function whisperForm(raw)
  raw = ns.str(raw)
  if not raw then return nil end
  local first, rest = raw:match("^%s*([^%s%-]+)[%s%-]+(.-)%s*$")
  if not first or rest == "" or isRealm(rest) then return nil end
  return first .. "-" .. rest
end
-- Taverne (1.10.0) : reconnaître un homonyme par son nom de famille (relais des duels, GUID, échange de l'or)
RA.WhisperForm = whisperForm
local function groupFull(first)
  local raid = IsInRaid and IsInRaid()
  local n = raid and (GetNumGroupMembers and GetNumGroupMembers() or 0) or 4
  for i = 1, n do
    local unit = (raid and "raid" or "party") .. i
    local ok, name, second = pcall(UnitName, unit)
    name, second = ok and ns.str(name), ok and ns.str(second)
    if name == first and second and second ~= "" and not isRealm(second) then return first .. "-" .. second end
    if raid then
      local w = whisperForm(GetRaidRosterInfo(i))
      if w and short(w) == first then return w end
    end
  end
  return nil
end
function RA.WhisperName(name)
  name = ns.str(name)
  if not name or name == "" then return nil end
  return whisperForm(name) or groupFull(name) or fullNames[name] or name
end
-- Nom à afficher dans une ligne du chat : « Prénom Nom » si on le connaît, sinon le prénom
function RA.DisplayName(name)
  local w = RA.WhisperName(name)
  return w and (w:gsub("%-", " ", 1)) or ns.text(name)
end

-- Raid du site en cours (le relevé, sinon le raid chargé le plus proche dans le temps) et ses données
function RA.Current()
  if RA.test then return RA.test.data end
  local e
  local log = ns.Recorder.Current()
  if log then for _, x in ipairs(ns.Group.Raids()) do if x.raid.id == log.raidId then e = x end end end
  e = e or ns.Recorder.SiteRaid(time())
  return ns.Group.RaidData(e)
end

--------------------------------------------------------------------------------------------------------------------
-- Messages entre addons (même groupe de raid ; guilde et chuchotements pour le partage des données du site, plus bas).
-- Champs séparés par « ; », 255 caractères au plus. Le jeu limite les messages d'addon par préfixe : 10 d'affilée,
-- puis 1 par seconde (au-delà, refusés ; chuchotements compris en instance), et les bloque pendant un combat de boss
-- (AddOnMessageLockdown).
-- File du raid (1.7.3) : chaque message du raid (conseil, jets, consommables, versions) passe par RA.queue. Il part tout
-- de suite si le jeu le prend ; refusé pour la limite, il repart 1 s plus tard ; bloqué, 3 s plus tard (et à la fin de
-- la rencontre) ; l'ordre est gardé. Abandonné après 15 min, ou si le jeu le refuse pour de bon (destinataire parti,
-- plus de groupe). Avant, un message refusé était perdu sans rien dire : avec un conseil de 5 et le maître du butin,
-- répondre pour 3 objets d'affilée fait 18 chuchotements, soit 8 de trop. RA.stats compte les envois (/fr partage).
-- La file de fond du partage (plus bas) attend que celle du raid soit vide, et lui laisse 6 messages de l'allocation.
--------------------------------------------------------------------------------------------------------------------
-- Partage compressé (1.7.4) : trois préfixes réservés aux morceaux SHZ de Share.lua, pour ne rien prendre à l'allocation
-- des messages du raid (10 d'affilée puis 1 par seconde, par préfixe). Une ancienne version ne les écoute pas.
local BULK = { "FRosterS1", "FRosterS2", "FRosterS3" }
local BULK_SET = {}
for i, p in ipairs(BULK) do BULK_SET[p] = i end
RA.BULK_PREFIXES = BULK
local handlers = {}
-- Enregistre le gestionnaire d'un message : fn(prénom de l'expéditeur, champs, canal, message entier, nom brut de
-- l'expéditeur). Le nom brut est celui que le jeu donne (« Prénom Nom » sur Forever) : chuchoter à ce nom, jamais au
-- prénom seul (un homonyme, ou un échec : voir RA.WhisperName)
function RA.On(code, fn) handlers[code] = fn end
local BURST, RESERVE = 10, 6 -- allocation du préfixe ; messages toujours laissés aux messages du raid
local allowance, allowanceAt = BURST, nil
local function clock() return (GetTime and GetTime()) or time() end
local function refill()
  local t = clock()
  allowanceAt = allowanceAt or t
  allowance = math.min(BURST, allowance + math.max(0, t - allowanceAt))
  allowanceAt = t
  return allowance
end
local function spend() refill() allowance = allowance - 1 end
local RESULT = (Enum and Enum.SendAddonMessageResult) or {}
local LOCKDOWN = RESULT.AddOnMessageLockdown or 11
local THROTTLED = { [RESULT.AddonMessageThrottle or 3] = true, [RESULT.ChannelThrottle or 8] = true }
local GENERAL = RESULT.GeneralError or 9
local MAX_WAIT, MAX_TRIES = 15 * 60, 3
RA.queue = {}
RA.stats = { sent = 0, retried = 0, dropped = 0 } -- messages du raid de la session : partis, renvoyés, abandonnés
-- Ce que le jeu a fait d'un envoi, d'après le dernier retour de SendAddonMessage (un code : 0 = pris ; les clients
-- d'avant 11.0 renvoient d'abord un booléen) : "ok", "lockdown" (bloqué : rencontre de boss), "throttle" (limite du
-- préfixe), "error" (erreur passagère), "refused" (destinataire parti, plus de groupe : inutile de réessayer), "gone"
-- (l'appel a levé une erreur)
local function outcome(ok, ...)
  if not ok then return "gone" end
  local n = select("#", ...)
  local res = n > 0 and (select(n, ...)) or nil
  if type(res) == "number" then
    if res == LOCKDOWN then return "lockdown" end
    if THROTTLED[res] then return "throttle" end
    if res == GENERAL then return "error" end
    if res ~= 0 then return "refused" end
  elseif res == false then return "throttle" end
  return "ok"
end
local qTimer, qFlushing = false, false
local qFlush, lowFlush, bulkFlush
local function qLater(delay)
  if qTimer then return end
  qTimer = true
  C_Timer.After(delay, function() qTimer = false qFlush() end)
end
local function qDrop(q) table.remove(q, 1) RA.stats.dropped = RA.stats.dropped + 1 end
local function qDrain()
  local q = RA.queue
  local api = (C_ChatInfo and C_ChatInfo.SendAddonMessage) or SendAddonMessage
  while #q > 0 do
    local e = q[1]
    if not api or clock() - e.at > MAX_WAIT then qDrop(q) -- trop vieux (raid fini entre-temps), ou plus d'API
    else
      if refill() < 1 then return qLater(math.max(0.25, 1 - allowance)) end
      -- Un résultat illisible (valeur cachée par le jeu) : on ne peut rien en conclure, le message est tenu pour parti
      local read, why = pcall(outcome, pcall(api, PREFIX, e.msg, e.dist, e.target))
      if not read then why = "ok" end
      if why == "lockdown" or why == "throttle" then
        if not e.again then e.again = true RA.stats.retried = RA.stats.retried + 1 end
        if why == "lockdown" then return qLater(3) end
        allowance = 0
        return qLater(1)
      elseif why == "error" then
        e.tries = (e.tries or 0) + 1
        if e.tries >= MAX_TRIES then qDrop(q)
        else
          if not e.again then e.again = true RA.stats.retried = RA.stats.retried + 1 end
          return qLater(1)
        end
      elseif why == "refused" or why == "gone" then qDrop(q)
      else
        spend()
        RA.stats.sent = RA.stats.sent + 1
        table.remove(q, 1)
      end
    end
  end
end
function qFlush()
  if qFlushing then return end
  qFlushing = true
  local ok, err = pcall(qDrain)
  qFlushing = false
  if not ok then error(err, 0) end
  if #RA.queue == 0 then -- file du raid vide : au tour des files de fond
    if lowFlush then lowFlush() end
    if bulkFlush then bulkFlush() end
  end
end
-- Envoi d'un message du raid : mis en file, parti tout de suite si le jeu le prend. Faux hors groupe (rien à qui parler).
-- Chuchotement : au nom complet (RA.WhisperName, 1.7.7). Rend aussi l'entrée de la file (accusés du conseil, plus bas).
local function send(msg, dist, target)
  local api = (C_ChatInfo and C_ChatInfo.SendAddonMessage) or SendAddonMessage
  dist = dist or channel()
  if not api or not dist then return false end
  if dist == "WHISPER" and short(target) == short(me()) then -- à soi-même : traité tout de suite
    local f = ns.Format.split(msg)
    if handlers[f[1]] then ns.safe("message", handlers[f[1]], me(), f, "WHISPER", msg, me()) end
    return true
  end
  if RA.test then return RA.test.send(msg, dist, target) end
  if dist == "WHISPER" then target = RA.WhisperName(target) or target end
  local e = { msg = msg, dist = dist, target = target, at = clock() }
  RA.queue[#RA.queue + 1] = e
  qFlush()
  return true, e
end
-- Plan des soins (1.8.0) : envoi d'un message du raid (ou chuchoté) par la même file
RA.Send = function(msg, dist, target) return send(msg, dist, target) end
-- Fin d'une rencontre, levée d'une restriction du jeu : les messages retenus repartent sans attendre le prochain essai
for _, event in ipairs({ "ENCOUNTER_END", "ADDON_RESTRICTION_STATE_CHANGED" }) do
  ns.on(event, function() qFlush() end)
end
-- Message reçu d'un joueur (raid d'essai : réponses simulées des autres addons)
function RA.Deliver(sender, msg, dist)
  local f = ns.Format.split(msg)
  if handlers[f[1]] then ns.safe("message", handlers[f[1]], sender, f, dist or "RAID", msg, sender) end
end
ns.on("PLAYER_LOGIN", function()
  local reg = (C_ChatInfo and C_ChatInfo.RegisterAddonMessagePrefix) or RegisterAddonMessagePrefix
  if reg then
    pcall(reg, PREFIX)
    for _, p in ipairs(BULK) do pcall(reg, p) end
  end
end)
-- handlers[code](expéditeur (prénom seul), champs, canal, message entier, expéditeur brut : voir RA.On)
ns.on("CHAT_MSG_ADDON", function(prefix, text, dist, sender)
  if type(text) ~= "string" then return end
  if BULK_SET[prefix] then -- morceau compressé du partage, d'un autre joueur : tel quel à Share.lua (octets quelconques)
    local who = short(sender)
    if who ~= "" and who ~= short(me()) then
      -- SHZ : le bloc de la guilde ; SJZ : celui du Journal (code inconnu des versions publiées : elles le jettent ici)
      local code = text:sub(1, 4)
      local inst = (code == "SHZ;" and ns.Share) or (code == "SJZ;" and ns.ShareJ) or nil
      if inst and inst.OnMessage then inst.OnMessage(ns.str(sender), text, dist) end
    end
    return
  end
  if prefix ~= PREFIX then return end
  -- Nom complet de l'expéditeur retenu pour lui chuchoter plus tard (RA.WhisperName)
  local full = whisperForm(sender)
  if full then fullNames[short(full)] = full end
  local f = ns.Format.split(text)
  if handlers[f[1]] then handlers[f[1]](short(sender), f, dist, text, ns.str(sender)) end
end)

--------------------------------------------------------------------------------------------------------------------
-- Partage des données du site entre joueurs (Share.lua, branché en bas de Group.lua) : SHV, SHQ, SHD, SHW
-- sur la guilde, le raid et en chuchotant (SHQ, au nom complet de l'expéditeur : celui que le jeu a donné). Ces messages de fond passent par leur propre file : après les messages du raid
-- (6 messages de l'allocation toujours laissés libres), au rythme permis (10 d'affilée puis 1 par seconde), jamais en
-- combat, et en attendant si le jeu bloque les messages d'addon (AddOnMessageLockdown) ; abandonnés après 10 min.
-- Le raid d'essai n'y touche pas (ses messages simulés passent par RA.test).
--------------------------------------------------------------------------------------------------------------------
local LOW_MAX_WAIT = 10 * 60
RA.lowQueue = {}
local lowTimer, lowFlushing = false, false
local function lowLater(delay)
  if lowTimer then return end
  lowTimer = true
  C_Timer.After(delay, function() lowTimer = false lowFlush() end)
end
local function inCombat()
  return (InCombatLockdown and InCombatLockdown()) or (UnitAffectingCombat and UnitAffectingCombat("player")) or false
end
local function lowDrain()
  local q = RA.lowQueue
  local api = (C_ChatInfo and C_ChatInfo.SendAddonMessage) or SendAddonMessage
  while #q > 0 do
    local e = q[1]
    if clock() - e.at > LOW_MAX_WAIT or not api then table.remove(q, 1) -- trop vieux (ou plus d'API) : abandonné
    else
      if #RA.queue > 0 then return lowLater(1) end -- les messages du raid d'abord
      if inCombat() then return lowLater(2) end
      if refill() < 1 + RESERVE then return lowLater(math.max(0.25, 1 + RESERVE - allowance)) end
      local ok, res = pcall(api, PREFIX, e.msg, e.dist, e.target)
      if ok and res == LOCKDOWN then return lowLater(3) end
      if ok and THROTTLED[res] then allowance = 0 return lowLater(1) end
      spend()
      table.remove(q, 1)
    end
  end
end
function lowFlush()
  if lowFlushing then return end
  lowFlushing = true
  local ok, err = pcall(lowDrain)
  lowFlushing = false
  if not ok then error(err, 0) end
end
-- Envoi d'un message du partage (≤ 255 octets) : dist "GUILD", "RAID" ou "WHISPER" (target : nom complet, royaume compris)
function RA.SendLow(msg, dist, target)
  if type(msg) ~= "string" or #msg > 255 or not dist then return false end
  if dist == "WHISPER" and not target then return false end
  local q = RA.lowQueue
  q[#q + 1] = { msg = msg, dist = dist, target = target, at = clock() }
  lowFlush()
  return true
end
ns.on("PLAYER_REGEN_ENABLED", function() lowFlush() if bulkFlush then bulkFlush() end end)

--------------------------------------------------------------------------------------------------------------------
-- Partage compressé (1.7.4) : file des morceaux SHZ, sur les trois préfixes réservés. Chaque préfixe a sa propre
-- allocation (10 d'affilée puis 1 par seconde) ; le débit total est plafonné comme le fait ChatThrottleLib, la
-- bibliothèque d'envoi des autres addons (4 000 octets d'affilée, puis 800 par seconde, 40 octets comptés en plus par
-- message), parce que trop de données d'un coup sur plusieurs préfixes peut déconnecter le joueur. Jamais en combat,
-- après les messages du raid, en attendant si le jeu bloque ; un morceau attend 10 min au plus.
--------------------------------------------------------------------------------------------------------------------
local BULK_BURST, BULK_RATE, BULK_OVERHEAD = 4000, 800, 40
RA.bulkQueue = {}
RA.bulkStats = { sent = 0, bytes = 0 } -- morceaux compressés partis dans la session, et leurs octets
local bulkTokens, bulkAt, bulkLast = {}, {}, 0
local bulkBytes, bulkBytesAt = BULK_BURST, nil
local bulkTimer, bulkFlushing = false, false
local function bulkLater(delay)
  if bulkTimer then return end
  bulkTimer = true
  C_Timer.After(delay, function() bulkTimer = false bulkFlush() end)
end
-- Un préfixe qui a encore un message d'allocation (à tour de rôle), ou nil
local function bulkPrefix(t)
  for i = 1, #BULK do
    bulkAt[i] = bulkAt[i] or t
    bulkTokens[i] = math.min(BURST, (bulkTokens[i] or BURST) + math.max(0, t - bulkAt[i]))
    bulkAt[i] = t
  end
  for k = 1, #BULK do
    local i = (bulkLast + k - 1) % #BULK + 1
    if bulkTokens[i] >= 1 then return i end
  end
  return nil
end
local function bulkDrain()
  local q = RA.bulkQueue
  local api = (C_ChatInfo and C_ChatInfo.SendAddonMessage) or SendAddonMessage
  while #q > 0 do
    local e = q[1]
    if clock() - e.at > LOW_MAX_WAIT or not api then table.remove(q, 1) -- trop vieux (ou plus d'API) : abandonné
    else
      if #RA.queue > 0 then return bulkLater(1) end -- les messages du raid d'abord
      if inCombat() then return bulkLater(2) end
      local t = clock()
      bulkBytesAt = bulkBytesAt or t
      bulkBytes = math.min(BULK_BURST, bulkBytes + math.max(0, t - bulkBytesAt) * BULK_RATE)
      bulkBytesAt = t
      local cost = #e.msg + BULK_OVERHEAD
      if bulkBytes < cost then return bulkLater(math.max(0.1, (cost - bulkBytes) / BULK_RATE)) end
      local i = bulkPrefix(t)
      if not i then return bulkLater(0.34) end
      local read, why = pcall(outcome, pcall(api, BULK[i], e.msg, e.dist))
      if not read then why = "ok" end
      if why == "lockdown" then return bulkLater(3)
      elseif why == "throttle" then bulkTokens[i] = 0 -- ce préfixe est vide côté jeu : un autre, sinon plus tard
      elseif why == "error" then
        e.tries = (e.tries or 0) + 1
        if e.tries >= MAX_TRIES then table.remove(q, 1) else return bulkLater(1) end
      elseif why == "refused" or why == "gone" then table.remove(q, 1)
      else
        bulkTokens[i], bulkBytes, bulkLast = bulkTokens[i] - 1, bulkBytes - cost, i
        RA.bulkStats.sent, RA.bulkStats.bytes = RA.bulkStats.sent + 1, RA.bulkStats.bytes + #e.msg
        table.remove(q, 1)
      end
    end
  end
end
function bulkFlush()
  if bulkFlushing then return end
  bulkFlushing = true
  local ok, err = pcall(bulkDrain)
  bulkFlushing = false
  if not ok then error(err, 0) end
end
-- Envoi d'un morceau compressé du partage (≤ 255 octets, sans octet nul) : dist "GUILD" ou "RAID"
function RA.SendBulk(msg, dist)
  if type(msg) ~= "string" or #msg > 255 or msg:find("%z") or (dist ~= "GUILD" and dist ~= "RAID") then return false end
  local q = RA.bulkQueue
  q[#q + 1] = { msg = msg, dist = dist, at = clock() }
  bulkFlush()
  return true
end
-- Message d'un autre joueur (pas l'écho des miens, renvoyés par la guilde et le raid) : le filtre se fait sur le prénom,
-- Share.lua reçoit le nom brut (ou, sans lui, le prénom) pour chuchoter à ce nom
-- SHV et SHW vont aux deux instances (chacune garde sa sorte) ; SHQ et SHD au bloc de la guilde ; SJQ et SJD (1.12.0) à celui du
-- Journal : une version publiée n'a pas de gestionnaire à ces codes, elle jette le message sans le lire
local SHARE_CODES = { SHV = { "Share", "ShareJ" }, SHW = { "Share", "ShareJ" }, SHQ = { "Share" }, SHD = { "Share" }, SJQ = { "ShareJ" }, SJD = { "ShareJ" } }
for code, targets in pairs(SHARE_CODES) do
  RA.On(code, function(sender, _, dist, msg, raw)
    if type(msg) ~= "string" or sender == "" or sender == short(me()) then return end
    local from = (type(raw) == "string" and raw ~= "") and raw or sender
    for _, name in ipairs(targets) do
      local inst = ns[name]
      if inst and inst.OnMessage then inst.OnMessage(from, msg, dist) end
    end
  end)
end

--------------------------------------------------------------------------------------------------------------------
-- Qui a l'addon (et quelle version)
--------------------------------------------------------------------------------------------------------------------
RA.versions = {}
local function versionKey(v)
  local a, b, c = ns.text(v):match("^(%d+)%.(%d+)%.?(%d*)")
  return (tonumber(a) or 0) * 10000 + (tonumber(b) or 0) * 100 + (tonumber(c) or 0)
end
function RA.AskVersions(force)
  if not channel() then return end
  if not force and RA.askedAt and time() - RA.askedAt < 30 then return end
  RA.askedAt = time()
  send("VQ")
end
-- VR;<version>;a : « a » (1.7.7) = mon addon accuse réception des réponses et votes du conseil (une ancienne version lit
-- la version seule)
handlers.VQ = function() send("VR;" .. ns.version .. ";a") end
handlers.VR = function(sender, f) RA.versions[sender] = { v = f[2] or "?", at = time(), ack = f[3] == "a" } refresh() end
-- Membres et leur version : ok, ancienne, absente (pas de réponse 5 s après la question), en attente
function RA.VersionRows()
  local rows, mine = {}, versionKey(ns.version)
  for _, n in ipairs(RA.Members()) do
    local v = n == me() and { v = ns.version } or RA.versions[n]
    local state = v and (versionKey(v.v) >= mine and "ok" or "old") or ((RA.askedAt and time() - RA.askedAt >= 5) and "none" or "wait")
    rows[#rows + 1] = { name = n, v = v and v.v, state = state }
  end
  return rows
end
local inRaid = false
ns.on("GROUP_ROSTER_UPDATE", function()
  local now = IsInRaid and IsInRaid() or false
  if now and not inRaid then C_Timer.After(3, function() RA.AskVersions() end) end
  inRaid = now
end)

--------------------------------------------------------------------------------------------------------------------
-- Consommables : appel en raid (chaque addon répond avec ses sacs), gardé avec le bilan. 1.7.9 : seulement si la guilde du
-- raid a activé le suivi (ligne U), et seulement pour les persos qui le partagent ; les autres sont à part, jamais nommés.
--------------------------------------------------------------------------------------------------------------------
-- Ce membre du raid partage-t-il ses consommables avec la guilde de ce raid ?
function RA.Shares(d, name)
  return d and d.tracking and ns.Group.Shares({ tracking = true, sharers = d.sharers }, name) or false
end
function RA.CallConsumables()
  local d = RA.Current()
  local list = d and d.consumables or {}
  if #list == 0 then ns.print(L["aucun consommable demandé pour ce raid : sur le site, page du raid, onglet Préparation."]) return false end
  if not d.tracking then ns.print(L["Suivi des consommables coupé par la guilde : l'addon ne compte rien et il n'y a pas d'appel."]) return false end
  if not channel() then ns.print(L["l'appel aux consommables se fait en groupe ou en raid."]) return false end
  local ids = {}
  for _, c in ipairs(list) do ids[#ids + 1] = c.itemId end
  RA.call = { at = time(), by = me(), ids = ids, counts = {}, open = true, raidId = d.entry.raid.id }
  for _, n in ipairs(RA.Members()) do if RA.Shares(d, n) then RA.call.counts[n] = false end end
  send("CQ;" .. table.concat(ids, ","))
  C_Timer.After(8, function() RA.CloseCall() end)
  ns.print(L["appel aux consommables lancé : réponses dans l'onglet En raid."])
  refresh()
  return true
end
handlers.CQ = function(sender, f, _, _, raw)
  -- Sans l'accord de son joueur (aucun groupe chargé ne le met dans sa ligne U) : pas de réponse ; raid d'essai : toujours
  if not RA.test and not ns.Group.SharesConsumables() then return end
  local parts = {}
  for id in ns.text(f[2]):gmatch("%d+") do
    if #parts < 30 then parts[#parts + 1] = id .. ":" .. ns.ItemCount(tonumber(id), true) end
  end
  local to = ns.str(raw)
  send("CR;" .. table.concat(parts, ","), "WHISPER", (to and to ~= "") and to or sender)
end
handlers.CR = function(sender, f)
  if not RA.call then return end
  -- Réponse d'un perso qui ne partage pas (ancien addon) : écartée, elle ne compte pas et ne part pas au site
  if not RA.Shares(RA.Current(), sender) then return end
  local c = {}
  for id, n in ns.text(f[2]):gmatch("(%d+):(%d+)") do c[tonumber(id)] = tonumber(n) end
  RA.call.counts[sender] = c
  if not RA.call.open and not RA.test then ns.Recorder.SetCall({ at = RA.call.at, by = RA.call.by, counts = RA.call.counts }) end
  refresh()
end
function RA.CloseCall()
  if not RA.call then return end
  RA.call.open = false
  if not RA.test then ns.Recorder.SetCall({ at = RA.call.at, by = RA.call.by, counts = RA.call.counts }) end
  refresh()
end
-- Résumé de l'appel : prêts, incomplets (ce qui manque), sans réponse ; à part, ceux du raid qui ne partagent pas
function RA.CallSummary()
  local d, call = RA.Current(), RA.call
  if not call or not d then return nil end
  local out = { ready = {}, missing = {}, silent = {}, private = {} }
  for _, n in ipairs(RA.Members()) do if not RA.Shares(d, n) then out.private[#out.private + 1] = n end end
  table.sort(out.private)
  local names = {}
  for n in pairs(call.counts) do names[#names + 1] = n end
  table.sort(names)
  for _, n in ipairs(names) do
    local c = call.counts[n]
    if not c then out.silent[#out.silent + 1] = n
    else
      local lacks = {}
      for _, line in ipairs(d.consumables) do
        if ns.Format.Concerns(line.target, d.roster[n]) and (c[line.itemId] or 0) < line.n then
          lacks[#lacks + 1] = (line.name ~= "" and line.name or L("objet %d", line.itemId)) .. " " .. (c[line.itemId] or 0) .. "/" .. line.n
        end
      end
      if #lacks > 0 then out.missing[#out.missing + 1] = { name = n, lacks = lacks } else out.ready[#out.ready + 1] = n end
    end
  end
  return out
end
function RA.AnnounceMissing()
  local s = RA.CallSummary()
  if not s then return end
  local parts = {}
  for _, m in ipairs(s.missing) do parts[#parts + 1] = m.name .. " (" .. table.concat(m.lacks, ", ") .. ")" end
  if #parts > 0 then RA.Say(L("Consommables manquants : %s", table.concat(parts, " · "))) end
  if #s.silent > 0 then RA.Say(L("Pas de réponse (addon absent) : %s", table.concat(s.silent, ", "))) end
  if #parts == 0 and #s.silent == 0 then RA.Say(L["Consommables : tout le monde est prêt."]) end
end

--------------------------------------------------------------------------------------------------------------------
-- Fiches de boss : en ciblant le boss, avant le pull ; fermées au début du combat. Le PNJ est appris au 1er combat.
-- En instance, le client peut cacher l'identité du PNJ ciblé (GUID et nom secrets) : pas de fiche au ciblage alors,
-- /fr boss reste possible.
--------------------------------------------------------------------------------------------------------------------
local function npcOf(unit)
  local guid = UnitGUID and UnitGUID(unit)
  local kind, id = ns.text(guid):match("^(%a+)%-%d+%-%d+%-%d+%-%d+%-(%d+)")
  if kind == "Creature" or kind == "Vehicle" then return tonumber(id) end
  return nil
end
function RA.Sheets()
  -- Notes de strat (1.9.0) : les fiches de la soirée, retouches du chef comprises
  if ns.Strat then return ns.Strat.Sheets() end
  local d = RA.Current()
  local out = {}
  for _, s in pairs(d and d.bosses or {}) do if #s.rows > 0 or #(s.strat or {}) > 0 then out[#out + 1] = s end end -- rappel seul (1.9.0)
  table.sort(out, function(a, b) return (a.name or "") < (b.name or "") end)
  return out
end
-- Boss ciblé parmi une liste { name, encounterId, npcIds } (fiches de boss, plans des soins 1.8.0) : PNJ, PNJ appris au
-- premier combat, nom de la rencontre appris, nom du boss
function RA.BossFor(unit, list)
  local npc, name = npcOf(unit), ns.str(UnitName and UnitName(unit))
  if RA.test then -- raid d'essai : n'importe quel PNJ joue Ragnaros
    if not npc then return nil end
    for _, s in ipairs(list) do if s.name == (RA.test.sheet and RA.test.sheet.name) then return s end end
    return nil
  end
  if not npc and not name then return nil end
  local learned, names = db("bossNpcs"), db("bossNames")
  for _, s in ipairs(list) do
    for _, id in ipairs(s.npcIds or {}) do if id == npc then return s end end
    if npc and s.encounterId and learned[npc] == s.encounterId then return s end
    if name and ((s.encounterId and names[s.encounterId] == name) or norm(s.name) == norm(name)) then return s end
  end
  return nil
end
-- Boss d'une rencontre (ENCOUNTER_START) parmi une liste : identifiant, sinon nom appris ou nom du boss
function RA.BossForEncounter(encounterId, name, list)
  local names = db("bossNames")
  for _, s in ipairs(list) do
    if encounterId and s.encounterId == encounterId then return s end
    if ns.str(name) and ((s.encounterId and names[s.encounterId] == name) or norm(s.name) == norm(name)) then return s end
  end
  return nil
end
function RA.SheetFor(unit)
  if RA.test then return npcOf(unit) and RA.test.sheet or nil end
  return RA.BossFor(unit, RA.Sheets())
end
-- Ce que le joueur doit faire sur ce boss (intitulés des lignes où il figure)
function RA.MyTasks(sheet, who)
  who = who or me()
  local out = {}
  -- Notes de strat (1.9.0) : avec la place dans une rotation (« Kick : 2e (après Gorrak) »)
  if ns.Strat then
    for _, t in ipairs(ns.Strat.Tasks(sheet, who)) do out[#out + 1] = ns.Strat.TaskText(t) end
    return out
  end
  for _, r in ipairs(sheet.rows) do
    for _, n in ipairs(r.names) do if n == who then out[#out + 1] = r.label ~= "" and r.label or L["ta tâche"] end end
  end
  return out
end
function RA.SheetLines(sheet, skipMine)
  if ns.Strat then return ns.Strat.Lines(sheet) end -- rotation numérotée, puis le rappel (1.9.0)
  local out = {}
  for _, r in ipairs(sheet.rows) do
    local who = table.concat(r.names, ", ")
    local value = who ~= "" and who or ""
    if r.text ~= "" then value = value ~= "" and (value .. " (" .. r.text .. ")") or r.text end
    out[#out + 1] = { label = r.label, value = value }
  end
  return out
end
function RA.AnnounceSheet(sheet)
  local parts = {}
  for _, l in ipairs(RA.SheetLines(sheet)) do parts[#parts + 1] = (l.label ~= "" and (L("%s :", l.label) .. " ") or "") .. l.value end
  RA.Say(sheet.name .. " · " .. table.concat(parts, " · "))
end
RA.dismissed = {}
ns.on("PLAYER_TARGET_CHANGED", function()
  if (InCombatLockdown and InCombatLockdown()) or (UnitAffectingCombat and UnitAffectingCombat("player")) then return end
  if UnitIsDead and UnitIsDead("target") then return end
  local s = RA.SheetFor("target")
  if not s then return end
  if RA.dismissed[s.name] and time() - RA.dismissed[s.name] < 300 then return end
  -- Cadre « Strat » activé (1.9.0) : il montre déjà la tâche, pas de bandeau en plus
  if ns.StratUI and ns.StratUI.Config().shown then return end
  if RA.ShowSheet then RA.ShowSheet(s) end
end)
-- Début du combat : la fiche se ferme ; le boss (PNJ, nom dans la langue du client) est retenu pour la suite
ns.on("ENCOUNTER_START", function(encounterId, name)
  if RA.HideSheet then RA.HideSheet() end
  if not encounterId or ns.secret(encounterId) or RA.test then return end
  local learned = db("bossNpcs")
  for i = 1, 5 do local id = npcOf("boss" .. i) if id then learned[id] = encounterId end end
  local t = npcOf("target")
  if t and UnitCanAttack and UnitCanAttack("player", "target") then learned[t] = learned[t] or encounterId end
  if ns.str(name) then db("bossNames")[encounterId] = name end
end)
ns.on("PLAYER_REGEN_DISABLED", function() if RA.HideSheet then RA.HideSheet() end end)

--------------------------------------------------------------------------------------------------------------------
-- Butin : fenêtre du maître du butin, jets (SR avec bonus, MS / OS, libre), conseil, objets à remettre
--------------------------------------------------------------------------------------------------------------------
local QUALITY = { ff8000 = 5, a335ee = 4, ["0070dd"] = 3, ["1eff00"] = 2, ffffff = 1, ["9d9d9d"] = 0 }
local function qualityOf(link) return QUALITY[(ns.text(link):match("|cff(%x%x%x%x%x%x)") or ""):lower()] or 0 end
local function itemId(link) return tonumber(ns.text(link):match("item:(%d+)")) end

function RA.IsMasterLooter()
  if RA.test then return true end
  if IsMasterLooter then local ok, r = pcall(IsMasterLooter) if ok and r ~= nil then return r and true or false end end
  if not GetLootMethod then return false end
  local method, partyIdx, raidIdx = GetLootMethod()
  if ns.secret(method) or ns.secret(partyIdx) or ns.secret(raidIdx) or method ~= "master" then return false end
  if IsInRaid and IsInRaid() then return raidIdx ~= nil and UnitIsUnit ~= nil and UnitIsUnit("raid" .. raidIdx, "player") end
  return partyIdx == 0
end

RA.items = {} -- objets proposés : { itemId, link, slot (sur le corps) ou nil (dans les sacs) }
-- Objets du corps ouvert, au-dessus du seuil de qualité du relevé (épique par défaut)
function RA.ReadLoot()
  local items, min = {}, ns.Recorder.MinQuality()
  for slot = 1, (GetNumLootItems and GetNumLootItems() or 0) do
    local link = GetLootSlotLink and GetLootSlotLink(slot)
    local id = itemId(link)
    if id and qualityOf(link) >= min then items[#items + 1] = { itemId = id, link = link, slot = slot } end
  end
  return items
end
ns.on("LOOT_OPENED", function()
  if RA.test or not RA.IsMasterLooter() then return end
  local items = RA.ReadLoot()
  if #items == 0 then return end
  -- Les objets déjà dans la liste (corps rouvert) gardent leur place ; ceux d'un autre corps remplacent la liste
  RA.items = items
  if RA.ShowLoot then RA.ShowLoot() end
end)
ns.on("LOOT_CLOSED", function() for _, it in ipairs(RA.items) do it.slot = nil end refresh() end)
ns.on("LOOT_SLOT_CLEARED", function(slot)
  for i = #RA.items, 1, -1 do if RA.items[i].slot == slot and not (RA.session and RA.session.item == RA.items[i]) then table.remove(RA.items, i) end end
  refresh()
end)
-- Objet ajouté à la main (lien), par ex. ramassé hors butin de maître : distribué ensuite par échange
function RA.AddItem(link)
  local id = itemId(link)
  if not id then return false end
  table.insert(RA.items, 1, { itemId = id, link = link })
  return true
end

-- Réservations de l'objet pour le raid en cours : { [nom] = bonus }
function RA.ReservesOf(id)
  local d = RA.Current()
  local list = d and d.reserves[id]
  if not list or #list == 0 then return nil end
  local out = {}
  for _, x in ipairs(list) do out[x.name] = x.bonus or 0 end
  return out, list
end

local parseRoll
local function rollParser()
  parseRoll = parseRoll or ns.Format.RollParser(RANDOM_ROLL_RESULT)
  return parseRoll
end
-- Jets : kind = "sr" (réservants seulement, bonus ajouté), "ms" (/roll 100), "os" (/roll 99), "free" (/roll 100, tout le monde)
function RA.StartRoll(item, kind, only)
  local eligible = nil
  if kind == "sr" then eligible = RA.ReservesOf(item.itemId) if not eligible then return false end end
  if only then -- relance entre ex æquo
    local e = {}
    for _, n in ipairs(only) do e[n] = eligible and eligible[n] or 0 end
    eligible = e
  end
  RA.session = { item = item, kind = kind, max = kind == "os" and 99 or 100, eligible = eligible, rolls = {}, ignored = {}, at = time(), reroll = only ~= nil }
  local link = sayLink(item)
  if kind == "sr" then
    local names = {}
    for n, b in pairs(eligible) do names[#names + 1] = n .. (b > 0 and (" (+" .. b .. ")") or "") end
    table.sort(names)
    if only then RA.Say(L("%s : égalité, relance entre %s · /roll 100, bonus SR+ ajouté", link, table.concat(names, ", ")))
    else RA.Say(L("%s réservé (SR) par %s · /roll 100, bonus SR+ ajouté", link, table.concat(names, ", "))) end
  elseif kind == "ms" then RA.Say(L("%s : jets en spé principale (MS) · /roll 100", link))
  elseif kind == "os" then RA.Say(L("%s : jets en spé secondaire (OS) · /roll 99", link))
  elseif only then RA.Say(L("%s : égalité, relance entre %s · /roll 100", link, table.concat(only, ", ")))
  else RA.Say(L("%s : jet libre · /roll 100", link)) end
  refresh()
  return true
end
function RA.OnRoll(name, roll, lo, hi)
  local s = RA.session
  if not s or s.kind == "council" or not name then return end
  if lo ~= 1 or hi ~= s.max then return end -- mauvais dé (ex. /roll 99 pendant les jets MS)
  if s.eligible and s.eligible[name] == nil then s.ignored[name] = s.ignored[name] or roll refresh() return end
  if s.rolls[name] then return end -- seul le premier jet compte
  local bonus = (s.kind == "sr" and s.eligible and s.eligible[name]) or 0
  s.rolls[name] = { roll = roll, bonus = bonus, total = roll + bonus }
  refresh()
end
ns.on("CHAT_MSG_SYSTEM", function(msg)
  if not RA.session then return end
  RA.OnRoll(rollParser()(msg))
end)
-- Chat caché par le jeu (pendant un combat de boss en instance) : jets et chuchotements de ce moment illisibles ;
-- dit une fois par objet au maître du butin
local function chatHidden()
  local s = RA.session
  if not s or s.chatHidden then return end
  s.chatHidden = true
  ns.print(L["le jeu cache le chat pendant un combat de boss : les jets et chuchotements de ce moment ne sont pas lus. Relance ou redemande après le combat."])
end
ns.onSecret("CHAT_MSG_SYSTEM", chatHidden)
ns.onSecret("CHAT_MSG_WHISPER", chatHidden)
-- Classement : plus haut total d'abord ; tied = ex æquo en tête (au moins 2)
function RA.Ranking(s)
  s = s or RA.session
  local list = {}
  for n, r in pairs(s and s.rolls or {}) do list[#list + 1] = { name = n, roll = r.roll, bonus = r.bonus, total = r.total } end
  table.sort(list, function(a, b) if a.total ~= b.total then return a.total > b.total end return a.name < b.name end)
  local tied = {}
  for _, x in ipairs(list) do if x.total == list[1].total then tied[#tied + 1] = x.name end end
  return list, #tied > 1 and tied or nil
end

-- Candidat du butin de maître pour ce joueur (index de GetMasterLootCandidate)
local function candidate(slot, name)
  if not GetMasterLootCandidate then return nil end
  for i = 1, 40 do
    local c = GetMasterLootCandidate(slot, i)
    if c and short(c) == name then return i end
  end
  return nil
end
local function stillThere(item)
  return item.slot and GetLootSlotLink and itemId(GetLootSlotLink(item.slot)) == item.itemId
end
-- Attribution partagée aux autres addons du raid : LG;objet;gagnant;méthode;réponse;détail;<0|1 gardé>
local function shareAward(itemId, winner, method, response, detail, kept)
  if RA.test then return end -- raid d'essai : rien ne part
  local F = ns.Format
  send("LG;" .. itemId .. ";" .. short(winner) .. ";" .. F.clean(method or ""):sub(1, 20) .. ";" .. F.clean(response or ""):sub(1, 20) .. ";"
    .. F.clean(detail or ""):sub(1, 40) .. ";" .. (kept and "1" or "0"))
end
local function hasPending(itemId)
  for _, h in ipairs(RA.Handover()) do if h.itemId == itemId and not h.winner then return true end end
  return false
end
-- Donner l'objet : par le butin de maître si le corps est ouvert, sinon il part dans les objets à remettre
-- (« gardé » pour le gagnant, sauf si c'est moi : alors c'est une attribution ordinaire)
function RA.Give(item, winner, method, response, detail)
  local link = sayLink(item)
  local idx = stillThere(item) and candidate(item.slot, winner)
  if RA.test then -- raid d'essai : le corps est « ouvert », l'objet est donné (rien n'est noté pour le site)
    RA.test.award(item, winner, method, detail, response)
  elseif idx and GiveMasterLoot then
    ns.Recorder.Award(item.itemId, winner, method, response, detail)
    shareAward(item.itemId, winner, method, response, detail, false)
    GiveMasterLoot(item.slot, idx)
  else
    local kept = winner ~= me()
    ns.Recorder.Award(item.itemId, winner, method, response, detail, kept)
    shareAward(item.itemId, winner, method, response, detail, kept)
    if hasPending(item.itemId) then RA.DropHandover(item.itemId, nil) end -- le corps est fermé : c'est cet exemplaire-là qui part
    if kept then RA.AddHandover(item, winner, method, response, detail) end
  end
  if detail and detail ~= "" then RA.Say(L("%s pour %s (%s)", link, winner, RA.DetailText(detail)))
  else RA.Say(L("%s pour %s", link, winner)) end
  for i = #RA.items, 1, -1 do if RA.items[i] == item then table.remove(RA.items, i) end end
  if RA.session and RA.session.item == item then RA.session = nil end
  refresh()
end
-- Garder l'objet (le maître du butin le prend) pour le remettre plus tard par échange
function RA.Keep(item, winner, method, response, detail)
  local idx = not RA.test and stillThere(item) and candidate(item.slot, me())
  local kept = winner and winner ~= me()
  if winner and not RA.test then
    ns.Recorder.Award(item.itemId, winner, method, response, detail, kept)
    shareAward(item.itemId, winner, method, response, detail, kept)
  end
  if idx and GiveMasterLoot then GiveMasterLoot(item.slot, idx) end
  if not idx and not RA.test and kept and hasPending(item.itemId) then RA.DropHandover(item.itemId, nil) end -- déjà dans mes sacs : l'attente devient « pour lui »
  if kept then RA.AddHandover(item, winner, method, response, detail) end
  for i = #RA.items, 1, -1 do if RA.items[i] == item then table.remove(RA.items, i) end end
  if RA.session and RA.session.item == item then RA.session = nil end
  refresh()
end
-- Attribuer selon les jets de la session en cours ; expect (confirmation, refonte du 09/11) : le gagnant montré dans le
-- dialogue, refusé si un jet arrivé entre-temps a changé le classement
function RA.AwardSession(expect)
  local s = RA.session
  if not s then return false end
  local list, tied = RA.Ranking(s)
  if #list == 0 or tied then return false end
  local w = list[1]
  if expect and w.name ~= expect then return false end
  RA.Give(s.item, w.name, s.kind == "sr" and "sr" or "roll", nil, RA.RollDetail(s, w))
  return true
end
-- Ce que fait « Donner » (dialogue de confirmation) : annonce au raid, objet donné tout de suite si le corps est ouvert,
-- sinon objet à remettre
function RA.GiveConsequence(item, winner)
  if RA.test then return L["Raid d'essai : annoncé dans ton chat seulement, rien n'est noté pour le site."] end
  if stillThere(item) and candidate(item.slot, winner) then return L["Annoncé en /raid, et l'objet lui est donné tout de suite."] end
  if winner == me() then return L["Annoncé en /raid, et noté pour toi."] end
  return L["Annoncé en /raid. Corps fermé : l'objet part dans les objets à remettre, à lui échanger."]
end
-- Détail noté avec l'objet : « 61 +20 = 81 » (SR), « MS 87 », « jet 54 », « 2 voix » (conseil). Il part au site en
-- français (données) ; affiché en jeu, il passe par RA.DetailText
function RA.RollDetail(s, w)
  if s.kind == "sr" then return w.bonus > 0 and (w.roll .. " +" .. w.bonus .. " = " .. w.total) or tostring(w.roll) end
  return (s.kind == "free" and "jet " or (s.kind:upper() .. " ")) .. w.roll -- nolocale (données du site)
end
-- Détail dans la langue de l'interface (annonce au raid)
function RA.DetailText(detail)
  detail = ns.text(detail)
  local n = detail:match("^jet (%d+)$")
  if n then return L("jet %s", n) end
  n = detail:match("^(%d+) voix$")
  if n then return n == "1" and L["1 voix"] or L("%s voix", n) end
  return detail
end

-- Objets à remettre (gardés par le maître du butin) : échange possible pendant 2 h après le ramassage
local function handoverList() return RA.test and RA.test.handover or db("handover") end
function RA.AddHandover(item, winner, method, response, detail)
  local list = handoverList()
  list[#list + 1] = { itemId = item.itemId, link = item.link, name = item.name, quality = item.quality, winner = winner, method = method, response = response, detail = detail, at = ns.Now() }
end
-- Retire de la liste un objet de ce numéro : celui du gagnant donné, sinon le plus ancien sans gagnant, sinon le plus ancien
function RA.DropHandover(itemId, partner)
  local list, pick = handoverList(), nil
  partner = partner and short(partner)
  for i, h in ipairs(list) do
    if h.itemId == itemId and partner and h.winner and short(h.winner) == partner then pick = i break end
  end
  if not pick then for i, h in ipairs(list) do if h.itemId == itemId and not h.winner then pick = i break end end end
  if not pick then for i, h in ipairs(list) do if h.itemId == itemId then pick = i break end end end
  if not pick then return false end
  table.remove(list, pick)
  return true
end
-- « Pour moi » (maître du butin) : l'objet en attente est à moi et compte dans mes objets reçus ; les autres addons le savent
function RA.Mine(entry)
  if not entry or entry.winner then return false end -- seul un objet en attente (sans gagnant) peut être « pour moi »
  if not RA.test then
    if not ns.Recorder.Mine(entry.itemId, me()) then
      ns.print(L("%s n'a pas pu être noté pour toi (introuvable dans le relevé).", entry.link or ns.Group.displayLink(entry.itemId)))
      return false
    end
    send("LM;" .. entry.itemId)
  end
  local list = handoverList()
  for i = #list, 1, -1 do if list[i] == entry then table.remove(list, i) break end end
  ns.print(L("%s noté pour toi : il compte dans tes objets reçus.", entry.link or ns.Group.displayLink(entry.itemId)))
  refresh()
  return true
end
function RA.Handover()
  local list, now = handoverList(), ns.Now()
  for i = #list, 1, -1 do if now - list[i].at > TRADE_WINDOW then table.remove(list, i) end end
  return list
end
local function bagSlotOf(id)
  local C = C_Container
  local numSlots = (C and C.GetContainerNumSlots) or GetContainerNumSlots
  local itemAt = (C and C.GetContainerItemID) or GetContainerItemID
  if not (numSlots and itemAt) then return nil end
  for bag = 0, (NUM_BAG_SLOTS or 4) do
    for slot = 1, numSlots(bag) or 0 do if itemAt(bag, slot) == id then return bag, slot end end
  end
  return nil
end
function RA.Trade(entry)
  if RA.test then return RA.test.trade(entry) end
  if not entry.winner then return false end -- objet en attente : pas de gagnant à qui l'échanger
  local unit = unitFor(entry.winner)
  if not unit then ns.print(L("%s n'est pas dans le groupe.", entry.winner)) return false end
  if CheckInteractDistance and not CheckInteractDistance(unit, 2) then ns.print(L("%s est trop loin pour échanger.", entry.winner)) return false end
  RA.trading = entry
  if InitiateTrade then InitiateTrade(unit) end
  return true
end
-- Fenêtre d'échange ouverte : l'objet est posé dans la 1re case (son nombre dans les sacs est relevé avant : TradeWatch
-- voit à la fin s'il est parti, même sans le message de fin ni le nom de l'autre joueur)
ns.on("TRADE_SHOW", function()
  local e = RA.trading
  if not e then return end
  local n = ns.ItemCount(e.itemId)
  e.before = (not ns.secret(n) and type(n) == "number") and n or nil
  local bag, slot = bagSlotOf(e.itemId)
  local pick = (C_Container and C_Container.PickupContainerItem) or PickupContainerItem
  if bag and pick and ClickTradeButton then pick(bag, slot) ClickTradeButton(1) end
end)
-- Fin de l'échange : repérée par TradeWatch.lua (le relevé, l'envoi aux autres et la ligne de chat y sont)

-- Conseil du butin : le maître du butin propose l'objet, chacun répond (BiS, Upgrade, Off-Spec, Transmo, Passer),
-- les membres du conseil votent. Réponses et votes ne sont envoyés qu'au conseil (et au maître du butin).
RA.councils = {} -- sessions vues par le conseil : [sid] = { itemId, ml, cands = { [nom] = { response, gear, note } }, votes = { [membre] = nom } }
RA.asks = {}     -- objets à qui répondre (joueur) : { sid, itemId, ml, at }
-- Intitulés des réponses (traduits à l'affichage : L[RA.RESPONSES[clé]])
local RESPONSES = { bis = N("BiS"), upgrade = N("Upgrade"), off = N("Off-Spec"), transmo = N("Transmo"), pass = N("Passer") }
RA.RESPONSES = RESPONSES
function RA.CouncilNames()
  local d = RA.Current()
  local out, seen = {}, {}
  for _, n in ipairs(d and d.council or {}) do if not seen[n] and inGroup(n) then seen[n] = true out[#out + 1] = n end end
  return out
end
local function councilTargets(ml)
  local out, seen = {}, {}
  for _, n in ipairs(RA.CouncilNames()) do if not seen[n] then seen[n] = true out[#out + 1] = n end end
  if ml and not seen[ml] then out[#out + 1] = ml end
  return out
end
function RA.IsCouncil(ml)
  for _, n in ipairs(councilTargets(ml)) do if n == me() then return true end end
  return false
end

--------------------------------------------------------------------------------------------------------------------
-- Accusés de réception du conseil (1.7.7, sur le modèle du « fil » de l'addon Curator). Ma réponse (LA) et mon vote (LV)
-- partent avec un numéro à chaque membre du conseil et au maître du butin ; son addon accuse réception (LK, sur le canal
-- du groupe, plusieurs numéros par message, 0,5 s après). Sans accusé, le message repart 5, 10, 15 puis 20 s après son
-- départ réel (tant qu'il attend dans la file du raid, l'horloge ne tourne pas) ; 20 s après le 5e envoi sans réponse
-- (70 s en tout), il est perdu pour ce destinataire. Une ligne dans le chat dit à chaque fois où il est arrivé (choix de Flo, 27/11).
-- Un addon qui ne sait pas accuser réception (VR sans « a ») reçoit le message une fois, comme avant ; un joueur dont la
-- version n'est pas connue est suivi, la question des versions part, et sans réponse 5 s après, il est compté sans
-- addon. Ordre : un destinataire ignore un numéro plus petit que le dernier lu de cet expéditeur pour la même session et
-- le même type ; un nouveau vote remplace celui qui attendait encore. Fin du conseil (LC) ou groupe quitté : on oublie.
-- Messages : LA;<session>;<réponse>;<portés>;<précision>;<n°> · LV;<session>;<candidat>;<n°> · LK;<n°>,<n°>...
-- (une ancienne version lit les premiers champs et laisse le numéro)
--------------------------------------------------------------------------------------------------------------------
local WIRE_RETRY, WIRE_SENDS, WIRE_ACK_DELAY = { 5, 10, 15, 20 }, 5, 0.5
local W = { groups = {}, byId = {}, seen = {}, acks = {}, stats = { ok = 0, lost = 0 } }
RA.wire = W
local B36 = "0123456789abcdefghijklmnopqrstuvwxyz"
local function base36(n, width)
  n = math.floor(n)
  local out = ""
  repeat
    local d = n % 36
    out = B36:sub(d + 1, d + 1) .. out
    n = math.floor(n / 36)
  until n == 0
  while width and #out < width do out = "0" .. out end
  return out
end
-- Numéro : l'heure de la machine en millisecondes (croissante, même après un /reload), puis 2 caractères au hasard
local lastStamp = 0
local function newId()
  local t = math.max(math.floor(clock() * 1000), lastStamp + 1)
  lastStamp = t
  return base36(t) .. base36(math.random(0, 1295), 2)
end
-- Partie « heure » d'un numéro, ou nil s'il est mal formé (décodée à la main : tonumber(s, 36) déborde sous Windows)
local function stampOf(id)
  if type(id) ~= "string" or not id:match("^[0-9a-z]+$") or #id < 3 or #id > 14 then return nil end
  local n = 0
  for i = 1, #id - 2 do n = n * 36 + (B36:find(id:sub(i, i), 1, true) - 1) end
  return n
end
local function idOk(id) return stampOf(id) ~= nil end
RA.WireStamp = stampOf

-- Côté destinataire : faux si ce numéro est plus ancien que le dernier lu (ou le même : déjà lu)
local function fresh(sender, kind, sid, id)
  local t = stampOf(id)
  if not t then return true end
  local key = sender .. "\1" .. kind .. "\1" .. ns.text(sid)
  local last = W.seen[key]
  if last and t <= last then return false end
  W.seen[key] = t
  return true
end
local ackArmed = false
local function flushAcks()
  ackArmed = false
  local list = W.acks
  W.acks = {}
  local cur = ""
  for _, id in ipairs(list) do
    if #cur + #id + 1 > 240 then send("LK;" .. cur) cur = "" end
    cur = cur == "" and id or (cur .. "," .. id)
  end
  if cur ~= "" then send("LK;" .. cur) end
end
local function ack(sender, id)
  if not idOk(id) or sender == me() then return end
  W.acks[#W.acks + 1] = id
  if not ackArmed then ackArmed = true C_Timer.After(WIRE_ACK_DELAY, flushAcks) end
end

-- Côté expéditeur
local function inQueue(e)
  if not e then return false end
  for _, x in ipairs(RA.queue) do if x == e then return true end end
  return false
end
local function names(list)
  local out = {}
  for _, n in ipairs(list) do out[#out + 1] = RA.DisplayName(n) end
  return table.concat(out, ", ")
end
-- Mot à chuchoter au maître du butin pour une réponse (WHISPERED, plus bas, les lit en français et en anglais)
local KEYWORD = { bis = "bis", upgrade = "up", off = "os", transmo = "transmo", pass = N("passe") }
-- La ligne du chat, une fois chaque destinataire fixé : ok (accusé reçu), lost (perdu), noack (pas d'accusé possible)
local function report(g)
  local ok, lost, un, mlLost = {}, {}, {}, false
  for _, n in ipairs(g.order) do
    local st = g.targets[n].state
    if st == "ok" then ok[#ok + 1] = n elseif st == "lost" then lost[#lost + 1] = n else un[#un + 1] = n end
    if st == "lost" and n == g.info.ml then mlLost = true end
  end
  W.stats.ok, W.stats.lost = W.stats.ok + #ok, W.stats.lost + #lost
  local i = g.info
  local link = (i.link and i.link ~= "") and i.link or linkFor(i.itemId)
  local text
  if g.kind == "LA" then -- nolocale (code du message)
    local resp = L[RESPONSES[i.response]] or i.response
    if #lost > 0 and mlLost then
      local word = KEYWORD[i.response] or i.response
      if i.response == "pass" then word = L[word] end
      text = L("Ta réponse (%s) pour %s n'est pas arrivée chez %s. Chuchote « %s » à %s, le maître du butin, pour que ta réponse soit notée.",
        resp, link, names(lost), word, RA.DisplayName(i.ml))
    elseif #lost > 0 then
      text = L("Ta réponse (%s) pour %s est arrivée chez le maître du butin, mais pas chez %s.", resp, link, names(lost))
    elseif #un == 0 then
      text = L("Ta réponse (%s) pour %s est arrivée chez tout le conseil.", resp, link)
    elseif #ok > 0 then
      text = L("Ta réponse (%s) pour %s est arrivée chez %s ; pas d'accusé de réception possible de %s (addon absent ou trop ancien).",
        resp, link, names(ok), names(un))
    else
      text = L("Ta réponse (%s) pour %s est partie, sans accusé de réception possible : addon absent ou trop ancien chez %s.", resp, link, names(un))
    end
  else
    local what = (i.cand or "") == "" and L["Ton retrait de vote"] or L("Ton vote pour %s", i.cand)
    if #lost > 0 then
      text = L("%s (%s) n'est pas arrivé chez %s : dis-le dans le chat du raid.", what, link, names(lost))
    elseif #un == 0 then
      text = L("%s (%s) est arrivé chez tout le conseil.", what, link)
    elseif #ok > 0 then
      text = L("%s (%s) est arrivé chez %s ; pas d'accusé de réception possible de %s (addon absent ou trop ancien).", what, link, names(ok), names(un))
    else
      text = L("%s (%s) est parti, sans accusé de réception possible : addon absent ou trop ancien chez %s.", what, link, names(un))
    end
  end
  if RA.test then text = L("(essai) %s", text) end
  ns.print(text)
end
local function forget(g)
  for i = #W.groups, 1, -1 do if W.groups[i] == g then table.remove(W.groups, i) end end
  if g.id then W.byId[g.id] = nil end
end
local function settled(g)
  for _, n in ipairs(g.order) do if g.targets[n].state == "wait" then return false end end
  return true
end
local function finish(g)
  if g.done then return end
  g.done = true
  forget(g)
  report(g)
  refresh()
end
-- Un envoi ; at : son heure prévue (les renvois gardent leur rythme, même si le minuteur passe un peu après). Encore dans
-- la file du raid : l'heure de départ sera prise quand il en sortira
local function fire(g, t, at)
  t.sends = t.sends + 1
  local _, e = send(g.msg, "WHISPER", t.name)
  t.q = e
  t.sentAt = not inQueue(e) and (at or clock()) or nil
end
-- Un destinataire en attente : renvoi, perdu, ou sans accusé possible (sa version le dit, ou il n'a pas répondu à la
-- question des versions)
local function step(g, t, now)
  local v = RA.versions[t.name]
  if v and not v.ack then t.state = "noack" return end
  if not v and RA.askedAt and RA.askedAt >= g.t - 30 and time() - RA.askedAt >= 5 then t.state = "noack" return end
  if inQueue(t.q) then return end -- pas encore parti (limite du jeu, combat de boss) : l'horloge attend
  t.q = nil
  t.sentAt = t.sentAt or now
  local due = t.sentAt + WIRE_RETRY[math.min(t.sends, #WIRE_RETRY)]
  if now < due then return end
  if t.sends >= WIRE_SENDS then t.state = v and "lost" or "noack" return end
  fire(g, t, due)
end
local function pump()
  local now = clock()
  for i = #W.groups, 1, -1 do
    local g = W.groups[i]
    if g then
      for _, n in ipairs(g.order) do
        local t = g.targets[n]
        if t.state == "wait" then step(g, t, now) end
      end
      if settled(g) then finish(g) end
    end
  end
end
RA.WirePump = pump
local armed, armedAt = false, 0
local function arm()
  if armed or #W.groups == 0 then return end
  armed, armedAt = true, clock()
  C_Timer.After(1, function()
    armed = false
    -- Minuteur rendu tout de suite (jeu simulé sans horloge) : pas de nouvel essai, rien ne pourrait avancer
    if clock() - armedAt < 0.5 then return end
    ns.safe(L["accusés du conseil"], pump)
    arm()
  end)
end
-- Message du conseil à suivre : kind "LA" ou "LV", msg sans numéro, targets = prénoms (moi compris : traité sur place),
-- info = { itemId, link, ml, response (LA) ou cand (LV) }
function RA.SendTracked(kind, sid, msg, targets, info)
  if kind == "LV" then -- un nouveau vote remplace celui qui attendait encore, sans ligne
    for i = #W.groups, 1, -1 do
      local o = W.groups[i]
      if o.kind == "LV" and o.sid == sid then o.done = true forget(o) end
    end
  end
  local g = { kind = kind, sid = sid, info = info or {}, targets = {}, order = {}, t = time(), id = newId() }
  g.msg = msg .. ";" .. g.id
  local unknown = false
  for _, n in ipairs(targets) do
    if short(n) == short(me()) then send(msg, "WHISPER", n)
    elseif not g.targets[n] then
      local v = RA.versions[n]
      local t = { name = n, sends = 0, state = (v and not v.ack) and "noack" or "wait" }
      if not v then unknown = true end
      g.targets[n] = t
      g.order[#g.order + 1] = n
      if t.state == "noack" then send(msg, "WHISPER", n) end -- ancienne version : une fois, comme avant
    end
  end
  if #g.order == 0 then return g end -- seul au conseil : rien à suivre
  W.groups[#W.groups + 1] = g
  W.byId[g.id] = g
  if unknown then RA.AskVersions() end
  for _, n in ipairs(g.order) do
    local t = g.targets[n]
    if t.state == "wait" and not g.done then fire(g, t) end
  end
  if settled(g) then finish(g) else arm() end
  return g
end
--------------------------------------------------------------------------------------------------------------------
-- Suivi du butin : attributions (LG), « Pour moi » (LM) et échanges (LT) partagés entre les addons du raid
--------------------------------------------------------------------------------------------------------------------
-- Qui est cru pour une attribution : le maître du butin ; s'il est inconnu, le chef de raid ou un assistant
function RA.TrustedLooter(sender)
  sender = short(sender)
  if sender == "" then return false end
  local ml = ns.Recorder.MasterLooter()
  if ml then return sender == ml end
  if IsInRaid and IsInRaid() and GetRaidRosterInfo then
    for i = 1, (GetNumGroupMembers and GetNumGroupMembers() or 0) do
      local ok, name, rank = pcall(GetRaidRosterInfo, i)
      if ok and not ns.secret(name) and not ns.secret(rank) and name and short(name) == sender then
        return type(rank) == "number" and rank >= 1
      end
    end
    return false
  end
  local unit = unitFor(sender)
  return unit ~= nil and UnitIsGroupLeader ~= nil and UnitIsGroupLeader(unit) == true
end
local TRADE_DEDUP = 60
RA.seenTrades = {} -- « objet:donneur:receveur » → { at, n } : remises déjà notées pour cet échange (60 s)
local function tradeKey(itemId, from, to) return itemId .. ":" .. short(from) .. ":" .. short(to) end
function RA.TradeKey(itemId, from, to) return tradeKey(itemId, from, to) end
local function seenCount(key)
  local seen = RA.seenTrades[key]
  if seen and ns.Now() - seen.at > TRADE_DEDUP then RA.seenTrades[key] = nil seen = nil end
  return seen and seen.n or 0
end
-- Remises déjà notées pour cette clé dans les 60 s (par le message d'un autre addon ou par mon propre échange)
function RA.TradeSeen(key) return seenCount(key) end
local function markSeen(key, n)
  local seen = RA.seenTrades[key]
  if seen then seen.n = seen.n + n else RA.seenTrades[key] = { at = ns.Now(), n = n } end
end
-- Échange fini chez moi (TradeWatch) : prévenir les autres, et noter mes remises pour ne pas les refaire à leur message
function RA.ReportTrade(itemId, from, to, n)
  itemId, n = tonumber(itemId), tonumber(n) or 1
  if RA.test or not itemId or short(from) == "" or short(to) == "" then return false end
  markSeen(tradeKey(itemId, from, to), n)
  local dist = (IsInRaid and IsInRaid() and "RAID") or (IsInGuild and IsInGuild() and "GUILD") or nil
  if not dist then return false end
  return send("LT;" .. itemId .. ";" .. short(from) .. ";" .. short(to) .. ";" .. n, dist) and true or false
end
local function fromOthers(sender) return sender ~= "" and sender ~= short(me()) end
handlers.LG = function(sender, f)
  local id, winner = tonumber(f[2]), short(f[3])
  if not fromOthers(sender) or not id or winner == "" or ns.text(f[4]) == "" or not RA.TrustedLooter(sender) then return end
  ns.Recorder.Award(id, winner, ns.text(f[4]), ns.text(f[5]), ns.text(f[6]), f[7] == "1", sender)
end
handlers.LM = function(sender, f)
  local id = tonumber(f[2])
  if not fromOthers(sender) or not id or not RA.TrustedLooter(sender) then return end
  ns.Recorder.Mine(id, sender)
end
handlers.LT = function(sender, f)
  local id, from, to, n = tonumber(f[2]), short(f[3]), short(f[4]), math.floor(tonumber(f[5]) or 1)
  if not fromOthers(sender) or not id or from == "" or to == "" or n < 1 or n > 20 then return end
  if sender ~= from and sender ~= to then return end -- seuls le donneur et le receveur rapportent leur échange
  -- par le raid comme par la guilde : les deux sont dans la présence du relevé où est l'objet (même parti du groupe depuis)
  if not ns.Recorder.Attended(from, to) then return end
  local key = tradeKey(id, from, to)
  local todo = n - seenCount(key)
  if todo <= 0 then return end
  markSeen(key, todo)
  for _ = 1, todo do
    if not ns.Recorder.Handed(id, from, to) then break end
  end
  refresh()
end

handlers.LK = function(sender, f)
  for id in ns.text(f[2]):gmatch("[0-9a-z]+") do
    local g = W.byId[id]
    local t = g and g.targets[sender]
    if t and t.state == "wait" then
      t.state = "ok"
      if settled(g) then finish(g) end
    end
  end
end
-- Conseil fini (LC) : ses messages ne servent plus ; groupe quitté : plus personne à qui parler
local function dropSession(sid)
  for i = #W.groups, 1, -1 do local g = W.groups[i] if g.sid == sid then g.done = true forget(g) end end
end
ns.on("GROUP_ROSTER_UPDATE", function()
  if RA.test or (IsInGroup and IsInGroup()) then return end
  for i = #W.groups, 1, -1 do W.groups[i].done = true end
  W.groups, W.byId, W.seen = {}, {}, {}
end)
function RA.StartCouncil(item)
  local sid = tostring(time() % 100000) .. tostring(item.itemId)
  RA.session = { item = item, kind = "council", sid = sid, rolls = {}, at = time() }
  RA.councils[sid] = { itemId = item.itemId, link = item.link, name = item.name, quality = item.quality, ml = me(), cands = {}, votes = {}, at = time() }
  -- Nom de l'objet joint (1.2) : affiché chez les autres tant que leur jeu ne connaît pas encore l'objet
  local name = item.name or (item.link and item.link:match("|h%[(.-)%]|h")) or ""
  send("LO;" .. sid .. ";" .. item.itemId .. ";" .. ns.Format.clean(name):sub(1, 80))
  RA.Say(L("%s : conseil du butin · réponds dans la fenêtre de l'addon (ou chuchote bis, up, os au maître du butin)", sayLink(item)))
  if RA.ShowCouncil then RA.ShowCouncil(sid) end
  refresh()
end
handlers.LO = function(sender, f)
  local sid, id = f[2], tonumber(f[3])
  if not sid or not id then return end
  if (f[4] or "") ~= "" and not ns.Group.names[id] then ns.Group.names[id] = f[4] end
  RA.asks[#RA.asks + 1] = { sid = sid, itemId = id, ml = sender, at = time() }
  if RA.IsCouncil(sender) then
    RA.councils[sid] = RA.councils[sid] or { itemId = id, ml = sender, cands = {}, votes = {}, at = time() }
    if RA.ShowCouncil then RA.ShowCouncil(sid) end
  end
  if RA.ShowAsk then RA.ShowAsk() end
end
-- Objets portés au même emplacement (pour comparer)
local SLOTS = {
  INVTYPE_HEAD = { 1 }, INVTYPE_NECK = { 2 }, INVTYPE_SHOULDER = { 3 }, INVTYPE_CHEST = { 5 }, INVTYPE_ROBE = { 5 }, INVTYPE_WAIST = { 6 },
  INVTYPE_LEGS = { 7 }, INVTYPE_FEET = { 8 }, INVTYPE_WRIST = { 9 }, INVTYPE_HAND = { 10 }, INVTYPE_FINGER = { 11, 12 }, INVTYPE_TRINKET = { 13, 14 },
  INVTYPE_CLOAK = { 15 }, INVTYPE_WEAPON = { 16, 17 }, INVTYPE_SHIELD = { 17 }, INVTYPE_2HWEAPON = { 16 }, INVTYPE_WEAPONMAINHAND = { 16 },
  INVTYPE_WEAPONOFFHAND = { 17 }, INVTYPE_HOLDABLE = { 17 }, INVTYPE_RANGED = { 18 }, INVTYPE_THROWN = { 18 }, INVTYPE_RANGEDRIGHT = { 18 }, INVTYPE_RELIC = { 18 },
}
function RA.Equipped(id)
  local loc = select(4, ns.ItemInfoInstant(id))
  local out = {}
  for _, slot in ipairs(SLOTS[loc or ""] or {}) do local e = GetInventoryItemID and GetInventoryItemID("player", slot) if e then out[#out + 1] = e end end
  return out
end
function RA.Respond(ask, response, note)
  local gear = table.concat(RA.Equipped(ask.itemId), ",")
  local msg = "LA;" .. ask.sid .. ";" .. response .. ";" .. gear .. ";" .. ns.Format.clean(note or ""):sub(1, 80) -- nolocale (message entre addons)
  for i = #RA.asks, 1, -1 do if RA.asks[i] == ask then table.remove(RA.asks, i) end end
  RA.SendTracked("LA", ask.sid, msg, councilTargets(ask.ml), { itemId = ask.itemId, ml = ask.ml, response = response }) -- nolocale (code)
  refresh()
end
handlers.LA = function(sender, f)
  local c = RA.councils[f[2] or ""]
  if not c or not RESPONSES[f[3] or ""] then return end
  -- Numéro (1.7.7) : déjà lu ou plus ancien, pas appliqué ; accusé dans tous les cas
  if fresh(sender, "LA", f[2], f[6]) then -- nolocale (code du message)
    local gear = {}
    for id in ns.text(f[4]):gmatch("%d+") do gear[#gear + 1] = tonumber(id) end
    c.cands[sender] = { response = f[3], gear = gear, note = f[5] or "" }
    refresh()
  end
  ack(sender, f[6])
end
-- Réponse chuchotée par un joueur sans addon (« bis », « up », « os », « transmo ») au maître du butin : mots français
-- et anglais acceptés, quelle que soit la langue du maître du butin
local WHISPERED = {
  bis = "bis", up = "upgrade", upgrade = "upgrade", upg = "upgrade",
  os = "off", off = "off", offspec = "off", ["off-spec"] = "off", ["off spec"] = "off",
  transmo = "transmo", transmog = "transmo", tmog = "transmo", xmog = "transmo",
  pass = "pass", passe = "pass", passer = "pass",
}
ns.on("CHAT_MSG_WHISPER", function(msg, sender)
  local s = RA.session
  if not s or s.kind ~= "council" then return end
  -- Casse, espaces et ponctuation finale ignorés (« Bis ! », « off spec. »)
  local r = WHISPERED[ns.text(msg):lower():gsub("^%s+", ""):gsub("[%s%.!]+$", ""):gsub("%s+", " ")]
  if r then handlers.LA(short(sender), { "LA", s.sid, r, "", "chuchoté" }) end -- nolocale (marque interne, jamais affichée)
end)
function RA.Vote(sid, cand)
  local c = RA.councils[sid]
  if not c then return end
  local v = c.votes[me()] == cand and "" or cand
  RA.SendTracked("LV", sid, "LV;" .. sid .. ";" .. v, councilTargets(c.ml), { itemId = c.itemId, link = c.link, ml = c.ml, cand = v })
end
handlers.LV = function(sender, f)
  local c = RA.councils[f[2] or ""]
  if not c then return end
  if fresh(sender, "LV", f[2], f[4]) then
    c.votes[sender] = (f[3] or "") ~= "" and f[3] or nil
    refresh()
  end
  ack(sender, f[4])
end
-- Classement du conseil (ordre du tableau) : réponse (BiS, Upgrade, Off-Spec, Transmo, Passer), puis voix, puis nom
local ORDER = { bis = 1, upgrade = 2, off = 3, transmo = 4, pass = 5 }
function RA.CouncilRanking(sid)
  local c = RA.councils[sid]
  local votes = RA.Tally(sid)
  local list = {}
  for n, x in pairs(c and c.cands or {}) do list[#list + 1] = { name = n, x = x, votes = votes[n] or 0 } end
  table.sort(list, function(a, b)
    local oa, ob = ORDER[a.x.response] or 9, ORDER[b.x.response] or 9
    if oa ~= ob then return oa < ob end
    if a.votes ~= b.votes then return a.votes > b.votes end
    return a.name < b.name
  end)
  return list
end
-- Voix par candidat, et qui a voté pour qui
function RA.Tally(sid)
  local c = RA.councils[sid]
  local n, by = {}, {}
  for voter, cand in pairs(c and c.votes or {}) do n[cand] = (n[cand] or 0) + 1 by[#by + 1] = L("%s pour %s", voter, cand) end
  table.sort(by)
  return n, by
end
function RA.AwardCouncil(sid, winner)
  local c = RA.councils[sid]
  local s = RA.session
  if not c or not s or s.sid ~= sid then return end
  local votes = RA.Tally(sid)[winner] or 0
  local cand = c.cands[winner]
  send("LC;" .. sid .. ";" .. winner)
  RA.Give(s.item, winner, "council", cand and cand.response ~= "pass" and cand.response or nil, votes .. " voix") -- détail pour le site, en français
  RA.councils[sid] = nil
end
handlers.LC = function(_, f)
  RA.councils[f[2] or ""] = nil
  dropSession(f[2] or "")
  for i = #RA.asks, 1, -1 do if RA.asks[i].sid == f[2] then table.remove(RA.asks, i) end end
  refresh()
end

return RA
