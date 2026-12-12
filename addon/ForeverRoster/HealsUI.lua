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
H.OnChange(function() HU.Update() end)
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
local tabSel -- plan choisi dans l'onglet : { n = numéro } ou { boss = fiche de boss sans plan propre }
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
local function groupsCount() return math.max(2, math.min(8, math.ceil(#raidMembers() / 5))) end
function HU.FillTab(rows)
  local id, plans = H.Plans()
  if not id or not plans then
    rows.Add(INK .. L["Pas de plan des soins pour ce raid : il se prépare sur le site, onglet « Soins » de la page du raid."] .. "|r")
    return
  end
  -- Plans proposés : ceux du raid, ceux créés en jeu pas encore envoyés, puis les boss des fiches sans plan propre
  local entries, keys = {}, {}
  for _, n in ipairs(sortedPlans(plans)) do entries[#entries + 1] = { n = n } keys[H.KeyOf(plans[n])] = true end
  for n, p in pairs(H.WorkPlans()) do if not plans[n] and not keys[H.KeyOf(p)] then entries[#entries + 1] = { n = n } keys[H.KeyOf(p)] = true end end
  for _, sheet in ipairs(RA().Sheets and RA().Sheets() or {}) do
    if not keys[H.KeyOf({ n = 1, boss = sheet.name })] then entries[#entries + 1] = { boss = sheet } keys[H.KeyOf({ n = 1, boss = sheet.name })] = true end
  end
  local idx
  for i, e in ipairs(entries) do
    if tabSel and ((tabSel.n and e.n == tabSel.n) or (tabSel.boss and e.boss and e.boss.name == tabSel.boss.name)) then idx = i end
  end
  if not idx then
    local shown = H.Shown("auto")
    for i, e in ipairs(entries) do if e.n == shown then idx = i end end
    idx = idx or 1
    tabSel = entries[idx]
  end
  local edit = H.CanEdit()
  local look = NF.Look(KEY)
  local tabN = tabSel.n
  -- Affiché : la copie de travail s'il y en a une ; un boss sans plan propre montre le plan de base
  local plan = (tabN and (H.Working(tabN) or plans[tabN])) or plans[0] or { lines = {} }
  local title = tabSel.boss and (tabSel.boss.name .. "  " .. INK .. L["(suit le plan de base)"] .. "|r") or H.Title(tabN, plan)
  -- Premier changement sur un boss sans plan propre : son plan propre est créé (copie du plan de base)
  local function target()
    if tabSel.boss then
      local n = H.Edit(nil, tabSel.boss)
      tabSel = { n = n }
    end
    return tabSel.n
  end
  local order = entries
  local function move(d) return function() tabSel = order[(idx - 1 + d) % #order + 1] ns.UI.Refresh() end end
  rows.Header(edit and L["Retouche du plan des soins"] or L["Plan des soins"])
  rows.Add(L("Plan : %s", GOLD .. title .. "|r") .. "  " .. INK .. L("(%d sur %d)", idx, #order) .. "|r", { { "◀", 40, move(-1) }, { "▶", 40, move(1) } })
  if not edit then
    for _, r in ipairs(H.RaidRows(plan)) do rows.Add((r.dispel and dispelText(r.dispel) or r.label) .. " : " .. names(r.names, look, me())) end
    return
  end
  local shownN, src = H.Shown("auto")
  rows.Add(L("Affiché chez tous : %s", src == "leader" and H.Title(shownN, plans[shownN]) or L["boss ciblé"]),
    { pick(L["Boss ciblé"], 110, src ~= "leader", function() H.SetLeaderPick(nil) ns.UI.Refresh() end),
      pick(L["Ce plan"], 100, src == "leader" and shownN == tabN, function() if tabN then H.SetLeaderPick(tabN) end ns.UI.Refresh() end) })
  -- Colonnes : tanks du plan, groupes du raid, dissipations que la classe peut faire (toutes si on ne la connaît pas)
  local tanks, seen = {}, {}
  for _, l in ipairs(plan.lines) do for _, t in ipairs(l.tanks) do if not seen[first(t)] then seen[first(t)] = true tanks[#tanks + 1] = t end end end
  local CAN = { PRIEST = { magic = true, disease = true }, PALADIN = { magic = true, poison = true, disease = true }, DRUID = { curse = true, poison = true },
    SHAMAN = { poison = true, disease = true }, MAGE = { curse = true } }
  for _, l in ipairs(plan.lines) do
    local present = inRaid(l.name)
    local file = rosterOf(l.name)
    local buttons = {}
    local function cell(label, width, col)
      local on, changed = H.Has(l, col), tabN and H.IsChanged(tabN, l.name, col) or false
      buttons[#buttons + 1] = { label, width, function() H.Toggle(target(), l.name, col) ns.UI.Refresh() end, { color = changed and GREENC or GOLDC, selected = on } }
    end
    if not l.dispelOnly then
      for _, t in ipairs(tanks) do cell(t, 76, "tank:" .. t) end
      for g = 1, groupsCount() do cell(L("G%d", g), 40, "group:" .. g) end
    end
    for _, d in ipairs(H.DISPELS) do
      if not file or not CAN[file] or CAN[file][d] then cell(L[H.DISPEL_LABEL[d]], 92, "dispel:" .. d) end
    end
    local text = colorName(l.name, look) .. (l.dispelOnly and (INK .. "  · " .. L["dissipations seulement"] .. "|r") or "")
    if not present then
      text = text .. "  " .. "|cfff0b43c" .. L("%s n'est pas dans le raid.", l.name) .. "|r"
      buttons[#buttons + 1] = { L["Remplacer par…"], 140, function(self)
        local items = {}
        for _, m in ipairs(raidMembers()) do
          items[#items + 1] = { m, GOLDC, false, function() H.Replace(l.name, m) ns.UI.Refresh() end }
        end
        K.choices(self, items)
      end }
    end
    rows.Add(text, buttons)
  end
  rows.Add("", { { L["+ Ajouter un joueur du raid"], 220, function(self)
    local items = {}
    for _, m in ipairs(raidMembers()) do
      local listed = false
      for _, l in ipairs(plan.lines) do if first(l.name) == first(m) then listed = true end end
      if not listed then items[#items + 1] = { m, GOLDC, false, function() H.Add(target(), m) ns.UI.Refresh() end } end
    end
    if #items > 0 then K.choices(self, items) end
  end } })
  -- Tanks du plan qui ne sont pas dans le raid : remplacés dans tous les plans
  for _, t in ipairs(tanks) do
    if not inRaid(t) then
      rows.Add("|cfff0b43c" .. L("%s n'est pas dans le raid.", t) .. "|r  " .. INK .. L["(tank)"] .. "|r", { { L["Remplacer par…"], 140, function(self)
        local items = {}
        for _, m in ipairs(raidMembers()) do items[#items + 1] = { m, GOLDC, false, function() H.Replace(t, m) ns.UI.Refresh() end } end
        K.choices(self, items)
      end } })
    end
  end
  local pending = H.Pending()
  local sendLine = pending > 0 and (GREEN .. L("%d changement(s) pas encore envoyé(s) : contour vert.", pending) .. "|r") or (INK .. L["Aucun changement en attente."] .. "|r")
  if H.InEncounter() then sendLine = sendLine .. "\n" .. INK .. L["Pendant la rencontre, l'envoi part à la fin du combat."] .. "|r" end
  rows.Add(sendLine, pending > 0 and { { L["Envoyer au raid"], 160, function() H.Send() ns.UI.Refresh() end }, { L["Annuler"], 100, function() H.Discard() ns.UI.Refresh() end } } or nil)
  -- Qui a l'addon (réponses de version) ; annonce et chuchotements
  local with, without = 0, {}
  for _, l in ipairs(plan.lines) do
    if inRaid(l.name) then
      local has = first(l.name) == first(me())
      for name in pairs(RA().versions or {}) do if first(name) == first(l.name) then has = true end end
      if has then with = with + 1 else without[#without + 1] = l.name end
    end
  end
  rows.Add(L("%d joueurs du plan sur %d ont l'addon", with, with + #without) .. (#without > 0 and (INK .. "  (" .. L("sans : %s", table.concat(without, ", ")) .. ")|r") or ""))
  local busy = H.InEncounter()
  rows.Add(busy and (INK .. L["Pas d'annonce pendant une rencontre."] .. "|r") or L["Pour ceux qui n'ont pas l'addon"], not busy and {
    { L["Annoncer au raid"], 160, function() H.Announce(tabN or 0) end },
    { L["Chuchoter à ceux sans l'addon"], 230, function() H.Whisper(tabN or 0) end } } or nil)
end
