// "My energy level": how much fits in one day before she gets too tired (Dec 1 2026).
//
// Explained in plain words, with the shapes and an everyday example, never with numbers or percentages
// (team decision; W3C COGA: give alternatives to numbers). Three described choices, not a slider or counters:
// research on pacing (Can Do MS "4 Ps", NHS fatigue workbooks) uses the idea of a daily budget, spent in steady
// amounts. "A usual day" is the client's own rule (her occupational therapist, PD D) and the default.
// A level set before (by her OT, with the old counters) is kept and shown as "The level set before".
//
// The level is saved in the planner (settings.dayLimit), so it is in backups, safety copies and Undo; config.js
// still holds the live value the energy rules read.
//
// Track: A - Interface

import { ctx, commit, snapshotUndo, undo } from './context.js';
import { DAY_LOAD_LIMIT, DEFAULT_DAY_LOAD_LIMIT, setDayLoadLimit } from './config.js';
import { $, esc, shape, toast, showPanelModal, closeModal } from './ui-kit.js';
import { t } from './i18n.js';

// limit = what the energy rules count (1 per easy, 2.5 per moderate, 3.5 per high).
export const LEVELS = [
  { id: 'gentle', limit: 3.5, title: 'A gentle day', shapes: ['yellow', 'green'],
    example: 'For example: a short walk and one appointment. Good on tiring weeks or after a hard day.' },
  { id: 'usual', limit: 5.5, title: 'A usual day', shapes: ['yellow', 'green', 'green', 'green'],
    example: 'For example: a walk, an appointment and two small chores at home.' },
  { id: 'full', limit: 7, title: 'A fuller day', shapes: ['red', 'yellow', 'green'],
    example: 'For example: one big task, an appointment and a walk. Only if you feel well on days like this.' },
];

export const currentLimit = (state = ctx.state) => Number(state?.settings?.dayLimit) || DAY_LOAD_LIMIT || DEFAULT_DAY_LOAD_LIMIT;
export const levelOf = (limit) => LEVELS.find((l) => Math.abs(l.limit - limit) < 0.01) || null;
export const shapesHtml = (list) => `<span class="lvl-shapes" aria-hidden="true">${list.map((e) => shape(e)).join('')}</span>`;

// The level in words, for Settings ("A usual day").
export const levelName = (limit = currentLimit()) => (levelOf(limit) ? t(levelOf(limit).title) : t('The level set before'));

// Keep the rules' live value the same as the planner's (after loading, Undo, a restore or a backup).
// A planner from before v0.13 has no level saved yet: the one kept on this iPad is copied in.
export function syncDayLimit() {
  const s = ctx.state?.settings;
  if (!s) return;
  if (!s.dayLimit) { s.dayLimit = DAY_LOAD_LIMIT; return; }
  if (s.dayLimit !== DAY_LOAD_LIMIT) setDayLoadLimit(s.dayLimit);
}

// What it means, in three short sentences (shared by the window, the first-use questions and Help).
export const explainHtml = () => `<p>${t('Every activity uses some energy:')} <span class="lvl-key">${shape('green')} ${t('easy')}</span> <span class="lvl-key">${shape('yellow')} ${t('moderate')}</span> <span class="lvl-key">${shape('red')} ${t('high')}</span></p>
  <p>${t('Your energy level is how much fits in one day before you get too tired. When a day holds more, its bar fills up and the planner offers ideas. It never stops you.')}</p>`;

// The three choices (+ the level set before, if there is one). selected: a limit.
export function choicesHtml(selected) {
  const own = levelOf(selected) ? '' : `<button type="button" class="lvl-opt on" aria-pressed="true" data-limit="${esc(String(selected))}"><span class="lvl-title">${t('The level set before')}</span><span class="lvl-ex">${t('Keep the level that was chosen before, for example with your therapist.')}</span></button>`;
  return `<div class="lvl-opts" role="group" aria-label="${esc(t('My energy level'))}">${own}${LEVELS.map((l) => {
    const on = Math.abs(l.limit - selected) < 0.01;
    return `<button type="button" class="lvl-opt${on ? ' on' : ''}" aria-pressed="${on}" data-limit="${l.limit}"><span class="lvl-title">${t(l.title)}${l.id === 'usual' ? ` <small class="lvl-tag">${t('Not sure? Start here')}</small>` : ''}</span>${shapesHtml(l.shapes)}<span class="lvl-ex">${t(l.example)}</span></button>`;
  }).join('')}</div>`;
}

export function saveLevel(limit, state = ctx.state) {
  setDayLoadLimit(limit);
  return { ...state, settings: { ...state.settings, dayLimit: Number(limit) } };
}

// The window (Settings, Find, a day's energy help).
export function openEnergyLevel() {
  let pick = currentLimit();
  const modal = showPanelModal(t('My energy level'), `<div class="lvl">${explainHtml()}<p class="lvl-q"><strong>${t('Which day sounds most like a good day for you?')}</strong></p><div id="lvlChoices">${choicesHtml(pick)}</div>
    <p class="muted">${t('You can change it any time. On a bad day, the planner can help make the day lighter.')}</p>
    <div class="modal-actions"><button type="button" id="lvlCancel">${t('Cancel')}</button><button type="button" class="primary" id="lvlSave">${t('Save')}</button></div></div>`);
  modal.classList.add('lvl-modal');
  const box = $('lvlChoices');
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-limit]');
    if (!b) return;
    pick = Number(b.dataset.limit);
    box.querySelectorAll('[data-limit]').forEach((x) => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
  });
  $('lvlCancel').onclick = closeModal;
  $('lvlSave').onclick = () => {
    const before = currentLimit();
    closeModal();
    if (Math.abs(before - pick) < 0.01) return;
    snapshotUndo();
    commit(saveLevel(pick));
    toast(t('Saved: {level}.', { level: levelName(pick) }), 6000, { label: t('Undo'), run: () => { undo(); syncDayLimit(); } });
  };
  modal.querySelector('.lvl-opt.on')?.focus();
}
