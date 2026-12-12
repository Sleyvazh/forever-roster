# Sécurité

Ce document décrit ce que l'application protège, contre quoi, et comment. Les références renvoient à l'OWASP ASVS 4.0 et à l'OWASP Top 10 (2021).

## Actifs et menaces

| Actif | Menace principale | Protection |
|---|---|---|
| Comptes | vol de mot de passe, bourrage d'identifiants, prise de contrôle de session | Argon2id, HIBP, verrouillage, sessions serveur révocables, cookies `__Host-` |
| Personnages et raids | modification par un autre joueur | contrôle d'accès côté serveur sur chaque route, 404 pour les non-membres |
| Invitations | réutilisation ou fuite du lien | jeton aléatoire haché, expiration, nombre d'utilisations, révocation |
| Adresse e-mail | énumération des comptes | réponses identiques que le compte existe ou non |

## Authentification (ASVS V2, Top 10 A07)

- **Stockage des mots de passe** : Argon2id avec les paramètres OWASP (19 MiB, 2 itérations, parallélisme 1) via `@node-rs/argon2`.
- **Politique** : 12 à 128 caractères, sans règle de composition (NIST SP 800-63B), liste noire locale, refus d'un mot de passe contenant l'adresse e-mail.
- **Mots de passe compromis** : vérification Have I Been Pwned par k-anonymity. Seuls les 5 premiers caractères du SHA-1 sont envoyés, avec l'en-tête `Add-Padding`. Si le service est injoignable, on laisse passer pour ne pas bloquer les inscriptions.
- **Confirmation d'e-mail** obligatoire avant la première connexion par mot de passe.
- **Anti-énumération** : même réponse à l'inscription (le titulaire réel reçoit un e-mail l'avertissant de la tentative), au mot de passe oublié et aux échecs de connexion. Un hash factice est vérifié quand le compte n'existe pas, pour garder un temps de réponse constant.
- **Force brute** : limitation par IP (`@fastify/rate-limit`, 20 requêtes / 15 min sur les routes d'authentification) et verrouillage du compte 15 minutes après 10 échecs. Le verrouillage n'est pas annoncé, pour ne pas confirmer l'existence du compte.
- **Liens e-mail** : jeton de 256 bits, stocké haché (SHA-256), à usage unique, 24 h pour la confirmation, 30 min pour la réinitialisation. Le jeton est placé dans le fragment `#` de l'URL : il n'apparaît ni dans les journaux du serveur ni dans l'en-tête `Referer`, et le front l'efface de la barre d'adresse.
- **E-mails** : aucun texte saisi par un utilisateur n'y est inséré, pas même le pseudo. Sinon, quelqu'un pourrait s'inscrire avec l'adresse d'une autre personne et un pseudo piégé, et lui faire envoyer un message d'hameçonnage depuis notre domaine. Envoi en texte et en HTML (échappé), en-tête `Auto-Submitted`, SPF, DKIM et DMARC sur le domaine.
- **Réinitialisation** : ferme toutes les sessions ouvertes. Un changement de mot de passe ferme toutes les autres.
- **Un seul lien actif à la fois** : demander un nouveau lien (confirmation ou réinitialisation) annule les précédents. Utiliser un lien, ou changer son mot de passe, annule aussi les liens de réinitialisation encore en attente.

## Sessions (ASVS V3)

- Sessions **côté serveur** en base : le cookie contient un jeton aléatoire de 256 bits, la base n'en garde que le SHA-256. Une fuite de la base ne donne donc aucune session utilisable.
- Cookie `__Host-fr_sid` : `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, sans `Domain`.
- Durée absolue de 30 jours, expiration après 7 jours d'inactivité.
- Rotation à la connexion : l'ancienne session du navigateur est révoquée (anti-fixation).
- Page « Compte & sécurité » : liste des sessions (appareil, IP, dernière activité) et révocation unitaire ou globale.

## CSRF (ASVS V4.2, V13)

Deux protections cumulées sur toute requête `POST`, `PUT`, `PATCH` ou `DELETE` :

1. l'en-tête `Origin` (ou à défaut `Referer`) doit être exactement `APP_ORIGIN` ;
2. si une session existe, l'en-tête `X-CSRF-Token` doit correspondre au jeton synchronisé de la session (comparaison en temps constant).

S'y ajoute `SameSite=Lax` sur le cookie. La liaison d'un compte Battle.net démarre par un `POST` protégé, pour empêcher un site tiers de lancer une liaison à l'insu de l'utilisateur.

Exception : les routes de Roster Companion sans cookie (`/api/sync/*`, `/api/devices/self`, `/api/devices/pair` et `/pair/poll`) n'ont pas ces contrôles. Elles s'authentifient par un jeton `Authorization: Bearer`, qu'un navigateur n'envoie jamais tout seul, ou ne demandent pas de compte ; elles ignorent le cookie de session. La validation d'un appairage (`/pair/approve`, `/pair/deny`) reste une route à cookie, avec `Origin` et jeton CSRF.

## OAuth Battle.net

- Flux *authorization code*. Le `state` fait 256 bits, est stocké haché avec une expiration de 10 minutes **et** posé dans un cookie `HttpOnly` limité au chemin `/api/auth/battlenet`. Le callback exige que les deux correspondent. Cela bloque le *login CSRF*, où un attaquant ferait lier son propre compte Battle.net à la session de la victime.
- En mode liaison, le compte lié doit être celui qui a lancé le flux et être toujours connecté.
- L'identité est lue sur l'endpoint `userinfo`, dont la réponse est validée avec zod.
- Le secret client reste côté serveur (authentification HTTP Basic sur l'endpoint `token`).

## Discord (liaison et bot)

- **Liaison du compte** : même flux OAuth que Battle.net (state de 256 bits haché en base + cookie `HttpOnly` limité à `/api/auth/discord`, démarrage en POST protégé CSRF). Portée `identify` seulement : le site ne reçoit que l'identifiant et le pseudo Discord, jamais l'e-mail ni la liste des serveurs. Un compte Discord ne peut être lié qu'à un seul compte du site. La liaison sert au bot, pas à se connecter au site.
- **API interne** : le bot n'a aucun accès à la base. Il passe par une API à part, sur le port 3001, joignable uniquement sur le réseau Docker. Caddy ne la relaie pas et le port n'est pas publié. Chaque requête porte un secret partagé de 256 bits (`INTERNAL_API_SECRET`), comparé en temps constant. Sans ce secret, l'API interne ne démarre pas.
- **Mêmes règles que le site** : les inscriptions depuis Discord passent par les mêmes fonctions que celles du site (le perso doit appartenir au joueur, la spé doit exister pour sa classe). Lier un salon ou créer un raid exige que le compte Discord soit lié à un **officier** du groupe. Le code de liaison d'un salon est aléatoire, haché en base, valable 30 minutes et à usage unique.
- **Boutons forgés** : n'importe quel client Discord peut envoyer un `custom_id` arbitraire. Le bot le valide (format, UUID, statut connu) et le site revérifie tout de son côté. Un joueur ne peut agir que sur sa propre inscription, identifiée par l'ID Discord que Discord fournit (non falsifiable).
- **Contenu publié** : pseudos et noms de persos échappés (mise en forme Markdown), mentions désactivées (`allowed_mentions` vide). Un pseudo ne peut donc ni pinger `@everyone`, ni casser l'annonce.
- **Rappels privés** : envoyés uniquement aux inscrits du raid (pas aux absents). Pour un compte lié, seulement si l'option est activée (désactivable à tout moment) ; pour une inscription libre, le joueur arrête les rappels en se désinscrivant. La réservation du rappel est atomique (un seul envoi par raid et par date).
- **Moindre privilège** : intent `Guilds` seul (le bot ne lit aucun message ni la liste des membres). Droits Discord : voir le salon, envoyer des messages, intégrer des liens. Bot privé (non public).
- **Secrets** : `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN` et `INTERNAL_API_SECRET` sont uniquement dans le `.env` du serveur (droits 600), saisis sans écho. Ils ne sont jamais dans le dépôt ni dans les journaux (en-tête `Authorization` masqué).

## Mises à jour en direct (/api/events)

- Flux Server-Sent Events réservé aux sessions valides. La connexion est coupée au bout de 15 minutes, et le navigateur se reconnecte : la session est donc revérifiée régulièrement.
- Un événement ne contient aucune donnée : seulement « tel raid / tel groupe a changé » (et le pseudo de l'officier qui a modifié une compo). La page recharge ensuite par les routes habituelles, qui appliquent les contrôles d'accès.
- Un utilisateur ne reçoit que les événements des groupes dont il est membre ; la liste est relue quand il rejoint, quitte ou est retiré d'un groupe.
- Compo modifiée à plusieurs : chaque enregistrement porte la version de départ ; le serveur fusionne les changements indépendants et refuse (409) ceux qui se contredisent.

## Contrôle d'accès (Top 10 A01)

- Chaque route vérifie le propriétaire ou le rôle dans le groupe côté serveur (`requireRole`).
- Un non-membre qui demande un groupe, un raid ou un personnage reçoit **404**, sans confirmation que la ressource existe. Un membre sans le rôle requis reçoit 403.
- Hiérarchie des rôles : un officier ne peut retirer que des membres, seul le propriétaire change les rôles, et le propriétaire ne peut pas quitter le groupe sans le transférer.
- Composition de raid : chaque personnage placé doit appartenir à un membre du groupe, et chaque inscrit sans compte placé doit être une inscription libre de ce raid. Une place ne peut être occupée qu'une fois, et un personnage ou un inscrit n'occupe qu'une place.
- Les invitations sont consommées par un `UPDATE` atomique, ce qui empêche de dépasser le nombre d'utilisations avec des requêtes simultanées.

## Validation et injection (ASVS V5, Top 10 A03)

- Toutes les entrées passent par des schémas zod stricts : longueurs, énumérations issues des données de jeu, bornes numériques.
- Les liens de build n'acceptent que `https:`. Un lien `javascript:` enregistré puis cliqué par un autre membre du groupe serait une XSS stockée.
- SQL uniquement via Drizzle, avec requêtes paramétrées.
- React échappe tout le contenu affiché. Aucun `dangerouslySetInnerHTML`.
- Corps de requête limité à 256 Ko, nombre de personnages, de groupes et de raids plafonné.

## Images envoyées (avatar, portraits)

- Le navigateur recadre l'image, puis le serveur la **ré-encode entièrement** avec sharp (libvips) : décodage, recadrage 200 × 200, sortie WebP. Le fichier stocké est toujours une image produite par le serveur, jamais le fichier reçu. Un fichier polyglotte (image + HTML ou script) ne survit pas.
- La signature du fichier (« magic bytes ») est vérifiée : PNG, JPEG ou WebP uniquement. Le `Content-Type` annoncé par le client ne suffit pas.
- Les métadonnées (EXIF, dont la position GPS d'une photo de téléphone) sont supprimées.
- Protections contre les abus : 2 Mo maximum par envoi, 4096 × 4096 pixels maximum au décodage (contre les « bombes de décompression »), 30 envois par quart d'heure.
- Stockage en base (≈ 10 Ko par image), donc compris dans les sauvegardes. L'identifiant change à chaque envoi, et l'ancienne image est supprimée.
- Lecture sur `/api/images/:id`, réservée au propriétaire et aux membres de ses groupes, avec un 404 pour les autres. Réponse en `image/webp` avec `nosniff` et `Content-Disposition: inline`, sous la CSP stricte de l'API.

## Addon en jeu et échanges par copier-coller

- **Aucun secret dans l'addon :** il n'a ni jeton ni session. Un addon WoW n'a pas d'accès réseau ni disque (hors sa sauvegarde dans `WTF`), et ne peut pas lancer d'actions protégées : les échanges passent par le copier-coller du joueur, connecté au site comme d'habitude (session, CSRF).
- **Téléchargement :** `/downloads/ForeverRoster.zip` est construit avec le front à partir de `addon/ForeverRoster` et du code commun `addon/shared` (seulement des `.lua`, `.toc`, `.xml`, la police des titres `.ttf` et sa licence `.txt`, le logo `.tga` ; chemins fixes, pas de traversée possible), servis en HTTPS avec `Content-Disposition: attachment` et `Cache-Control: no-cache`. Le zip est reproductible ; son empreinte SHA-256 est affichée sur la page Addon (et dans `<nom>.zip.sha256`) et le code source est public.
- **Du jeu vers le site (FRC) :** le texte collé est lu champ par champ (nombres, identifiants UUID, statuts et emplacements sur liste blanche, 50 persos et 2 000 lignes au plus), puis envoyé aux routes habituelles, qui revérifient tout (zod) et le droit d'accès : un joueur ne modifie que ses propres fiches, et ne s'inscrit qu'aux raids de ses groupes. Le texte n'est jamais interprété comme du HTML (React échappe l'affichage).
- **Du site vers le jeu (FRG, FRR) :** réservé aux membres du groupe ; il ne contient que ce qu'ils voient déjà sur le site (prénoms des persos, raids, patrons, BiS). Le site retire `;`, `|` et les retours à la ligne, et l'addon retire de nouveau `|` (couleurs, liens et textures du jeu) et borne la longueur de chaque texte avant de l'afficher ou de l'annoncer dans le chat. L'addon ne fait que lire ces données : jamais `loadstring` ni exécution de texte.
- **Chat :** l'addon n'écrit dans le raid ou le groupe que sur un clic (« Annoncer »).
- **Entre joueurs (partage en jeu) :** des données reçues d'un autre joueur ne sont appliquées que si la signature du site est valable (RSA-2048, clé publique dans l'addon, `SiteKey.lua`) et si le joueur est membre du groupe ; messages bornés (255 octets, 400 morceaux, 60 000 octets par texte, 2 textes par expéditeur). Format compressé (Forever Roster 1.7.4) : la bibliothèque LibDeflate (1.0.2-release, licence zlib, copiée telle quelle ; empreinte dans `addon/README.md`) ne sert qu'à compresser et à encoder ; la décompression est faite par le code de l'addon (`Inflate.lua`), qui s'arrête à 60 000 octets de sortie (le décompresseur de la bibliothèque n'a pas de limite : 30 Ko y deviennent 30 Mo). Un texte décompressé passe ensuite par la même vérification de signature ; après 20 versions illisibles dans une session, l'addon ne lit plus que l'ancien format.

## Roster Companion (appli de synchro, en option)

- **Appairage sans mot de passe** (façon RFC 8628) : l'appli demande un code (8 consonnes, 10 minutes, usage unique) et un identifiant secret ; le joueur valide le code sur le site, connecté ; l'appli reçoit son jeton une seule fois (une mise à jour conditionnelle empêche deux remises). La page de validation affiche le nom de l'appareil, son système, son IP et le code à comparer, avec un avertissement contre l'hameçonnage par code (« si tu n'as pas lancé l'appli toi-même, refuse »). Demandes limitées à 5 par IP et par 10 minutes ; attente trop rapprochée → `slow_down`.
- **Jeton par appareil** (`rc_` + 256 bits) : seul son SHA-256 est stocké. Il ne vaut que pour la synchro (`/api/sync`) et pour se délier : `requireAuth` exige une session, donc aucune route du site ne l'accepte. Révocable dans Compte & sécurité (« Appareils reliés ») ou depuis l'appli ; au-delà de 10 appareils, le plus ancien est délié. Journal : appareil relié, appairage refusé, appareil délié.
- **Même import que le Ctrl+V** : le texte envoyé passe par le même lecteur (`parseCharacterExports`, `parseRaidLogs`), les mêmes contrôles (zod, combinaisons race / classe, droits d'officier pour un bilan) et la même logique serveur (`lib/addon-import.ts`). Un perso inconnu n'est jamais créé sans réponse du joueur.
- **Côté poste (appli, `apps/companion`)** :
  - jeton de l'appareil dans le coffre du système (`keyring` : Gestionnaire d'identification de Windows ; sous Linux, Secret Service), sinon, sous Linux sans coffre, dans un fichier privé (droits 600, dossier 700, écrit par renommage) ; jamais dans `state.json`, le journal ni le diagnostic copiable ; jeton refusé par le site (appareil délié) → effacé, l'appli redemande un appairage ;
  - sauvegarde de l'addon lue par un lecteur de données (`core/src/lua.rs`) : tables, chaînes, nombres et booléens seulement, profondeur bornée, tout appel de fonction ou expression refusé ; jamais exécutée ; tailles bornées (200 blocs, 64 Ko par bloc) ;
  - écriture limitée à `Interface\AddOns\ForeverRoster_Data` et ses copies `ForeverRoster_Data1` à `20` : chaînes Lua échappées octet par octet (fichier en ASCII pur, aucun texte du site ne peut fermer la chaîne ni ajouter du code), fichier temporaire puis renommage ; le `## Interface:` recopié de l'addon principal n'accepte que chiffres, virgules et espaces ;
  - HTTPS obligatoire vers les deux sites (TLS et proxy de Windows ; rustls et certificats du système sous Linux) ; adresses des sites fixes dans la version publiée ; l'interface n'ouvre dans le navigateur que des adresses de ces sites ;
  - interface : CSP stricte (`default-src 'self'`, pas de script inline ni de connexion externe), `freezePrototype`, permissions Tauri réduites au déplacement et à la réduction de la fenêtre ;
  - installateur pour l'utilisateur seulement (pas de droits administrateur) ; AppImage sous Linux, sans installation ; non signés pendant la bêta pour le système (les mises à jour restent signées pour l'updater) (signature et vérification de l'addon téléchargé : lot K4).

## En-têtes et transport (ASVS V14)

- Caddy : HTTPS automatique, HSTS, CSP stricte (`default-src 'self'`, pas de script inline, `frame-ancestors 'none'`), `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `COOP`.
- Polices servies localement (`@fontsource`) : aucune requête vers un tiers, CSP simplifiée, pas de fuite d'IP vers Google Fonts (RGPD).
- API : `helmet`, `Cache-Control: no-store` sur les réponses d'authentification, erreurs génériques sans trace de pile.

## Journalisation (ASVS V7, Top 10 A09)

- Journal d'audit en base : inscriptions, connexions réussies ou échouées, verrouillages, changements et réinitialisations de mot de passe, révocations, liaisons Battle.net, actions de groupe. IP et user-agent sont conservés 12 mois (purge automatique, `apps/api/src/lib/purges.ts`) ; les actions de groupe restent dans le journal du groupe, sans IP ni user-agent. À la suppression d'un compte, IP et user-agent de ses événements sont effacés tout de suite.
- Journaux des conteneurs : rotation par taille (`json-file`, 3 × 10 Mo par conteneur).
- Les journaux applicatifs masquent `Cookie`, `Authorization`, `X-CSRF-Token` et `Set-Cookie`.

## Serveur

- Debian 13, correctifs de sécurité installés automatiquement (`unattended-upgrades`).
- SSH : clé ed25519 uniquement, connexion root interdite, un seul utilisateur autorisé, 3 tentatives maximum.
- Pare-feu UFW (IPv4 et IPv6) : seuls SSH (avec limitation de débit), HTTP et HTTPS sont ouverts.
- fail2ban bannit une IP pendant 1 h après 5 échecs SSH en 10 minutes.
- Pas d'utilisateur dans le groupe `docker`, équivalent à root : tout passe par `sudo`.
- Sauvegardes quotidiennes de la base, lisibles par root uniquement (pas encore chiffrées), vérifiées à chaque exécution, avec restauration testée. Voir [docs/operations.md](docs/operations.md).

## Conteneurs

- API : image `node:24-alpine`, utilisateur `node`, système de fichiers en lecture seule, `cap_drop: ALL`, `no-new-privileges`.
- Bot Discord : même durcissement que l'API (lecture seule, `cap_drop: ALL`, utilisateur `node`), aucun port ouvert, réseau interne seulement vers l'API.
- PostgreSQL : aucun port publié.
- Dépendances : Dependabot, `npm audit --omit=dev` et CodeQL (`security-extended`) dans la CI.

## Limites connues et évolutions prévues

- Pas encore de double authentification (TOTP / WebAuthn). C'est la prochaine étape logique.
- Le verrouillage de compte peut servir à bloquer volontairement un joueur (déni de service ciblé). Il est atténué par la courte durée et par la connexion Battle.net, qui reste possible.
- Les alertes `npm audit` sur esbuild concernent uniquement les outils de développement (serveur de dev de tsup et drizzle-kit), pas le code livré.

## Signaler une vulnérabilité

Ouvre une *security advisory* privée sur le dépôt GitHub plutôt qu'une issue publique.
