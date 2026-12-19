//! Ce qui a changé entre deux relevés des données des groupes (FRG), pour la notification « nouveautés prêtes » :
//! « raid « Molten Core » », « groupe « Les Veilleurs » »… Seulement des libellés : le texte n'est jamais interprété
//! autrement (docs/addon-format.md, section FRG).

use std::collections::BTreeMap;

/// Lignes rattachées à un raid par leur 2e champ (inscriptions, soft reserve, consommables, fiches, conseil…).
const RAID_LINES: [&str; 7] = ["R", "S", "C", "F", "T", "L", "I"];

#[derive(Debug, Default)]
struct Parsed {
    /// (groupe, raid) → lignes ; raid vide pour les lignes du groupe (patrons, BiS, conseil, objets reçus).
    parts: BTreeMap<(String, String), Vec<String>>,
    group_names: BTreeMap<String, String>,
    raid_names: BTreeMap<(String, String), String>,
}

/// En-tête d'un bloc d'un autre format (FRJ : Journal de raid, FRR, RRG…) : ses lignes ne sont pas celles d'un groupe.
fn other_header(kind: &str) -> bool {
    let b = kind.as_bytes();
    kind != "FRG" && b.len() == 3 && (kind.starts_with("FR") || kind.starts_with("RR")) && b[2].is_ascii_uppercase()
}

fn parse(text: &str) -> Parsed {
    let mut p = Parsed::default();
    // Groupe en cours : rien avant le premier en-tête FRG, rien dans un bloc d'un autre format (le Journal, FRJ, placé
    // avant les FRG, change avec ses propres données : ce n'est pas une nouveauté d'un groupe à charger)
    let mut group: Option<String> = None;
    for line in text.lines() {
        let fields: Vec<&str> = line.split(';').collect();
        if other_header(fields[0]) {
            group = None;
            continue;
        }
        if fields[0] == "FRG" {
            let id = fields.get(2).unwrap_or(&"").to_string();
            p.group_names.insert(id.clone(), fields.get(4..).map(|f| f.join(";")).unwrap_or_default());
            group = Some(id);
            continue;
        }
        let Some(group) = group.as_ref() else { continue };
        match fields[0] {
            // Z : signature du site (partage entre joueurs), qui change à chaque génération comme la date : jamais une nouveauté
            "END" | "Z" => {}
            kind if RAID_LINES.contains(&kind) && fields.len() > 1 => {
                let raid = fields[1].to_string();
                if kind == "R" {
                    p.raid_names.insert((group.clone(), raid.clone()), fields.get(3).unwrap_or(&"").to_string());
                }
                p.parts.entry((group.clone(), raid)).or_default().push(line.to_string());
            }
            _ => p.parts.entry((group.clone(), String::new())).or_default().push(line.to_string()),
        }
    }
    for lines in p.parts.values_mut() {
        lines.sort();
    }
    p
}

