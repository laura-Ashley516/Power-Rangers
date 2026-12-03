// Run with:  node app/tests/run.js   (Node 18+; no packages needed)
// Checks the energy rules, the parser against tests/sentences.js, and the device backup lines.

import { DAYS, PERIODS } from '../js/config.js';
import { fresh, exampleWeek, starterLibrary, sampleWeek, scheduleToLines, linesToSchedule, emptySchedule, migrate, isAppointment, isQuiet, quietLines, load, save, safetyCopies, keepSafetyCopy, readSafetyCopy } from '../js/store.js';
import { APP_VERSION } from '../js/config.js';
import { checkDay, applyChange, findItem, suggestBalance, splitChanges, daySignature, openWeek, weekFromSeries } from '../js/rules.js';
import { parse } from '../js/voice/parser.js';
import { SENTENCES, NOW } from './sentences.js';
import { CLIENT_SENTENCES } from './sentences-client.js';
import { FakeTransport, DeviceLink, splitMessage, deviceError, SD_PROBLEM } from '../js/device.js';
import { wavInfo, encodeImaAdpcmWav, toPlayableWav, louderGain, louder } from '../js/voice/wav.js';
import { readFileSync } from 'node:fs';
import { setLang } from '../js/i18n.js';
setLang('en'); // the checks read the English messages

