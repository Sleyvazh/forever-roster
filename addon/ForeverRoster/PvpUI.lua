-- Suivi JcJ (1.13.0) : la page « JcJ » (maquette maquette-jcj-v3.png). Une frise des 14 rangs et, dessous, le rang choisi ; puis
-- victoires et défaites, et l'honneur à économiser. Le détail est au clic ou au survol. Pvp.lua relève et calcule ; ici, on
-- n'écrit que les choix du joueur (onglet, ligne de chat, objets visés).
local _, ns = ...
local L = ns.L
local PU = {}
ns.PvpUI = PU
local P, K = ns.Pvp, ns.Kit
local C, INK, GOLD, solid = K.C, K.INK, K.GOLD, K.solid
local LOSS = { 0.85, 0.54, 0.5 }
local MUTED = { 0.56, 0.59, 0.68 }
local LIGHT = { 1, 0.945, 0.77 }
local ALL = "*"
local SHOWN_GAMES = 200
-- view : main (frise), games, goals ; key : perso montré (nil : celui qui joue, ALL : tous) ; rank : rang choisi (nil : le suivant)
local V = { view = "main" } -- nolocale
PU.V = V

local function refresh() if ns.UI and ns.UI.RefreshJcj then ns.UI.RefreshJcj() end end
local function go(view) V.view = view refresh() end

--------------------------------------------------------------------------------------------------------------------
-- Pièces
--------------------------------------------------------------------------------------------------------------------
local function text(parent, font, justify)
  local fs = parent:CreateFontString(nil, "OVERLAY", font or "GameFontHighlight")
  fs:SetJustifyH(justify or "LEFT")
  if fs.SetWordWrap then fs:SetWordWrap(false) end
  fs:SetTextColor(C.ink[1], C.ink[2], C.ink[3])
  return fs
end
local function title(parent, size, color, justify)
  local fs = text(parent, nil, justify)
  K.titleFont(fs, size)
  color = color or C.ink
  fs:SetTextColor(color[1], color[2], color[3])
  return fs
end
local function tint(fs, c) fs:SetTextColor(c[1], c[2], c[3]) end
local function rule(parent, c)
  local t = parent:CreateTexture(nil, "BORDER")
  t:SetHeight(1)
  solid(t, c or C.line2)
  return t
end
local function link(parent, onClick)
  local b = K.linkButton(parent)
  b:SetScript("OnClick", onClick)
  return b
end
-- Largeur d'un lien : celle de son texte
local function setLink(b, label)
  b:SetText(label)
  local fs = b.GetFontString and b:GetFontString()
  local w = fs and fs.GetStringWidth and fs:GetStringWidth()
  b:SetWidth(math.max(60, (type(w) == "number" and w or 120) + 8))
end
local function tooltip(owner, lines)
  if not GameTooltip or #lines == 0 then return end
  GameTooltip:SetOwner(owner, "ANCHOR_CURSOR")
  for i, line in ipairs(lines) do
    if i == 1 then GameTooltip:AddLine(line, C.gold[1], C.gold[2], C.gold[3], true) else GameTooltip:AddLine(line, 1, 1, 1, true) end
  end
  GameTooltip:Show()
end
local function hideTip() if GameTooltip then GameTooltip:Hide() end end

-- « 12/12 » en français, « Dec 12 » en anglais (12/12 se lit dans les deux sens)
local MONTHS = { "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec" }
local function day(t)
  if ns.Lang() == "fr" then return date("%d/%m", t) end
  return MONTHS[tonumber(date("%m", t))] .. " " .. tonumber(date("%d", t))
end
local function moment(t) return date("%Y%m%d", t) == date("%Y%m%d", ns.Now()) and date("%H:%M", t) or day(t) end
local function minutes(s) return L("%d min", math.max(1, math.floor((s or 0) / 60 + 0.5))) end
local function wins(n) return n == 1 and L["1 victoire"] or L("%d victoires", n) end
local function losses(n) return n == 1 and L["1 défaite"] or L("%d défaites", n) end
local function mapName(id) return P.Store().maps[id] or "?" end
local function itemName(id)
  local price = P.Prices()[id]
  local name = ns.str((ns.ItemInfo(id))) or (price and price.n)
  if not name then ns.RequestItem(id) end
  return name or "?"
