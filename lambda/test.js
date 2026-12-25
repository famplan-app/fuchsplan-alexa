// Ablauf-Test mit nachgebautem Firestore (kein echter Zugriff).
const assert = require('assert');
const fp = require('./fuchsplan');
const db = { 'alexaPin/471123': { fields: { code: { stringValue: 'ABCD2345' }, exp: { integerValue: String(Date.now() + 600000) } } },
  'alexaPin/111111': { fields: { code: { stringValue: 'ABCD2345' }, exp: { integerValue: '1' } } },
  'einkauf/ABCD2345': { fields: { d: { mapValue: { fields: { 'item:a1': { stringValue: '{"n":"2x Käse","c":false,"v":1}' }, 'item:a2': { stringValue: '{"n":"Butter","c":true,"v":2}' }, 'item:a3': { stringValue: 'null' } } } } } } };
let signups = 0, refreshes = 0;
fp.setRequest(async (method, url, body, headers) => {
  if (url.includes('accounts:signUp')) { signups++; return { status: 200, json: { idToken: 'ID', refreshToken: 'R1' } }; }
  if (url.includes('securetoken')) { refreshes++; assert(body.includes('R1')); return { status: 200, json: { id_token: 'ID', refresh_token: 'R1' } }; }
  assert.strictEqual(headers.Authorization, 'Bearer ID');
  const path = decodeURIComponent(url.split('/documents/')[1].split('?')[0]);
  if (method === 'GET') return db[path] ? { status: 200, json: db[path] } : { status: 404, json: { error: { status: 'NOT_FOUND' } } };
  if (method === 'PATCH') {
    if (!db[path]) return { status: 404, json: { error: { status: 'NOT_FOUND' } } };
    assert(url.includes('currentDocument.exists=true'));
    const masks = url.split('?')[1].split('&').filter(s => s.startsWith('updateMask')).map(s => decodeURIComponent(s.split('=')[1]));
    Object.entries(body.fields.d.mapValue.fields).forEach(([k, v]) => { assert(masks.includes('d.`' + k + '`')); assert(masks.includes('ts.`' + k + '`')); db[path].fields.d.mapValue.fields[k] = v; });
    return { status: 200, json: {} };
  }
});
const { handler } = require('./index');
const env = (request) => ({ version: '1.0', session: { new: true, sessionId: 's', application: { applicationId: 'a' }, user: { userId: 'u1' } },
  context: { System: { application: { applicationId: 'a' }, user: { userId: 'u1' }, device: { deviceId: 'd' } } }, request: { requestId: 'r', locale: 'de-DE', timestamp: new Date().toISOString(), ...request } });
const intent = (name, slots = {}) => env({ type: 'IntentRequest', intent: { name, confirmationStatus: 'NONE', slots: Object.fromEntries(Object.entries(slots).map(([k, v]) => [k, { name: k, value: v }])) } });
const say = (ev) => new Promise((res, rej) => handler(ev, {}, (e, r) => e ? rej(e) : res(r.response.outputSpeech.ssml.replace(/<\/?speak>/g, ''))));
(async () => {
  assert.deepStrictEqual(fp.split('milch und Brot, 2 Eier.'), ['Milch', 'Brot', '2 Eier']);
  let s;
  s = await say(env({ type: 'LaunchRequest' })); console.log('Start:', s); assert(/verbinden/.test(s));
  s = await say(intent('AddIntent', { item: 'milch' })); console.log('Add ohne Verbindung:', s); assert(/nicht mit eurer Liste verbunden/.test(s));
  s = await say(intent('LinkIntent', { pin: '111111' })); console.log('Abgelaufen:', s); assert(/abgelaufen/.test(s));
  s = await say(intent('LinkIntent', { pin: '471123' })); console.log('Verbinden:', s); assert(/verbunden/.test(s));
  s = await say(intent('AddIntent', { item: 'milch und brot' })); console.log('Add:', s); assert(/Milch und Brot stehen/.test(s));
  s = await say(intent('ListIntent')); console.log('Liste:', s); assert(/3 Sachen: 2 Käse, Milch und Brot/.test(s));
  s = await say(env({ type: 'LaunchRequest' })); console.log('Start verbunden:', s); assert(/Was soll auf die Liste\? Sag/.test(s));
  delete db['einkauf/ABCD2345'];
  s = await say(intent('AddIntent', { item: 'eier' })); console.log('Familie weg:', s); assert(/gibt es nicht mehr/.test(s));
  console.log(`Anmeldungen: ${signups} neu, ${refreshes} erneuert`); assert.strictEqual(signups, 1);
  console.log('ALLE TESTS OK');
})().catch(e => { console.error(e); process.exit(1); });
