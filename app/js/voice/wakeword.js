// "Hey Cal": say it and the voice-note window opens and starts recording (team decision, Nov 2026).
//
// - Off until she turns it on (Settings → Voice understanding → "Listen for Hey Cal").
// - Runs on this iPad only (wakeword-core.js, openWakeWord models in app/models/wake): nothing is sent online.
// - Listens only while the planner is open and on screen: iPadOS pauses the microphone otherwise. While it is on,
//   a switch at the top turns it off in one tap (Settings → Voice turns it on).
// - One microphone, shared with the voice-note recorder and kept while the planner is open (mic.js), so the iPad
//   asks "Allow microphone?" once per opening at most (client feedback, Nov 30 2026).
// - Paused while the voice-note window is open, so her note itself never re-triggers it.
// - Until the "Hey Cal" model is trained (docs/hey-cal-training.md), the free test word "Hey Jarvis" is used,
//   and Settings says so. Dropping app/models/wake/hey_cal.onnx in the folder switches to "Hey Cal".
//
// Track: C - Rules + voice

import { ctx, commit } from '../context.js';
import { $, toast } from '../ui-kit.js';
import { t } from '../i18n.js';
import { WakeWordDetector, CHUNK, To16k } from './wakeword-core.js';
import { getMic, releaseMic } from './mic.js';

const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';
const MODELS = 'models/wake/';
// Which word: app/models/wake/word.json (kept offline like every app file). Until "Hey Cal" is trained it names
// the free test word "Hey Jarvis"; after training: { "file": "hey_cal.onnx", "label": "Hey Cal", "test": false }.
const FALLBACK = { file: 'hey_jarvis_v0.1.onnx', label: 'Hey Jarvis', test: true };
const COOLDOWN_MS = 3000;

let detector = null, word = null, loading = null;
let audio = null;       // { stream, ctx, node, source }
let buffer = new Float32Array(0), busy = false, paused = false, lastHit = 0;
let holds = 0; // Dec 2 2026: > 0 while a voice note is copied or understood (holdListening)
let onWake = () => {};
let needsTap = false;   // the iPad holds sound until a tap (nothing started yet)
let needsResume = false; // listening was paused (screen off, other app) and the iPad wants a tap to resume
let blocked = false;    // the microphone is not allowed for the planner

export const wakeWordLabel = () => (word ? word.label : 'Hey Cal');
export const wakeWordIsTest = () => !!word?.test;
export const isListening = () => !!audio && !paused;

async function pickWord() {
  try {
    const w = await (await fetch(MODELS + 'word.json')).json();
    if (w?.file && w?.label) return w;
  } catch (e) { /* first time offline: the test word */ }
  return FALLBACK;
}

async function loadDetector() {
  if (detector) return detector;
  loading = loading || (async () => {
    word = await pickWord();
    const ort = await import(`${ORT}ort.wasm.min.mjs`);
    ort.env.wasm.wasmPaths = ORT;
    ort.env.wasm.numThreads = 1; // no special server headers needed (GitHub Pages)
    const d = new WakeWordDetector(ort, { mel: MODELS + 'melspectrogram.onnx', embedding: MODELS + 'embedding_model.onnx', word: MODELS + word.file });
    await d.load();
    detector = d;
    return d;
  })();
  try { return await loading; } finally { loading = null; }
}

async function feed(samples16k) {
  const all = new Float32Array(buffer.length + samples16k.length);
  all.set(buffer);
  all.set(samples16k, buffer.length);
  buffer = all;
  if (busy) return;           // still working on the last step: the sound waits in the buffer
  busy = true;
  try {
    while (buffer.length >= CHUNK && !paused && !holds) {
      const chunk = buffer.slice(0, CHUNK);
      buffer = buffer.slice(CHUNK);
      const score = await detector.process(chunk);
      if (score >= detector.threshold && Date.now() - lastHit > COOLDOWN_MS) {
        lastHit = Date.now();
        buffer = new Float32Array(0);
        onWake();
        break;
      }
    }
    if (buffer.length > CHUNK * 25) buffer = buffer.slice(-CHUNK * 2); // fell behind (slow iPad): skip ahead
  } catch (e) {
    console.warn('Hey Cal listening stopped:', e.message);
    stopListening();
  } finally { busy = false; }
}

