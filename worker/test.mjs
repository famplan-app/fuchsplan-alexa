// Tests: Dialog-Ablauf mit nachgebautem Firestore + Amazon-Signaturprüfung mit Test-Zertifikaten.
import assert from 'node:assert';
import { createSign } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { handle, split } from './src/core.js';
import { verify, certUrlOk } from './src/verify.js';

const db = { 'alexaPin/471123': { fields: { code: { stringValue: 'ABCD2345' }, exp: { integerValue: String(Date.now() + 600000) } } },
  'alexaPin/111111': { fields: { code: { stringValue: 'ABCD2345' }, exp: { integerValue: '1' } } },
  'einkauf/ABCD2345': { fields: { d: { mapValue: { fields: { 'item:a1': { stringValue: '{"n":"2x Käse","c":false,"v":1}' }, 'item:a2': { stringValue: '{"n":"Butter","c":true,"v":2}' } } } } } } };
let signups = 0;
const res = (status, json) => ({ status, json: async () => json });
const fakeFetch = async (url, o = {}) => {
  if (url.includes('accounts:signUp')) { signups++; return res(200, { idToken: 'ID', refreshToken: 'R1', expiresIn: '3600' }); }
  if (url.includes('securetoken')) return res(200, { id_token: 'ID', refresh_token: 'R1', expires_in: '3600' });
  assert.strictEqual(o.headers.Authorization, 'Bearer ID');
  const path = decodeURIComponent(url.split('/documents/')[1].split('?')[0]);
  if (o.method === 'GET') return db[path] ? res(200, db[path]) : res(404, {});
  if (!db[path]) return res(404, {});
  const body = JSON.parse(o.body), masks = url.split('?')[1].split('&').filter(s => s.startsWith('updateMask')).map(s => decodeURIComponent(s.split('=')[1]));
  Object.entries(body.fields.d.mapValue.fields).forEach(([k, v]) => { assert(masks.includes('d.`' + k + '`') && masks.includes('ts.`' + k + '`')); db[path].fields.d.mapValue.fields[k] = v; });
  return res(200, {});
};
const kv = new Map(); const store = { get: async k => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); }, delete: async k => { kv.delete(k); } };
const env = (request) => ({ version: '1.0', session: { user: { userId: 'u1' }, application: { applicationId: 'skill1' } },
  context: { System: { user: { userId: 'u1' }, application: { applicationId: 'skill1' } } }, request: { timestamp: new Date().toISOString(), ...request } });
const intent = (name, slots = {}) => env({ type: 'IntentRequest', intent: { name, slots: Object.fromEntries(Object.entries(slots).map(([k, v]) => [k, { name: k, value: v }])) } });
const say = async (e) => (await handle(e, fakeFetch, store)).response.outputSpeech.text;

assert.deepStrictEqual(split('milch und Brot, 2 Eier.'), ['Milch', 'Brot', '2 Eier']);
let s;
s = await say(env({ type: 'LaunchRequest' })); console.log('Start:', s); assert(/verbinden/.test(s));
s = await say(intent('AddIntent', { item: 'milch' })); assert(/nicht mit eurer Liste verbunden/.test(s));
s = await say(intent('LinkIntent', { pin: '111111' })); assert(/abgelaufen/.test(s));
s = await say(intent('LinkIntent', { pin: '471123' })); console.log('Verbinden:', s); assert(/verbunden/.test(s));
s = await say(intent('AddIntent', { item: 'milch und brot' })); console.log('Add:', s); assert(/Milch und Brot stehen/.test(s));
s = await say(intent('ListIntent')); console.log('Liste:', s); assert(/3 Sachen: 2 Käse, Milch und Brot/.test(s));
const r = await handle(env({ type: 'LaunchRequest' }), fakeFetch, store); assert.strictEqual(r.response.shouldEndSession, false);
delete db['einkauf/ABCD2345'];
s = await say(intent('AddIntent', { item: 'eier' })); assert(/gibt es nicht mehr/.test(s)); assert(!kv.has('u:u1'));
assert.strictEqual(signups, 1); console.log('Dialog OK (1 Anmeldung, Token wiederverwendet)');

// --- Signaturprüfung ---
assert(certUrlOk('https://s3.amazonaws.com/echo.api/echo-api-cert.pem'));
assert(certUrlOk('https://s3.amazonaws.com:443/echo.api/../echo.api/echo-api-cert.pem'));
assert(!certUrlOk('http://s3.amazonaws.com/echo.api/echo-api-cert.pem'));
assert(!certUrlOk('https://notamazon.com/echo.api/echo-api-cert.pem'));
assert(!certUrlOk('https://s3.amazonaws.com/EcHo.aPi/echo-api-cert.pem'));
assert(!certUrlOk('https://s3.amazonaws.com/invalid.path/echo-api-cert.pem'));
assert(!certUrlOk('https://s3.amazonaws.com:563/echo.api/echo-api-cert.pem'));
assert(!certUrlOk('https://s3.amazonaws.com/echo.api/../invalid.path/cert.pem'));
const D = '/tmp/claude-0/s/458307549958/scratchpad/alexacert/';
if (existsSync(D + 'c.pem')) {
  const sign = (raw, k) => createSign('RSA-SHA256').update(raw).sign(readFileSync(D + k), 'base64');
  const certFetch = (f) => async () => ({ text: async () => readFileSync(D + f, 'utf8') });
  const body = env({ type: 'LaunchRequest' }); const raw = JSON.stringify(body);
  const req = (u, sg) => ({ headers: new Map([['SignatureCertChainUrl', u], ['Signature-256', sg]]) });
  const U = 'https://s3.amazonaws.com/echo.api/test-a.pem', U2 = 'https://s3.amazonaws.com/echo.api/test-b.pem';
  assert.deepStrictEqual(await verify(req(U, sign(raw, 'k.pem')), raw, body, 'skill1', certFetch('c.pem')), { ok: true });
  assert.strictEqual((await verify(req(U, sign(raw, 'k.pem')), raw.replace('LaunchRequest', 'IntentRequest'), body, 'skill1', certFetch('c.pem'))).why, 'Signatur');
  assert.strictEqual((await verify(req(U, sign(raw, 'k.pem')), raw, body, 'anderer', certFetch('c.pem'))).why, 'Skill-ID');
  assert.strictEqual((await verify(req(U2, sign(raw, 'k2.pem')), raw, body, 'skill1', certFetch('c2.pem'))).why, 'falsches Zertifikat');
  assert.strictEqual((await verify(req(U, sign(raw, 'k.pem')), raw, body, 'skill1', certFetch('c.pem'), Date.now() + 600000)).why, 'Zeitstempel');
  assert.strictEqual((await verify(req('https://evil.com/echo.api/x.pem', 'x'), raw, body, 'skill1')).why, 'Zertifikats-URL');
  console.log('Signaturprüfung OK');
}
console.log('ALLE TESTS OK');
