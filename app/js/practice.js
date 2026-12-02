// Practice: add one activity together, then take it away with Undo (v0.14, Dec 2 2026).
//
// Why: research on learning a new app after a brain injury shows that guided practice of a real task, with
// mistakes prevented, works better than only being shown around (Powell 2012 RCT; Jamieson 2024: a short tutorial
// plus set practice tasks). The team asked for it to be calm and skippable "like every other app".
//
// How it stays calm:
// - One small card at the bottom, one sentence at a time, "Step 2 of 4", and "Stop practice" on every step.
// - Nothing is dimmed or blocked: she uses the real buttons. Inside a window, the hint sits at the top of that window.
// - It waits for her, with no timer. If she cancels the window, it simply offers to try again.
// - The practice activity is real, and the last step takes it away with Undo, so her week is left as it was.
//
// Track: A - Interface

import { ctx } from './context.js';
import { $, toast } from './ui-kit.js';
import { t } from './i18n.js';
import { DAYS, PERIODS } from './config.js';

const count = () => DAYS.reduce((n, d) => n + PERIODS.reduce((m, p) => m + (ctx.state.schedule?.[d]?.[p]?.length || 0), 0), 0) + (ctx.state.leftovers?.length || 0);
const visible = (el) => !!el && el.getClientRects().length > 0 && !el.closest('.hidden');

let run = null; // { card, timer, step, start }

function spot(el) {
  document.querySelectorAll('.practice-spot').forEach((x) => x.classList.remove('practice-spot'));
  if (el) { el.classList.add('practice-spot'); el.scrollIntoView({ block: 'nearest' }); }
}

function stop(message) {
  if (!run) return;
  clearInterval(run.timer);
  run.card.remove();
  document.querySelectorAll('.practice-hint').forEach((x) => x.remove());
  spot(null);
  run = null;
  if (message) toast(message, 5000);
}

// The small card at the bottom of the screen.
function card(stepNo, total, title, text, actions = '') {
  run.card.hidden = false;
  run.card.innerHTML = `<p class="tour-count">${t('Practice')} · ${t('Step {n} of {total}', { n: stepNo, total })}</p><h3 id="practiceTitle">${title}</h3><p class="tour-text">${text}</p><div class="tour-actions"><button type="button" data-practice="stop" class="tour-skip">${t('Stop practice')}</button><span class="sp"></span>${actions}</div>`;
}

// A one-line hint at the top of the open window (the card at the bottom would cover its buttons).
function hint(text) {
  const modal = document.querySelector('#modalRoot .modal');
  if (!modal) return;
  let h = modal.querySelector('.practice-hint');
  if (!h) { h = document.createElement('p'); h.className = 'practice-hint'; h.setAttribute('role', 'status'); modal.querySelector('h2')?.after(h); }
  if (h.textContent !== text) h.textContent = text;
  run.card.hidden = true;
}

const TOTAL = 4;

