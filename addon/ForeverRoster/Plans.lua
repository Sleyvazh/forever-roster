-- Plan de salle du Journal (1.12.0) : le plan de chaque boss du raid en cours (lignes P et Q du bloc FRJ du site), ma place,
-- la retouche des joueurs d'une position par le chef et ses assistants, l'annonce et les chuchotements. Troisième type de
-- RaidDocs.lua (avec les soins et la strat). Rien d'affichage ici : l'écran du Journal s'en sert.
-- En jeu on ne change que les JOUEURS d'une position ; marqueur, nom, rôle et place viennent toujours du site : une retouche
-- reçue qui en change d'autres n'est appliquée que pour les joueurs, position par marqueur.
-- Messages (préfixe FRoster) : PR;<raid8>;<version>;<i>;<k>;<morceau> (k morceaux d'un texte de lignes
-- « P;<n>;<clé du boss>;<version> » et « Q;<n>;<marqueur>;<rôle>;<x>;<y>;<nom>;<prénoms,> » : les lignes P et Q du bloc sans le champ
-- raid), PB (plan montré à tout le raid), PQ;<raid8>;<ma version la plus récente> (arrivée en cours de soirée).
-- Les retouches sont gardées dans ForeverRosterDB.planEdits[raidId].docs, repérées par la clé du boss.
local _, ns = ...
local L = ns.L
local P = {}
ns.Plans = P

local MAX_POSITIONS, MAX_NAMES = 8, 10
local function RA() return ns.Raid end
local RD = ns.RaidDocs
local copy, norm = RD.copy, RD.norm
local function first(n) return ns.Group.First(n) end
local function same(a, b) return first(a) ~= "" and first(a) == first(b) end
local function me() return (ns.text(UnitName and UnitName("player")):match("^[^%-%s]+")) or "" end
-- Prénom d'un joueur tel qu'il est écrit dans un plan : sans nom de famille ni royaume
local function short(name) return (ns.text(name):gsub("^%s+", ""):match("^[^%-%s]+")) or "" end
-- Texte d'un champ de la retouche : sans « ; », « | », « , » ni retour à la ligne
local function clean(s, max) return ns.Format.cut((ns.text(s):gsub("[;|,\r\n]", " ")), max) end

--------------------------------------------------------------------------------------------------------------------
-- Plans du raid en cours
--------------------------------------------------------------------------------------------------------------------
local function keyOf(p) return norm(p and p.boss) end
-- Plans du site pour le raid en cours : raidId, { [n] = plan }, heure du raid
local function current()
  local d = RA().Current()
  if not d or not d.entry or not d.entry.raid or not d.entry.raid.id then return nil end
  local id = d.entry.raid.id
  local byN = ns.Journal.Data().plans[id]
  if type(byN) ~= "table" then return nil end
  local plans = {}
  for n, p in pairs(byN) do
    if type(n) == "number" and type(p) == "table" and type(p.boss) == "string" and type(p.positions) == "table" then plans[n] = p end
  end
  if not next(plans) then return nil end
  return id, plans, d.entry.raid.time or 0
end
local function siteByKey(k)
  local _, plans = current()
  for _, p in pairs(plans or {}) do if keyOf(p) == k then return p end end
  return nil
end
-- Le plan du site, ses joueurs remplacés par ceux d'une retouche (positions repérées par leur marqueur ; une position que la
-- retouche n'a pas garde ses joueurs du site)
local function overlay(base, edit)
  local out = copy(base)
  out.version = edit.version
  for _, pos in ipairs(out.positions) do
    for _, e in ipairs(edit.positions or {}) do
      if e.marker == pos.marker then pos.names = copy(e.names or {}) break end
    end
  end
  return out
end

