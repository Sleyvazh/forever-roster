-- BiS et quêtes de guilde en jeu (1.7.8) : les moments. Bandeau à l'entrée d'un donjon (jusqu'au premier combat ; pas
-- en raid), « BiS ! » dans la fenêtre de butin, ligne « [objet] est dans ta BiS : x / y » au butin et à l'équipement,
-- cadre doré chez le vendeur, liserés et « BiS x / y » sur la feuille de personnage, ligne de quête de guilde au
-- ramassage (une fois par quête et par session). Les marques sont des textures ajoutées par-dessus les boutons du jeu :
-- aucune variable ni fonction de Blizzard n'est modifiée. Option : ForeverRosterDB.noBisBanner (bandeau).
local _, ns = ...
local L, N = ns.L, ns.N
local B = ns.Bis
local H = {}
ns.Hooks = H

local GOLD, INK = "|cffe3b54b", "|cffece7d8"
local MARK_TEX = "Interface\\Buttons\\UI-ActionButton-Border"
-- Boutons de la feuille de personnage, dans l'ordre des emplacements de la liste BiS (1 Tête … 17 À distance)
local DOLL = { "Head", "Neck", "Shoulder", "Back", "Chest", "Wrist", "Hands", "Waist", "Legs", "Feet",
  "Finger0", "Finger1", "Trinket0", "Trinket1", "MainHand", "SecondaryHand", "Ranged" }

local function idOf(link)
  if not link or ns.secret(link) then return nil end
  return tonumber(tostring(link):match("|Hitem:(%d+)"))
end
local function linkOf(id) return ns.Group.linkFor(id) end
-- Emplacement de ma BiS qui attend encore cet objet (ni obtenu ni porté)
local function wanted(id)
  local s = id and B.IsMine(id)
  if not s then return nil end
  local e = B.Mine().slots[s]
  if e.got or B.Equipped(s) == e.bis then return nil end
  return s
end
-- Cadre doré par-dessus un bouton du jeu (créé une fois, gardé dans nos tables)
local function mark(store, key, button, label)
  local m = store[key]
  if not m and button then
    m = CreateFrame("Frame", nil, button)
    m:SetAllPoints(button)
    m:SetFrameLevel((button.GetFrameLevel and button:GetFrameLevel() or 0) + 5)
    local t = m:CreateTexture(nil, "OVERLAY")
    t:SetTexture(MARK_TEX) t:SetBlendMode("ADD") t:SetVertexColor(1, 0.82, 0.3)
    t:SetPoint("CENTER") t:SetSize((button.GetWidth and button:GetWidth() or 37) * 1.75, (button.GetHeight and button:GetHeight() or 37) * 1.75)
    if label then
      m.label = m:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
      m.label:SetPoint("TOPLEFT", 1, -1)
      m.label:SetText(GOLD .. label .. "|r")
    end
    store[key] = m
  end
  return m
end
local function hideAll(store) for _, m in pairs(store) do m:Hide() end end

--------------------------------------------------------------------------------------------------------------------
-- Bandeau d'entrée de donjon
--------------------------------------------------------------------------------------------------------------------
local banner, bannerFor
function H.Banner()
  if not banner then
    banner = ns.Kit.window("ForeverRosterBisBanner", L["BiS ici"], 380, 120)
    banner:ClearAllPoints() banner:SetPoint("TOP", 0, -150)
    banner.text = banner:CreateFontString(nil, "OVERLAY", "GameFontHighlight")
    banner.text:SetPoint("TOPLEFT", ns.Kit.gapX(), -38) banner.text:SetWidth(380 - ns.Kit.gapX() - 18) banner.text:SetJustifyH("LEFT")
  end
  return banner
