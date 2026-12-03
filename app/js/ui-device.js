// Reminder device page: connect (Bluetooth or Wi-Fi), Sync now, Wi-Fi setup, demo device.
// Sync = hello → set clock → send the week (or restore it if this app is empty) → collect voice notes → understand them.
//
// Track: B - Data + device

import { MAX_DEVICE_ACTIVITIES, APP_VERSION } from './config.js';
import { ctx, commit } from './context.js';
import { BleTransport, FakeTransport, DeviceLink, SD_PROBLEM } from './device.js';
import { MqttTransport, newPairingCode, normalizeCode, topicId } from './device-wifi.js';
import { scheduleToLines, linesToSchedule, isScheduleEmpty, quietLines, deviceSignature, packState, unpackState, keepSafetyCopy, isDemo, backupSig } from './store.js';
import { t, fmtTime, fmtDate } from './i18n.js';
import { $, esc, toast } from './ui-kit.js';
import { scheduleFor } from './ui-week.js';
import { saveNote, hasDeviceNote, waitingToProcess } from './voice/notes.js';
import { holdListening } from './voice/wakeword.js';
import { begin, end, restarts } from './lifelog.js';
import { toPlayableWav, wavInfo, encodeImaAdpcmWav, decodeImaAdpcm } from './voice/wav.js';
import { processAll, renderVoiceView, updateCount, refreshWaiting, showCopying } from './voice/inbox.js';

let link = null;

// Step-by-step sync messages for the team, shown in the browser console only when switched on:
// localStorage.setItem('pwr-debug', '1') (and removeItem to switch off). Warnings and errors always show.
const debugLog = (...args) => { try { if (localStorage.getItem('pwr-debug')) console.log(...args); } catch (e) { /* storage blocked */ } };
let deviceBusy = false;
export const isDeviceBusy = () => deviceBusy;
const idleWaiters = [];
const deviceIdle = () => new Promise((resolve) => idleWaiters.push(resolve));

// One talk with the device at a time (this page, and other tabs over Wi-Fi). Background work (picking up notes,
// the automatic copy) simply skips its turn when the device is busy. When SHE presses Sync or Connect, it waits
// for the background work to finish and then goes on, instead of "busy, try again" (Nov 30 2026).
// wait: { onWait } = show a message while waiting. Bluetooth without a link cannot wait: the iPad only shows the
// device list right after her tap.
async function withDevice(operation, onBusy = () => undefined, { onWait = null } = {}) {
  const canWait = !!onWait && (useDemo() || useWifi() || !!link?.t.connected);
  if (deviceBusy) {
    if (!canWait) return onBusy();
    onWait();
    while (deviceBusy) await deviceIdle();
  }
  deviceBusy = true;
  try {
    const locks = useWifi() ? globalThis.navigator?.locks : null;
    if (locks) {
      if (canWait) {
        // Another tab of the planner is using the device: wait for it (at most 2 minutes).
        const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(120000) : undefined;
        try {
          return await locks.request('pwr-device', signal ? { signal } : {}, () => operation());
        } catch (e) {
          if (e?.name === 'AbortError' || e?.name === 'TimeoutError') return onBusy();
          throw e;
        }
      }
      return await locks.request('pwr-device', { ifAvailable: true }, (lock) => (lock ? operation() : onBusy()));
    }
    return await operation();
  } finally {
    deviceBusy = false;
    idleWaiters.splice(0).forEach((resolve) => resolve());
  }
}

// ?.: the page can be hidden while the planner is still starting (no state yet).
const useDemo = () => !!ctx.state?.settings?.demoDevice;
const useWifi = () => !useDemo() && ctx.state?.settings?.connection === 'wifi';

function makeTransport() {
  if (useDemo()) return new FakeTransport();
  if (useWifi()) return new MqttTransport(ctx.state.settings.wifi);
  return new BleTransport();
}

function setConnected(on, msg) {
  $('deviceStatus').textContent = msg;
  $('deviceDot').classList.toggle('on', on);
  $('deviceBadge').textContent = on ? t('Connected') : t('Not connected');
  $('deviceBadge').classList.toggle('good', on);
  $('disconnectBtn').classList.toggle('hidden', !on); // shown only when there is something to disconnect (review Dec 2)
}

export function connect() {
  return withDevice(connectDevice, () => {
    $('syncStatus').textContent = t('The reminder device is busy. Try again in a moment.');
  }, { onWait: () => { $('syncStatus').textContent = t('Getting your voice notes from the device first… one moment.'); } });
}

