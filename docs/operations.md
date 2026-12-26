# Exploitation

Procédures pour faire tourner Forever Roster en production : https://forever-roster.sleyvazh.fr.

Lancement de WoW Forever (5 novembre 2026) : liste à suivre dans [lancement-forever.md](lancement-forever.md), contrôle du serveur en lecture seule avec [`scripts/launch-check.sh`](../scripts/launch-check.sh).

## Serveur

| Élément | Choix |
|---|---|
| Hébergement | VPS OVHcloud (VPS-1), datacenter en France |
| Système | Debian 13, mises à jour de sécurité automatiques (`unattended-upgrades`) |
| Accès | SSH par clé ed25519 uniquement, sur l'utilisateur `debian` |
| Pare-feu | UFW : 22/tcp (limité), 80/tcp, 443/tcp, 443/udp, en IPv4 et IPv6. Tout le reste est refusé en entrée. |
| Anti-bruteforce | fail2ban sur SSH (5 échecs en 10 min = 1 h de bannissement) |
| Application | Docker Compose : PostgreSQL + API + Caddy (HTTPS Let's Encrypt automatique) |
| E-mails | `no-reply@sleyvazh.fr` via le SMTP OVH (Zimbra), SPF et DKIM configurés |

### Durcissement SSH

`/etc/ssh/sshd_config.d/00-hardening.conf` :

```
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
AuthenticationMethods publickey
MaxAuthTries 3
LoginGraceTime 30
X11Forwarding no
AllowUsers debian
```

Le préfixe `00-` compte : sshd garde la **première** valeur lue pour chaque paramètre. Or l'image cloud fournit `50-cloud-init.conf`, qui autorise les mots de passe.

Vérification : `sudo sshd -T | grep -Ei 'passwordauth|permitroot|allowusers'`.

### Pourquoi `sudo docker` et pas le groupe `docker`

Appartenir au groupe `docker` revient à être root sans mot de passe : on peut monter `/` dans un conteneur. Sur un serveur exposé, on garde donc `sudo`.

## Première installation

```bash
git clone https://github.com/Sleyvazh/forever-roster.git ~/forever-roster
cd ~/forever-roster
# Créer .env (droits 600) : voir .env.example. Secrets générés sur le serveur (openssl rand -hex 32).
sudo docker compose up -d --build
```

Prérequis : l'enregistrement DNS `A` du domaine doit pointer vers le serveur **avant** le premier lancement, sinon Caddy ne peut pas obtenir le certificat.

## Déployer une nouvelle version

Sur son PC : commit et push sur `main`. Ensuite, sur le serveur, on peut lancer le déploiement tout de suite :

```bash
~/forever-roster/scripts/deploy.sh
```

Le script :

1. vérifie la CI GitHub du commit à déployer (tests, bout en bout, CodeQL, images Docker) et **attend qu'elle soit terminée**. Il interroge l'API publique de GitHub toutes les 30 s pendant 20 min au maximum, et annule si une vérification échoue ;
2. sauvegarde la base ;
3. récupère `main` en *fast-forward* uniquement (il refuse si le serveur a des modifications locales) ;
4. reconstruit les images et redémarre les conteneurs ;
5. vérifie `https://<domaine>/api/health` pendant 60 s ;
6. en cas d'échec, affiche la commande de retour arrière.

En cas d'urgence (GitHub indisponible, correctif critique), `deploy.sh --skip-ci` déploie sans attendre la CI.

« La CI n'est pas terminée après 20 min » : une vérification est restée bloquée chez GitHub (le 11/11/2026, l'installation des bibliothèques de Chromium du job `e2e`, avant le premier test). Onglet Actions du dépôt, ouvrir le run en cours, **Cancel workflow**, puis **Re-run failed jobs** ; relancer `deploy.sh` quand il est vert. Depuis ce jour, chaque job a une durée maximale (`timeout-minutes` : 5 à 20 min, 45 pour l'installateur Windows) et cette installation a 5 min puis un second essai : un blocage échoue en quelques minutes au lieu de durer jusqu'à 6 h. Deux tags poussés sur un commit dont la version de l'addon ne correspond pas font aussi échouer la vérification (`upload`) : pousser les tags d'addon **après** le déploiement.

Le script est entièrement contenu dans une fonction : bash le lit en entier avant de l'exécuter, donc sa propre mise à jour par `git merge` ne peut plus perturber le déploiement en cours.

Les migrations de base de données s'appliquent automatiquement au démarrage de l'API.

### Retour arrière

```bash
cd ~/forever-roster
git log --oneline -5
git checkout <commit-précédent>
sudo docker compose up -d --build
# Une fois le correctif poussé sur main : git checkout main && scripts/deploy.sh
```

Si une migration a modifié la base de façon incompatible, restaurer aussi la sauvegarde faite par `deploy.sh` (voir plus bas).

## Surveillance

### Le bot Discord et la sauvegarde de nuit

L'API vérifie **chaque minute** trois choses, et prévient les admins du site (voir [Signalements](#signalements-bug-idée-question) pour en ajouter) :

| Surveillé | Alerte | Retour à la normale |
|---|---|---|
| Le bot Discord : il interroge l'API toutes les quelques secondes, et l'API note chaque appel | « Le bot Discord ne répond plus depuis 10 min » | « Le bot Discord répond à nouveau (coupure de N min) » (à partir d'une heure : « coupure de 3 h 05 », « de 1 h » pile) |
| La sauvegarde de nuit : `forever-backup.sh` signale chaque sauvegarde réussie | « Pas de sauvegarde réussie depuis 26 h » | « Sauvegarde rétablie » |
| La liste de chaque guilde liée au jeu (29/11) : dernière liste de plus de 2 jours, alors que des membres ont synchronisé leurs persos depuis (et dans les 2 derniers jours) | « La liste de guilde de « X » n'est plus prise depuis N jours » | « La liste de guilde de « X » est de nouveau à jour » (dès qu'une liste plus récente est prise) |

Une seule alerte par coupure ou par retard, puis un seul message de retour. Elles partent par deux canaux :

- **par e-mail**, tout de suite, à chaque admin du site dont l'adresse est confirmée, même si le bot est tombé (objet « [Forever Roster] » suivi du texte de l'alerte) ;
- **dans le salon des signalements** (`/signalements-lier`), par le bot, **quand il répond** : un bot tombé ne peut pas écrire, la coupure est donc postée à son retour, suivie du message de retour.

L'encadré **État du site**, en haut de la page `/admin/signalements` (« Administration du site »), montre le dernier signe de vie du bot (ou « Pas de bot sur ce serveur » quand `INTERNAL_API_SECRET` est vide), la dernière sauvegarde (date, taille, « En retard ») et les 5 dernières alertes.

À savoir :

- Après un redémarrage de l'API (un déploiement), le démarrage compte comme signe de vie : pas de fausse alerte avant 10 minutes. Une coupure déjà signalée le reste : pas de deuxième alerte.
- Tant que la sauvegarde n'a jamais été signalée (script pas réinstallé), l'alerte part 26 h après le premier démarrage de l'API avec cette surveillance, pas avant.
- Liste de guilde : l'e-mail dit à quelle guilde du jeu le site est lié, la dernière liste prise, la dernière synchro d'un membre et, s'il y en a un, le dernier relevé écarté et la guilde du jeu qu'il portait (nom · faction · royaume). Les officiers de la guilde voient la même chose dans « À faire » de l'Accueil (« Liste de guilde · pas à jour depuis N jours »). Une guilde où personne ne synchronise n'est pas signalée. Cas du 21 au 29/11 : le jeu ne donnait plus le royaume à l'addon, chaque liste était prise pour celle d'une autre guilde ; le site reconnaît maintenant la guilde par son nom et sa faction quand le royaume manque.
- Sans `INTERNAL_API_SECRET` (pas de bot sur ce serveur : développement, tests), le bot n'est pas surveillé, jamais déclaré « Ne répond plus » et l'encadré écrit « Pas de bot sur ce serveur » ; la sauvegarde l'est toujours.

**Réinstaller le script de sauvegarde (une fois, après le déploiement de cette version).** Le script installé sur le serveur est une copie : sans cette commande, il ne signale rien et l'alerte « Pas de sauvegarde réussie depuis 26 h » part le lendemain.

```bash
cd ~/forever-roster
sudo install -m 700 infra/backup/forever-backup.sh /usr/local/sbin/forever-backup.sh
sudo /usr/local/sbin/forever-backup.sh    # OBLIGATOIRE : une sauvegarde tout de suite, à la main
```