end
local function joinOthers(others)
  local names = {}
  for who in pairs(others) do names[#names + 1] = who end
  table.sort(names)
  for i, who in ipairs(names) do names[i] = who .. " (" .. others[who] .. ")" end
  return table.concat(names, ", ")
end
function H.CheckInstance()
  if not GetInstanceInfo then return end
  local name, kind, _, _, _, _, _, mapId = GetInstanceInfo()
  if ns.secret(name) or ns.secret(kind) or ns.secret(mapId) then return end
  if kind ~= "party" then bannerFor = nil if banner then banner:Hide() end return end
  local key = tostring(mapId or name)
  if bannerFor == key then return end
  bannerFor = key
  if ForeverRosterDB.noBisBanner then return end
  H.ShowBanner(tonumber(mapId), name)
end
-- Texte du bandeau (refait quand un objet arrive du serveur : son vrai nom remplace « objet 12345 »)
local bannerArgs
function H.ShowBanner(mapId, name)
  bannerArgs = { mapId, name }
  local mine, others = B.ForInstance(mapId, name)
  local lines = {}
  if #mine > 0 then
    lines[#lines + 1] = GOLD .. L("Ici pour ta BiS (%d)", #mine) .. "|r"
    for _, it in ipairs(mine) do
      lines[#lines + 1] = linkOf(it.itemId) .. ((it.source and it.source.npc and it.source.npc ~= "") and (INK .. "  ·  " .. it.source.npc .. "|r") or "")
    end
  end
  if next(others) then lines[#lines + 1] = INK .. L("Aussi pour %s", joinOthers(others)) .. "|r" end
  if #lines == 0 then return end
  local w = H.Banner()
  w.text:SetText(table.concat(lines, "\n"))
  w:SetHeight(math.max(90, math.min(320, 56 + ((w.text.GetStringHeight and w.text:GetStringHeight()) or 40))))
  ns.Kit.front(w)
  w:Show()
end
ns.on("PLAYER_ENTERING_WORLD", function() ns.safe(N("bandeau BiS"), H.CheckInstance) end)
ns.on("ZONE_CHANGED_NEW_AREA", function() ns.safe(N("bandeau BiS"), H.CheckInstance) end)
ns.on("PLAYER_REGEN_DISABLED", function() if banner and banner:IsShown() then banner:Hide() end end)
local function itemArrived()
  if banner and banner:IsShown() and bannerArgs then
    C_Timer.After(0.3, function() if banner:IsShown() then ns.safe(N("bandeau BiS"), H.ShowBanner, bannerArgs[1], bannerArgs[2]) end end)
  end
end
ns.on("GET_ITEM_INFO_RECEIVED", itemArrived)
ns.on("ITEM_DATA_LOAD_RESULT", itemArrived)

--------------------------------------------------------------------------------------------------------------------
-- Butin et équipement
--------------------------------------------------------------------------------------------------------------------
local lootMarks = {}
function H.LootMark(i) return lootMarks[i] end
local function progressLine(id)
  local h, t = B.Count()
  return L("%s est dans ta BiS : %d / %d", linkOf(id), h, t)
end
function H.PaintLoot()
  hideAll(lootMarks)
  if not GetNumLootItems or not B.Mine() then return end
  local per = LOOTFRAME_NUMBUTTONS or 4
  local page = (LootFrame and type(LootFrame.page) == "number") and LootFrame.page or 1
  for slot = 1, GetNumLootItems() do
    local id = idOf(GetLootSlotLink and GetLootSlotLink(slot))
    local i = slot - (page - 1) * per
    if id and wanted(id) and i >= 1 and i <= per then
      local m = mark(lootMarks, i, _G["LootButton" .. i], L["BiS !"])
      if m then m:Show() end
    end
  end
end
ns.on("LOOT_OPENED", function()
  if not B.Mine() then return end
  ns.safe(N("butin BiS"), H.PaintLoot)
  for slot = 1, (GetNumLootItems and GetNumLootItems() or 0) do
    local id = idOf(GetLootSlotLink and GetLootSlotLink(slot))
    if id and wanted(id) then ns.print(progressLine(id)) end
  end
end)
ns.on("LOOT_CLOSED", function() hideAll(lootMarks) end)
if hooksecurefunc and LootFrame_Update then hooksecurefunc("LootFrame_Update", function() ns.safe(N("butin BiS"), H.PaintLoot) end) end

ns.on("PLAYER_EQUIPMENT_CHANGED", function(slotId)
  local mine = B.Mine()
  if not mine then return end
  for i, inv in ipairs(B.INV) do
    local e = mine.slots[i]
    if inv == slotId and e and B.Equipped(i) == e.bis then ns.print(progressLine(e.bis)) end
  end
  B.CheckComplete()
  if CharacterFrame and CharacterFrame:IsShown() then H.PaintPaperDoll() end
end)

--------------------------------------------------------------------------------------------------------------------
-- Vendeur
--------------------------------------------------------------------------------------------------------------------
local merchantMarks = {}
function H.MerchantMark(i) return merchantMarks[i] end
-- Objets du vendeur pour ma BiS : index du vendeur → identifiant
local function merchantWanted()
  local out = {}
  if not GetMerchantNumItems or not GetMerchantItemLink or not B.Mine() then return out end
  for i = 1, GetMerchantNumItems() do
    local id = idOf(GetMerchantItemLink(i))
    if id and wanted(id) then out[i] = id end
  end
  return out
end
function H.PaintMerchant()
  hideAll(merchantMarks)
  local per = MERCHANT_ITEMS_PER_PAGE or 10
  local page = (MerchantFrame and type(MerchantFrame.page) == "number") and MerchantFrame.page or 1
  if MerchantFrame and MerchantFrame.selectedTab and MerchantFrame.selectedTab ~= 1 then return end
  for index in pairs(merchantWanted()) do
    local i = index - (page - 1) * per
    if i >= 1 and i <= per then
      local m = mark(merchantMarks, i, _G["MerchantItem" .. i .. "ItemButton"])
      if m then m:Show() end
    end
  end
end
ns.on("MERCHANT_SHOW", function()
  ns.safe(N("vendeur BiS"), H.PaintMerchant)
  local links = {}
  for _, id in pairs(merchantWanted()) do links[#links + 1] = linkOf(id) end
  if #links > 0 then table.sort(links) ns.print(L("Ce vendeur a pour ta BiS : %s", table.concat(links, ", "))) end
end)
ns.on("MERCHANT_CLOSED", function() hideAll(merchantMarks) end)
if hooksecurefunc and MerchantFrame_Update then hooksecurefunc("MerchantFrame_Update", function() ns.safe(N("vendeur BiS"), H.PaintMerchant) end) end

--------------------------------------------------------------------------------------------------------------------
-- Feuille de personnage
--------------------------------------------------------------------------------------------------------------------
local slotMarks, dollText, hookedSlots = {}, nil, {}
function H.SlotMark(i) return slotMarks[i] end
local function slotTip(i)
  local mine = B.Mine()
  local e = mine and mine.slots[i]
  if not e or not GameTooltip or not GameTooltip.AddLine then return end
  GameTooltip:AddLine(" ")
  if e.got or B.Equipped(i) == e.bis then GameTooltip:AddLine(GOLD .. L["BiS"] .. "|r |TInterface\\RaidFrame\\ReadyCheck-Ready:0|t")
  else GameTooltip:AddLine(GOLD .. L("Objectif BiS : %s", linkOf(e.bis)) .. "|r", 1, 1, 1, true) end
  GameTooltip:Show()
end
function H.PaintPaperDoll()
  hideAll(slotMarks)
  local mine = B.Mine()
  if dollText then dollText:Hide() end
  if not mine then return end
  for i, name in ipairs(DOLL) do
    local e, button = mine.slots[i], _G["Character" .. name .. "Slot"]
    if button and not hookedSlots[i] and button.HookScript then
      hookedSlots[i] = true
      button:HookScript("OnEnter", function() ns.safe(N("infobulle"), slotTip, i) end)
    end
    if e and (e.got or B.Equipped(i) == e.bis) then
      local m = mark(slotMarks, i, button)
      if m then m:Show() end
    end
  end
  local parent = PaperDollFrame or CharacterFrame
  if parent then
    if not dollText then
      dollText = parent:CreateFontString(nil, "OVERLAY", "GameFontNormal")
      dollText:SetPoint("TOPRIGHT", parent, "TOPRIGHT", -40, -60)
    end
    local h, t = B.Count()
    dollText:SetText(GOLD .. L("BiS %d / %d", h, t) .. "|r")
    dollText:Show()
  end
end
if CharacterFrame and CharacterFrame.HookScript then
  CharacterFrame:HookScript("OnShow", function() ns.safe(N("feuille de perso"), H.PaintPaperDoll) end)
end

--------------------------------------------------------------------------------------------------------------------
-- Objet demandé par une quête de guilde : une ligne au ramassage, une fois par quête et par session
--------------------------------------------------------------------------------------------------------------------
local told = {}
local function mineLoot(msg, who, who2)
  local me = ns.Group.First(UnitName("player"))
  for _, n in ipairs({ who, who2 }) do
    if type(n) == "string" and n ~= "" then return ns.Group.First(n) == me end
  end
  -- Sans nom de joueur : message « Vous recevez… » du client
  local self = type(LOOT_ITEM_SELF) == "string" and LOOT_ITEM_SELF:match("^(.-)%%s")
  return self ~= nil and self ~= "" and msg:sub(1, #self) == self
end
ns.on("CHAT_MSG_LOOT", function(msg, who, _, _, who2)
  if type(msg) ~= "string" or not mineLoot(msg, who, who2) then return end
  local id = idOf(msg)
  if not id then return end
  for _, q in ipairs(B.QuestsFor(id)) do
    if not told[q.id] then
      told[q.id] = true
      local line = L("%s : quête de guilde de %s, qui en cherche %d.", linkOf(id), q.giver, q.qty or 0)
      if q.reward and q.reward ~= "" then line = line .. " " .. L("Récompense : %s", q.reward) end
      ns.print(line)
    end
  end
end)
