-- Taverne (death roll et jetons, 1.10.0) : ce que voit le joueur. Fenêtres « Défier <nom> », défi reçu, duel animé (une
-- aiguille balaie la fourchette et se pose sur le jet : variante B de la maquette), « Death roll · à côté » (spectateur),
-- onglet Taverne de la fenêtre principale, Options › Taverne, clic droit « Défier au death roll », /dr et le duel d'essai
-- contre un mannequin. Tavern.lua fait le reste (moteur, messages, soldes, or) : ici, aucun message d'addon, rien d'écrit
-- dans le chat, aucune écriture dans les tables de Blizzard (UnitPopup*) : des accroches seulement.
-- Combat : aucune fenêtre ne s'ouvre. « Lancer » est un bouton sécurisé du jeu qui exécute « /roll 1 N » au clic du joueur ;
-- ses attributs ne changent que hors combat (InCombatLockdown). La fenêtre du duel (protégée, puisqu'elle porte ce bouton) se
-- cache juste avant le verrouillage du combat (PLAYER_REGEN_DISABLED) et revient après (PLAYER_REGEN_ENABLED) si le duel
-- continue. Spec : docs/superpowers/specs/2026-12-14-taverne-design.md ; maquettes maquette-taverne-jeu.png et -duel.mp4.
local ADDON, ns = ...
local L, N = ns.L, ns.N
local TU = {}
ns.TavernUI = TU
local T, K = ns.Tavern, ns.Kit
local C, GOLD, INK, GREEN = K.C, K.GOLD, K.INK, K.GREEN
local RED = "|cffff6b5e"
local GOLDC, INKC, REDC = { C.gold[1], C.gold[2], C.gold[3] }, { C.ink[1], C.ink[2], C.ink[3] }, { 1, 0.42, 0.37 }
local W = {} -- fenêtres, construites au premier besoin : challenge, incoming, duel, spectator (aussi pour les tests hors jeu)
TU.W = W

local ICON = "Interface\\Icons\\INV_Misc_Dice_02"
local SKULL = "Interface\\TargetingFrame\\UI-RaidTargetingIcon_8"
-- Icônes de classe rondes (même découpe que CLASS_ICON_TCOORDS) : rondes sans masque, comme le cercle doré autour
local CLASSES = "Interface\\TargetingFrame\\UI-Classes-Circles"
local UNKNOWN = "Interface\\Icons\\INV_Misc_QuestionMark"
local MASK = "Interface\\CharacterFrame\\TempPortraitAlphaMask"
-- Clic droit : menus du nouveau système de Blizzard, et leurs équivalents de l'ancienne méthode (UnitPopup)
local TAGS = { "MENU_UNIT_PLAYER", "MENU_UNIT_TARGET", "MENU_UNIT_PARTY", "MENU_UNIT_RAID_PLAYER", "MENU_UNIT_FRIEND", "MENU_UNIT_CHAT_ROSTER" }
local OLD = { PLAYER = true, TARGET = true, PARTY = true, RAID_PLAYER = true, FRIEND = true, CHAT_ROSTER = true }
-- Sons du jeu (noms de SOUNDKIT de Classic ; un nom absent du client : pas de son)
local SOUNDS = { invite = "IG_PLAYER_INVITE", sweep = "U_CHAT_SCROLL_BUTTON", land = "LOOT_WINDOW_COIN_SOUND", tense = "RAID_WARNING",
  win = "LEVEL_UP", lose = "IG_QUEST_FAILED" }
-- Raisons rendues par le moteur et Tavern.lua (codes), en clair
local REASON = { busy = N("déjà un duel en cours"), self = N("pas contre toi-même"), start = N("départ de 2 à 1 000 000"),
  stake = N("enjeu invalide"), kind = N("enjeu invalide"), notokens = N("pas de jetons avec ce joueur"), balance = N("pas assez de jetons"),
  oppbalance = N("l'autre n'a pas assez de jetons"), invalid = N("défi illisible"), refused = N("refusé"), timeout = N("pas de réponse en 60 s"),
  noaddon = N("l'autre n'a pas l'addon : pas de jetons"), unseen = N("un jet n'a pas été vu dans le chat"), idle = N("aucun jet pendant 10 min"),
  reload = N("interface rechargée"), gone = N("duel inconnu de l'autre addon"), cancel = N("annulé"), contested = N("contesté"),
  combat = N("en combat"), boss = N("rencontre de boss"), chat = N("chat caché par le jeu"), off = N("défis coupés"),
  hidden = N("le jeu cache les jets aux addons ici (champ de bataille)") }
local MONTHS = { N("janvier"), N("février"), N("mars"), N("avril"), N("mai"), N("juin"), N("juillet"), N("août"), N("septembre"),
  N("octobre"), N("novembre"), N("décembre") }
local ACTIVE = { waiting = true, rolling = true }

--------------------------------------------------------------------------------------------------------------------
-- Outils
--------------------------------------------------------------------------------------------------------------------
-- Réglages et repères de l'interface (ForeverRosterDB.tavern.opts) : start, stake, gold (valeurs proposées), tokenNotice
-- (ligne du site déjà dite), seenTab (onglet déjà ouvert : plus de badge « NOUVEAU ») ; receive, spectate, sound, oldMenu
-- par T.Opt
local function opts() return T.Store().opts end
local function short(n) return ns.TavernCore.Short(ns.text(n)) end
local function first(n) return ns.Group.First(n) end
local function me() return short(UnitName and UnitName("player")) end
local function combat() return InCombatLockdown ~= nil and InCombatLockdown() == true end
local function say(text) ns.print(text) end
-- Jet pas vu alors que le jeu cachait des messages système : c'est lui qui cache les jets (champ de bataille, 1.10.1)
local function hidden() return ns.Tavern and ns.Tavern.ChatHidden and ns.Tavern.ChatHidden() or false end
local function reason(code)
  if code == "unseen" and hidden() then code = "hidden" end
  return REASON[code] and L[REASON[code]] or tostring(code or "?")
end
-- 2 350 (français), 2,350 (anglais)
local function num(n)
  n = math.floor(tonumber(n) or 0)
  local s = tostring(math.abs(n)):reverse():gsub("(%d%d%d)", "%1" .. (ns.Lang() == "fr" and " " or ",")):reverse()
  return (n < 0 and "-" or "") .. s:gsub("^[ ,]", "")
end
local function stakeText(kind, stake)
  if kind == "j" then return L("%s jetons", num(stake)) end
  if kind == "o" then return L("%s po", num(stake)) end
  return L["pour rien"]
end
local function yes(fn, ...)
  if type(fn) ~= "function" then return false end
  local ok, v = pcall(fn, ...)
  return ok and not ns.secret(v) and v and true or false
end
-- Nom d'une unité tel que le jeu le donne : « Prénom-Nom » (nom de famille de Forever, ou royaume ailleurs), ou le prénom
local function unitName(unit)
  if type(UnitName) ~= "function" then return nil end
  local ok, n, second = pcall(UnitName, unit)
  n, second = ok and ns.str(n), ok and ns.str(second)
  if not n or n == "" then return nil end
  return (second and second ~= "") and (n .. "-" .. second) or n
end
local function playerName(unit) return yes(UnitIsPlayer, unit) and unitName(unit) or nil end
local function groupUnits()
  local out, raid = {}, yes(IsInRaid)
  if not raid and not yes(IsInGroup) then return out end
  local n = raid and GetNumGroupMembers and GetNumGroupMembers() or 4
  n = (not ns.secret(n) and tonumber(n)) or 0
  for i = 1, math.min(n, 40) do out[#out + 1] = (raid and "raid" or "party") .. i end
  return out
end
-- Unité du jeu de ce joueur (moi, ma cible, mon groupe), pour le portrait
local function unitFor(name)
  local key = first(name)
  if key == "" then return nil end
  if key == first(me()) then return "player" end
  local units = groupUnits()
  table.insert(units, 1, "target")
  for _, u in ipairs(units) do
    local n = playerName(u)
    if n and first(n) == key then return u end
  end
end
local function classFor(name, unit)
  if unit and type(UnitClass) == "function" then
    local ok, _, cls = pcall(UnitClass, unit)
    if ok and ns.str(cls) then return cls end
  end
  local gd = ns.Guild and ns.Guild.Current and ns.Guild.Current()
  local key = first(name)
  for _, m in ipairs(gd and gd.roster and gd.roster.members or {}) do
    if key ~= "" and m.key == key and type(m.class) == "string" and m.class ~= "" then return m.class end
  end
end
-- Portrait : le vrai quand le jeu donne une unité, sinon l'icône de la classe, sinon une icône neutre
local function face(parent, size)
  local t = parent:CreateTexture(nil, "ARTWORK")
  t:SetSize(size, size)
  -- Pas de masque : le client refuse SetTexCoord sur une texture masquée (icône de classe), et le portrait du jeu est déjà rond
  return t
end
local function paintFace(tex, name)
  local unit = name and unitFor(name)
  if unit and type(SetPortraitTexture) == "function" and pcall(SetPortraitTexture, tex, unit) then tex:SetTexCoord(0, 1, 0, 1) return end
  local c = type(CLASS_ICON_TCOORDS) == "table" and CLASS_ICON_TCOORDS[classFor(name, unit) or ""]
  if c then tex:SetTexture(CLASSES) tex:SetTexCoord(c[1], c[2], c[3], c[4]) return end
  tex:SetTexture(UNKNOWN) tex:SetTexCoord(0.08, 0.92, 0.08, 0.92)
end
local function nameColor(f, name)
  local c = (RAID_CLASS_COLORS or {})[classFor(name, unitFor(name)) or ""]
  if c and c.r then f:SetTextColor(c.r, c.g, c.b) else f:SetTextColor(C.ink[1], C.ink[2], C.ink[3]) end
end
local function fs(parent, template, justify)
  local f = parent:CreateFontString(nil, "OVERLAY", template or "GameFontHighlight")
  f:SetJustifyH(justify or "LEFT")
  return f
end
local function restyle(b, label, gold) K.styleStatus(b, label, gold and GOLDC or INKC, gold or false) end
local function sbtn(parent, w, label, gold, onClick)
  local b = K.statusButton(parent)
  b:SetSize(w, K.tall(22))
  restyle(b, label or "", gold)
  if onClick then b:SetScript("OnClick", onClick) end
  return b
end
local function editBox(parent, w, max)
  local ok, e = pcall(CreateFrame, "EditBox", nil, parent, "InputBoxTemplate")
  if not ok or not e then e = CreateFrame("EditBox", nil, parent) end
  e:SetSize(w, K.tall(22))
  e:SetAutoFocus(false)
  if e.SetNumeric then e:SetNumeric(true) end
  if e.SetMaxLetters then e:SetMaxLetters(max) end
  if ChatFontNormal then e:SetFontObject(ChatFontNormal) end
  e:SetScript("OnEnterPressed", function(self) self:ClearFocus() end)
  e:SetScript("OnEscapePressed", function(self) self:ClearFocus() end)
  return e
end
-- Fenêtre du site (Kit) à sa place, avec une étiquette dorée à droite du titre (enjeu, « défi ») ; noEscape : hors de
-- UISpecialFrames (fenêtre du duel : Échap ne la ferme pas, elle porte le bouton sécurisé)
local function window(name, w, h, point, noEscape)
  local f = K.window(name, "", w, h, ICON, noEscape)
  f:ClearAllPoints() f:SetPoint(point[1], point[2], point[3], point[4], point[5])
  f.tag = fs(f, "GameFontHighlightSmall", "RIGHT")
  f.tag:SetPoint("TOPRIGHT", -38, -8) f.tag:SetTextColor(C.gold[1], C.gold[2], C.gold[3])
  return f
end
-- Bouton placé par rapport à sa fenêtre ; son rectangle est gardé (b.rect) pour vérifier hors jeu que rien ne se chevauche
local function place(b, point, x, y, w)
  b:ClearAllPoints() b:SetPoint(point, x, y) b:SetSize(w, K.tall(22))
  b.rect = { point, x, y, w, K.tall(22) }
end
-- Lien à la largeur de son texte, centré sous le cadran (loin des boutons du pied)
local LINK_Y = -258
local function fitLink(b, text)
  b:SetText(text)
  local f = b.GetFontString and b:GetFontString()
  local tw = f and f.GetStringWidth and f:GetStringWidth()
  if type(tw) ~= "number" or tw <= 0 then
    local plain = text:gsub("[\128-\191]", "") -- un caractère par lettre accentuée
    tw = 7 * #plain
  end
  place(b, "TOP", 0, LINK_Y, math.ceil(tw) + 10)
end
local function play(key)
  if not T.Opt("sound") or type(PlaySound) ~= "function" or type(SOUNDKIT) ~= "table" then return end
  local id = SOUNDKIT[SOUNDS[key]]
  if id then pcall(PlaySound, id) end
end
-- À qui de jeter et la fourchette (1 à max), comme le moteur ; nil hors d'un duel en cours
local function turnOf(d)
  if not d or d.state ~= "rolling" then return nil end
  local last = d.rolls[#d.rolls]
  if not last then return d.a, d.start end
  return (last.who == d.a) and d.b or d.a, last.v
end
local function whoText(r)
  if r.who == me() then return L("Tu obtiens %d (1-%d)", r.v, r.max) end
  return L("%s obtient %d (1-%d)", r.who, r.v, r.max)
end

--------------------------------------------------------------------------------------------------------------------
-- Cadran (fenêtre du duel et spectateur) : historique des jets et jets barrés, grand chiffre (ou tête de mort),
-- « X obtient … », piste avec l'aiguille et fourchette. Les jets arrivent en file (Sync) et s'animent un par un (Step).
--------------------------------------------------------------------------------------------------------------------
local SEGS = { 0.16, 0.18, 0.2, 0.21, 0.25 } -- cinq allers-retours de l'aiguille, de plus en plus lents
local function ease(x) return x < 0.5 and 2 * x * x or 1 - (-2 * x + 2) ^ 2 / 2 end
local Dial = {}
Dial.__index = Dial
local function dial(f, width, size, top)
  local D = setmetatable({ width = width, queue = {}, count = 0, shown = 0, pos = 0.02 }, Dial)
  D.trail = fs(f, "GameFontHighlightSmall") D.trail:SetPoint("TOP", f, "TOP", 0, top)
  D.struck = fs(f, "GameFontHighlightSmall") D.struck:SetPoint("LEFT", D.trail, "RIGHT", 8, 0) D.struck:SetTextColor(REDC[1], REDC[2], REDC[3])
  D.strike = f:CreateTexture(nil, "OVERLAY") D.strike:SetHeight(1) K.solid(D.strike, REDC)
  D.strike:SetPoint("LEFT", D.struck, "LEFT", -1, 0) D.strike:SetPoint("RIGHT", D.struck, "RIGHT", 1, 0) D.strike:Hide()
  D.big = f:CreateFontString(nil, "OVERLAY") K.titleFont(D.big, size) D.big:SetPoint("TOP", f, "TOP", 0, top - 16)
  D.skull = f:CreateTexture(nil, "OVERLAY") D.skull:SetSize(size, size) D.skull:SetPoint("TOP", f, "TOP", 0, top - 16)
  D.skull:SetTexture(SKULL) D.skull:Hide()
  D.who = fs(f, nil, "CENTER") D.who:SetPoint("TOP", f, "TOP", 0, top - 22 - size)
  local tr = CreateFrame("Frame", nil, f)
  tr:SetSize(width, 22) tr:SetPoint("TOP", f, "TOP", 0, top - 44 - size)
  local bg = tr:CreateTexture(nil, "BACKGROUND") bg:SetAllPoints() K.solid(bg, C.panel2)
  K.edges(tr, C.line2)
  D.cut = tr:CreateTexture(nil, "ARTWORK") D.cut:SetPoint("TOPRIGHT", -1, -1) D.cut:SetPoint("BOTTOMRIGHT", -1, 1) K.solid(D.cut, C.bg) D.cut:Hide()
  D.needle = tr:CreateTexture(nil, "OVERLAY") D.needle:SetSize(3, 28) K.solid(D.needle, C.gold)
  D.lo = fs(tr, "GameFontHighlightSmall") D.lo:SetPoint("TOPLEFT", tr, "BOTTOMLEFT", 0, -2) D.lo:SetText("1")
  D.hi = fs(tr, "GameFontHighlightSmall", "RIGHT") D.hi:SetPoint("TOPRIGHT", tr, "BOTTOMRIGHT", 0, -2)
  D.track = tr
  return D
end
function Dial:Needle(pos)
  self.pos = pos
  self.needle:ClearAllPoints() self.needle:SetPoint("CENTER", self.track, "LEFT", pos * self.width, 0)
end
-- Partie de la piste au-delà du jet, assombrie (frac de la largeur)
function Dial:Cut(frac)
  if frac <= 0 then self.cut:Hide() return end
  self.cut:SetWidth(math.max(1, frac * self.width - 2)) self.cut:Show()
end
function Dial:Big(text, tint)
  self.big:SetText(text)
  local c = tint == "dim" and { 0.55, 0.48, 0.27 } or tint == "red" and REDC or GOLDC
  self.big:SetTextColor(c[1], c[2], c[3])
end
-- « départ 1000 > 523 > 87 » (au-delà de 5 jets : « … » et les 4 derniers), puis les jets non valables, barrés
function Dial:Trail(d)
  local from, parts = self.shown > 5 and self.shown - 3 or 1, {}
  parts[1] = from == 1 and L("départ %d", d.start) or "…"
  for i = from, self.shown do parts[#parts + 1] = tostring(d.rolls[i].v) end
  self.trail:SetText(table.concat(parts, " " .. K.chevron("right", 12, K.C.ink) .. " "))
  local s, struck = {}, d.struck or {}
  for i = math.max(1, #struck - 2), #struck do s[#s + 1] = tostring(struck[i].v) end
  self.struck:SetText(table.concat(s, ", "))
  if #s > 0 then self.strike:Show() else self.strike:Hide() end
end
-- État posé, sans animation, après n jets (tous par défaut) : un duel qu'on rouvre ne rejoue pas son historique
function Dial:Static(d, n)
  n = n or #d.rolls
  self.queue, self.anim, self.count, self.shown = {}, nil, n, n
  local r = d.rolls[n]
  self:Cut(0)
  if r and r.v == 1 then self.big:Hide() self.skull:Show() else self.big:Show() self.skull:Hide() end
  if r then self:Big(tostring(r.v), r.v <= 20 and "red" or nil) self.who:SetText(whoText(r)) self.hi:SetText(tostring(r.v))
  else self:Big(tostring(d.start), "dim") self.who:SetText("") self.hi:SetText(tostring(d.start)) end
  self:Needle((r and r.v > 1) and 0.98 or 0.02)
  self:Trail(d)
end
function Dial:Sync(d)
  for i = self.count + 1, #d.rolls do self.queue[#self.queue + 1] = d.rolls[i] end
  self.count = #d.rolls
end
function Dial:Busy() return self.anim ~= nil or #self.queue > 0 end
-- Une image de l'animation. on(étape, jet) : « start », « land » (posé), « done ». Variante B : l'aiguille passe par cinq
-- points en ralentissant (1,5 s, 2 s sous 20) et se pose ; 0,25 s après, la partie au-delà s'assombrit ; 0,9 s après, la
-- fourchette repart de 1 à la valeur (un 1 : tête de mort).
function Dial:Step(dt, d, on)
  local a = self.anim
  if not a then
    local r = table.remove(self.queue, 1)
    if not r then return end
    local target = 0.02 + (r.v - 1) / math.max(1, r.max - 1) * 0.96
    self.anim = { r = r, t = 0, dur = r.max <= 20 and 2 or 1.5, pts = { self.pos, 0.92, 0.14, 0.78, 0.3, target } }
    self.big:Show() self.skull:Hide() self:Big("?", "dim") self.who:SetText("") self:Cut(0)
    return on("start", r)
  end
  a.t = a.t + dt
  local r = a.r
  if not a.landed then
    local t = a.t / a.dur
    if t < 1 then
      local acc, i = 0, 1
      while i < #SEGS and t > acc + SEGS[i] do acc, i = acc + SEGS[i], i + 1 end
      return self:Needle(a.pts[i] + (a.pts[i + 1] - a.pts[i]) * ease(math.min(1, (t - acc) / SEGS[i])))
    end
    a.landed = true
    self:Needle(a.pts[6])
    self.shown = self.shown + 1
    self:Big(tostring(r.v), r.v <= 20 and "red" or nil)
    self.who:SetText(whoText(r))
    self:Trail(d)
    on("land", r)
  end
  local after = a.t - a.dur
  if after >= 0.25 and not a.cut then a.cut = true self:Cut(1 - self.pos) end
  if r.v == 1 and after >= 0.3 and not a.skull then a.skull = true self.big:Hide() self.skull:Show() end
  if after >= 0.9 then
    self:Cut(0)
    if r.v > 1 then self:Needle(0.98) self.hi:SetText(tostring(r.v)) end
    self.anim = nil
    on("done", r)
  end
end

--------------------------------------------------------------------------------------------------------------------
-- Fenêtre du duel
--------------------------------------------------------------------------------------------------------------------
local later, menus = nil, { new = false, old = false, said = false } -- duel à remontrer après le combat ; clic droit
local paintDuel
local function debtOf(d)
  for _, x in ipairs(T.Debts()) do if x.id == d.id and x.owe and not x.paid then return x end end
end
local function endText(d)
  local opp, stake = d.opp, stakeText(d.kind, d.stake)
  if d.loser == me() then
    if d.kind == "o" then return L("Tu as fait 1 ! Tu dois %s à %s.", stake, opp) end
    if d.kind == "j" then return L("Tu as fait 1 ! %s gagne %s.", opp, stake) end
    return L("Tu as fait 1 ! %s gagne.", opp)
  end
  if d.kind == "r" then return L("%s a fait 1 ! Tu gagnes.", opp) end
  return L("%s a fait 1 ! Tu gagnes %s.", opp, stake)
end
-- « Prévenir » (adversaire sans l'addon) : le texte prêt dans la zone de saisie, le joueur appuie lui-même sur Entrée
local function warnText(d)
  local enjeu = stakeText(d.kind, d.stake)
  if #d.rolls == 0 then return L("Death roll ! /roll %d (enjeu %s)", d.start, enjeu) end
  local _, max = turnOf(d)
  return L("Death roll ! À toi : /roll %d (enjeu %s)", max or d.rolls[#d.rolls].v, enjeu)
end
local function pay(x)
  local ok, why = T.Pay(x)
  if ok then return end
  if why == "target" then say(L("Cible %s pour ouvrir l'échange.", x.who))
  elseif why == "notrade" then say(L["L'échange ne s'ouvre pas : paie à la main, puis « Payé »."]) end
end
-- Duel d'essai (/dr essai) : jets tirés ici, jamais envoyés ni gardés
local function trialRoll(w)
  local d = w.d
  local who, max = turnOf(d)
  if not (d and d.trial and who) then return end
  local v = math.random(1, max)
  d.rolls[#d.rolls + 1] = { who = who, v = v, max = max }
  if v == 1 then d.state, d.loser, d.winner = "finished", who, (who == d.a) and d.b or d.a end
  w.dial:Sync(d)
  paintDuel(w)
end
local function cancel(w)
  local d = w.d
  if not d then return end
  if d.trial then d.state, d.reason = "cancelled", "cancel" w.dial:Static(d) return paintDuel(w) end
  local E = T.Engine()
  if E and E:Current() == d then E:Cancel("cancel") end
end

function paintDuel(w)
  local d, D, my = w.d, w.dial, me()
  if not d then return end
  local opp, anim = d.opp, D:Busy()
  local turn, max = turnOf(d)
  local tokens = d.kind == "j" and not d.trial
  local ended = not anim and not ACTIVE[d.state]
  w.tag:SetText(d.trial and L["essai"] or d.kind == "r" and L["pour rien"] or L("enjeu : %s", stakeText(d.kind, d.stake)))
  -- Joueurs : solde (jetons), à qui le tour (cercle doré), qui gagne
  local function sub(who, base)
    local parts = {}
    if base ~= "" then parts[1] = base end
    if turn == who and not anim then parts[#parts + 1] = who == my and L["ton tour"] or L["son tour"] end
    if ended and d.state == "finished" and d.winner == who then parts[#parts + 1] = L["gagne"] end
    return table.concat(parts, " · ")
  end
  local theirs = tokens and T.Tokens(opp)
  w.meName:SetText(my) w.oppName:SetText(opp)
  w.meSub:SetText(sub(my, tokens and L("toi · %s jetons", num(T.Tokens() or 0)) or L["toi"]))
  w.oppSub:SetText(sub(opp, theirs and L("%s jetons", num(theirs)) or ""))
  if turn == my and not anim then w.meRing:Show() else w.meRing:Hide() end
  if turn == opp and not anim then w.oppRing:Show() else w.oppRing:Hide() end
  if d.oppAddon == false and not d.trial then w.noaddon:SetText(L("%s n'a pas l'addon : ton addon suit ses /roll.", opp)) w.noaddon:Show() else w.noaddon:Hide() end
  D:Trail(d)
  -- Message : jet en cours d'animation, attente, à qui le tour, fin
  local msg, gold = "", false
  if anim then
    local r = D.anim and D.anim.r or D.queue[1]
    msg = r.who == my and L("Tu lances /roll 1-%d…", r.max) or L("%s lance /roll 1-%d…", r.who, r.max)
  elseif d.state == "waiting" then msg = d.oppAddon and L("%s a l'addon : en attente de sa réponse…", opp) or L("Défi envoyé à %s…", opp)
  elseif d.state == "rolling" then
    if d.alerted then msg, gold = hidden() and L("Jet pas vu : %s.", reason("hidden")) or L["Jet pas vu : rapprochez-vous ou groupez-vous."], true
    elseif turn == my then msg = L["À toi de lancer."]
    elseif d.oppAddon == false then msg = L("En attente du /roll 1-%d de %s…", max, opp)
    else msg = L("Au tour de %s…", opp) end
  elseif d.state == "finished" then msg, gold = endText(d), true
  elseif d.state == "contested" then msg = L["Contesté : vos suites de jets diffèrent, rien ne compte."]
  elseif d.state == "cancelled" then msg = L("Duel annulé : %s. Rien ne compte.", reason(d.reason)) end
  w.msg:SetText(msg)
  local mc = gold and GOLDC or INKC
  w.msg:SetTextColor(mc[1], mc[2], mc[3])
  -- Lancer : visible pendant le duel ; le bouton sécurisé par-dessus à mon tour (vrai duel), réglé hors combat seulement
  local mine = d.state == "rolling" and turn == my and not anim
  if d.state == "rolling" then
    restyle(w.rollVis, mine and L("Lancer (1-%d)", max) or L("En attente (1-%d)", max), mine and not w.greyed)
    w.rollVis:SetAlpha(w.greyed and 0.45 or 1)
    w.rollVis:Show()
  else w.rollVis:Hide() end
  if not combat() then
    if mine and not d.trial then
      if w.rollN ~= max then w.roll:SetAttribute("macrotext", "/roll 1 " .. max) w.rollN = max end
      w.roll:Show()
    else w.roll:Hide() end
  end
  if d.state == "rolling" and d.oppAddon == false and not d.trial and (#d.rolls == 0 or turn == opp) then
    restyle(w.warn, L("Prévenir %s", opp)) w.warn:Show()
  else w.warn:Hide() end
  -- Fin : Revanche (Rejouer pour l'essai) ; or perdu : Payer et Plus tard ; en cours : annuler le duel
  local debt = ended and d.state == "finished" and d.kind == "o" and not d.trial and debtOf(d)
  if ended then restyle(w.primary, d.trial and L["Rejouer"] or L["Revanche"], true) w.primary:Show() else w.primary:Hide() end
  if debt then restyle(w.pay, L("Payer %s", L("%s po", num(debt.copper / 10000))), true) w.pay.debt = debt w.pay:Show() else w.pay.debt = false w.pay:Hide() end
  if ACTIVE[d.state] then fitLink(w.link, L["Annuler le duel"]) w.link.later = false w.link:Show()
  elseif debt then fitLink(w.link, L["Plus tard"]) w.link.later = true w.link:Show()
  else w.link:Hide() end
  -- Sous 20 : le cadre pulse en rouge tant que le duel continue
  local last = d.rolls[D.shown]
  w.tense = (d.state == "rolling" and last ~= nil and last.v <= 20 and last.v > 1) or false
  if not w.tense then for _, t in ipairs(w.red) do t:Hide() end end
  if ended and w:IsShown() then w.seenEnd = d.id end
end

-- Tremblement de 0,38 s à chaque jet sous 20 (le cadre entier, comme la maquette)
local SHAKE = { { 0, 0 }, { -5, 1 }, { 4, -2 }, { -3, 2 }, { 2, -1 }, { 0, 0 } }
local function shake(w, dt)
  if not w.shakeT or combat() then return end
  if not w.base then
    local p, rel, rp, x, y = w:GetPoint(1)
    if not p then w.shakeT = false return end
    w.base = { p, rel, rp, x or 0, y or 0 }
  end
  w.shakeT = w.shakeT + dt
  local k = math.min(1, w.shakeT / 0.38) * 5
  local i = math.min(4, math.floor(k))
  local u, a, b, bs = k - i, SHAKE[i + 1], SHAKE[i + 2], w.base
  w:SetPoint(bs[1], bs[2], bs[3], bs[4] + a[1] + (b[1] - a[1]) * u, bs[5] + a[2] + (b[2] - a[2]) * u)
  if w.shakeT >= 0.38 then w.shakeT, w.base = false, false end
end
local function onUpdate(w, dt)
  local d = w.d
  if not d then return end
  w.dial:Step(dt, d, function(what, r)
    if what == "land" then
      if r.v <= 20 then w.shakeT = 0 end
      play(r.v == 1 and (r.who == me() and "lose" or "win") or r.v <= 20 and "tense" or "land")
    else
      if what == "start" then play("sweep") end
      paintDuel(w)
    end
  end)
  shake(w, dt)
  if w.tense then
    w.pulse = (w.pulse or 0) + dt
    local a = 0.35 + 0.65 * (0.5 + 0.5 * math.sin(w.pulse * 2 * math.pi))
    for _, t in ipairs(w.red) do t:Show() t:SetAlpha(a) end
  end
  -- Essai : le mannequin jette 0,8 s après que mon jet s'est posé
  if d.trial and d.state == "rolling" and not w.dial:Busy() and turnOf(d) == d.b then
    w.bot = (w.bot or 0) + dt
    if w.bot >= 0.8 then w.bot = false trialRoll(w) end
  end
end
-- Bouton sécurisé au-dessus du bouton visible (niveau recalculé après chaque passage au premier plan), hors combat
local function relevel(w)
  if combat() then return end
  local level = w.rollVis.GetFrameLevel and w.rollVis:GetFrameLevel()
  if type(level) == "number" then w.roll:SetFrameLevel(level + 3) end
end
-- Une erreur dans l'animation : elle s'arrête (pas une erreur à chaque image) jusqu'au prochain affichage
local function update(self, dt) if not ns.safe(N("taverne"), onUpdate, self, dt) then self:SetScript("OnUpdate", nil) end end

local function duelWindow()
  if W.duel then return W.duel end
  local w = window("ForeverRosterDuel", 400, 384, { "CENTER", UIParent, "CENTER", 0, 60 }, true)
  W.duel = w
  w.size = { 400, 384 }
  -- État (jamais nil sur un cadre) : duel affiché, mannequin, tremblement, cadre tendu, Lancer grisé, attribut posé, fin vue
  w.d, w.bot, w.shakeT, w.base, w.tense, w.greyed, w.rollN, w.seenEnd, w.pulse = false, false, false, false, false, false, false, false, 0
  w.red = K.edges(w, REDC, "OVERLAY") -- bord rouge qui pulse sous 20
  for _, t in ipairs(w.red) do t:Hide() end
  -- Moi à gauche, l'autre à droite ; le cercle doré autour du portrait : à qui le tour
  local function side(right)
    local tex = face(w, 36)
    local ring = w:CreateTexture(nil, "BORDER") ring:SetSize(42, 42) K.solid(ring, C.gold)
    if ring.SetMask then pcall(ring.SetMask, ring, MASK) end
    local name, sub = fs(w, nil, right and "RIGHT"), fs(w, "GameFontHighlightSmall", right and "RIGHT")
    if right then
      tex:SetPoint("TOPRIGHT", -16, -38) name:SetPoint("TOPRIGHT", tex, "TOPLEFT", -8, -2) sub:SetPoint("TOPRIGHT", name, "BOTTOMRIGHT", 0, -3)
    else
      tex:SetPoint("TOPLEFT", 16, -38) name:SetPoint("TOPLEFT", tex, "TOPRIGHT", 8, -2) sub:SetPoint("TOPLEFT", name, "BOTTOMLEFT", 0, -3)
    end
    ring:SetPoint("CENTER", tex, "CENTER") ring:Hide()
    return tex, ring, name, sub
  end
  w.meFace, w.meRing, w.meName, w.meSub = side(false)
  w.oppFace, w.oppRing, w.oppName, w.oppSub = side(true)
  local vs = fs(w, nil, "CENTER") vs:SetPoint("TOP", 0, -52) vs:SetText(L["contre"])
  w.dial = dial(w, 368, 56, -86)
  w.noaddon = fs(w, "GameFontHighlightSmall", "CENTER") w.noaddon:SetPoint("TOP", 0, -232) w.noaddon:SetWidth(368)
  w.noaddon:SetTextColor(0.62, 0.6, 0.56)
  w.msg = fs(w) w.msg:SetPoint("BOTTOMLEFT", 16, 50) w.msg:SetWidth(368)
  -- Lancer : le bouton qu'on voit (et qui jette pour l'essai) ; par-dessus, le bouton sécurisé du jeu (« /roll 1 N »)
  w.rollVis = sbtn(w, 150, "", true, function() if w.d and w.d.trial and turnOf(w.d) == w.d.a and not w.dial:Busy() then trialRoll(w) end end)
  place(w.rollVis, "BOTTOMRIGHT", -14, 14, 150)
  -- Ancré à la fenêtre (pas au bouton visible, qui deviendrait protégé), au même endroit, au-dessus
  w.roll = CreateFrame("Button", nil, w, "SecureActionButtonTemplate")
  place(w.roll, "BOTTOMRIGHT", -14, 14, 150)
  relevel(w)
  if w.HookScript then w:HookScript("OnMouseDown", function() relevel(w) end) end -- après le « premier plan » du Kit
  if w.roll.RegisterForClicks then w.roll:RegisterForClicks("AnyUp", "AnyDown") end
  w.roll:SetAttribute("type", "macro")
  local hl = w.roll:CreateTexture(nil, "HIGHLIGHT") hl:SetAllPoints() K.solid(hl, C.ink, 0.12)
  w.roll:Hide()
  w.warn = sbtn(w, 150, "", false, function() if w.d then T.Warn(w.d.to or w.d.opp, warnText(w.d)) end end)
  place(w.warn, "BOTTOMRIGHT", -172, 14, 150)
  w.primary = sbtn(w, 130, "", true, function()
    local d = w.d
    if not d then return end
    if d.trial then TU.Trial() else TU.OpenChallenge(d.to or d.opp, { start = d.start, kind = d.kind, stake = d.stake }) end
  end)
  place(w.primary, "BOTTOMRIGHT", -14, 14, 130)
  w.pay = sbtn(w, 130, "", true, function(self) if self.debt then pay(self.debt) end end)
  place(w.pay, "BOTTOMRIGHT", -152, 14, 130) w.pay.debt = false
  -- « Annuler le duel » / « Plus tard » : un lien sous le cadran, hors de la rangée des boutons
  w.link = K.linkButton(w) w.link.later = false
  fitLink(w.link, L["Annuler le duel"])
  w.link:SetScript("OnClick", function(self) if self.later then w:Hide() else cancel(w) end end)
  return w
end

-- Montre un duel (le mien, ou l'essai). En combat : rien ne s'ouvre, il revient après le combat s'il continue.
function TU.ShowDuel(d)
  if type(d) ~= "table" then return end
  if combat() then later = d return end
  local w = duelWindow()
  if w.d ~= d then
    w.d, w.bot, w.shakeT, w.seenEnd, w.tense = d, false, false, false, false
    w.dial:Static(d)
    w:SetWindowTitle("Death roll")
    local opp = not d.trial and (d.to or d.opp) or ""
    paintFace(w.meFace, me()) nameColor(w.meName, me())
    paintFace(w.oppFace, opp ~= "" and opp or nil) nameColor(w.oppName, opp)
  else
    w.dial:Sync(d)
  end
  w:SetScript("OnUpdate", update)
  paintDuel(w)
  if not w:IsShown() then K.front(w) relevel(w) w:Show() end
  if not ACTIVE[d.state] and not w.dial:Busy() then w.seenEnd = d.id end
  return w
end
-- Mon duel en cours (défi lancé ou jets), ou nil
local function running()
  local E = T.Engine()
  local cur = E and E:Current()
  return (cur and ACTIVE[cur.state]) and cur or nil
end
local function refreshDuel(d, jump)
  local w = W.duel
  if not (w and w.d == d) then return end
  if jump then w.dial:Static(d) else w.dial:Sync(d) end
  if w:IsShown() and not combat() then paintDuel(w) end
end

-- /dr essai : un duel local contre « Mannequin », jets tirés ici ; ni moteur, ni registre, ni export, ni message d'addon
function TU.Trial()
  if combat() then return say(L("Death roll : %s.", reason("combat"))) end
  local E = T.Engine()
  if running() then return TU.ShowDuel(running()) end
  if E and E:busy() then return say(L("Death roll : %s.", reason("busy"))) end
  local my = me()
  return TU.ShowDuel({ id = "essai", trial = true, a = my, b = L["Mannequin"], opp = L["Mannequin"], start = tonumber(opts().start) or 1000,
    kind = "r", stake = 0, rolls = {}, struck = {}, state = "rolling", oppAddon = true })
end

--------------------------------------------------------------------------------------------------------------------
-- Défier, défi reçu, spectateur
--------------------------------------------------------------------------------------------------------------------
local function radio(parent, label, onClick)
  local b = CreateFrame("Button", nil, parent)
  b:SetSize(96, K.tall(22))
  b.box = b:CreateTexture(nil, "ARTWORK") b.box:SetSize(12, 12) b.box:SetPoint("LEFT", 2, 0)
  b.label = fs(b) b.label:SetPoint("LEFT", b.box, "RIGHT", 7, 0) b.label:SetText(label)
  b.off = false
  b:SetScript("OnClick", function(self) if not self.off then onClick() end end)
  return b
end
-- Jetons seulement avec la Taverne de ma guilde (TB) et un solde des deux côtés ; sinon grisé
local function paintChallenge(f)
  local mine, theirs, g = T.Tokens(), T.Tokens(f.name), T.Group()
  local can = g ~= nil and mine ~= nil and theirs ~= nil
  if f.kind == "j" and not can then f.kind = "r" end
  for k, b in pairs(f.kinds) do
    b.off = (k == "j" and not can) or false
    K.solid(b.box, f.kind == k and C.gold or C.line2)
    b:SetAlpha(b.off and 0.45 or 1)
  end
  f.balances:SetText(can and L("toi : %s · %s : %s", num(mine), short(f.name), num(theirs))
    or g and L("Pas de jetons avec %s.", short(f.name)) or L["Pas de jetons : Taverne coupée par la guilde, ou données du site pas chargées."])
  if f.kind == "j" and not opts().tokenNotice then f.notice:Show() else f.notice:Hide() end
end
local function sendChallenge(f)
  local E = T.Engine()
  if not E then return end
  local kind, start = f.kind, tonumber(f.start:GetText())
  local stake = (kind == "j" and tonumber(f.stake:GetText())) or (kind == "o" and tonumber(f.gold:GetText())) or 0
  local d, why = E:Challenge(f.name, start, kind, stake)
  if not d then return f.err:SetText(L("Impossible : %s.", reason(why))) end
  local o = opts()
  o.start = start
  if kind == "j" then o.stake, o.tokenNotice = stake, true elseif kind == "o" then o.gold = stake end
  f:Hide()
  TU.ShowDuel(d)
end
local function challengeWindow()
  if W.challenge then return W.challenge end
  local f = window("ForeverRosterDuelChallenge", 330, 272, { "CENTER", UIParent, "CENTER", 0, 80 })
  W.challenge = f
  f.name, f.kind, f.d = false, "j", false
  local function label(text, y) local t = fs(f) t:SetPoint("TOPLEFT", 18, y) t:SetText(text) end
  label(L["Départ"], -46)
  f.start = editBox(f, 90, 7) f.start:SetPoint("TOPLEFT", 98, -40)
  label(L["Enjeu"], -80)
  f.kinds = {}
  local function pick(k) return function() f.kind = k paintChallenge(f) end end
  f.kinds.j = radio(f, L["Jetons"], pick("j")) f.kinds.j:SetPoint("TOPLEFT", 92, -74)
  f.stake = editBox(f, 90, 10) f.stake:SetPoint("LEFT", f.kinds.j, "RIGHT", 6, 0)
  f.balances = fs(f, "GameFontHighlightSmall") f.balances:SetPoint("TOPLEFT", 112, -100) f.balances:SetWidth(200)
  f.kinds.o = radio(f, L["Or"], pick("o")) f.kinds.o:SetPoint("TOPLEFT", 92, -122)
  f.gold = editBox(f, 90, 10) f.gold:SetPoint("LEFT", f.kinds.o, "RIGHT", 6, 0)
  local po = fs(f) po:SetPoint("LEFT", f.gold, "RIGHT", 6, 0) po:SetText(L["po"])
  f.kinds.r = radio(f, L["Pour rien"], pick("r")) f.kinds.r:SetPoint("TOPLEFT", 92, -150)
  f.notice = fs(f, "GameFontHighlightSmall") f.notice:SetPoint("TOPLEFT", 18, -184) f.notice:SetWidth(294)
  f.notice:SetTextColor(0.74, 0.84, 0.96) f.notice:SetText(L["Le résultat part au site de la guilde, par ton appli ou un officier."])
  f.err = fs(f, "GameFontHighlightSmall") f.err:SetPoint("BOTTOMLEFT", 18, 50) f.err:SetWidth(294) f.err:SetTextColor(REDC[1], REDC[2], REDC[3])
  f.go = sbtn(f, 100, L["Défier"], true, function() sendChallenge(f) end) f.go:SetPoint("BOTTOMRIGHT", -14, 14)
  local cancelB = sbtn(f, 100, L["Annuler"], false, function() f:Hide() end) cancelB:SetPoint("RIGHT", f.go, "LEFT", -8, 0)
  return f
end
-- Fenêtre « Défier <nom> ». name : nom donné par le jeu (clic droit, cible, groupe, liste de guilde) ; nil : ma cible.
-- preset (Revanche) : { start, kind, stake }.
function TU.OpenChallenge(name, preset)
  if combat() then return say(L("Death roll : %s.", reason("combat"))) end
  if running() then return TU.ShowDuel(running()) end -- un seul duel à la fois : celui en cours (fenêtre fermée par Échap)
  name = ns.str(name) or playerName("target")
  if not name or name == "" then return say(L["Joueur introuvable : cible-le d'abord."]) end
  if first(name) == first(me()) then return say(L("Death roll : %s.", reason("self"))) end
  local f, o = challengeWindow(), opts()
  preset = preset or {}
  f.name = name
  f:SetWindowTitle(L("Défier %s", short(name)))
  f.start:SetText(tostring(preset.start or o.start or 1000))
  f.stake:SetText(tostring((preset.kind == "j" and preset.stake) or o.stake or 100))
  f.gold:SetText(tostring((preset.kind == "o" and preset.stake) or o.gold or 10))
  f.kind = preset.kind or "j"
  f.err:SetText("")
  paintChallenge(f)
  K.front(f) f:Show()
  return f
end
-- /dr <nom> : le prénom tapé (majuscules ou non) retrouvé dans le jeu : ma cible, mon groupe, puis la liste de guilde
-- (un seul membre de ce prénom) ; le nom donné par le jeu, jamais le texte tapé ; nil si personne
function TU.Resolve(typed)
  local key = first(typed)
  if key == "" then return nil end
  local units = groupUnits()
  table.insert(units, 1, "target")
  for _, u in ipairs(units) do
    local n = playerName(u)
    if n and first(n) == key then return n end
  end
  local gd = ns.Guild and ns.Guild.Current and ns.Guild.Current()
  local found, n = nil, 0
  for _, m in ipairs(gd and gd.roster and gd.roster.members or {}) do
    if m.key == key and ns.str(m.name) then found, n = m.name, n + 1 end
  end
  return n == 1 and found or nil
end
-- /dr [nom], /dr essai
function TU.Command(msg)
  local arg = (ns.text(msg):gsub("^%s+", ""):gsub("%s+$", ""))
  local low = arg:lower()
  if low == "essai" or low == "trial" or low == "test" then return TU.Trial() end
  if arg == "" or running() then return TU.OpenChallenge() end
  local name = TU.Resolve(arg)
  if not name then return say(L["Joueur introuvable : cible-le d'abord."]) end
  return TU.OpenChallenge(name)
end

local function incomingWindow()
  if W.incoming then return W.incoming end
  local f = window("ForeverRosterDuelInvite", 340, 172, { "TOP", UIParent, "TOP", 0, -150 })
  W.incoming = f
  f.d, f.at = false, 0
  f:SetWindowTitle("Death roll")
  f.tag:SetText(L["défi"])
  f.face = face(f, 34) f.face:SetPoint("TOPLEFT", 16, -38)
  f.who = fs(f) f.who:SetPoint("TOPLEFT", f.face, "TOPRIGHT", 8, -2)
  f.sub = fs(f, "GameFontHighlightSmall") f.sub:SetPoint("TOPLEFT", f.who, "BOTTOMLEFT", 0, -3) f.sub:SetText(L["te défie"])
  f.what = fs(f) f.what:SetPoint("TOPLEFT", 16, -84) f.what:SetWidth(308)
  f.bal = fs(f, "GameFontHighlightSmall") f.bal:SetPoint("TOPLEFT", 16, -106)
  f.left = fs(f, "GameFontHighlightSmall") f.left:SetPoint("BOTTOMLEFT", 16, 20)
  f.accept = sbtn(f, 100, L["Accepter"], true, function()
    f:Hide()
    local E = T.Engine()
    local d, why = E and E:Accept()
    if d then TU.ShowDuel(d) elseif E then say(L("Death roll : %s.", reason(why))) end
  end)
  f.accept:SetPoint("BOTTOMRIGHT", -14, 14)
  local refuse = sbtn(f, 100, L["Refuser"], false, function() local E = T.Engine() if E then E:Refuse() end f:Hide() end)
  refuse:SetPoint("RIGHT", f.accept, "LEFT", -8, 0)
  -- Le défi tombe au bout de 60 s (le moteur l'annule ; la fenêtre se ferme à l'événement)
  f:SetScript("OnUpdate", function(self)
    local t = GetTime and GetTime() or self.at
    self.left:SetText(L("tombe dans %d s", math.max(0, math.ceil(60 - (t - self.at)))))
  end)
  return f
end
-- Défi reçu (l'adversaire a l'addon). En combat, le moteur l'a déjà refusé : jamais de fenêtre.
function TU.ShowIncoming(d)
  if type(d) ~= "table" or d.state ~= "invited" or combat() then return end
  local f = incomingWindow()
  f.d, f.at = d, GetTime and GetTime() or 0
  paintFace(f.face, d.to or d.opp)
  f.who:SetText(d.opp) nameColor(f.who, d.to or d.opp)
  f.what:SetText(d.kind == "r" and L("Départ %d, pour rien.", d.start) or L("Départ %d, enjeu %s.", d.start, stakeText(d.kind, d.stake)))
  local bal = d.kind == "j" and T.Tokens()
  f.bal:SetText(bal and L("Ton solde : %s jetons.", num(bal)) or "")
  f.left:SetText(L("tombe dans %d s", 60))
  play("invite")
  K.front(f) f:Show()
  return f
end

-- Spectateur : un duel de la guilde annoncé (TVD) dont un jet vient d'être vu dans mon chat ; jamais en combat
local function spectatorWindow()
  if W.spectator then return W.spectator end
  local f = window("ForeverRosterDuelNearby", 300, 196, { "RIGHT", UIParent, "RIGHT", -80, 120 })
  W.spectator = f
  f.d, f.idle = false, 0
  f:SetWindowTitle(L["Death roll · à côté"])
  f.aName = fs(f) f.aName:SetPoint("TOPLEFT", 16, -38)
  local vs = fs(f, "GameFontHighlightSmall", "CENTER") vs:SetPoint("TOP", 0, -40) vs:SetText(L["contre"])
  f.bName = fs(f, nil, "RIGHT") f.bName:SetPoint("TOPRIGHT", -16, -38)
  f.dial = dial(f, 268, 40, -62)
  local function step(self, dt)
    local d = self.d
    if not d then return end
    self.dial:Step(dt, d, function(what) if what == "land" then play("land") end end)
    self.idle = (self.idle or 0) + dt
    if (d.state == "finished" and not self.dial:Busy() and self.idle > 8) or self.idle > 120 then self:Hide() end
  end
  f:SetScript("OnUpdate", function(self, dt) if not ns.safe(N("taverne"), step, self, dt) then self:SetScript("OnUpdate", nil) end end)
  return f
end
function TU.ShowSpectator(info)
  if type(info) ~= "table" or not T.Opt("spectate") or combat() or #(info.rolls or {}) == 0 then return end
  local f = spectatorWindow()
  if f.d ~= info then
    f.d = info
    f.dial:Static(info, 0)
    f.tag:SetText(stakeText(info.kind, info.stake))
    f.aName:SetText(info.a) nameColor(f.aName, info.a)
    f.bName:SetText(info.b) nameColor(f.bName, info.b)
  end
  f.dial:Sync(info)
  f.idle = 0
  if not f:IsShown() then f:Show() end
  return f
end

--------------------------------------------------------------------------------------------------------------------
-- Onglet Taverne : modèle (testable) puis dessin
--------------------------------------------------------------------------------------------------------------------
function TU.IsNew() return not opts().seenTab end
function TU.Seen() opts().seenTab = true end
local function seasonText(tv)
  local n, start = tonumber(tv.season) or 1, tonumber(tv.seasonStart)
  if not start then return L("Saison %d", n) end
  local t = date("*t", start)
  return L("Saison %d, depuis le %s %s", n, t.day == 1 and L["1er"] or tostring(t.day), L[MONTHS[t.month]])
end
local function dayText(at)
  at = tonumber(at)
  if not at then return "" end
  local d, now, y = date("*t", at), date("*t", time()), date("*t", time() - 86400)
  if d.year == now.year and d.yday == now.yday then return L["aujourd'hui"] end
  if d.year == y.year and d.yday == y.yday then return L["hier"] end
  return date("%d/%m", at)
end
-- Un duel du registre : résultat, adversaire, enjeu, nombre de jets et état auprès du site (jetons), payé (or), jour
local function duelLine(e)
  local won, parts = e.loser == e.opp, nil
  if e.kind == "r" then
    parts = { L("%s contre %s", INK .. L["Pour rien"] .. "|r", e.opp), won and L["gagné"] or L["perdu"] }
  else
    local res = e.state == "contested" and (INK .. L["Contesté"] .. "|r") or won and (GREEN .. L["Gagné"] .. "|r") or (RED .. L["Perdu"] .. "|r")
    parts = { L("%s contre %s", res, e.opp), stakeText(e.kind, e.stake) }
    if e.kind == "j" then
      parts[#parts + 1] = (e.n or 0) == 1 and L("%d jet", 1) or L("%d jets", e.n or 0)
      if e.state == "won" and not e.r2 then parts[#parts + 1] = L["en attente du site"]
      elseif e.state ~= "contested" then parts[#parts + 1] = T.StateText(e) end
    else
      for _, x in ipairs(T.Debts()) do if x.id == e.id and x.paid then parts[#parts + 1] = L["payé"] end end
    end
  end
  parts[#parts + 1] = INK .. dayText(e.ended) .. "|r"
  return table.concat(parts, " · ")
end
function TU.TabModel()
  local m = { duels = {}, debts = {}, ranking = {}, running = running() ~= nil }
  local g = T.Group()
  local tv = g and g.tavern
  m.balance = tv and T.Tokens() or nil
  if m.balance then m.grant, m.season = L["+1 000 à chaque reset du mercredi, sans plafond"], seasonText(tv)
  else
    local why = T.NoTokens()
    m.off = why == "dup" and L["Pas de jetons : ton prénom est porté par un autre joueur de la guilde. L'or et « pour rien » marchent toujours."]
      or why == "missing" and L["Pas de jetons : ton solde n'est pas dans les données du site ; resynchronise. L'or et « pour rien » marchent toujours."]
      or L["Pas de jetons : Taverne coupée par la guilde, ou données du site pas chargées. L'or et « pour rien » marchent toujours."]
  end
  local E = T.Engine()
  local list = E and E:Ledger() or {}
  for i = 1, math.min(8, #list) do m.duels[i] = duelLine(list[i]) end
  -- Carnet de l'or : à régler d'abord, puis les dettes réglées ; 8 lignes au plus
  local debts = T.Debts()
  for pass = 1, 2 do
    for _, x in ipairs(debts) do
      if #m.debts < 8 and (pass == 1) == (not x.paid) then
        local amount = GOLD .. L("%s po", num(x.copper / 10000)) .. "|r"
        local text = (x.owe and L("Tu dois %s à %s", amount, x.who) or L("%s te doit %s", x.who, amount)) .. INK .. " · " .. (x.paid and L["payé"] or dayText(x.at)) .. "|r"
        local buttons
        if not x.paid then
          buttons = {}
          if x.owe then buttons[1] = { L["Payer"], 100, function() pay(x) end, { color = GOLDC, selected = true } } end
          buttons[#buttons + 1] = { L["Payé"], 90, function() T.MarkPaid(x) TU.RefreshTab() end }
        end
        m.debts[#m.debts + 1] = { text = text, buttons = buttons, debt = x }
      end
    end
  end
  -- Classement de la saison : 10 premiers, puis « … » et ma place si je suis plus loin
  if tv then
    m.rankTitle = L("Classement de la guilde · saison %d", tonumber(tv.season) or 1)
    local top, mine = T.Ranking()
    local function line(r)
      local s = string.format("%d. %s", r.rank, (r.names or {})[1] or "?")
      if r.me then s = GOLD .. s .. "|r " .. INK .. L["(toi)"] .. "|r" end
      return s .. "   " .. GOLD .. num(r.balance) .. "|r"
    end
    for _, r in ipairs(top) do m.ranking[#m.ranking + 1] = line(r) end
    if mine and mine.rank > 10 then m.ranking[#m.ranking + 1] = INK .. "…|r" m.ranking[#m.ranking + 1] = line(mine) end
    m.rankNote = #top > 0 and L["Les 10 premiers, plus ta place. Mis à jour avec les données de la guilde."] or L["Aucun duel en jetons dans cette saison pour l'instant."]
  end
  -- Mes pertes en jetons pas encore envoyées au site (le site ne compte que la confirmation du perdant)
  local n = 0
  for _, e in ipairs(T.Pending()) do if e.state == "lost" then n = n + 1 end end
  if n > 0 then
    local app = ns.Companion and ns.Companion.Active()
    local text
    if n == 1 then
      text = app and L("%d duel pas encore envoyé au site : il part au prochain /reload, ou par un officier qui a l'appli.", n)
        or L("%d duel pas encore envoyé au site : il part avec ton export, ou par un officier qui a l'appli.", n)
    else
      text = app and L("%d duels pas encore envoyés au site : ils partent au prochain /reload, ou par un officier qui a l'appli.", n)
        or L("%d duels pas encore envoyés au site : ils partent avec ton export, ou par un officier qui a l'appli.", n)
    end
    m.pending = { text = text, buttons = { { L["Synchro"], 110, function() if app then ns.Companion.Reload() else ns.UI.Quick(false) end end } } }
  end
  return m
end

-- Deux cartes en haut (Tes jetons, Défier), puis une liste : derniers duels, carnet, classement, envoi au site
function TU.BuildTab(p)
  local function card(left)
    local c = CreateFrame("Frame", nil, p)
    if left then c:SetPoint("TOPLEFT", 4, -40) c:SetPoint("TOPRIGHT", p, "TOP", -6, -40)
    else c:SetPoint("TOPLEFT", p, "TOP", 6, -40) c:SetPoint("TOPRIGHT", -4, -40) end
    c:SetHeight(118)
    local bg = c:CreateTexture(nil, "BACKGROUND") bg:SetAllPoints() K.solid(bg, C.panel2, 0.6)
    K.edges(c, C.line)
    return c
  end
  local function title(c, text) local t = c:CreateFontString(nil, "OVERLAY") K.titleFont(t, 14) t:SetPoint("TOPLEFT", 12, -10) t:SetText(text) end
  local a, b = card(true), card(false)
  title(a, L["Tes jetons"])
  p.balance = a:CreateFontString(nil, "OVERLAY") K.titleFont(p.balance, 34) p.balance:SetPoint("TOPLEFT", 12, -32)
  p.unit = fs(a) p.unit:SetPoint("BOTTOMLEFT", p.balance, "BOTTOMRIGHT", 6, 4)
  p.grant = fs(a, "GameFontHighlightSmall") p.grant:SetPoint("TOPLEFT", 12, -76) p.grant:SetPoint("RIGHT", -10, 0)
  p.season = fs(a, "GameFontHighlightSmall") p.season:SetPoint("TOPLEFT", 12, -94) p.season:SetPoint("RIGHT", -10, 0)
  p.off = fs(a, "GameFontHighlightSmall") p.off:SetPoint("TOPLEFT", 12, -34) p.off:SetPoint("RIGHT", -10, 0)
  title(b, L["Défier"])
  p.challenge = sbtn(b, 140, L["Défier ma cible"], true, function() TU.OpenChallenge() end)
  p.challenge:SetPoint("TOPLEFT", 12, -32)
  local how = fs(b, "GameFontHighlightSmall") how:SetPoint("TOPLEFT", p.challenge, "TOPRIGHT", 10, 2) how:SetPoint("RIGHT", -10, 0)
  how:SetText(L["ou clic droit sur un joueur > Défier au death roll, ou /dr nom"])
  -- Valeurs proposées à l'ouverture d'un défi (gardées : celles du dernier défi les remplacent), bornées comme un défi :
  -- départ de 2 à 1 000 000, enjeu de 1 à 1 000 000 000 ; le champ montre la valeur gardée (illisible : rien ne change)
  local function proposal(text, y, key, lo, hi, default)
    local l = fs(b, "GameFontHighlightSmall") l:SetPoint("TOPLEFT", 12, y) l:SetText(text)
    local e = editBox(b, 70, 10) e:SetPoint("LEFT", l, "RIGHT", 8, 0)
    e:SetScript("OnEditFocusLost", function(self)
      local v = tonumber(self:GetText())
      if v and v == v then opts()[key] = math.max(lo, math.min(hi, math.floor(v))) end
      self:SetText(tostring(opts()[key] or default))
    end)
    return e
  end
  local core = ns.TavernCore
  p.start = proposal(L["Départ proposé :"], -72, "start", core.MIN_START, core.MAX_START, 1000)
  p.stake = proposal(L["Enjeu proposé :"], -98, "stake", 1, core.MAX_STAKE, 100)
  local unit = fs(b, "GameFontHighlightSmall") unit:SetPoint("LEFT", p.stake, "RIGHT", 6, 0) unit:SetText(L["jetons"])
  p.list = K.list(p, -168)
end
-- Sans page : l'onglet se redessine s'il est affiché (événements de la Taverne)
function TU.RefreshTab(p)
  if not p then if ns.UI.RefreshTaverne then ns.UI.RefreshTaverne() end return end
  local m, o = TU.TabModel(), opts()
  p.balance:SetText(m.balance and num(m.balance) or "")
  p.unit:SetText(m.balance and L["jetons"] or "")
  p.grant:SetText(m.grant or "") p.season:SetText(m.season or "") p.off:SetText(m.off or "")
  restyle(p.challenge, m.running and L["Reprendre le duel"] or L["Défier ma cible"], true)
  if not (p.start.HasFocus and p.start:HasFocus()) then p.start:SetText(tostring(o.start or 1000)) end
  if not (p.stake.HasFocus and p.stake:HasFocus()) then p.stake:SetText(tostring(o.stake or 100)) end
  local rows = p.list
  rows.Reset()
  rows.Header(L["Derniers duels"])
  if #m.duels == 0 then rows.Add(INK .. L["Aucun duel pour l'instant."] .. "|r") end
  for _, s in ipairs(m.duels) do rows.Add(s) end
  rows.Header(L["Carnet de l'or"])
  if #m.debts == 0 then rows.Add(INK .. L["Rien au carnet."] .. "|r") end
  for _, x in ipairs(m.debts) do rows.Add(x.text, x.buttons) end
  if m.rankTitle then
    rows.Header(m.rankTitle)
    for _, s in ipairs(m.ranking) do rows.Add(s) end
    rows.Add(INK .. m.rankNote .. "|r")
  end
  if m.pending then rows.Add(m.pending.text, m.pending.buttons) end
  rows.Done()
end

--------------------------------------------------------------------------------------------------------------------
-- Options › Taverne
--------------------------------------------------------------------------------------------------------------------
local function newMenu() return type(Menu) == "table" and type(Menu.ModifyMenu) == "function" end
function TU.FillOptions(rows)
  local function sw(key)
    local on = T.Opt(key)
    return ns.UI.switch(on, function() if on then T.SetOpt(key, false) else T.SetOpt(key, nil) end ns.UI.Refresh() end)
  end
  rows.Header(L["Taverne"])
  rows.Add(L["Recevoir les défis"] .. "\n" .. INK .. L["(sinon, refus tout seul)"] .. "|r", { sw("receive") })
  rows.Add(L["Voir les duels de la guilde à côté"] .. "\n" .. INK .. L["(petite fenêtre, sans pouvoir jouer ; jamais en combat)"] .. "|r", { sw("spectate") })
  rows.Add(L["Sons du duel"], { sw("sound") })
  if not menus.new then
    rows.Add(L["Clic droit par l'ancienne méthode"] .. "\n" .. INK .. L["(ce jeu n'a pas le nouveau menu ; se coupe tout seul si le jeu bloque l'addon)"] .. "|r", { sw("oldMenu") })
  end
end

--------------------------------------------------------------------------------------------------------------------
-- Clic droit « Défier au death roll » : Menu.ModifyMenu (nouveau système, peut n'exister qu'après PLAYER_LOGIN) ; sinon
-- l'ancienne méthode (accroche sur UnitPopup_ShowMenu, ligne ajoutée au menu déjà construit), coupée pour de bon à la
-- première erreur ou action bloquée au nom de l'addon. Jamais d'écriture dans UnitPopupButtons ni UnitPopupMenus.
--------------------------------------------------------------------------------------------------------------------
local function menuName(unit, name, server)
  if ns.str(unit) then return playerName(unit) end
  name, server = ns.str(name), ns.str(server)
  if not name or name == "" then return nil end
  return (server and server ~= "") and (name .. "-" .. server) or name
end
local function onMenu(_, root, ctx)
  local ok, who = pcall(function() return menuName(ctx.unit, ctx.name, ctx.server) end) -- champs parfois cachés (secrets)
  who = ok and ns.str(who) or nil
  if not who or first(who) == first(me()) then return end
  pcall(function()
    root:CreateDivider()
    root:CreateButton(L["Défier au death roll"], function() ns.safe(N("taverne"), TU.OpenChallenge, who) end)
  end)
end
local function cutOld()
  T.SetOpt("oldMenu", false)
  if menus.said then return end
  menus.said = true
  say(L["Clic droit « Défier au death roll » coupé : le jeu a bloqué l'addon. Restent le bouton de l'onglet Taverne, /dr et ta touche (à rétablir dans Options > Taverne)."])
end
local function oldHook(dropdown, which, unit, name)
  if menus.new or not T.Opt("oldMenu") or not OLD[which] or (tonumber(UIDROPDOWNMENU_MENU_LEVEL) or 1) ~= 1 then return end
  local ok = pcall(function()
    local who = menuName(unit, name, type(dropdown) == "table" and dropdown.server or nil)
    if not who or first(who) == first(me()) then return end
    local info = UIDropDownMenu_CreateInfo()
    info.text, info.notCheckable = L["Défier au death roll"], true
    info.func = function() ns.safe(N("taverne"), TU.OpenChallenge, who) end
    UIDropDownMenu_AddButton(info, 1)
  end)
  if not ok then cutOld() end
end
local function installMenus(login)
  -- Nouveau système : seulement si au moins un menu l'accepte ; sinon l'ancienne méthode reste (accroche et réglage)
  if not menus.new and newMenu() then
    for _, tag in ipairs(TAGS) do if pcall(Menu.ModifyMenu, tag, onMenu) then menus.new = true end end
  end
  if login and not menus.new and not menus.old and type(hooksecurefunc) == "function" and type(UnitPopup_ShowMenu) == "function" then
    menus.old = pcall(hooksecurefunc, "UnitPopup_ShowMenu", oldHook)
  end
end
installMenus(false)
ns.on("PLAYER_LOGIN", function() ns.safe(N("taverne"), installMenus, true) end)
for _, event in ipairs({ "ADDON_ACTION_BLOCKED", "ADDON_ACTION_FORBIDDEN" }) do
  ns.on(event, function(addon) if addon == ADDON and menus.old and not menus.new and T.Opt("oldMenu") then cutOld() end end)
end

--------------------------------------------------------------------------------------------------------------------
-- Événements : moteur et Tavern.lua, combat
--------------------------------------------------------------------------------------------------------------------
local DUEL = { waiting = true, start = true, resume = true, roll = true, struck = true, unseen = true, ["end"] = true, settled = true,
  contested = true, cancelled = true }
local SHOW = { waiting = true, start = true, resume = true, roll = true, unseen = true, ["end"] = true }
local QUIET = { roll = true, struck = true, unseen = true, watch = true } -- rien à redessiner dans l'onglet
T.Listen(function(event, x)
  if event == "invited" then TU.ShowIncoming(x)
  elseif event == "watch" then TU.ShowSpectator(x)
  elseif DUEL[event] and type(x) == "table" then
    if W.incoming and W.incoming.d == x and x.state ~= "invited" then W.incoming:Hide() end
    if SHOW[event] then TU.ShowDuel(x) else refreshDuel(x, event == "cancelled" or event == "contested") end
  elseif event == "debts" and W.duel and W.duel:IsShown() and not combat() then paintDuel(W.duel) end
  if not QUIET[event] then TU.RefreshTab() end
end)
-- Juste avant le verrouillage du combat : « Lancer » grisé, la fenêtre du duel (protégée) cachée tant qu'elle peut l'être
ns.on("PLAYER_REGEN_DISABLED", function()
  local w = W.duel
  if w then
    w.greyed = true
    w.rollVis:SetAlpha(0.45)
    if w:IsShown() and not combat() then later = w.d w:Hide() end
  end
  if W.spectator and W.spectator:IsShown() then W.spectator:Hide() end
end)
-- Après le combat : « Lancer » rétabli (attributs en attente posés), la fenêtre revient si le duel continue (ou a fini
-- pendant le combat), sans rejouer les jets vus entre-temps
ns.on("PLAYER_REGEN_ENABLED", function()
  local w, d = W.duel, later
  later = nil
  if w then w.greyed = false w.rollVis:SetAlpha(1) end
  if d and (ACTIVE[d.state] or ((not w or w.seenEnd ~= d.id) and (d.state == "finished" or d.state == "contested"))) then
    if w and w.d == d then w.dial:Static(d) end
    TU.ShowDuel(d) -- aussi la première fois (fenêtre pas encore construite : un duel commencé pendant le combat)
  elseif w and w:IsShown() then paintDuel(w) end
end)

-- Tests (wow_sim.lua) : fenêtres fermées et oubliées, comme après un /reload (les accroches du jeu restent)
function TU.Reset()
  for _, f in pairs(W) do f:Hide() f.d = false end
  if W.duel then W.duel.greyed, W.duel.tense = false, false end
  later, menus.new, menus.said = nil, false, false
end