async function connectDevice() {
  const transport = makeTransport();
  if (!useDemo() && !useWifi() && !BleTransport.supported()) {
    setConnected(false, t('Bluetooth is not available in this browser'));
    toast(t('On iPad, use Wi-Fi (see “How the planner reaches the device”) or open the planner in Bluefy. On a laptop, use Chrome or Edge.'), 5000);
    return null;
  }
  try {
    $('deviceStatus').textContent = useWifi() ? t('Reaching the device over Wi-Fi…') : t('Searching for the reminder device…');
    await transport.connect();
    transport.onDisconnect = () => { link = null; setConnected(false, t('Device disconnected')); };
    // The relay says "offline": that can be an old message (Dec 2 2026), so ask once anyway, for a shorter time.
    // If the device does not answer, hello() says it is offline and what to check.
    if (useWifi() && transport.deviceOnline === false) transport.helloTimeout = 8000;
    link = new DeviceLink(transport);
    const hi = await link.hello();
    link.info = hi;
    setConnected(true, t('Connected to {name}', { name: transport.name }) + (hi.version ? '' : t(' (first-try firmware: schedule only)')));
    toast(t('Reminder device connected.'));
    return link;
  } catch (err) {
    link = null;
    transport.disconnect?.();
    setConnected(false, err.name === 'NotFoundError' ? t('No device selected') : t('Connection failed: {error}', { error: t(err.message) }));
    return null;
  }
}

export function disconnect() {
  link?.t.disconnect();
  link = null;
  setConnected(false, t('Not connected'));
}
// A quiet reset of the connection (background work): no message, the next talk connects again.
// say: change the Device page's status line (only when the device was missed several times in a row).
function dropLink({ say = true } = {}) {
  if (!link) return;
  try { link.t.disconnect(); } catch (e) { /* already closed */ }
  link = null;
  // Dec 2 2026: "it says not connected while the device records or syncs": say it is normal and comes back alone.
  if (say && $('deviceStatus')) setConnected(false, t('Not reachable right now (the device may be recording or sending). The planner tries again by itself every 10 seconds while it is open.'));
}
// When the iPad wakes up or changes network, an open connection to the relay may be dead without knowing it:
// start fresh next time (unless a sync is running right now).
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { if (!deviceBusy && useWifi()) dropLink({ say: false }); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && !deviceBusy && useWifi()) dropLink({ say: false }); });
}

// Keep the screen on during a sync: a web app pauses when the iPad goes to sleep.
async function keepAwake() {
  try { return await navigator.wakeLock?.request('screen'); } catch (e) { return null; }
}

export async function sync() {
  const out = $('syncStatus');
  return withDevice(async () => {
    const lock = await keepAwake();
    try { await runSync(out); } finally { lock?.release?.().catch(() => {}); }
  }, () => {
    out.textContent = t('The reminder device is busy. Try again in a moment.');
  }, { onWait: () => { out.textContent = t('Getting your voice notes from the device first… then your sync starts by itself.'); } });
}

