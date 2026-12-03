// First use and the short tour (client feedback, Nov 2026: "maybe add a tutorial"; Dec 1 2026: first-time users get
// a welcome with their own choices and a tour, and every part can be skipped).
//
// - A new person sees the welcome (setup.js, first run): language, then a few questions, each with "Skip", and
//   "Skip, set up later" on the first screen. Then the short tour, which also has "Skip tour".
// - A planner that already exists never sees it again (tutorialDone), so her planner opens as before.
// - The tour points at the real buttons, one idea per step, 6 steps, "Step 2 of 6", Back / Next, no time limit
//   (NN/g: short, optional tours, in context; W3C COGA: clear steps, easy to go back, help from anywhere).
//   Help and Settings show it again.
// - On an iPad browser, putting the planner on the Home Screen is explained in Help (homeScreenHtml), not in the
//   tour: it is a one-time job, best done with a helper.
//
// Track: A - Interface

import { ctx, commit } from './context.js';
import { exportBackup, importBackup, keepSafetyCopy } from './store.js';
import { $, showPanelModal, closeModal, toast } from './ui-kit.js';
import { t } from './i18n.js';
import { openSetup } from './setup.js';
import { startPractice } from './practice.js';

export const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () => navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches;

const SHARE_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-4px"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';

// Help: how to put the planner on the Home Screen (iPad / iPhone in Safari only).
export function homeScreenHtml() {
  if (!isIos() || isStandalone()) return '';
  return `<h3>${t('Put the planner on your Home Screen')}</h3><p class="muted">${t('Then it opens from its own icon, full screen, like an app, and works without internet. Best done once, with a helper.')}</p>
    <ol class="guide-steps"><li><div><strong>${t('Save your planner.')}</strong>${t('It keeps your week in a file.')} <button type="button" class="small" id="tutSave">${t('Save my planner')}</button></div></li>
    <li><div><strong>${t('Tap Share.')}</strong>${t('At the top of Safari, tap Share {icon}.', { icon: SHARE_ICON })}</div></li>
    <li><div><strong>${t('Add to Home Screen.')}</strong>${t('Choose “Add to Home Screen”, then “Add”.')}</div></li>
    <li><div><strong>${t('Open the new icon.')}</strong>${t('It offers to load your planner from the file.')}</div></li></ol>`;
}
// Dec 3 2026 (public version): people who scan the QR code open the planner in Safari. Once, after the first tour,
// a calm line on the week suggests the Home Screen (Safari may clear a website's data after some time without use;
// a Home Screen app keeps it). "Show me how" opens the Help steps. Never shown again after either button.
export function renderHomeHint() {
  const el = $('homeHint');
  if (!el) return;
  const s = ctx.state.settings;
  // Never while the welcome or the tour is on screen (two things talking at once, Dec 3 2026).
  const busy = !!document.querySelector('.tour-overlay') || !!$('modalRoot')?.innerHTML.trim();
  const show = isIos() && !isStandalone() && s.tutorialDone && !s.homeHintDone && !busy;
  el.innerHTML = show ? `<div class="voice-banner home-hint"><p><strong>${t('Add the planner to your Home Screen.')}</strong> ${t('It opens like an app and keeps your week.')}</p><button type="button" class="primary" data-home-how>${t('Show me how')}</button><button type="button" data-home-done>${t('Not now')}</button></div>` : '';
}
const homeHintDone = () => commit({ ...ctx.state, settings: { ...ctx.state.settings, homeHintDone: true } });
document.addEventListener('click', (e) => {
  if (e.target.closest?.('[data-home-done]')) { homeHintDone(); return; }
  if (e.target.closest?.('[data-home-how]')) {
    homeHintDone();
    document.querySelector('.navbtn[data-view="guide"]')?.click();
    setTimeout(() => $('homeScreenHelp')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 100);
  }
});
document.addEventListener('click', (e) => { if (e.target.closest?.('#tutSave')) { exportBackup(ctx.state); toast(t('Your planner is saved in a file (Files app, Downloads).')); } });

const markDone = () => { if (!ctx.state.settings.tutorialDone) commit({ ...ctx.state, settings: { ...ctx.state.settings, tutorialDone: true } }); };

// On the first opening from the Home Screen icon: offer to load the planner saved from Safari.
function offerLoad() {
  const modal = showPanelModal(t('Load your planner'), `<p>${t('This is the planner’s own icon. If you saved your planner in Safari, load it here so your week is the same.')}</p>
    <div class="row" style="margin-top:12px"><label class="file-button primary-file"><input id="tutLoad" type="file" accept="application/json,.json"><span>${t('Load my planner')}</span></label></div>
    <div class="modal-actions"><button type="button" id="tutLoadSkip">${t('Not now')}</button></div>`);
  void modal;
  $('tutLoadSkip').onclick = () => { closeModal(); commit({ ...ctx.state, settings: { ...ctx.state.settings, tutorialDone: true, iconLoadOffered: true } }); };
  $('tutLoad').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const state = await importBackup(file);
      keepSafetyCopy(ctx.state, 'before loading a backup');
      state.settings = { ...state.settings, tutorialDone: true, iconLoadOffered: true };
      closeModal();
      commit(state);
      toast(t('Your planner is loaded. Always open it from this icon now.'), 6000);
    } catch (err) { toast(err instanceof SyntaxError ? t('This file is not a planner backup.') : t(err.message)); }
  };
}

