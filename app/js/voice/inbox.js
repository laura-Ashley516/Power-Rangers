// Voice notes page: recent changes (with undo), notes to sort (replay, fix the words, delete),
// all notes; plus the calm banner on the weekly board and the count in the menu.
// How the client is told about changes is still to be decided with them: this is a first version.
//
// Track: C - Rules + voice

import { DAYS, PERIODS } from '../config.js';
import { ctx, commit } from '../context.js';
import { $, esc, toast } from '../ui-kit.js';
import { allNotes, getNote, deleteNote, processNote, processWaiting, retryWithText, undoChange, pendingCount, confirmNote, confirmAll, confirmCount, doAnyway, waitingToProcess } from './notes.js';
import { renderResults } from './recorder.js';
import { t, fmtDate, fmtTime } from '../i18n.js';

const STATUS_TEXT = {
  new: 'Waiting', transcribing: 'Listening…', confirm: 'Waiting for your OK', applied: 'Added to calendar', partly: 'Partly added', 'to-sort': 'To sort', empty: 'No words heard', error: 'Could not process',
  repeat: 'Same as an earlier note', declined: 'You said no',
};
const when = (at) => `${fmtDate(new Date(at), { weekday: 'short' })} ${fmtTime(new Date(at))}`;
// Dec 2 2026: how long the note took, so the wait can be measured instead of guessed.
const secsOf = (ms) => Math.max(1, Math.round(ms / 1000));
const timing = (n) => {
  const parts = [n.copyMs ? t('copied in {s} s', { s: secsOf(n.copyMs) }) : '', n.understandMs ? t('understood in {s} s', { s: secsOf(n.understandMs) }) : ''].filter(Boolean);
  return parts.length ? ` <small class="muted">${parts.join(' · ')}</small>` : '';
};
const statusText = (st) => t(STATUS_TEXT[st] || st);

// Dec 2 2026: one shared player. Before, every note's sound was copied into the page at every redraw and never let
// go, which filled the iPad's memory and made it restart when Voice notes was opened.
const playButton = (n) => `<button type="button" class="small" data-play-note="${n.id}">${t('Play')}</button>`;
let player = null, playerUrl = null, playingBtn = null;
function stopPlaying() {
  if (player) { player.pause(); player.removeAttribute('src'); player.load(); }
  if (playerUrl) { URL.revokeObjectURL(playerUrl); playerUrl = null; }
  if (playingBtn) { playingBtn.textContent = t('Play'); playingBtn = null; }
}
async function playNote(btn) {
  const same = playingBtn === btn;
  stopPlaying();
  if (same) return;
  const note = await getNote(btn.dataset.playNote);
  if (!note?.bytes) { toast(t('This note has no sound.')); return; }
  player = player || Object.assign(document.createElement('audio'), { preload: 'auto' });
  playerUrl = URL.createObjectURL(new Blob([note.bytes], { type: note.mime || 'audio/wav' }));
  player.src = playerUrl;
  player.onended = stopPlaying;
  playingBtn = btn;
  btn.textContent = t('Stop');
  try { await player.play(); } catch (e) { stopPlaying(); toast(t('The sound could not be played.')); }
}