async function runSync(out) {
  if (!link || !link.t.connected) {
    out.textContent = t('Connecting…');
    if (!(await connectDevice())) { out.textContent = t('Not synced. Connect the device first.'); return; }
  }
  try {
    let info;
    try {
      info = await link.hello(); // also refreshes counts and the packet size
    } catch (first) {
      // The old connection may be dead without knowing it (the iPad slept, or moved between Wi-Fi and data):
      // start a fresh one and ask once more (Dec 2 2026: "Sync stopped: the device did not answer").
      console.warn('[SYNC] No answer on the old connection; trying a fresh one:', first.message);
      disconnect();
      out.textContent = t('Connecting…');
      if (!(await connectDevice())) { out.textContent = t('Sync stopped: {error} Nothing was lost; try again.', { error: $('deviceStatus').textContent }); return; }
      info = await link.hello();
    }
    console.info('[SYNC] Audio transfer mode:', link.noteBatches ? 'NOTE_BATCH' : 'NOTE_GET', '| Device:', info.name, '| Protocol:', info.version);
    await link.setTime();
    out.textContent = useWifi() ? t('Syncing over Wi-Fi… please keep this screen open.') : t('Syncing… please keep this screen open and the device close by.');

    // 0. v3: an untouched planner (new iPad, Safari cleared, new Home Screen icon) and a copy on the device:
    //    offer to put her planner back, before anything is sent.
    let restored = false;
    if ((info.version || 0) >= 3 && !ctx.state.touched) {
      const copy = await link.getState().catch(() => null);
      if (copy && confirm(t('Your planner has a copy on the device (saved {date}). Put it back on this iPad?', { date: fmtDate(new Date(copy.savedAt), { month: 'long', day: 'numeric' }) }))) {
        keepSafetyCopy(ctx.state, 'before a restore');
        const state = await unpackState(copy.bytes);
        commit({ ...state, touched: true });
        restored = true;
      }
    }

    // 1. Week: send it, unless this app is empty and the device still has a copy (then restore).
    let weekMsg = '';
    if (ctx.weekOffset === 0 && isScheduleEmpty(ctx.state.schedule) && info.scheduleCount > 0) {
      if (confirm(t('This planner is empty, but the device still has {n} activities. Restore them from the device?', { n: info.scheduleCount }))) {
        const lines = await link.getBackup();
        const { schedule, library } = linesToSchedule(lines, ctx.state.library);
        commit({ ...ctx.state, schedule, library });
        weekMsg = t('Restored {n} activities from the device.', { n: lines.length });
      } else {
        weekMsg = t('Nothing sent: the empty planner did not overwrite the device.');
      }
    } else {
      const lines = scheduleToLines(scheduleFor(0)); // always this week, even while another week is on screen
      if (lines.length > MAX_DEVICE_ACTIVITIES) {
        weekMsg = t('The device holds {max} activities; this week has {n}. Only the first {max} were sent.', { max: MAX_DEVICE_ACTIVITIES, n: lines.length }) + ' ';
        lines.length = MAX_DEVICE_ACTIVITIES;
      }
      out.textContent = t('Sending your week…');
      // Clock times go as a 5th field only to firmware that understands them (protocol v2).
      const timed = scheduleToLines(scheduleFor(0), { times: (info.version || 0) >= 2 }).slice(0, lines.length);
      await link.sendSchedule(timed);
      commit({ ...ctx.state, deviceSync: { at: Date.now(), sig: deviceSignature({ schedule: scheduleFor(0) }) } });
      weekMsg += t('Week sent ({n} activities).', { n: lines.length });
      const quiet = quietLines(scheduleFor(0), ctx.state.library);
      if (quiet.length && (await link.sendQuiet(quiet))) weekMsg += ' ' + t(quiet.length > 1 ? '{n} quiet times sent.' : '{n} quiet time sent.', { n: quiet.length });
    }

    // 1b. v3: the full copy of the planner on the device (also done automatically after changes).
    if ((info.version || 0) >= 3) {
      await link.sendState(await packState(ctx.state));
      ctx.state.deviceBackup = { at: Date.now(), sig: backupSig(ctx.state) };
      if (restored) weekMsg = t('Your planner was put back from the device.') + ' ' + weekMsg;
    }

    // 2. Voice notes: copy each one, check it, then let the device delete it.
    const got = await collectNotes(link, (i, n, p) => { out.textContent = t('Collecting voice note {i} of {n}… {p} % (keep this screen open)', { i, n, p }); });
    const collected = got.collected;
    const later = got.failed ? ' ' + t(got.failed > 1 ? '{n} voice notes will come at the next sync (nothing lost).' : '{n} voice note will come at the next sync (nothing lost).', { n: got.failed }) : '';
    out.textContent = `${t('Synced at {time}.', { time: fmtTime(new Date()).replace(/\.$/, '') })} ${weekMsg}${collected ? ' ' + t(collected > 1 ? '{n} voice notes collected.' : '{n} voice note collected.', { n: collected }) : ''}${later}`;
    renderDemoPanel();
    updateCount();
  } catch (err) {
    console.error('Planner sync failed:', err);
    out.textContent = t('Sync stopped: {error} Nothing was lost; try again.', { error: friendlyError(err) });
  } finally {
    // 3. Understand every note that came in (even if the sync stopped half way), by itself, once each.
    understandNotes();
  }
}

// Plain words instead of browser jargon, for the rare case a sync stops.
function friendlyError(err) {
  const m = err?.message || String(err);
  if (/IDBDatabase|database|transaction|IndexedDB/i.test(m)) return t('the iPad paused the planner’s storage for a moment.');
  return t(m);
}

// Understanding runs in the background; the week shows a calm line, then "Do them" (Voice notes, inbox.js).
function understandNotes() {
  (async () => {
    if (!(await waitingToProcess().catch(() => 0))) return;
    const lock = await keepAwake();
    try { await processAll(); } catch (e) { console.warn('Voice notes not understood this time:', e.message); }
    finally { lock?.release?.().catch(() => {}); }
  })();
}

// ---------- demo device panel ----------

export function renderDemoPanel() {
  const body = $('demoDeviceBody');
  $('demoDevicePanel')?.classList.toggle('hidden', !useDemo()); // a team tool: shown only when the team turned it on
  if (!useDemo()) { body.innerHTML = `<p class="muted">${t('Off. Turn on “Demo device” in Settings to test without hardware.')}</p>`; return; }
  body.innerHTML = `
    <p><strong>On.</strong> Connect and Sync now use the pretend device. It keeps ${FakeTransport.storedCount()} activities and ${FakeTransport.notes.length} voice note${FakeTransport.notes.length === 1 ? '' : 's'} waiting.</p>
    <div class="row"><label class="file-button"><input id="demoNoteInput" type="file" accept="audio/*"><span>Put a recording on the demo device</span></label>
    <button class="small" id="demoClearBtn">Erase the demo device's week</button></div>
    <p class="muted">Use any audio file (e.g. a voice memo saying “Add laundry on Friday morning”). Then Sync now: the app collects it like a real device note.</p>`;
  $('demoNoteInput').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    let bytes = await file.arrayBuffer();
    const info = wavInfo(bytes);
    // A plain 16-bit WAV is compressed like the real device does, so the demo follows the same path.
    if (info && info.format === 1 && info.channels === 1) bytes = encodeImaAdpcmWav(new Int16Array(bytes, info.data.offset, info.data.size >> 1), info.sampleRate);
    FakeTransport.addRecording(bytes);
    toast(t('“{name}” is waiting on the demo device.', { name: file.name }));
    renderDemoPanel();
  };
  $('demoClearBtn').onclick = () => { FakeTransport.clearSchedule(); toast(t('Demo device week erased.')); renderDemoPanel(); };
}

