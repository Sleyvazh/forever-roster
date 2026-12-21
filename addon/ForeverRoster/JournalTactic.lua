-- Journal de raid (1.12.0), le volet « Tactique » : les consignes de la guilde en tête (rappel de strat et « Ta tâche » de la
-- fiche du raid en cours), les phases en pastilles, puis la tactique par rôle (Tanks, Soigneurs, DPS mêlée, DPS à distance,
-- les sorts du boss) : le bloc de mon rôle ouvert, les autres repliés, un clic sur l'en-tête plie ou déplie. En bas, pour le
-- chef et ses assistants, « Annoncer le résumé au raid ». Les données viennent de Journal.lua (J.Tactic, J.Guild, J.MyRole,
-- J.Summary, J.Announce) ; JournalUI.lua prête ses outils (JU.Kit) et appelle JU.Models.tactic (le modèle, testable) puis
-- JU.Panes.tactic (le dessin). Le dessin ne se refait pas pendant une rencontre, sauf sur un clic du joueur (JU.Kit.refresh).
local _, ns = ...
local L = ns.L
local JT = {}
ns.JournalTactic = JT
local J, JU, K = ns.Journal, ns.JournalUI, ns.Kit
local C = K.C
local KIT = JU.Kit
local GOLDC, INKC, WARNC = KIT.gold, KIT.ink, KIT.warn
local fs, color = KIT.fs, KIT.color

local HEAD_H, GAP = 26, 8
local CHEV_SIZE = 12
local CHEV_OPEN, CHEV_CLOSED = K.chevron("down", CHEV_SIZE, C.gold) .. " ", K.chevron("right", CHEV_SIZE, C.gold) .. " " -- (le volet : ▼ ouvert, ▶ replié)
local GOLDHEX = string.format("|cff%02x%02x%02x", GOLDC[1] * 255 + 0.5, GOLDC[2] * 255 + 0.5, GOLDC[3] * 255 + 0.5)

-- Texte qui ne vient pas de L : tactiques de JournalData.lua (écrites en français et en anglais), retouches et fiches de la
-- guilde (écrites par des joueurs). Rien à traduire ; l'audit des textes du simulateur doit le savoir.
local function data(s)
  if ns.Laudit then ns.Laudit.out[s] = true end
  return s
end

local opened = {} -- plis choisis par le joueur : [boss .. "|" .. bloc] = ouvert (vrai) ou replié (faux) ; rien : mon rôle ouvert
local ui -- ce que le volet a créé, à la première ouverture

--------------------------------------------------------------------------------------------------------------------
-- Modèle
--------------------------------------------------------------------------------------------------------------------
local function isOpen(bossKey, block)
  local st = opened[bossKey .. "|" .. block]
  if st ~= nil then return st end
  return block ~= "spells" and J.MyRole() == block
