// FuchsPlan-Alexa-Skill: Sachen per Sprache auf die FuchsPlan-Familienliste setzen und vorlesen lassen.
const Alexa = require('ask-sdk-core');
const fp = require('./fuchsplan');

const LINK_HELP = 'Tippe in FuchsPlan unter Optionen, Familie, auf Alexa verbinden. Dann sag mir die sechsstellige Zahl, zum Beispiel: verbinde mit vier sieben eins eins zwei drei.';
const ADD_HELP = 'Sag zum Beispiel: setze Milch und Brot auf die Liste. Oder: was steht auf der Liste?';

async function attrs(h) { return (await h.attributesManager.getPersistentAttributes()) || {}; }
async function save(h, a) { h.attributesManager.setPersistentAttributes(a); await h.attributesManager.savePersistentAttributes(); }
/** gültiges Token holen und neues Refresh-Token merken */
async function auth(h, a) {
  const t = await fp.token(a.auth);
  if (!a.auth || a.auth.refresh !== t.refresh) { a.auth = { refresh: t.refresh }; await save(h, a); }
  return t.id;
}
const isIntent = (h, name) => Alexa.getRequestType(h.requestEnvelope) === 'IntentRequest' && Alexa.getIntentName(h.requestEnvelope) === name;

const Launch = {
  canHandle: (h) => Alexa.getRequestType(h.requestEnvelope) === 'LaunchRequest',
  async handle(h) {
    const a = await attrs(h);
    if (!a.code) return h.responseBuilder.speak('Hallo, hier ist FuchsPlan! Zuerst verbinden wir mich mit eurer Familienliste. ' + LINK_HELP).reprompt(LINK_HELP).getResponse();
    return h.responseBuilder.speak('FuchsPlan hier. Was soll auf die Liste? Sag zum Beispiel: setze Milch und Brot auf die Liste.').reprompt(ADD_HELP).getResponse();
  },
};

const Link = {
  canHandle: (h) => isIntent(h, 'LinkIntent'),
  async handle(h) {
    const pin = String(Alexa.getSlotValue(h.requestEnvelope, 'pin') || '').replace(/\D/g, '');
    if (pin.length !== 6) return h.responseBuilder.speak('Die Zahl hat sechs Ziffern. ' + LINK_HELP).reprompt(LINK_HELP).getResponse();
    const a = await attrs(h);
    const code = await fp.link(await auth(h, a), pin);
    if (!code) return h.responseBuilder.speak('Diese Zahl kenne ich nicht oder sie ist abgelaufen. Erzeuge in FuchsPlan bitte eine neue und sag sie mir.').reprompt(LINK_HELP).getResponse();
    a.code = code; await save(h, a);
    return h.responseBuilder.speak('Super, ich bin jetzt mit eurer FuchsPlan-Liste verbunden! Ab jetzt sagst du einfach: Alexa, sag FuchsPlan, setze Milch auf die Liste.').getResponse();
  },
};

const Add = {
  canHandle: (h) => isIntent(h, 'AddIntent'),
  async handle(h) {
    const a = await attrs(h);
    if (!a.code) return h.responseBuilder.speak('Ich bin noch nicht mit eurer Liste verbunden. ' + LINK_HELP).reprompt(LINK_HELP).getResponse();
    const parts = fp.split(Alexa.getSlotValue(h.requestEnvelope, 'item'));
    if (!parts.length) return h.responseBuilder.speak('Was soll auf die Liste?').reprompt(ADD_HELP).getResponse();
    try {
      await fp.add(await auth(h, a), a.code, parts);
      const n = parts.length;
      return h.responseBuilder.speak(`Okay, ${fp.joinDe(parts)} ${n === 1 ? 'steht' : 'stehen'} jetzt auf der Liste.`).getResponse();
    } catch (e) {
      if (e.notFound) { delete a.code; await save(h, a); return h.responseBuilder.speak('Eure Familienliste gibt es nicht mehr. ' + LINK_HELP).getResponse(); }
      console.log('Add-Fehler', e);
      return h.responseBuilder.speak('Das hat gerade nicht geklappt. Versuch es bitte gleich nochmal.').getResponse();
    }
  },
};