// ---------- connection choice + Wi-Fi setup ----------

const saveSettings = (changes) => commit({ ...ctx.state, settings: { ...ctx.state.settings, ...changes } });

export function renderConnection() {
  const s = ctx.state.settings;
  $('connectionSelect').value = s.connection === 'wifi' ? 'wifi' : 'bluetooth';
  $('wifiPanel').classList.toggle('hidden', s.connection !== 'wifi');
  $('deviceHelp').textContent = useDemo()
    ? t('The demo device is on (Settings): Connect and Sync use the pretend device.')
    : s.connection === 'wifi'
      ? t('Works in any browser, including Safari on iPad. The device must be switched on and connected to Wi-Fi.')
      : t('On iPad, open this planner in the Bluefy browser to use Bluetooth. On a laptop, use Chrome or Edge.');
  // Dec 3 2026 (display only): a visitor without a device reads what it is, and the setup stays folded until
  // opened. "Connect" and "Sync now" show once a Wi-Fi device is set up (before, they could only fail).
  const ready = !!wifiReady();
  const noDevice = !ready && !useDemo() && s.connection === 'wifi';
  $('deviceIntro')?.classList.toggle('hidden', !noDevice);
  $('deviceBadge')?.classList.toggle('hidden', noDevice);
  document.querySelector('#deviceView .device-cols')?.classList.toggle('hidden', noDevice);
  const w = s.wifi || {};
  $('wifiCodeShow').textContent = normalizeCode(w.code) || '—';
  // For the team: the channel this code opens. The device prints the same "STATUS_TOPIC=pwr/…/status" line in its
  // serial monitor at start; if the two differ, the device has a different pairing code (Dec 2 2026).
  const code = normalizeCode(w.code);
  if (code) topicId(code).then((id) => { $('wifiChannel').textContent = t('Device channel: pwr/{id}/status. The device’s serial monitor shows the same STATUS_TOPIC line when its pairing code matches.', { id }); }).catch(() => {});
  else $('wifiChannel').textContent = '';
  // Fill the fields only when not being typed in.
  if (document.activeElement?.closest?.('#wifiPanel') == null) {
    $('wifiCode').value = w.code || '';
    $('wifiBroker').value = w.broker || '';
    $('wifiUser').value = w.username || '';
    $('wifiPass').value = w.password || '';
  }
}

function readWifiForm() {
  const typed = $('wifiCode').value.trim();
  const code = normalizeCode(typed);
  if (typed && !code) { toast(t('The pairing code has 12 letters and digits, like ABCD-EFGH-JKLM.')); return null; }
  return { code, broker: $('wifiBroker').value.trim(), username: $('wifiUser').value.trim(), password: $('wifiPass').value };
}

function saveWifi() {
  const wifi = readWifiForm();
  if (!wifi) return null;
  disconnect();
  saveSettings({ wifi });
  return wifi;
}

// ---------- Device check (Dec 2 2026): every step of the link, one line each ----------
// "Make sure the test will let us know what's working and what's not": each step says ✓ / ! / ✗ in plain words and
// what to look at next (the app, the relay, or the device's serial monitor). "Copy the results" puts them in a text.
// It does what a Sync does (clock, this week), but leaves voice notes on the device: the planner collects them after.
const MARK = { ok: '✓', warn: '!', fail: '✗', skip: '–' };
let checkLog = [];
function checkLine(state, title, detail = '') {
  checkLog.push(`${MARK[state]} ${title}${detail ? ' — ' + detail : ''}`);
  const li = document.createElement('li');
  li.className = 'check-' + state;
  li.innerHTML = `<span class="check-mark" aria-hidden="true">${MARK[state]}</span><div><strong>${esc(title)}</strong>${detail ? `<p>${esc(detail)}</p>` : ''}</div>`;
  $('wifiChecks').append(li);
}
const secs = (ms) => (ms / 1000).toFixed(1);