// First opening ever: the welcome and questions, then the tour. setLanguage: main.js's (translates the page).
export function maybeStartTutorial({ setLanguage } = {}) {
  if (isStandalone() && isIos() && !ctx.state.settings.iconLoadOffered) { setTimeout(offerLoad, 400); return; }
  if (ctx.state.settings.tutorialDone) return;
  setTimeout(() => {
    markDone(); // seen once is enough: it never comes back by itself (Settings and Help have it)
    openSetup({ setLanguage, firstRun: true, onDone: () => setTimeout(startLiveTour, 300) });
  }, 400);
}

// One idea per step, on the real button, each with its own small picture. A step whose button is not on screen
// (phone, One day) is left out.
// Dec 3 2026: a soft spotlight glides from one button to the next (one calm movement, none when the person asked
// for less motion), dots show how far along it is, and the arrow keys work. The last screen is not a goodbye but
// three ways to start: add a first activity, practise once together, or look around.
const TOUR_STEPS = [
  // Dec 3 2026: one short sentence each. On a phone only the three that matter on day one (phone: true).
  { el: '#weekGrid, #dayPanel', icon: 'i-cal', phone: true, title: 'Your week', text: 'Morning, Afternoon and Evening for each day. The bar shows how full a day is.' },
  { el: '#palette', icon: 'i-list', title: 'My activities', text: 'Your usual activities. Tap one, then tap where it goes.' },
  { el: '#weeklyAddActivity', icon: 'i-plus', phone: true, title: 'Add something new', text: 'Type it, say it, or take a photo of an appointment card.' },
  { el: '#undoBtn', icon: 'i-undo', title: 'Undo', text: 'Undo puts back your last change. You cannot break anything.' },
  { el: '#weekMoreBtn', icon: 'i-search', title: 'Find', text: 'Not sure how? Tap Find and say what you want.' },
  { el: '.nav-help', icon: 'i-help', title: 'Help', text: 'Everything explained, and this tour again.' },
  // Dec 3 2026 (public version): where to tell the team what works and what does not.
  { el: '.navbtn[data-view="settings"]', icon: 'i-chat', phone: true, title: 'Tell us what you think', text: 'Something wrong, or an idea? Settings → Feedback.' },
]
const visible = (el) => !!el && el.getClientRects().length > 0 && el.getBoundingClientRect().width > 0 && !el.closest('.hidden');
const targetOf = (step) => [...document.querySelectorAll(step.el)].find(visible) || null;
const svg = (id) => `<svg class="i" aria-hidden="true"><use href="#${id}"/></svg>`;

