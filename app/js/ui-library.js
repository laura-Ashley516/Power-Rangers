// "My activities": the client's reusable activities, and every form that adds or edits one.
// Each activity can carry a short checklist of steps, a note, a picture and an optional clock time.
//
// Track: A - Interface

import { DAYS, PERIODS, PERIOD_TIMES, REMINDER_LEAD_MIN, periodOfTime } from './config.js';
import { ctx, commit, change, snapshotUndo, undo } from './context.js';
import { uid, isAppointment } from './store.js';
import { openAppointmentCard } from './ui-appointment.js';
import { $, esc, shape, shapeText, energyLabel, toast, showModal, showPanelModal, closeModal, energyPicker, orderedDays, dayName, currentPeriodIndex } from './ui-kit.js';
import { placeInto, openSplit } from './ui-week.js';
import { iconFor, ICON_CHOICES, drawing } from './icons.js';
import { t, tDay, tPeriod, tPeriodHours, where, clock, nameText } from './i18n.js';

const clone = (x) => JSON.parse(JSON.stringify(x));
const days = () => orderedDays(ctx.state.settings.weekStart);
const box = 'style="width:24px;height:24px"';

// "More" on an activity is a small menu: a tap anywhere else, or on one of its choices, closes it (Dec 3 2026).
if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    document.querySelectorAll('.lib-more[open]').forEach((d) => {
      if (!d.contains(e.target) || e.target.closest('.lib-more-items button')) d.open = false;
    });
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('.lib-more[open]').forEach((d) => { d.open = false; }); });
}
export function renderLibrary() {
  // Every week or not is set on the week's cards (tap a card); an activity used by a weekly one cannot be deleted.
  const weekly = new Set(Object.values(ctx.state.series || {}).map((x) => x.item.activityId));
  // Dec 3 2026: lighter cards. The picture, the name, then energy and length on one line; one clear action
  // ("Add to the week") and the rarer ones (split, edit, delete) folded under "More", so Delete is never the
  // loudest thing on the page.
  const meta = (a) => [`<span class="lib-energy e-${esc(a.energy)}">${shape(a.energy)} ${energyLabel(a.energy)}</span>`, a.duration ? `<span>${a.duration} min</span>` : '', weekly.has(a.id) ? `<span>${t('in your week every week')}</span>` : '', a.steps?.length && ctx.state.settings.showSteps !== false ? `<span>${t('{n} steps', { n: a.steps.length })}</span>` : ''].filter(Boolean).join(' ');
  $('libraryList').innerHTML = ctx.state.library.map((a) => `<article class="library-item ${esc(a.energy)}"><span class="lib-icon e-${esc(a.energy)}" aria-hidden="true">${iconFor(a)}</span><div class="lib-body"><h4>${esc(nameText(a.name))}</h4><p class="lib-meta">${meta(a)}</p>${a.note ? `<p class="lib-note">${esc(a.note)}</p>` : ''}</div><div class="lib-actions"><button class="small primary-soft" data-add-to-schedule="${esc(a.id)}">${t('Add to the week')}</button><details class="lib-more"><summary aria-label="${esc(t('More for {name}', { name: nameText(a.name) }))}"><svg class="i" aria-hidden="true"><use href="#i-more"/></svg><span>${t('More')}</span></summary><div class="lib-more-items"><button class="small" data-edit-library="${esc(a.id)}">${t('Edit')}</button><button class="small" data-split-library="${esc(a.id)}">${t('Split into parts')}</button>${weekly.has(a.id) ? '' : `<button class="small danger" data-delete-library="${esc(a.id)}">${t('Delete')}</button>`}</div></details></div></article>`).join('') || `<p>${t('No activities yet. Create one to get started.')}</p>`;
}

export function scheduleFromLibrary(activityId, day, period, opts) { placeInto('library', activityId, day, period, opts); }