/// Libellés de ce qui est nouveau ou modifié dans `new` par rapport à `old` (raids retirés ignorés), au plus `max`.
pub fn changes(old: &str, new: &str, max: usize) -> Vec<String> {
    let (a, b) = (parse(old), parse(new));
    let mut out = Vec::new();
    for (key, lines) in &b.parts {
        if a.parts.get(key) == Some(lines) {
            continue;
        }
        let (group, raid) = key;
        let label = if raid.is_empty() {
            format!("groupe « {} »", b.group_names.get(group).map(String::as_str).unwrap_or("?"))
        } else {
            format!("raid « {} »", b.raid_names.get(key).map(String::as_str).unwrap_or("?"))
        };
        if !out.contains(&label) {
            out.push(label);
        }
    }
    let total = out.len();
    if total > max {
        out.truncate(max);
        out.push(format!("et {} autre{}", total - max, if total - max > 1 { "s" } else { "" }));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const OLD: &str = "FRG;1;g1;1790000000;Les Veilleurs\nR;r1;1790100000;Molten Core;present;John;softres\nR;r2;1790200000;Onyxia;;;journal\nP;15090;Warbear;Greta;\nEND;3\nS;r1;16901;John:0\nFRG;1;g2;1790000000;Testing\nR;r3;0;Zul'Gurub;;;journal\nEND;1";

    #[test]
    fn rien_de_change_malgre_les_dates_de_generation() {
        let new = OLD.replace("1790000000", "1790009999");
        assert!(changes(OLD, &new, 3).is_empty());
    }

    #[test]
    fn rien_de_change_malgre_la_signature_du_site() {
        let signed = OLD.replace("END;3", "M;Greta,John\nZ;a3de5db8;QUJD\nEND;3");
        let resigned = signed.replace("1790000000", "1790009999").replace("Z;a3de5db8;QUJD", "Z;a3de5db8;REVG");
        assert!(changes(&signed, &resigned, 3).is_empty());
        // Un nouveau membre (ligne M) : le groupe a changé
        assert_eq!(
            changes(&signed, &resigned.replace("M;Greta,John", "M;Greta,John,Sley"), 3),
            vec!["groupe « Les Veilleurs »"]
        );
    }

    #[test]
    fn raid_modifie_par_sa_ligne_ou_ses_lignes_rattachees() {
        let new = OLD.replace("S;r1;16901;John:0", "S;r1;16901;John:1");
        assert_eq!(changes(OLD, &new, 3), vec!["raid « Molten Core »"]);
        let new = OLD.replace("Onyxia;;;journal", "Onyxia;late;John;journal");
        assert_eq!(changes(OLD, &new, 3), vec!["raid « Onyxia »"]);
    }

    #[test]
    fn groupe_modifie_raid_ajoute_et_raid_retire() {
        let new = OLD.replace("P;15090;Warbear;Greta;", "P;15090;Warbear;Greta,Sley;");
        assert_eq!(changes(OLD, &new, 3), vec!["groupe « Les Veilleurs »"]);
        let new = OLD.replace("END;1", "R;r4;1790300000;Blackwing Lair;;;council\nEND;2");
        assert_eq!(changes(OLD, &new, 3), vec!["raid « Blackwing Lair »"]);
        let new = OLD.replace("R;r2;1790200000;Onyxia;;;journal\n", "");
        assert!(changes(OLD, &new, 3).is_empty(), "un raid retiré n'est pas une nouveauté à charger");
    }

    /// Bloc du Journal (FRJ, addon 1.12.0), placé par le site AVANT les blocs FRG dans le même texte.
    const FRJ: &str = "FRJ;1;g1;1790000000;Les Veilleurs\nP;r2;1;ony:onyxia;1765000000\nQ;r2;1;1;t;500;120;Tank;Greta\nK;ony:onyxia;1;500;400;;;;\nC;ony:onyxia;12;18205:3\nE;ony:onyxia;tank;1765000000;Dos au mur\nM;Greta,John\nZ;a3de5db8;QUJD\nEND;5";

    #[test]
    fn bloc_frj_avant_les_frg_ignore() {
        let with = format!("{FRJ}\n{OLD}");
        // Nouvelle génération : dates et signature du FRJ changent, rien d'autre
        let regenerated = with.replace("1790000000", "1790009999").replace("Z;a3de5db8;QUJD", "Z;a3de5db8;REVG");
        assert!(changes(&with, &regenerated, 3).is_empty(), "{:?}", changes(&with, &regenerated, 3));
        // Premier texte avec Journal après un texte sans : rien de nouveau dans les groupes
        assert!(changes(OLD, &with, 3).is_empty(), "{:?}", changes(OLD, &with, 3));
        // Données du Journal changées (retouche, chance, plan) : pas une nouveauté d'un groupe
        let edited = with
            .replace("Dos au mur", "Dos au mur, toujours")
            .replace("18205:3", "18205:4")
            .replace(";500;120;", ";510;130;");
        assert!(changes(&with, &edited, 3).is_empty(), "{:?}", changes(&with, &edited, 3));
        // Un bloc FRJ entre deux FRG est ignoré lui aussi, et le groupe suivant reste lu
        let between = OLD.replace("FRG;1;g2;", &format!("{FRJ}\nFRG;1;g2;"));
        assert!(changes(OLD, &between, 3).is_empty(), "{:?}", changes(OLD, &between, 3));
        assert_eq!(
            changes(&between, &between.replace("Zul'Gurub", "Zul'Gurub héroïque"), 3),
            vec!["raid « Zul'Gurub héroïque »"]
        );
    }

    #[test]
    fn frg_modifie_derriere_un_bloc_frj() {
        let with = format!("{FRJ}\n{OLD}");
        let new = with.replace("S;r1;16901;John:0", "S;r1;16901;John:1");
        assert_eq!(changes(&with, &new, 3), vec!["raid « Molten Core »"]);
        let new = with
            .replace("P;15090;Warbear;Greta;", "P;15090;Warbear;Greta,Sley;")
            .replace("1790000000", "1790009999");
        assert_eq!(changes(&with, &new, 3), vec!["groupe « Les Veilleurs »"]);
        // Les lignes du FRJ ne sont jamais rangées dans un groupe : P du Journal ≠ P (patron) du groupe
        let parsed = parse(&with);
        assert!(parsed.parts.keys().all(|(g, _)| g == "g1" || g == "g2"));
        assert!(!parsed.parts.values().flatten().any(|l| l.contains("ony:onyxia")));
    }

    #[test]
    fn premier_releve_et_limite() {
        assert_eq!(changes("", OLD, 2), vec!["groupe « Les Veilleurs »", "raid « Molten Core »", "et 2 autres"]);
        assert_eq!(changes("", OLD, 4).len(), 4);
    }
}
