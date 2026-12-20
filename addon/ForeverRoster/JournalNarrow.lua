-- Journal de raid (1.12.0), la mise en page étroite (fenêtre sous 720 px, JU.Narrow dans JournalUI.lua) : la liste des boss laisse sa
-- colonne à la page et devient un bouton sur la ligne du haut (« 3 · Khalith — vaincu ce soir ▾ », entre le choix du raid et « k / n »)
-- qui ouvre un menu déroulant : « Carte du raid » d'abord (fixe), puis les boss dans l'ordre du run, avec les marques de la liste
-- (coche, « prochain », boss choisi en surbrillance), la page voilée derrière. Un clic sur une ligne la choisit et ferme le menu ; un clic
-- sur la page voilée, un second clic sur le bouton ou Échap le ferment sans rien changer.
-- Clavier, comme le volet Plan (JournalPlan.lua) : capté seulement pendant que le menu est ouvert, jamais en combat ; entrer en combat
-- ferme le menu. Le bouton se crée au premier dessin étroit, le menu à sa première ouverture, jamais pendant une rencontre (refusé sans
-- bruit) ; ensuite tout est réutilisé. Aucune donnée ici : le modèle (JU.Model) dit le boss, son état et la progression.
local _, ns = ...
local L = ns.L
local JU = ns.JournalUI
local K = ns.Kit
local C = K.C
local KIT = JU.Kit
local GOLDC, INKC = KIT.gold, KIT.ink
local LABEL = ns.N("Journal")
local JN = {}
ns.JournalNarrow = JN
JU.Top = JN

local PANEL_W, PANEL_MAX_H = 318, 306 -- le menu de la maquette : 318 px de large, 306 de haut au plus
local TOP_Y, GAP = 4, 8 -- la ligne du haut est à 4 px du haut de la page ; écart entre ses éléments
local PAGE_W, PAGE_H = 464, 422 -- page à 640 × 480, repli quand le jeu ne donne pas la taille

local create -- (défini plus bas : le menu)
local btn, ui, vw -- le bouton de la ligne du haut ; le menu (créé à la première ouverture) ; le dessin du Journal (JournalUI)

local function locked() return InCombatLockdown ~= nil and InCombatLockdown() == true end
-- Comme JournalPlan.lua et RaidUI.lua : le jeu interdit de changer la propagation des touches en combat
local function propagate(f, on)
  if f.SetPropagateKeyboardInput and not locked() then pcall(f.SetPropagateKeyboardInput, f, on) end
end
local function capture(on)
  if not ui then return end
  if ui.scrim.EnableKeyboard then ui.scrim:EnableKeyboard(on and not locked() or false) end
end
local function size(f, fallback)
  local w = f and f.GetWidth and f:GetWidth()
  return (type(w) == "number" and w > 60) and w or fallback
end
local function height(f, fallback)
  local h = f and f.GetHeight and f:GetHeight()
  return (type(h) == "number" and h > 60) and h or fallback
end

