# Paris de la Taverne sur Discord — conception (17/12/2026)

## Pourquoi

Les paris de la Taverne (16/12, `2026-12-16-paris-taverne-design.md`) vivent sur le site. Flo, le 17/12 : « adapte le bot
à faire ça via discord, ça serait plus simple », « avec un canal ». Les joueurs passent leurs soirées sur Discord : y
voir les paris et y parier en deux clics, sans ouvrir le site. Puis : « fais un truc plus léché niveau UI/UX ».

## Décidé par Flo (17/12, maquettes `maquette-paris-discord.png` puis `maquette-paris-discord-v2.png`)

- **Un salon des paris**, lié par code comme le salon des sondages.
- **Acheter : montants tout prêts** (A), en **ticket** : un clic sur un montant remplit le ticket (mise, parts reçues,
  « si OUI gagne : N · +gain », prix avant → après), « ✅ Valider le pari » achète, « Changer » revient aux montants,
  « Autre… » ouvre une fenêtre.
- **Parient depuis Discord** : les Discord liés à un compte, **comptes sans connexion compris**.
- **Création et gestion : sur le site seulement** (ni `/pari`, ni « Gérer » sur Discord).
- **Pari tranché : rien de plus** que la mise à jour du message.
- **Style : A, carte illustrée** dessinée par le site (grands pourcentages OUI / NON, barre, courbe, pot), dans un
  cadre Discord à bandeau (doré ouvert, orange fermé, vert tranché, gris annulé) ; heures en horodatages Discord (fuseau
  de chacun, « dans 2 heures » vivant) ; boutons « OUI · 0,62 », « NON · 0,38 », « 🎟️ Mes parts », « Sur le site » ; cote
  « ×1,61 » ; « Mes parts » en ticket (parts, payées, valent maintenant, si OUI gagne).

## Approches

1. **Retenue : comme les sondages.** Le site tient la liste des messages à poser ou refaire (`discord_changed_at` /
   `discord_synced_at`), le bot la relève, pose ou modifie le message, et transmet chaque clic à l'API interne. Prix,
   soldes et règles restent ceux du site (`lib/tavern-bets.ts`) ; la carte est dessinée par l'API.
2. Écartée : le bot calcule et décide lui-même (deux vérités pour les jetons).
3. Écartée : le site poste lui-même sur Discord (la clé du bot ne quitte pas le bot).

## Ce qu'on construit

### Salon des paris
- `groups.bets_guild_id`, `bets_channel_id`, `bets_channel_name`, `bets_link_code_hash`, `bets_link_code_expires_at`
  (migration **0062**). Encart « Salon des paris » dans Administration › Discord (sous celui des sondages), code à taper
  avec `/forever-lier`, « Délier ». Mêmes refus que les sondages (salon déjà pris par un autre usage ou une autre guilde).
- Rapport du nom de salon renommé, comme les autres salons liés (`linked-channels`, `channel-name`).
- **Sans salon des paris lié, rien n'est posté** (pas de repli sur #raids).
- Lier ou changer de salon : les paris pas encore tranchés quittent l'ancien salon (message effacé) et sont reposés ;
  délier : leurs messages sont effacés. Les messages des paris terminés restent où ils sont.
- Guilde supprimée : messages des paris effacés.

### Messages
- `tavern_bets.discord_channel_id`, `discord_message_id`, `discord_changed_at`, `discord_synced_at`.
- `discord_changed_at` = maintenant à chaque changement visible : ouverture (création par un bookmaker, validation),
  achat, revente, fermeture, tranché, annulé, saison nouvelle.
- **File** (`GET /internal/discord/bets/outbox`) : paris de guildes au salon lié et Taverne allumée, statut ouvert,
  tranché ou annulé (jamais les propositions), avec `synced < changed`, ou ouverts dont la fin est passée après le
  dernier envoi ; 20 au plus, les plus anciens d'abord. Le bot publie et rapporte (`POST …/:id/published`).
- **Le bot** : relève à chaque passage (comme les sondages) ; au plus un envoi toutes les **5 s** par pari (les achats
  rapprochés sont regroupés) ; un message effacé à la main est reposé.