let pass = 0, fail = 0;
const countAll = (sch) => DAYS.reduce((n, d) => n + PERIODS.reduce((m, p) => m + (sch[d]?.[p]?.length || 0), 0), 0);
const check = (name, ok, detail = '') => {
  if (ok) pass++; else { fail++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
};

// ---------- Rules (the client's balance rules, PD D client feedback) ----------
console.log('Rules');
const day = (list) => {
  const s = emptySchedule();
  list.forEach((e, i) => s.Monday.Morning.push({ id: 'x' + i, name: e, energy: e }));
  return checkDay(s, 'Monday');
};
const G = 'green', Y = 'yellow', R = 'red';
const dayLoad = (list) => day(list).load;
check('5 greens is fine', !day([G, G, G, G, G]).over);
check('6 greens is too much', day([G, G, G, G, G, G]).over);
check('1 yellow + 3 greens is fine', !day([Y, G, G, G]).over);
check('1 yellow + 4 greens is too much', day([Y, G, G, G, G]).over);
check('1 red + 2 greens is fine', !day([R, G, G]).over);
check('1 red + 3 greens is too much', day([R, G, G, G]).over);
check('red + yellow on the same day is flagged', day([R, Y]).over);
check('2 reds is flagged', day([R, R]).over);

const st = sampleWeek();
// Weekly activities and saved weeks (client feedback, Nov 3 and Nov 4 2026). sampleWeek: physio Monday and
// Thursday morning and church Sunday morning are weekly (series); the others are one-time.
const W1 = '2026-11-01', W2 = '2026-11-08', W3 = '2026-11-15';
st.shownWeek = W1;
const names = (sched, d, p) => sched[d][p].map((a) => a.name);
const usualOf = (state, id) => state.series[findItem(state.schedule, id).item.seriesId];
check('the example weekly activities are series', Object.keys(st.series).length === 3 && findItem(st.schedule, 's1').item.seriesId && !findItem(st.schedule, 's2').item.seriesId);

// Saving each week
let wk = openWeek(st, W2);
check('a week never opened starts with the weekly activities only', wk.shownWeek === W2 && names(wk.schedule, 'Monday', 'Morning').join() === 'Physiotherapy' && !names(wk.schedule, 'Monday', 'Afternoon').length && wk.weeks[W1]);
wk = applyChange(wk, { type: 'add', day: 'Sunday', period: 'Evening', item: { id: 'cb', name: 'Clean Bathroom', energy: 'green' } }).state;
const backW1 = openWeek(wk, W1);
check('each week is saved on its own: going back shows this week as it was', !names(backW1.schedule, 'Sunday', 'Evening').length && names(backW1.weeks[W2], 'Sunday', 'Evening').join() === 'Clean Bathroom');
check('and the other week is still there when it is opened again', names(openWeek(backW1, W2).schedule, 'Sunday', 'Evening').join() === 'Clean Bathroom');

// This week only (the default)
let r = applyChange(st, { type: 'move', id: 's1', toDay: 'Tuesday', toPeriod: 'Morning' });
check('moving a weekly activity is for this week only, and the message says so', r.ok && findItem(r.state.schedule, 's1').day === 'Tuesday' && /this week only/.test(r.message) && /Monday morning/.test(r.notice) && usualOf(r.state, 's1').day === 'Monday');
check('next week it is in its usual place', names(weekFromSeries(r.state.series), 'Monday', 'Morning').join() === 'Physiotherapy');
check('the card shows it is moved for this week (usual place differs)', usualOf(r.state, 's1').day !== findItem(r.state.schedule, 's1').day);
const twice = applyChange(r.state, { type: 'move', id: 's1', toDay: 'Monday', toPeriod: 'Morning' });
check('moving it back to its usual place says so', twice.ok && /usual place/.test(twice.message));
r = applyChange(st, { type: 'remove', id: 's5' });
check('removing a weekly activity is for this week only, and it comes back next week', r.ok && !findItem(r.state.schedule, 's5') && /comes back next week/.test(r.message) && names(weekFromSeries(r.state.series), 'Thursday', 'Morning').join() === 'Physiotherapy');
check('undo of "remove this week only" brings the weekly card back', !!findItem(applyChange(r.state, r.undo).state.schedule, 's5')?.item.seriesId);

// Every week
r = applyChange(st, { type: 'remove', id: 's7', everyWeek: true });
check('"Remove every week" removes it and it does not come back', r.ok && !findItem(r.state.schedule, 's7') && !Object.values(r.state.series).some((x) => x.item.name === 'Church') && !names(weekFromSeries(r.state.series), 'Sunday', 'Morning').length);
const un = applyChange(r.state, r.undo);
check('undo of "remove every week" brings back the card and the series', un.ok && findItem(un.state.schedule, 's7') && Object.values(un.state.series).some((x) => x.item.name === 'Church' && x.day === 'Sunday'));
// A week already planned ahead follows "every week" changes
let ahead = openWeek(openWeek(st, W2), W1); // W2 now saved, back on W1
r = applyChange(ahead, { type: 'move', id: 's5', toDay: 'Thursday', toPeriod: 'Afternoon', everyWeek: true });
check('"Every week" move changes the usual place', r.ok && usualOf(r.state, 's5').period === 'Afternoon' && /Every week from now on/.test(r.notice));
check('...and the week already planned ahead', names(r.state.weeks[W2], 'Thursday', 'Afternoon').join() === 'Physiotherapy' && !names(r.state.weeks[W2], 'Thursday', 'Morning').length);
check('...and a week never opened', names(weekFromSeries(r.state.series), 'Thursday', 'Afternoon').join() === 'Physiotherapy');
const unmove = applyChange(r.state, r.undo);
check('undo of an "every week" move puts everything back', usualOf(unmove.state, 's5').period === 'Morning' && names(unmove.state.weeks[W2], 'Thursday', 'Morning').join() === 'Physiotherapy');
const pastWeek = openWeek(openWeek(st, '2026-10-25'), W1);
r = applyChange(pastWeek, { type: 'remove', id: 's7', everyWeek: true });
check('"every week" never changes past weeks', names(r.state.weeks['2026-10-25'], 'Sunday', 'Morning').join() === 'Church');
// Make a one-time card weekly, and stop a weekly one
r = applyChange(ahead, { type: 'setWeekly', id: 's2', on: true });
check('"Every week" on: a one-time card comes back every week in its place', r.ok && findItem(r.state.schedule, 's2').item.seriesId && names(weekFromSeries(r.state.series), 'Monday', 'Afternoon').join() === 'Walk' && names(r.state.weeks[W2], 'Monday', 'Afternoon').join() === 'Walk');
check('undo of "every week" on', !findItem(applyChange(r.state, r.undo).state.schedule, 's2').item.seriesId && !names(applyChange(r.state, r.undo).state.weeks[W2], 'Monday', 'Afternoon').length);
r = applyChange(ahead, { type: 'setWeekly', id: 's7', on: false });
check('"Every week" off: it stays this week, not the next weeks', r.ok && findItem(r.state.schedule, 's7') && !findItem(r.state.schedule, 's7').item.seriesId && !names(r.state.weeks[W2], 'Sunday', 'Morning').length);
check('undo of "every week" off', !!findItem(applyChange(r.state, r.undo).state.schedule, 's7').item.seriesId && names(applyChange(r.state, r.undo).state.weeks[W2], 'Sunday', 'Morning').join() === 'Church');
// Colour (energy)
r = applyChange(ahead, { type: 'update', id: 's7', fields: { energy: 'red' } });
check('colour change, this week only', findItem(r.state.schedule, 's7').item.energy === 'red' && usualOf(r.state, 's7').item.energy === 'green');
r = applyChange(ahead, { type: 'update', id: 's7', fields: { energy: 'red' }, everyWeek: true });
check('colour change, every week (usual and weeks ahead)', usualOf(r.state, 's7').item.energy === 'red' && r.state.weeks[W2].Sunday.Morning[0].energy === 'red');
// Adding
const addOne = applyChange(st, { type: 'add', day: 'Sunday', period: 'Evening', libraryItem: { id: 'lib-cb', name: 'Clean Bathroom', energy: 'green' }, item: { id: 'cb1', activityId: 'lib-cb', name: 'Clean Bathroom', energy: 'green', fixed: true } });
check('a new activity goes in "My activities" so it can be dragged again later', addOne.state.library.some((x) => x.id === 'lib-cb'));
check('added from "My activities": only this week (even if the activity was weekly before), and the message says so', !findItem(addOne.state.schedule, 'cb1').item.seriesId && /Only this week/.test(addOne.message));
const addEvery = applyChange(st, { type: 'add', day: 'Sunday', period: 'Evening', everyWeek: true, item: { id: 'cb2', name: 'Clean Bathroom', energy: 'green' } });
check('added with "Repeat every week": a series, and the message says so', !!findItem(addEvery.state.schedule, 'cb2').item.seriesId && /every week on Sunday evening/.test(addEvery.message));
check('undo of an every-week add removes the series too', !Object.values(applyChange(addEvery.state, addEvery.undo).state.series).some((x) => x.item.name === 'Clean Bathroom'));
// She added it by hand on two Sundays, then made one weekly: no second card next week.
let twoSundays = openWeek(applyChange(openWeek(st, W2), { type: 'add', day: 'Sunday', period: 'Evening', item: { id: 'h2', activityId: 'lib-h', name: 'Clean Bathroom', energy: 'green' } }).state, W1);
twoSundays = applyChange(twoSundays, { type: 'add', day: 'Sunday', period: 'Evening', item: { id: 'h1', activityId: 'lib-h', name: 'Clean Bathroom', energy: 'green' } }).state;
r = applyChange(twoSundays, { type: 'setWeekly', id: 'h1', on: true });
check('making it weekly reuses the one already planned next week (no duplicate)', names(r.state.weeks[W2], 'Sunday', 'Evening').join() === 'Clean Bathroom' && r.state.weeks[W2].Sunday.Evening[0].seriesId);
const stop = applyChange(r.state, { type: 'setWeekly', id: 'h1', on: false });
check('...and stopping it keeps the one she added by hand next week', names(stop.state.weeks[W2], 'Sunday', 'Evening').join() === 'Clean Bathroom' && !stop.state.weeks[W2].Sunday.Evening[0].seriesId);
check('...and undo of the stop makes it weekly again, still one card', names(applyChange(stop.state, stop.undo).state.weeks[W2], 'Sunday', 'Evening').join() === 'Clean Bathroom' && applyChange(stop.state, stop.undo).state.weeks[W2].Sunday.Evening[0].seriesId);

// Safety copies (a stand-in for the iPad's storage)
const store = {};
globalThis.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
const oldSave = { ...JSON.parse(JSON.stringify(st)), version: 4, appVersion: '0.8.5' };
delete oldSave.series; delete oldSave.weeks; delete oldSave.touched; // as saved before v0.10
store['pwr-planner'] = JSON.stringify(oldSave);
const loadedSave = load();
check('an update keeps a safety copy of the save exactly as it was', safetyCopies().length === 1 && /before an update/.test(safetyCopies()[0].reason) && safetyCopies()[0].data === JSON.stringify(oldSave));
check('the save opens normally after the update', loadedSave.version === 5 && loadedSave.appVersion === APP_VERSION && !!findItem(loadedSave.schedule, 's1'));
check('a new planner opens on Week by default', exampleWeek().settings.startView === 'weekly');
check('a planner saved before v0.10 counts as hers (copied to the device, never replaced from it)', loadedSave.touched === true);
check('a brand-new example planner stays untouched, even once saved', exampleWeek().touched === false && migrate(JSON.parse(JSON.stringify(exampleWeek()))).touched === false);
check('an older saved planner opens on Week by default', loadedSave.settings.startView === 'weekly');
save({ ...loadedSave, settings: { ...loadedSave.settings, startView: 'day' } });
check('the One day opening preference is saved and reloaded', load().settings.startView === 'day');
check('an older "Today" opening preference opens One day', migrate({ ...loadedSave, settings: { ...loadedSave.settings, startView: 'today' } }).settings.startView === 'day');
check('an invalid opening preference falls back to Week', migrate({ ...loadedSave, settings: { ...loadedSave.settings, startView: 'invalid' } }).settings.startView === 'weekly');
save(loadedSave);
load();
check('no second "before update" copy once updated', safetyCopies().length === 1);
check('one daily copy per day only', keepSafetyCopy(loadedSave, 'daily copy', { daily: true }) && !keepSafetyCopy(loadedSave, 'daily copy', { daily: true }));
const restoredCopy = readSafetyCopy(safetyCopies().find((c) => /before an update/.test(c.reason)).id);
check('a safety copy can be restored (brought up to date)', restoredCopy && restoredCopy.version === 5 && !!findItem(restoredCopy.schedule, 's1'));
store['pwr-planner'] = '{ not readable';
const unreadableSave = load();
check('a save that cannot be opened is never lost: it is kept as a safety copy', safetyCopies().some((c) => c.reason === 'could not be opened' && c.data === '{ not readable') && !!unreadableSave.library);
for (let i = 0; i < 12; i++) keepSafetyCopy(loadedSave, 'before a restore');
check('safety copies are capped (7 daily + 4 others)', safetyCopies().filter((c) => !c.daily).length === 4 && safetyCopies().filter((c) => c.daily).length <= 7);
delete globalThis.localStorage;

// One Save, several changes, one Undo
r = applyChange(st, { type: 'batch', changes: [{ type: 'move', id: 's2', toDay: 'Friday', toPeriod: 'Evening' }, { type: 'setWeekly', id: 's2', on: true }] });
check('several changes in one Save, undone at once', r.ok && usualOf(r.state, 's2').day === 'Friday' && findItem(applyChange(r.state, r.undo).state.schedule, 's2').day === 'Monday' && !findItem(applyChange(r.state, r.undo).state.schedule, 's2').item.seriesId);

// Older saves (v4): weekly cards become series at their usual place; cancelled ones too. Nothing is lost.
const v4 = { version: 4, library: st.library, schedule: JSON.parse(JSON.stringify(sampleWeek().schedule)), leftovers: [], settings: {}, changeLog: [] };
DAYS.forEach((d) => PERIODS.forEach((p) => v4.schedule[d][p].forEach((a) => { delete a.seriesId; })));
v4.schedule.Tuesday.Evening.push({ ...v4.schedule.Monday.Morning[0], id: 'mv', home: { day: 'Monday', period: 'Evening' } });
v4.skipped = [{ item: { name: 'Choir', energy: 'green', fixed: true }, day: 'Wednesday', period: 'Evening' }];
const m5 = migrate(JSON.parse(JSON.stringify(v4)));
const cards = (sched) => DAYS.flatMap((d) => PERIODS.flatMap((p) => sched[d][p])).length;
check('v4 save: every activity is kept', cards(m5.schedule) === cards(v4.schedule) && m5.version === 5 && !m5.skipped);
check('v4 save: a weekly card moved "this week only" keeps its usual place', m5.series[findItem(m5.schedule, 'mv').item.seriesId].period === 'Evening' && !findItem(m5.schedule, 'mv').item.home);
check('v4 save: a weekly activity cancelled this week comes back next week', Object.values(m5.series).some((x) => x.item.name === 'Choir' && x.day === 'Wednesday'));

r = applyChange(st, { type: 'move', id: 's2', toDay: 'Friday', toPeriod: 'Morning' });
check('movable activity moves', r.ok && findItem(r.state.schedule, 's2').day === 'Friday');
check('original state untouched', findItem(st.schedule, 's2').day === 'Monday');
const undone = applyChange(r.state, r.undo);
check('undo puts it back', undone.ok && findItem(undone.state.schedule, 's2').day === 'Monday');
r = applyChange(st, { type: 'add', day: 'Wednesday', period: 'Morning', item: { name: 'Laundry', energy: 'yellow' } });
check('adding a yellow next to a red warns', r.ok && r.warnings.length > 0);

// ---------- v0.6: the client's example week, rest, later-this-week, lighter week, split ----------
console.log('Client week and planning help');
const cw = exampleWeek();
const allDays = Object.keys(cw.schedule);
check('example week: every day within her rules', allDays.every((d) => !checkDay(cw.schedule, d).over));
check('example week: at most 3 activities a day (target spec)', allDays.every((d) => checkDay(cw.schedule, d).count <= 3));
check('example week: never two reds', allDays.every((d) => checkDay(cw.schedule, d).warnings.length === 0));
check('rest costs no energy', day([R, G, G]).load === dayLoad([R, G, G, 'rest']));
check('a red without rest gives a rest reminder (her rule)', checkDay(cw.schedule, 'Saturday').restNeeded === true);
const satId = cw.schedule.Saturday.Afternoon[0].id;
r = applyChange(cw, { type: 'park', id: satId });
check('park: moves a day activity to "Later this week"', r.ok && r.state.leftovers.some((a) => a.id === satId) && !findItem(r.state.schedule, satId));
const unpark = applyChange(r.state, r.undo);
check("park can be undone", unpark.ok && findItem(unpark.state.schedule, satId)?.day === "Saturday");
const leftId = cw.leftovers[0].id;
r = applyChange(cw, { type: 'place', id: leftId, toDay: 'Sunday', toPeriod: 'Evening' });
check('place: a later activity goes into a day', r.ok && findItem(r.state.schedule, leftId)?.day === 'Sunday' && !r.state.leftovers.some((a) => a.id === leftId));
const walkId = cw.schedule.Monday.Morning[0].id;
const parked = applyChange(cw, { type: 'park', id: walkId });
check('a weekly activity can go to "Later this week" for this week only', parked.ok && /this week only/.test(parked.message) && parked.state.leftovers.some((a) => a.id === walkId) && Object.values(parked.state.series).some((x) => x.item.name === 'Walk + small groceries' && x.day === 'Monday'));
check('lighter week: nothing to change in a balanced week', suggestBalance(cw.schedule).length === 0);
const busy = JSON.parse(JSON.stringify(cw.schedule));
busy.Monday.Evening = [{ id: 'big', name: 'Big shopping', energy: 'red' }];
busy.Monday.Afternoon.push({ id: 'y2', name: 'Visit', energy: 'yellow' });
const props = suggestBalance(busy);
let fixedOk = props.length > 0;
props.forEach((p) => { const f = findItem(busy, p.id); if (!f || f.item.fixed) fixedOk = false; });
check('lighter week: proposes moves, never moves a fixed routine', fixedOk);
const after = JSON.parse(JSON.stringify(busy));
props.forEach((p) => { const f = findItem(after, p.id); after[f.day][f.period] = after[f.day][f.period].filter((x) => x.id !== p.id); if (p.toDay) after[p.toDay][p.toPeriod].push(f.item); });
check('lighter week: after the moves every day is within the rules', allDays.every((d) => !checkDay(after, d).over));
check('lighter week: a day kept "as it is" is left alone', suggestBalance(busy, { keep: ['Monday'] }).every((p) => p.fromDay !== 'Monday'));
const sigBefore = daySignature(busy, 'Monday');
const busy2 = JSON.parse(JSON.stringify(busy)); busy2.Monday.Morning.push({ id: 'extra', name: 'Extra', energy: 'green' });
check('"Keep as it is" ends when something on that day changes', sigBefore === daySignature(busy, 'Monday') && sigBefore !== daySignature(busy2, 'Monday'));

// Client feedback (Nov 3): "Move the Thursday medical appointment to Thursday morning" did nothing visible.
// The appointment is weekly: it moves at once, for this week only, and the message says so.
const medId = findItem(cw.schedule, cw.schedule.Thursday.Afternoon.find((a) => a.name === 'Medical appointment').id).item.id;
let pm = parse('Move the Thursday medical appointment to Thursday morning because the ABI clinic found me a spot', { library: cw.library, schedule: cw.schedule, now: NOW });
check('voice: a reason after "because" is ignored', pm.length === 1 && pm[0].ok && pm[0].change.id === medId && pm[0].change.toPeriod === 'Morning', JSON.stringify(pm));
const moved = applyChange(cw, pm[0].change);
check('voice: the appointment moves to Thursday morning with no question', moved.ok && findItem(moved.state.schedule, medId)?.period === 'Morning');
check('voice: the notice says it is for this week only', /this week only.*Thursday afternoon/.test(moved.notice));

// Client feedback (Nov 4): her three "every week" requests, by voice.
let vs = JSON.parse(JSON.stringify(cw));
vs.shownWeek = W1;
vs.library.push({ id: 'lib-cb', name: 'Clean Bathroom', energy: 'green', duration: 30 });
vs.schedule.Sunday.Evening.push({ id: 'cbv', activityId: 'lib-cb', name: 'Clean Bathroom', energy: 'green', fixed: false });
const say = (text) => { for (const x of parse(text, { library: vs.library, schedule: vs.schedule, now: NOW })) { const res = x.ok && applyChange(vs, x.change); if (res?.ok) vs = res.state; else return x.reason || res?.message; } return 'ok'; };
check('a null recurring-activity list makes an empty week', names(weekFromSeries(null), 'Monday', 'Morning').length === 0);
const nextWk = () => weekFromSeries(vs.series);
check('voice: "Make clean bathroom a weekly task on Sunday evening"', say('Make clean bathroom a weekly task on Sunday evening') === 'ok' && names(nextWk(), 'Sunday', 'Evening').join() === 'Clean Bathroom' && names(vs.schedule, 'Sunday', 'Evening').filter((n) => n === 'Clean Bathroom').length === 1);
check('voice: "Add walk and small groceries every Friday afternoon"', say('Add walk and small groceries every Friday afternoon') === 'ok' && names(nextWk(), 'Friday', 'Afternoon').includes('Walk + small groceries'));
check('voice: "Move my medical appointment to Thursday morning every week"', say('Move my medical appointment to Thursday morning every week') === 'ok' && names(nextWk(), 'Thursday', 'Morning').includes('Medical appointment') && !names(nextWk(), 'Thursday', 'Afternoon').includes('Medical appointment'));
check('voice: "every week" words never become part of a new activity name', !vs.library.some((x) => /weekly|every|task/i.test(x.name)));
check('voice: without "every week", a move stays this week only', say('Move church to Sunday afternoon') === 'ok' && names(nextWk(), 'Sunday', 'Morning').includes('Church'));
check('voice: that move can be undone', findItem(applyChange(moved.state, moved.undo).state.schedule, medId)?.period === 'Afternoon');

const parts = splitChanges({ id: 'meal', name: 'Meal prep (part)', energy: 'green' }, [{ name: 'meat' }, { name: 'vegetables' }, { name: 'rice' }], 'Saturday', 'Afternoon');
check('split: parts on the days in a row, the ones after the last day go to "Later this week"', parts.map((c) => c.day || c.type).join() === 'Saturday,Sunday,addLeftover' && parts[2].item.name === 'Meal prep 3/3: rice');
const sundayWeek = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
check('split: in a week that starts on Sunday, Thursday + 3 parts every second day', splitChanges({ id: 'm', name: 'Meal' }, [{ name: 'a' }, { name: 'b' }, { name: 'c' }], 'Wednesday', 'Morning', 2, sundayWeek).map((c) => c.day || c.type).join() === 'Wednesday,Friday,addLeftover');
check('split: all on the same day', splitChanges({ id: 'm', name: 'Meal' }, [{ name: 'a' }, { name: 'b' }], 'Monday', 'Evening', 0).every((c) => c.day === 'Monday'));

// ---------- Appointment card and quiet times (v0.8) ----------
console.log('Appointment card and quiet times');
const fw = exampleWeek();
const med = findItem(fw.schedule, fw.schedule.Thursday.Afternoon[0].id).item;
check('medical appointment and physio have an appointment card', isAppointment(med, fw.library) && isAppointment(fw.schedule.Friday.Morning[0], fw.library));
check('church and music lesson are quiet times', isQuiet(fw.schedule.Sunday.Morning[0], fw.library) && isQuiet(fw.schedule.Tuesday.Evening[0], fw.library));
check('quiet blocks for the device: Sunday morning, Tuesday evening', quietLines(fw.schedule, fw.library).join() === 'Tuesday|Evening,Sunday|Morning');
r = applyChange(fw, { type: 'update', id: med.id, fields: { questions: ['Is this normal for my recovery?'], afterNote: 'Come back in 2 weeks' } });
const upd = findItem(r.state.schedule, med.id).item;
check('appointment questions and note are saved', r.ok && upd.questions.length === 1 && upd.afterNote === 'Come back in 2 weeks');
const back3 = applyChange(r.state, r.undo);
check('saving the card can be undone', back3.ok && !findItem(back3.state.schedule, med.id).item.questions && !findItem(back3.state.schedule, med.id).item.afterNote);
check('update cannot change the name', applyChange(fw, { type: 'update', id: med.id, fields: { name: 'Other' } }).state.schedule.Thursday.Afternoon[0].name === 'Medical appointment');
check('update can change the colour (energy), not to an unknown level', applyChange(fw, { type: 'update', id: med.id, fields: { energy: 'red' } }).state.schedule.Thursday.Afternoon[0].energy === 'red' && !applyChange(fw, { type: 'update', id: med.id, fields: { energy: 'purple' } }).ok);
const old = JSON.parse(JSON.stringify(fw)); old.library.forEach((a) => { delete a.appointment; delete a.quiet; }); old.version = 3;
const mig = migrate(old);
check('older saves get the appointment and quiet flags', mig.library.find((a) => a.id === 'medical').appointment === true && mig.library.find((a) => a.id === 'church').quiet === true);

// ---------- No tracking (client: help her schedule, do not track her) ----------
console.log('No tracking');
check('a new planner keeps no energy check-ins and no done marks', !('checkins' in exampleWeek()) && !('loads' in exampleWeek()) && !('done' in exampleWeek()));
const tracked = { ...exampleWeek(), checkins: { '2026-10-30': 'tired' }, loads: { '2026-10-30': 5 }, done: { '2026-10-30': { x: true } } };
const cleaned = migrate(JSON.parse(JSON.stringify(tracked)));
check('check-ins and done marks saved by older versions are deleted', !('checkins' in cleaned) && !('loads' in cleaned) && !('done' in cleaned));

// ---------- Client requirement: drag from the "My activities" box into the calendar (decision 27) ----------
// Must never be removed. These checks fail if the box is hidden or the drag code disappears.
console.log('Drag and drop (required)');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const mainJs = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
const weekJs = readFileSync(new URL('../js/ui-week.js', import.meta.url), 'utf8');
const box = html.match(/<aside[^>]*id="palette"[^>]*>/)?.[0] || '';
check('the "My activities" box is in the week screen', !!box && html.includes('id="paletteTiles"'));
check('the box is always visible (not hidden)', !!box && !/class="[^"]*\bhidden\b/.test(box));
check('the week screen opens first', /<section id="weeklyView" class="view"/.test(html) && !html.includes('id="todayView"'));
check('One day is a layout of the main schedule screen, chosen at the top (no Today screen)', html.includes('data-layout="day"') && html.indexOf('id="dayPanel"') > html.indexOf('id="weekGrid"') && html.indexOf('id="dayPanel"') < html.indexOf('id="activitiesView"'));
check('Settings offers Week and One day as opening pages', /<select id="startViewSelect"><option value="weekly">Whole week<\/option><option value="day">One day<\/option><\/select>/.test(html));
check('startup opens the saved page (a phone always opens on the week list)', mainJs.includes("ctx.state.settings.layout = ctx.state.settings.startView === 'day' && !phoneQuery?.matches ? 'day' : 'week';"));
check('drag code is present (mouse, finger, pen)', mainJs.includes("addEventListener('pointerdown'") && mainJs.includes('function dropOn') && mainJs.includes('startDrag'));
check('tap-then-tap alternative is present', mainJs.includes('placeInto(ctx.placing.kind') && weekJs.includes('export function startPlacing'));
const libJs = readFileSync(new URL('../js/ui-library.js', import.meta.url), 'utf8');
const newForm = libJs.slice(libJs.indexOf('export function createAndScheduleActivity'), libJs.indexOf('export function openQuickAdd'));
check('"New activity" on the week offers "Repeat every week", unticked', newForm.includes('${repeatField(false)}'));
check('updates switch over on their own (no bar), never while a window is open', mainJs.includes("reg.waiting.postMessage('SKIP_WAITING')") && mainJs.includes('const busy = () =>') && !html.includes('updateBar'));
check('library tiles, leftovers and week cards (weekly ones too) can be dragged', weekJs.includes("const draggable = ['library', 'leftover', 'scheduled'].includes(kind);"));