function tick() {
  if (!run) return;
  const modalOpen = !!document.querySelector('#modalRoot .modal');
  const add = [...document.querySelectorAll('#weeklyAddActivity')].find(visible);
  if (run.step === 'open') {
    if (modalOpen && document.querySelector('#modalRoot [data-way="type"]')) { run.step = 'type'; return tick(); }
    if (!run.shown) { run.shown = true; card(1, TOTAL, t('Tap “New activity”'), t('It is at the top of the screen. It opens a small window.')); spot(add); }
  } else if (run.step === 'type') {
    if (document.querySelector('#modalRoot #fName')) { run.step = 'form'; return tick(); }
    if (!modalOpen) { run.step = 'open'; run.shown = false; return tick(); }
    spot(null);
    hint(`${t('Practice')} · ${t('Step {n} of {total}', { n: 2, total: TOTAL })}: ${t('Tap “Type it”.')}`);
  } else if (run.step === 'form') {
    if (!modalOpen) {
      if (count() > run.start) { run.step = 'undo'; run.shown = false; return tick(); }
      run.step = 'again'; run.shown = false; return tick();
    }
    hint(`${t('Practice')} · ${t('Step {n} of {total}', { n: 3, total: TOTAL })}: ${t('Write a name, for example “Practice walk”, then press “Add”.')}`);
  } else if (run.step === 'again') {
    if (modalOpen && document.querySelector('#modalRoot [data-way="type"], #modalRoot #fName')) { run.step = document.querySelector('#modalRoot #fName') ? 'form' : 'type'; return tick(); }
    if (!run.shown) { run.shown = true; spot(add); card(1, TOTAL, t('No problem'), t('The window was closed, nothing was added. Tap “New activity” to try again.')); }
  } else if (run.step === 'undo') {
    if (count() <= run.start) { run.step = 'done'; run.shown = false; return tick(); }
    if (!run.shown) {
      run.shown = true;
      const undoBtn = [...document.querySelectorAll('#undoBtn')].find(visible);
      card(4, TOTAL, t('Well done, it is in your week'), t('Now tap “Undo” to take the practice activity away. Undo puts back any change.'));
      spot(undoBtn);
    }
  } else if (run.step === 'done') {
    if (!run.shown) {
      run.shown = true;
      spot(null);
      card(TOTAL, TOTAL, t('That is all'), t('You added an activity and took it away. Your week is as it was.'), `<button type="button" class="primary" data-practice="finish">${t('Done')}</button>`);
      run.card.querySelector('[data-practice="stop"]').style.visibility = 'hidden';
      run.card.querySelector('[data-practice="finish"]')?.focus();
    }
  }
}

export function startPractice() {
  if (run) return;
  document.querySelector('.tour-overlay') && document.querySelector('[data-tour="skip"]')?.click();
  document.querySelector('[data-view="weekly"]')?.click();
  if (ctx.state.settings.layout === 'day') document.querySelector('[data-layout="week"]')?.click();
  const el = document.createElement('div');
  el.className = 'tour-tip docked practice-card';
  el.setAttribute('role', 'region');
  el.setAttribute('aria-labelledby', 'practiceTitle');
  el.setAttribute('aria-live', 'polite');
  document.body.append(el);
  run = { card: el, step: 'open', shown: false, start: count(), timer: setInterval(tick, 300) };
  el.addEventListener('click', (e) => {
    const a = e.target.closest('[data-practice]')?.dataset.practice;
    if (a === 'stop') stop(t('Practice stopped. You can practise again any time in Help.'));
    if (a === 'finish') stop(t('You can practise again any time in Help.'));
  });
  // "Stop practice" inside a window's hint: Escape also stops it when no window is open.
  document.addEventListener('keydown', function esc(e) { if (!run) { document.removeEventListener('keydown', esc); return; } if (e.key === 'Escape' && !document.querySelector('#modalRoot .modal')) stop(); });
  tick();
}

// After the tour: a small offer, never automatic.
export function offerPractice() {
  if (run || $('practiceOffer')) return;
  const el = document.createElement('div');
  el.id = 'practiceOffer';
  el.className = 'tour-tip docked practice-card';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-labelledby', 'practiceOfferTitle');
  el.innerHTML = `<h3 id="practiceOfferTitle">${t('Try it once?')}</h3><p class="tour-text">${t('Add one practice activity together, then take it away. About a minute.')}</p><div class="tour-actions"><button type="button" data-offer="no" class="tour-skip">${t('No thanks')}</button><span class="sp"></span><button type="button" data-offer="yes" class="primary">${t('Practise')}</button></div>`;
  document.body.append(el);
  el.querySelector('[data-offer="yes"]').focus();
  el.addEventListener('click', (e) => {
    const a = e.target.closest('[data-offer]')?.dataset.offer;
    if (!a) return;
    el.remove();
    if (a === 'yes') startPractice(); else toast(t('You can practise any time in Help.'), 5000);
  });
}
