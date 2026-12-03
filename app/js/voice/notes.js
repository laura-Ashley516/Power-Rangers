// Voice notes: storage on this device (IndexedDB) and the pipeline
//   recording -> Whisper text -> parser -> rules check -> calendar -> change log (with undo).
// Notes come from the iPad microphone (recorder.js) or from the reminder device at sync (ui-device.js).
//
// Track: C - Rules + voice

import { t } from '../i18n.js';
import { ctx, commit } from '../context.js';
import { applyChange, findItem } from '../rules.js';
import { uid } from '../store.js';
import { parse } from './parser.js';
import { transcribe } from './transcribe.js';
import { toast } from '../ui-kit.js';
import { holdListening } from './wakeword.js';
import { begin, end } from '../lifelog.js';
import { parseReadCommand, readDayAloud, readWeekAloud } from '../ui-week.js';

// ---------- storage ----------

const DB_NAME = 'pwr-voice';
const STORE = 'notes';
let dbPromise = null;

// The iPad closes this storage by itself (screen locked, planner in the background, low memory), and an old
// connection then fails with "The database connection is closing". So a closed connection is forgotten, the
// next use opens a new one, and a step that failed that way is tried once more. She never sees it (Nov 30 2026).
function db() {
  if (!dbPromise) {
    const opening = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
      req.onsuccess = () => {
        const d = req.result;
        d.onclose = () => { if (dbPromise === opening) dbPromise = null; };
        d.onversionchange = () => { d.close(); if (dbPromise === opening) dbPromise = null; };
        resolve(d);
      };
      req.onerror = () => { if (dbPromise === opening) dbPromise = null; reject(req.error); };
    });
    dbPromise = opening;
  }
  return dbPromise;
}

// Errors that mean "this connection is gone, open a new one" (Safari: InvalidStateError while closing,
// UnknownError "Connection to Indexed Database server lost").
const lostConnection = (e) => ['InvalidStateError', 'UnknownError', 'AbortError', 'TransactionInactiveError'].includes(e?.name)
  || /closing|connection|lost/i.test(e?.message || '');

async function run(mode, fn, retry = true) {
  const d = await db();
  try {
    return await new Promise((resolve, reject) => {
      const tx = d.transaction(STORE, mode); // throws at once if the iPad is closing the connection
      const result = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(result?.result ?? result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new DOMException('The storage step was stopped.', 'AbortError'));
    });
  } catch (e) {
    if (!retry || !lostConnection(e)) throw e;
    if (dbPromise) { try { (await dbPromise).close(); } catch (x) { /* already closed */ } }
    dbPromise = null;
    return run(mode, fn, false); // reads and "put" are safe to do twice
  }
}

const listeners = new Set();
export function onNotesChanged(fn) { listeners.add(fn); }
// Dec 2 2026 (iPad lag and restarts): lists and counts no longer carry every note's audio. The list is read once,
// without the sound, and kept until a note changes (or 30 s, for another tab). The sound is read with getNote(id),
// one note at a time, only when it is played or understood.
let listCache = null;
const changed = () => { listCache = null; listeners.forEach((fn) => fn()); };

export async function allNotes() {
  if (listCache && Date.now() - listCache.at < 30000) return listCache.notes.map((n) => ({ ...n }));
  const notes = (await run('readonly', (s) => s.getAll())) || [];
  const light = notes.map(({ bytes, ...meta }) => ({ ...meta, size: bytes?.byteLength || 0 }))
    .sort((a, b) => (b.recordedAt || b.receivedAt) - (a.recordedAt || a.receivedAt));
  listCache = { at: Date.now(), notes: light };
  return light.map((n) => ({ ...n }));
}
export const getNote = (id) => run('readonly', (s) => s.get(id));
export const hasDeviceNote = async (key) => !!key && (await allNotes()).some((n) => n.deviceKey === key);
export async function deleteNote(id) {
  await run('readwrite', (s) => s.delete(id));
  // A note kept back as "same as this one" is no longer a repeat once this one is gone: it waits for her OK again.
  for (const n of (await allNotes()).filter((x) => x.repeatOf === id)) await replan(n.id);
  changed();
}
async function updateNote(id, patch) {
  const note = await getNote(id);
  if (!note) return null;
  const next = { ...note, ...patch };
  await run('readwrite', (s) => s.put(next));
  changed();
  return next;
}

// bytes: ArrayBuffer (stored as-is; Blobs in IndexedDB are unreliable on some iPad browsers)
// deviceKey: which recording on the device this is ("id|time|bytes"), so a note copied twice (the device did not
// hear "delete it" the first time) is kept once.
export async function saveNote({ source, bytes, mime, recordedAt, deviceKey = null, copyMs = null }) {
  const note = { id: uid(), source, bytes, mime, recordedAt: recordedAt || Date.now(), receivedAt: Date.now(), status: 'new', transcript: '', results: [], deviceKey, copyMs };
  await run('readwrite', (s) => s.put(note));
  changed();
  return note;
}

