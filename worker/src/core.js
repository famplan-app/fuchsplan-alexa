// FuchsPlan-Alexa-Skill als Cloudflare Worker: Dialog + Zugriff auf die FuchsPlan-Familienliste (Firestore).
// Der Firebase-Web-Schlüssel ist öffentlich wie bei jeder Web-App; geschützt wird über die Firestore-Regeln.
export const API_KEY = 'AIzaSyB5IHsmtGN_TOBgPbpC3Y3nbls65zGpUk4';
const PROJECT = 'einkaufsliste-27946';
const DOCS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const ALPHA = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

const LINK_HELP = 'Tippe in FuchsPlan unter Optionen, Familie, auf Alexa verbinden. Dann sag mir die sechsstellige Zahl, zum Beispiel: verbinde mit vier sieben eins eins zwei drei.';
const ADD_HELP = 'Sag zum Beispiel: setze Milch und Brot auf die Liste. Oder: was steht auf der Liste?';

/** „Milch und Brot, 2 Eier“ → ["Milch", "Brot", "2 Eier"] (wie in App und Web-App) */
export function split(text) {
  return String(text || '').replace(/[.!?]+$/, '').trim()
    .split(/\s*(?:,|;|\bund\b|\bsowie\b)\s*/i).map(s => s.trim()).filter(Boolean)
    .map(p => p.charAt(0).toUpperCase() + p.slice(1));
}
export const joinDe = (l) => l.length <= 1 ? (l[0] || '') : l.slice(0, -1).join(', ') + ' und ' + l[l.length - 1];
const validCode = (c) => typeof c === 'string' && c.length === 8 && [...c].every(x => ALPHA.includes(x));

async function j(fetch, method, url, body, headers = {}) {
  const form = typeof body === 'string';
  const r = await fetch(url, { method, headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json', ...headers },
    body: body == null ? undefined : (form ? body : JSON.stringify(body)) });
  let json = null; try { json = await r.json(); } catch (e) { /* leer */ }
  return { status: r.status, json };
}

/** Ein anonymes Konto für den ganzen Skill; das Refresh-Token liegt im Speicher (KV), das ID-Token kurz im Arbeitsspeicher. */
let cached = null;
async function idToken(fetch, store) {
  if (cached && cached.exp > Date.now()) return cached.id;
  const refresh = await store.get('auth');
  let id = null, next = null, life = 3000;
  if (refresh) {
    const r = await j(fetch, 'POST', `https://securetoken.googleapis.com/v1/token?key=${API_KEY}`, 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(refresh));
    if (r.status === 200 && r.json) { id = r.json.id_token; next = r.json.refresh_token; life = Number(r.json.expires_in || 3600) * 1000 - 120000; }
  }
  if (!id) {
    const r = await j(fetch, 'POST', `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}`, { returnSecureToken: true });
    if (r.status !== 200 || !r.json) throw new Error('Anmeldung fehlgeschlagen');
    id = r.json.idToken; next = r.json.refreshToken; life = Number(r.json.expiresIn || 3600) * 1000 - 120000;
  }
  if (next && next !== refresh) await store.put('auth', next);
  cached = { id, exp: Date.now() + life };
  return id;
}
export function resetToken() { cached = null; }

async function link(fetch, tok, pin) {
  const r = await j(fetch, 'GET', `${DOCS}/alexaPin/${pin}`, null, { Authorization: 'Bearer ' + tok });
  if (r.status !== 200 || !r.json || !r.json.fields) return null;
  const f = r.json.fields, code = f.code && f.code.stringValue;
  const exp = Number((f.exp && (f.exp.integerValue || f.exp.doubleValue)) || 0);
  return validCode(code) && exp >= Date.now() ? code : null;
}

async function add(fetch, tok, code, parts, now = Date.now()) {
  const d = {}, ts = {}, mask = [];
  parts.forEach((p, i) => {
    const k = 'item:o' + (now + i).toString(36) + Math.floor(100 + Math.random() * 900);
    d[k] = { stringValue: JSON.stringify({ n: p, c: false, v: 1 }) }; ts[k] = { integerValue: String(now) };
    mask.push('d.`' + k + '`', 'ts.`' + k + '`');
  });
  const qs = mask.map(m => 'updateMask.fieldPaths=' + encodeURIComponent(m)).join('&') + '&currentDocument.exists=true';
  const r = await j(fetch, 'PATCH', `${DOCS}/einkauf/${code}?${qs}`,
    { fields: { d: { mapValue: { fields: d } }, ts: { mapValue: { fields: ts } } } }, { Authorization: 'Bearer ' + tok });
  if (r.status === 404) throw Object.assign(new Error('Familie nicht gefunden'), { notFound: true });
  if (r.status !== 200) throw new Error('Speichern fehlgeschlagen (' + r.status + ')');
}