--------------------------------------------------------------------------------------------------------------------
-- Le bouton de la ligne du haut
--------------------------------------------------------------------------------------------------------------------
local function edgeColor(on) K.recolor(btn.edges, on and C.gold or C.line2) end
local BTN_PAD_L, BTN_GAP_STATE, BTN_GAP_ARROW, ARROW_W, BTN_PAD_R = 10, 4, 2, 16, 8
local btnGeo = {}
local function makeButton(v)
  local b = CreateFrame("Button", nil, v.page)
  b:Hide() -- (le client montre un cadre créé : caché jusqu'à ce que la construction entière ait réussi, Place le montre)
  b:SetHeight(K.tall(24))
  b.bg = b:CreateTexture(nil, "BACKGROUND") b.bg:SetAllPoints() K.solid(b.bg, C.panel2)
  b.edges = K.edges(b, C.line2)
  b.label = KIT.fs(b) b.label:SetPoint("LEFT", BTN_PAD_L, 0)
  if b.label.SetWordWrap then b.label:SetWordWrap(false) end -- trop long : coupé par « … »
  b.state = KIT.fs(b) b.state:SetPoint("LEFT", b.label, "RIGHT", BTN_GAP_STATE, 0) -- l'état suit le nom : « 3 · Khalith — vaincu ce soir ▾ »
  b.arrow = KIT.fs(b) b.arrow:SetPoint("LEFT", b.state, "RIGHT", BTN_GAP_ARROW, 0) b.arrow:SetText(JU.ARROW)
  b:SetScript("OnEnter", function(self) if not (ui and ui.open) then K.recolor(self.edges, C.frame) end end)
  b:SetScript("OnLeave", function(self) if not (ui and ui.open) then K.recolor(self.edges, C.line2) end end)
  b:SetScript("OnClick", function() JN.Toggle() end)
  return b
end
local function measure(f, text)
  local w = f.GetStringWidth and f:GetStringWidth()
  if type(w) == "number" and w > 0 then return w end
  return text == "" and 0 or #text * 7
end

-- Tout ce que la mise en page étroite peut demander se crée ici, une fois, hors rencontre : le bouton, le menu et ses lignes (autant que
-- le plus grand raid du Journal). Pendant une rencontre rien ne se crée : le dessin manquant est refait à la fin du combat.
local failure -- message de la construction ratée (une seule tentative par session) : la mise en page étroite est alors indisponible
local finish
local function build(v)
  if btn and ui then return true end
  if failure then return false end
  if JU.Encounter() then JU.MarkDirty() return false end -- reportée, pas ratée : refaite à la fin du combat
  -- Tout est créé caché ; btn et ui ne sont posés ensemble, et rien n'est montré ni sensible à la souris, qu'une fois la construction entière
  -- réussie. Une erreur du jeu : une seule tentative, le message est gardé (et écrit au journal du partage, /fr partage), la page garde la
  -- liste des boss (JU.Narrow rend faux) ; rien ne se recrée aux dessins suivants.
  local b, u
  local ok, err = pcall(function()
    b = makeButton(v)
    u = create(v)
  end)
  if not ok or not b or not u then
    failure = tostring(err or "incomplete build")
    if ns.Share and ns.Share.Log then pcall(ns.Share.Log, "Journal : mise en page étroite indisponible : " .. failure) end -- nolocale
    return false
  end
  btn, ui = b, u
  finish(u)
  return true
end
function JN.Prepare(v)
  vw = v
  return build(v)
end

-- Pose le bouton (mise en page étroite) : le boss de la page, son état ; « Carte du raid » sur la carte
function JN.Place(v, m)
  vw = v
  if not (btn and ui) and not build(v) then return end
  local text, stateText = L["Carte du raid"], ""
  if m.bossKey then
    text = m.number .. " · " .. m.title
    stateText = m.state and ("— " .. m.state) or ""
  end
  btn.label:SetWidth(0) -- (sans contrainte : le client rendrait sinon la largeur coupée, et le bouton ne regrandirait jamais)
  btn.label:SetText(m.bossKey and (K.hex(C.gold) .. m.number .. "|r · " .. m.title) or text)
  btn.state:SetText(stateText)
  KIT.color(btn.label, INKC)
  KIT.color(btn.state, m.stateColor or INKC)
  -- Largeur : celle du texte, au plus ce que laisse la progression à droite ; trop long, le nom est la partie coupée
  local labelW, stateW = measure(btn.label, text), measure(btn.state, stateText)
  local fixed = BTN_PAD_L + BTN_GAP_STATE + stateW + BTN_GAP_ARROW + ARROW_W + BTN_PAD_R
  local maxW = size(v.page, PAGE_W) - (JU.PICK_NARROW_W + GAP) - (JU.PROGRESS_NARROW_W + GAP)
  local w = math.min(maxW, labelW + fixed)
  labelW = w - fixed
  local fits = labelW >= measure(btn.label, text)
  if fits then labelW = measure(btn.label, text) end
  btn:ClearAllPoints()
  btn:SetPoint("TOPLEFT", v.pick, "TOPRIGHT", GAP, 0)
  btn:SetSize(w, K.tall(24))
  -- Un nom qui tient : un pixel de marge au-dessus de sa largeur mesurée (une largeur égale à la mesure donne « Onyxi… » aux échelles
  -- d'interface non entières) ; un nom trop long : coupé à la place qui reste
  btn.label:SetWidth(fits and math.ceil(labelW) + 1 or labelW)
  btnGeo = { w = w, labelW = labelW, stateW = stateW }
  btn:Show()
  if ui.open then
    if ui.raid ~= m.key then JN.Close() else JN.Fill(m) end -- un autre raid : le menu se ferme ; mêmes boss : lignes à jour
  end
end
function JN.Hide(v)
  JN.Close()
  if btn then btn:Hide() end
end

--------------------------------------------------------------------------------------------------------------------
-- Le menu
--------------------------------------------------------------------------------------------------------------------
create = function(v)
  local u = { rows = {} }
  u.scrim = CreateFrame("Frame", nil, v.page)
  u.scrim:Hide()
  u.scrim:SetAllPoints(v.page)
  -- Au-dessus de tout ce que porte la page (volets, pied, défilant) : rien de la page ne traverse
  if u.scrim.SetFrameLevel and v.page.GetFrameLevel then u.scrim:SetFrameLevel((v.page:GetFrameLevel() or 1) + 60) end
  u.dim = u.scrim:CreateTexture(nil, "BACKGROUND") u.dim:SetAllPoints() K.solid(u.dim, C.bg, 0.7)
  u.scrim:SetScript("OnMouseDown", function() JN.Close() end)
  u.scrim:SetScript("OnKeyDown", function(self, key)
    if locked() then return end -- en combat : rien (la propagation ne se change pas)
    if key == "ESCAPE" then
      propagate(self, false)
      JN.Close()
    else
      propagate(self, true)
    end
  end)
  u.scrim:SetScript("OnHide", function() capture(false) if btn then edgeColor(false) end end) -- la page se cache avec le menu ouvert
  u.panel = CreateFrame("Frame", nil, u.scrim)
  u.panel:Hide()
  u.panel.bg = u.panel:CreateTexture(nil, "BACKGROUND") u.panel.bg:SetAllPoints() K.solid(u.panel.bg, { 0.043, 0.063, 0.125 }, 1)
  u.panel.edges = K.edges(u.panel, C.gold)
  u.map = JU.NewBossRow(u.panel) -- « Carte du raid » : hors du défilant, toujours en tête
  u.map:Hide()
  u.sf, u.bar = K.scrollFrame(u.panel)
  u.sf:Hide()
  u.body = CreateFrame("Frame", nil, u.sf)
  u.body:Hide()
  u.body:SetSize(PANEL_W - 2 - u.bar, 10)
  u.sf:SetScrollChild(u.body)
  -- Molette sur la liste comme sur le panneau (la ligne fixe aussi) : deux lignes par cran
  local function wheel(_, delta)
    if not (ui and ui.open and ui.geo) then return end
    local top = math.max(0, ui.geo.content - ui.geo.viewport)
    local at = ui.sf.GetVerticalScroll and ui.sf:GetVerticalScroll()
    local cur = type(at) == "number" and at or ui.scroll or 0
    JN.Scroll_(math.max(0, math.min(top, cur - delta * 2 * ui.geo.rowH)))
  end
  u.sf:SetScript("OnMouseWheel", wheel)
  u.panel:SetScript("OnMouseWheel", wheel)
  u.wheel = wheel
  -- Autant de lignes que le plus grand raid du Journal : ouvrir le menu ne crée jamais rien
  local most = 0
  for _, raid in ipairs(ns.Journal.Raids()) do most = math.max(most, #(raid.bosses or {})) end
  for i = 1, most do u.rows[i] = JU.NewBossRow(u.body) u.rows[i]:Hide() end
  return u
end

-- Construction réussie : seulement maintenant la souris et la molette sont prises (les cadres restent cachés jusqu'à l'ouverture du menu)
finish = function(u)
  u.scrim:EnableMouse(true)
  u.panel:EnableMouse(true)
  u.sf:EnableMouseWheel(true)
  u.panel:EnableMouseWheel(true)
  u.sf:Show() u.body:Show() -- (leur parent, le panneau, est caché : rien ne se voit)
end

-- Remplit les lignes d'après le modèle m (crée les lignes qui manquent : seulement à l'ouverture, jamais pendant que le menu est ouvert
-- sur un autre raid, ce qui ne peut pas arriver)
function JN.Scroll_(at)
  if not ui then return end
  ui.scroll = at
  if ui.sf.SetVerticalScroll then pcall(ui.sf.SetVerticalScroll, ui.sf, at) end
end
function JN.Fill(m)
  local u = ui
  if not (u and m and #u.rows >= #m.bosses) then return end
  local rowH = JU.ROW_H
  JU.FillMapRow(u.map, m.bossKey == nil)
  u.map:SetScript("OnClick", function() JN.Close() JU.PickBoss(nil) end)
  for i, bs in ipairs(m.bosses) do
    local b = u.rows[i]
    JU.FillBossRow(b, bs, bs.key == m.bossKey)
    b:ClearAllPoints() b:SetPoint("TOPLEFT", u.body, "TOPLEFT", 0, -(i - 1) * rowH) b:SetPoint("TOPRIGHT", u.body, "TOPRIGHT", 0, -(i - 1) * rowH)
    local key = bs.key
    b:SetScript("OnClick", function() JN.Close() JU.PickBoss(key) end)
    b:Show()
  end
  for i = #m.bosses + 1, #u.rows do u.rows[i]:Hide() end
end

-- Taille et place du menu : sous le bouton, de la hauteur de ses lignes (au plus 306 px, et jamais plus bas que la page)
local function place(v, m)
  local u = ui
  local rowH = JU.ROW_H
  local pageW, pageH = size(v.page, PAGE_W), height(v.page, PAGE_H)
  local btnH = K.tall(24)
  local left = size(v.pick, 124) + GAP
  local w = math.min(PANEL_W, pageW - left)
  local top = TOP_Y + btnH + 1
  local content = #m.bosses * rowH
  local h = math.min(rowH + content + 2, PANEL_MAX_H, pageH - top - 4)
  local viewport = h - 2 - rowH
  u.panel:ClearAllPoints() u.panel:SetPoint("TOPLEFT", btn, "BOTTOMLEFT", 0, -1) u.panel:SetSize(w, h)
  u.map:ClearAllPoints() u.map:SetPoint("TOPLEFT", u.panel, "TOPLEFT", 1, -1) u.map:SetPoint("TOPRIGHT", u.panel, "TOPRIGHT", -1, -1) u.map:Show()
  u.sf:ClearAllPoints() u.sf:SetPoint("TOPLEFT", u.panel, "TOPLEFT", 1, -(1 + rowH)) u.sf:SetPoint("BOTTOMRIGHT", u.panel, "BOTTOMRIGHT", -1 - u.bar, 1)
  u.body:SetSize(w - 2 - u.bar, content) -- la barre du défilant se dessine à sa droite, dans le panneau (comme JournalUI et HealsUI)
  -- Le boss choisi en vue (défilement à la main : la place du défilant n'est connue du jeu qu'à l'image suivante)
  local at = 0
  for i, bs in ipairs(m.bosses) do
    if bs.key == m.bossKey then at = math.max(0, math.min(content - viewport, i * rowH - viewport)) end
  end
  JN.Scroll_(at)
  u.geo = { panel = { x = left, y = top, w = w, h = h }, sticky = { x = 1, y = 1, w = w - 2, h = rowH },
    scroll = { x = 1, y = 1 + rowH, w = w - 2, h = viewport }, viewport = viewport, content = content, rowH = rowH }
end

function JN.Open()
  if not (btn and ui and btn:IsShown() and vw) or ui.open then return end
  local m = JU.Model()
  if not m or #ui.rows < #m.bosses then return end -- (jamais : les lignes de tous les raids sont faites ; rien ne se crée ici)
  JN.Fill(m)
  place(vw, m)
  ui.raid = m.key
  ui.open = true
  ui.scrim:Show() ui.panel:Show()
  edgeColor(true)
  capture(true)
end
function JN.Close()
  if not (ui and ui.open) then return end
  ui.open = false
  capture(false)
  ui.panel:Hide()
  ui.scrim:Hide()
  if btn then edgeColor(false) end
end
function JN.Toggle()
  if ui and ui.open then JN.Close() else JN.Open() end
end
function JN.IsOpen() return ui ~= nil and ui.open == true end

-- Combat : le menu se ferme et lâche le clavier
ns.on("PLAYER_REGEN_DISABLED", function() ns.safe(LABEL, JN.Close) end)

-- Pour les tests
function JN.Button() return btn end
function JN.Panel() return ui and ui.panel or nil end
function JN.Scrim() return ui and ui.scrim or nil end
function JN.Keys() return ui and ui.scrim or nil end
function JN.Scroll() return ui and ui.sf or nil end
function JN.Geometry() return ui and ui.geo or nil end
function JN.Rows()
  local out = { map = ui and ui.map or nil }
  for _, r in ipairs(ui and ui.rows or {}) do if r:IsShown() then out[#out + 1] = r end end
  return out
end
function JN.Capacity() return ui and #ui.rows or 0 end
function JN.ScrollOffset() return ui and ui.scroll or nil end
function JN.ButtonGeometry() return btnGeo end
function JN.Failure() return failure end
function JN.Unavailable() return failure ~= nil end
