-- Taverne (death roll et jetons) : moteur du duel et du solde. Aucune fonction du jeu : tout passe par deps (nom du
-- joueur, heure du serveur, envoi des messages d'addon, sauvegarde, accord du jeu, soldes), d'où les tests hors jeu à deux
-- joueurs (addon/tests/tavern_test.lua). Tavern.lua le branche au jeu, TavernUI.lua le dessine ; les textes vus par le
-- joueur n'y sont pas : le moteur rend des codes (raisons, événements) que l'interface traduit.
--
-- Synchro des jetons (docs/superpowers/specs/2026-12-14-taverne-design.md) :
-- - un jet ne vient que du chat (OnChatRoll) ; l'annonce d'un jet par l'autre addon (TVJ) sert seulement à voir qu'un jet
--   n'a pas été vu (alerte à 10 s, duel annulé sans perte à 60 s) ;
-- - au 1, les deux addons comparent l'empreinte de la suite (TVF, puis TVQ/TVS si elle se perd) : égales, le duel est
--   réglé ; différentes, contesté, rien ne compte ;
-- - seul le perdant confirme (TVL à la guilde ; Tavern.lua en tire la ligne DL pour le site) : après l'accord des
--   empreintes, ou seul au bout de 30 s sans réponse de l'autre addon ; le gagnant sans réponse garde le duel « pending »,
--   qui passe « won » quand il entend le TVL du perdant ;
-- - le solde en jeu ajoute les duels pas encore dans l'accusé du site (TC), jamais un duel fini avant <depuis> + 600 s
--   (règle R2 : il est peut-être déjà dans le solde du site) ni avant le début de la saison (TB), plus rien au bout de
--   14 jours.
local _, ns = ...
ns = ns or {}
local C = {}
ns.TavernCore = C

C.NOADDON = 2 -- défi sans réponse d'addon (s)
C.INVITE = 60 -- défi qui tombe
C.UNSEEN_ALERT, C.UNSEEN_CANCEL = 10, 60 -- jet annoncé pas vu dans le chat
C.SOLO = 30 -- le perdant confirme seul
C.ASK = { 5, 15 } -- nouvelles demandes d'état (TVQ) après le 1 si l'empreinte de l'autre n'est pas arrivée
C.BEHIND = 70 -- l'autre addon n'a pas vu la fin : son annulation tombe au plus 60 s après sa réponse, plus 10 s de marge
C.IDLE = 600 -- aucun jet valable pendant 10 min : annulé sans perte
C.RESUME = 60 -- reprise après un /reload
C.ACK = 14 * 86400 -- accusé sur 14 jours
C.SKEW = 600 -- règle R2
C.MIN_START, C.MAX_START, C.MAX_STAKE = 2, 1000000, 1000000000
C.WEEKLY = 1000
C.MAX_BYTES = 255

local floor = math.floor
local KINDS = { j = true, o = true, r = true }
local ACTIVE = { invited = true, waiting = true, rolling = true }
local WAITING = { won = true, lost = true, pending = true } -- registre : en attente de l'accusé du site

-- Petits outils -----------------------------------------------------------------------------------------------------

local function int(v, lo, hi)
  v = tonumber(v)
  if not v or v ~= floor(v) or v < lo or v > hi then return nil end
  return v
end
local DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz"
local function b36(n)
  n = floor(tonumber(n) or 0)
  if n <= 0 then return "0" end
  local s = ""
  while n > 0 do
    local r = n % 36
    s = DIGITS:sub(r + 1, r + 1) .. s
    n = (n - r) / 36
  end
  return s
end
C.b36 = b36
-- Prénom seul : « Vesper Ombrelune », « Vesper-Forever EU » → Vesper
local function short(name) return (tostring(name or ""):gsub("^%s+", ""):match("^[^%-%s]+")) or "" end
C.Short = short
local function validId(id) return type(id) == "string" and #id >= 1 and #id <= 40 and not id:find("[^A-Za-z0-9_-]") end
-- Code de raison (venu d'un message ou de deps.canDuel) : lettres et chiffres seulement
local function code(s, default)
  s = tostring(s or ""):gsub("[^%w]", ""):sub(1, 16)
  return s ~= "" and s or default
end
local function msg(...) return table.concat({ ... }, ";") end
local function jets(values)
  local t = {}
  for i, v in ipairs(values) do t[i] = b36(v) end
  return table.concat(t, ",")
end
-- Jets d'un TVL : liste en base 36 (chacun de 1 au départ), ou « ~n » ; renvoie valeurs (ou nil) et nombre (nil : illisible)
local function parseJets(s, start)
  local n = s:match("^~(%d+)$")
  if n then return nil, int(n, 1, 200) end
  local out = {}
  for x in (s .. ","):gmatch("([^,]*),") do
    local v = x:match("^[0-9a-z]+$") and tonumber(x, 36)
    if not v or v < 1 or v > start then return nil, nil end
    out[#out + 1] = v
  end
  if #out > 200 then return nil, nil end
  return out, #out
end
-- Comme checkDuelRolls (site) : chaque jet entre 1 et le précédent, un seul 1 à la fin, fait par le perdant (le lanceur
-- jette aux rangs impairs)
local function checkRolls(start, values, lw)
  local prev = start
  for i, v in ipairs(values) do
    if v > prev or (v == 1 and i < #values) then return false end
    prev = v
  end
  return values[#values] == 1 and ((#values % 2 == 1) == (lw == "l"))
end

-- Fonctions pures ---------------------------------------------------------------------------------------------------

-- Empreinte de la suite des jets : rôle (a : lanceur, b : l'autre), valeur et fourchette de chaque jet. Deux sommes de
-- contrôle (Lua 5.1 n'a pas d'opérations sur les bits), plus le nombre de jets.
function C.Fingerprint(duel)
  local h1, h2 = 7, 11
  local rolls = duel and duel.rolls or {}
  for _, r in ipairs(rolls) do
    local s = (r.who == duel.a and "a" or "b") .. ":" .. r.v .. ":" .. r.max .. ","
    for i = 1, #s do
      local c = s:byte(i)
      h1 = (h1 * 31 + c) % 2147483647
      h2 = (h2 * 131 + c) % 2147483629
    end
  end
  return b36(#rolls) .. "." .. b36(h1) .. "." .. b36(h2)
end

-- Versements : mercredi 5 h, heure de Paris (3 h UTC à l'heure d'été, 4 h à l'heure d'hiver ; le changement d'heure
-- tombe un dimanche, jamais un mercredi). Dates calculées sans os.date (aucune dépendance au fuseau de la machine).
local function dayNumber(y, m, d) -- jours depuis le 1er janvier 1970
  if m <= 2 then y = y - 1 end
  local era = floor(y / 400)
  local yoe = y - era * 400
  local doy = floor((153 * (m > 2 and m - 3 or m + 9) + 2) / 5) + d - 1
  return era * 146097 + yoe * 365 + floor(yoe / 4) - floor(yoe / 100) + doy - 719468
end
local function yearOf(day)
  local y = 1970 + floor(day / 365.2425)
  if dayNumber(y, 1, 1) > day then y = y - 1 elseif dayNumber(y + 1, 1, 1) <= day then y = y + 1 end
  return y
end
local function lastSunday(y, m) -- mars et octobre ont 31 jours ; le 1er janvier 1970 était un jeudi
  local last = dayNumber(y, m, 31)
  return last - (last + 4) % 7
end
-- Le premier versement strictement après `after` (secondes Unix)
function C.NextGrant(after)
  after = tonumber(after) or 0
  local day = floor(after / 86400)
  for d = day, day + 8 do
    if (d + 4) % 7 == 3 then
      local y = yearOf(d)
      local summer = d > lastSunday(y, 3) and d < lastSunday(y, 10)
      local at = d * 86400 + (summer and 3 or 4) * 3600
      if at > after then return at end
    end
  end
end
-- Nombre de versements de `from` (le prochain versement donné par le site, compris) à `now`
function C.Grants(from, now)
  from, now = tonumber(from), tonumber(now)
  if not from or not now or from <= 0 then return 0 end
  local n, g = 0, from
  while g and g <= now and n < 5200 do
    n = n + 1
    g = C.NextGrant(g)
  end
  return n
end

-- Accusé du site : { counted, refused, since, seasonStart } (seasonStart : début de la saison, champ 3 de TB ; nil ou 0 :
-- inconnu)
local function sets(ack)
  ack = ack or {}
  local start = tonumber(ack.seasonStart)
  return ack.counted or {}, ack.refused or {}, tonumber(ack.since), (start and start > 0) and start or nil
end
-- Mon solde en jeu : solde du site (TB) + 1 000 par versement passé depuis `nextGrant` + mes duels en jetons finis pas
-- encore dans l'accusé (gains +, pertes −). Pas ajoutés : en attente du perdant (pending), contestés, de plus de 14 jours,
-- comptés ou refusés par le site, ceux finis avant <depuis> + 600 s absents de l'accusé (R2) et ceux finis avant le début
-- de la saison (après « Nouvelle saison », le solde du site repart de 1 000 : un duel de la saison d'avant n'y compte plus).
-- nil sans solde du site.
function C.MyBalance(site, nextGrant, ledger, ack, now)
  if not tonumber(site) then return nil end
  local counted, refused, since, season = sets(ack)
  local total = tonumber(site) + C.WEEKLY * C.Grants(nextGrant, now)
  for _, e in ipairs(ledger or {}) do
    if e.kind == "j" and (e.state == "won" or e.state == "lost") and not counted[e.id] and not refused[e.id]
      and now - e.ended <= C.ACK and not (since and e.ended < since + C.SKEW) and not (season and e.ended < season) then
      total = total + (e.state == "won" and e.stake or -e.stake)
    end
  end
  return total
end

-- Soldes des autres : chaque joueur de TB ({ names, balance, duels, dup }), plus les duels annoncés à la guilde par leur
-- perdant (TVL entendus, engine:Heard()) pas encore dans l'accusé, finis dans la saison (ack.seasonStart). Un TVL compte
-- seulement s'il vient du perdant (expéditeur donné par le jeu, `from`), entre deux joueurs différents de TB sans prénom
-- en double. Renvoie une copie.
-- Mes pertes y sont aussi (engine:Heard()) : pour mon propre solde, Tavern.lua remplace mon entrée par MyBalance.
function C.Others(tb, heard, ack)
  local counted, refused, since, season = sets(ack)
  local out, byName = {}, {}
  for i, p in ipairs(tb or {}) do
    local e = { names = p.names, balance = p.balance, duels = p.duels or 0, dup = p.dup }
    out[i] = e
    if not p.dup then for _, n in ipairs(p.names or {}) do byName[n] = e end end
  end
  for _, r in pairs(heard or {}) do
    local l, w = byName[r.loser or ""], byName[r.winner or ""]
    if r.from and r.loser == r.from and l and w and l ~= w and not counted[r.id] and not refused[r.id]
      and not (since and r.ended < since + C.SKEW) and not (season and r.ended < season) then
      l.balance, w.balance = l.balance - r.stake, w.balance + r.stake
      l.duels, w.duels = l.duels + 1, w.duels + 1
    end
  end
  return out
end

-- Classement : joueurs avec au moins un duel en jetons, par solde puis prénom ; les 10 premiers et ma place (ou nil)
function C.Rank(list, me)
  me = short(me)
  local rows = {}
  for _, p in ipairs(list or {}) do if (p.duels or 0) >= 1 then rows[#rows + 1] = p end end
  table.sort(rows, function(x, y)
    if x.balance ~= y.balance then return x.balance > y.balance end
    return (x.names[1] or "") < (y.names[1] or "")
  end)
  local top, mine = {}, nil
  for i, p in ipairs(rows) do
    local r = { rank = i, names = p.names, balance = p.balance, duels = p.duels, dup = p.dup }
    for _, n in ipairs(p.names or {}) do if n == me then r.me, mine = true, r end end
    if i <= 10 then top[#top + 1] = r end
  end
  return top, mine
end

-- Ligne FRC d'un duel confirmé par son perdant (entrée du registre, ou TVL entendu) :
-- DL;<groupe>;<duel>;<perdant>;<guid perdant>;<gagnant>;<guid gagnant>;<l|w>;<mise>;<départ>;<jets>;<fin>, jets en
-- base 36 ou « ~n » au-delà de 255 octets (comme duelLine, packages/game-data/src/tavern.ts). GUID : e.loserGuid,
-- e.winnerGuid (remplis par Tavern.lua depuis la liste de guilde), vides sinon.
local function lineName(n) return (tostring(n or ""):gsub("[,:+?;|\r\n]", " "):match("^%s*(%S+)")) or "" end
function C.DuelLine(groupId, e)
  local function line(j)
    return msg("DL", (tostring(groupId or ""):gsub("[;|\r\n]", "")), e.id, lineName(e.loser), e.loserGuid or "",
      lineName(e.winner), e.winnerGuid or "", e.lw, e.stake, e.start, j, floor(e.ended))
  end
  if e.rolls then
    local full = line(jets(e.rolls))
    if #full <= C.MAX_BYTES then return full end
  end
  return line("~" .. (e.rolls and #e.rolls or e.n))
end
-- Annonce de la perte à la guilde (expéditeur = perdant) : TVL;<duel>;<gagnant>;<l|w>;<mise>;<départ>;<jets>;<fin>
function C.LossMessage(e)
  local full = msg("TVL", e.id, e.winner, e.lw, e.stake, e.start, jets(e.rolls), floor(e.ended))
  if #full <= C.MAX_BYTES then return full end
  return msg("TVL", e.id, e.winner, e.lw, e.stake, e.start, "~" .. #e.rolls, floor(e.ended))
end

-- Moteur ------------------------------------------------------------------------------------------------------------

local E = {}
E.__index = E

-- deps.store (sauvegardé tel quel) : cur (duel en cours ou dernier duel), ledger (registre des duels finis, du plus ancien
-- au plus récent), heard (TVL entendus, par duel), seen (défis déjà vus, par duel), seq (compteur des identifiants).
-- Deux horloges, à la même échelle (secondes Unix du serveur : les délais d'un duel sont sauvegardés et doivent tenir
-- après un /reload ou une reconnexion) : deps.now() pour les délais, fractions de seconde permises ; deps.serverTime()
-- en secondes entières pour l'identifiant, la fin d'un duel (DL, TVL) et l'âge du registre (sans elle : floor(now())).
function C.New(deps)
  local store = deps.store or {}
  store.seq = store.seq or 0
  store.ledger = store.ledger or {}
  store.heard = store.heard or {}
  store.seen = store.seen or {}
  return setmetatable({ deps = deps, store = store, me = short(deps.me), watch = {} }, E)
end

function E:now() return self.deps.now() end
function E:serverTime()
  if self.deps.serverTime then return floor(self.deps.serverTime()) end
  return floor(self.deps.now())
end
function E:emit(event, x) if self.deps.changed then self.deps.changed(event, x) end end
-- Un message de plus de 255 octets ne part pas (le jeu le refuserait) : événement « oversize » pour le voir
function E:send(m, dist, target)
  if #m > C.MAX_BYTES then return self:emit("oversize", m) end
  self.deps.send(m, dist, target)
end
function E:whisper(d, m) self:send(m, "WHISPER", d.to) end
function E:can(what)
  if not self.deps.canDuel then return true end
  return self.deps.canDuel(what)
end
function E:tokens(name)
  if not self.deps.tokens then return nil end
  return tonumber(self.deps.tokens(name))
end
-- Un duel en cours, ou fini mais pas encore réglé (les jetons ne peuvent pas être misés deux fois)
function E:busy()
  local d = self.store.cur
  return d ~= nil and (ACTIVE[d.state] or (d.state == "finished" and not d.settled)) or false
end
function E:entry(id)
  local L = self.store.ledger
  for i = #L, 1, -1 do if L[i].id == id then return L[i], i end end
end

local function newDuel(id, a, b, me, to, start, kind, stake, state, t)
  return { id = id, a = a, b = b, challenger = a, opp = (a == me) and b or a, to = to, start = start, kind = kind,
    stake = stake, rolls = {}, struck = {}, unseen = {}, state = state, t0 = t }
end

-- Lancer un défi. opp : nom à qui chuchoter (Tavern.lua donne le nom complet). kind : "j" (jetons), "o" (or), "r" (pour
-- rien). Renvoie le duel, ou nil et la raison : busy, self, start, kind, stake, notokens, balance, oppbalance, ou celle
-- de deps.canDuel("send") (combat, boss…).
function E:Challenge(opp, start, kind, stake)
  local name, t = short(opp), self:now()
  if self:busy() then return nil, "busy" end
  if name == "" or name == self.me then return nil, "self" end
  local ok, why = self:can("send")
  if not ok then return nil, code(why, "blocked") end
  start = int(start, C.MIN_START, C.MAX_START)
  if not start then return nil, "start" end
  if kind == "r" then
    stake = 0
  elseif kind == "j" or kind == "o" then
    stake = int(stake, 1, C.MAX_STAKE)
    if not stake then return nil, "stake" end
  else
    return nil, "kind"
  end
  if kind == "j" then
    local mine, theirs = self:tokens(nil), self:tokens(name)
    if not mine or not theirs then return nil, "notokens" end
    if stake > mine then return nil, "balance" end
    if stake > theirs then return nil, "oppbalance" end
  end
  local store = self.store
  store.seq = store.seq + 1
  local letters = self.me:gsub("[^A-Za-z]", ""):sub(1, 12)
  local id = (letters ~= "" and letters or "x") .. b36(self:serverTime()) .. b36(store.seq)
  local d = newDuel(id, self.me, name, self.me, opp, start, kind, stake, "waiting", t)
  store.cur, store.seen[id] = d, self:serverTime()
  self:whisper(d, msg("TVI", id, start, kind, stake))
  self:emit("waiting", d)
  return d
end

-- Le défi reçu (état invited) : accepter, refuser
function E:Accept()
  local d = self.store.cur
  if not d or d.state ~= "invited" then return nil, "none" end
  local ok, why = self:can("accept")
  why = code(why, "blocked")
  if ok and d.kind == "j" then
    local mine = self:tokens(nil)
    if not mine or d.stake > mine then ok, why = false, mine and "balance" or "notokens" end
  end
  if not ok then
    self:whisper(d, msg("TVR", d.id, why))
    self:cancel(d, why)
    return nil, why
  end
  local t = self:now()
  d.state, d.tStart, d.tLast = "rolling", t, t
  self:whisper(d, msg("TVA", d.id, 1))
  self:emit("start", d)
  return d
end
function E:Refuse()
  local d = self.store.cur
  if not d or d.state ~= "invited" then return false end
  self:whisper(d, msg("TVR", d.id, "refused"))
  self:cancel(d, "refused")
  return true
end
-- Annuler (rencontre de boss, abandon…) : possible jusqu'au 1, jamais après (la perte tient)
function E:Cancel(reason)
  local d = self.store.cur
  reason = code(reason, "cancel")
  if not d then return false end
  if d.state == "invited" then
    self:whisper(d, msg("TVR", d.id, reason))
    self:cancel(d, reason)
    return true
  end
  if d.state == "waiting" or d.state == "rolling" then
    self:cancel(d, reason, true)
    return true
  end
  return false
end

function E:Current() return self.store.cur end
-- À qui de jeter, et la fourchette (1 à max) ; nil hors d'un duel en cours
function E:Turn()
  local d = self.store.cur
  if not d or d.state ~= "rolling" then return nil end
  local last = d.rolls[#d.rolls]
  if not last then return d.a, d.start end
  return (last.who == d.a) and d.b or d.a, last.v
end
-- Registre des duels finis, du plus récent au plus ancien
function E:Ledger()
  self:age()
  local out, L = {}, self.store.ledger
  for i = #L, 1, -1 do out[#out + 1] = L[i] end
  return out
end
-- TVL entendus (pas encore vieux de 14 jours), et mes propres pertes en jetons (mine = true, pas à relayer : elles
-- partent déjà par ma ligne DL) : Core.Others, et relais d'officier (Tavern.lua)
function E:Heard()
  self:age()
  local out = {}
  for _, r in pairs(self.store.heard) do out[#out + 1] = r end
  table.sort(out, function(x, y) return x.ended < y.ended end)
  return out
end
-- Duels de la guilde suivis en spectateur (annoncés par TVD, jets lus dans le chat)
function E:Watching()
  local out = {}
  for _, w in pairs(self.watch) do out[#out + 1] = w end
  table.sort(out, function(x, y) return x.at < y.at end)
  return out
end

-- Accusé du site (TC) : comptés, refusés, et l'instant depuis lequel il est complet. Un duel fini avant <depuis> + 600 s
-- et absent de l'accusé n'est jamais ajouté au solde (R2 : il est peut-être déjà dans TB) : il garde son état (une perte
-- reste à envoyer au site), avec e.r2 = true pour l'afficher « pas ajouté ». Un refusé listé compté ensuite (le vrai
-- perdant l'a confirmé après un refus écrit sous son identifiant) devient compté ; un compté ne change plus.
function E:SetAck(counted, refused, since)
  counted, refused, since = counted or {}, refused or {}, tonumber(since)
  local changed = false
  for _, e in ipairs(self.store.ledger) do
    if e.kind == "j" and e.state ~= "counted" and (e.state ~= "refused" or counted[e.id]) then
      local s, r2 = e.state, nil
      if counted[e.id] then s = "counted"
      elseif refused[e.id] then s = "refused"
      elseif since and e.ended < since + C.SKEW and WAITING[s] then r2 = true end
      if s ~= e.state or r2 ~= e.r2 then e.state, e.r2, changed = s, r2, true end
    end
  end
  if changed then self:emit("ledger") end
end

-- Registre : 14 jours sans accusé → unconfirmed ; TVL entendus, défis vus et duels suivis oubliés avec le temps
function E:age()
  local st, t = self:serverTime(), self:now()
  local changed = false
  for _, e in ipairs(self.store.ledger) do
    if e.kind == "j" and WAITING[e.state] and st - e.ended > C.ACK then e.state, changed = "unconfirmed", true end
  end
  if changed then self:emit("ledger") end
  for id, r in pairs(self.store.heard) do if st - r.ended > C.ACK then self.store.heard[id] = nil end end
  for id, at in pairs(self.store.seen) do if st - at > 86400 then self.store.seen[id] = nil end end
  for id, w in pairs(self.watch) do
    if (w.state == "finished" and t - w.last > 30) or t - w.last > C.IDLE then self.watch[id] = nil end
  end
end
-- Au plus 100 duels au registre : les plus anciens déjà réglés partent d'abord (jamais un duel en jetons en attente)
function E:trim()
  local L, i = self.store.ledger, 1
  while #L > 100 and i <= #L do
    if L[i].kind == "j" and WAITING[L[i].state] then i = i + 1 else table.remove(L, i) end
  end
end

-- Déroulé du duel ---------------------------------------------------------------------------------------------------

function E:begin(d)
  local t = self:now()
  d.state, d.tStart, d.tLast = "rolling", t, t
  self:send(msg("TVD", d.id, d.a, d.b, d.kind, d.stake, d.start), "GUILD")
  self:emit("start", d)
end

-- notify : prévenir l'autre addon (TVX)
function E:cancel(d, reason, notify)
  d.state, d.reason = "cancelled", reason
  d.unseen, d.waitEnd = {}, nil
  if notify and d.oppAddon ~= false then self:whisper(d, msg("TVX", d.id, reason)) end
  self:emit("cancelled", d)
end

-- Une seule entrée par duel. Déjà là (TVL du perdant entendu avant que je voie la fin) : son état l'emporte (won, ou celui
-- de l'accusé), sauf une perte vue dans mon chat (ma propre confirmation) ; renvoie l'entrée et true.
function E:record(d, state)
  local values = {}
  for i, r in ipairs(d.rolls) do values[i] = r.v end
  local e = { id = d.id, kind = d.kind, a = d.a, b = d.b, opp = d.opp, start = d.start, stake = d.stake, rolls = values,
    n = #values, loser = d.loser, winner = d.winner, lw = (d.a == d.loser) and "l" or "w", ended = d.ended or floor(d.tEnd),
    fp = d.fp, state = state }
  local old = self:entry(d.id)
  if old then
    if state == "lost" then for k, v in pairs(e) do old[k] = v end else old.fp = d.fp end
    return old, true
  end
  self.store.ledger[#self.store.ledger + 1] = e
  self:trim()
  return e
end

-- Réglé : agreed = empreintes égales (ou TVL du perdant entendu). Le perdant confirme (lost, TVL pour un duel en
-- jetons) ; le gagnant passe won, ou pending sans accord (duel en jetons seulement : l'or ne passe pas par le site).
function E:settle(d, agreed)
  local lost = d.loser == self.me
  local state = lost and "lost" or ((agreed or d.kind ~= "j" or d.oppAddon == false) and "won" or "pending")
  if d.settled then
    if d.result == "pending" and state == "won" then
      d.result = "won"
      local e = self:entry(d.id)
      if e and e.state == "pending" then e.state = "won" end
      self:emit("settled", d)
    end
    return
  end
  d.settled, d.result = true, state
  local e, known = self:record(d, state)
  if known and not lost then d.result = "won" end -- le perdant a déjà confirmé
  if lost and d.kind == "j" then
    -- ma perte compte aussi dans les soldes des autres que je vois (Others) : gardée comme un TVL entendu
    self.store.heard[e.id] = { id = e.id, from = self.me, sender = self.deps.me, loser = self.me, winner = e.winner,
      lw = e.lw, stake = e.stake, start = e.start, rolls = e.rolls, n = e.n, ended = e.ended, at = e.ended, mine = true }
    self:send(C.LossMessage(e), "GUILD")
  end
  self:emit("settled", d)
end

function E:contest(d, quiet)
  d.state = "contested"
  if d.settled then
    local e = self:entry(d.id)
    if e and e.state == "pending" then e.state = "contested" end
  else
    d.settled = true
    local e, known = self:record(d, "contested")
    if known and e.state ~= "contested" then -- le perdant a déjà confirmé (TVL entendu) : le site le comptera
      d.state, d.result = "finished", "won"
      return self:emit("settled", d)
    end
  end
  d.result = "contested"
  if not quiet then self:whisper(d, msg("TVX", d.id, "contested")) end
  self:emit("contested", d)
end

function E:compare(d, fp)
  if fp == C.Fingerprint(d) then self:settle(d, true) else self:contest(d) end
end

function E:finish(d)
  local last = d.rolls[#d.rolls]
  d.state, d.loser = "finished", last.who
  d.winner = (last.who == d.a) and d.b or d.a
  d.tEnd, d.ended = self:now(), self:serverTime()
  d.fp = C.Fingerprint(d)
  d.unseen, d.waitEnd, d.alerted = {}, nil, nil
  self:emit("end", d)
  if d.oppAddon then
    self:whisper(d, msg("TVF", d.id, d.fp))
    if d.theirFp then self:compare(d, d.theirFp) end
  else
    self:settle(d) -- adversaire sans l'addon (or ou pour rien) : rien à comparer
  end
end

-- Un /roll lu dans le chat (le seul jet qui compte) : name tel que le jeu le donne, value, fourchette lo-hi
function E:OnChatRoll(name, value, lo, hi)
  local who, v = short(name), tonumber(value)
  lo, hi = tonumber(lo), tonumber(hi)
  if who == "" or not v or not lo or not hi then return end
  self:watchRoll(who, v, lo, hi)
  local d = self.store.cur
  if not d or d.state ~= "rolling" then return end
  local turn, max = self:Turn()
  local why
  if who ~= d.a and who ~= d.b then
    if lo ~= 1 or hi ~= max then return end -- jet d'un autre pour autre chose (butin…) : pas pour ce duel
    why = "other"
  elseif who ~= turn then
    why = "turn"
  elseif lo ~= 1 or hi ~= max or v ~= floor(v) or v < 1 or v > hi then
    why = "range"
  end
  if why then
    if #d.struck < 50 then d.struck[#d.struck + 1] = { who = who, v = v, lo = lo, hi = hi, why = why } end
    return self:emit("struck", d)
  end
  d.rolls[#d.rolls + 1] = { who = who, v = v, max = max }
  d.tLast = self:now()
  local keep = {}
  for _, u in ipairs(d.unseen) do if u.n > #d.rolls then keep[#keep + 1] = u end end
  d.unseen = keep
  if #keep == 0 and not d.waitEnd then d.alerted = nil end
  if who == self.me and d.oppAddon then self:whisper(d, msg("TVJ", d.id, #d.rolls, v, max)) end
  self:emit("roll", d)
  if v == 1 then self:finish(d) end
end

function E:watchRoll(who, v, lo, hi)
  for _, w in pairs(self.watch) do
    if w.state == "rolling" and (who == w.a or who == w.b) then
      local last = w.rolls[#w.rolls]
      local turn = (not last or last.who == w.b) and w.a or w.b
      local max = last and last.v or w.start
      if who == turn and lo == 1 and hi == max and v >= 1 and v <= max and v == floor(v) then
        w.rolls[#w.rolls + 1] = { who = who, v = v, max = max }
        w.last = self:now()
        if v == 1 then w.state, w.loser, w.winner = "finished", who, (who == w.a) and w.b or w.a end
        self:emit("watch", w)
      end
    end
  end
end

-- Délais : à appeler souvent (Tavern.lua, toutes les secondes environ)
function E:Tick()
  local t = self:now()
  local d = self.store.cur
  if d then self:tickDuel(d, t) end
  if not self.agedAt or t - self.agedAt >= 60 then
    self.agedAt = t
    self:age()
  end
end

function E:tickDuel(d, t)
  if d.state == "waiting" then
    if d.oppAddon == nil and t - d.t0 > C.NOADDON then
      -- pas d'addon en face : jetons impossibles ; or et pour rien d'après le chat seul. TVX ferme un défi arrivé en retard.
      if d.kind == "j" then return self:cancel(d, "noaddon", true) end
      self:whisper(d, msg("TVX", d.id, "noaddon"))
      d.oppAddon = false
      return self:begin(d)
    end
    if t - d.t0 >= C.INVITE then return self:cancel(d, "timeout", true) end
  elseif d.state == "invited" then
    if t - d.t0 >= C.INVITE then
      self:whisper(d, msg("TVR", d.id, "timeout"))
      return self:cancel(d, "timeout")
    end
  elseif d.state == "rolling" then
    if d.resume and t - d.resume.at >= C.RESUME then return self:cancel(d, "reload", true) end
    local first = d.waitEnd
    for _, u in ipairs(d.unseen) do if not first or u.at < first then first = u.at end end
    if first and t - first >= C.UNSEEN_CANCEL then return self:cancel(d, "unseen", true) end
    if first and t - first >= C.UNSEEN_ALERT and not d.alerted then
      d.alerted = true
      self:emit("unseen", d)
    end
    if t - (d.tLast or d.t0) >= C.IDLE then return self:cancel(d, "idle", true) end
  elseif d.state == "finished" and not d.settled then
    d.asked = d.asked or 0
    if d.asked < #C.ASK and t - d.tEnd >= C.ASK[d.asked + 1] then
      d.asked = d.asked + 1
      self:whisper(d, msg("TVQ", d.id))
    end
    if t >= math.max(d.tEnd + C.SOLO, (d.behind or 0) + C.BEHIND) then self:settle(d) end
  end
end

-- Après un /reload : un défi pas encore commencé tombe ; un duel en cours est repris si les deux suites concordent
-- (TVQ, puis TVS de l'autre), sinon annulé sans perte ; un duel fini garde son état (rien n'est rejoué).
function E:Restore()
  local d = self.store.cur
  if not d then return end
  local t = self:now()
  for _, k in ipairs({ "t0", "tStart", "tLast", "tEnd", "waitEnd", "behind" }) do if d[k] and d[k] > t then d[k] = t end end
  for _, u in ipairs(d.unseen or {}) do if u.at > t then u.at = t end end
  if d.state == "invited" then
    self:whisper(d, msg("TVR", d.id, "reload"))
    return self:cancel(d, "reload")
  elseif d.state == "waiting" then
    return self:cancel(d, "reload", true)
  elseif d.state == "rolling" then
    if not d.oppAddon then return self:cancel(d, "reload") end -- personne à qui demander
    d.resume = { at = self:now(), n = #d.rolls, fp = C.Fingerprint(d) }
    self:whisper(d, msg("TVQ", d.id))
  elseif d.state == "finished" and not d.settled and d.oppAddon then
    self:whisper(d, msg("TVQ", d.id))
  end
end

-- Messages d'addon ---------------------------------------------------------------------------------------------------

local H = {}

-- Défi reçu : TVI;<duel>;<départ>;<kind>;<mise>. Réponse tout de suite (l'adversaire sait qu'on a l'addon) : TVA;<duel>;0,
-- ou un refus TVR;<duel>;<raison> (busy, balance, notokens, invalid, ou la raison de deps.canDuel("receive")).
function H.TVI(self, from, sender, f)
  local id = f[2]
  if not validId(id) then return end
  local d = self.store.cur
  if d and d.id == id then -- même défi reçu deux fois : même réponse
    if d.opp ~= from then return end
    if d.state == "invited" then self:whisper(d, msg("TVA", id, 0))
    elseif d.state == "cancelled" then self:whisper(d, msg("TVR", id, d.reason or "cancel"))
    else self:whisper(d, msg("TVA", id, 1)) end
    return
  end
  if self.store.seen[id] then return end -- défi déjà réglé (message en retard ou en double)
  self.store.seen[id] = self:serverTime()
  local start, kind = int(f[3], C.MIN_START, C.MAX_START), f[4]
  local stake = kind == "r" and 0 or int(f[5], 1, C.MAX_STAKE)
  local function no(why) self:send(msg("TVR", id, why), "WHISPER", sender) end
  if not start or not stake or not KINDS[kind] then return no("invalid") end
  if self:busy() then return no("busy") end
  local ok, why = self:can("receive")
  if not ok then return no(code(why, "blocked")) end
  if kind == "j" then
    local mine, theirs = self:tokens(nil), self:tokens(from)
    if not mine or not theirs then return no("notokens") end
    if stake > mine then return no("balance") end
  end
  local n = newDuel(id, from, self.me, self.me, sender, start, kind, stake, "invited", self:now())
  n.oppAddon = true
  self.store.cur = n
  self:whisper(n, msg("TVA", id, 0))
  self:emit("invited", n)
end

-- Réponse au défi : TVA;<duel>;0 (reçu, le joueur n'a pas encore répondu) ou TVA;<duel>;1 (accepté)
function H.TVA(self, from, sender, f)
  local id, d = f[2], self.store.cur
  if not d or d.id ~= id or d.opp ~= from or d.a ~= self.me then
    -- accord pour un de mes défis qui n'est plus en cours : qu'il s'arrête aussi
    if f[3] ~= "0" and validId(id) and self.store.seen[id] then self:send(msg("TVX", id, "gone"), "WHISPER", sender) end
    return
  end
  if d.state == "cancelled" then
    if f[3] ~= "0" then self:whisper(d, msg("TVX", id, d.reason or "cancel")) end
    return
  end
  if d.state ~= "waiting" then return end
  d.oppAddon = true
  if f[3] == "0" then return self:emit("waiting", d) end
  self:begin(d)
end

function H.TVR(self, from, sender, f)
  local d = self.store.cur
  if d and d.id == f[2] and d.opp == from and d.a == self.me and d.state == "waiting" then
    self:cancel(d, code(f[3], "refused"))
  end
end

-- L'autre arrête le duel : TVX;<duel>;<raison> (contested : suites différentes)
function H.TVX(self, from, sender, f)
  local id, reason = f[2], code(f[3], "cancel")
  local d = self.store.cur
  if d and d.id == id and d.opp == from then
    if ACTIVE[d.state] or (d.state == "finished" and not d.settled) then
      if reason == "contested" and d.state == "finished" then return self:contest(d, true) end
      return self:cancel(d, reason)
    end
    if d.result == "pending" then -- gagnant en attente : le perdant l'a annulé ou contesté, il ne comptera pas
      if reason == "contested" then return self:contest(d, true) end
      local _, i = self:entry(id)
      if i then table.remove(self.store.ledger, i) end
      d.result = nil
      return self:cancel(d, reason)
    end
    return
  end
  local e, i = self:entry(id)
  if e then
    if e.state == "pending" and e.opp == from then
      if reason == "contested" then e.state = "contested" else table.remove(self.store.ledger, i) end
      self:emit("ledger", e)
    end
  elseif validId(id) and not self.store.seen[id] then
    self.store.seen[id] = self:serverTime() -- un défi qui arriverait après (message en retard) est déjà fermé
  end
end

-- Jet annoncé par l'autre addon : TVJ;<duel>;<n°>;<valeur>;<max>. Jamais compté : seulement « pas vu » tant que le
-- chat ne l'a pas montré.
function H.TVJ(self, from, sender, f)
  local d = self.store.cur
  if not d or d.id ~= f[2] or d.opp ~= from or d.state ~= "rolling" or not d.oppAddon then return end
  local n = int(f[3], 1, 100000)
  if not n or n <= #d.rolls or #d.unseen >= 20 then return end
  for _, u in ipairs(d.unseen) do if u.n == n then return end end
  d.unseen[#d.unseen + 1] = { n = n, who = from, v = tonumber(f[4]), max = tonumber(f[5]), at = self:now() }
end

-- Empreinte de l'autre à la fin : TVF;<duel>;<empreinte>
function H.TVF(self, from, sender, f)
  local id, fp = f[2], f[3] or ""
  local d = self.store.cur
  if d and d.id == id and d.opp == from then
    if not d.oppAddon then return end -- duel parti sans son addon : seul le chat compte
    if d.state == "rolling" then -- il a vu la fin, pas moi : je réponds où j'en suis, le « pas vu » court
      d.theirFp = fp
      d.waitEnd = d.waitEnd or self:now()
      self:whisper(d, msg("TVS", id, #d.rolls, C.Fingerprint(d)))
    elseif d.state == "finished" and (not d.settled or d.result == "pending") then
      self:compare(d, fp)
    elseif d.state == "cancelled" then
      self:whisper(d, msg("TVX", id, d.reason or "cancel"))
    end
    return
  end
  local e = self:entry(id)
  if e and e.state == "pending" and e.opp == from then
    e.state = (fp == e.fp) and "won" or "contested"
    self:emit("ledger", e)
  end
end

-- Où en est l'autre : TVQ;<duel> → TVS;<duel>;<n° de jets vus>;<empreinte>, ou TVX;<duel>;<raison>
function H.TVQ(self, from, sender, f)
  local id, d = f[2], self.store.cur
  if d and d.id == id and d.opp == from then
    if d.state == "rolling" or d.state == "finished" or d.state == "contested" then
      return self:whisper(d, msg("TVS", id, #d.rolls, C.Fingerprint(d)))
    end
    return self:whisper(d, msg("TVX", id, d.state == "cancelled" and d.reason or "reload"))
  end
  local e = self:entry(id)
  if e and e.opp == from and e.fp then return self:send(msg("TVS", id, e.n, e.fp), "WHISPER", sender) end
  if validId(id) then self:send(msg("TVX", id, "gone"), "WHISPER", sender) end
end

function H.TVS(self, from, sender, f)
  local id, n, fp = f[2], tonumber(f[3]), f[4] or ""
  local d = self.store.cur
  if d and d.id == id and d.opp == from then
    if d.state == "rolling" and d.resume then
      local r = d.resume
      if (n == r.n and fp == r.fp) or (n == #d.rolls and fp == C.Fingerprint(d)) then
        d.resume = nil
        self:emit("resume", d)
      else
        self:cancel(d, "reload", true)
      end
    elseif d.state == "finished" and (not d.settled or d.result == "pending") then
      if n and n < #d.rolls then d.behind = self:now() else self:compare(d, fp) end
    end
    return
  end
  local e = self:entry(id)
  if e and e.state == "pending" and e.opp == from and n == e.n then
    e.state = (fp == e.fp) and "won" or "contested"
    self:emit("ledger", e)
  end
end

-- Début d'un duel annoncé à la guilde par son lanceur : TVD;<duel>;<a>;<b>;<kind>;<mise>;<départ> (spectateurs)
function H.TVD(self, from, sender, f, dist)
  if dist ~= "GUILD" then return end
  local id, a, b, kind, start = f[2], short(f[3]), short(f[4]), f[5], int(f[7], C.MIN_START, C.MAX_START)
  if not validId(id) or a ~= from or b == "" or b == a or b == self.me or not KINDS[kind] or not start then return end
  if self.watch[id] then return end
  local n = 0
  for _ in pairs(self.watch) do n = n + 1 end
  if n >= 10 then return end
  local t = self:now()
  local w = { id = id, a = a, b = b, kind = kind, stake = tonumber(f[6]) or 0, start = start, rolls = {}, state = "rolling", at = t, last = t }
  self.watch[id] = w
  self:emit("watch", w)
end

-- Perte annoncée à la guilde par le perdant (l'expéditeur, donné par le jeu) :
-- TVL;<duel>;<gagnant>;<l|w>;<mise>;<départ>;<jets>;<fin>. Gardée une fois par duel (heard) ; si je suis le gagnant,
-- mon duel est confirmé (won).
function H.TVL(self, from, sender, f, dist)
  if dist ~= "GUILD" then return end
  local id, winner, lw = f[2], short(f[3]), f[4]
  local stake, start, ended = int(f[5], 1, C.MAX_STAKE), int(f[6], C.MIN_START, C.MAX_START), int(f[8], 1, 1e10)
  if not validId(id) or winner == "" or winner == from or (lw ~= "l" and lw ~= "w") or not stake or not start or not ended then return end
  local values, n = parseJets(f[7] or "", start)
  if not n or (values and not checkRolls(start, values, lw)) then return end
  -- duel connu (annoncé par TVD, ou le mien) : l'expéditeur doit en être un des deux joueurs, le gagnant l'autre
  local cur = self.store.cur
  local known = self.watch[id] or (cur and cur.id == id and cur) or self:entry(id)
  if known and not ((from == known.a and winner == known.b) or (from == known.b and winner == known.a)) then return end
  if self.store.heard[id] then return end
  local rec = { id = id, from = from, sender = sender, loser = from, winner = winner, lw = lw, stake = stake, start = start,
    rolls = values, n = n, ended = ended, at = self:serverTime() }
  self.store.heard[id] = rec
  if winner == self.me then self:confirmed(rec) end
  self:emit("heard", rec)
end

-- Le perdant a confirmé un duel que j'ai gagné : il comptera sur le site, mon registre le montre « won »
function E:confirmed(rec)
  local d = self.store.cur
  if d and d.id == rec.id and d.winner == self.me and d.state ~= "cancelled" then
    if d.state == "contested" then
      d.state, d.result = "finished", "pending"
      local e = self:entry(d.id)
      if e then e.state = "pending" end
    end
    return self:settle(d, true)
  end
  local e = self:entry(rec.id)
  if e then
    if e.winner == self.me and (e.state == "pending" or e.state == "contested") then
      e.state = "won"
      self:emit("ledger", e)
    end
    return
  end
  local a, b = rec.loser, self.me
  if rec.lw == "w" then a, b = b, a end
  self.store.ledger[#self.store.ledger + 1] = { id = rec.id, kind = "j", a = a, b = b, opp = rec.loser, start = rec.start,
    stake = rec.stake, rolls = rec.rolls, n = rec.n, loser = rec.loser, winner = self.me, lw = rec.lw, ended = rec.ended,
    state = "won" }
  self:trim()
  self:emit("ledger")
end

-- Message d'addon reçu : sender tel que le jeu le donne (nom complet), fields = message découpé aux « ; » (fields[1] :
-- code), dist : "WHISPER" ou "GUILD". Les messages de guilde que le jeu me renvoie sont ignorés.
function E:OnMessage(sender, fields, dist)
  if type(fields) ~= "table" then return end
  local from = short(sender)
  if from == "" or from == self.me then return end
  local h = H[fields[1]]
  if h then h(self, from, sender, fields, dist) end
end

return C
