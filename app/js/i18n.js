// French and English (client feedback, Nov 2026: everything in both languages).
//
// - The English text is the key: t('Saved on this iPad') gives the French text when the planner is in French,
//   or the English text itself. A missing French text never breaks anything: the English one shows.
// - {name} in a text is filled from the second argument: t('{name} added.', { name }).
// - Days and times of day are stored in English inside the planner (Monday, Morning) and only shown in French.
// - The page's fixed text (index.html) is translated by translatePage(), which remembers the English original.
// Works without a page too (the tests run in Node, in English).

import { FR } from './i18n-fr.js';
import { PERIOD_TIMES } from './config.js';

let lang = defaultLang(); // until the saved choice is read (main.js)

export const getLang = () => lang;
export const isFr = () => lang === 'fr';

export function setLang(l) {
  lang = l === 'fr' ? 'fr' : 'en';
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}

// English is the default (team decision, Nov 2026); French was added so others can use the planner.
// The language is chosen once (tutorial, Settings) and kept: voice is understood in that language only.
export function defaultLang() {
  return 'en';
}

export function t(en, vars) {
  let s = lang === 'fr' && FR[en] ? FR[en] : en;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
  return deviceWords(s);
}

// Dec 3 2026: the built-in activities ("Walk", "Laundry"…) show in the chosen language. Only their name on screen
// changes: the saved planner and what goes to the reminder device stay as they are. Names she typed stay as typed.
const NAME_PAIRS = [
  ['Walk', 'Marche'], ['Groceries', 'Épicerie'], ['Prepare a meal', 'Préparer un repas'], ['Laundry', 'Lessive'],
  ['Tidy up', 'Ranger la maison'], ['Medical appointment', 'Rendez-vous médical'], ['Physiotherapy', 'Physiothérapie'],
  ['Exercise', 'Exercice'], ['See family or a friend', 'Voir un proche'], ['Phone call', 'Appel téléphonique'],
  ['Hobby', 'Loisir'], ['Rest', 'Repos'], ['Read / relax', 'Lire / se détendre'], ['Church', 'Église'],
  ['Call family', 'Appeler la famille'], ['Short walk', 'Petite marche'],
];
const TO_FR = new Map(NAME_PAIRS.map(([en, fr]) => [en.toLowerCase(), fr]));
const TO_EN = new Map(NAME_PAIRS.map(([en, fr]) => [fr.toLowerCase(), en]));
export function nameText(name) {
  if (!name) return name;
  const key = String(name).trim().toLowerCase();
  return (lang === 'fr' ? TO_FR.get(key) : TO_EN.get(key)) || name;
}

