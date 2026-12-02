// "Find" (round 4, Dec 1 2026): match what she types or says, in her own words, to what the planner can do.
// Pure functions, no page: the tests run them directly.
//
// - Her words, not ours: each tool has the words she is likely to use, in English and French.
// - Small typos are fine: one letter off in words of 5 letters or more.
// - At most 3 answers. Activities she has planned come first when the name matches.
//
// Track: B - Planner app

export const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

// One edit (a letter added, missing or changed) at most.
export function near(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

// 4 = the exact phrase, 3 = the phrase is inside what she typed, 2 = she typed the start of it, 1 = a word or a near word.
export function score(query, words) {
  const q = norm(query);
  if (!q) return 0;
  const qw = q.split(' ');
  let best = 0;
  for (const raw of words) {
    const w = norm(raw);
    if (!w) continue;
    if (q === w) best = Math.max(best, 4);
    else if (w.length >= 3 && q.includes(w)) best = Math.max(best, 3);
    else if (q.length >= 3 && w.startsWith(q)) best = Math.max(best, 2);
    else if (qw.some((t) => t.length >= 4 && w.split(' ').some((ww) => ww.startsWith(t) || (ww.length >= 5 && near(t, ww))))) best = Math.max(best, 1);
  }
  return best;
}

// tools: [{ id, words }], activities: [{ id, name, words? }] -> up to 3 { kind, item, s }.
export function findMatches(query, tools, activities = []) {
  if (!norm(query)) return [];
  const hits = [
    ...activities.map((a) => ({ kind: 'activity', item: a, s: score(query, [a.name, ...(a.words || [])]) + 0.5 })),
    ...tools.map((t) => ({ kind: 'tool', item: t, s: score(query, t.words) })),
  ].filter((h) => h.s >= 1).sort((a, b) => b.s - a.s);
  // A clear answer hides the weak ones ("my week is too busy": "busy" wins, the common word "week" alone does not count).
  const top = hits[0]?.s || 0;
  return hits.filter((h) => h.s >= Math.max(1, top - 1.5)).slice(0, 3);
}
