-- Journal de raid (1.12.0), le volet « Plan » : le plan de salle préparé sur le site (Plans.lua) : un carré aux marqueurs de raid
-- (le boss au centre), la liste des positions avec leurs joueurs à la couleur de leur classe, « Ta place : … » en tête. Pour le
-- chef et ses assistants, en pied : « Déplacer un joueur » (clic sur un joueur, puis sur une position de la liste ou son marqueur
-- sur le plan ; une croix retire le joueur du plan), « Annoncer », « n changements », « Annuler », « Envoyer au raid » : toujours
-- aux mêmes places, grisés quand ils ne servent à rien. Un simple membre n'en voit aucun.
-- Les données viennent de Plans.lua (P.For, P.Doc, P.Working, P.Move, P.Remove, P.Pending, P.Send, P.Discard, P.Announce) ;
-- JournalUI.lua prête ses outils (JU.Kit) et appelle JU.Models.plan (le modèle, testable) puis JU.Panes.plan (le dessin).
-- Le fond du plan tient dans une seule fonction (drawBackground) : la feuille de la carte (JournalMap.lua) rognée à la salle du boss, sinon fond uni et boss au centre.
-- Aucun bouton sécurisé ici (pas de marqueurs au sol).
local _, ns = ...
local L = ns.L
local JP = {}
ns.JournalPlan = JP
local P, JU, K = ns.Plans, ns.JournalUI, ns.Kit
local C = K.C
local KIT = JU.Kit
local GOLDC, INKC, WARNC = KIT.gold, KIT.ink, KIT.warn
local BLUEC, DIMC = { 0.44, 0.72, 1 }, { 0.36, 0.4, 0.5 }
local fs, color = KIT.fs, KIT.color

local ICON = "Interface\\TargetingFrame\\UI-RaidTargetingIcon_"
local MARK, RING = 24, 32 -- marqueur sur le plan, anneau doré de ma place
local ROW_PAD, LINE_H, GAP = 6, 18, 8
local MAX_SIDE, MIN_SIDE = 250, 150 -- le carré de la maquette fait 250 px
-- Largeur minimale de la liste (la maquette : 150 px) : le nom d'une position (24 caractères au plus) passe à la ligne au lieu
-- d'être coupé. Plan et liste côte à côte seulement si les deux planchers tiennent ; sinon la liste passe sous le plan.
local LIST_FLOOR = 150
JP.LIST_FLOOR = LIST_FLOOR
local NAME_PAD, TAG_W = 28, 34 -- à gauche du nom : le marqueur ; à sa droite : « toi »
local HINT_H = 34 -- consigne du mode Déplacer : deux lignes réservées au chef, toujours
-- Pied (chef et assistants) : largeur de chaque élément, écart ; une ligne si tout tient, sinon groupe de gauche puis groupe de
-- droite. Le nombre de lignes ne dépend que de la largeur du volet, jamais de l'état.
local FOOT = { { "role", 46, 18, 2 }, { "move", 130, 24, 0 }, { "announce", 80, 24, 0 }, { "counter", 88, 16, 4 }, { "cancel", 64, 24, 0 },
  { "send", 120, 24, 0 } }
local FOOT_GAP, FOOT_ROW, FOOT_PAD = 6, 28, 6
local LABEL = ns.N("Journal")

-- Texte qui ne vient pas de L : noms de positions et de joueurs (écrits sur le site). L'audit des textes du simulateur doit le savoir.
local function data(s)
  if ns.Laudit then ns.Laudit.out[s] = true end
  return s
end

