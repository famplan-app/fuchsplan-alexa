// Prüfung nach Amazons Vorgaben für Skills mit eigenem HTTPS-Endpunkt:
// Zertifikats-URL (nur s3.amazonaws.com/echo.api/), Zertifikat gültig und für echo-api.amazon.com,
// Signatur (Signature-256, SHA-256 RSA) über den unveränderten Text, Zeitstempel ±150 s, Skill-ID.
const certs = new Map();   // URL → { key, notAfter }

export function certUrlOk(u) {
  try {
    const url = new URL(u);
    const path = new URL(url.pathname.replace(/\/+/g, '/'), 'https://x').pathname;   // ../ auflösen
    return url.protocol === 'https:' && url.hostname.toLowerCase() === 's3.amazonaws.com' &&
      path.startsWith('/echo.api/') && (url.port === '' || url.port === '443');
  } catch (e) { return false; }
}

// --- winziger DER-Leser (reicht für X.509) ---
function tlv(b, i) {
  const tag = b[i]; let len = b[i + 1], off = i + 2;
  if (len & 0x80) { const n = len & 0x7f; len = 0; for (let k = 0; k < n; k++) len = len * 256 + b[off + k]; off += n; }
  return { tag, start: i, off, len, end: off + len };
}
function kids(b, t) { const out = []; let i = t.off; while (i < t.end) { const c = tlv(b, i); out.push(c); i = c.end; } return out; }
function time(b, t) {
  const s = String.fromCharCode(...b.slice(t.off, t.end));
  const y = t.tag === 0x17 ? (Number(s.slice(0, 2)) < 50 ? 2000 : 1900) + Number(s.slice(0, 2)) : Number(s.slice(0, 4));
  const r = t.tag === 0x17 ? s.slice(2) : s.slice(4);
  return Date.UTC(y, Number(r.slice(0, 2)) - 1, Number(r.slice(2, 4)), Number(r.slice(4, 6)), Number(r.slice(6, 8)), Number(r.slice(8, 10)));
}
export function parseCert(der) {
  const cert = tlv(der, 0), tbs = kids(der, cert)[0], f = kids(der, tbs);
  const o = f[0].tag === 0xa0 ? 1 : 0;   // Version ist optional
  const validity = kids(der, f[o + 3]);
  const spki = f[o + 5];
  const ext = f.find(x => x.tag === 0xa3);
  const names = [];
  if (ext) {
    const list = kids(der, kids(der, ext)[0]);
    for (const e of list) {
      const p = kids(der, e), oid = der.slice(p[0].off, p[0].end);
      if (oid.length === 3 && oid[0] === 0x55 && oid[1] === 0x1d && oid[2] === 0x11) {   // subjectAltName
        const os = p[p.length - 1], seq = tlv(der, os.off);
        for (const n of kids(der, seq)) if (n.tag === 0x82) names.push(String.fromCharCode(...der.slice(n.off, n.end)));
      }
    }
  }
  return { notBefore: time(der, validity[0]), notAfter: time(der, validity[1]), spki: der.slice(spki.start, spki.end), names };
}
const b64 = (s) => Uint8Array.from(atob(s.replace(/\s+/g, '')), c => c.charCodeAt(0));

async function keyFor(url, fetchFn) {
  const c = certs.get(url);
  if (c && c.notAfter > Date.now()) return c;
  const pem = await (await fetchFn(url)).text();
  const first = pem.match(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/);
  if (!first) throw new Error('kein Zertifikat');
  const info = parseCert(b64(first[1]));
  const now = Date.now();
  if (now < info.notBefore || now > info.notAfter) throw new Error('Zertifikat abgelaufen');
  if (!info.names.includes('echo-api.amazon.com')) throw new Error('falsches Zertifikat');
  const key = await crypto.subtle.importKey('spki', info.spki, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const v = { key, notAfter: info.notAfter }; certs.set(url, v); return v;
}

export async function verify(request, raw, body, skillId, fetchFn = fetch, now = Date.now()) {
  const url = request.headers.get('SignatureCertChainUrl') || request.headers.get('signaturecertchainurl');
  const sig = request.headers.get('Signature-256') || request.headers.get('signature-256');
  if (!url || !sig) return { ok: false, why: 'Signatur fehlt' };
  if (!certUrlOk(url)) return { ok: false, why: 'Zertifikats-URL' };
  const ts = Date.parse((body.request || {}).timestamp || '');
  if (!(Math.abs(now - ts) <= 150000)) return { ok: false, why: 'Zeitstempel' };
  const app = ((body.context || {}).System || {}).application?.applicationId || (body.session || {}).application?.applicationId;
  if (skillId && app !== skillId) return { ok: false, why: 'Skill-ID' };
  try {
    const { key } = await keyFor(url, fetchFn);
    const good = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64(sig), new TextEncoder().encode(raw));
    return good ? { ok: true } : { ok: false, why: 'Signatur' };
  } catch (e) { return { ok: false, why: e.message }; }
}