export function startLiveTour() {
  if (document.querySelector('.tour-overlay')) return; // already open (e.g. Help pressed during the first tour)
  closeModal();
  document.querySelector('[data-view="weekly"]')?.click();
  const onPhone = window.matchMedia('(max-width: 599px), (max-height: 479px)').matches;
  const steps = TOUR_STEPS.filter((st) => (!onPhone || st.phone) && targetOf(st));
  if (!steps.length) return;
  let i = 0;
  const overlay = document.createElement('div'); // catches taps outside the tip, so the page cannot change mid-tour
  overlay.className = 'tour-overlay';
  const spot = document.createElement('div');   // the spotlight: a rounded hole in the dimmed page, around the button
  spot.className = 'tour-spot';
  spot.setAttribute('aria-hidden', 'true');
  const tip = document.createElement('div');
  tip.className = 'tour-tip';
  tip.innerHTML = `<div class="tour-top"><span class="tour-badge"></span><span class="tour-dots" aria-hidden="true">${steps.map(() => '<i></i>').join('')}</span><button type="button" data-tour="skip" class="tour-skip">${t('Skip tour')}</button></div>
    <p class="tour-count sr-only"></p><h3></h3><p class="tour-text"></p>
    <div class="tour-actions"><button type="button" data-tour="back">${t('Back')}</button><span class="sp"></span><button type="button" data-tour="next" class="primary"></button></div>`;
  // A real dialog for screen readers and keyboards: focus on "Next", Escape closes it (accessibility check, Nov 30).
  tip.setAttribute('role', 'dialog');
  tip.setAttribute('aria-modal', 'true');
  tip.querySelector('h3').id = 'tourTitle';
  tip.setAttribute('aria-labelledby', 'tourTitle');
  tip.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowRight') next();
    else if (e.key === 'ArrowLeft' && i > 0) { i--; show(); }
  });
  document.body.append(overlay, spot, tip);
  const phone = () => window.matchMedia('(max-width: 599px), (max-height: 479px)').matches;
  const place = () => {
    const target = targetOf(steps[i]);
    if (!target) return;
    const r = target.getBoundingClientRect();
    const pad = 6;
    const top = Math.max(6, r.top - pad), bottom = Math.min(window.innerHeight - 6, r.bottom + pad); // kept on screen
    Object.assign(spot.style, { top: `${top}px`, left: `${r.left - pad}px`, width: `${r.width + pad * 2}px`, height: `${Math.max(0, bottom - top)}px` });
    // A sheet at the bottom on a phone; at the top when the button is in the bottom bar (else it covers it).
    if (phone()) { tip.style.top = ''; tip.style.left = ''; tip.classList.add('docked'); tip.classList.toggle('docked-top', r.top > window.innerHeight * 0.6); return; }
    tip.classList.remove('docked', 'docked-top');
    const h = tip.offsetHeight || 200, w = tip.offsetWidth || 360;
    const below = r.bottom + 18 + h < window.innerHeight;
    const above = r.top - h - 18 > 0;
    if (!below && !above) { tip.style.top = ''; tip.style.left = ''; tip.classList.add('docked'); return; } // a big area: a sheet at the bottom
    tip.style.top = `${below ? r.bottom + 18 : r.top - h - 18}px`;
    tip.style.left = `${Math.max(12, Math.min(window.innerWidth - w - 12, r.left + r.width / 2 - w / 2))}px`;
  };
  function show() {
    const step = steps[i];
    const target = targetOf(step);
    if (!target) { if (i < steps.length - 1) { i++; show(); } else finish(); return; }
    // A tall area (the whole week) is shown from its top; a button is brought to the middle.
    const tall = target.getBoundingClientRect().height > window.innerHeight * 0.55;
    target.scrollIntoView({ block: tall ? 'start' : 'center', behavior: 'instant' });
    if (tall) window.scrollBy(0, -12);
    tip.querySelector('.tour-badge').innerHTML = svg(step.icon);
    tip.querySelectorAll('.tour-dots i').forEach((d, k) => { d.classList.toggle('on', k < i); d.classList.toggle('now', k === i); });
    tip.querySelector('.tour-count').textContent = t('Step {n} of {total}', { n: i + 1, total: steps.length });
    tip.querySelector('h3').textContent = t(step.title);
    tip.querySelector('.tour-text').textContent = t(step.text);
    tip.querySelector('[data-tour="back"]').style.visibility = i === 0 ? 'hidden' : 'visible';
    tip.querySelector('[data-tour="next"]').textContent = t('Next');
    tip.classList.remove('enter');
    void tip.offsetWidth; // restart the small fade for the new words
    tip.classList.add('enter');
    place();
    tip.querySelector('[data-tour="next"]').focus({ preventScroll: true });
  }
  const onResize = () => { if (tip.isConnected && !tip.classList.contains('tour-end')) place(); };
  window.addEventListener('resize', onResize);
  window.addEventListener('scroll', onResize, { passive: true });
  function close() {
    window.removeEventListener('resize', onResize);
    window.removeEventListener('scroll', onResize);
    overlay.remove();
    spot.remove();
    tip.remove();
    markDone();
    renderHomeHint(); // the Home Screen hint may show now that the tour is over
  }
  // The last screen: three ways to start, centred, nothing dimmed behind a button any more.
  function finish() {
    spot.classList.add('gone');
    tip.classList.remove('docked', 'docked-top');
    tip.classList.add('tour-end');
    tip.style.top = ''; tip.style.left = '';
    tip.innerHTML = `<span class="tour-badge big">${svg('i-check')}</span><h3 id="tourTitle">${t('You are ready')}</h3>
      <p class="tour-text">${t('Where would you like to start?')}</p>
      <div class="tour-choices">
        <button type="button" class="primary" data-end="add">${svg('i-plus')}<span>${t('Add my first activity')}</span></button>
        <button type="button" data-end="look">${svg('i-cal')}<span>${t('Look around on my own')}</span></button>
      </div>`;
    tip.querySelector('[data-end="add"]').focus();
  }
  function next() {
    if (tip.classList.contains('tour-end')) return;
    i++;
    if (i >= steps.length) finish(); else show();
  }
  tip.addEventListener('click', (e) => {
    const a = e.target.closest('[data-tour]')?.dataset.tour;
    if (a === 'skip') close();
    if (a === 'back' && i > 0) { i--; show(); }
    if (a === 'next') next();
    const end = e.target.closest('[data-end]')?.dataset.end;
    if (end) {
      close();
      if (end === 'add') setTimeout(() => $('weeklyAddActivity')?.click(), 150);
      if (end === 'practise') setTimeout(startPractice, 200);
      if (end === 'look') toast(t('You can see the tour again any time: Help → Show the tour.'), 5000);
    }
  });
  show();
}
