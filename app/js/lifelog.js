// Why did the planner restart? (Dec 2 2026)
//
// iPadOS closes a page that uses too much memory without telling it: the screen goes blank and the planner opens
// again. The planner cannot catch that moment, so it writes down what it is doing (copying a note, understanding
// one…). When it opens again and the last visit did not end normally while on screen, it keeps that line.
// The last 5 are in the device check's "Copy the results", so the team sees what was going on.
//
// A normal close, a reload, an update, or the iPad closing a page that was in the background do not count.

import { APP_VERSION } from './config.js';

const NOW = 'pwr-life';
const LOG = 'pwr-restarts';
const active = new Map(); // what → how many at once
let started = false;

const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch (e) { return fallback; } };
const doing = () => [...active.keys()].join(' + ') || 'nothing special';

function write(clean) {
  try {
    localStorage.setItem(NOW, JSON.stringify({ doing: doing(), at: Date.now(), clean, visible: document.visibilityState === 'visible', v: APP_VERSION }));
  } catch (e) { /* storage blocked: nothing to keep */ }
}

export function startLifeLog() {
  if (started) return;
  started = true;
  const last = read(NOW, null);
  if (last && !last.clean && last.visible) {
    const list = read(LOG, []);
    list.unshift({ at: last.at, doing: last.doing, v: last.v });
    try { localStorage.setItem(LOG, JSON.stringify(list.slice(0, 5))); } catch (e) { /* storage blocked */ }
  }
  write(false);
  window.addEventListener('pagehide', () => write(true));
  // In the background iPadOS may close the page at any time: that is normal, not counted.
  document.addEventListener('visibilitychange', () => write(document.visibilityState === 'hidden'));
}

// begin('understanding a voice note') … end('understanding a voice note'). Several can run at once.
export function begin(what) {
  active.set(what, (active.get(what) || 0) + 1);
  if (started) write(false);
}
export function end(what) {
  const n = (active.get(what) || 0) - 1;
  if (n > 0) active.set(what, n); else active.delete(what);
  if (started) write(false);
}

// [{ at, doing, v }], newest first.
export const restarts = () => read(LOG, []);