async function openItems(fetch, tok, code) {
  const r = await j(fetch, 'GET', `${DOCS}/einkauf/${code}`, null, { Authorization: 'Bearer ' + tok });
  if (r.status === 404) throw Object.assign(new Error('Familie nicht gefunden'), { notFound: true });
  if (r.status !== 200 || !r.json) throw new Error('Lesen fehlgeschlagen (' + r.status + ')');
  const d = (((r.json.fields || {}).d || {}).mapValue || {}).fields || {};
  return Object.keys(d).filter(k => k.startsWith('item:')).sort().map(k => {
    const v = d[k].stringValue; if (!v || v === 'null') return null;
    try { const o = JSON.parse(v); return o.c ? null : String(o.n || '').replace(/^(\d+)x\s+/, '$1 '); } catch (e) { return null; }
  }).filter(Boolean);
}

const reply = (text, reprompt) => ({ version: '1.0', response: {
  outputSpeech: { type: 'PlainText', text },
  ...(reprompt ? { reprompt: { outputSpeech: { type: 'PlainText', text: reprompt } } } : {}),
  shouldEndSession: !reprompt } });

/** Eine Alexa-Anfrage beantworten. store: get/put/delete (Cloudflare KV oder Map im Test) */
export async function handle(env, fetch, store) {
  const req = env.request || {}, userId = (((env.context || {}).System || {}).user || {}).userId || (env.session || {}).user?.userId || 'unbekannt';
  const key = 'u:' + userId;
  const code = await store.get(key);
  const intent = req.type === 'IntentRequest' ? req.intent.name : null;
  const slot = (n) => ((req.intent && req.intent.slots && req.intent.slots[n]) || {}).value;
  const gone = async () => { await store.delete(key); return reply('Eure Familienliste gibt es nicht mehr. ' + LINK_HELP); };
  try {
    if (req.type === 'LaunchRequest')
      return code ? reply('FuchsPlan hier. Was soll auf die Liste? Sag zum Beispiel: setze Milch und Brot auf die Liste.', ADD_HELP)
                  : reply('Hallo, hier ist FuchsPlan! Zuerst verbinden wir mich mit eurer Familienliste. ' + LINK_HELP, LINK_HELP);
    if (req.type === 'SessionEndedRequest') return { version: '1.0', response: {} };
    if (intent === 'LinkIntent') {
      const pin = String(slot('pin') || '').replace(/\D/g, '');
      if (pin.length !== 6) return reply('Die Zahl hat sechs Ziffern. ' + LINK_HELP, LINK_HELP);
      const c = await link(fetch, await idToken(fetch, store), pin);
      if (!c) return reply('Diese Zahl kenne ich nicht oder sie ist abgelaufen. Erzeuge in FuchsPlan bitte eine neue und sag sie mir.', LINK_HELP);
      await store.put(key, c);
      return reply('Super, ich bin jetzt mit eurer FuchsPlan-Liste verbunden! Ab jetzt sagst du einfach: Alexa, sag FuchsPlan, setze Milch auf die Liste.');
    }
    if (intent === 'AddIntent' || intent === 'ListIntent') {
      if (!code) return reply('Ich bin noch nicht mit eurer Liste verbunden. ' + LINK_HELP, LINK_HELP);
      const tok = await idToken(fetch, store);
      if (intent === 'AddIntent') {
        const parts = split(slot('item'));
        if (!parts.length) return reply('Was soll auf die Liste?', ADD_HELP);
        await add(fetch, tok, code, parts);
        return reply(`Okay, ${joinDe(parts)} ${parts.length === 1 ? 'steht' : 'stehen'} jetzt auf der Liste.`);
      }
      const items = await openItems(fetch, tok, code);
      if (!items.length) return reply('Eure Liste ist leer. Alles erledigt!');
      const first = items.slice(0, 12), more = items.length > 12 ? ` und noch ${items.length - 12} weitere` : '';
      return reply(`Auf der Liste ${items.length === 1 ? 'steht' : 'stehen'} ${items.length} ${items.length === 1 ? 'Sache' : 'Sachen'}: ${joinDe(first)}${more}.`);
    }
    if (intent === 'AMAZON.HelpIntent') { const t = code ? ADD_HELP : LINK_HELP; return reply('Mit FuchsPlan setzt du Sachen auf eure Familien-Einkaufsliste. ' + t, t); }
    if (intent === 'AMAZON.CancelIntent' || intent === 'AMAZON.StopIntent' || intent === 'AMAZON.NavigateHomeIntent') return reply('Bis bald!');
    return reply('Das habe ich nicht verstanden. ' + ADD_HELP, ADD_HELP);
  } catch (e) {
    if (e.notFound) return gone();
    console.log('Fehler', e && e.message);
    return reply('Das hat gerade nicht geklappt. Versuch es bitte gleich nochmal.');
  }
}