async function checkSteps(wifi) {
  // 1. Setup
  const code = normalizeCode(wifi.code);
  if (!code || !wifi.broker) {
    checkLine('fail', t('1. Wi-Fi setup'), !code ? t('No pairing code. Make one with “New code”, or type the device’s code.') : t('No relay address. Type the relay address from the relay account.'));
    return false;
  }
  const id = await topicId(code);
  checkLine('ok', t('1. Wi-Fi setup'), t('Channel: pwr/{id}/status. The device’s serial monitor must show the same STATUS_TOPIC line.', { id }));
  // 2. Relay
  const tr = new MqttTransport(wifi);
  try {
    let t0 = Date.now();
    try { await tr.connect(); } catch (err) {
      checkLine('fail', t('2. Relay'), t('Not reached: {error}', { error: t(err.message) }));
      return false;
    }
    checkLine('ok', t('2. Relay'), t('Reached in {s} s.', { s: secs(Date.now() - t0) }));
    // 3. What the relay knows about the device
    const seen = tr.deviceOnline;
    checkLine(seen === true ? 'ok' : 'warn', t('3. Device on the relay'), seen === true ? t('The relay says the device is online.')
      : seen === false ? t('The relay says the device is offline (it was connected before, then went away). Asking it anyway.')
        : t('The relay has never seen the device on this channel. Asking it anyway.'));
    // 4. Hello
    tr.helloTimeout = 20000;
    const l = new DeviceLink(tr);
    t0 = Date.now();
    let info;
    try { info = await l.hello(); } catch (err) {
      checkLine('fail', t('4. Device answers'), seen === true
        ? t('No answer in 20 s. The device is connected but not answering: it may be recording, or busy. On its serial monitor, a “Decrypted: HELLO|1” line means the message arrived.')
        : t('No answer in 20 s. The device is not connected to this relay. On its serial monitor, look for “Secure MQTT connected!”. “MQTT connection failed” or “Broker host is not configured” means its relay address, username or password differs from this planner’s: type F on the device and enter them again.'));
      return false;
    }
    const took = Date.now() - t0;
    const about = t('Answered in {s} s: {name}, {n} activities, {m} voice notes waiting.', { s: secs(took), name: info.name || '?', n: info.scheduleCount, m: info.notesCount });
    if (info.storage === false) checkLine('fail', t('4. Device answers'), about + ' ' + t(SD_PROBLEM));
    else checkLine(took < 4000 ? 'ok' : 'warn', t('4. Device answers'), took < 4000 ? about : about + ' ' + t('Slow: the device code gets slower after each recording. Flash the fixed device code.'));
    // 5. Clock
    try { await l.setTime(); checkLine('ok', t('5. Device clock'), t('Set to this iPad’s time.')); } catch (err) {
      checkLine('fail', t('5. Device clock'), t(err.message));
    }
    // 6. This week
    if (isScheduleEmpty(scheduleFor(0)) && (info.scheduleCount || 0) > 0) {
      checkLine('skip', t('6. Week sent'), t('Not sent: this planner’s week is empty and the device still has activities.'));
    } else {
      const lines = scheduleToLines(scheduleFor(0), { times: (l.version || 0) >= 2 }).slice(0, MAX_DEVICE_ACTIVITIES);
      try {
        t0 = Date.now();
        await l.sendSchedule(lines);
        commit({ ...ctx.state, deviceSync: { at: Date.now(), sig: weekSig() } });
        checkLine('ok', t('6. Week sent'), t('The device saved {n} activities ({s} s). Its screen shows them.', { n: lines.length, s: secs(Date.now() - t0) }));
      } catch (err) {
        checkLine('fail', t('6. Week sent'), t(err.message));
      }
    }
    // 7. Voice notes
    let notes;
    try {
      t0 = Date.now();
      notes = await l.listNotes();
      const took7 = Date.now() - t0;
      checkLine(took7 < 4000 ? 'ok' : 'warn', t('7. Voice notes on the device'), t('{n} waiting (list took {s} s).', { n: notes.length, s: secs(took7) }) + (took7 < 4000 ? '' : ' ' + t('Slow: the device code gets slower after each recording. Flash the fixed device code.')));
    } catch (err) {
      checkLine('fail', t('7. Voice notes on the device'), t(err.message));
      return false;
    }
    // 8. One note copied (left on the device; the planner collects it by itself afterwards)
    if (!notes.length) {
      checkLine('skip', t('8. A voice note copied'), t('No note waiting. Hold the device’s record button, speak, let go, then check again.'));
      return true;
    }
    try {
      t0 = Date.now();
      const bytes = await l.getNote(notes[0].id);
      const info8 = wavInfo(bytes.buffer);
      let seconds = '?', loud = null;
      if (info8?.format === 0x11) {
        const pcm = decodeImaAdpcm(bytes.buffer, info8);
        seconds = secs(pcm.length / info8.sampleRate * 1000);
        let peak = 0;
        for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
        loud = peak / 32768;
      }
      const base = t('Copied in {s} s: {d} s of audio, loudest sound {p} %.', { s: secs(Date.now() - t0), d: seconds, p: loud == null ? '?' : Math.round(loud * 100) });
      checkLine(loud != null && loud < 0.03 ? 'warn' : 'ok', t('8. A voice note copied'),
        base + ' ' + (loud != null && loud < 0.03 ? t('Very quiet: speak closer, or set MIC_SHIFT back to 14 on the device.') : t('It stays on the device until the planner collects it (within about 10 s).')));
    } catch (err) {
      checkLine('fail', t('8. A voice note copied'), t(err.message));
      return false;
    }
    return true;
  } finally { tr.disconnect(); }
}

