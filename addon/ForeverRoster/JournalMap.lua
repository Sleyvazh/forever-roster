-- Journal de raid (1.12.0), les cartes : la carte du raid (entrée « Carte du raid » en haut de la liste des boss) et le fond du
-- volet Plan. Les deux sont faits des tuiles de la minicarte du jeu : chaque feuille d'un raid (JournalData : raid.sheets) est une
-- liste de tuiles { file = numéro de fichier, x, y, w, h } en pixels de la feuille, montrées par SetTexture(numéro).
--
--   JM.Draw(frame, raidKey, sheet, crop, w, h) -> booléen : pose les tuiles de la feuille n° sheet à l'échelle du cadre (w × h pixels,
--     sinon sa taille). crop = { x, y, w, h } en millièmes de la feuille (le cadre d'une salle) ou nil (toute la feuille).
--     Faux, textures cachées, s'il n'y a pas de feuille ou de tuile à ce numéro ou si une tuile ne se charge pas. Ne lève jamais.
--   JM.Point(frame, crop, x, y) -> px, py : millièmes de la feuille → pixels du cadre, depuis son coin haut gauche (y vers le bas).
--
-- L'image garde toujours ses proportions : une seule échelle pour les deux axes (la plus grande qui fait tenir la fenêtre dans le
-- cadre), image centrée ; le reste du cadre est un fond uni (une texture que Draw pose derrière les tuiles). JM.Point suit la même
-- échelle et les mêmes décalages. Dans le plan, l'image n'est posée que pour un boss placé AVEC le cadre de sa salle (sans cadre :
-- fond uni, boss au centre) ; les positions des marqueurs restent, elles, en millièmes du CARRÉ (pas de l'image). L'éditeur de plan
-- du site pose le même recadrage dans son carré (planCrop, apps/web/src/journalMap.ts ; mêmes vecteurs de test des deux côtés).
-- Une tuile tournée (rot = 90 : son image est tournée d'un quart de tour horaire pour tenir dans son rectangle x, y, w, h) prend la forme à
-- huit arguments de SetTexCoord ; sa place et sa taille à l'écran sont celles du rectangle.
-- Un recadrage se fait par SetTexCoord, jamais en rognant le cadre parent (SetClipsChildren) : chaque tuile est coupée à la fenêtre
-- (calcul d'intersection), donc le résultat ne dépend d'aucune méthode du client, ne déborde jamais du cadre et se vérifie en
-- pixels dans le simulateur. Les textures sont créées une fois par cadre puis réutilisées (un volet se redessine à chaque
-- événement du raid) ; une tuile n'est chargée que lorsqu'elle est dans la fenêtre.
-- La carte du raid ajoute le zoom (molette, 1× à 4× autour du curseur) et le glisser, toujours dans les bords de la feuille ; le
-- fond du plan n'a ni l'un ni l'autre. Rien n'est créé avant la première ouverture de la carte. Aucun appel protégé.
local ADDON, ns = ...
local L = ns.L
local JM = {}
ns.JournalMap = JM
local J, K, JU = ns.Journal, ns.Kit, ns.JournalUI
local C = K.C
local KIT = JU.Kit
local GOLDC, INKC, GREENC, BLUEC = KIT.gold, KIT.ink, KIT.green, KIT.blue
local fs, color = KIT.fs, KIT.color

local PAD = 10 -- marge du cadre de la carte
local MAX_H = 360 -- hauteur maximale de la fenêtre de la carte (la maquette : 250 px de plan, 360 px de carte)
local DOT, ROW = 22, 16 -- point d'un boss ; ligne de la légende
local STEP, MAX_ZOOM = 1.25, 4 -- un cran de molette ; zoom maximal
JM.PAD, JM.MAX_H = PAD, MAX_H

-- Texte qui ne vient pas de L : noms des feuilles et des boss (données). L'audit des textes du simulateur doit le savoir.
local function data(s)
  if ns.Laudit then ns.Laudit.out[s] = true end
  return s
end
local function num(v) return type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge and v or nil end
local function clamp(v, lo, hi) return math.max(lo, math.min(hi, v)) end

-- Disque plein : notre image ronde Media/Disc.tga (64 × 64, blanche, alpha = disque lissé touchant les bords), teintée par SetVertexColor.
-- Image : python, 8 × 8 sous-échantillons par pixel, centre (32, 32), rayon 32, RGB 255, alpha = part du pixel dans le disque.
-- Ni masque (sans effet sur une couleur unie dans le client : carré) ni SetColorTexture : une teinte ne change pas la forme.
local DISC = "Interface\\AddOns\\" .. (ADDON or "ForeverRoster") .. "\\Media\\Disc"
function JM.Disc(parent, layer, sub, size, c)
  local t = parent:CreateTexture(nil, layer, nil, sub)
  t:SetSize(size, size)
  if t.SetTexture then t:SetTexture(DISC) end
  if t.SetVertexColor then t:SetVertexColor(c[1], c[2], c[3], c[4] or 1) end
  return t
end
local DOT_BG = { 0.063, 0.094, 0.2 }
-- Point numéroté rond (carte et plan) : anneau de la couleur de l'état (frame.ring), disque sombre (frame.inner) ; le numéro se pose dessus
function JM.RoundDot(frame, size)
  frame:SetSize(size, size)
  frame.ring = JM.Disc(frame, "BACKGROUND", 1, size, INKC)
  frame.ring:SetPoint("CENTER", 0, 0)
  frame.inner = JM.Disc(frame, "BACKGROUND", 2, size - 6, DOT_BG)
  frame.inner:SetPoint("CENTER", 0, 0)
end
function JM.RingColor(frame, c) frame.ring:SetVertexColor(c[1], c[2], c[3], c[4] or 1) end

--------------------------------------------------------------------------------------------------------------------
-- Tuiles
--------------------------------------------------------------------------------------------------------------------
-- par cadre : ses textures (réutilisées), sa taille au dernier dessin. st.tiles[i] n'existe que pour une tuile qui a touché une
-- fenêtre : la table a des trous, on la parcourt toujours avec pairs (jamais ipairs ni #, qui s'arrêtent au premier trou)
local states = setmetatable({}, { __mode = "k" })
local function stateOf(frame)
  local st = states[frame]
  if not st then st = { tiles = {} } states[frame] = st end
  return st
end

-- Les tuiles d'un cadre, pour les tests : { tex, file, x, y, w, h (pixels du cadre), l, r, t, b (texcoords) }, par rang de tuile
-- (table à trous : à parcourir par rang ou avec pairs)
function JM.Tiles(frame)
  local st = states[frame]
  return st and st.tiles or {}
end

local function hideTiles(frame)
  local st = states[frame]
  if not st then return end
  for _, e in pairs(st.tiles) do e.tex:Hide() end
  if st.back then st.back:Hide() end
end
function JM.Back(frame) local st = states[frame] return st and st.back or nil end

-- La feuille n° index du raid, si elle peut se dessiner (taille et au moins une tuile), sinon rien
local function sheetOf(raidKey, index)
  local raid = raidKey and J.Raid(raidKey)
  local sheets = raid and raid.sheets
  index = num(tonumber(index))
  local sheet = type(sheets) == "table" and index and sheets[index]
  if type(sheet) ~= "table" or type(sheet.tiles) ~= "table" or #sheet.tiles == 0 then return nil end
  local w, h = num(tonumber(sheet.w)), num(tonumber(sheet.h))
  if not (w and h and w > 0 and h > 0) then return nil end
  -- rot : 0 (ou absent) ou 90 ; toute autre valeur : feuille illisible plutôt qu'une image fausse
  for _, tile in ipairs(sheet.tiles) do
    if type(tile) ~= "table" or (tile.rot ~= nil and tile.rot ~= 0 and tile.rot ~= 90) then return nil end
  end
  return sheet, w, h
end
JM.SheetOf = sheetOf

-- Un cadre de recadrage utilisable (largeur et hauteur positives), sinon rien : toute la feuille
local function validCrop(crop)
  if type(crop) ~= "table" then return nil end
  local x, y, w, h = num(tonumber(crop.x)), num(tonumber(crop.y)), num(tonumber(crop.w)), num(tonumber(crop.h))
  if x and y and w and h and w > 0 and h > 0 then return { x = x, y = y, w = w, h = h } end
end

-- Pose les tuiles de la feuille qui tombent dans la fenêtre view (pixels de la feuille) dans le cadre W × H : une échelle pour les deux
-- axes, image centrée. Retient l'échelle et les décalages pour JM.Point.
local BACK = { 0.02, 0.027, 0.05 } -- fond uni derrière l'image (celui du plan)
-- Empilement : les tuiles d'une feuille se recouvrent (Onyxia : 213047 passe sur 213045 et 213054) et sheet.tiles les donne dans
-- l'ordre où les dessiner. Le client ne promet aucun ordre entre textures d'une même sous-couche : chaque tuile a donc la sienne,
-- croissante avec son rang (fond uni à −8, tuile i à −8 + i), dans ce que le client permet (−8 à 7). Une feuille de plus de
-- 15 tuiles : les dernières partagent la sous-couche 7 (aucune n'en a autant aujourd'hui ; Onyxia en a 11).
local BACK_SUB, TOP_SUB = -8, 7
local function tileSub(i) return math.min(TOP_SUB, BACK_SUB + i) end
local function render(frame, sheet, view, W, H, sw, sh)
  local st = stateOf(frame)
  local sc = math.min(W / view.w, H / view.h)
  local ox, oy = (W - view.w * sc) / 2, (H - view.h * sc) / 2
  st.w, st.h, st.sc, st.ox, st.oy, st.sw, st.sh = W, H, sc, ox, oy, sw, sh
  if not st.back then
    st.back = frame:CreateTexture(nil, "BACKGROUND", nil, BACK_SUB)
    st.back:SetAllPoints()
    st.back:SetColorTexture(BACK[1], BACK[2], BACK[3], 1)
  end
  local used = 0
  for i, tile in ipairs(sheet.tiles) do
    local e = st.tiles[i]
    local tx, ty, tw, th = num(tonumber(tile.x)), num(tonumber(tile.y)), num(tonumber(tile.w)), num(tonumber(tile.h))
    local file = num(tonumber(tile.file))
    local x0, y0, x1, y1
    if tx and ty and tw and th and file and tw > 0 and th > 0 then
      x0, y0 = math.max(tx, view.x), math.max(ty, view.y)
      x1, y1 = math.min(tx + tw, view.x + view.w), math.min(ty + th, view.y + view.h)
    end
    if x0 and x1 > x0 and y1 > y0 then
      if not e then
        e = { tex = frame:CreateTexture(nil, "BACKGROUND", nil, tileSub(i)) }
        st.tiles[i] = e
      end
      -- Le client rend un booléen (faux : la tuile ne se charge pas) ou rien selon la version : seul « faux » est un échec
      if e.tex:SetTexture(file) == false then
        hideTiles(frame)
        return false
      end
      e.file = file
      e.x, e.y, e.w, e.h = ox + (x0 - view.x) * sc, oy + (y0 - view.y) * sc, (x1 - x0) * sc, (y1 - y0) * sc
      e.l, e.r, e.t, e.b = (x0 - tx) / tw, (x1 - tx) / tw, (y0 - ty) / th, (y1 - ty) / th
      e.tex:ClearAllPoints()
      e.tex:SetPoint("TOPLEFT", frame, "TOPLEFT", e.x, -e.y)
      e.tex:SetSize(e.w, e.h)
      if tile.rot == 90 then
        -- Image tournée d'un quart de tour horaire : haut-gauche du rectangle ← bas-gauche de l'image, etc. Un point (p, q) du rectangle
        -- (fractions depuis sa gauche et son haut) est le point (u, v) = (q, 1 − p) de l'image ; ordre du client : HG, BG, HD, BD
        e.tex:SetTexCoord(e.t, 1 - e.l, e.b, 1 - e.l, e.t, 1 - e.r, e.b, 1 - e.r)
      else
        e.tex:SetTexCoord(e.l, e.r, e.t, e.b)
      end
      e.tex:Show()
      used = used + 1
    elseif e then
      e.tex:Hide()
    end
  end
  for i, e in pairs(st.tiles) do if i > #sheet.tiles then e.tex:Hide() end end
  if used == 0 then hideTiles(frame) return false end
  st.back:Show()
  return true
end

local function frameSize(frame, w, h)
  w, h = num(w), num(h)
  if not (w and h) and frame then
    w = w or (frame.GetWidth and num(frame:GetWidth()))
    h = h or (frame.GetHeight and num(frame:GetHeight()))
  end
  if w and h and w > 0 and h > 0 then return w, h end
end

local function draw(frame, raidKey, index, crop, w, h)
  if not frame then return false end
  local W, H = frameSize(frame, w, h)
  local sheet, sw, sh = sheetOf(raidKey, index)
  if not (W and sheet) then hideTiles(frame) return false end
  crop = validCrop(crop)
  local view = crop and { x = crop.x / 1000 * sw, y = crop.y / 1000 * sh, w = crop.w / 1000 * sw, h = crop.h / 1000 * sh }
    or { x = 0, y = 0, w = sw, h = sh }
  if not render(frame, sheet, view, W, H, sw, sh) then hideTiles(frame) return false end
  return true
end

function JM.Draw(frame, raidKey, sheet, crop, w, h)
  local ok, res = pcall(draw, frame, raidKey, sheet, crop, w, h)
  if ok then return res == true end
  pcall(hideTiles, frame)
  return false
end

-- Millièmes de la feuille → pixels du cadre, d'après le dernier dessin du cadre (échelle et décalages de l'image) ; rien s'il n'y en a pas
function JM.Point(frame, crop, x, y)
  x, y = num(tonumber(x)), num(tonumber(y))
  local st = states[frame]
  if not (x and y and st and st.sc) then return nil end
  crop = validCrop(crop)
  local vx, vy = 0, 0
  if crop then vx, vy = crop.x / 1000 * st.sw, crop.y / 1000 * st.sh end
  return st.ox + (x / 1000 * st.sw - vx) * st.sc, st.oy + (y / 1000 * st.sh - vy) * st.sc
end

--------------------------------------------------------------------------------------------------------------------
-- La carte du raid
--------------------------------------------------------------------------------------------------------------------
local cur = { sheet = 1, step = 0, cx = nil, cy = nil } -- feuille choisie, cran de zoom, centre de la fenêtre (pixels de la feuille)
local ui -- ce que la carte a créé, à la première ouverture
local geo = { dots = {} } -- rectangles posés au dernier dessin (dans le cadre de la carte), pour les tests
local shownMap -- ce que le dernier dessin a posé : { raid, sheet, sw, sh, vw, vh, dots }

local function zoomOf() return math.min(MAX_ZOOM, STEP ^ cur.step) end

-- La fenêtre sur la feuille (pixels de la feuille), au zoom et au centre courants, toujours dans les bords
local function viewRect()
  local m = shownMap
  if not m then return nil end
  local z = zoomOf()
  local w, h = m.sw / z, m.sh / z
  local cx, cy = cur.cx or m.sw / 2, cur.cy or m.sh / 2
  return { x = clamp(cx - w / 2, 0, m.sw - w), y = clamp(cy - h / 2, 0, m.sh - h), w = w, h = h }
end

-- Le modèle du volet : feuilles utilisables, boss placés sur la feuille choisie, boss sans place. Remet le zoom à zéro au changement de raid.
JU.Models.map = function(m, raid)
  if cur.raid ~= raid.key then cur = { raid = raid.key, sheet = 1, step = 0 } end
  local mm = { empty = true, sheets = {}, dots = {}, placed = 0, unplaced = 0 }
  m.map = mm
  local usable = {}
  for i = 1, #(raid.sheets or {}) do
    if sheetOf(raid.key, i) then
      usable[#usable + 1] = i
      mm.sheets[#mm.sheets + 1] = { index = i, name = data(tostring(raid.sheets[i].name or "")) }
    end
  end
  if #usable == 0 then return end
  local ok = false
  for _, i in ipairs(usable) do if i == cur.sheet then ok = true end end
  if not ok then cur.sheet, cur.step, cur.cx, cur.cy = usable[1], 0, nil, nil end
  mm.empty, mm.sheet = false, cur.sheet
  local places = J.Data().places or {}
  local nextKey = m.next
  for i, b in ipairs(raid.bosses or {}) do
    local p = places[b.key]
    local x, y = type(p) == "table" and num(tonumber(p.x)), type(p) == "table" and num(tonumber(p.y))
    local on = x and y and sheetOf(raid.key, p.sheet) and tonumber(p.sheet)
    if on then
      mm.placed = mm.placed + 1
      if on == cur.sheet then
        mm.dots[#mm.dots + 1] = { key = b.key, n = i, name = data(b.name), x = clamp(x, 0, 1000), y = clamp(y, 0, 1000),
          state = J.Killed(raid.key, b.key) and "killed" or (b.key == nextKey and "next" or "idle") }
      end
    end
  end
  mm.unplaced = #(raid.bosses or {}) - mm.placed
  if mm.placed == 0 then mm.unplaced = 0 end -- « sans place » ne se dit que si au moins un boss est placé
end

-- Place les tuiles et les points d'après la fenêtre courante
local function layout()
  local u, m = ui, shownMap
  if not (u and m) then return end
  local view = viewRect()
  render(u.vp, m.sheetData, view, m.vw, m.vh, m.sw, m.sh)
  local crop = { x = view.x / m.sw * 1000, y = view.y / m.sh * 1000, w = view.w / m.sw * 1000, h = view.h / m.sh * 1000 }
  geo.dots = {}
  local k = 0
  for _, d in ipairs(m.dots) do
    local px, py = JM.Point(u.vp, crop, d.x, d.y)
    if px and px >= 0 and px <= m.vw and py >= 0 and py <= m.vh then
      k = k + 1
      local dot = u.dots[k]
      if not dot then dot = u.newDot() u.dots[k] = dot end
      dot.n, dot.raid, dot.boss, dot.state = d.n, m.raid, d.key, d.state
      local c = d.state == "killed" and GREENC or d.state == "next" and BLUEC or C.line2
      JM.RingColor(dot, c)
      dot.num:SetText(tostring(d.n)) color(dot.num, d.state == "idle" and INKC or c)
      dot.label:SetText(d.name)
      local lw = dot.label.GetStringWidth and num(dot.label:GetStringWidth()) or #d.name * 7
      dot.label:ClearAllPoints()
      if px + DOT / 2 + 8 + lw + 8 > m.vw then dot.label:SetPoint("RIGHT", dot, "LEFT", -8, 0) else dot.label:SetPoint("LEFT", dot, "RIGHT", 8, 0) end
      dot:ClearAllPoints() dot:SetPoint("CENTER", u.vp, "TOPLEFT", px, -py)
      dot:Show()
      geo.dots[d.n] = { x = px, y = py }
    end
  end
  for i = k + 1, #u.dots do u.dots[i]:Hide() end
end

-- Curseur dans la fenêtre de la carte (pixels, depuis son coin haut gauche) ; au centre si le jeu ne le dit pas
local function cursor()
  local vp, m = ui.vp, shownMap
  local x, y
  if GetCursorPosition then x, y = GetCursorPosition() end
  local scale = vp.GetEffectiveScale and num(vp:GetEffectiveScale())
  local left, top = vp.GetLeft and num(vp:GetLeft()), vp.GetTop and num(vp:GetTop())
  if num(x) and num(y) and scale and scale > 0 and left and top then
    return x / scale, y / scale, (x / scale) - left, top - (y / scale)
  end
  return nil, nil, m.vw / 2, m.vh / 2
end

-- Un cran de molette (steps > 0 : zoom avant) autour du point (lx, ly) de la fenêtre ; ce point ne bouge pas. Rend vrai si le zoom a changé
function JM.Zoom(steps, lx, ly)
  local m = shownMap
  if not (m and ui and ui.box:IsShown()) then return false end
  steps = num(tonumber(steps)) or 0
  local maxStep = math.ceil(math.log(MAX_ZOOM) / math.log(STEP))
  local step = clamp(cur.step + (steps > 0 and math.floor(steps) or math.ceil(steps)), 0, maxStep)
  if step == cur.step then return false end
  lx, ly = clamp(num(lx) or m.vw / 2, 0, m.vw), clamp(num(ly) or m.vh / 2, 0, m.vh)
  local v = viewRect()
  local px, py = v.x + lx / m.vw * v.w, v.y + ly / m.vh * v.h -- le point de la feuille sous le curseur
  cur.step = step
  local z = zoomOf()
  local w, h = m.sw / z, m.sh / z
  cur.cx, cur.cy = px - lx / m.vw * w + w / 2, py - ly / m.vh * h + h / 2
  layout()
  return true
end

-- Déplace la carte de dx, dy pixels de la fenêtre (positif : vers la droite, vers le bas), sans sortir de la feuille
function JM.Pan(dx, dy)
  local m = shownMap
  if not (m and ui and ui.box:IsShown()) then return end
  dx, dy = num(dx), num(dy)
  if not (dx and dy) then return end
  local v = viewRect()
  cur.cx = v.x + v.w / 2 - dx * v.w / m.vw
  cur.cy = v.y + v.h / 2 - dy * v.h / m.vh
  layout()
end

local function stopDrag()
  if ui and ui.dragging then
    ui.dragging = nil
    ui.vp:SetScript("OnUpdate", nil)
  end
end

local function build(v)
  local u = { dots = {}, tabs = {} }
  u.box = CreateFrame("Frame", nil, v.body)
  u.box.bg = u.box:CreateTexture(nil, "BACKGROUND") u.box.bg:SetAllPoints() K.solid(u.box.bg, { 0.02, 0.027, 0.05 }, 1)
  u.box.edges = K.edges(u.box, C.line2)
  u.hint = fs(u.box, "GameFontHighlightSmall")
  u.vp = CreateFrame("Frame", nil, u.box)
  u.vp:EnableMouse(true)
  u.vp:EnableMouseWheel(true)
  u.vp:SetScript("OnMouseWheel", function(_, delta)
    if shownMap then
      local _, _, lx, ly = cursor()
      if JM.Zoom(delta > 0 and 1 or -1, lx, ly) then return end
    end
    -- Le zoom ne change pas (arrière à 1×, avant à 4×) : la molette sert au défilement du volet, par son propre gestionnaire
    local sf = u.sf
    local h = sf and sf.GetScript and sf:GetScript("OnMouseWheel")
    if h then pcall(h, sf, delta) end
  end)
  u.vp:SetScript("OnMouseDown", function(self, button)
    if button ~= "LeftButton" or not shownMap then return end
    local cx, cy = cursor()
    if not cx then return end
    ui.dragging = { x = cx, y = cy }
    self:SetScript("OnUpdate", function()
      local x, y = cursor()
      if not (x and ui.dragging) then return end
      local dx, dy = x - ui.dragging.x, -(y - ui.dragging.y) -- l'écran compte y vers le haut
      ui.dragging.x, ui.dragging.y = x, y
      if dx ~= 0 or dy ~= 0 then JM.Pan(dx, dy) end
    end)
  end)
  u.vp:SetScript("OnMouseUp", stopDrag)
  u.vp:SetScript("OnHide", stopDrag)
  function u.newDot()
    local d = CreateFrame("Button", nil, u.vp)
    JM.RoundDot(d, DOT)
    d.num = fs(d) d.num:SetPoint("CENTER", 0, 0)
    d.chip = d:CreateTexture(nil, "ARTWORK") K.solid(d.chip, { 0, 0, 0 }, 0.75)
    d.label = fs(d, "GameFontHighlightSmall")
    d.chip:SetPoint("TOPLEFT", d.label, "TOPLEFT", -4, 2) d.chip:SetPoint("BOTTOMRIGHT", d.label, "BOTTOMRIGHT", 4, -2)
    d:SetScript("OnClick", function(self) if self.raid and self.boss then JU.Open(self.raid, self.boss) end end)
    return d
  end
  -- Légende : tué, prochain, numéro ; et le nombre de boss sans place
  u.sw1 = JM.Disc(u.box, "ARTWORK", 0, 9, GREENC)
  u.sw2 = JM.Disc(u.box, "ARTWORK", 0, 9, BLUEC)
  u.l1, u.l2, u.l3, u.note = fs(u.box, "GameFontHighlightSmall"), fs(u.box, "GameFontHighlightSmall"), fs(u.box, "GameFontHighlightSmall"),
    fs(u.box, "GameFontHighlightSmall")
  u.l1:SetText(L["tué"]) color(u.l1, GREENC)
  u.l2:SetText(L["prochain"]) color(u.l2, BLUEC)
  u.l3:SetText(L["numéro : ordre du run"]) color(u.l3, INKC)
  return u
end

JU.Clears[#JU.Clears + 1] = function()
  shownMap = nil
  geo = { dots = {} }
  if not ui then return end
  stopDrag()
  ui.box:Hide() ui.vp:Hide()
  for _, d in ipairs(ui.dots) do d:Hide() end
  for _, t in ipairs(ui.tabs) do t:Hide() end
end

JU.Panes.map = function(v, m)
  local mm = m.map
  local W = v.width
  local sheet, sw, sh
  if mm and not mm.empty then sheet, sw, sh = sheetOf(m.key, mm.sheet) end
  local function waiting() return v.text(L["Pas de carte pour ce raid"], 0, 6, W, INKC) + 12 end
  if not sheet then return waiting() end
  ui = ui or build(v)
  local u = ui
  u.sf = v.sf
  local inner = W - 2 * PAD
  local n = #mm.sheets
  -- Hauteur : la carte et sa légende tiennent dans le défilant sans défiler (une feuille), sinon au plus MAX_H ; le format de la feuille est gardé
  local lines = (inner >= 250 and 1 or 2) + (mm.unplaced > 0 and 1 or 0)
  local y = PAD
  local fixed = PAD + 18 + (n > 1 and 28 or 0) + 8 + lines * ROW + PAD
  local availH = v.sf and v.sf.GetHeight and num(v.sf:GetHeight())
  local vh = math.min(inner * sh / sw, MAX_H)
  if availH and availH > 0 then vh = math.min(vh, math.max(120, availH - 4 - fixed)) end
  local vw = vh * sw / sh
  vw, vh = math.floor(vw), math.floor(vh)
  geo.hint = { x = PAD, y = y, w = inner, h = 14 }
  u.hint:ClearAllPoints() u.hint:SetPoint("TOPLEFT", u.box, "TOPLEFT", PAD, -y) u.hint:SetWidth(inner)
  u.hint:SetText(L["molette : zoom · glisser : déplacer"]) color(u.hint, INKC) u.hint:Show()
  y = y + 18
  -- Onglets des feuilles (seulement s'il y en a plusieurs)
  for i, s in ipairs(mm.sheets) do
    if n > 1 then
      local b = u.tabs[i]
      if not b then b = K.statusButton(u.box) u.tabs[i] = b end
      local on = s.index == mm.sheet
      K.styleStatus(b, s.name ~= "" and s.name or tostring(i), on and GOLDC or INKC, on)
      local w = math.min(130, math.floor((inner - 4 * (n - 1)) / n))
      b:SetSize(w, 22)
      b:ClearAllPoints() b:SetPoint("TOPLEFT", u.box, "TOPLEFT", PAD + (i - 1) * (w + 4), -y)
      local index = s.index
      b:SetScript("OnClick", function()
        if cur.sheet ~= index then cur.sheet, cur.step, cur.cx, cur.cy = index, 0, nil, nil end
        KIT.refresh()
      end)
      b:Show()
    elseif u.tabs[i] then u.tabs[i]:Hide() end
  end
  for i = n + 1, #u.tabs do u.tabs[i]:Hide() end
  if n > 1 then y = y + 28 end
  -- La fenêtre de la carte
  local vx = PAD + math.floor((inner - vw) / 2)
  u.vp:ClearAllPoints() u.vp:SetPoint("TOPLEFT", u.box, "TOPLEFT", vx, -y) u.vp:SetSize(vw, vh)
  u.vp:Show()
  geo.viewport = { x = vx, y = y, w = vw, h = vh }
  shownMap = { raid = m.key, sheetData = sheet, sw = sw, sh = sh, vw = vw, vh = vh, dots = mm.dots }
  if not render(u.vp, sheet, viewRect(), vw, vh, sw, sh) then
    shownMap = nil
    u.vp:Hide()
    return waiting()
  end
  u.box:Show()
  layout()
  y = y + vh + 8
  -- Légende : sur une ligne si elle tient, sinon « numéro : ordre du run » en dessous ; puis les boss sans place
  lines = inner >= 250 and 1 or 2
  u.sw1:ClearAllPoints() u.sw1:SetPoint("TOPLEFT", u.box, "TOPLEFT", PAD, -(y + 4))
  u.l1:ClearAllPoints() u.l1:SetPoint("LEFT", u.sw1, "RIGHT", 4, 0)
  u.sw2:ClearAllPoints() u.sw2:SetPoint("LEFT", u.l1, "RIGHT", 12, 0)
  u.l2:ClearAllPoints() u.l2:SetPoint("LEFT", u.sw2, "RIGHT", 4, 0)
  u.l3:ClearAllPoints()
  if lines == 1 then u.l3:SetPoint("LEFT", u.l2, "RIGHT", 12, 0) else u.l3:SetPoint("TOPLEFT", u.box, "TOPLEFT", PAD, -(y + ROW + 1)) end
  if mm.unplaced > 0 then
    u.note:ClearAllPoints() u.note:SetPoint("TOPLEFT", u.box, "TOPLEFT", PAD, -(y + lines * ROW + 1))
    u.note:SetText(mm.unplaced == 1 and L["1 boss sans place"] or L("%d boss sans place", mm.unplaced)) color(u.note, INKC)
    u.note:Show()
    lines = lines + 1
  else
    u.note:SetText("") u.note:Hide()
  end
  for _, f in ipairs({ u.sw1, u.sw2, u.l1, u.l2, u.l3 }) do f:Show() end
  geo.legend = { x = PAD, y = y, w = inner, h = lines * ROW }
  local boxH = y + lines * ROW + PAD
  u.box:ClearAllPoints() u.box:SetPoint("TOPLEFT", v.body, "TOPLEFT", 0, 0) u.box:SetSize(W, boxH)
  geo.box = { x = 0, y = 0, w = W, h = boxH }
  return boxH + 4
end

-- Pour les tests
function JM.Viewport() return ui and ui.vp or nil end
function JM.Tab(i) local b = ui and ui.tabs[i] return b and b:IsShown() and b or nil end
function JM.Dot(n) for _, d in ipairs(ui and ui.dots or {}) do if d:IsShown() and d.n == n then return d end end end
function JM.Swatch(i) return ui and (i == 1 and ui.sw1 or ui.sw2) or nil end
function JM.Note() return ui and ui.note:IsShown() and ui.note or nil end
function JM.Geometry() return geo end
function JM.State()
  local view = viewRect()
  return { raid = cur.raid, sheet = cur.sheet, zoom = zoomOf(), view = view }
end