export async function renderVoiceView() {
  stopPlaying();
  renderChangeLog();
  const notes = await allNotes();
  // Notes understood and waiting for her OK: one "Yes, do it" each, and "Do them all" (client decision, Nov 2026).
  const toConfirm = notes.filter((n) => n.status === 'confirm');
  $('confirmList').innerHTML = toConfirm.length ? `${toConfirm.length > 1 ? `<button type="button" class="primary" data-confirm-all>${t('Do them all')}</button>` : ''}${toConfirm.map((n) => `
    <article class="note-card">
      <div class="note-head"><strong>${n.source === 'device' ? t('From the device') : t('Recorded on the iPad')} · ${when(n.recordedAt)}</strong>${timing(n)}</div>
      <p class="muted">“${esc(n.transcript)}”</p>
      <ul class="result-list">${(n.plan || []).filter((p) => p.ok).map((p) => `<li class="ok">${esc(p.summary)}</li>`).join('')}</ul>
      ${n.repeats?.length ? `<p class="muted">${t('Already asked in an earlier note, so not counted twice:')} ${n.repeats.map(esc).join(', ')}</p>` : ''}
      <div class="row"><button class="primary" data-confirm-note="${n.id}">${t('Yes, do it')}</button><button class="small danger" data-delete-note="${n.id}">${t('Delete')}</button></div>
    </article>`).join('')}` : `<p class="empty-state">${t('Nothing waiting for your OK.')}</p>`;
  const toSort = notes.filter((n) => ['to-sort', 'partly', 'error'].includes(n.status)); // "Listening…" is not hers to sort
  $('toSortList').innerHTML = toSort.length ? toSort.map((n) => `
    <article class="note-card">
      <div class="note-head"><strong>${n.source === 'device' ? t('From the device') : t('Recorded on the iPad')} · ${when(n.recordedAt)}</strong>${timing(n)}<span class="badge">${statusText(n.status)}</span></div>
      ${playButton(n)}
      ${n.error ? `<p class="muted">${esc(n.error)}</p>` : ''}
      ${renderResults((n.results || []).filter((r) => !r.ok))}
      <div class="field"><label for="fix-${n.id}">${t('Words (fix them if needed)')}</label><input id="fix-${n.id}" value="${esc(n.transcript || '')}" placeholder="${esc(t('e.g. Add dentist on Friday morning'))}"></div>
      <div class="row" style="margin-top:8px"><button class="primary small" data-retry="${n.id}">${t('Try again')}</button>${n.status === 'error' || n.status === 'transcribing' ? `<button class="small" data-reprocess="${n.id}">${t('Listen again')}</button>` : ''}<button class="small danger" data-delete-note="${n.id}">${t('Delete')}</button></div>
    </article>`).join('') : `<p class="empty-state">${t('Nothing to sort.')}</p>`;

  $('notesList').innerHTML = notes.length ? notes.map((n) => `
    <article class="note-row">
      <div><strong>${n.source === 'device' ? t('From the device') : t('Recorded on the iPad')} · ${when(n.recordedAt)}</strong>${timing(n)} <span class="badge">${statusText(n.status)}</span>
      <p class="muted">${n.transcript ? '“' + esc(n.transcript) + '”' : t('No words yet.')}</p>
      ${n.status === 'repeat' ? `<p class="muted">${t('You already asked for this in an earlier note, so it was not done twice.')}</p>` : ''}</div>
      <div class="row">${playButton(n)}${n.status === 'repeat' ? `<button class="small" data-anyway="${n.id}">${t('Do it anyway')}</button>` : ''}${n.status === 'error' ? `<button class="small" data-reprocess="${n.id}">${t('Listen again')}</button>` : ''}<button class="small danger" data-delete-note="${n.id}">${t('Delete')}</button></div>
    </article>`).join('') : `<p class="empty-state">${t('No voice notes yet. Use “Voice note” at the top, or record on the reminder device.')}</p>`;
  // Only the parts that have something are shown; with nothing yet, the page is one sentence (calm-ux Dec 2:
  // four empty boxes said "nothing" four times).
  const part = (id, on) => $(id)?.closest('.panel')?.classList.toggle('hidden', !on);
  part('confirmList', toConfirm.length);
  part('toSortList', toSort.length);
  part('changeLog', (ctx.state.changeLog || []).length);
  updateCount();
  refreshWaiting();
}

function renderChangeLog() {
  const log = ctx.state.changeLog || [];
  $('changeLog').innerHTML = log.length ? `<ul class="result-list">${log.slice(0, 15).map((e) => `
    <li class="${e.undone ? 'undone' : 'ok'}">${e.undone ? '↺' : '✓'} ${esc(e.summary)} <small class="muted">${when(e.at)}${e.heard ? ` · ${t('heard')} “${esc(e.heard)}”` : ''}</small>
    ${e.undone ? `<small> (${t('undone')})</small>` : `<button type="button" class="small" data-undo="${esc(e.id)}">${t('Undo')}</button>`}</li>`).join('')}</ul>` : `<p class="empty-state">${t('No changes from voice yet.')}</p>`;
}

export async function updateCount() {
  try {
    const n = await pendingCount();
    $('voiceCount').textContent = n;
    $('voiceCount').classList.toggle('hidden', !n);
  } catch (e) { /* storage unavailable */ }
}

// Calm banner on the weekly board: changes from voice notes waiting for her OK (one tap: "Do them"),
// then activities that voice notes added or moved.
let waitingOk = 0;
export async function refreshWaiting() {
  try { waitingOk = await confirmCount(); } catch (e) { waitingOk = 0; }
  renderBanner();
}
let listening = 0; // notes being understood right now (from the device, by themselves)
let copying = null; // { i, n, p }: a note being copied from the device right now
// "Getting your voice note from the device… 40 %": waiting feels shorter when it is visibly moving (Nov 30 2026).
export function showCopying(c) { copying = c; renderBanner(); }
const NEW_BANNER_MS = 60 * 1000;
let newSeen = { count: 0, at: 0 }, newTimer = null;
export function renderBanner() {
  if (copying && !listening && !waitingOk) {
    const { i, n, p } = copying;
    $('voiceBanner').innerHTML = `<div class="voice-banner"><p><strong>${t('From your voice notes:')}</strong> ${n > 1 ? t('Getting voice note {i} of {n} from the device… {p} %', { i, n, p }) : t('Getting your voice note from the device… {p} %', { p })}</p></div>`;
    return;
  }
  if (listening && !waitingOk) {
    $('voiceBanner').innerHTML = `<div class="voice-banner"><p><strong>${t('From your voice notes:')}</strong> ${t(listening === 1 ? 'Got your voice note. Understanding it…' : 'Got {n} voice notes. Understanding them…', { n: listening })}</p></div>`;
    return;
  }
  if (waitingOk) {
    $('voiceBanner').innerHTML = `<div class="voice-banner"><p><strong>${t('From your voice notes:')}</strong> ${t(waitingOk === 1 ? '{n} change is waiting for your OK.' : '{n} changes are waiting for your OK.', { n: waitingOk })}</p><button class="primary" data-confirm-all>${t('Do them')}</button><button data-view-voice>${t('See them first')}</button></div>`;
    return;
  }
  let count = 0;
  DAYS.forEach((d) => PERIODS.forEach((p) => ctx.state.schedule[d][p].forEach((a) => a.voiceNew && count++)));
  // Dec 2 2026: this message goes after a minute (the "new" marks stay on the activities). Messages that need her
  // OK stay until she answers.
  if (count > newSeen.count) { newSeen = { count, at: Date.now() }; clearTimeout(newTimer); newTimer = setTimeout(renderBanner, NEW_BANNER_MS + 100); }
  else if (count < newSeen.count) newSeen.count = count;
  $('voiceBanner').innerHTML = count && Date.now() - newSeen.at < NEW_BANNER_MS ? `<div class="voice-banner"><p><strong>${t('From your voice notes:')}</strong> ${t(count === 1 ? '{n} activity was added or moved. It is marked “new”.' : '{n} activities were added or moved. They are marked “new”.', { n: count })}</p><button data-view-voice>${t('See changes')}</button><button data-clear-new>${t('Got it')}</button></div>` : '';
}

