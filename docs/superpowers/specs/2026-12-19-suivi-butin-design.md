# Suivi du butin jusqu'au vrai receveur — design

Date : 19/12/2026. Statut : approuvé par Flo dans la conversation (approche et design), maquettes à valider avant le code.

## Pourquoi

Le maître du butin (ML) ramasse souvent les objets puis les remet par échange, ou les attribue directement depuis le
corps. Le compte d'objets reçus (conseil du butin en jeu, onglet Présence & butin, fiche du joueur) doit être juste
**sans corrections à la main** : chaque objet compté pour celui qui l'a vraiment reçu, avec la bonne méthode et la
bonne réponse du conseil. Demande de Flo : « être sûr que l'addon suive le loot de A à Z ».

## État actuel (relevé du code, 19/12)

- Chaque addon tient un relevé du raid (`Recorder.lua`) ; le butin y est noté depuis le message du jeu « X reçoit le
  butin » (`CHAT_MSG_LOOT`), qualité ≥ seuil (épique par défaut).
- La méthode, la réponse et le détail d'un objet (`R.Award`) ne sont connus **que de l'addon du ML** (table en mémoire
  `R.awards`, perdue au /reload). Les autres relevés notent l'objet sans méthode.
- « Garder, à remettre » puis « Échanger » (onglet En raid) : à la fin de l'échange, `R.Reassign` déplace l'objet du ML
  au gagnant, **sans la réponse du conseil** (bug : un Off-Spec ou un Transmo remis par échange compte comme spé
  principale ; un BiS perd sa catégorie).
- Un échange fait à la main (objet glissé soi-même, ou ramassé sans « Garder, à remettre ») n'est pas vu : l'objet reste
  compté pour le ML. Un échange entre deux autres joueurs n'est vu de personne.
- Le site ne garde **qu'un bilan par raid** (`saveRaidLog` remplace le précédent ; Companion ne remplace pas le bilan du
  chef par un autre). Le chef de raid et le ML sont tous deux « chef » (`R.IsLead`) : le dernier envoyé gagne. Si c'est
  celui du chef de raid, les méthodes et les échanges du ML sont perdus.
- Sur le site, un officier peut seulement « Ne pas compter » un objet du bilan et ajouter une correction sur la fiche
  d'un joueur ; il ne peut pas changer le receveur.

## Objectifs

1. Chaque relevé du raid connaît les attributions du ML (méthode, réponse, détail), pas seulement celui du ML.
2. Un objet que le ML ramasse pour lui-même sans gagnant décidé est **en attente** : il ne compte pour personne.
3. Tout échange terminé d'un objet suivi est repéré, fait à la main ou non, et l'objet passe au receveur dans chaque
   relevé du raid. Il suffit qu'un des deux joueurs de l'échange ait l'addon à jour.
4. La réponse du conseil (et la méthode, le détail) suit l'objet jusqu'au receveur.
5. Un bilan déjà envoyé est mis à jour par un échange qui arrive après, et renvoyé à la synchro suivante.
6. Sur le site, le bilan montre l'état de chaque objet, et un officier peut **changer le receveur** pour les cas que
   personne n'a vus.

## Non-objectifs