// Day + time of day, and an optional clock time (client feedback, Nov 2026: "add an hour when adding an activity").
// When a time is typed, the time of day follows it (10:30 → Morning).
// How she plans (Settings → How I plan my day, Dec 1 2026): "By time of day" keeps the clock time tucked away
// ("Add a clock time"), "By clock time" asks for it first, "both" shows it as optional (as before v0.13).
const planStyle = () => ctx.state.settings.planStyle || 'both';
export const timeField = (time = '') => {
  const style = planStyle();
  const input = `<input id="fTime" name="time" type="time" step="300" value="${esc(time || '')}">`;
  if (style === 'blocks') return `<details class="field time-more"${time ? ' open' : ''}><summary>${t('Add a clock time')}</summary><label for="fTime" class="sr-only">${t('At')}</label>${input}</details>`;
  return `<div class="field"><label for="fTime">${style === 'times' ? t('At') : t('At (optional)')}</label>${input}</div>`;
};
const whenFields = (day, period, time = '') => {
  const dayF = `<div class="field"><label for="fDay">${t('Day')}</label><select id="fDay" name="day">${days().map((d) => `<option value="${d}" ${d === day ? 'selected' : ''}>${tDay(d)}</option>`).join('')}<option value="">${t('Later this week')}</option></select></div>`;
  const periodF = `<div class="field"><label for="fPeriod">${planStyle() === 'times' ? t('Or time of day') : t('Time of day')}</label><select id="fPeriod" name="period">${PERIODS.map((p) => `<option value="${p}" ${p === period ? 'selected' : ''}>${tPeriodHours(p)}</option>`).join('')}</select></div>`;
  return `<div class="row" style="margin-top:12px">${dayF}${planStyle() === 'times' ? timeField(time) + periodF : periodF + timeField(time)}</div>`;
};
// Typing a time picks the matching time of day.
function wireTime() {
  const ti = $('fTime'), pe = $('fPeriod');
  if (ti && pe) ti.addEventListener('change', () => { const p = periodOfTime(ti.value); if (p) pe.value = p; });
}
const readTime = (fd) => (/^\d{1,2}:\d{2}$/.test(String(fd.get('time') || '')) ? String(fd.get('time')) : '');
// The time of day to use: the one that matches the clock time, else the one chosen.
const periodFor = (fd) => periodOfTime(readTime(fd)) || fd.get('period');

// "Repeat every week": offered when she puts an activity in a day (new activity, quick add); tapping a card changes it later.
const repeatField = (on) => `<div class="setting-row" style="margin-top:12px"><label for="fFixed"><strong>${t('Repeat every week')}</strong><p class="muted">${t('It comes back to the same place every week. You can still move it for one week.')}</p></label><input id="fFixed" name="fixed" type="checkbox" ${on ? 'checked' : ''} ${box}></div>`;

// "Remind me": one big tickbox that says exactly when the reminder comes (client feedback, Nov 30 2026).
// Unticked for a new activity: reminders only where she asks for one (Dec 1 2026). Always REMINDER_LEAD_MIN (30) minutes before: the set time, or the start of the
// time of day when there is no set time.
const remindField = (on) => `<label class="remind-tick" for="fReminder"><input id="fReminder" name="reminder" type="checkbox" ${on ? 'checked' : ''}><span class="remind-box" aria-hidden="true"></span><span><strong>${t('Remind me')}</strong><span class="remind-when" id="remindWhen"></span></span></label>`;
const minToHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export function remindWhenText(on, time, period) {
  if (!on) return t('No reminder for this activity.');
  const start = /^\d{1,2}:\d{2}$/.test(time || '') ? Number(time.split(':')[0]) * 60 + Number(time.split(':')[1]) : (PERIOD_TIMES[period] ? PERIOD_TIMES[period].start * 60 : null);
  if (start === null) return t('{n} minutes before it starts.', { n: REMINDER_LEAD_MIN });
  return t('At {time}, {n} minutes before.', { time: clock(minToHHMM(Math.max(0, start - REMINDER_LEAD_MIN))), n: REMINDER_LEAD_MIN });
}
// Keeps the sentence under "Remind me" right while she changes the time or the time of day.
function wireRemind() {
  const box = $('fReminder'), out = $('remindWhen');
  if (!box || !out) return;
  const update = () => { out.textContent = remindWhenText(box.checked, $('fTime')?.value || '', $('fPeriod')?.value || ''); };
  [box, $('fTime'), $('fPeriod')].forEach((el) => el?.addEventListener('change', update));
  $('fTime')?.addEventListener('input', update);
  update();
}

// A picture for the activity: chosen from the name, or one she taps.
const iconField = (a) => {
  const current = a.icon || '';
  return `<fieldset class="field icon-field"><legend>${t('Picture')}</legend><div class="icon-options"><label title="${esc(t('Chosen from the name'))}"><input type="radio" name="icon" value="" ${current ? '' : 'checked'}><span class="icon-auto">${t('Auto')}</span></label>${ICON_CHOICES.map((i) => `<label><input type="radio" name="icon" value="${i}" ${current === i ? 'checked' : ''} aria-label="${i}"><span>${drawing(i)}</span></label>`).join('')}</div></fieldset>`;
};

