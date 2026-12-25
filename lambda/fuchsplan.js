// Zugriff auf die FuchsPlan-Familienliste in Firestore (gleiche Daten wie App und Web-App).
// Der Web-Schlüssel ist öffentlich wie bei jeder Web-App; geschützt wird über die Firestore-Regeln.
const https = require('https');

const API_KEY = 'AIzaSyB5IHsmtGN_TOBgPbpC3Y3nbls65zGpUk4';
const PROJECT = 'einkaufsliste-27946';
const DOCS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const ALPHA = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** kleiner HTTPS-Helfer (ohne Zusatzpakete) – in Tests austauschbar */
let request = (method, url, body, headers = {}) => new Promise((resolve, reject) => {
  const data = body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body));
  const req = https.request(url, { method, headers: { 'Content-Type': typeof body === 'string' ? 'application/x-www-form-urlencoded' : 'application/json', ...headers } }, (res) => {
    let s = ''; res.on('data', c => s += c);
    res.on('end', () => { let j = null; try { j = JSON.parse(s); } catch (e) { /* leer */ } resolve({ status: res.statusCode, json: j }); });
  });
  req.on('error', reject); req.setTimeout(6000, () => req.destroy(new Error('Zeitüberschreitung')));
  if (data) req.write(data); req.end();
});
function setRequest(fn) { request = fn; }

/** Anmeldung ohne Konto; das Refresh-Token wird gespeichert, damit nicht jedes Mal ein neuer Nutzer entsteht. */
async function token(auth) {
  if (auth && auth.refresh) {
    const r = await request('POST', `https://securetoken.googleapis.com/v1/token?key=${API_KEY}`,
      'grant_type=refresh_token&refresh_token=' + encodeURIComponent(auth.refresh));
    if (r.status === 200 && r.json) return { id: r.json.id_token, refresh: r.json.refresh_token };
  }
  const r = await request('POST', `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}`, { returnSecureToken: true });
  if (r.status !== 200 || !r.json) throw new Error('Anmeldung fehlgeschlagen');
  return { id: r.json.idToken, refresh: r.json.refreshToken };
}

/** „Milch und Brot, 2 Eier“ → ["Milch", "Brot", "2 Eier"] (wie in App und Web-App) */
function split(text) {
  return String(text || '').replace(/[.!?]+$/, '').trim()
    .split(/\s*(?:,|;|\bund\b|\bsowie\b)\s*/i).map(s => s.trim()).filter(Boolean)
    .map(p => p.charAt(0).toUpperCase() + p.slice(1));
}

/** gesprochene Aufzählung: "Milch, Brot und Eier" */
function joinDe(list) { return list.length <= 1 ? (list[0] || '') : list.slice(0, -1).join(', ') + ' und ' + list[list.length - 1]; }

const validCode = (c) => typeof c === 'string' && c.length === 8 && [...c].every(x => ALPHA.includes(x));

/** Verbindungs-Zahl einlösen: alexaPin/{pin} → Familien-Code (gilt 15 Minuten) */
async function link(idToken, pin) {
  const r = await request('GET', `${DOCS}/alexaPin/${pin}`, null, { Authorization: 'Bearer ' + idToken });
  if (r.status !== 200 || !r.json || !r.json.fields) return null;
  const f = r.json.fields;
  const code = f.code && f.code.stringValue;
  const exp = Number((f.exp && (f.exp.integerValue || f.exp.doubleValue)) || 0);
  if (!validCode(code) || exp < Date.now()) return null;
  return code;
}

/** Einträge anhängen – genau wie setDoc(..., {merge:true}) in der Web-App */
async function add(idToken, code, parts, now = Date.now()) {
  const d = {}, ts = {}, mask = [];
  parts.forEach((p, i) => {
    const id = 'o' + (now + i).toString(36) + Math.floor(100 + Math.random() * 900);
    const k = 'item:' + id;
    d[k] = { stringValue: JSON.stringify({ n: p, c: false, v: 1 }) };
    ts[k] = { integerValue: String(now) };
    mask.push('d.`' + k + '`', 'ts.`' + k + '`');
  });
  const qs = mask.map(m => 'updateMask.fieldPaths=' + encodeURIComponent(m)).join('&') + '&currentDocument.exists=true';
  const r = await request('PATCH', `${DOCS}/einkauf/${code}?${qs}`,
    { fields: { d: { mapValue: { fields: d } }, ts: { mapValue: { fields: ts } } } }, { Authorization: 'Bearer ' + idToken });
  if (r.status === 404 || (r.json && r.json.error && /NOT_FOUND/.test(r.json.error.status || ''))) throw Object.assign(new Error('Familie nicht gefunden'), { notFound: true });
  if (r.status !== 200) throw new Error('Speichern fehlgeschlagen (' + r.status + ')');
  return parts;
}

/** offene Einträge der Familienliste */
async function openItems(idToken, code) {
  const r = await request('GET', `${DOCS}/einkauf/${code}`, null, { Authorization: 'Bearer ' + idToken });
  if (r.status === 404) throw Object.assign(new Error('Familie nicht gefunden'), { notFound: true });
  if (r.status !== 200 || !r.json) throw new Error('Lesen fehlgeschlagen (' + r.status + ')');
  const d = (((r.json.fields || {}).d || {}).mapValue || {}).fields || {};
  return Object.keys(d).filter(k => k.startsWith('item:')).sort().map(k => {
    const v = d[k].stringValue; if (!v || v === 'null') return null;
    try { const o = JSON.parse(v); return o.c ? null : String(o.n || '').replace(/^(\d+)x\s+/, '$1 '); } catch (e) { return null; }
  }).filter(Boolean);
}

module.exports = { token, split, joinDe, link, add, openItems, validCode, setRequest };