// iPad rule: sound may only start inside a tap ("click" or "touchend", NOT "pointerdown"), and before anything is
// awaited. So the sound context is made first, at once, and the slow parts (models, microphone) come after.
// Bug found Dec 1 2026: the context was made after loading the models, and from "pointerdown": on an iPad the
// switch stayed on "Tap to start listening" for ever and never listened.
function openSound() {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ac = new AC();
  const resumed = ac.resume().catch(() => {});
  return { ac, resumed };
}

let lastError = ''; // why listening could not start, shown in Settings → Voice (Dec 2 2026: on the iPad it failed
                    // with no visible reason, so nobody could tell what was wrong)

let starting = null;
export function startListening() {
  starting = starting || startListening_().finally(() => { starting = null; renderIndicator(); });
  return starting;
}
// v0.14.3 (Dec 2 2026), the iPad order: everything that needs her tap starts AT ONCE, inside the tap — the sound
// context and the microphone question — and the slow part (loading the Hey Cal models, 2–5 s) comes after, while
// the microphone already runs. Before, the microphone was asked for only after the models had loaded, when the
// iPad no longer counted it as her tap, and starting the microphone could pause the sound with nothing resuming it.
async function startListening_() {
  if (audio) { paused = false; renderIndicator(); return true; }
  if (!navigator.mediaDevices?.getUserMedia) { lastError = t('This browser cannot listen for the wake word.'); toast(lastError); return false; }
  const sound = openSound();          // 1. inside the tap
  const micAsk = getMic();            // 2. inside the tap too (one shared microphone, mic.js)
  micAsk.catch(() => {});             // handled below
  lastError = '';
  try {
    renderIndicator(t('Getting ready…'));
    let stream;
    try { stream = await micAsk; } catch (e) { sound.ac.close?.(); throw e; }
    const ac = sound.ac;
    const source = ac.createMediaStreamSource(stream);
    const node = ac.createScriptProcessor(4096, 1, 1); // same method as the voice recorder (works on every iPad browser)
    const resample = new To16k(ac.sampleRate); // smoothed, blocks joined (wakeword-core.js, Dec 2 2026)
    node.onaudioprocess = (e) => { if (!paused && !holds && detector) feed(resample.push(e.inputBuffer.getChannelData(0))); };
    source.connect(node);
    node.connect(ac.destination); // silent output; needed for the browser to run it
    audio = { stream, ctx: ac, node, source };
    // 3. iPadOS may pause the sound when the microphone starts: ask once more. If it still waits, the next tap
    //    anywhere starts it ("Tap to start listening", the unlock handler below).
    await sound.resumed;
    if (ac.state !== 'running') await ac.resume().catch(() => {});
    needsResume = ac.state !== 'running';
    // 4. The models (sound already flows; nothing is listened for until they are ready).
    await loadDetector();
    if (!ctx.state.settings.wakeWord) { stopListening(); return false; } // turned off while it was getting ready
    paused = !!$('modalRoot')?.innerHTML.trim(); // a window is open (e.g. the voice note): wait until it closes
    needsTap = false;
    blocked = false;
    renderIndicator();
    return true;
  } catch (e) {
    if (!audio && sound.ac.state !== 'closed') sound.ac.close?.().catch?.(() => {});
    stopListening();
    blocked = e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
    needsTap = false;
    lastError = blocked ? t('The microphone is not allowed for the planner.') : `${e?.name || 'Error'}: ${e?.message || e}`;
    console.warn('Hey Cal could not start:', e);
    if (blocked) toast(t('The microphone is blocked for the planner. Help shows how to allow it (Safari: “aA” → Website Settings → Microphone → Allow).'), 9000);
    else if (ctx.state.settings.wakeWord) {
      // Anything else: the switch goes back to off, so it never says "on" while nothing listens, and the reason
      // stays written under the switch in Settings.
      commit({ ...ctx.state, settings: { ...ctx.state.settings, wakeWord: false } });
      toast(t('Listening could not start, so it is off. The reason is in Settings → Voice.'), 8000);
    }
    renderIndicator();
    return false;
  }
}