// "Steps to remember" only when she turned it on (Settings); steps already written are kept either way.
// At most 5 short steps (research: some people hold only one to three things at once, W3C COGA 2.2).
export const MAX_STEPS = 5;
const stepsField = (a) => (ctx.state.settings.showSteps === false ? ''
  : `<div class="field" style="margin-top:12px"><label for="fSteps">${t('Steps to remember (optional, one per line)')}</label><textarea id="fSteps" name="steps" rows="3" placeholder="${esc(t('e.g. Health card\nList of questions'))}">${esc((a.steps || []).join('\n'))}</textarea><span class="hint">${t('Up to 5 short steps. Shown under the activity in One day and on paper.')}</span></div>`);
const detailFields = (a) => `<div class="row" style="margin-top:12px"><div class="field"><label for="fDuration">${t('About how long (minutes)')}</label><input id="fDuration" name="duration" type="number" min="5" max="600" step="5" value="${a.duration || 30}"></div></div>
  ${stepsField(a)}
  <div class="field" style="margin-top:12px"><label for="fNote">${t('Note (optional)')}</label><input id="fNote" name="note" maxlength="120" value="${esc(a.note || '')}"></div>
  <div style="margin-top:12px">${iconField(a)}</div>
  <div class="setting-row"><label for="fAppointment"><strong>${t('Appointment')}</strong><p class="muted">${t('Adds an appointment card: questions to ask and what to bring.')}</p></label><input id="fAppointment" name="appointment" type="checkbox" ${a.appointment ? 'checked' : ''} ${box}></div>
  <div class="setting-row"><label for="fQuiet"><strong>${t('Quiet time')}</strong><p class="muted">${t('No reminder sound during it.')}</p></label><input id="fQuiet" name="quiet" type="checkbox" ${a.quiet ? 'checked' : ''} ${box}></div>`;

const readDetails = (fd) => ({
  duration: Math.max(5, Number(fd.get('duration') || 30)),
  ...(fd.has('steps') ? { steps: String(fd.get('steps') || '').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, MAX_STEPS) } : {}),
  note: String(fd.get('note') || '').trim(),
  reminder: fd.has('reminder'),
  appointment: fd.has('appointment'),
  quiet: fd.has('quiet'),
  icon: String(fd.get('icon') || ''),
});

export function activityForm(existing = null) {
  const a = existing || { name: '', energy: 'green', duration: 30, fixed: false, reminder: false, steps: [] }; // "Remind me" unticked until she chooses (Dec 1 2026)
  showModal(existing ? t('Edit activity') : t('New activity'), `
    <div class="field"><label for="fName">${t('Name')}</label><input id="fName" name="name" required maxlength="60" value="${esc(a.name)}" placeholder="${esc(t('e.g. Medical appointment'))}"></div>
    <div style="margin-top:12px">${energyPicker('energy', a.energy)}</div>
    ${remindField(a.reminder !== false)}
    ${detailFields(a)}`, (fd) => {
    const name = String(fd.get('name') || '').trim();
    if (!name) { toast(t('Please write a name.')); return false; }
    const next = { steps: [], ...(existing || {}), id: existing?.id || uid(), name, energy: fd.get('energy') || 'green', ...readDetails(fd) };
    const state = clone(ctx.state);
    if (existing) {
      state.library = state.library.map((x) => (x.id === existing.id ? next : x));
      // Copies follow the change (their own part names stay): this week, the weeks planned ahead, the weekly ones.
      const follow = (s) => {
        if (s.activityId !== existing.id) return;
        if (s.name === existing.name) s.name = next.name;
        Object.assign(s, { energy: next.energy, duration: next.duration, reminder: next.reminder, steps: next.steps, note: next.note, appointment: next.appointment, quiet: next.quiet, icon: next.icon });
      };
      const later = Object.keys(state.weeks || {}).filter((k) => k > (state.shownWeek || ''));
      [state.schedule, ...later.map((k) => state.weeks[k])].forEach((w) => DAYS.forEach((d) => PERIODS.forEach((p) => w[d][p].forEach(follow))));
      Object.values(state.series || {}).forEach((x) => follow(x.item));
    } else state.library.push(next);
    snapshotUndo();
    commit(state);
    toast(existing ? t('Activity updated.') : t('Activity added to My activities. Drag it onto a day.'), 8000, { label: t('Undo'), run: undo });
  });
  wireRemind();
}

