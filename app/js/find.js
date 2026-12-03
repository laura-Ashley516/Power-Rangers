// "Find" (round 4, Dec 1 2026), in place of "More". Built as a preview for Design Day.
//
// She never has to remember a word: it opens with big choices she can tap. She can also type, or speak with the
// iPad keyboard's own microphone (dictation runs on the iPad), in her own words. Each answer is one sentence and
// one button that does the job. At most 3 answers; never an empty screen.
//
// Track: B - Planner app

import { DAYS, PERIODS } from './config.js';
import { ctx, undo } from './context.js';
import { $, esc, toast, showPanelModal, closeModal } from './ui-kit.js';
import { t, tDay, tPeriod, clock } from './i18n.js';
import { openBalance, openSplit, repeatLastWeek, toggleSuggestions, startPlacing } from './ui-week.js';
import { openEnergyLevel } from './energy-level.js';
import { openAddChooser } from './ui-library.js';
import { findMatches } from './find-match.js';

const ask = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail }));
const icon = (id) => `<svg class="i" aria-hidden="true"><use href="#${id}"/></svg>`;
const flash = (id) => { const el = $(id); if (!el) return; el.focus({ preventScroll: false }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2400); };

// What the planner can do, with her likely words (English and French, no accents needed).
export const TOOLS = [
  { id: 'lighter', icon: 'i-feather', title: () => t('Make my week lighter'), say: () => t('Ideas for the busy days. Nothing changes until you choose.'), btn: () => t('See ideas'),
    words: ['busy', 'tired', 'too much', 'too full', 'lighter', 'full', 'overload', 'exhausted', 'fatigue', 'rest more', 'easier', 'charge', 'trop', 'fatiguee', 'alleger', 'lourd', 'epuisee'],
    run: () => (ctx.state.settings.alerts ? toggleSuggestions(true) : openBalance()) },
  { id: 'print', icon: 'i-print', title: () => t('Print'), say: () => t('The week, or one day in big letters.'), btn: () => t('Print now'),
    words: ['print', 'paper', 'printer', 'fridge', 'imprimer', 'papier', 'feuille'], run: () => ask('pwr:print') },
  { id: 'photo', icon: 'i-photo', title: () => t('Add from a photo'), say: () => t('An appointment card or a paper schedule.'), btn: () => t('Take a photo'),
    words: ['photo', 'picture', 'camera', 'card', 'scan', 'image', 'appointment card', 'carte', 'appareil photo'], run: () => ask('pwr:photo') },
  { id: 'add', icon: 'i-plus', title: () => t('Add an activity'), say: () => t('Type it, say it, or use a photo.'), btn: () => t('Add'),
    words: ['add', 'new', 'create', 'plan something', 'ajouter', 'nouvelle', 'nouveau'], run: () => openAddChooser() },
  { id: 'copy', icon: 'i-copy', title: () => t('Copy this week to next week'), say: () => t('Replaces what is planned next week. You can undo it.'), btn: () => t('Copy'),
    words: ['copy', 'same week', 'next week', 'again', 'duplicate', 'copier', 'semaine prochaine'], run: () => repeatLastWeek() },
  { id: 'weekly', icon: 'i-repeat', title: () => t('Make an activity weekly'), say: () => t('Tap the activity in the week, then tick “Every week”.'), btn: () => t('Show me'),
    words: ['every week', 'weekly', 'repeat', 'each week', 'routine', 'chaque semaine', 'toutes les semaines', 'repeter'],
    run: () => { ask('pwr:go', 'weekly'); toast(t('Tap the activity in the week, then tick “Every week”.'), 6000); } },
  { id: 'split', icon: 'i-split', title: () => t('Split a task into parts'), say: () => t('For example a meal over 3 days.'), btn: () => t('Split a task'),
    words: ['split', 'parts', 'smaller', 'divide', 'break up', 'diviser', 'parties', 'morceaux'], run: () => openSplit() },
  { id: 'energy', icon: 'i-bolt', title: () => t('My energy level'), say: () => t('How much fits in one day before you get too tired.'), btn: () => t('Open'),
    words: ['energy', 'limit', 'points', 'how much', 'full day', 'energie', 'niveau'], run: () => openEnergyLevel() },
  { id: 'listen', icon: 'i-ear', title: () => t('Listening on or off'), say: () => t('Settings, Voice. While it is on, a switch at the top turns it off.'), btn: () => t('Show me'),
    words: ['listen', 'hey cal', 'microphone', 'mic', 'hear', 'ecoute', 'micro'], run: () => (ctx.state.settings.wakeWord ? flash('wakeIndicator') : (ask('pwr:go', 'settings'), flash('wakeToggle'))) },
  { id: 'remind', icon: 'i-bell', title: () => t('Reminders'), say: () => t('Tick “Remind me” when you add or change an activity. It shows 30 minutes before.'), btn: () => t('OK'),
    words: ['remind', 'reminder', 'alarm', 'notification', 'beep', 'rappel', 'alarme'], run: () => {} },
  { id: 'text', icon: 'i-text', title: () => t('Bigger text'), say: () => t('Settings, Text size.'), btn: () => t('Open Settings'),
    words: ['bigger', 'big text', 'text size', 'small text', 'font', 'see better', 'gros', 'taille', 'texte', 'lire'], run: () => ask('pwr:go', 'settings') },
  { id: 'mine', icon: 'i-heart', title: () => t('Make it mine'), say: () => t('A few easy questions: text, colours, how you plan, your energy.'), btn: () => t('Start'),
    words: ['make it mine', 'customize', 'personal', 'colours', 'colors', 'look', 'setup', 'personnaliser', 'couleurs'], run: () => ask('pwr:setup') },
  { id: 'lang', icon: 'i-globe', title: () => (ctx.state.settings.lang === 'fr' ? 'English' : 'Français'), say: () => (ctx.state.settings.lang === 'fr' ? 'Show the planner in English.' : 'Voir le planificateur en français.'), btn: () => (ctx.state.settings.lang === 'fr' ? 'English' : 'Français'),
    words: ['french', 'english', 'language', 'francais', 'anglais', 'langue'], run: () => ask('pwr:lang') },
  { id: 'undo', icon: 'i-undo', title: () => t('Undo my last change'), say: () => t('The Undo button, always in the same place.'), btn: () => t('Undo'),
    words: ['undo', 'mistake', 'oops', 'wrong', 'go back', 'annuler', 'erreur'], run: () => undo() },
  { id: 'tour', icon: 'i-help', title: () => t('Show the tour'), say: () => t('A short tour of the planner, step by step.'), btn: () => t('Start'),
    words: ['tour', 'tutorial', 'show me', 'learn', 'start', 'visite', 'tutoriel', 'apprendre'], run: () => ask('pwr:tour') },
  { id: 'help', icon: 'i-help', title: () => t('Help'), say: () => t('How to use the planner, one page you can print.'), btn: () => t('Open Help'),
    words: ['help', 'how', 'guide', 'lost', 'aide', 'comment'], run: () => ask('pwr:go', 'guide') },
];
// What she sees before typing anything (6, the ones she asked for most).
const SUGGEST = ['lighter', 'print', 'photo', 'copy', 'weekly', 'remind'];

