-- Taverne (death roll et jetons, 1.10.0) : le moteur pur (TavernCore.lua) branché au jeu. Ici : messages d'addon (TV*, par
-- les files de Raid.lua), /roll lus dans le chat, sauvegarde commune au compte, horloges, accord du jeu (combat, rencontre
-- de boss, chat caché), soldes tirés des données du site (TB, TC), lignes DL du bloc FRC du perso connecté, perte confiée
-- à un officier (TVL à la guilde, TVK en retour), carnet de l'or (« Payer » ouvre l'échange et pose la somme : l'addon ne
-- déplace jamais d'or) et « Prévenir » (zone de saisie du chat ouverte, texte prêt : rien n'est envoyé). TavernUI.lua
-- dessine. Spec : docs/superpowers/specs/2026-12-14-taverne-design.md ; messages : docs/addon-format.md (« Taverne »).
--
-- Sauvegarde ForeverRosterDB.tavern, une pour le compte :
--   moteur (TavernCore) : cur (duel en cours ou dernier duel), ledger (registre ; à la fin d'un duel en jetons, Tavern.lua
--     y ajoute group, loserGuid, winnerGuid pour la ligne DL), heard (TVL entendus), seen (défis vus), seq ;
--   debts : carnet de l'or, { id, who (prénom), to (nom pour chuchoter), copper, owe (vrai : je dois), at, paid, paidAt } ;
--   confided[duel] = { by, at } : ma perte en jetons confiée à cet officier (TVK) ;
--   relayed[duel] = { group, line, name, from, got } : pertes des autres que je relaie, officier (Relay.lua) ;
--   opts : receive, spectate, sound, oldMenu (nil : valeur par défaut, vraie).
-- Le perdant confirme seul : sa ligne DL reste dans son bloc FRC (comptée dans l'empreinte du perso) jusqu'à ce que l'accusé
-- du site (TC) liste le duel, ou 14 jours (unconfirmed) ; jamais oubliée au Ctrl+C ni à l'accusé de l'appli. Sans l'appli,
-- il annonce aussi sa perte à la guilde (TVL : à la fin, à la connexion 40 à 60 s après si elle n'est pas confiée ou l'est
-- depuis plus de 6 h, et à l'annonce d'un relais RLY) ; un officier avec l'appli la relaie (Relay.lua) et répond TVK.
local _, ns = ...
local L, N = ns.L, ns.N
local Core = ns.TavernCore
local T = {}
ns.Tavern = T

local RECONFIDE = 6 * 3600 -- perte confiée depuis plus longtemps, toujours pas comptée : de nouveau à la connexion
local RLY_GAP = 60         -- RLY entendu : renvoi au plus une fois par minute
local MAX_LINES = 50       -- lignes DL au plus par bloc (le site n'en lit pas plus)
local MAX_TVL = 10         -- TVL renvoyés au plus d'un coup
local MAX_DEBTS = 50       -- dettes gardées (les plus anciennes réglées sortent d'abord)
local HIDDEN = 60          -- chat caché par le jeu : noté 60 s après le dernier message illisible (raison d'un jet pas vu)
local PAY_WINDOW = 60      -- « Payer » : la somme est posée si l'échange avec ce joueur s'ouvre dans la minute
local ACTIVE = { invited = true, waiting = true, rolling = true }
local TICKING = { waiting = true, invited = true, start = true, resume = true } -- événements qui lancent le Tick
local DEFAULTS = { receive = true, spectate = true, sound = true, oldMenu = true }
local WHY = { login = N("connexion"), relay = N("relais annoncé") }

--------------------------------------------------------------------------------------------------------------------
-- Outils
--------------------------------------------------------------------------------------------------------------------
-- Prénom seul, casse gardée (« Gorrak Martel », « Gorrak-Forever EU » → Gorrak) : comme le moteur ; valeur secrète : ""
local function short(name) return Core.Short(ns.text(name)) end
local function first(name) return ns.Group.First(name) end
local function me() return short(UnitName and UnitName("player")) end
local function serverTime() return ns.Group.Now() end
local function after(sec, fn)
  if C_Timer and C_Timer.After then C_Timer.After(sec, fn) else fn() end
end
local function jitter(a, b) return (ns.Share and ns.Share.Jitter) and ns.Share.Jitter(a, b) or a end
-- Appel protégé d'une fonction du jeu : vrai seulement pour une réponse lisible et vraie
local function yes(fn, ...)
  if type(fn) ~= "function" then return false end
  local ok, r = pcall(fn, ...)
  return ok and not ns.secret(r) and r and true or false
end
local function num(fn, ...)
  if type(fn) ~= "function" then return nil end
  local ok, r = pcall(fn, ...)
  if not ok or ns.secret(r) then return nil end
  return tonumber(r)
end
local function appHere() return ns.Companion ~= nil and ns.Companion.Active() end
-- Journal du partage (Share.lua, fenêtre /fr partage) : une ligne traduite
local function note(fmt, ...)
  if not (ns.Share and ns.Share.Log) then return end
  local ok, text = pcall(L, fmt, ...)
  ns.Share.Log(ok and text or fmt)
end
local function cleanGuid(v)
  v = ns.str(v)
  if v and #v <= 80 and v:match("^Player%-%d+%-%x+$") then return v end
  return ""
end
local function myGuid()
  if type(UnitGUID) ~= "function" then return "" end
  local ok, v = pcall(UnitGUID, "player")
  return ok and cleanGuid(v) or ""
end

-- Horloge des délais : heure du serveur (GetServerTime) au premier appel, puis les fractions de GetTime. À la même échelle
-- que l'heure écrite dans les duels : les délais sauvegardés tiennent après un /reload (à une seconde près).
local base
local function now()
  local gt = num(GetTime)
  if not gt then return serverTime() end
  if not base then base = serverTime() - gt end
  return base + gt
end

--------------------------------------------------------------------------------------------------------------------
-- Sauvegarde, réglages, données du site
--------------------------------------------------------------------------------------------------------------------
function T.Store()
  if type(ForeverRosterDB.tavern) ~= "table" then ForeverRosterDB.tavern = {} end
  local s = ForeverRosterDB.tavern
  for _, k in ipairs({ "debts", "confided", "relayed", "opts" }) do if type(s[k]) ~= "table" then s[k] = {} end end
  return s
end
-- Options › Taverne : receive (recevoir les défis), spectate (voir les duels de la guilde à côté), sound, oldMenu (clic droit
-- par l'ancienne méthode) ; toutes vraies par défaut ; SetOpt(key, nil) remet la valeur par défaut
function T.Opt(key)
  local v = T.Store().opts[key]
  if v == nil then return DEFAULTS[key] end
  return v
end
function T.SetOpt(key, value) T.Store().opts[key] = value end

local function guildName()
  if type(GetGuildInfo) ~= "function" then return nil end
  local ok, name = pcall(GetGuildInfo, "player")
  return ok and ns.str(name) or nil
end
-- Mon prénom dans le groupe : ligne M (persos du groupe), sinon (bloc sans M) les prénoms de TB
local function hasMe(g, key)
  if g.members then
    for _, m in ipairs(g.members) do if first(m) == key then return true end end
    return false
  end
  for n in pairs(g.tavern.players or {}) do if first(n) == key then return true end end
  return false
end
-- Groupe chargé à Taverne allumée (TB) dont je suis ; plusieurs : celui qui porte le nom de ma guilde, sinon le premier
function T.Group()
  local key, list = first(UnitName and UnitName("player")), {}
  if key == "" then return nil end
  for _, g in ipairs(ns.Group.List()) do if type(g.tavern) == "table" and hasMe(g, key) then list[#list + 1] = g end end
  if #list > 1 then
    local guild = guildName()
    for _, g in ipairs(list) do if guild and g.name == guild then return g end end
  end
  return list[1]
end
local function tavern()
  local g = T.Group()
  return g and g.tavern, g
end
-- Accusé du site pour les soldes (Core.MyBalance, Core.Others) : TC, et le début de la saison (TB) : un duel d'avant n'y
-- compte plus
local function ackOf(tv) return { counted = tv.counted or {}, refused = tv.refused or {}, since = tv.since, seasonStart = tv.seasonStart } end

--------------------------------------------------------------------------------------------------------------------
-- Moteur
--------------------------------------------------------------------------------------------------------------------
local engine, restored, ticker
local boss, hiddenAt = false, nil
local listeners = {}
-- Changements pour l'interface : fn(event, x), événements du moteur (waiting, invited, start, roll, struck, unseen, end,
-- settled, contested, cancelled, resume, ledger, heard, watch, oversize) et de Tavern.lua (debts, confided, data)
function T.Listen(fn) listeners[#listeners + 1] = fn end
local function emit(event, x) for _, fn in ipairs(listeners) do ns.safe(N("taverne"), fn, event, x) end end

-- Tick du moteur chaque seconde, seulement pendant un duel ou un défi lancé (moteur « occupé »)
local function stopTicker()
  if ticker and ticker.Cancel then ticker:Cancel() end
  ticker = nil
end
local function tick()
  if not engine then return stopTicker() end
  engine:Tick()
  if not engine:busy() then stopTicker() end
end
local function startTicker()
  if ticker or not engine or not engine:busy() or not (C_Timer and C_Timer.NewTicker) then return end
  ticker = C_Timer.NewTicker(1, function() ns.safe(N("taverne"), tick) end)
end

-- Pas de duel en combat ni pendant une rencontre de boss ; un défi reçu avec « Recevoir les défis » coupé : refusé (off).
-- Codes pour l'interface : combat, boss, off. 1.10.1 : un message système caché par le jeu (champ de bataille) ne bloque
-- plus le défi : si les jets eux-mêmes sont cachés, le duel s'annule sans perte (jet pas vu) et T.ChatHidden() le dit.
local function inCombat() return yes(InCombatLockdown) or yes(UnitAffectingCombat, "player") end
function T.ChatHidden() return hiddenAt ~= nil and now() - hiddenAt < HIDDEN end
function T.CanDuel(phase)
  if inCombat() then return false, "combat" end
  if boss or yes(IsEncounterInProgress) then return false, "boss" end
  if phase == "receive" and not T.Opt("receive") then return false, "off" end
  return true
end

-- Soldes. Le mien : solde du site (TB) + mes duels pas encore comptés + versements passés (Core.MyBalance). Ceux des autres :
-- solde du site + pertes annoncées par leur perdant (TVL) pas encore comptées + versements passés. nil : pas dans TB,
-- prénom en double (« ? »), un de mes persos, ou Taverne coupée.
-- Seulement les duels de ce groupe (registre commun au compte : un autre perso peut jouer dans une autre guilde à Taverne) ;
-- une entrée sans groupe connu compte (gain entendu avant d'en avoir un)
local function myBalance(tv, p, gid)
  local ledger = {}
  for _, e in ipairs(engine and engine.store.ledger or {}) do if e.group == nil or e.group == gid then ledger[#ledger + 1] = e end end
  return Core.MyBalance(tv.list[p.i].balance, tv.nextGrant, ledger, ackOf(tv), serverTime())
end
local function balances(tv)
  local list = Core.Others(tv.list, engine and engine:Heard() or {}, ackOf(tv))
  local grants = Core.WEEKLY * Core.Grants(tv.nextGrant, serverTime())
  for _, e in ipairs(list) do e.balance = e.balance + grants end
  return list
end
local function tokens(name)
  local tv, g = tavern()
  if not (tv and tv.players and tv.list) then return nil end
  local my = me()
  local mine = tv.players[my]
  if mine and (mine.dup or not tv.list[mine.i]) then mine = nil end
  local n = name and short(name) or my
  if n == my then return mine and myBalance(tv, mine, g.id) or nil end
  local p = tv.players[n]
  if not p or p.dup or not tv.list[p.i] or (mine and p.i == mine.i) then return nil end
  return balances(tv)[p.i].balance
end

local function send(msg, dist, target)
  if dist == "GUILD" then return ns.Raid.SendLow(msg, "GUILD") end
  return ns.Raid.Send(msg, "WHISPER", target) -- file prioritaire, avec nouvel essai ; au nom complet (RA.WhisperName)
end

local function entryOf(id)
  for _, e in ipairs(ForeverRosterDB.tavern and ForeverRosterDB.tavern.ledger or {}) do if e.id == id then return e end end
end

-- Nom complet « Prénom-Nom » (nom de famille de Forever), ou nil : prénom seul, royaume, valeur secrète (RA.WhisperForm)
local function fullForm(name, surname)
  name, surname = ns.str(name), ns.str(surname)
  if not name then return nil end
  if surname and surname ~= "" and not name:find("[%s%-]") then name = name .. "-" .. surname end
  local w = ns.Raid.WhisperForm and ns.Raid.WhisperForm(name)
  return w and w:lower() or nil
end

-- GUID d'un perso pour la ligne DL : le mien ; sinon, dans la liste de guilde relevée (Guild.lua), le membre de ce nom
-- complet quand on le connaît (full : nom donné au défi ou par le jeu ; un membre de ce prénom d'un autre nom de famille,
-- seulement : vide, jamais le GUID d'un homonyme), ou le seul membre à ce prénom ; sinon vide (jamais le GUID d'un de mes
-- persos : l'adversaire n'en est pas un, et un GUID faux fait refuser le duel par le site)
local function guidOf(name, full)
  local key = first(name)
  if key == "" then return "" end
  if key == first(UnitName and UnitName("player")) then return myGuid() end
  local gd = ns.Guild and ns.Guild.Current and ns.Guild.Current()
  local want = full and fullForm(full)
  local found, n, other = nil, 0, false
  for _, m in ipairs(gd and gd.roster and gd.roster.members or {}) do
    if m.key == key then
      local mf = want and fullForm(m.name)
      if mf and mf == want then return cleanGuid(m.guid) end
      if mf then other = true end
      found, n = m, n + 1
    end
  end
  if other then return "" end
  if n == 1 then return cleanGuid(found.guid) end
  return ""
end

-- Carnet de l'or : une dette par duel en or réglé (perdu : je dois ; gagné : il me doit)
local function addDebt(d)
  local st = T.Store()
  for _, x in ipairs(st.debts) do if x.id == d.id then return end end
  local debt = { id = d.id, who = d.opp, to = d.to, copper = d.stake * 10000, owe = d.result == "lost" or nil, at = serverTime() }
  st.debts[#st.debts + 1] = debt
  while #st.debts > MAX_DEBTS do
    local drop = 1
    for i, x in ipairs(st.debts) do if x.paid then drop = i break end end
    table.remove(st.debts, drop)
  end
  emit("debts", debt)
end

-- Duel réglé : en jetons, l'entrée du registre garde son groupe et les GUID (ligne DL) ; en or, la dette
local function onSettled(d)
  if d.kind == "j" then
    local e = entryOf(d.id)
    if e and not e.group then
      local g = T.Group()
      e.group = g and g.id or nil
      -- l'adversaire : le nom donné au défi, ou le nom brut de l'expéditeur (« Gorrak-Martel ») ; le mien : mon GUID
      e.loserGuid = guidOf(e.loser, e.loser == d.opp and d.to)
      e.winnerGuid = guidOf(e.winner, e.winner == d.opp and d.to)
    end
  elseif d.kind == "o" and (d.result == "won" or d.result == "lost") then
    addDebt(d)
  end
end

-- Gain confirmé par le TVL du perdant, sans duel en cours chez moi (entrée créée par le moteur) : rangé dans mon groupe
local function onHeard(rec)
  local e = type(rec) == "table" and rec.winner == me() and entryOf(rec.id)
  if e and e.kind == "j" and not e.group then
    local g = T.Group()
    e.group = g and g.id or nil
  end
end

local function changed(event, x)
  if event == "settled" then ns.safe(N("taverne"), onSettled, x) end
  if event == "heard" then ns.safe(N("taverne"), onHeard, x) end
  if event == "oversize" then note(N("Taverne : message de plus de 255 octets, pas envoyé (%s)."), tostring(x):sub(1, 12)) end
  if TICKING[event] then startTicker() end
  emit(event, x)
end

-- Le moteur, créé au premier besoin (au plus tard à la connexion). Un duel encore en cours joué par un autre perso du
-- compte (connexion avec un autre perso) est annulé ici, sans perte.
function T.Engine()
  if engine then return engine end
  if type(ForeverRosterDB) ~= "table" then return nil end
  local my = me()
  if my == "" then return nil end
  local st = T.Store()
  local d = st.cur
  if type(d) == "table" and d.a ~= my and d.b ~= my and (ACTIVE[d.state] or (d.state == "finished" and not d.settled)) then
    d.state, d.reason, d.unseen, d.waitEnd = "cancelled", "reload", {}, nil
  end
  engine = Core.New({ me = my, now = now, serverTime = serverTime, send = send, store = st, changed = changed,
    canDuel = T.CanDuel, tokens = tokens })
  return engine
end

-- Tests (wow_sim.lua) : comme un /reload, le moteur et l'état de la session sont oubliés ; la sauvegarde reste
function T.Reset()
  stopTicker()
  engine, restored, base, boss, hiddenAt = nil, false, nil, false, nil
  T.paying, T.trade, T.closing, T.relayHeardAt = nil, nil, nil, nil
end

--------------------------------------------------------------------------------------------------------------------
-- Pour l'interface : soldes, classement, duels pas encore comptés, état d'un duel
--------------------------------------------------------------------------------------------------------------------
-- Mon solde (name nil, ou mon prénom), ou celui d'un autre joueur ; nil sans jetons avec lui
function T.Tokens(name)
  if not T.Engine() then return nil end
  return tokens(name)
end
-- Pourquoi je n'ai pas de jetons (onglet) : off (aucun groupe à Taverne allumée dont je suis : coupée, ou données du site
-- pas chargées), dup (mon prénom marqué « ? » : porté par un autre joueur), missing (TB sans moi : joueurs coupés par la
-- taille du bloc, ou données d'avant mon arrivée) ; nil : j'en ai
function T.NoTokens()
  local tv = tavern()
  if not (tv and tv.players and tv.list) then return "off" end
  local mine = tv.players[me()]
  if mine and mine.dup then return "dup" end
  if not (mine and tv.list[mine.i]) then return "missing" end
  return nil
end
-- Classement de la saison (10 premiers et ma place) : joueurs avec au moins un duel en jetons ; ma ligne a mon solde en jeu
function T.Ranking()
  local tv, g = tavern()
  if not (tv and tv.list and T.Engine()) then return {}, nil end
  local list, my = balances(tv), me()
  local mine = tv.players and tv.players[my]
  if mine and not mine.dup and list[mine.i] then list[mine.i].balance = myBalance(tv, mine, g.id) end
  return Core.Rank(list, my)
end
-- Duels en jetons pas encore comptés par le site (won, lost, pending), du plus récent au plus ancien : entrées du registre
function T.Pending()
  local out = {}
  if not T.Engine() then return out end
  for _, e in ipairs(engine:Ledger()) do
    if e.kind == "j" and (e.state == "lost" or e.state == "won" or e.state == "pending") then out[#out + 1] = e end
  end
  return out
end
function T.Confided(id) return T.Store().confided[id] end
-- TVL entendu (et vérifié par le moteur) pour ce duel, ou nil : relais d'officier (Relay.lua)
function T.HeardLoss(id)
  if not T.Engine() then return nil end
  return engine.store.heard[id]
end
-- État d'un duel du registre, en clair (onglet Taverne)
function T.StateText(e)
  local s = type(e) == "table" and e.state
  if s == "lost" then
    if e.r2 then return L["pas ajouté au solde"] end
    if appHere() then return L["part au site par ton appli"] end
    local c = T.Store().confided[e.id]
    if type(c) == "table" and c.by then return L("confié à %s", c.by) end
    return L["en attente d'un officier ou de ton export"]
  elseif s == "won" then return e.r2 and L["pas ajouté au solde"] or L["gagné, en attente du site"]
  elseif s == "pending" then return L["en attente de la confirmation du perdant"]
  elseif s == "counted" then return L["compté par le site"]
  elseif s == "refused" then return L["refusé par le site"]
  elseif s == "unconfirmed" then return L["pas confirmé"]
  elseif s == "contested" then return L["contesté"] end
  return ""
end

--------------------------------------------------------------------------------------------------------------------
-- Remontée au site : lignes DL, accusé, perte confiée à un officier
--------------------------------------------------------------------------------------------------------------------
-- Lignes DL du bloc FRC du perso connecté (Export.lua) : mes pertes en jetons pas encore comptées (tous mes persos), les
-- plus anciennes d'abord, puis celles que je relaie (officier, Relay.lua) ; 50 au plus. Tables de champs, comme les
-- lignes V de Relay.Lines.
function T.Lines()
  local out = {}
  if T.Engine() then
    local g = T.Group()
    local list = engine:Ledger()
    for i = #list, 1, -1 do
      local e = list[i]
      local gid = e.group or (g and g.id)
      if #out < MAX_LINES and e.kind == "j" and e.state == "lost" and gid then out[#out + 1] = ns.Format.split(Core.DuelLine(gid, e)) end
    end
  end
  if ns.Relay and ns.Relay.DuelLines then
    for _, l in ipairs(ns.Relay.DuelLines()) do if #out < MAX_LINES then out[#out + 1] = l end end
  end
  return out
end

-- Données du site chargées (Group.lua, et à la connexion) : accusé (TC) appliqué au registre, pertes relayées comptées
-- oubliées ; sans faire repartir le perso connecté (une ligne DL retirée change son empreinte : Export.Quietly)
function T.OnGroups()
  if not T.Engine() then return end
  local tv = tavern()
  ns.Export.Quietly(ns.charDB(), function()
    if tv then engine:SetAck(tv.counted, tv.refused, tv.since) end
    if ns.Relay and ns.Relay.DuelAcks then ns.Relay.DuelAcks() end
  end)
  local st = T.Store()
  for id in pairs(st.confided) do
    local e = entryOf(id)
    if not (e and e.state == "lost") then st.confided[id] = nil end
  end
  emit("data")
end

-- Mes pertes en jetons à annoncer de nouveau : celles du perso connecté (TVL : l'expéditeur est le perdant), pas encore
-- comptées, pas confiées (à la connexion : ou confiées depuis plus de 6 h)
local function toConfide(reason)
  local my, t, st, out = me(), serverTime(), T.Store(), {}
  for _, e in ipairs(engine:Ledger()) do
    local c = st.confided[e.id]
    if e.kind == "j" and e.state == "lost" and e.loser == my
      and (type(c) ~= "table" or (reason == "login" and t - (tonumber(c.at) or 0) > RECONFIDE)) then out[#out + 1] = e end
  end
  return out
end
-- TVL sur la guilde, sans l'appli ici (avec elle, la ligne DL part par l'appli) ; 10 au plus. Renvoie le nombre envoyé.
function T.ConfidePending(reason)
  if appHere() or not yes(IsInGuild) or not T.Engine() then return 0 end
  local n = 0
  for _, e in ipairs(toConfide(reason)) do
    if n >= MAX_TVL then break end
    if ns.Raid.SendLow(Core.LossMessage(e), "GUILD") then n = n + 1 end
  end
  if n > 0 then note(N("TVL envoyé sur GUILD (%s) : %d duel(s) perdu(s) pas encore compté(s)."), L[WHY[reason] or WHY.login], n) end
  return n
end

-- RLY entendu (Relay.lua) : un officier transmet pour ces groupes ; mes pertes pas encore confiées de mon groupe à Taverne
-- repartent 2 à 6 s après, au plus une fois par minute
function T.OnRelayHeard(name, groups)
  if not T.Engine() or appHere() or first(name) == first(UnitName and UnitName("player")) then return end
  local g = T.Group()
  if not (g and type(groups) == "table" and groups[g.id]) or #toConfide("relay") == 0 then return end
  local t = now()
  if T.relayHeardAt and t - T.relayHeardAt < RLY_GAP then return end
  T.relayHeardAt = t
  after(jitter(2, 6), function() ns.safe(N("taverne"), T.ConfidePending, "relay") end)
end

-- TVK;<duel> chuchoté par un officier du groupe du duel (ligne O) : ma perte lui est confiée (la première réponse ; une
-- confiée depuis plus de 6 h prend la suivante). D'un autre joueur : ignoré, dit au journal.
local function onKept(name, f, dist)
  if dist ~= "WHISPER" or name == "" or not T.Engine() then return end
  local id, who = f[2], short(name)
  local e = entryOf(id)
  if not (e and e.kind == "j" and e.state == "lost") then return end
  local g = (e.group and ForeverRosterDB.groups and ForeverRosterDB.groups[e.group]) or T.Group()
  local key, officer = first(name), false
  for _, o in ipairs(g and g.officers or {}) do if first(o) == key then officer = true break end end
  if not officer then return note(N("TVK de %s ignoré : pas officier de %s."), who, g and g.name or "?") end
  local st, t = T.Store(), serverTime()
  local c = st.confided[id]
  if type(c) == "table" and t - (tonumber(c.at) or 0) <= RECONFIDE then return end
  st.confided[id] = { by = who, at = t }
  note(N("TVK de %s : duel perdu contre %s confié."), who, e.winner or "?")
  emit("confided", e)
end

--------------------------------------------------------------------------------------------------------------------
-- L'or : « Payer » (échange ouvert, somme posée), dette réglée quand un échange avec ce joueur finit avec la somme
--------------------------------------------------------------------------------------------------------------------
-- Carnet de l'or, le plus récent d'abord
function T.Debts()
  local out, list = {}, T.Store().debts
  for i = #list, 1, -1 do out[#out + 1] = list[i] end
  return out
end
-- « Payé » à la main
function T.MarkPaid(debt)
  if type(debt) ~= "table" or debt.paid then return false end
  debt.paid, debt.paidAt = true, serverTime()
  emit("debts", debt)
  return true
end
-- Le joueur de cette dette ? Même prénom, et même nom de famille quand on connaît les deux (la dette : le nom donné au défi
-- ou le nom brut de l'expéditeur ; l'unité : UnitName, prénom et nom de famille) : un homonyme n'est ni la cible de « Payer »,
-- ni payé par un échange
local function samePlayer(debt, name, surname)
  if ns.str(name) == nil or first(debt.who) ~= first(name) then return false end
  local a, b = fullForm(debt.to), fullForm(name, surname)
  return not (a and b) or a == b
end
-- Unité du jeu du joueur de cette dette : ma cible (un joueur), sinon un membre de mon groupe ou raid
local function unitOf(debt)
  local function is(unit)
    local ok, n, surname = pcall(UnitName, unit)
    return ok and samePlayer(debt, n, surname)
  end
  if first(debt.who) == "" or type(UnitName) ~= "function" then return nil end
  if is("target") and (type(UnitIsPlayer) ~= "function" or yes(UnitIsPlayer, "target")) then return "target" end
  if not yes(IsInGroup) then return nil end
  local raid = yes(IsInRaid)
  for i = 1, raid and (num(GetNumGroupMembers) or 0) or 4 do
    local unit = (raid and "raid" or "party") .. i
    if is(unit) then return unit end
  end
  return nil
end
-- « Payer » une dette (je dois) : ouvre l'échange avec lui ; la somme est posée à l'ouverture (TRADE_SHOW), le joueur
-- clique lui-même « Accepter ». Renvoie true, ou false et la raison : target (ni ciblé ni dans le groupe : « cible <nom>
-- pour ouvrir l'échange »), notrade (le jeu ne le permet pas), none (pas une dette à payer).
function T.Pay(debt)
  if type(debt) ~= "table" or debt.paid or not debt.owe then return false, "none" end
  if type(InitiateTrade) ~= "function" then return false, "notrade" end
  local unit = unitOf(debt)
  if not unit then return false, "target" end
  T.paying = { debt = debt, at = now() }
  if not pcall(InitiateTrade, unit) then T.paying = nil return false, "notrade" end
  return true
end

local function readTradeMoney(tr)
  tr.pm = num(GetPlayerTradeMoney) or tr.pm
  tr.tm = num(GetTargetTradeMoney) or tr.tm
end
-- Échange fini (message du jeu ERR_TRADE_COMPLETE, dans l'interface ou dans le chat)
local function tradeDone(...)
  local msg = ERR_TRADE_COMPLETE
  if type(msg) ~= "string" then return end
  for i = 1, select("#", ...) do
    if select(i, ...) == msg then
      local tr = T.trade or T.closing
      if tr then tr.done = true end
      return
    end
  end
end
-- Après la fermeture : sans le message du jeu, l'or gagné ou perdu pendant l'échange le dit ; puis les dettes envers ce
-- joueur réglées par la somme échangée (les plus anciennes d'abord)
local function finishTrade(tr)
  if tr.finished then return end
  tr.finished = true
  if not tr.done and tr.money0 and tr.pm ~= tr.tm then
    local m1 = num(GetMoney)
    if m1 and m1 - tr.money0 == tr.tm - tr.pm then tr.done = true end
  end
  if not tr.done or tr.partner == "" then return end
  local give, get = tr.pm, tr.tm
  for _, x in ipairs(T.Store().debts) do
    if not x.paid and samePlayer(x, tr.name, tr.surname) then
      if x.owe and give >= x.copper then give = give - x.copper T.MarkPaid(x)
      elseif not x.owe and get >= x.copper then get = get - x.copper T.MarkPaid(x) end
    end
  end
  if T.paying and T.paying.debt.paid then T.paying = nil end
end
ns.on("TRADE_SHOW", function()
  local ok, n, surname = pcall(UnitName, "NPC") -- partenaire de l'échange : prénom, nom de famille
  local partner = ok and short(n) or ""
  T.trade = { partner = partner, name = ok and ns.str(n) or nil, surname = ok and ns.str(surname) or nil, pm = 0, tm = 0, money0 = num(GetMoney) }
  local p = T.paying
  if p and not p.debt.paid and samePlayer(p.debt, T.trade.name, T.trade.surname) and now() - p.at <= PAY_WINDOW and type(SetTradeMoney) == "function" then
    pcall(SetTradeMoney, p.debt.copper)
  end
end)
for _, event in ipairs({ "TRADE_MONEY_CHANGED", "TRADE_ACCEPT_UPDATE" }) do
  ns.on(event, function() if T.trade then readTradeMoney(T.trade) end end)
end
ns.on("UI_INFO_MESSAGE", function(...) tradeDone(...) end)
ns.on("TRADE_CLOSED", function()
  local tr = T.trade
  if not tr then return end
  T.trade, T.closing = nil, tr
  -- Le message de fin peut suivre la fermeture : bilan une seconde après
  after(1, function()
    if T.closing == tr then T.closing = nil end
    ns.safe(N("taverne"), finishTrade, tr)
  end)
end)

-- « Prévenir » : ouvre la zone de saisie du chat en chuchotement vers ce joueur (nom complet), avec le texte prêt ; le
-- joueur appuie lui-même sur Entrée. Jamais SendChatMessage.
function T.Warn(name, text)
  local w = ns.Raid.WhisperName(name) or ns.str(name)
  if not w or w == "" then return false end
  text = tostring(text or "")
  local util = ChatFrameUtil
  local tell = ChatFrame_SendTell or (util and util.SendTell)
  local active = ChatEdit_GetActiveWindow or (util and util.GetActiveWindow)
  if type(tell) == "function" and type(active) == "function" and pcall(tell, w) then
    local ok, box = pcall(active)
    if ok and type(box) == "table" and box.Insert and pcall(box.Insert, box, text) then return true end
  end
  local open = ChatFrame_OpenChat or (util and util.OpenChat)
  return type(open) == "function" and pcall(open, "/w " .. w .. " " .. text) or false
end

--------------------------------------------------------------------------------------------------------------------
-- Branchement au jeu : messages, jets, rencontres, connexion
--------------------------------------------------------------------------------------------------------------------
-- Messages du duel : chuchotés, sauf TVD et TVL (guilde). Expéditeur : le nom brut donné par le jeu (pour lui répondre).
-- TVL : aussi au relais d'officier (Relay.lua).
for _, code in ipairs({ "TVI", "TVA", "TVR", "TVJ", "TVF", "TVQ", "TVS", "TVX", "TVD", "TVL" }) do
  ns.Raid.On(code, function(name, f, dist, _, raw)
    ns.safe(N("taverne"), function()
      local guild = code == "TVD" or code == "TVL"
      if (guild and dist ~= "GUILD") or (not guild and dist ~= "WHISPER") or not T.Engine() then return end
      engine:OnMessage((type(raw) == "string" and raw ~= "") and raw or name, f, dist)
      if code == "TVL" and ns.Relay and ns.Relay.DuelLoss then ns.Relay.DuelLoss(name, f, dist, raw) end
    end)
  end)
end
ns.Raid.On("TVK", function(...) ns.safe(N("taverne"), onKept, ...) end)

-- Jets lus dans le chat (RANDOM_ROLL_RESULT, langue du client). Le jeu écrit « Prénom Nom » (Forever), « Prénom-Royaume »
-- ou le prénom : le moteur reçoit le prénom seul, casse gardée (il compare aux prénoms des messages d'addon).
local parser, parserFmt
local function rollOf(msg)
  local fmt = RANDOM_ROLL_RESULT
  if type(fmt) ~= "string" then return nil end
  if fmt ~= parserFmt then parser, parserFmt = ns.Format.RollParser(fmt), fmt end
  return parser(msg)
end
ns.on("CHAT_MSG_SYSTEM", function(msg)
  if type(msg) ~= "string" then return end
  tradeDone(msg)
  if not engine then return end
  local name, v, lo, hi = rollOf(msg)
  if name then engine:OnChatRoll(short(name), v, lo, hi) end
end)
-- Chat caché par le jeu (combat de boss) : pas de défi tant qu'il l'est (60 s après le dernier message illisible)
ns.onSecret("CHAT_MSG_SYSTEM", function() hiddenAt = now() end)
-- Rencontre de boss : un duel en cours est annulé sans perte ; pas de défi jusqu'à la fin
ns.on("ENCOUNTER_START", function()
  boss = true
  if engine then ns.safe(N("taverne"), function() engine:Cancel("boss") end) end
end)
ns.on("ENCOUNTER_END", function() boss, hiddenAt = false, nil end)
ns.on("PLAYER_ENTERING_WORLD", function() boss = false end)

-- Connexion (et /reload) : duel en cours repris ou annulé (le moteur demande à l'autre), accusé du site appliqué, Tick
-- relancé s'il le faut ; mes pertes à confier 40 à 60 s après
ns.on("PLAYER_LOGIN", function()
  ns.safe(N("taverne"), function()
    local eng = T.Engine()
    if not eng then return end
    if not restored then
      restored = true
      eng:Restore()
    end
    T.OnGroups()
    startTicker()
  end)
  after(jitter(40, 60), function() ns.safe(N("taverne"), T.ConfidePending, "login") end)
end)