export function stopListening() {
  if (audio) {
    try { audio.node.disconnect(); audio.source.disconnect(); } catch (e) { /* already stopped */ }
    releaseMic(audio.stream);
    audio.ctx.close?.();
  }
  audio = null;
  needsResume = false;
  if (!ctx.state?.settings.wakeWord) needsTap = false;
  buffer = new Float32Array(0);
  renderIndicator();
}

// While the voice-note window is open, the wake word is not listened for (and its sound is thrown away).
export function pauseListening(on) {
  paused = on;
  buffer = new Float32Array(0);
  if (!on && detector) detector.reset();
  renderIndicator();
}

// Dec 2 2026: while a voice note from the device is copied or understood, the wake word waits. Both at once made
// the iPad slow, and they used the most memory at the same moment (the iPad then closed and reopened the planner).
// Her own voice-note window already pauses it. The microphone stays on, so listening resumes with no tap.
export function holdListening(on) {
  holds = Math.max(0, holds + (on ? 1 : -1));
  buffer = new Float32Array(0);
  if (!holds && detector) detector.reset();
}

// The switch at the top: always shown (when this browser can listen), on or off in one tap.
export const redrawWakeSwitch = () => renderIndicator(); // after a change of language
function renderIndicator(text) {
  const el = $('wakeIndicator');
  if (!el) return;
  const can = !!navigator.mediaDevices?.getUserMedia;
  const on = !!ctx.state?.settings.wakeWord;
  // Shown once she has turned listening on at least once, and then it stays, on or off (Dec 2 2026: it vanished
  // when turned off, so she could not turn it back on from the top). Someone who never used it does not see it.
  const used = on || !!ctx.state?.settings.wakeUsed;
  el.classList.toggle('hidden', !can || !used);
  el.setAttribute('aria-checked', on);
  const w = { word: wakeWordLabel() };
  // Until "Hey Cal" is trained, the switch says plain words: it never shows the test word, which is not the word
  // in her printed guide (critique Nov 30). The test word is only named in Settings.
  const plain = wakeWordIsTest();
  el.querySelector('.wake-text').textContent = !on ? (plain ? t('Listening: off') : t('“{word}” off', w))
    : text || (blocked && !audio ? t('Microphone blocked: tap for help')
    : (needsTap && !audio) || needsResume ? (plain ? t('Tap to start listening') : t('Tap to listen for “{word}”', w))
    : audio && !paused ? (plain ? t('Listening') : t('Listening for “{word}”', w)) : (plain ? t('Listening: paused') : t('“{word}” paused', w)));
  const short = el.querySelector('.wake-short'); // the phone shows a short word next to the ear
  if (short) short.textContent = on ? t('On') : t('Off');
  el.classList.toggle('on', on);
  el.classList.toggle('live', on && !!audio && !paused && !needsResume);
  // Settings → Voice says the word that really works (review Dec 2: it said "Hey Cal" while the test word was on).
  const title = $('wakeTitle'), about = $('wakeText'), status = $('wakeStatus');
  if (status) {
    // In Settings, under the switch: what is happening now, in words (and why, when it could not start).
    status.textContent = on ? el.querySelector('.wake-text').textContent : lastError ? t('Not listening. Last try: {reason}', { reason: lastError }) : '';
    status.classList.toggle('warn', !!lastError || blocked);
  }
  if (title) title.textContent = t('Listen for “{word}”', w);
  if (about) about.textContent = `${t('Say “{word}” and a voice note starts.', w)} ${t('Works only while the planner is open and on screen. Understood on this iPad, nothing is sent online.')}${plain ? ' ' + t('“Hey Cal” is still being trained; until then the word is “{word}”.', w) : ''}`;
}