async function testWifi() {
  const wifi = saveWifi();
  if (!wifi) return;
  const out = $('wifiStatus');
  $('wifiChecks').innerHTML = '';
  $('wifiCopy').classList.add('hidden');
  checkLog = [];
  out.textContent = t('Checking… keep this screen open (up to a minute).');
  await withDevice(async () => {
    disconnect();
    let ok = false;
    try { ok = await checkSteps(wifi); } catch (err) { checkLine('fail', t('Check stopped'), friendlyError(err)); }
    const bad = checkLog.filter((x) => x.startsWith(MARK.fail)).length, slow = checkLog.filter((x) => x.startsWith(MARK.warn)).length;
    out.textContent = ok && !bad && !slow ? t('Everything works.') : bad || !ok ? t('Something does not work: see the line marked ✗.') : t('It works, with warnings: see the lines marked !.');
    $('wifiCopy').classList.remove('hidden');
  }, () => { out.textContent = t('The reminder device is busy. Try again in a moment.'); },
  { onWait: () => { out.textContent = t('Getting your voice notes from the device first… one moment.'); } });
}

async function copyCheck() {
  // Dec 2 2026: the last times the iPad closed the planner while it was on screen, and what it was doing.
  const stops = restarts().map((r) => `  ${new Date(r.at).toLocaleString()} (${r.v}): ${r.doing}`);
  const text = [`Planner ${APP_VERSION} · ${new Date().toLocaleString()}`, ...checkLog,
    stops.length ? `Restarts on their own (newest first):\n${stops.join('\n')}` : 'Restarts on their own: none recorded'].join('\n');
  try { await navigator.clipboard.writeText(text); toast(t('Results copied. Paste them in a message.')); } catch (e) {
    const area = document.createElement('textarea'); area.value = text; area.readOnly = true; area.className = 'check-copy';
    $('wifiCopy').after(area); area.select();
  }
}

export function wireConnection() {
  $('connectionSelect').onchange = (e) => { disconnect(); saveSettings({ connection: e.target.value }); renderConnection(); };
  $('wifiNewCode').onclick = () => {
    if (normalizeCode(ctx.state.settings.wifi?.code) && !confirm(t('Make a new pairing code? The device will need the new code too.'))) return;
    $('wifiCode').value = newPairingCode();
    saveWifi();
    renderConnection();
    toast(t('New pairing code made. Type it into the device setup page.'));
  };
  $('wifiSave').onclick = () => { if (saveWifi()) { renderConnection(); toast(t('Wi-Fi setup saved.')); } };
  $('wifiTest').onclick = testWifi;
  $('wifiCopy').onclick = copyCheck;
}

// ---------- Automatic copy of the planner on the device (v3) ----------
// Team decision, Nov 2026: backups must be automatic, she should never have to deal with them, and her data
// must never be at risk. A few seconds after a change, when the device can be reached without her doing
// anything (Wi-Fi set up, the demo device, or Bluetooth already connected), the whole planner is copied to it.
// Over Wi-Fi it is end-to-end encrypted (device-wifi.js); the device keeps the copy and the one before it.
let backupTimer = null;
const BACKUP_DELAY_MS = 6000; // Dec 2 2026: 20 s → 6 s, the week first (see WEEK_SETTLE_MS)

const wifiReady = () => ctx.state.settings.connection === 'wifi' && ctx.state.settings.wifi?.broker && normalizeCode(ctx.state.settings.wifi?.code);

// v0.14 (Dec 2 2026): the week itself goes to the device by itself too, not only with "Sync now". The real device
// (ESP32-WROOM firmware, protocol 1) has no planner copy, so before this nothing was sent automatically.
const weekSig = () => deviceSignature({ schedule: scheduleFor(0) });
const weekChanged = () => ctx.state.deviceSync?.sig !== weekSig();
const copyChanged = (l) => (l ? l.version >= 3 : true) && ctx.state.deviceBackup?.sig !== backupSig(ctx.state);

export function scheduleAutoBackup() {
  if (isDemo() || !ctx.state.touched) return;
  if (!weekChanged() && !copyChanged(link?.t.connected ? link : null)) return;
  if (!link?.t.connected && !useDemo() && !wifiReady()) return; // Bluetooth: only when she presses Sync
  clearTimeout(backupTimer);
  backupTimer = setTimeout(runAutoBackup, BACKUP_DELAY_MS);
}