// ---------- understanding ----------

// Voice changes wait for her OK (client decision, Nov 2026: "make her confirm, in one click").
// planText() only understands and checks the words; nothing changes until applyPlan() runs, which happens
// when she presses the one "Yes, do it" button. Used by voice notes (iPad and device) and typed commands.
// A plan is plain data (stored with the note), so a device note can wait for her OK until she opens the planner.
export function planText(text, { now = new Date() } = {}) {
  const parsed = parse(text, { library: ctx.state.library, schedule: ctx.state.schedule, now, newId: uid, weekStart: ctx.state.settings.weekStart });
  let state = ctx.state;
  return parsed.map((p) => {
    if (!p.ok) return { ok: false, text: p.text, reason: p.reason };
    const r = applyChange(state, p.change); // a dry run on a copy: does it fit? (the real one is applyPlan)
    if (!r.ok) return { ok: false, text: p.text || text, reason: r.message };
    state = r.state;
    return { ok: true, summary: p.summary, change: p.change, warnings: r.warnings };
  });
}

// Apply the understood part of a plan, as ONE change (one Undo). Returns the results to show.
export function applyPlan(plan, { noteId = null, heard = '', noteAt = null, allowRepeat = true } = {}) {
  // Voice changes are about this week: if another week is on screen, go back to this week first (review Dec 2).
  if (ctx.weekOffset !== 0) document.dispatchEvent(new CustomEvent('pwr:this-week'));
  let state = ctx.state;
  const results = [];
  for (const p of plan) {
    if (!p.ok) { results.push(p); continue; }
    // Last check at her OK: the same change already done from another note a moment ago is not done twice.
    if (!allowRepeat && doneRecently(state, p.summary, noteId, noteAt || Date.now())) {
      results.push({ ok: true, repeat: true, summary: p.summary, message: t('Already done from an earlier voice note, so it was not done twice.') });
      continue;
    }
    const r = applyChange(state, p.change);
    if (!r.ok) { results.push({ ok: false, text: p.summary, reason: r.message }); continue; }
    state = r.state;
    if (r.itemId && p.change.type !== 'remove') {
      const f = findItem(state.schedule, r.itemId);
      if (f) f.item.voiceNew = true;
    }
    const entry = { id: uid(), at: Date.now(), noteAt, noteId, heard, summary: p.summary, message: r.message, warnings: r.warnings, undo: r.undo, undone: false };
    state.changeLog = [entry, ...(state.changeLog || [])].slice(0, 50);
    results.push({ ok: true, summary: p.summary, message: r.message, notice: r.notice, warnings: r.warnings, changeId: entry.id });
  }
  if (state !== ctx.state) commit(state);
  return results;
}

// Understand and apply at once (kept for the tests and the team's tools).
export function applyText(text, opts = {}) { return applyPlan(planText(text, opts), { ...opts, heard: text }); }

export function undoChange(entryId) {
  const entry = ctx.state.changeLog.find((e) => e.id === entryId);
  if (!entry || entry.undone) return { ok: false, message: t('Already undone.') };
  const r = applyChange(ctx.state, entry.undo);
  if (!r.ok) return r;
  r.state.changeLog = r.state.changeLog.map((e) => (e.id === entryId ? { ...e, undone: true } : e));
  commit(r.state);
  return { ok: true, message: t('Undone: {what}.', { what: entry.summary }) };
}

const statusFor = (results) => {
  const ok = results.filter((r) => r.ok).length;
  return ok === results.length ? 'applied' : ok ? 'partly' : 'to-sort';
};

// ---------- repeats: the same thing asked twice ----------
// She records a note, thinks it did not work, and says it again (on the device or the iPad). The second one must
// not do it twice. A change counts as a repeat when the same change (same words in the summary, e.g. "Add Medical
// appointment to Friday morning") was asked or done from another note recorded within 3 hours, or when she said
// the same sentence. A repeat is kept aside quietly ("Same as an earlier note") with "Do it anyway" (Nov 30 2026).
export const REPEAT_WINDOW_MS = 3 * 60 * 60 * 1000;
const same = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const near = (a, b) => Math.abs((a || 0) - (b || 0)) < REPEAT_WINDOW_MS;
const noteTime = (n) => n.recordedAt || n.receivedAt;

function doneRecently(state, summary, noteId, at) {
  const key = same(summary);
  return (state.changeLog || []).some((e) => !e.undone && e.noteId !== noteId && same(e.summary) === key && (near(e.at, at) || near(e.noteAt, at)));
}

