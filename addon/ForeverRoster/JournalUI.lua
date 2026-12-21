-- Journal de raid (1.12.0), l'écran : l'onglet « Journal » de la fenêtre. En haut le choix du raid et « N boss tués sur M » ;
-- à gauche « Carte du raid » puis les boss dans l'ordre du run (coche : tué, « prochain ») ; à droite la page du boss, avec
-- ses trois volets Tactique, Plan et Butin. Le volet Butin dit ce qui est tombé ce soir (et à qui) puis ce que le boss peut
-- donner. La Carte du raid est dans JournalMap.lua, les volets Tactique et Plan dans JournalTactic.lua et JournalPlan.lua : chacun est une fonction de JU.Panes
-- (fn(v, m) → hauteur) qu'une tâche suivante remplace sans toucher au reste. Rien n'est créé avant la première ouverture
-- de l'onglet ; aucun redessin pendant une rencontre (reporté à sa fin). Aucune logique de données ici : tout vient de Journal.lua.
local _, ns = ...
local L, N = ns.L, ns.N
local JU = {}
ns.JournalUI = JU
local J, K = ns.Journal, ns.Kit
local C, INK = K.C, K.INK
local LABEL = N("Journal")
local GOLDC, INKC = { C.gold[1], C.gold[2], C.gold[3] }, { C.ink[1], C.ink[2], C.ink[3] }
local GREENC, WARNC, BLUEC, DEADC = { 0.31, 0.83, 0.37 }, { 0.94, 0.71, 0.24 }, { 0.44, 0.72, 1 }, { 0.62, 0.71, 0.64 }
local ARROW = " " .. K.chevron("down", 16, C.ink) -- (chevron de l'addon, à l'encre comme le texte du choix ; boîte de 16 px comme avant : JournalNarrow.lua compte dessus)
local LIST_W, ROW_H = 166, 27 -- colonne des boss (largeur de la maquette), hauteur d'une ligne
JU.LIST_W = LIST_W + 10 -- place prise à gauche du volet (colonne et marge) : pour les tests de largeur
-- Deux mises en page, choisies par la largeur seule : la fenêtre (de 640 à 1200) plus étroite que NARROW_WINDOW_W passe en « étroit » (JU.Narrow) :
-- la liste des boss devient un menu déroulant au-dessus de la page (JournalNarrow.lua), qui prend toute la largeur. La page du Journal
-- est la fenêtre moins PAGE_INSET (UI.lua : barre latérale de 150, marges de 14 et de 12) ; un test le vérifie.
local NARROW_WINDOW_W, PAGE_INSET = 720, 176
JU.NARROW_PAGE_W = NARROW_WINDOW_W - PAGE_INSET
local ROW_NARROW = 21 -- lignes du volet Butin en mise en page étroite (23 et 26 sinon)
local TONIGHT_S = 12 * 3600 -- comme Journal.lua (TONIGHT) : un kill de moins de 12 h compte pour « ce soir »
local SUBTABS = { { "tactic", N("Tactique") }, { "plan", N("Plan") }, { "loot", N("Butin") } }

local sel = { raid = nil, boss = nil, tab = "tactic" } -- boss nil : la carte du raid ; tab : dernier volet d'un boss
local view -- le dessin, créé à la première ouverture
-- Mise en page étroite ? La largeur réelle de la page du Journal (p, ou celle du dessin) ; inconnue ou pas encore calculée : normale
function JU.Narrow(p)
  if JU.Top and JU.Top.Unavailable and JU.Top.Unavailable() then return false end -- construction ratée : la liste des boss, comme avant
  p = p or (view and view.page)
  local w = p and p.GetWidth and p:GetWidth()
  return type(w) == "number" and w > 60 and w < JU.NARROW_PAGE_W
end
local inEnc, dirty, enc, draws = false, false, nil, 0 -- rencontre en cours, redessin reporté, boss de la rencontre, nombre de dessins
local selectedFor -- raid où la sélection automatique a déjà eu lieu (une fois par entrée)
local openedFor = {} -- raids où l'ouverture automatique a déjà eu lieu : une fois par raid et par session de jeu (gardé en sortant)
local force, stale = false, true -- action du joueur (dessin permis en rencontre) ; page cachée depuis le dernier dessin
local drawing = false -- dessin en cours (le crochet OnSizeChanged du défilant ne relance rien pendant un dessin)
-- Boss choisi à la main (clic dans la liste, sur la carte, autre raid) depuis la dernière sélection automatique : un kill ou la
-- cible ne changent alors plus la page, jusqu'au prochain début de rencontre ou kill
local manual = false
-- Le chef retouche le plan montré (mode « Déplacer un joueur » ou changements pas envoyés) : la page ne change pas sous lui, comme
-- après un choix à la main. Seulement pour qui peut encore modifier (un assistant rétrogradé garde sa copie de travail sans pouvoir
-- l'envoyer ni l'annuler : sa page suit de nouveau la soirée)
local function editing()
  local JP, P = ns.JournalPlan, ns.Plans
  if not (P and P.CanEdit and P.CanEdit()) then return false end
  if JP and JP.Moving and sel.tab == "plan" and JP.Moving(sel.boss) then return true end
  if not (P and P.For and P.Pending and sel.boss) then return false end
  local n = P.For(sel.boss)
  return n ~= nil and P.Pending(n) > 0
end
-- Rencontre en cours : notre drapeau, ou celui des plans (Plans.lua reçoit ENCOUNTER_START avant nous et prévient le volet Plan)
local function encounter() return inEnc or (ns.Plans ~= nil and ns.Plans.InEncounter ~= nil and ns.Plans.InEncounter() == true) end
local drawn = { sections = {}, pills = {}, chances = {} } -- ce que le dernier dessin a posé (pour les tests)

--------------------------------------------------------------------------------------------------------------------
-- Choix du raid et du boss
--------------------------------------------------------------------------------------------------------------------
local function firstBoss(raidKey)
  local raid = J.Raid(raidKey)
  return raid and raid.bosses and raid.bosses[1] and raid.bosses[1].key or nil