- Pas de fusion de plusieurs bilans sur le site (un bilan par raid reste la règle).
- Pas de suivi des objets sous le seuil de qualité du relevé.
- Pas de suivi des échanges hors raid au-delà de la fenêtre d'échange du jeu (2 h) ; pas d'objets venus d'ailleurs
  (banque, courrier, objet qui n'est pas dans le relevé du raid).
- Pas de règle automatique pour le désenchanteur : un objet donné par le menu du jeu à l'enchanteur compte pour lui
  (un officier le sort du compte, comme aujourd'hui).
- Retail (« Roster ») : rien dans ce lot.

## À éviter (échec même si « ça marche »)

- Un objet compté deux fois (pour le ML et pour le receveur), ou pour personne alors qu'il a été remis.
- Un objet de la banque ou d'un autre raid échangé en raid qui entre dans le bilan.
- Un changement fait par un officier sur le site, écrasé par le prochain envoi du bilan.
- Une attribution partagée qui part au raid pendant un combat de boss et se perd sans rien dire.
- Une ancienne version du site qui refuse un bilan d'un addon récent, ou l'inverse.

## Décisions de Flo (19/12)

- **Objet ramassé par le ML sans gagnant : « en attente »** (choix recommandé). Pas compté pour le ML ; compté pour
  celui qui le reçoit par échange ; jamais échangé (désenchanté, banque) → « gardé », il ne compte pas. Si le ML le
  garde pour lui comme vrai butin, il le marque **« Pour moi »** dans « Objets à remettre ».
- **Le reste du design : « Oui, vas-y »** : échanges repérés par tous les addons et partagés au raid, réponse du conseil
  qui suit l'objet, bilan déjà envoyé mis à jour, « Changer le receveur » sur le site.

## Approches considérées

- **A. Tout passe par les addons du raid (choisie).** Le ML partage ses attributions, chaque addon repère les échanges
  et les partage ; chaque relevé du raid devient complet, quel que soit le bilan gardé par le site. Le site ajoute les
  états et la correction du receveur. Coût : nouveaux messages d'addon (file du raid existante, reprises pendant les
  boss) ; dépend de l'addon à jour chez le ML ou le chef de raid.
- **B. Le site garde et fusionne tous les bilans d'un raid.** Plus robuste aux messages perdus, mais refonte du
  stockage (une ligne par raid aujourd'hui), de la vue du bilan et de tous les comptes. Écartée : gros chantier pour un
  gain faible, la file des messages du raid reprend déjà les envois bloqués.
- **C. Seulement l'addon du ML + « le bilan de celui qui a distribué n'est jamais remplacé ».** Petit, mais ne voit ni
  les échanges entre autres joueurs ni un ML qui ne renvoie pas son bilan. Écartée : ne tient pas « de A à Z ».

## Le design

### 1. Attributions partagées au raid

Quand le ML donne un objet depuis l'addon (corps ouvert, ou « Garder, à remettre »), son addon envoie l'attribution au
raid par la file des messages du raid : objet, gagnant, méthode, réponse, détail, et si l'objet est gardé pour être
remis (« Garder, à remettre », ou « Donner » corps fermé : l'objet part dans les objets à remettre). Chaque addon la
note comme le fait aujourd'hui l'addon du ML (`R.Award`). Une attribution qui arrive **après** l'objet s'applique à
l'objet déjà noté (même objet, même receveur, dans les 10 min) ; avant, elle attend l'objet comme aujourd'hui. Les
attributions en attente sont gardées dans la sauvegarde (un /reload ne les perd plus). Une attribution reçue d'un autre
addon ne fait pas de ce relevé un relevé « du chef » (`log.given` ne compte que les siennes).

**Objet distribué depuis les sacs (choix de Claude, après relecture).** Cas courant : le ML ramasse tout, puis lance le
conseil ou les jets plus tard depuis ses sacs (`/fr butin`), souvent plus de 10 min après. Une attribution « à
remettre à X » s'applique alors, **pendant toute la fenêtre d'échange (2 h)**, au plus ancien objet du même numéro en
attente chez le ML sans gagnant prévu : il devient « à remettre à X ».

**Qui est cru (choix de Claude, après relecture).** Une attribution ou un « Pour moi » n'est appliqué que s'il vient du
ML du moment (méthode de butin du jeu) ; méthode illisible : du chef de raid ou d'un assistant. Un échange partagé n'est
appliqué que s'il vient d'un des deux joueurs de l'échange, que l'objet est noté pour le donneur dans le relevé, et, en
raid, que les deux sont dans le groupe (après le raid, par la guilde : membres de la guilde). Reste possible : un
joueur qui fausse son addon pour s'attribuer un objet par un faux échange ; le bilan montre « remis par X », et un
officier corrige avec « Changer le receveur ».

### 2. Objets en attente chez le ML

- Chaque relevé sait qui est le ML au moment du butin (méthode de butin du jeu ; valeur illisible → comportement
  d'aujourd'hui).
- Un objet reçu par le ML sans attribution pour lui est noté **en attente** (« chez <ML> »). Avec une attribution
  « gardé pour être remis à X », il est noté **à remettre à X**, avec la méthode, la réponse et le détail de
  l'attribution mis de côté pour l'échange.
- Un objet en attente ne compte pour personne. Passé la fenêtre d'échange (2 h après le ramassage) sans échange, il
  s'affiche **« gardé par le maître du butin »** et ne compte toujours pas.
- Dans l'onglet En raid, « Objets à remettre » liste aussi les objets en attente sans gagnant, avec **« Pour moi »**
  (l'objet compte pour le ML, sans catégorie ; partagé au raid comme une attribution) et « Retirer ».
- Si le ML gagne lui-même un objet par l'addon (conseil, jets), l'attribution est pour lui : l'objet compte, comme
  aujourd'hui.

### 3. Échanges repérés par chaque addon

- Chaque addon suit ses propres échanges : objets posés de son côté et de l'autre, nom de l'autre joueur, et fin réussie
  de l'échange (message du jeu « Échange terminé », déjà lu par la Taverne).
- Un objet échangé n'est retenu que s'il est dans un relevé du raid en cours, ou du dernier raid fini depuis moins de
  3 h (`R.Last`), noté pour le donneur, et de qualité suivie.
- L'objet passe au receveur dans le relevé (le plus récent noté pour le donneur, s'il y en a plusieurs), et l'échange
  est partagé : au raid si on est encore en raid, sinon à la guilde, pour que les autres relevés suivent.
- Les deux joueurs de l'échange peuvent le partager : le même échange reçu deux fois ne déplace l'objet qu'une fois.
- Le bouton « Échanger » de l'onglet En raid garde son rôle (ouvrir l'échange, poser l'objet) ; c'est le suivi général
  qui note la fin de l'échange, à la place du calcul actuel sur le nombre d'objets dans les sacs.

### 4. La réponse du conseil suit l'objet

À la remise, l'objet prend la méthode, la réponse et le détail de l'attribution qui l'attendait. Sans attribution (objet
en attente sans gagnant, ou objet repassé par un joueur), il garde ce qu'il avait ; un objet en attente remis sans
attribution compte pour le receveur avec la méthode « maître du butin ». Le bilan garde la trace du donneur
(« remis par X »).

### 5. Bilan mis à jour après coup

Un échange (ou « Pour moi ») qui touche un bilan déjà envoyé le marque comme modifié : il repart à la synchro suivante,
et Companion l'envoie tout seul si c'est le bilan du chef. Rien de nouveau côté envoi.

### 6. Site

- **Lecture du bilan** : les nouveaux états passent dans la ligne de butin du bilan (FRB) sans casser les anciens
  lecteurs, et un ancien bilan se lit comme aujourd'hui.
- **Compte** : « en attente », « à remettre » et « gardé » ne comptent pas (comme « gardé » de Roster aujourd'hui).
  Les cases BiS « obtenu » ne sont cochées que pour le vrai receveur, pas pour le ML qui garde l'objet. Comme
  aujourd'hui, le site coche et ne décoche jamais tout seul (choix de Claude : `gear.got` ne dit pas qui l'a coché ; un
  joueur décoche à la main).
- **Bilan du raid** : chaque objet montre son état : « en attente · chez X », « à remettre à Y », « gardé par le maître
  du butin », « remis par X ». Libellés dans les deux langues.
- **« Changer le receveur »** (officiers, à côté de « Ne pas compter ») : choisir un perso de la guilde. Le changement
  est gardé à part du bilan (comme les exclusions), par objet du raid, et **l'emporte sur tout envoi du bilan** ; il
  s'affiche « changé par <officier> » et s'annule. Il change le receveur seulement (choix de Claude) : l'objet garde sa
  méthode, sa réponse et son détail ; un objet « à remettre à Y » donné à Y prend l'attribution prévue (la ligne du
  bilan la porte) ; un objet en attente donné à quelqu'un d'autre compte avec la méthode « maître du butin », sans
  catégorie (une correction avec catégorie, sur la fiche du joueur, reste possible). Changer le receveur coche la case
  BiS du nouveau receveur. Il s'applique partout où le butin compte : bilan, compte d'objets
  reçus, Présence & butin, fiche du joueur, objets reçus envoyés à l'addon pour le conseil, cases BiS. Journal du compte
  de l'officier comme les autres actions sur le butin.
- Nouveauté sur le site au moment du patch.

### 7. Maquettes

Avant le code, maquettes à valider par Flo : onglet En raid de l'addon (« Objets à remettre » avec les objets en attente
et « Pour moi », messages dans le chat à la remise) et bilan du site (états des objets, « Changer le receveur »).

