# FuchsPlan – Alexa-Skill

Sachen per Sprache auf die FuchsPlan-Familien-Einkaufsliste setzen – auch für Familien nur mit iPhone.

- „Alexa, sag FuchsPlan, setze Milch und Brot auf die Liste“
- „Alexa, frag FuchsPlan, was auf der Liste steht“
- Einmalig verbinden: in FuchsPlan unter Optionen → Familie → **Alexa verbinden** (oder https://famplan-app.github.io/FuchsPlan/alexa.html) eine 6-stellige Zahl erzeugen und sagen: „Alexa, sag FuchsPlan, verbinde mit …“

## Aufbau
Amazon erlaubt seit Dezember 2026 keine neuen „Alexa-hosted“-Skills mehr. Der Skill läuft deshalb als **Cloudflare Worker** (kostenlos, ohne Server).

- `skill-package/interactionModels/custom/de-DE.json` – Sprachmodell (in der Alexa-Konsole unter Build → JSON-Editor einfügen)
- `skill-package/skill.json` – Skill-Beschreibung
- `worker/` – der Skill-Code
  - `src/core.js` – Dialog und Zugriff auf die FuchsPlan-Familienliste (Firestore REST)
  - `src/verify.js` – Prüfung, dass Anfragen wirklich von Alexa kommen (Signatur, Zertifikat, Zeitstempel, Skill-ID)
  - `src/index.js` – Einstieg für Cloudflare
  - `wrangler.toml` – Einstellungen (KV-Speicher `FP`, `SKILL_ID`)
  - `test.mjs` – Tests: `node test.mjs`

## Einrichten
1. Alexa-Konsole: Skill **FuchsPlan**, Deutsch, Benutzerdefiniert, **Eigene Bereitstellung**, Vorlage **Von Grund auf neu**.
2. Build → Interaktionsmodell → **JSON-Editor**: Inhalt von `de-DE.json` einfügen → Speichern → **Build Model**.
3. Worker bei Cloudflare bereitstellen (KV-Namespace anlegen, ID und Skill-ID in `wrangler.toml`), dann `npx wrangler deploy` im Ordner `worker`.
4. Alexa-Konsole → Build → **Endpunkt**: HTTPS, URL des Workers, Zertifikat: „Subdomain einer Domain mit Platzhalter-Zertifikat“.
5. Test → „Entwicklung“.

Gespeichert wird je Alexa-Nutzer nur der Familien-Code (Cloudflare KV) sowie ein anonymes Anmelde-Token. Der Firebase-Web-Schlüssel ist öffentlich wie bei jeder Web-App; geschützt wird über die Firestore-Regeln.