// "New activity" from the week: create it and put it in a day (or in Later this week) in one step.
// "New activity" asks how (round 4, Dec 1 2026): type it, say it, or from a photo. The photo tool lives here
// because she thinks "I want to add this card", not "I want the photo tool".
export function openAddChooser() {
  const way = (k, icon, title, sub) => `<button type="button" class="way" data-way="${k}"><svg class="i" aria-hidden="true"><use href="#${icon}"/></svg><span>${title}</span><small>${sub}</small></button>`;
  const modal = showPanelModal(t('Add an activity'), `<div class="ways">${way('type', 'i-pen', t('Type it'), t('Write the name and pick a day'))}${way('say', 'i-mic', t('Say it'), t('For example: physio on Thursday at 3'))}${way('photo', 'i-photo', t('From a photo'), t('An appointment card or a paper schedule'))}</div><div class="modal-actions"><button type="button" id="wayClose">${t('Cancel')}</button></div>`);
  $('wayClose').onclick = closeModal;
  modal.querySelectorAll('[data-way]').forEach((b) => (b.onclick = () => {
    closeModal();
    const k = b.dataset.way;
    if (k === 'type') createAndScheduleActivity();
    if (k === 'say') document.dispatchEvent(new CustomEvent('pwr:voice'));
    if (k === 'photo') document.dispatchEvent(new CustomEvent('pwr:photo'));
  }));
  modal.querySelector('[data-way]')?.focus({ preventScroll: true });
}

// Where a new activity goes first (review Dec 2: it always said Sunday morning, a day that may be over):
// the day open in One day, or today and the time of day now on this week, or the first day of another week.
function defaultWhen() {
  const list = days();
  const today = dayName(new Date());
  const pi = Math.min(2, Math.max(0, currentPeriodIndex(new Date())));
  const day = ctx.state.settings.layout === 'day' && ctx.dayShown && list.includes(ctx.dayShown) ? ctx.dayShown
    : ctx.weekOffset === 0 ? today : list[0];
  return [day, day === today && ctx.weekOffset === 0 ? PERIODS[pi] : 'Morning'];
}

export function createAndScheduleActivity(day = defaultWhen()[0], period = defaultWhen()[1]) {
  showModal(t('New activity'), `
    <div class="field"><label for="fName">${t('Name')}</label><input id="fName" name="name" required maxlength="60" placeholder="${esc(t('e.g. Water the plants'))}"></div>
    <div style="margin-top:12px">${energyPicker('energy', 'green')}</div>
    ${whenFields(day, period)}
    ${repeatField(false)}
    ${remindField(false)}
    <details style="margin-top:10px"><summary style="cursor:pointer;font-weight:700;padding:6px 0">${ctx.state.settings.showSteps === false ? t('More (length, picture, note)') : t('More (length, steps, picture, note)')}</summary>${detailFields({ reminder: false })}</details>`, (fd) => {
    const name = String(fd.get('name') || '').trim();
    if (!name) { toast(t('Please write a name.')); return false; }
    if (fd.has('fixed') && !fd.get('day')) { toast(t('Choose a day for an activity that repeats every week.')); return false; }
    // It also goes in "My activities", so she can drag it into another day later.
    const activity = { id: uid(), name, energy: fd.get('energy') || 'green', fixed: false, steps: [], ...readDetails(fd) };
    const time = readTime(fd);
    const item = { ...activity, id: uid(), activityId: activity.id, ...(time ? { time } : {}) };
    if (!fd.get('day')) {
      commit({ ...ctx.state, library: [...ctx.state.library, activity] });
      change({ type: 'addLeftover', item });
    } else change({ type: 'add', day: fd.get('day'), period: periodFor(fd), libraryItem: activity, item, everyWeek: fd.has('fixed') });
  }, { submitLabel: t('Add') });
  wireTime();
  wireRemind();
}

