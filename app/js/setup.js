// "Make it mine": a short, friendly setup (client feedback, Nov 30 2026: "a button that will ask the questions
// that are necessary for personalizing… easy, user friendly and pretty").
//
// v0.13 (Dec 1 2026): also the first thing a new person sees (welcome.js), with "Skip, set up later" on the first
// screen and "Skip" on every question. Six questions, the ones that change how the planner looks and works for her:
// language, text size, colours, how she plans a day (times of day and / or clock times), her energy level (in
// words, no numbers) and "Steps to remember". Reminders are chosen on each activity ("Remind me"); listening for
// "Hey Cal" and quiet times stay in Settings, so the first use stays short.
// - One question per screen, big answers, a live preview, "Back" keeps the answers (GOV.UK "one question per page";
//   W3C COGA: say how many steps, show a summary, let people go back). Research for older adults and brain injury
//   (NN/g onboarding; COGA): short, optional, skippable, everything can be changed later.
// - Nothing is saved until "Done", then all at once (one Undo). The language changes at once.
//
// Track: A - Interface

import { ctx, commit, snapshotUndo, undo } from './context.js';
import { $, esc, shape, toast, showPanelModal, closeModal } from './ui-kit.js';
import { t, periodHours, tPeriod, clock, nameText } from './i18n.js';
import { currentLimit, explainHtml, choicesHtml, saveLevel, levelName, syncDayLimit } from './energy-level.js';
import { sampleWeek, isScheduleEmpty } from './store.js';

const SIZES = [['small', 'Small', 15], ['standard', 'Standard', 17], ['large', 'Large', 19], ['xlarge', 'Extra large', 22]];
const THEMES = [['sage', 'Warm light', '#f5f0e6', '#4a5530'], ['dim', 'Dark', '#1f201b', '#b9c78f'], ['lavender', 'Soft lavender', '#f4f1f6', '#57447a'], ['ocean', 'Soft blue', '#eef2f3', '#1f5670'], ['peach', 'Soft peach', '#f8efe8', '#7d4027']];
export const STYLES = [
  ['blocks', 'By time of day', 'Morning, Afternoon, Evening. Simple, like a paper calendar.'],
  ['both', 'Time of day, and a clock time when needed', 'For appointments at a set time, for example 10:30.'],
  ['times', 'By clock time', 'Each activity gets a time, for example 10:30.'],
];