end
-- Plie ou déplie un bloc (le dessin suit : voir l'en-tête)
function JT.Toggle(bossKey, block) opened[bossKey .. "|" .. block] = not isOpen(bossKey, block) end

local function countText(key, n)
  if key == "spells" then return n == 1 and L["1 sort"] or L("%d sorts", n) end
  return n == 1 and L["1 point"] or L("%d points", n)
end
-- « Les sorts d'Onyxia » devant une voyelle, « Les sorts de Chillhowl » sinon (l'anglais : « Onyxia's spells »)
local function spellsLabel(name)
  local first = ns.RaidDocs.norm(name):sub(1, 1)
  if first ~= "" and ("aeiouy"):find(first, 1, true) then return L("Les sorts d'%s", name) end
  return L("Les sorts de %s", name)
end
local function dateText(t) return date(ns.Lang() == "fr" and "%d/%m" or "%m/%d", t) end

JU.Models.tactic = function(m, raid, boss)
  local t = J.Tactic(raid.key, boss.key)
  local tm = { phases = {}, blocks = {}, empty = t == nil, unsure = t and t.unsure or false, ref = t and t.ref, editedAt = t and t.editedAt,
    guild = J.Guild(raid.key, boss.key), role = J.MyRole() }
  if tm.guild then
    for _, x in ipairs(tm.guild.strat) do data(x) end
    if tm.guild.task then data(tm.guild.task) end
  end
  m.tactic = tm
  if not t then
    tm.emptyText = L["Pas encore de tactique pour ce boss"]
    tm.canAnnounce = false
    return
  end
  for i, p in ipairs(t.phases) do tm.phases[i] = data(#t.phases > 1 and ("P" .. i .. " · " .. p) or p) end
  for _, key in ipairs(J.BLOCKS) do
    local b = t.blocks[key]
    if b and #b.lines > 0 then -- un bloc vidé par la guilde n'affiche rien (pas même la base)
      for _, line in ipairs(b.lines) do data(line) end
      local open = isOpen(boss.key, key)
      tm.blocks[#tm.blocks + 1] = { key = key, label = key == "spells" and spellsLabel(boss.name) or J.RoleLabel(key), lines = b.lines,
        edited = b.edited, open = open, mine = key == tm.role, countText = countText(key, #b.lines) }
    end
  end
  tm.canAnnounce = J.CanAnnounce() and #J.Summary(raid.key, boss.key) > 0
  if t.editedAt then m.subtitle = L("retouchée par ta guilde le %s", dateText(t.editedAt)) end
end

--------------------------------------------------------------------------------------------------------------------
-- Dessin
--------------------------------------------------------------------------------------------------------------------
local function textHeight(f, s, w)
  local h = f.GetStringHeight and f:GetStringHeight()
  if type(h) == "number" and h > 0 then return h end
  return math.max(1, math.ceil(#s * 7 / math.max(60, w))) * 14
end
-- Pose un texte (largeur w) dans f, en (x, y) du parent ; rend sa hauteur
local function put(f, parent, s, x, y, w, c)
  f:ClearAllPoints() f:SetPoint("TOPLEFT", parent, "TOPLEFT", x, -y) f:SetWidth(w)
  f:SetText(s)
  color(f, c or INKC)
  f:Show()
  return textHeight(f, s, w)
end

local function newBlock(parent)
  local w = CreateFrame("Frame", nil, parent)
  w.bg = w:CreateTexture(nil, "BACKGROUND") w.bg:SetAllPoints() K.solid(w.bg, C.panel2, 0.5)
  w.edges = K.edges(w, C.line)
  w.head = CreateFrame("Button", nil, w)
  w.head:SetPoint("TOPLEFT", 0, 0) w.head:SetPoint("TOPRIGHT", 0, 0) w.head:SetHeight(HEAD_H)
  local hl = w.head:CreateTexture(nil, "HIGHLIGHT") hl:SetAllPoints() K.solid(hl, C.panel2, 0.6)
  w.title = fs(w.head) w.title:SetPoint("LEFT", 8, 0)
  w.note = fs(w.head) w.note:SetPoint("RIGHT", -10, 0) w.note:SetJustifyH("RIGHT")
  w.bul, w.txt = {}, {}
  return w
end

local function ensure(v)
  if ui and ui.v == v then return ui end
  ui = { v = v, blocks = {}, chips = {}, usedChips = 0 }
  ui.guild = CreateFrame("Frame", nil, v.body)
  ui.guild.bg = ui.guild:CreateTexture(nil, "BACKGROUND") ui.guild.bg:SetAllPoints() K.solid(ui.guild.bg, C.panel2, 0.5)
  ui.guild.edges = K.edges(ui.guild, C.gold)
  ui.guild.text = fs(ui.guild)
  ui.empty = fs(v.body)
  ui.badge = KIT.pill(v.pane)
  ui.role = KIT.pill(v.body)
  ui.announce = K.button(v.body, "", 250, function()
    local raidKey, bossKey = ui.raid, ui.boss
    if raidKey and bossKey then J.Announce(raidKey, bossKey) end
  end)
  return ui
end

-- Cache ce que le volet a posé (appelé avant chaque dessin)
JU.Clears[#JU.Clears + 1] = function()
  if not ui then return end
  ui.guild:Hide() ui.empty:Hide() ui.badge:Hide() ui.role:Hide() ui.announce:Hide()
  for _, w in ipairs(ui.blocks) do w:Hide() end
  for _, c in ipairs(ui.chips) do c:Hide() end
  ui.usedChips = 0
end

local function chip(v)
  ui.usedChips = ui.usedChips + 1
  local c = ui.chips[ui.usedChips]
  if not c then c = KIT.pill(v.body) ui.chips[ui.usedChips] = c end
  return c
end

-- Une ligne d'un bloc : « Sort : effet » avec le nom du sort en couleur dans le bloc des sorts
local function lineText(key, s)
  if key == "spells" then
    local name, rest = s:match("^(.-) : (.*)$")
    if name then return GOLDHEX .. name .. "|r : " .. rest end
  end
  return s
end

local function drawBlock(v, i, b, bossKey, y)
  local w = ui.blocks[i]
  if not w then w = newBlock(v.body) ui.blocks[i] = w end
  w:ClearAllPoints() w:SetPoint("TOPLEFT", v.body, "TOPLEFT", 0, -y) w:SetPoint("TOPRIGHT", v.body, "TOPRIGHT", 0, -y)
  w.title:SetText((b.open and CHEV_OPEN or CHEV_CLOSED) .. b.label)
  color(w.title, b.open and GOLDC or INKC)
  w.note:SetText(b.open and b.mine and L["ton rôle"] or b.countText)
  color(w.note, b.open and b.mine and GOLDC or INKC)
  w.head:SetScript("OnClick", function() JT.Toggle(bossKey, b.key) KIT.refresh() end)
  for _, f in ipairs(w.bul) do f:Hide() end
  for _, f in ipairs(w.txt) do f:Hide() end
  local h = HEAD_H
  if b.open then
    h = h + 6
    for k, s in ipairs(b.lines) do
      w.bul[k] = w.bul[k] or fs(w)
      w.txt[k] = w.txt[k] or fs(w)
      put(w.bul[k], w, "•", 10, h, 12, GOLDC)
      h = h + put(w.txt[k], w, lineText(b.key, s), 24, h, v.width - 36, INKC) + 6
    end
    h = h + 2
  end
  w:SetHeight(h)
  w:Show()
  return y + h + GAP
end

JU.Panes.tactic = function(v, m)
  local tm = m.tactic
  local u = ensure(v)
  u.raid, u.boss = m.key, m.bossKey
  local y = 6
  if tm.unsure then
    u.badge:ClearAllPoints() u.badge:SetPoint("TOPRIGHT", v.pane, "TOPRIGHT", 0, -4)
    u.badge:Set(L["à confirmer"], WARNC)
  end
  -- Les consignes de la guilde : rien du tout (pas de boîte vide) sans rappel ni tâche pour moi
  local g = tm.guild
  if g then
    local parts = {}
    if #g.strat > 0 then parts[#parts + 1] = GOLDHEX .. L("%s :", L["Ta guilde"]) .. "|r " .. table.concat(g.strat, " · ") end
    if g.task then parts[#parts + 1] = GOLDHEX .. L("%s :", L["Ta tâche"]) .. "|r " .. g.task end
    u.guild:ClearAllPoints() u.guild:SetPoint("TOPLEFT", v.body, "TOPLEFT", 0, -y) u.guild:SetPoint("TOPRIGHT", v.body, "TOPRIGHT", 0, -y)
    local h = put(u.guild.text, u.guild, table.concat(parts, "\n"), 10, 8, v.width - 20, INKC)
    u.guild:SetHeight(h + 16)
    u.guild:Show()
    y = y + h + 16 + GAP
  end
  if tm.empty then
    return y + put(u.empty, v.body, tm.emptyText, 0, y + 2, v.width, INKC) + 12
  end
  -- Phases : une pastille chacune, à la ligne quand la place manque ; la première en couleur
  local x, rowY = 0, y
  for i, p in ipairs(tm.phases) do
    local c = chip(v)
    c:Set(p, i == 1 and GOLDC or INKC)
    local cw = c.GetWidth and c:GetWidth() or 100
    if x > 0 and x + cw > v.width then x, rowY = 0, rowY + 24 end
    c:ClearAllPoints() c:SetPoint("TOPLEFT", v.body, "TOPLEFT", x, -rowY)
    x = x + cw + 6
  end
  if #tm.phases > 0 then y = rowY + 18 + GAP + 2 end
  for i, b in ipairs(tm.blocks) do y = drawBlock(v, i, b, m.bossKey, y) end
  -- Pied : « chef » et l'annonce du résumé, pour le chef et ses assistants
  if tm.canAnnounce then
    y = y + 8
    u.role:ClearAllPoints() u.role:SetPoint("TOPLEFT", v.body, "TOPLEFT", 0, -(y + 4))
    u.role:Set(L["chef"], GOLDC)
    u.announce:SetText(L["Annoncer le résumé au raid"])
    u.announce:ClearAllPoints() u.announce:SetPoint("TOPRIGHT", v.body, "TOPRIGHT", 0, -y)
    u.announce:Show()
    y = y + 32
  end
  return y
end

-- Pour les tests : l'en-tête du bloc n (dernier dessin), le bouton d'annonce
function JT.Header(i) return ui and ui.blocks[i] and ui.blocks[i].head or nil end
function JT.AnnounceButton() return ui and ui.announce or nil end