// Tap on an empty part of a block: pick one of her activities for it (2 taps), with an optional time.
export function openQuickAdd(day, period) {
  showModal(t('Add to {day} · {period}', { day: tDay(day), period: tPeriod(period) }), `<div class="field"><label for="quickActivity">${t('Choose an activity')}</label><select name="activityId" id="quickActivity" required size="8" style="min-height:280px">${ctx.state.library.map((a, i) => `<option value="${a.id}" ${i === 0 ? 'selected' : ''}>${shapeText(a.energy)} ${esc(a.name)} — ${energyLabel(a.energy)}</option>`).join('')}</select></div>
    <div class="row" style="margin-top:12px">${timeField()}</div>
    ${repeatField(false)}<p class="muted" style="margin-top:8px;font-size:.85em">${t('Not in the list?')} <button type="button" class="small" id="quickNew">＋ ${t('New activity')}</button></p>`, (fd) => {
    const time = readTime(fd);
    scheduleFromLibrary(fd.get('activityId'), day, periodOfTime(time) || period, { everyWeek: fd.has('fixed'), time });
  }, { submitLabel: t('Add') });
  $('quickNew').onclick = () => createAndScheduleActivity(day, period);
}

// Tap on a card in the week: change it (the tap alternative to dragging). Client feedback, Nov 4 2026:
// say clearly if it comes every week, change its colour (energy), and make "this week only" or "every week"
// clear when moving or removing a weekly one. Everything is done in one Save, with one Undo.
// Nov 2026: a clock time, and "Split into parts" right here (splitting easy to find).
export function openCardMenu(id) {
  const found = (() => { for (const d of DAYS) for (const p of PERIODS) { const a = ctx.state.schedule[d][p].find((x) => x.id === id); if (a) return { a, d, p }; } return null; })();
  if (!found) return;
  const { a, d, p } = found;
  const usual = a.seriesId ? ctx.state.series?.[a.seriesId] : null;
  const weekly = !!usual;
  showModal(`<span class="title-icon e-${esc(a.energy)}" aria-hidden="true">${iconFor(a)}</span> ${shape(a.energy)} ${esc(nameText(a.name))}`, `<p class="muted">${esc(where(d, p))}${a.time ? ` · ${esc(clock(a.time))}` : ''}${weekly && (usual.day !== d || usual.period !== p) ? ` · ${t('this week only (usually {where})', { where: where(usual.day, usual.period) })}` : ''}</p>${a.steps?.length && ctx.state.settings.showSteps !== false ? `<p style="margin-top:6px">${t('Steps to remember')}: ${a.steps.map(esc).join(' · ')}</p>` : ''}
    <div class="row" style="margin:10px 0 4px">${isAppointment(a, ctx.state.library) ? `<button type="button" class="primary" id="openApCard">${t('Appointment card: questions and what to bring')}</button>` : ''}<button type="button" id="splitCard">${t('Split into parts')}</button></div>
    <div class="setting-row"><label for="fWeekly"><strong>${t('Every week')}</strong><p class="muted">${weekly ? t('On: it comes back every week on {where}. Untick to keep it only this week.', { where: where(usual.day, usual.period) }) : t('Off: only this week. Tick to repeat it every week in this place.')}</p></label><input id="fWeekly" name="weekly" type="checkbox" ${weekly ? 'checked' : ''} ${box}></div>
    <div style="margin-top:12px">${energyPicker('energy', a.energy, t('Energy and colour'))}</div>
    ${whenFields(d, p, a.time)}
    ${remindField(a.reminder !== false)}
    ${weekly ? `<fieldset class="field scope-options"><legend>${t('A new day, time or colour is for')}</legend><label><input type="radio" name="scope" value="week" checked><span>${t('This week only')}</span></label><label><input type="radio" name="scope" value="every"><span>${t('Every week from now on')}</span></label></fieldset>` : ''}
    <div class="row" style="margin-top:16px">${weekly
      ? `<button type="button" id="removeWeek">${t('Remove this week only')}</button><button type="button" class="danger" id="removeEvery">${t('Remove every week')}</button>`
      : `<button type="button" class="danger" id="removeCard">${t('Remove from the week')}</button>`}</div>`, (fd) => {
    const keepWeekly = fd.has('weekly');
    const every = weekly && keepWeekly && fd.get('scope') === 'every';
    const time = readTime(fd);
    const toDay = fd.get('day'), toPeriod = periodFor(fd), energy = fd.get('energy');
    const changes = [];
    if (weekly && !keepWeekly) changes.push({ type: 'setWeekly', id, on: false });
    if (!toDay) changes.push({ type: 'park', id });
    else if (toDay !== d || toPeriod !== p) changes.push({ type: 'move', id, toDay, toPeriod, everyWeek: every, time });
    // Moved here this week only, and now "every week": this becomes its usual place.
    else if (every && (usual.day !== d || usual.period !== p)) changes.push({ type: 'move', id, toDay: d, toPeriod: p, everyWeek: true });
    if (energy && energy !== a.energy) changes.push({ type: 'update', id, fields: { energy }, everyWeek: every });
    if (toDay && (toDay === d && toPeriod === p) && time !== (a.time || '')) changes.push({ type: 'update', id, fields: { time: time || null }, everyWeek: every });
    if (fd.has('reminder') !== (a.reminder !== false)) changes.push({ type: 'update', id, fields: { reminder: fd.has('reminder') }, everyWeek: weekly && keepWeekly });
    if (!weekly && keepWeekly && toDay) changes.push({ type: 'setWeekly', id, on: true });
    if (!weekly && keepWeekly && !toDay) { toast(t('Choose a day for an activity that comes every week.')); return false; }
    if (changes.length) change(changes.length === 1 ? changes[0] : { type: 'batch', changes });
  }, { submitLabel: t('Save') });
  wireTime();
  wireRemind();
  const ap = $('openApCard');
  if (ap) ap.onclick = () => { closeModal(); openAppointmentCard(id); };
  $('splitCard').onclick = () => { closeModal(); openSplit({ cardId: id }); };
  const rc = $('removeCard');
  if (rc) rc.onclick = () => { closeModal(); change({ type: 'remove', id }); };
  const rw = $('removeWeek');
  if (rw) rw.onclick = () => { closeModal(); change({ type: 'remove', id }); };
  const re = $('removeEvery');
  if (re) re.onclick = () => { closeModal(); change({ type: 'remove', id, everyWeek: true }); };
}

