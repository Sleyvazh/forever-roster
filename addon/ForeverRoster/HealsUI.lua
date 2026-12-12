-- Plan des soins en jeu (1.8.0, maquettes jeu v3 et v4) : le cadre « Soins » (masqué par défaut, chacun l'active dans les
-- Options), son contenu selon le rôle, ses réglages et son apparence (Options), et le sous-onglet « Soins » de la fenêtre
-- (retouche par le chef et ses assistants, annonce et chuchotements pour ceux qui n'ont pas l'addon).
local _, ns = ...
local L, N = ns.L, ns.N
local HU = {}
ns.HealsUI = HU
local H, NF, K = ns.Heals, ns.NoteFrame, ns.Kit
local GOLD, INK, GREEN = K.GOLD, K.INK, K.GREEN
local KEY = "heals" -- nolocale
local DISPEL_HEX = { magic = "3c8cff", curse = "a64dff", poison = "2fb344", disease = "b8862e" }
local GOLDC, GREENC = { K.C.gold[1], K.C.gold[2], K.C.gold[3] }, { 0.31, 0.83, 0.37 }
local function RA() return ns.Raid end

-- Réglages (communs à tous les persos) : shown (cadre affiché, non par défaut), content, boss, noNote, anywhere
local function cfg()
  ForeverRosterDB.heals = ForeverRosterDB.heals or {}
  return ForeverRosterDB.heals
end
HU.Config = cfg
local function me() return (ns.text(UnitName and UnitName("player")):match("^[^%-%s]+")) or "" end
local function first(n) return ns.Group.First(n) end

-- Classe (fichier du jeu) et groupe d'un joueur du raid
local function rosterOf(name)
  for i = 1, (GetNumGroupMembers and GetNumGroupMembers() or 0) do
    local n, _, sub, _, _, file = GetRaidRosterInfo(i)
    if not ns.secret(n) and first(n) == first(name) then return (not ns.secret(file)) and file or nil, (not ns.secret(sub)) and sub or nil end
  end
  return nil, nil
end
local function colorName(name, look)
  if look.classNames then
    local file = rosterOf(name)
    local c = file and K.CLASS_COLOR[file]
    if c then return "|cff" .. (c.colorStr and c.colorStr:sub(3) or K.hex({ c.r, c.g, c.b })) .. name .. "|r" end
  end
  return name