- **Carte** : `GET /internal/discord/bets/:id/card.png` (PNG 1120 × 420, deux fois la taille d'affichage), dessinée en SVG
  puis rendue par sharp ; le texte est converti en tracés depuis les polices du site (Marcellus SC, Geist) avec
  opentype.js, sans dépendre des polices du serveur. Contenu : OUI / NON, pourcentages, « 0,62 jeton la part · ×1,61 »,
  barre, courbe du prix de OUI depuis l'ouverture, « Pot 1 240 jetons · 9 parieurs » ; tranché : « OUI gagne » ;
  annulé : « Annulé · remboursé ». Langue de la guilde.
- **Message** (blocs Discord récents, Components V2) : cadre à bandeau, ligne « 🎲 Taverne · pari de <guilde> »,
  question, raid lié avec son heure, carte, « ⏳ Fin des achats <dans 2 heures> · <jeudi 18 décembre 21:15> » (ou
  « ⏸ Achats fermés · en attente du résultat », « ✅ OUI gagne · tranché par X », « Annulé · tout le monde est
  remboursé »), boutons, pied « Bookmaker X · Y ne parie pas · une part gagnante rapporte 1 jeton ». Tranché : « N
  gagnants se partagent M jetons · P parieurs » et « 🏆 Meilleur gain : X +N » (que du positif ; rien si aucun gain).

### Parier depuis Discord
- Identité : `users.discord_id` (compte ou compte sans connexion) **et** membre de la guilde du pari. Sinon :
  - Discord sans compte : « Pour parier, lie ton Discord à ton compte (Compte & sécurité), ou demande à un officier de
    te lier. » ;
  - compte pas membre de cette guilde : « Tu n'es pas membre de cette guilde. »
- Les refus du site restent (pari fermé, créateur, exclu, solde, bookmaker qui a des parts n'a rien à voir ici).
- **OUI / NON** → ticket (réponse visible du joueur seul) : solde, montants **50, 100, 250, 500** (seulement ceux ≤ solde ;
  si le solde est sous 50 : « Tout (N) »), « Autre… » (fenêtre, 1 à son solde). Un montant choisi remplit le ticket,
  calculé par le site au moment du clic. « ✅ Valider le pari » achète **ce montant** au prix du moment ; la réponse dit
  les parts vraiment reçues et le solde restant, et précise si le prix a bougé depuis le ticket.
- **🎟️ Mes parts** → ticket : parts par côté, payées, valent maintenant (± en couleur), si OUI / NON gagne ; « Revendre
  tout · N » (ouvert seulement), « Revendre une partie… » (fenêtre : une case par côté possédé) ; solde. Sans parts :
  « Tu n'as pas de parts dans ce pari » et le solde. Tranché : ce que le ticket a rapporté.
- **Sur le site** : lien vers `/groups/<id>/membres/taverne/paris?pari=<id>` (pas pour un compte sans connexion : pas de
  connexion possible ; le bouton reste, c'est le même message pour tous).

### Textes
Bot : français et anglais (catalogue du bot) ; site : l'encart, en français et en anglais ; carte : langue de la guilde.
Page Confidentialité : les paris peuvent être faits depuis Discord (même donnée gardée). Pas de Nouveauté (paris en
essai). Ni addon.

## Non-objectifs
`/pari`, « Gérer », exclusions et propositions sur Discord ; MP ; ligne en plus quand un pari est tranché ; or.

## Anti-objectifs
- Un prix ou un solde calculé par le bot (le site est seul juge).
- Un joueur qui achète plus ou autre chose que ce que son ticket montrait sans le savoir (la réponse le dit).
- Des rafales d'éditions Discord à chaque achat (limite de débit du bot).
- Poster dans #raids ou un autre salon que celui des paris.

## Laissé au constructeur
Forme exacte des routes internes et des identifiants des boutons ; découpage `bets-core.ts` (rendu pur, testé) /
`bets.ts` (branchement) côté bot, `lib/bet-card.ts` côté API ; tests : API (file, identité, achat, revente, carte PNG),
bot (rendu, identifiants), web (encart, i18n), e2e (lier le salon des paris : code affiché).
