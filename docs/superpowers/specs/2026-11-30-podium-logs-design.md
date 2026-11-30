# Résumé du raid et podium (Warcraft Logs) — conception

Chantier 2 de la progression de guilde (brainstorm du 28/11/2026, `claude/progression-guilde-idees.md` dans le projet ;
maquettes : https://claude.ai/artifact/CzLeMMnW7tntxzHXktZDDC, onglets « Résumé » et « Discord »).

## Intention

À l'époque, la guilde déposait le lien de ses rapports dans un salon « logs ». Flo veut qu'à la fin d'un raid, une fois
le rapport publié sur Warcraft Logs, un officier ou le chef du raid colle ce lien et que tout le monde reçoive un
**résumé fun** de la soirée : un podium, des prix, les boss, sans se moquer de personne. Ce qu'on y gagne n'est que du
prestige (rien sur le butin).

## Objectifs

- `/logs lien:<rapport>` sur Discord (officiers et chef du raid) : le bot répond dans le salon avec une **carte**
  (encadré Discord) : podium, prix, boss, durée, et un lien vers le résumé public.
- Un **résumé public** sur le site (page sans connexion, non indexée), lisible depuis le lien Discord.
- En secours, un champ « Lien du rapport » sur la page du raid (Bilan), pour les officiers et le chef du raid.
- Marche aussi pour un donjon logué (pas de raid du site rattaché).

## Non-objectifs

- Pas d'image générée (choix de Flo, 29/11 : carte du bot seulement).
- Pas de classement nominatif des morts, ni d'« en progrès », de records de guilde ou de bilan de saison.
- Pas de lecture du combat log par l'addon (impossible sur Forever) ; pas de rapport privé (l'API ne les lit pas).
- Pas de réputation ni de hauts faits (chantier 3) ; le résumé gardera ce qu'il faut pour les calculer plus tard.

## Anti-objectifs

- Rien qui pointe du doigt : pas de « dernier », pas de nom à côté d'une mort, pas de soigneur ou de tank dans un
  classement de dégâts.
- Rien d'écrit au nom d'un joueur ; rien posté sur Discord sans qu'un officier ou le chef du raid l'ait demandé.

## Décisions de Flo

- 28/11 : `/logs` par les officiers et le chef du raid ; résumé **public**, noms et chiffres compris (déjà publics sur
  Warcraft Logs) ; morts collectives seulement ; rapport privé ou introuvable : réponse visible du seul demandeur ;
  champ sur le site en secours ; marche pour un donjon.
- 28/11, prix : **Ange gardien** (soins), **Rempart** (coups encaissés en tank), **Silence !** (interruptions),
  **Antidote** (poisons, maladies, malédictions et magie retirés sur les alliés), **Purge !** (buffs retirés aux
  ennemis, Tir tranquillisant compris), **Toujours debout** (debout du premier au dernier pull).
- 29/11 : podium = **DPS moyen sur les boss**, **DPS seulement** (tanks et soigneurs ont leurs prix) ; réponse du bot
  = **carte du bot** sans image.

## Approches

1. **Le serveur lit l'API v2 de Warcraft Logs** (GraphQL, clé d'application) et calcule le résumé une fois, gardé en
   base. Retenue : un seul appel par rapport, rien à installer chez les joueurs, les chiffres sont ceux de Warcraft Logs.
2. Le joueur envoie son fichier WoWCombatLog.txt au site, qui le lit lui-même. Écartée : fichiers de centaines de Mo,
   un analyseur de combat log à écrire et à tenir à jour, et Warcraft Logs le fait déjà.
3. Copier les tableaux de Warcraft Logs à la main. Écartée : c'est ce que Flo veut éviter.

## Conception

### Warcraft Logs

- Clé d'application créée une fois par Flo sur warcraftlogs.com (API Clients), dans le `.env` du serveur :
  `WCL_CLIENT_ID`, `WCL_CLIENT_SECRET`. Sans clé : `/logs` répond « Warcraft Logs n'est pas configuré sur ce site ».
- Jeton par « client credentials » (`https://www.warcraftlogs.com/oauth/token`), gardé en mémoire jusqu'à expiration.
- Adresse de l'API : `WCL_API_URL`, par défaut `https://forever.warcraftlogs.com/api/v2/client` (Forever a son site
  depuis le 6/11/2026 ; chaque version du jeu y a son sous-domaine). **À vérifier sur le serveur** avec un vrai rapport :
  `npm run wcl:check -w apps/api -- <code>` affiche le titre, la zone, les combats et les tableaux bruts.
- Lien accepté : `https://<n'importe quoi>.warcraftlogs.com/reports/<code>` (avec ou sans `#fight=…`), ou le code seul
  (16 caractères alphanumériques). Rien d'autre n'est appelé.
- Une seule requête GraphQL par rapport : `report(code)` avec titre, zone, début et fin, combats de boss
  (`fights(killType: Encounters)` : nom, tué ou non, début, fin, joueurs présents), joueurs (`masterData.actors`),
  rôles (`playerDetails`), et les tableaux sur les combats de boss : dégâts faits, soins, dégâts subis, interruptions,
  dissipations, morts. Rapport privé, introuvable ou sans combat de boss : erreur expliquée, rien n'est gardé.

