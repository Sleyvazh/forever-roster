import { ApplicationCommandOptionType, ApplicationCommandType, ChannelType, InteractionContextType, PermissionFlagsBits, type RESTPostAPIChatInputApplicationCommandsJSONBody } from "discord.js";

/**
 * Description d'une commande ou d'une option : en anglais pour Discord en anglais (et toute autre langue), en français pour
 * Discord en français ; comme les réponses du bot sans guilde connue. Les noms des commandes et des options restent en français.
 */
const d = (fr: string, en: string) => ({ description: en, description_localizations: { fr } });

/** Commandes slash du bot (enregistrées au démarrage). Raids : droits vérifiés par le site (officier du groupe). Avis : Gérer le serveur. */
export const COMMANDS: RESTPostAPIChatInputApplicationCommandsJSONBody[] = [
  {
    type: ApplicationCommandType.ChatInput,
    name: "forever-lier",
    ...d("Lie ce salon à une guilde Forever Roster : raids, sorties, sondages, quêtes… (code du site).", "Links this channel to a Forever Roster guild: raids, runs, polls, quests… (code from the website)."),
    contexts: [InteractionContextType.Guild],
    options: [{ type: ApplicationCommandOptionType.String, name: "code", ...d("Code affiché sur la page de la guilde (valable 30 min)", "Code shown on the guild's page (valid 30 min)"), required: true, min_length: 6, max_length: 32 }],
  },
  {
    // Même commande pour Roster (WoW Retail) : un seul bot, deux sites
    type: ApplicationCommandType.ChatInput,
    name: "roster-lier",
    ...d("Lie ce salon à une guilde Roster ou Forever Roster : raids ou commandes (code donné par le site).", "Links this channel to a Roster or Forever Roster guild: raids or orders (code given by the website)."),
    contexts: [InteractionContextType.Guild],
    options: [{ type: ApplicationCommandOptionType.String, name: "code", ...d("Code affiché sur la page de la guilde (valable 30 min)", "Code shown on the guild's page (valid 30 min)"), required: true, min_length: 6, max_length: 32 }],
  },
  {
    type: ApplicationCommandType.ChatInput,
    name: "raid",
    ...d("Crée un raid dans la guilde liée à ce salon (officiers).", "Creates a raid in the guild linked to this channel (officers)."),
    contexts: [InteractionContextType.Guild],
    options: [
      { type: ApplicationCommandOptionType.String, name: "nom", ...d("Ex. Molten Core", "E.g. Molten Core"), required: true, min_length: 2, max_length: 60 },
      { type: ApplicationCommandOptionType.String, name: "date", ...d("JJ/MM/AAAA HH:MM, heure de Paris (ex. 12/11/2026 21:00)", "DD/MM/YYYY HH:MM, Paris time (e.g. 12/11/2026 21:00)"), required: true, max_length: 40 },
      { type: ApplicationCommandOptionType.String, name: "description", ...d("Consignes, point de rendez-vous…", "Instructions, meeting point…"), required: false, max_length: 1000 },
    ],
  },
  {
    // Sorties donjon (WoW Forever) : droits vérifiés par le site (réglage « Qui peut créer des sorties » du groupe)
    type: ApplicationCommandType.ChatInput,
    name: "sortie",
    ...d("Propose une sortie donjon (groupe de 5, aujourd'hui ou demain) à la guilde liée à ce salon.", "Proposes a dungeon run (group of 5, today or tomorrow) to the guild linked to this channel."),
    contexts: [InteractionContextType.Guild],
    options: [
      { type: ApplicationCommandOptionType.String, name: "donjon", ...d("Ex. Gnomeregan, ou un titre libre (quête de groupe, élite…)", "E.g. Gnomeregan, or a free title (group quest, elite…)"), required: true, autocomplete: true, max_length: 60 },
      { type: ApplicationCommandOptionType.String, name: "heure", ...d("Ex. 21:00, demain 20:30, dès que complet (heure de Paris)", "E.g. 21:00, tomorrow 20:30, as soon as full (Paris time)"), required: true, autocomplete: true, max_length: 40 },
      { type: ApplicationCommandOptionType.String, name: "note", ...d("Facultatif : quêtes, point de rendez-vous… (80 caractères)", "Optional: quests, meeting point… (80 characters)"), required: false, max_length: 80 },
    ],
  },
  // Sondages : droits vérifiés par le site (réglage « Qui peut créer des sondages » du groupe, officiers par défaut) ;
  // la question et les choix se tapent dans une fenêtre
  {
    type: ApplicationCommandType.ChatInput,
    name: "sondage",
    ...d("Pose un sondage à la guilde liée à ce salon : une question, 2 à 100 choix.", "Posts a poll to the guild linked to this channel: a question, 2 to 100 choices."),
    contexts: [InteractionContextType.Guild],
    options: [
      { type: ApplicationCommandOptionType.Boolean, name: "anonyme", ...d("Vote anonyme : personne ne voit qui a voté quoi (oui par défaut)", "Anonymous vote: nobody sees who voted what (yes by default)"), required: false },
      { type: ApplicationCommandOptionType.Boolean, name: "plusieurs", ...d("Chacun peut cocher plusieurs choix (non par défaut)", "Everyone can tick several choices (no by default)"), required: false },
      { type: ApplicationCommandOptionType.Integer, name: "max", ...d("Au plus N choix par personne (ex. 5 pour élire un nom parmi 60)", "At most N choices per person (e.g. 5 to pick a name out of 60)"), required: false, min_value: 2, max_value: 25 },
      { type: ApplicationCommandOptionType.String, name: "resultats", ...d("Résultats en direct, ou cachés jusqu'à la fin", "Results live, or hidden until the end"), required: false,
        choices: [{ name: "Live", name_localizations: { fr: "En direct" }, value: "direct" }, { name: "At the end", name_localizations: { fr: "À la fin" }, value: "fin" }] },
    ],
  },
  {
    type: ApplicationCommandType.ChatInput,
    name: "dispos",
    ...d("Demande à la guilde ses dispos pour un raid : 2 à 8 créneaux, chacun répond Oui ou Si besoin.", "Asks the guild when it can raid: 2 to 8 time slots, everyone answers Yes or If needed."),
    contexts: [InteractionContextType.Guild],
  },
  // Quêtes de guilde (Forever, 27/11/2026) : droits vérifiés par le site (réglage « Qui peut publier des quêtes », tous par défaut)
  {
    type: ApplicationCommandType.ChatInput,
    name: "quete",
    ...d("Publie une quête de guilde (Forever) : un service et sa récompense, que d'autres membres prennent.", "Posts a guild quest (Forever): a favor and its reward, for other members to take."),
    contexts: [InteractionContextType.Guild],
    options: [
      { type: ApplicationCommandOptionType.String, name: "titre", ...d("Ex. Du cuir pour mes sacoches (60 caractères)", "E.g. Leather for my bags (60 characters)"), required: true, max_length: 60 },
      { type: ApplicationCommandOptionType.String, name: "objectif", ...d("Ex. 20 Cuir épais, Vaincre Mor'Ladim (80 caractères)", "E.g. 20 Thick Leather, Defeat Mor'Ladim (80 characters)"), required: true, max_length: 80 },
      { type: ApplicationCommandOptionType.Integer, name: "or", ...d("Récompense en pièces d'or", "Reward in gold"), required: false, min_value: 0, max_value: 99999 },
      { type: ApplicationCommandOptionType.String, name: "autre", ...d("Autre récompense : un objet, un enchantement… (80 caractères)", "Other reward: an item, an enchant… (80 characters)"), required: false, max_length: 80 },
      { type: ApplicationCommandOptionType.Integer, name: "places", ...d("Nombre de joueurs qui peuvent la prendre (1 à 40, 1 par défaut)", "How many players can take it (1 to 40, 1 by default)"), required: false, min_value: 1, max_value: 40 },
      { type: ApplicationCommandOptionType.String, name: "type", ...d("Sorte de quête", "Kind of quest"), required: false, choices: [
        { name: "Gathering", name_localizations: { fr: "Collecte" }, value: "collect" }, { name: "Crafting", name_localizations: { fr: "Artisanat" }, value: "craft" },
        { name: "Dungeon", name_localizations: { fr: "Donjon" }, value: "dungeon" }, { name: "Helping hand", name_localizations: { fr: "Coup de main" }, value: "help" },
        { name: "Other", name_localizations: { fr: "Autre" }, value: "other" }] },
      { type: ApplicationCommandOptionType.String, name: "echeance", ...d("Facultatif : 3j, 48h, jeudi 21:00 (heure de Paris)", "Optional: 3d, 48h, thursday 21:00 (Paris time)"), required: false, max_length: 40 },
      { type: ApplicationCommandOptionType.String, name: "description", ...d("Facultatif : les détails (300 caractères)", "Optional: details (300 characters)"), required: false, max_length: 300 },
    ],
  },
  // Résumé du raid et podium (Warcraft Logs, 30/11/2026) : officiers et créateur du raid, droits vérifiés par le site
  {
    type: ApplicationCommandType.ChatInput,
    name: "logs",
    ...d("Résumé du raid depuis un rapport Warcraft Logs : podium, prix, boss (officiers et chef du raid).", "Raid summary from a Warcraft Logs report: podium, awards, bosses (officers and raid leader)."),
    contexts: [InteractionContextType.Guild],
    options: [{ type: ApplicationCommandOptionType.String, name: "lien", ...d("Lien du rapport (public ou non listé)", "Report link (public or unlisted)"), required: true, max_length: 300 }],
  },
  // Signalements du site (bug, idée, question) : le salon privé des admins du site
  {
    type: ApplicationCommandType.ChatInput,
    name: "signalements-lier",
    ...d("Fait arriver ici les signalements du site : bugs, idées, questions (admins du site).", "Sends the website's reports here: bugs, ideas, questions (website admins)."),
    contexts: [InteractionContextType.Guild],
    default_member_permissions: PermissionFlagsBits.ManageGuild.toString(),
  },
  // Avis : fonction autonome, pour n'importe quel serveur (sans groupe du site ni addon)
  {
    type: ApplicationCommandType.ChatInput,
    name: "feedback",
    ...d("Donne ton avis à l'équipe du serveur, signé ou anonyme (par message privé).", "Give your feedback to the server's team, signed or anonymous (by direct message)."),
    contexts: [InteractionContextType.Guild],
  },
  {
    type: ApplicationCommandType.ChatInput,
    name: "feedback-config",
    ...d("Règle les avis de ce serveur : salon de l'équipe, salon du bouton, anonymat.", "Sets up feedback on this server: team channel, button channel, anonymity."),
    contexts: [InteractionContextType.Guild],
    default_member_permissions: PermissionFlagsBits.ManageGuild.toString(),
    options: [
      {
        type: ApplicationCommandOptionType.Subcommand, name: "regler", ...d("Active les avis, ou change leurs réglages", "Turns feedback on, or changes its settings"),
        options: [
          { type: ApplicationCommandOptionType.Channel, name: "destination", ...d("Salon privé de l'équipe, où arrivent les avis", "The team's private channel, where feedback arrives"), required: true, channel_types: [ChannelType.GuildText] },
          { type: ApplicationCommandOptionType.Channel, name: "bouton", ...d("Salon dédié où le bot pose le bouton « Donner mon avis » (il le verrouille)", "Dedicated channel where the bot posts the “Give my feedback” button (it locks it)"), required: false, channel_types: [ChannelType.GuildText] },
          { type: ApplicationCommandOptionType.Boolean, name: "anonyme", ...d("Autoriser les avis anonymes (oui par défaut)", "Allow anonymous feedback (yes by default)"), required: false },
          // Suivi sur le site (facultatif) : groupe déjà lié à ce serveur ; absent = on garde le réglage actuel
          { type: ApplicationCommandOptionType.String, name: "site", ...d("Site de la guilde qui suit les avis (filtre la liste des guildes)", "Website of the guild that tracks feedback (filters the guild list)"), required: false,
            choices: [{ name: "Forever Roster", value: "forever" }, { name: "Roster", value: "retail" }] },
          { type: ApplicationCommandOptionType.String, name: "guilde", ...d("Guilde du site qui suit les avis (Administration → Avis), liée à ce serveur", "Website guild that tracks feedback (Administration → Feedback), linked to this server"), required: false, autocomplete: true },
        ],
      },
      { type: ApplicationCommandOptionType.Subcommand, name: "retirer", ...d("Désactive les avis et retire le bouton", "Turns feedback off and removes the button") },
    ],
  },
];
