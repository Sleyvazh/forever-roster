-- Notes de strat (1.9.0, maquette jeu du 14/12) : le cadre « Strat » (masqué par défaut, chacun l'active dans les Options) :
-- sa tâche puis le rappel de strat du boss, même pendant le combat ; ses réglages et son apparence (Options) ; et le
-- sous-onglet « Strat » de la fenêtre (retouche par le chef et ses assistants, annonce et chuchotements).
local _, ns = ...
local L, N = ns.L, ns.N
local SU = {}
ns.StratUI = SU
local S, NF, K = ns.Strat, ns.NoteFrame, ns.Kit
local GOLD, INK, GREEN = K.GOLD, K.INK, K.GREEN
local KEY = "strat" -- nolocale
local GOLDC, GREENC, ORANGEC = { K.C.gold[1], K.C.gold[2], K.C.gold[3] }, { 0.31, 0.83, 0.37 }, { 0.94, 0.71, 0.24 }
local ARROW = " " .. K.chevron("down", 16, K.C.ink) -- (chevron de l'addon, à l'encre comme le texte du bouton ; boîte de 16 px comme avant)
local function RA() return ns.Raid end

-- Réglages (communs à tous les persos) : shown (cadre affiché, non par défaut), content (« mine » par défaut ou « all »),
-- combat (false : caché pendant le combat ; gardé affiché par défaut)
local function cfg()
  ForeverRosterDB.strat = ForeverRosterDB.strat or {}
  return ForeverRosterDB.strat
end
SU.Config = cfg
local function me() return (ns.text(UnitName and UnitName("player")):match("^[^%-%s]+")) or "" end
local function first(n) return ns.Group.First(n) end
local function inRaid(name)
  if RA().test then
    for _, n in ipairs(RA().test.members or {}) do if first(n) == first(name) then return true end end
    return first(name) == first(me())
  end
  for i = 1, (GetNumGroupMembers and GetNumGroupMembers() or 0) do
    local n = GetRaidRosterInfo(i)
    if not ns.secret(n) and n and first(n) == first(name) then return true end
  end
  return false
end
local function raidMembers()
  local out = {}
  if RA().test then for _, n in ipairs(RA().test.members or {}) do out[#out + 1] = n end return out end
  for i = 1, (GetNumGroupMembers and GetNumGroupMembers() or 0) do
    local n = GetRaidRosterInfo(i)
    if not ns.secret(n) and n then out[#out + 1] = (ns.text(n):match("^[^%-%s]+")) or n end
  end
  return out
end

--------------------------------------------------------------------------------------------------------------------
-- Le cadre
--------------------------------------------------------------------------------------------------------------------
local SOURCE = { target = N("boss ciblé"), encounter = N("en combat"), leader = N("choix du chef") }
-- Contenu du cadre : titre, source, lignes ; nil sans fiche affichée (ou fiche vide)
function SU.Content(mode)
  local n, src = S.Shown()
  if not n then return nil end
  local _, docs = S.Docs()
  local s = docs and docs[n]
  if not s or not S.HasContent(s) then return nil end
  local who = me()
  local rows = {}
  if (mode or cfg().content) == "all" then
    for _, r in ipairs(s.rows or {}) do
      local names = {}
      for i, x in ipairs(r.names) do
        local name = first(x) == first(who) and (GOLD .. x .. "|r") or x
        names[#names + 1] = r.ordered and (i .. " " .. name) or name
      end
      local value = table.concat(names, ", ")
      if r.text ~= "" then value = value ~= "" and (value .. " " .. INK .. r.text .. "|r") or r.text end
      rows[#rows + 1] = { label = r.label, value = value }
    end
  else
    local tasks = S.Tasks(s, who)
    if #tasks == 0 and #(s.rows or {}) > 0 then rows[1] = { value = INK .. L["Pas de tâche pour toi sur ce boss."] .. "|r" } end
    for _, t in ipairs(tasks) do
      rows[#rows + 1] = { label = L["Ta tâche"], value = GOLD .. S.TaskText(t) .. "|r" }
      if t.text ~= "" then rows[#rows + 1] = { value = t.text } end
    end
  end
  for _, x in ipairs(s.strat or {}) do if x ~= "" then rows[#rows + 1] = { value = x } end end
  return L("Strat · %s", s.name), L[SOURCE[src] or SOURCE.target], rows
end

local note, preview, fighting = nil, false, false
local function noteFrame()
  if not note then
    note = NF.Create(KEY, { name = "ForeverRosterStratFrame", point = { "CENTER", UIParent, "CENTER", 320, -150 },
      onRightClick = function() if ns.UI and ns.UI.Show then ns.UI.Show("options") end end })
  end
  return note
end
SU.Note = noteFrame
local SAMPLE = { { label = N("Ta tâche"), value = N("Kick : 2e (après Gorrak)") }, { value = N("Fils de la flamme à la submersion : tout le monde dessus") } }
function SU.Update()
  local f = noteFrame()
  local title, source, rows = SU.Content()
  if preview and not title then
    rows = {}
    for i, x in ipairs(SAMPLE) do rows[i] = { label = x.label and L[x.label], value = L[x.value] } end
    title, source = L("Strat · %s", L["aperçu"]), L["boss ciblé"]
  end
  local inRaid_ = (IsInRaid and IsInRaid()) or RA().test ~= nil
  local hidden = fighting and cfg().combat == false
  local show = preview or (cfg().shown and title ~= nil and inRaid_ and not hidden)
  if show then f:SetContent(title, source, rows) f:Show() else f:Hide() end
  return show
end
-- Aperçu en direct pendant que les Options sont ouvertes
function SU.Preview(on)
  on = on and true or false
  if preview == on then return end
  preview = on
  SU.Update()
end
-- Une fiche changée (envoi d'un assistant, choix du chef, cible, rencontre) : le cadre, et l'onglet « Strat » s'il est ouvert
S.OnChange(function() SU.Update() if ns.UI and ns.UI.RefreshStrat then ns.UI.RefreshStrat() end end)
ns.on("PLAYER_REGEN_DISABLED", function() fighting = true noteFrame():SetCombat(true) SU.Update() end)
ns.on("PLAYER_REGEN_ENABLED", function() fighting = false noteFrame():SetCombat(false) SU.Update() end)
ns.on("PLAYER_ENTERING_WORLD", function() SU.Update() end)

--------------------------------------------------------------------------------------------------------------------
-- Options
--------------------------------------------------------------------------------------------------------------------
local function pick(label, width, selected, fn) return { label, width, fn, { color = GOLDC, selected = selected } } end
local function set(field, value) return function() cfg()[field] = value SU.Update() if ns.UI then ns.UI.Refresh() end end end
function SU.FillOptions(rows)
  local c = cfg()
  rows.Header(L["Notes de strat"])
  rows.Add(L["Afficher le cadre « Strat » en raid"] .. "\n" .. INK .. L["(masqué par défaut ; ta tâche et le rappel de strat du boss, même pendant le combat ; clic droit sur le cadre : ces réglages)"] .. "|r",
    { ns.UI.switch(c.shown == true, function() c.shown = not c.shown or nil SU.Update() ns.UI.Refresh() end) })
  rows.Add(L["Contenu"], { pick(L["Ma tâche et le rappel"], 180, c.content ~= "all", set("content", nil)), pick(L["Fiche entière"], 130, c.content == "all", set("content", "all")) })
  rows.Add(L["Pendant le combat : le garder affiché"], { ns.UI.switch(c.combat ~= false, function() if c.combat == false then c.combat = nil else c.combat = false end SU.Update() ns.UI.Refresh() end) })
  NF.FillLook(rows, KEY, { title = L["Apparence des notes de strat"], update = SU.Update, note = noteFrame })
end

--------------------------------------------------------------------------------------------------------------------
-- Sous-onglet « Strat » : modèle (données seules, testables)
--------------------------------------------------------------------------------------------------------------------
local tabSel -- clé de la fiche choisie (même boss après l'envoi)
function SU.TabModel()
  local id, docs = S.Docs()
  if not id or not docs or not next(docs) then return nil end
  local list = {}
  for n in pairs(docs) do list[#list + 1] = n end
  table.sort(list)
  local entries, idx = {}, nil
  for i, n in ipairs(list) do
    entries[i] = { n = n, key = ns.RaidDocs.norm(docs[n].name), label = docs[n].name }
    if tabSel and entries[i].key == tabSel then idx = i end
  end
  if not idx then
    local shown = S.Shown()
    for i, e in ipairs(entries) do if e.n == shown then idx = i end end
    if not idx then for i, e in ipairs(entries) do if not idx and S.HasContent(docs[e.n]) then idx = i end end end
    idx = idx or 1
    tabSel = entries[idx].key
  end
  local entry = entries[idx]
  local n = entry.n
  local sheet = S.Working(n) or docs[n]
  local canEdit = S.CanEdit()
  local shownN, src = S.Shown()
  local m = { entries = entries, index = idx, entry = entry, title = sheet.name, canEdit = canEdit,
    canShowToAll = canEdit and S.HasContent(docs[n]), shownToAll = src == "leader" and shownN == n,
    rows = {}, strat = {}, absents = {}, pending = S.Pending(), noAddon = {} }
  local seen = {}
  for i, r in ipairs(sheet.rows or {}) do
    local row = { label = r.label, text = r.text, ordered = r.ordered == true, names = {},
      changed = { label = S.IsChanged(n, i, "label"), text = S.IsChanged(n, i, "text"), names = S.IsChanged(n, i, "names"), ordered = S.IsChanged(n, i, "ordered") } }
    for k, x in ipairs(r.names) do
      local absent = not inRaid(x)
      row.names[k] = { name = x, absent = absent }
      if not seen[first(x)] then
        seen[first(x)] = true
        if absent then m.absents[#m.absents + 1] = x
        elseif first(x) ~= first(me()) then
          local has = false
          for v in pairs(RA().versions or {}) do if first(v) == first(x) then has = true end end
          if not has then m.noAddon[#m.noAddon + 1] = x end
        end
      end
    end
    m.rows[i] = row
  end
  for i = 1, 3 do m.strat[i] = { text = (sheet.strat or {})[i] or "", changed = S.IsChanged(n, "strat", i) } end
  return m
end
function SU.SelectSheet(i)
  local m = SU.TabModel()
  if m and m.entries[i] then tabSel = m.entries[i].key end
  if ns.UI and ns.UI.Refresh then ns.UI.Refresh() end
end
-- Persos d'une ligne qui passent à la ligne : positions { x, y } (y : numéro de ligne) dans la largeur donnée, à partir de x0
function SU.Flow(width, x0, widths)
  local out, x, line = {}, x0, 0
  for i, w in ipairs(widths) do
    if x + w > width and x > x0 then x, line = x0, line + 1 end
    out[i] = { x = x, y = line }
    x = x + w + 6
  end
  return out
end

--------------------------------------------------------------------------------------------------------------------
-- Sous-onglet « Strat » : dessin
--------------------------------------------------------------------------------------------------------------------
local function fs(parent)
  local f = parent:CreateFontString(nil, "OVERLAY", "GameFontHighlight")
  f:SetJustifyH("LEFT")
  return f
end
local canceled = setmetatable({}, { __mode = "k" }) -- champs quittés par Échap : la saisie est annulée
local function editBox(parent)
  local ok, e = pcall(CreateFrame, "EditBox", nil, parent, "InputBoxTemplate")
  if not ok or not e then e = CreateFrame("EditBox", nil, parent) end
  e:SetAutoFocus(false)
  if ChatFontNormal then e:SetFontObject(ChatFontNormal) end
  e:SetScript("OnEnterPressed", function(self) self:ClearFocus() end)
  e:SetScript("OnEscapePressed", function(self) canceled[self] = true self:ClearFocus() end)
  return e
end
local function menuItem(label, fn) return { label = label, color = GOLDC, selected = false, onClick = fn } end
local function take(p, kind, make)
  local pool = p.pool[kind]
  pool.used = (pool.used or 0) + 1
  local x = pool[pool.used]
  if not x then x = make() pool[pool.used] = x end
  x:Show()
  return x
end
local function release(p)
  for _, kind in ipairs({ "texts", "buttons", "edits" }) do
    local pool = p.pool[kind]
    for i = 1, #pool do pool[i]:Hide() end
    pool.used = 0
  end
end
local SHOW_W, CHIP_W, CHIP_RO, SMALL = 236, 90, 110, 18

function SU.BuildTab(p)
  local top = -40
  p.empty = fs(p) p.empty:SetPoint("TOPLEFT", 10, top) p.empty:SetWidth(500)
  p.planLabel = fs(p) p.planLabel:SetPoint("TOPLEFT", 10, top - 6) p.planLabel:SetText(L["Fiche :"])
  p.planBtn = K.button(p, "", 200, nil) p.planBtn:SetPoint("LEFT", p.planLabel, "RIGHT", 8, 0)
  p.planBtn:SetScript("OnClick", function(self)
    local m = SU.TabModel()
    if not m then return end
    local items = {}
    for i, e in ipairs(m.entries) do items[#items + 1] = { label = e.label, color = GOLDC, selected = i == m.index, onClick = function() SU.SelectSheet(i) end } end
    K.choices(self, items)
  end)
  p.showAll = K.statusButton(p) p.showAll:SetSize(SHOW_W, K.tall(22)) p.showAll:SetPoint("TOPRIGHT", -24, top)
  p.showAll:SetScript("OnClick", function()
    local m = SU.TabModel()
    if m and m.canShowToAll then S.SetLeaderPick((not m.shownToAll) and m.entry.n or nil) end
  end)
  local sf, bar = K.scrollFrame(p)
  sf:SetPoint("TOPLEFT", 4, top - 40) sf:SetPoint("BOTTOMRIGHT", -bar, 4)
  p.sf = sf
  p.body = CreateFrame("Frame", nil, sf)
  p.body:SetSize(540, 10)
  sf:SetScrollChild(p.body)
  p.pool = { texts = {}, buttons = {}, edits = {} }
  if sf.HookScript then sf:HookScript("OnSizeChanged", function() if p:IsVisible() then SU.RefreshTab(p) end end) end
end

local waiting = setmetatable({}, { __mode = "k" }) -- onglets dont le redessin attend la fin d'une saisie
function SU.RefreshTab(p)
  -- Un champ en cours de saisie : le cacher lui ferait perdre la saisie (et enregistrer un texte à moitié tapé) ; le
  -- redessin attend que le joueur quitte le champ
  for i = 1, (p.pool.edits.used or 0) do
    local e = p.pool.edits[i]
    if e:IsShown() and e.HasFocus and e:HasFocus() then waiting[p] = true return end
  end
  waiting[p] = nil
  release(p)
  local m = SU.TabModel()
  local body = p.body
  for _, f in ipairs({ p.planLabel, p.planBtn, p.showAll }) do if m then f:Show() else f:Hide() end end
  if not m then
    p.empty:SetText(INK .. L["Pas de fiche de boss pour ce raid : elles se préparent sur le site, onglet « Préparation » de la page du raid."] .. "|r")
    p.empty:Show()
    return
  end
  p.empty:Hide()
  local n = m.entry.n
  local pw = p.GetWidth and p:GetWidth()
  pw = (type(pw) == "number" and pw > 100) and pw or 584
  p.planBtn:SetText(m.title .. ARROW)
  p.planBtn:SetWidth(m.canShowToAll and math.max(120, math.min(200, pw - 24 - SHOW_W - 10 - 60)) or 200)
  K.styleStatus(p.showAll, L["Montrer cette fiche à tout le raid"], GOLDC, m.shownToAll)
  if m.canShowToAll then p.showAll:Show() else p.showAll:Hide() end
  local sw = p.sf.GetWidth and p.sf:GetWidth()
  local width = (type(sw) == "number" and sw > 100) and (sw - 8) or 540
  body:SetWidth(width)
  local function text(s, x, y, w, color)
    local t = take(p, "texts", function() return fs(body) end)
    t:ClearAllPoints() t:SetPoint("TOPLEFT", x, -y) t:SetWidth(w) t:SetText(s) t:SetJustifyH("LEFT")
    if color then t:SetTextColor(color[1], color[2], color[3]) else t:SetTextColor(0.925, 0.906, 0.847) end
    return t
  end
  local function tall(t, min)
    local h = t.GetStringHeight and t:GetStringHeight()
    return math.max(min, (type(h) == "number" and h or 0) + 10)
  end
  local function btn(label, w, x, y, fn, color, selected)
    local b = take(p, "buttons", function() return K.statusButton(body) end)
    K.styleStatus(b, label, color or GOLDC, selected or false)
    b:SetSize(w, K.tall(22)) b:ClearAllPoints() b:SetPoint("TOPLEFT", x, -y)
    b:SetScript("OnClick", fn)
    return b
  end
  -- Champ de saisie : la valeur s'enregistre à Entrée ou en quittant le champ (Échap : annulé) ; vert si changé
  local function edit(value, x, y, w, max, changed, commit)
    local e = take(p, "edits", function() return editBox(body) end)
    e:ClearAllPoints() e:SetPoint("TOPLEFT", x + 6, -y) e:SetSize(w - 6, K.tall(22))
    if e.SetMaxLetters then e:SetMaxLetters(max) end
    if not (e.HasFocus and e:HasFocus()) then e:SetText(value) end
    if e.SetTextColor then if changed then e:SetTextColor(GREENC[1], GREENC[2], GREENC[3]) else e:SetTextColor(0.925, 0.906, 0.847) end end
    e:SetScript("OnEditFocusLost", function(self)
      if canceled[self] then canceled[self] = nil self:SetText(value) return end
      local v = self:GetText() or ""
      if v ~= value then commit(v) end
      if waiting[p] then SU.RefreshTab(p) end
    end)
    return e
  end
  local function membersMenu(exclude, fn)
    return function(self)
      local items = {}
      for _, mm in ipairs(raidMembers()) do
        local skip = false
        for _, x in ipairs(exclude or {}) do if first(x) == first(mm) then skip = true end end
        if not skip then items[#items + 1] = menuItem(mm, function() fn(mm) end) end
      end
      if #items > 0 then K.choices(self, items) end
    end
  end
  local y = 4
  for i, r in ipairs(m.rows) do
    -- Ligne : intitulé, persos (numérotés dans une rotation), « + perso » ; puis « Dans l'ordre » et la consigne
    if m.canEdit then edit(r.label, 0, y, 150, 40, r.changed.label, function(v) S.SetLabel(n, i, v) end)
    else text(r.label ~= "" and r.label or "—", 6, y + 4, 150, GOLDC) end
    local widths, names = {}, {}
    for k, who in ipairs(r.names) do
      widths[k] = m.canEdit and (CHIP_W + (r.ordered and 2 * SMALL or 0) + SMALL) or CHIP_RO
      names[k] = who.name
    end
    if m.canEdit and #r.names < 10 then widths[#widths + 1] = 80 end
    local pos = SU.Flow(width, 166, widths)
    for k, who in ipairs(r.names) do
      local x, yy = pos[k].x, y + pos[k].y * 26
      local color = who.absent and ORANGEC or (r.changed.names and GREENC) or GOLDC
      local label = (r.ordered and (k .. " ") or "") .. who.name .. (who.absent and " !" or "")
      btn(label, m.canEdit and CHIP_W or CHIP_RO, x, yy, function() end, color)
      if m.canEdit then
        local cx = x + CHIP_W
        if r.ordered then
          if k > 1 then btn(K.chevron("left", 12, K.C.ink), SMALL, cx, yy, function() S.Move(n, i, who.name, -1) end) end
          if k < #r.names then btn(K.chevron("right", 12, K.C.ink), SMALL, cx + SMALL, yy, function() S.Move(n, i, who.name, 1) end) end
          cx = cx + 2 * SMALL
        end
        btn("x", SMALL, cx, yy, function() S.RemoveName(n, i, who.name) end)
      end
    end
    local lines = 1
    for _, ps in ipairs(pos) do lines = math.max(lines, ps.y + 1) end
    if m.canEdit and #r.names < 10 then
      local ps = pos[#pos]
      btn(L["+ perso"], 80, ps.x, y + ps.y * 26, membersMenu(names, function(mm) S.AddName(n, i, mm) end))
    end
    y = y + lines * 26
    if m.canEdit then
      btn(L["Dans l'ordre"], 120, 6, y, function() S.SetOrdered(n, i, not r.ordered) end, r.changed.ordered and GREENC or GOLDC, r.ordered)
      edit(r.text, 130, y, width - 136, 120, r.changed.text, function(v) S.SetText(n, i, v) end)
      y = y + 30
    elseif r.text ~= "" then
      y = y + tall(text(INK .. r.text .. "|r", 166, y + 2, width - 172), 22)
    end
    y = y + 6
  end
  -- Rappel de strat
  y = y + 4
  text(L["Rappel de strat"], 6, y, width - 12, GOLDC)
  y = y + 20
  for i, st in ipairs(m.strat) do
    if m.canEdit then
      edit(st.text, 0, y, width - 6, 100, st.changed, function(v) S.SetStrat(n, i, v) end)
      y = y + 28
    elseif st.text ~= "" then
      y = y + tall(text(st.text, 6, y, width - 12), 20)
    end
  end
  if m.canEdit then
    y = y + tall(text(INK .. L("Vert : changé, pas encore envoyé · « ! » : joueur pas dans le raid · %s %s : ordre de la rotation", K.chevron("left", 12, K.C.ink), K.chevron("right", 12, K.C.ink)) .. "|r", 6, y + 4, width - 12), 24)
    -- Absents : remplacer par un joueur du raid (dans toutes les fiches)
    for _, a in ipairs(m.absents) do
      local t = text("|cfff0b43c" .. L("%s n'est pas dans le raid : sa place est à donner à quelqu'un.", a) .. "|r", 6, y + 4, width - 170)
      btn(L["Remplacer par…"], 150, width - 156, y, membersMenu({}, function(mm) S.Replace(a, mm) end))
      y = y + tall(t, 30)
    end
    -- Envoi
    btn(L["+ Ajouter une ligne"], 170, 6, y, function() S.AddRow(n) end)
    local oneLine = 6 + 170 + 8 <= width - 332
    if not oneLine then y = y + 30 end
    if m.pending > 0 then
      local t = text(GREEN .. L("%d changement(s)", m.pending) .. "|r", width - 332, y + 4, 94)
      t:SetJustifyH("RIGHT")
      btn(L["Annuler"], 90, width - 232, y, function() S.Discard() ns.UI.Refresh() end)
      btn(L["Envoyer au raid"], 130, width - 136, y, function() S.Send() ns.UI.Refresh() end, GOLDC, true)
    else
      local t = text(INK .. L["Aucun changement en attente."] .. "|r", width - 332, y + 4, 326)
      t:SetJustifyH("RIGHT")
    end
    y = y + 36
  end
  -- Joueurs sans l'addon : annonce et chuchotements
  if #m.noAddon > 0 then
    y = y + tall(text(L("Sans l'addon (%d) : %s", #m.noAddon, table.concat(m.noAddon, ", ")), 6, y + 4, width - 12), 24)
  end
  if m.canEdit then
    if S.InEncounter() then text(INK .. L["Pas d'annonce pendant une rencontre."] .. "|r", 6, y + 4, width - 12)
    else
      btn(L["Annoncer au raid"], 160, 6, y, function() S.Announce(n) end)
      btn(L["Leur chuchoter leur tâche"], 230, 172, y, function() S.Whisper(n) end)
    end
    y = y + 30
  end
  body:SetHeight(y + 10)
end
