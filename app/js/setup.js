// "Make it mine": a short, friendly setup (client feedback, Nov 30 2026: "a button that will ask the questions
// that are necessary for personalizing… easy, user friendly and pretty").
//
// - One question per screen, big answers, a live preview, "Skip" on every step, "Back" keeps the answers
//   (GOV.UK "one question per page"; W3C cognitive accessibility guide: say how many steps, show a summary,
//   let people go back).
// - Only settings that already exist: language, text size, colours, opening page, energy for a full day,
//   iPad reminders, "Hey Cal", quiet activities. Nothing is saved until "Done", then all at once (one Undo).
//   The language changes at once, so the next questions are in that language.
// - Opened from Settings, Help and the week's "More" menu. Everything can be changed later in Settings.
//
// Track: A - Interface

import { ctx, commit, snapshotUndo, undo } from './context.js';
import { DAYS, PERIODS, setDayLoadLimit, DAY_LOAD_LIMIT } from './config.js';
import { $, esc, shape, toast, showPanelModal, closeModal } from './ui-kit.js';
import { t, periodHours, tPeriod, clock } from './i18n.js';
import { wakeWordLabel, setWakeWord } from './voice/wakeword.js';

const SIZES = [['small', 'Small', 15], ['standard', 'Standard', 17], ['large', 'Large', 19], ['xlarge', 'Extra large', 22]];
const THEMES = [['sage', 'Warm light', '#f5f0e6', '#4a5530'], ['dim', 'Dark', '#1f201b', '#b9c78f'], ['lavender', 'Soft lavender', '#f4f1f6', '#57447a'], ['ocean', 'Soft blue', '#eef2f3', '#1f5670'], ['peach', 'Soft peach', '#f8efe8', '#7d4027']];
const WEIGHT = { easy: 1, moderate: 2.5, high: 3.5 }; // same weights as "My energy level" (ui-week.js)

// A full day as counts, guessed back from the saved limit (5.5 → 3 easy + 1 moderate).
function countsFor(limit) {
  let best = { easy: 3, moderate: 1, high: 0 }, gap = Infinity;
  for (let h = 0; h <= 3; h++) for (let m = 0; m <= 4; m++) for (let e = 0; e <= 6; e++) {
    const d = Math.abs(e + m * WEIGHT.moderate + h * WEIGHT.high - limit);
    if (d < gap - 1e-9) { gap = d; best = { easy: e, moderate: m, high: h }; }
  }
  return best;
}