// Send this week if it changed since the device last got it. Never sends an empty planner over a device that
// still holds activities (the same rule as Sync now, which asks first). Returns true when the week was sent.
let lastWeekTry = 0;
// The week comes before voice notes (team decision, Dec 2 2026: "it's more important to receive the schedule than
// notes"). A change goes to the device 5 s after her last edit (was 20 s), before any note is copied, and between
// the pieces of a note that is being copied. Notes still all come, right after.
const WEEK_SETTLE_MS = 5000;
let weekSeen = { sig: null, at: 0 }; // when the week itself last changed (other saves do not count)
const weekDue = () => {
  if (!ctx.state.touched || !weekChanged()) return false;
  const sig = weekSig();
  if (sig !== weekSeen.sig) weekSeen = { sig, at: Date.now() };
  return Date.now() - weekSeen.at > WEEK_SETTLE_MS;
};
async function weekFirst(l) {
  if (!weekDue()) return false;
  try { return await sendWeekIfChanged(l, l.info); } catch (e) { console.warn('Week not sent this time:', e.message); return false; }
}
async function sendWeekIfChanged(l, info) {
  if (!weekChanged()) return false;
  if (Date.now() - lastWeekTry < 15000 && lastWeekTry) return false; // a refused send is tried again 15 s later (was 1 min)
  if (info?.storage === false) return false; // the SD card is off: the device tries it again by itself, and says when it works
  lastWeekTry = Date.now();
  if (isScheduleEmpty(scheduleFor(0)) && (info?.scheduleCount || 0) > 0) return false;
  const lines = scheduleToLines(scheduleFor(0), { times: (l.version || 0) >= 2 }).slice(0, MAX_DEVICE_ACTIVITIES);
  await l.sendSchedule(lines);
  const quiet = quietLines(scheduleFor(0), ctx.state.library);
  if (quiet.length) await l.sendQuiet(quiet).catch(() => false);
  lastWeekTry = 0;
  commit({ ...ctx.state, deviceSync: { at: Date.now(), sig: weekSig() } });
  debugLog('[AUTO] Week sent to the device:', lines.length, 'activities');
  return true;
}

async function quietLink() {
  if (link?.t.connected) return link;
  if (!useDemo() && !wifiReady()) return null; // Bluetooth needs her tap to connect: wait for the next Sync
  const transport = makeTransport();
  try {
    await transport.connect();
    if (useWifi() && transport.deviceOnline === false) { transport.disconnect(); return null; }
    const l = new DeviceLink(transport);
    l.info = await l.hello();
    // The device keeps its time-zone offset only until it restarts: set the clock on every new link (v0.14), so it
    // never shows the wrong day after a power cut. TIME is a command every firmware version understands.
    await l.setTime().catch((e) => console.warn('Device clock not set this time:', e.message));
    link = l;
    transport.onDisconnect = () => { if (link === l) link = null; };
    // The automatic check reached the device: say so on the Device page (before, it kept showing "Not connected").
    if ($('deviceStatus')) setConnected(true, t('Connected. The planner checks the device by itself every 10 seconds while it is open.'));
    return l;
  } catch (error) {
    transport.disconnect();
    throw error;
  }
}

export async function runAutoBackup() {
  if (isDemo() || !ctx.state.touched) return false;
  return withDevice(async () => {
    try {
      const l = await quietLink();
      if (!l || !l.version) return false;
      const info = await l.hello(); // fresh counts (is the device's week empty?)
      await sendWeekIfChanged(l, info);
      if (l.version >= 3) {
        const sig = backupSig(ctx.state);
        if (ctx.state.deviceBackup?.sig !== sig) {
          await l.sendState(await packState(ctx.state));
          ctx.state.deviceBackup = { at: Date.now(), sig };
        }
      }
      renderBackupLine();
      return true;
    } catch (error) {
      console.warn('Automatic copy to the device not done this time:', error.message);
      dropLink();
      return false;
    }
  }, () => {
    scheduleAutoBackup();
    return false;
  });
}

// The save line in the top bar shows when the device last got a copy (main.js draws the rest).
export function renderBackupLine() { document.dispatchEvent(new CustomEvent('pwr-backup')); }

