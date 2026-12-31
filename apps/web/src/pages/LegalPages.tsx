import { useEffect, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ExternalLink } from "../components/ExternalLink";
import { useSite, type SiteData } from "../site";
import { useLang } from "../i18n";
import { LegalNoticeEn, PrivacyEn } from "./LegalPagesEn";

/**
 * Mentions légales et politique de confidentialité : pages publiques (sans connexion), sur les deux adresses, avec le
 * nom du site de l'adresse. L'adresse de contact vient du serveur (CONTACT_EMAIL, servie par /api/site).
 * Les durées de conservation décrivent ce que fait le code (purges : apps/api/src/lib/purges.ts) : à mettre à jour avec lui.
 */
// Version anglaise (10/11/2026) : LegalPagesEn.tsx, le même texte en anglais : tout changement ici se fait aussi là-bas.
const UPDATED = "1er janvier 2027";

export const host = (origin: string) => origin.replace(/^https?:\/\//, "");
const gameOf = (_game: SiteData["game"]) => "WoW Forever";

export function useTitle(title: string) {
  const site = useSite();
  useEffect(() => {
    document.title = `${title} · ${site.name}`;
    return () => { document.title = site.name; };
  }, [title, site.name]);
}

/** Adresse de contact (mailto), « … » tant que le serveur n'a pas répondu. */
export function Contact() {
  const { contact } = useSite();
  return contact ? <a href={`mailto:${contact}`}>{contact}</a> : <span className="muted">…</span>;
}

/** « Forever Roster (forever-roster.sleyvazh.fr, pour WoW Forever) ». */
function Sites() {
  const site = useSite();
  const one = (s: { game: SiteData["game"]; name: string; origin: string }) =>
    <><b>{s.name}</b> ({host(s.origin)}, pour {gameOf(s.game)})</>;
  return one(site);
}

/** Le nom du site. */
const names = (site: SiteData) => site.name;

export function Sec({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section className="panel pad legal-sec" id={id} aria-labelledby={`${id}-t`}><h2 id={`${id}-t`}>{title}</h2>{children}</section>;
}

function Head({ title }: { title: string }) {
  const site = useSite();
  return (
    <div className="page-head">
      <div><div className="eyebrow">{site.name}</div><h1>{title}</h1></div>
      <p className="small muted legal-date">Mise à jour le {UPDATED}</p>
    </div>
  );
}

/* ---------- Mentions légales ---------- */

export function LegalNoticePage() {
  return useLang() === "en" ? <LegalNoticeEn /> : <LegalNoticeFr />;
}
function LegalNoticeFr() {
  const site = useSite();
  useTitle("Mentions légales");
  return (
    <article className="legal stack">
      <Head title="Mentions légales" />
      <p className="legal-lead">
        <Sites /> est un projet de fan gratuit, sans publicité, fait par un joueur sur son temps libre.
      </p>

      <Sec id="editeur" title="Éditeur">
        <dl className="legal-dl">
          <dt>Éditeur</dt><dd>Sleyvazh (pseudonyme), particulier, à titre non professionnel</dd>
          <dt>Directeur de la publication</dt><dd>Sleyvazh</dd>
          <dt>Contact</dt><dd><Contact /></dd>
        </dl>
        <p>
          L'éditeur publie le site à titre personnel et non professionnel. Comme le permet l'article 1-1, II de la loi n° 2004-575
          du 21 juin 2004 pour la confiance dans l'économie numérique (LCEN), il garde l'anonymat vis-à-vis du public : les
          éléments qui l'identifient (nom, prénom, adresse) ont été communiqués à l'hébergeur ci-dessous.
        </p>
      </Sec>

      <Sec id="hebergeur" title="Hébergeur">
        <dl className="legal-dl">
          <dt>Société</dt><dd>OVH SAS (OVHcloud), SAS au capital de 50 000 000 €</dd>
          <dt>Immatriculation</dt><dd>RCS Lille Métropole 424 761 419 00045</dd>
          <dt>Siège social</dt><dd>2 rue Kellermann, 59100 Roubaix, France</dd>
          <dt>Téléphone</dt><dd>1007 (depuis la France)</dd>
          <dt>Site</dt><dd><ExternalLink href="https://www.ovhcloud.com/fr/">ovhcloud.com</ExternalLink></dd>
        </dl>
        <p>
          Le site tourne sur un serveur privé virtuel (VPS) d'OVHcloud, dans un datacenter situé en France. Les e-mails du site
          (confirmation d'adresse, mot de passe oublié) partent par le serveur de messagerie d'OVHcloud.
        </p>
      </Sec>

      <Sec id="propriete" title="Propriété intellectuelle">
        <ul className="legal-list">
          <li>
            World of Warcraft, WoW, Battle.net et Blizzard Entertainment sont des marques de Blizzard Entertainment, Inc.
            {" "}{`${names(site)} est un projet de fan, sans lien avec Blizzard Entertainment, qui ne l'a ni approuvé ni soutenu.`}
          </li>
          <li>
            Les noms, textes et images du jeu (objets, sorts, talents, icônes des métiers, des rôles et des objets) appartiennent à
            Blizzard Entertainment. Ils sont affichés pour décrire le jeu.
          </li>
          <li>
            Les icônes des classes et des spécialisations ont été réalisées par <b>Pahpool</b> pour le site. Elles restent son
            œuvre : ne les reprends pas sans son accord.
          </li>
          <li>Discord est une marque de Discord Inc.</li>
          <li>
            Le code du site, de l'addon, du bot Discord et de Roster Companion est publié sous licence MIT
            sur <ExternalLink href="https://github.com/Sleyvazh/forever-roster">GitHub (Sleyvazh/forever-roster)</ExternalLink>.
          </li>
          <li>
            Ce que publient les joueurs (pseudos, noms de guildes, notes, images) reste à leurs auteurs, qui en sont responsables.
          </li>
        </ul>
      </Sec>

      <Sec id="signaler" title="Signaler un contenu">
        <p>
          Un pseudo, un nom de guilde, un texte ou une image publié sur le site te semble illicite ? Écris à <Contact /> en
          donnant ton nom ou ton pseudo, l'adresse exacte de la page, le contenu en cause et la raison pour laquelle il te semble
          illicite. Un contenu manifestement illicite est retiré au plus vite.
        </p>
        <p className="hint">Pour un bug, une idée ou une question sur le site, utilise plutôt « Signaler un bug ou une idée », dans le menu de ton compte.</p>
      </Sec>

      <Sec id="donnees" title="Données personnelles">
        <p>
          Ce que le site garde sur toi, pourquoi, combien de temps, et comment exercer tes droits : voir
          la <Link to="/confidentialite">politique de confidentialité</Link>.
        </p>
      </Sec>
    </article>
  );
}

/* ---------- Politique de confidentialité ---------- */

type Basis = "Contrat" | "Intérêt légitime" | "Consentement";
interface Row { title: string; data: ReactNode; why: ReactNode; basis: Basis; keep: ReactNode; who: ReactNode }

const ROWS: Row[] = [
  {
    title: "Ton compte",
    data: "Adresse e-mail, pseudo, mot de passe (haché : personne ne peut le relire), date de création, image du compte, langue du site, dernière version de l'addon utilisée.",
    why: "Te connecter, t'envoyer les e-mails du compte, te montrer dans tes guildes.",
    basis: "Contrat",
    keep: "Tant que le compte existe.",
    who: "Toi. Ton pseudo et ton image : les membres de tes guildes. Ton adresse e-mail n'est jamais montrée aux autres joueurs.",
  },
  {
    title: "Battle.net et Discord",
    data: "Si tu les lies : identifiant et BattleTag Battle.net ; identifiant et pseudo Discord ; ton choix pour les messages privés du bot (rappels, relances, demandes des officiers).",
    why: "Te connecter avec Battle.net ; t'inscrire et te prévenir depuis le bot Discord.",
    basis: "Contrat",
    keep: "Jusqu'à ce que tu les délies (Compte & sécurité), ou que le compte soit supprimé.",
    who: "Toi. Ton BattleTag est aussi transmis aux membres de tes guildes.",
  },
  {
    title: "Tes persos",
    data: "Nom, royaume, race, classe, spés, niveau, talents, équipement et objectifs, métiers et patrons, consommables comptés par l'addon (seulement avec ton accord : voir « Suivi des consommables »), notes, portrait. Tes avis sur les effets des objets (Ignorer, Utile, Très utile), par spé. Ce qu'envoient l'addon et Roster Companion : ces informations, tes inscriptions faites en jeu et la version de l'addon ; GUID du perso en jeu et nom complet (envoyés par l'addon). Sur Forever, le niveau d'une fiche rangée dans une guilde liée au jeu suit la liste de guilde ; pour un perso que la liste ne connaît pas, l'officier qui a fixé son niveau, et quand ; pour une fiche créée par un officier ou donnée par un autre membre, qui l'a fait et quand (jusqu'à ce que tu la modifies ou la synchronises).",
    why: "Tenir ta fiche à jour et préparer les raids ; un niveau juste pour les sorties et la guilde.",
    basis: "Contrat",
    keep: "Tant que le perso existe (tu peux le supprimer), et au plus tant que le compte existe. Tes avis sur les effets : jusqu'à ce que tu les retires, et au plus tant que le compte existe.",
    who: "Toi, et les membres des guildes que tu partages avec eux : fiche complète, notes comprises. De tes avis sur les effets, ils ne voient qu'un total de la guilde, sans nom.",
  },
  {
    title: "Guildes",
    data: "Nom de la guilde, membres et rôles (chef, officier, membre), invitations, salons Discord liés, réglages, journal de la guilde (qui a créé un raid, changé un rôle…).",
    why: "Organiser la guilde.",
    basis: "Contrat",
    keep: "Jusqu'à ce que tu quittes la guilde ou que le chef la supprime. Le journal d'une guilde supprimée n'est plus affiché mais reste en base.",
    who: "Les membres de la guilde ; le journal : le chef et les officiers.",
  },
  {
    title: "Raids et inscriptions",
    data: "Inscriptions (statut, perso, spé, note), compo, réservations (soft reserve, ou liste de Softres.it collée par un officier : noms, classes, objets, notes), conseil du butin, demandes des officiers (« Demander à… »), raids récurrents.",
    why: "Organiser les raids, sur le site et sur Discord.",
    basis: "Contrat",
    keep: "Rien n'est effacé automatiquement : tant que le raid existe, jusqu'à ce qu'un officier le supprime ou que la guilde soit supprimée.",
    who: "Les membres de la guilde. Les annonces du bot montrent les pseudos, persos et spés des inscrits dans le salon Discord de la guilde.",
  },
  {
    title: "Inscrits depuis Discord, sans compte",
    data: "Identifiant et pseudo Discord, classe, spé et statut choisis dans le bot, pour un raid ou une sortie. Si un officier le crée : un compte sans connexion avec ton identifiant et ton pseudo Discord, tes fiches tirées de la liste de la guilde du jeu, ton appartenance à la guilde et tes inscriptions.",
    why: "Compter les joueurs qui s'inscrivent depuis Discord sans compte sur le site ; avec le compte créé par un officier, les suivre comme un membre (persos, compo, présence, butin).",
    basis: "Intérêt légitime",
    keep: "Jusqu'à ta désinscription (bouton du bot), ou la suppression du raid ou de la guilde. Sorties : effacées automatiquement, comme la sortie. Le compte créé par un officier : jusqu'à ce que tu le reprennes en liant ton Discord sur le site, qu'un officier le supprime, ou que la guilde soit supprimée (ses fiches de cette guilde partent avec elle, et le compte s'il n'est dans aucune autre guilde).",
    who: "Les membres de la guilde et le salon Discord de l'annonce.",
  },
  {
    title: "Absences",
    data: "Dates ou jours de la semaine, motif facultatif.",
    why: "Te marquer « Absent » aux raids de ces jours.",
    basis: "Contrat",
    keep: "Jusqu'à ce que tu la retires. Une absence passée n'est plus affichée mais reste en base tant que le compte existe.",
    who: "Tes guildes voient « Absent ». Le motif : toi et les officiers, ou toute la guilde si tu le choisis.",
  },
  {
    title: "Bilans de raid : présence et butin",
    data: "Prénoms en jeu des joueurs du raid, y compris ceux qui n'ont pas de compte sur le site ; heures de présence ; objets reçus et comment (conseil, votes, jet) ; quantités de consommables lors d'un appel (seulement pour les joueurs qui ont accepté leur suivi) ; perso qui a fait le relevé ; corrections du compte des objets par les officiers.",
    why: "Suivre la présence et le compte des objets reçus, pour un butin équitable.",
    basis: "Intérêt légitime",
    keep: "Tant que le raid existe : rien n'est effacé automatiquement.",
    who: "Les membres de la guilde.",
  },
  {
    title: "Commandes d'artisanat",
    data: "Demandeur, artisan, recette, quantité, note, perso qui recevra l'objet.",
    why: "Mettre en relation le demandeur et les artisans de la guilde.",
    basis: "Contrat",
    keep: "Jusqu'à son annulation (demandeur ou officier). Une commande faite n'est plus affichée après 14 jours mais reste en base tant que la guilde existe.",
    who: "Les membres de la guilde et le salon Discord des commandes, s'il est lié.",
  },
  {
    title: "Sorties donjon",
    data: "Créateur et prénom de son perso, inscrits (perso, rôle, liste d'attente), messages privés du bot à envoyer.",
    why: "Former un groupe de 5 ou de 10 pour aujourd'hui ou demain.",
    basis: "Contrat",
    keep: "Effacées automatiquement 2 heures après l'heure prévue (ou à la fin du jour), avec leur message Discord. Messages privés : effacés 7 jours après leur envoi.",
    who: "Les membres de la guilde et le salon Discord de la sortie.",
  },
  {
    title: "Suivi des consommables",
    data: "Le réglage de chaque guilde (activé ou coupé, par un officier) et ta réponse pour chaque guilde (acceptée, refusée ou pas encore donnée). Avec ton accord seulement : les quantités des consommables demandés pour les raids, comptées par ton addon dans tes sacs et ta banque, et ta réponse à l'appel lancé en raid.",
    why: "Savoir, avant et pendant un raid, qui a ses flacons et ses potions, parmi les joueurs qui veulent bien le partager.",
    basis: "Consentement",
    keep: "Ta réponse : tant que tu es membre de la guilde ; elle est aussi notée dans le journal de ton compte. Les quantités : remplacées à chaque synchro, effacées si tu retires ton accord (Compte) ou si la guilde coupe le suivi.",
    who: "Les membres de la guilde (onglet Préparation des raids, addon du chef de raid). Sans ton accord, ils voient seulement « ne partage pas », et ton nom n'est jamais donné dans le chat du raid. Les officiers voient combien de membres acceptent, refusent ou n'ont pas répondu, pas qui a répondu quoi.",
  },
  {
    title: "Suivi JcJ (Taverne)",
    data: "Le réglage de chaque guilde (ouvert ou fermé, par un officier), l'heure à laquelle tu l'as activé et ton choix de le montrer ou non à la guilde. Une fois activé seulement, ce que ton addon a noté pour tes persos rangés dans cette guilde : rang, points et dates des rangs passés, victoires et défaites, et pour chaque champ de bataille l'heure, la durée, l'attente, le résultat, les points, l'honneur, les coups fatals, les morts, les dégâts et les soins. Jamais le nom des autres joueurs.",
    why: "Retrouver tes rangs et tes parties sur ta fiche, et les comparer dans la guilde si tu le veux.",
    basis: "Consentement",
    keep: "Tant que le suivi est actif, 2 000 parties au plus par perso. Tout est effacé quand tu l'arrêtes, quand un officier le ferme, et dans l'heure quand le perso quitte la guilde. L'activation et l'arrêt sont aussi notés dans le journal de ton compte.",
    who: "Toi seul ; les membres de la guilde aussi si tu coches « Visible par la guilde ».",
  },
  {
    title: "Résumés de raid (Warcraft Logs)",
    data: "Lien du rapport Warcraft Logs, qui l'a posé, et ce que le site en tire : boss, durée, nombre de morts du raid, et pour chaque joueur du rapport son nom, sa classe, son rôle et ses chiffres (dégâts, soins, dégâts subis, interruptions, dissipations, morts) ; le podium et les prix en sont tirés.",
    why: "Faire le résumé d'une soirée de raid : podium des DPS et prix, à partager avec la guilde.",
    basis: "Intérêt légitime",
    keep: "Tant que la guilde existe, ou jusqu'à ce qu'un officier retire le résumé (il n'est plus visible) ; effacés avec la guilde.",
    who: "Tout le monde, par le lien du résumé (page publique, non indexée) : les mêmes chiffres sont déjà publics sur Warcraft Logs. Les morts n'y sont qu'un total, sans nom.",
  },
  {
    title: "Sondages",
    data: "Question, choix ou créneaux, créateur ; ton vote (choix, ou Oui / Si besoin par créneau) avec le nom de ton perso principal et son rôle ; depuis Discord sans compte : ton identifiant et ton pseudo Discord.",
    why: "Poser une question à la guilde et trouver le soir où le plus de monde peut raider.",
    basis: "Contrat",
    keep: "Un sondage dure 30 jours au plus. Il est effacé automatiquement 90 jours après sa fin, ou plus tôt par son créateur ou un officier, avec ses votes et son message Discord.",
    who: "Les membres de la guilde et le salon Discord du sondage. Vote anonyme : personne ne voit qui a voté quoi, seulement le total ; disponibilités : les réponses sont visibles de la guilde.",
  },
  {
    title: "Guilde du jeu (Forever)",
    data: "Liste de la guilde du jeu relevée par l'addon d'un membre : nom complet, classe, niveau, rang, notes de guilde (notes d'officier relevées par un officier, montrées aux officiers seulement), en ligne et dernière connexion, arrivée et départ ; journal de guilde (arrivées, départs, promotions, avec les noms) ; niveaux atteints et XP (heure exacte avec l'addon) ; rattachement des persos à leurs joueurs. Banque de la guilde : contenu des onglets, or, journal des dépôts et retraits (avec les noms), le compte du site qui a envoyé chaque relevé de la banque (jamais affiché). Dernier relevé écarté parce qu'il venait d'une autre guilde du jeu : quand, le perso qui l'a envoyé et la guilde du jeu qu'il portait (montrés aux officiers et aux admins du site quand la liste n'est plus à jour ; remplacés au relevé écarté suivant).",
    why: "Montrer qui joue quoi dans la guilde (mains et alts), l'historique et la banque de la guilde ; annoncer les montées de niveau sur Discord.",
    basis: "Intérêt légitime",
    keep: "Tant que la guilde du site est liée à la guilde du jeu (« Délier » efface la liste, le journal, les niveaux et la banque). Un membre parti est effacé 90 jours après son départ, avec ses niveaux et son rattachement ; le journal de guilde au bout de 12 mois ; une guilde du jeu proposée (et son relevé) au bout de 30 jours. Journal de la banque de guilde : 12 mois ; contenu des onglets et or : remplacés à chaque relevé, effacés quand la guilde est déliée.",
    who: "Les membres de la guilde ; notes d'officier : les officiers ; annonces de niveaux : le salon Discord de la guilde.",
  },
  {
    title: "Demandes de retrait à la banque (Forever)",
    data: "Objet et quantité demandés, le petit mot du demandeur (80 caractères au plus), l'étape (en attente, préparée, remise, refusée, annulée), le perso de celui qui l'a traitée, le motif d'un refus ; le rôle « banquier » donné à un membre par un officier ; messages privés du bot à envoyer (demande prête ou refusée).",
    why: "Laisser un joueur demander un objet de la banque de la guilde, et les officiers et banquiers le préparer puis le remettre.",
    basis: "Contrat",
    keep: "Demande en cours : tant qu'elle n'est pas close. Demande close (remise, refusée, annulée) : effacée 90 jours après sa clôture, avec ses messages privés. Tes demandes en cours sont annulées quand tu quittes la guilde ou qu'un officier te retire ; toutes les demandes sont effacées quand la guilde est déliée de la guilde du jeu.",
    who: "Les membres de la guilde voient les demandes en cours et les 20 dernières closes, avec le perso main du demandeur et de celui qui les traite. Le demandeur reçoit un message privé du bot s'il a lié Discord et gardé les rappels.",
  },
  {
    title: "Signalements",
    data: "Type, titre, texte, page concernée, navigateur et système (lus dans ton navigateur), version de l'addon, capture d'écran facultative (réduite, métadonnées supprimées), ton pseudo, la réponse.",
    why: "Corriger les bugs et te répondre.",
    basis: "Intérêt légitime",
    keep: "Jusqu'à ce qu'un admin du site le supprime. Si tu supprimes ton compte, il reste pour les admins, sans ton pseudo ni ton navigateur, sur le site comme dans le salon Discord.",
    who: "Toi et les admins du site. Ils sont aussi publiés dans le salon Discord privé des admins.",
  },
  {
    title: "Avis Discord (/feedback)",
    data: "Texte de l'avis, signé ou anonyme ; identifiant Discord de l'auteur ; pseudo pour un avis signé ; réponses échangées.",
    why: "Transmettre les réponses de l'équipe à l'auteur et suivre l'avis.",
    basis: "Intérêt légitime",
    keep: "Avis non suivis sur le site : seul le lien entre l'avis et son auteur est gardé, 30 jours (le texte reste dans Discord). Avis suivis par une guilde : texte et réponses gardés jusqu'à ce qu'un officier les supprime ; l'identifiant de l'auteur est effacé 30 jours après la clôture de l'avis.",
    who: "L'équipe du serveur Discord ; le chef et les officiers de la guilde qui suit les avis. Un avis anonyme ne montre jamais son auteur : seul le bot connaît son identifiant, pour lui transmettre les réponses.",
  },
  {
    title: "Sécurité : journal et sessions",
    data: "Événements du compte (connexions, échecs, changements sensibles) avec la date, l'adresse IP, le navigateur et le système ; sessions ouvertes (adresse IP, navigateur, dernière activité) ; échecs de connexion avec une adresse inconnue (adresse IP et navigateur, sans l'adresse saisie).",
    why: "Protéger les comptes et te montrer qui s'est connecté.",
    basis: "Intérêt légitime",
    keep: "Journal : effacé au bout de 12 mois ; une action faite dans une guilde reste dans le journal de la guilde, sans adresse IP ni navigateur. Sessions : effacées 30 jours après leur fin (déconnexion, expiration ou 7 jours sans activité). Si tu supprimes ton compte, l'adresse IP et le navigateur sont effacés tout de suite de ton journal ; ses événements restent, détachés du compte.",
    who: "Toi (Compte & sécurité). Jamais les autres joueurs.",
  },
  {
    title: "Roster Companion",
    data: "Nom de l'ordinateur, système, version de l'appli, dernière adresse IP, dates de synchro, jeton de l'appareil (haché), persos du jeu que tu as choisi d'ignorer. Demandes d'appairage : les mêmes informations et l'adresse IP.",
    why: "Synchroniser le jeu et le site sans copier-coller.",
    basis: "Contrat",
    keep: "Appareils : tant que le compte existe ; un appareil délié est effacé 30 jours après, avec sa dernière adresse IP. Demandes d'appairage : effacées un jour après leur expiration, à la demande suivante.",
    who: "Toi.",
  },
  {
    title: "Cache du jeu (contributeurs des données du jeu)",
    data: "Pour un compte nommé contributeur par un admin du site : le cache du jeu qu'il envoie (DBCache.bin, depuis la page Addon ou par Roster Companion), dont le site ne garde que les données du jeu (objets, sorts, sets, talents) ; pour chaque envoi, le compte, l'appareil, la date, la version du client, la taille et l'empreinte du fichier.",
    why: "Compléter la base des objets du site avec ce que le serveur de Forever envoie aux joueurs.",
    basis: "Intérêt légitime",
    keep: "Envois : 12 mois. Les données du jeu reçues restent : elles ne disent rien de toi, et perdent le lien avec ton compte s'il est supprimé.",
    who: "Les admins du site. Les données du jeu servent à tous les joueurs.",
  },
  {
    title: "E-mails du compte",
    data: "Ton adresse et les liens envoyés (confirmation d'adresse : 24 heures ; nouveau mot de passe : 30 minutes), gardés hachés.",
    why: "Confirmer ton adresse, réinitialiser ton mot de passe, te prévenir d'une tentative d'inscription avec ton adresse.",
    basis: "Contrat",
    keep: "Le site ne garde pas le contenu des e-mails. Les liens, hachés, sont effacés 30 jours après leur utilisation ou leur expiration.",
    who: "OVHcloud, qui achemine les e-mails.",
  },
  {
    title: "Journaux techniques du serveur",
    data: "Pour chaque requête : adresse IP, page appelée, code de réponse, heure.",
    why: "Diagnostiquer les pannes et repérer les attaques.",
    basis: "Intérêt légitime",
    keep: "Jusqu'à la mise à jour suivante du site, en pratique quelques jours, et au plus 30 Mo par service : au-delà, les plus anciens sont effacés.",
    who: "L'éditeur seulement.",
  },
];

function DataTable() {
  return (
    <div className="legal-tw">
      <table className="legal-t">
        <caption className="sr-only">Données gardées par le site : contenu, finalité et base légale, durée, destinataires</caption>
        <thead><tr><th scope="col">Données</th><th scope="col">Pourquoi</th><th scope="col">Combien de temps</th><th scope="col">Qui les voit</th></tr></thead>
        <tbody>{ROWS.map(r => (
          <tr key={r.title}>
            <th scope="row" data-l="Données"><b>{r.title}</b><span>{r.data}</span></th>
            <td data-l="Pourquoi">{r.why}<span className={`tag legal-basis${r.basis === "Contrat" ? "" : " li"}`}>{r.basis}</span></td>
            <td data-l="Combien de temps">{r.keep}</td>
            <td data-l="Qui les voit">{r.who}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

const COOKIES: [string, string, string][] = [
  ["__Host-fr_sid", "Ta session de connexion (jeton aléatoire, illisible par les scripts de la page).", "30 jours au plus ; fermée plus tôt à la déconnexion ou après 7 jours sans activité."],
  ["fr_oauth", "Protège la connexion avec Battle.net contre les attaques (lien entre ton navigateur et la demande en cours).", "10 minutes, seulement pendant la connexion."],
  ["fr_discord", "Protège de la même façon la liaison de ton compte Discord.", "10 minutes, seulement pendant la liaison."],
  ["fr-lang", "Langue du site que tu as choisie (français ou anglais), lue aussi par le serveur pour la page d'accueil, ses messages et ses e-mails.", "1 an ; absent : la langue de ton navigateur."],
];
const STORAGE: [string, string][] = [
  ["fr-theme", "Thème choisi (clair ou sombre) ; absent : celui de ton appareil."],
  ["fr-news-seen", "Dernière nouveauté lue (point doré du bouton « Nouveautés »)."],
  ["fr-view-…", "Affichages choisis : liste des persos de la guilde, Guilde › Membres (par perso ou par joueur, liste du jeu ou fiches du site), arbres de talents, bandeau « Cette semaine »."],
  ["fr-addon-fiches", "Ancien choix des fiches à l'import de l'addon : seulement relu, plus jamais écrit."],
  ["fr-invite", "Jeton du lien d'invitation à une guilde, avec l'e-mail saisi en créant ton compte (pour le préremplir à la connexion) : gardés 24 h au plus, pour que l'invitation survive à la confirmation de l'e-mail, et effacés dès que tu rejoins la guilde."],
  ["fr-guild", "Dernière guilde ouverte, pour arriver sur son Accueil."],
  ["fr-tab", "Dernier onglet ouvert d'une fiche de perso (session de l'onglet)."],
  ["fr-sync-key", "Ta touche de synchro de l'addon (ex. F9), lue dans le dernier texte collé, pour la rappeler dans le panneau Synchro."],
];

export function PrivacyPage() {
  return useLang() === "en" ? <PrivacyEn /> : <PrivacyFr />;
}
function PrivacyFr() {
  const site = useSite();
  useTitle("Confidentialité");
  return (
    <article className="legal stack">
      <Head title="Politique de confidentialité" />
      <div className="legal-lead stack">
        <p>
          Cette page dit quelles données le site garde sur toi, pourquoi, combien de temps et qui les voit. Elle vaut
          pour <Sites />, et
          pour le bot Discord, l'addon et Roster Companion quand ils échangent avec le site.
        </p>
        <ul className="legal-list">
          <li>Le site sert à organiser tes persos et tes raids. Il ne vend rien, n'affiche aucune publicité et ne mesure pas l'audience.</li>
          <li>Tes données sont gardées sur un serveur en France, chez OVHcloud.</li>
          <li>Tu peux supprimer ton compte à tout moment, dans <Link to="/account">Compte &amp; sécurité</Link>.</li>
        </ul>
      </div>

      <nav className="panel pad legal-toc" aria-label="Sommaire">
        <ol>
          <li><a href="#responsable">Responsable</a></li>
          <li><a href="#donnees">Données, durées et destinataires</a></li>
          <li><a href="#bases">Bases légales</a></li>
          <li><a href="#partage">Avec qui elles sont partagées</a></li>
          <li><a href="#cookies">Cookies et stockage local</a></li>
          <li><a href="#securite">Sécurité</a></li>
          <li><a href="#droits">Tes droits</a></li>
          <li><a href="#sans-compte">Joueurs sans compte</a></li>
        </ol>
      </nav>

      <Sec id="responsable" title="Responsable du traitement">
        <p>
          Le responsable est l'éditeur du site : <b>Sleyvazh</b>, particulier, à titre non professionnel
          (voir les <Link to="/mentions-legales">mentions légales</Link>). Pour toute question sur tes données : <Contact />.
          Le site n'a pas de délégué à la protection des données : il n'y est pas obligé.
        </p>
      </Sec>

      <Sec id="donnees" title="Données, durées et destinataires">
        <p>Voici tout ce que le site garde, tel que son code le fait aujourd'hui.</p>
        <DataTable />
        <h3>Quand tu supprimes ton compte</h3>
        <p>
          Sont effacés tout de suite : ton compte, tes persos, tes inscriptions, tes absences, tes images, tes sessions, tes
          appareils, tes commandes d'artisanat et tes liaisons Battle.net et Discord. Si tu es chef d'une guilde, transfère-la ou
          supprime-la d'abord.
        </p>
        <p>
          Restent, sans lien avec ton compte : tes signalements, sans ton pseudo ni ton navigateur ; ton nom recopié sur certaines
          actions faites dans une guilde (corrections du compte des objets, demandes « Demander à… ») ; les prénoms de tes persos dans
          les bilans de raid ; les événements de ton journal de sécurité, sans adresse IP ni navigateur, jusqu'à leur effacement au
          bout de 12 mois (ceux du journal d'une guilde restent avec elle). Tu peux demander leur effacement (voir « Tes droits »).
        </p>
        <h3>Sauvegardes</h3>
        <p>
          La base est sauvegardée chaque nuit ; chaque sauvegarde est gardée 14 jours sur le serveur. Une donnée effacée sur le site
          disparaît donc des sauvegardes du serveur au plus tard 14 jours après. Une copie est aussi rapatriée chaque semaine chez
          l'éditeur, hors du serveur, pour pouvoir reconstruire le site après une panne ; elle ne sert qu'à cela et n'a pas encore
          de durée maximale.
        </p>
      </Sec>

      <Sec id="bases" title="Bases légales">
        <ul className="legal-list">
          <li>
            <span className="tag legal-basis">Contrat</span> : le service que tu demandes en créant un compte ou en utilisant le bot
            (compte, persos, guildes, raids, absences, commandes, sorties, sondages, Roster Companion, e-mails du compte).
          </li>
          <li>
            <span className="tag legal-basis li">Intérêt légitime</span> : la sécurité du site (journal, sessions, journaux du
            serveur), l'organisation des guildes (bilans de raid, liste de la guilde du jeu, inscrits Discord sans compte et le compte
            qu'un officier peut leur créer) et l'amélioration du site
            (signalements, avis). Tu peux t'y opposer (voir « Tes droits »).
          </li>
          <li>
            <span className="tag legal-basis li">Consentement</span> : le suivi des consommables par l'addon, seulement dans une
            guilde qui l'a activé et si tu l'as accepté. Tu retires ton accord quand tu veux (Compte) : ce qui a été compté pour toi
            est effacé. Le suivi JcJ de la Taverne marche de la même façon : rien n'est envoyé avant que tu l'actives, et « Arrêter »
            (Guilde › Taverne › JcJ) efface tout.
          </li>
          <li>
            Pour le reste, le site ne te demande pas ton consentement, car il ne fait rien qui en ait besoin : pas de publicité,
            pas de mesure d'audience, pas de revente de données.
          </li>
        </ul>
      </Sec>

      <Sec id="partage" title="Avec qui elles sont partagées">
        <ul className="legal-list">
          <li><b>Les autres joueurs</b>, seulement comme le dit le tableau (colonne « Qui les voit »).</li>
          <li>
            <b>OVHcloud</b> (OVH SAS, Roubaix) : héberge le serveur, dans un datacenter en France, et achemine les e-mails du site.
          </li>
          <li>
            <b>Discord</b> (Discord Inc., États-Unis), seulement si tu lies ton compte Discord ou utilises le bot. Discord reçoit ce
            que le bot publie : annonces (pseudos, persos et spés des inscrits, montées de niveau), messages privés, avis, et les signalements dans le
            salon privé des admins. Le site reçoit de Discord ton identifiant et ton pseudo, rien d'autre (ni ton e-mail, ni tes
            serveurs). Ces données sont traitées par Discord, y compris aux États-Unis, selon sa propre politique de confidentialité.
          </li>
          <li>
            <b>Blizzard Entertainment</b>, pour la connexion avec Battle.net : le site reçoit ton identifiant Battle.net et ton
            BattleTag. Le jeton donné par Blizzard n'est jamais gardé.
          </li>
          <li>
            <b>Have I Been Pwned</b> : quand tu choisis un mot de passe, le site vérifie qu'il n'apparaît pas dans une fuite connue.
            Seuls les 5 premiers caractères de son empreinte (SHA-1), communs à des centaines de mots de passe, sont envoyés : ni ton
            mot de passe, ni ton adresse, ni ton adresse IP (la demande part du serveur).
          </li>
          <li>
            <b>Ton addon</b> : « Copier pour le jeu » et Roster Companion mettent les données de tes guildes dans l'addon, sur ton
            ordinateur. L'addon peut les transmettre en jeu aux joueurs de ta guilde et de ton raid qui l'ont aussi ; chacun ne garde
            que les guildes dont il fait partie. Ces données comprennent l'Objectif BiS des persos des membres (avec ce que le site
            sait de leur équipement et la provenance des objets visés) et, si la guilde a activé le suivi des consommables, les
            prénoms des persos des joueurs qui l'ont accepté. Quand ta BiS est complète, l'addon le dit aux guildés qui l'ont (ton prénom en jeu, ta spé, le
            nombre d'objets), sans rien écrire dans le chat de guilde. Tu peux couper ce partage dans les options de l'addon, et
            l'annonce de BiS complète à part.
          </li>
          <li>
            <b>La Taverne</b> : si la guilde l'a activée, jouer un death roll en jetons envoie le résultat du duel au site de la
            guilde (les deux prénoms et, quand l'addon les connaît, les identifiants en jeu des deux persos (GUID), la mise, les jets
            et l'heure de fin du duel), par ton appli Roster Companion ou par un officier qui l'a vu en jeu. Les membres de la guilde
            en voient le classement et les derniers duels. Les duels pour l'or ou pour rien ne sont pas envoyés. Les paris de la
            Taverne se font sur le site : chaque achat ou revente de parts (qui, quel côté, combien de jetons, quand) est gardé et
            visible des membres de la guilde, et s'efface avec la guilde. Ils peuvent aussi se faire depuis le salon des paris
            sur Discord (identifiant Discord lié au compte) : c'est la même donnée. Paris en or : le site ne touche jamais à l'or,
            qui passe en jeu par le caissier nommé par les officiers ; il garde seulement les comptes (dépôts notés par le caissier,
            retraits demandés et payés, mises, avec qui, combien et quand). Ton solde en or est visible de toi, du caissier et des
            officiers, et s'efface avec la guilde. Suivi JcJ : quand la guilde l'a ouvert, les données mises dans l'addon des membres
            disent quels persos l'ont activé et depuis quand (prénom en jeu), pas leurs rangs ni leurs parties.
          </li>
          <li><b>GitHub</b> : Roster Companion y cherche ses mises à jour, sans y envoyer de données du site.</li>
        </ul>
        <p>
          Aucune donnée n'est vendue ni cédée. Le site ne charge rien depuis un autre site (ni police, ni image, ni script) : aucun
          outil de mesure d'audience, aucune publicité, aucun bouton de réseau social.
        </p>
      </Sec>

      <Sec id="cookies" title="Cookies et stockage local">
        <p>
          Le site pose seulement des cookies nécessaires à son fonctionnement et garde quelques choix d'affichage dans ton
          navigateur. Ils sont dispensés de consentement (article 82 de la loi Informatique et Libertés) : c'est pourquoi le site
          n'affiche pas de bandeau cookies.
        </p>
        <h3>Cookies posés par le site</h3>
        <div className="legal-tw">
          <table className="legal-t small-t">
            <caption className="sr-only">Cookies posés par le site</caption>
            <thead><tr><th scope="col">Nom</th><th scope="col">À quoi il sert</th><th scope="col">Durée</th></tr></thead>
            <tbody>{COOKIES.map(([n, why, d]) => (
              <tr key={n}><th scope="row" data-l="Nom"><code>{n}</code></th><td data-l="À quoi il sert">{why}</td><td data-l="Durée">{d}</td></tr>
            ))}</tbody>
          </table>
        </div>
        <h3>Stockage local du navigateur</h3>
        <p>Ces valeurs restent dans ton navigateur : elles ne sont jamais envoyées au serveur.</p>
        <div className="legal-tw">
          <table className="legal-t small-t">
            <caption className="sr-only">Stockage local du navigateur</caption>
            <thead><tr><th scope="col">Nom</th><th scope="col">À quoi il sert</th></tr></thead>
            <tbody>{STORAGE.map(([n, why]) => (
              <tr key={n}><th scope="row" data-l="Nom"><code>{n}</code></th><td data-l="À quoi il sert">{why}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </Sec>

      <Sec id="securite" title="Sécurité">
        <p>
          Le site n'est servi qu'en HTTPS. Les mots de passe sont hachés avec Argon2id et les jetons de connexion sont gardés hachés :
          même une fuite de la base ne les révélerait pas. Chaque action est vérifiée par le serveur : un joueur ne voit que les
          guildes dont il est membre. Le serveur est tenu à jour, son accès est restreint, et la base est sauvegardée chaque nuit.
          Le code est public : chacun peut le relire. Si une fuite de données présentait un risque pour toi, tu en serais prévenu,
          comme le prévoit le RGPD.
        </p>
      </Sec>

      <Sec id="droits" title="Tes droits">
        <ul className="legal-list">
          <li><b>Accès</b> : <Link to="/account">Compte &amp; sécurité</Link> montre ton compte, tes sessions, tes appareils et ton journal de sécurité ; tes persos et tes guildes sont sur le site. Pour une copie complète, écris à <Contact />.</li>
          <li><b>Rectification</b> : modifie directement ton pseudo, tes persos ou tes absences, ou écris à l'éditeur.</li>
          <li><b>Effacement</b> : « Supprimer mon compte », dans Compte &amp; sécurité, efface ton compte tout de suite. Tu peux aussi supprimer un perso, une absence ou une inscription, et délier Battle.net, Discord ou un appareil. Pour le reste (signalements, journal, bilans de raid), écris à l'éditeur.</li>
          <li><b>Portabilité</b> : sur demande, une copie de tes données dans un fichier lisible (JSON).</li>
          <li><b>Opposition et limitation</b> : pour ce qui repose sur l'intérêt légitime, sur demande. Les messages privés du bot se coupent dans Compte &amp; sécurité.</li>
        </ul>
        <p>
          Pour exercer ces droits, écris à <Contact />, si possible depuis l'adresse de ton compte : l'éditeur peut te demander de
          prouver que le compte est le tien. Réponse sous un mois au plus.
        </p>
        <p>
          Sans réponse, ou si elle ne te convient pas, tu peux adresser une réclamation à la CNIL : Service des plaintes, 3 place de
          Fontenoy, 75007 Paris, ou en ligne sur <ExternalLink href="https://www.cnil.fr/fr/plaintes">cnil.fr/fr/plaintes</ExternalLink>.
        </p>
      </Sec>

      <Sec id="sans-compte" title="Joueurs sans compte">
        <p>Le site garde aussi un peu de données sur des joueurs qui n'y ont pas de compte :</p>
        <ul className="legal-list">
          <li>
            <b>Inscrits depuis Discord</b> : ton identifiant et ton pseudo Discord, la classe, la spé et le statut choisis, pour le
            raid ou la sortie concernés. Te désinscrire avec le bouton du bot efface l'inscription.
          </li>
          <li>
            <b>Compte créé par un officier</b> : un officier peut créer, pour un joueur inscrit depuis Discord, un compte sans
            connexion (identifiant et pseudo Discord, fiches tirées de la liste du jeu). Ce compte disparaît quand le joueur le
            reprend en liant son Discord, quand un officier le supprime, ou avec la guilde s'il n'est dans aucune autre.
          </li>
          <li>
            <b>Bilans de raid</b> : l'addon d'un officier note les prénoms en jeu des joueurs présents dans le raid, leurs heures de
            présence, les objets reçus et les consommables. Ces bilans restent dans la guilde tant que le raid existe.
          </li>
          <li>
            <b>Liste de guilde</b> : l'addon d'un membre relève la liste de la guilde du jeu (nom complet, classe, niveau, rang, notes,
            dernière connexion) et son journal ; un membre parti est effacé 90 jours après son départ, le journal au bout de 12 mois.
          </li>
          <li>
            <b>Avis Discord</b> : ton identifiant Discord, pour te transmettre les réponses, effacé comme le dit le tableau.
          </li>
        </ul>
        <p>
          Pour les faire effacer, demande aux officiers de la guilde, ou écris à <Contact /> en donnant ton prénom en jeu ou ton pseudo
          Discord, et la guilde ou le serveur Discord concerné. Tu as les mêmes droits qu'un joueur avec un compte.
        </p>
      </Sec>

      <p className="hint">
        Cette page suit le site : elle change quand il change, et la date en haut montre sa dernière mise à jour. Un changement
        important est annoncé dans les Nouveautés. Voir aussi les <Link to="/mentions-legales">mentions légales</Link> de {site.name}.
      </p>
    </article>
  );
}
