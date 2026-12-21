// Holt die letzte Position der Sendung und schreibt site/position.json.
// Schlägt der Abruf fehl, bleibt die alte Position stehen und die Seite läuft weiter.
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import staedte from 'all-the-cities';

const DATEI = new URL('../site/position.json', import.meta.url);
const NUMMER = (process.env.TRACKING_NUMBER || '').trim();
const BASIS = process.env.TRACK_BASIS || 'https://www.boxc.com/track/';
const hand = {
  ort: (process.env.HAND_ORT || '').trim(),
  land: (process.env.HAND_LAND || '').trim().toUpperCase(),
  status: (process.env.HAND_STATUS || '').trim().replace('automatisch', ''),
};

// Innerhalb Deutschlands wird nie eine Stadt gespeichert, nur ein Punkt in der Landesmitte.
const DEUTSCHLAND = { lat: 51.2, lon: 10.4 };
const DEUTSCH = { 'Hong Kong': 'Hongkong', 'Liège': 'Lüttich', Prague: 'Prag', Vienna: 'Wien', Warsaw: 'Warschau', Brussels: 'Brüssel', Milan: 'Mailand', Rome: 'Rom', Beijing: 'Peking' };
const warnen = (t) => console.log(`::warning::${t}`);

const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');

function verorten(ort, land) {
  if (land === 'DE') return { ort: '', land, ...DEUTSCHLAND };
  const imLand = staedte.filter((s) => s.country === land).sort((a, b) => b.population - a.population);
  if (!imLand.length) return null;
  const en = Object.entries(DEUTSCH).find(([, d]) => norm(d) === norm(ort))?.[0] || ort;
  const roh = en.replace(/\b(international|airport|city|shi|hub|mail|center|centre|sorting|facility)\b/gi, ' ');
  const treffer = [en, roh].map(norm).filter(Boolean)
    .map((n) => imLand.find((s) => norm(s.name) === n || (s.altName && norm(s.altName) === n))).find(Boolean);
  // Unbekannter Ort: größte Stadt als Kartenpunkt, aber ohne Ortsnamen anzeigen.
  const s = treffer || imLand[0];
  const [lon, lat] = s.loc.coordinates;
  return { ort: treffer ? DEUTSCH[s.name] || s.name : '', land, lat: +lat.toFixed(2), lon: +lon.toFixed(2) };
}

function saeubern(text, land) {
  let t = text.replaceAll(NUMMER || '\u0000', '').replace(/\s+/g, ' ').trim();
  if (land === 'DE') {
    // Keine Namen, Orte oder Nummern aus der Zustellung veröffentlichen.
    t = /out for delivery/i.test(t) ? 'Out for delivery' : /^delivered/i.test(t) ? 'Delivered' : t.split(/[,;:(\u2013]| - | in | at | to /i)[0].replace(/\d+/g, '').trim();
  }
  t = t.slice(0, 80);
  return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
}

function statusAus(t) {
  if (/out for delivery/i.test(t)) return 'in_zustellung';
  if (/^\s*delivered/i.test(t)) return 'zugestellt';
  if (/exception|return|undeliver|fail|lost|cancel/i.test(t)) return 'problem';
  return 'unterwegs';
}

async function abrufen() {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const seite = await browser.newPage({ locale: 'en-US' });
    await seite.goto(BASIS + encodeURIComponent(NUMMER), { waitUntil: 'domcontentloaded', timeout: 60000 });
    const knopf = seite.getByRole('button', { name: 'Track', exact: true });
    await knopf.waitFor({ timeout: 30000 });
    await seite.getByRole('button', { name: 'Decline' }).click({ timeout: 5000 }).catch(() => {});
    const titel = seite.getByRole('heading', { name: NUMMER, exact: true });
    if (!(await titel.isVisible())) await knopf.click();
    await titel.waitFor({ timeout: 30000 });
    await seite.waitForTimeout(1500);
    return await seite.evaluate((nr) => {
      const alle = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => [+h.tagName[1], h.textContent.trim()]);
      return alle.slice(alle.findIndex((h) => h[0] === 1 && h[1] === nr) + 1);
    }, NUMMER);
  } finally {
    await browser.close();
  }
}

