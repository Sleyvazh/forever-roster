-- Partage des données du site entre joueurs (guilde et raid), vérifiées par la signature du site.
-- Forever Roster 1.7.4 (décision de Flo du 12/11/2026) : l'ancien partage commun aux deux addons, plus le format
-- compressé (SHZ, plus bas). L'ancienne version, celle des joueurs restés en 1.7.3, est gardée pour les tests
-- (addon/tests/fixtures/Share-1.7.3.lua). Il ne connaît rien de Forever Roster : tout passe par l'adaptateur (Setup).
-- Un seul joueur colle « Copier pour le jeu » ; son addon annonce les groupes qu'il détient, et ceux qui ont une version
-- plus ancienne (ou rien) la demandent. Chaque bloc de groupe (RRG pour Roster, FRG pour Forever Roster) est signé par
-- le site (RSA-2048, PKCS#1 v1.5, SHA-256 : ns.Crypto.VerifyRSA, clés publiques dans ns.SITE_KEYS, SiteKey.lua).
-- Reçu, vérifié, plus récent que le mien et avec un de mes persos dans la ligne M : appliqué, de n'importe qui.
-- Tout le reste est ignoré. Un bloc sans signature (ancien site, pas de clé) n'est jamais partagé.
--
-- BRANCHEMENT (chaque addon, une fois, au chargement de ses fichiers ; rien n'est envoyé avant)
--   ns.Share.Setup{
--     kind    = "RRG" | "FRG",                      -- en-tête des blocs de groupe de l'addon
--     send    = function(msg, dist, target) end,     -- envoie un message d'addon (≤ 255 octets) avec le préfixe et la
--                                                    --   file de l'addon ; dist : "GUILD", "RAID" ou "WHISPER" (target :
--                                                    --   le nom de l'expéditeur tel que le jeu l'a donné, royaume compris)
--     blocks  = function() return { [groupe] = { at = n, text = texte } } end,
--                                                    --   groupes détenus : at = « généré le » du site (en-tête) ;
--                                                    --   text = le bloc tel que collé ou reçu (avec M et Z), nil s'il
--                                                    --   n'a pas de signature (seuls les blocs signés sont annoncés)
--     apply   = function(sharedText, sender, dist) return true end,
--                                                    --   remplace les données de ce groupe par le bloc reçu (vérifié) en
--                                                    --   gardant MES champs personnels (statut et perso par raid) ; garde
--                                                    --   sharedText comme texte signé du groupe (relayé ensuite) ; une
--                                                    --   erreur ou false : refusé ; sender : nom brut, comme reçu
--     mine    = function(names) return bool end,     -- un de mes persos est-il dans cette liste (ligne M) ?
--     notify  = function(text, info) end,            -- message au joueur, déjà traduit, une fois par bloc appliqué ;
--                                                    --   info = { group, name, sender, at, dist }
--     -- facultatifs :
--     enabled = function() return bool end,          -- option « Partager les données du site… » : coupée, ni annonce
--                                                    --   (SHV) ni envoi de données (SHD) ; la réception continue
--     display = function(name) return text end,      -- nom d'un joueur dans les messages et le journal (par défaut :
--                                                    --   tel quel ; Forever Roster : le prénom seul)
--     stamp   = function(at) return text end,        -- date affichée (par défaut : « 12/10 21:04 »)
--     -- format compressé (1.7.4), les trois ensemble ; sans eux, tout se passe comme avant (SHD seulement) :
--     pack    = function(text) return data end,      -- texte partagé compressé puis encodé pour le canal des addons
--                                                    --   (aucun octet nul) ; nil : pas de compression
--     unpack  = function(data) return text end,      -- l'inverse, avec une taille maximale (Sh.MAX_LEN) ; nil : illisible
--     sendBulk = function(msg, dist) end,            -- envoie un message SHZ (≤ 255 octets, octets quelconques sauf nul)
--                                                    --   sur les préfixes réservés au partage ; dist : "GUILD" ou "RAID"
--     zOn     = function() return bool end,          -- facultatif : faux si la compression n'est pas disponible (la
--                                                    --   bibliothèque n'a pas pu se charger) ; alors tout en clair
--   }
--   ns.Share.OnMessage(sender, msg, dist)  -- chaque message SHV, SHQ, SHD ou SHW reçu d'un AUTRE joueur (pas l'écho des
--                                          --   miens), avec son canal ("GUILD", "RAID", "WHISPER") ; sender : le nom
--                                          --   BRUT donné par le jeu (« Prénom-Royaume ») : les chuchotements (SHQ)
--                                          --   partent à ce nom, un prénom seul pouvant échouer ou toucher un homonyme
--                                          --   quand la guilde mêle plusieurs serveurs ; l'affichage passe par display
--   ns.Share.Announce(dist, later)         -- annonce mes blocs signés sur "GUILD" ou "RAID" ; à appeler : ~20-40 s
--                                          --   après la connexion (GUILD, si en guilde), juste après un collage ou des
--                                          --   données reçues (GUILD et RAID), à l'arrivée dans un raid et quand il
--                                          --   s'agrandit (RAID, later = true : un groupe déjà annoncé sur ce canal
--                                          --   il y a moins de 60 s, par moi ou un autre, est réannoncé à la fin de
--                                          --   ce délai). Renvoie le nombre de groupes annoncés.
--   ns.Share.Want(dist)                    -- demande « qui a les données du site ? » (SHW) sur "GUILD" ou "RAID" : à
--                                          --   appeler une fois par session, 25 à 45 s après la connexion (Forever Roster
--                                          --   seulement ; Roster comprend les SHW des autres, il n'en envoie pas)
--   ns.Share.Log(text) / Journal()         -- journal de la session (40 lignes en mémoire, { t = heure, text = texte },
--                                          --   du plus ancien au plus récent) : chaque étape du partage y écrit une ligne
--                                          --   déjà traduite, l'addon peut y ajouter les siennes (fenêtre /fr partage)
--   Autres : ns.Share.Jitter(a, b) (délai au hasard), ns.Share.Parse / Canonical / Verify / Status (lecture d'un
--   bloc), ns.Share.Chunks (découpage), ns.Share.State / Reset (tests).
--
-- MESSAGES (préfixe et file de chaque addon : Roster « RosterRT », Forever Roster « FRoster » ; ≤ 255 octets)
--   SHV;<kind>;<groupe>;<at>;<octets>     « je détiens ce groupe, généré le <at> » (canal GUILD ou RAID ; un bloc
--                                         signé seulement ; pas réannoncé sur un canal où la même version, ou une plus
--                                         récente, l'a été depuis moins de 60 s). Celui qui entend une version plus
--                                         ancienne que la sienne répond par sa propre annonce (1 à 5 s au hasard,
--                                         sauf si quelqu'un l'a fait entre-temps).
--   SHW;<kind>                            « qui a les données du site ? » (canal GUILD ou RAID), envoyé par un joueur qui
--                                         vient de se connecter, 25 à 45 s plus tard (Forever Roster seulement). Qui
--                                         l'entend (même kind), a le partage activé et détient au moins un bloc signé
--                                         annonce ses groupes (SHV) 1 à 5 s plus tard ; un groupe annoncé il y a moins de
--                                         60 s est réannoncé à la fin de ce délai. Un même expéditeur n'est écouté
--                                         qu'une fois par 5 min. On reçoit toujours ces demandes, partage activé ou non.
--   SHQ;<groupe>;<at>;<canal>             chuchoté à celui qui annonce : « envoie, j'ai <at> (0 : rien) », canal de
--                                         l'annonce entendue (GUILD ou RAID ; sans ce champ : celui de ma dernière
--                                         annonce). Seulement si l'annonce est plus récente que mes données ; sans
--                                         données, une fois par groupe et par session (de nouveau si rien n'est
--                                         arrivé en 120 s ; jamais pour un groupe dont je ne suis pas dans M) ; pas
--                                         pour une version déjà en route ni pour une version signée que l'addon n'a
--                                         pas su appliquer ; pas pour une date à plus d'un jour dans le futur.
--   SHV;<kind>;<groupe>;<at>;<len>;<e>    (1.7.5) <e> : empreinte des données sans leur date (Sh.Print : 8 caractères
--                                         hexadécimaux). La date d'un bloc est l'heure où le joueur l'a pris sur le
--                                         site : deux joueurs qui chargent les mêmes données à quelques secondes
--                                         d'écart ont deux « versions ». Même empreinte que la mienne : mêmes données,
--                                         je ne demande rien (annonce plus récente) et je ne réponds pas par mon
--                                         annonce (annonce plus ancienne). Une ancienne version ignore ce champ ; une
--                                         annonce sans empreinte (ou mal formée) se traite comme avant.
--   SHQ;<groupe>;<at>;<canal>;z           (1.7.4) le « z » final : « je lis le format compressé ». Une ancienne
--                                         version l'ignore et répond en clair (SHD).
--   SHZ;<groupe>;<at>;<i>;<n>;<morceau>   (1.7.4) morceau i sur n du même texte, compressé (deflate, LibDeflate) puis
--                                         encodé pour le canal des addons, sur les préfixes réservés au partage
--                                         (sendBulk) : 2 fois moins de messages, et plus vite. Diffusé à la place des
--                                         SHD quand tous les demandeurs entendus pendant le délai (0,5 à 3 s) lisent le
--                                         format compressé ; un seul demandeur en clair, et la diffusion se fait en
--                                         clair (tout le monde lit SHD). Une diffusion compressée ne compte pas pour
--                                         les anciennes versions : leur demande, même dans la minute, lance une
--                                         diffusion en clair. Réception : comme SHD (ordre libre), puis unpack ;
--                                         illisible : l'ancien format est redemandé, une fois par version. Après
--                                         Sh.Z_FAILS versions illisibles dans la session (un joueur qui en fabrique,
--                                         ou une compression fautive), le format compressé est coupé pour la session :
--                                         plus de « z » dans mes demandes, SHZ ignorés ; mes diffusions ne changent pas.
--   SHD;<groupe>;<at>;<i>;<n>;<morceau>   morceau i sur n du texte partagé (lignes canoniques, Z, END), diffusé une
--                                         fois sur le canal de l'annonce, 0,5 à 3 s au hasard après la demande ;
--                                         annulé si quelqu'un d'autre diffuse la même version (ou une plus récente)
--                                         sur ce canal ; une version au plus une fois par canal et par 60 s.
--   Réception : morceaux remis dans l'ordre (doublons ignorés ; 2 textes en cours par expéditeur), abandonnés 120 s
--   après le dernier reçu ; puis : plus récent que le mien, un de mes persos dans M, clé connue et signature valide sur
--   le texte canonique, sinon ignoré. Un refus n'est retenu que pour un texte à la signature valide : un texte forgé
--   ne fait pas ignorer la vraie version (même groupe, même date) arrivée ensuite.
--
-- TEXTE CANONIQUE (ce que le site signe ; docs/addon-format.md) : lignes du bloc, de l'en-tête à END, sans la ligne Z
-- ni END ; \r retirés, espaces et tabulations retirés au début et à la fin, lignes vides omises ; champs personnels
-- vidés (lignes R : champs 7 et 8 en RRG, 5 et 6 en FRG, le champ 1 étant « R » ; séparateurs gardés) ; lignes jointes
-- par \n, sans \n final. Le texte partagé = texte canonique, ligne Z, ligne END : rien d'autre n'arrive à apply.
local _, ns = ...

-- FABRIQUE (Journal de raid, 1.12.0) : tout ce qui suit est écrit une fois pour chaque sorte de bloc signé. Build("FRG")
-- est ns.Share, comme avant ; Build("FRJ", ns.Share) est ns.ShareJ, le bloc du Journal, avec sa propre session (annonces,
-- demandes, morceaux en cours, refus) et son propre Setup. Les deux partagent le même préfixe d'addon, la même file de
-- fond et le même hasard ; ce qui les sépare sur le fil :
--   - SHV et SHW portent la sorte : l'autre instance les ignore ;
--   - SHQ, SHD et SHZ n'ont pas de sorte, et un groupe du Journal a le même identifiant que celui de la guilde : sur le
--     fil, le groupe du Journal est écrit « j:<groupe> » (Sh.WIRE) ; une instance ne lit que ses propres jetons. Une
--     ancienne version, qui lit tout jeton comme un groupe, n'y trouve aucun de ses groupes : rien n'est appliqué, et
--     ses échanges du bloc de la guilde ne bougent pas.
-- Le corps de la fabrique n'est pas indenté (le fichier garde ses lignes d'avant).
--------------------------------------------------------------------------------------------------------------------
local function now() return (GetTime and GetTime()) or (time and time()) or os.time() end
local function wall() return (time and time()) or os.time() end -- heure Unix (dates du site)
local function after(sec, fn)
  if C_Timer and C_Timer.After then C_Timer.After(math.max(0, sec), fn) else fn() end