Lancer le script à la main est une **étape obligatoire** de la mise en service : c'est le seul test de bout en bout du signal (script → conteneur `api` → base → encadré). Sans lui, un script mal copié ou un signal qui n'arrive pas ne se verrait que 26 h plus tard, par l'alerte. Attendu dans la sortie : « Sauvegarde signalée à l'API (… octets). », puis « Sauvegarde OK : … ». Le signal est « au mieux » (il n'est pas fatal au script) : si la ligne « Sauvegarde signalée à l'API » manque, lire le message d'erreur juste au-dessus avant de continuer.

Bon si : l'encadré « État du site » (en haut de `/admin/signalements`) montre la sauvegarde du jour avec l'étiquette « OK ». Pour signaler une sauvegarde à la main : `sudo docker compose exec api node dist/site-status.js backup-ok <octets>`.

### Le site entier : un moniteur externe

L'API ne peut pas se signaler elle-même : si le site entier tombe, rien dans l'encadré ci-dessus ne prévient. Un service externe vérifie que le site répond et prévient par e-mail sinon. Exemple avec UptimeRobot (offre gratuite, contrôle toutes les 5 min) :

1. Créer un compte, puis **New monitor** de type **HTTP(s) - Keyword** ;
2. URL `https://forever-roster.sleyvazh.fr/api/health`, mot-clé `"ok":true` ;
3. Alerte par e-mail vers son adresse personnelle (pas `no-reply@`).

L'endpoint `/api/health` ne donne aucune information interne et ne touche pas la base, il peut être interrogé souvent.

## Sauvegardes

### Installation (une fois)

```bash
cd ~/forever-roster
sudo install -m 700 infra/backup/forever-backup.sh /usr/local/sbin/forever-backup.sh
sudo install -m 644 infra/backup/forever-backup.service infra/backup/forever-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now forever-backup.timer
sudo /usr/local/sbin/forever-backup.sh    # obligatoire : la première sauvegarde, et le test du signal à l'API (voir Surveillance)
```

### Fonctionnement

- Chaque nuit vers 3 h 30 (`systemctl list-timers forever-backup.timer`), rattrapée au démarrage si le serveur était éteint.
- `pg_dump --format=custom` dans `/var/backups/forever-roster/`, lisible par root uniquement.
- L'archive est vérifiée (`pg_restore --list`) avant d'être conservée.
- Rotation : 14 jours.
- Journal des exécutions : `journalctl -u forever-backup.service`.
- À la fin de chaque sauvegarde réussie, le script la signale à l'API (`node dist/site-status.js backup-ok <octets>`) : page « État du site » et alerte au bout de 26 h sans signal, voir [Surveillance](#surveillance). Au mieux : une API arrêtée ne fait pas échouer la sauvegarde.
- Le script installé est une copie : après une mise à jour du dépôt, le réinstaller avec la première commande de l'installation ci-dessus, puis le lancer une fois à la main (« Sauvegarde signalée à l'API » dans la sortie, sauvegarde « OK » dans l'encadré « État du site »).

### Test de restauration (à faire régulièrement)

Restaure la dernière sauvegarde dans une base temporaire et compare avec la production :

```bash
cd ~/forever-roster
LAST=$(sudo sh -c 'ls -1t /var/backups/forever-roster/forever-*.dump | head -1')
sudo docker compose exec -T db sh -c 'createdb -U "$POSTGRES_USER" restore_test'
sudo cat "$LAST" | sudo docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d restore_test --no-owner'
for DB in restore_test '"$POSTGRES_DB"'; do
  sudo docker compose exec -T db sh -c "psql -U \"\$POSTGRES_USER\" -d $DB -c 'select (select count(*) from users) as comptes, (select count(*) from characters) as persos;'"
done
sudo docker compose exec -T db sh -c 'dropdb -U "$POSTGRES_USER" restore_test'
```

Dernier test réussi : 24/09/2026.

### Restauration complète de la production

```bash
cd ~/forever-roster
sudo docker compose stop api
sudo cat /var/backups/forever-roster/forever-AAAAMMJJ-HHMM.dump \
  | sudo docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner'
sudo docker compose start api
```

### Copie hors serveur

Une sauvegarde qui reste sur le VPS ne protège pas contre la perte du VPS. Pour l'instant, une copie est rapatriée à la main chaque semaine :

```bash
# Sur le serveur
LAST=$(sudo sh -c 'ls -1t /var/backups/forever-roster/forever-*.dump | head -1')
sudo install -m 600 -o debian -g debian "$LAST" ~/latest.dump
```

```powershell
# Sur le PC
scp forever:latest.dump "$HOME\Backups\forever-roster\forever-$(Get-Date -Format yyyyMMdd).dump"
ssh forever "rm ~/latest.dump"
```

Évolution prévue : restic vers un stockage objet, avec chiffrement côté client.

## Opérations courantes

| Besoin | Commande |
|---|---|
| État des conteneurs | `sudo docker compose ps` |
| Journaux de l'API | `sudo docker compose logs -f --tail=100 api` |
| Échecs d'envoi d'e-mails | `sudo docker compose logs api \| grep -i "Échec d'envoi"` |
| Modifier `.env` puis l'appliquer | `sudo docker compose up -d api` (`restart` ne relit **pas** le `.env`) |
| IP bannies par fail2ban | `sudo fail2ban-client status sshd` |
| Règles du pare-feu | `sudo ufw status verbose` |
| Espace disque Docker | `sudo docker system df` |
| Ajouter un admin du site (signalements) | `sudo docker compose exec api node dist/site-admin.js add <e-mail>` |

### Changer le mot de passe SMTP

Après l'avoir changé dans l'espace client OVH (Zimbra), réécrire la ligne `SMTP_URL` sans jamais afficher le mot de passe :

```bash
cd ~/forever-roster
read -rsp "Mot de passe de no-reply@sleyvazh.fr : " SMTP_PASS; echo
SMTP_PASS="$SMTP_PASS" python3 - <<'PY'
import os, urllib.parse
p = urllib.parse.quote(os.environ["SMTP_PASS"], safe="")
lines = open(".env").read().splitlines()
lines = [f"SMTP_URL=smtps://no-reply%40sleyvazh.fr:{p}@smtp.mail.ovh.net:465" if l.startswith("SMTP_URL=") else l for l in lines]
open(".env", "w").write("\n".join(lines) + "\n")
PY
unset SMTP_PASS
sudo docker compose up -d api
```

### Mentions légales et confidentialité

Pages publiques `/mentions-legales` et `/confidentialite` (`apps/web/src/pages/LegalPages.tsx`), liées en pied de page du site et de l'accueil public. L'adresse de contact affichée vient de `CONTACT_EMAIL` dans `.env` (par défaut `contact@sleyvazh.fr`), servie par `GET /api/site` : créer la boîte (ou une redirection) chez OVH avant de la changer, puis `sudo docker compose up -d api`. Vérification : `curl -s https://forever-roster.sleyvazh.fr/api/site` contient `"contact":"…"`.

Les durées de conservation de la page Confidentialité décrivent ce que fait le code : à mettre à jour, avec la date en tête (`UPDATED`), à chaque purge ajoutée ou changée, et à chaque nouvelle donnée gardée.

**Purges automatiques** (`apps/api/src/lib/purges.ts`) : au démarrage de l'API puis toutes les heures, par lots de 1 000 lignes (20 lots au plus par table et par passage). Journal de sécurité effacé après 12 mois (les actions d'un groupe restent dans le journal du groupe, sans IP ni navigateur) ; sessions finies, appareils Roster Companion déliés et liens d'e-mail utilisés ou expirés effacés après 30 jours ; liste de l'import Battle.net dès qu'elle expire. À la suppression d'un compte, dans la même transaction : son journal perd IP et navigateur, ses signalements perdent pseudo et navigateur. Le journal de l'API note les lignes effacées : `sudo docker compose logs api | grep "Données anciennes purgées"`. Migration `0037` (index du journal pour la purge), appliquée au démarrage de l'API.

**Journaux Docker** : rotation par taille dans `docker-compose.yml` (ancre `x-logging`, pilote `json-file`, 3 fichiers de 10 Mo au plus par conteneur). Elle ne vaut que pour les conteneurs créés après le changement : `sudo docker compose up -d` les recrée (`restart` ne suffit pas ; `deploy.sh` le fait aussi). Vérification : `sudo docker inspect --format '{{.Name}} {{.HostConfig.LogConfig.Config}}' $(sudo docker compose ps -q)` affiche `map[max-file:3 max-size:10m]` pour chaque conteneur.

## Roster (WoW Retail) : retiré

La seconde adresse (roster.sleyvazh.fr), l'addon Roster, l'accès anticipé et l'import des persos par Battle.net ont été
retirés le 08/12/2026 (allègement). Sur le serveur, `RETAIL_ORIGIN` et `RETAIL_DOMAIN` peuvent être retirés de `.env` ; chez OVH,
l'entrée DNS `roster` peut être supprimée ; chez Discord et Blizzard, les adresses de retour de roster.sleyvazh.fr aussi.

Référencement : le site sert sa page d'accueil statique (titre, description, aperçu pour les réseaux) et `robots.txt` (tout
sauf `/api/`). Pour suivre l'indexation, ajouter l'adresse dans Google Search Console (facultatif).

### Signalements (bug, idée, question)