export function zerlegen(kopfzeilen) {
  const istTag = (t) => /^\d{4}-\d\d-\d\d$/.test(t), istZeit = (t) => /^\d\d:\d\d(:\d\d)?$/.test(t), istLand = (t) => /^[A-Z]{2}$/.test(t);
  const platz = (teile) => ({ land: [...teile].reverse().find(istLand) || '', ort: teile.length > 1 && !istLand(teile[0]) ? teile[0] : '' });
  const ersterTag = kopfzeilen.findIndex(([, t]) => istTag(t));
  if (ersterTag < 0) throw new Error('Keine Ereignisse auf der Tracking-Seite gefunden');
  const kopf = kopfzeilen.slice(0, ersterTag);
  const stand = kopf.find(([, t]) => /^\d{4}-\d\d-\d\d \d\d:\d\d/.test(t))?.[1];
  const oben = { status: kopf.find(([e]) => e === 2)?.[1] || '', zeit: stand ? stand.slice(0, 16).replace(' ', 'T') : '', ...platz(kopf.filter(([e]) => e === 4).map(([, t]) => t)) };
  const ereignisse = [];
  let tag = '', e = null;
  for (const [, t] of kopfzeilen.slice(ersterTag)) {
    if (istTag(t)) { tag = t; e = null; }
    else if (istZeit(t)) { e = { zeit: `${tag}T${t.slice(0, 5)}`, text: '', teile: [] }; ereignisse.push(e); }
    else if (e && !e.text) e.text = t;
    else if (e) e.teile.push(t);
  }
  return { oben, ereignisse: ereignisse.filter((x) => x.text).map(({ zeit, text, teile }) => ({ zeit, text, ...platz(teile) })) };
}

function zusammenbauen(alt, neueEreignisse, status, oben) {
  const schluessel = (e) => [e.zeit, e.text.toLowerCase(), e.land].join('|');
  const alle = new Map(alt.ereignisse.map((e) => [schluessel(e), e]));
  for (const e of neueEreignisse) {
    const v = e.land ? verorten(e.ort, e.land) : null;
    const sauber = { zeit: e.zeit, text: saeubern(e.text, e.land), ort: v?.ort || '', land: v?.land || '' };
    if (sauber.text) alle.set(schluessel(sauber), sauber);
  }
  const rang = (e) => (/label|created/i.test(e.text) ? 0 : /delivered/i.test(e.text) ? 2 : 1);
  const ereignisse = [...alle.values()].sort((a, b) => a.zeit.localeCompare(b.zeit) || rang(a) - rang(b));
  const stationen = [];
  const punkte = ereignisse.filter((e) => e.land);
  if (oben?.land && oben.zeit > (punkte.at(-1)?.zeit || '')) punkte.push(oben);
  for (const e of punkte) {
    const v = verorten(e.ort, e.land), l = stationen.at(-1);
    if (!v) continue;
    if (l && l.land === v.land && (l.ort === v.ort || !v.ort)) { l.zeit = e.zeit; continue; }
    if (l && l.land === v.land && !l.ort) { Object.assign(l, v, { zeit: e.zeit }); continue; }
    stationen.push({ zeit: e.zeit, ...v });
  }
  return { status, stationen: stationen.length ? stationen : alt.stationen, ereignisse };
}

const alt = JSON.parse(readFileSync(DATEI, 'utf8'));
let neu = null;

if (hand.ort || hand.land || hand.status) {
  if (hand.ort && !hand.land) throw new Error('Bitte zum Ort auch das Land angeben, z. B. SK');
  if (hand.land && !verorten('', hand.land)) throw new Error(`Unbekanntes Länderkürzel: ${hand.land}`);
  if (hand.ort && hand.land !== 'DE' && !verorten(hand.ort, hand.land).ort) warnen('Ort nicht gefunden, zeige nur das Land.');
  const zeit = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Berlin' }).slice(0, 16).replace(' ', 'T');
  const status = hand.status || 'unterwegs';
  const land = hand.land || (status === 'zugestellt' ? 'DE' : '');
  const text = { zugestellt: 'Delivered', in_zustellung: 'Out for delivery' }[status] || 'Arrived';
  neu = zusammenbauen(alt, land ? [{ zeit, text, ort: hand.ort, land }] : [], status);
} else if (alt.status === 'zugestellt') {
  console.log('Schon angekommen, kein Abruf mehr nötig.');
} else if (!NUMMER) {
  warnen('Das Secret TRACKING_NUMBER fehlt. Die Position bleibt unverändert.');
} else {
  for (let v = 1; v <= 2 && !neu; v++) {
    try {
      const { oben, ereignisse } = zerlegen(await abrufen());
      neu = zusammenbauen(alt, ereignisse, statusAus(oben.status), oben);
    } catch (f) {
      warnen(`Abruf ${v} fehlgeschlagen: ${String(f.message).split('\n')[0].replaceAll(NUMMER, '***')}`);
    }
  }
}

const kern = ({ status, stationen, ereignisse }) => JSON.stringify({ status, stationen, ereignisse });
const geaendert = !!neu && kern(neu) !== kern(alt);
if (neu) {
  const { status, stationen, ereignisse } = neu;
  writeFileSync(DATEI, JSON.stringify({ status, geprueft: new Date().toISOString(), stationen, ereignisse }, null, 2) + '\n');
}
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `geaendert=${geaendert}\n`);
console.log(geaendert ? 'Neue Position gespeichert.' : 'Keine Änderung.');