end

-- Hasard propre (générateur de Park-Miller) : n'use pas math.random, partagé avec le reste du jeu ; une seule suite pour
-- les deux instances (deux suites au même départ feraient attendre les mêmes délais)
local seed
local function lcg()
  if not seed then seed = math.floor((now() * 1000 + ((time and time()) or 0)) % 2147483646) + 1 end
  seed = (seed * 16807) % 2147483647
  return seed / 2147483647
end

local WIRE = { FRG = "", FRJ = "j:" } -- préfixe du groupe dans SHQ, SHD et SHZ

local function build(kind0, parent)
local Sh = {}
Sh.KIND = kind0
Sh.WIRE = WIRE[kind0]
-- Le groupe d'un jeton de SHQ, SHD ou SHZ, ou nil si ce n'est pas un groupe de cette instance
local function unwire(token)
  if not token then return nil end
  if Sh.WIRE == "" then return token:sub(1, 2) ~= WIRE.FRJ and token or nil end
  if token:sub(1, #Sh.WIRE) ~= Sh.WIRE or #token == #Sh.WIRE then return nil end
  return token:sub(#Sh.WIRE + 1)
end

Sh.QUIET = 60        -- s : une version déjà annoncée ou diffusée sur un canal ne l'est plus pendant ce temps
Sh.TIMEOUT = 120     -- s sans nouveau morceau : texte incomplet abandonné ; demande sans réponse renouvelable
Sh.MAX_MSG = 255     -- octets au plus d'un message d'addon
Sh.MAX_LEN = 60000   -- octets au plus d'un texte partagé
Sh.MAX_PARTS = 400   -- morceaux au plus d'un texte partagé
Sh.MAX_BUFFERS = 16  -- textes en cours de réception au plus (2 par expéditeur)
Sh.FUTURE = 86400    -- s : une version datée de plus d'un jour dans le futur est ignorée
Sh.Z_FAILS = 20      -- versions compressées illisibles dans la session, après quoi je ne lis plus que l'ancien format
Sh.PRINT_LEN = 8     -- caractères hexadécimaux de l'empreinte des données dans une annonce (SHV)
Sh.WANT_GAP = 300    -- s : un même joueur n'est écouté qu'une fois par ce temps pour sa demande (SHW)
Sh.JOURNAL = 40      -- lignes du journal de la session

local CHANNELS = { GUILD = true, RAID = true }
-- Champs personnels vidés dans le texte canonique (lignes R ; champ 1 = « R »)
local PERSONAL = { RRG = { 7, 8 }, FRG = { 5, 6 }, FRJ = {} }

local cfg -- adaptateur de l'addon (Setup)
local N = ns.N or function(text) return text end -- marque un texte à traduire (L(texte, …) plus loin)

--------------------------------------------------------------------------------------------------------------------
-- Outils
--------------------------------------------------------------------------------------------------------------------
Sh.random = lcg -- remplaçable par les tests (renvoie un nombre dans [0, 1[)
--- Délai au hasard entre a et b secondes
function Sh.Jitter(a, b) return a + (b - a) * Sh.random() end

local function trim(s) return (s:gsub("\r", ""):gsub("^[ \t]+", ""):gsub("[ \t]+$", "")) end
local function fields(line)
  local out = {}
  for f in (line .. ";"):gmatch("([^;]*);") do out[#out + 1] = f end
  return out
end

--------------------------------------------------------------------------------------------------------------------
-- Lecture d'un bloc : texte canonique, membres (M), signature (Z)
--------------------------------------------------------------------------------------------------------------------
--- Premier bloc <kind> du texte. Renvoie nil (pas de bloc complet) ou { kind, group, at, name, members (liste ou nil),
--- keyId, sig, canonical, endLine, shared (texte partagé : canonique, Z, END ; nil sans Z) }.
function Sh.Parse(text, kind)
  if type(text) ~= "string" or not PERSONAL[kind] then return nil end
  local personal = PERSONAL[kind]
  local lines, info, z = {}, nil, nil
  for raw in (text .. "\n"):gmatch("([^\n]*)\n") do
    local line = trim(raw)
    local head = line:match("^([^;]*)")
    if not info then
      if head == kind then
        local f = fields(line)
        if f[3] == nil or f[3] == "" then return nil end
        info = { kind = kind, version = f[2], group = f[3], at = tonumber(f[4]), name = f[5] or "" }
        if not info.at then return nil end
        lines[1] = line
      end
    elseif head == "END" then
      info.endLine = line
      break
    elseif head == kind then
      return nil -- en-tête suivant avant END : bloc incomplet
    elseif head == "Z" then
      if z then return nil end -- deux signatures
      z = line
    elseif line ~= "" then
      if head == "R" then
        local f = fields(line)
        for _, i in ipairs(personal) do if f[i] ~= nil then f[i] = "" end end
        line = table.concat(f, ";")
      elseif head == "M" then
        local names = {}
        for name in (line:sub(3)):gmatch("[^,]+") do
          name = trim(name)
          if name ~= "" then names[#names + 1] = name end
        end
        info.members = names
      end
      lines[#lines + 1] = line
    end
  end
  if not (info and info.endLine) then return nil end
  info.canonical = table.concat(lines, "\n")
  if z then
    local f = fields(z)
    info.keyId, info.sig = f[2], f[3]
    if info.keyId and info.keyId ~= "" and info.sig and info.sig ~= "" then
      info.zLine = z
      info.shared = info.canonical .. "\n" .. z .. "\n" .. info.endLine
    else
      info.keyId, info.sig = nil, nil
    end
  end
  return info
end

--- Texte canonique du premier bloc <kind> (ce que le site signe), ou nil
function Sh.Canonical(text, kind)
  local info = Sh.Parse(text, kind)
  return info and info.canonical or nil
end

--- Empreinte des données d'un bloc, sans sa date (1.7.5) : les Sh.PRINT_LEN premiers caractères hexadécimaux du SHA-256
--- du texte canonique dont la date de l'en-tête (« FRG;1;<groupe>;<date>;<nom> ») est vidée. Deux blocs que le site a
--- générés à deux moments avec les mêmes données ont la même empreinte. nil sans texte ou sans SHA-256.
function Sh.Print(canonical)
  local C = ns.Crypto
  if type(canonical) ~= "string" or not (C and C.sha256 and C.hex) then return nil end
  local body = canonical:gsub("^([^;\n]*;[^;\n]*;[^;\n]*;)%d+", "%1", 1)
  local ok, hex = pcall(function() return C.hex(C.sha256(body)) end)
  return ok and type(hex) == "string" and hex:sub(1, Sh.PRINT_LEN) or nil
end

-- Vérifications déjà faites : [signature \n texte canonique] = true / false (la clé lie la signature au texte)
local checked, checkedN = {}, 0
local function verify(info)
  if not (info and info.sig) then return false, "unsigned" end
  if not (ns.SITE_KEYS and ns.SITE_KEYS[info.keyId]) then return false, "key" end
  local C = ns.Crypto
  if not (C and C.VerifyRSA) then return false, "crypto" end
  local k = info.keyId .. ";" .. info.sig .. "\n" .. info.canonical
  local r = checked[k]
  if r == nil then
    local ok, res = pcall(C.VerifyRSA, info.keyId, info.canonical, info.sig)
    r = ok and res == true
    checkedN = checkedN + 1
    if checkedN > 64 then checked, checkedN = {}, 1 end
    checked[k] = r
  end
  if not r then return false, "signature" end
  return true
end

--- Le texte (premier bloc de l'addon) est-il signé par le site, avec une signature valide ? true, ou false et la
--- raison : "invalid" (pas de bloc complet), "unsigned" (pas de ligne Z), "key" (clé inconnue de l'addon),
--- "crypto" (vérification impossible), "signature" (signature fausse)
function Sh.Verify(text, kind)
  local info = Sh.Parse(text, kind or (cfg and cfg.kind))
  if not info then return false, "invalid" end
  return verify(info)
end

--- Comme Verify, sans le calcul RSA (pour l'affichage) : "ok" (signé, clé connue), "unsigned", "key" ou "invalid"
function Sh.Status(text, kind)
  local info = Sh.Parse(text, kind or (cfg and cfg.kind))
  if not info then return "invalid" end
  if not info.sig then return "unsigned" end
  if not (ns.SITE_KEYS and ns.SITE_KEYS[info.keyId]) then return "key" end
  return "ok"
end

--------------------------------------------------------------------------------------------------------------------
-- Découpage en messages ≤ 255 octets
--------------------------------------------------------------------------------------------------------------------
-- Morceaux de room octets au plus, sans couper un caractère UTF-8
local function pieces(text, room)
  local out, pos, len = {}, 1, #text
  while pos <= len do
    local stop = math.min(pos + room - 1, len)
    while stop < len and stop > pos do
      local b = text:byte(stop + 1)
      if b < 128 or b >= 192 then break end
      stop = stop - 1
    end
    out[#out + 1] = text:sub(pos, stop)
    pos = stop + 1
  end
  return out
end

--- Messages SHD d'un texte partagé (liste), ou nil s'il ne tient pas
function Sh.Chunks(group, at, text)
  local base = "SHD;" .. Sh.WIRE .. group .. ";" .. at .. ";"
  local n = 1
  for _ = 1, 4 do
    local room = Sh.MAX_MSG - #base - 2 * #tostring(n) - 2 -- « i;n; » avec i ≤ n
    if room < 32 then return nil end
    local list = pieces(text, room)
    if #list <= n then
      if #list > Sh.MAX_PARTS then return nil end
      local out = {}
      for i, p in ipairs(list) do out[i] = base .. i .. ";" .. #list .. ";" .. p end
      return out
    end
    n = #list
  end
  return nil
end

--- Messages SHZ d'un texte compressé et encodé (octets quelconques, sauf nul), ou nil s'il ne tient pas
function Sh.ChunksZ(group, at, data)
  local base = "SHZ;" .. Sh.WIRE .. group .. ";" .. at .. ";"
  local n = 1
  for _ = 1, 4 do
    local room = Sh.MAX_MSG - #base - 2 * #tostring(n) - 2 -- « i;n; » avec i ≤ n
    if room < 32 then return nil end
    local count = math.max(1, math.ceil(#data / room))
    if count <= n then
      if count > Sh.MAX_PARTS then return nil end
      local out = {}
      for i = 1, count do out[i] = base .. i .. ";" .. count .. ";" .. data:sub((i - 1) * room + 1, i * room) end
      return out
    end
    n = count
  end
  return nil
end

--------------------------------------------------------------------------------------------------------------------
-- État de la session
--------------------------------------------------------------------------------------------------------------------
local rx, heard, seen, pending, counter, lastDist, asked, askedEmpty, refused, outsider, retrying, parsed, parsedN
local wanted, noted, journal, waiting, deferred
local seenZ, zFailed, zFails, packedText, packedData
function Sh.Reset()
  rx = {}                             -- textes en cours : [expéditeur \1 groupe \1 at] = { parts, n, got, size, first, last, … }
  heard = { GUILD = {}, RAID = {} }   -- [groupe] = { at, t } : annonce (SHV) la plus récente entendue ou faite sur ce canal
  seen = { GUILD = {}, RAID = {} }    -- [groupe] = { at, t } : diffusion (SHD) la plus récente vue ou faite sur ce canal
  pending = { GUILD = {}, RAID = {} } -- [groupe] = { at, id } : ma diffusion programmée
  counter = { GUILD = {}, RAID = {} } -- [groupe] = t : ma dernière réponse à une annonce plus ancienne
  lastDist = {}                       -- [groupe] = canal de ma dernière annonce
  asked = {}                          -- [groupe] = { at, t } : ma dernière demande (SHQ)
  askedEmpty = {}                     -- [groupe] = { t, done } : demande faite sans données
  refused = {}                        -- [groupe] = { [at] = raison } : versions signées refusées par l'addon (apply)
  outsider = {}                       -- [groupe] = true : je ne suis pas dans sa ligne M (plus de demande sans données)
  retrying = {}                       -- [canal] = true : annonce refaite à la fin du délai
  parsed, parsedN = {}, 0             -- [texte détenu] = { info, why } : lecture et vérification de mes blocs
  waiting = {}                        -- [expéditeur] = t : demande (SHQ) envoyée, réponse pas encore commencée (Sh.Busy)
  deferred = {}                       -- [groupe \1 at] = true : demande remise à plus tard (Sh.Busy de l'autre instance)
  wanted = {}                         -- [expéditeur] = t : dernière demande (SHW) à laquelle j'ai répondu
  noted = {}                          -- [clé] = true : lignes du journal qui ne se disent qu'une fois
  journal = {}                        -- { t, text } : journal de la session (Sh.JOURNAL lignes au plus)
  seenZ = { GUILD = {}, RAID = {} }   -- [groupe] = { at, t } : diffusion compressée (SHZ) la plus récente vue ou faite
  zFailed = {}                        -- [groupe] = { [at] = true } : version compressée illisible, redemandée en clair
  zFails = 0                          -- nombre de ces versions (Sh.Z_FAILS au plus : ensuite, format compressé coupé)
  packedText, packedData = nil, nil   -- dernier texte compressé (un groupe se diffuse rarement deux fois de suite)
end
Sh.Reset()
--- État interne (tests)
function Sh.State()
  return { rx = rx, heard = heard, seen = seen, pending = pending, asked = asked, askedEmpty = askedEmpty, refused = refused, outsider = outsider, wanted = wanted,
    seenZ = seenZ, zFailed = zFailed, zFails = zFails }
end

--------------------------------------------------------------------------------------------------------------------
-- Journal de la session (fenêtre /fr partage) : les dernières lignes, en mémoire, du plus ancien au plus récent
--------------------------------------------------------------------------------------------------------------------
--- Ajoute une ligne (déjà traduite) au journal ; au-delà de Sh.JOURNAL lignes, la plus ancienne s'efface
function Sh.Log(text)
  journal[#journal + 1] = { t = wall(), text = tostring(text) }
  if #journal > Sh.JOURNAL then table.remove(journal, 1) end
  if parent and parent.Log then parent.Log("[" .. kind0 .. "] " .. tostring(text)) end -- une seule fenêtre /fr partage
end
--- Les lignes du journal, du plus ancien au plus récent : { { t = heure Unix, text = texte }, … } (une copie)
function Sh.Journal()
  local out = {}
  for i, e in ipairs(journal) do out[i] = { t = e.t, text = e.text } end
  return out
end

function Sh.Setup(adapter)
  assert(type(adapter) == "table" and PERSONAL[adapter.kind], "Share.Setup : kind RRG ou FRG") -- nolocale
  cfg = adapter
end

local function enabled()
  if not cfg then return false end
  if not cfg.enabled then return true end
  local ok, on = pcall(cfg.enabled)
  return ok and on ~= false
end

local function held()
  local ok, b = pcall(cfg.blocks)
  return ok and type(b) == "table" and b or {}
end
local function myAt(group)
  local b = held()[group]
  return b and (tonumber(b.at) or 0) or nil
end

-- Date affichée et nom d'un joueur (messages et journal)
local function stamp(at)
  if cfg.stamp then
    local ok, s = pcall(cfg.stamp, at)
    if ok and type(s) == "string" then return s end
  end
  return ((date or os.date)("%d/%m %H:%M", at))
end
local function shown(name)
  if cfg.display then
    local ok, s = pcall(cfg.display, name)
    if ok and type(s) == "string" then return s end
  end
  return name
end

-- Nom d'un groupe que je détiens (en-tête de son bloc), sinon son identifiant : pour le journal
local function labelOf(group)
  local b = held()[group]
  local text = b and b.text
  if type(text) == "string" then
    local line = text:match(cfg.kind .. ";[^\n]*")
    if line then
      local f = fields((line:gsub("\r", "")))
      if f[3] == group and f[5] and f[5] ~= "" then return (f[5]:gsub("|", "")) end
    end
  end
  return group
end

-- Une ligne du journal, traduite comme le message de réception : note(N("texte %s"), valeur, …)
local function note(fmt, ...)
  local L = ns.L
  local ok, text = pcall(function(...) return L and L(fmt, ...) or string.format(fmt, ...) end, ...)
  Sh.Log(ok and text or fmt)
end
-- Idem, une seule fois par clé et par session (sinon une ligne par annonce entendue)
local function noteOnce(key, fmt, ...)
  if noted[key] then return end
  noted[key] = true
  note(fmt, ...)
end
-- Pourquoi un message n'a pas de suite, ou une version a été refusée (dit dans le journal)
local function why(code)
  local L = ns.L
  if not L then return code end
  if code == "off" then return L["partage coupé"]
  elseif code == "nosigned" then return L["aucun bloc signé à partager"]
  elseif code == "gap" then return L["déjà répondu il y a moins de 5 min"]
  elseif code == "newer" then return L["pas de version plus récente que la sienne"]
  elseif code == "channel" then return L["canal inconnu"]
  elseif code == "queued" then return L["diffusion déjà programmée"]
  elseif code == "recent" then return L["diffusée il y a moins de 60 s"]
  elseif code == "invalid" then return L["texte incomplet ou illisible"]
  elseif code == "older" then return L["version pas plus récente que la mienne"]
  elseif code == "members" then return L["liste des membres absente"]
  elseif code == "member" then return L["aucun de mes persos dans ce groupe"]
  elseif code == "unsigned" then return L["pas de signature"]
  elseif code == "key" then return L["clé de signature inconnue"]
  elseif code == "crypto" then return L["vérification impossible"]
  elseif code == "signature" then return L["signature fausse"]
  elseif code == "apply" then return L["refusées par l'addon"]
  end
  return tostring(code)
end

local function send(msg, dist, target)
  if #msg > Sh.MAX_MSG then return false end
  local ok, res = pcall(cfg.send, msg, dist, target)
  return ok and res ~= false
end

-- Format compressé (1.7.4) : possible seulement si l'addon a donné les trois fonctions (Setup), et s'il ne dit pas que
-- la compression manque (zOn)
local function zReady()
  if not (cfg and cfg.pack and cfg.unpack and cfg.sendBulk) then return false end
  if cfg.zOn == nil then return true end
  local ok, on = pcall(cfg.zOn)
  return ok and on and true or false
end
-- Le texte partagé, compressé et encodé ; nil s'il ne se compresse pas (erreur, ou pas plus petit que le texte)
local function packed(text)
  if not zReady() then return nil end
  if packedText ~= text then
    local ok, data = pcall(cfg.pack, text)
    packedText = text
    packedData = (ok and type(data) == "string" and data ~= "" and #data < #text and not data:find("%z")) and data or false
  end
  return packedData or nil
end

-- Mon bloc signé (et vérifié) d'un groupe : info de Parse, ou nil
local function mineSigned(group, b)
  b = b or held()[group]
  local text = b and b.text
  if type(text) ~= "string" then return nil end
  local c = parsed[text]
  if not c then
    local info = Sh.Parse(text, cfg.kind)
    local why
    if not info or info.group ~= group then why = "invalid"
    elseif not info.shared then why = "unsigned"
    else local ok, w = verify(info) if not ok then why = w end end
    c = { info = not why and info or nil, why = why }
    if c.info then c.info.print = Sh.Print(info.canonical) end -- empreinte des données sans leur date (annonces)
    parsedN = parsedN + 1
    if parsedN > 32 then parsed, parsedN = {}, 1 end
    parsed[text] = c
  end
  return c.info
end

--------------------------------------------------------------------------------------------------------------------
-- Annonces (SHV)
--------------------------------------------------------------------------------------------------------------------
local function announce(group, info, dist)
  if not send(table.concat({ "SHV", cfg.kind, group, info.at, #info.shared, info.print }, ";"), dist) then return false end
  heard[dist][group] = { at = info.at, t = now() }
  lastDist[group] = dist
  note(N("Annonce SHV faite sur %s : %s, version du %s."), dist, labelOf(group), stamp(info.at))
  return true
end

function Sh.Announce(dist, later)
  if not (enabled() and CHANNELS[dist]) then return 0 end
  local t, n, waitUntil = now(), 0, nil
  for group, b in pairs(held()) do
    local info = mineSigned(group, b)
    if info then
      local h = heard[dist][group]
      if h and h.at >= info.at and t - h.t < Sh.QUIET then
        waitUntil = math.max(waitUntil or 0, h.t + Sh.QUIET) -- annoncée il y a peu (par moi ou un autre)
      elseif announce(group, info, dist) then
        n = n + 1
      end
    end
  end
  -- Arrivée de nouveaux joueurs (raid qui s'agrandit) : l'annonce retenue est refaite à la fin du délai
  if later and waitUntil and not retrying[dist] then
    retrying[dist] = true
    after(waitUntil - t + Sh.Jitter(1, 5), function() retrying[dist] = nil Sh.Announce(dist) end)
  end
  return n
end

-- Quelqu'un annonce une version plus ancienne que la mienne : je lui réponds par mon annonce (une seule réponse sur le
-- canal : celle qui part la première fait taire les autres)
local function answerOlder(group, dist, t)
  if not enabled() then return end
  local last = counter[dist][group]
  if last and t - last < 30 then return end
  counter[dist][group] = t
  after(Sh.Jitter(1, 5), function()
    if not enabled() then return end
    local info = mineSigned(group)
    if not info then return end
    local h = heard[dist][group]
    if h and h.at >= info.at and h.t >= t then return end -- annoncée entre-temps
    announce(group, info, dist)
  end)
end

--------------------------------------------------------------------------------------------------------------------
-- Demandes (SHQ) et diffusion (SHD)
--------------------------------------------------------------------------------------------------------------------
-- plain : l'ancien format redemandé après une version compressée illisible (les garde-fous « déjà demandée » sautés)
local function request(sender, group, at, mine, dist, plain)
  local t = now()
  if refused[group] and refused[group][at] then -- version déjà refusée
    noteOnce("refused\1" .. group .. "\1" .. at, N("Pas de demande pour %s, version du %s : déjà refusée."), labelOf(group), stamp(at))
    return
  end
  if not plain then
    for _, r in pairs(rx) do if r.group == group and r.at >= at then return end end -- déjà en route
    if mine then
      local a = asked[group]
      if a and a.at >= at and t - a.t < Sh.TIMEOUT then return end -- déjà demandée
    else
      if outsider[group] then -- pas membre de ce groupe
        noteOnce("outsider\1" .. group, N("Pas de demande pour %s : %s."), labelOf(group), why("member"))
        return
      end
      local e = askedEmpty[group]
      if e and (e.done or t - e.t < Sh.TIMEOUT) then return end -- une fois par session (sauf demande restée sans réponse)
    end
  end
  -- « z » : je lis le format compressé (sauf pour une version déjà reçue illisible, ou après trop de versions illisibles)
  local z = not plain and zFails < Sh.Z_FAILS and zReady() and not (zFailed[group] and zFailed[group][at])
  if send("SHQ;" .. Sh.WIRE .. group .. ";" .. (mine or 0) .. ";" .. dist .. (z and ";z" or ""), "WHISPER", sender) then
    asked[group] = { at = at, t = t }
    waiting[sender] = t
    if not mine then askedEmpty[group] = { t = t } end
    if mine then note(N("Demande SHQ envoyée à %s pour %s : j'ai la version du %s."), shown(sender), labelOf(group), stamp(mine))
    else note(N("Demande SHQ envoyée à %s pour %s : je n'ai rien."), shown(sender), labelOf(group)) end
  end
end

-- Programme ma diffusion sur ce canal. Renvoie true, ou false et pourquoi pas ("queued" : déjà programmée, "recent" :
-- diffusée il y a moins de 60 s). z : le demandeur lit le format compressé. La diffusion est compressée (SHZ) si tous
-- les demandeurs entendus avant son départ le lisent, sinon en clair (SHD, lu par tous) ; une diffusion compressée
-- récente n'empêche pas une diffusion en clair pour une ancienne version.
local function broadcast(group, info, dist, z)
  z = z and packed(info.shared) ~= nil
  local p = pending[dist][group]
  if p and p.at >= info.at then
    if not z then p.z = false end
    return false, "queued"
  end
  local s = seen[dist][group]
  if s and s.at >= info.at and now() - s.t < Sh.QUIET then return false, "recent" end
  if z then
    local sz = seenZ[dist][group]
    if sz and sz.at >= info.at and now() - sz.t < Sh.QUIET then return false, "recent" end
  end
  local id = {}
  pending[dist][group] = { at = info.at, id = id, z = z }
  after(Sh.Jitter(0.5, 3), function()
    local q = pending[dist][group]
    if not (q and q.id == id) then return end -- annulée : quelqu'un d'autre diffuse
    pending[dist][group] = nil
    if not enabled() then return end
    local cur = mineSigned(group)
    if not cur or cur.at < info.at then return end
    local s2 = seen[dist][group]
    if s2 and s2.at >= cur.at and now() - s2.t < Sh.QUIET then return end
    local data = q.z and packed(cur.shared) or nil
    if data then
      local sz2 = seenZ[dist][group]
      if sz2 and sz2.at >= cur.at and now() - sz2.t < Sh.QUIET then return end
      local zlist = Sh.ChunksZ(group, cur.at, data)
      if zlist then
        seenZ[dist][group] = { at = cur.at, t = now() }
        for _, msg in ipairs(zlist) do pcall(cfg.sendBulk, msg, dist) end
        note(N("Données de %s diffusées sur %s : %d morceau(x) compressé(s), %d octets au lieu de %d."), labelOf(group), dist, #zlist, #data, #cur.shared)
        return
      end
    end
    local list = Sh.Chunks(group, cur.at, cur.shared)
    if not list then return end
    seen[dist][group] = { at = cur.at, t = now() }
    for _, msg in ipairs(list) do send(msg, dist) end
    note(N("Données de %s diffusées sur %s : %d morceau(x)."), labelOf(group), dist, #list)
  end)
  return true
end

--------------------------------------------------------------------------------------------------------------------
-- Réception
--------------------------------------------------------------------------------------------------------------------
-- Texte complet reçu : vérifié, puis appliqué par l'addon. Renvoie true (appliqué) ou false et la raison.
-- Un refus n'est retenu (version plus jamais demandée ni lue) que pour un texte dont la signature est valide : un
-- texte forgé ne doit pas pouvoir faire ignorer la vraie version du même groupe et de la même date.
local function receive(r, text)
  local group, at, sender = r.group, r.at, r.sender
  waiting[sender] = nil -- ce transfert est fini (appliqué ou refusé) : le suivant, de l'autre instance, peut partir
  local label = labelOf(group)
  local function result(reason, keep)
    if keep then
      refused[group] = refused[group] or {}
      refused[group][at] = reason
    end
    Sh.last = { group = group, at = at, sender = sender, result = reason }
    if reason == "applied" then note(N("Données de %s appliquées (reçues de %s, version du %s)."), label, shown(sender), stamp(at))
    elseif reason == "member" then -- pas mon groupe : une seule ligne par groupe
      noteOnce("member\1" .. group, N("Données de %s refusées (reçues de %s) : %s."), label, shown(sender), why(reason))
    else note(N("Données de %s refusées (reçues de %s) : %s."), label, shown(sender), why(reason)) end
    return reason == "applied", reason
  end
  local info = Sh.Parse(text, cfg.kind)
  if not (info and info.shared) or info.group ~= group or info.at ~= at then return result("invalid") end
  if info.name ~= "" then label = (info.name:gsub("|", "")) end
  local mine = myAt(group)
  if mine and at <= mine then return result("older") end
  if not info.members then return result("members") end
  local okM, member = pcall(cfg.mine, info.members)
  local e = askedEmpty[group]
  if not (okM and member) then
    -- Pas membre (même un texte forgé ne fait qu'arrêter mes demandes sans données ; la réception continue)
    outsider[group] = true
    if e then e.done = true end
    return result("member")
  end
  local ok, bad = verify(info)
  if not ok then return result(bad) end
  if e then e.done = true end
  local okA, res = pcall(cfg.apply, info.shared, sender, r.dist)
  if not okA or res == false then return result("apply", true) end
  result("applied")
  local name = (info.name:gsub("|", ""))
  local L = ns.L
  local msg = L and L("Données de %s reçues de %s (site : %s).", name, shown(sender), stamp(at))
  if msg and cfg.notify then pcall(cfg.notify, msg, { group = group, name = name, sender = sender, at = at, dist = r.dist }) end
  return true
end

local function sweep(t)
  for k, r in pairs(rx) do
    if t - r.last > Sh.TIMEOUT or t - r.first > 8 * Sh.TIMEOUT then
      rx[k] = nil
      note(N("Réception de %s depuis %s abandonnée : %d morceau(x) sur %d."), labelOf(r.group), shown(r.sender), r.got, r.n)
    end
  end
end

-- Le bloc du Journal n'est demandé qu'une fois fini le transfert du bloc de la guilde avec le même joueur (cfg.busy) : les
-- deux ne passent pas en même temps par la file de fond de l'expéditeur, qui n'en sert qu'un à la fois. Revérifié toutes
-- les Sh.DEFER_STEP s, au plus Sh.DEFER_MAX fois (2 min) ; passé ce délai, la demande part quand même.
Sh.DEFER_STEP, Sh.DEFER_MAX = 5, 24
local function askWhenFree(sender, group, at, dist, tries)
  tries = tries or 0
  local key = group .. "\1" .. at
  local mine = myAt(group)
  if tries > 0 and mine and mine >= at then deferred[key] = nil return end -- reçu entre-temps
  local busy = false
  if cfg.busy then
    local ok, b = pcall(cfg.busy, sender)
    busy = ok and b and true or false
  end
  if busy and tries < Sh.DEFER_MAX then
    if tries == 0 and deferred[key] then return end -- déjà remise à plus tard
    deferred[key] = true
    after(Sh.DEFER_STEP, function() askWhenFree(sender, group, at, dist, tries + 1) end)
    return
  end
  deferred[key] = nil
  request(sender, group, at, mine, dist)
end

--- Un transfert est-il en cours avec ce joueur (morceaux reçus, ou demande envoyée il y a moins de 15 s) ?
function Sh.Busy(sender)
  for _, r in pairs(rx) do if r.sender == sender then return true end end
  local w = waiting[sender]
  return w ~= nil and now() - w < 15
end

local function onAnnounce(sender, msg, dist)
  if not CHANNELS[dist] then return end
  local kind, group, at, len, print = msg:match("^SHV;([^;]*);([^;]+);(%d+);(%d+);?([^;]*)")
  at, len = tonumber(at), tonumber(len)
  if kind ~= cfg.kind or not (at and len) or at > wall() + Sh.FUTURE then return end
  local t = now()
  local h = heard[dist][group]
  if not h or at >= h.at then heard[dist][group] = { at = at, t = t } end
  local mine = myAt(group)
  -- Mêmes données que les miennes à une autre date (1.7.5) : l'empreinte annoncée est la mienne
  local same = false
  if mine and at ~= mine and #print == Sh.PRINT_LEN and not print:find("%X") then
    local info = mineSigned(group)
    same = info ~= nil and info.print == print
  end
  if mine and at < mine then
    if not same and mineSigned(group) then answerOlder(group, dist, t) end
    return
  end
  if mine and at == mine then return end
  if same then -- plus récente, mais les mêmes données : rien à demander
    noteOnce("same\1" .. group .. "\1" .. at, N("Annonce SHV de %s sur %s : %s, version du %s : mêmes données que les miennes, rien à demander."),
      shown(sender), dist, labelOf(group), stamp(at))
    return
  end
  if len > Sh.MAX_LEN then -- jamais demandé ; dit au journal, une fois par groupe et par version
    if not (outsider[group] and not mine) then
      noteOnce("big\1" .. group .. "\1" .. at, N("Annonce SHV de %s sur %s : %s, version du %s : ignorée, trop gros : %d octets, limite %d."),
        shown(sender), dist, labelOf(group), stamp(at), len, Sh.MAX_LEN)
    end
    return
  end
  if not (outsider[group] and not mine) then -- plus récente que la mienne (ou rien) : dite dans le journal
    note(N("Annonce SHV de %s sur %s : %s, version du %s."), shown(sender), dist, labelOf(group), stamp(at))
  end
  askWhenFree(sender, group, at, dist)
end

local function onRequest(sender, msg, dist)
  if dist ~= "WHISPER" then return end
  local token, theirs, chan, flag = msg:match("^SHQ;([^;]+);(%d+);?(%u*);?(%l*)")
  local group = unwire(token)
  theirs = tonumber(theirs)
  if not (group and theirs) then return end
  local who, reason = shown(sender), nil
  if not enabled() then reason = "off"
  else
    local info = mineSigned(group)
    if not info then reason = "nosigned"
    elseif info.at <= theirs then reason = "newer"
    else
      chan = CHANNELS[chan] and chan or lastDist[group]
      if not chan then reason = "channel"
      else
        local ok, no = broadcast(group, info, chan, flag == "z")
        if ok then note(N("Demande SHQ de %s pour %s : je diffuse sur %s dans quelques secondes."), who, labelOf(group), chan) return end
        reason = no
      end
    end
  end
  note(N("Demande SHQ de %s pour %s : ignorée, %s."), who, labelOf(group), why(reason))
end

local function onData(sender, msg, dist)
  if not CHANNELS[dist] then return end
  local token, at, i, n, payload = msg:match("^SHD;([^;]+);(%d+);(%d+);(%d+);(.*)$")
  local group = unwire(token)
  at, i, n = tonumber(at), tonumber(i), tonumber(n)
  if not (group and at and i and n) or n < 1 or n > Sh.MAX_PARTS or i < 1 or i > n or at > wall() + Sh.FUTURE then return end
  local t = now()
  -- Quelqu'un diffuse cette version (ou une plus récente) sur ce canal : ma diffusion programmée est annulée
  local p = pending[dist][group]
  if p and at >= p.at then
    pending[dist][group] = nil
    note(N("Diffusion de %s sur %s annulée : %s la diffuse déjà."), labelOf(group), dist, shown(sender))
  end
  local s = seen[dist][group]
  if not s or at >= s.at then seen[dist][group] = { at = at, t = t } end
  local mine = myAt(group)
  if (mine and at <= mine) or (refused[group] and refused[group][at]) then return end
  local key = sender .. "\1" .. group .. "\1" .. at
  local r = rx[key]
  if not r then
    local count, from = 0, 0
    for _, x in pairs(rx) do
      count = count + 1
      if x.sender == sender then from = from + 1 end
    end
    if count >= Sh.MAX_BUFFERS or from >= 2 then return end
    r = { parts = {}, n = n, got = 0, size = 0, first = t, last = t, group = group, at = at, sender = sender, dist = dist }
    rx[key] = r
    if not outsider[group] then -- les diffusions d'un groupe qui n'est pas le mien ne remplissent pas le journal
      note(N("Réception de %s depuis %s : %d morceau(x) attendu(s)."), labelOf(group), shown(sender), n)
    end
  end
  if r.n ~= n then rx[key] = nil return end
  if r.parts[i] then return end -- doublon
  r.parts[i], r.got, r.size, r.last = payload, r.got + 1, r.size + #payload, t
  if r.size > Sh.MAX_LEN then rx[key] = nil return end
  if r.got < r.n then return end
  rx[key] = nil
  receive(r, table.concat(r.parts, "", 1, r.n))
end

-- Morceau compressé (SHZ, 1.7.4) : comme onData, puis unpack (décompression limitée à Sh.MAX_LEN). Données illisibles,
-- ou texte qui n'est pas celui que le site a signé : l'ancien format est redemandé à l'expéditeur, une fois par version.
local function onDataZ(sender, msg, dist)
  if not CHANNELS[dist] or not zReady() then return end
  local token, at, i, n, payload = msg:match("^SHZ;([^;]+);(%d+);(%d+);(%d+);(.*)$")
  local group = unwire(token)
  at, i, n = tonumber(at), tonumber(i), tonumber(n)
  if not (group and at and i and n) or n < 1 or n > Sh.MAX_PARTS or i < 1 or i > n or at > wall() + Sh.FUTURE then return end
  if zFails >= Sh.Z_FAILS then return end -- format compressé coupé pour la session
  local t = now()
  -- Quelqu'un diffuse cette version en compressé : ma diffusion compressée est annulée (pas une diffusion en clair,
  -- attendue par une ancienne version)
  local p = pending[dist][group]
  if p and p.z and at >= p.at then
    pending[dist][group] = nil
    note(N("Diffusion de %s sur %s annulée : %s la diffuse déjà."), labelOf(group), dist, shown(sender))
  end
  local s = seenZ[dist][group]
  if not s or at >= s.at then seenZ[dist][group] = { at = at, t = t } end
  local mine = myAt(group)
  if (mine and at <= mine) or (refused[group] and refused[group][at]) then return end
  local key = sender .. "\1" .. group .. "\1" .. at .. "\1z"
  local r = rx[key]
  if not r then
    local count, from = 0, 0
    for _, x in pairs(rx) do
      count = count + 1
      if x.sender == sender then from = from + 1 end
    end
    if count >= Sh.MAX_BUFFERS or from >= 2 then return end
    r = { parts = {}, n = n, got = 0, size = 0, first = t, last = t, group = group, at = at, sender = sender, dist = dist, z = true }
    rx[key] = r
    if not outsider[group] then
      note(N("Réception de %s depuis %s : %d morceau(x) compressé(s) attendu(s)."), labelOf(group), shown(sender), n)
    end
  end
  if r.n ~= n then rx[key] = nil return end
  if r.parts[i] then return end -- doublon
  r.parts[i], r.got, r.size, r.last = payload, r.got + 1, r.size + #payload, t
  if r.size > Sh.MAX_LEN then rx[key] = nil return end
  if r.got < r.n then return end
  rx[key] = nil
  local ok, text = pcall(cfg.unpack, table.concat(r.parts, "", 1, r.n))
  if ok and type(text) == "string" and #text <= Sh.MAX_LEN then
    -- Décompressé, mais pas le bon texte (bloc illisible ou signature fausse : morceau abîmé, ou compression fautive) :
    -- comme un texte illisible, l'ancien format est redemandé. Tout autre résultat (appliqué, pas plus récent, pas mon
    -- groupe…) est le même qu'en clair.
    local applied, reason = receive(r, text)
    if applied or not (reason == "invalid" or reason == "signature") then return applied, reason end
  end
  zFailed[group] = zFailed[group] or {}
  if zFailed[group][at] then return end
  zFailed[group][at] = true
  zFails = zFails + 1
  note(N("Données compressées de %s illisibles (reçues de %s) : ancien format redemandé."), labelOf(group), shown(sender))
  -- Un joueur peut fabriquer autant de versions illisibles qu'il veut (une par message) : au bout de Sh.Z_FAILS, plus
  -- de demande ni de mémoire pour lui, je ne lis plus que l'ancien format jusqu'à la fin de la session
  if zFails >= Sh.Z_FAILS then note(N("Format compressé coupé jusqu'à la fin de la session : %d versions illisibles."), zFails) end
  request(sender, group, at, mine, dist, true)
end

-- Un joueur qui vient de se connecter demande qui a les données du site (SHW) : si j'en ai (blocs signés, partage
-- activé), j'annonce mes groupes 1 à 5 s plus tard, au plus une fois par Sh.WANT_GAP s pour un même joueur. Un groupe
-- annoncé il y a moins de 60 s (par moi ou un autre) est réannoncé à la fin de ce délai : il a pu se connecter juste après.
local function onWant(sender, msg, dist)
  if not CHANNELS[dist] or msg:match("^SHW;([^;]*)") ~= cfg.kind then return end
  local t, who = now(), shown(sender)
  local reason
  if not enabled() then reason = "off"
  else
    local signed = false
    for group, b in pairs(held()) do
      if mineSigned(group, b) then signed = true break end
    end
    local last = wanted[sender]
    if not signed then reason = "nosigned"
    elseif last and t - last < Sh.WANT_GAP then reason = "gap" end
  end
  if reason then
    note(N("SHW de %s sur %s : ignoré, %s."), who, dist, why(reason))
    return
  end
  for k, at in pairs(wanted) do if t - at >= Sh.WANT_GAP then wanted[k] = nil end end
  wanted[sender] = t
  -- « si personne ne vient de le faire » : un groupe que quelqu'un d'autre vient d'annoncer ne l'est pas une seconde fois
  -- (Sh.Announce attend la fin des 60 s, puis se tait s'il a été réannoncé entre-temps) ; l'annonce faite a sa ligne (1.7.6)
  note(N("SHW de %s sur %s : j'annonce mes groupes dans quelques secondes, si personne ne vient de le faire."), who, dist)
  after(Sh.Jitter(1, 5), function()
    Sh.Announce(dist, true)
    -- Facultatif : une autre sorte de bloc répond à la même question (le Journal, dont la demande n'a pas de message à elle)
    if cfg.alsoAnnounce then pcall(cfg.alsoAnnounce, dist) end
  end)
end

--- Demande « qui a les données du site ? » (SHW) sur "GUILD" ou "RAID" : on la fait même partage coupé (la réception
--- reste active). Renvoie true si le message est parti.
function Sh.Want(dist)
  if not (cfg and CHANNELS[dist]) then return false end
  if not send("SHW;" .. cfg.kind, dist) then return false end
  note(N("Demande SHW envoyée sur %s."), dist)
  return true
end

function Sh.OnMessage(sender, msg, dist)
  if not cfg or type(sender) ~= "string" or type(msg) ~= "string" then return end
  sweep(now())
  local code = msg:sub(1, 4)
  if code == "SHV;" then onAnnounce(sender, msg, dist)
  elseif code == "SHQ;" then onRequest(sender, msg, dist)
  elseif code == "SHD;" then onData(sender, msg, dist)
  elseif code == "SHZ;" then onDataZ(sender, msg, dist)
  elseif code == "SHW;" then onWant(sender, msg, dist) end
end

return Sh
end

ns.Share = build("FRG")
ns.ShareJ = build("FRJ", ns.Share)
return ns.Share