export function openSetup({ setLanguage } = {}) {
  const s = ctx.state.settings;
  const a = {
    size: s.size || 'standard', theme: s.theme || 'sage', startView: s.startView === 'day' ? 'day' : 'weekly',
    ...countsFor(DAY_LOAD_LIMIT), remind: s.appReminders !== false, wake: !!s.wakeWord,
    quiet: new Set(ctx.state.library.filter((x) => x.quiet).map((x) => x.id)),
  };
  const quietChoices = () => ctx.state.library.filter((x) => x.energy !== 'rest').slice(0, 12);

  const steps = [
    { key: 'lang', q: () => t('Which language?'), sub: () => (s.lang === 'fr' ? 'Which language?' : 'Quelle langue ?'),
      opts: () => [['en', 'English'], ['fr', 'Français']], value: () => ctx.state.settings.lang || 'en',
      set: (v) => setLanguage?.(v) },
    { key: 'size', q: () => t('Is this text easy to read?'), sub: () => t('Pick the size that feels comfortable. Look at the preview.'),
      opts: () => SIZES.map(([v, l, px]) => [v, t(l), { style: `font-size:${px}px` }]) },
    { key: 'theme', q: () => t('Which colours are calm for your eyes?'), sub: () => t('Dark is softer in the evening. Lowering the iPad’s brightness also helps.'),
      opts: () => THEMES.map(([v, l, bg, ac]) => [v, t(l), { swatch: `linear-gradient(135deg, ${bg} 55%, ${ac} 55%)` }]) },
    { key: 'startView', q: () => t('When you open the planner, what do you want to see?'), sub: () => '',
      opts: () => [['weekly', t('My whole week'), { note: t('All 7 days at once') }], ['day', t('Just today'), { note: t('One day, bigger and calmer') }]] },
    { key: 'energy', q: () => t('On a full day, how much can you do?'), sub: () => t('The planner tells you gently when a day gets fuller than this.') },
    { key: 'remind', q: () => t('Should the iPad remind you before activities?'), sub: () => t('30 minutes before. You can untick “Remind me” on any activity.'),
      opts: () => [[true, t('Yes, remind me')], [false, t('No reminders on the iPad')]] },
    { key: 'wake', q: () => t('Do you want to start a voice note by saying “{word}”?', { word: wakeWordLabel() }), sub: () => t('The iPad listens only while the planner is open. A switch at the top turns it off at any time.'),
      opts: () => [[true, t('Yes, listen for “{word}”', { word: wakeWordLabel() })], [false, t('No, I will tap “Voice note”')]] },
    { key: 'quiet', q: () => t('During which activities should the device stay quiet?'), sub: () => t('No buzz or beep then. Its reminders wait until after. Tick none, one or more.'),
      skipIf: () => !quietChoices().length },
  ].filter((st) => !st.skipIf?.());

  let i = -1; // -1: welcome, steps.length: summary

  const preview = () => {
    const px = (SIZES.find((x) => x[0] === a.size) || SIZES[1])[2];
    const th = THEMES.find((x) => x[0] === a.theme) || THEMES[0];
    const dark = a.theme === 'dim';
    const ink = dark ? '#ede8db' : '#2b2a28', surf = dark ? '#2a2b24' : '#fffdf8', mut = dark ? '#cfc8b8' : '#46423c';
    const dots = (n, k) => `<span class="setup-dots" aria-hidden="true">${shape(k).repeat(n)}</span>`;
    return `<div class="setup-preview" style="background:${th[2]};color:${ink}" aria-hidden="true">
      <span class="setup-pv-label" style="color:${mut}">${t('Preview')}</span>
      <div class="setup-pv-card" style="background:${surf};font-size:${px}px">
        <div class="setup-pv-head"><b>${a.startView === 'day' ? t('Today') : t('My week')}</b></div>
        <div><b>${tPeriod('Afternoon')}</b> <span style="color:${mut}">${esc(periodHours('Afternoon'))}</span></div>
        <div class="setup-pv-item yellow">${shape('yellow')} <b>${clock('15:00')}</b> ${t('Physiotherapy')}</div>
        <div class="setup-pv-item green">${shape('green')} ${t('Short walk')}</div>
        ${a.remind ? `<div style="color:${mut};font-size:.85em">🔔 ${t('Reminder at {time}', { time: clock('14:30') })}</div>` : ''}
        <div style="color:${mut};font-size:.85em">${t('A full day:')} ${dots(a.easy, 'green')}${dots(a.moderate, 'yellow')}${dots(a.high, 'red')}</div>
      </div>
      <span class="setup-pv-accent" style="background:${th[3]}"></span>
    </div>`;
  };

  const choice = (st, [v, label, extra = {}]) => {
    const cur = st.value ? st.value() : a[st.key];
    const on = cur === v;
    return `<button type="button" class="setup-opt${on ? ' on' : ''}" aria-pressed="${on}" data-v="${esc(String(v))}"${extra.style ? ` style="${extra.style}"` : ''}>${extra.swatch ? `<span class="setup-swatch" style="background:${extra.swatch}"></span>` : ''}<span>${esc(label)}${extra.note ? `<small>${esc(extra.note)}</small>` : ''}</span></button>`;
  };

  const body = () => {
    if (i < 0) {
      return `<p class="setup-kicker">${t('Make it mine')}</p><h3 class="setup-q" id="setupQ">${t('Let’s set up your planner')}</h3>
        <p class="setup-sub">${t('{n} short questions, about 2 minutes. Skip any of them. You can change everything later in Settings.', { n: steps.length })}</p>
        <div class="setup-nav"><button type="button" class="primary" data-go="next">${t('Start')}</button><button type="button" data-go="close">${t('Not now')}</button></div>`;
    }
    if (i >= steps.length) {
      const th = THEMES.find((x) => x[0] === a.theme) || THEMES[0];
      const sz = SIZES.find((x) => x[0] === a.size) || SIZES[1];
      const lines = [
        `${ctx.state.settings.lang === 'fr' ? 'Français' : 'English'} · ${t(sz[1])} · ${t(th[1])}`,
        a.startView === 'day' ? t('Opens on today') : t('Opens on the whole week'),
        t('A full day: {e} easy, {m} moderate, {h} high', { e: a.easy, m: a.moderate, h: a.high }),
        a.remind ? t('Reminders 30 minutes before') : t('No reminders on the iPad'),
        a.wake ? t('Listening for “{word}”', { word: wakeWordLabel() }) : t('“{word}” off', { word: wakeWordLabel() }),
        a.quiet.size ? t('Quiet during: {list}', { list: ctx.state.library.filter((x) => a.quiet.has(x.id)).map((x) => x.name).join(', ') }) : '',
      ].filter(Boolean);
      return `<p class="setup-kicker">${t('All set')}</p><h3 class="setup-q" id="setupQ">${t('Here is your planner')}</h3>
        <ul class="setup-summary">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
        <div class="setup-nav"><button type="button" class="primary" data-go="done">${t('Done')}</button><button type="button" data-go="back">${t('Back')}</button></div>`;
    }
    const st = steps[i];
    let opts = '';
    if (st.key === 'energy') {
      opts = [['easy', t('Easy'), 'green', 6], ['moderate', t('Moderate'), 'yellow', 4], ['high', t('High'), 'red', 3]].map(([k, l, e, max]) =>
        `<div class="setup-stepper"><span class="e-${e}"><span class="shape" aria-hidden="true">${shape(e)}</span> ${esc(l)}</span><span class="setup-ctl"><button type="button" data-dec="${k}" aria-label="${esc(t('Fewer {kind}', { kind: l }))}" ${a[k] <= 0 ? 'disabled' : ''}>−</button><output aria-live="polite">${a[k]}</output><button type="button" data-inc="${k}" data-max="${max}" aria-label="${esc(t('More {kind}', { kind: l }))}" ${a[k] >= max ? 'disabled' : ''}>+</button></span></div>`).join('')
        + `<p class="setup-sub">${t('A high activity is followed by 30 minutes of rest.')}</p>`;
    } else if (st.key === 'quiet') {
      opts = `<div class="setup-ticks">${quietChoices().map((x) => `<button type="button" class="setup-opt small${a.quiet.has(x.id) ? ' on' : ''}" aria-pressed="${a.quiet.has(x.id)}" data-quiet="${esc(x.id)}">${shape(x.energy)} ${esc(x.name)}</button>`).join('')}</div>`;
    } else opts = st.opts().map((o) => choice(st, o)).join('');
    return `<div class="setup-progress" aria-hidden="true">${steps.map((_, k) => `<i class="${k <= i ? 'on' : ''}"></i>`).join('')}</div>
      <p class="setup-kicker">${t('Question {i} of {n}', { i: i + 1, n: steps.length })}</p>
      <h3 class="setup-q" id="setupQ">${esc(st.q())}</h3>${st.sub() ? `<p class="setup-sub">${esc(st.sub())}</p>` : ''}
      <div class="setup-opts" role="group" aria-labelledby="setupQ">${opts}</div>
      <div class="setup-nav"><button type="button" class="primary" data-go="next">${t('Next')}</button><button type="button" data-go="back">${t('Back')}</button><span class="sp"></span><button type="button" class="setup-skip" data-go="next">${t('Skip')}</button></div>`;
  };

  const modal = showPanelModal(t('Make it mine'), '<div class="setup" id="setupBox"></div>');
  modal.classList.add('setup-modal');
  const box = $('setupBox');
  const draw = (focusFirst = true) => {
    box.innerHTML = `<div class="setup-left">${body()}</div>${preview()}`;
    if (focusFirst) (box.querySelector('.setup-opt.on, .setup-opt, .setup-nav .primary'))?.focus();
  };

  const finish = () => {
    snapshotUndo();
    const state = { ...ctx.state, settings: { ...ctx.state.settings, size: a.size, theme: a.theme, startView: a.startView } };
    if (a.remind) delete state.settings.appReminders; // "yes": automatic (on until a device is synced, which reminds instead)
    else state.settings.appReminders = false;
    state.library = ctx.state.library.map((x) => ({ ...x, quiet: a.quiet.has(x.id) }));
    state.schedule = Object.fromEntries(DAYS.map((d) => [d, Object.fromEntries(PERIODS.map((p) => [p, (ctx.state.schedule[d]?.[p] || []).map((x) => (x.activityId && state.library.some((l) => l.id === x.activityId) ? { ...x, quiet: a.quiet.has(x.activityId) } : x))]))]));
    const total = a.easy * WEIGHT.easy + a.moderate * WEIGHT.moderate + a.high * WEIGHT.high;
    const before = DAY_LOAD_LIMIT; // kept apart from the planner state, so Undo puts it back by hand
    if (total) setDayLoadLimit(total);
    commit(state);
    if (a.wake !== !!ctx.state.settings.wakeWord) setWakeWord(a.wake); // this tap also lets the iPad start the microphone
    closeModal();
    toast(t('Your planner is set up. Change anything later in Settings.'), 8000, { label: t('Undo'), run: () => { setDayLoadLimit(before); undo(); } });
  };

  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    const st = steps[i];
    if (b.dataset.go === 'close') return closeModal();
    if (b.dataset.go === 'done') return finish();
    if (b.dataset.go === 'next') { i = Math.min(steps.length, i + 1); return draw(); }
    if (b.dataset.go === 'back') { i = Math.max(-1, i - 1); return draw(); }
    if (b.dataset.inc) { a[b.dataset.inc] = Math.min(Number(b.dataset.max), a[b.dataset.inc] + 1); return draw(false); }
    if (b.dataset.dec) { a[b.dataset.dec] = Math.max(0, a[b.dataset.dec] - 1); if (!a.easy && !a.moderate && !a.high) a.easy = 1; return draw(false); }
    if (b.dataset.quiet) { const id = b.dataset.quiet; a.quiet.has(id) ? a.quiet.delete(id) : a.quiet.add(id); return draw(false); }
    if (b.dataset.v !== undefined && st) {
      const raw = b.dataset.v;
      const v = raw === 'true' ? true : raw === 'false' ? false : raw;
      if (st.set) st.set(v); else a[st.key] = v;
      if (st.key === 'lang') modal.querySelector('#panelModalTitle').textContent = t('Make it mine');
      draw(false);
      box.querySelector(`[data-v="${CSS.escape(raw)}"]`)?.focus();
    }
  });
  draw();
}
