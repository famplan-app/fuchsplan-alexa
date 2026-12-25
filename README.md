# FuchsPlan – Alexa-Skill

Sachen per Sprache auf die FuchsPlan-Familien-Einkaufsliste setzen – auch für Familien nur mit iPhone.

- „Alexa, sag FuchsPlan, setze Milch und Brot auf die Liste“
- „Alexa, frag FuchsPlan, was auf der Liste steht“
- Einmalig verbinden: in FuchsPlan unter Optionen → Familie → **Alexa verbinden** (oder https://famplan-app.github.io/FuchsPlan/alexa.html) eine 6-stellige Zahl erzeugen und sagen: „Alexa, sag FuchsPlan, verbinde mit …“

## In der Alexa Developer Console importieren (Alexa-hosted, kostenlos)
1. https://developer.amazon.com/alexa/console/ask → **Skill erstellen**
2. Name **FuchsPlan**, Sprache **Deutsch (DE)**, Typ **Andere → Benutzerdefiniert**, Hosting **Alexa-hosted (Node.js)**, Region **EU (Irland)**
3. Vorlage: **Skill importieren** → Git-URL dieses Repos einfügen → Importieren
4. Nach dem Import: **Build Model**, dann im Reiter **Test** auf „Entwicklung“ stellen und ausprobieren.

## Aufbau
- `skill-package/` – Sprachmodell (de-DE) und Skill-Beschreibung
- `lambda/` – Code (Node.js): `index.js` (Dialog), `fuchsplan.js` (Firestore-Zugriff), `test.js` (Ablauf-Test: `npm install && npm test`)

Gespeichert wird je Alexa-Nutzer nur der Familien-Code und ein anonymes Anmelde-Token (S3 von Alexa-hosted). Der Firebase-Web-Schlüssel ist öffentlich wie bei jeder Web-App; geschützt wird über die Firestore-Regeln.