end
local function rewardNames(list)
  local out = {}
  for _, rw in ipairs(list) do out[#out + 1] = rw.n or rw.d or (rw.i and itemName(rw.i)) end
  return table.concat(out, ", ")
end

--------------------------------------------------------------------------------------------------------------------
-- Construction
--------------------------------------------------------------------------------------------------------------------
local function rankTip(self)
  local key = V.key
  local c = P.Char(key)
  local side = c and c.fac or P.Faction()
  local lines = { (P.Title(self.rank, side) or "") .. "  ·  " .. L("rang %d", self.rank) }
  for _, rw in ipairs(P.Rewards(self.rank, side)) do lines[#lines + 1] = rw.d or rw.n end
  local need = P.Steps()[self.rank]
  if need then lines[#lines + 1] = L("%s points de rang", P.Number(need)) end
  tooltip(self, lines)
end

local function buildMain(p)
  local m = CreateFrame("Frame", nil, p)
  m:SetAllPoints(p)
  m.title, m.sub = title(m, 24), text(m)
  tint(m.sub, C.gold)
  -- Frise : trait de fond, trait doré jusqu'à mes points, un repère par rang
  m.back, m.done = m:CreateTexture(nil, "BACKGROUND"), m:CreateTexture(nil, "BORDER")
  m.back:SetHeight(2) solid(m.back, C.line2)
  m.done:SetHeight(3) solid(m.done, C.gold)
  m.ranks = {}
  for r = 1, P.MAX_RANK do
    local b = CreateFrame("Button", nil, m)
    b.rank = r
    b.outer, b.inner = K.diamond(b, 9, MUTED), K.diamond(b, 6, C.panel)
    if b.outer.SetDrawLayer then b.outer:SetDrawLayer("ARTWORK", 1) b.inner:SetDrawLayer("ARTWORK", 2) end
    b.num, b.date = title(b, 14, nil, "CENTER"), text(b, "GameFontHighlightSmall", "CENTER")
    b:SetScript("OnClick", function(self) V.rank = self.rank refresh() end)
    b:SetScript("OnEnter", rankTip)
    b:SetScript("OnLeave", hideTip)
    m.ranks[r] = b
  end
  -- Trait doré sous la frise, avec une pointe vers le rang choisi
  m.left, m.right = rule(m, C.gold), rule(m, C.gold)
  if m.CreateLine then
    m.up, m.down = m:CreateLine(nil, "BORDER"), m:CreateLine(nil, "BORDER")
    for _, l in ipairs({ m.up, m.down }) do l:SetThickness(1.2) l:SetColorTexture(C.gold[1], C.gold[2], C.gold[3], 1) end
  end
  m.head, m.name, m.state = text(m), title(m, 19), text(m)
  tint(m.head, C.gold)
  m.big, m.small = title(m, 19, C.gold, "RIGHT"), text(m, nil, "RIGHT")
  m.rule1 = rule(m)
  m.w, m.wl, m.l, m.ll = title(m, 25), text(m), title(m, 25, LOSS), text(m)
  m.games = link(m, function() go("games") end)
  m.rule2 = rule(m)
  -- Honneur à économiser : toute la ligne se clique
  m.goal = CreateFrame("Button", nil, m)
  m.goal.name, m.goal.sum = text(m.goal), text(m.goal, nil, "RIGHT")
  m.goal.back, m.goal.bar = m.goal:CreateTexture(nil, "BACKGROUND"), m.goal:CreateTexture(nil, "BORDER")
  solid(m.goal.back, C.panel2) solid(m.goal.bar, C.gold)
  m.goal:SetScript("OnClick", function() go("goals") end)
  m.goal:SetScript("OnEnter", function(self) tint(self.name, C.gold) tooltip(self, self.lines or {}) end)
  m.goal:SetScript("OnLeave", function(self) tint(self.name, C.ink) hideTip() end)
  return m
end

local function buildGames(p)
  local g = CreateFrame("Frame", nil, p)
  g:SetAllPoints(p)
  g.title = title(g, 24)
  g.title:SetPoint("TOPLEFT", 6, -2) g.title:SetText(L["Mes parties"])
  g.maps = {}
  for i = 1, 5 do g.maps[i] = { name = text(g, "GameFontHighlightSmall"), score = title(g, 18) } tint(g.maps[i].name, C.gold) end
  g.grid = K.grid(g, -92, 26, {
    { title = "", w = 56, tip = true }, { title = "", w = 72, tip = true }, { title = "", flex = 1, min = 90, tip = true },
    { title = L["points"], w = 70, justify = "RIGHT", tip = true }, { title = L["honneur"], w = 80, justify = "RIGHT", tip = true },
  })
  g.none = text(g)
  g.none:SetPoint("TOPLEFT", 6, -124)
  g.foot = text(g)
  g.foot:SetPoint("BOTTOMLEFT", 6, 4) g.foot:SetPoint("BOTTOMRIGHT", -20, 4)
  return g
end

local function buildList(p, name, hint)
  local f = CreateFrame("Frame", nil, p)
  f:SetAllPoints(p)
  f.title = title(f, 24)
  f.title:SetPoint("TOPLEFT", 6, -2) f.title:SetText(name)
  f.hint = text(f, "GameFontHighlightSmall")
  if f.hint.SetWordWrap then f.hint:SetWordWrap(true) end
  f.hint:SetPoint("TOPLEFT", 6, -36) f.hint:SetPoint("TOPRIGHT", -6, -36) f.hint:SetText(hint)
  f.list = K.list(f, -80)
  return f
end

function PU.BuildTab(p)
  p.jcj = {}
  local o = p.jcj
  o.main, o.games = buildMain(p), buildGames(p)
  o.goals = buildList(p, L["Honneur à économiser"], L["Les objets vus chez le marchand JcJ, avec leur prix. Choisis ceux que tu veux : l'addon additionne ce qu'il te faut. Un objet acheté quitte la liste tout seul."])
  o.all = buildList(p, L["Tous mes persos"], "")
  o.off = CreateFrame("Frame", nil, p)
  o.off:SetAllPoints(p)
  o.off.text = text(o.off)
  if o.off.text.SetWordWrap then o.off.text:SetWordWrap(true) end
  o.off.text:SetPoint("TOPLEFT", 6, -8) o.off.text:SetPoint("TOPRIGHT", -6, -8)
  o.off.text:SetText(L["Le suivi JcJ est coupé. Allumé, il note tes champs de bataille (victoires, défaites, points de rang, honneur) et montre tes 14 rangs avec leurs récompenses. Rien ne part au site tant que tu ne l'as pas activé dans sa Taverne. Les parties jouées avant ne peuvent pas être retrouvées."])
  o.off.go = K.button(o.off, L["Activer"], 140, function() P.SetEnabled(true) if ns.UI then ns.UI.Refresh() end end)
  o.off.go:SetPoint("TOPLEFT", o.off.text, "BOTTOMLEFT", 0, -14)
  -- En haut à droite de chaque vue : choix du perso, ou retour
  o.who = link(p, function(self)
    local items = {}
    for _, key in ipairs(P.Chars()) do
      items[#items + 1] = { label = P.Name(key), color = C.gold, selected = (V.key or ns.charKey()) == key,
        onClick = function() V.key, V.rank = key ~= ns.charKey() and key or nil, nil refresh() end }
    end
    if #items > 1 then
      items[#items + 1] = { label = L["Tous mes persos"], color = C.gold, selected = V.key == ALL, onClick = function() V.key, V.rank = ALL, nil refresh() end }
    end
    K.choices(self, items)
  end)
  o.back = link(p, function() go("main") end)
  for _, b in ipairs({ o.who, o.back }) do b:SetPoint("TOPRIGHT", -8, -2) end
end

--------------------------------------------------------------------------------------------------------------------
-- Affichage
--------------------------------------------------------------------------------------------------------------------
-- Rang choisi : ce qu'il donne à gauche ; à droite, ce qui reste à jouer, ou quand il a été passé
local function fillRank(m, key, side, info, r)
  local rewards = P.Rewards(r, side)
  local name = P.Title(r, side)
  local got = info and r <= info.level
  local label = got and (name and L("Rang %d, %s", r, name) or L("Rang %d", r)) or (name and L("Au rang %d, %s", r, name) or L("Au rang %d", r))
  local state, big, small = "", "", ""
  tint(m.state, C.ink)
  if got then
    local owned, known = true, false
    for _, rw in ipairs(rewards) do
      local v = P.Owned(key, rw)
      if v ~= nil then known, owned = true, owned and v end
    end
    if known then
      state = owned and L["déjà à toi"] or L["à acheter"]
      if not owned then tint(m.state, LOSS) end
    end
    local up = P.Up(key, r)
    if up then big, small = L("Passé le %s", day(up.t)), L("après %s", P.GamesText(up.g))
    else big, small = L["Déjà passé"], L["avant le suivi"] end
  else
    local e = P.Estimate(key, r)
    if e and e.capped then big, small = L["Plafond atteint"], L["plus de points avant la remise à zéro de la semaine"]
    elseif e then
      big = e.rough and L("Environ %s", P.GamesText(e.games)) or L("Encore %s", P.GamesText(e.games))
      small = e.beyond and L["au-delà du plafond de cette semaine"] or (e.wins > 1 and L("ou %d victoires de suite", e.wins) or L["ou 1 victoire"])
    end
  end
  m.head:SetText(label)
  m.name:SetText(#rewards > 0 and rewardNames(rewards) or L["récompense inconnue"])
  m.state:SetText(state) m.big:SetText(big) m.small:SetText(small)
end

local function fillGoal(m, key, w)
  local b, goals = m.goal, P.Goals(key)
  b.lines = {}
  if not goals then
    b.name:SetText(next(P.Prices()) and L["Choisir des objets pour économiser ton honneur"] or L["Ouvre le marchand JcJ : tu pourras choisir les objets à viser"])
    b.sum:SetText("") b.back:Hide() b.bar:Hide()
    return
  end
  local names = {}
  b.lines[1] = L["Honneur à économiser"]
  for _, item in ipairs(goals.items) do
    names[#names + 1] = itemName(item)
    b.lines[#b.lines + 1] = itemName(item) .. " : " .. L("%s honneur", P.Number(P.Prices()[item].h))
  end
  if goals.have < goals.honor then b.lines[#b.lines + 1] = L("Il manque %s honneur", P.Number(goals.honor - goals.have)) end
  for _, mark in ipairs(goals.marks) do b.lines[#b.lines + 1] = itemName(mark.id) .. " : " .. mark.have .. " / " .. mark.need end
  b.name:SetText(table.concat(names, ", "))
  b.sum:SetText(L("%s / %s honneur", P.Number(goals.have), P.Number(goals.honor)))
  b.back:Show() b.bar:Show()
  b.bar:SetWidth(math.max(1, (w - 16) * math.min(1, goals.have / math.max(1, goals.honor))))
end

local function layout(m, w, h, info, sel)
  local k = math.max(1, math.min(1.45, (h - 12) / 306))
  local function y(v) return -math.floor(v * k + 0.5) end
  local function at(o, point, x, v) o:ClearAllPoints() o:SetPoint(point, m, point, x, y(v)) end
  local first, step = 22, (w - 44) / (P.MAX_RANK - 1)
  local function x(r) return first + (r - 1) * step end
  local line, base = y(90), y(130)
  at(m.title, "TOPLEFT", 6, 2) m.title:SetWidth(w - 200)
  -- Deux lignes qui vont ensemble gardent leur écart, même dans une grande fenêtre
  local function under(o, point, x, v, gap) o:ClearAllPoints() o:SetPoint(point, m, point, x, y(v) - gap) end
  under(m.sub, "TOPLEFT", 6, 2, 29)
  m.back:ClearAllPoints() m.back:SetPoint("LEFT", m, "TOPLEFT", first, line) m.back:SetWidth(step * (P.MAX_RANK - 1))
  local level = info and info.level or 0
  local from, to = level > 0 and P.Steps()[level] or 0, P.Steps()[level + 1]
  local part = info and level < P.MAX_RANK and to and to > from and math.max(0, math.min(1, (info.total - from) / (to - from))) or 0
  local long = math.max(0, level > 0 and (level - 1 + part) * step or 0)
  m.done:ClearAllPoints() m.done:SetPoint("LEFT", m, "TOPLEFT", first, line) m.done:SetWidth(math.max(1, long))
  if long > 0 then m.done:Show() else m.done:Hide() end
  for r, b in ipairs(m.ranks) do
    b:ClearAllPoints() b:SetPoint("CENTER", m, "TOPLEFT", x(r), line) b:SetSize(step, 58)
    for _, d in ipairs({ b.outer, b.inner }) do d:ClearAllPoints() d:SetPoint("CENTER", b, "CENTER", 0, 0) end
    local now, passed = r == level, r < level
    b.outer:SetSize(now and 15 or 9, now and 15 or 9) b.inner:SetSize(now and 11 or 6, now and 11 or 6)
    solid(b.outer, now and LIGHT or passed and C.gold or MUTED)
    solid(b.inner, (now or passed) and C.gold or C.panel)
    b.num:ClearAllPoints() b.num:SetPoint("TOP", b, "CENTER", 0, -14)
    b.num:SetText(r) tint(b.num, (r <= level or r == sel) and C.gold or MUTED)
    b.date:ClearAllPoints() b.date:SetPoint("BOTTOM", b, "CENTER", 0, 13)
  end
  -- Pointe de 8 px de haut sous le rang choisi
  local px = x(sel)
  m.left:ClearAllPoints() m.left:SetPoint("TOPLEFT", 6, base) m.left:SetWidth(math.max(1, px - 14))
  m.right:ClearAllPoints() m.right:SetPoint("TOPLEFT", px + 8, base) m.right:SetWidth(math.max(1, w - 6 - (px + 8)))
  if m.up then
    m.up:SetStartPoint("TOPLEFT", m, px - 8, base) m.up:SetEndPoint("TOPLEFT", m, px, base + 8)
    m.down:SetStartPoint("TOPLEFT", m, px, base + 8) m.down:SetEndPoint("TOPLEFT", m, px + 8, base)
  end
  local half = math.floor(w / 2) - 10
  at(m.head, "TOPLEFT", 6, 142) m.head:SetWidth(w - 12)
  at(m.name, "TOPLEFT", 6, 160) m.name:SetWidth(half)
  under(m.state, "TOPLEFT", 6, 160, 25) m.state:SetWidth(half - 60)
  at(m.big, "TOPRIGHT", -6, 160) m.big:SetWidth(half)
  under(m.small, "TOPRIGHT", -6, 160, 25) m.small:SetWidth(half + 60)
  for _, e in ipairs({ { m.rule1, 212 }, { m.rule2, 258 } }) do
    e[1]:ClearAllPoints() e[1]:SetPoint("TOPLEFT", 6, y(e[2])) e[1]:SetPoint("TOPRIGHT", -6, y(e[2]))
  end
  at(m.w, "TOPLEFT", 6, 222)
  m.wl:ClearAllPoints() m.wl:SetPoint("BOTTOMLEFT", m.w, "BOTTOMRIGHT", 8, 3)
  m.l:ClearAllPoints() m.l:SetPoint("BOTTOMLEFT", m.wl, "BOTTOMRIGHT", 26, -3)
  m.ll:ClearAllPoints() m.ll:SetPoint("BOTTOMLEFT", m.l, "BOTTOMRIGHT", 8, 3)
  at(m.games, "TOPRIGHT", -8, 221)
  m.goal:ClearAllPoints() m.goal:SetPoint("TOPLEFT", 0, y(264)) m.goal:SetSize(w, 38)
  local g = m.goal
  g.name:ClearAllPoints() g.name:SetPoint("TOPLEFT", 6, -4) g.name:SetWidth(w - 200)
  g.sum:ClearAllPoints() g.sum:SetPoint("TOPRIGHT", -6, -4) g.sum:SetWidth(190)
  g.back:ClearAllPoints() g.back:SetPoint("TOPLEFT", 6, -26) g.back:SetPoint("TOPRIGHT", -6, -26) g.back:SetHeight(5)
  g.bar:ClearAllPoints() g.bar:SetPoint("TOPLEFT", 6, -26) g.bar:SetHeight(5)
end

local function size(p)
  local w, h = p.GetWidth and p:GetWidth(), p.GetHeight and p:GetHeight()
  return (type(w) == "number" and w > 200) and w or 584, (type(h) == "number" and h > 200) and h or 502
end

local function showMain(o, p)
  local m, key = o.main, V.key
  local w, h = size(p)
  local c, info = P.Char(key), P.Rank(key)
  local side = c and c.fac or P.Faction()
  local level = info and info.level or 0
  local sel = V.rank or math.min(P.MAX_RANK, level + 1)
  layout(m, w, h, info, sel)
  if info then
    m.title:SetText(P.Title(level, side) or L("Rang %d", level))
    m.sub:SetText(level > 0 and L("rang %d", level) or L["pas encore de rang"])
  else
    m.title:SetText(L["Rang inconnu"])
    m.sub:SetText(key and L["connecte-toi avec ce perso"] or L["le jeu ne l'a pas encore donné"])
  end
  for r, b in ipairs(m.ranks) do
    local up = r <= level and P.Up(key, r)
    b.date:SetText(up and day(up.t) or "")
  end
  fillRank(m, key, side, info, sel)
  local t = P.Record(key or ns.charKey())
  m.w:SetText(P.Number(t.w)) m.wl:SetText(t.w == 1 and L["victoire"] or L["victoires"])
  m.l:SetText(P.Number(t.l)) m.ll:SetText(t.l == 1 and L["défaite"] or L["défaites"])
  setLink(m.games, L["Mes parties"])
  fillGoal(m, key, w)
end

local function score(b) return b.w .. " – " .. b.l end
local function gameTip(e)
  local g = e.g
  return function(_, cell)
    local lines = { mapName(g.m) .. (g.dur and g.dur > 0 and (", " .. minutes(g.dur)) or "") }
    if V.key == ALL then lines[#lines + 1] = P.Name(e.key) end
    if g.wait then lines[#lines + 1] = L("%s d'attente", minutes(g.wait)) end
    if g.kb then
      lines[#lines + 1] = L("Coups fatals : %d · morts : %d", g.kb, g.dt or 0)
      lines[#lines + 1] = L("Dégâts : %s · soins : %s", P.Number(g.dmg), P.Number(g.heal))
    end
    if g.with and #g.with > 0 then lines[#lines + 1] = L("Avec %s", table.concat(g.with, ", ")) end
    if g.cap then lines[#lines + 1] = L["Partie jouée au plafond de la semaine"] end
    tooltip(cell, lines)
  end
end
local RESULT = { w = { GOLD, ns.N("Victoire") }, l = { K.hex(LOSS), ns.N("Défaite") }, d = { INK, ns.N("Match nul") }, q = { INK, ns.N("Quittée") } }
local function showGames(o, p)
  local g = o.games
  local w = size(p)
  local key = V.key ~= ALL and (V.key or ns.charKey()) or nil
  local t, list = P.Record(key), P.Games(key)
  local maps = {}
  for id, b in pairs(t.bg) do maps[#maps + 1] = { id = id, b = b } end
  table.sort(maps, function(a, b)
    local na, nb = a.b.w + a.b.l + a.b.d, b.b.w + b.b.l + b.b.d
    if na ~= nb then return na > nb end
    return a.id < b.id
  end)
  local n = math.min(#maps, #g.maps)
  local col = (w - 12) / math.max(4, n)
  for i, cell in ipairs(g.maps) do
    local e = maps[i]
    cell.name:SetText(e and mapName(e.id) or "") cell.score:SetText(e and score(e.b) or "")
    for _, d in ipairs({ { cell.name, -40 }, { cell.score, -56 } }) do
      d[1]:ClearAllPoints() d[1]:SetPoint("TOPLEFT", 6 + (i - 1) * col, d[2]) d[1]:SetWidth(col - 10)
    end
  end
  g.grid.Reset()
  for i = 1, math.min(#list, SHOWN_GAMES) do
    local e = list[i]
    local r = RESULT[e.g.r]
    g.grid.Row({ moment(e.g.t), r[1] .. L[r[2]] .. "|r", mapName(e.g.m), e.g.p and "+" .. P.Number(e.g.p) or "", e.g.h and "+" .. P.Number(e.g.h) or "" },
      { height = 26, tip = gameTip(e) })
  end
  g.grid.Done()
  g.none:SetText(#list == 0 and L["Aucune partie notée cette saison : joue un champ de bataille, il apparaîtra ici."] or "")
  local foot, mates, solo = {}, P.Mates(key)
  for i = 1, math.min(3, #mates) do foot[i] = L("Avec %s : %s", mates[i].name, score(mates[i])) end
  if #mates > 0 and solo.w + solo.l > 0 then foot[#foot + 1] = L("Seul : %s", score(solo)) end
  g.foot:SetText(table.concat(foot, "    "))
end

local function showGoals(o)
  local rows, items = o.goals.list, {}
  for id in pairs(P.Prices()) do items[#items + 1] = { id = id, name = itemName(id) } end
  table.sort(items, function(a, b) if a.name ~= b.name then return a.name < b.name end return a.id < b.id end)
  rows.Reset()
  if #items == 0 then rows.Add(L["Aucun prix connu : ouvre la fenêtre du marchand JcJ de ta capitale."]) end
  for _, it in ipairs(items) do
    local price, on = P.Prices()[it.id], P.IsGoal(it.id)
    local cost, marks = { L("%s honneur", P.Number(price.h)) }, {}
    for mark in pairs(price.m or {}) do marks[#marks + 1] = mark end
    table.sort(marks)
    for _, mark in ipairs(marks) do cost[#cost + 1] = price.m[mark] .. " x " .. itemName(mark) end
    rows.Add(it.name .. "\n" .. INK .. table.concat(cost, ", ") .. "|r",
      { { on and L["Choisi"] or L["Choisir"], 110, function() P.ToggleGoal(it.id) end, { color = C.gold, selected = on } } })
  end
  rows.Done()
end

local function showAll(o)
  local t = P.Record(nil)
  o.all.hint:SetText(wins(t.w) .. ", " .. losses(t.l))
  local rows = o.all.list
  rows.Reset()
  for _, key in ipairs(P.Chars()) do
    local r, b = P.Rank(key), P.Record(key)
    local rank = r and (r.level > 0 and L("rang %d", r.level) or L["pas encore de rang"]) or L["Rang inconnu"]
    rows.Add(GOLD .. P.Name(key) .. "|r  ·  " .. rank .. "  ·  " .. wins(b.w) .. ", " .. losses(b.l),
      { { L["Voir la frise"], 130, function() V.key, V.rank = key ~= ns.charKey() and key or nil, nil refresh() end } })
  end
  rows.Add(L["Toutes les parties de tes persos, ensemble"], { { L["Mes parties"], 130, function() go("games") end } })
  rows.Done()
end

function PU.RefreshTab(p)
  local o = p.jcj
  if not o then return end
  local on = P.Enabled()
  if V.key and V.key ~= ALL and not P.Char(V.key) then V.key = nil end
  local view = not on and "off" or V.view == "main" and V.key == ALL and "all" or V.view
  for _, k in ipairs({ "main", "games", "goals", "all", "off" }) do if k == view then o[k]:Show() else o[k]:Hide() end end
  if on and (view == "main" or view == "all") then
    setLink(o.who, (V.key == ALL and L["Tous mes persos"] or P.Name(V.key or ns.charKey())) .. " " .. K.chevron("down", 12, C.gold))
    o.who:Show()
  else o.who:Hide() end
  if view == "games" or view == "goals" then setLink(o.back, K.chevron("left", 12, C.gold) .. " " .. L["Retour"]) o.back:Show() else o.back:Hide() end
  if view == "main" then showMain(o, p) elseif view == "games" then showGames(o, p) elseif view == "goals" then showGoals(o) elseif view == "all" then showAll(o) end
end

function PU.FillOptions(rows)
  local on, chat = P.Enabled(), P.Store().chat ~= false
  rows.Header(L["JcJ"])
  rows.Add(L["Onglet JcJ"] .. "\n" .. INK .. L["(champs de bataille gagnés et perdus, rangs et récompenses ; coupé : rien n'est noté)"] .. "|r",
    { ns.UI.switch(on, function() P.SetEnabled(not on) ns.UI.Refresh() end) })
  if on then
    rows.Add(L["Envoi au site"] .. "\n" .. INK .. (P.Shared(ns.charKey()) and L["Activé dans la Taverne du site : tes parties partent avec ta synchro, sans le nom des joueurs de ton groupe."]
      or L["Rien n'est envoyé. S'active sur le site : Guilde › Taverne › JcJ (si un officier l'a ouvert)."]) .. "|r")
    rows.Add(L["Ligne dans le chat après chaque champ de bataille"], { ns.UI.switch(chat, function() if chat then P.Store().chat = false else P.Store().chat = nil end ns.UI.Refresh() end) })
  end
end