// Which earlier note (or change already done) this one repeats. Returns { repeatOf, repeats: [summaries] }.
async function findRepeats(note, text, plan) {
  const at = noteTime(note);
  const others = (await allNotes()).filter((n) => n.id !== note.id && near(noteTime(n), at) && ['confirm', 'applied', 'partly'].includes(n.status));
  const sameWords = others.find((n) => same(n.transcript) && same(n.transcript) === same(text));
  if (sameWords) return { repeatOf: sameWords.id, repeats: plan.filter((p) => p.ok).map((p) => p.summary), all: true };
  const asked = new Map();
  others.forEach((n) => (n.plan || []).filter((p) => p.ok).forEach((p) => asked.set(same(p.summary), n.id)));
  const repeats = [];
  let repeatOf = null;
  for (const p of plan.filter((x) => x.ok)) {
    const key = same(p.summary);
    if (asked.has(key)) { repeats.push(p.summary); repeatOf = repeatOf || asked.get(key); }
    else if (doneRecently(ctx.state, p.summary, note.id, at)) {
      repeats.push(p.summary);
      repeatOf = repeatOf || (ctx.state.changeLog || []).find((e) => !e.undone && same(e.summary) === key)?.noteId || 'done';
    }
  }
  return { repeatOf, repeats, all: false };
}

// The understood plan, without what repeats another note. A note that only repeats is set aside ("repeat").
async function planNote(note, text, { allowRepeat = false } = {}) {
  const plan = planText(text, { now: new Date(noteTime(note)) });
  const base = { transcript: text, results: plan.filter((p) => !p.ok), repeats: [], repeatOf: null, allowRepeat };
  if (allowRepeat) return { ...base, status: plan.some((p) => p.ok) ? 'confirm' : 'to-sort', plan };
  const { repeatOf, repeats, all } = await findRepeats(note, text, plan);
  const keep = all ? [] : plan.filter((p) => !p.ok || !repeats.includes(p.summary));
  const nothingNew = !keep.some((p) => p.ok) && (all || repeats.length);
  if (nothingNew) return { ...base, status: 'repeat', plan: [], results: [], repeats, repeatOf };
  return { ...base, status: keep.some((p) => p.ok) ? 'confirm' : 'to-sort', plan: keep, results: keep.filter((p) => !p.ok), repeats, repeatOf: repeats.length ? repeatOf : null };
}

async function replan(id) {
  const note = await getNote(id);
  if (!note?.transcript) return note;
  return updateNote(id, await planNote(note, note.transcript));
}

// "Do it anyway": she really wants it twice.
export async function doAnyway(id) {
  const note = await getNote(id);
  if (!note?.transcript) return note;
  return updateNote(id, await planNote(note, note.transcript, { allowRepeat: true }));
}

// "No" in the voice window: nothing changes and the note stops waiting (it stays in "All notes").
export const declineNote = (id) => updateNote(id, { status: 'declined', plan: [] });

// ---------- processing: every note, by itself, once ----------
// Notes being listened to right now on this iPad (the voice window, or the automatic run): never twice at once.
const working = new Set();
// The speech model listens to one note at a time (a note from the voice window and one from the device never
// run together on the iPad).
let speechTurn = Promise.resolve();
function oneAtATime(job) {
  const run = speechTurn.then(job, job);
  speechTurn = run.catch(() => {});
  return run;
}
const MAX_TRIES = 3;
const LIGHT_MODEL = 'Xenova/whisper-tiny.en';
// What still needs work: new, cut off half way (the page was closed or the iPad slept), or failed less than
// 3 times (e.g. the speech model could not download), tried again after a minute.
// Dec 2 2026 (iPad "keeps refreshing, then tries to understand it again"): a note cut off half way is also tried at
// most 3 times in all. When iPadOS closed the page for memory while the note was being understood, trying again
// for ever made a loop of restarts.
const needsWork = (n) => !working.has(n.id) && (n.status === 'new'
  || (n.status === 'transcribing' && (n.tries || 0) < MAX_TRIES)
  || (n.status === 'error' && (n.tries || 0) < MAX_TRIES && Date.now() - (n.triedAt || 0) > 60 * 1000));
// Cut off 3 times: it stops and waits for "Listen again" (shown on the note), with the reason.
const stuck = (n) => !working.has(n.id) && n.status === 'transcribing' && (n.tries || 0) >= MAX_TRIES;
export const waitingToProcess = async () => (await allNotes()).filter(needsWork).length;