// Dec 3 2026 (public version): the planner was written for her iPad. Opened on a phone or a computer, "this iPad"
// names what is in the person's hands instead. Texts about the iPad itself ("Safari on iPad", "iPadOS") stay.
export function deviceKind() {
  if (typeof document === 'undefined' || typeof navigator === 'undefined') return 'ipad'; // the tests (Node)
  const ua = navigator.userAgent || '';
  if (/Node\.js/.test(ua)) return 'ipad'; // the tests
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ipad';
  if (/iPhone|iPod/.test(ua)) return 'iphone';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'phone' : 'tablet';
  return 'computer';
}
const WORDS = {
  iphone: { en: 'iPhone', cet: 'cet iPhone', le: 'l’iPhone', Le: 'L’iPhone' },
  phone: { en: 'phone', cet: 'ce téléphone', le: 'le téléphone', Le: 'Le téléphone' },
  tablet: { en: 'tablet', cet: 'cette tablette', le: 'la tablette', Le: 'La tablette' },
  computer: { en: 'computer', cet: 'cet ordinateur', le: 'l’ordinateur', Le: 'L’ordinateur' },
};
let kind = null;
export function deviceWords(s) {
  if (!s || s.indexOf('iPad') < 0) return s;
  kind = kind || deviceKind();
  const w = WORDS[kind];
  if (!w) return s;
  return s
    .replace(/\b(this|the|The) iPad(?=[’'\s.,;:)!?]|$)/g, (m, a) => `${a} ${w.en}`)
    .replace(/\bcet iPad\b/g, w.cet)
    .replace(/l’iPad\b/g, w.le)
    .replace(/L’iPad\b/g, w.Le)
    .replace(/\biPad Settings\b/g, kind === 'iphone' ? 'iPhone Settings' : 'iPad Settings');
}

const FR_DAYS = { Monday: 'Lundi', Tuesday: 'Mardi', Wednesday: 'Mercredi', Thursday: 'Jeudi', Friday: 'Vendredi', Saturday: 'Samedi', Sunday: 'Dimanche' };
const FR_PERIODS = { Morning: 'Matin', Afternoon: 'Après-midi', Evening: 'Soir' };

export const tDay = (d) => (lang === 'fr' ? FR_DAYS[d] || d : d);
// A day inside a sentence: "Monday" / "lundi" (French days take no capital in a sentence).
export const dayInText = (d) => (lang === 'fr' ? (FR_DAYS[d] || d).toLowerCase() : d);
export const tPeriod = (p) => (lang === 'fr' ? FR_PERIODS[p] || p : p);
// "Monday morning" / "lundi matin"
export const where = (day, period) => (lang === 'fr'
  ? `${tDay(day).toLowerCase()} ${tPeriod(period).toLowerCase()}`
  : `${day} ${String(period).toLowerCase()}`);
// "this morning" / "ce matin" (used on the One day view)
export const thisPeriod = (p) => (lang === 'fr' ? { Morning: 'ce matin', Afternoon: 'cet après-midi', Evening: 'ce soir' }[p] : `this ${p.toLowerCase()}`);

// Dates in the planner's language (the iPad may be set to another one).
export const locale = () => (lang === 'fr' ? 'fr-CA' : 'en-CA');
export const fmtDate = (d, opts) => d.toLocaleDateString(locale(), opts);
export const fmtTime = (d) => d.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });

// "10:30" → "10:30 am" in English, "10 h 30" in French.
export function clock(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  if (!m) return '';
  const h = Number(m[1]), min = m[2];
  // A non-breaking space keeps "1 pm" / "13 h 30" on one line in narrow columns (critique Nov 30).
  if (lang === 'fr') return `${h}\u00a0h${min === '00' ? '' : '\u00a0' + min}`;
  const h12 = h % 12 || 12;
  return `${h12}${min === '00' ? '' : ':' + min}\u00a0${h < 12 ? 'am' : 'pm'}`;
}

// The hours of a time of day, next to its name (client feedback, Nov 30 2026): "9 am – 1 pm", "9 h – 13 h".
// Same hours as the reminder device (config.js PERIOD_TIMES).
export function periodHours(p) {
  const pt = PERIOD_TIMES[p];
  if (!pt) return '';
  const a = clock(`${pt.start}:00`), b = clock(`${pt.end}:00`);
  return `${a}\u00a0– ${b}`; // the line may break only after the dash
}
// "Afternoon, 1 pm – 6 pm" (lists where she picks a time of day).
export const tPeriodHours = (p) => `${tPeriod(p)}, ${periodHours(p)}`;

// ---------- the page's fixed text ----------
// Every text node and label in index.html, remembered in English the first time, then shown in the chosen language.
const ATTRS = ['placeholder', 'aria-label', 'title'];
const remembered = []; // [node, attr | null, english]

export function translatePage(root) {
  if (typeof document === 'undefined') return;
  if (!remembered.length) {
    const walker = document.createTreeWalker(root || document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.nodeValue.trim();
      if (text && FR[text] !== undefined) remembered.push([n, null, n.nodeValue]);
    }
    (root || document.body).querySelectorAll(ATTRS.map((a) => `[${a}]`).join(',')).forEach((el) => {
      ATTRS.forEach((a) => { const v = el.getAttribute(a); if (v && FR[v.trim()] !== undefined) remembered.push([el, a, v]); });
    });
    document.querySelectorAll('title').forEach((el) => remembered.push([el.firstChild, null, el.textContent]));
  }
  for (const [node, attr, en] of remembered) {
    if (!node) continue;
    const text = deviceWords(lang === 'fr' ? en.replace(en.trim(), FR[en.trim()] || en.trim()) : en);
    if (attr) node.setAttribute(attr, text); else node.nodeValue = text;
  }
}