local moving, selected, notice = false, nil, nil -- mode « Déplacer un joueur », joueur choisi, remarque (position pleine)
local forBoss -- boss du dernier dessin : un autre boss remet le mode à zéro
local geo = {} -- rectangles posés au dernier dessin (x, y, w, h dans leur cadre), pour les tests
local ui -- ce que le volet a créé, à la première ouverture
local visible = false -- le volet Plan est le dernier dessiné (un changement du plan ne redessine rien d'autre)

--------------------------------------------------------------------------------------------------------------------
-- Modèle
--------------------------------------------------------------------------------------------------------------------
local function myFirst() return ns.Group.First(ns.text(UnitName and UnitName("player"))) end
local function changesText(n)
  if n <= 0 then return L["Aucun changement"] end
  return n == 1 and L["1 changement"] or L("%d changements", n)
end

JU.Models.plan = function(m, _, boss)
  local n = P.For(boss.key)
  local doc = n and P.Doc(n)
  local pm = { positions = {}, empty = doc == nil, canEdit = false, moving = false, pending = 0 }
  m.plan = pm
  if not doc then
    pm.emptyText = L["Pas de plan pour ce boss"]
    return
  end
  pm.n = n
  -- Sous le titre : qui a envoyé la retouche du raid, et quand ; rien pour le plan du site
  local rt = P.Retouch(n)
  if rt and tonumber(rt.at) and rt.at > 0 then
    local when = date("%H:%M", rt.at)
    m.subtitle = rt.by and L("plan envoyé par %s à %s", data(rt.by), when) or L("plan retouché à %s", when)
  end
  for i, b in ipairs(m.bosses or {}) do if b.key == boss.key then pm.bossNumber = i end end
  pm.canEdit = P.CanEdit() and true or false
  if forBoss ~= boss.key or not pm.canEdit then moving, selected, notice = false, nil, nil end
  forBoss = boss.key
  local shown = P.Working(n) or doc -- les retouches pas encore envoyées se voient tout de suite
  local me = myFirst()
  for _, pos in ipairs(shown.positions) do
    local p = { marker = pos.marker, name = data(pos.name ~= "" and pos.name or L("Position %d", pos.marker)), x = pos.x, y = pos.y, players = {} }
    for _, who in ipairs(pos.names) do
      p.players[#p.players + 1] = { name = data(who), class = KIT.classOf(who) }
      if me ~= "" and ns.Group.First(who) == me then p.mine = true end
    end
    if p.mine and not pm.mine then pm.mine = p end
    pm.positions[#pm.positions + 1] = p
  end
  if selected then
    local found = false
    for _, p in ipairs(pm.positions) do for _, pl in ipairs(p.players) do if pl.name == selected then found = true end end end
    if not found then selected = nil end
  end
  pm.moving, pm.selected, pm.notice = moving, selected, notice
  pm.pending = P.Pending(n) -- ce plan seulement : le compteur et les boutons du pied vont ensemble
  pm.inEncounter = P.InEncounter() and true or false
  pm.changesText = changesText(pm.pending)
  pm.canMove = pm.canEdit and #pm.positions > 0
  pm.canAnnounce = pm.canEdit and #pm.positions > 0 and not pm.inEncounter
  pm.canSend = pm.canEdit and pm.pending > 0
  if pm.mine then pm.placeText = L("Ta place : %s.", pm.mine.name) end
  if not pm.canEdit then pm.hint = nil
  elseif notice then pm.hint = notice
  elseif not moving then pm.hint = ""
  elseif selected then pm.hint = L("Où mettre %s ? Clique sur une position (Échap : annuler).", selected)
  else pm.hint = L["Clique sur un joueur, puis sur la position où le mettre."] end
end

--------------------------------------------------------------------------------------------------------------------
-- Actions du joueur (chef et assistants)
--------------------------------------------------------------------------------------------------------------------
local function changed() KIT.refresh() end
local function toggleMoving()
  moving, selected, notice = not moving, nil, nil
  changed()
end
local function pickPlayer(name)
  selected = (selected ~= name) and name or nil -- un second clic sur lui annule
  notice = nil
  changed()
end
local function moveTo(marker)
  if not (moving and selected and ui and ui.n) then return end
  if P.Move(ui.n, selected, marker) then selected, notice = nil, nil
  else notice = L["Cette position est pleine (10 joueurs au plus)."] end
  changed()
end
local function removePlayer(name)
  if not (moving and ui and ui.n) then return end
  P.Remove(ui.n, name)
  if selected == name then selected = nil end
  notice = nil
  changed()
end

--------------------------------------------------------------------------------------------------------------------
-- Clavier : le volet ne garde jamais le clavier en combat, ni sans joueur choisi (Échap lève le choix)
--------------------------------------------------------------------------------------------------------------------
local function locked() return InCombatLockdown ~= nil and InCombatLockdown() == true end
-- Comme RaidUI.lua : le jeu interdit de changer la propagation des touches en combat
local function propagate(f, on)
  if f.SetPropagateKeyboardInput and not locked() then pcall(f.SetPropagateKeyboardInput, f, on) end
end
local function capture(on)
  if not ui then return end
  if on and not locked() then
    ui.keys:Show()
    if ui.keys.EnableKeyboard then ui.keys:EnableKeyboard(true) end
  else
    if ui.keys.EnableKeyboard then ui.keys:EnableKeyboard(false) end
    ui.keys:Hide()
  end
end

--------------------------------------------------------------------------------------------------------------------
-- Dessin
--------------------------------------------------------------------------------------------------------------------
local function textW(f, s)
  local w = f.GetStringWidth and f:GetStringWidth()
  if type(w) == "number" and w > 0 then return w end
  return #s * 7
end
local function textHeight(f, s, w)
  local h = f.GetStringHeight and f:GetStringHeight()
  if type(h) == "number" and h > 0 then return h end
  return math.max(1, math.ceil(#s * 7 / math.max(60, w))) * 14
end
-- Pose un texte (largeur w) dans parent en (x, y) ; rend sa hauteur
local function put(f, parent, s, x, y, w, c)
  f:ClearAllPoints() f:SetPoint("TOPLEFT", parent, "TOPLEFT", x, -y) f:SetWidth(w)
  f:SetText(s)
  color(f, c or INKC)
  f:Show()
  return textHeight(f, s, w)
end

local function newPlayer(row)
  local b = CreateFrame("Button", nil, row)
  b.sel = b:CreateTexture(nil, "BACKGROUND") b.sel:SetAllPoints() K.solid(b.sel, C.gold, 0.35)
  local hl = b:CreateTexture(nil, "HIGHLIGHT") hl:SetAllPoints() K.solid(hl, C.panel2, 0.8)
  b.text = fs(b) b.text:SetPoint("LEFT", 0, 0)
  b.cross = CreateFrame("Button", nil, row)
  b.cross:SetSize(14, 14)
  b.cross.text = fs(b.cross) b.cross.text:SetPoint("CENTER", 0, 0) b.cross.text:SetText("×") color(b.cross.text, WARNC) -- nolocale
  return b
end

local function newRow(parent)
  local r = CreateFrame("Button", nil, parent)
  r.bg = r:CreateTexture(nil, "BACKGROUND") r.bg:SetAllPoints() K.solid(r.bg, { 0.165, 0.145, 0.07 }, 0.75)
  r.bar = r:CreateTexture(nil, "BORDER") r.bar:SetPoint("TOPLEFT") r.bar:SetPoint("BOTTOMLEFT") r.bar:SetWidth(3) K.solid(r.bar, C.gold)
  r.rule = r:CreateTexture(nil, "BORDER") r.rule:SetPoint("BOTTOMLEFT") r.rule:SetPoint("BOTTOMRIGHT") r.rule:SetHeight(1) K.solid(r.rule, C.line)
  local hl = r:CreateTexture(nil, "HIGHLIGHT") hl:SetAllPoints() K.solid(hl, C.panel2, 0.5)
  r.icon = r:CreateTexture(nil, "ARTWORK") r.icon:SetSize(15, 15)
  r.name = fs(r)
  r.tag = fs(r, "GameFontHighlightSmall") r.tag:SetJustifyH("RIGHT")
  r.plain = fs(r)
  r.players = {}
  return r
end

local function newMarker(square)
  local b = CreateFrame("Button", nil, square)
  b:SetSize(MARK, MARK)
  b.icon = b:CreateTexture(nil, "ARTWORK") b.icon:SetAllPoints()
  local hl = b:CreateTexture(nil, "HIGHLIGHT") hl:SetAllPoints() K.solid(hl, C.gold, 0.25)
  return b
end

local function ensure(v)
  if ui and ui.v == v then return ui end
  local u = { v = v, rows = {}, markers = {}, buttons = {} }
  ui = u
  u.empty = fs(v.body)
  u.banner = CreateFrame("Frame", nil, v.body)
  u.banner.bg = u.banner:CreateTexture(nil, "BACKGROUND") u.banner.bg:SetAllPoints() K.solid(u.banner.bg, { 0.165, 0.145, 0.07 }, 1)
  u.banner.edges = K.edges(u.banner, C.gold)
  u.banner.icon = u.banner:CreateTexture(nil, "ARTWORK") u.banner.icon:SetSize(17, 17) u.banner.icon:SetPoint("LEFT", 8, 0)
  u.banner.text = fs(u.banner) u.banner.text:SetPoint("LEFT", 32, 0) u.banner.text:SetPoint("RIGHT", -8, 0)
  if u.banner.text.SetWordWrap then u.banner.text:SetWordWrap(false) end
  u.hint = fs(v.body, "GameFontHighlightSmall")
  -- Le plan : un carré, un fond (drawBackground), les marqueurs, le boss, l'anneau de ma place
  u.square = CreateFrame("Frame", nil, v.body)
  u.flat = u.square:CreateTexture(nil, "BACKGROUND") u.flat:SetAllPoints() K.solid(u.flat, { 0.02, 0.027, 0.05 }, 1)
  u.edges = K.edges(u.square, C.line2)
  u.boss = CreateFrame("Frame", nil, u.square)
  -- Point rond numéroté, le même que sur la carte (JournalMap.lua) ; sans lui, le carré à contour d'avant
  if ns.JournalMap and ns.JournalMap.RoundDot then
    ns.JournalMap.RoundDot(u.boss, 22)
    ns.JournalMap.RingColor(u.boss, BLUEC)
  else
    u.boss:SetSize(22, 22)
    u.boss.bg = u.boss:CreateTexture(nil, "BACKGROUND") u.boss.bg:SetAllPoints() K.solid(u.boss.bg, { 0.063, 0.094, 0.2 }, 1)
    u.boss.edges = K.edges(u.boss, BLUEC, "OVERLAY")
  end
  u.boss.num = fs(u.boss) u.boss.num:SetPoint("CENTER", 0, 0)
  u.boss.label = fs(u.square, "GameFontHighlightSmall")
  u.ring = CreateFrame("Frame", nil, u.square)
  u.ring:SetSize(RING, RING)
  u.ring.edges = K.edges(u.ring, C.gold, "OVERLAY")
  u.ring.inner = CreateFrame("Frame", nil, u.ring)
  u.ring.inner:SetPoint("TOPLEFT", 1, -1) u.ring.inner:SetPoint("BOTTOMRIGHT", -1, 1)
  u.ring.inner.edges = K.edges(u.ring.inner, C.gold, "OVERLAY")
  -- Pied (dans v.foot, collé au bas du volet)
  u.role = KIT.pill(v.foot)
  u.counter = fs(v.foot, "GameFontHighlightSmall") u.counter:SetJustifyH("RIGHT")
  u.keys = CreateFrame("Frame", nil, v.body)
  u.keys:SetScript("OnKeyDown", function(self, key)
    if locked() then return end -- en combat : rien (la propagation ne se change pas)
    if key == "ESCAPE" and selected then
      propagate(self, false)
      selected, notice = nil, nil
      changed()
    else
      propagate(self, true)
    end
  end)
  return u
end

-- Cache ce que le volet a posé (appelé avant chaque dessin)
JU.Clears[#JU.Clears + 1] = function()
  visible = false
  if not ui then return end
  ui.empty:Hide() ui.banner:Hide() ui.hint:Hide() ui.square:Hide() ui.role:Hide() ui.counter:Hide()
  capture(false)
  for _, r in ipairs(ui.rows) do r:Hide() end
  for _, mk in ipairs(ui.markers) do mk:Hide() end
  for _, b in pairs(ui.buttons) do b:Hide() end
end

-- Le fond du plan : pose le fond dans ui.square (à la taille side) et le boss numéro number. Avec ns.JournalMap.Draw (JournalMap.lua),
-- le fond est la feuille et le cadre de la place du boss (J.Data().places[boss] = { sheet, x, y, frame }, en millièmes de la feuille) :
-- sans cadre, toute la feuille ; le fond uni se cache quand Draw rend vrai, et le boss se pose à sa vraie place (JM.Point). Sans place,
-- ou si Draw rend faux ou lève une erreur : le fond uni reste et le boss est au centre. Les positions du plan restent en millièmes du carré.
local function drawBackground(u, side, raidKey, bossKey, number, bossName)
  local map = false
  local JM = ns.JournalMap
  local place = bossKey and ns.Journal.Data().places[bossKey]
  if type(place) ~= "table" then place = nil end
  local crop = place and type(place.frame) == "table" and place.frame or nil
  if JM and JM.Draw then
    local ok, res = pcall(JM.Draw, u.square, raidKey, place and place.sheet, crop, side, side)
    map = ok and res == true
  end
  if map then u.flat:Hide() else u.flat:Show() end
  local bx, by = side / 2, side / 2
  if map and place and JM.Point then
    local ok, px, py = pcall(JM.Point, u.square, crop, place.x, place.y)
    if ok and type(px) == "number" and type(py) == "number" then
      bx, by = math.min(side - 11, math.max(11, px)), math.min(side - 11, math.max(11, py))
    end
  end
  geo.boss = { x = bx, y = by }
  u.boss:ClearAllPoints() u.boss:SetPoint("CENTER", u.square, "TOPLEFT", bx, -by)
  u.boss.num:SetText(tostring(number or "")) color(u.boss.num, BLUEC)
  u.boss:Show()
  u.boss.label:ClearAllPoints() u.boss.label:SetPoint("LEFT", u.boss, "RIGHT", 6, 0)
  u.boss.label:SetText(bossName or "") color(u.boss.label, INKC)
  u.boss.label:Show()
  return map
end
JP.DrawBackground = drawBackground

-- Un bouton du pied : toujours à sa place, grisé quand il ne sert à rien (un clic sur un bouton grisé ne fait rien : le jeu ne
-- le livrerait pas, le simulateur si)
local function footButton(v, u, key, label, w, on, primary, fn)
  local b = u.buttons[key]
  if not b then b = K.statusButton(v.foot) u.buttons[key] = b end
  b.frEnabled = on
  K.styleStatus(b, label, on and GOLDC or DIMC, on and primary or false)
  if b.SetEnabled then b:SetEnabled(on) end
  b:SetSize(w, K.tall(22))
  b:SetScript("OnClick", function() if b.frEnabled then fn() end end)
  b:Show()
  return b
end

-- Place des éléments du pied dans une largeur W : { items = { [clé] = { x, y, w, h } }, rows, h }. Ne dépend que de W.
local function footLayout(W)
  local left, right, total = {}, {}, 0
  for i, it in ipairs(FOOT) do
    local list = i <= 3 and left or right
    list[#list + 1] = it
    total = total + it[2] + (i > 1 and FOOT_GAP or 0)
  end
  -- Éléments d'un groupe, de gauche à droite, à la ligne quand la place manque
  local function wrap(list)
    local rows, x = { { w = 0, list = {} } }, 0
    for _, it in ipairs(list) do
      local cur = rows[#rows]
      if x > 0 and x + it[2] > W then cur = { w = 0, list = {} } rows[#rows + 1] = cur x = 0 end
      cur.list[#cur.list + 1] = it
      x = x + it[2] + FOOT_GAP
      cur.w = x - FOOT_GAP
    end
    return rows
  end
  local items = {}
  local function lay(rows, first, alignRight)
    for i, row in ipairs(rows) do
      local x = alignRight and math.max(0, W - row.w) or 0
      for _, it in ipairs(row.list) do
        items[it[1]] = { x = x, y = FOOT_PAD + (first + i - 1) * FOOT_ROW + it[4], w = it[2], h = it[3] }
        x = x + it[2] + FOOT_GAP
      end
    end
  end
  local a, b = wrap(left), wrap(right)
  local nrows
  if W >= total then -- tout sur une ligne : le groupe de gauche à gauche, celui de droite à droite
    lay(a, 0, false) lay(b, 0, true)
    nrows = math.max(#a, #b)
  else
    lay(a, 0, false) lay(b, #a, true)
    nrows = #a + #b
  end
  return { items = items, rows = nrows, h = FOOT_PAD + nrows * FOOT_ROW + 4, w = W }
end

local function drawFooter(v, u, pm)
  local lay = footLayout(v.footW)
  u.role:Set(L["chef"], GOLDC)
  u.role:SetWidth(FOOT[1][2])
  local move = footButton(v, u, "move", L["Déplacer un joueur"], FOOT[2][2], pm.canMove, pm.moving, toggleMoving)
  local announce = footButton(v, u, "announce", L["Annoncer"], FOOT[3][2], pm.canAnnounce, false, function() P.Announce(pm.n) changed() end)
  u.counter:SetText(pm.changesText) color(u.counter, pm.pending > 0 and { 0.31, 0.83, 0.37 } or INKC)
  u.counter:SetWidth(FOOT[4][2]) u.counter:Show()
  local cancel = footButton(v, u, "cancel", L["Annuler"], FOOT[5][2], pm.canSend, false, function() selected, notice = nil, nil P.Discard(pm.n) changed() end)
  local send = footButton(v, u, "send", L["Envoyer au raid"], FOOT[6][2], pm.canSend, true, function() P.Send(pm.n) changed() end)
  local by = { role = u.role, move = move, announce = announce, counter = u.counter, cancel = cancel, send = send }
  for key, r in pairs(lay.items) do
    by[key]:ClearAllPoints() by[key]:SetPoint("TOPLEFT", v.foot, "TOPLEFT", r.x, -r.y)
  end
  geo.footer = lay
  v.footH = lay.h -- JournalUI réserve cette hauteur au bas du volet, une fois le dessin fini
  geo.reserved = lay.h
end

-- Une ligne de la liste : marqueur, nom, « toi » ; joueurs à la couleur de leur classe ; rend sa hauteur
local function drawRow(v, u, i, pos, pm, x, y, w)
  local r = u.rows[i]
  if not r then r = newRow(v.body) u.rows[i] = r end
  r:ClearAllPoints() r:SetPoint("TOPLEFT", v.body, "TOPLEFT", x, -y) r:SetWidth(w)
  r.marker = pos.marker
  r.icon:SetTexture(ICON .. pos.marker)
  r.icon:ClearAllPoints() r.icon:SetPoint("TOPLEFT", 8, -ROW_PAD)
  local nameW = w - NAME_PAD - TAG_W
  r.name:ClearAllPoints() r.name:SetPoint("TOPLEFT", r, "TOPLEFT", NAME_PAD, -ROW_PAD) r.name:SetWidth(nameW)
  r.name:SetText(pos.name) color(r.name, INKC)
  if r.name.SetWordWrap then r.name:SetWordWrap(true) end -- jamais coupé : il passe à la ligne
  r.tag:ClearAllPoints() r.tag:SetPoint("TOPRIGHT", r, "TOPRIGHT", -6, -ROW_PAD - 1) r.tag:SetWidth(TAG_W - 4)
  if pos.mine then r.tag:SetText(L["toi"]) color(r.tag, GOLDC) r.tag:Show() r.bg:Show() r.bar:Show() else r.tag:SetText("") r.tag:Hide() r.bg:Hide() r.bar:Hide() end
  local h = ROW_PAD + math.max(16, textHeight(r.name, pos.name, nameW)) + 2
  local avail = w - NAME_PAD - 6
  for _, b in ipairs(r.players) do b:Hide() b.cross:Hide() end
  r.plain:Hide()
  if #pos.players > 0 then
    if pm.canEdit and pm.moving then
      -- Chaque joueur est un bouton (un clic le choisit) avec sa croix ; ils se rangent à la ligne
      local px, line = 0, 0
      for k, pl in ipairs(pos.players) do
        local b = r.players[k]
        if not b then b = newPlayer(r) r.players[k] = b end
        local label = (pl.class and K.colored(pl.class, pl.name) or pl.name) .. (k < #pos.players and "," or "")
        b.text:SetText(label) color(b.text, INKC)
        local tw = textW(b.text, pl.name .. ",")
        local total = tw + 16
        if px > 0 and px + total > avail then px, line = 0, line + 1 end
        b:ClearAllPoints() b:SetPoint("TOPLEFT", r, "TOPLEFT", NAME_PAD + px, -(h + line * LINE_H)) b:SetSize(tw, 16)
        b.cross:ClearAllPoints() b.cross:SetPoint("TOPLEFT", r, "TOPLEFT", NAME_PAD + px + tw + 1, -(h + line * LINE_H + 1))
        if pm.selected == pl.name then b.sel:Show() else b.sel:Hide() end
        local name = pl.name
        b:SetScript("OnClick", function() pickPlayer(name) end)
        b.cross:SetScript("OnClick", function() removePlayer(name) end)
        b:Show() b.cross:Show()
        px = px + total + 4
      end
      h = h + (line + 1) * LINE_H
    else
      local colored, plain = {}, {}
      for _, pl in ipairs(pos.players) do
        colored[#colored + 1] = pl.class and K.colored(pl.class, pl.name) or pl.name
        plain[#plain + 1] = pl.name
      end
      r.plain:ClearAllPoints() r.plain:SetPoint("TOPLEFT", r, "TOPLEFT", NAME_PAD, -h) r.plain:SetWidth(avail)
      r.plain:SetText(table.concat(colored, ", ")) color(r.plain, INKC) r.plain:Show()
      h = h + textHeight(r.plain, table.concat(plain, ", "), avail)
    end
  end
  h = h + ROW_PAD
  r:SetHeight(h)
  local marker = pos.marker
  r:SetScript("OnClick", function() moveTo(marker) end)
  r:Show()
  return h
end

JU.Panes.plan = function(v, m)
  local pm = m.plan
  local u = ensure(v)
  u.raidKey, u.bossKey, u.n = m.key, m.bossKey, pm.n
  visible = true
  geo = { rows = {} }
  local y = 6
  if pm.empty then
    y = y + put(u.empty, v.body, pm.emptyText, 0, y + 2, v.width, INKC) + 12
    geo.bodyHeight = y
    return y
  end
  local W = v.width
  geo.W, geo.footW = W, v.footW
  -- Bandeau : ta place
  if pm.mine then
    u.banner:ClearAllPoints() u.banner:SetPoint("TOPLEFT", v.body, "TOPLEFT", 0, -y) u.banner:SetPoint("TOPRIGHT", v.body, "TOPRIGHT", 0, -y)
    u.banner:SetHeight(32)
    u.banner.icon:SetTexture(ICON .. pm.mine.marker)
    u.banner.text:SetText(pm.placeText) color(u.banner.text, GOLDC)
    u.banner:Show()
    geo.banner = { x = 0, y = y, w = W, h = 32 }
    y = y + 32 + GAP
  else
    geo.banner = { x = 0, y = y, w = 0, h = 0 }
  end
  -- Consigne du mode « Déplacer » (la place est toujours réservée pour le chef : rien ne saute)
  if pm.canEdit then
    u.hint:ClearAllPoints() u.hint:SetPoint("TOPLEFT", v.body, "TOPLEFT", 0, -y) u.hint:SetSize(W, HINT_H)
    if u.hint.SetJustifyV then u.hint:SetJustifyV("TOP") end
    u.hint:SetText(pm.hint or "") color(u.hint, (notice and pm.hint == notice) and WARNC or INKC) u.hint:Show()
    geo.hint = { x = 0, y = y, w = W, h = HINT_H }
    y = y + HINT_H
  else
    geo.hint = { x = 0, y = y, w = 0, h = 0 }
  end
  -- Plan à gauche, liste à droite ; la liste passe sous le plan quand les deux planchers ne tiennent pas côte à côte
  local stacked = W - GAP - LIST_FLOOR < MIN_SIDE
  local side = stacked and math.min(W, MAX_SIDE) or math.min(MAX_SIDE, W - GAP - LIST_FLOOR)
  u.square:ClearAllPoints() u.square:SetPoint("TOPLEFT", v.body, "TOPLEFT", 0, -y) u.square:SetSize(side, side)
  u.square:Show()
  geo.square, geo.stacked = { x = 0, y = y, w = side, h = side }, stacked
  drawBackground(u, side, m.key, m.bossKey, pm.bossNumber, m.boss and m.boss.name)
  for i, pos in ipairs(pm.positions) do
    local mk = u.markers[i]
    if not mk then mk = newMarker(u.square) u.markers[i] = mk end
    local px = math.min(side - MARK / 2, math.max(MARK / 2, (pos.x or 500) / 1000 * side))
    local py = math.min(side - MARK / 2, math.max(MARK / 2, (pos.y or 500) / 1000 * side))
    mk:ClearAllPoints() mk:SetPoint("CENTER", u.square, "TOPLEFT", px, -py)
    mk.marker = pos.marker
    mk.icon:SetTexture(ICON .. pos.marker)
    local marker = pos.marker
    mk:SetScript("OnClick", function() moveTo(marker) end)
    mk:Show()
    if pos.mine then
      u.ring:ClearAllPoints() u.ring:SetPoint("CENTER", mk, "CENTER", 0, 0) u.ring:Show()
    end
  end
  if not pm.mine then u.ring:Hide() end
  for i = #pm.positions + 1, #u.markers do u.markers[i]:Hide() end
  -- Liste des positions
  local lx, ly, lw = side + GAP, y, W - side - GAP
  if stacked then lx, ly, lw = 0, y + side + GAP, W end
  local listH = 0
  for i, pos in ipairs(pm.positions) do
    local h = drawRow(v, u, i, pos, pm, lx, ly + listH, lw)
    geo.rows[i] = { x = lx, y = ly + listH, w = lw, h = h }
    listH = listH + h
  end
  for i = #pm.positions + 1, #u.rows do u.rows[i]:Hide() end
  geo.list = { x = lx, y = ly, w = lw, h = listH }
  y = stacked and (ly + listH) or (y + math.max(side, listH))
  -- Pied, collé au bas du volet, hors du défilant : « chef » et les boutons, pour le chef et ses assistants. Le contenu
  -- ci-dessus défile s'il est plus haut que la place qui reste.
  if pm.canEdit then
    drawFooter(v, u, pm)
    capture(pm.selected ~= nil)
  end
  geo.bodyHeight = y
  return y
end

-- Combat : le volet lâche le choix du joueur et le clavier (la propagation des touches ne se change pas en combat)
ns.on("PLAYER_REGEN_DISABLED", function()
  ns.safe(LABEL, function()
    if selected == nil and not (ui and ui.keys:IsShown()) then return end
    selected, notice = nil, nil
    capture(false)
    if visible and ns.UI.RefreshJournal then ns.UI.RefreshJournal() end
  end)
end)

-- Plan changé (retouche reçue, envoi, abandon) : le volet se redessine s'il est affiché (JournalUI reporte le dessin pendant une
-- rencontre)
P.OnChange(function() if visible and JU.IsBuilt() and ns.UI.RefreshJournal then ns.UI.RefreshJournal() end end)

-- Pour les tests : ce que le dernier dessin a posé
-- Le mode « Déplacer un joueur » est actif (JournalUI : la page ne change pas sous le chef qui retouche)
function JP.Moving(bossKey) return moving and forBoss == bossKey end
function JP.Banner() return ui and ui.banner or nil end
function JP.Row(marker) for _, r in ipairs(ui and ui.rows or {}) do if r:IsShown() and r.marker == marker then return r end end end
function JP.Marker(marker) for _, mk in ipairs(ui and ui.markers or {}) do if mk:IsShown() and mk.marker == marker then return mk end end end
function JP.Player(name)
  for _, r in ipairs(ui and ui.rows or {}) do
    for _, b in ipairs(r.players) do if b:IsShown() and b.text:GetText():find(name, 1, true) then return b, b.cross end end
  end
end
function JP.Button(key) return ui and ui.buttons[key] or nil end
function JP.Ring() return ui and ui.ring or nil end
function JP.Keys() return ui and ui.keys or nil end
function JP.Hint() return ui and ui.hint or nil end
function JP.Counter() return ui and ui.counter or nil end
function JP.Boss() return ui and ui.boss or nil end
function JP.Square() return ui and ui.square or nil end
function JP.Flat() return ui and ui.flat or nil end
function JP.Geometry() return geo end
