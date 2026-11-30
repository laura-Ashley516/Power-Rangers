// One microphone for the whole planner (client feedback, Nov 30 2026: "it asks permission every time").
//
// Safari on iPad asks "Allow microphone?" each time a page starts the microphone after it was fully stopped
// for a while. So "Hey Cal" and the voice-note recorder share ONE microphone, and while "Hey Cal" is on it
// stays on for the whole time the planner is open (also while the iPad screen is off or another app is in
// front: iPadOS pauses it then, and it comes back without asking). Result: one question per opening at most.
// When "Hey Cal" is off, the recorder starts the microphone for a note and stops it after, as before.
//
// Track: C - Rules + voice

const CONSTRAINTS = { audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } };

let stream = null;
let users = 0;
let asking = null;

const live = (s) => !!s && s.getAudioTracks().some((tr) => tr.readyState === 'live');

// The shared microphone. Asks Safari only when there is no working one yet.
export async function getMic() {
  if (!live(stream)) {
    stream = null;
    users = 0;
    asking = asking || navigator.mediaDevices.getUserMedia(CONSTRAINTS).finally(() => { asking = null; });
    stream = await asking;
  }
  users++;
  return stream;
}

// Done with it. The microphone really stops only when nobody uses it any more.
export function releaseMic(s) {
  if (!s || s !== stream) { s?.getTracks().forEach((tr) => tr.stop()); return; } // an old one: stop it
  users = Math.max(0, users - 1);
  if (users === 0) {
    stream.getTracks().forEach((tr) => tr.stop());
    stream = null;
  }
}

export const micIsOn = () => live(stream);