end
local function names(list, look, mark)
  local out = {}
  for _, n in ipairs(list) do out[#out + 1] = (mark and first(n) == first(mark)) and (GOLD .. n .. "|r") or colorName(n, look) end
  return #out > 0 and table.concat(out, ", ") or "—"
end
local function dispelText(d) return "|cff" .. DISPEL_HEX[d] .. L[H.DISPEL_LABEL[d]] .. "|r" end

local SOURCE = { target = N("boss ciblé"), encounter = N("rencontre"), leader = N("choisi par le chef"), base = N("plan de base") }
-- Contenu du cadre : titre, source, lignes ; nil sans plan
function HU.Content(mode)
  local n, src = H.Shown(cfg().boss == "base" and "base" or "auto")
  if not n then return nil end
  local _, plans = H.Plans()
  local plan = plans[n]
  local look = NF.Look(KEY)
  local who = me()
  local mine = H.Mine(plan, who)
  local content = mode or cfg().content or "auto"
  if content == "auto" then content = mine and "mine" or "healers" end
  local rows = {}
  if content == "mine" then
    if not mine then rows[1] = { value = INK .. L["Pas de consigne pour toi sur ce plan."] .. "|r" }
    else
      if #mine.tanks > 0 then rows[#rows + 1] = { label = L["Tu soignes"], value = names(mine.tanks, look) } end
      if #mine.groups > 0 then rows[#rows + 1] = { label = L["Ton groupe"], value = table.concat(mine.groups, ", ") } end
      if #mine.dispels > 0 then
        local d = {}
        for _, x in ipairs(mine.dispels) do d[#d + 1] = dispelText(x) end
        rows[#rows + 1] = { label = L["Tu dissipes"], value = table.concat(d, ", ") }
      end
      if mine.note ~= "" and not cfg().noNote then rows[#rows + 1] = { value = mine.note } end
    end
  elseif content == "healers" then
    local isTank = false
    for _, l in ipairs(plan.lines) do for _, t in ipairs(l.tanks) do if first(t) == first(who) then isTank = true end end end
    local _, sub = rosterOf(who)
    local h = H.Healers(plan, who, isTank, sub or 1)
    rows[1] = { label = L["Te soignent"], value = names(h.healers, look) }
    for _, d in ipairs(H.DISPELS) do if #h.dispels[d] > 0 then rows[#rows + 1] = { label = dispelText(d), value = names(h.dispels[d], look) } end end
  else
    for _, r in ipairs(H.RaidRows(plan)) do
      rows[#rows + 1] = { label = r.dispel and dispelText(r.dispel) or r.label, value = names(r.names, look, who) }
    end
  end
  return L("Soins · %s", H.Title(n, plan)), L[SOURCE[src] or SOURCE.base], rows
end

--------------------------------------------------------------------------------------------------------------------
-- Le cadre
--------------------------------------------------------------------------------------------------------------------
local note, preview
local function noteFrame()
  if not note then note = NF.Create(KEY, { name = "ForeverRosterHealsFrame", onRightClick = function() if ns.UI and ns.UI.Show then ns.UI.Show("options") end end }) end
  return note
end
HU.Note = noteFrame
local SAMPLE = { { label = N("Tu soignes"), value = "Brakka" }, { label = N("Ton groupe"), value = "1" }, { label = N("Tu dissipes"), magic = true } }
function HU.Update()
  local f = noteFrame()
  local title, source, rows = HU.Content()
  if preview and not title then
    rows = {}
    for i, s in ipairs(SAMPLE) do rows[i] = { label = L[s.label], value = s.magic and dispelText("magic") or s.value } end
    title, source = L("Soins · %s", L["aperçu"]), L["plan de base"]
  end
  local inRaid = (IsInRaid and IsInRaid()) or RA().test ~= nil
  local show = preview or (cfg().shown and title ~= nil and (inRaid or cfg().anywhere))
  if show then f:SetContent(title, source, rows) f:Show() else f:Hide() end
  return show
end
-- Aperçu en direct pendant que les Options sont ouvertes
function HU.Preview(on)
  on = on and true or false
  if preview == on then return end
  preview = on
  HU.Update()
end
-- Un changement du plan (envoi d'un assistant, choix du chef, retouche) : le cadre et l'onglet « Soins » s'il est ouvert
H.OnChange(function() HU.Update() if ns.UI and ns.UI.RefreshSoins then ns.UI.RefreshSoins() end end)
ns.on("PLAYER_REGEN_DISABLED", function() noteFrame():SetCombat(true) end)
ns.on("PLAYER_REGEN_ENABLED", function() noteFrame():SetCombat(false) end)
ns.on("PLAYER_ENTERING_WORLD", function() HU.Update() end)

--------------------------------------------------------------------------------------------------------------------
-- Options
--------------------------------------------------------------------------------------------------------------------
local function pick(label, width, selected, fn) return { label, width, fn, { color = GOLDC, selected = selected } } end
local function set(field, value) return function() cfg()[field] = value HU.Update() if ns.UI then ns.UI.Refresh() end end end
local function lookSet(field, value) return function() NF.Set(KEY, field, value) HU.Update() ns.UI.Refresh() end end
local function step(field, dir) return function() NF.Step(KEY, field, dir) HU.Update() ns.UI.Refresh() end end
local function color(field) return function()
  NF.PickColor(NF.Look(KEY)[field], function(c) NF.Set(KEY, field, c) HU.Update() end)
end end
function HU.FillOptions(rows)
  local c = cfg()
  rows.Header(L["Plan des soins"])
  rows.Add(L["Afficher le cadre"] .. "\n" .. INK .. L["(masqué par défaut ; en raid, quand le raid a un plan ; clic droit sur le cadre : ces réglages)"] .. "|r",
    { ns.UI.switch(c.shown == true, function() c.shown = not c.shown or nil HU.Update() ns.UI.Refresh() end) })
  local content = c.content or "auto"
  rows.Add(L["Contenu"] .. "\n" .. INK .. L["(automatique : ta consigne si tu es dans le plan, sinon qui te soigne)"] .. "|r", {
    pick(L["Automatique"], 120, content == "auto", set("content", nil)), pick(L["Ma consigne"], 120, content == "mine", set("content", "mine")),
    pick(L["Qui me soigne"], 120, content == "healers", set("content", "healers")), pick(L["Plan du raid"], 120, content == "raid", set("content", "raid")) })
  rows.Add(L["Boss affiché"], { pick(L["Boss ciblé, sinon choix du chef"], 240, c.boss ~= "base", set("boss", nil)),
    pick(L["Toujours le plan de base"], 200, c.boss == "base", set("boss", "base")) })
  rows.Add(L["Consigne du boss"], { ns.UI.switch(not c.noNote, function() c.noNote = not c.noNote or nil HU.Update() ns.UI.Refresh() end) })
  rows.Add(L["Seulement en raid"], { ns.UI.switch(not c.anywhere, function() c.anywhere = not c.anywhere or nil HU.Update() ns.UI.Refresh() end) })
  HU.FillLook(rows)
end
local function pct(v) return math.floor(v * 100 + 0.5) end
function HU.FillLook(rows)
  local look = NF.Look(KEY)
  rows.Header(L["Apparence du plan des soins"])
  rows.Add(INK .. L["Le cadre s'affiche à côté de la fenêtre tant que les Options sont ouvertes : chaque réglage s'y voit tout de suite."] .. "|r")
  local themes = { pick(L["Forever (site)"], 120, look.theme == "forever", function() NF.ApplyTheme(KEY, "forever") HU.Update() ns.UI.Refresh() end),
    pick(L["Épuré"], 90, look.theme == "epure", function() NF.ApplyTheme(KEY, "epure") HU.Update() ns.UI.Refresh() end) }
  if IsAddOnLoaded and (IsAddOnLoaded("EllesmereUI") or (C_AddOns and C_AddOns.IsAddOnLoaded and C_AddOns.IsAddOnLoaded("EllesmereUI"))) then
    themes[#themes + 1] = pick("EllesmereUI", 110, look.theme == "ellesmere", function() NF.ApplyTheme(KEY, "ellesmere") HU.Update() ns.UI.Refresh() end) -- nolocale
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
  local function font(d) return function() local f = fonts[(fi - 1 + d) % #fonts + 1] NF.Set(KEY, "font", f.key) HU.Update() ns.UI.Refresh() end end
  rows.Add(L("Police : %s", NF.FontOf(look.font).label), { { "◀", 40, font(-1) }, { "▶", 40, font(1) } })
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
    { L["Remettre au centre"], 150, function() NF.Set(KEY, "pos", nil) noteFrame():Place() HU.Update() end } })
  rows.Add("", { { L["Réinitialiser l'apparence"], 200, function() NF.Reset(KEY) HU.Update() ns.UI.Refresh() end } })
end

--------------------------------------------------------------------------------------------------------------------
-- Sous-onglet « Soins » : retouche (chef et assistants), annonce et chuchotements
--------------------------------------------------------------------------------------------------------------------
local tabSel -- clé du plan choisi dans l'onglet (même boss après l'envoi, même si son numéro change)
local function sortedPlans(plans)
  local list = {}
  for n in pairs(plans) do list[#list + 1] = n end
  table.sort(list)
  return list
end
-- Joueurs du raid (prénoms), dans l'ordre du raid
local function raidMembers()
  local out = {}
  if RA().test then for _, n in ipairs(RA().test.members or {}) do out[#out + 1] = n end return out end
  for i = 1, (GetNumGroupMembers and GetNumGroupMembers() or 0) do
    local n = GetRaidRosterInfo(i)
    if not ns.secret(n) and n then out[#out + 1] = (ns.text(n):match("^[^%-%s]+")) or n end
  end
  return out
end
local function inRaid(name)
  for _, n in ipairs(raidMembers()) do if first(n) == first(name) then return true end end
  return false
end
-- Groupes affichés : selon le nombre de joueurs, mais aussi le plus haut groupe occupé dans le raid ou cité dans le plan
-- (2 au moins, 8 au plus)
local function groupsCount(plan)
  local n = RA().test and #(RA().test.members or {}) or (GetNumGroupMembers and GetNumGroupMembers() or 0)
  local most = math.ceil(n / 5)
  if not RA().test then
    for i = 1, n do
      local _, _, sub = GetRaidRosterInfo(i)
      if type(sub) == "number" and sub > most then most = sub end
    end
  end
  for _, l in ipairs(plan.lines) do for _, g in ipairs(l.groups or {}) do if g > most then most = g end end end
  return math.max(2, math.min(8, most))
end
-- Plans proposés : ceux du raid, ceux créés en jeu pas encore envoyés, puis les boss des fiches sans plan propre
local function entriesOf(plans)
  local entries, keys = {}, {}
  local function add(e) entries[#entries + 1] = e keys[e.key] = true end
  for _, n in ipairs(sortedPlans(plans)) do add({ n = n, key = H.KeyOf(plans[n]), label = H.Title(n, plans[n]) }) end
  for n, p in pairs(H.WorkPlans()) do
    if not plans[n] and not keys[H.KeyOf(p)] then add({ n = n, key = H.KeyOf(p), label = H.Title(n, p) }) end
  end
  for _, sheet in ipairs(RA().Sheets and RA().Sheets() or {}) do
    local k = H.KeyOf({ n = 1, boss = sheet.name })
    if not keys[k] then add({ boss = sheet, key = k, label = sheet.name }) end
  end
  return entries
end
local CAN = { PRIEST = { magic = true, disease = true }, PALADIN = { magic = true, poison = true, disease = true }, DRUID = { curse = true, poison = true },
  SHAMAN = { poison = true, disease = true }, MAGE = { curse = true } }
local CLASS_LABEL = { PRIEST = N("Prêtre"), PALADIN = N("Paladin"), DRUID = N("Druide"), SHAMAN = N("Chaman"), MAGE = N("Mage"), WARRIOR = N("Guerrier"),
  ROGUE = N("Voleur"), HUNTER = N("Chasseur"), WARLOCK = N("Démoniste") }

-- Modèle de l'onglet (données seules, testables) : plans, colonnes titrées, lignes et état de chaque case, absents,
-- cases assignées impossibles, changements en attente, joueurs sans l'addon
function HU.TabModel()
  local id, plans = H.Plans()
  if not id or not plans then return nil end
  local entries = entriesOf(plans)
  local idx
  for i, e in ipairs(entries) do if tabSel and e.key == tabSel then idx = i end end
  if not idx then
    local shown = H.Shown("auto")
    for i, e in ipairs(entries) do if e.n == shown then idx = i end end
    idx = idx or 1
    tabSel = entries[idx].key
  end
  local entry = entries[idx]
  local n = entry.n
  local plan = (n and (H.Working(n) or plans[n])) or plans[0] or { lines = {} }
  local shownN, src = H.Shown("auto")
  local canEdit = H.CanEdit()
  local m = { entries = entries, index = idx, entry = entry, title = entry.label, canEdit = canEdit,
    canShowToAll = canEdit and n ~= nil and plans[n] ~= nil, shownToAll = src == "leader" and shownN == n and n ~= nil,
    columns = {}, rows = {}, absents = {}, absentTanks = {}, odd = {}, pending = H.Pending(), noAddon = {} }
  -- Colonnes : tanks du plan (dans l'ordre), groupes du raid, dissipations
  local tanks, seen = {}, {}
  for _, l in ipairs(plan.lines) do for _, t in ipairs(l.tanks) do if not seen[first(t)] then seen[first(t)] = true tanks[#tanks + 1] = t end end end
  for i, t in ipairs(tanks) do m.columns[#m.columns + 1] = { key = "tank:" .. t, kind = "tank", label = t, sub = L("tank %d", i) } end
  for g = 1, groupsCount(plan) do m.columns[#m.columns + 1] = { key = "group:" .. g, kind = "group", label = tostring(g) } end
  for _, d in ipairs(H.DISPELS) do m.columns[#m.columns + 1] = { key = "dispel:" .. d, kind = "dispel", label = L[H.DISPEL_LABEL[d]], dispel = d } end
  -- Lignes : soigneurs, puis « dissipations seulement »
  local ordered = {}
  for _, l in ipairs(plan.lines) do if not l.dispelOnly then ordered[#ordered + 1] = l end end
  for _, l in ipairs(plan.lines) do if l.dispelOnly then ordered[#ordered + 1] = l end end
  for _, l in ipairs(ordered) do
    local present = inRaid(l.name)
    local file = rosterOf(l.name)
    local r = { name = l.name, cls = file, classLabel = file and CLASS_LABEL[file] and L[CLASS_LABEL[file]] or nil, absent = not present, dispelOnly = l.dispelOnly, cells = {} }
    local anyOdd = false
    for _, c in ipairs(m.columns) do
      -- Impossible : soins pour une ligne « dissipations seulement », ou dissipation que la classe (connue) ne fait pas
      local cannot = (l.dispelOnly and c.kind ~= "dispel") or (c.kind == "dispel" and file ~= nil and not (CAN[file] and CAN[file][c.dispel]))
      local state, odd
      if H.Has(l, c.key) then
        state = present and "on" or "warn"
        odd = cannot or nil -- assigné quand même (remplaçant d'une autre classe) : signalé, et on peut l'enlever
        anyOdd = anyOdd or cannot
      elseif l.dispelOnly and c.kind ~= "dispel" then state = "none"
      elseif cannot then state = "na"
      else state = "off" end
      r.cells[c.key] = { state = state, odd = odd, changed = n ~= nil and state ~= "none" and H.IsChanged(n, l.name, c.key) or false }
    end
    m.rows[#m.rows + 1] = r
    if not present then m.absents[#m.absents + 1] = l.name end
    if anyOdd then m.odd[#m.odd + 1] = l.name end
  end
  for _, t in ipairs(tanks) do if not inRaid(t) then m.absentTanks[#m.absentTanks + 1] = t end end
  -- Joueurs du plan, dans le raid, sans réponse de version
  for _, l in ipairs(plan.lines) do
    if inRaid(l.name) and first(l.name) ~= first(me()) then
      local has = false
      for name in pairs(RA().versions or {}) do if first(name) == first(l.name) then has = true end end
      if not has then m.noAddon[#m.noAddon + 1] = l.name end
    end
  end
  m.plan = plan
  return m
end
function HU.SelectPlan(i)
  local m = HU.TabModel()
  if m and m.entries[i] then tabSel = m.entries[i].key end
  if ns.UI and ns.UI.Refresh then ns.UI.Refresh() end
end
-- Numéro du plan choisi ; un boss sans plan propre reçoit le sien (copie de la base) au premier changement
local function editable(m)
  if m.entry.n then return m.entry.n end
  local n, p = H.Edit(nil, m.entry.boss)
  if p then tabSel = H.KeyOf(p) end
  return n
end
HU.Editable = editable
function HU.Click(name, key)
  local m = HU.TabModel()
  if not m or not m.canEdit then return false end
  for _, r in ipairs(m.rows) do
    if first(r.name) == first(name) then
      local cell = r.cells[key]
      if not cell or cell.state == "na" or cell.state == "none" then return false end
    end
  end
  local n = editable(m)
  if not n then return false end
  H.Toggle(n, name, key)
  if ns.UI and ns.UI.Refresh then ns.UI.Refresh() end
  return true
end
-- Seulement un plan que le raid a déjà (envoyé ou venu du site) : sinon le choix partirait vide et le raid perdrait le plan affiché
function HU.SetShownToAll(on)
  local m = HU.TabModel()
  if not m or not m.canShowToAll then return false end
  H.SetLeaderPick(on and m.entry.n or nil)
  if ns.UI and ns.UI.Refresh then ns.UI.Refresh() end
  return true
end

--------------------------------------------------------------------------------------------------------------------
-- Dessin de l'onglet : barre du haut, grille qui défile, légende, absents, envoi, joueurs sans l'addon
--------------------------------------------------------------------------------------------------------------------
local WHITE, CHECK = "Interface\\Buttons\\WHITE8x8", "Interface\\Buttons\\UI-CheckBox-Check"
local ORANGE = { 0.94, 0.71, 0.24 }
-- Flèche de liste et pastilles de couleur en petites textures (la police du jeu n'a pas ▾ ni ●)
local ARROW = " |TInterface\\Buttons\\UI-ScrollBar-ScrollDownButton-Up:16:16:0:0:32:32:6:26:6:26|t"
local DISPEL_RGB = { magic = { 60, 140, 255 }, curse = { 166, 77, 255 }, poison = { 47, 179, 68 }, disease = { 184, 134, 46 } }
local function swatch(d) local c = DISPEL_RGB[d] return ("|T%s:9:9:0:0:8:8:0:8:0:8:%d:%d:%d|t"):format(WHITE, c[1], c[2], c[3]) end
local function fs(parent, size, color)
  local f = parent:CreateFontString(nil, "OVERLAY", "GameFontHighlight")
  if size then pcall(f.SetFont, f, (GameFontHighlight and GameFontHighlight.GetFont and select(1, GameFontHighlight:GetFont())) or "Fonts\\FRIZQT__.TTF", size, "") end
  if color then f:SetTextColor(color[1], color[2], color[3]) end
  f:SetJustifyH("LEFT")
  return f
end
local function box(parent, w, h)
  local b = CreateFrame("Button", nil, parent, BackdropTemplateMixin and "BackdropTemplate" or nil)
  b:SetSize(w, h)
  if b.SetBackdrop then b:SetBackdrop({ bgFile = WHITE, edgeFile = WHITE, edgeSize = 1 }) end
  b.check = b:CreateTexture(nil, "OVERLAY") b.check:SetTexture(CHECK) b.check:SetPoint("CENTER") b.check:SetSize(h + 2, h + 2)
  b.mark = fs(b, 13) b.mark:SetPoint("CENTER") b.mark:SetJustifyH("CENTER")
  return b
end
-- Une case : état (on, off, na, warn, none), impossible mais assignée (contour orange), changé (contour vert)
local function paint(b, cell, enabled)
  local st = cell and cell.state or "none"
  b:Show()
  b.check:Hide() b.mark:SetText("")
  if not b.SetBackdropColor then return end
  if st == "none" then b:Hide() return end
  if st == "on" then b:SetBackdropColor(K.C.gold[1], K.C.gold[2], K.C.gold[3], 1) b.check:Show() b.check:SetVertexColor(0.05, 0.08, 0.15)
  elseif st == "warn" then b:SetBackdropColor(0, 0, 0, 0) b.mark:SetText("|cfff0b43c!|r")
  elseif st == "na" then b:SetBackdropColor(0.14, 0.17, 0.28, 0.9)
  else b:SetBackdropColor(0.04, 0.06, 0.13, 1) end
  if cell.odd then b:SetBackdropBorderColor(ORANGE[1], ORANGE[2], ORANGE[3], 1)
  elseif cell.changed then b:SetBackdropBorderColor(0.31, 0.83, 0.37, 1)
  elseif st == "warn" then b:SetBackdropBorderColor(ORANGE[1], ORANGE[2], ORANGE[3], 1)
  elseif st == "na" then b:SetBackdropBorderColor(0.14, 0.17, 0.28, 1)
  else b:SetBackdropBorderColor(0.24, 0.27, 0.38, 1) end
  b:SetEnabled(enabled and st ~= "na")
end
-- Liste déroulante : K.choices attend des champs nommés
local function menuItem(label, selected, fn) return { label = label, color = GOLDC, selected = selected or false, onClick = fn } end

-- Largeurs de la grille pour une largeur donnée : complète, réduite, puis ajustée à la fenêtre (40 joueurs dans une fenêtre
-- étroite : groupes pour 1 part, tanks et dissipations pour 2). La barre d'envoi tient sur une ligne seulement si la place suffit.
local ADD_W, FOOT_W, SHOW_W = 200, 332, 236
function HU.Layout(width, nT, nG)
  local function total(l) return l.name + nT * l.tank + nG * l.group + 4 * l.dispel + 2 * l.gap end
  local lay = { name = 170, tank = 66, group = 30, dispel = 86, gap = 16 }
  if total(lay) > width then lay = { name = 120, tank = 56, group = 24, dispel = 50, gap = 8 } end
  if total(lay) > width then
    local name, gap = 90, 6
    local room = width - name - 2 * gap
    local group = math.max(16, math.floor(room / (nG + 2 * (nT + 4))))
    local wide = math.min(56, math.max(26, math.floor((room - nG * group) / (nT + 4))))
    lay = { name = name, tank = wide, group = group, dispel = wide, gap = gap, tight = true }
    local over = total(lay) - width
    if over > 0 then lay.name = math.max(60, name - over) end
  end
  lay.cell = math.min(26, lay.group - 2)
  lay.footOneLine = 6 + ADD_W + 8 <= width - FOOT_W
  return lay
end

function HU.BuildTab(p)
  local top = -40
  p.empty = fs(p) p.empty:SetPoint("TOPLEFT", 10, top) p.empty:SetWidth(500)
  -- Barre du haut : plan (liste) et « Montrer ce plan à tout le raid »
  p.planLabel = fs(p) p.planLabel:SetPoint("TOPLEFT", 10, top - 6) p.planLabel:SetText(L["Plan :"])
  p.planBtn = K.button(p, "", 200, nil) p.planBtn:SetPoint("LEFT", p.planLabel, "RIGHT", 8, 0)
  p.planBtn:SetScript("OnClick", function(self)
    local m = HU.TabModel()
    if not m then return end
    local items = {}
    for i, e in ipairs(m.entries) do items[#items + 1] = menuItem(e.label, i == m.index, function() HU.SelectPlan(i) end) end
    K.choices(self, items)
  end)
  p.showAll = K.statusButton(p) p.showAll:SetSize(SHOW_W, K.tall(22)) p.showAll:SetPoint("TOPRIGHT", -24, top)
  p.showAll:SetScript("OnClick", function() local m = HU.TabModel() if m then HU.SetShownToAll(not m.shownToAll) end end)
  -- Grille qui défile
  local sf, bar = K.scrollFrame(p)
  sf:SetPoint("TOPLEFT", 4, top - 40) sf:SetPoint("BOTTOMRIGHT", -bar, 4)
  p.sf = sf
  p.body = CreateFrame("Frame", nil, sf)
  p.body:SetSize(540, 10)
  sf:SetScrollChild(p.body)
  p.pool = { texts = {}, cells = {}, buttons = {} }
  -- Fenêtre agrandie ou rétrécie : la grille se refait à la nouvelle largeur
  if sf.HookScript then sf:HookScript("OnSizeChanged", function() if p:IsVisible() then HU.RefreshTab(p) end end) end
end

-- Petits réservoirs de textes, cases et boutons, réutilisés à chaque dessin
local function take(p, kind, make)
  local pool = p.pool[kind]
  pool.used = (pool.used or 0) + 1
  local x = pool[pool.used]
  if not x then x = make() pool[pool.used] = x end
  x:Show()
  return x
end
local function release(p)
  for _, kind in ipairs({ "texts", "cells", "buttons" }) do
    local pool = p.pool[kind]
    for i = 1, #pool do pool[i]:Hide() end
    pool.used = 0
  end
end

function HU.RefreshTab(p)
  release(p)
  local m = HU.TabModel()
  local body = p.body
  local show = m ~= nil
  for _, f in ipairs({ p.planLabel, p.planBtn, p.showAll }) do if show then f:Show() else f:Hide() end end
  if not m then
    p.empty:SetText(INK .. L["Pas de plan des soins pour ce raid : il se prépare sur le site, onglet « Soins » de la page du raid."] .. "|r")
    p.empty:Show()
    return
  end
  p.empty:Hide()
  -- Barre du haut : la liste des plans rétrécit pour laisser la place au bouton de droite
  local pw = p.GetWidth and p:GetWidth()
  pw = (type(pw) == "number" and pw > 100) and pw or 584
  p.planBtn:SetText(m.title .. ARROW)
  local planW = m.canShowToAll and math.max(120, math.min(200, pw - 24 - SHOW_W - 10 - 60)) or 200
  p.planBtn:SetWidth(planW)
  -- Nom de boss trop long : coupé dans le bouton plutôt que de déborder
  local label = p.planBtn.GetFontString and p.planBtn:GetFontString()
  if label then label:SetWidth(planW - 10) if label.SetWordWrap then label:SetWordWrap(false) end end
  K.styleStatus(p.showAll, L["Montrer ce plan à tout le raid"], GOLDC, m.shownToAll)
  if m.canShowToAll then p.showAll:Show() else p.showAll:Hide() end
  local look = NF.Look(KEY)
  local sw = p.sf.GetWidth and p.sf:GetWidth()
  local width = (type(sw) == "number" and sw > 100) and (sw - 8) or 540
  body:SetWidth(width)
  local function text(s, x, y, w, color, size, justify)
    local t = take(p, "texts", function() return fs(body) end)
    pcall(t.SetFont, t, "Fonts\\FRIZQT__.TTF", size or 12, "")
    t:ClearAllPoints() t:SetPoint("TOPLEFT", x, -y) t:SetWidth(w or 300) t:SetText(s)
    t:SetJustifyH(justify or "LEFT") -- un texte réutilisé ne garde pas l'alignement de son usage précédent
    if color then t:SetTextColor(color[1], color[2], color[3]) else t:SetTextColor(0.925, 0.906, 0.847) end
    return t
  end
  -- Hauteur réelle d'un texte qui passe à la ligne (au moins min)
  local function tall(t, min)
    local h = t.GetStringHeight and t:GetStringHeight()
    return math.max(min, (type(h) == "number" and h or 0) + 10)
  end
  local function btn(label, w, x, y, fn, gold)
    local b = take(p, "buttons", function() return K.statusButton(body) end)
    K.styleStatus(b, label, GOLDC, gold or false)
    b:SetSize(w, K.tall(22)) b:ClearAllPoints() b:SetPoint("TOPLEFT", x, -y)
    b:SetScript("OnClick", fn)
    return b
  end
  -- Largeurs : nom, tanks, groupes, dissipations, écarts entre les blocs ; réduites si la fenêtre est étroite
  local nT, nG = 0, 0
  for _, c in ipairs(m.columns) do if c.kind == "tank" then nT = nT + 1 elseif c.kind == "group" then nG = nG + 1 end end
  local lay = HU.Layout(width, nT, nG)
  local nameW, tankW, groupW, dispW, gapW, tight = lay.name, lay.tank, lay.group, lay.dispel, lay.gap, lay.tight
  local cellW, cellH = lay.cell, math.min(22, lay.cell)
  local xs, x = {}, nameW
  local prev
  for i, c in ipairs(m.columns) do
    if prev and prev ~= c.kind then x = x + gapW end
    local w = c.kind == "tank" and tankW or c.kind == "group" and groupW or dispW
    xs[i] = { x = x, w = w }
    x = x + w
    prev = c.kind
  end
  local y = 4
  -- Titres des blocs, puis des colonnes
  local GOLDT, GREY = { K.C.gold[1], K.C.gold[2], K.C.gold[3] }, { 0.6, 0.64, 0.71 }
  local blocks = { tank = L["Tanks"], group = L["Groupes"], dispel = L["Dissipations"] }
  local firstOf, lastOf = {}, {}
  for i, c in ipairs(m.columns) do firstOf[c.kind] = firstOf[c.kind] or i lastOf[c.kind] = i end
  for _, kind in ipairs({ "tank", "group", "dispel" }) do
    if firstOf[kind] then
      local x0, x1 = xs[firstOf[kind]].x, xs[lastOf[kind]].x + xs[lastOf[kind]].w
      text(blocks[kind], x0, y, x1 - x0, GOLDT, 11, "CENTER")
    end
  end
  y = y + 18
  text(L["Soigneur"], 6, y + 6, nameW - 8, nil, 12)
  -- Colonnes de dissipation étroites : la pastille seule, les noms passent dans une ligne sous les titres
  local dotsOnly = dispW < 80
  for i, c in ipairs(m.columns) do
    local label = c.label
    if c.dispel then label = dotsOnly and swatch(c.dispel) or (swatch(c.dispel) .. " " .. c.label) end
    text(label, xs[i].x, y, xs[i].w, nil, (c.kind == "dispel" or tight) and 11 or 12, "CENTER")
    if c.sub then text(c.sub, xs[i].x, y + 14, xs[i].w, GREY, 10, "CENTER") end
  end
  y = y + 34
  if dotsOnly then
    local parts = {}
    for _, d in ipairs(H.DISPELS) do parts[#parts + 1] = swatch(d) .. " " .. L[H.DISPEL_LABEL[d]] end
    text(table.concat(parts, "   "), xs[1].x, y - 4, width - xs[1].x, GREY, 10, "RIGHT")
    y = y + 14
  end
  -- Lignes
  local section
  for _, r in ipairs(m.rows) do
    if r.dispelOnly and not section then
      section = true
      text(L["Dissipations seulement"], 6, y + 4, width - 12, GOLDT, 11)
      y = y + 22
    end
    local name = colorName(r.name, look)
    -- Fenêtre étroite : le nom seul (et « ! » s'il n'est pas dans le raid), pour rester sur une ligne
    local sub
    if tight then sub = r.absent and " |cfff0b43c!|r" or ""
    else sub = r.absent and (" |cfff0b43c" .. L["pas dans le raid"] .. "|r") or (r.classLabel and (" |cff9aa3b6" .. r.classLabel .. "|r") or "") end
    text(name .. sub, 6, y + 6, nameW - 8, nil, tight and 11 or 12)
    for i, c in ipairs(m.columns) do
      local cell = r.cells[c.key]
      local b = take(p, "cells", function() return box(body, 26, 22) end)
      b:SetSize(cellW, cellH) b.check:SetSize(cellH + 2, cellH + 2)
      b:ClearAllPoints() b:SetPoint("TOPLEFT", xs[i].x + math.floor((xs[i].w - cellW) / 2), -(y + 2 + math.floor((22 - cellH) / 2)))
      paint(b, cell, m.canEdit)
      if cell and cell.state == "none" then text("·", xs[i].x, y + 4, xs[i].w, { 0.3, 0.33, 0.45 }, 12, "CENTER") end
      local who, key = r.name, c.key
      b:SetScript("OnClick", function() HU.Click(who, key) end)
    end
    y = y + 28
  end
  -- Légende
  y = y + 6
  y = y + tall(text(INK .. L["Case dorée : assignée · case vide : clic pour assigner · contour vert : changé, pas encore envoyé · case grise : sa classe ne peut pas · « ! » : joueur pas dans le raid"] .. "|r", 6, y, width - 12, nil, 11), 24)
  -- Absents à remplacer, cases impossibles à enlever (chef et assistants)
  local function replaceMenu(who)
    return function(self)
      local items = {}
      for _, mm in ipairs(raidMembers()) do items[#items + 1] = menuItem(mm, false, function() H.Replace(who, mm) ns.UI.Refresh() end) end
      K.choices(self, items)
    end
  end
  local function banner(s, who)
    local t = text("|cfff0b43c" .. s .. "|r", 6, y + 4, width - 170)
    btn(L["Remplacer par…"], 150, width - 156, y, replaceMenu(who))
    y = y + tall(t, 30)
  end
  if m.canEdit then
    for _, a in ipairs(m.absents) do banner(L("%s n'est pas dans le raid : ses cases sont à donner à quelqu'un.", a), a) end
    for _, t in ipairs(m.absentTanks) do banner(L("%s n'est pas dans le raid (tank) : ses soigneurs sont à donner à un autre tank.", t), t) end
    for _, o in ipairs(m.odd) do
      y = y + tall(text("|cfff0b43c" .. L("Contour orange : %s ne peut pas assurer cette consigne ; clic sur la case pour l'enlever.", o) .. "|r", 6, y + 4, width - 12), 26)
    end
    -- Envoi : « + Ajouter » à gauche, changements et boutons à droite ; l'un au-dessus de l'autre si la place manque
    btn(L["+ Ajouter un joueur du raid"] .. ARROW, ADD_W, 6, y, function(self)
      local items = {}
      for _, mm in ipairs(raidMembers()) do
        local listed = false
        for _, l in ipairs(m.plan.lines) do if first(l.name) == first(mm) then listed = true end end
        if not listed then items[#items + 1] = menuItem(mm, false, function()
          local mm2 = HU.TabModel()
          local n = mm2 and editable(mm2)
          if n then H.Add(n, mm) end
          ns.UI.Refresh()
        end) end
      end
      if #items > 0 then K.choices(self, items) end
    end)
    if not lay.footOneLine then y = y + 30 end
    if m.pending > 0 then
      text(GREEN .. L("%d changement(s)", m.pending) .. "|r", width - FOOT_W, y + 4, 94, nil, 12, "RIGHT")
      btn(L["Annuler"], 90, width - 232, y, function() H.Discard() ns.UI.Refresh() end)
      btn(L["Envoyer au raid"], 130, width - 136, y, function() H.Send() ns.UI.Refresh() end, true)
    else
      text(INK .. L["Aucun changement en attente."] .. "|r", width - FOOT_W, y + 4, FOOT_W - 6, nil, 12, "RIGHT")
    end
    y = y + 36
    if H.InEncounter() then y = y + tall(text(INK .. L["Pendant la rencontre, l'envoi part à la fin du combat."] .. "|r", 6, y, width - 12), 20) end
  end
  -- Joueurs sans l'addon : annonce et chuchotements
  if #m.noAddon > 0 then
    y = y + tall(text(L("Sans l'addon (%d) : %s", #m.noAddon, table.concat(m.noAddon, ", ")), 6, y + 4, width - 12), 24)
  end
  if m.canEdit then
    if H.InEncounter() then text(INK .. L["Pas d'annonce pendant une rencontre."] .. "|r", 6, y + 4, width - 12)
    else
      local n = m.entry.n or 0
      btn(L["Annoncer au raid"], 160, 6, y, function() H.Announce(n) end)
      btn(L["Leur chuchoter leur consigne"], 230, 172, y, function() H.Whisper(n) end)
    end
    y = y + 30
  end
  body:SetHeight(y + 10)
end