// Copy every voice note waiting on the device, check it, then let the device delete it.
// Returns { collected, failed }. A note that fails stays on the device for next time; the others still come.
// A note already on this iPad (the device did not hear "delete it" last time) is not saved twice.
async function collectNotes(l, onProgress) {
  l.beforeBatch = () => weekFirst(l); // a week change made meanwhile does not wait for the notes
  holdListening(true);
  begin('copying voice notes from the device');
  try { return await collectNotes_(l, onProgress); } finally { l.beforeBatch = null; holdListening(false); end('copying voice notes from the device'); }
}
async function collectNotes_(l, onProgress) {
  debugLog('[SYNC] Requesting note list');
  const notes = await l.listNotes();
  debugLog('[SYNC] Available notes:', notes);
  let collected = 0, failed = 0;
  for (const [i, n] of notes.entries()) {
    await weekFirst(l);
    // A note without a time (the WROOM firmware always sends 0, and every 5-second note has the same size) cannot be
    // told apart by its number alone if the device ever starts numbering again: it is copied first and recognised
    // by its content, so a new note is never deleted unsaved (review Dec 2 2026).
    let deviceKey = `${n.id}|${n.time}|${n.bytes}`;
    try {
      if (n.time && await hasDeviceNote(deviceKey)) {
        debugLog(`[SYNC] Note ${n.id} is already on this iPad: only deleting it on the device`);
        await l.deleteNote(n.id);
        continue;
      }
      const t0 = Date.now();
      const bytes = await l.getNote(n.id, (p) => onProgress?.(i + 1, notes.length, Math.round(p * 100)));
      debugLog(`[SYNC] Note ${n.id} received, ${bytes.length} bytes in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
      if (!n.time) {
        let h = 2166136261; // FNV-1a over the audio: the same recording always gives the same key
        for (let k = 0; k < bytes.length; k++) { h ^= bytes[k]; h = Math.imul(h, 16777619) >>> 0; }
        deviceKey = `${n.id}|0|${n.bytes}|${h.toString(16)}`;
        if (await hasDeviceNote(deviceKey)) {
          debugLog(`[SYNC] Note ${n.id} is already on this iPad (same audio): only deleting it on the device`);
          await l.deleteNote(n.id);
          continue;
        }
      }
      const audio = toPlayableWav(bytes.buffer);
      await saveNote({ source: 'device', bytes: audio.buffer, mime: audio.mime, recordedAt: n.time ? n.time * 1000 : Date.now(), deviceKey, copyMs: Date.now() - t0 });
      collected++;
      updateCount();
      understandNotes(); // start understanding this note now, while the next one is still being copied (Nov 30 2026)
      try { await l.deleteNote(n.id); } catch (e) { console.warn(`[SYNC] Note ${n.id} saved; the device will be asked to delete it next time:`, e.message); }
      debugLog(`[SYNC] Completed ${collected}/${notes.length} notes`);
    } catch (error) {
      failed++;
      console.warn(`[SYNC] Note ${n.id} not collected this time:`, error.message);
      if (!l.t.connected) { failed += notes.length - i - 1; break; } // the link is gone: the rest wait for next time
    }
  }
  return { collected, failed };
}

// ---------- Voice notes from the device, picked up by themselves over Wi-Fi (team decision, Nov 2026) ----------
// While the planner is open and Wi-Fi is set up, it looks for new notes on the device every few minutes, so she
// never has to press Sync: they are understood on this iPad and wait for her one-tap OK ("Do them" on the week).
// Every 10 s while the planner is on screen: a short "hello" tells how many notes wait, so it costs almost nothing,
// and a note recorded on the device shows up within about 10 seconds (was 3 minutes, then 30 s; Nov 30 2026).
const NOTE_CHECK_MS = 10 * 1000;
let pickupStarted = false;
let missedChecks = 0;
export function startNotePickup() {
  if (pickupStarted) return;
  pickupStarted = true;
  const check = async () => {
    if (document.visibilityState !== 'visible' || isDemo()) return;
    if (wifiReady()) {
      await withDevice(async () => {
        try {
          const l = await quietLink();
          if (!l || l.version < 1) return;
          const info = await l.hello();
          missedChecks = 0; // the device answered
          if (info.storage === false && $('deviceStatus')) setConnected(true, t(SD_PROBLEM));
          // A new week (Sunday morning) or a change made while the device was off reaches it here too.
          l.info = info;
          await weekFirst(l); // the week before the notes
          if (!info.notesCount) return;
          const wakeLock = await keepAwake();
          // The week shows "Getting your voice note from the device… 40 %" while it is copied.
          try { await collectNotes(l, (i, n, p) => showCopying({ i, n, p })); } finally { showCopying(null); wakeLock?.release?.().catch(() => {}); }
        } catch (error) {
          console.warn('Voice notes not picked up this time:', error.message);
          // The next check starts a fresh connection. A device busy recording or sending misses one or two checks:
          // "Not reachable" is shown only after 3 misses in a row (about 30 s).
          missedChecks++;
          dropLink({ say: missedChecks >= 3 });
        }
      });
    }
    understandNotes(); // also any note left half done earlier (does nothing when none wait)
  };
  setInterval(check, NOTE_CHECK_MS);
  // Dec 2 2026: the speech model is no longer loaded "just in case" 8 s after opening. It held several hundred MB
  // for the whole visit, and on an iPad that made the planner slow and made iPadOS restart the page (it closes
  // pages that use a lot of memory). It now loads when a note needs it and is let go a minute later (transcribe.js).
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(check, 2000); });
  setTimeout(check, 4000);
}
