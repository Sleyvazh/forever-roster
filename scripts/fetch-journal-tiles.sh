#!/usr/bin/env bash
# Télécharge les tuiles des cartes du Journal de raid manquantes dans icons/journal/ (fichiers de Blizzard, jamais dans Git).
# Les numéros viennent de JOURNAL_SHEETS (packages/game-data, embarqué dans dist/journal-tiles.js : pas de seconde liste) ;
# chaque tuile est téléchargée une fois depuis les fichiers du jeu (https://wago.tools/api/casc/<numéro>?download&branch=wowf,
# forme vérifiée) puis convertie en PNG (<numéro>.png, écrit en <numéro>.png.part puis renommé : un fichier coupé en route
# ne compte jamais comme présent). Le PNG n'est PAS tourné : la page du site le tourne d'après `rot` de la feuille.
# L'API les sert à la page « Cartes des raids » et au fond des plans de salle de l'éditeur de plan (JOURNAL_TILES_DIR=/icons/journal).
# Sans tuile dans JOURNAL_SHEETS, il n'y a rien à faire. Peut être relancé seul sans risque.
set -euo pipefail
cd "$(dirname "$0")/.."
DEST=icons/journal
mkdir -p "$DEST"
# Restes d'un passage interrompu (jamais servis : seuls les <numéro>.png le sont)
find "$DEST" -maxdepth 1 -name '*.png.part' -type f -delete

raw=$(mktemp); all=$(mktemp); todo=$(mktemp)
trap 'rm -f "$raw" "$all" "$todo"' EXIT
sudo docker compose run --rm --no-deps -T api node dist/journal-tiles.js --list > "$raw"
# Seuls des numéros sont acceptés : ils servent à construire une URL et un nom de fichier.
grep -E '^[0-9]{1,9}$' "$raw" | sort -un > "$all" || true
total=$(wc -l < "$all")
if [ "$total" -eq 0 ]; then
  echo "Tuiles des cartes : aucune tuile dans JOURNAL_SHEETS, rien à faire."
  exit 0
fi
while read -r n; do [ -s "$DEST/$n.png" ] || echo "$n"; done < "$all" > "$todo"
count=$(wc -l < "$todo")
echo "Tuiles des cartes : $total au total, $count à télécharger."
[ "$count" -eq 0 ] && exit 0

sudo docker compose run --rm --no-deps -T --user "$(id -u):$(id -g)" -v "$PWD/$DEST:/out" api node dist/journal-tiles.js /out < "$todo"