-- Texte d'une retouche : les lignes P et Q du bloc, sans le champ <raid>
local function encode(docs)
  local out, list = {}, {}
  for n in pairs(docs) do list[#list + 1] = n end
  table.sort(list)
  for _, n in ipairs(list) do
    local p = docs[n]
    out[#out + 1] = table.concat({ "P", n, clean(p.boss, 80), p.version or 0 }, ";")
    for _, q in ipairs(p.positions) do
      local who = {}
      for _, x in ipairs(q.names) do who[#who + 1] = clean(x, 40) end
      out[#out + 1] = table.concat({ "Q", n, q.marker, q.role, q.x, q.y, clean(q.name, 24), table.concat(who, ",") }, ";")
    end
  end
  return table.concat(out, "\n")
end
-- Retouche reçue : { [n] = plan } lu comme le bloc du site (lignes illisibles sautées, Q sans son P sautée, 8 positions au plus,
-- un marqueur une seule fois), puis ramené au plan du site : seuls les joueurs de la retouche comptent. Un boss sans plan du site
-- est ignoré.
local function decode(text)
  local read, last = {}, nil
  for line in text:gmatch("[^\n]+") do
    local f = ns.Format.split(line)
    local n = tonumber(f[2])
    if f[1] == "P" then
      local boss, version = ns.Format.cut(f[3], 80), tonumber(f[4])
      if n and boss ~= "" and version then
        last = { n = n, boss = boss, version = version, positions = {} }
        read[n] = last
      else last = nil end
    elseif f[1] == "Q" and last and n == last.n and #last.positions < MAX_POSITIONS then
      local pos = ns.Format.PlanPosition(f, 3)
      local taken = false
      for _, q in ipairs(last.positions) do if pos and q.marker == pos.marker then taken = true end end
      if pos and not taken then last.positions[#last.positions + 1] = pos end
    end
  end
  local got = {}
  for n, p in pairs(read) do
    local base = siteByKey(keyOf(p))
    if base then got[n] = overlay(base, p) end
  end
  return got
end

local D = RD.New({
  label = "plans", codes = { edit = "PR", pick = "PB", ask = "PQ" }, store = "planEdits",
  site = current, keyOf = keyOf,
  bossOf = function(_, p)
    local raidKey = ns.text(p.boss):match("^([^:]+):")
    local b = raidKey and ns.Journal.Boss(raidKey, p.boss)
    return { name = b and b.name or p.boss, encounterId = b and b.encounterId, npcIds = b and b.npcIds }
  end,
  fallback = function() return nil end,
  encode = encode, decode = decode,
  tooLong = function() return L["retouche trop longue : envoie-la en deux fois (moins de plans à la fois)."] end,
})
P.OnChange, P.ResetSession, P.CanEdit, P.InEncounter = D.OnChange, D.ResetSession, D.CanEdit, D.InEncounter
P.Working, P.AskEdits, P.Pack = D.Working, D.AskEdits, D.Pack

-- Plans du raid en cours, retouches comprises : raidId, { [n] = plan }, heure du raid, { [clé] = n }
P.Docs = D.Docs
-- Numéro du plan d'un boss (clé du Journal, « ony:onyxia ») ; nil sans plan
function P.For(bossKey)
  local _, _, _, byKey = D.Docs()
  return byKey and byKey[norm(bossKey)] or nil
end
-- Le plan n : { boss, version, positions = { { marker, role, x, y, name, names } } } ; nil sans plan. Place, nom et rôle sont
-- toujours ceux du site ; les joueurs, ceux de la retouche quand elle est plus récente.
function P.Doc(n)
  local _, docs = D.Docs()
  local d = docs and docs[n]
  if not d then return nil end
  local base = siteByKey(keyOf(d))
  if base and base ~= d then return overlay(base, d) end
  return d
end
-- Qui a envoyé le plan n du raid et quand, quand il s'agit d'une retouche du raid : { at = heure d'envoi, by = prénom ou nil (retouche
-- gardée avant que le prénom soit noté) } ; nil pour le plan du site
function P.Retouch(n)
  local _, docs = D.Docs()
  local d = docs and docs[n]
  if not d then return nil end
  local base = siteByKey(keyOf(d))
  if base and base == d then return nil end
  local by = type(d.by) == "string" and ns.Format.cut(ns.Format.txt(d.by, 48), 24) or ""
  return { at = d.version, by = by ~= "" and by or nil }
end
-- Ma position dans le plan n (mon prénom, « prénom + nom » accepté) ; nil si je n'y suis pas
function P.Mine(n, who)
  local d = P.Doc(n)
  who = who or me()
  for _, pos in ipairs(d and d.positions or {}) do
    for _, x in ipairs(pos.names) do if same(x, who) then return pos end end
  end
  return nil
end

--------------------------------------------------------------------------------------------------------------------
-- Retouche (chef et assistants) : les joueurs d'une position
--------------------------------------------------------------------------------------------------------------------
-- Position (marqueur) de chaque joueur d'un plan : { [prénom] = "1,3" }, pour compter les changements
local function places(plan)
  local out = {}
  for _, pos in ipairs(plan and plan.positions or {}) do
    for _, x in ipairs(pos.names) do local k = first(x) out[k] = (out[k] and (out[k] .. ",") or "") .. pos.marker end
  end
  return out
end
local function differences(a, b)
  local x, y, count = places(a), places(b), 0
  for k, v in pairs(x) do if y[k] ~= v then count = count + 1 end end
  for k in pairs(y) do if x[k] == nil then count = count + 1 end end
  return count
end
-- La copie de travail du plan n ne diffère plus du plan reçu (déplacement sur place, aller-retour, croix sur un absent) : elle
-- est retirée, pour que le volet montre de nouveau le plan reçu (et une retouche qui arrive ensuite)
local function prune(n)
  local w = D.Session().work
  if w and w.docs[n] and differences(w.original[n], w.docs[n]) == 0 then w.docs[n], w.original[n] = nil, nil end
end
-- Copie de travail du plan n (nil sans droit ni plan)
local function edit(n)
  if not D.CanEdit() then return nil end
  local w = D.Work()
  if not w then return nil end
  if not w.docs[n] then
    local d = P.Doc(n)
    if not d then return nil end
    w.docs[n] = copy(d)
    w.original[n] = copy(d)
  end
  return w.docs[n]
end
local function positionOf(plan, marker)
  for _, pos in ipairs(plan.positions) do if pos.marker == marker then return pos end end
  return nil
end
local function dropFrom(pos, name)
  local removed = false
  for i = #pos.names, 1, -1 do if same(pos.names[i], name) then table.remove(pos.names, i) removed = true end end
  return removed
end
-- Le joueur quitte sa position pour celle du marqueur (10 joueurs au plus) ; faux sans droit, sans position ou si elle est pleine
function P.Move(n, name, marker)
  name = short(name)
  if name == "" then return false end
  if not D.CanEdit() then return false end
  -- Tout est vérifié sur le plan montré (copie de travail ou reçu) AVANT de créer la copie de travail : un refus n'en laisse pas
  -- une vide, qui grisait Annuler et Envoyer et cachait les retouches reçues ensuite
  local shown = D.Working(n) or P.Doc(n)
  local at = shown and positionOf(shown, tonumber(marker))
  if not at then return false end
  local already = false
  for _, x in ipairs(at.names) do if same(x, name) then already = true end end
  if not already and #at.names >= MAX_NAMES then return false end
  local plan = edit(n)
  local to = plan and positionOf(plan, tonumber(marker))
  if not to then return false end
  for _, pos in ipairs(plan.positions) do if pos ~= to then dropFrom(pos, name) end end
  if not already then to.names[#to.names + 1] = name end
  prune(n)
  D.Changed()
  return true
end
-- Le joueur n'est plus dans aucune position ; faux sans droit, ou s'il n'y était pas
function P.Remove(n, name)
  local plan = edit(n)
  if not plan then return false end
  local removed = false
  for _, pos in ipairs(plan.positions) do if dropFrom(pos, name) then removed = true end end
  prune(n)
  if removed then D.Changed() end
  return removed
end
-- Abandonne les changements pas envoyés (avec n, ceux du plan n seulement)
function P.Discard(n) return D.Discard(n) end
-- Nombre de joueurs dont la position a changé, dans les plans retouchés pas encore envoyés ; avec n, dans le plan n seulement
function P.Pending(n)
  local w = D.Session().work
  if not w then return 0 end
  local count = 0
  for k, p in pairs(w.docs) do
    if n == nil or k == n then count = count + differences(w.original[k], p) end
  end
  return count
end
-- Envoie au raid les plans vraiment changés (avec n, le plan n seulement) ; ils s'appliquent aussitôt chez moi (mis en file pendant
-- un combat de boss)
function P.Send(n) return D.Send(function(a, b) return differences(a, b) > 0 end, n) end

--------------------------------------------------------------------------------------------------------------------
-- Annonce au chat et chuchotements (pour ceux qui n'ont pas l'addon)
--------------------------------------------------------------------------------------------------------------------
local function icon(marker) return "{rt" .. marker .. "}" end
-- Une ligne par position : « {rt1} Tank : Gorrak, Brakka » (icône du jeu, nom, prénoms) ; nil sans plan
function P.AnnounceText(n)
  local d = P.Doc(n)
  if not d then return nil end
  local out = {}
  for _, pos in ipairs(d.positions) do
    local who = table.concat(pos.names, ", ")
    local line
    if pos.name ~= "" and who ~= "" then line = L("%s : %s", pos.name, who) else line = pos.name ~= "" and pos.name or who end
    out[#out + 1] = icon(pos.marker) .. (line ~= "" and (" " .. line) or "")
  end
  return out
end
function P.Announce(n)
  local lines = P.AnnounceText(n)
  if not lines or #lines == 0 or D.InEncounter() then return false end
  for _, line in ipairs(lines) do RA().Say(line) end
  return true
end
-- { [prénom] = texte } : les joueurs du plan, dans le raid, sans l'addon (pas de réponse de version)
function P.WhisperTexts(n)
  local d = P.Doc(n)
  local out = {}
  if not d then return out end
  for _, pos in ipairs(d.positions) do
    for _, who in ipairs(pos.names) do
      local k = first(who)
      local hasAddon = false
      for name in pairs(RA().versions or {}) do if first(name) == k then hasAddon = true end end
      if not hasAddon and not same(who, me()) and (RA().test or RD.RankOf(who) ~= nil) then
        local text = L("Ta place : %s %s", icon(pos.marker), pos.name)
        out[who] = out[who] and (out[who] .. " · " .. text) or text
      end
    end
  end
  return out
end
-- Demande les versions, attend 3 s, puis chuchote à chacun sa place (raid d'essai : dans ta fenêtre seulement)
function P.Whisper(n)
  if D.InEncounter() then return false end
  if not RA().test then RA().AskVersions(true) end
  C_Timer.After(RA().test and 0 or 3, function()
    for name, text in pairs(P.WhisperTexts(n)) do
      if RA().test or not SendChatMessage then ns.print("|cffece7d8" .. L["[essai]"] .. "|r " .. name .. " · " .. text)
      else for _, part in ipairs(RA().Chunks(text, 250)) do SendChatMessage(part, "WHISPER", nil, RA().WhisperName(name)) end end
    end
  end)
  return true
end