end
local function validRaid(key) return key and J.Raid(key) and key or nil end

-- Le boss ciblé, s'il est de ce raid
local function targetBoss(raidKey)
  if not (UnitExists and UnitName and UnitExists("target")) then return nil end
  local ok, name = pcall(UnitName, "target")
  if not ok or ns.secret(name) or type(name) ~= "string" then return nil end
  return J.Match(raidKey, nil, name)
end

-- Raid d'ici (sinon le dernier consulté, sinon le premier) et son boss : la rencontre en cours, le boss ciblé, sinon le
-- prochain à tuer. Rend la clé du raid et celle du boss.
function JU.Select()
  local here = J.Here()
  local raidKey = validRaid(here) or validRaid(ForeverRosterDB.journalLast) or (J.Raids()[1] and J.Raids()[1].key)
  if not raidKey then return nil end
  local boss
  if here == raidKey then boss = enc or targetBoss(raidKey) end
  boss = boss or J.Next(raidKey) or firstBoss(raidKey)
  sel.raid, sel.boss = raidKey, boss
  manual = false
  ForeverRosterDB.journalLast = raidKey
  return raidKey, boss
end

-- Ouvre le Journal sur un raid, un boss et un volet (tab : "tactic", "plan", "loot" ou "map" ; « map » : la carte du raid)
function JU.Open(raidKey, bossKey, tab)
  local was, wasBoss = sel.raid, sel.boss
  if not validRaid(raidKey) then JU.Select() else
    sel.raid = raidKey
    ForeverRosterDB.journalLast = raidKey
    if tab == "map" then sel.boss = nil
    else
      sel.boss = (bossKey and J.Boss(raidKey, bossKey)) and bossKey or J.Next(raidKey) or firstBoss(raidKey)
      if tab == "tactic" or tab == "plan" or tab == "loot" then sel.tab = tab end
    end
    if sel.raid ~= was or sel.boss ~= wasBoss then manual = true end -- un autre boss demandé (carte, lien) : choix à la main
  end
  force = true
  ns.UI.Show("journal")
  force = false
end
local function refreshByHand()
  force = true
  ns.UI.Refresh()
  force = false
end

local function pickRaid(raidKey)
  if raidKey == sel.raid then return end
  sel.raid, sel.boss = raidKey, J.Next(raidKey) or firstBoss(raidKey)
  manual = true
  ForeverRosterDB.journalLast = raidKey
  refreshByHand()
end
local function pickBoss(bossKey)
  if bossKey ~= sel.boss then manual = true end
  sel.boss = bossKey
  refreshByHand()
end
local function pickTab(tab)
  sel.tab = tab
  refreshByHand()
end

--------------------------------------------------------------------------------------------------------------------
-- Modèle (données seules, testables) : ce que l'écran affiche
--------------------------------------------------------------------------------------------------------------------
local function tries(n) return n == 1 and L("%d essai", n) or L("%d essais", n) end
local function progressText(killed, total, tonight)
  local s
  if total == 1 then s = killed == 0 and L["0 boss tué sur 1"] or L["1 boss tué sur 1"]
  elseif killed <= 1 then s = L("%d boss tué sur %d", killed, total)
  else s = L("%d boss tués sur %d", killed, total) end
  return tonight and (s .. " " .. L["ce soir"]) or s
end
-- Un kill repris du verrou du jeu n'a pas d'heure (lu directement : Journal.lua ne l'expose pas)
local function syncedKill(raidKey, bossKey)
  local r = ns.charDB().journalRun
  r = r and r[raidKey]
  return r and r.synced and r.synced[bossKey] or false
end

-- État d'un boss pour le bouton de la ligne du haut (mise en page étroite) : « vaincu ce soir », « vaincu » (plus de 12 h, ou repris du verrou
-- du jeu : sans heure), « prochain » ; rien sinon. Rend le texte (sans le tiret) et sa couleur, celles de la liste (coche grise, « prochain » bleu).
local function bossState(raidKey, bossKey, isNext)
  local at = J.Killed(raidKey, bossKey)
  if at then
    local tonight = ns.Now() - at < TONIGHT_S and not syncedKill(raidKey, bossKey)
    return tonight and L["vaincu ce soir"] or L["vaincu"], DEADC
  end
  if isNext then return L["prochain"], BLUEC end
  return nil
end

-- Détail d'un objet noté, dans la langue de l'interface (« 3 voix », « jet 54 » ; le reste tel quel)
local function detailText(detail) return ns.Raid and ns.Raid.DetailText and ns.Raid.DetailText(detail) or ns.text(detail) end
local function isMsOs(detail)
  local d = ns.text(detail)
  return d:match("^[MO]S$") ~= nil or d:match("^[MO]S[^%w]") ~= nil
end
local function responseLabel(key)
  local r = ns.Raid and ns.Raid.RESPONSES and ns.Raid.RESPONSES[key]
  return r and L[r] or key
end
-- Même texte que la ligne de butin du bilan sur le site (RaidLog.tsx) : méthode · réponse · détail
local function methodText(e)
  local method = ns.text(e.method)
  if method == "" then return nil end
  local detail = ns.text(e.detail)
  local label = method == "council" and L["conseil"] or method == "sr" and L["soft reserve"] or method == "ml" and L["maître du butin"]
    or (isMsOs(detail) and L["jet"] or L["jet libre"])
  local resp = ns.text(e.response)
  return label .. (resp ~= "" and (" · " .. responseLabel(resp)) or "") .. (detail ~= "" and (" · " .. detailText(detail)) or "")
end
local function wantText(e)
  if ns.text(e.method) == "roll" and isMsOs(e.detail) then return L("jet %s", ns.text(e.detail)) end
  return methodText(e)
end
-- Pastille d'un objet tombé : méthode, ou « à remettre à X », « en attente »
local function dropTag(e)
  if e.state == "hand" then
    local base = e.want and e.want ~= "" and L("à remettre à %s", e.want) or L["à remettre"]
    local w = wantText(e)
    return base .. (w and (" · " .. w) or ""), true
  elseif e.state == "wait" then
    return L["en attente"], true
  end
  return methodText(e), false
