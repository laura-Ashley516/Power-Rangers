// Printable schedule: the whole week (a table: days across, Morning / Afternoon / Evening down),
// one day (bigger text, e.g. "Print tomorrow" for the fridge or the pocket), or the one-page guide.
// The client is "a paper person" with a colour printer: paper stays a first-class output. The print layout is its own hidden block (#printArea), kept up to date
// after every change, so printing never depends on how the screen looks.
// Uses the browser's print (iPad: share sheet → Print). Styles: css/styles.css (@media print).
//
// Track: A - Interface

import { DAYS, PERIODS } from './config.js';
import { ctx } from './context.js';
import { $, esc, shape, energyLabel, orderedDays, toast } from './ui-kit.js';
import { guideSteps } from './guide.js';
import { weekStart, formatShortDate, dateForDay, formatLongDate, dayWord } from './ui-week.js';
import { checkDay, sortByTime } from './rules.js';
import { iconFor } from './icons.js';
import { t, tDay, tPeriod, periodHours, fmtDate, clock, nameText } from './i18n.js';

const printedOn = () => fmtDate(new Date(), { month: 'short', day: 'numeric', year: 'numeric' });

// Printing one day: with the activity's picture too (the One day view on paper).
function activity(a, big = false) {
  const steps = a.steps?.length && ctx.state.settings.showSteps !== false ? `<br><small>☐ ${a.steps.map(esc).join(' ☐ ')}</small>` : '';
  return `<div class="p-act ${a.energy}">${big ? `<span class="p-icon">${iconFor(a)}</span> ` : ''}<span class="p-shape">${shape(a.energy)}</span> ${a.time ? `<b>${esc(clock(a.time))}</b> ` : ''}${esc(nameText(a.name))}${a.fixed ? ` <span class="p-lock">(${t('every week')})</span>` : ''}${steps}</div>`;
}

function legend() {
  return `<div class="p-legend">${['green', 'yellow', 'red', 'rest'].map((e) => `<span class="p-act ${e}"><span class="p-shape">${shape(e)}</span> ${energyLabel(e)}</span>`).join('')}<span class="p-printed">${t('Printed {date}', { date: printedOn() })}</span></div>`;
}

function weekTable() {
  const monday = weekStart();
  const sunday = new Date(monday);
  sunday.setDate(sunday.getDate() + 6);
  const DAYS = orderedDays(ctx.state.settings.weekStart);
  const head = DAYS.map((d, i) => {
    const date = new Date(monday);
    date.setDate(monday.getDate() + i);
    // The day's energy bar as a traffic light on paper too (client: the printed colours must read as green, yellow, red).
    const c = checkDay(ctx.state.schedule, d);
    const ratio = Math.min(1, c.load / c.limit);
    const cls = c.over ? 'over' : ratio > 0.6 ? 'mid' : '';
    return `<th>${tDay(d)}<br><small>${formatShortDate(date)}</small><div class="p-bar ${cls}" title="${esc(dayWord(c))}"><i style="width:${Math.round(ratio * 100)}%"></i></div></th>`;
  }).join('');
  const rows = PERIODS.map((p) => `<tr><th class="p-period">${tPeriod(p)}<small class="p-hours">${periodHours(p)}</small></th>${DAYS.map((d) => `<td>${sortByTime(ctx.state.schedule[d][p] || []).map(activity).join('')}</td>`).join('')}</tr>`).join('');
  const later = (ctx.state.leftovers || []).length ? `<p style="margin-top:6px"><b>${t('Later this week:')}</b> ${ctx.state.leftovers.map((a) => `${shape(a.energy)} ${esc(nameText(a.name))}`).join(' · ')}</p>` : '';
  return `<section class="print-week"><h1>${t('My week')} · ${formatShortDate(monday)} – ${formatShortDate(sunday)}</h1><table class="p-table"><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table>${later}${legend()}</section>`;
}

let dayToPrint = null;
function dayTable() {
  const day = dayToPrint || 'Monday';
  const rows = PERIODS.map((p) => {
    const list = ctx.state.schedule[day][p] || [];
    return `<tr><th class="p-period">${tPeriod(p)}<small class="p-hours">${periodHours(p)}</small></th><td>${list.length ? sortByTime(list).map((a) => activity(a, true)).join('') : `<span class="p-empty">${t('Free')}</span>`}</td></tr>`;
  }).join('');
  return `<section class="print-day"><h1>${esc(formatLongDate(dateForDay(day)))}</h1><table class="p-table p-day"><tbody>${rows}</tbody></table>${legend()}</section>`;
}

function guidePage() {
  return `<section class="print-guide"><h1>${t('How to use My Week, My Way')}</h1><ol>${guideSteps().map((g) => `<li><b>${esc(g.title)}</b> ${esc(g.text)}</li>`).join('')}</ol></section>`;
}

// Appointment card, pocket size, large letters: questions with space for answers, what to bring.
let cardId = null;
function appointmentCard() {
  if (!cardId) return '';
  let found = null;
  for (const d of DAYS) for (const p of PERIODS) { const a = ctx.state.schedule[d][p].find((x) => x.id === cardId); if (a) found = { a, d, p }; }
  if (!found) return '';
  const { a, d, p } = found;
  const qs = (a.questions || []).map((q) => `<li>${esc(q)}<div class="p-answer"></div></li>`).join('');
  const bring = (a.steps || []).map((s) => `<li>☐ ${esc(s)}</li>`).join('');
  return `<section class="print-card"><h1>${esc(nameText(a.name))}</h1><p class="p-when">${esc(formatLongDate(dateForDay(d)))} · ${tPeriod(p)}${a.time ? ` · ${esc(clock(a.time))}` : ''}</p>${qs ? `<h2>${t('Questions to ask')}</h2><ol>${qs}</ol>` : ''}${bring ? `<h2>${t('Bring')}</h2><ul>${bring}</ul>` : ''}<h2>${t('What was said')}</h2><div class="p-answer tall"></div></section>`;
}

export function renderPrintArea() {
  const el = $('printArea');
  if (el) el.innerHTML = weekTable() + dayTable() + guidePage() + appointmentCard();
}

// Dec 3 2026 (phones): the print window opens inside the tap itself. Before, it opened 50 ms later, and iPhone
// Safari blocks a print that does not come straight from a tap ("blocked from automatically printing"). A Home Screen
// app on some iPhones cannot print at all: when no print window shows, a message says how to print from Safari.
let printOpened = false;
window.addEventListener('beforeprint', () => { printOpened = true; });
function print(mode) {
  renderPrintArea();
  document.body.classList.remove('printing-day', 'printing-week', 'printing-guide', 'printing-card');
  document.body.classList.add('printing-' + mode);
  printOpened = false;
  try { window.print(); } catch (e) { /* shown below */ }
  setTimeout(() => {
    if (printOpened || typeof window.print !== 'function') return;
    // Only in a Home Screen app (no Safari toolbar there); in Safari the print sheet may open without telling the page.
    const homeScreen = navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches;
    if (homeScreen) toast(t('Printing does not open from the Home Screen app on some phones. Open the planner in Safari, then Share → Print.'), 9000);
  }, 1500);
}

export const printWeek = () => print('week');
export const printDay = (day = null) => { dayToPrint = typeof day === 'string' ? day : null; print('day'); };
export const printGuide = () => print('guide');
export const printAppointment = (id) => { cardId = id; print('card'); };

window.addEventListener('afterprint', () => { dayToPrint = null; cardId = null; document.body.classList.remove('printing-day', 'printing-week', 'printing-guide', 'printing-card'); });
