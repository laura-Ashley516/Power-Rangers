# App side: what is left to do (updated Nov 30 2026, live planner 0.10.2, ready 0.10.3)

Hardware (pins, flashing, the device's own code) is the hardware team's part and is not listed here.
Already working (tested on her iPad): "Hey Jarvis" listening, device sync over Wi-Fi and Bluetooth.

## Fixed in 0.10.3 (Nov 30, on the project-structure branch; not published yet)
- **Device voice notes are understood by themselves**: no "Process" button any more. Notes left half done
  (page closed, iPad asleep) are finished when the planner opens or she comes back to it.
- **"The database connection is closing" is gone**: when the iPad closes the planner's storage, the planner
  reopens it and carries on by itself.
- **No more "device is busy"**: Sync now waits for the background pickup, then syncs by itself.
- **Faster**: over Wi-Fi the planner checks the device every 30 seconds (was 3 minutes) while it is on screen.
- **Never done twice**: a note that asks the same thing as another note from the last 3 hours (or a note copied
  twice from the device) is set aside as "Same as an earlier note", with "Do it anyway". In the voice window she
  hears "You already asked for this a moment ago". "No" in the voice window now really means no.
- A failed note copy no longer stops the others: it stays on the device for the next sync.
- Teammates' update merged (energy level, read aloud, live tour, faster Wi-Fi transfer): fixed the tests crash,
  added French, made the tour work with keyboard and screen readers, and "Add reading club on Monday" is no longer
  mistaken for "read Monday aloud".
- Tested with the pretend device and a local relay: 2 identical notes → 1 change; Sync during a pickup; storage
  closed during use; a note cut off half way finished after reload. 218 tests pass, French complete.

## Claude does (nothing goes online without your OK)
- [ ] Ask you, then push to your branch and publish 0.10.3 to her site.
- [ ] When you send `hey_cal.onnx`: add it, switch `word.json` to "Hey Cal", test, ask you, publish.
- [ ] Later, with your OK: pull request to merge the branch into `main`.

## You do
- [ ] **Say yes to pushing and publishing 0.10.3.**
- [ ] **Train "Hey Cal" tonight** (about 1 hour, free): `docs/hey-cal-training.md`. Send the `hey_cal.onnx` file.
- [x] ~~Private Wi-Fi relay~~: done by the hardware team.
- [ ] **After 0.10.3 is live, test on her iPad** (Settings → Check for updates first):
  - Device far from the iPad, both on Wi-Fi: record a note, keep the planner open. Within about a minute the week
    shows "Got your voice note. Understanding it…", then "1 change is waiting for your OK", with no button pressed.
  - Record the same thing twice: only 1 change waits; the second note says "Same as an earlier note".
  - Lock the iPad for 10 minutes, unlock, press Sync now: no error.
  - Press Sync now right after recording: "Getting your voice notes from the device first…", then synced.
- [ ] **After "Hey Cal" is trained:** test it with 10–20 voices (quiet room, TV on, French speakers).
- [ ] Ask the teammate who added `.vscode/settings.json` to remove it: it holds their computer's user folder name.

## Hardware team (for information, not your job)
- Nothing is required for these fixes.
- Optional: put the device where the Wi-Fi signal is good (weak signal = slow note copies), and make sure its clock is set
  (the note's recording time is used for words like "tomorrow").

## Done
- 0.10.2 live: Hey Cal listening (test word "Hey Jarvis"), Wi-Fi sync and voice notes, automatic iPad reminders,
  design check, French complete.