## Contraintes

- Addon Lua 5.1, client de Forever en anglais : tout texte affiché en français et en anglais (Locale_en.lua, audit des
  traductions). Valeurs du jeu illisibles (`ns.secret`) : se taire, comportement d'aujourd'hui.
- Messages d'addon : file du raid existante (`RA.queue`, 10 d'affilée puis 1/s, reprises pendant les boss, abandon
  après 15 min), codes nouveaux qui ne reprennent pas un code existant (`CQ CR LA LC LK LO LV VQ VR` sont pris).
- Raid d'essai (`Test.lua`) : rien ne part au site ni au chat ; ses échanges simulés suivent le nouveau chemin.
- Bilan scellé (`F.Seal`), compte de `END` : les lignes et champs nouveaux restent compatibles avec un site plus
  ancien, et le site lit les bilans des addons plus anciens.
- Site : migration pour la table des changements de receveur ; numéros (migration, version de l'addon, Nouveauté) pris
  dans `claude/patchs-en-attente.md` au moment du patch.
- Un seul patch, livré en `.patch` (`git am`), vérification complète (`full.sh`).

## Laissé au constructeur

- Codes et forme exacte des messages d'addon, forme des nouveaux champs de la ligne de butin (état, gagnant prévu,
  donneur), forme de la table des changements de receveur et clé d'un objet du raid (objet + heure ; l'heure peut
  différer d'une seconde entre deux relevés).
- Façon de lire le nom de l'autre joueur pendant l'échange et les objets posés, avec repli si l'API du client manque.
- Ce que fait une exclusion déjà posée quand l'objet change de receveur (elle doit suivre l'objet, pas le nom).
- Tests : simulateur Lua (`addon/tests/wow_sim.lua`) pour les attributions partagées, l'objet en attente, l'échange à la
  main, l'échange reçu deux fois, l'attribution arrivée après l'objet, le /reload ; tests API et web pour les états, le
  compte et le changement de receveur ; e2e du bilan.
