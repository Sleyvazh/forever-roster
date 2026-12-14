-- Notes de strat (1.9.0) : les fiches de boss du raid en cours (lignes F, T et D du site), retouches comprises, ce que
-- chacun doit faire (sa place dans une rotation), la fiche affichée (rencontre, boss ciblé, choix du chef), la retouche
-- par le chef et ses assistants, l'annonce et les chuchotements. Mécanisme commun avec les soins : RaidDocs.lua.
-- Messages (préfixe FRoster) : NR (retouche : texte de lignes « F;<n>;<rencontre>;<PNJ>;<nom> »,
-- « T;<n>;<intitulé>;<persos>;<consigne>;<o> » et « D;<n>;<rappel> »), NB (fiche montrée à tout le raid), NQ (demande).
-- Rien d'affichage ici : StratUI.lua s'en sert.
local _, ns = ...
local L = ns.L
local S = {}
ns.Strat = S

local MAX_ROWS, MAX_NAMES, MAX_STRAT = 12, 10, 3
local function RA() return ns.Raid end
local RD = ns.RaidDocs
local copy, norm = RD.copy, RD.norm
local function first(n) return ns.Group.First(n) end
local function same(a, b) return first(a) ~= "" and first(a) == first(b) end
local function me() return (ns.text(UnitName and UnitName("player")):match("^[^%-%s]+")) or "" end
-- Texte saisi en jeu : sans « ; », « | » ni retour à la ligne, coupé à max caractères (UTF-8)
local function clean(s, max) return ns.Format.cut((ns.text(s):gsub("[;|\r\n]", " ")), max) end
S.Clean = clean

--------------------------------------------------------------------------------------------------------------------
-- Fiches du raid en cours
--------------------------------------------------------------------------------------------------------------------
local function current()
  local d = RA().Current()
  if not d or not d.entry or not d.entry.raid then return nil end
  local docs = {}
  for n, s in pairs(d.bosses or {}) do docs[n] = s end
  return d.entry.raid.id, docs, d.entry.raid.time or 0
