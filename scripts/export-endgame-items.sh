#!/usr/bin/env bash
# Butin des raids (11/12/2026) : export des objets de fin de jeu et du catalogue appris par les bilans, pour le
# recoupement des tables de butin (relevé de la tâche du lundi, rapport claude/butin-raids-rapport.md).
#
#   Sur le serveur, dans ~/forever-roster :  bash scripts/export-endgame-items.sh
#
# Écrit ~/butin-raids-export.csv (objets de niveau d'objet 60 et plus, ou numéros propres à Forever ≥ 270000 :
# numéro, nom, qualité, niveaux, emplacement, type, set, vu en jeu) et ~/butin-raids-catalogue.csv (loot_catalog hors
# raids de Classic : instance, boss, objet, fois vu, dernière fois). Lecture seule : rien n'est modifié.
set -euo pipefail
cd "$(dirname "$0")/.."

items="$HOME/butin-raids-export.csv"
catalog="$HOME/butin-raids-catalogue.csv"

sudo docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' > "$items" <<'SQL'
\copy (SELECT i.id, i.name, i.quality, i.item_level, i.req_level, i.inventory_type, i.kind, i.details->'set'->>'id' AS set, EXISTS (SELECT 1 FROM game_hotfixes h WHERE h.table_hash = 2442913102 AND h.row_id = i.id AND NOT h.removed) AS vu FROM game_items i WHERE i.item_level >= 60 OR i.id >= 270000 ORDER BY i.id) to stdout with csv header
SQL

sudo docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' > "$catalog" <<'SQL'
\copy (SELECT instance, boss, item_id, seen, last_seen_at FROM loot_catalog WHERE instance NOT IN ('molten core', 'blackwing lair', 'zul gurub', 'ruins of ahn qiraj', 'temple of ahn qiraj', 'naxxramas') ORDER BY instance, boss, item_id) to stdout with csv header
SQL

echo "Objets : $(($(wc -l < "$items") - 1)) lignes dans $items"
echo "Catalogue : $(($(wc -l < "$catalog") - 1)) lignes dans $catalog"
echo "Envoie ces deux fichiers à Claude pour le recoupement."
