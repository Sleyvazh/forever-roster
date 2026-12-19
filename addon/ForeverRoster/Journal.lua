-- Journal de raid (logique, sans écran) : les trois raids (Barrow Deeps, Hyjal Summit, Onyxia's Lair) et leurs boss, lus
-- dans JournalData.lua (fichier généré), et le suivi du run de ce perso : boss tués, essais, remise à zéro du raid (celle du jeu
-- quand elle est lisible, sinon mercredi 5 h).
-- Le suivi est gardé dans ns.charDB().journalRun[raidKey] = { kills = { [bossKey] = heure }, tries = { [bossKey] = n },
-- resetAt = heure }. Valeurs illisibles (ns.secret) : on se tait. Les écrans (JournalUI.lua) viennent plus tard.
local _, ns = ...

local J = {}
ns.Journal = J

local LABEL = "Journal"
local TONIGHT = 12 * 3600 -- un kill de moins de 12 h compte pour « ce soir »

local function data() return ns.JournalData and ns.JournalData.raids or {} end
local function norm(s) return ns.RaidDocs.norm(s) end

-- Écouteurs : appelés après un kill, un essai, une remise à zéro, un chargement de données
local listeners = {}
function J.OnChange(fn) listeners[#listeners + 1] = fn end
function J.Notify()
  for _, fn in ipairs(listeners) do
    local ok, err = pcall(fn)
    if not ok and ns.print then ns.print("|cffff6060" .. ns.L["erreur"] .. "|r " .. tostring(err)) end
  end
end

-- Raids et boss ------------------------------------------------------------------------------------------------------
function J.Raids() return data() end
function J.Raid(raidKey)
  for _, raid in ipairs(data()) do
    if raid.key == raidKey then return raid end
  end
end
function J.Boss(raidKey, bossKey)
  local raid = J.Raid(raidKey)
  if not raid then return nil end
  for _, boss in ipairs(raid.bosses or {}) do
    if boss.key == bossKey then return boss end
  end
end

-- Le raid où je suis : numéro d'instance (8e valeur de GetInstanceInfo) = mapId du raid, sinon le nom du raid. Rien si
-- GetInstanceInfo manque ou rend des valeurs illisibles.
function J.Here()
  if not GetInstanceInfo then return nil end
  local ok, name, _, _, _, _, _, _, mapId = pcall(GetInstanceInfo)
  if not ok or ns.secret(name) or ns.secret(mapId) then return nil end
  local n = type(name) == "string" and norm(name) or nil
  for _, raid in ipairs(data()) do
    if raid.mapId and tonumber(mapId) == raid.mapId then return raid.key end
  end
  for _, raid in ipairs(data()) do
    if n and n ~= "" and norm(raid.name) == n then return raid.key end
  end
  return nil
end

-- Le boss que le jeu désigne : identifiant de rencontre, sinon nom ou alias du catalogue
function J.Match(raidKey, encounterId, name)
  local raid = J.Raid(raidKey)
  if not raid then return nil end
  if not ns.secret(encounterId) and tonumber(encounterId) then
    for _, boss in ipairs(raid.bosses or {}) do
      if boss.encounterId and boss.encounterId == tonumber(encounterId) then return boss.key end
    end
  end
  if ns.secret(name) or type(name) ~= "string" then return nil end
  local n = norm(name)
  if n == "" then return nil end
  for _, boss in ipairs(raid.bosses or {}) do
    if norm(boss.name) == n then return boss.key end
    for _, alias in ipairs(boss.aliases or {}) do
      if norm(alias) == n then return boss.key end
    end
  end
  return nil
end

-- Suivi du run ----------------------------------------------------------------------------------------------------
-- Prochain mercredi 5 h (heure de Paris) : le calcul des versements de la Taverne (TavernCore, chargé après ce fichier)
local function nextReset(now)
  local C = ns.TavernCore
  return C and C.NextGrant and C.NextGrant(now) or nil
end
local function runs()
  local db = ns.charDB()
  db.journalRun = db.journalRun or {}
  return db.journalRun
end
local function run(raidKey, create)
  local all = runs()
  local r = all[raidKey]
  if not r and create then
    r = { kills = {}, tries = {}, resetAt = nextReset(ns.Now()) }
    all[raidKey] = r
  end
  return r
end

-- Vide un raid dont la remise à zéro est passée ; vrai si quelque chose a été remis à zéro
function J.ResetIfDue(now)
  now = tonumber(now) or ns.Now()
  local changed = false
  for key, r in pairs(runs()) do
    if type(r) == "table" and tonumber(r.resetAt) and now >= r.resetAt then
      runs()[key] = nil
      changed = true
    end
  end
  if changed then J.Notify() end
  return changed
end

-- synced : kill repris du verrou du jeu (date inconnue) ; il ne compte jamais pour « ce soir »
function J.Kill(raidKey, bossKey, at, synced)
  if not J.Boss(raidKey, bossKey) then return end
  local now = tonumber(at) or ns.Now()
  J.ResetIfDue(now)
  local r = run(raidKey, true)
  r.kills = r.kills or {}
  r.kills[bossKey] = now
  r.synced = r.synced or {}
  r.synced[bossKey] = synced and true or nil
  J.Notify()
end
function J.Try(raidKey, bossKey)
  if not J.Boss(raidKey, bossKey) then return end
  J.ResetIfDue(ns.Now())
  local r = run(raidKey, true)
  r.tries = r.tries or {}
  r.tries[bossKey] = (r.tries[bossKey] or 0) + 1
  J.Notify()
end
function J.Killed(raidKey, bossKey)
  local r = run(raidKey)
  return r and r.kills and r.kills[bossKey] or nil
end
-- Essais : les ratés, plus un si le boss est tombé
function J.Tries(raidKey, bossKey)
  local r = run(raidKey)
  local n = r and r.tries and r.tries[bossKey] or 0
  return n + (J.Killed(raidKey, bossKey) and 1 or 0)
end
-- Premier boss du raid pas encore tué
function J.Next(raidKey)
  local raid = J.Raid(raidKey)
  if not raid then return nil end
  for _, boss in ipairs(raid.bosses or {}) do
    if not J.Killed(raidKey, boss.key) then return boss.key end
  end
  return nil
end
-- Boss tués, nombre de boss, et « ce soir » (au moins un kill, tous datent de moins de 12 h)
function J.Progress(raidKey)
  local raid = J.Raid(raidKey)
  if not raid then return 0, 0, false end
  local killed, now, tonight = 0, ns.Now(), true
  for _, boss in ipairs(raid.bosses or {}) do
    local at = J.Killed(raidKey, boss.key)
    if at then
      killed = killed + 1
      local r = run(raidKey)
      if now - at >= TONIGHT or (r.synced and r.synced[boss.key]) then tonight = false end
    end
  end
  return killed, #(raid.bosses or {}), killed > 0 and tonight
end

-- Données du site pour le Journal (sauvegarde ForeverRosterDB.journal : un bloc par groupe, avec plans et retouches de la guilde,
-- places et chances communes à toutes les guildes du site ; J.Load les range). Fusion de mes groupes : retouches, la version la plus haute pour un même boss et un
-- même bloc ; places et chances, celles du bloc le plus récemment généré (at) ; plans, par id de raid (aucun conflit).
-- Fusion gardée : même table rendue tant que la sauvegarde (reconnue à son identité) et le compteur de changements (J.Load)
-- sont les mêmes. Elle ne doit pas être modifiée par l'appelant.
local merged = { src = nil, rev = 0, out = nil }
local dataRev = 0 -- compteur : monte à chaque changement des blocs gardés (J.Load)
local function mergeBlocks(blocks)
  local out = { plans = {}, edits = {}, places = {}, chances = {} }
  local list = {}
  for id, block in pairs(blocks) do
    if type(block) == "table" then list[#list + 1] = { id = tostring(id), at = tonumber(block.at) or 0, block = block } end
  end
  -- Du plus ancien au plus récent : à égalité de date, l'id le plus grand ; le dernier l'emporte pour une même clé
  table.sort(list, function(a, b) if a.at ~= b.at then return a.at < b.at end return a.id < b.id end)
  for _, e in ipairs(list) do
    local block = e.block
    if type(block.plans) == "table" then
      for raid, byN in pairs(block.plans) do
        if type(byN) == "table" and type(out.plans[raid]) == "table" then
          for n, plan in pairs(byN) do out.plans[raid][n] = plan end
        elseif type(byN) == "table" then
          out.plans[raid] = {}
          for n, plan in pairs(byN) do out.plans[raid][n] = plan end
        else
          out.plans[raid] = byN
        end
      end
    end
    if type(block.edits) == "table" then
      for boss, byBlock in pairs(block.edits) do
        if type(byBlock) ~= "table" or type(out.edits[boss]) ~= "table" then
          -- première retouche de ce boss (ou valeur inattendue : la plus récente l'emporte, telle quelle)
          out.edits[boss] = type(byBlock) == "table" and {} or byBlock
        end
        if type(byBlock) == "table" then
          local dest = out.edits[boss]
          for name, edit in pairs(byBlock) do
            local old = dest[name]
            if type(edit) == "table" and (not old or (tonumber(edit.version) or 0) >= (tonumber(old.version) or 0)) then dest[name] = edit end
          end
        end
      end
    end
    for _, field in ipairs({ "places", "chances" }) do
      if type(block[field]) == "table" then
        for boss, v in pairs(block[field]) do out[field][boss] = v end
      end
    end
  end
  return out
end

function J.Data()
  local blocks = ForeverRosterDB and ForeverRosterDB.journal
  if type(blocks) ~= "table" then return { plans = {}, edits = {}, places = {}, chances = {} } end
  if merged.out and merged.src == blocks and merged.rev == dataRev then return merged.out end
  merged.src, merged.rev, merged.out = blocks, dataRev, mergeBlocks(blocks)
  return merged.out
end

-- Charge le ou les blocs FRJ d'un texte venu du site (collage, Roster Companion) : un bloc strictement plus récent (at)
-- que celui que je garde pour ce groupe le remplace, même vide ; un texte sans bloc FRJ ne change rien (le site n'envoie
-- pas de bloc quand il n'a rien à dire : un ancien site ou un export sans signature n'efface pas le Journal). Le texte
-- signé est gardé pour le partage entre joueurs. how : d'où il vient (« collage », « partage »…), from : le joueur qui me
-- l'a donné (partage). Ne lève jamais. Renvoie le nombre de blocs pris.
function J.Load(text, how, from)
  if type(text) ~= "string" or not text:find("FRJ;", 1, true) then return 0 end
  local ok, blocks = pcall(ns.Format.ParseFRJ, text)
  if not ok or type(blocks) ~= "table" or #blocks == 0 then return 0 end
  ForeverRosterDB = ForeverRosterDB or {}
  if type(ForeverRosterDB.journal) ~= "table" then ForeverRosterDB.journal = {} end
  local store, taken = ForeverRosterDB.journal, 0
  for _, block in ipairs(blocks) do
    local old = store[block.id]
    if block.id ~= "" and not (type(old) == "table" and (tonumber(old.at) or 0) >= block.at) then
      block.origin = { at = time(), how = how, from = from }
      store[block.id] = block
      taken = taken + 1
    end
  end
  if taken > 0 then dataRev = dataRev + 1 J.Notify() end
  return taken
end

-- Butin du Journal ------------------------------------------------------------------------------------------------------
-- Butin tombé sur ce boss d'après le relevé en cours (sinon le dernier, de moins de 3 h), dans l'ordre noté : les
-- entrées du relevé (id, who, at, boss, method, response, detail, state, want, from). Rien (nil) sans relevé.
function J.Dropped(raidKey, bossKey)
  local R = ns.Recorder
  local log = R and (R.Current() or R.Last())
  if not log or type(log.loot) ~= "table" then return nil end
  local out = {}
  for _, e in ipairs(log.loot) do
    if e.boss and e.boss ~= "" and J.Match(raidKey, nil, e.boss) == bossKey then out[#out + 1] = e end
  end
  return out
end

-- Combien de fois cet objet est tombé sur ce boss (n) sur combien de kills, d'après les chances du site (kills de toutes les
-- guildes du site, ligne C du bloc FRJ) ; rien sous 10 kills
local MIN_KILLS = 10
function J.Chance(bossKey, itemId)
  local c = J.Data().chances[bossKey]
  if type(c) ~= "table" then return nil end
  local kills = tonumber(c.kills)
  if not kills or kills < MIN_KILLS then return nil end
  local n = type(c.items) == "table" and tonumber(c.items[itemId]) or 0
  return n, kills
end

-- Objet porté en ce moment (n'importe quel emplacement)
local function worn(itemId)
  local B = ns.Bis
  if not (B and B.Equipped) then return false end
  for i = 1, 17 do if B.Equipped(i) == itemId then return true end end
  return false
end

-- Butin possible d'un boss : { id, bis (ma liste BiS le vise), worn (je le porte), n, kills (chances) }, dans l'ordre du catalogue
function J.Possible(raidKey, bossKey)
  local boss = J.Boss(raidKey, bossKey)
  if not boss then return nil end
  local out = {}
  for _, id in ipairs(boss.loot or {}) do
    local n, kills = J.Chance(bossKey, id)
    out[#out + 1] = { id = id, bis = ns.Bis and ns.Bis.IsMine(id) and true or false, worn = worn(id), n = n, kills = kills }
  end
  return out
end

-- Tactique -------------------------------------------------------------------------------------------------------------
local BLOCKS = { "tank", "heal", "melee", "ranged", "spells" }
J.BLOCKS = BLOCKS

-- Tactique d'un boss : la base dans la langue du jeu (français, sinon anglais), chaque bloc retouché par la guilde étant
-- remplacé par la retouche, telle qu'écrite. Une retouche vide (bloc vidé sur le site) remplace aussi la base : le bloc est là,
-- sans point ({ lines = {}, edited = true }), et n'affiche rien. { phases, blocks = { [bloc] = { lines, edited } }, ref, unsure,
-- editedAt }, ou nil sans phase ni point. editedAt : la retouche la plus récente de ce boss (heure Unix).
function J.Tactic(raidKey, bossKey)
  local boss = J.Boss(raidKey, bossKey)
  if not boss then return nil end
  local base = type(boss.tactic) == "table" and boss.tactic or nil
  local text = base and ((ns.Lang() == "fr" and base.fr or base.en) or base.fr or base.en) or nil
  local edits = J.Data().edits[bossKey]
  if type(edits) ~= "table" then edits = {} end
  local out = { phases = {}, blocks = {}, ref = base and base.ref or nil, unsure = base and base.unsure and true or false }
  for _, p in ipairs(text and text.phases or {}) do out.phases[#out.phases + 1] = p end
  local any = #out.phases > 0
  for _, key in ipairs(BLOCKS) do
    local e = edits[key]
    local lines, edited = text and text[key] or nil, false
    if type(e) == "table" and type(e.lines) == "table" then
      lines, edited = e.lines, true
      local v = tonumber(e.version)
      if v and (not out.editedAt or v > out.editedAt) then out.editedAt = v end
    end
    if type(lines) == "table" and (edited or #lines > 0) then
      out.blocks[key] = { lines = lines, edited = edited }
      if #lines > 0 then any = true end
    end
  end
  return any and out or nil
end

-- Mon rôle dans le raid : tank, heal, melee, ranged. D'abord mon inscription au raid du site (rôle et type de DPS ;
-- lanceur de sorts = distance), sinon ma spécialisation, sinon nil.
local RANGED_CLASS = { MAGE = true, WARLOCK = true, PRIEST = true, HUNTER = true, EVOKER = true }
local MELEE_CLASS = { ROGUE = true, WARRIOR = true, DEATHKNIGHT = true, DEMONHUNTER = true, MONK = true, PALADIN = true }
local function specRole()
  if not (GetSpecialization and GetSpecializationRole) then return nil end
  local ok, role, idx = pcall(function() local i = GetSpecialization() return i and GetSpecializationRole(i), i end)
  if not ok or ns.secret(role) or type(role) ~= "string" then return nil end
  if role == "TANK" then return "tank" end
  if role == "HEALER" then return "heal" end
  if role ~= "DAMAGER" then return nil end
  local okC, _, class = pcall(UnitClass, "player")
  if not okC or ns.secret(class) or type(class) ~= "string" then return nil end
  if RANGED_CLASS[class] then return "ranged" end
  if MELEE_CLASS[class] then return "melee" end
  if class == "SHAMAN" then return idx == 2 and "melee" or "ranged" end
  if class == "DRUID" then return idx == 2 and "melee" or "ranged" end
  return nil
end
function J.MyRole()
  local first = ns.Group.First
  local who = first(ns.text(UnitName and UnitName("player")))
  local RA = ns.Raid
  local d = who ~= "" and RA and RA.Current and RA.Current() or nil
  for name, r in pairs(d and d.roster or {}) do
    if first(name) == who and type(r) == "table" then
      local role, dps = ns.text(r.role):lower(), ns.text(r.dps):lower()
      if role == "tank" then return "tank" end
      if role == "heal" or role == "healer" then return "heal" end
      if role == "dps" then
        if dps == "melee" then return "melee" end
        if dps == "ranged" or dps == "caster" then return "ranged" end
      end
    end
  end
  return specRole()
end

-- Consignes de la guilde pour ce boss, d'après la fiche du raid en cours (Strat.lua) : le rappel de strat et « Ta tâche »
-- (mes lignes de la fiche). nil sans fiche pour ce boss, ou sans rappel ni tâche pour moi.
function J.Guild(raidKey, bossKey)
  local S = ns.Strat
  if not (S and S.Sheets) then return nil end
  for _, sheet in ipairs(S.Sheets()) do
    if J.Match(raidKey, sheet.encounterId, sheet.name) == bossKey then
      local strat, tasks = {}, {}
      for _, x in ipairs(sheet.strat or {}) do if x ~= "" then strat[#strat + 1] = x end end
      for _, t in ipairs(S.Tasks(sheet)) do
        local s = S.TaskText(t)
        if t.text ~= "" and not t.place then s = s .. " : " .. t.text end
        tasks[#tasks + 1] = s
      end
      if #strat == 0 and #tasks == 0 then return nil end
      return { strat = strat, task = #tasks > 0 and table.concat(tasks, " · ") or nil }
    end
  end
  return nil
end

-- Résumé annoncé au raid : les phases jointes par « · », puis « <Rôle> : <premier point> » pour chaque rôle qui en a un
-- (libellés dans la langue de mon jeu) ; cinq lignes au plus, aucune sans tactique.
local N = ns.N
local ROLE_LABEL = { tank = N("Tanks"), heal = N("Soigneurs"), melee = N("DPS mêlée"), ranged = N("DPS à distance") }
function J.RoleLabel(key) return ns.L[ROLE_LABEL[key]] end
function J.Summary(raidKey, bossKey)
  local t = J.Tactic(raidKey, bossKey)
  local out = {}
  if not t then return out end
  if #t.phases > 0 then out[#out + 1] = table.concat(t.phases, " · ") end
  for _, key in ipairs({ "tank", "heal", "melee", "ranged" }) do
    local b = t.blocks[key]
    if b and b.lines[1] then out[#out + 1] = ns.L("%s :", J.RoleLabel(key)) .. " " .. b.lines[1] end
  end
  while #out > 5 do out[#out] = nil end
  return out
end

-- Annonce : le chef et ses assistants (le raid d'essai aussi), jamais pendant une rencontre. Chaque ligne part au chat de
-- raid, coupée en morceaux de 250 (RA.Say) ; raid d'essai : dans ta fenêtre de chat, marquée « [essai] ».
function J.CanAnnounce()
  local S = ns.Strat
  return S and S.CanEdit and S.CanEdit() and true or false
end
function J.Announce(raidKey, bossKey)
  local S = ns.Strat
  if not J.CanAnnounce() or (S.InEncounter and S.InEncounter()) then return false end
  local lines = J.Summary(raidKey, bossKey)
  if #lines == 0 then return false end
  for _, line in ipairs(lines) do ns.Raid.Say(line) end
  return true
end

-- Verrou du jeu (kills repris sans date : jamais « ce soir » ; la remise à zéro est celle que dit le jeu, sinon mercredi 5 h) : à l'entrée dans le raid, cocher les boss que GetSavedInstanceEncounterInfo dit tués. Seulement si les
-- trois fonctions existent ; une valeur illisible ou une erreur n'arrête rien.
function J.SyncSaved(raidKey)
  if not (GetNumSavedInstances and GetSavedInstanceInfo and GetSavedInstanceEncounterInfo) then return end
  local raid = J.Raid(raidKey)
  if not raid then return end
  local okN, count = pcall(GetNumSavedInstances)
  if not okN or ns.secret(count) or type(count) ~= "number" then return end
  for i = 1, count do
    local ok, name, _, resetSecs, _, locked, _, _, _, _, _, numEncounters = pcall(GetSavedInstanceInfo, i)
    if ok and not ns.secret(name) and not ns.secret(locked) and not ns.secret(numEncounters) and locked
      and type(name) == "string" and norm(name) == norm(raid.name) and type(numEncounters) == "number" then
      if not ns.secret(resetSecs) and type(resetSecs) == "number" and resetSecs > 0 then
        run(raidKey, true).resetAt = ns.Now() + resetSecs
      end
      for e = 1, numEncounters do
        local ok2, bossName, _, isKilled = pcall(GetSavedInstanceEncounterInfo, i, e)
        if ok2 and not ns.secret(bossName) and not ns.secret(isKilled) and isKilled then
          local bossKey = J.Match(raidKey, nil, bossName)
          if bossKey and not J.Killed(raidKey, bossKey) then J.Kill(raidKey, bossKey, nil, true) end
        end
      end
    end
  end
end

-- Événements --------------------------------------------------------------------------------------------------------
-- Fin de rencontre : réussie, le boss est tué ; ratée, un essai de plus. Seulement dans un raid du Journal et pour un boss
-- qu'il connaît (ENCOUNTER_END est dans ns.secretOk : on vérifie nous-mêmes les valeurs).
ns.on("ENCOUNTER_END", function(id, name, _, _, success)
  ns.safe(LABEL, function()
    if ns.secret(success) then return end
    local raidKey = J.Here()
    if not raidKey then return end
    local bossKey = J.Match(raidKey, id, name)
    if not bossKey then return end
    if success == 1 or success == true then J.Kill(raidKey, bossKey) else J.Try(raidKey, bossKey) end
  end)
end)
ns.on("PLAYER_ENTERING_WORLD", function()
  ns.safe(LABEL, function()
    J.ResetIfDue(ns.Now())
    local raidKey = J.Here()
    if raidKey then J.SyncSaved(raidKey) end
    J.Notify()
  end)
end)

-- Partage entre joueurs (Share.lua, seconde instance ns.ShareJ : le bloc FRJ, à côté du bloc FRG de Group.lua) ---------------
-- Mêmes règles que la guilde : annoncé, demandé, reçu par morceaux, puis appliqué seulement si la signature du site est
-- vraie ET qu'un de mes persos est dans la ligne M (Share.lua : « mine »). Ce que j'offre aux autres : les textes signés
-- gardés par J.Load (block.text) ; un bloc sans ligne Z n'est jamais annoncé. L'option « Partager les données du site… »
-- est la même. Le bloc passe par J.Load (« strictement plus récent » et rafraîchissement des écrans comme au collage).
local ShJ = ns.ShareJ
local G = ns.Group
if ShJ and ShJ.Setup and G and G.ShareCommon then
  local cfg = {
    kind = "FRJ",
    blocks = function()
      local out = {}
      local store = ForeverRosterDB and ForeverRosterDB.journal
      for id, block in pairs(type(store) == "table" and store or {}) do
        if type(block) == "table" then out[tostring(id)] = { at = tonumber(block.at) or 0, text = block.text } end
      end
      return out
    end,
    apply = function(text, sender, dist)
      local taken = J.Load(text, "partage", G.ShareCommon.display(sender)) -- le prénom, comme pour le bloc de la guilde
      if taken < 1 then return false end
      if G.ShareSoon then G.ShareSoon(dist == "RAID" and "GUILD" or "RAID", 2, 6) end -- relais sur l'autre canal
      return true
    end,
    -- Pas en même temps que le bloc de la guilde du même joueur : celui-ci d'abord (Share.lua, askWhenFree)
    busy = function(sender) return ns.Share ~= nil and ns.Share.Busy ~= nil and ns.Share.Busy(sender) end,
  }
  for k, v in pairs(G.ShareCommon) do cfg[k] = v end
  ShJ.Setup(cfg)
end
