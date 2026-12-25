// Einstieg für Cloudflare Workers: Alexa schickt POST-Anfragen hierher (Skill-Endpunkt „HTTPS“).
import { handle } from './core.js';
import { verify } from './verify.js';

export default {
  async fetch(request, env) {
    if (request.method !== 'POST') return new Response('FuchsPlan-Alexa-Skill läuft 🦊', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    const raw = await request.text();
    let body; try { body = JSON.parse(raw); } catch (e) { return new Response('bad request', { status: 400 }); }
    // nur Anfragen von Alexa für genau diesen Skill (Amazon-Signatur, Zeitstempel, Skill-ID)
    const ok = await verify(request, raw, body, env.SKILL_ID);
    if (!ok.ok) return new Response('forbidden: ' + ok.why, { status: 400 });
    const store = { get: (k) => env.FP.get(k), put: (k, v) => env.FP.put(k, v), delete: (k) => env.FP.delete(k) };
    const res = await handle(body, fetch, store);
    return new Response(JSON.stringify(res), { headers: { 'content-type': 'application/json;charset=UTF-8' } });
  },
};
