// Reminders in the planner (Dec 1 2026: the device's vibration motor is dropped, so reminders are shown by the
// planner itself; no SMS).
//
// - Only for activities where she ticked "Remind me" (a new activity starts unticked: she chooses).
// - REMINDER_LEAD_MIN (30) minutes before: before the activity's clock time, or before its time of day
//   (Morning 9:00, Afternoon 13:00, Evening 18:00) when it has none.
// - ONE reminder on screen at a time, never a pile: a newer one takes the place of an older one. It goes away when
//   she presses "OK", or by itself 30 minutes after it appeared (by then the activity has started). Team decision;
//   W3C COGA warns against content that times out, so it stays long enough to be seen, and nothing is lost: the
//   activity is still in the week.
// - A soft sound with it (Settings → Reminders → Sound), never during a quiet activity. iPads play sound only after
//   a first tap in the planner, so the first tap prepares it.
// - A calm banner at the top of the planner, one "OK" button; it never blocks anything.
// Limits (docs/research-p3.md): a web app only runs while it is open. Reminders while the planner is closed would
// need a push server (iPadOS 16.4+, Home Screen app).
//
// Track: A - Interface

import { ctx } from './context.js';
import { remindersFor, remindersOnIpad } from './rules.js';
import { REMINDER_LEAD_MIN } from './config.js';
import { $, esc, dayName, dateKey } from './ui-kit.js';
import { scheduleFor } from './ui-week.js';
import { iconFor } from './icons.js';
import { t, tPeriod, clock, nameText } from './i18n.js';

export const SHOW_FOR_MIN = 30; // a reminder goes away by itself after this long

const SEEN_KEY = 'pwr-reminders-seen';
const seen = () => { try { return JSON.parse(localStorage.getItem(SEEN_KEY)) || {}; } catch (e) { return {}; } };
const markSeen = (id) => {
  const s = seen();
  const today = dateKey(new Date());
  Object.keys(s).forEach((k) => { if (!k.startsWith(today)) delete s[k]; }); // keep only today's
  s[id] = 1;
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(s)); } catch (e) { /* */ }
};

const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

let shown = null; // { r, at }

// A soft two-note sound (no file to download). Made on the first tap: iPads play sound only after one.
let sound = null;
const prepareSound = () => {
  // Dec 3 2026: every tap wakes the sound up again. iPadOS pauses it when the screen locks, and before, it stayed
  // silent for the rest of the visit.
  if (sound) { if (sound.state !== 'running' && sound.state !== 'closed') sound.resume().catch(() => {}); return; }
  try { const AC = window.AudioContext || window.webkitAudioContext; sound = new AC(); sound.resume().catch(() => {}); } catch (e) { sound = null; }
};
['touchend', 'click', 'keydown'].forEach((type) => document.addEventListener(type, prepareSound, { capture: true, passive: true }));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && sound) prepareSound(); });
function chime() {
  if (!sound || sound.state !== 'running') return;
  const now = sound.currentTime;
  [[660, 0], [880, 0.35]].forEach(([f, d]) => {
    const o = sound.createOscillator(), g = sound.createGain();
    o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, now + d);
    g.gain.exponentialRampToValueAtTime(0.18, now + d + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, now + d + 0.9);
    o.connect(g).connect(sound.destination);
    o.start(now + d); o.stop(now + d + 1);
  });
}

const BELL = '<svg class="i" aria-hidden="true"><use href="#i-bell"/></svg>';
function show(r, { ring = true, at = Date.now() } = {}) {
  const el = $('reminderBanner');
  if (!el) return;
  shown = { r, at };
  const when = r.time ? clock(r.time) : `${tPeriod(r.period).toLowerCase()} (${clock(hhmm(r.start))})`;
  el.innerHTML = `<div class="reminder"><span class="reminder-bell">${BELL}</span><div class="reminder-text"><strong>${esc(t('Coming up: {when}', { when }))}</strong><div class="reminder-items">${r.items.map((a) => `<span class="rem-item"><span class="rem-icon e-${esc(a.energy)}">${iconFor(a)}</span> ${esc(nameText(a.name))}</span>`).join('')}</div></div><button type="button" class="primary" id="reminderOk">${t('OK')}</button></div>`;
  $('reminderOk').onclick = () => { hide(); checkReminders(); };
  if (ring && !r.quiet && ctx.state.settings.reminderSound !== false) chime();
}
function hide() {
  if (shown) markSeen(dateKey(new Date()) + ':' + shown.r.id);
  shown = null;
  const el = $('reminderBanner');
  if (el) el.innerHTML = '';
}

// iPad reminders on? (rule in rules.js: her choice, else on until a reminder device has been synced)
export const appRemindersOn = (state = ctx.state) => remindersOnIpad(state);

export function checkReminders() {
  const el = $('reminderBanner');
  if (!el) return;
  if (!appRemindersOn()) { if (shown) { shown = null; el.innerHTML = ''; } return; }
  // Gone by itself 30 minutes after it appeared.
  if (shown && Date.now() - shown.at >= SHOW_FOR_MIN * 60000) hide();
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  const today = dateKey(now);
  const done = seen();
  const due = remindersFor(scheduleFor(0), dayName(now), ctx.state.library, REMINDER_LEAD_MIN)
    .filter((r) => mins >= r.at && mins < r.start && !done[today + ':' + r.id]);
  const latest = due[due.length - 1];
  if (!latest || latest.id === shown?.r.id) return;
  // Older ones that are still due are let go: only the newest is shown, so they never pile up.
  due.slice(0, -1).forEach((r) => markSeen(today + ':' + r.id));
  if (shown) markSeen(today + ':' + shown.r.id);
  show(latest);
}

// Draw the banner again (e.g. after the language changed), without sound.
export function redrawReminder() { if (shown) show(shown.r, { ring: false, at: shown.at }); }

export function startReminders() {
  checkReminders();
  setInterval(checkReminders, 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkReminders(); });
}
