-- Cadre de note (1.8.0) : un petit cadre de lignes « libellé · valeur » posé sur l'écran, et son apparence entièrement
-- réglable (thème de départ, fond, bordure, coins, police, taille, contour, couleurs, échelle, espacement, largeur,
-- titre, position, opacité hors combat). Rien de propre aux soins ici : le plan des soins (HealsUI.lua) s'en sert, les
-- futures notes de strat aussi. Réglages communs à tous les persos : ForeverRosterDB.looks[clé].
local ADDON, ns = ...
local L, N = ns.L, ns.N
local NF = {}
ns.NoteFrame = NF

local WHITE = "Interface\\Buttons\\WHITE8x8"
local TIP_EDGE, TIP_BG = "Interface\\Tooltips\\UI-Tooltip-Border", "Interface\\Tooltips\\UI-Tooltip-Background"
-- Polices du jeu, plus celle du site et celles de LibSharedMedia si elle est chargée (noms propres : pas de traduction)
NF.FONTS = {
  { key = "friz", label = "Friz Quadrata", path = "Fonts\\FRIZQT__.TTF" }, -- nolocale
  { key = "arialn", label = "Arial Narrow", path = "Fonts\\ARIALN.TTF" }, -- nolocale
  { key = "morpheus", label = "Morpheus", path = "Fonts\\MORPHEUS.TTF" }, -- nolocale
  { key = "skurri", label = "Skurri", path = "Fonts\\SKURRI.TTF" }, -- nolocale
  { key = "marcellus", label = "Marcellus SC", path = "Interface\\AddOns\\" .. (ADDON or "ForeverRoster") .. "\\Fonts\\MarcellusSC.ttf" }, -- nolocale
}
function NF.Fonts()
  local out = {}
  for _, f in ipairs(NF.FONTS) do out[#out + 1] = f end
  local LSM = LibStub and LibStub("LibSharedMedia-3.0", true)
  if LSM and LSM.List then
    local ok, names = pcall(LSM.List, LSM, "font")
    for _, name in ipairs(ok and names or {}) do
      local path = LSM:Fetch("font", name, true)
      if path then out[#out + 1] = { key = "lsm:" .. name, label = name, path = path } end
    end
  end
  return out
end
local function fontOf(key)
  for _, f in ipairs(NF.Fonts()) do if f.key == key then return f end end
  return NF.FONTS[1]
end
NF.FontOf = fontOf

-- Thèmes de départ : un choix copie ses valeurs ; un réglage changé à la main passe en « Personnalisé »
NF.THEMES = {
  forever = { bg = { 0.055, 0.078, 0.153 }, bgAlpha = 0.94, border = "gold", borderColor = { 0.427, 0.353, 0.173 }, thickness = 1, corners = "soft",
    font = "friz", outline = "none", titleColor = { 0.902, 0.749, 0.341 }, textColor = { 0.925, 0.906, 0.847 } },
  epure = { bg = { 0, 0, 0 }, bgAlpha = 0, border = "none", borderColor = { 0, 0, 0 }, thickness = 1, corners = "square",
    font = "friz", outline = "thin", titleColor = { 0.498, 0.82, 1 }, textColor = { 1, 1, 1 } },
  ellesmere = { bg = { 0.067, 0.067, 0.067 }, bgAlpha = 0.9, border = "fine", borderColor = { 0, 0, 0 }, thickness = 1, corners = "square",
    font = "arialn", outline = "none", titleColor = { 0.047, 0.824, 0.616 }, textColor = { 0.91, 0.91, 0.91 } },
}
NF.DEFAULT = { theme = "forever", outAlpha = 0.7, size = 13, classNames = true, scale = 1, spacing = "normal", width = 250, title = true, locked = true }
for k, v in pairs(NF.THEMES.forever) do NF.DEFAULT[k] = v end
NF.LIMITS = { bgAlpha = { 0, 1, 0.05 }, outAlpha = { 0.1, 1, 0.05 }, thickness = { 1, 4, 1 }, size = { 9, 24, 1 }, scale = { 0.5, 2, 0.05 }, width = { 180, 420, 10 } }

local function copy(t)
  if type(t) ~= "table" then return t end
  local out = {}
  for k, v in pairs(t) do out[k] = copy(v) end
  return out
end
local function store()
  ForeverRosterDB.looks = ForeverRosterDB.looks or {}
  return ForeverRosterDB.looks
end
-- Apparence en cours d'un cadre : ses réglages, complétés par les valeurs par défaut
function NF.Look(key)
  local saved = store()[key] or {}
  local out = copy(NF.DEFAULT)
  for k, v in pairs(saved) do out[k] = copy(v) end
  return out
end
local notes = {}
local function refreshAll(key) for _, n in ipairs(notes) do if n.key == key then n:Refresh() end end end
NF.RefreshAll = refreshAll
-- Un réglage changé à la main : le thème devient « Personnalisé » ; borné pour les nombres
function NF.Set(key, field, value)
  local lim = NF.LIMITS[field]
  if lim and type(value) == "number" then
    value = math.max(lim[1], math.min(lim[2], math.floor(value / lim[3] + 0.5) * lim[3]))
    value = tonumber(string.format("%.2f", value)) -- 0.3 et non 0.30000000000000004
  end
  local s = store()
  s[key] = s[key] or {}
  s[key][field] = copy(value)
  if NF.THEMES.forever[field] ~= nil then s[key].theme = "custom" end
  refreshAll(key)
end
-- Pas d'un réglage numérique (boutons − et +)
function NF.Step(key, field, dir)
  local lim = NF.LIMITS[field]
  NF.Set(key, field, NF.Look(key)[field] + dir * lim[3])
end
function NF.ApplyTheme(key, theme)
  local t = NF.THEMES[theme]
  if not t then return false end
  local s = store()
  s[key] = s[key] or {}
  for k, v in pairs(t) do s[key][k] = copy(v) end
  s[key].theme = theme
  refreshAll(key)
  return true
end
-- « Réinitialiser l'apparence » : tout revient aux valeurs par défaut, position comprise
function NF.Reset(key)
  store()[key] = nil
  for _, n in ipairs(notes) do if n.key == key then n:Place() n:Refresh() end end
end
-- Sélecteur de couleur du jeu (absent : rien)
function NF.PickColor(current, onChange)
  local P = ColorPickerFrame
  if not P then return false end
  local prev = copy(current)
  local function read() local r, g, b = P:GetColorRGB() onChange({ r, g, b }) end
  if P.SetupColorPickerAndShow then
    P:SetupColorPickerAndShow({ r = current[1], g = current[2], b = current[3], swatchFunc = read, cancelFunc = function() onChange(prev) end })
  else
    P.func, P.cancelFunc, P.hasOpacity = read, function() onChange(prev) end, false
    if P.SetColorRGB then P:SetColorRGB(current[1], current[2], current[3]) end
    P:Show()
  end
  return true
end

local GAP = { tight = 2, normal = 4, wide = 8 }
local PAD = { tight = 6, normal = 9, wide = 13 }
local OUTLINE = { none = "", thin = "OUTLINE", thick = "THICKOUTLINE" }

-- Cadre de note : clé de ses réglages ; opts.onRightClick (clic droit), opts.point (position par défaut)
function NF.Create(key, opts)
  opts = opts or {}
  local f = CreateFrame("Frame", opts.name, UIParent, BackdropTemplateMixin and "BackdropTemplate" or nil)
  f:SetFrameStrata("MEDIUM")
  if f.SetClampedToScreen then f:SetClampedToScreen(true) end
  f:SetMovable(true)
  f:EnableMouse(true)
  f:RegisterForDrag("LeftButton")
  f:Hide()
  f.title = f:CreateFontString(nil, "OVERLAY")
  f.source = f:CreateFontString(nil, "OVERLAY")
  local note = { key = key, frame = f, rows = {}, inCombat = false, content = { "", "", {} } }
  notes[#notes + 1] = note
  local function font(fs, look, size, flags)
    if not pcall(fs.SetFont, fs, fontOf(look.font).path, size, flags) then pcall(fs.SetFont, fs, NF.FONTS[1].path, size, flags) end
  end
  function note:Place()
    f:ClearAllPoints()
    local p = NF.Look(key).pos
    if p then f:SetPoint(p[1], UIParent, p[2], p[3], p[4])
    else f:SetPoint(unpack(opts.point or { "CENTER", UIParent, "CENTER", 320, 80 })) end
  end
  f:SetScript("OnDragStart", function(self) if not NF.Look(key).locked then self:StartMoving() end end)
  f:SetScript("OnDragStop", function(self)
    self:StopMovingOrSizing()
    local point, _, rel, x, y = self:GetPoint()
    if point then NF.Set(key, "pos", { point, rel, math.floor(x + 0.5), math.floor(y + 0.5) }) end
  end)
  f:SetScript("OnMouseUp", function(_, button) if button == "RightButton" and opts.onRightClick then opts.onRightClick() end end)

  local function row(i)
    if note.rows[i] then return note.rows[i] end
    local r = { label = f:CreateFontString(nil, "OVERLAY"), value = f:CreateFontString(nil, "OVERLAY") }
    r.label:SetJustifyH("LEFT") r.value:SetJustifyH("LEFT")
    if r.value.SetWordWrap then r.value:SetWordWrap(true) end
    note.rows[i] = r
    return r
  end
  -- Applique l'apparence et place les lignes
  function note:Refresh()
    local look = NF.Look(key)
    local title, source, rows = self.content[1], self.content[2], self.content[3]
    local square = look.corners == "square"
    local edge, edgeSize, bgFile, inset = nil, 0, WHITE, 0
    if look.border == "fine" or look.border == "shadow" then
      if square or look.border == "shadow" then edge, edgeSize = WHITE, look.thickness + (look.border == "shadow" and 3 or 0)
      else edge, edgeSize = TIP_EDGE, look.corners == "round" and 14 or 9 end
    elseif look.border == "gold" then
      edge, edgeSize = square and WHITE or TIP_EDGE, square and look.thickness or (look.corners == "round" and 16 or 11) + look.thickness
    end
    if not square and edge == TIP_EDGE then bgFile, inset = TIP_BG, math.floor(edgeSize / 4) end
    if f.SetBackdrop then
      f:SetBackdrop({ bgFile = bgFile, edgeFile = edge, edgeSize = edgeSize, insets = { left = inset, right = inset, top = inset, bottom = inset } })
      f:SetBackdropColor(look.bg[1], look.bg[2], look.bg[3], look.bgAlpha)
      if edge then
        local c = look.border == "shadow" and { 0, 0, 0 } or look.borderColor
        f:SetBackdropBorderColor(c[1], c[2], c[3], look.border == "shadow" and 0.55 or 1)
      end
    end
    f:SetScale(look.scale)
    f:SetAlpha(self.inCombat and 1 or look.outAlpha)
    f:SetWidth(look.width)
    local flags, pad, gap = OUTLINE[look.outline] or "", PAD[look.spacing] or 9, GAP[look.spacing] or 4
    local y = pad
    font(f.title, look, look.size + 1, flags)
    font(f.source, look, math.max(8, look.size - 3), flags)
    f.title:SetTextColor(look.titleColor[1], look.titleColor[2], look.titleColor[3])
    f.source:SetTextColor(look.textColor[1], look.textColor[2], look.textColor[3], 0.7)
    if look.title then
      f.title:ClearAllPoints() f.title:SetPoint("TOPLEFT", pad, -y) f.title:SetText(title) f.title:Show()
      f.source:ClearAllPoints() f.source:SetPoint("TOPRIGHT", -pad, -y - 1) f.source:SetText(source or "") f.source:Show()
      y = y + look.size + 1 + gap + 4
    else
      f.title:Hide() f.source:Hide()
    end
    local labelW = math.floor((look.width - 2 * pad) * 0.38)
    for i, spec in ipairs(rows) do
      local r = row(i)
      font(r.label, look, math.max(8, look.size - 1), flags)
      font(r.value, look, look.size, flags)
      r.label:SetTextColor(look.textColor[1], look.textColor[2], look.textColor[3], 0.75)
      r.value:SetTextColor(look.textColor[1], look.textColor[2], look.textColor[3])
      r.label:ClearAllPoints() r.value:ClearAllPoints()
      if (spec.label or "") ~= "" then
        r.label:SetPoint("TOPLEFT", pad, -y) r.label:SetWidth(labelW) r.label:SetText(spec.label) r.label:Show()
        r.value:SetPoint("TOPLEFT", pad + labelW + 6, -y) r.value:SetWidth(look.width - 2 * pad - labelW - 6)
      else
        r.label:Hide()
        r.value:SetPoint("TOPLEFT", pad, -y) r.value:SetWidth(look.width - 2 * pad)
      end
      r.value:SetText(spec.value or "")
      r.value:Show()
      local h = r.value.GetStringHeight and r.value:GetStringHeight() or look.size
      if type(h) ~= "number" or h <= 0 or h > look.size * 6 then h = look.size end
      y = y + h + gap
    end
    for i = #rows + 1, #note.rows do note.rows[i].label:Hide() note.rows[i].value:Hide() end
    f:SetHeight(y + pad - gap)
  end
  function note:SetContent(title, source, rows)
    self.content = { title or "", source or "", rows or {} }
    self:Refresh()
  end
  function note:SetCombat(on) self.inCombat = on and true or false self:Refresh() end
  function note:Show() f:Show() end
  function note:Hide() f:Hide() end
  function note:IsShown() return f:IsShown() end
  note:Place()
  return note
end

-- Options (1.9.0 : commun au plan des soins et aux notes de strat)
local function pick(label, width, selected, fn) local g = ns.Kit.C.gold return { label, width, fn, { color = { g[1], g[2], g[3] }, selected = selected } } end
local function pct(v) return math.floor(v * 100 + 0.5) end
-- Réglages d'apparence d'un cadre dans les Options : opts = { title, update = fn(), note = fn() -> cadre }
function NF.FillLook(rows, KEY, opts)
  local look = NF.Look(KEY)
  local update = opts.update
  local L, K = ns.L, ns.Kit
  local INK = K.INK
  local function lookSet(field, value) return function() NF.Set(KEY, field, value) update() ns.UI.Refresh() end end
  local function step(field, dir) return function() NF.Step(KEY, field, dir) update() ns.UI.Refresh() end end
  local function color(field) return function() NF.PickColor(NF.Look(KEY)[field], function(c) NF.Set(KEY, field, c) update() end) end end
  rows.Header(opts.title)
  rows.Add(INK .. L["Le cadre s'affiche à côté de la fenêtre tant que les Options sont ouvertes : chaque réglage s'y voit tout de suite."] .. "|r")
  local themes = { pick(L["Forever (site)"], 120, look.theme == "forever", function() NF.ApplyTheme(KEY, "forever") update() ns.UI.Refresh() end),
    pick(L["Épuré"], 90, look.theme == "epure", function() NF.ApplyTheme(KEY, "epure") update() ns.UI.Refresh() end) }
  if IsAddOnLoaded and (IsAddOnLoaded("EllesmereUI") or (C_AddOns and C_AddOns.IsAddOnLoaded and C_AddOns.IsAddOnLoaded("EllesmereUI"))) then
    themes[#themes + 1] = pick("EllesmereUI", 110, look.theme == "ellesmere", function() NF.ApplyTheme(KEY, "ellesmere") update() ns.UI.Refresh() end) -- nolocale
  end
  themes[#themes + 1] = pick(L["Personnalisé"], 120, look.theme == "custom", function() end)
  rows.Add(L["Thème (point de départ)"], themes)
  rows.Add(L["Couleur du fond"], { { L["Choisir…"], 100, color("bg") } })
  rows.Add(L("Opacité du fond : %d %%", pct(look.bgAlpha)), { { "−", 40, step("bgAlpha", -1) }, { "+", 40, step("bgAlpha", 1) } })
  rows.Add(L("Opacité hors combat : %d %%", pct(look.outAlpha)), { { "−", 40, step("outAlpha", -1) }, { "+", 40, step("outAlpha", 1) } })
  rows.Add(L["Bordure"], { pick(L["Aucune"], 90, look.border == "none", lookSet("border", "none")), pick(L["Fine"], 80, look.border == "fine", lookSet("border", "fine")),
    pick(L["Cadre doré"], 110, look.border == "gold", lookSet("border", "gold")), pick(L["Ombre"], 90, look.border == "shadow", lookSet("border", "shadow")) })
  rows.Add(L["Couleur de la bordure"], { { L["Choisir…"], 100, color("borderColor") } })
  rows.Add(L("Épaisseur de la bordure : %d px", look.thickness), { { "−", 40, step("thickness", -1) }, { "+", 40, step("thickness", 1) } })
  rows.Add(L["Coins"], { pick(L["Carrés"], 90, look.corners == "square", lookSet("corners", "square")),
    pick(L["Légèrement arrondis"], 170, look.corners == "soft", lookSet("corners", "soft")), pick(L["Arrondis"], 100, look.corners == "round", lookSet("corners", "round")) })
  local fonts, fi = NF.Fonts(), 1
  for i, f in ipairs(fonts) do if f.key == look.font then fi = i end end
  local function font(d) return function() local f = fonts[(fi - 1 + d) % #fonts + 1] NF.Set(KEY, "font", f.key) update() ns.UI.Refresh() end end
  rows.Add(L("Police : %s", NF.FontOf(look.font).label), { { ns.Kit.chevron("left", 14, ns.Kit.C.ink), 40, font(-1) }, { ns.Kit.chevron("right", 14, ns.Kit.C.ink), 40, font(1) } })
  rows.Add(L("Taille du texte : %d", look.size), { { "−", 40, step("size", -1) }, { "+", 40, step("size", 1) } })
  rows.Add(L["Contour du texte"], { pick(L["Aucun"], 90, look.outline == "none", lookSet("outline", "none")), pick(L["Fin"], 80, look.outline == "thin", lookSet("outline", "thin")),
    pick(L["Épais"], 90, look.outline == "thick", lookSet("outline", "thick")) })
  rows.Add(L["Couleur du titre"], { { L["Choisir…"], 100, color("titleColor") } })
  rows.Add(L["Couleur du texte"], { { L["Choisir…"], 100, color("textColor") } })
  rows.Add(L["Noms"], { pick(L["Couleur de classe"], 150, look.classNames, lookSet("classNames", true)), pick(L["Couleur du texte"], 150, not look.classNames, lookSet("classNames", false)) })
  rows.Add(L("Échelle : %d %%", pct(look.scale)), { { "−", 40, step("scale", -1) }, { "+", 40, step("scale", 1) } })
  rows.Add(L["Espacement"], { pick(L["Serré"], 90, look.spacing == "tight", lookSet("spacing", "tight")), pick(L["Normal"], 90, look.spacing == "normal", lookSet("spacing", "normal")),
    pick(L["Large"], 90, look.spacing == "wide", lookSet("spacing", "wide")) })
  rows.Add(L("Largeur : %d", look.width), { { "−", 40, step("width", -1) }, { "+", 40, step("width", 1) } })
  rows.Add(L["Titre du cadre"], { pick(L["Affiché"], 100, look.title, lookSet("title", true)), pick(L["Masqué"], 100, not look.title, lookSet("title", false)) })
  rows.Add(L["Position"], { pick(L["Verrouillée"], 110, look.locked, lookSet("locked", true)), pick(L["Déplaçable"], 110, not look.locked, lookSet("locked", false)),
    { L["Remettre au centre"], 150, function() NF.Set(KEY, "pos", nil) opts.note():Place() update() end } })
  rows.Add("", { { L["Réinitialiser l'apparence"], 200, function() NF.Reset(KEY) update() ns.UI.Refresh() end } })
end
