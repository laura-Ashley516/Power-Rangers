// Team tools (Dec 3 2026, public version).
//
// People who scan the QR code see the planner only: the test options ("For the team" in Settings, the demo
// device, the device's technical channel line) are hidden. The team shows them on its own iPad or computer by
// tapping the version number (Settings → About) 7 times, or by opening the planner once with ?team in the address.
// The same 7 taps hide them again. Kept on this device only.

const KEY = 'pwr-team';
export const isTeam = () => { try { return localStorage.getItem(KEY) === '1'; } catch (e) { return false; } };
export function applyTeam() { document.body.classList.toggle('team-mode', isTeam()); }
export function setTeam(on) {
  try { if (on) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY); } catch (e) { /* storage blocked */ }
  applyTeam();
}
export function initTeam() {
  const p = new URLSearchParams(location.search);
  if (p.has('team')) setTeam(p.get('team') !== '0'); else applyTeam();
}
let taps = 0, tapTimer = null;
// Returns 'on' or 'off' on the 7th tap in a row (within 3 s of each other), else null.
export function versionTapped() {
  taps++;
  clearTimeout(tapTimer);
  tapTimer = setTimeout(() => { taps = 0; }, 3000);
  if (taps < 7) return null;
  taps = 0;
  setTeam(!isTeam());
  return isTeam() ? 'on' : 'off';
}
