# App side: what is left to do (updated Nov 30 2026, live planner 0.10.3, ready 0.10.4)

Hardware (pins, flashing, the device's own code) is the hardware team's part and is not listed here.
Already working (tested on her iPad): "Hey Jarvis" listening, device sync over Wi-Fi and Bluetooth.

## Ready in 0.12.0: round 4, features where she needs them (Dec 1, on the project-structure branch; not pushed, not published)

- New activity asks how: Type it, Say it (voice note), From a photo (the photo tool moved here).
- Print has its own button next to Undo (prints the week, or the day in big letters on One day / a phone).
- Each day's energy bar is a button: help for that day (ideas to make it lighter for that day only, what a full day
  looks like, keep it as it is). A day over her rules says "Too full" (not colour alone).
- "Start from last week?" inside a coming week that still has only her every-week activities (her weekly
  activities fill every week, so a week is never truly empty). One tap copies last week's other activities, Undo after;
  "No thanks" hides it for that week.
- "Find" replaces "More" (preview for Design Day): 6 suggestions to tap, or type / use the iPad keyboard's
  microphone, in her own words (English, French, small typos); finds her activities too; at most 3 answers, each with
  one button that does it; never an empty screen. Make it mine and the language are reachable from Find too.
- 260 tests pass; French complete; checked at 1180x820 and 390x844 in the browser pane.

## Published in 0.11.3: slim menu on computers (Nov 30: pushed to the project-structure branch and on the test site)

- Team request: the left menu took too much room on a computer. Every screen from 600 pt now uses the slim menu
  (96 pt, icon with its word, 48 pt buttons), the same as on the iPad. The week gets about 140 pt more width at
  1440x900. Phones keep the dock at the bottom.

## Published in 0.11.2: critique 2 fixes (Nov 30: pushed to the project-structure branch and on the test site)

Second Impeccable critique of 0.11.1: 25/40 (wider scope than the first). All 5 issues fixed, plus Settings:
- My activities: every activity in view, no arrows, in energy order (easy, moderate, high, rest). On a phone the list
  sits under today's plan so today stays on the first screen.