// firstRun: the welcome for a new person (welcome.js). onDone: what comes next (the short tour).
export function openSetup({ setLanguage, firstRun = false, onDone } = {}) {
  const s = ctx.state.settings;
  const a = {
    size: s.size || 'standard', theme: s.theme || 'sage', planStyle: s.planStyle || 'both',
    limit: currentLimit(), steps: s.showSteps !== false,
    example: firstRun, // Dec 3 2026: a new visitor starts with an example week (ticked), to try it out; untick for an empty one
  };

  const allSteps = [
    { key: 'lang', q: () => t('Which language?'), sub: () => (s.lang === 'fr' ? 'Which language?' : 'Quelle langue ?'),
      opts: () => [['en', 'English'], ['fr', 'Français']], value: () => ctx.state.settings.lang || 'en',
      set: (v) => setLanguage?.(v) },
    { key: 'size', q: () => t('Is this text easy to read?'), sub: () => t('Pick the size that feels comfortable. Look at the preview.'),
      opts: () => SIZES.map(([v, l, px]) => [v, t(l), { style: `font-size:${px}px` }]) },
    { key: 'theme', q: () => t('Which colours are calm for your eyes?'), sub: () => t('Dark is softer in the evening. Lowering the iPad’s brightness also helps.'),
      opts: () => THEMES.map(([v, l, bg, ac]) => [v, t(l), { swatch: `linear-gradient(135deg, ${bg} 55%, ${ac} 55%)` }]) },
    { key: 'planStyle', q: () => t('How do you like to plan your day?'), sub: () => t('You can still add a clock time to any activity.'),
      opts: () => STYLES.map(([v, l, n]) => [v, t(l), { note: t(n) }]) },
    { key: 'energy', q: () => t('Which day sounds most like a good day for you?'), sub: () => '' },
    { key: 'steps', q: () => t('Do you want “Steps to remember”?'), sub: () => t('A short list under an activity, for example “Health card, list of questions”. You see it in One day and on paper.'),
      opts: () => [[false, t('No, keep it simple'), { note: t('You can turn it on later in Settings.') }], [true, t('Yes, show steps'), { note: t('Up to 5 short steps for an activity.') }]] },
  ];
  // Dec 3 2026: the first visit asks only what matters on day one (text size, a good day); the language is on the
  // welcome. Colours, how she plans and steps keep calm defaults and are in Settings → Make it mine. Before, a new
  // person went through about 14 screens before seeing the planner.
  const steps = firstRun ? allSteps.filter((st) => ['lang', 'size', 'energy'].includes(st.key)) : allSteps;

  let i = -1; // -1: welcome, steps.length: summary

  const preview = () => {
    const px = (SIZES.find((x) => x[0] === a.size) || SIZES[1])[2];
    const th = THEMES.find((x) => x[0] === a.theme) || THEMES[0];
    const dark = a.theme === 'dim';
    const ink = dark ? '#ede8db' : '#2b2a28', surf = dark ? '#2a2b24' : '#fffdf8', mut = dark ? '#cfc8b8' : '#46423c';
    const timeOf = (hhmm, always) => (a.planStyle === 'times' || (a.planStyle === 'both' && always) ? `<b>${clock(hhmm)}</b> ` : '');
    return `<div class="setup-preview" style="background:${th[2]};color:${ink}" aria-hidden="true">
      <span class="setup-pv-label" style="color:${mut}">${t('Preview')}</span>
      <div class="setup-pv-card" style="background:${surf};font-size:${px}px">
        <div><b>${tPeriod('Afternoon')}</b> <span style="color:${mut}">${esc(periodHours('Afternoon'))}</span></div>
        <div class="setup-pv-item yellow">${shape('yellow')} ${timeOf('15:00', true)}${t('Physiotherapy')}${a.steps ? `<div class="setup-pv-steps">${t('Steps to remember')}: ${t('Exercise sheet')}, ${t('Water bottle')}</div>` : ''}</div>
        <div class="setup-pv-item green">${shape('green')} ${timeOf('16:30', false)}${t('Short walk')}</div>
        <div class="setup-pv-bar" style="color:${mut}">${t('Energy for the day')}<span class="setup-pv-meter"><i style="width:${Math.round(Math.min(1, 3.5 / a.limit) * 100)}%"></i></span></div>
      </div>
      <span class="setup-pv-accent" style="background:${th[3]}"></span>
    </div>`;
  };

  const choice = (st, [v, label, extra = {}]) => {
    const cur = st.value ? st.value() : a[st.key];
    const on = cur === v;
    return `<button type="button" class="setup-opt${on ? ' on' : ''}" aria-pressed="${on}" data-v="${esc(String(v))}"${extra.style ? ` style="${extra.style}"` : ''}>${extra.swatch ? `<span class="setup-swatch" style="background:${extra.swatch}"></span>` : ''}<span>${esc(label)}${extra.note ? `<small>${esc(extra.note)}</small>` : ''}</span></button>`;
  };

  const langButtons = () => `<div class="setup-opts setup-lang" role="group" aria-label="Language / Langue">${[['en', 'English'], ['fr', 'Français']].map(([v, l]) => { const on = (ctx.state.settings.lang || 'en') === v; return `<button type="button" class="setup-opt${on ? ' on' : ''}" aria-pressed="${on}" data-lang="${v}" lang="${v}">${l}</button>`; }).join('')}</div>`;

  const body = () => {
    if (i < 0) {
      if (firstRun) {
        return `<h3 class="setup-q" id="setupQ">${t('Welcome to My Week, My Way')}</h3>
          <p class="setup-sub">${t('A calm planner that helps you spread your energy over the week.')}</p>
          ${langButtons()}
          <p class="setup-sub">${t('{n} quick questions, then a short tour. Skip anything.', { n: steps.length - 1 })}</p>
          ${isScheduleEmpty(ctx.state.schedule) ? `<button type="button" class="setup-opt example-opt${a.example ? ' on' : ''}" aria-pressed="${a.example}" data-example><strong>${t('Show an example week')}</strong><small>${t('To try it out. Clear it any time: Settings → Start again.')}</small></button>` : ''}
          <div class="setup-nav"><button type="button" class="primary" data-go="first">${t('Start')}</button><button type="button" data-go="skipall">${t('Skip, set up later')}</button></div>`;
      }
      return `<p class="setup-kicker">${t('Make it mine')}</p><h3 class="setup-q" id="setupQ">${t('Let’s set up your planner')}</h3>
        <p class="setup-sub">${t('{n} short questions, about 2 minutes. Skip any of them. You can change everything later in Settings.', { n: steps.length })}</p>
        <div class="setup-nav"><button type="button" class="primary" data-go="next">${t('Start')}</button><button type="button" data-go="close">${t('Not now')}</button></div>`;
    }
    if (i >= steps.length) {
      const th = THEMES.find((x) => x[0] === a.theme) || THEMES[0];
      const sz = SIZES.find((x) => x[0] === a.size) || SIZES[1];
      const style = STYLES.find((x) => x[0] === a.planStyle) || STYLES[1];
      const lines = [
        `${ctx.state.settings.lang === 'fr' ? 'Français' : 'English'} · ${t(sz[1])} · ${t(th[1])}`,
        t(style[1]),
        `${t('My energy level')}: ${levelName(a.limit)}`,
        a.steps ? t('Steps to remember: on') : t('Steps to remember: off'),
      ];
      return `<p class="setup-kicker">${t('All set')}</p><h3 class="setup-q" id="setupQ">${t('Here is your planner')}</h3>
        <ul class="setup-summary">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
        <p class="setup-sub">${t('Change any of it later in Settings.')}</p>
        <div class="setup-nav"><button type="button" class="primary" data-go="done">${firstRun ? t('Done, show me around') : t('Done')}</button><button type="button" data-go="back">${t('Back')}</button></div>`;
    }
    const st = steps[i];
    let opts = '';
    if (st.key === 'energy') opts = `<div class="lvl">${firstRun ? `<p class="setup-sub">${t('Pick the day that feels right. You can change it later.')}</p>` : explainHtml()}${choicesHtml(a.limit)}</div>`;
    else opts = st.opts().map((o) => choice(st, o)).join('');
    const skip = firstRun ? 1 : 0; // first use: the language was asked on the welcome screen
    return `<div class="setup-progress" aria-hidden="true">${steps.slice(skip).map((_, k) => `<i class="${k + skip <= i ? 'on' : ''}"></i>`).join('')}</div>
      <p class="setup-kicker">${t('Question {i} of {n}', { i: i + 1 - skip, n: steps.length - skip })}</p>
      <h3 class="setup-q" id="setupQ">${esc(st.q())}</h3>${st.sub() ? `<p class="setup-sub">${esc(st.sub())}</p>` : ''}
      <div class="setup-opts" role="group" aria-labelledby="setupQ">${opts}</div>
      <div class="setup-nav"><button type="button" class="primary" data-go="next">${t('Next')}</button><button type="button" data-go="back">${t('Back')}</button><span class="sp"></span><button type="button" class="setup-skip" data-go="next">${t('Skip')}</button></div>`;
  };

  const modal = showPanelModal(firstRun ? t('Getting started') : t('Make it mine'), '<div class="setup" id="setupBox"></div>');
  modal.classList.add('setup-modal');
  const box = $('setupBox');
  const draw = (focusFirst = true) => {
    box.innerHTML = `<div class="setup-left">${body()}</div>${preview()}`;
    if (focusFirst) (box.querySelector('.setup-nav .primary'))?.focus();
  };
  const retitle = () => { const h = modal.querySelector('#panelModalTitle'); if (h) h.textContent = firstRun ? t('Getting started') : t('Make it mine'); };

  // The example week: the sample activities, placed in the week, with her everyday activities kept in the list.
  const withExample = (state) => {
    if (!a.example || !isScheduleEmpty(state.schedule)) return state;
    const ex = sampleWeek();
    // Her everyday activities stay, except the ones the example already has (same id, or the same name in
    // English or French: "Walk" / "Marche"), so no activity shows twice.
    const ids = new Set(ex.library.map((x) => x.id));
    const names = new Set(ex.library.flatMap((x) => [x.name.toLowerCase(), nameText(x.name).toLowerCase()]));
    const keep = state.library.filter((x) => !ids.has(x.id) && !names.has(x.name.toLowerCase()) && !names.has(nameText(x.name).toLowerCase()));
    return { ...state, schedule: ex.schedule, series: ex.series || {}, library: [...ex.library, ...keep] };
  };
  const finish = () => {
    snapshotUndo();
    let state = withExample({ ...ctx.state, settings: { ...ctx.state.settings, size: a.size, theme: a.theme, planStyle: a.planStyle, showSteps: a.steps } });
    state = saveLevel(a.limit, state);
    commit(state);
    closeModal();
    if (firstRun) onDone?.();
    else toast(t('Your planner is set up. Change anything later in Settings.'), 8000, { label: t('Undo'), run: () => { undo(); syncDayLimit(); } });
  };

  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    const st = steps[i];
    if (b.dataset.go === 'close') return closeModal();
    if (b.dataset.go === 'skipall') { if (a.example) commit(withExample(ctx.state)); closeModal(); toast(t('You can set it up any time: Settings → Make it mine.'), 7000); return; }
    if (b.dataset.example !== undefined) { a.example = !a.example; draw(false); box.querySelector('[data-example]')?.focus(); return; }
    if (b.dataset.go === 'done') return finish();
    if (b.dataset.go === 'first') { i = 1; return draw(); } // the language was chosen on the welcome screen
    if (b.dataset.go === 'next') { i = Math.min(steps.length, i + 1); if (firstRun && i >= steps.length) return finish(); return draw(); } // first visit: straight to the tour, no summary
    if (b.dataset.go === 'back') { i = Math.max(-1, i - 1); if (firstRun && i === 0) i = -1; return draw(); } // first use: language is on the welcome screen
    if (b.dataset.lang) { setLanguage?.(b.dataset.lang); retitle(); draw(false); box.querySelector(`[data-lang="${b.dataset.lang}"]`)?.focus(); return; }
    if (b.dataset.limit) { a.limit = Number(b.dataset.limit); draw(false); box.querySelector(`[data-limit="${b.dataset.limit}"]`)?.focus(); return; }
    if (b.dataset.v !== undefined && st) {
      const raw = b.dataset.v;
      const v = raw === 'true' ? true : raw === 'false' ? false : raw;
      if (st.set) st.set(v); else a[st.key] = v;
      if (st.key === 'lang') retitle();
      draw(false);
      box.querySelector(`[data-v="${CSS.escape(raw)}"]`)?.focus();
    }
  });
  draw();
}
