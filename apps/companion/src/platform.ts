/** Mot de la session selon le système : « Windows » sous Windows, « la session » ailleurs (Linux). */
export function sessionWord(os: string): string {
  return os === "windows" ? "Windows" : "la session";
}

/** Libellé des notifications : « Notifications Windows » sous Windows, « Notifications » ailleurs. */
export function notificationsLabel(os: string): string {
  return os === "windows" ? "Notifications Windows" : "Notifications";
}