end
local function encode(docs)
  local out, list = {}, {}
  for n in pairs(docs) do list[#list + 1] = n end
  table.sort(list)
  for _, n in ipairs(list) do
    local s = docs[n]
    out[#out + 1] = table.concat({ "F", n, s.encounterId or "", table.concat(s.npcIds or {}, ","), clean(s.name, 60) }, ";")
    for _, r in ipairs(s.rows or {}) do
      local names = {}
      for _, x in ipairs(r.names) do names[#names + 1] = clean(x, 40) end
      out[#out + 1] = table.concat({ "T", n, clean(r.label, 40), table.concat(names, ","), clean(r.text, 120), r.ordered and "o" or "" }, ";")
    end
    for _, x in ipairs(s.strat or {}) do if x ~= "" then out[#out + 1] = table.concat({ "D", n, clean(x, 100) }, ";") end end
  end
  return table.concat(out, "\n")
end
local function decode(text)
  local got, last = {}, nil
  for line in text:gmatch("[^\n]+") do
    local f = ns.Format.split(line)
    local n = tonumber(f[2])
    if f[1] == "F" then
      if n and n >= 1 then
        last = { n = n, name = ns.Format.cut(f[5], 60), encounterId = tonumber(f[3]), npcIds = {}, rows = {}, strat = {} }
        for x in ns.text(f[4]):gmatch("%d+") do last.npcIds[#last.npcIds + 1] = tonumber(x) end
        got[n] = last
      else last = nil end
    elseif f[1] == "T" and last and n == last.n and #last.rows < MAX_ROWS then
      last.rows[#last.rows + 1] = ns.Format.TaskRow(f, 3)
    elseif f[1] == "D" and last and n == last.n and #last.strat < MAX_STRAT then
      last.strat[#last.strat + 1] = ns.Format.cut(f[3], 100)
    end
  end
  return got
end
local function keyOf(s) return norm(s and s.name) end
local D = RD.New({
  label = "strat", codes = { edit = "NR", pick = "NB", ask = "NQ" }, store = "stratEdits",
  site = current, keyOf = keyOf,
  bossOf = function(_, s) return { name = s.name, encounterId = s.encounterId, npcIds = s.npcIds } end,
  fallback = function() return nil end,
  encode = encode, decode = decode,
  tooLong = function() return L["retouche trop longue : envoie-la en deux fois (moins de fiches à la fois)."] end,
})
S.OnChange, S.ResetSession, S.CanEdit, S.InEncounter = D.OnChange, D.ResetSession, D.CanEdit, D.InEncounter
S.Discard, S.Working, S.WorkDocs, S.SetLeaderPick, S.AskEdits, S.Pack = D.Discard, D.Working, D.WorkDocs, D.SetLeaderPick, D.AskEdits, D.Pack
-- Fiches du raid en cours, retouches comprises, boss vides compris : raidId, { [n] = fiche }, heure du raid, { [clé] = n }
S.Docs = D.Docs
-- Fiche affichée : rencontre en cours, boss ciblé (gardé ensuite), choix du chef ; nil sinon
S.Shown = D.Shown
local function hasContent(s)
  if #(s.rows or {}) > 0 then return true end
  for _, x in ipairs(s.strat or {}) do if x ~= "" then return true end end
  return false
end
S.HasContent = hasContent
-- Fiches à montrer (des lignes ou un rappel), triées par nom
function S.Sheets()
  local _, docs = D.Docs()
  local out = {}
  for _, s in pairs(docs or {}) do if hasContent(s) then out[#out + 1] = s end end
  table.sort(out, function(a, b) return (a.name or "") < (b.name or "") end)
  return out
end

--------------------------------------------------------------------------------------------------------------------
-- Ce que chacun doit faire
--------------------------------------------------------------------------------------------------------------------
-- Rang dans une rotation, dans la langue de l'interface : 1er, 2e… ; 1st, 2nd, 3rd, 4th, 11th, 21st…
function S.Ordinal(n)
  if ns.Lang() == "fr" then return n == 1 and "1er" or (n .. "e") end -- nolocale
  local teen = n % 100 >= 11 and n % 100 <= 13
  local suffix = (not teen and ({ [1] = "st", [2] = "nd", [3] = "rd" })[n % 10]) or "th" -- nolocale
  return n .. suffix
end
-- Mes tâches sur une fiche : { label, text, place, count, before, after } (place et voisins si la ligne est dans l'ordre)
function S.Tasks(sheet, who)
  who = who or me()
  local out = {}
  for _, r in ipairs(sheet and sheet.rows or {}) do
    for i, x in ipairs(r.names) do
      if same(x, who) then
        local t = { label = r.label ~= "" and r.label or L["ta tâche"], text = r.text }
        if r.ordered then t.place, t.count, t.before, t.after = i, #r.names, r.names[i - 1], r.names[i + 1] end
        out[#out + 1] = t
        break
      end
    end
  end
  return out
end
-- « Kick : 2e (après Gorrak, puis Kaelis) » ; l'intitulé seul hors rotation
function S.TaskText(t)
  if not t.place then return t.label end
  local s = L("%s : %s", t.label, S.Ordinal(t.place))
  if t.before and t.after then return L("%s (après %s, puis %s)", s, t.before, t.after) end
  if t.before then return L("%s (après %s)", s, t.before) end
  if t.after then return L("%s (puis %s)", s, t.after) end
  return s
end
-- Lignes de la fiche entière : { label, value } (rotation numérotée), puis le rappel
function S.Lines(sheet)
  local out = {}
  for _, r in ipairs(sheet.rows or {}) do
    local who = {}
    for i, x in ipairs(r.names) do who[#who + 1] = r.ordered and (i .. " " .. x) or x end
    local value = table.concat(who, ", ")
    if r.text ~= "" then value = value ~= "" and (value .. " (" .. r.text .. ")") or r.text end
    out[#out + 1] = { label = r.label, value = value }
  end
  for _, x in ipairs(sheet.strat or {}) do if x ~= "" then out[#out + 1] = { label = "", value = x, strat = true } end end
  return out
end

--------------------------------------------------------------------------------------------------------------------
-- Retouche (chef et assistants)
--------------------------------------------------------------------------------------------------------------------
-- Copie de travail de la fiche n (nil sans droit)
function S.Edit(n)
  if not D.CanEdit() then return nil end
  local w, docs = D.Work()
  if not w then return nil end
  if not w.docs[n] then
    if not docs[n] then return nil end
    w.docs[n] = copy(docs[n])
    w.docs[n].strat = w.docs[n].strat or {}
    w.original[n] = copy(w.docs[n])
  end
  return w.docs[n]
end
local function rowOf(n, row)
  local s = S.Edit(n)
  return s and s.rows[row], s
end
local function done() D.Changed() return true end
function S.AddRow(n)
  local s = S.Edit(n)
  if not s or #s.rows >= MAX_ROWS then return nil end
  s.rows[#s.rows + 1] = { label = "", names = {}, text = "", ordered = false }
  D.Changed()
  return #s.rows
end
function S.AddName(n, row, name)
  local r = rowOf(n, row)
  if not r or #r.names >= MAX_NAMES then return false end
  for _, x in ipairs(r.names) do if same(x, name) then return false end end
  r.names[#r.names + 1] = clean(name, 40)
  return done()
end
function S.RemoveName(n, row, name)
  local r = rowOf(n, row)
  if not r then return false end
  for i = #r.names, 1, -1 do if same(r.names[i], name) then table.remove(r.names, i) end end
  return done()
end
-- Un perso avance (dir -1) ou recule (dir 1) d'une place dans la ligne
function S.Move(n, row, name, dir)
  local r = rowOf(n, row)
  if not r then return false end
  for i, x in ipairs(r.names) do
    if same(x, name) then
      local j = i + dir
      if j < 1 or j > #r.names then return false end
      r.names[i], r.names[j] = r.names[j], r.names[i]
      return done()
    end
  end
  return false
end
function S.SetOrdered(n, row, on) local r = rowOf(n, row) if not r then return false end r.ordered = on and true or false return done() end
function S.SetLabel(n, row, text) local r = rowOf(n, row) if not r then return false end r.label = clean(text, 40) return done() end
function S.SetText(n, row, text) local r = rowOf(n, row) if not r then return false end r.text = clean(text, 120) return done() end
function S.SetStrat(n, i, text)
  local s = S.Edit(n)
  if not s or i < 1 or i > MAX_STRAT then return false end
  for j = #s.strat + 1, i - 1 do s.strat[j] = "" end
  s.strat[i] = clean(text, 100)
  while #s.strat > 0 and s.strat[#s.strat] == "" do s.strat[#s.strat] = nil end
  return done()
end
-- Un absent remplacé dans toutes les fiches où il figure (déjà dans la ligne : simplement retiré)
function S.Replace(absent, who)
  local _, docs = D.Docs()
  local touched = 0
  for n, s in pairs(docs or {}) do
    local found = false
    for _, r in ipairs(s.rows or {}) do for _, x in ipairs(r.names) do if same(x, absent) then found = true end end end
    if found then
      local e = S.Edit(n)
      if not e then return 0 end
      for _, r in ipairs(e.rows) do
        local already = false
        for _, x in ipairs(r.names) do if same(x, who) then already = true end end
        for i = #r.names, 1, -1 do
          if same(r.names[i], absent) then if already then table.remove(r.names, i) else r.names[i] = clean(who, 40) end end
        end
      end
      touched = touched + 1
    end
  end
  D.Changed()
  return touched
end
-- Parties d'une fiche, en texte, pour compter et repérer les changements : « ligne|partie » = valeur
local function parts(s)
  local out = {}
  for i, r in ipairs(s and s.rows or {}) do
    out[i .. "|label"] = r.label
    out[i .. "|text"] = r.text
    out[i .. "|names"] = table.concat(r.names, ",")
    out[i .. "|ordered"] = r.ordered and "o" or ""
  end
  for i = 1, MAX_STRAT do out["strat|" .. i] = (s and s.strat or {})[i] or "" end
  return out
end
local function differences(a, b)
  local x, y, count = parts(a), parts(b), 0
  for k, v in pairs(x) do if y[k] ~= v then count = count + 1 end end
  for k in pairs(y) do if x[k] == nil then count = count + 1 end end
  return count
end
local function key(row, part) return row == "strat" and ("strat|" .. part) or (row .. "|" .. part) end
function S.IsChanged(n, row, part)
  local w = D.Session().work
  if not (w and w.docs[n]) then return false end
  local k = key(row, part)
  return parts(w.docs[n])[k] ~= parts(w.original[n])[k]
end
function S.Pending()
  local w = D.Session().work
  if not w then return 0 end
  local count = 0
  for n, s in pairs(w.docs) do count = count + differences(w.original[n], s) end
  return count
end
-- Envoie au raid les fiches vraiment changées ; elles s'appliquent aussitôt chez moi
function S.Send() return D.Send(function(a, b) return differences(a, b) > 0 end) end

--------------------------------------------------------------------------------------------------------------------
-- Annonce au chat et chuchotements (pour ceux qui n'ont pas l'addon)
--------------------------------------------------------------------------------------------------------------------
function S.AnnounceText(n)
  local _, docs = D.Docs()
  local s = docs and docs[n]
  if not s then return nil end
  local out = { L["Strat"] .. " · " .. s.name }
  for _, l in ipairs(S.Lines(s)) do out[#out + 1] = (l.label ~= "" and (L("%s :", l.label) .. " ") or "") .. l.value end
  return table.concat(out, " · ")
end
-- { [prénom] = texte } pour les joueurs du raid sans l'addon (pas de réponse de version) qui ont une tâche
function S.WhisperTexts(n)
  local _, docs = D.Docs()
  local s = docs and docs[n]
  local out = {}
  if not s then return out end
  local seen = {}
  for _, r in ipairs(s.rows or {}) do
    for _, who in ipairs(r.names) do
      local k = first(who)
      if not seen[k] then
        seen[k] = true
        local hasAddon = false
        for name in pairs(RA().versions or {}) do if first(name) == k then hasAddon = true end end
        if not hasAddon and not same(who, me()) and (RA().test or RD.RankOf(who) ~= nil) then
          local texts = {}
          for _, t in ipairs(S.Tasks(s, who)) do texts[#texts + 1] = S.TaskText(t) end
          if #texts > 0 then out[who] = L("Strat · %s : %s", s.name, table.concat(texts, " · ")) end
        end
      end
    end
  end
  return out
end
function S.Announce(n)
  local text = S.AnnounceText(n)
  if not text or D.InEncounter() then return false end
  RA().Say(text)
  return true
end
-- Demande les versions, attend 3 s, puis chuchote à chacun sa tâche
function S.Whisper(n)
  if D.InEncounter() then return false end
  if not RA().test then RA().AskVersions(true) end
  C_Timer.After(RA().test and 0 or 3, function()
    for name, text in pairs(S.WhisperTexts(n)) do
      if RA().test or not SendChatMessage then ns.print("|cffece7d8" .. L["[essai]"] .. "|r " .. name .. " · " .. text)
      else for _, part in ipairs(RA().Chunks(text, 250)) do SendChatMessage(part, "WHISPER", nil, RA().WhisperName(name)) end end
    end
  end)
  return true
end
