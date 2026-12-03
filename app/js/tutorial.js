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
import { offerPractice } from './practice.js';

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
  const show = isIos() && !isStandalone() && s.tutorialDone && !s.homeHintDone;
  el.innerHTML = show ? `<div class="voice-banner home-hint"><p><strong>${t('Keep your week safe:')}</strong> ${t('put the planner on your Home Screen. It then opens like an app, and your week is kept.')}</p><button type="button" class="primary" data-home-how>${t('Show me how')}</button><button type="button" data-home-done>${t('Not now')}</button></div>` : '';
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
    } catch (err) { toast(t(err.message)); }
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

// One idea per step, on the real button. A step whose button is not on screen (phone, One day) is left out.
const TOUR_STEPS = [
  { el: '#weekGrid, #dayPanel', title: 'Your week', text: 'Each day has Morning, Afternoon and Evening. The bar under a day fills up as the day gets busier.' },
  { el: '#palette', title: 'My activities', text: 'The activities you do often. Drag one into a day, or tap it, then tap where it goes.' },
  { el: '#weeklyAddActivity', title: 'Add something new', text: 'Type it, say it, or take a photo of an appointment card.' },
  { el: '#undoBtn', title: 'Undo', text: 'Made a mistake? Undo puts it back. You cannot break anything.' },
  { el: '#weekMoreBtn', title: 'Find', text: 'Not sure how to do something? Tap Find, then choose, or type what you want in your own words.' },
  { el: '.nav-help', title: 'Help', text: 'Help explains everything, and shows this tour again.' },
  // Dec 3 2026 (public version): where to tell the team what works and what does not.
  { el: '.navbtn[data-view="settings"]', title: 'Tell us what you think', text: 'Something does not work, or you have an idea? Settings → Feedback → “Give feedback”. It takes a minute and helps us fix it.' },
];
const visible = (el) => !!el && el.getClientRects().length > 0 && el.getBoundingClientRect().width > 0 && !el.closest('.hidden');
const targetOf = (step) => [...document.querySelectorAll(step.el)].find(visible) || null;

export function startLiveTour() {
  if (document.querySelector('.tour-overlay')) return; // already open (e.g. Help pressed during the first tour)
  closeModal();
  document.querySelector('[data-view="weekly"]')?.click();
  const steps = TOUR_STEPS.filter((st) => targetOf(st));
  if (!steps.length) return;
  let i = 0;
  const overlay = document.createElement('div');
  overlay.className = 'tour-overlay';
  const tip = document.createElement('div');
  tip.className = 'tour-tip';
  tip.innerHTML = `<p class="tour-count"></p><h3></h3><p class="tour-text"></p><div class="tour-actions"><button type="button" data-tour="skip" class="tour-skip">${t('Skip tour')}</button><span class="sp"></span><button type="button" data-tour="back">${t('Back')}</button><button type="button" data-tour="next" class="primary">${t('Next')}</button></div>`;
  // A real dialog for screen readers and keyboards: focus on "Next", Escape closes it (accessibility check, Nov 30).
  // The tip is its own layer above the dimmed page and the highlighted button, so a big highlight never covers it.
  tip.setAttribute('role', 'dialog');
  tip.setAttribute('aria-modal', 'true');
  tip.querySelector('h3').id = 'tourTitle';
  tip.setAttribute('aria-labelledby', 'tourTitle');
  tip.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  document.body.append(overlay, tip);
  const phone = () => window.matchMedia('(max-width: 599px), (max-height: 479px)').matches;
  function show() {
    const step = steps[i];
    const target = targetOf(step);
    if (!target) { if (i < steps.length - 1) { i++; show(); } else close(); return; }
    target.scrollIntoView({ block: 'center' });
    const r = target.getBoundingClientRect();
    document.querySelectorAll('.tour-highlight').forEach((el) => el.classList.remove('tour-highlight'));
    target.classList.add('tour-highlight');
    tip.querySelector('.tour-count').textContent = t('Step {n} of {total}', { n: i + 1, total: steps.length });
    tip.querySelector('h3').textContent = t(step.title);
    tip.querySelector('.tour-text').textContent = t(step.text);
    tip.querySelector('[data-tour="back"]').style.visibility = i === 0 ? 'hidden' : 'visible';
    tip.querySelector('[data-tour="next"]').textContent = i === steps.length - 1 ? t('Done') : t('Next');
    tip.querySelector('[data-tour="skip"]').style.visibility = i === steps.length - 1 ? 'hidden' : 'visible';
    // A sheet at the bottom; at the top when the button is in the bottom bar (else the sheet covers it, Dec 3 2026).
    if (phone()) { tip.style.top = ''; tip.style.left = ''; tip.classList.add('docked'); tip.classList.toggle('docked-top', r.top > window.innerHeight * 0.6); }
    else {
      tip.classList.remove('docked', 'docked-top');
      const h = tip.offsetHeight || 200, w = tip.offsetWidth || 340;
      // Below the button if it fits, else above it, never off screen.
      const below = r.bottom + 12 + h < window.innerHeight;
      const above = r.top - h - 12 > 0;
      if (!below && !above) { tip.style.top = ''; tip.style.left = ''; tip.classList.add('docked'); } // a big area: a sheet at the bottom
      else {
        tip.style.top = (below ? r.bottom + 12 : r.top - h - 12) + 'px';
        tip.style.left = Math.max(12, Math.min(window.innerWidth - w - 12, r.left)) + 'px';
      }
    }
    tip.querySelector('[data-tour="next"]').focus();
  }
  function close() {
    document.querySelectorAll('.tour-highlight').forEach((el) => el.classList.remove('tour-highlight'));
    overlay.remove();
    tip.remove();
    markDone();
  }
  tip.addEventListener('click', (e) => {
    const a = e.target.closest('[data-tour]')?.dataset.tour;
    if (a === 'skip') close();
    if (a === 'back' && i > 0) { i--; show(); }
    if (a === 'next') { i++; if (i >= steps.length) { close(); setTimeout(offerPractice, 300); } else show(); } // then a small, optional offer to practise (v0.14)
  });
  show();
}
