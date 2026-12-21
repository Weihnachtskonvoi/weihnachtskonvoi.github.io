# Consul in itinere

Kleine Weihnachtsseite: Eine Karte zeigt, wo das Geschenk zuletzt gescannt wurde.

## Einrichten

1. Dieses Repo heißt genau `<organisation>.github.io` und ist öffentlich.
2. Alle Dateien in den Branch `main` pushen. Der erste Lauf der Action darf rot sein, weil Pages noch aus ist.
3. **Settings > Pages > Source:** „GitHub Actions“ wählen.
4. **Settings > Secrets and variables > Actions:** Secret `TRACKING_NUMBER` anlegen.
5. **Actions > Konsul suchen > Run workflow** starten.

Danach sucht die Action alle drei Stunden nach neuen Scans.

## Von Hand eingreifen

**Actions > Konsul suchen > Run workflow**, dann Ort und Länderkürzel eintragen (z. B. `Bratislava`, `SK`)
oder nur den Status `zugestellt` wählen. Alles leer: normaler Abruf.

## Vorschau anderer Zustände

An die Adresse anhängen: `#probe=hongkong`, `#probe=slowakei`, `#probe=deutschland`, `#probe=zugestellt`, `#probe=stillstand`

## Texte ändern

Alle Texte stehen in `site/index.html` oben im Skript, zwischen „Hier kannst du Texte ändern“ und „Ab hier Technik“.
