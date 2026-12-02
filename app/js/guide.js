// Help: short answers, one card per topic, each with its picture (Help screen and printable).
// Research: about 1 in 3 people needed more than one training session with a new memory aid, and a printed quick
// guide helps (Ramirez-Hernandez 2022). W3C COGA: help from any point, plain words, one idea at a time.
// v0.13 (Dec 1 2026): rewritten to match the planner as it is now (no "at the bottom" or reminder-device steps that
// were out of date), reminders by choice, energy in words, "Steps to remember" only when it is on.
//
// Track: A - Interface

import { ctx } from './context.js';
import { $, esc, shape } from './ui-kit.js';
import { t } from './i18n.js';
import { homeScreenHtml } from './tutorial.js';

const icon = (id) => `<svg class="i" aria-hidden="true"><use href="#${id}"/></svg>`;

export const guideSteps = () => [
  { icon: 'i-cal', title: t('Your week.'), text: t('Each day has Morning, Afternoon and Evening. “Whole week | One day” at the top changes the view. On a phone, the days are a list, starting today.') },
  { icon: 'i-plus', title: t('Add an activity.'), text: t('Press “New activity”. Or drag one of “My activities” into a day (with a finger: press for a moment, then move), or tap it, then tap where it goes.') },
  { icon: 'i-pen', title: t('Change, move or remove.'), text: t('Tap an activity: choose a new day or time, split it into smaller parts, or remove it. To have it every week, tick “Every week”.') },
  { icon: 'i-undo', title: t('Undo.'), text: t('“Undo”, at the top, puts back your last change. You cannot break anything.') },
  { icon: 'i-bolt', title: t('Energy.'), text: t('Circle = easy, triangle = moderate, star = high, pause = rest. The bar under a day fills up as the day gets busier. Your energy level (Settings) is how much fits in one day.'), shapes: true },
  { icon: 'i-bell', title: t('Reminders.'), text: t('Tick “Remind me” on an activity. The reminder shows 30 minutes before, while the planner is open. Press OK and it goes away.') },
  ...(ctx.state?.settings.showSteps !== false ? [{ icon: 'i-check', title: t('Steps to remember.'), text: t('A short list under an activity, for example what to bring. You see it in One day and on paper. Settings turns it on or off.') }] : []),
  { icon: 'i-search', title: t('Find.'), text: t('Not sure how to do something? Tap “Find”, then choose, or type what you want in your own words.') },
  { icon: 'i-mic', title: t('Voice note and photo.'), text: t('“Voice note”: say what to change. “From a photo”: a picture of an appointment card. Nothing changes until you say yes.') },
  { icon: 'i-print', title: t('Paper.'), text: t('“Print”, at the top, prints the week. In One day, “Print this day” prints one day in big letters.') },
];

// "Allow microphone?" every time (client feedback, Nov 30 2026). A website cannot ask for "always allow": only
// Safari's own settings can. Home Screen apps have no such setting yet (WebKit bugs 327237, 280394), so there the
// planner asks once per opening (one shared microphone, voice/mic.js).
export const micHelpSteps = () => [
  { title: t('In Safari: stop the question for good.'), text: t('Tap “aA” at the left of the address bar → Website Settings → Microphone → Allow. Safari stops asking for the planner.') },
  { title: t('Or for every website.'), text: t('iPad Settings → Apps → Safari → Microphone → Allow.') },
  { title: t('From the Home Screen icon.'), text: t('The iPad asks once each time you open the planner. Tap “Allow”. Apple does not let Home Screen apps remember it yet.') },
  { title: t('Tapped “Don’t Allow” by mistake?'), text: t('Close the planner completely (swipe it up from the app switcher) and open it again, then tap “Allow”.') },
  { title: t('Turn listening off.'), text: t('While listening is on, the switch at the top turns it off in one tap.') },
];

export function renderGuide() {
  const el = $('guideSteps');
  if (el) {
    el.innerHTML = guideSteps().map((g) => `<article class="guide-card"><span class="guide-icon">${icon(g.icon)}</span><div><h3>${esc(g.title.replace(/\.$/, ''))}</h3><p>${esc(g.text)}</p>${g.shapes ? `<p class="guide-shapes" aria-hidden="true">${['green', 'yellow', 'red', 'rest'].map((e) => `<span class="e-${e}">${shape(e)}</span>`).join('')}</p><button type="button" class="small" data-energy-level>${t('My energy level')}</button>` : ''}</div></article>`).join('');
  }
  const home = $('homeScreenHelp');
  if (home) { const h = homeScreenHtml(); home.innerHTML = h; home.classList.toggle('hidden', !h); }
  const mic = $('micHelp');
  if (mic) mic.innerHTML = `<summary><h3>${esc(t('The “Allow microphone?” question'))}</h3></summary><ol class="guide-steps">${micHelpSteps().map((g) => `<li><div><strong>${esc(g.title)}</strong>${esc(g.text)}</div></li>`).join('')}</ol>`;
}