export async function processNote(id) {
  if (working.has(id)) return getNote(id); // already being listened to
  working.add(id);
  try {
    const note = await getNote(id);
    if (!note) return null;
    // Still "being understood" from an earlier visit: the page stopped in the middle, almost always because
    // iPadOS closed it to free memory. From now on this iPad uses the small speech model (about half the memory);
    // it can be changed back in Settings → Voice.
    if (note.status === 'transcribing' && ctx.state.settings.speechModel !== LIGHT_MODEL) {
      commit({ ...ctx.state, settings: { ...ctx.state.settings, speechModel: LIGHT_MODEL, speechModelAuto: true } });
      toast(t('This iPad ran low on memory while understanding a voice note, so the planner restarted. It now uses the small speech model (Settings → Voice).'), 8000);
    }
    await updateNote(id, { status: 'transcribing', error: '', tries: (note.tries || 0) + 1, triedAt: Date.now() });
    let text, understandMs = null;
    try {
      // In French the multilingual model of the same size is used (the ".en" models only know English).
      const fr = ctx.state.settings.lang === 'fr';
      const model = fr ? ctx.state.settings.speechModel.replace(/\.en$/, '') : ctx.state.settings.speechModel;
      text = await oneAtATime(async () => {
        const what = `understanding a voice note (${model.split('/').pop()})`;
        const t0 = Date.now();
        holdListening(true);
        begin(what);
        try { return await transcribe(note.bytes, model, fr ? 'french' : null); } finally {
          holdListening(false);
          end(what);
          understandMs = Date.now() - t0; // shown on the note (Voice notes page)
        }
      });
    } catch (e) {
      return updateNote(id, { status: 'error', error: e.message, understandMs });
    }
    if (!text) return updateNote(id, { status: 'empty', transcript: '', understandMs });
    const readTarget = parseReadCommand(text);
    if (readTarget) {
      // "Read my Monday": spoken only if the note is fresh, never out of the blue hours later.
      if (Date.now() - noteTime(note) < 10 * 60 * 1000) {
        if (readTarget === 'week') readWeekAloud();
        else readDayAloud(readTarget);
      }
      return updateNote(id, { status: 'applied', transcript: text, plan: [], results: [], understandMs });
    }
    // Understood, not applied: it waits for her OK ("confirm"), unless it only repeats an earlier note.
    return updateNote(id, { ...(await planNote(note, text)), understandMs });
  } finally {
    working.delete(id);
  }
}

// Her OK for one note: apply what was understood (one Undo per change in Voice notes).
export async function confirmNote(id) {
  const note = await getNote(id);
  if (!note || note.status !== 'confirm') return null;
  const results = applyPlan(note.plan || [], { noteId: id, heard: note.transcript, noteAt: noteTime(note), allowRepeat: !!note.allowRepeat });
  return updateNote(id, { status: statusFor(results), results, plan: [] });
}

// "Do them": her OK for every note waiting for it, oldest first.
export async function confirmAll() {
  const waiting = (await allNotes()).filter((n) => n.status === 'confirm').reverse();
  const out = [];
  for (const n of waiting) out.push(await confirmNote(n.id));
  return out;
}
export const confirmCount = async () => (await allNotes()).filter((n) => n.status === 'confirm').reduce((k, n) => k + (n.plan || []).filter((p) => p.ok).length, 0);

// Listen to every note that still needs it, oldest first, one at a time. Called by itself when the planner opens,
// when she comes back to it, and after notes arrive from the device. If it is already running, the running pass
// picks up the new notes too (so two passes never listen to the same note).
let pass = null;
let again = false;
export function processWaiting(onEach) {
  if (pass) { again = true; return pass; }
  pass = (async () => {
    const done = [];
    do {
      again = false;
      const all = await allNotes();
      for (const n of all.filter(stuck)) await updateNote(n.id, { status: 'error', error: t('Understanding this note stopped 3 times (the iPad ran low on memory). Press “Listen again” to try once more.') });
      const waiting = all.filter(needsWork).reverse();
      for (const [i, n] of waiting.entries()) {
        onEach?.(n, i, waiting.length);
        done.push(await processNote(n.id));
      }
    } while (again);
    return done;
  })().finally(() => { pass = null; });
  return pass;
}

// For notes "to sort": try again with words the user (or a helper) corrected.
export async function retryWithText(id, text) {
  const note = await getNote(id);
  if (!note) return null;
  // She (or a helper) typed the words and pressed "Try again": that press is her OK.
  const results = applyPlan(planText(text, { now: new Date(note.recordedAt || note.receivedAt) }), { noteId: id, heard: text, noteAt: noteTime(note) });
  return updateNote(id, { status: statusFor(results), transcript: text, results, plan: [] });
}

export const pendingCount = async () => (await allNotes()).filter((n) => ['new', 'transcribing', 'confirm', 'to-sort', 'partly', 'error'].includes(n.status)).length;