// Clicks inside the library list. Returns true when handled.
export function handleLibraryClick(e) {
  const add = e.target.closest('[data-add-to-schedule]');
  if (add) {
    const a = ctx.state.library.find((x) => x.id === add.dataset.addToSchedule);
    if (a) {
      showModal(t('Add {name} to the week', { name: esc(nameText(a.name)) }), whenFields(days()[0], 'Morning') + repeatField(false), (fd) => {
        if (!fd.get('day')) change({ type: 'addLeftover', item: { ...a, fixed: false, id: uid(), activityId: a.id } });
        else scheduleFromLibrary(a.id, fd.get('day'), periodFor(fd), { everyWeek: fd.has('fixed'), time: readTime(fd) });
      }, { submitLabel: t('Add') });
      wireTime();
    }
    return true;
  }
  const split = e.target.closest('[data-split-library]');
  if (split) { openSplit({ activityId: split.dataset.splitLibrary }); return true; }
  const edit = e.target.closest('[data-edit-library]');
  if (edit) { activityForm(ctx.state.library.find((a) => a.id === edit.dataset.editLibrary)); return true; }
  const del = e.target.closest('[data-delete-library]');
  if (del) {
    const a = ctx.state.library.find((x) => x.id === del.dataset.deleteLibrary);
    if (a && confirm(t('Delete “{name}” from My activities? It stays in the days where it is already planned.', { name: a.name }))) {
      snapshotUndo();
      commit({ ...ctx.state, library: ctx.state.library.filter((x) => x.id !== a.id) });
      toast(t('Activity deleted from My activities.'), 8000, { label: t('Undo'), run: undo });
    }
    return true;
  }
  return false;
}

// Settings → Quiet times: one switch per activity (church, music lesson… by default).
export function renderQuietSettings() {
  const el = $('quietList');
  if (!el) return;
  el.innerHTML = ctx.state.library.filter((a) => a.energy !== 'rest').map((a) => `<label class="quiet-row"><input type="checkbox" data-quiet="${esc(a.id)}" ${a.quiet ? 'checked' : ''}><span>${shape(a.energy)} ${esc(a.name)}</span></label>`).join('');
}

export function toggleQuiet(id, on) {
  const state = clone(ctx.state);
  state.library = state.library.map((a) => (a.id === id ? { ...a, quiet: on } : a));
  // Activities already in the week follow the library unless they were changed one by one.
  DAYS.forEach((d) => PERIODS.forEach((p) => state.schedule[d][p].forEach((s) => { if (s.activityId === id) s.quiet = on; })));
  commit(state);
  const a = state.library.find((x) => x.id === id);
  toast(on ? t('{name}: quiet time. Sync the device to send it.', { name: a.name }) : t('{name}: reminders as usual.', { name: a.name }));
}
