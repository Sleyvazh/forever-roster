-- Tests hors jeu du moteur de la Taverne (TavernCore.lua) : lua5.1 addon/tests/tavern_test.lua (depuis la racine du dépôt)
-- Deux joueurs, Vesper (« Vesper Ombrelune ») et Gorrak, parfois Mirelle (spectatrice ou troisième joueuse), sur un faux
-- réseau qui peut perdre, doubler ou retarder un message, avec une fausse horloge (heure du serveur) et un faux chat qui
-- livre chaque /roll à tous les moteurs (ou à quelques-uns seulement : « jet pas vu »).
local ns = {}
local chunk = loadfile("addon/ForeverRoster/TavernCore.lua")
if chunk then chunk("ForeverRoster", ns) end
local Core = ns.TavernCore
if not Core then
  print("ÉCHEC : module TavernCore absent")
  print("tavern_test : 1 échec")
  os.exit(1)
end

local failures, checks = 0, 0
local function check(cond, msg)
  checks = checks + 1
  if not cond then failures = failures + 1 print("ÉCHEC : " .. msg) end
end

local function split(s)
  local out = {}
  for x in (s .. ";"):gmatch("([^;]*);") do out[#out + 1] = x end
  return out
end
local function short(n) return (n:match("^[^%-%s]+")) end
local function deepcopy(v, seen)
  if type(v) ~= "table" then return v end
  seen = seen or {}
  check(not seen[v], "sauvegarde sans cycle")
  seen[v] = true
  check(getmetatable(v) == nil, "sauvegarde sans métatable")
  local out = {}
  for k, x in pairs(v) do
    check(type(x) ~= "function" and type(x) ~= "userdata", "sauvegarde sans fonction (" .. tostring(k) .. ")")
    out[deepcopy(k, seen)] = deepcopy(x, seen)
  end
  seen[v] = nil
  return out
end

-- Monde : horloge, réseau et chat. W.rule(from, to, msg, dist) -> liste des délais de chaque copie ({} : perdu,
-- { 0 } : normal, { 0, 1 } : en double, la copie une seconde plus tard). W.down[nom] : addon injoignable.
local function World()
  local W = { t = 1790000000, nodes = {}, queue = {}, seq = 0, log = {}, down = {} }
  function W.now() return W.t end
  function W.send(node, msg, dist, target)
    check(#msg <= 255, "message de 255 octets au plus : " .. msg:sub(1, 60))
    W.log[#W.log + 1] = { from = node.name, msg = msg, dist = dist, target = target, t = W.t }
    local to = {}
    if dist == "GUILD" then
      for _, n in pairs(W.nodes) do to[#to + 1] = n end -- le jeu renvoie aussi le message de guilde à son expéditeur
    else
      check(dist == "WHISPER" and type(target) == "string", "message chuchoté à un nom : " .. msg)
      local n = W.nodes[short(target or "")]
      if n then to[1] = n end
    end
    for _, n in ipairs(to) do
      local delays = W.rule and W.rule(node.name, n.name, msg, dist) or { 0 }
      for _, d in ipairs(delays) do
        W.seq = W.seq + 1
        W.queue[#W.queue + 1] = { at = W.t + d, seq = W.seq, from = node, to = n.name, msg = msg, dist = dist }
      end
    end
  end
  function W.flush()
    while true do
      local best, bi
      for i, q in ipairs(W.queue) do
        if q.at <= W.t and (not best or q.at < best.at or (q.at == best.at and q.seq < best.seq)) then best, bi = q, i end
      end
      if not best then return end
      table.remove(W.queue, bi)
      local n = W.nodes[best.to]
      if n and not W.down[best.to] and not W.down[best.from.name] then n.e:OnMessage(best.from.full, split(best.msg), best.dist) end
    end
  end
  function W.tick()
    for _, n in pairs(W.nodes) do if not W.down[n.name] then n.e:Tick() end end
    W.flush()
  end
  -- Avance l'horloge seconde par seconde (le Tick de Tavern.lua tourne en continu)
  function W.run(seconds)
    for _ = 1, seconds do
      W.t = W.t + 1
      W.flush()
      W.tick()
    end
  end
  function W.node(name, full, balances)
    local node = { name = name, full = full or name, events = {}, balances = balances or {}, can = true }
    node.store = {}
    node.deps = {
      me = name,
      now = W.now,
      send = function(msg, dist, target) W.send(node, msg, dist, target) end,
      store = node.store,
      changed = function(event, x) node.events[#node.events + 1] = { event = event, x = x, t = W.t } end,
      canDuel = function(what) node.asked = what if node.can then return true end return false, node.why end,
      tokens = function(n) return node.balances[n or name] end,
    }
    node.e = Core.New(node.deps)
    W.nodes[name] = node
    return node
  end
  -- /reload : la sauvegarde est relue (copie profonde), un nouveau moteur la reprend
  function W.reload(node)
    node.store = deepcopy(node.store)
    node.deps.store = node.store
    node.e = Core.New(node.deps)
    return node.e
  end
  -- Un /roll vu dans le chat (de tous les moteurs, ou des seuls noms de only)
  function W.roll(name, v, lo, hi, only)
    local list = {}
    if only then for _, o in ipairs(only) do list[#list + 1] = W.nodes[o] end
    else for _, n in pairs(W.nodes) do list[#list + 1] = n end end
    local who = W.nodes[name] and W.nodes[name].full or name
    for _, n in ipairs(list) do if not W.down[n.name] then n.e:OnChatRoll(who, v, lo, hi) end end
    W.flush()
  end
  -- Une suite de jets valables { { nom, valeur }, … } depuis le départ, deux secondes entre deux jets
  function W.play(start, list, only)
    local max = start
    for _, r in ipairs(list) do
      W.roll(r[1], r[2], 1, max, only)
      max = r[2]
      W.run(2)
    end
  end
  -- Messages envoyés : nombre de messages de name (ou de tous) qui commencent par prefix
  function W.sent(name, prefix)
    local n = 0
    for _, m in ipairs(W.log) do if (not name or m.from == name) and m.msg:sub(1, #prefix) == prefix then n = n + 1 end end
    return n
  end
  function W.last(name, prefix)
    for i = #W.log, 1, -1 do
      local m = W.log[i]
      if m.from == name and m.msg:sub(1, #prefix) == prefix then return m end
    end
  end
  return W
end
local function events(node, name)
  local n = 0
  for _, e in ipairs(node.events) do if e.event == name then n = n + 1 end end
  return n
end
local function ledger(node) return node.e:Ledger() end
local function both(W) -- Vesper et Gorrak, chacun avec l'addon, 1 000 jetons chacun
  local bal = { Vesper = 1000, Gorrak = 1000, Mirelle = 1000 }
  local A = W.node("Vesper", "Vesper Ombrelune", bal)
  local B = W.node("Gorrak", "Gorrak", bal)
  return A, B
end
-- Défi lancé par A, accepté par B au bout de 3 s ; renvoie l'identifiant du duel
local function start(W, A, B, from, kind, stake)
  local d, why = A.e:Challenge(B.name, from or 1000, kind or "j", stake or 200)
  check(d ~= nil, "défi lancé (" .. tostring(why) .. ")")
  W.flush()
  W.run(3)
  check(B.e:Accept(), "défi accepté")
  W.run(2) -- le lanceur voit l'accord avant de jeter
  return d and d.id
end
local DUEL = { { "Vesper", 523 }, { "Gorrak", 87 }, { "Vesper", 12 }, { "Gorrak", 9 }, { "Vesper", 4 }, { "Gorrak", 1 } }

-- 1. Duel en jetons complet : 1000 → 523 → 87 → 12 → 9 → 4 → 1, Gorrak perd
do
  local W = World()
  local A, B = both(W)
  local M = W.node("Mirelle", "Mirelle", { Mirelle = 1000 })
  local d = A.e:Challenge("Gorrak", 1000, "j", 200)
  check(d and d.state == "waiting" and d.a == "Vesper" and d.b == "Gorrak" and d.challenger == "Vesper", "1. défi en attente")
  check(d and #d.id <= 40 and d.id:match("^Vesper[0-9a-z]+$"), "1. identifiant : prénom + heure + compteur (" .. tostring(d and d.id) .. ")")
  check(A.asked == "send", "1. accord du jeu demandé pour lancer")
  W.flush()
  local bd = B.e:Current()
  check(bd and bd.state == "invited" and bd.id == d.id and bd.kind == "j" and bd.stake == 200 and bd.start == 1000, "1. défi reçu")
  check(bd and bd.a == "Vesper" and bd.b == "Gorrak", "1. prénom du lanceur tiré du nom complet")
  check(events(B, "invited") == 1 and B.asked == "receive", "1. fenêtre du défi")
  check(A.e:Current().oppAddon == true, "1. l'addon de Gorrak a répondu")
  W.run(5)
  check(A.e:Current().state == "waiting", "1. toujours en attente de la réponse du joueur")
  check(B.e:Accept(), "1. accepter")
  W.flush()
  check(A.e:Current().state == "rolling" and B.e:Current().state == "rolling", "1. duel commencé des deux côtés")
  check(W.sent("Vesper", "TVD;") == 1 and W.last("Vesper", "TVD;").dist == "GUILD", "1. début annoncé à la guilde")
  check(W.last("Vesper", "TVD;").msg == "TVD;" .. d.id .. ";Vesper;Gorrak;j;200;1000", "1. TVD")
  local who, max = A.e:Turn()
  check(who == "Vesper" and max == 1000, "1. le lanceur jette en premier")
  W.play(1000, DUEL)
  local da, db = A.e:Current(), B.e:Current()
  check(da.state == "finished" and db.state == "finished", "1. duel fini des deux côtés")
  check(da.loser == "Gorrak" and da.winner == "Vesper" and db.loser == "Gorrak", "1. Gorrak a fait 1")
  check(#da.rolls == 6 and da.rolls[2].who == "Gorrak" and da.rolls[2].v == 87 and da.rolls[2].max == 523, "1. suite des jets")
  check(Core.Fingerprint(da) == Core.Fingerprint(db), "1. empreintes égales")
  check(W.sent("Vesper", "TVJ;") == 3 and W.sent("Gorrak", "TVJ;") == 3, "1. chaque jet annoncé à l'autre")
  local la, lb = ledger(A), ledger(B)
  check(#la == 1 and la[1].state == "won" and la[1].id == d.id, "1. Vesper : won")
  check(#lb == 1 and lb[1].state == "lost" and lb[1].stake == 200, "1. Gorrak : lost")
  check(W.sent("Gorrak", "TVL;") == 1 and W.sent("Vesper", "TVL;") == 0, "1. un seul TVL, du perdant")
  local tvl = W.last("Gorrak", "TVL;")
  check(tvl.dist == "GUILD" and tvl.msg == "TVL;" .. d.id .. ";Vesper;w;200;1000;ej,2f,c,9,4,1;" .. lb[1].ended, "1. TVL : " .. tvl.msg)
  check(lb[1].ended == W.t - 2, "1. heure de fin (serveur)")
  local heard = M.e:Heard()
  check(#heard == 1 and heard[1].loser == "Gorrak" and heard[1].winner == "Vesper" and heard[1].stake == 200, "1. TVL entendu par la guilde")
  local watch = M.e:Watching()
  check(#watch == 1 and #watch[1].rolls == 6 and watch[1].loser == "Gorrak", "1. spectatrice : jets suivis d'après le chat")
  check(not A.e:Turn(), "1. plus de tour après la fin")
  check(Core.DuelLine("g", lb[1]) == "DL;g;" .. d.id .. ";Gorrak;;Vesper;;w;200;1000;ej,2f,c,9,4,1;" .. lb[1].ended, "1. ligne DL du perdant")
  check(Core.MyBalance(1000, 0, la, nil, W.t) == 1200 and Core.MyBalance(1000, 0, lb, nil, W.t) == 800, "1. soldes en jeu")
  local again = A.e:Challenge("Gorrak", 1000, "j", 100)
  check(again ~= nil, "1. revanche possible une fois le duel réglé")
  -- Le même moteur, quinze jours plus tard : plus confirmé (le site ne l'a jamais accusé)
  W.t = W.t + 15 * 86400
  check(ledger(B)[1].state == "unconfirmed", "1. 14 jours sans accusé : unconfirmed")
  check(Core.MyBalance(1000, 0, ledger(B), nil, W.t) == 1000, "1. unconfirmed : plus ajouté")
end

-- 2. Messages en double et en retard : même résultat, un seul TVL
do
  local W = World()
  local A, B = both(W)
  local M = W.node("Mirelle", "Mirelle", { Mirelle = 1000 })
  local seed = 7
  W.rule = function()
    seed = (seed * 75 + 74) % 65537
    local d1 = (seed % 10) / 10 -- 0 à 0,9 s
    return { d1, d1 + 0.6 } -- chaque message deux fois, la copie 0,6 s plus tard
  end
  local id = start(W, A, B)
  W.play(1000, DUEL)
  W.run(40)
  check(A.e:Current().state == "finished" and B.e:Current().state == "finished", "2. duel fini des deux côtés")
  local la, lb = ledger(A), ledger(B)
  check(#la == 1 and la[1].state == "won" and la[1].id == id, "2. Vesper : won")
  check(#lb == 1 and lb[1].state == "lost", "2. Gorrak : lost")
  check(W.sent("Gorrak", "TVL;") == 1 and W.sent(nil, "TVL;") == 1, "2. un seul TVL envoyé")
  check(#M.e:Heard() == 1, "2. un seul TVL retenu")
  check(W.sent("Gorrak", "TVR;") == 0 and W.sent("Gorrak", "TVX;") == 0 and W.sent("Vesper", "TVX;") == 0, "2. pas de refus ni d'annulation")
  check(events(B, "invited") == 1, "2. une seule fenêtre de défi")
  check(#M.e:Watching() <= 1, "2. un seul duel suivi par la spectatrice")
end

-- 3. Jet d'un autre joueur ou mauvaise fourchette : barré, ne compte pas
do
  local W = World()
  local A, B = both(W)
  W.node("Mirelle", "Mirelle", { Mirelle = 1000 })
  start(W, A, B)
  W.roll("Vesper", 523, 1, 1000)
  W.roll("Mirelle", 50, 1, 523) -- un autre joueur, même fourchette
  W.roll("Mirelle", 30, 1, 100) -- un autre joueur, pour autre chose (butin) : ignoré
  W.roll("Gorrak", 42, 1, 100) -- /roll 100 au lieu de 523
  W.roll("Vesper", 10, 1, 523) -- pas son tour
  W.roll("Gorrak", 600, 1, 523) -- valeur hors fourchette (motif mal lu)
  for _, n in ipairs({ A, B }) do
    local d = n.e:Current()
    check(#d.rolls == 1 and #d.struck == 4, "3. " .. n.name .. " : quatre jets barrés, un compté")
    check(d.struck[1].who == "Mirelle" and d.struck[1].why == "other", "3. " .. n.name .. " : jet de Mirelle barré")
    check(d.struck[2].who == "Gorrak" and d.struck[2].why == "range" and d.struck[2].hi == 100, "3. " .. n.name .. " : /roll 100 barré")
    check(d.struck[3].who == "Vesper" and d.struck[3].why == "turn", "3. " .. n.name .. " : jet hors de son tour barré")
  end
  W.roll("Gorrak", 87, 1, 523)
  local who, max = B.e:Turn()
  check(#B.e:Current().rolls == 2 and who == "Vesper" and max == 87, "3. le bon jet compte ensuite")
end

-- 4. Jet annoncé (TVJ) pas vu dans le chat : alerte à 10 s, annulé sans perte à 60 s
do
  local W = World()
  local A, B = both(W)
  start(W, A, B)
  W.roll("Vesper", 523, 1, 1000, { "Vesper" }) -- Gorrak est trop loin : il ne voit pas le jet
  local u = B.e:Current().unseen
  check(#u == 1 and u[1].n == 1 and u[1].v == 523, "4. jet annoncé gardé comme pas vu")
  W.run(9)
  check(events(B, "unseen") == 0, "4. pas d'alerte avant 10 s")
  W.run(1)
  check(events(B, "unseen") == 1, "4. alerte « jet pas vu » à 10 s")
  W.run(49)
  check(B.e:Current().state == "rolling", "4. pas encore annulé à 59 s")
  W.run(1)
  check(B.e:Current().state == "cancelled" and B.e:Current().reason == "unseen", "4. annulé à 60 s")
  check(A.e:Current().state == "cancelled" and A.e:Current().reason == "unseen", "4. annulé chez l'autre aussi")
  check(#ledger(A) == 0 and #ledger(B) == 0 and W.sent(nil, "TVL;") == 0, "4. sans perte")
  check(events(B, "unseen") == 1, "4. une seule alerte")
end
-- 4b. Le jet est vu en retard (5 s) : plus d'alerte, le duel continue
do
  local W = World()
  local A, B = both(W)
  start(W, A, B)
  W.roll("Vesper", 523, 1, 1000, { "Vesper" })
  W.run(5)
  W.roll("Vesper", 523, 1, 1000, { "Gorrak" })
  W.run(60)
  check(#B.e:Current().unseen == 0 and events(B, "unseen") == 0 and B.e:Current().state == "rolling", "4b. jet vu en retard : rien à signaler")
end
-- 4c. Le 1 du perdant n'est pas vu par le gagnant : le perdant ne confirme pas seul, le duel est annulé sans perte
do
  local W = World()
  local A, B = both(W)
  start(W, A, B)
  W.play(1000, { { "Vesper", 523 }, { "Gorrak", 87 }, { "Vesper", 12 }, { "Gorrak", 9 }, { "Vesper", 4 } })
  W.roll("Gorrak", 1, 1, 4, { "Gorrak" })
  check(B.e:Current().state == "finished" and A.e:Current().state == "rolling", "4c. fini chez Gorrak seulement")
  W.run(45)
  check(W.sent("Gorrak", "TVL;") == 0 and #ledger(B) == 0, "4c. Gorrak attend : Vesper a répondu qu'il n'a pas vu la fin")
  W.run(30)
  check(A.e:Current().state == "cancelled" and A.e:Current().reason == "unseen", "4c. annulé chez Vesper (jet pas vu)")
  check(B.e:Current().state == "cancelled", "4c. annulé chez Gorrak aussi")
  W.run(120)
  check(W.sent(nil, "TVL;") == 0 and #ledger(A) == 0 and #ledger(B) == 0, "4c. rien ne compte")
end

-- 5. Suites différentes : contesté des deux côtés, aucun TVL
do
  local W = World()
  local A, B = both(W)
  start(W, A, B)
  W.play(1000, { { "Vesper", 523 }, { "Gorrak", 87 }, { "Vesper", 12 }, { "Gorrak", 9 } })
  W.roll("Vesper", 4, 1, 9, { "Vesper" }) -- le chat ne dit pas la même chose aux deux
  W.roll("Vesper", 3, 1, 9, { "Gorrak" })
  W.run(2)
  W.roll("Gorrak", 1, 1, 4, { "Vesper" })
  W.roll("Gorrak", 1, 1, 3, { "Gorrak" })
  W.run(90)
  check(A.e:Current().state == "contested" and B.e:Current().state == "contested", "5. contesté des deux côtés")
  check(W.sent(nil, "TVL;") == 0, "5. aucun TVL")
  check(ledger(A)[1].state == "contested" and ledger(B)[1].state == "contested", "5. registre : contested")
  check(Core.MyBalance(1000, 0, ledger(B), nil, W.t) == 1000, "5. contesté : rien ne compte")
  check(events(A, "contested") == 1 and events(B, "contested") == 1, "5. les deux joueurs le voient")
end

-- 6. L'autre addon ne répond plus après le 1 : le perdant confirme seul à 30 s, le gagnant reste en attente
do
  local W = World()
  local A, B = both(W)
  local id = start(W, A, B)
  W.play(1000, { { "Vesper", 523 }, { "Gorrak", 87 }, { "Vesper", 12 }, { "Gorrak", 9 }, { "Vesper", 4 } })
  W.down.Vesper = true -- plus aucun message de ou vers l'addon de Vesper (ses jets sont vus dans le chat)
  W.roll("Gorrak", 1, 1, 4, { "Gorrak" })
  A.e:OnChatRoll("Gorrak", 1, 1, 4)
  check(A.e:Current().state == "finished" and B.e:Current().state == "finished", "6. fini des deux côtés")
  for _ = 1, 29 do W.t = W.t + 1 W.flush() B.e:Tick() A.e:Tick() W.flush() end
  check(W.sent("Gorrak", "TVL;") == 0 and #ledger(B) == 0, "6. rien avant 30 s")
  local busy, why = B.e:Challenge("Mirelle", 100, "r")
  check(busy == nil and why == "busy", "6. pas de nouveau duel avant la confirmation")
  W.t = W.t + 1 W.flush() B.e:Tick() A.e:Tick() W.flush()
  check(ledger(B)[1] and ledger(B)[1].state == "lost", "6. Gorrak : lost à 30 s")
  check(W.sent("Gorrak", "TVL;") == 1, "6. TVL envoyé par le perdant seul")
  check(ledger(A)[1] and ledger(A)[1].state == "pending", "6. Vesper : pending")
  check(Core.MyBalance(1000, 0, ledger(A), nil, W.t) == 1000, "6. pending : pas encore ajouté")
  check(W.sent("Gorrak", "TVQ;") == 2, "6. deux demandes d'empreinte sans réponse")
  -- Plus tard, Vesper entend l'annonce du perdant : son duel est confirmé
  A.e:OnMessage("Gorrak", split(W.last("Gorrak", "TVL;").msg), "GUILD")
  check(ledger(A)[1].state == "won" and #ledger(A) == 1, "6. TVL du perdant entendu : won")
  check(Core.MyBalance(1000, 0, ledger(A), nil, W.t) == 1200, "6. gain ajouté")
  -- L'accusé du site arrive
  A.e:SetAck({ [id] = true }, {}, W.t - 14 * 86400)
  check(ledger(A)[1].state == "counted", "6. accusé : counted")
end
-- 6b. Une empreinte perdue (TVF) : la demande TVQ suffit, pas besoin d'attendre 30 s
do
  local W = World()
  local A, B = both(W)
  start(W, A, B)
  local dropped = 0
  W.rule = function(from, _, msg)
    if from == "Vesper" and msg:sub(1, 4) == "TVF;" and dropped == 0 then dropped = 1 return {} end
    return { 0 }
  end
  W.play(1000, DUEL)
  W.run(6)
  check(ledger(B)[1] and ledger(B)[1].state == "lost" and W.sent("Gorrak", "TVL;") == 1, "6b. confirmé après la demande d'empreinte")
  check(ledger(A)[1].state == "won", "6b. Vesper : won")
end

-- 7. /reload en plein duel : suites égales → reprise ; un jet manqué → annulé ; pas de réponse → annulé à 60 s
do
  local W = World()
  local A, B = both(W)
  local id = start(W, A, B)
  W.play(1000, { { "Vesper", 523 }, { "Gorrak", 87 } })
  W.down.Vesper = true
  W.run(20)
  W.down.Vesper = false
  W.reload(A)
  A.e:Restore()
  W.flush()
  check(W.sent("Vesper", "TVQ;") == 1, "7. reprise demandée à l'autre")
  local d = A.e:Current()
  check(d.id == id and d.state == "rolling" and not d.resume and events(A, "resume") == 1, "7. suites égales : reprise")
  W.play(87, { { "Vesper", 12 }, { "Gorrak", 9 }, { "Vesper", 4 }, { "Gorrak", 1 } })
  check(ledger(A)[1].state == "won" and ledger(B)[1].state == "lost", "7. duel repris jusqu'au bout")
  -- Fini avant le /reload : l'état du registre est gardé, rien n'est rejoué
  local before = W.sent("Vesper", "TVQ;")
  W.reload(A)
  A.e:Restore()
  W.run(60)
  check(W.sent("Vesper", "TVQ;") == before and ledger(A)[1].state == "won" and #ledger(A) == 1, "7. duel fini gardé tel quel")
end
do
  local W = World()
  local A, B = both(W)
  start(W, A, B)
  W.roll("Vesper", 523, 1, 1000)
  W.run(2)
  W.down.Vesper = true -- écran de chargement : ni chat ni messages
  W.roll("Gorrak", 87, 1, 523, { "Gorrak" })
  W.run(5)
  W.down.Vesper = false
  W.reload(A)
  A.e:Restore()
  W.flush()
  check(A.e:Current().state == "cancelled" and A.e:Current().reason == "reload", "7. jet manqué pendant le /reload : annulé")
  check(B.e:Current().state == "cancelled", "7. annulé chez l'autre aussi")
  check(#ledger(A) == 0 and #ledger(B) == 0, "7. sans perte")
end
do
  local W = World()
  local A, B = both(W)
  start(W, A, B)
  W.roll("Vesper", 523, 1, 1000)
  W.down.Gorrak = true
  W.reload(A)
  A.e:Restore()
  W.run(59)
  check(A.e:Current().state == "rolling", "7. reprise en attente à 59 s")
  W.run(1)
  check(A.e:Current().state == "cancelled" and A.e:Current().reason == "reload", "7. pas de réponse : annulé à 60 s")
end

-- 8. Deux défis à la fois, mises plus grandes que les soldes
do
  local W = World()
  local A, B = both(W)
  local M = W.node("Mirelle", "Mirelle", { Mirelle = 1000, Gorrak = 1000 })
  local d = A.e:Challenge("Gorrak", 1000, "j", 200)
  W.flush()
  local again, why = A.e:Challenge("Mirelle", 1000, "o", 10)
  check(again == nil and why == "busy", "8. un seul duel à la fois (lanceur)")
  local m = M.e:Challenge("Gorrak", 500, "j", 100)
  W.flush()
  check(W.last("Gorrak", "TVR;") and W.last("Gorrak", "TVR;").msg == "TVR;" .. m.id .. ";busy", "8. second défi refusé : déjà en duel")
  check(M.e:Current().state == "cancelled" and M.e:Current().reason == "busy", "8. le second lanceur en est prévenu")
  check(B.e:Current().id == d.id and B.e:Current().state == "invited", "8. le premier défi reste")
  W.run(3)
  check(A.e:Current().state == "waiting", "8. le premier lanceur attend toujours")
end
do
  local W = World()
  local A = W.node("Vesper", "Vesper Ombrelune", { Vesper = 1000, Gorrak = 1000 })
  local B = W.node("Gorrak", "Gorrak", { Gorrak = 1000, Vesper = 1000, Mirelle = 10000 })
  local M = W.node("Mirelle", "Mirelle", { Mirelle = 10000, Gorrak = 5000 }) -- vieux solde de Gorrak
  local none, why = A.e:Challenge("Gorrak", 1000, "j", 5000)
  check(none == nil and why == "balance" and W.sent("Vesper", "TVI;") == 0, "8. mise > mon solde : Challenge refuse")
  local none2, why2 = M.e:Challenge("Gorrak", 1000, "j", 6000)
  check(none2 == nil and why2 == "oppbalance", "8. mise > solde de l'autre : Challenge refuse")
  local none3, why3 = A.e:Challenge("Thrall", 1000, "j", 10)
  check(none3 == nil and why3 == "notokens", "8. pas de jetons avec un joueur sans solde")
  local m = M.e:Challenge("Gorrak", 1000, "j", 3000)
  W.flush()
  check(W.last("Gorrak", "TVR;").msg == "TVR;" .. m.id .. ";balance", "8. TVI avec une mise > mon solde : refusé tout seul")
  check(M.e:Current().state == "cancelled" and M.e:Current().reason == "balance", "8. le lanceur en est prévenu")
  check(events(B, "invited") == 0 and (B.e:Current() == nil or B.e:Current().state == "cancelled"), "8. aucune fenêtre chez Gorrak")
  B.can, B.why = false, "combat"
  local m2 = M.e:Challenge("Gorrak", 1000, "o", 50)
  W.flush()
  check(W.last("Gorrak", "TVR;").msg == "TVR;" .. m2.id .. ";combat", "8. défi reçu en combat : refusé tout seul")
  A.can, A.why = false, "boss"
  local none4, why4 = A.e:Challenge("Gorrak", 1000, "r")
  check(none4 == nil and why4 == "boss", "8. pas de défi pendant une rencontre de boss")
  local bad, why5 = M.e:Challenge("Gorrak", 1, "r")
  check(bad == nil and why5 == "start", "8. départ de 2 au moins")
  local bad2, why6 = M.e:Challenge("Gorrak", 1000001, "r")
  check(bad2 == nil and why6 == "start", "8. départ de 1 000 000 au plus")
end

-- 9. Adversaire sans l'addon (ou ancienne version, ou compte d'essai) : aucune réponse en 2 s
do
  local W = World()
  local A = W.node("Vesper", "Vesper Ombrelune", { Vesper = 1000, Gorrak = 1000 })
  local d = A.e:Challenge("Gorrak", 100, "j", 50)
  W.run(1)
  check(A.e:Current().state == "waiting", "9. en attente à 1 s")
  W.run(1)
  check(A.e:Current().state == "cancelled" and A.e:Current().reason == "noaddon", "9. jetons impossibles sans l'addon")
  check(d.oppAddon ~= true, "9. pas d'addon")
  local g = A.e:Challenge("Gorrak", 100, "o", 10)
  W.run(2)
  check(g.state == "rolling" and g.oppAddon == false, "9. or : joué d'après le chat seul")
  check(W.sent("Vesper", "TVD;") == 1, "9. début annoncé à la guilde")
  W.roll("Vesper", 60, 1, 100)
  W.roll("Gorrak", 30, 1, 100) -- /roll 100 au lieu de 60 : barré
  W.roll("Gorrak", 1, 1, 60)
  check(g.state == "finished" and g.loser == "Gorrak" and #g.struck == 1, "9. or : fini")
  check(ledger(A)[1].kind == "o" and ledger(A)[1].state == "won" and ledger(A)[1].stake == 10, "9. or : gagné, au registre")
  check(W.sent("Vesper", "TVJ;") == 0 and W.sent("Vesper", "TVF;") == 0 and W.sent(nil, "TVL;") == 0, "9. aucun message d'addon vers lui, pas de TVL")
  check(Core.MyBalance(1000, 0, ledger(A), nil, W.t) == 1000, "9. l'or ne touche pas aux jetons")
  local r = A.e:Challenge("Gorrak", 50, "r")
  W.run(2)
  check(r and r.state == "rolling" and r.oppAddon == false and r.stake == 0, "9. pour rien : jouable")
  W.roll("Vesper", 1, 1, 50)
  check(r.state == "finished" and r.loser == "Vesper" and ledger(A)[1].state == "lost" and ledger(A)[1].kind == "r", "9. pour rien : perdu")
  check(W.sent(nil, "TVL;") == 0, "9. pour rien : pas de TVL")
  -- Ancienne version de l'addon : reçoit les messages mais ne répond pas (même chose)
  local Old = W.node("Gorrak", "Gorrak", {})
  Old.e.OnMessage = function() end
  local j2 = A.e:Challenge("Gorrak", 100, "j", 50)
  W.run(2)
  check(j2.state == "cancelled" and j2.reason == "noaddon", "9. ancienne version : traité sans l'addon")
end
-- 9b. L'addon répond en retard (après 2 s) à un défi en or : il est prévenu, pas de seconde fenêtre ouverte pour rien
do
  local W = World()
  local A, B = both(W)
  W.rule = function(from, _, msg) if from == "Vesper" and msg:sub(1, 4) == "TVI;" then return { 3 } end return { 0 } end
  local g = A.e:Challenge("Gorrak", 100, "o", 10)
  W.run(4)
  check(g.state == "rolling" and g.oppAddon == false, "9b. parti sans l'addon")
  check(B.e:Current() == nil or B.e:Current().state == "cancelled", "9b. défi en retard fermé chez Gorrak")
  -- Un message de son addon sur ce duel ne lance pas le « jet pas vu » : seul le chat compte
  A.e:OnMessage("Gorrak", split("TVJ;" .. g.id .. ";1;50;100"), "WHISPER")
  A.e:OnMessage("Gorrak", split("TVF;" .. g.id .. ";1.a.b"), "WHISPER")
  W.run(70)
  check(g.state == "rolling" and #g.unseen == 0, "9b. pas de « jet pas vu » sans l'addon")
end

-- 10. Inactivité : aucun jet valable pendant 10 min → annulé sans perte
do
  local W = World()
  local A, B = both(W)
  start(W, A, B)
  W.roll("Vesper", 523, 1, 1000)
  W.run(599)
  check(A.e:Current().state == "rolling", "10. toujours en cours à 9 min 59")
  W.run(1)
  check(A.e:Current().state == "cancelled" and A.e:Current().reason == "idle", "10. annulé à 10 min")
  check(B.e:Current().state == "cancelled", "10. annulé chez l'autre aussi")
  check(#ledger(A) == 0 and #ledger(B) == 0, "10. sans perte")
  -- Sans l'addon : même règle, l'autre ne jette jamais
  local C = World()
  local V = C.node("Vesper", "Vesper", { Vesper = 1000 })
  local g = V.e:Challenge("Gorrak", 100, "r")
  C.run(2)
  check(g.state == "rolling", "10. pour rien, sans l'addon")
  C.run(600)
  check(g.state == "cancelled" and g.reason == "idle", "10. l'autre n'a jamais jeté : annulé")
end

-- 11. Annuler, refuser, défi qui tombe
do
  local W = World()
  local A, B = both(W)
  A.e:Challenge("Gorrak", 1000, "j", 200)
  W.flush()
  check(B.e:Refuse(), "11. refuser")
  W.flush()
  check(A.e:Current().state == "cancelled" and A.e:Current().reason == "refused", "11. refus vu par le lanceur")
  A.e:Challenge("Gorrak", 1000, "j", 200)
  W.flush()
  W.run(59)
  check(B.e:Current().state == "invited", "11. défi encore ouvert à 59 s")
  W.run(1)
  check(A.e:Current().state == "cancelled" and A.e:Current().reason == "timeout" and B.e:Current().state == "cancelled", "11. défi tombé à 60 s")
  local id = start(W, A, B)
  W.play(1000, { { "Vesper", 523 }, { "Gorrak", 1 } })
  check(not B.e:Cancel("cancel"), "11. après le 1, plus d'annulation")
  W.run(5)
  check(ledger(B)[1].state == "lost" and ledger(B)[1].id == id, "11. la perte tient")
  start(W, A, B)
  check(A.e:Cancel("boss"), "11. annulé (rencontre de boss)")
  W.flush()
  check(B.e:Current().state == "cancelled" and B.e:Current().reason == "boss", "11. l'autre aussi")
end

-- 12. MyBalance : solde du site, duels pas encore dans l'accusé, versements
do
  local now = 1797000000
  local function e(id, state, stake, ago, kind) return { id = id, kind = kind or "j", state = state, stake = stake, ended = now - ago } end
  local L = { e("d1", "lost", 200, 3600), e("d2", "won", 150, 7200), e("d3", "pending", 500, 60), e("d4", "contested", 300, 60),
    e("d5", "won", 999, 60, "o") }
  local since = now - 14 * 86400
  local ack = { counted = {}, refused = {}, since = since }
  check(Core.MyBalance(1000, now + 3600, L, ack, now) == 950, "12. site + duels pas encore accusés (gains +, pertes −)")
  check(Core.MyBalance(nil, now + 3600, L, ack, now) == nil, "12. sans solde du site : rien")
  -- Nouveau TB : les deux duels comptés par le site, rien en double
  check(Core.MyBalance(950, now + 3600, L, { counted = { d1 = true, d2 = true }, refused = {}, since = since }, now) == 950, "12. TB avec le duel déjà compté : rien en double")
  -- Refusé : retiré
  check(Core.MyBalance(1000, now + 3600, L, { counted = {}, refused = { d1 = true }, since = since }, now) == 1150, "12. refusé : retiré")
  -- Règle R2 : fini avant <depuis> + 600 et absent de l'accusé → jamais ajouté (peut-être déjà dans TB)
  local old = { e("d6", "lost", 100, 3 * 86400), e("d7", "lost", 40, 2 * 86400 - 500) }
  check(Core.MyBalance(1000, now + 3600, old, { counted = {}, refused = {}, since = now - 2 * 86400 }, now) == 1000, "12. R2 : fini avant depuis + 600 : pas ajouté")
  check(Core.MyBalance(1000, now + 3600, { e("d8", "lost", 40, 2 * 86400 - 600) }, { counted = {}, refused = {}, since = now - 2 * 86400 }, now) == 960, "12. R2 : fini à depuis + 600 : ajouté")
  -- Plus de 14 jours : plus ajouté
  check(Core.MyBalance(1000, now + 3600, { e("d9", "lost", 100, 14 * 86400 + 1) }, nil, now) == 1000, "12. plus de 14 jours : plus ajouté")
  check(Core.MyBalance(1000, now + 3600, { e("d9", "unconfirmed", 100, 60) }, nil, now) == 1000, "12. unconfirmed : pas ajouté")
  -- Versements : +1 000 par mercredi 5 h passé depuis le prochain versement donné par le site
  check(Core.MyBalance(1000, now - 1, {}, nil, now) == 2000 and Core.MyBalance(1000, now, {}, nil, now) == 2000, "12. versement passé : +1 000")
  check(Core.MyBalance(1000, now + 1, {}, nil, now) == 1000, "12. versement à venir : rien")
end
-- 12b. Versements à travers les changements d'heure (mercredi 5 h, heure de Paris), comme le site
do
  -- Valeurs de nextTavernGrant (packages/game-data/src/tavern.ts)
  local ref = {
    { 1792497600, 1792551600 }, { 1792551540, 1792551600 }, { 1792551600, 1793160000 }, { 1793102400, 1793160000 },
    { 1793158200, 1793160000 }, { 1805860800, 1806462000 }, { 1806364800, 1806462000 }, { 1797249600, 1797393600 },
  }
  for _, r in ipairs(ref) do check(Core.NextGrant(r[1]) == r[2], "12b. prochain versement après " .. r[1] .. " : " .. tostring(Core.NextGrant(r[1]))) end
  -- Octobre 2026 (heure d'hiver le dimanche 25) : 21/10 à 3 h UTC, puis 28/10 à 4 h UTC
  local g = 1792551600
  check(Core.MyBalance(1000, g, {}, nil, 1793158200) == 2000, "12b. 28/10 à 4 h 30 de Paris (3 h 30 UTC) : un seul versement")
  check(Core.MyBalance(1000, g, {}, nil, 1793160000) == 3000, "12b. 28/10 à 5 h de Paris : le second")
  local changes, last = 0, nil
  for t = g - 3600, g + 21 * 86400, 1800 do
    local b = Core.MyBalance(1000, g, {}, nil, t)
    if last and b ~= last then changes = changes + 1 end
    last = b
  end
  check(changes == 3 and last == 4000, "12b. un versement par semaine sur trois semaines (" .. changes .. ")")
  -- Bloc FRG régénéré après le versement du 21/10 : le site l'a compté, rien en double
  check(Core.MyBalance(2000, 1793160000, {}, nil, 1793158200) == 2000, "12b. TB régénéré : pas de double versement")
  -- Mars 2027 (heure d'été le dimanche 28) : 24/03 à 4 h UTC, puis 31/03 à 3 h UTC
  check(Core.MyBalance(1000, 1805860800, {}, nil, 1806462000 - 1) == 2000 and Core.MyBalance(1000, 1805860800, {}, nil, 1806462000) == 3000, "12b. heure d'été de mars")
end

-- 13. Others : soldes des autres (TB + TVL entendus de leur perdant, pas encore dans l'accusé) ; Rank
do
  local tb = {
    { names = { "Vesper", "Vespa" }, balance = 1000, duels = 1 }, { names = { "Gorrak" }, balance = 1000, duels = 0 },
    { names = { "Mirelle" }, balance = 3000, duels = 2 }, { names = { "Bob" }, balance = 500, duels = 1, dup = true },
  }
  local since = 1790000000
  local heard = {
    { id = "h1", from = "Gorrak", loser = "Gorrak", winner = "Vespa", stake = 200, ended = since + 7200 },
    { id = "h2", from = "Vesper", loser = "Gorrak", winner = "Vesper", stake = 900, ended = since + 7200 }, -- pas du perdant
    { id = "h3", from = "Vesper", loser = "Vesper", winner = "Vesper", stake = 900, ended = since + 7200 }, -- contre lui-même
    { id = "h4", from = "Mirelle", loser = "Mirelle", winner = "Gorrak", stake = 50, ended = since + 7200 }, -- déjà compté
    { id = "h5", from = "Mirelle", loser = "Mirelle", winner = "Gorrak", stake = 70, ended = since + 100 }, -- R2
    { id = "h6", from = "Bob", loser = "Bob", winner = "Gorrak", stake = 10, ended = since + 7200 }, -- prénom en double
  }
  local list = Core.Others(tb, heard, { counted = { h4 = true }, refused = {}, since = since })
  check(list[1].balance == 1200 and list[2].balance == 800 and list[2].duels == 1, "13. TVL du perdant ajouté aux deux soldes")
  check(list[3].balance == 3000 and list[4].balance == 500, "13. TVL d'un autre que le perdant, accusé ou R2 : ignoré")
  check(tb[1].balance == 1000, "13. TB laissé tel quel")
  local top, mine = Core.Rank(list, "Gorrak")
  check(#top == 4 and top[1].names[1] == "Mirelle" and top[2].names[1] == "Vesper" and top[3].names[1] == "Gorrak" and top[4].names[1] == "Bob", "13. classement : joueurs avec au moins un duel, par solde")
  check(mine and mine.rank == 3 and mine.me, "13. ma place")
  local many = {}
  for i = 1, 15 do many[i] = { names = { "J" .. string.char(64 + i) }, balance = 100 * i, duels = 1 } end
  many[16] = { names = { "Personne" }, balance = 99999, duels = 0 }
  local top2, mine2 = Core.Rank(many, "JB")
  check(#top2 == 10 and top2[1].names[1] == "JO" and top2[10].rank == 10 and mine2.rank == 14, "13. dix premiers + ma place")
  -- Le moteur : un TVL d'un autre que le perdant (duel annoncé par TVD) n'est pas retenu
  local W = World()
  local M = W.node("Mirelle", "Mirelle", {})
  M.e:OnMessage("Vesper Ombrelune", split("TVD;Vesperab1;Vesper;Gorrak;j;100;1000"), "GUILD")
  M.e:OnMessage("Thrall", split("TVL;Vesperab1;Vesper;w;100;1000;ej,1;1790000000"), "GUILD")
  M.e:OnMessage("Vesper", split("TVL;Vesperab1;Vesper;w;100;1000;ej,1;1790000000"), "GUILD")
  M.e:OnMessage("Gorrak", split("TVL;Vesperab1;Vesper;w;100;1000;ej,2;1790000000"), "WHISPER")
  check(#M.e:Heard() == 0, "13. TVL d'un autre que le perdant, ou chuchoté : ignoré")
  M.e:OnMessage("Gorrak", split("TVL;Vesperab1;Vesper;w;100;1000;ej,5;1790000000"), "GUILD")
  check(#M.e:Heard() == 0, "13. suite des jets qui ne finit pas par 1 : ignorée")
  M.e:OnMessage("Gorrak", split("TVL;Vesperab1;Vesper;w;100;1000;ej,1;1790000000"), "GUILD")
  local h = M.e:Heard()
  check(#h == 1 and h[1].loser == "Gorrak" and h[1].from == "Gorrak" and h[1].winner == "Vesper" and h[1].n == 2, "13. TVL du perdant retenu")
  M.e:OnMessage("Gorrak", split("TVL;Vesperab1;Vesper;w;999;1000;ej,1;1790000000"), "GUILD")
  check(#M.e:Heard() == 1 and M.e:Heard()[1].stake == 100, "13. un seul TVL par duel")
end

-- 14. Ligne DL (FRC) et empreinte
do
  local e = { id = "Vesper1a2b3", loser = "Gorrak", winner = "Vesper", lw = "w", stake = 200, start = 1000, rolls = { 523, 87, 12, 9, 4, 1 }, ended = 1790000000 }
  check(Core.DuelLine("g", e) == "DL;g;Vesper1a2b3;Gorrak;;Vesper;;w;200;1000;ej,2f,c,9,4,1;1790000000", "14. DL comme le site")
  e.loserGuid, e.winnerGuid = "Player-5826-0A1B2C3E", "Player-5826-0A1B2C3D"
  check(Core.DuelLine("g", e) == "DL;g;Vesper1a2b3;Gorrak;Player-5826-0A1B2C3E;Vesper;Player-5826-0A1B2C3D;w;200;1000;ej,2f,c,9,4,1;1790000000", "14. DL avec les GUID")
  local long = {}
  for i = 1, 70 do long[i] = 999999 - i end
  long[71] = 1
  local l = Core.DuelLine("6f1c2a10-0000-4000-8000-000000000001", { id = "x", loser = "A", winner = "B", lw = "l", stake = 1, start = 1000000, rolls = long, ended = 1790000000 })
  check(l == "DL;6f1c2a10-0000-4000-8000-000000000001;x;A;;B;;l;1;1000000;~71;1790000000", "14. DL trop longue : ~n (" .. l .. ")")
  local d1 = { a = "Vesper", rolls = { { who = "Vesper", v = 523, max = 1000 }, { who = "Gorrak", v = 1, max = 523 } } }
  local d2 = { a = "Vesper", rolls = { { who = "Vesper", v = 523, max = 1000 }, { who = "Gorrak", v = 1, max = 522 } } }
  local d3 = { a = "Gorrak", rolls = { { who = "Vesper", v = 523, max = 1000 }, { who = "Gorrak", v = 1, max = 523 } } }
  check(Core.Fingerprint(d1) == Core.Fingerprint({ a = "Vesper", rolls = d1.rolls }), "14. empreinte déterministe")
  check(Core.Fingerprint(d1) ~= Core.Fingerprint(d2) and Core.Fingerprint(d1) ~= Core.Fingerprint(d3), "14. empreinte : qui, valeur et fourchette")
  check(not Core.Fingerprint(d1):find("[;|,]") and #Core.Fingerprint(d1) <= 20, "14. empreinte courte, sans séparateur")
  -- Identifiant : lettres ASCII du prénom (accents retirés, 12 au plus, « x » sinon) + heure + compteur
  local W = World()
  local E = W.node("Éloïse", "Éloïse", { ["Éloïse"] = 1000 })
  local d = E.e:Challenge("Gorrak", 100, "r")
  check(d.id:match("^lose[0-9a-z]+$") ~= nil, "14. identifiant sans accent (" .. d.id .. ")")
  local X = W.node("Ææ", "Ææ", {})
  check(X.e:Challenge("Gorrak", 100, "r").id:match("^x[0-9a-z]+$") ~= nil, "14. identifiant d'un prénom sans lettre ASCII")
  local Lg = W.node("Abcdefghijklmnop", "Abcdefghijklmnop", {})
  check(Lg.e:Challenge("Gorrak", 100, "r").id:match("^Abcdefghijkl[0-9a-z]+$") ~= nil, "14. 12 lettres au plus")
end

-- 15. Accusé (SetAck) dans le registre
do
  local W = World()
  local A, B = both(W)
  local id = start(W, A, B)
  W.play(1000, DUEL)
  B.e:SetAck({}, { [id] = true }, W.t - 14 * 86400)
  check(ledger(B)[1].state == "refused", "15. refusé par le site")
  check(Core.MyBalance(1000, 0, ledger(B), nil, W.t) == 1000, "15. refusé : plus retiré")
  A.e:SetAck({}, {}, W.t) -- l'accusé couvre depuis maintenant : le duel, fini avant <depuis> + 600, n'est plus ajouté (R2)
  check(ledger(A)[1].state == "unconfirmed", "15. R2 : montré comme pas ajouté")
end

if failures > 0 then
  print(("tavern_test : %d échec(s) sur %d vérifications"):format(failures, checks))
  os.exit(1)
end
print(("tavern_test : %d vérifications, 0 échec"):format(checks))
