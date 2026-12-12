# Roster Companion : versions

La section « ## <version> » de la version publiée devient le texte de la GitHub Release et des « notes » de la mise à jour que l'appli affiche (scripts/companion-release.mjs la lit sur un tag `companion-v<version>`). En français : l'appli n'est pas traduite.

## 0.4.0

- Roster Companion existe aussi pour Linux : un fichier AppImage (Ubuntu, Debian, Fedora, Arch, Mint…), à rendre exécutable une fois. L'appli trouve toute seule WoW installé avec Lutris, Wine, Steam (Proton) ou Bottles, et voit quand le jeu tourne sous Wine. Le lien avec ton compte est rangé dans le coffre du bureau (GNOME Trousseau, KWallet), sinon dans un fichier que toi seul peux lire.
- Sous Linux, les connexions au site et à GitHub utilisent l'échange de clés hybride post-quantique (X25519MLKEM768), comme les navigateurs récents.
- Windows et Linux sortent maintenant toujours ensemble, avec le même numéro de version, et se mettent à jour tout seuls de la même façon. Rien ne change pour l'appli Windows.

## 0.3.3

- Mises à jour automatiques actives : première version qui contient la clé de signature (identifiant `40F7CF3E0E39DACB`). Elle s'installe une dernière fois à la main ; ensuite l'appli propose chaque nouvelle version toute seule (au démarrage, puis une fois par jour) et l'installe sur un clic, jamais pendant que le jeu tourne.
- Téléchargement direct depuis la page Addon du site (« Télécharger Roster Companion »), sans passer par GitHub.

## 0.3.2

- Jeu de sortie de Forever : l'appli trouve toute seule le dossier `_forever_` (produit « wowf » du launcher, vu à la préinstallation). Avant, elle ne cherchait que les dossiers de la bêta (`_classic_beta_`) et ne voyait plus Forever depuis que le launcher a retiré la bêta.
- Un dossier de la bêta choisi à la main est oublié au démarrage : la bêta est fermée, l'appli prend le jeu de sortie. Après la mise à jour, l'appli installe `ForeverRoster_Data` dans `_forever_` à la première synchro.

## 0.3.1

- Relevé de la guilde : avec l'addon Forever Roster 1.6.2, l'appli envoie aussi au site le relevé de ta guilde (liste des membres, journal, banque, niveaux de tes persos), seulement quand il a changé, comme les persos et les bilans. Un relevé trop gros pour le site (guilde immense) n'est pas envoyé : la raison s'affiche dans « Vers le site ».

## 0.3.0

- Mises à jour automatiques signées : l'appli vérifie au démarrage puis une fois par jour si une version plus récente est publiée sur GitHub, l'annonce (bandeau, notification si activées) et l'installe sur un clic, jamais pendant que le jeu tourne. L'installateur est vérifié avec la clé publique de signature avant d'être lancé ; rien n'est envoyé.
- Corrections de fiabilité : renvoi sans fin, clics perdus, erreurs trompeuses.

## 0.2.2

- Inscriptions faites en jeu fiables : chaque clic part au site (l'heure du clic compte dans l'empreinte du perso), une inscription est oubliée dès que le site l'a enregistrée, et un ancien choix n'écrase plus un changement fait ensuite sur le site. Avec l'addon 1.5.4 : « Envoyer maintenant » dans l'onglet Raids.

## 0.2.1

- Les 20 copies de `ForeverRoster_Data` sont rangées sous l'en-tête repliable « Roster Companion » de la liste des addons du jeu (« Copie 01 » à « Copie 20 ») ; les `.toc` sont réécrits à la mise à jour de l'appli.

## 0.2.0

- Synchro plus fluide avec l'addon 1.5 : 20 copies des données chargées à la demande (sans `/reload`), notification « nouveautés prêtes pour le jeu » quand le site change pendant que le jeu tourne (en option), relevé toutes les minutes pendant que le jeu tourne.
- Build Windows réparé (Tauri 2.12).

## 0.1.0

- Première bêta Windows : appairage par code validé sur le site (jeton dans le Gestionnaire d'identification), dossiers du jeu trouvés tout seuls ou choisis à la main, envoi des persos et bilans dès que le jeu écrit la sauvegarde de l'addon, persos inconnus (« Créer la fiche » ou « Ignorer »), relevé du site toutes les 5 minutes (1, 5 ou 15) écrit dans `ForeverRoster_Data`, icône près de l'horloge, notifications en option.
