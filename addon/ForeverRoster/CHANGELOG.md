# Forever Roster changelog

Envoyé sur CurseForge avec chaque version (scripts/curseforge.mjs lit la section « ## <version> ») : anglais d'abord, comme le demande CurseForge, puis français. Ce fichier n'est pas dans le zip de l'addon.

## 1.14.0

- **PvP ranks and games on the website**: once an officer has opened it in the website's Tavern and you have turned it on for yourself there, the addon sends your ranks and battlegrounds with your sync. Everything recorded so far is sent, 200 games at a time. The names of the players in your group are never sent.
- Nothing is sent as long as you have not turned it on on the website. Options › PvP shows which it is.

Français :

- **Rangs et parties JcJ sur le site** : quand un officier l'a ouvert dans la Taverne du site et que tu l'y as activé pour toi, l'addon envoie tes rangs et tes champs de bataille avec ta synchro. Tout ce qui est déjà noté part, 200 parties à la fois. Le nom des joueurs de ton groupe n'est jamais envoyé.
- Rien n'est envoyé tant que tu ne l'as pas activé sur le site. Options › JcJ dit où tu en es.

## 1.13.0

- **PvP tab** (off by default: Options › PvP, or `/fr pvp`): a timeline of the 14 ranks. Click a rank to see its reward, whether you already have it, when you reached it, or about how many games are left before it (from your last 20 games).
- **Your battlegrounds**: wins and losses, in total and per battleground; for each game, rank points, honor, duration, queue time, your scores and the players in your group. One chat line after each battleground (can be turned off).
- **Honor to save**: open the PvP vendor once, choose the items you want, and the addon adds up the honor and marks you need. Prices are the vendor's, never guessed.
- One timeline per character, plus a total for all of them. While the tab is off, nothing is recorded. Games played before you turn it on cannot be recovered.

Français :

- **Onglet JcJ** (coupé d'office : Options › JcJ, ou `/fr jcj`) : une frise des 14 rangs. Un clic sur un rang montre sa récompense, si tu l'as déjà, quand tu l'as passé, ou combien de parties il te reste environ (d'après tes 20 dernières).
- **Tes champs de bataille** : victoires et défaites, en tout et par champ de bataille ; pour chaque partie, points de rang, honneur, durée, attente, tes scores et les joueurs de ton groupe. Une ligne dans le chat après chaque champ de bataille (elle se coupe).
- **Honneur à économiser** : ouvre une fois le marchand JcJ, choisis les objets que tu veux, et l'addon additionne l'honneur et les marques qu'il te faut. Les prix sont ceux du marchand, jamais devinés.
- Une frise par perso, et un total pour tous. Tant que l'onglet est coupé, rien n'est noté. Les parties jouées avant de l'allumer ne peuvent pas être retrouvées.

## 1.12.3

- **Raid Journal, Barrow Deeps**: Umbrinoth, the hidden boss behind Sonya Darkhallow, is now the ninth boss of the list, with his loot table (23 items). He has no base tactic yet: officers can write one on the website.

Français :

- **Journal de raid, Barrow Deeps** : Umbrinoth, le boss caché derrière Sonya Darkhallow, est maintenant le neuvième boss de la liste, avec sa table de butin (23 objets). Il n'a pas encore de tactique de base : les officiers peuvent en écrire une sur le site.

## 1.12.2

- **Dungeon runs with 10 spots**: Upper Blackrock Spire can now be proposed as a run on the website (levels 58-60, 2 tanks, 2 healers and 6 DPS by default), and an "Other" run can have 5 or 10 spots. The Runs tab shows up to 10 players per role (an older addon stops at 5 per role, so a run with 6 DPS shows 9 spots there).
- **"Invite all 9"**: for a run with 10 spots, the creator's invite button turns the group into a raid by itself: 4 invites first, the raid conversion as soon as one player has joined, then the remaining invites. Already in a group: the raid conversion is asked right away. Already in a raid: all invites go at once. A run with 5 spots never turns the group into a raid.
- **Raid comp, "Invite"**: same behaviour. In a group that is already formed, the raid conversion no longer waits for an invited player to join; invites still waiting after 5 minutes are dropped, so a group formed later for something else is not turned into a raid.

Français :

- **Sorties à 10 places** : Upper Blackrock Spire se propose maintenant en sortie sur le site (niveaux 58-60, 2 tanks, 2 heals et 6 DPS par défaut), et une sortie « Autre » peut avoir 5 ou 10 places. L'onglet Sorties montre jusqu'à 10 joueurs par rôle (un addon plus ancien s'arrête à 5 par rôle : une sortie à 6 DPS y paraît à 9 places).
- **« Inviter les 9 »** : pour une sortie à 10 places, le bouton d'invitation du créateur passe le groupe en raid tout seul : 4 invitations d'abord, le passage en raid dès qu'un joueur a rejoint, puis les autres invitations. Déjà en groupe : le passage en raid est demandé tout de suite. Déjà en raid : tout part d'un coup. Une sortie à 5 places ne passe jamais le groupe en raid.
- **Compo de raid, « Inviter »** : même comportement. Dans un groupe déjà formé, le passage en raid n'attend plus qu'un invité rejoigne ; les invitations encore en attente au bout de 5 minutes sont abandonnées, pour qu'un groupe formé plus tard pour autre chose ne passe pas en raid.

## 1.12.1

- **Journal and pickers**: the section toggles of the Journal's Tactics pane, the arrows of the pickers (Journal, Heals, Strat), the rotation order arrows of the Strat tab, the font picker of the note frames' options and the trail of the death rolls now use the addon's own chevrons instead of the game's buttons and text characters.

Français :

- **Journal et listes** : les plis des sections du volet Tactique du Journal, les flèches des listes de choix (Journal, Soins, Strat), les flèches d'ordre de la rotation de l'onglet Strat, le choix de la police dans les options des cadres de note et le fil des jets du death roll prennent les chevrons de l'addon à la place des boutons du jeu et des caractères du texte.

## 1.12.0

- **Raid Journal**: a new "Journal" tab for the three raids (Barrow Deeps, Hyjal Summit, Onyxia's Lair). It lists the bosses, with the ones killed since the raid reset (the game's reset when it can be read) and the number of tries. When you enter one of these raids, a chat line reminds you of `/fr journal`; an option (Options › Journal) opens it by itself instead (never in combat). Its page follows the boss you fight (it changes when the fight ends if the window was already open), moves to the next boss after a kill and, out of combat, shows the boss you target; a boss you pick yourself stays shown until the next boss fight.
- **Tactics by role**: a base text for each of the 22 bosses. The blocks keep their order: the block for your role is open, the others are folded. The raid leader and assistants can announce a summary in the raid chat. 12 of the 22 base tactics are marked "to be confirmed": they were written from guides and not yet checked in game, and officers can correct them.
- **Tactics edited by the guild**: officers can edit a tactic on the website (raid page › Prep › the boss's sheet › "Tactics"); the guild's version replaces the base text for its members.
- **Room plan**: prepared on the website ("Plan", next to "Tactics"): up to 8 positions with the raid markers, a name, a role and players. In game, a player placed in the plan sees "Your spot: …". The raid leader and assistants can move a player, send the change to the raid ("Send to the raid") and announce the plan in the chat ("Announce").
- **Raid map**: "Raid map", at the top of the boss list, shows the map of Onyxia's Lair (wheel to zoom, drag to move). Barrow Deeps and Hyjal Summit have no map yet ("No map for this raid"). A boss appears on the map (numbered dot, green once killed, blue for the next one; a click opens its page) only after the website's administrator has placed it; until then the map shows without dots. In the Plan pane, a boss placed with its room frame gets the picture of the room behind the positions; otherwise the background stays plain.
- **Narrow window**: below 720 pixels of width (down to the minimum, 640 × 480), the list of bosses becomes a drop-down menu above the page, which then uses the full width.
- **Loot**: for each boss, what dropped tonight and who got it, then the boss's whole loot table (items you already wear are marked, and so are BiS items). Once the website knows at least 10 kills of a boss, all guilds included, each item also shows how many times it dropped in those kills ("4 / 14": 4 times in 14 kills); before that, no figure.
- **Raid reports** now record the bosses killed, with the time and the number of tries.
- **For the data**: the Journal's data come in a second signed block (`FRJ`), placed before the guild block in the same text, by the same routes (paste, Roster Companion, sharing between players). An addon 1.11.0 that receives the new text ignores that block. No new version of the Roster Companion app is needed.

Français :

- **Journal de raid** : un nouvel onglet « Journal » pour les trois raids (Barrow Deeps, Hyjal Summit, Onyxia's Lair). Il liste les boss, avec ceux tués depuis la remise à zéro du raid (celle du jeu quand elle est lisible) et le nombre d'essais. Quand tu entres dans l'un de ces raids, une ligne dans le chat te rappelle `/fr journal` ; une option (Options › Journal) l'ouvre tout seul à la place (jamais en combat). Sa page suit le boss que tu combats (elle change à la fin du combat si la fenêtre était déjà ouverte), passe au boss suivant après un kill et, hors combat, montre le boss que tu cibles ; un boss que tu choisis toi-même reste affiché jusqu'au prochain combat de boss.
- **Tactique par rôle** : un texte de base pour chacun des 22 boss. Les blocs gardent leur ordre : celui de ton rôle est ouvert, les autres sont repliés. Le chef du raid et ses assistants peuvent en annoncer un résumé dans le chat du raid. 12 des 22 tactiques de base sont marquées « à confirmer » : elles sont écrites d'après des guides et pas encore vérifiées en jeu, et les officiers peuvent les corriger.
- **Tactique retouchée par la guilde** : les officiers retouchent une tactique sur le site (page du raid › Préparation › fiche du boss › « Tactique ») ; la version de la guilde remplace le texte de base pour ses membres.
- **Plan de salle** : préparé sur le site (« Plan », à côté de « Tactique ») : jusqu'à 8 positions avec les marqueurs du raid, un nom, un rôle et des joueurs. En jeu, un joueur placé dans le plan voit « Ta place : … ». Le chef du raid et ses assistants peuvent déplacer un joueur, envoyer le changement au raid (« Envoyer au raid ») et annoncer le plan dans le chat (« Annoncer »).
- **Carte du raid** : « Carte du raid », en haut de la liste des boss, montre la carte d'Onyxia's Lair (molette pour zoomer, glisser pour la déplacer). Barrow Deeps et Hyjal Summit n'ont pas encore de carte (« Pas de carte pour ce raid »). Un boss apparaît sur la carte (point numéroté, vert une fois tué, bleu pour le prochain ; un clic ouvre sa page) seulement après que l'administrateur du site l'a placé ; d'ici là, la carte s'affiche sans points. Dans le volet Plan, un boss placé avec le cadre de sa salle montre l'image de la salle derrière les positions ; sinon le fond reste uni.
- **Fenêtre étroite** : en dessous de 720 pixels de large (jusqu'au minimum, 640 × 480), la liste des boss devient un menu déroulant au-dessus de la page, qui prend alors toute la largeur.
- **Butin** : pour chaque boss, ce qui est tombé ce soir et qui l'a reçu, puis toute la table de butin du boss (les objets que tu portes déjà sont marqués, les objets BiS aussi). Quand le site connaît au moins 10 kills du boss, toutes guildes comprises, chaque objet montre aussi combien de fois il est tombé sur ces kills (« 4 / 14 » : 4 fois sur 14 kills) ; avant, aucun chiffre.
- **Bilans de raid** : ils notent maintenant les boss tués, avec l'heure et le nombre d'essais.
- **Côté données** : les données du Journal arrivent dans un second bloc signé (`FRJ`), placé avant le bloc de la guilde dans le même texte, par les mêmes voies (collage, Roster Companion, partage entre joueurs). Un addon 1.11.0 qui reçoit le nouveau texte ignore ce bloc. Aucune nouvelle version de l'appli Roster Companion n'est nécessaire.

## 1.11.0

- **Loot follows the real recipient**: every item counts for whoever really received it. The master looter's awards (winner, method, roll) are now shared with the raid's addons, so each summary matches.
- **Items waiting with the master looter**: an item the master looter picks up with no winner is listed under "Items to hand over" as "pending, no winner". It counts for nobody until it is traded; "Mine" notes it for you, and an item never traded stays "kept" and does not count.
- **Every trade is tracked**: a trade of a raid item is spotted by each addon, including trades made by hand without the button, and the item then counts for whoever received it.
- **"Change the recipient" on the website**: an officer can fix who received an item from the raid summary page, and the change holds when the summary is sent again.

Français :

- **Le butin suit le vrai receveur** : chaque objet compte pour celui qui l'a vraiment reçu. Les attributions du maître du butin (gagnant, méthode, jet) sont partagées aux addons du raid, donc chaque bilan est le même.
- **Objets en attente chez le maître du butin** : un objet que le maître du butin ramasse sans gagnant apparaît dans « Objets à remettre » avec la mention « en attente, sans gagnant ». Il ne compte pour personne tant qu'il n'est pas échangé ; « Pour moi » le note pour toi, et un objet jamais échangé reste « gardé » et ne compte pas.
- **Tous les échanges sont repérés** : l'échange d'un objet du raid est vu par chaque addon, y compris à la main sans le bouton, et l'objet compte alors pour celui qui l'a reçu.
- **« Changer le receveur » sur le site** : un officier corrige qui a reçu un objet depuis la page du bilan du raid, et le changement tient quand le bilan est renvoyé.

## 1.10.1

- **Tavern**: fixed the "error (tavern) Texture:SetTexCoord(): Cannot set tex coords when texture has mask" error that broke the duel windows when a player's class icon was shown.
- **Battlegrounds**: a challenge is no longer refused because "the game hides the chat". If the game really hides the rolls from addons, the duel is cancelled with no loss and says so.

Français :

- **Taverne** : corrige l'erreur « error (tavern) Texture:SetTexCoord(): Cannot set tex coords when texture has mask », qui cassait les fenêtres du duel quand l'icône de classe d'un joueur s'affichait.
- **Champs de bataille** : un défi n'est plus refusé parce que « le jeu cache le chat ». Si le jeu cache vraiment les jets aux addons, le duel s'annule sans perte et le dit.

## 1.10.0

- **Tavern (death roll)**: a new "Tavern" tab for animated death rolls against anyone. Start a duel with `/dr [name]`, right-click a player then "Challenge to a death roll", or the "Challenge my target" button. Pick the start (1000 by default, 2 to 1,000,000) and the stake: **tokens**, **gold** or **nothing**. The roll is the game's real `/roll`, clicked by you; the addon reads the result from the chat. An opponent without the addon just types `/roll`, and "Warn" opens the chat box with the message ready (you press Enter).
- **Guild tokens**: 1,000 to start, **+1,000 every Wednesday at 5:00 (Paris time)**, no cap, with seasons. The website keeps the balances. A duel counts once the loser confirms it, by their Companion app or an officer, and the balance in game stays right in the meantime.
- **Gold**: the addon never moves any. The loser gets "You owe X g" with **Pay** (opens the trade) or **Later**; the ledger in the tab keeps who owes what.
- **`/dr essai`**: try a duel alone against a fictional opponent. Options › Tavern: receive challenges, show the guild's duels beside you, sounds, and the right-click fallback.
- **Website**: new "Tavern" page (Members › Tavern): your balance, the season's ranking (top 10 and your place), figures and latest duels. Off by default: guild owner and officers turn it on in Administration › Addon.

Français :

- **Taverne (death roll)** : un nouvel onglet « Taverne » pour des death rolls animés contre n'importe qui. Lance un duel avec `/dr [nom]`, par clic droit sur un joueur puis « Défier au death roll », ou avec le bouton « Défier ma cible ». Choisis le départ (1000 par défaut, de 2 à 1 000 000) et l'enjeu : **jetons**, **or** ou **pour rien**. Le jet est le vrai `/roll` du jeu, cliqué par toi ; l'addon lit le résultat dans le chat. Un adversaire sans l'addon tape simplement `/roll`, et « Prévenir » ouvre la zone de saisie du chat avec le message prêt (tu appuies sur Entrée).
- **Jetons de guilde** : 1 000 au départ, **+1 000 chaque mercredi à 5 h (heure de Paris)**, sans plafond, avec des saisons. Le site tient les soldes. Un duel compte quand le perdant le confirme, par son appli Companion ou un officier, et le solde en jeu reste juste en attendant.
- **Or** : l'addon n'en déplace jamais. Le perdant voit « Tu dois X po à … » avec **Payer** (ouvre l'échange) ou **Plus tard** ; le carnet de l'onglet garde qui doit quoi.
- **`/dr essai`** : essaie un duel seul contre un adversaire fictif. Options › Taverne : recevoir les défis, voir les duels de la guilde à côté, sons, et le clic droit par l'ancienne méthode.
- **Site** : nouvelle page « Taverne » (Membres › Taverne) : ton solde, le classement de la saison (10 premiers et ta place), les chiffres et les derniers duels. Coupée par défaut : le propriétaire et les officiers de la guilde l'activent dans Administration › Addon.

## 1.9.0

- **Strategy notes**: boss sheets (website, raid page, "Preparation" tab) get a **rotation** (tick "In order (rotation)": characters are numbered 1, 2, 3, for kicks for example) and a **strategy reminder** of up to 3 short lines, seen by the whole raid. A sheet can have only the reminder.
- **"Strat" frame, hidden by default**: turn it on in Options › Strategy notes. It shows your task first, with your place in the rotation ("Kick: 2nd (after Gorrak, then Kaelis)"), then the boss's reminder, and **stays shown during combat** (unless you choose to hide it). "Whole sheet" shows every line. It follows the encounter in progress, else the targeted boss, else the sheet the leader shows to everyone. Its look is set like the "Healing" frame, separately. With the frame on, the "Your task" banner no longer pops up when targeting the boss.
- **Edit in game**: in the new "Strat" tab, the raid leader and assistants change characters (add, remove, reorder the rotation, replace a missing player on every sheet), task names, instructions and the reminder, even fill in a boss left empty on the website, then "Send to the raid". "Announce to the raid" and "Whisper them their task" cover players without the addon. Try it alone with the test raid.
- The "Your task" banner and "Announce in /raid" show your place in the rotation and the reminder too.

Français :

- **Notes de strat** : les fiches de boss (site, page du raid, onglet « Préparation ») gagnent une **rotation** (case « Dans l'ordre (rotation) » : les persos sont numérotés 1, 2, 3, pour les kicks par exemple) et un **rappel de strat** de 3 lignes courtes au plus, vu par tout le raid. Une fiche peut n'avoir que le rappel.
- **Cadre « Strat », masqué par défaut** : à activer dans Options › Notes de strat. Il montre d'abord ta tâche, avec ta place dans la rotation (« Kick : 2e (après Gorrak, puis Kaelis) »), puis le rappel du boss, et **reste affiché pendant le combat** (sauf si tu choisis de le cacher). « Fiche entière » montre toutes les lignes. Il suit la rencontre en cours, sinon le boss ciblé, sinon la fiche que le chef montre à tout le raid. Son apparence se règle comme celle du cadre « Soins », à part. Cadre activé : le bandeau « Ta tâche » ne s'ouvre plus en ciblant le boss.
- **Retouche en jeu** : dans le nouvel onglet « Strat », le chef du raid et ses assistants changent les persos (ajout, retrait, ordre de la rotation, remplacement d'un absent dans toutes les fiches), les intitulés, les consignes et le rappel, et remplissent même un boss laissé vide sur le site, puis « Envoyer au raid ». « Annoncer au raid » et « Leur chuchoter leur tâche » couvrent ceux qui n'ont pas l'addon. Tout s'essaie seul avec le raid d'essai.
- Le bandeau « Ta tâche » et « Annoncer en /raid » donnent aussi la place dans la rotation et le rappel.

## 1.8.1

- **"Healing" tab, easier to read**: it now looks like the website's grid. Titled columns (tanks, the raid's groups, dispels), one box per instruction: gold when assigned, empty to click, greyed out when the player's class can't, green outline for a change not sent yet, "!" for a player who isn't in the raid, with a legend under the grid. At the top, pick the plan (base plan or a boss) and "Show this plan to the whole raid"; at the bottom, missing players to replace, "+ Add a raid member", changes to send, "Announce to the raid" and "Whisper them their instructions". The grid fits the window up to 40 players and updates by itself when another assistant sends changes.
- **Fixed**: the "Replace with…" and "+ Add a raid member" lists didn't open (1.8.0). A box assigned to a player whose class can't do it (for example after a replacement) is now flagged with an orange outline and can be removed with a click. "Show this plan to the whole raid" only appears for a plan the raid already has.

Français :

- **Onglet « Soins », plus lisible** : il reprend la grille du site. Colonnes titrées (tanks, groupes du raid, dissipations), une case par consigne : dorée quand elle est assignée, vide à cliquer, grisée quand la classe du joueur ne peut pas, contour vert pour un changement pas encore envoyé, « ! » pour un joueur qui n'est pas dans le raid, avec une légende sous la grille. En haut, le choix du plan (plan de base ou un boss) et « Montrer ce plan à tout le raid » ; en bas, les absents à remplacer, « + Ajouter un joueur du raid », les changements à envoyer, « Annoncer au raid » et « Leur chuchoter leur consigne ». La grille tient dans la fenêtre jusqu'à 40 joueurs et se met à jour toute seule quand un assistant envoie ses changements.
- **Corrigé** : les listes « Remplacer par… » et « + Ajouter un joueur du raid » ne s'ouvraient pas (1.8.0). Une case assignée à un joueur dont la classe ne peut pas (après un remplacement, par exemple) est maintenant signalée d'un contour orange et s'enlève d'un clic. « Montrer ce plan à tout le raid » n'apparaît que pour un plan que le raid a déjà.

## 1.8.0

- **Healing plan**: prepared on the website (raid page, "Healing" tab: who heals which tank, which group, who dispels what, and an instruction, for every boss or for one boss), it reaches the addon with the website data and is shared within the raid.
- **"Healing" frame, hidden by default**: turn it on in Options › Healing plan. It shows your instruction if you're in the plan, otherwise who heals you, or the whole raid plan; it follows the targeted boss, else the plan the leader shows to everyone. Everything about its look can be set: theme, background and its opacity (in and out of combat), border, corners, font, size, outline, colors, scale, spacing, width, title, position, with a live preview while Options are open.
- **Edit in game**: the raid leader and assistants tick or untick boxes, replace a missing player in every plan at once, then "Send to the raid": everyone's frame updates (during an encounter, it's sent when combat ends). "Announce to the raid" and "Whisper those without the addon" cover players who don't have it. Try it all alone with the test raid.
- **Sync, fixed**: "Resend all" no longer sends old copies of a character saved before the game stopped giving the realm (they could put old levels and patterns back on the website).

Français :

- **Plan des soins** : préparé sur le site (page du raid, onglet « Soins » : qui soigne quel tank, quel groupe, qui dissipe quoi, et une consigne, pour tous les boss ou pour un boss), il arrive dans l'addon avec les données du site et se partage dans le raid.
- **Cadre « Soins », masqué par défaut** : à activer dans Options › Plan des soins. Il montre ta consigne si tu es dans le plan, sinon qui te soigne, ou le plan entier du raid ; il suit le boss ciblé, sinon le plan affiché chez tous par le chef. Son apparence se règle entièrement : thème, fond et son opacité (en combat et hors combat), bordure, coins, police, taille, contour, couleurs, échelle, espacement, largeur, titre, position, avec un aperçu en direct pendant que les Options sont ouvertes.
- **Retouche en jeu** : le chef du raid et ses assistants cochent ou décochent, remplacent un absent dans tous les plans d'un coup, puis « Envoyer au raid » : le cadre de chacun se met à jour (pendant une rencontre, l'envoi part à la fin du combat). « Annoncer au raid » et « Chuchoter à ceux sans l'addon » couvrent ceux qui ne l'ont pas. Tout s'essaie seul avec le raid d'essai.
- **Synchro, corrigé** : « Tout renvoyer » n'envoie plus les vieilles copies d'un perso gardées avant que le jeu ne cesse de donner le royaume (elles pouvaient remettre d'anciens niveaux et patrons sur le site).

## 1.7.10

- **Known patterns, fixed**: the website sometimes said a player knew a pattern they didn't have. The addon now only reads your own profession windows, never another player's list, and each reading replaces the previous one for that profession, including patterns ticked “I know it” by hand on the website. Open each of your professions once in game, then sync: patterns recorded by mistake disappear from the website.

Français :

- **Patrons connus, corrigé** : le site disait parfois qu'un joueur connaissait un patron qu'il n'avait pas. L'addon ne lit plus que la fenêtre de tes propres métiers, jamais la liste d'un autre joueur, et chaque relevé remplace le précédent pour ce métier, y compris les patrons cochés « Je le connais » à la main sur le site. Ouvre une fois chacun de tes métiers en jeu, puis synchronise : les patrons relevés à tort disparaissent du site.

## 1.7.9

- **Consumables only with each player's consent**: your guild now chooses on the website whether the addon counts consumables (Administration › Addon), and each player accepts or declines for themselves (website Home, then Account). Without consent, your addon counts nothing, sends nothing and doesn't answer the "Consumables call"; the Sync tab tells you so, guild by guild.
- **For the raid leader**: the call only counts the players who share; the others are listed apart ("Not sharing: …") and are never named in raid chat, not even by "Announce missing". If the guild turned tracking off, the requested list stays visible so everyone knows what to bring, but there is no call.
- **Guild quests removed**: they are gone from the website, so they are gone from the Home tab, item tooltips and loot messages too.

Français :

- **Les consommables, seulement avec l'accord de chacun** : ta guilde choisit maintenant sur le site si l'addon compte les consommables (Administration › Addon), et chaque joueur accepte ou refuse pour lui (Accueil du site, puis Compte). Sans ton accord, ton addon ne compte rien, n'envoie rien et ne répond pas à l'« Appel aux consommables » ; l'onglet Synchro te le dit, guilde par guilde.
- **Pour le chef de raid** : l'appel ne compte que ceux qui partagent ; les autres sont à part (« Ne partagent pas : … ») et ne sont jamais nommés dans le chat du raid, pas même par « Annoncer les manques ». Si la guilde a coupé le suivi, la liste demandée reste visible pour savoir quoi apporter, mais il n'y a pas d'appel.
- **Quêtes de guilde retirées** : elles ont quitté le site, donc l'Accueil de l'addon, les infobulles et les messages au ramassage aussi.

## 1.7.8

- **Your BiS in game**: a new **BiS** tab shows the BiS goal you chose on your website sheet, sorted by place (dungeons and raids first, then quests, crafting and vendors), with what you wear read live in game. Filters: "Still missing" and "All". The tab's badge counts your equipped BiS items.
- **At the right moment**: entering a dungeon, a banner lists what drops there for you, and for your group members ("Also for Gorrak (1)"); it closes at the first fight (never in raids). The boss sheet gets one "For your BiS:" line when that boss drops an item you still need. In the loot window, "BiS!" marks the item, and a chat line says "[item] is in your BiS: 13 / 16" (also when you equip it). At a vendor, a gold frame marks the items of your BiS. On the character sheet (C), BiS slots get a gold border and "BiS 12 / 16"; hovering a slot shows the check mark or your goal.
- **BiS complete, Curator style**: when your whole BiS is equipped, a gold line congratulates you, and guildmates who have Forever Roster see "Thalwen completed their BiS (Feral Cat, 16 / 16)!" in their own chat. Nothing is written in guild chat in your name. Once per character and spec.
- **Guild quests on the Home tab**: "My quests" (state and reward) and "Available quests" (giver, spots left), read-only; you take and turn them in on the website or with "Take" on Discord. Item tooltips show the guild quests that want the item, and picking one up says so in your chat (once per quest and session).
- Options: "BiS banner when entering a dungeon" and "BiS complete announcement" (sending and receiving) can each be turned off.

Français :

- **Ta BiS en jeu** : un nouvel onglet **BiS** montre l'Objectif BiS choisi sur ta fiche du site, rangé par lieu (donjons et raids d'abord, puis quêtes, artisanat et vendeurs), avec ce que tu portes, lu en direct dans le jeu. Filtres « Il me manque » et « Tout ». La pastille de l'onglet compte tes objets BiS équipés.
- **Au bon moment** : en entrant dans un donjon, un bandeau liste ce qui tombe ici pour toi, et pour les membres de ton groupe (« Aussi pour Gorrak (1) ») ; il se ferme au premier combat (jamais en raid). La fiche du boss a une ligne « Pour ta BiS : » quand ce boss donne un objet qui te manque. Dans la fenêtre de butin, « BiS ! » marque l'objet, et une ligne dans ton chat dit « [objet] est dans ta BiS : 13 / 16 » (aussi quand tu l'équipes). Chez un vendeur, un cadre doré marque les objets de ta BiS. Sur la feuille de personnage (C), les emplacements déjà BiS ont un liseré doré et « BiS 12 / 16 » ; au survol, la coche ou ton objectif.
- **BiS complète, façon Curator** : quand toute ta BiS est équipée, une ligne dorée te félicite, et les guildés qui ont Forever Roster voient chez eux « Thalwen a complété sa BiS (Feral Félin, 16 / 16) ! ». Rien n'est écrit en ton nom dans le chat de guilde. Une fois par perso et par spé.
- **Les quêtes de guilde sur l'Accueil** : « Mes quêtes » (état et récompense) et « Quêtes disponibles » (donneur, places restantes), en lecture seule ; on les prend et les rend sur le site ou avec « Prendre » sur Discord. L'infobulle d'un objet montre les quêtes de guilde qui le demandent, et le ramasser le dit dans ton chat (une fois par quête et par session).
- Options : « Bandeau BiS en entrant dans un donjon » et « Annonce de BiS complète » (à l'envoi comme à la réception) se coupent chacune.

## 1.7.7

- **Loot council: you know where your answer went**: your answer (BiS, Upgrade…) and your vote now get a receipt from each council member and the loot master. Without one, the addon sends it again for about a minute. A line in your chat says each time whether it reached the whole council, or who did not get it; if the loot master did not, it tells you the word to whisper to them.
- **Whispers reach the right character**: on WoW Forever every character has a first name and a surname. Council answers, votes and consumables replies are now whispered to "First-Surname", no longer to the first name alone.
- Players on an older version still receive everything, once, as before (no receipt from them). `/fr share` shows the council receipts.

Français :

- **Conseil du butin : tu sais où ta réponse est arrivée** : ta réponse (BiS, Upgrade…) et ton vote reçoivent maintenant un accusé de réception de chaque membre du conseil et du maître du butin. Sans accusé, l'addon les renvoie pendant une minute environ. Une ligne dans ton chat dit à chaque fois s'ils sont arrivés chez tout le conseil, ou qui ne les a pas eus ; si c'est le maître du butin, elle te donne le mot à lui chuchoter.
- **Les chuchotements arrivent au bon perso** : sur WoW Forever, chaque perso a un prénom et un nom de famille. Les réponses et votes du conseil et les réponses aux consommables partent maintenant à « Prénom-Nom », et plus au prénom seul.
- Les joueurs restés sur une ancienne version reçoivent tout, une fois, comme avant (sans accusé de leur part). `/fr partage` montre les accusés du conseil.

## 1.7.6

- **Fewer website data copies spent for nothing**: when another player has just shared the website data with you, Roster Companion does not load a copy of its own right away (the 15 minutes start again). The 20 copies of a session last longer.
- **Fresh data before your dungeon runs**: 15 and 2 minutes before each run you created, joined or wait for, the addon loads the latest website data (like 30 and 5 minutes before a raid).
- `/fr share`: the line about a "who has the data?" request now says the addon only announces if no one just did.

Français :

- **Moins de copies des données du site dépensées pour rien** : quand un autre joueur vient de te partager les données du site, Roster Companion ne charge pas de copie tout de suite (les 15 minutes repartent). Les 20 copies d'une session durent plus longtemps.
- **Des données fraîches avant tes sorties** : 15 et 2 minutes avant chaque sortie que tu as créée, rejointe ou attends, l'addon charge les dernières données du site (comme 30 et 5 minutes avant un raid).
- `/fr partage` : la ligne d'une demande « qui a les données ? » dit maintenant que l'addon n'annonce que si personne ne vient de le faire.

## 1.7.5

- **The same data is no longer downloaded twice**: when two players loaded the same website data a few seconds apart, the whole guild downloaded both copies, one after the other. An addon that already holds the same data now asks for nothing.
- Players on an older version keep working as before.

Français :

- **Les mêmes données ne sont plus téléchargées deux fois** : quand deux joueurs chargeaient les mêmes données du site à quelques secondes d'écart, toute la guilde téléchargeait les deux copies, l'une après l'autre. Un addon qui a déjà les mêmes données ne demande plus rien.
- Les joueurs restés sur une ancienne version continuent comme avant.

## 1.7.4

- **Website data is shared much faster between players**: the data one player loads is now compressed before going to the guild and the raid, and sent on its own channels. A typical guild goes from 21 messages in about 17 seconds to 10 messages sent at once; a large one (20,000 bytes) from about 100 seconds to about 10.
- **Raid messages are never slowed down by sharing any more**: sharing no longer uses the raid's message allowance.
- **Older versions still work**: a player on 1.7.3 or older keeps receiving the data in the old format, and a guild switches to the fast format as its players update.
- Data is still signed by the website and checked before use. Compression uses the LibDeflate library (zlib License, by Haoqian He), embedded in the addon; reading is limited in size, so a tampered message cannot freeze the game.
- `/fr share` shows the compressed parts sent.

Français :

- **Les données du site passent bien plus vite d'un joueur à l'autre** : les données chargées par un joueur sont maintenant compressées avant de partir à la guilde et au raid, sur des canaux réservés. Une guilde ordinaire passe de 21 messages en 17 secondes environ à 10 messages envoyés d'un coup ; une grosse (20 000 octets), d'environ 100 secondes à environ 10.
- **Le partage ne ralentit plus jamais les messages du raid** : il ne prend plus rien à l'allocation de messages du raid.
- **Les anciennes versions marchent toujours** : un joueur en 1.7.3 ou plus ancien reçoit encore les données dans l'ancien format, et une guilde passe au format rapide à mesure que ses joueurs se mettent à jour.
- Les données restent signées par le site et vérifiées avant d'être utilisées. La compression utilise la bibliothèque LibDeflate (licence zlib, de Haoqian He), embarquée dans l'addon ; la lecture est limitée en taille : un message trafiqué ne peut pas figer le jeu.
- `/fr partage` affiche les morceaux compressés partis.

## 1.7.3

- **Raid messages no longer get lost**: loot council answers and votes, rolls, the consumables call and the version check now go through a queue. The game accepts 10 addon messages in a row, then 1 per second (whispers included inside instances), and blocks them during a boss fight: a refused message used to vanish silently. It is now sent again, in order, as soon as the game allows it. Example: with a council of 5 and the loot master, answering for 3 items in a row is 18 whispers; 8 of them could be lost before.
- A message whose recipient has left, or that has waited 15 minutes, is dropped. Data sharing with the guild waits for raid messages to go first.
- `/fr share` shows the session's raid messages: sent, resent after the game refused them, dropped, waiting.

Français :

- **Les messages du raid ne se perdent plus** : réponses et votes du conseil, jets, appel aux consommables et versions passent par une file. Le jeu prend 10 messages d'addon d'affilée, puis 1 par seconde (chuchotements compris en instance), et les bloque pendant un combat de boss : un message refusé disparaissait sans rien dire. Il repart maintenant, dans l'ordre, dès que le jeu le permet. Exemple : avec un conseil de 5 et le maître du butin, répondre pour 3 objets d'affilée fait 18 chuchotements ; 8 pouvaient se perdre.
- Un message dont le destinataire est parti, ou qui attend depuis 15 minutes, est abandonné. Le partage des données avec la guilde laisse passer les messages du raid d'abord.
- `/fr partage` affiche les messages du raid de la session : partis, renvoyés après un refus du jeu, abandonnés, en attente.

## 1.7.2

- **English wording matches the English website**: hints now quote the website as English players see it ("Copy for the game", "Export for the game", the "Prep" tab, the Sync button).
- "Tentative" becomes **"Maybe"**, like on the website and in Discord, and "Recipes" becomes **"Patterns"**: the Patterns tab, wanted patterns. `/fr patterns` opens it (`/fr recipes` still works).
- Nothing changes in French.

Français :

- **L'anglais de l'addon reprend celui du site** : les indications citent le site tel que le voient les joueurs anglais (« Copy for the game », « Export for the game », l'onglet « Prep », le bouton Sync).
- « Tentative » devient **« Maybe »**, comme sur le site et dans Discord, et « Recipes » devient **« Patterns »** : l'onglet Patrons, les patrons recherchés. `/fr patterns` l'ouvre (`/fr recipes` marche toujours).
- Rien ne change en français.

## 1.7.1

- **"Award" always asks first**, in the council and for rolls: "Award X to Y?", what will happen (announced in /raid, given right away or added to the items to hand over), and a warning when the player isn't first in the council ranking. Enter awards, Escape cancels.
- **Loot master window**: the raid's loot mode action is gold (Council, SR rolls when the item is reserved, otherwise MS / OS rolls), the other actions stay available, same width. During rolls, "Award to X" is gold, "Keep to hand over" neutral and "Cancel" a link.
- **Loot council**: two-line header (the item in large type and the loot master; "Responses 12/20 · Votes 3/5" on the right), responses in colored pills, Vote and Award the same width, "Voted" shown as chosen, Pass rows at the bottom, dimmed.
- **Your response**: the item in large type, what you wear as icons (tooltip on hover), a 1 / 3 counter, the note's label above its field, BiS, Upgrade, Off-Spec and Transmo the same width in the council colors, Pass apart.
- **Boss sheet**: targeting the boss shows a compact "Your task" banner ("See the sheet", "Announce in /raid" for the raid leader); nothing for a member without a task. /fr boss still shows the whole sheet.
- **"Coming?" reminder**: after your answer, a check mark and your answer ("Present · noted for …"), then the next raid or how to send it to the website; the window closes by itself.

Français :

- **« Donner » demande toujours confirmation**, au conseil comme aux jets : « Donner X à Y ? », ce qui va se passer (annonce en /raid, objet donné tout de suite ou ajouté aux objets à remettre), et un avertissement si le joueur n'est pas premier du classement du conseil. Entrée donne, Échap annule.
- **Fenêtre du maître du butin** : l'action du mode du raid est dorée (Conseil, Jets SR si l'objet est réservé, sinon Jets MS / OS), les autres restent proposées, de même largeur. Pendant des jets, « Donner à X » est doré, « Garder, à remettre » neutre et « Annuler » un lien.
- **Conseil du butin** : en-tête sur deux lignes (l'objet en grand et le maître du butin ; « Réponses 12/20 · Voix 3/5 » à droite), réponses en pastilles colorées, Voter et Donner de même largeur, « Voté » en état choisi, lignes « Passer » en bas, atténuées.
- **Ta réponse** : l'objet en grand, ce que tu portes en icônes (infobulle au survol), un compteur 1 / 3, le libellé de la précision au-dessus du champ, BiS, Upgrade, Off-Spec et Transmo de même largeur aux couleurs du conseil, Passer à part.
- **Fiche du boss** : en ciblant le boss, un bandeau compact « Ta tâche » (« Voir la fiche », « Annoncer en /raid » pour le chef de raid) ; rien pour un membre sans tâche. /fr boss montre toujours la fiche entière.
- **Rappel « Tu viens ? »** : après ta réponse, une coche et ta réponse (« Présent · noté pour … »), puis le raid suivant ou comment l'envoyer au site ; la fenêtre se ferme seule.

## 1.7.0

- **A sidebar like the website**: Home, Raids, Runs, Sync, Recipes, then Options apart. A count on Raids (raids without an answer), a dot on Sync (characters to send), "Website data · 3 min ago" at the bottom.
- **Home**: tonight (the next 24 h raids, answered in one click, and today's runs) and what's waiting (characters to send, raids without an answer, withdrawal requests to prepare), five items at most.
- **In raid and Comp when they're useful**: In raid only in a raid group (the window opens on it), Comp for the raid leader, assistants and officers.
- **Resizable window**: 760 × 560 by default, from 640 × 480 to 1200 × 900, size kept. One skin only, the website's (/fr skin is gone).
- **Bigger buttons** (28 high), raid states shortened with the details on hover, Options with real switches ("On" / "Off") and same-width choices; "Export characters" moved to Sync.

Français :

- **Une barre latérale comme le site** : Accueil, Raids, Sorties, Synchro, Patrons, puis Options à part. Une pastille sur Raids (raids sans réponse), un point sur Synchro (persos à envoyer), « Données du site · il y a 3 min » en bas.
- **Accueil** : ce soir (les raids des 24 h, réponse en un clic, et les sorties du jour) et ce qui t'attend (persos à envoyer, raids sans réponse, demandes de retrait à préparer), cinq éléments au plus.
- **En raid et Compo quand ils servent** : En raid seulement dans un groupe de raid (la fenêtre s'ouvre dessus), Compo pour le chef de raid, ses assistants et les officiers.
- **Fenêtre redimensionnable** : 760 × 560 par défaut, de 640 × 480 à 1200 × 900, taille gardée. Un seul habillage, celui du site (/fr habillage disparaît).
- **Boutons plus grands** (28 de haut), états des inscriptions raccourcis avec le détail au survol, Options en vrais interrupteurs (« Activé » / « Coupé ») et choix de même largeur ; « Persos de l'export » passe dans Synchro.

## 1.6.6

- **Raid answers: 3 + Other**, like on the website and Discord: Present, Tentative and Absent are always shown, same width, then "Other..." opens Late, Alt and Bench (Raids tab and the "Coming?" reminder). Alt and Bench can now be picked in game too.
- **Your quick sync key travels with the export**: the website's new Synchro panel shows it at step 1 ("your sync key F9").
- **Sync reminder in chat**: once per session, a few seconds after a gear change and out of combat, one chat line if your character was already sent to the website and has changed since. With a clickable [Quick sync] link when the game supports addon links, otherwise the steps in plain text. Never a window that opens by itself, and nothing with Roster Companion (it sends by itself). Option: "Sync reminder in chat" (Options tab).
- No more grey text: everything is in the main text color, or in a color that means something (green, orange, red, gold).
- After Ctrl+C: "Copied · Ctrl+V on the website, on any page." The hints now point to the website's Synchro button.

Français :

- **Réponses à un raid : 3 + Autre**, comme sur le site et Discord : Présent, Peut-être et Absent toujours visibles, de même largeur, puis « Autre... » ouvre En retard, Reroll et Banc (onglet Raids et rappel « Tu viens ? »). Reroll et Banc se choisissent maintenant aussi en jeu.
- **Ta touche de synchro rapide part avec l'export** : le nouveau panneau Synchro du site la montre à l'étape 1 (« ta touche de synchro F9 »).
- **Rappel de synchro dans le chat** : une fois par session, quelques secondes après un changement d'équipement et hors combat, une ligne dans le chat si ton perso a déjà été envoyé au site et a changé depuis. Avec un lien cliquable [Synchro rapide] quand le jeu connaît les liens d'addon, sinon le geste en clair. Jamais de fenêtre qui s'ouvre seule, et rien avec Roster Companion (il envoie tout seul). Réglage : « Rappel de synchro dans le chat » (onglet Options).
- Plus de texte gris : tout est dans la couleur du texte, ou dans une couleur qui a un sens (vert, orange, rouge, doré).
- Après Ctrl+C : « Copié · Ctrl+V sur le site, sur n'importe quelle page. » Les aides renvoient au bouton Synchro du site.

## 1.6.5

- **Texts sent to the website are now sealed**: each block the addon writes for the website (your characters, the guild scan, raid reports) ends with a short seal on its END line. The website refuses a block whose text was changed by hand (or damaged by the copy-paste), and refuses blocks from older versions of the addon: update to 1.6.5 so your characters and your guild scan keep reaching the website. Roster Companion sends them as before.
- The guild scan only carries what the game gave during this session: the roster, guild log and guild bank read since you logged in, and the level and XP of the character you play (its level-up times up to its current level). Your other characters send theirs when you log out of them.

Français :

- **Les textes envoyés au site sont scellés** : chaque bloc que l'addon écrit pour le site (tes persos, le relevé de la guilde, les bilans de raid) se termine par un petit sceau sur sa ligne END. Le site refuse un bloc dont le texte a été retouché à la main (ou abîmé par le copier-coller), et refuse les blocs des versions plus anciennes de l'addon : passe à la 1.6.5 pour que tes persos et ton relevé de guilde arrivent toujours sur le site. Roster Companion les envoie comme avant.
- Le relevé de la guilde ne porte plus que ce que le jeu a donné pendant cette session : la liste, le journal et la banque de guilde lus depuis la connexion, et le niveau et l'XP du perso que tu joues (l'heure de ses niveaux, jusqu'à son niveau actuel). Tes autres persos envoient les leurs quand tu les déconnectes.

## 1.6.4

- **Withdrawal requests at the guild bank**: when you open the guild bank and one of your characters is an officer or a banker of a group that has open withdrawal requests on the website (a banker can open the bank with any character of their account), a small read-only window "Withdrawal requests (N)" opens next to the bank. One line per request: who asked, the item (hover for its tooltip, Shift+click to link it in chat), the quantity, the bank tab where the item is according to the current bank scan ("—" if it isn't there) and the step ("Pending" or "Prepared by Kaeldra"). It is read-only: you mark a request "Prepared" or "Handed over" on the website. It closes with the bank (or with its Close button, and then stays closed until you open the bank again), it never shows in combat or during an encounter, and it updates when the bank is read again or when new website data arrives. Nothing is sent to anyone.
- The website's data now carries the open withdrawal requests and the bankers of the guild (two new lines in the signed block, the same for every member). Older versions of the addon ignore them.

Français :

- **Demandes de retrait à la banque de guilde** : quand tu ouvres la banque de guilde et que l'un de tes persos est officier ou banquier d'un groupe qui a des demandes de retrait en cours sur le site (un banquier peut ouvrir la banque avec n'importe quel perso de son compte), une petite fenêtre en lecture seule « Demandes de retrait (N) » s'ouvre à côté de la banque. Une ligne par demande : qui a demandé, l'objet (infobulle au survol, Maj+clic pour le mettre dans le chat), la quantité, l'onglet de la banque où se trouve l'objet d'après le relevé de la banque en cours (« — » s'il n'y est pas) et l'étape (« En attente » ou « Préparée par Kaeldra »). C'est en lecture seule : on marque une demande « Préparée » ou « Remise » sur le site. Elle se ferme avec la banque (ou avec son bouton Fermer, et reste alors fermée jusqu'à la prochaine ouverture de la banque), ne s'affiche jamais en combat ni pendant une rencontre, et se met à jour quand la banque est relue ou que de nouvelles données du site arrivent. Rien n'est envoyé à personne.
- Les données du site portent maintenant les demandes de retrait en cours et les banquiers de la guilde (deux nouvelles lignes du bloc signé, les mêmes pour tous les membres). Les versions plus anciennes de l'addon les ignorent.

## 1.6.3

- **In-game sign-ups reach the website without copy-paste**: if you don't have Roster Companion, the sign-up you make in game (Raids tab, raid reminder) is handed to a guild officer who has the app, and it goes to the website at their next /reload. The Raids tab says who took it ("handed to Brakka"), or that no officer with the app is online yet (it goes as soon as one is, or with your export). Copy-paste still works. Setting: "Hand my in-game sign-ups to an officer who has Roster Companion" (Options tab, on by default).
- **Officers with Roster Companion** pass these sign-ups on to the website: a small "Send to website" window (never in combat or in an instance, at most every 30 minutes) offers to reload the interface; otherwise they go at your next /reload or logout. The website still checks everything (officer, guild member, the player's own setting on the website) and keeps the last word. Setting: "Pass the guild's sign-ups on to the website" (Options tab, on by default).
- The website's data now carries the list of who signed up for each raid (with the time of their last status change). Data shared by a guildmate therefore shows your own sign-up (and "no sign-up" rather than "unknown"); a change made on the website after your in-game click wins.
- When you log in, the addon asks your guild who has the website's data, so you get it even if you logged in after it was announced. With Roster Companion, the automatic refresh now runs every 15 minutes (it was every hour).
- Whispers between addons (asking a guildmate for their data, "received" answers to a sign-up) now go to the full name the game gives (name and realm), so they still arrive when your guild mixes several servers.
- **New `/fr share`**: a small window with what the addon received, shared, handed over or relayed during the session: each loaded group (where its data comes from, its version, signed by the website or why not, sign-up list present), your settings (sharing, handing over, relaying and why not), the server time's offset from your PC clock and a log of the last 40 steps. "Copy" selects everything, to paste to whoever is helping you.

Français :

- **Inscriptions faites en jeu envoyées au site sans copier-coller** : si tu n'as pas Roster Companion, ton inscription faite en jeu (onglet Raids, rappel de raid) est confiée à un officier de la guilde qui a l'appli ; elle part au site à son prochain /reload. L'onglet Raids dit à qui elle est confiée (« confiée à Brakka »), ou qu'aucun officier avec l'appli n'est en ligne (elle partira dès qu'il y en aura un, ou avec ton export). Le copier-coller marche toujours. Réglage : « Confier mes inscriptions faites en jeu à un officier qui a Roster Companion » (onglet Options, activé d'office).
- **Officiers avec Roster Companion** : ils transmettent ces inscriptions au site. Une petite fenêtre « Envoyer au site » (jamais en combat ni en instance, au plus toutes les 30 minutes) propose de recharger l'interface ; sinon elles partent au prochain /reload ou à la déconnexion. Le site vérifie tout (officier, membre de la guilde, réglage du joueur sur le site) et garde le dernier mot. Réglage : « Transmettre au site les inscriptions de la guilde » (onglet Options, activé d'office).
- Les données du site portent maintenant la liste des inscrits de chaque raid (avec l'heure de leur dernier changement de statut). Celles reçues d'un guildé montrent donc ton inscription (et « pas d'inscription » plutôt qu'« inconnue ») ; un changement fait sur le site après ton clic en jeu l'emporte.
- À la connexion, l'addon demande à ta guilde qui a les données du site : tu les reçois même en te connectant après leur annonce. Avec Roster Companion, l'actualisation toute seule passe à toutes les 15 minutes (au lieu de toutes les heures).
- Les chuchotements entre addons (demande des données à un guildé, réponse « reçue » à une inscription) partent maintenant au nom complet que le jeu donne (prénom et royaume) : ils arrivent encore quand ta guilde mêle plusieurs serveurs.
- **Nouveau `/fr partage`** : une petite fenêtre avec ce que l'addon a reçu, partagé, confié ou relayé pendant la session : chaque groupe chargé (d'où viennent ses données, sa version, signé par le site ou pourquoi pas, liste des inscrits présente), tes réglages (partage, confier, relais et pourquoi pas), le décalage de l'heure du serveur avec l'horloge du PC et le journal des 40 dernières étapes. « Copier » sélectionne tout, pour le coller à qui t'aide.

## 1.6.2

- **Guild scan sent to the website**: the guild scan (roster, guild log, guild bank, your characters' levels) now goes to the website with your sync: after your characters and raid logs in the text you copy (Sync tab, quick sync), and through Roster Companion. It only goes again when something has really changed (not just time passing). `/fr guild` shows when it was last sent.
- Your character's export now carries its game identifier and its full name (first name and Forever surname) when the addon knows them, so the website can tell your characters apart even when two of them share a first name.

Français :

- **Relevé de la guilde envoyé au site** : le relevé de la guilde (liste, journal de guilde, banque, niveaux de tes persos) part maintenant au site avec ta synchro : après tes persos et tes bilans dans le texte à copier (onglet Synchro, synchro rapide), et par Roster Companion. Il ne repart que s'il a vraiment changé (pas seulement parce que le temps passe). `/fr guilde` dit quand il a été envoyé.
- L'export de ton perso donne maintenant son identifiant du jeu et son nom complet (prénom et nom de famille de Forever) quand l'addon les connaît : le site reconnaît ainsi tes persos, même deux qui ont le même prénom.

## 1.6.1

- **Dungeon runs in game**: the new Runs tab (`/fr runs`) shows today's and tomorrow's dungeon runs from your groups on the website: open places by role, who signed up, waiting list and note, with your own characters recognised. 15 minutes before the start (or as soon as an "as soon as full" run is full), a small banner shows up once per run: "Invite all 4" if you created it (characters only, out of combat; Discord-only sign-ups are listed to invite manually), "Whisper <creator>" if you signed up (it only opens the whisper box). Never in combat or during an encounter, and nothing is sent to other players. Signing up is done on the website or on Discord.

Français :

- **Sorties donjon en jeu** : le nouvel onglet Sorties (`/fr sorties`) montre les sorties du jour et de demain de tes groupes du site : places par rôle, inscrits, liste d'attente et note, avec tes persos reconnus. 15 minutes avant l'heure (ou dès qu'une sortie « dès que complet » est complète), un petit bandeau s'affiche une fois par sortie : « Inviter les 4 » si tu l'as créée (les persos seulement, hors combat ; les inscrits Discord sans compte sont à inviter à la main), « Chuchoter <créateur> » si tu es inscrit (ça ouvre seulement la saisie du chuchotement). Jamais en combat ni pendant une rencontre, et rien n'est envoyé aux autres joueurs. L'inscription se fait sur le site ou sur Discord.

## 1.6.0

- **Guild scan (trial)**: the addon now quietly reads your guild: roster (rank, level, class, notes, last online; officer notes only if your rank can see them), guild log, guild bank (only while you have it open: visible tabs, gold and logs) and your characters' level and XP, with the exact time of each level-up. Never in combat or during a boss encounter. Nothing is sent yet, neither to the website nor to other players: `/fr guild` shows what was read and gives the text to copy ("Copy the scan").

Français :

- **Relève de la guilde (en essai)** : l'addon relève maintenant ta guilde en silence : liste (rang, niveau, classe, notes, dernière connexion ; notes d'officier seulement si ton rang les voit), journal de guilde, banque de guilde (seulement pendant que tu l'as ouverte : onglets visibles, or et journaux), niveau et XP de tes persos, avec l'heure exacte de chaque montée de niveau. Jamais en combat ni pendant une rencontre de boss. Rien n'est encore envoyé, ni au site ni aux autres joueurs : `/fr guilde` montre ce qui a été relevé et donne le texte à copier (« Copier le relevé »).

## 1.5.9

- Data from Roster Companion no longer overwrites a newer version received from a guildmate: each group keeps its newest version (your own sign-up and character still come from your latest data). After a refresh, the addon only announces its data to the guild and raid when a group actually came from the app.

Français :

- Les données de Roster Companion n'écrasent plus une version plus récente reçue d'un guildé : chaque groupe garde sa version la plus récente (ton inscription et ton perso viennent toujours de tes dernières données). Après une actualisation, l'addon n'annonce ses données à la guilde et au raid que si un groupe vient vraiment de l'appli.

## 1.5.8

- Fix for "attempt to index a secret string value (execution tainted by 'ForeverRoster')": in instances the game now hides some values (the identity of the targeted NPC, chat during a boss fight). The addon checks them first and does without. In those places the boss sheet no longer opens when you target the boss: `/fr boss` shows it. Rolls and whispers hidden during a boss fight are reported once to the loot master.

Français :

- Correctif de « attempt to index a secret string value (execution tainted by 'ForeverRoster') » : en instance, le jeu cache désormais certaines valeurs (identité du PNJ ciblé, chat pendant un combat de boss). L'addon les vérifie avant et s'en passe. Là où c'est le cas, la fiche du boss ne s'ouvre plus en ciblant le boss : `/fr boss` l'affiche. Les jets et chuchotements cachés pendant un combat de boss sont signalés une fois au maître du butin.

## 1.5.7

- **Shared data**: one player pastes "Copier pour le jeu" (or receives it from the Roster Companion app) and the addon passes the group data to every guildmate and raid member who has the addon. The website signs the data and each addon checks the signature: data changed by anyone, even by one character, is refused. Groups with a hidden soft reserve are not shared (each player sees only their own reserves). Option in the Options tab (on by default); the Sync tab says where your data comes from.

Français :

- **Données partagées** : un seul joueur colle « Copier pour le jeu » (ou les reçoit de l'appli Roster Companion), et l'addon transmet les données du groupe à tous ceux de la guilde et du raid qui ont l'addon. Le site signe les données et chaque addon vérifie la signature : des données modifiées par quelqu'un, même d'un seul caractère, sont refusées. Les groupes avec une soft reserve cachée ne sont pas partagés (chacun ne voit que ses réserves). Option dans l'onglet Options (activée par défaut) ; l'onglet Synchro dit d'où viennent tes données.

## 1.5.6

- The interface follows the game client's language: French on a French client, English otherwise. Options tab, "Language" (or `/fr language fr | en | game`) to pick another one; it applies after a UI reload.
- English names for the commands (`/fr loot`, `/fr sync`, `/fr inraid`, `/fr comp`, `/fr recipes`…); the French ones still work.
- Players without the addon can whisper their council answer in English too (upgrade, offspec, transmog, pass…).
- Raid announcements and whispers are sent in the loot master's language. Data sent to the website does not change.

Français :

- L'interface suit la langue du client du jeu : français sur un client en français, anglais sinon. Onglet Options, « Langue » (ou `/fr langue fr | en | jeu`) pour en choisir une autre ; elle s'applique après un rechargement de l'interface.
- Les commandes ont aussi leur nom anglais (`/fr loot`, `/fr sync`, `/fr inraid`, `/fr comp`, `/fr recipes`…) ; les noms français marchent toujours.
- Les joueurs sans l'addon peuvent chuchoter leur réponse au conseil en anglais aussi (upgrade, offspec, transmog, pass…).
- Annonces au raid et chuchotements partent dans la langue du maître du butin. Rien ne change dans ce qui part au site.

## 1.5.0 – 1.5.5

- Smoother sync with the optional Roster Companion app (updates loaded without `/reload`, hourly refresh, "Send now"), item tooltips everywhere in the addon, fix for "ForeverRoster has been blocked", sign-ups made in game no longer overwrite later changes on the website, toolbox shared with the Roster addon.

Français :

- Synchro plus fluide avec l'appli Roster Companion (en option : nouveautés chargées sans `/reload`, actualisation toutes les heures, « Envoyer maintenant »), infobulles des objets partout dans l'addon, correctif de « ForeverRoster has been blocked », inscriptions faites en jeu qui n'écrasent plus un changement fait ensuite sur le site, boîte à outils commune avec l'addon Roster.

## 1.0.0 – 1.4.0

- In-game loot: loot master window (soft reserve with SR+ bonus, MS / OS rolls, free roll, council with private votes), boss sheet when targeting a boss, consumables call, solo test raid (`/fr test`), role icons, council as a resizable grid with a "Received" column, Forever item names, preparation for the Roster Companion app.

Français :

- Butin en jeu : fenêtre du maître du butin (soft reserve avec bonus SR+, jets MS / OS, jet libre, conseil avec votes privés), fiche du boss en le ciblant, appel aux consommables, raid d'essai seul (`/fr test`), icônes de rôle, conseil en tableau redimensionnable avec la colonne « Reçus », noms des objets de Forever, préparation de l'appli Roster Companion.

## 0.1 – 0.9.0

- First versions: raid comp, invites and group placement, character export to the website (gear, professions, talents), sign-ups in game, recipes wanted / known, one window with tabs and a minimap button, quick sync (one key, Ctrl+C / Ctrl+V), Options tab, raid reminder at login, attendance and loot log for the website, Forever and website skins.

Français :

- Premières versions : compo du raid, invitations et placement des groupes, export du perso vers le site (équipement, métiers, talents), inscriptions en jeu, patrons recherchés / connus, une fenêtre à onglets et un bouton de minicarte, synchro rapide (une touche, Ctrl+C / Ctrl+V), onglet Options, rappel de raid à la connexion, relevé de la présence et du butin pour le site, habillages Forever et site.