const List = {
  canHandle: (h) => isIntent(h, 'ListIntent'),
  async handle(h) {
    const a = await attrs(h);
    if (!a.code) return h.responseBuilder.speak('Ich bin noch nicht mit eurer Liste verbunden. ' + LINK_HELP).reprompt(LINK_HELP).getResponse();
    try {
      const items = await fp.openItems(await auth(h, a), a.code);
      if (!items.length) return h.responseBuilder.speak('Eure Liste ist leer. Alles erledigt!').getResponse();
      const first = items.slice(0, 12);
      const more = items.length > first.length ? ` und noch ${items.length - first.length} weitere` : '';
      return h.responseBuilder.speak(`Auf der Liste ${items.length === 1 ? 'steht' : 'stehen'} ${items.length} ${items.length === 1 ? 'Sache' : 'Sachen'}: ${fp.joinDe(first)}${more}.`).getResponse();
    } catch (e) {
      if (e.notFound) { delete a.code; await save(h, a); return h.responseBuilder.speak('Eure Familienliste gibt es nicht mehr. ' + LINK_HELP).getResponse(); }
      console.log('List-Fehler', e);
      return h.responseBuilder.speak('Ich komme gerade nicht an die Liste. Versuch es bitte gleich nochmal.').getResponse();
    }
  },
};

const Help = {
  canHandle: (h) => isIntent(h, 'AMAZON.HelpIntent'),
  async handle(h) {
    const a = await attrs(h);
    const t = a.code ? ADD_HELP : LINK_HELP;
    return h.responseBuilder.speak('Mit FuchsPlan setzt du Sachen auf eure Familien-Einkaufsliste. ' + t).reprompt(t).getResponse();
  },
};
const Fallback = {
  canHandle: (h) => isIntent(h, 'AMAZON.FallbackIntent'),
  handle: (h) => h.responseBuilder.speak('Das habe ich nicht verstanden. ' + ADD_HELP).reprompt(ADD_HELP).getResponse(),
};
const Stop = {
  canHandle: (h) => isIntent(h, 'AMAZON.CancelIntent') || isIntent(h, 'AMAZON.StopIntent') || isIntent(h, 'AMAZON.NavigateHomeIntent'),
  handle: (h) => h.responseBuilder.speak('Bis bald!').getResponse(),
};
const SessionEnded = { canHandle: (h) => Alexa.getRequestType(h.requestEnvelope) === 'SessionEndedRequest', handle: (h) => h.responseBuilder.getResponse() };
const Errors = {
  canHandle: () => true,
  handle(h, e) { console.log('Fehler', e); return h.responseBuilder.speak('Da ist etwas schiefgelaufen. Versuch es bitte nochmal.').getResponse(); },
};

/** Speicher: Alexa-hosted stellt S3 bereit; lokal (Tests) ein Speicher im Arbeitsspeicher */
function persistence() {
  if (process.env.S3_PERSISTENCE_BUCKET) {
    const { S3PersistenceAdapter } = require('ask-sdk-s3-persistence-adapter');
    return new S3PersistenceAdapter({ bucketName: process.env.S3_PERSISTENCE_BUCKET });
  }
  const mem = {};
  return { getAttributes: async (env) => mem[Alexa.getUserId(env)] || {}, saveAttributes: async (env, a) => { mem[Alexa.getUserId(env)] = JSON.parse(JSON.stringify(a)); }, deleteAttributes: async (env) => { delete mem[Alexa.getUserId(env)]; } };
}

exports.handler = Alexa.SkillBuilders.custom()
  .addRequestHandlers(Launch, Link, Add, List, Help, Fallback, Stop, SessionEnded)
  .addErrorHandlers(Errors)
  .withPersistenceAdapter(persistence())
  .lambda();