end

-- Volets qui complètent le modèle : JU.Models[volet](m, raid, boss) ajoute ce que le volet affiche (JournalTactic.lua)
JU.Models = {}

function JU.Model()
  local raid = validRaid(sel.raid) and J.Raid(sel.raid)
  if not raid then return nil end
  local killed, total, tonight = J.Progress(raid.key)
  local m = { raid = raid, key = raid.key, raidLabel = raid.name, bossKey = sel.boss, tab = sel.boss and sel.tab or "map",
    progress = progressText(killed, total, tonight), short = killed .. " / " .. total, bosses = {}, next = J.Next(raid.key) }
  for i, b in ipairs(raid.bosses or {}) do
    m.bosses[i] = { key = b.key, name = b.name, n = i, killed = J.Killed(raid.key, b.key) and true or false, next = b.key == m.next }
  end
  local boss = sel.boss and J.Boss(raid.key, sel.boss)
  if not boss then
    m.bossKey, m.tab = nil, "map"
    m.title, m.subtitle = raid.name, (#m.bosses == 1 and L["1 boss"] or L("%d boss", #m.bosses))
    if JU.Models.map then JU.Models.map(m, raid) end
    return m
  end
  m.boss = boss
  for _, b in ipairs(m.bosses) do
    if b.key == boss.key then m.number, m.state, m.stateColor = b.n, bossState(raid.key, boss.key, b.next) end
  end
  m.title = boss.name
  local at, n = J.Killed(raid.key, boss.key), J.Tries(raid.key, boss.key)
  if at then
    m.subtitle = (syncedKill(raid.key, boss.key) and L["tué, heure inconnue"] or L("tué à %s", date("%H:%M", at))) .. (n > 0 and (" · " .. tries(n)) or "")
  else
    m.subtitle = n > 0 and tries(n) or L["pas encore tué"]
  end
  if m.tab == "loot" then
    local drops = J.Dropped(raid.key, boss.key)
    if drops then
      m.dropped = {}
      for i, e in ipairs(drops) do
        local tag, warn = dropTag(e)
        m.dropped[i] = { id = e.id, who = e.who, tag = tag, warn = warn, hand = e.state == "hand" and e.want or nil }
      end
    end
    m.possible, m.showChances = J.Possible(raid.key, boss.key) or {}, false
    for _, e in ipairs(m.possible) do
      if e.kills then m.showChances, m.kills = true, e.kills end
    end
  end
  if JU.Models[m.tab] then JU.Models[m.tab](m, raid, boss) end
  return m
end

--------------------------------------------------------------------------------------------------------------------
-- Dessin
--------------------------------------------------------------------------------------------------------------------
-- Majuscules, accents français compris (string.upper ne touche pas aux lettres accentuées en UTF-8)
local ACCENTS = { -- nolocale
  ["é"] = "É", ["è"] = "È", ["ê"] = "Ê", ["ë"] = "Ë", ["à"] = "À", ["â"] = "Â", ["î"] = "Î", ["ï"] = "Ï", -- nolocale
  ["ô"] = "Ô", ["û"] = "Û", ["ù"] = "Ù", ["ç"] = "Ç", ["œ"] = "Œ" } -- nolocale
local function upper(s)
  local out = s:gsub("[\195-\197][\128-\191]", function(c) return ACCENTS[c] or c end):upper()
  if ns.Laudit then ns.Laudit.out[out] = true end -- texte rendu par L, seulement mis en capitales
  return out
end
local function fs(parent, font)
  local f = parent:CreateFontString(nil, "OVERLAY", font or "GameFontHighlight")
  f:SetJustifyH("LEFT")
  return f
end
local function color(f, c) f:SetTextColor(c[1], c[2], c[3]) end
local function width(f, fallback)
  local w = f and f.GetWidth and f:GetWidth()
  return (type(w) == "number" and w > 60) and w or fallback
end

-- Pastille (méthode, BiS, déjà porté) : contour et texte de la même couleur
local function newPill(parent)
  local p = CreateFrame("Frame", nil, parent)
  p:SetHeight(18)
  p.edges = K.edges(p, C.line2)
  p.dashes = {}
  p.text = fs(p, "GameFontHighlightSmall")
  p.text:SetPoint("CENTER", 0, 0)
  -- Contour en pointillés (à remettre) : petits traits posés sur les quatre côtés, à la place du contour plein
  local function dash(self, k)
    local t = self.dashes[k]
    if not t then t = self:CreateTexture(nil, "BORDER") self.dashes[k] = t end
    return t
  end
  function p:Set(text, c, dashed)
    self.text:SetText(text)
    color(self.text, c)
    K.recolor(self.edges, c)
    local w = self.text.GetStringWidth and self.text:GetStringWidth()
    w = math.max(28, (type(w) == "number" and w or 70) + 16)
    self:SetWidth(w)
    self.dashed = dashed and true or false
    for _, e in ipairs(self.edges) do if dashed then e:Hide() else e:Show() end end
    local k = 0
    local function place(x, y, dw, dh)
      k = k + 1
      local t = dash(self, k)
      t:ClearAllPoints() t:SetPoint("TOPLEFT", self, "TOPLEFT", x, -y) t:SetSize(dw, dh)
      K.solid(t, c) t:Show()
    end
    if dashed then
      for x = 0, w - 4, 7 do place(x, 0, 4, 1) place(x, 17, 4, 1) end
      for y = 0, 14, 6 do place(0, y, 1, 3) place(w - 1, y, 1, 3) end
    end
    for i = k + 1, #self.dashes do self.dashes[i]:Hide() end
    self:Show()
    drawn.pills[#drawn.pills + 1] = { text = text, dashed = self.dashed, pill = self }
  end
  return p
end

-- Ligne de la page : un objet (lien, infobulle au survol) et, selon le volet, receveur et pastille ou pastilles et chances
local function newRow(body)
  local r = CreateFrame("Frame", nil, body)
  K.itemTips(r)
  r.rule = r:CreateTexture(nil, "BACKGROUND")
  r.rule:SetPoint("BOTTOMLEFT") r.rule:SetPoint("BOTTOMRIGHT") r.rule:SetHeight(1)
  K.solid(r.rule, C.line, 0.7)
  r.item = fs(r)
  r.who = fs(r)
  r.who:SetJustifyH("RIGHT")
  r.num = fs(r)
  r.num:SetJustifyH("RIGHT")
  r.barBg = r:CreateTexture(nil, "ARTWORK") r.barBg:SetSize(54, 5) K.solid(r.barBg, C.panel2)
  r.fill = r:CreateTexture(nil, "OVERLAY") r.fill:SetHeight(5) K.solid(r.fill, C.gold)
  r.tag = newPill(r)
  r.flags = { newPill(r), newPill(r) }
  return r
end
local function taken(pool, make)
  pool.used = (pool.used or 0) + 1
  local x = pool[pool.used]
  if not x then x = make() pool[pool.used] = x end
  x:Show()
  return x
end
local function releasePool(pool) for i = 1, #pool do pool[i]:Hide() end pool.used = 0 end
local function resetRow(r)
  r.who:Hide() r.num:Hide() r.barBg:Hide() r.fill:Hide() r.tag:Hide()
  for _, f in ipairs(r.flags) do f:Hide() f:ClearAllPoints() end
  r.item:ClearAllPoints() r.who:ClearAllPoints() r.num:ClearAllPoints() r.barBg:ClearAllPoints() r.fill:ClearAllPoints() r.tag:ClearAllPoints()
  r.item:SetPoint("LEFT", 0, 0)
end

-- Couleur de classe d'un joueur du raid (rien de connu, ou classe illisible : texte clair)
local function classOf(name)
  local short = ns.Group.First(name)
  for i = 1, (GetNumGroupMembers and GetNumGroupMembers() or 0) do
    local n, _, _, _, _, file = GetRaidRosterInfo(i)
    if n and not ns.secret(n) and ns.Group.First(n) == short then
      if ns.secret(file) or type(file) ~= "string" then return nil end
      return file
    end
  end
  if UnitClass then
    local ok, _, file = pcall(UnitClass, name)
    if ok and not ns.secret(file) and type(file) == "string" then return file end
  end
end

local function build(p)
  local v = { page = p, pool = { rows = {}, texts = {}, lines = {} }, rows = {}, segs = {} }
  view = v
  -- En haut : le raid (menu) et la progression
  p:SetScript("OnHide", function() stale = true if JU.Top then JU.Top.Close() end end)
  v.pick = K.button(p, "", 200, function(self)
    local items = {}
    for _, raid in ipairs(J.Raids()) do
      items[#items + 1] = { label = raid.name, color = GOLDC, selected = raid.key == sel.raid, onClick = function() pickRaid(raid.key) end }
    end
    K.choices(self, items)
  end)
  v.progress = fs(p)
  -- Colonne des boss
  local col = CreateFrame("Frame", nil, p)
  col:SetPoint("TOPLEFT", 0, -40) col:SetPoint("BOTTOMLEFT", 0, 0) col:SetWidth(LIST_W)
  col.bg = col:CreateTexture(nil, "BACKGROUND") col.bg:SetAllPoints() K.solid(col.bg, C.bg, 0.6)
  K.edges(col, C.line)
  v.col = col
  -- Page du boss : titre, sous-titre, volets, contenu défilant
  local pane = CreateFrame("Frame", nil, p)
  v.pane = pane
  v.title = fs(pane, "GameFontNormalLarge")
  K.titleFont(v.title, 18)
  v.title:SetPoint("TOPLEFT", 0, 0)
  v.sub = fs(pane)
  v.sub:SetPoint("LEFT", v.title, "RIGHT", 12, -2) v.sub:SetPoint("RIGHT", pane, "RIGHT", 0, 0)
  if v.sub.SetWordWrap then v.sub:SetWordWrap(false) end
  for i, t in ipairs(SUBTABS) do
    local b = CreateFrame("Button", nil, pane)
    b:SetSize(86, 26)
    b.text = fs(b) b.text:SetPoint("CENTER", 0, 0)
    b.under = b:CreateTexture(nil, "OVERLAY") b.under:SetPoint("BOTTOMLEFT") b.under:SetPoint("BOTTOMRIGHT") b.under:SetHeight(2)
    K.solid(b.under, C.gold)
    local hl = b:CreateTexture(nil, "HIGHLIGHT") hl:SetAllPoints() K.solid(hl, C.panel2, 0.6)
    b:SetScript("OnClick", function() pickTab(t[1]) end)
    v.segs[i] = b
  end
  v.segRule = pane:CreateTexture(nil, "BORDER")
  v.segRule:SetHeight(1)
  K.solid(v.segRule, C.line)
  local sf, bar = K.scrollFrame(pane)
  v.sf, v.bar = sf, bar
  -- Pied d'un volet : collé au bas de la page, hors du défilant. Le volet en déclare la hauteur (v.footH, 0 : pas de pied) ;
  -- après le dessin, v.reserve(h) le montre à la hauteur h et raccourcit le défilant d'autant (0 : le cache). Rien ne bouge si
  -- la hauteur est la même : le défilant ne change de taille que quand le pied change, et son OnSizeChanged (qui redessine) ne
  -- relance pas un dessin à chaque image. Seul le volet Plan s'en sert (JournalPlan.lua).
  v.foot = CreateFrame("Frame", nil, pane)
  v.foot:SetPoint("BOTTOMLEFT", 0, 0) v.foot:SetPoint("BOTTOMRIGHT", 0, 0) v.foot:SetHeight(1)
  v.foot.rule = v.foot:CreateTexture(nil, "BORDER")
  v.foot.rule:SetPoint("TOPLEFT") v.foot.rule:SetPoint("TOPRIGHT") v.foot.rule:SetHeight(1) K.solid(v.foot.rule, C.line)
  v.foot:Hide()
  v.reserved, v.footH, v.sfTop = 0, 0, 64
  function v.placeScroll()
    sf:ClearAllPoints()
    sf:SetPoint("TOPLEFT", 0, -v.sfTop) sf:SetPoint("BOTTOMRIGHT", -bar, v.reserved)
  end
  function v.reserve(h)
    if h == v.reserved then return end
    v.reserved = h
    v.placeScroll()
    if h > 0 then v.foot:SetHeight(h) v.foot:Show() else v.foot:Hide() end
  end
  v.body = CreateFrame("Frame", nil, sf)
  v.body:SetSize(400, 10)
  sf:SetScrollChild(v.body)
  -- Taille du défilant changée (fenêtre agrandie, pied montré ou caché) : redessin, jamais depuis un dessin en cours
  if sf.HookScript then
    sf:HookScript("OnSizeChanged", function()
      if drawing or not p:IsVisible() then return end
      if encounter() then dirty = true return end -- la mise en page rattrape à la fin du combat (ENCOUNTER_END)
      JU.Refresh(p)
    end)
  end

  -- Outils des volets : texte posé, titre de section, ligne
  function v.text(s, x, y, w, c)
    local t = taken(v.pool.texts, function() return fs(v.body) end)
    t:ClearAllPoints() t:SetPoint("TOPLEFT", x, -y) t:SetWidth(w)
    t:SetText(s)
    color(t, c or INKC)
    local h = t.GetStringHeight and t:GetStringHeight()
    return type(h) == "number" and h or 14
  end
  function v.section(title, note, y)
    local t = taken(v.pool.texts, function() return fs(v.body) end)
    t:ClearAllPoints() t:SetPoint("TOPLEFT", 0, -(y + 8)) t:SetWidth(v.width)
    title = upper(title)
    drawn.sections[#drawn.sections + 1] = title
    t:SetText(title)
    color(t, GOLDC)
    if note then
      local n = taken(v.pool.texts, function() return fs(v.body) end)
      n:ClearAllPoints() n:SetPoint("TOPRIGHT", v.body, "TOPRIGHT", 0, -(y + 8)) n:SetWidth(v.width * 0.6) n:SetJustifyH("RIGHT")
      n:SetText(note)
      color(n, INKC)
    end
    local l = taken(v.pool.lines, function()
      local x = v.body:CreateTexture(nil, "BORDER")
      K.solid(x, C.frame)
      return x
    end)
    l:ClearAllPoints() l:SetPoint("TOPLEFT", 0, -(y + 26)) l:SetPoint("TOPRIGHT", v.body, "TOPRIGHT", 0, -(y + 26)) l:SetHeight(1)
    return y + 30
  end
  function v.row(y, h)
    local r = taken(v.pool.rows, function() return newRow(v.body) end)
    resetRow(r)
    r:ClearAllPoints() r:SetPoint("TOPLEFT", 0, -y) r:SetPoint("TOPRIGHT", v.body, "TOPRIGHT", 0, -y) r:SetHeight(h)
    return r
  end
  return v
end

-- Mise en page de la ligne du haut, de la colonne et de la page : large (la liste à gauche) ou étroite (menu déroulant, page pleine
-- largeur) ; headless : pas de titre au-dessus des onglets (volet Butin en mise en page étroite). Ne repose rien si rien n'a changé.
local PICK_W, PICK_NARROW_W, PROGRESS_NARROW_W = 200, 124, 56
JU.PICK_NARROW_W, JU.PROGRESS_NARROW_W, JU.ARROW = PICK_NARROW_W, PROGRESS_NARROW_W, ARROW -- (JournalNarrow.lua pose son bouton entre les deux)
local function layout(v, narrow, headless)
  local key = (narrow and "n" or "w") .. (headless and "h" or "t")
  if v.layoutKey == key then return end
  v.layoutKey = key
  local p, pane = v.page, v.pane
  v.pick:ClearAllPoints() v.pick:SetPoint("TOPLEFT", 0, -4)
  v.pick:SetWidth(narrow and PICK_NARROW_W or PICK_W)
  v.progress:ClearAllPoints()
  pane:ClearAllPoints()
  if narrow then
    v.progress:SetPoint("RIGHT", p, "TOPRIGHT", 0, -18)
    v.progress:SetWidth(PROGRESS_NARROW_W) v.progress:SetJustifyH("RIGHT")
    v.col:Hide()
    pane:SetPoint("TOPLEFT", 0, -40) pane:SetPoint("BOTTOMRIGHT", 0, 0)
  else
    v.progress:SetPoint("LEFT", v.pick, "RIGHT", 12, 0)
    v.progress:SetWidth(0) v.progress:SetJustifyH("LEFT")
    v.col:Show()
    pane:SetPoint("TOPLEFT", LIST_W + 10, -40) pane:SetPoint("BOTTOMRIGHT", 0, 0)
  end
  local top = headless and 0 or 30
  if headless then v.title:Hide() v.sub:Hide() else v.title:Show() v.sub:Show() end
  for i, b in ipairs(v.segs) do b:ClearAllPoints() b:SetPoint("TOPLEFT", (i - 1) * 86, -top) end
  v.segRule:ClearAllPoints() v.segRule:SetPoint("TOPLEFT", 0, -(top + 27)) v.segRule:SetPoint("TOPRIGHT", 0, -(top + 27))
  v.sfTop = top + 34
  v.placeScroll()
end

-- Une ligne de boss (la colonne, et le menu déroulant de JournalNarrow.lua) : même cadre, mêmes marques
local function newBossRow(parent)
  local b = CreateFrame("Button", nil, parent)
  b:SetHeight(ROW_H)
  b.bg = b:CreateTexture(nil, "BACKGROUND") b.bg:SetAllPoints() K.solid(b.bg, C.panel2)
  b.bar = b:CreateTexture(nil, "BORDER") b.bar:SetPoint("TOPLEFT") b.bar:SetPoint("BOTTOMLEFT") b.bar:SetWidth(3) K.solid(b.bar, C.gold)
  b.mark = K.diamond(b, 7, C.gold) b.mark:SetPoint("LEFT", 10, 0)
  b.num = fs(b) b.num:SetPoint("LEFT", 6, 0) b.num:SetWidth(16) b.num:SetJustifyH("RIGHT")
  b.name = fs(b)
  b.tail = fs(b, "GameFontHighlightSmall") b.tail:SetPoint("RIGHT", -6, 0)
  b.check = b:CreateTexture(nil, "ARTWORK") b.check:SetSize(14, 14) b.check:SetPoint("RIGHT", -6, 0)
  b.check:SetTexture("Interface\\RAIDFRAME\\ReadyCheck-Ready")
  b.rule = b:CreateTexture(nil, "BORDER") b.rule:SetPoint("BOTTOMLEFT") b.rule:SetPoint("BOTTOMRIGHT") b.rule:SetHeight(1) K.solid(b.rule, C.line)
  local hl = b:CreateTexture(nil, "HIGHLIGHT") hl:SetAllPoints() K.solid(hl, C.panel2, 0.6)
  return b
end
local function bossRow(v, i)
  local b = v.rows[i]
  if b then return b end
  b = newBossRow(v.col)
  v.rows[i] = b
  return b
end
-- Ligne « Carte du raid » (selected : la carte est la page) et ligne d'un boss (bs : une entrée de m.bosses) : le texte, la coche, « prochain »
local function fillMapRow(b, selected)
  b.num:SetText("") b.tail:SetText("") b.check:Hide() b.mark:Show() b.rule:Show()
  b.name:ClearAllPoints() b.name:SetPoint("LEFT", 24, 0) b.name:SetPoint("RIGHT", -6, 0)
  b.name:SetText(L["Carte du raid"]) color(b.name, GOLDC)
  if selected then b.bg:Show() b.bar:Show() else b.bg:Hide() b.bar:Hide() end
end
local function fillBossRow(b, bs, selected)
  b.mark:Hide() b.rule:Hide()
  b.num:SetText(tostring(bs.n)) color(b.num, GOLDC)
  b.name:ClearAllPoints() b.name:SetPoint("LEFT", 30, 0)
  b.name:SetPoint("RIGHT", bs.next and b.tail or b, bs.next and "LEFT" or "RIGHT", bs.next and -4 or -24, 0)
  b.name:SetText(bs.name) color(b.name, bs.killed and DEADC or INKC)
  if bs.killed then b.check:Show() else b.check:Hide() end
  if bs.next then b.tail:SetText(L["prochain"]) color(b.tail, BLUEC) else b.tail:SetText("") end
  if selected then b.bg:Show() b.bar:Show() else b.bg:Hide() b.bar:Hide() end
end
JU.NewBossRow, JU.FillMapRow, JU.FillBossRow, JU.ROW_H = newBossRow, fillMapRow, fillBossRow, ROW_H

local function drawList(v, m)
  local y = 1
  local function place(b)
    b:ClearAllPoints() b:SetPoint("TOPLEFT", 1, -y) b:SetPoint("TOPRIGHT", -1, -y)
    b:Show()
    y = y + ROW_H
  end
  -- Carte du raid
  local mapRow = bossRow(v, 1)
  fillMapRow(mapRow, m.bossKey == nil)
  mapRow:SetScript("OnClick", function() pickBoss(nil) end)
  place(mapRow)
  for i, bs in ipairs(m.bosses) do
    local b = bossRow(v, i + 1)
    fillBossRow(b, bs, bs.key == m.bossKey)
    b:SetScript("OnClick", function() pickBoss(bs.key) end)
    place(b)
  end
  for i = #m.bosses + 2, #v.rows do v.rows[i]:Hide() end
end

--------------------------------------------------------------------------------------------------------------------
-- Volets : fn(v, m) → hauteur du contenu. Carte : JournalMap.lua ; Tactique : JournalTactic.lua ; Plan : JournalPlan.lua.
--------------------------------------------------------------------------------------------------------------------
JU.Panes = {}
-- Ce qu'un volet écrit dans un autre fichier peut emprunter à l'écran (JournalTactic.lua, JournalPlan.lua) : pastille, texte,
-- couleurs, classe d'un joueur du raid, clic du joueur (redessine même en rencontre). JU.Clears : fonctions appelées avant chaque dessin pour cacher ce que le volet a posé.
JU.Clears = {}
JU.Kit = { pill = newPill, fs = fs, color = color, refresh = refreshByHand, gold = GOLDC, ink = INKC, warn = WARNC, deadc = DEADC,
  green = GREENC, blue = BLUEC, classOf = classOf }
local function waiting(text) return function(v) return v.text(text(), 0, 6, v.width, INKC) + 12 end end
JU.Panes.tactic = waiting(function() return L["Pas encore de tactique pour ce boss"] end)
JU.Panes.map = waiting(function() return L["Pas de carte pour ce raid"] end) -- remplacé par JournalMap.lua

-- Butin : ce qui est tombé ce soir et à qui, puis ce que le boss peut donner
function JU.Panes.loot(v, m)
  local y = 0
  local hTonight, hMaybe = v.narrow and ROW_NARROW or 26, v.narrow and ROW_NARROW or 23 -- lignes de « Tombé ce soir » et de « Peut tomber »
  if m.dropped then
    y = v.section(L("Tombé ce soir · %d", #m.dropped), nil, y)
    for _, e in ipairs(m.dropped) do
      local r = v.row(y, hTonight)
      r.item:SetText(ns.Group.displayLink(e.id))
      local cls = classOf(e.who)
      r.who:SetText(cls and K.colored(cls, e.who) or e.who) r.who:Show()
      if e.tag then
        r.tag:Set(e.tag, e.warn and WARNC or INKC, e.warn)
        r.tag:SetPoint("RIGHT", 0, 0)
        r.who:SetPoint("RIGHT", r.tag, "LEFT", -8, 0)
      else
        r.who:SetPoint("RIGHT", 0, 0)
      end
      r.item:SetPoint("RIGHT", r.who, "LEFT", -8, 0)
      y = y + hTonight
    end
  else
    y = v.section(L["Pas de relevé pour ce raid"], nil, y)
  end
  y = v.section(L("Peut tomber · %d", #m.possible), m.showChances and L("vu sur %d kills des guildes du site", m.kills) or nil, y)
  for _, e in ipairs(m.possible) do
    local r = v.row(y, hMaybe)
    r.item:SetText(ns.Group.displayLink(e.id))
    local prev = r.item
    local k = 0
    if e.bis then k = k + 1 r.flags[k]:Set(L["BiS"], GOLDC) r.flags[k]:SetPoint("LEFT", prev, "RIGHT", 8, 0) prev = r.flags[k] end
    if e.worn then k = k + 1 r.flags[k]:Set(L["déjà porté"], GREENC) r.flags[k]:SetPoint("LEFT", prev, "RIGHT", 8, 0) prev = r.flags[k] end
    if e.n and e.kills then
      r.barBg:SetPoint("RIGHT", 0, 0) r.barBg:Show()
      local share = e.kills > 0 and math.min(1, e.n / e.kills) or 0
      if share > 0 then r.fill:SetPoint("LEFT", r.barBg, "LEFT", 0, 0) r.fill:SetWidth(math.max(2, 54 * share)) r.fill:Show() end
      r.num:SetPoint("RIGHT", r.barBg, "LEFT", -8, 0) r.num:SetWidth(60)
      local figure = e.n .. " / " .. e.kills
      r.num:SetText(figure) color(r.num, INKC) r.num:Show()
      drawn.chances[e.id] = figure -- pour les tests : le chiffre posé à l'écran, par objet
    end
    y = y + hMaybe
  end
  if not m.showChances then
    y = y + v.text(L["Moins de 10 kills connus du site : la liste seule, sans chiffres."], 0, y + 8, v.width, INKC) + 14
  end
  return y
end

local function draw(v, m)
  draws = draws + 1
  stale = false
  local raid = m.raid
  local narrow = JU.Narrow(v.page)
  if narrow and JU.Top and not JU.Top.Prepare(v) then narrow = JU.Narrow(v.page) end -- (construction ratée : plus étroite)
  v.narrow = narrow
  layout(v, narrow, narrow and m.tab == "loot")
  v.pick:SetText(raid.name .. ARROW)
  v.progress:SetText(narrow and m.short or m.progress) color(v.progress, INKC)
  if narrow then
    if JU.Top then JU.Top.Place(v, m) end
  else
    if JU.Top then JU.Top.Hide(v) end
    drawList(v, m)
  end
  v.title:SetText(m.title)
  v.sub:SetText(m.subtitle) color(v.sub, INKC)
  for i, t in ipairs(SUBTABS) do
    local b = v.segs[i]
    if m.bossKey then
      b:Show()
      local on = m.tab == t[1]
      b.text:SetText(L[t[2]]) color(b.text, on and GOLDC or INKC)
      if on then b.under:Show() else b.under:Hide() end
    else
      b:Hide()
    end
  end
  if m.bossKey then v.segRule:Show() else v.segRule:Hide() end
  -- Contenu : le volet choisi (ou la carte)
  releasePool(v.pool.rows) releasePool(v.pool.texts) releasePool(v.pool.lines)
  v.footH = 0
  for _, fn in ipairs(JU.Clears) do fn() end
  drawn.sections, drawn.pills, drawn.chances = {}, {}, {}
  local sw = width(v.sf, 400)
  v.width = sw - 4
  v.footW = sw + v.bar -- largeur du volet (pied compris sous le défilant)
  v.body:SetWidth(v.width)
  local pane = JU.Panes[m.tab]
  local h = pane and pane(v, m) or 0
  -- Marge de 10 px sous le contenu ; en mise en page étroite elle ne fait jamais défiler un contenu qui tient dans le défilant
  local bodyH = h + 10
  if v.narrow then
    local sfH = v.sf.GetHeight and v.sf:GetHeight()
    if type(sfH) == "number" and sfH > 60 and h <= sfH then bodyH = math.min(bodyH, sfH) end
  end
  v.bodyH = math.max(10, bodyH)
  v.body:SetHeight(v.bodyH)
  v.reserve(v.footH or 0) -- une fois, après le dessin (sans effet si la hauteur du pied n'a pas changé)
end

function JU.Refresh(p)
  -- Pendant une rencontre : seuls se dessinent le premier affichage, l'ouverture de l'onglet et un clic du joueur dans l'écran ;
  -- un changement de données ou un événement attend la fin du combat
  if encounter() and view and not force and not stale then dirty = true return end
  if not validRaid(sel.raid) then JU.Select() end
  if not validRaid(sel.raid) then return end
  local v = view or build(p)
  local m = JU.Model()
  if not m then return end
  drawing = true
  local ok, err = pcall(draw, v, m)
  drawing = false
  if not ok then error(err, 0) end
end
function JU.IsBuilt() return view ~= nil end
JU.PickBoss = pickBoss -- clic du joueur sur un boss (nil : la carte) : le menu déroulant de JournalNarrow.lua
JU.Encounter = encounter
function JU.MarkDirty() dirty = true end -- un dessin manqué (cadre à créer en rencontre) : à refaire à la fin du combat
function JU.Drawn() return drawn end
function JU.BossRow(i) return view and view.rows[i] end -- ligne de la colonne des boss (1 : la carte), pour les tests
function JU.Draws() return draws end

-- Données du Journal changées (kill, essai, remise à zéro, données reçues) : l'écran se redessine s'il est affiché
J.OnChange(function()
  if not view then return end
  if encounter() then dirty = true return end
  if ns.UI.RefreshJournal then ns.UI.RefreshJournal() end
end)

--------------------------------------------------------------------------------------------------------------------
-- Rencontre : l'écran se tait pendant le combat ; la page suit la rencontre, le kill et la cible ; ouverture automatique en
-- entrant dans un raid
--------------------------------------------------------------------------------------------------------------------
-- Page choisie par le jeu (rencontre, kill, cible) : posée tout de suite, dessinée au prochain dessin permis
local function follow(raidKey, bossKey)
  if sel.raid == raidKey and sel.boss == bossKey then return false end
  sel.raid, sel.boss = raidKey, bossKey
  ForeverRosterDB.journalLast = raidKey
  if view then dirty = true end
  return true
end
-- Premier boss pas encore tué, sans compter celui qui vient de tomber (quel que soit l'ordre des écouteurs d'ENCOUNTER_END)
local function nextAfter(raidKey, killed)
  local raid = J.Raid(raidKey)
  for _, b in ipairs(raid and raid.bosses or {}) do
    if b.key ~= killed and not J.Killed(raidKey, b.key) then return b.key end
  end
  return nil
end

-- (a) Une rencontre qui commence choisit toujours son boss (même après un choix à la main), sans rien dessiner
ns.on("ENCOUNTER_START", function(id, name)
  ns.safe(LABEL, function()
    inEnc = true
    local raidKey = J.Here()
    enc = raidKey and J.Match(raidKey, id, name) or nil
    if enc then
      follow(raidKey, enc)
      manual = false
    end
  end)
end)
-- (b) Un kill fait passer au boss suivant (le même s'il n'y en a plus), sauf choix à la main depuis la dernière sélection automatique
ns.on("ENCOUNTER_END", function(id, name, _, _, success)
  ns.safe(LABEL, function()
    inEnc, enc = false, nil
    local raidKey = not ns.secret(success) and (success == 1 or success == true) and J.Here() or nil
    local killed = raidKey and J.Match(raidKey, id, name) or nil
    if killed then
      if not manual and not editing() then follow(raidKey, nextAfter(raidKey, killed) or killed) end
      manual = false
    end
    if dirty then
      dirty = false
      if ns.UI.RefreshJournal then ns.UI.RefreshJournal() end
    end
  end)
end)

-- Entrée dans un des trois raids : le Journal choisit ce raid et le prochain boss (à chaque entrée), puis, une seule fois par raid
-- et par session de jeu (ni au retour du cimetière, ni au /reload ; une connexion repart de zéro) :
--  - par défaut (journalAutoOpen absent ou false), une ligne dans le chat rappelle /fr journal, même en combat ;
--  - si la case des Options est cochée (journalAutoOpen == true), la fenêtre s'ouvre, hors combat : bloquée par un combat,
--    l'ouverture est retentée à sa fin (PLAYER_REGEN_ENABLED) tant qu'on est dans le raid.
-- Un raid choisi à la main ensuite reste choisi jusqu'à la prochaine entrée.
local function entering(isInitialLogin, isReloadingUi)
  if isInitialLogin == true then openedFor = {} end
  local raidKey = J.Here()
  if not raidKey then selectedFor = nil return end
  if isReloadingUi == true then selectedFor, openedFor[raidKey] = raidKey, true return end
  if selectedFor ~= raidKey then
    selectedFor = raidKey
    JU.Select()
    if view and ns.UI.RefreshJournal then ns.UI.RefreshJournal() end
  end
  if openedFor[raidKey] then return end
  if ForeverRosterDB.journalAutoOpen ~= true then
    openedFor[raidKey] = true
    ns.print(L["Journal de raid : tactique, plan et butin de ce raid avec /fr journal."])
    return
  end
  if InCombatLockdown and InCombatLockdown() then return end
  openedFor[raidKey] = true
  JU.Open(sel.raid, sel.boss)
end

-- /fr journal : la fenêtre sur le Journal, au raid d'ici et à son prochain boss si on est dans un des trois raids,
-- sinon comme il était resté (comme les autres sous-commandes, sans attendre la fin d'un combat)
function JU.Command()
  if J.Here() then
    JU.Select()
    JU.Open(sel.raid, sel.boss)
  else
    ns.UI.Show("journal")
  end
end
ns.on("PLAYER_ENTERING_WORLD", function(isInitialLogin, isReloadingUi)
  ns.safe(LABEL, function()
    -- Un écran de chargement : on n'est plus dans une rencontre (esprit relâché pendant un wipe : ENCOUNTER_END n'arrive pas) ;
    -- le dessin reporté a lieu maintenant
    if inEnc then
      inEnc, enc = false, nil
      if dirty then
        dirty = false
        if ns.UI.RefreshJournal then ns.UI.RefreshJournal() end
      end
    end
    entering(isInitialLogin, isReloadingUi)
  end)
end)
ns.on("PLAYER_REGEN_ENABLED", function() ns.safe(LABEL, entering) end)

-- (c) Hors combat, cibler un boss vivant du raid où l'on se trouve : sa page (un clic du joueur l'emporte jusqu'au prochain
-- début de rencontre ou kill). Valeurs illisibles : rien.
ns.on("PLAYER_TARGET_CHANGED", function()
  ns.safe(LABEL, function()
    if manual or encounter() or editing() then return end
    if (InCombatLockdown and InCombatLockdown()) or (UnitAffectingCombat and UnitAffectingCombat("player")) then return end
    if UnitIsDead then
      local ok, isDead = pcall(UnitIsDead, "target")
      if not ok or ns.secret(isDead) or isDead then return end
    end
    local raidKey = J.Here()
    local boss = raidKey and targetBoss(raidKey)
    if boss and follow(raidKey, boss) then
      dirty = false
      if ns.UI.RefreshJournal then ns.UI.RefreshJournal() end
    end
  end)
end)

function JU.FillOptions(rows)
  local on = ForeverRosterDB.journalAutoOpen == true
  rows.Header(L["Journal"])
  rows.Add(L["Ouvrir le Journal en entrant dans un raid"] .. "\n" .. INK .. L["(les trois raids du Journal ; jamais en combat)"] .. "|r",
    { ns.UI.switch(on, function() if on then ForeverRosterDB.journalAutoOpen = nil else ForeverRosterDB.journalAutoOpen = true end ns.UI.Refresh() end) })
end