### Le résumé (calculé une fois, gardé en base)

- **Boss** : chaque boss avec tué / essais (un essai = un combat de boss non tué) ; « 9 / 10 boss · 3 essais ».
- **Durée** : du début du premier combat de boss à la fin du dernier.
- **Morts du raid** : nombre total sur les combats de boss, jamais nominatif.
- **Podium** : les 3 meilleurs **DPS moyens sur les boss**, parmi les joueurs dont le rôle est DPS dans la majorité de
  leurs combats de boss (`playerDetails`). DPS = dégâts faits sur les combats de boss ÷ durée de ces combats où le
  joueur était présent (comme Warcraft Logs). Ex æquo : le plus de dégâts totaux passe devant.
- **Prix** (un gagnant chacun, montré seulement si la valeur est > 0) :
  - Ange gardien : le plus de soins effectifs (soins sans le surplus) ;
  - Rempart : le plus de dégâts subis parmi les tanks ;
  - Silence ! : le plus d'interruptions ;
  - Antidote : le plus de dissipations sur des alliés ;
  - Purge ! : le plus de dissipations sur des ennemis (Tir tranquillisant compris) ;
  - Toujours debout : tous les joueurs présents du premier au dernier combat de boss sans mourir (liste ; ligne cachée
    si personne).
- **Présents et butin** : repris du raid du site rattaché (son bilan), s'il y en a un.
- Joueurs nommés comme dans le rapport, à la couleur de leur classe ; pas de lien vers les fiches du site.
- On garde aussi, par joueur, les chiffres bruts (dégâts, DPS, soins, subis, interruptions, dissipations, morts,
  combats de boss présents) : ils serviront aux hauts faits du chantier 3.

### Rattachement à un raid du site

- Raid de la même guilde dont l'heure prévue est la plus proche du début du rapport, à 4 h près. Sinon (donjon, raid
  pas créé sur le site) : résumé sans raid.
- Un rapport n'est gardé qu'une fois par guilde ; le recoller met le résumé à jour (rapport complété après coup).

### Qui peut

- `/logs` et le champ du site : les officiers de la guilde et celui qui a créé le raid rattaché. Le joueur Discord doit
  avoir lié son compte (sinon : réponse du seul demandeur, avec le lien pour lier).
- Retirer un résumé (modération) : les officiers, noté au journal de la guilde. Le lien public ne marche plus.

### Discord

- `/logs lien:<rapport>` (Forever et Roster), tapé dans n'importe quel salon du Discord lié à la guilde. Le bot répond
  dans ce salon. Pas de salon à lier en plus.
- La carte : titre « Raid du jeudi 26/11 · Molten Core » (ou le titre du rapport), podium 🥇🥈🥉 avec le DPS, les prix
  (une ligne chacun), « 9 / 10 boss · 3 essais · 2 h 14 · 7 morts », boutons « Voir le résumé » (site) et « Rapport
  Warcraft Logs ». Dans la langue de la guilde.
- Erreurs (privé, introuvable, pas de boss, pas configuré, pas le droit) : réponse visible du seul demandeur.

### Site

- Page publique `/resume/<identifiant>` (identifiant aléatoire), sans connexion, `noindex` : en-tête (zone, date,
  durée), podium, prix, boss, morts du raid, présents et butin si raid rattaché, lien vers Warcraft Logs. Français ou
  anglais selon le navigateur, comme l'accueil public.
- Page du raid › Bilan : encadré « Résumé Warcraft Logs » : lien du résumé, « Actualiser », « Retirer » (officiers) ;
  sans résumé, le champ « Lien du rapport » (officiers et chef du raid).
- Aperçu des liens (Discord, réseaux) : titre et description en texte (balises Open Graph), sans image.

### Données

- Table `raid_logs` (migration 0054) : guilde, raid rattaché (facultatif), code du rapport (unique par guilde),
  identifiant public, titre, zone, début, fin, résumé (jsonb), qui l'a posté, quand, mis à jour, retiré.
- Gardée tant que la guilde existe ; retirée par un officier ; supprimée avec la guilde.
- Page Confidentialité : le lien du rapport et les chiffres repris de Warcraft Logs, page publique.

### Limites connues

- L'API de Warcraft Logs a un quota de points par heure : un rapport = une requête, gardée en base ; « Actualiser »
  au plus une fois par minute et par rapport.
- Le sous-domaine Forever de l'API et la forme exacte de ses tableaux sont à vérifier sur un vrai rapport avant de
  figer le calcul (premier pas du plan).

## Laissé au constructeur

- Mise en page exacte de la carte et de la page (suivre les maquettes, onglets « Résumé » et « Discord »).
- Couleurs de classe : celles déjà utilisées par le site.
- Textes d'erreur (courts, avec la solution).

## Livraison

- Nouveauté n°87, migration 0054 (après `guilde-alerte.patch`, qui prend 0053 et n°86), pas d'addon.
- Branche `claude/podium-logs`.