// ---------- Parser ----------
console.log('Parser');
let ids = 0;
function runSentences(list, week) {
  let ids = 0;
  const ctx = { library: week.library, schedule: week.schedule, now: NOW, newId: () => 'n' + ids++ };
  const nameOf = (result) => {
    const c = result.change;
    if (c.type === 'add') return c.item.name;
    return findItem(week.schedule, c.id)?.item.name;
  };
  let ok = 0;
  for (const [text, expected] of list) {
    const results = parse(text, ctx);
    const exp = Array.isArray(expected) ? expected : [expected];
    let good = results.length === exp.length;
    const why = [];
    exp.forEach((e, i) => {
      const got = results[i];
      if (!got) { good = false; return; }
      if (e.fail) { if (got.ok) { good = false; why.push('should be kept aside, got: ' + got.summary); } return; }
      if (!got.ok) { good = false; why.push('not understood: ' + got.reason); return; }
      const c = got.change, kind = e.add ? 'add' : e.move ? 'move' : 'remove';
      if (c.type !== kind) { good = false; why.push(`expected ${kind}, got ${c.type}`); return; }
      const name = nameOf(got);
      const want = e.add || e.move || e.remove;
      if (name !== want) { good = false; why.push(`activity "${name}" instead of "${want}"`); }
      const d = c.day || c.toDay, p = c.period || c.toPeriod;
      if (e.day && d !== e.day) { good = false; why.push(`day ${d} instead of ${e.day}`); }
      if (e.period && p !== e.period) { good = false; why.push(`period ${p} instead of ${e.period}`); }
      if (e.energy && c.item?.energy !== e.energy) { good = false; why.push(`energy ${c.item?.energy} instead of ${e.energy}`); }
    });
    if (good) ok++;
    check(`"${text}"`, good, why.join('; '));
  }
  return ok;
}
const sentencesOk = runSentences(SENTENCES, st);
const rate = Math.round((100 * sentencesOk) / SENTENCES.length);
console.log(`  ${sentencesOk}/${SENTENCES.length} sentences understood correctly (${rate} %, target ≥ 90 %)`);
const clientOk = runSentences(CLIENT_SENTENCES, exampleWeek());
console.log(`  ${clientOk}/${CLIENT_SENTENCES.length} sentences about the client's own activities (${Math.round((100 * clientOk) / CLIENT_SENTENCES.length)} %)`);

// ---------- Device backup lines ----------
console.log('Device backup');
const lines = scheduleToLines(st.schedule);
check('7 activities become 7 lines', lines.length === 7, lines.length);
check('line format day|period|name|energy', lines[0] === 'Monday|Morning|Physiotherapy|yellow', lines[0]);
const back = linesToSchedule(lines, st.library);
check('restore gives the same week', JSON.stringify(scheduleToLines(back.schedule)) === JSON.stringify(lines));
const restoredNew = linesToSchedule(['Friday|Evening|Bingo|green'], st.library);
check('unknown names are added to the library', restoredNew.library.some((a) => a.name === 'Bingo'));

// ---------- Bluetooth protocol (docs/protocol.md) against the demo device ----------
console.log('Device protocol');
const mem = {};
globalThis.localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => (mem[k] = String(v)), removeItem: (k) => delete mem[k] };
const transport = new FakeTransport();
await transport.connect();
const link = new DeviceLink(transport);
const hi = await link.hello();
check('HELLO answers protocol v3 (times, quiet times, planner copy)', hi.version === 3, JSON.stringify(hi));
await link.setTime();
await link.sendSchedule(lines);
check('schedule is stored on the device', JSON.parse(mem['pwr-demo-device']).schedule.length === lines.length);
const backup = await link.getBackup();
check('backup comes back identical', JSON.stringify(backup) === JSON.stringify(lines));
const wav = readFileSync(new URL('./audio/add-groceries.wav', import.meta.url));
FakeTransport.addRecording(wav);
const notes = await link.listNotes();
check('the waiting note is listed', notes.length === 1 && notes[0].bytes === wav.length, JSON.stringify(notes));
const got = await link.getNote(notes[0].id);
check('the note arrives complete and checked', got.length === wav.length && Buffer.from(got).equals(wav));
await link.deleteNote(notes[0].id);
check('the note is deleted only after the check', (await link.listNotes()).length === 0);