- Times never split ("1 pm" stays together; "9 am –" / "1 pm"). Long names in the narrow portrait columns break only
  with a hyphen at a syllable (Safari's dictionary); this test browser (Chrome) still splits "Physiotherapy" plainly.
- Today's column: a light tint of the green accent instead of a darker beige. "Night" after 10 pm, "Early morning"
  before 9 am in the top line.
- Under the date: "Saved just now" / "Saved at 9:54 pm" on its own, then "Device: has your planner from 1:13 pm".
  "Could not save" is now a real message with what to do.
- "Whole week | One day"; × buttons 48 pt; the Settings preview shape matches its colour; Make it mine and the
  language only in Settings; focus goes back to the button that opened a window; slots say "Now" to screen readers.
- Settings: speech model, graphics chip, demo device, demo mode and reset are in a closed "For the team" section.
- 250 tests pass; French complete; checked at 1440x900, 1180x820, 820x1180 and 390x844.

## Published in 0.11.1: critique fixes (Nov 30: pushed to the project-structure branch and on the test site)

Impeccable critique of 0.11.0: 27/40. All 5 issues fixed:
- Activity names no longer break mid-word on the iPad held sideways: the narrow rail (icon + word) is used up to
  1279 pt, and the week's spacing follows the week's own width. Checked at 1180x820: every word fits whole.
  iPad portrait (7 columns in about 690 pt) still has to split very long words like "Physiotherapy", as before.
- The listening switch says plain words ("Listening: off" / "Listening") until "Hey Cal" is trained; never the
  test word. On a phone: an ear icon and "On"/"Off". It now changes language with the rest of the page.
- Same page names on every screen ("My activities", "Voice notes"); Undo and More always side by side on the right;
  Week / One day is 48 pt; "Saved" sits under the date on every screen.
- More things to do: two groups of 4, Close at the top, focus moves into the sheet. "Copy this week to next week"
  says it replaces next week, asks in the planner (not the browser), and can be undone (tested: Undo puts next
  week back exactly).
- 48 pt: "Read" under each day (drawn speaker + word, was an emoji), Listening switch, My activities arrows,
  small buttons, time-of-day chips; phone menu words 14 px.
- 243 tests pass; French complete; checked at 1440x900, 1180x820, 820x1180 and 390x844.

## Published in 0.11.0: round 3 look (Nov 30: pushed to the project-structure branch and on the test site)

- Same 5 pages, same order, same words and icons on every screen (Week, My activities, Voice notes, Device, Settings); Help apart.
- 900 pt and wider (laptop, iPad landscape): labelled rail on the left; Help and "Saved" at the bottom of the rail.
- 600 to 899 pt (iPad portrait, split screen): narrow rail, icon with its word; "Saved" under the date.
- Phone (under 600 pt, or under 480 pt high): dock at the bottom, opens on one day; Help is a button in Settings.
- Top: the day in words, the time of day with its hours, "Next: Physiotherapy at 3 pm"; "Hey Cal" switch, Voice note, New activity.
- Week row: Week / One day, arrows and dates, This week (grey on this week), Undo (grey when nothing to undo), More.
- "More things to do": For my week (lighter week, split, copy, photo, print) and For me (Make it mine, energy, Français/English).
  A number on More when days are over the energy rules. Print prints the week, or the day on One day / a phone.
- Today's current time of day is outlined in the week with a "Now" tag.
- 237 tests pass; French complete; checked at 1440x900, 1180x820, 820x1180, 390x844 and 844x390 in the browser pane.
- Still to check on her iPad: the look at her text size, and the phone on a real phone.

## Published in 0.10.4 (Nov 30: pushed to the project-structure branch and on the test site)
- **Microphone asks once per opening**: "Hey Cal" and the voice-note recorder share one microphone, kept while the
  planner is open (also while the screen is off). Fixed a bug that asked a second time after the first tap.
- **"Hey Cal" switch at the top**, always there: on or off in one tap. Blocked microphone → off, and Help opens.
- **Help → "The 'Allow microphone?' question"**: how to stop the question in Safari ("aA" → Website Settings →
  Microphone → Allow), for every site, from the Home Screen icon, and after "Don't Allow" by mistake.
- **Hours under Morning / Afternoon / Evening** (9 am – 1 pm…), in the week, One day, lists and print.
- **"Remind me" tickbox** on new and changed activities, ticked by default, always 30 minutes before; the reminder
  time question in Settings is gone. The device keeps its own rule (1 hour before every activity) unless the hardware
  team changes `REMINDER_LEAD_MIN`.
- **"Make it mine"**: 8 short questions with a live preview (Settings, Help, More).
- **Faster device voice notes**: check every 10 s, speech model ready at opening, each note understood as soon as it
  is copied, progress on the week. Optional "Use the graphics chip (test)" in Settings.
- "Saved · 1:10 pm" instead of "Saved on this iPad".
- Waiting for your OK: the mixed top bar (drafts round 3) and the phone / iPad / laptop layout.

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
- [x] ~~Push and publish 0.10.3~~ (done Nov 30).
- [ ] Ask you, then push and publish 0.10.4 (or together with the new top bar).
- [ ] When you approve round 3: build the mixed top bar and the phone / iPad / laptop layout.
- [ ] When you send `hey_cal.onnx`: add it, switch `word.json` to "Hey Cal", test, ask you, publish.
- [ ] Later, with your OK: pull request to merge the branch into `main`.

## You do
- [ ] **Look at drafts round 3** and say yes or what to change. Say whether 0.10.4 goes out now or with the new design.
- [ ] **On her iPad after 0.10.4:** turn "Hey Cal" on, close and reopen the planner: it should ask once, not again after a tap. Try "Use the graphics chip (test)" and record a note from the device: is it faster?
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