export async function setWakeWord(on) {
  commit({ ...ctx.state, settings: { ...ctx.state.settings, wakeWord: on, ...(on ? { wakeUsed: true } : {}) } });
  if (on) {
    const ok = await startListening();
    if (ok) toast(wakeWordIsTest() ? t('Listening for “{word}” (test word until “Hey Cal” is trained).', { word: wakeWordLabel() }) : t('Listening for “{word}”.', { word: wakeWordLabel() }));
  } else stopListening();
}

// Start (if she turned it on), follow the screen (off when hidden, back when shown), and the label's tap.
export function initWakeWord(whenHeard) {
  onWake = whenHeard;
  pickWord().then((w) => { word = word || w; renderIndicator(); }); // the switch shows the right word at once
  const tryStart = () => { if (ctx.state.settings.wakeWord && !audio && document.visibilityState === 'visible') startListening(); };
  // Screen off or another app: the sound pauses but the microphone is kept, so coming back asks nothing.
  // Only if iPadOS really ended the microphone (after a long time away) is it started again.
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'hidden') { audio?.ctx.suspend?.().catch(() => {}); return; }
    if (!audio) return tryStart();
    if (!audio.stream.getAudioTracks().some((tr) => tr.readyState === 'live')) { stopListening(); return tryStart(); }
    try { await audio.ctx.resume(); } catch (e) { /* checked just below */ }
    needsResume = audio.ctx.state !== 'running';
    renderIndicator();
  });
  // iPad: sound may only start after a tap. The first tap anywhere starts (or resumes) listening if it is on.
  // "click" and "touchend" count as a tap for the iPad; "pointerdown" does not.
  const unlock = (e) => {
    if (e.target?.closest?.('#wakeIndicator, #wakeToggle')) return; // the switches handle their own tap
    if (needsTap) { needsTap = false; tryStart(); }
    if (needsResume && audio) { audio.ctx.resume().then(() => { needsResume = audio?.ctx.state !== 'running'; renderIndicator(); }).catch(() => {}); }
  };
  ['touchend', 'click', 'keydown'].forEach((type) => document.addEventListener(type, unlock, { capture: true }));
  // The switch at the top is a real switch: a tap always turns it off when it is on (Dec 1 2026: on the iPad it
  // could not be turned off while it was waiting or getting ready). Only when it is waiting for a tap
  // ("Tap to start listening") does this tap start it instead.
  $('wakeIndicator')?.addEventListener('click', () => {
    const s = ctx.state.settings;
    if (!s.wakeWord) return setWakeWord(true);
    if ((needsTap || needsResume) && !blocked) {
      needsTap = false;
      if (needsResume && audio) { audio.ctx.resume().then(() => { needsResume = audio?.ctx.state !== 'running'; renderIndicator(); }).catch(() => {}); return; }
      tryStart();
      return;
    }
    if (blocked && !audio) { setWakeWord(false); blocked = false; document.dispatchEvent(new CustomEvent('pwr:help', { detail: 'micHelp' })); return; }
    setWakeWord(false);
  });
  // Any open window (voice note, a form…) pauses listening: her note never re-triggers it, and a window
  // never opens on top of another. Listening comes back when the window closes.
  const root = $('modalRoot');
  if (root) new MutationObserver(() => { const open = !!root.innerHTML.trim(); if (open !== paused && audio) pauseListening(open); }).observe(root, { childList: true });
  renderIndicator();
  tryStart();
}