Chaque joueur connecté a **Signaler un bug ou une idée** dans le menu de son compte : type (bug, idée, question), partie concernée (site, addon, bot, Companion), titre, détails, et une capture d'écran facultative (fichier, glisser-déposer ou Ctrl+V ; réduite à 1 600 px et ré-encodée en WebP, jointe dans les 15 minutes). La page, le navigateur, le site et la dernière version de l'addon vue à l'import sont ajoutés d'office. Il suit ses signalements et les réponses dans **Mes signalements** (pastille sur l'avatar tant qu'une réponse n'est pas lue). Limite : 5 signalements par 10 minutes.

**Admins du site** (page `/admin/signalements`, statut Nouveau / En cours / Fait / Refusé, réponse visible sur le site seulement, suppression) :

```bash
cd ~/forever-roster
sudo docker compose exec api node dist/site-admin.js add flo@example.com     # ajouter (le compte doit exister)
sudo docker compose exec api node dist/site-admin.js list                    # qui l'est
sudo docker compose exec api node dist/site-admin.js remove flo@example.com  # retirer
```

La personne recharge la page : **Signalements (admin)** apparaît dans le menu de son compte.

**Salon Discord des admins :** un admin du site, avec son Discord lié dans Compte & sécurité, tape `/signalements-lier` dans un salon **privé** (commande visible des membres qui peuvent gérer le serveur). Le bot y poste chaque signalement (texte, auteur, site, page, navigateur, addon, capture, lien vers la page admin), puis met le message à jour quand le statut ou la réponse change ; supprimer un signalement supprime son message. Il prévient si le salon est visible par @everyone. Le salon étant privé, ajoute le bot à ses membres (Modifier le salon → Permissions → ajouter le rôle du bot). Droits du bot dans ce salon : Voir le salon, Envoyer des messages, Intégrer des liens, et Joindre des fichiers pour les captures (sinon elles restent sur le site). Un seul salon pour les deux adresses : relancer la commande ailleurs déplace les messages. Seuls les signalements des 30 derniers jours sont suivis dans Discord. Le même salon reçoit les alertes de surveillance (bot tombé, sauvegarde en retard), voir [Surveillance](#surveillance).

## Données du jeu (objets et recettes)

Les recherches d'objets (onglet Équipement), les patrons (onglet Métiers) et l'onglet Artisans des groupes s'appuient sur les tables du client de WoW Forever, publiées en CSV par [wago.tools](https://wago.tools). ForeverChanges et forever-ref utilisent la même source. Wowhead n'a pas d'API publique et interdit l'aspiration de ses pages. Le site y renvoie donc seulement par des liens.

L'import télécharge 12 tables, plus 19 tables de détail pour les infobulles et les talents (≈ 2 minutes), et remplace les données en une seule transaction :

```bash
cd ~/forever-roster
bash scripts/import-gamedata.sh                                                 # dernière version (+ caches de clients dans gamedata/)
sudo docker compose exec api node dist/import-gamedata.js                       # dernière version de Forever
sudo docker compose exec api node dist/import-gamedata.js --build 1.60.1.70009  # version précise
```

À relancer après chaque nouvelle version du client (patch, lancement du 4 novembre). La version importée s'affiche avec `curl -s https://forever-roster.sleyvazh.fr/api/gamedata/status` (une session est nécessaire, donc depuis le navigateur connecté).

- **Patrons des joueurs :** les patrons cochés sont liés à l'identifiant du sort de fabrication, qui ne change pas d'une version à l'autre. Un réimport ne les efface pas.
- **Équipement :** l'objet choisi garde son nom en clair en plus de son identifiant. La fiche reste lisible même si l'objet disparaît du client.
- **Objets manquants du client :** une partie des objets de Forever (même d'origine, comme Serpent's Shoulders) n'est pas dans les fichiers du jeu : le serveur les envoie au client (correctifs à chaud), et wago.tools ne les publie pas. L'import les complète avec les objets d'origine de la dernière version de Classic Era (identifiants inférieurs à 30 000, sans la Saison de la Découverte), marqués « données Classic Era » sur le site. Un objet présent dans le client Forever, ou dans un cache de joueur (voir plus bas), n'est jamais remplacé par Classic Era. Options : `--no-era` pour s'en passer, `--era-dir` pour des CSV locaux.
- **Infobulles :** armure, caractéristiques, dégâts des armes, effets « Équipé : » et bonus de set sont calculés à l'import à partir des barèmes du client (RandPropPoints, ItemArmor*, ItemDamage*, Spell*, ItemSet). Si une de ces tables manque ou change de structure, l'import continue et les infobulles se limitent au nom, à l'emplacement et au niveau. Pas encore affichés : durabilité et dégâts des armes à distance. Le nom de l'icône de chaque objet est retrouvé via la [liste de fichiers communautaire](https://github.com/wowdev/wow-listfile) (`--no-icons` pour sauter cette étape).
- **Talents :** les arbres de Forever ne sont pas ceux de Classic. Le jeu utilise le système `C_Traits` : les talents viennent des tables Trait* (un arbre par classe, avec ses trois spés côte à côte). L'import en tire la position de chaque talent (palier, colonne), son rang maximal, son prérequis, son icône et sa description, dans l'ordre du calculateur ForeverChanges. La vue « Arbres » de la fiche lit donc les rangs d'un lien du calculateur, ou de l'export de l'addon. Le journal affiche « Talents : N talents pour 9 classes » ; si ces tables manquent, les talents déjà importés restent en place.
- **Recettes en double :** le client contient aussi des recettes de la Saison de la Découverte, au même nom qu'une recette d'origine mais dont l'objet n'existe pas sur Forever. L'import garde la version dont l'objet est connu, et reporte sur elle les patrons que les joueurs avaient cochés sur l'autre.
- **Changement de structure :** si Blizzard modifie la structure d'une table, l'import s'arrête avant d'écrire quoi que ce soit (« colonnes manquantes ») et les données existantes restent en place.

### Correctifs du serveur (cache du client)

Une bonne part des données de Forever n'est pas dans les fichiers du jeu : le serveur envoie des correctifs aux clients (objets découverts en jeu, leurs effets « Équipé : » et « Utiliser : », sets, apparences qui donnent les icônes, talents modifiés, recettes), et chaque client les garde dans `Cache\ADB\<langue>\DBCache.bin`. wago.tools ne publie que les fichiers ; ce cache est la seule source de ces lignes.

Le site **garde** ces correctifs (table `game_hotfixes`, migration 0048) : ils s'accumulent d'un envoi à l'autre, et une ligne vue une fois reste connue même si le cache du joueur est vidé ; un correctif plus récent (numéro de diffusion plus grand) remplace le précédent. Trois façons de les apporter :

1. **Contributeurs des données du jeu** (choix de Flo : seulement des joueurs de confiance, car un cache se fabrique à la main) : les admins du site en sont toujours ; les autres sont nommés dans *Administration du site › Données du jeu* (adresse e-mail ou pseudo du compte), retirés au même endroit, et le journal du compte nommé le note. Un contributeur voit l'encadré « Données du jeu · tu es contributeur » sur la page Addon : jeu fermé, il envoie son `DBCache.bin` (32 Mo au plus). Même fichier deux fois de suite : « déjà reçu ».
2. **Roster Companion** d'un contributeur (à venir) : même fichier, envoyé par l'appli (`POST /api/sync/gamecache`, jeton de l'appareil).
3. **Sur le serveur** (secours, ou sans compte contributeur) : fermer le jeu, puis depuis le PC (PowerShell)
   ```powershell
   ssh forever "mkdir -p ~/forever-roster/gamedata"
   scp "C:\Games\World of Warcraft\_forever_\Cache\ADB\enUS\DBCache.bin" forever:~/forever-roster/gamedata/
   ```
   Un autre joueur sous un autre nom en `.bin` (ex. `DBCache-pahpool.bin`). `bash scripts/import-gamedata.sh` les ajoute aux correctifs gardés, puis importe.

*Administration du site › Données du jeu* montre aussi le dernier import, les correctifs gardés (« 312 arrivées depuis l'import : au prochain import ») et les 10 derniers envois.

L'import applique tous les correctifs gardés aux tables comme le fait le jeu (`apps/api/src/gamedata/hotfix.ts`) : une ligne du correctif remplace celle des fichiers ou s'y ajoute, une ligne « retirée » par le serveur disparaît (un objet retiré n'est pas non plus repris de Classic Era). Le journal donne, par table, les lignes ajoutées, remplacées et retirées. Options : `--no-db-cache` (seulement les fichiers passés à l'import).

#### Import de la nuit

Une minuterie relance l'import chaque nuit vers 4 h 40, **seulement s'il y a du nouveau** (`--if-new` : des correctifs arrivés depuis le dernier import, ou une nouvelle version du client sur wago.tools ; sinon « Rien de nouveau depuis le dernier import », sans téléchargement). Installation, une fois :

```bash
cd ~/forever-roster
sed "s#@REPO@#$PWD#g" infra/gamedata/forever-gamedata.service | sudo tee /etc/systemd/system/forever-gamedata.service >/dev/null
sudo install -m 644 infra/gamedata/forever-gamedata.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now forever-gamedata.timer
sudo systemctl start forever-gamedata.service       # un essai tout de suite (2 à 3 min s'il y a du nouveau)
journalctl -u forever-gamedata.service -n 40        # ce qu'il a fait
```

`systemctl list-timers forever-gamedata.timer` donne le prochain passage. Lancée par root, la minuterie rend les icônes téléchargées au propriétaire du dépôt.

#### Version du client et dispositions des tables

Chaque ligne est lue d'après la disposition de sa table pour la version du client (`apps/api/src/gamedata/hotfix-layouts.ts`, généré depuis les définitions communautaires [WoWDBDefs](https://github.com/wowdev/WoWDBDefs)). Après une mise à jour du client de Forever, si le journal signale « correctifs ignorés (N lignes illisibles) » pour une table, régénérer ce fichier pour la nouvelle version, puis livrer :

```bash
node scripts/hotfix-layouts.mjs 1.60.1.70938   # numéro du client : en-tête du cache (« build »), ou wago.tools
```

Une ligne illisible est seulement ignorée ; une table n'est laissée de côté que si plus de 10 % des lignes de la version du client la plus récente ne se lisent pas. Un fichier qui n'est pas un DBCache.bin de version 9 est refusé à l'envoi, et arrête l'import sur le serveur avant d'écrire quoi que ce soit.

En développement : `npm run gamedata:import -w apps/api` (options `--build` ou `--dir <dossier de CSV>`).

## Module BiS (classement des objets)

Lot BiS-1 (24/11/2026) : le moteur (`packages/game-data/src/bis.ts`) classe les objets d'une spé avec des poids de
caractéristiques ; le toucher ne compte que jusqu'au cap (8 % contre un boss de raid). L'API sert les objets candidats
(`GET /api/bis/<profil>/items`), les poids (`/api/bis/<profil>/weights`) et les corrections d'un admin du site
(`PUT /api/bis/items/<id>`).

- **Obtenable** : un objet entre dans une BiS s'il a été **vu en jeu** (ligne ItemSparse non retirée dans `game_hotfixes`,
  donc dans le cache d'un contributeur) ou s'il a une **provenance connue** : table de départ `BIS_SOURCE_SEED`
  (`packages/game-data/src/bis-sources.ts`, relevée sur le web) ou correction d'un admin. Une recette, une réputation ou un
  rang JcJ lus dans les données du jeu s'affichent comme provenance « auto » mais ne suffisent pas.
- **Non obtenable**, **faction**, **provenance** : corrections d'un admin du site (`item_overrides`) ; elles l'emportent sur
  le calcul automatique. Une correction remise à zéro disparaît.
- **Faction** : les données de Forever ne la portent pas pour les objets JcJ ; elle vient du masque de races quand il est
  restreint, sinon du nom (titres des rangs JcJ, Theramore / Darkspear, Stormpike / Frostwolf).
- **Rang JcJ, réputation, races** : lus à l'import dans ItemSparse (`RequiredPVPRank` − 4, `MinFactionID` /
  `MinReputation`, `AllowableRace`), nom de la faction dans la table `Faction`. Après le déploiement du lot BiS-1, relancer
  une fois l'import complet : `bash scripts/import-gamedata.sh` (sans `--if-new`).
- **Compléter les provenances** : ajouter les objets à `BIS_SOURCE_SEED` avec la page qui l'affirme (`ref`) ; ne jamais
  y mettre une provenance devinée.
- **Provenances par nom** (lot BiS-3, 25/11) : `packages/game-data/src/bis-sources-web.ts` (`BIS_SOURCE_BY_NAME`) reprend
  les tables de butin et les quêtes des donjons de niveau 50 à 60 (wowtbc.gg), la boutique de Pix Xizzix et les quêtes du
  Tier 0.5. Par nom, parce que Forever a souvent plusieurs objets du même nom : la route ne l'applique qu'à l'homonyme vu
  en jeu (le plus récent s'il y en a plusieurs), sinon au plus récent. `BIS_SOURCE_SEED` et les corrections d'admin passent
  avant. La tâche planifiée du lundi le complète par patch.
- **Effets** (lot BiS-3) : un effet « Équipé » qui est une caractéristique exacte (« +N Attack Power », « +N Attack Power in
  Cat, Bear, and Dire Bear forms only » → poids `fap`, toucher et critique en %) compte dans le score ; les autres effets
  (déclenchement, « Utiliser ») rendent l'objet « à effet ». Depuis le 24/12, chaque joueur juge ces effets pour sa spé
  (**Ignorer / Utile / Très utile**, table `bis_effect_ratings`, migration 0068) : son avis ajoute 0, 20 ou 40 points au
  score de l'objet (`EFFECT_POINTS` dans `packages/game-data/src/bis.ts`, valeurs de départ, pas issues d'une
  simulation), et un objet n'entre dans « Proposer la BiS » que jugé Utile ou Très utile. La guilde ne voit que des
  nombres (`GET /api/bis/:profile/effects?groupId=`), jamais qui a donné quel avis.
- **Fiche** (24/12, Nouveauté n°104) : `apps/web/src/components/Paperdoll.tsx` (cadre commun aux vues Équipé et Objectif
  BiS), `GearDetail.tsx` (détail d'un emplacement), `BisPanels.tsx` (bandeau, réglages, set, Où aller, enchantements),
  `Bis.tsx` (données et calculs, proposition, poids). Un e2e vérifie que le cadre a la même place et la même taille dans
  les deux vues : une ligne ajoutée au-dessus de la poupée doit exister dans les deux.

### Butin des nouveaux raids (11/12/2026, Nouveauté n°91)

- **Raids connus** : Barrow Deeps (`bd`) et Hyjal Summit (`hyjal`, alias « Mount Hyjal ») dans `RAID_INSTANCES`
  (`packages/game-data/src/prep.ts`), boss dans l'ordre des hauts faits, sans identifiant de rencontre ni de PNJ (aucune
  source ne les donne au 11/12 : l'addon compare le nom et apprend le PNJ au premier combat). Leurs bilans remplissent
  le catalogue du butin (`loot_catalog`), la Préparation propose leurs boss, la soft reserve a son catalogue. La soft
  reserve et la liste du butin d'un raid lisent le catalogue sous le nom tapé et sous l'instance reconnue (« Hyjal
  jeudi » : les bilans de Hyjal Summit), pour tous les raids connus.
- **Tables relevées** : `packages/game-data/src/raid-loot.ts` : `RAID_LOOT` (butin des boss par raid, avec la page de
  référence), `RAID_TOKENS` (jetons du Tier 1 et leur boss quand on le connaît), `TIER1_SETS` (18 sets 2098 à 2115).
  Une pièce de set prend la provenance de son jeton (« Onyxia's Lair · Onyxia · jeton Corrupted Helm of the Warden »).
- **Ordre des provenances** (`apps/api/src/lib/bis-sources.ts`, module BiS et ligne V du FRG) : correction d'admin >
  tables par numéro (`BIS_SOURCE_SEED`, `RAID_LOOT`, Tier 1) > table par nom (un objet qui a sa provenance par numéro ne
  concourt pas : « Grovekeeper Kilt » de raid et d'artisan gardent chacun la leur) > catalogue des bilans (`from:
  "catalog"`) > données du jeu (`auto`). Le catalogue est partagé par tous les groupes du site et vient de l'addon : il ne
  compte que pour un raid connu de `RAID_INSTANCES` (nom, alias, ou reconnu dans le nom du raid : « Hyjal jeudi »), et
  le boss n'est affiché que s'il est l'un des siens (sinon le raid seul) ; un boss nommé avant le trash, puis le plus vu,
  puis le plus récent.
- **Stats externes « à confirmer »** : `packages/game-data/src/raid-items-web.ts` (`RAID_ITEMS_WEB`, vide au 11/12) donne
  les stats d'un objet relevé qu'aucun cache du jeu n'a encore, avec le site et la page. Le module BiS le montre avec la
  pastille « ⚠ à confirmer » (« Stats et provenance lues sur <site>, pas encore vues en jeu. ») ; dès que `game_items`
  a l'objet, les données du jeu l'emportent et la pastille disparaît. La tâche du lundi remplit la table.
- **Export pour le recoupement** (serveur, `~/forever-roster`, lecture seule) : `bash scripts/export-endgame-items.sh`
  écrit `~/butin-raids-export.csv` (objets de niveau d'objet 60 et plus ou numéros ≥ 270000, avec « vu ») et
  `~/butin-raids-catalogue.csv` (catalogue hors raids de Classic). À envoyer à Claude pour la tâche du lundi.
- **Rapport** : projet, `claude/butin-raids-rapport.md`, refait à chaque relevé.

## Icônes du jeu

Les icônes de classes et de spécialisations sont l'œuvre de **Pahpool** (crédité en pied de page du site et dans les Nouveautés) ; les autres (métiers, rôles, objets) sont des fichiers de Blizzard. Toutes restent sur le serveur, dans `~/forever-roster/icons/` (ignoré par Git), et Caddy les sert sous `/icons/` pour les deux adresses : Roster reprend celles des classes communes aux deux jeux (Holy du paladin → Holy Heal, Discipline → Discipline Heal, Feral → Feral Cat, Guardian → Feral Bear, Enhancement → Enhancement DPS, Outlaw → Combat ; `iconSpec` dans `packages/game-data`) et prend les icônes officielles de Blizzard pour les quatre classes qu'il est seul à avoir (voir « Icônes des classes propres à Retail »). Les visiteurs ne contactent aucun site tiers. Si une icône manque, le site affiche l'initiale de la classe à la place.

Ajouter un lot d'icônes reçu sur le PC (PowerShell, seulement les images : le dossier peut contenir autre chose) :

```powershell
ssh forever "mkdir -p ~/wowicons"
scp (Get-ChildItem "$HOME\Pictures\WoWicons\*.png").FullName forever:~/wowicons/
```

Puis sur le serveur :

```bash
cd ~/forever-roster
python3 scripts/normalize-icons.py ~/wowicons      # range et renomme dans icons/
rm -r ~/wowicons
sudo docker compose restart bot                    # émojis Discord
```

Noms reconnus : `ClassIcon_<classe>.png`, `<Classe><n>-<Spé ou arbre>.png` et `Profession_<Métier>.png`. Le nom après le tiret désigne une spé (`Druid3-FeralCat`, `Mage4-Frostfire`, `Warrior4-Gladiator`), un autre nom connu (`Druid2-FeralGuardian` pour Feral Bear, `Shaman3-EnhancementTankRockbiter` pour Enhancement Tank, `Paladin2-Shockadin` pour Holy DPS, `Priest2-SmiteDPS` pour Discipline DPS) ou un arbre (`Paladin1-Holy` vaut pour Holy Heal et Holy DPS ; une icône de spé précise l'emporte sur celle de l'arbre) ; le numéro sert seulement à trier. Les icônes sont rangées dans `icons/spec/<classe>-<spé>.png` (ex. `druid-feral-bear.png`). Le script liste les fichiers ignorés et ne recopie pas une icône identique à celle déjà en place.

Rien à redémarrer pour le site : les nouvelles icônes sont servies immédiatement. Les navigateurs gardent les icônes une semaine : quand un jeu d'icônes **remplace** l'ancien, changer `REV` dans `apps/web/src/components/Icons.tsx` (le prochain déploiement force le rechargement). Le bot envoie les icônes manquantes comme émojis et **remplace** celles dont le fichier est plus récent que l'émoji, au démarrage puis toutes les 6 h ; les annonces déjà publiées prennent la nouvelle icône à leur prochaine mise à jour.

En développement, copier le dossier `icons/` dans `apps/web/public/icons/` (lui aussi ignoré par Git).

### Emblèmes de faction

`scripts/fetch-item-icons.sh` télécharge aussi les étendards de la Horde et de l'Alliance (icônes `inv_bannerpvp_01` et `inv_bannerpvp_02`) dans `icons/faction/`. Tant qu'ils manquent, le site affiche l'étiquette texte « HORDE » ou « ALLI ».

Il extrait aussi les **icônes de rôle** du jeu (Tank, Heal, DPS) dans `icons/roles/` (`tank.png`, `heal.png`, `dps.png`) : ce sont des morceaux d'une texture de l'interface (atlas `UI-LFG-RoleIcon-*`), retrouvés dans les tables `UiTextureAtlasMember` et `UiTextureAtlas` du client, téléchargés en BLP depuis wago.tools puis découpés en PNG 64×64 transparents (`dist/role-icons.js`). Le bot en fait les émojis `fr_role_tank`, `fr_role_heal` et `fr_role_dps` (au plus 6 h après, ou en redémarrant le bot). Tant qu'elles manquent, le site et le bot écrivent le rôle en toutes lettres.

### Icônes des objets

L'import retrouve le nom de l'icône de chaque objet (liste de fichiers communautaire), puis `scripts/import-gamedata.sh` appelle `scripts/fetch-item-icons.sh`. Ce script télécharge les icônes manquantes depuis le serveur d'images officiel de Blizzard (`render.worldofwarcraft.com`) dans `icons/items/`, une seule fois chacune (≈ 3 000 fichiers, ≈ 10 Mo). Les visiteurs ne contactent toujours que notre serveur. Seuls les noms simples (`a-z`, `0-9`, `_`, `-`) sont acceptés, et un fichier n'est gardé que s'il s'agit bien d'un JPEG.

```bash
bash scripts/fetch-item-icons.sh                 # relançable à tout moment
SKIP_ICONS=1 bash scripts/import-gamedata.sh     # import sans téléchargement d'icônes
```

Beaucoup d'objets (surtout ceux de Forever) n'ont pas d'icône propre dans la table Item : l'import prend alors celle de leur apparence (ItemModifiedAppearance → ItemAppearance), comme le jeu. Les icônes que le serveur d'images de Blizzard ne sert pas (récentes, propres à Forever) et celles dont le nom est inconnu (fichier nommé `f<identifiant>`) sont ensuite récupérées dans les fichiers du jeu par leur identifiant, sur wago.tools (format BLP), puis converties en JPEG 56×56 par `dist/blp-icons.js` dans un conteneur `api` temporaire. Branches essayées : `WAGO_BRANCHES` (par défaut `wowf,wow_classic_beta,wow_classic,wow_classic_era` ; `wowf` = Forever depuis la sortie).

wago.tools refuse parfois quand on lui demande trop (429) : chaque fichier refusé est redemandé (pause de 2 s puis 4 s, ou
celle que donne `Retry-After`, 30 s au plus), deux téléchargements à la fois. Le bilan sépare les icônes **absentes** de
wago.tools (rien à faire) de celles **refusées** : pour celles-là, relancer `bash scripts/fetch-item-icons.sh` plus tard
(serveur, `~/forever-roster`).

Si une icône reste introuvable, le site affiche le pictogramme de son emplacement.

### Tuiles des cartes du Journal (Journal de raid)

Les cartes des trois raids du Journal (Barrow Deeps, Hyjal Summit, Onyxia's Lair) sont faites de tuiles du jeu, rangées en feuilles dans `JOURNAL_SHEETS` (`packages/game-data/src/journal-maps.ts`, une liste par raid, seulement pour ceux dont l'aperçu a été validé). Aujourd'hui seul **Onyxia's Lair** a sa feuille : 11 tuiles, fichiers 213045 à 213055 (relevé du 20/12/2026) ; Barrow Deeps et Hyjal Summit restent vides. Les images, elles, sont des fichiers de Blizzard : elles restent sur le serveur et ne vont **jamais dans Git**.

```bash
bash scripts/fetch-journal-tiles.sh              # serveur, ~/forever-roster ; relançable à tout moment
```

- **Quand** : après chaque mise en ligne qui ajoute ou change des tuiles dans `JOURNAL_SHEETS` (le script lit la liste dans l'API déjà construite, `dist/journal-tiles.js`, donc le site doit avoir été redéployé d'abord). Sans tuile dans `JOURNAL_SHEETS`, il le dit et ne fait rien. **À faire une fois après la mise en ligne de la carte d'Onyxia** : le script télécharge ses 11 tuiles (≈ 200 Ko en tout, 11 demandes à wago.tools) ; tant qu'elles manquent, la page « Cartes des raids » dit « Pas de carte pour ce raid » pour Onyxia, donc on ne peut pas y poser le boss (l'addon, lui, lit les tuiles dans les fichiers du jeu : il n'attend pas ce script). Les passages suivants ne retéléchargent rien (« 11 au total, 0 à télécharger »).
- **Où** : `icons/journal/<numéro de fichier>.png` (dossier ignoré par Git, comme le reste de `icons/`). L'API le lit en lecture seule (`JOURNAL_TILES_DIR=/icons/journal` dans `docker-compose.yml`) et sert chaque tuile sous `GET /api/journal/tiles/<numéro>.png`, seulement si le numéro est dans `JOURNAL_SHEETS`.
- **Comment** : une tuile n'est téléchargée qu'une fois (`https://wago.tools/api/casc/<numéro>?download&branch=wowf`, branche Forever d'abord, puis `wow_classic_era`, `wow_classic`, `wow` ; format BLP converti en PNG par `apps/api/src/gamedata/blp.ts`), deux à la fois ; les refus (429) sont redemandés comme pour les icônes. Chaque PNG est écrit en `<numéro>.png.part` puis renommé : une tuile coupée en route ne compte jamais comme présente, et les `.part` restés d'un passage interrompu sont effacés au passage suivant. Le bilan sépare les tuiles **absentes** des tuiles **refusées** (relancer plus tard).
- **Orientation** : le PNG garde l'image telle que le jeu la range (pour une tuile de donjon, nord à gauche). Il n'est pas tourné sur le serveur : chaque tuile d'une feuille porte `rot` (0 ou 90, degrés dans le sens horaire) et la page la tourne à l'affichage (règle des coins dans `MapTile`, `packages/game-data/src/journal-maps.ts`).
- **Vérifier** : la page d'administration « Cartes des raids » affiche, par feuille, « N sur M » tuiles présentes (`present` dans `GET /api/journal/maps`) ; pour Onyxia, « 11 sur 11 » et la carte nord en haut (grande salle à droite, entrée en haut à gauche). `ls icons/journal` : `213045.png` à `213055.png`.

## Clé de signature du partage entre joueurs

Les addons partagent les données des groupes entre joueurs (docs/addon-format.md, « Partage entre joueurs (signature du site) ») : un seul joueur colle « Copier pour le jeu », les autres les reçoivent en jeu. Pour qu'un joueur ne puisse pas envoyer de fausses données, le site **signe** chaque bloc avec une clé privée RSA qui **ne quitte jamais le serveur** ; les addons vérifient avec la clé publique, compilée dans l'addon (`addon/shared/SiteKey.lua`).

**Sans clé** (`SYNC_SIGNING_KEY` vide, la valeur par défaut) : tout marche comme avant, « Copier pour le jeu » donne les mêmes données (avec la ligne `M` des persos du groupe) mais sans signature, et les addons ne les partagent pas ; chacun colle les siennes.

### Créer la clé (une fois)

Sur le **serveur** (bash) :

```bash
cd ~/forever-roster
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out sync-signing.pem && chmod 600 sync-signing.pem
grep -q '^SYNC_SIGNING_KEY=' .env && echo "SYNC_SIGNING_KEY déjà dans .env : le remplacer à la main" \
  || echo "SYNC_SIGNING_KEY=$(base64 -w0 sync-signing.pem)" >> .env
sudo docker compose up -d api
```

`sync-signing.pem` reste dans `~/forever-roster` (droits 600, ignoré par git) ; la variable `SYNC_SIGNING_KEY` est ce même fichier encodé en base64 sur une ligne. Ne jamais copier ni l'un ni l'autre ailleurs (PC, Discord, conversation) : seule la clé **publique** sort du serveur.

Vérifier, toujours sur le **serveur** :

```bash
sudo docker compose logs --tail=20 api           # une clé invalide empêche l'API de démarrer : « Configuration invalide : - SYNC_SIGNING_KEY: … »
curl -s https://forever-roster.sleyvazh.fr/api/sync/key   # {"keyId":"…","publicKey":"-----BEGIN PUBLIC KEY-----…"}
```

### Mettre la clé publique dans les addons

1. Sur le **serveur** (bash), afficher la clé publique (rien de secret) :

   ```bash
   cd ~/forever-roster
   openssl pkey -in sync-signing.pem -pubout
   ```

   Copier tout le texte, de `-----BEGIN PUBLIC KEY-----` à `-----END PUBLIC KEY-----` compris, dans un fichier `sync-signing.pub.pem` à la racine du dépôt sur le PC (ou l'envoyer à Claude : c'est la seule chose à envoyer). Même clé, sans passer par le serveur : `curl.exe -s https://forever-roster.sleyvazh.fr/api/sync/key` sur le PC (champ `publicKey`).

2. Sur le **PC** (PowerShell, à la racine du dépôt) :

   ```powershell
   node scripts/site-key.mjs sync-signing.pub.pem --write
   Remove-Item sync-signing.pub.pem
   ```

   Le script refuse une clé privée, écrit `addon/shared/SiteKey.lua` et affiche le keyId : il doit être celui de `/api/sync/key`. Commit, push, puis nouvelle version des deux addons (CurseForge ci-dessous ; les zips du site se reconstruisent au déploiement).

Tant que `SiteKey.lua` n'a pas de clé, l'addon n'annonce rien et n'accepte rien : le partage commence avec la version des addons qui contient la clé.

### Changer de clé (clé perdue ou compromise)

La clé n'est pas dans les sauvegardes (seulement dans `.env` et `sync-signing.pem`, sur le serveur) : si le serveur est perdu, on en crée une nouvelle. Sur le **serveur** : recréer `sync-signing.pem` (commande ci-dessus), remplacer la ligne `SYNC_SIGNING_KEY=` de `.env` par la nouvelle valeur (`base64 -w0 sync-signing.pem`), puis `sudo docker compose up -d api`. Sur le **PC** : `node scripts/site-key.mjs nouvelle.pub.pem ancienne.pub.pem --write` garde l'ancienne clé le temps que les joueurs reçoivent des données signées par la nouvelle (sauf si elle est compromise : seulement la nouvelle), puis nouvelle version des addons.

## CurseForge (addons)

Les addons partent sur CurseForge par l'Action `.github/workflows/curseforge.yml`, avec le même zip que le site (octet pour octet, `scripts/curseforge.mjs`). Chaque fichier passe par la modération de CurseForge avant d'être visible ; seuls les fichiers **Release** sont installés d'office par l'appli CurseForge (un projet n'y apparaît qu'avec au moins un fichier Release).

Réglages (une fois, dans le dépôt GitHub > Settings > Secrets and variables > Actions) :

- secret `CF_API_TOKEN` : jeton créé sur authors.curseforge.com (profil > API Tokens) ; il ne sert qu'à envoyer des fichiers, et ne se colle nulle part ailleurs ;
- numéro du projet (encart « About Project » de la page du projet) : ligne `## X-Curse-Project-ID: <numéro>` du `.toc`, ou en attendant la variable `CF_PROJECT_ROSTER` (`CF_PROJECT_FOREVER` pour Forever Roster).

Publier une version : `## Version` du `.toc` à jour, section `## <version>` dans `addon/<dossier>/CHANGELOG.md` (anglais d'abord, puis français ; ce fichier n'est pas dans le zip), puis :

```bash
git tag roster-v0.3.2          # roster-v0.3.2-beta pour un fichier Beta ; forever-v1.5.6 pour Forever Roster
git push origin roster-v0.3.2
```

L'Action relance les tests Lua des deux addons, vérifie que le tag reprend la version du `.toc`, retrouve les versions du jeu de `## Interface` (120100 → 12.1.0, 120105 → 12.1.5 ; celles que CurseForge n'a pas encore sont ignorées), puis envoie le fichier. Le zip et le texte envoyés restent 14 jours dans les artefacts du run. Lancement à la main (onglet Actions > CurseForge > Run workflow) : « Essai à blanc » coché par défaut, pour vérifier le zip et le texte sans rien envoyer. Essai en local : `node scripts/curseforge.mjs Roster --dry-run --out /tmp/cf`.

## Mises à jour de Roster Companion

L'appli de bureau (`apps/companion`) se met à jour toute seule depuis les **GitHub Releases** du dépôt : à chaque tag `companion-v<version>`, l'Action `.github/workflows/companion.yml` construit l'installateur Windows et l'AppImage Linux (0.4.0), les **signe** pour l'updater de Tauri et crée la Release du tag avec les deux (`Roster-Companion_<version>_x64-setup.exe`, `Roster-Companion_<version>_x86_64.AppImage`), leurs signatures (`.sig`), `latest.json` (plateformes `windows-x86_64` et `linux-x86_64`) et les SHA-256 (`scripts/companion-release.mjs`). **Windows et Linux sortent toujours ensemble** : le job `release` attend les jobs `windows` et `linux`, et si l'un échoue, il n'y a pas de Release. L'appli (plugin `tauri-plugin-updater`, `src-tauri/src/update.rs`) lit `https://github.com/Sleyvazh/forever-roster/releases/latest/download/latest.json` 20 s après son démarrage (une fois l'installation terminée, jamais pendant l'appairage) puis une fois par jour : rien n'est envoyé, l'appli ne contacte que GitHub (`github.com`, et `objects.githubusercontent.com` où GitHub range les fichiers des Releases) et lit seulement la liste des versions. Une version plus récente : notification du système (si activées) et bandeau « Version X disponible — Installer » avec le texte des changements ; « Installer » télécharge l'installateur, vérifie sa signature avec la clé publique compilée dans l'appli, le lance (Windows : installation silencieuse pour l'utilisateur ; Linux : le fichier AppImage est remplacé ; l'appli redémarre toute seule) ; « Plus tard » cache le bandeau jusqu'au prochain démarrage. Jamais d'installation sans clic, jamais pendant que le jeu tourne (« Ferme le jeu d'abord » : l'installateur remplace l'exécutable), jamais pendant une synchro. Une erreur réseau ne gêne pas : journal seulement (options > Journal), et « Vérifier maintenant » dans les options dit pourquoi.

Deux clés, comme pour le partage entre joueurs : la **clé privée** signe l'installateur sur la CI (secret GitHub) ; la **clé publique** est dans `apps/companion/src-tauri/tauri.conf.json`, `plugins > updater > pubkey`, et dans l'appli. Clé en place depuis la 0.3.3 (04/11/2026, identifiant minisign `40F7CF3E0E39DACB`) ; tant qu'elle était vide (0.3.0 à 0.3.2), l'appli ne vérifie rien et le dit dans ses options (« Mises à jour : clé de signature pas encore configurée »), et un tag `companion-v*` échoue dès le premier job (le script refuse de publier sans clé). `requireSignedVersion` est activé : la signature porte la version signée, un `latest.json` falsifié ne peut pas faire installer une version plus ancienne.

### Créer la clé de signature (une fois, sur le PC)

Sur le **PC** (PowerShell, dans le dépôt) :

```powershell
cd apps\companion
npx tauri signer generate -w $env:USERPROFILE\.tauri\roster-companion.key
```

La commande demande un **mot de passe** (en choisir un et le garder : il protège la clé privée, et il sera dans les secrets GitHub). Elle écrit deux fichiers dans `%USERPROFILE%\.tauri\` : `roster-companion.key` (**clé privée**, chiffrée par le mot de passe) et `roster-companion.key.pub` (clé publique). La clé privée et le mot de passe **ne quittent pas le PC, sauf vers les secrets GitHub** : jamais dans le dépôt, jamais dans une conversation, jamais sur Discord. Une clé perdue (ou un mot de passe oublié) = plus aucune mise à jour automatique possible : les joueurs réinstalleraient à la main une version signée avec une nouvelle clé (voir « Changer de clé »). Garder une copie du fichier `.key` et du mot de passe dans un gestionnaire de mots de passe.

### Secrets GitHub (une fois)

Dépôt GitHub > Settings > Secrets and variables > Actions > New repository secret :

- `TAURI_SIGNING_PRIVATE_KEY` : le **contenu** de `roster-companion.key` (une seule ligne de base64 ; `Get-Content $env:USERPROFILE\.tauri\roster-companion.key | Set-Clipboard` le copie) ;
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` : le mot de passe choisi.

Les secrets ne servent qu'aux jobs `windows` et `linux` de l'Action sur un tag `companion-v*` (sans tag, le build ne les reçoit pas et ne signe rien) ; GitHub ne les affiche plus jamais.

### Mettre la clé publique dans l'appli

Le contenu de `roster-companion.key.pub` (une ligne de base64 ; rien de secret, c'est la seule chose à envoyer à Claude) va dans `apps/companion/src-tauri/tauri.conf.json`, `plugins > updater > pubkey`, à la place de la chaîne vide :

```json
"plugins": {
  "updater": {
    "pubkey": "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IC4uLg==",
```

Commit, push. À partir de là, l'appli construite vérifie les mises à jour ; la première version qui contient la clé est à installer à la main (l'installateur d'un run de l'Action, ou de la première Release), les suivantes arrivent toutes seules.

### Publier une version

1. Version dans `apps/companion/Cargo.toml` (`[workspace.package]`), `src-tauri/tauri.conf.json` et `package.json` (`npm install --package-lock-only` dans `apps/companion` pour le `package-lock.json` ; `cargo update --workspace` pour `Cargo.lock`) ; section `## <version>` en tête de `apps/companion/CHANGELOG.md` (en français : c'est le texte de la Release et du bandeau de l'appli). Commit, push, CI verte.
2. Tag :

   ```bash
   git tag companion-v0.3.0
   git push origin companion-v0.3.0
   ```

L'Action vérifie en premier que le tag reprend la version des trois fichiers, que le CHANGELOG a sa section, que la clé publique est dans `tauri.conf.json` et que les secrets existent (sinon : échec immédiat, rien n'est construit), puis construit l'installateur signé sur Windows et l'AppImage signée sur Ubuntu 22.04, et le job `release` (le seul avec `contents: write`) crée la Release `companion-v0.3.0` : titre « Roster Companion 0.3.0 », texte du CHANGELOG, fichiers `Roster-Companion_0.3.0_x64-setup.exe`, `.exe.sig`, `Roster-Companion_0.3.0_x86_64.AppImage`, `.AppImage.sig`, `latest.json`, `SHA256SUMS.txt`. Run relancé sur le même tag : les fichiers de la Release sont remplacés. Chaque Release porte aussi des copies au nom fixe, `Roster-Companion-setup.exe` et `Roster-Companion-x86_64.AppImage` : les boutons « Télécharger pour Windows » et « Télécharger pour Linux (AppImage) » de la page Addon du site mènent à `https://github.com/Sleyvazh/forever-roster/releases/latest/download/<nom>`, donc toujours à la dernière version, sans passer par la page GitHub. La Release la plus récente du dépôt doit rester celle de l'appli (`releases/latest`) : seuls les tags `companion-v*` créent des Releases (les addons partent sur CurseForge sans Release GitHub).

### Vérifier

- Sur la page de la Release : les huit fichiers (dont `Roster-Companion-setup.exe` et `Roster-Companion-x86_64.AppImage`) ; les deux boutons de la page Addon du site téléchargent la nouvelle version ; `latest.json` donne `version`, `notes`, `pub_date`, `platforms.windows-x86_64` et `platforms.linux-x86_64` (`url` du fichier de cette Release, `signature`).
- `https://github.com/Sleyvazh/forever-roster/releases/latest/download/latest.json` répond (c'est ce que lit l'appli).
- Sur un PC avec la version précédente (qui contient la clé) : options > Mises à jour > « Vérifier maintenant » → « Version X disponible », puis « Installer » (jeu fermé) : téléchargement, l'appli se ferme, l'installateur passe, l'appli redémarre en version X (options > Version). Journal : « mise à jour disponible », « installateur vérifié, lancement ».
- En local, sans rien publier : `node scripts/companion-release.mjs --check companion-v0.3.0` (les mêmes contrôles que l'Action) ; `node --test scripts/companion-release.test.mjs` (Release à deux systèmes avec de faux fichiers).

### Changer de clé (clé perdue ou compromise)

Nouvelle paire (commande ci-dessus avec `--force` ou un autre nom de fichier), nouveaux secrets, nouvelle clé publique dans `tauri.conf.json`, nouvelle version. Les applis déjà installées vérifient avec l'ancienne clé publique : elles **refuseront** la Release signée avec la nouvelle (« signature de l'installateur invalide : mise à jour refusée ») ; les joueurs installent cette version-là à la main (lien de la Release), et les suivantes repartent toutes seules. Clé compromise : supprimer les Releases signées avec elle.

## Bot Discord

Le bot publie les raids dans un salon Discord, avec des boutons d'inscription sur le modèle de Raid-Helper. Il tourne dans le conteneur `bot`, sans port ouvert : il se connecte à Discord en sortie, et à l'API par le port interne 3001, qui n'est joignable que sur le réseau Docker. Tant que `DISCORD_BOT_TOKEN` est vide, il reste en veille.

### Créer l'application Discord (une fois)

Sur <https://discord.com/developers/applications>, **New Application** (« Forever Roster ») :

1. **Installation** : *Install Link* → **None** (l'invitation passe par le lien de l'étape 4 ou par le bouton du site, pas par un lien fourni par Discord). Si Discord répond ensuite que l'application ne peut pas être ajoutée à des serveurs, revenir ici : *Installation* › *Guild Install* doit être cochée.
2. **OAuth2** : ajouter la redirection `https://forever-roster.sleyvazh.fr/api/auth/discord/callback`. Noter le **Client ID** (public). **Reset Secret** donne le **Client Secret** : ne le coller que dans le terminal du serveur (étape suivante).
3. **Bot** : **cocher Public Bot**. Sans cette case, Discord refuse l'invitation sur tout serveur qui n'est pas celui du propriétaire de l'application : le bouton « Ajouter le bot » du site (étape 4) ne marcherait que pour toi. Laisser les trois *Privileged Gateway Intents* **désactivés**. **Reset Token** donne le jeton du bot : même règle que le secret.
4. Inviter le bot sur le serveur Discord, en remplaçant `CLIENT_ID` :
   `https://discord.com/oauth2/authorize?client_id=CLIENT_ID&scope=bot+applications.commands&permissions=84992`
   (droits : Voir les salons, Envoyer des messages, Intégrer des liens, Voir les anciens messages. Rien d'autre.
   « Voir les anciens messages » sert aux réponses sous les avis ; sur un serveur où le bot est déjà, l'ajouter à son rôle.
   « Gérer les salons » n'est **pas** dans le lien : à donner seulement sur la catégorie de #raids pour un salon par raid, voir 19.)

   Le site sert ce même lien sans qu'on ait à le fabriquer : `https://forever-roster.sleyvazh.fr/api/discord/invite` renvoie vers Discord, avec le `DISCORD_CLIENT_ID` du serveur et les mêmes droits. C'est ce que font les boutons **Ajouter le bot** de l'accueil public (carte « Le bot Discord ») et d'**Administration → Discord**, en tête (tant que le salon des raids de la guilde n'est pas lié : ensuite le bot est déjà sur le serveur). Il faut pour cela **Public Bot** coché (étape 3, portail des développeurs, onglet Bot) ; sans `DISCORD_CLIENT_ID`, l'adresse répond 404 « Bot non configuré ».

### Renseigner les secrets sur le serveur

Les valeurs sont tapées sans écho et ne passent jamais par l'historique du shell, ni par une conversation :

```bash
cd ~/forever-roster
read -rp  "Client ID Discord : " DISCORD_CLIENT_ID
read -rsp "Client Secret Discord : " DISCORD_CLIENT_SECRET; echo
read -rsp "Jeton du bot : " DISCORD_BOT_TOKEN; echo
INTERNAL_API_SECRET=$(openssl rand -hex 32)
export DISCORD_CLIENT_ID DISCORD_CLIENT_SECRET DISCORD_BOT_TOKEN INTERNAL_API_SECRET
python3 - <<'PY'
import os
keys = ["DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET", "DISCORD_BOT_TOKEN", "INTERNAL_API_SECRET"]
lines = [l for l in open(".env").read().splitlines() if l.split("=", 1)[0] not in keys]
lines += [f"{k}={os.environ[k].strip()}" for k in keys]
open(".env", "w").write("\n".join(lines) + "\n")
PY
unset DISCORD_CLIENT_ID DISCORD_CLIENT_SECRET DISCORD_BOT_TOKEN INTERNAL_API_SECRET
chmod 600 .env
sudo docker compose up -d api bot
sudo docker compose logs --tail=5 bot     # attendu : « Connecté en tant que Forever Roster#… »
```

Pour changer un seul secret (jeton régénéré chez Discord, par exemple), relancer le bloc en entier : les quatre lignes sont réécrites, et `INTERNAL_API_SECRET` change aussi, ce qui est sans conséquence.

### Utilisation

1. Chaque joueur lie son Discord dans **Compte & sécurité** : ses clics dans le bot l'inscrivent alors avec ses persos. Sans liaison, il peut quand même s'inscrire en choisissant classe et spé (marqué ✱ sur le site).
2. Un officier (Discord lié) génère un code dans l'encart **Salon Discord** (Administration → Discord et relances), puis tape `/forever-lier code:XXXXXXXX` dans le salon voulu. Code valable 30 minutes, une seule fois.
3. Les raids à venir y sont publiés dans les secondes qui suivent. Toute inscription, sur le site ou sur Discord, met l'annonce à jour.
4. `/raid nom:Molten Core date:12/11/2026 21:00 description:…` crée un raid depuis Discord (officiers, heure de Paris).

5. **Raids récurrents** : dans l'onglet Raids du groupe, « + Nouveau raid » puis la case « Chaque semaine » (ex. Molten Core, mercredi 20:30, créé 7 jours avant) ; la liste se déplie avec « ↻ Récurrents » (pause, modification, suppression). L'API crée les occurrences au démarrage puis toutes les 15 minutes. Un raid supprimé à la main n'est pas recréé.
6. **Compo** : sur la page d'un raid (onglet Compo), « Publier la compo » en haut remplace les colonnes par rôle de l'annonce par les 8 groupes.
7. **Rappels** : la veille (entre 24 h et 1 h avant), le bot envoie un message privé à chaque inscrit qui vient ou hésite, avec les boutons de statut. Les comptes liés peuvent les couper dans Compte & sécurité. Un joueur qui refuse les messages privés du serveur est simplement ignoré. Changer la date du raid renvoie un rappel.
8. **Relance des sans-réponse** (lot D2) : 48 h avant le raid par défaut (24, 48 ou 72 h, ou désactivée, dans Administration → Salon Discord), le bot écrit en privé aux membres du groupe qui n'ont donné aucune réponse, avec Présent / Peut-être / Absent. Une seule relance automatique par raid, jamais pour un raid créé il y a moins de 2 h ; changer la date la réarme. Les officiers reçoivent en même temps la liste : relancés, MP fermés, sans Discord lié, messages du bot coupés. Sur la page du raid, l'encart « Pas encore répondu » montre la liste et « Relancer maintenant » (une fois par heure, sans prévenir les officiers).
9. **Demander à X** (lot D2) : dans l'encart Besoins, « Demander » sur un alt d'un inscrit ou le main d'un membre sans réponse. Le bot lui écrit en privé (sous 15 s) : « Oui, avec <perso> » l'inscrit présent avec ce perso et cette spé (à la place de son inscription actuelle), « Non » est simplement noté. L'état (demandé, a dit oui / non, MP impossible) s'affiche sur le site. Une demande par perso et par raid, annulable.

Les relances et les demandes respectent le réglage « Messages privés du bot » de Compte & sécurité.

10. **Commandes d'artisanat** (lot F) : dans Administration → Discord et relances, encart **Salon des commandes d'artisanat**, « Générer un code », puis `/forever-lier code:XXXXXXXX` dans un salon dédié (celui des raids marche aussi, mais les annonces s'y mélangent). La même commande sert aux deux salons : le code dit lequel est lié. Le bot y poste chaque commande passée depuis l'onglet Artisans (objet, quantité, demandeur, artisans du groupe qui connaissent la recette, composants fournis, détails) avec un bouton **Je m'en charge** (Discord lié et membre du groupe, pas pour sa propre commande). Le message suit la commande (prise, faite) ; annuler la commande, changer de salon ou délier le supprime. Une commande faite reste affichée 14 jours sur le site. Au plus 10 commandes en cours par joueur.
11. **Absences déclarées** (lot F) : chaque joueur, sur Mes persos, déclare une période (du … au …, 6 mois au plus) ou des jours de la semaine. Les raids à venir de ces jours **sans réponse** passent en « Absent » avec la note « Absence déclarée », dans tous ses groupes, y compris les raids créés plus tard (raid ajouté, récurrent généré, `/raid`, date changée, groupe rejoint). Une réponse déjà donnée n'est jamais remplacée. Retirer l'absence enlève les « Absent » qu'elle avait posés (sauf si une autre absence couvre encore ce jour). Le motif est facultatif ; le joueur choisit s'il est visible des officiers ou de tout le groupe (fiche joueur). Ces « Absent » n'envoient ni relance ni rappel.

12. **Un salon par raid récurrent** : **retiré le 11/12/2026** (migration 0056 : colonnes `raid_templates.discord_*` retirées, annonces de ces salons mises dans `discord_deletions` puis republiées ; les salons eux-mêmes restent sur Discord, à supprimer à la main). Remplacé par un salon par raid : voir le point 19.

13. **Sorties donjon** (Forever, migration 0036) : encart **Salon des sorties** (Administration → Discord et relances), « Générer un code », puis `/forever-lier code:XXXXXXXX` dans le salon voulu (ex. `#sorties` ; refusés : le salon des raids du groupe, celui des commandes). Facultatif : sans lui, les sorties sont annoncées dans le salon du groupe. Une annonce compacte par sortie (boutons Tank, Soigneur, DPS, « Me mettre en attente », « Me retirer ») mise à jour sur place, effacée 2 h après l'heure de la sortie (« dès que complet » : à minuit) ; `/sortie donjon heure note` en crée une (tout membre lié par défaut). MP : sortie complète (au créateur), 15 min avant (aux inscrits), heure changée, annulée, place libérée (au premier en attente), selon « Messages privés du bot ». Le réglage **Qui crée les raids et les sorties** (même encart) vaut aussi pour `/raid` et `/sortie`.

14. **Sondages** (migration 0050, 27/11/2026) : `/sondage` (options `anonyme` oui par défaut, `plusieurs` non par défaut, `resultats` En direct / À la fin) et `/dispos` ouvrent une fenêtre de saisie, dans un salon lié à la guilde (raids, sorties ou sondages). `/sondage` : question, 2 à 10 choix (un par ligne), fin facultative (`2j`, `48h`, `jeudi 18:00` ; vide : jusqu'à ce qu'on le close, 30 jours au plus). `/dispos` : question, 2 à 8 créneaux (`mardi 01/12 21:00`, `mercredi 21h`, `06/12 20:30`, heure de Paris), nom du raid facultatif, fin facultative (vide : au premier créneau). Une saisie refusée se corrige avec « Corriger ma saisie » (gardée 15 min en mémoire du bot). Le message du sondage est posé dans ce salon et mis à jour sur place : barres en texte, un bouton par choix (un clic vote, le même clic retire), « Mon vote », « Qui a voté ? » (sondage public, résultats visibles), « Clore le sondage » (créateur et officiers, avec confirmation) ; disponibilités : « Mes disponibilités » (deux menus Je viens / Si besoin, visibles du joueur seul ; les créneaux non cochés comptent Non), « Qui a répondu ? », « Créer le raid sur ★ » (fenêtre préremplie : nom du raid, meilleur créneau ; droits des raids du groupe ; le raid est annoncé dans le salon des raids du groupe et le sondage est clos). Un joueur Discord sans compte peut voter (sous son pseudo) ; son vote passe sous son compte quand il lie son Discord et rejoint la guilde. Le réglage **Qui peut créer des sondages** (Administration → Discord, officiers par défaut) vaut pour le site, `/sondage` et `/dispos`. Sur le site : Guilde › Sondages (Roster : onglet Sondages), avec une pastille du nombre de sondages sans réponse ; « + Sondage » le pose aussi dans le salon des raids du groupe (case cochée par défaut si un salon est lié). La relève du bot clôt les sondages à leur fin et efface, avec leur message Discord, ceux clos depuis 90 jours. Au plus 20 sondages ouverts par guilde.
15. **Grands sondages et 2e tour** (migration 0051, 27/11/2026) : un sondage à choix va jusqu'à **100 choix** (fenêtre de `/sondage` : un par ligne, 4000 caractères ; site : « Coller une liste (un choix par ligne) »). Option `max` de `/sondage` (site : « Au plus N choix ») : au plus N choix par personne (2 à 25 ; vaut « plusieurs »). Au-delà de 10 choix, les choix sont rangés par ordre alphabétique (sans tenir compte des accents) ; le message liste tous les choix (ou le classement complet quand les résultats sont visibles, « … et N autres : la liste complète est sur le site » si le message déborde) et les boutons deviennent « Voter » (menus de 25 choix visibles du joueur seul, « Effacer mes choix »), « Mes choix », « Qui a voté ? », « Clore le sondage ». Clos, le classement complet s'affiche (ex æquo par ordre alphabétique), avec ✅ pour les 5 premiers et leurs ex æquo (10 au plus, avec au moins une voix) ; « 2e tour avec les 5 premiers » (créateur ou officier, une fois) pose un nouveau sondage, un seul choix, entre ces qualifiés, mêmes anonymat et résultats, question « … · 2e tour » et fin au choix. Exemple (nom de guilde) : `/sondage anonyme:True plusieurs:True max:5 resultats:À la fin`, coller la liste, fin `samedi 23:59` ; puis « 2e tour avec les 5 premiers », fin `dimanche 23:59`. **Changer la fin** (27/11, sans migration) : créateur ou officier, tant que le sondage est ouvert ; site : « 🕐 Changer la fin » à côté de « Clore le sondage » (date et heure, ou « Quand je le clos ») ; Discord : « Clore le sondage » propose aussi « Changer la fin » (fenêtre préremplie avec la fin actuelle, ex. `samedi 23:59`, `2j` ; vide : jusqu'à ce qu'on le close, disponibilités : au premier créneau). À venir, 30 jours au plus après la création ; le message Discord se met à jour, noté au journal de la guilde.
16. **Salon des sondages** (migration 0051) : encart **Salon des sondages** (Administration → Discord), « Générer un code », puis `/forever-lier code:XXXXXXXX` dans le salon voulu (ex. `#sondages` ; refusés : le salon des raids, des commandes, des sorties, et un salon d'une autre guilde). Facultatif : lié, **tous** les sondages de la guilde y sont posés (`/sondage` et `/dispos` tapés dans n'importe quel salon lié de la guilde, ou dans celui-ci ; ceux du site ; les 2es tours), et la réponse du bot dit où il est. À la liaison, les sondages ouverts y sont déplacés (ancien message effacé, reposé ici) ; les sondages clos restent où ils sont. Délier ramène les sondages ouverts dans le salon des raids (sans salon des raids : site seulement).
17. **Quêtes de guilde** (migration 0052, 28/11/2026, Forever) : **retirées le 08/12/2026** (allègement, migration 0055 : tables effacées, leurs messages Discord mis dans `discord_deletions` et effacés par le bot ; `/quete` retirée). Ce qui suit décrit ce qu'elles étaient. Guilde › Quêtes. Un membre publie une quête (« + Nouvelle quête », ou `/quete titre objectif [or] [autre] [places] [type] [echeance] [description]` sur Discord) : objectif (un objet du catalogue et sa quantité, ou une phrase), récompense (or, jusqu'à 5 objets, « autre chose » ; au moins une), 1 à 40 places, niveau mini et métier facultatifs, échéance (90 jours au plus). Un membre avec un compte la prend, la rend (« Je l'ai faite », un mot facultatif), le donneur valide (« Valider » ou « Pas encore » avec un mot), remet la récompense en jeu et clique « C'est remis » ; le preneur confirme « Reçu » (ou « Pas reçu » : le donneur est prévenu et peut remettre à nouveau). Le site ne garde ni or ni objet. Donneur : modifier (après une prise : description, places et échéance seulement), clore (plus de nouveau preneur), annuler ; officiers : annuler, retirer un preneur (le donneur peut retirer un preneur qui n'a rien rendu). Réglage **Qui peut publier des quêtes** (Administration → Discord, **tous les membres** par défaut). Encart **Salon des quêtes** (Administration → Discord) : code, puis `/forever-lier code:XXXXXXXX` dans le salon voulu ; lié, toutes les quêtes y sont annoncées (sinon dans le salon de la guilde, case « Annoncer sur Discord » cochée par défaut) avec « Prendre » ; l'annonce se met à jour (places) et s'efface quand la quête est finie, close ou annulée. MP du bot à chaque étape (prise, rendue avec Valider / Pas encore, validée, remise avec Reçu / Pas reçu, annulée, échéance passée), et un seul rappel de chaque : rendue sans validation depuis 3 jours, validée sans « C'est remis » depuis 48 h, remise sans « Reçu » depuis 48 h. Fiabilité (fiche du joueur, Mon journal) : quêtes faites, données, et « payées x/y » (récompenses confirmées sur celles validées depuis plus de 48 h). Un membre qui quitte la guilde rend ses places, ses quêtes en cours sont annulées. Limites : 5 quêtes ouvertes par joueur, 50 par guilde. Purge : 12 mois après la dernière activité (sauf preneur en cours), avec le message Discord.
18. **Suivi des consommables au choix de la guilde** (migration 0055, 08/12/2026, addon 1.7.9) : coupé d'office pour toutes les guildes. **Administration › Addon** (officiers) : « Activé, avec l'accord de chacun » ou « Coupé », et le décompte des réponses (nombres seulement), noté au journal de la guilde (`group_consumables`). Chaque membre accepte ou refuse pour lui : ligne « Consommables » de **À faire** sur l'Accueil tant qu'il n'a pas répondu, case par guilde dans **Compte › Appareils et sessions** ; sa réponse va dans le journal de son compte (`consumables_consent`), jamais dans celui de la guilde. Les quantités (ligne `K` du FRC, `PATCH /api/characters/:id`) et l'appel en raid (lignes `K` du FRB) ne sont gardés que pour les persos d'un joueur qui a accepté, dans une guilde au suivi activé, même venant d'un ancien addon ; couper le suivi efface les quantités et les appels de la guilde ; retirer son accord efface ceux du joueur. Le FRG porte la ligne `U` (persos qui partagent) seulement quand le suivi est activé (docs/addon-format.md). Préparation : « ne partage pas ses consommables » pour un inscrit sans accord ; suivi coupé, une phrase à la place de « Qui est prêt ». Routes : `GET/PUT /api/groups/:id/consumables`, `PUT /api/groups/:id/consumables/consent`, `GET /api/account/consumables` (`apps/api/src/routes/consumables.ts`, `lib/consumables.ts`).

19. **Un salon par raid** (migration 0056, 11/12/2026, Nouveauté n°90) : **Administration › Discord**, bloc « Où vont les raids » (visible quand #raids est lié) : « Un salon pour chaque raid » ou « Tous dans #raids » (d'office). Activé, pour chaque raid à venir (ponctuel ou récurrent, avec ou sans date, ceux déjà annoncés compris), le bot crée un salon textuel **dans la catégorie de #raids**. Droits : si #raids est synchronisé avec sa catégorie, le salon l'est aussi ; sinon, ceux de #raids sont recopiés, limités à ce que le bot a lui-même (Discord refuse le reste), plus, pour le bot, Voir le salon, Envoyer des messages, Intégrer des liens, Voir les anciens messages et Gérer les salons s'il les a sur la catégorie. Nom : `<raid>-<jour>-<jj-mm>` dans la langue de la guilde (`hyjal-jeudi-10-12` ; sans date : `hyjal` ; minuscules, sans accents, 90 caractères au plus). Il y pose l'annonce (boutons, compo publiée, rappels et relances suivent) et écrit une ligne dans #raids : « 📅 Nouveau raid : #salon · Hyjal Summit, <date> ». Le raid n'est pas annoncé dans #raids pendant que son salon est créé (quelques secondes), sauf un raid créé par `/raid`, publié tout de suite dans #raids ; une annonce déjà dans #raids en est effacée quand le salon arrive. Nom ou date changés : le salon est renommé et sa ligne refaite, au plus une fois toutes les 5 minutes par salon (Discord n'accepte que 2 renommages par 10 minutes ; le dernier nom l'emporte) ; un renommage refusé (droits) est retenté une heure après. **Suppression** du salon et de sa ligne 24 h après l'heure du raid, ou dès que le raid est supprimé ; un raid sans date garde son salon. Coupé, #raids délié ou changé : les salons des raids sont supprimés tout de suite et les annonces reviennent dans #raids. Relier de nouveau le même #raids ne change rien. Le salon d'un raid ne peut pas être lié (#raids, commandes, sorties, sondages : « Ce salon est le salon d'un raid »). `/raid`, `/sondage` et `/dispos` marchent dans le salon d'un raid (un sondage y est posé dans #raids, puisque le salon disparaîtra).
    - **Droit à donner** : « Gérer les salons » au rôle du bot **sur la catégorie de #raids** (Modifier la catégorie → Permissions), pas au niveau du serveur. Sans lui, la création est refusée : les raids restent annoncés dans #raids, l'encadré rouge d'Administration › Discord explique quoi faire, et le bot réessaie toutes les heures (autres refus : catégorie pleine, 50 salons ; #raids introuvable).
    - **Sûreté** : le site garde une ligne par salon créé (`raid_channels`, sans raid quand le salon est à supprimer) ; le bot ne supprime que ces salons-là. Un salon créé dont le rapport au site échoue est rapporté de nouveau à chaque tour, jamais recréé (si le bot redémarre entre-temps, ce salon reste sur Discord sans être suivi : à supprimer à la main). Le site n'affiche que les noms des salons.
    - **Routes internes** : `GET /internal/discord/raid-channels` (à créer, à renommer, à supprimer), `POST /internal/discord/raid-channels` (salon créé), `POST …/raid-channels/:id/renamed`, `DELETE …/raid-channels/:id`, `POST /internal/discord/groups/:id/raid-channel-error` ; site : `GET/PUT /api/groups/:id/raid-channels` (`apps/api/src/lib/raid-channels.ts`, `apps/bot/src/raid-channels.ts`).
    - **Après le déploiement** : supprimer à la main les anciens salons des raids récurrents (point 12, ils restent sur Discord). Les annonces des raids à venir sont réécrites au nouveau format par la relève (20 par passage, quelques minutes).

Changer de salon ou délier efface les anciennes annonces. Supprimer un raid ou le groupe aussi. Une annonce reste synchronisée jusqu'à 12 heures après l'heure du raid.

### Avis (feedback)

Fonction autonome : un serveur Discord l'utilise sans groupe ni compte sur le site, et sans l'addon, pour n'importe quel jeu.

1. **Activer** (membre avec « Gérer le serveur ») : `/feedback-config regler destination:#avis-equipe bouton:#donner-son-avis anonyme:True`.
   - `destination` : salon **privé** de l'équipe, où arrivent les avis. Le bot prévient s'il est visible par @everyone.
   - `bouton` (facultatif) : salon dédié où le bot pose le message « Donner mon avis ». Il le **verrouille** (plus personne n'y écrit, @everyone garde la lecture) s'il a le droit « Gérer les permissions » **sur ce salon** : à donner sur ce salon seulement, pas au rôle du bot. Sinon il indique quoi retirer à la main.
   - `anonyme` : `False` pour n'accepter que des avis signés.
   - `guilde` (facultatif) : **suivi sur le site** par un groupe (voir 4). La liste ne propose que les groupes déjà liés à ce serveur (salon des raids ou des commandes, `/forever-lier`) ; « Aucun » arrête le suivi.
   - Relancer la commande change les réglages (l'ancien bouton est retiré) ; sans l'option `groupe`, le groupe qui suit les avis reste le même. `/feedback-config retirer` désactive tout.
2. **Donner son avis** : `/feedback` depuis n'importe quel salon, ou le bouton. Le bot écrit en MP, le joueur répond par un message (1 800 caractères), voit un aperçu, puis choisit **Envoyer signé** ou **Envoyer anonyme**. MP fermés : le bot propose une fenêtre pour écrire sur le serveur. Limite : 1 avis par minute et 5 par heure par personne.
3. **Répondre** : bouton « Répondre » sous chaque avis. La réponse part en MP à l'auteur, sans que l'équipe sache qui il est si l'avis est anonyme ; elle est aussi notée sous l'avis. L'auteur peut répondre à son tour (toujours anonyme).
4. **Suivi sur le site** (groupe choisi au réglage) : chaque avis arrive aussi dans **Administration → Avis** du groupe, visible du chef et des officiers seulement (pastille sur l'onglet tant qu'il y a du nouveau). Ils y voient le fil (avis, réponses de l'équipe depuis Discord ou le site, réponses de l'auteur), changent le statut (Nouveau, En cours, Fait, Refusé ; une première réponse passe à « En cours »), répondent (le bot envoie la réponse en MP et la note sous l'avis, à la relève suivante) ou suppriment l'avis (son message dans le salon de l'équipe aussi). Le message de l'avis dans Discord montre le statut et un bouton « Voir sur le site ». L'aperçu prévient le joueur que les officiers du groupe verront son avis sur le site ; un avis anonyme reste anonyme sur le site. « Ne plus recevoir » (sur le site) arrête le suivi sans toucher aux avis déjà reçus. Le journal du groupe note qui a relié ou retiré les avis.

**Ce qui est gardé :** les réglages du serveur. Sans suivi par un groupe : pour chaque avis, le lien avis ↔ auteur pendant 30 jours (table `feedbacks`, pour la réponse), puis il est effacé ; le texte reste uniquement dans Discord. Avec un groupe : texte, nom de l'auteur d'un avis signé, statut et conversation (`feedbacks`, `feedback_messages`) jusqu'à ce qu'un officier supprime l'avis ; l'auteur (identifiant Discord, pour la réponse) est oublié 30 jours après « Fait » ou « Refusé », l'avis reste lisible. L'identifiant de l'auteur ne sort jamais vers le site (seul le bot le reçoit). `feedback_seen` garde la dernière visite de chaque officier (pastilles). L'avis en cours d'écriture n'existe qu'en mémoire du bot (perdu au redémarrage). Un avis anonyme ne contient aucune trace de l'auteur dans Discord ; seul l'hébergeur du bot pourrait retrouver l'auteur dans la base pendant ces 30 jours.

**Intents :** le bot utilise *Guilds* et *Direct Messages*. Aucun n'est privilégié : rien à cocher dans le portail. Le contenu des MP envoyés au bot lui est transmis sans l'intent *Message Content*.

**Autres serveurs :** le bot est public (« Public Bot » coché, étape 3 de la création) : une autre guilde l'ajoute elle-même avec le bouton **Ajouter le bot** (accueil public ou Administration → Discord), à condition d'avoir le droit « Gérer le serveur » chez elle. Si Discord refuse l'invitation, vérifier d'abord que la case est bien cochée (portail des développeurs, Bot → Public Bot). Les commandes de raid restent inutiles sans groupe lié sur le site.

**Émojis de classe :** au démarrage, puis toutes les 6 heures, le bot envoie à Discord les icônes de `icons/class/` et `icons/spec/` comme émojis de l'application (`fr_druid`, `fr_druid_feral_bear`, `fr_death_knight_blood`…). Ils apparaissent devant les noms dans les annonces. Après l'ajout d'icônes, `sudo docker compose restart bot` les prend en compte tout de suite. Une icône de plus de 256 Ko est ignorée (le journal le signale). Les émojis sont visibles et supprimables dans le portail développeur, onglet **Emojis**.


**Si le bot ne publie pas :** `sudo docker compose logs --tail=30 bot`. « Salon … inaccessible » ou « Missing Access » signifie qu'il manque des droits au bot dans ce salon ; il réessaie de lui-même, de plus en plus espacé (jusqu'à 10 minutes). « jeton du bot invalide » : régénérer le jeton et relancer le bloc ci-dessus.

## Warcraft Logs (résumé du raid et podium)

`/logs lien:<rapport>` sur Discord et le champ « Lien du rapport » du Bilan lisent le rapport avec l'API v2 de Warcraft
Logs. Il faut une clé d'application, créée une fois.

### Créer la clé (une fois, sur le PC)

1. Se connecter sur https://www.warcraftlogs.com, puis ouvrir https://www.warcraftlogs.com/api/clients/.
2. « Create Client » : nom `Forever Roster`, Redirect URL `https://forever-roster.sleyvazh.fr` (le champ est obligatoire,
   le site ne s'en sert pas), ne pas cocher « Public Client ».
3. Garder la page ouverte : elle montre le Client ID et le Client Secret.

### Renseigner la clé sur le serveur

Comme pour Discord, les valeurs sont tapées sans écho :

```bash
cd ~/forever-roster
read -rp  "Client ID Warcraft Logs : " WCL_CLIENT_ID
read -rsp "Client Secret Warcraft Logs : " WCL_CLIENT_SECRET; echo
export WCL_CLIENT_ID WCL_CLIENT_SECRET
python3 - <<'PY'
import os
keys = ["WCL_CLIENT_ID", "WCL_CLIENT_SECRET"]
lines = [l for l in open(".env").read().splitlines() if l.split("=", 1)[0] not in keys]
lines += [f"{k}={os.environ[k].strip()}" for k in keys]
open(".env", "w").write("\n".join(lines) + "\n")
PY
unset WCL_CLIENT_ID WCL_CLIENT_SECRET
chmod 600 .env
sudo docker compose up -d api
```

### Vérifier avec un vrai rapport

```bash
sudo docker compose exec api node dist/wcl-check.js https://forever.warcraftlogs.com/reports/<code>
```

Bon si : le titre, la zone, les boss, le podium et les prix s'affichent. `--raw` ajoute la réponse brute de l'API.
« not-found » sur un rapport qui existe : l'adresse de l'API de Forever a changé ; la mettre dans `.env`
(`WCL_API_URL=https://<sous-domaine>.warcraftlogs.com/api/v2/client`) puis relancer l'API.

## Ce que montrent les journaux

Une seconde après l'émission du premier certificat HTTPS, des robots ont demandé `/api/.env`, `/api/config` et `/api/env`. Chaque certificat est publié dans les journaux publics *Certificate Transparency*, que des scanners surveillent pour attaquer les nouveaux sites avant qu'ils soient sécurisés. Toutes ces requêtes ont reçu un 404 : le `.env` est exclu de l'image Docker (`.dockerignore`) et Caddy ne sert que le dossier du front.