// ---------- v0.10: photo, reminders, French, pictures (client feedback, Nov 2026) ----------
console.log('Photo, reminders, French');
{
  const { parsePhotoText } = await import('../js/photo-parse.js');
  const { remindersFor } = await import('../js/rules.js');
  const { iconFor, iconId } = await import('../js/icons.js');
  const { t, setLang: lang } = await import('../js/i18n.js');
  const wk = exampleWeek();
  const photo = parsePhotoText('MONDAY\n10:30 Physio\nAfternoon: haircut\nMardi soir cours de musique\nJeudi 14h dentiste\nAdd vacuum on Friday morning', { library: wk.library, schedule: wk.schedule, now: NOW });
  const adds = photo.filter((r) => r.ok && r.change.type === 'add').map((r) => [r.change.day, r.change.period, r.change.item.name, r.change.item.time || ''].join(' '));
  check('photo: a day header applies to the next lines, with the clock time', adds.includes('Monday Morning Physiotherapy 10:30'));
  check('photo: "Afternoon:" sets the time of day, a new activity is created', adds.includes('Monday Afternoon Haircut '));
  check('photo: French day, time of day and activity', adds.includes('Tuesday Evening Music lesson '));
  check('photo: French "14h" is 14:00 in the afternoon', adds.includes('Thursday Afternoon Medical appointment 14:00'));
  check('photo: a sentence goes to the voice parser', adds.includes('Friday Morning Vacuum '));
  check('photo: a line without any day is not used', parsePhotoText('10:30 Physio', { library: wk.library, schedule: wk.schedule, now: NOW }).every((r) => !r.ok));

  // French voice commands
  const fr = (text) => parse(text, { library: wk.library, schedule: wk.schedule, now: NOW, newId: () => 'f' });
  const add = fr('Ajoute la physio vendredi à 10h30')[0];
  check('voice (French): add with a day and a clock time', add.ok && add.change.day === 'Friday' && add.change.item.time === '10:30' && add.change.period === 'Morning');
  const mv = fr('Déplace la marche de lundi à mercredi matin')[0];
  check('voice (French): move from one day to another', mv.ok && mv.change.type === 'move' && mv.change.toDay === 'Wednesday' && mv.change.toPeriod === 'Morning');
  const rm = fr('Annule l\'aspirateur lundi')[0];
  check('voice (French): cancel', rm.ok && rm.change.type === 'remove');
  check('voice (French): "demain" is tomorrow', fr('Ajoute la vaisselle demain après-midi')[0].change?.day === 'Thursday');
  check('voice (English): "at 2 pm" keeps the clock time', parse('Add physio on Friday at 2 pm', { library: wk.library, schedule: wk.schedule, now: NOW })[0].change?.item.time === '14:00');

  // In-app reminders follow the device rule: a block reminder 60 min before, and one per timed activity.
  const rs = { ...emptySchedule() };
  rs.Monday = { Morning: [{ id: 'a', name: 'Walk', energy: 'green' }, { id: 'b', name: 'Physio', energy: 'yellow', time: '10:30' }], Afternoon: [{ id: 'c', name: 'Rest', energy: 'rest' }], Evening: [{ id: 'd', name: 'Music', energy: 'yellow', reminder: false }] };
  const rem = remindersFor ? remindersFor(rs, 'Monday', [], 60) : [];
  check('reminders: the morning block 60 min before 9:00, and Physio 60 min before 10:30', rem.length === 2 && rem[0].at === 8 * 60 && rem[0].items.length === 1 && rem[1].at === 9 * 60 + 30);
  check('reminders: rest and "no reminder" activities are left out', !rem.some((r) => r.items.some((a) => a.id === 'c' || a.id === 'd')));
  const { remindersOnIpad } = await import('../js/rules.js');
  const plan = (appReminders, synced) => ({ settings: { appReminders }, deviceSync: synced ? { at: 1 } : undefined });
  check('reminders in the planner: on unless she turned them off, even with a synced device (Dec 1 2026)', remindersOnIpad(plan(null, false)) === true && remindersOnIpad(plan(null, true)) === true && remindersOnIpad(plan(false, true)) === false);
  check('iPad reminders: her own choice always wins', remindersOnIpad(plan(true, true)) === true && remindersOnIpad(plan(false, false)) === false);
  check('iPad reminders: the old default "on" becomes automatic, a new planner starts automatic', migrate({ ...exampleWeek(), settings: { ...exampleWeek().settings, appReminders: true, remindersAuto: undefined } }).settings.appReminders === null && exampleWeek().settings.appReminders === null);

  // Pictures and French texts
  check('pictures: chosen from the name, whole words only', iconId({ name: 'Change bed and towels' }) === 'bed' && iconId({ name: 'Hang laundry' }) === 'laundry' && iconId({ name: 'Rendez-vous médical' }) === 'medical' && iconId({ name: 'Lunch with a friend' }) === 'coffee');
  check('pictures: her own choice wins; an unknown one falls back to the name', iconId({ name: 'Walk', icon: 'pet' }) === 'pet' && iconId({ name: 'Walk', icon: '🐕' }) === 'walk');
  check('pictures: they are drawings (SVG), not emoji', iconFor({ name: 'Walk' }).startsWith('<svg'));
  lang('fr');
  check('French: a message with a name and a place', t('{name} added to {where}.', { name: 'Physio', where: 'lundi matin' }) === 'Physio ajouté lundi matin.');
  check('French: the energy rules speak French', checkDay({ ...emptySchedule(), Monday: { Morning: [{ energy: 'red' }, { energy: 'red' }], Afternoon: [], Evening: [] } }, 'Monday').warnings[0].startsWith('Plus d’une'));
  lang('en');
  const { spawnSync } = await import('node:child_process');
  const missing = spawnSync('node', [new URL('../../tools/i18n-check.mjs', import.meta.url).pathname, '--json']).stdout.toString() || '[]';
  check('French: every English text has a French text', JSON.parse(missing).length === 0, missing.slice(0, 200));
}

// ---------- Voice-note compression (IMA ADPCM, docs/protocol.md) ----------
{
  const fake2 = new FakeTransport(); await fake2.connect(); const link2 = new DeviceLink(fake2); await link2.hello();
  check('quiet times are sent to a v2 device and confirmed', (await link2.sendQuiet(['Sunday|Morning', 'Tuesday|Evening'])) === true);
  link2.version = 1; // a v1 device (first firmware) never receives them
  check('quiet times are not sent to a v1 device (no unknown commands)', (await link2.sendQuiet(['Sunday|Morning'])) === false);
  const timed = scheduleToLines({ ...emptySchedule(), Monday: { Morning: [{ name: 'Walk', energy: 'green' }, { name: 'Physio', energy: 'yellow', time: '10:30' }], Afternoon: [], Evening: [] } }, { times: true });
  check('v2 lines: clock time as a 5th field, timed activities first', timed.join() === 'Monday|Morning|Physio|yellow|10:30,Monday|Morning|Walk|green');
  check('v1 lines never carry a time', scheduleToLines({ ...emptySchedule(), Monday: { Morning: [{ name: 'Physio', energy: 'yellow', time: '10:30' }], Afternoon: [], Evening: [] } }).join() === 'Monday|Morning|Physio|yellow');
  check('a backup line with a time comes back with its time', linesToSchedule(['Monday|Morning|Physio|yellow|10:30'], []).schedule.Monday.Morning[0].time === '10:30');
}
// ---------- v3: automatic copy of the planner on the device, end-to-end encryption ----------
console.log('Planner copy on the device, encryption');
{
  const { packState, unpackState, backupSig } = await import('../js/store.js');
  const { e2eKey, seal, open, topicId } = await import('../js/device-wifi.js');
  const st0 = exampleWeek();
  st0.schedule.Monday.Morning.push({ id: 'zz', name: 'Unique test activity', energy: 'red', time: '10:30' });
  const packed = await packState(st0);
  check('the planner packs small (gzip)', packed.length < JSON.stringify(st0).length / 3, `${packed.length} bytes`);
  const back = await unpackState(packed);
  check('and comes back identical', back.schedule.Monday.Morning.some((a) => a.name === 'Unique test activity' && a.time === '10:30') && back.library.length === st0.library.length);
  check('a new copy is only needed when something changed', backupSig(st0) === backupSig({ ...st0, updatedAt: 1 }) && backupSig(st0) !== backupSig(back.schedule === st0.schedule ? st0 : { ...st0, kept: { Monday: 'x' } }));
  const fk = new FakeTransport(); await fk.connect(); const lk = new DeviceLink(fk); await lk.hello();
  check('no copy on a new device', (await lk.getState()) === null);
  check('the device keeps the copy (sizes and sum checked)', (await lk.sendState(packed, Date.UTC(2026, 10, 23))) === true);
  const got = await lk.getState();
  check('and gives it back exactly', got && got.bytes.length === packed.length && got.bytes.every((b, i) => b === packed[i]) && got.savedAt === Date.UTC(2026, 10, 23));
  lk.version = 2;
  check('a v2 device is never sent the copy', (await lk.sendState(packed)) === false);

  // Same test vector as docs/protocol.md (the firmware checks the same one at boot).
  const id = await topicId('ABCD-EFGH-JKLM');
  const key = await e2eKey('ABCD-EFGH-JKLM');
  const iv = new Uint8Array(12).map((_, i) => i);
  const sealed = await seal(key, `pwr/${id}/app`, 'HELLO|3', iv);
  check('encryption: the protocol.md test vector', id === '3f63d25fcb89' && sealed === 'AAECAwQFBgcICQoL1KionQPm27sRx/m9qjYxu82Jhas9Q8k=', sealed);
  const opened = await open(key, `pwr/${id}/app`, new TextEncoder().encode(sealed));
  check('decryption gives the line back', opened && new TextDecoder().decode(opened) === 'HELLO|3');
  check('a message for the other topic is refused', (await open(key, `pwr/${id}/dev`, new TextEncoder().encode(sealed))) === null);
  const { brokerUrl } = await import('../js/device-wifi.js');
  check('relay address: a host alone becomes the EMQX secure WebSocket address', brokerUrl('abc.ala.us-east-1.emqxsl.com') === 'wss://abc.ala.us-east-1.emqxsl.com:8084/mqtt' && brokerUrl('h.example:8884') === 'wss://h.example:8884/mqtt' && brokerUrl('wss://x:1/y') === 'wss://x:1/y' && brokerUrl('mqtts://h.example:8883') === 'wss://h.example:8084/mqtt');
  check('another pairing code cannot read it', (await open(await e2eKey('BCDE-FGHJ-KLMN'), `pwr/${id}/app`, new TextEncoder().encode(sealed))) === null);
}
console.log('Compression');
const pcm = readFileSync(new URL('./audio/move-walk.wav', import.meta.url));
const pcmBuf = pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.length);
const pinfo = wavInfo(pcmBuf);
const original = new Int16Array(pcmBuf, pinfo.data.offset, pinfo.data.size >> 1);
const packed = encodeImaAdpcmWav(original, pinfo.sampleRate);
check('compressed note is about 4x smaller', packed.byteLength < pcmBuf.byteLength / 3.5, `${pcmBuf.byteLength} -> ${packed.byteLength}`);
const unpacked = toPlayableWav(packed);
const uinfo = wavInfo(unpacked.buffer);
const restored = new Int16Array(unpacked.buffer, uinfo.data.offset, uinfo.data.size >> 1);
check('unpacked note has the same length and rate', restored.length === original.length && uinfo.sampleRate === 8000, `${restored.length} vs ${original.length}`);
// Since 0.14.10 the unpacked note is also made louder: compare after taking that gain back out.
let dot = 0, rr = 0;
for (let i = 0; i < original.length; i++) { dot += original[i] * restored[i]; rr += restored[i] ** 2; }
const undoGain = rr ? dot / rr : 1;
let sig = 0, err = 0;
for (let i = 0; i < original.length; i++) { sig += original[i] ** 2; err += (original[i] - restored[i] * undoGain) ** 2; }
const snr = 10 * Math.log10(sig / Math.max(1, err));
check('unpacked audio is close to the original (signal-to-noise > 15 dB, normal for 4-bit speech audio)', snr > 15, snr.toFixed(1) + ' dB');
console.log(`  ${pcmBuf.byteLength} bytes -> ${packed.byteLength} bytes, quality ${snr.toFixed(1)} dB`);

// ---------- Smallest Bluetooth packets (20 bytes) ----------
console.log('Small packets');
check('long messages are cut into "+" pieces of at most 20 bytes',
  splitMessage('Wednesday|Afternoon|Prepare a meal|yellow', 20).every((p) => new TextEncoder().encode(p).length <= 20));
