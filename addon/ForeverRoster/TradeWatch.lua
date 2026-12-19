-- Échanges d'objets du raid : à la fin d'un échange réussi, chaque objet suivi donné ou reçu change de main dans le
-- relevé (Recorder.Handed), les autres addons sont prévenus (message LT) et une ligne de chat le dit. Les cases de
-- l'échange sont lues à chaque changement : à la fermeture elles sont déjà vides. Valeur illisible (secrète) : on se tait.
local _, ns = ...
local L, N = ns.L, ns.N
local TW = {}
ns.TradeWatch = TW

local SLOTS = 6
local COLOR_QUALITY = { ff8000 = 5, a335ee = 4, ["0070dd"] = 3, ["1eff00"] = 2, ffffff = 1 }

local function short(n) return (ns.text(n):match("^[^%-%s]+")) or "" end
local function me() return short(UnitName and UnitName("player")) end
local function raid() return ns.Raid end

-- Numéro d'un objet de qualité suivie, d'après son lien (nil : illisible, pas un objet, ou qualité trop basse)
local function trackedId(link)
  link = ns.str(link)
  if not link then return nil end
  local color, id = link:match("|cff(%x%x%x%x%x%x)|Hitem:(%d+)")
  id = tonumber(id or link:match("|Hitem:(%d+)"))
  if not id then return nil end
  if color and (COLOR_QUALITY[color:lower()] or 0) < ns.Recorder.MinQuality() then return nil end
  return id
end
-- Numéros des objets posés (qualité suivie seulement), et tous les numéros lus quelle que soit la qualité
local function readSlots(getter)
  local out, raw = {}, {}
  if type(getter) ~= "function" then return out, raw end
  for i = 1, SLOTS do
    local ok, link = pcall(getter, i)
    local id = ok and trackedId(link) or nil
    if id then out[#out + 1] = id end
    local str = ok and ns.str(link) or nil
    local any = str and tonumber(str:match("|Hitem:(%d+)"))
    if any then raw[#raw + 1] = any end
  end
  return out, raw
end
local function group(ids)
  local counts, order = {}, {}
  for _, id in ipairs(ids) do
    if not counts[id] then counts[id] = 0 order[#order + 1] = id end
    counts[id] = counts[id] + 1
  end
  return counts, order
end

-- Déplace jusqu'à « count » exemplaires de from vers to, sans refaire ce qu'un autre addon a déjà noté pour cet échange
-- (même compte que le message LT). Rend le nombre de remises déjà notées par d'autres (covered) et celles faites ici (k).
local function move(RA, id, from, to, count)
  local key = RA.TradeKey(id, from, to)
  local covered = math.min(count, RA.TradeSeen(key))
  local k, entry, prev = 0, nil, nil
  for _ = 1, count - covered do
    local e, p = ns.Recorder.Handed(id, from, to)
    if not e then break end
    if k == 0 then entry, prev = e, p end -- le premier déplacé : c'est lui qui prend l'attribution du bouton
    k = k + 1
  end
  if k > 0 then RA.ReportTrade(id, from, to, k) end
  return covered, k, entry, prev
end

-- btn : l'objet à remettre de l'échange lancé par « Échanger » (par défaut, celui de RA.trading)
-- rawGiven : tous les numéros posés de mon côté, quelle que soit la qualité (pour l'objet du bouton)
function TW.Done(given, received, partner, btn, rawGiven)
  local RA = raid()
  partner = ns.str(partner) and short(partner) or ""
  local moi = me()
  if not RA or RA.test or partner == "" or moi == "" or not ns.Recorder then return end
  btn = btn or RA.trading
  local function dropEntry(entry)
    local list = RA.Handover()
    for i = #list, 1, -1 do if list[i] == entry then table.remove(list, i) return true end end
    return false
  end
  local btnDone = false
  local counts, order = group(given or {})
  for _, id in ipairs(order) do
    local covered, k, entry, prev = move(RA, id, moi, partner, counts[id])
    local total = covered + k
    if total > 0 then
      local byButton = btn and btn.itemId == id and btn.winner and short(btn.winner) == partner
      -- l'objet venait d'être « en attente » ou sans méthode : il prend l'attribution de la remise par le bouton
      if byButton and entry and (prev == "wait" or not entry.method) then
        entry.method, entry.response, entry.detail = btn.method, btn.response, btn.detail
      end
      local drops = total
      if byButton and not btnDone then btnDone = true dropEntry(btn) drops = total - 1 end -- l'entrée du bouton, par identité
      for _ = 1, drops do RA.DropHandover(id, partner) end
      local link = (byButton and btn.link) or ns.Group.displayLink(id)
      if byButton then ns.print(L("%s remis à %s.", link, partner))
      else ns.print(L("%s remis à %s (échange à la main) : noté à son nom au bilan.", link, partner)) end
    end
  end
  -- Objet du bouton absent du relevé (ajouté à la main, banque, qualité basse) : il quitte quand même la liste, sans LT
  if not btnDone and btn and btn.winner and short(btn.winner) == partner then
    for _, id in ipairs(rawGiven or {}) do
      if id == btn.itemId then
        dropEntry(btn)
        ns.print(L("%s remis à %s.", btn.link or ns.Group.displayLink(id), partner))
        break
      end
    end
  end
  counts, order = group(received or {})
  for _, id in ipairs(order) do
    local covered, k = move(RA, id, partner, moi, counts[id])
    if covered + k > 0 then ns.print(L("%s reçu de %s : noté pour toi au bilan.", ns.Group.displayLink(id), partner)) end
  end
  if RA.RefreshWindows then RA.RefreshWindows() end
  if ns.UI and ns.UI.Refresh then ns.UI.Refresh() end
end

-- L'échange en cours : partenaire, ce que chacun a posé (relevé à chaque changement), fin réussie
local cur, closing
local function readTrade(tr)
  tr.given, tr.rawGiven = readSlots(GetTradePlayerItemLink)
  tr.received = readSlots(GetTradeTargetItemLink)
end
ns.on("TRADE_SHOW", function()
  local ok, n = pcall(UnitName, "NPC")
  local RA = raid()
  cur = { partner = ok and ns.str(n) and short(n) or "", given = {}, received = {}, btn = RA and RA.trading or nil }
end)
for _, event in ipairs({ "TRADE_PLAYER_ITEM_CHANGED", "TRADE_TARGET_ITEM_CHANGED", "TRADE_ACCEPT_UPDATE" }) do
  ns.on(event, function() if cur then readTrade(cur) end end)
end
local function complete(...)
  local msg = ERR_TRADE_COMPLETE
  if type(msg) ~= "string" then return end
  for i = 1, select("#", ...) do
    if select(i, ...) == msg then
      local tr = cur or closing
      if tr then tr.done = true end
      return
    end
  end
end
ns.on("UI_INFO_MESSAGE", complete)
ns.on("CHAT_MSG_SYSTEM", complete)
ns.on("TRADE_CLOSED", function()
  local tr = cur
  if not tr then return end
  cur, closing = nil, tr
  -- Le message de fin peut suivre la fermeture : bilan une seconde après ; l'échange du bouton est alors terminé
  C_Timer.After(1, function()
    if closing == tr then closing = nil end
    local RA = raid()
    if RA and RA.trading and RA.trading == tr.btn then RA.trading = nil end
    if tr.done and tr.partner ~= "" then ns.safe(N("échange"), TW.Done, tr.given, tr.received, tr.partner, tr.btn, tr.rawGiven) end
  end)
end)
