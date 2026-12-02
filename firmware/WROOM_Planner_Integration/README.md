# WROOM_Planner_Integration (the device that is built and soldered)

ESP32-WROOM firmware for the reminder device: ILI9341 touch screen, INMP441 microphone, microSD card, Wi-Fi (MQTT relay, end-to-end encrypted). Same protocol as the planner app (`HELLO|1 … NOTE_BATCH`, see `docs/protocol.md`).

This folder is the uploaded `WROOM_Planner_Integration (2).zip` (Dec 2 2026), unchanged except for the record button below and the two secrets moved to `pwr_local.h`. **Every pin and connection is the same as before.**

## Change (Dec 2 2026): the record button on GPIO 13

Before, a voice note could only be started by typing `R` in the serial monitor, so the button on the device did nothing and no note ever reached the app.

- `pwr_config.h`: `PIN_BTN_RECORD = 13` (button from GPIO 13 to ground; the ESP32's internal pull-up is used, pressed = LOW).
- `WROOM_Planner_Integration.ino`, `setup()`: `pinMode(PIN_BTN_RECORD, INPUT_PULLUP)`.
- `WROOM_Planner_Integration.ino`, `loop()`: one press (50 ms debounce) records a 5-second note, exactly like `R`. One note per press; holding the button does not start a second one. Ignored while the week or a note is being sent.

## How to test (device connected to a computer)

0. **Once:** copy `pwr_local.example.h` to `pwr_local.h` in this folder and fill in the pairing code and the setup hotspot password the device already uses (the values from the original WROOM sketch). `pwr_local.h` is never uploaded to git, so the secrets stay off GitHub. Without it the sketch stops with a clear message instead of flashing a device that can no longer pair.
1. Open `WROOM_Planner_Integration.ino` in the Arduino IDE (board: ESP32 Dev Module, the same settings as before) and upload.
2. Open the serial monitor at **115200**. At start it should say the SD card is mounted.
3. Press the record button and speak for 5 seconds. The monitor shows `Record button pressed.`, then `Recording note N for 5 seconds...`, then `Recording saved permanently.` Type `L`: the note is listed.
4. On the iPad or a laptop, open the planner (Wi-Fi set up on the Device page) and leave it on screen. Within about 10 seconds the note is copied to the app (or press **Sync now**). The monitor shows the note being sent and deleted; the app shows it on the week ("Do them") or under Voice notes.

If step 3 says `Incomplete recording discarded` or the note is silent: check that the microphone's **L/R pin is connected to ground** (the code reads the left channel). If the SD card does not mount, no note can be saved.