export function clearNewMarks() {
  const state = JSON.parse(JSON.stringify(ctx.state));
  DAYS.forEach((d) => PERIODS.forEach((p) => state.schedule[d][p].forEach((a) => delete a.voiceNew)));
  commit(state);
}

// Understand every note still waiting, by itself (no "Process" button): when the planner opens, when she comes
// back to it, and when notes arrive from the device. A calm line on the week says it is happening.
export async function processAll() {
  const box = $('voiceProgress');
  const count = await waitingToProcess().catch(() => 0);
  if (!count) return []; // nothing to do: nothing redrawn (she may be reading or typing on the page)
  listening = count; renderBanner(); box.classList.remove('hidden');
  let done = [];
  try {
    done = await processWaiting((n, i, total) => { box.textContent = t('Listening to note {i} of {n}…', { i: i + 1, n: total }); });
  } finally {
    listening = 0;
    box.textContent = done.length ? t(done.length > 1 ? '{n} notes processed.' : '{n} note processed.', { n: done.length }) : t('No waiting notes.');
    setTimeout(() => box.classList.add('hidden'), 4000);
    await refreshWaiting();
    updateCount();
    if (!$('voiceView').classList.contains('hidden')) renderVoiceView();
  }
  return done;
}

// Clicks on the voice page and banner. Returns true when handled.
export function handleVoiceClick(e, showView) {
  const play = e.target.closest('[data-play-note]');
  if (play) { playNote(play); return true; }
  const one = e.target.closest('[data-confirm-note]');
  if (one) { one.disabled = true; confirmNote(one.dataset.confirmNote).then((n) => { toast(n?.status === 'applied' ? t('Done.') : t('Done, except what I could not place (see “To sort”).')); refreshWaiting(); renderVoiceView(); }); return true; }
  const all = e.target.closest('[data-confirm-all]');
  if (all) { all.disabled = true; confirmAll().then((list) => { toast(t(list.length > 1 ? '{n} voice notes done.' : '{n} voice note done.', { n: list.length })); refreshWaiting(); if (!$('voiceView').classList.contains('hidden')) renderVoiceView(); }); return true; }
  const undo = e.target.closest('[data-undo]');
  if (undo && undo.closest('#voiceView')) { const r = undoChange(undo.dataset.undo); toast(r.message); renderVoiceView(); return true; }
  const retry = e.target.closest('[data-retry]');
  if (retry) {
    const text = $('fix-' + retry.dataset.retry).value.trim();
    if (!text) { toast(t('Type the words first.')); return true; }
    retryWithText(retry.dataset.retry, text).then((n) => { toast(n.status === 'applied' ? t('Added to the calendar.') : t('Still not sure; check the message.')); renderVoiceView(); });
    return true;
  }
  const anyway = e.target.closest('[data-anyway]');
  if (anyway) { anyway.disabled = true; doAnyway(anyway.dataset.anyway).then(() => { refreshWaiting(); renderVoiceView(); }); return true; }
  const re = e.target.closest('[data-reprocess]');
  if (re) { re.disabled = true; re.textContent = t('Listening…'); processNote(re.dataset.reprocess).then(() => renderVoiceView()); return true; }
  const del = e.target.closest('[data-delete-note]');
  if (del) { if (confirm(t('Delete this voice note?'))) deleteNote(del.dataset.deleteNote).then(renderVoiceView); return true; }
  if (e.target.closest('[data-view-voice]')) { showView('voice'); return true; }
  if (e.target.closest('[data-clear-new]')) { clearNewMarks(); return true; }
  return false;
}