// Her activities: planned this week (with when), or only in "My activities".
function activities() {
  const out = [];
  const seen = new Set();
  DAYS.forEach((d) => PERIODS.forEach((p) => (ctx.state.schedule[d]?.[p] || []).forEach((a) => {
    const k = `${a.name}|${d}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ id: a.id, name: a.name, day: d, when: `${tDay(d)}, ${tPeriod(p).toLowerCase()}${a.time ? `, ${clock(a.time)}` : ''}` });
  })));
  ctx.state.library.forEach((a) => { if (!out.some((x) => x.name === a.name)) out.push({ id: a.id, name: a.name, libraryId: a.id }); });
  return out;
}

const toolCard = (tool) => `<div class="ans">${icon(tool.icon)}<b>${esc(tool.title())}</b><p>${esc(tool.say())}</p><button type="button" class="primary small" data-tool="${tool.id}">${esc(tool.btn())}</button></div>`;
const actCard = (a) => a.day
  ? `<div class="ans">${icon('i-act')}<b>${esc(a.name)}</b><p>${esc(a.when)}</p><button type="button" class="primary small" data-open-day-find="${a.day}">${t('Open')}</button></div>`
  : `<div class="ans">${icon('i-act')}<b>${esc(a.name)}</b><p>${t('Not planned this week.')}</p><button type="button" class="primary small" data-place="${esc(a.libraryId)}">${t('Plan it')}</button></div>`;
const chips = (ids) => `<div class="find-chips">${ids.map((id) => TOOLS.find((x) => x.id === id)).map((x) => `<button type="button" data-tool="${x.id}">${icon(x.icon)}${esc(x.title())}</button>`).join('')}</div>`;

export function openFind() {
  const modal = showPanelModal(t('What do you want to do?'), `<button type="button" class="more-close" id="findClose">${t('Close')}</button>
    <form class="find-ask" id="findForm" autocomplete="off">
      <label for="findInput" class="sr-only">${t('Type or say what you want')}</label>
      <input id="findInput" type="search" enterkeyhint="search" placeholder="${esc(t('For example: too busy'))}">
      <button type="button" id="findMic" aria-label="${esc(t('Say it instead of typing'))}">${icon('i-mic')}</button>
    </form>
    <p id="findMicHint" class="muted find-hint hidden">${t('Tap the microphone on the keyboard and say what you want. It stays on this iPad.')}</p>
    <div id="findOut" class="find-out" aria-live="polite"></div>`);
  modal.classList.add('more-sheet', 'find-sheet');
  modal.parentElement.classList.add('sheet-backdrop');
  const input = $('findInput');
  const out = $('findOut');
  const render = () => {
    const q = input.value;
    if (!q.trim()) { out.innerHTML = `<p class="find-label">${t('Tap one, or type above')}</p>${chips(SUGGEST)}`; return; }
    const hits = findMatches(q, TOOLS, activities());
    out.innerHTML = hits.length
      ? hits.map((h) => (h.kind === 'tool' ? toolCard(h.item) : actCard(h.item))).join('')
      : `<div class="ans">${icon('i-help')}<b>${t('I didn’t find that')}</b><p>${t('Here is what I can help with. You can also open Help.')}</p><button type="button" class="small" data-tool="help">${t('Open Help')}</button></div>${chips(SUGGEST)}`;
  };
  input.addEventListener('input', render);
  $('findForm').onsubmit = (e) => { e.preventDefault(); render(); };
  $('findClose').onclick = closeModal;
  $('findMic').onclick = () => { $('findMicHint').classList.remove('hidden'); input.focus(); };
  out.addEventListener('click', (e) => {
    const tool = e.target.closest('[data-tool]');
    if (tool) {
      const x = TOOLS.find((y) => y.id === tool.dataset.tool);
      // A tap on a suggestion first shows what it does; the answer's own button then does it.
      if (tool.closest('.find-chips')) { out.innerHTML = toolCard(x); out.querySelector('button')?.focus(); return; }
      closeModal();
      x.run();
      return;
    }
    const day = e.target.closest('[data-open-day-find]');
    if (day) { closeModal(); ask('pwr:open-day', day.dataset.openDayFind); return; }
    const place = e.target.closest('[data-place]');
    if (place) { closeModal(); ask('pwr:go', 'weekly'); startPlacing('library', place.dataset.place); }
  });
  render();
  out.querySelector('button')?.focus({ preventScroll: true });
}