check('pieces never cut a character in half', splitMessage('Thursday|Morning|Café avec Élodie|green', 20).slice(-1)[0].length > 0
  && splitMessage('Thursday|Morning|Café avec Élodie|green', 20).map((p, i, a) => (i < a.length - 1 ? p.slice(1) : p)).join('') === 'Thursday|Morning|Café avec Élodie|green');
FakeTransport.payload = 20;
FakeTransport.clearSchedule();
const t2 = new FakeTransport();
await t2.connect();
const small = new DeviceLink(t2);
const hi2 = await small.hello();
check('device reports its packet size in HELLO', hi2.payload === 20, JSON.stringify(hi2));
const accents = [...lines, 'Thursday|Morning|Café avec Élodie|green'];
await small.sendSchedule(accents);
const back2 = await small.getBackup();
check('schedule round trip works with 20-byte packets (accents included)', JSON.stringify(back2) === JSON.stringify(accents));
FakeTransport.addRecording(new Uint8Array(packed));
const n2 = await small.listNotes();
const got2 = await small.getNote(n2[0].id);
check('compressed note arrives complete with 20-byte packets', got2.length === packed.byteLength && Buffer.from(got2).equals(Buffer.from(packed)));
FakeTransport.payload = 180;


console.log('\nSecrets stay on this iPad');
{
  const { packState, unpackState, withoutSecrets } = await import('../js/store.js');
  const here = exampleWeek();
  here.settings.wifi = { broker: 'relay.example.test', username: 'pwr-app', password: 'test-only-secret', code: 'ABCD-EFGH-JKLM' };
  save(here);
  const copy = await packState(here);
  const text = Buffer.from(await new Response(new Blob([copy]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()).toString();
  check('device copy has no relay password and no pairing code', !text.includes('test-only-secret') && !text.includes('ABCD-EFGH-JKLM'));
  check('backup file state has no relay password and no pairing code', !JSON.stringify(withoutSecrets(here)).match(/test-only-secret|ABCD-EFGH-JKLM/));
  const back = await unpackState(copy);
  check('after a restore, this iPad keeps its own Wi-Fi setup', back.settings.wifi.password === 'test-only-secret' && back.settings.wifi.code === 'ABCD-EFGH-JKLM' && back.settings.wifi.broker === 'relay.example.test');
}

console.log('\nHours and 30-minute reminders (0.10.4)');
{
  const i18n = await import('../js/i18n.js');
  const sp = (x) => String(x).replace(/\u00a0/g, ' '); // the hours use non-breaking spaces (0.11.2)
  const periodHours = (p) => sp(i18n.periodHours(p)), tPeriodHours = (p) => sp(i18n.tPeriodHours(p));
  const { REMINDER_LEAD_MIN } = await import('../js/config.js');
  const { remindersFor } = await import('../js/rules.js');
  check('hours next to the times of day (English)', periodHours('Morning') === '9 am – 1 pm' && periodHours('Afternoon') === '1 pm – 6 pm' && tPeriodHours('Evening') === 'Evening, 6 pm – 10 pm');
  setLang('fr');
  check('hours next to the times of day (French)', periodHours('Morning') === '9 h – 13 h' && periodHours('Evening') === '18 h – 22 h');
  setLang('en');
  check('reminders are 30 minutes before', REMINDER_LEAD_MIN === 30);
  const sch = { ...emptySchedule(), Monday: { Morning: [{ id: 'a', name: 'Walk', energy: 'green' }], Afternoon: [{ id: 'b', name: 'Physio', energy: 'yellow', time: '15:00' }, { id: 'c', name: 'Call', energy: 'green', time: '16:00', reminder: false }], Evening: [] } };
  const r = remindersFor(sch, 'Monday', [], REMINDER_LEAD_MIN);
  check('a set time is reminded 30 min before (3:00 → 2:30)', r.some((x) => x.time === '15:00' && x.at === 14 * 60 + 30));
  check('no set time: 30 min before the time of day (8:30)', r.some((x) => x.period === 'Morning' && x.at === 8 * 60 + 30));
  check('“Remind me” unticked: no reminder', !r.some((x) => x.time === '16:00'));
}

console.log('\nRound 3: what comes next, the More sheet, the screen sizes (0.11.0)');
{
  const { nextToday } = await import('../js/rules.js');
  const day = { Morning: [{ id: 'w', name: 'Walk', energy: 'green' }], Afternoon: [{ id: 'p', name: 'Physio', energy: 'yellow', time: '15:00' }], Evening: [{ id: 'm', name: 'Music', energy: 'yellow' }] };
  const at = (h, m = 0) => new Date(2026, 10, 30, h, m);
  check('before 9 am, next is the morning walk', nextToday(day, at(8, 10))?.a.name === 'Walk');
  check('at 1:30 pm, next is Physio at 3 pm', nextToday(day, at(13, 30))?.a.name === 'Physio');
  check('at 4 pm, next is the evening activity', nextToday(day, at(16))?.a.name === 'Music' && nextToday(day, at(16)).period === 'Evening');
  check('after 6 pm, nothing else today', nextToday(day, at(18, 5)) === null);
  check('an empty day has nothing next', nextToday(undefined, at(10)) === null);
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const pages = [...html.matchAll(/class="navbtn[^"]*" data-view="(\w+)"/g)].map((m) => m[1]);
  check('the same 5 pages in the same order, Help apart', pages.join() === 'weekly,activities,voice,device,settings,guide');
  check('Undo is always on the page (grey when there is nothing to undo)', /id="undoBtn"[^>]*disabled/.test(html));
  check('no Français, photo or Suggestions buttons left in the top bar; Print sits with Undo (round 4)', !/id="(langBtn|photoBtn|suggestBtn)"/.test(html) && /<div class="week-tools"><button id="undoBtn"[\s\S]*?id="printBtn"/.test(html));
  const css = readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');
  check('narrow rail under 900 pt, dock under 600 pt or 480 pt high', css.includes('@media (max-width: 899px)') && css.includes('@media (max-width: 599px), (max-height: 479px)'));
}

console.log('\nCritique fixes (0.11.1)');
{
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');
  const week = readFileSync(new URL('../js/ui-week.js', import.meta.url), 'utf8');
  const wake = readFileSync(new URL('../js/voice/wakeword.js', import.meta.url), 'utf8');
  check('the same page names on every screen (no short names)', !/nav-short|nav-long/.test(html + css) && html.includes('>My activities<') && html.includes('>Voice notes<'));
  check('narrow rail up to 1279 pt, so the week keeps its width on the iPad', css.includes('the slim rail, icon with its word') && css.includes('container: week / inline-size'));
  check('“Read” is a quiet drawn icon with a spoken name, not an emoji (calm-ux, Dec 1 2026)', !week.includes('🗣️') && week.includes("t('Read {day} aloud'") && week.includes('#i-speak'));
  check('“Find” takes the place of “More”', html.includes('<use href="#i-search"/></svg><span>Find</span>') && !week.includes('export function openWeekMenu'));
  check('Copy this week asks in the planner and can be undone', !week.slice(week.indexOf('export function repeatLastWeek')).split('export function')[1].includes('confirm(') && week.includes("type: 'snapshot'"));
  check('the switch never shows the test word', wake.includes("plain ? t('Listening: off')"));
}

console.log('\nCritique 2 fixes (0.11.2)');
{
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');
  const i18n = await import('../js/i18n.js');
  const { nextToday } = await import('../js/rules.js');
  check('every activity is in view: no arrows on My activities', !html.includes('palette-scroll') && css.includes('.palette-groups { display: flex; flex-wrap: wrap;'));
  check('times never split across lines ("1 pm" keeps together)', i18n.clock('13:00') === '1\u00a0pm' && i18n.periodHours('Morning').includes('am\u00a0–'));
  check('today is a light accent tint, not a darker beige', css.includes('.cal .slot.today { background: color-mix(in srgb, var(--accent-soft)'));
  check('switch reads Whole week | One day', html.includes('aria-pressed="true">Whole week</button>'));
  check('team-only options sit in a closed "For the team" section (hidden for visitors since 0.15)', /<details class="panel team-panel team-only">[\s\S]*id="gpuToggle"[\s\S]*id="demoToggle"[\s\S]*<\/details>/.test(html));
  check('Make it mine is in one place (Settings)', !html.includes('helpSetupBtn'));
  check('nothing next after the evening', nextToday({ Evening: [{ name: 'X', energy: 'green' }] }, new Date(2026, 10, 30, 22, 30)) === null);
}

console.log('\nRound 4: features where she needs them, and Find (0.12.0)');
{
  const { findMatches, near, norm } = await import('../js/find-match.js');
  const T = [
    { id: 'lighter', words: ['busy', 'tired', 'too much', 'lighter', 'fatiguee'] },
    { id: 'print', words: ['print', 'paper', 'imprimer'] },
    { id: 'photo', words: ['photo', 'picture', 'card'] },
    { id: 'weekly', words: ['every week', 'weekly', 'repeat'] },
    { id: 'copy', words: ['copy', 'next week'] },
    { id: 'text', words: ['bigger', 'text size'] },
  ];
  const A = [{ name: 'Physiotherapy', words: ['physio'] }, { name: 'Medical appointment', words: ['doctor'] }];
  const top = (q) => { const h = findMatches(q, T, A)[0]; return h ? (h.kind === 'tool' ? h.item.id : h.item.name) : null; };
  check('Find: her own words find the tool ("my week is too busy" → lighter)', top('my week is too busy') === 'lighter');
  check('Find: "paper" → Print, "imprimer" → Print', top('paper') === 'print' && top('imprimer') === 'print');
  check('Find: accents and capitals do not matter ("Fatiguée")', top('Fatiguée') === 'lighter' && norm('Fatiguée') === 'fatiguee');
  check('Find: one typo is fine ("phisio", "prnt")', top('phisio') === 'Physiotherapy' && top('prnt') === 'print' && near('prnt', 'print'));
  check('Find: her activities are found by name ("doctor" → Medical appointment)', top('doctor') === 'Medical appointment');
  check('Find: no match gives nothing (the window then shows the suggestions)', findMatches('blue elephant', T, A).length === 0);
  check('Find: never more than 3 answers', findMatches('week', T, A).length <= 3);
  check('Find: a clear answer comes alone ("my week is too busy" gives only lighter)', findMatches('my week is too busy', T, A).map((h) => h.item.id).join() === 'lighter');
  check('Find: "bigger text" does not also pull in "next week"', findMatches('bigger text', T, A).every((h) => h.item.id !== 'copy'));
  const { copyOfferFor } = await import('../js/rules.js');
  if (copyOfferFor) {
    const series = { s1: { item: { name: 'Church', energy: 'yellow' }, day: 'Sunday', period: 'Morning' } };
    const { weekFromSeries } = await import('../js/rules.js');
    const only = weekFromSeries(series);
    const prev = weekFromSeries(series); prev.Monday.Morning.push({ id: 'x', name: 'Lunch with a friend', energy: 'yellow' });
    const st = (sch, no) => ({ schedule: sch, series, settings: { copyOfferNo: no || {} } });
    check('Start from last week: offered in a coming week with only every-week activities', copyOfferFor(st(only), prev, 'k', 1) === true);
    check('Start from last week: not on this week, not after "No thanks", not once she changed the week', !copyOfferFor(st(only), prev, 'k', 0) && !copyOfferFor(st(only, { k: true }), prev, 'k', 1) && !copyOfferFor(st(prev), prev, 'k', 1));
  }
}

console.log('\nv0.13: first use, her planner kept as it is (Dec 1 2026)');
{
  const blank = fresh();
  check('a new planner starts with an empty week, nothing for later', DAYS.every((d) => PERIODS.every((p) => blank.schedule[d][p].length === 0)) && blank.leftovers.length === 0 && Object.keys(blank.series).length === 0);
  check('a new planner offers everyday activities, nothing personal, no reminders', blank.library.length >= 8 && blank.library.every((a) => a.reminder === false && !a.note && a.steps.length === 0));
  check('a new planner starts simple: by time of day, no steps, first use not seen', blank.settings.planStyle === 'blocks' && blank.settings.showSteps === false && blank.settings.tutorialDone === false);
  check('the everyday activities exist in French too', starterLibrary('fr').find((a) => a.id === 'walk').name === 'Marche' && starterLibrary('fr').length === starterLibrary('en').length);
  check('demo mode still gets the example week', countAll(fresh({ example: true }).schedule) > 10);
  // Her planner as saved by v0.12 (no new settings): everything works as before.
  const hers = exampleWeek();
  hers.settings = { ...hers.settings, tutorialDone: true, appReminders: null };
  delete hers.settings.planStyle; delete hers.settings.showSteps; delete hers.settings.reminderSound; delete hers.settings.dayLimit;
  const libKey = (lib) => JSON.stringify(lib.map((a) => [a.id, a.name, a.energy, a.duration, a.reminder, a.steps, a.note]));
  const before = JSON.stringify([hers.schedule, hers.series, hers.leftovers]) + libKey(hers.library);
  const back = migrate(JSON.parse(JSON.stringify(hers)));
  check('her saved planner: week, activities, weekly ones and "later" are unchanged', JSON.stringify([back.schedule, back.series, back.leftovers]) + libKey(back.library) === before);
  check('her saved planner: clock times optional as before, steps still shown, no first-use questions', back.settings.planStyle === 'both' && back.settings.showSteps === true && back.settings.tutorialDone === true);
  check('her saved planner: her activities keep their own "Remind me"', back.library.filter((a) => a.reminder !== false).length === hers.library.filter((a) => a.reminder !== false).length);
  const r = applyChange(blank, { type: 'add', day: 'Monday', period: 'Morning', item: { name: 'Dentist', energy: 'yellow' } });
  check('a new activity has no reminder until she ticks "Remind me"', r.ok && r.state.schedule.Monday.Morning[0].reminder === false);
  const { remindersFor } = await import('../js/rules.js');
  const sch = emptySchedule();
  sch.Monday.Morning.push({ id: 'a', name: 'Ticked', energy: 'green', reminder: true, time: '10:00' }, { id: 'b', name: 'Not ticked', energy: 'green', reminder: false, time: '10:00' });
  check('reminders: only the activities she ticked', remindersFor(sch, 'Monday', [], 30).flatMap((x) => x.items).map((a) => a.id).join() === 'a');
}

console.log('\nv0.14: fixes from the Dec 2 review');
{
  const { parse } = await import('../js/voice/parser.js');
  const wk = exampleWeek();
  const one = (text, now, weekStart) => parse(text, { library: wk.library, schedule: wk.schedule, now, weekStart })[0];
  const wed = new Date(2026, 11, 2, 10), sat = new Date(2026, 11, 5, 10);
  const ev = one('add walk on tuesday evening at 7', wed);
  check('voice: "evening at 7" is 7 pm, in the evening', ev.ok && ev.change.period === 'Evening' && ev.change.item.time === '19:00');
  const mo = one('add walk on tuesday morning at 10', wed);
  check('voice: "morning at 10" stays 10 am', mo.ok && mo.change.period === 'Morning' && mo.change.item.time === '10:00');
  check('voice: "tomorrow" on the last day of the week is not put in a past day', one('add walk tomorrow morning', sat).ok === false);
  check('voice: with a Monday start, Saturday\'s "tomorrow" is this Sunday', one('add walk tomorrow morning', sat, 'Monday').change?.day === 'Sunday');
  check('voice: "laundry" is "Laundry in washer / dryer"', one('add laundry on friday at 8', wed).change?.item?.activityId === 'laundry' || /Laundry in/.test(one('add laundry on friday at 8', wed).summary));
  // Storage full: the oldest safety copies make room, the planner is saved.
  const mem2 = {};
  let limit = Infinity;
  globalThis.localStorage = { getItem: (k) => (k in mem2 ? mem2[k] : null), setItem: (k, v) => { const size = Object.entries({ ...mem2, [k]: String(v) }).reduce((n, [, x]) => n + x.length, 0); if (size > limit) throw new Error('QuotaExceededError'); mem2[k] = String(v); }, removeItem: (k) => delete mem2[k] };
  for (let i = 0; i < 4; i++) keepSafetyCopy({ ...wk, n: i, pad: 'x'.repeat(3000) }, 'before an update');
  limit = Object.values(mem2).reduce((n, x) => n + x.length, 0) + 2000; // room for less than the planner
  const ok = save({ ...wk });
  check('storage full: old safety copies make room and the planner is saved', ok === true && !!mem2['pwr-planner'] && safetyCopies().length < 4);
  delete globalThis.localStorage;
  check('demo mode is gone: nothing asks for it', (await import('../js/store.js')).isDemo() === false);
  const fs = await import('node:fs');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  check('no demo banner or demo-mode switch left in the page', !/demoBanner|demoModeToggle/.test(html));
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  check('an update keeps the speech model (only old app copies are removed)', /k\.startsWith\('pwr-app-'\) && k !== CACHE/.test(sw) && sw.includes("'./js/practice.js'"));
}

console.log('\nv0.14.1: the real device (ESP32-WROOM, Dec 2 2026)');
{
  check('the device is reached over Wi-Fi only (the firmware has no Bluetooth)', fresh().settings.connection === 'wifi' && migrate({ ...exampleWeek(), settings: { ...exampleWeek().settings, connection: 'bluetooth' } }).settings.connection === 'wifi');
  const fs = await import('node:fs');
  const ui = fs.readFileSync(new URL('../js/ui-device.js', import.meta.url), 'utf8');
  check('the week goes to the device by itself after a change (any firmware version)', /await sendWeekIfChanged\(l, info\);/.test(ui) && !/l\.version < 3\) return false/.test(ui));
  check('an empty planner never overwrites a device that has activities', /isScheduleEmpty\(scheduleFor\(0\)\) && \(info\?\.scheduleCount \|\| 0\) > 0\) return false/.test(ui));
  check('the device clock is set on every new link', /l\.info = await l\.hello\(\);\s*\n\s*\/\/[^\n]*\n[^\n]*\n\s*await l\.setTime\(\)/.test(ui));
  const lines = scheduleToLines(exampleWeek().schedule);
  check('a device note without a time is recognised by its audio, never deleted unsaved', /if \(n\.time && await hasDeviceNote\(deviceKey\)\)/.test(ui) && /FNV-1a/.test(ui));
  check('schedule lines have the 4 fields the WROOM firmware reads', lines.length > 0 && lines.every((l) => l.split('|').length === 4));
}

console.log('\n"Hey Cal": sound smoothed before 48 kHz → 16 kHz (Dec 2 2026)');
{
  const { To16k, to16k } = await import('../js/voice/wakeword-core.js');
  const tone = (hz, rate, secs = 1) => Float32Array.from({ length: rate * secs }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));
  const level = (a) => { const m = a.subarray(2000, a.length - 2000); return Math.sqrt(m.reduce((s, v) => s + v * v, 0) / m.length); };
  const voice = level(to16k(tone(1000, 48000), 48000)), hiss = level(to16k(tone(12000, 48000), 48000));
  check('a 1 kHz voice tone keeps its loudness', Math.abs(voice / (0.5 * 32767 / Math.SQRT2) - 1) < 0.02, String(voice));
  check('a 12 kHz hiss tone (above what 16 kHz can hold) is removed, not folded into the voice range', hiss < voice * 0.01, String(hiss / voice));
  check('one second at 48 kHz gives one second at 16 kHz', Math.abs(to16k(tone(1000, 48000), 48000).length - 16000) <= 1);
  check('44.1 kHz works too', Math.abs(to16k(tone(1000, 44100), 44100).length - 16000) <= 1 && Math.abs(level(to16k(tone(1000, 44100), 44100)) / voice - 1) < 0.02);
  check('16 kHz sound passes through unchanged', to16k(Float32Array.of(0.5, -1), 16000).join() === [0.5 * 32767, -32767].join());
  // The microphone gives 4096-sample blocks: the blocks must join exactly as if it were one recording.
  const whole = tone(440, 48000).map((v, i) => v + 0.2 * Math.sin(i * 0.9));
  const stream = new To16k(48000), parts = [];
  for (let o = 0; o < whole.length; o += 4096) parts.push(...stream.push(whole.subarray(o, o + 4096)));
  const once = to16k(whole, 48000);
  check('sound blocks join without clicks (same as one recording)', parts.length > 15900 && parts.every((v, i) => Math.abs(v - once[i]) < 0.01));
  const wake = readFileSync(new URL('../js/voice/wakeword.js', import.meta.url), 'utf8');
  check('the microphone uses one smoothing per start, kept between blocks', /new To16k\(ac\.sampleRate\)/.test(wake) && /resample\.push\(/.test(wake));
}

console.log('\nv0.14.6: device check, slow device answers, quiet device notes (Dec 2 2026)');
{
  const fs = await import('node:fs');
  const wifiSrc = fs.readFileSync(new URL('../js/device-wifi.js', import.meta.url), 'utf8');
  check('over Wi-Fi the app waits 15 s for hello and for each line (the device code of Dec 2 could take longer than 6 s)', /this\.helloTimeout = 15000;/.test(wifiSrc) && /this\.lineTimeout = 15000;/.test(wifiSrc));
  // A line that comes after the transport's wait is a timeout; one that comes before is read.
  const slow = { lineTimeout: 80, send: async () => {} };
  const sl = new DeviceLink(slow);
  setTimeout(() => sl.push('LATE'), 200);
  let timedOut = false;
  try { await sl.read(); } catch (e) { timedOut = /did not answer/.test(e.message); }
  const quick = { lineTimeout: 400, send: async () => {} };
  const ql = new DeviceLink(quick);
  setTimeout(() => ql.push('NOTES_END|0'), 150);
  const got = await ql.until(['NOTES_END']);
  check('DeviceLink uses the transport’s own wait for each line', timedOut && got === 'NOTES_END|0');
  const tr = fs.readFileSync(new URL('../js/voice/transcribe.js', import.meta.url), 'utf8');
  check('quiet device notes are not thrown away as silent (threshold 0.002, boost up to x40)', /SILENCE_WINDOW_RMS = 0\.002;/.test(tr) && /Math\.min\(40, louderGain\(samples, 16000, 1\)/.test(tr));
  const ui = fs.readFileSync(new URL('../js/ui-device.js', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const steps = ['1. Wi-Fi setup', '2. Relay', '3. Device on the relay', '4. Device answers', '5. Device clock', '6. Week sent', '7. Voice notes on the device', '8. A voice note copied'];
  check('the device check has its 8 steps, a result list and "Copy the results"', steps.every((x) => ui.includes(`t('${x}')`)) && html.includes('id="wifiChecks"') && html.includes('id="wifiCopy"'));
  check('Sync still asks the device when the relay says "offline" (that can be an old message)', /transport\.deviceOnline === false\) transport\.helloTimeout = 8000;/.test(ui));
}

console.log('\nv0.14.8: the iPad stays light (no restarts, less lag) (Dec 2 2026)');
{
  const fs = await import('node:fs');
  const ui = fs.readFileSync(new URL('../js/ui-device.js', import.meta.url), 'utf8');
  const tr = fs.readFileSync(new URL('../js/voice/transcribe.js', import.meta.url), 'utf8');
  const main = fs.readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
  check('the speech model is not loaded "just in case" when the planner opens', !/warmUp/.test(ui) && !/export async function warmUp/.test(tr));
  check('the speech model is let go a minute after its last job (never during one)', /const IDLE_UNLOAD_MS = 60 \* 1000;/.test(tr) && /if \(!worker \|\| pending\.size\) return;\s*worker\.terminate\(\);/.test(tr) && /clearTimeout\(idleTimer\);\s*\n\s*if \(status\.state !== 'ready'\)/.test(tr));
  check('a new version switches over only in the first 5 s after opening, or when she leaves (not while she watches)', /\(!touched && justShown\(\)\)/.test(main) && /Date\.now\(\) - shownAt < 5000/.test(main) && !/force \|\| !touched \|\|/.test(main));
}

console.log('\nv0.14.8: the week goes to the device before voice notes (Dec 2 2026)');
{
  const fs = await import('node:fs');
  const ui = fs.readFileSync(new URL('../js/ui-device.js', import.meta.url), 'utf8');
  check('a week change goes 5 s after the last edit (timed from the week itself), retried after 15 s, auto-send after 6 s',
    /const WEEK_SETTLE_MS = 5000;/.test(ui) && /Date\.now\(\) - lastWeekTry < 15000/.test(ui) && /const BACKUP_DELAY_MS = 6000;/.test(ui) && /weekSeen = \{ sig, at: Date\.now\(\) \}/.test(ui));
  check('the automatic check sends the week before it looks at notes, and before each note',
    /l\.info = info;\s*\n\s*await weekFirst\(l\); \/\/ the week before the notes[\s\S]*if \(!info\.notesCount\) return;/.test(ui) && /for \(const \[i, n\] of notes\.entries\(\)\) \{\s*\n\s*await weekFirst\(l\);/.test(ui));
  // Between the pieces of a note, a waiting week is sent; the note still arrives whole.
  const wav = new Uint8Array(9000).map((_, i) => (i * 7) & 255);
  const dev = { needsV1: true, connected: true, schedule: [], rx: null, log: [],
    async send(cmd) {
      const out = (l) => setTimeout(() => this.onPacket?.(new TextEncoder().encode(l)), 2);
      this.log.push(cmd.split('|')[0]);
      if (cmd.startsWith('HELLO|')) return out('HELLO|1|Test|0|1|180|NOTE_BATCH');
      if (cmd.startsWith('SCHEDULE_START|')) { this.rx = []; return; }
      if (cmd.startsWith('SCHEDULE_END|')) { this.schedule = this.rx; this.rx = null; return out(`SCHEDULE_RECEIVED|${this.schedule.length}`); }
      if (cmd.startsWith('NOTE_BATCH|')) {
        const [, id, first, count] = cmd.split('|').map(Number); const chunks = Math.ceil(wav.length / 120); const end = Math.min(chunks, first + count);
        out(`DATA_START|${id}|${wav.length}|${chunks}`); let sum = 0;
        for (let k = first; k < end; k++) { const p = wav.subarray(k * 120, k * 120 + 120); p.forEach((b) => (sum = (sum + b) & 0xffff)); out(`D|${k}|${Buffer.from(p).toString('base64')}`); }
        return out(`DATA_BATCH_END|${id}|${first}|${sum}`);
      }
      if (this.rx) this.rx.push(cmd);
    } };
  const bl = new DeviceLink(dev); await bl.hello();
  let sent = false;
  bl.beforeBatch = async () => { if (!sent) { sent = true; await bl.sendSchedule(['Monday|Morning|Walk|green']); } };
  const got = await bl.getNote(5);
  check('a week waiting during a note copy is sent between two pieces, and the note still arrives whole',
    dev.schedule.length === 1 && got.length === wav.length && got.every((b, i) => b === wav[i]) && dev.log.indexOf('SCHEDULE_START') > dev.log.indexOf('NOTE_BATCH'));
}

console.log('\nv0.14.9: no restart loop on the iPad, clear device status (Dec 2 2026)');
{
  const fs = await import('node:fs');
  const notes = fs.readFileSync(new URL('../js/voice/notes.js', import.meta.url), 'utf8');
  const ui = fs.readFileSync(new URL('../js/ui-device.js', import.meta.url), 'utf8');
  check('a note cut off half way is tried at most 3 times in all, then waits for "Listen again" with the reason',
    /n\.status === 'transcribing' && \(n\.tries \|\| 0\) < MAX_TRIES/.test(notes) && /all\.filter\(stuck\)/.test(notes) && !/n\.status === 'new' \|\| n\.status === 'transcribing'\n/.test(notes));
  check('after the page stopped while understanding a note, this iPad uses the small speech model and says so',
    /note\.status === 'transcribing' && ctx\.state\.settings\.speechModel !== LIGHT_MODEL/.test(notes) && /const LIGHT_MODEL = 'Xenova\/whisper-tiny\.en';/.test(notes));
  check('the Device page says "connected" when the automatic check reaches the device, and that it retries by itself',
    /setConnected\(true, t\('Connected\. The planner checks the device by itself every 10 seconds/.test(ui) && /setConnected\(false, t\('Not reachable right now/.test(ui));
}

console.log('\nv0.14.10: Voice notes page light, device notes louder from the speech (Dec 2 2026)');
{
  const fs = await import('node:fs');
  const inbox = fs.readFileSync(new URL('../js/voice/inbox.js', import.meta.url), 'utf8');
  const notes = fs.readFileSync(new URL('../js/voice/notes.js', import.meta.url), 'utf8');
  const ui = fs.readFileSync(new URL('../js/ui-device.js', import.meta.url), 'utf8');
  check('the Voice notes page no longer copies every note’s sound: one Play button, one sound at a time, freed after',
    !/<audio controls/.test(inbox) && !/audioUrl/.test(inbox) && /URL\.revokeObjectURL\(playerUrl\)/.test(inbox) && /data-play-note/.test(inbox));
  check('note lists and counts leave the sound out (read once, kept until a note changes)',
    /notes\.map\(\(\{ bytes, \.\.\.meta \}\)/.test(notes) && /const changed = \(\) => \{ listCache = null;/.test(notes));
  check('"Not reachable" only after 3 missed checks in a row', /dropLink\(\{ say: missedChecks >= 3 \}\)/.test(ui) && /missedChecks = 0; \/\/ the device answered/.test(ui));
  // Speech at 1 % of full scale with a loud click at the very end: the gain comes from the speech, not the click.
  const rate = 16000, n = rate * 3, sp = new Int16Array(n);
  for (let i = 0; i < n; i++) sp[i] = Math.round(330 * Math.sin(2 * Math.PI * 200 * i / rate));
  for (let i = n - 800; i < n; i++) sp[i] = i % 2 ? 30000 : -30000; // button click in the last 50 ms
  const g = louderGain(sp, rate);
  const out = louder(sp, rate);
  let mid = 0; for (let i = rate; i < 2 * rate; i++) mid = Math.max(mid, Math.abs(out[i]));
  check('a quiet device note is made louder from the speech even with a loud click at the end (x30 max)', g > 25 && g <= 30 && mid > 9000);
  const loud = new Int16Array(n).map((_, i) => Math.round(20000 * Math.sin(2 * Math.PI * 200 * i / rate)));
  check('a note that is already loud is left as it is', louderGain(loud, rate) < 1.5);
  // The device's ADPCM note becomes a louder 16-bit WAV for playing and understanding.
  const adpcm = encodeImaAdpcmWav(Array.from(sp.subarray(0, n - 800)), rate);
  const play = toPlayableWav(adpcm);
  const pcm = new Int16Array(play.buffer, 44);
  let pk = 0; for (const v of pcm) pk = Math.max(pk, Math.abs(v));
  check('device notes are stored louder for playing (unpacked ADPCM → 16-bit WAV)', play.unpacked && pk > 9000);
  const store = fs.readFileSync(new URL('../js/store.js', import.meta.url), 'utf8');
  check('the more accurate speech model comes back once after the automatic switch of 0.14.9', /speechModelAuto && !s\.settings\.modelBack1410/.test(store));
}

console.log('\nv0.14.11: the device says when its SD card is off; plain words for every refusal (Dec 2 2026)');
{
  const fs = await import('node:fs');
  // A device whose SD card did not start answers HELLO with NO_SD.
  const enc = new TextEncoder();
  const tr = { connected: true, needsV1: true, async send(text) { if (text.startsWith('HELLO')) setTimeout(() => tr.onPacket(enc.encode('HELLO|1|PWR WROOM Reminder|0|0|180|NOTE_BATCH,NO_SD')), 1); } };
  const l = new DeviceLink(tr);
  const info = await l.hello();
  check('HELLO with NO_SD: the planner knows the SD card is off, and note batches still work', info.storage === false && l.noteBatches === true);
  const tr2 = { connected: true, needsV1: true, async send(text) { if (text.startsWith('HELLO')) setTimeout(() => tr2.onPacket(enc.encode('HELLO|1|PWR WROOM Reminder|4|1|180|NOTE_BATCH')), 1); } };
  const info2 = await new DeviceLink(tr2).hello();
  check('HELLO without NO_SD: the SD card works', info2.storage === true && info2.scheduleCount === 4);
  check('"ERR|SCHEDULE|invalid" (Dec 2 device code) and "no_sd" are shown as the SD card problem, in plain words',
    deviceError('ERR|SCHEDULE|invalid').message === SD_PROBLEM && deviceError('ERR|SCHEDULE|no_sd').message === SD_PROBLEM && !/ERR\|/.test(SD_PROBLEM));
  check('a week cut on the way says to send it again', /send it again/.test(deviceError('ERR|SCHEDULE|12').message) && /send it again/.test(deviceError('ERR|SCHEDULE|extra_line').message));
  check('an unknown refusal still shows its code', deviceError('ERR|XYZ|q').message === 'Device error: ERR|XYZ|q');
  // A name with a line break or a very long name never makes the device refuse the week.
  const sch = emptySchedule();
  sch.Monday.Morning = [{ name: 'Laundry\nand towels', energy: 'green' }, { name: 'é'.repeat(300), energy: 'red' }];
  const ls = scheduleToLines(sch);
  check('activity lines have no line break and stay under the device’s 240 bytes', ls.every((x) => !/[\r\n]/.test(x) && enc.encode(x).length <= 240) && ls[0] === 'Monday|Morning|Laundry and towels|green');
  const ui = fs.readFileSync(new URL('../js/ui-device.js', import.meta.url), 'utf8');
  check('the background check does not keep sending the week to a device without its SD card', /if \(info\?\.storage === false\) return false;/.test(ui));
  check('the French text exists for the SD card message', !!(await import('../js/i18n-fr.js')).FR?.[SD_PROBLEM] || fs.readFileSync(new URL('../js/i18n-fr.js', import.meta.url), 'utf8').includes(SD_PROBLEM));
}

console.log('\nv0.14.11: fewer restarts when a device note arrives, a record of restarts, the "added" message goes (Dec 2 2026)');
{
  const fs = await import('node:fs');
  const src = (f) => fs.readFileSync(new URL('../js/' + f, import.meta.url), 'utf8');
  // A device note (16 kHz 16-bit WAV) is read directly, without the iPad's audio system.
  const { decodeTo16k } = await import('../js/voice/transcribe.js');
  const { pcmWav } = await import('../js/voice/wav.js');
  const pcm = new Int16Array(16000).map((_, i) => Math.round(8000 * Math.sin(2 * Math.PI * 300 * i / 16000)));
  const samples = await decodeTo16k(pcmWav(pcm, 16000));
  check('a device note is read straight to 16 kHz samples (no AudioContext, no 48 kHz copy)', samples.length === 16000 && Math.abs(samples[100] - pcm[100] / 32768) < 1e-6);
  const notes = src('voice/notes.js'), ui = src('ui-device.js'), ww = src('voice/wakeword.js'), inbox = src('voice/inbox.js');
  check('"Hey Cal" waits while a device note is copied or understood, and comes back after',
    /holdListening\(true\);[\s\S]*begin\('copying voice notes from the device'\);[\s\S]*finally \{[^}]*holdListening\(false\)/.test(ui)
    && /holdListening\(true\);[\s\S]*finally \{\s*holdListening\(false\);/.test(notes) && /!paused && !holds && detector/.test(ww));
  check('each device note keeps how long it took to copy and to understand, shown on the note',
    /copyMs: Date\.now\(\) - t0/.test(ui) && /understandMs/.test(notes) && /timing\(n\)/.test(inbox));
  check('"activities were added or moved" goes after a minute; "waiting for your OK" stays',
    /NEW_BANNER_MS = 60 \* 1000/.test(inbox) && /Date\.now\(\) - newSeen\.at < NEW_BANNER_MS/.test(inbox) && /data-confirm-all/.test(inbox));
  // The restart record: a visit that ended while on screen, without a normal close, is kept with what was going on.
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const listeners = {};
  globalThis.document = globalThis.document || {};
  const doc = globalThis.document;
  const oldVis = doc.visibilityState, oldAdd = doc.addEventListener, oldWin = globalThis.window;
  doc.visibilityState = 'visible'; doc.addEventListener = () => {};
  globalThis.window = { addEventListener: (k, f) => { listeners[k] = f; } };
  store.set('pwr-life', JSON.stringify({ doing: 'understanding a voice note (whisper-base.en)', at: 1, clean: false, visible: true, v: '0.14.10' }));
  const life = await import('../js/lifelog.js');
  life.startLifeLog();
  check('a restart while on screen is recorded with what the planner was doing', life.restarts()[0]?.doing === 'understanding a voice note (whisper-base.en)');
  life.begin('copying voice notes from the device');
  listeners.pagehide?.();
  check('a normal close is not counted as a restart', JSON.parse(store.get('pwr-life')).clean === true);
  life.end('copying voice notes from the device');
  doc.visibilityState = oldVis; doc.addEventListener = oldAdd; globalThis.window = oldWin; delete globalThis.localStorage;
  check('"Copy the results" includes the restarts', /Restarts on their own/.test(ui));
}

console.log('\n0.15.0: the public version (Dec 3 2026)');
{
  const fs = await import('node:fs');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');
  const src = (f) => fs.readFileSync(new URL('../js/' + f, import.meta.url), 'utf8');
  check('team tools are hidden for visitors (team panel, demo device, device channel line)',
    /body:not\(\.team-mode\) \.team-only \{ display: none !important; \}/.test(css)
    && /team-panel team-only/.test(html) && /id="demoDevicePanel"/.test(html) && /class="panel team-only" id="demoDevicePanel"/.test(html) && /class="muted team-only" id="wifiChannel"/.test(html));
  check('"Start again" is in "Keep my schedule safe" for everyone (to empty an example week)', /Keep my schedule safe[\s\S]*id="resetBtn"/.test(html));
  check('Feedback is a card at the top of Settings (right under Make it mine) and of Help (right under New here?)',
    /settings-hero[\s\S]{0,1500}id="feedbackPanel"[\s\S]{0,600}<div class="settings-cols">/.test(html) && /help-start[\s\S]{0,800}id="helpFeedbackPanel"[\s\S]{0,800}id="guideSteps"/.test(html));
  check('no MQTT or broker words on the Device tab for visitors', !/MQTT broker/.test(html));
  check('feedback: in Settings and in Help, and the last tour step points to it',
    /id="feedbackBtn"/.test(html) && /id="helpFeedbackBtn"/.test(html) && /Tell us what you think/.test(src('tutorial.js')));
  check('the feedback link carries only the kind, version, device and language', /new URLSearchParams\(\{ type: kind, version: APP_VERSION, device: deviceKind\(\), lang: getLang\(\) \}\)/.test(src('feedback.js')));
  check('text fields are at least 16 px on touch screens (no iPhone zoom)', /input:not\(\[type="checkbox"\]\)[^{]*\{ font-size: max\(16px, 1em\); \}/.test(css));
  const { deviceWords } = await import('../js/i18n.js');
  check('in the tests (iPad wording), "this iPad" stays', deviceWords('Saved on this iPad') === 'Saved on this iPad');
  check('the welcome offers an example week only while the week is empty', /isScheduleEmpty\(ctx\.state\.schedule\) \? `<button[^`]*data-example/.test(src('setup.js')));
  check('the Home Screen hint shows once, only in Safari on iPhone or iPad', /isIos\(\) && !isStandalone\(\) && s\.tutorialDone && !s\.homeHintDone/.test(src('tutorial.js')));
}

console.log('\n0.16.0: phone list week, compact top bar, lighter activity cards, a better tour (Dec 3 2026)');
{
  const fs = await import('node:fs');
  const css = fs.readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');
  const src = (f) => fs.readFileSync(new URL('../js/' + f, import.meta.url), 'utf8');
  const week = src('ui-week.js'), lib = src('ui-library.js'), tour = src('tutorial.js');
  check('a phone shows the week as a list that reuses the same day boxes (drag, tap-to-place and Now keep working)',
    /if \(listWeek\(\)\) \{\s*grid\.className = 'cal-list';[\s\S]*slotCell\(c, period, pi, i\)/.test(week) && /\(max-width: 599px\), \(max-height: 479px\)/.test(week));
  check('an empty time of day in the list says "Free"', /el\.dataset\.free = t\('Free'\)/.test(week) && /\.cal-list \.slot:empty::before \{ content: attr\(data-free\)/.test(css));
  check('"Now" sits in the time-of-day label in the list', /class="ld-now"/.test(week));
  check('the phone top bar is compact: no repeated name, the now/next line full width', /\.top-brand \{ display: none; \}/.test(css) && /\.top-now \{ grid-column: 1 \/ -1; grid-row: 2;/.test(css));
  check('an activity card has one main action; Edit, Split and Delete are in a "More" menu',
    /data-add-to-schedule[\s\S]*<details class="lib-more">[\s\S]*data-edit-library[\s\S]*data-split-library[\s\S]*data-delete-library/.test(lib));
  check('the More menu closes on a tap elsewhere or Escape', /\.lib-more\[open\][\s\S]*d\.open = false/.test(lib));
  check('the tour has a gliding spotlight, dots, and ends with two ways to start',
    /tour-spot/.test(tour) && /tour-dots/.test(tour) && /data-end="add"[\s\S]*data-end="look"/.test(tour));
  check('the tour respects "reduce motion"', /@media \(prefers-reduced-motion: reduce\) \{\s*\.tour-spot, \.tour-dots i \{ transition: none; \}/.test(css));
  check('arrow keys move through the tour', /ArrowRight[\s\S]*ArrowLeft/.test(tour));
}

console.log('\n0.16.1: shorter first visit, phone review fixes, printing on phones, French activity names (Dec 3 2026)');
{
  const fs = await import('node:fs');
  const src = (f) => fs.readFileSync(new URL('../js/' + f, import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');
  check('the first visit asks only language, text size and a good day', /firstRun \? allSteps\.filter\(\(st\) => \['lang', 'size', 'energy'\]/.test(src('setup.js')));
  check('on a phone the tour keeps 3 steps (week, add, feedback)', (src('tutorial.js').match(/phone: true, title/g) || []).length === 3 && /\(!onPhone \|\| st\.phone\)/.test(src('tutorial.js')));
  check('printing opens inside the tap (no delay), with a hint in Home Screen apps', /try \{ window\.print\(\); \}/.test(src('print.js')) && !/setTimeout\(\(\) => window\.print\(\)/.test(src('print.js')));
  const i18n = await import('../js/i18n.js');
  const keepDoc = globalThis.document; globalThis.document = undefined; // an earlier test left a pretend page
  i18n.setLang('fr');
  const fr = [i18n.nameText('Walk'), i18n.nameText('laundry'), i18n.nameText('My own thing')];
  i18n.setLang('en');
  const en = [i18n.nameText('Marche'), i18n.nameText('Walk')];
  globalThis.document = keepDoc;
  check('built-in activity names show in French (and back), names she typed stay', fr[0] === 'Marche' && fr[1] === 'Lessive' && fr[2] === 'My own thing' && en[0] === 'Walk' && en[1] === 'Walk');
  check('the Home Screen hint waits until the welcome and tour are closed', /const busy = !!document\.querySelector\('\.tour-overlay'\)/.test(src('tutorial.js')));
  check('on a phone, the two big top buttons show on the Week only', /body\[data-view\]:not\(\[data-view="weekly"\]\) \.top-buttons \{ display: none; \}/.test(css));
}

console.log('\n0.16.1: code review fixes (Dec 3 2026)');
{
  const fs = await import('node:fs');
  const src = (f) => fs.readFileSync(new URL('../js/' + f, import.meta.url), 'utf8');
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');
  check('the voice-note window stops the microphone however it closes (tap outside, Escape, a button)',
    /\{ onClose: \(\) => cleanUp\(\) \}/.test(src('voice/recorder.js')) && /export function closeModal\(\) \{\s*runOnClose\(\);/.test(src('ui-kit.js')));
  check('feedback opens in a new page and the planner stays (no window.open "noopener" test)', /link\.target = '_blank';/.test(src('feedback.js')) && !/location\.href = url/.test(src('feedback.js')));
  check('the example week never shows an activity twice (same id or same name in either language)', /!ids\.has\(x\.id\) && !names\.has/.test(src('setup.js')));
  check('offline files are fetched with the version in the address; lookups ignore it', /v=\$\{CACHE\}/.test(sw) && /caches\.match\('\.\/index\.html', \{ ignoreSearch: true \}\)/.test(sw));
  check('windows fit the visible iPhone screen (dvh)', /\.modal \{ max-height: calc\(100dvh - 32px\); \}/.test(css));
  check('read aloud uses an on-device voice in the planner\'s language, for a day and the week', /x\.localService !== false/.test(src('ui-week.js')) && /speechSynthesis\.speak\(utter\(text\)\)/.test(src('ui-week.js')));
  check('the reminder sound wakes up again after the screen locks', /sound\.state !== 'running' && sound\.state !== 'closed'/.test(src('reminders.js')));
  check('blocked session storage never stops the planner from starting', !/^\s*sessionStorage\.(clear|setItem|getItem)/m.test(src('main.js').replace(/try \{[^}]*\}/g, '')));
}

console.log('\n0.16.2: six fixes from the harsh review (Dec 3 2026)');
{
  const fs = await import('node:fs');
  const src = (f) => fs.readFileSync(new URL('../js/' + f, import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');
  check('phone list: the day header fits on one line (no width:100% on its title)', /\.ld-head \.day-title \{ width: auto; flex: 1 1 auto;/.test(css));
  check('One day: before the morning starts, Morning says "Coming up", never "Now"', /const now = isToday && i === pi && pi >= 0 && pi <= 2;/.test(src('ui-daily.js')) && /t\('Coming up'\)/.test(src('ui-daily.js')));
  check('phone tab bar: the label keeps its weight, a pill shows the chosen tab', /\.navbtn\.active, \.navbtn\.active:hover:not\(:disabled\) \{ font-weight: inherit;/.test(css) && /\.navbtn\.active \.i \{ background: var\(--accent-soft\); \}/.test(css));
  check('phone forms: Save and Cancel stay in view', /#modalForm \.modal-actions \{ position: sticky; bottom: -24px;/.test(css));
  check('Help describes the phone list and tapping first', /On a phone, the week is a list/.test(src('guide.js')) && /tap one of “My activities”, then tap where it goes/.test(src('guide.js')));
  check('phone small text has a 13 px floor; "Free" in full grey', /font-size: max\(13px, var\(--fs-s\)\); color: var\(--muted\); \}/.test(css));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
