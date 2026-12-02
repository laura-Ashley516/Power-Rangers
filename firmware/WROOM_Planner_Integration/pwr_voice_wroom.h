
#pragma once

#include <Arduino.h>
#include <PubSubClient.h>
#include "pwr_storage_wroom.h"
#include <ESP_I2S.h>
#include <Preferences.h>
#include <mbedtls/base64.h>
#include <time.h>

// Functions and objects in main sketch
extern bool sendEncrypted(const char* message);
extern bool storageReady;
extern PubSubClient mqtt;

// ============ MICROPHONE CONFIGURATION ============

static const uint32_t VOICE_RATE = 16000;
static const uint32_t VOICE_SECONDS = 5;

static const uint32_t VOICE_SAMPLES =
    VOICE_RATE * VOICE_SECONDS;

// IMA ADPCM keeps the voice quality needed for transcription at one quarter
// of the raw 16-bit PCM size. The planner already decodes this WAV format.
static const uint16_t VOICE_ADPCM_BLOCK_BYTES = 256;
static const uint16_t VOICE_ADPCM_SAMPLES_PER_BLOCK =
    (VOICE_ADPCM_BLOCK_BYTES - 4) * 2 + 1;
static const uint32_t VOICE_ADPCM_BLOCKS =
    (VOICE_SAMPLES + VOICE_ADPCM_SAMPLES_PER_BLOCK - 1) /
    VOICE_ADPCM_SAMPLES_PER_BLOCK;
static const uint32_t VOICE_FILE_BYTES =
    60 + VOICE_ADPCM_BLOCKS * VOICE_ADPCM_BLOCK_BYTES;

static const size_t VOICE_CHUNK = 120;
static const uint32_t VOICE_BATCH_MAX = 32;

static I2SClass voiceI2S;
static Preferences voicePrefs;

static bool voiceReady = false;
static bool voiceRecording = false;

static int32_t voiceRaw[512];
static int16_t voicePCM[VOICE_ADPCM_SAMPLES_PER_BLOCK];

// ============ TRANSFER STATE ============

static File voiceTransferFile;

static bool voiceTransferring = false;

static uint32_t voiceTransferID = 0;
static uint32_t voiceTransferSeq = 0;
static uint32_t voiceTransferSum = 0;
static uint32_t voiceTransferSize = 0;
static uint32_t voiceTransferChunks = 0;
static uint32_t voiceTransferBytes = 0;

static uint32_t voiceLastPacket = 0;
static uint32_t voiceCompletedID = 0;
static uint32_t voiceBatchStart = 0;
static uint32_t voiceBatchEnd = 0;
static bool voiceBatchTransfer = false;
static uint32_t voiceBatchNote = 0;
static uint32_t voiceBatchNext = 0;

// ============ FILE HELPERS ============

static String voicePath(uint32_t id) {

  char path[40];

  snprintf(
    path,
    sizeof(path),
    "/note_%06lu.wav",
    (unsigned long)id
  );

  return String(path);
}

static uint32_t voiceFileID(String name) {

  int slash = name.lastIndexOf('/');

  if (slash >= 0) {
    name = name.substring(slash + 1);
  }

  if (!name.startsWith("note_") ||
      !name.endsWith(".wav")) {

    return 0;
  }

  String number = name.substring(
    5, name.length() - 4
  );

  if (number.length() == 0) return 0;

  for (size_t i = 0; i < number.length(); i++) {
    if (!isDigit(number[i])) return 0;
  }

  return strtoul(number.c_str(), nullptr, 10);
}

// ============ WAV HEADER ============

static void voicePut16(
    uint8_t* buffer,
    uint16_t value) {

  buffer[0] = value & 0xFF;
  buffer[1] = (value >> 8) & 0xFF;
}

static void voicePut32(
    uint8_t* buffer,
    uint32_t value) {

  buffer[0] = value & 0xFF;
  buffer[1] = (value >> 8) & 0xFF;
  buffer[2] = (value >> 16) & 0xFF;
  buffer[3] = (value >> 24) & 0xFF;
}

static const int16_t voiceAdpcmSteps[] = {
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31,
  34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130,
  143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449,
  494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411,
  1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026,
  4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487,
  12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086,
  29794, 32767,
};
static const int8_t voiceAdpcmIndexAdjust[] = { -1, -1, -1, -1, 2, 4, 6, 8 };

struct VoiceAdpcmState { int16_t sample; int index; };

static void voiceAdpcmStep(VoiceAdpcmState& state, uint8_t code) {
  const int step = voiceAdpcmSteps[state.index];
  int difference = step >> 3;
  if (code & 4) difference += step;
  if (code & 2) difference += step >> 1;
  if (code & 1) difference += step >> 2;
  const int next = state.sample + (code & 8 ? -difference : difference);
  state.sample = constrain(next, -32768, 32767);
  state.index = constrain(state.index + voiceAdpcmIndexAdjust[code & 7], 0, 88);
}

static uint8_t voiceAdpcmEncode(VoiceAdpcmState& state, int16_t sample) {
  int difference = sample - state.sample;
  uint8_t code = 0;
  if (difference < 0) { code = 8; difference = -difference; }
  int step = voiceAdpcmSteps[state.index];
  if (difference >= step) { code |= 4; difference -= step; }
  step >>= 1;
  if (difference >= step) { code |= 2; difference -= step; }
  step >>= 1;
  if (difference >= step) code |= 1;
  voiceAdpcmStep(state, code);
  return code;
}

static bool voiceWriteAdpcmBlock(File& file, const int16_t* samples, uint16_t count, int& carryIndex) {
  if (count == 0 || count > VOICE_ADPCM_SAMPLES_PER_BLOCK) return false;
  uint8_t block[VOICE_ADPCM_BLOCK_BYTES] = {0};
  VoiceAdpcmState state = { samples[0], carryIndex };
  voicePut16(block, state.sample);
  block[2] = state.index;
  for (uint16_t i = 0; i < VOICE_ADPCM_BLOCK_BYTES - 4; i++) {
    const uint16_t lowAt = 1 + i * 2;
    const int16_t low = lowAt < count ? samples[lowAt] : 0;
    const int16_t high = lowAt + 1 < count ? samples[lowAt + 1] : 0;
    block[4 + i] = voiceAdpcmEncode(state, low) | (voiceAdpcmEncode(state, high) << 4);
  }
  carryIndex = state.index;
  return file.write(block, sizeof(block)) == sizeof(block);
}

static bool voiceWriteHeader(File& file, uint32_t samples) {
  uint8_t header[60] = {0};
  const uint32_t blocks = (samples + VOICE_ADPCM_SAMPLES_PER_BLOCK - 1) / VOICE_ADPCM_SAMPLES_PER_BLOCK;
  const uint32_t dataBytes = blocks * VOICE_ADPCM_BLOCK_BYTES;
  const uint32_t byteRate = (VOICE_RATE * VOICE_ADPCM_BLOCK_BYTES + VOICE_ADPCM_SAMPLES_PER_BLOCK / 2) / VOICE_ADPCM_SAMPLES_PER_BLOCK;
  memcpy(header, "RIFF", 4);
  voicePut32(header + 4, 52 + dataBytes);
  memcpy(header + 8, "WAVE", 4);
  memcpy(header + 12, "fmt ", 4);
  voicePut32(header + 16, 20);
  voicePut16(header + 20, 0x11);
  voicePut16(header + 22, 1);
  voicePut32(header + 24, VOICE_RATE);
  voicePut32(header + 28, byteRate);
  voicePut16(header + 32, VOICE_ADPCM_BLOCK_BYTES);
  voicePut16(header + 34, 4);
  voicePut16(header + 36, 2);
  voicePut16(header + 38, VOICE_ADPCM_SAMPLES_PER_BLOCK);
  memcpy(header + 40, "fact", 4);
  voicePut32(header + 44, 4);
  voicePut32(header + 48, samples);
  memcpy(header + 52, "data", 4);
  voicePut32(header + 56, dataBytes);
  if (!file.seek(0)) return false;
  return file.write(header, sizeof(header)) == sizeof(header);
}

// ============ STORAGE COUNT ============

static int voiceNoteCount() {

  if (!storageReady) return 0;

  File root = plannerStorage().open("/");

  if (!root) return 0;

  int count = 0;

  File file = root.openNextFile();

  while (file) {

    if (!file.isDirectory() &&
        voiceFileID(file.name()) != 0 &&
        file.size() > 44) {

      count++;
    }

    file.close();

    file = root.openNextFile();
  }

  root.close();

  return count;
}

// ============ INITIALIZATION ============

static bool startVoiceInput() {
  voiceI2S.setPins(PIN_MIC_SCK, PIN_MIC_WS, -1, PIN_MIC_SD);
  return voiceI2S.begin(I2S_MODE_STD, VOICE_RATE,
                        I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_STEREO);
}

static void setupVoice() {

  if (!storageReady) {

    Serial.println("Voice storage unavailable.");
    return;
  }

  if (!voicePrefs.begin("pwr-notes", false)) {

    Serial.println("Voice preferences failed.");
    return;
  }

  // Recover ID counter and remove incomplete recordings.
  uint32_t nextID =
      voicePrefs.getULong("nextID", 1);

  File root = plannerStorage().open("/");

  if (root) {

    File file = root.openNextFile();

    while (file) {

      String name = file.name();

      if (!name.startsWith("/")) {
        name = "/" + name;
      }

      uint32_t id = voiceFileID(name);

      if (id >= nextID) {
        nextID = id + 1;
      }

      file.close();

      if (name.startsWith("/note_") &&
          name.endsWith(".wav.tmp")) {

        plannerStorage().remove(name.c_str());
      }

      file = root.openNextFile();
    }

    root.close();
  }

  voicePrefs.putULong("nextID", nextID);

  if (!startVoiceInput()) {
    Serial.println("Microphone initialization failed.");
    return;
  }

  voiceI2S.end();
  voiceReady = true;

  Serial.println("Microphone ready.");

  Serial.printf(
    "Pending voice notes: %d\n",
    voiceNoteCount()
  );
}

// ============ RECORD AUDIO ============

static void recordVoiceNote() {

  if (!voiceReady ||
      !storageReady ||
      voiceRecording ||
      voiceTransferring) {

    Serial.println("Recorder unavailable or busy.");
    return;
  }

  uint64_t freeSpace;
  if (readPlannerFreeSpace(freeSpace)) {
    if (freeSpace < VOICE_FILE_BYTES + 32768) {
      Serial.printf("Not enough recording storage: %llu bytes free.\n", (unsigned long long)freeSpace);
      return;
    }
  } else {
    Serial.println("Could not read free space. Checking recording writes directly.");
  }

  uint32_t id =
      voicePrefs.getULong("nextID", 1);

  // Reserve the ID before recording.
  if (voicePrefs.putULong("nextID", id + 1) !=
      sizeof(uint32_t)) {

    Serial.println("Could not reserve recording ID.");
    return;
  }

  String finalPath = voicePath(id);
  String tempPath = finalPath + ".tmp";

  File file = plannerStorage().open(
    tempPath.c_str(), "w"
  );

  if (!file) {

    Serial.println("Recording file creation failed.");
    return;
  }

  voiceRecording = true;

  if (!voiceWriteHeader(file, 0)) {
    Serial.println("Could not write recording header.");
    file.close();
    plannerStorage().remove(tempPath.c_str());

    voiceRecording = false;
    return;
  }

  if (!startVoiceInput()) {
    file.close();
    plannerStorage().remove(tempPath.c_str());
    voiceRecording = false;
    Serial.println("Microphone could not start capture.");
    return;
  }

  Serial.printf(
    "\nRecording note %lu for 5 seconds...\n",
    (unsigned long)id
  );

  uint32_t recorded = 0;

  uint32_t started = millis();

  bool success = true;
  uint16_t adpcmBlockSamples = 0;
  int adpcmIndex = 0;
  int32_t leftMin = INT32_MAX, leftMax = INT32_MIN;
  int32_t rightMin = INT32_MAX, rightMax = INT32_MIN;

  while (recorded < VOICE_SAMPLES) {

    if (millis() - started > 15000) {

      success = false;
      Serial.println("Recording timeout.");
      break;
    }

    size_t bytesRead = voiceI2S.readBytes(
      (char*)voiceRaw,
      sizeof(voiceRaw)
    );

    size_t frames = bytesRead / 8;

    if (frames == 0) {
      delay(1);
      continue;
    }

    for (size_t i = 0; i < frames; i++) {

      if (recorded >= VOICE_SAMPLES) break;

      const int32_t left = voiceRaw[i * 2] >> 14;
      const int32_t right = voiceRaw[i * 2 + 1] >> 14;
      leftMin = min(leftMin, left);
      leftMax = max(leftMax, left);
      rightMin = min(rightMin, right);
      rightMax = max(rightMax, right);
      const int32_t sample = constrain(left, -32768, 32767);
      voicePCM[adpcmBlockSamples++] = (int16_t)sample;
      recorded++;
      if (adpcmBlockSamples == VOICE_ADPCM_SAMPLES_PER_BLOCK) {
        if (!voiceWriteAdpcmBlock(file, voicePCM, adpcmBlockSamples, adpcmIndex)) {
          success = false;
          Serial.println("Compressed audio write failed.");
          break;
        }
        adpcmBlockSamples = 0;
      }
    }

    if (!success) break;

    delay(1);
  }

  voiceI2S.end();
  if (success && adpcmBlockSamples > 0) {
    success = voiceWriteAdpcmBlock(file, voicePCM, adpcmBlockSamples, adpcmIndex);
    if (!success) Serial.println("Compressed audio write failed.");
  }
  if (recorded != VOICE_SAMPLES) {
    success = false;
  }

  if (recorded > 0) {
    Serial.printf("Microphone signal swing: left=%ld, right=%ld.\n",
                  (long)(leftMax - leftMin), (long)(rightMax - rightMin));
  }
  if (success && leftMax == leftMin) {
    Serial.println(rightMax != rightMin
      ? "No left-channel signal. Check that the mic L/R pin is grounded."
      : "No microphone signal on either I2S channel.");
    success = false;
  }
  if (success) {
    success = voiceWriteHeader(file, recorded);
  }

  file.flush();
  file.close();

  voiceRecording = false;

  if (success) {
    File saved = plannerStorage().open(tempPath.c_str(), "r");
    success = saved && saved.size() == VOICE_FILE_BYTES;
    saved.close();
    if (!success) Serial.println("Could not verify the saved recording size.");
  }

  if (!success) {

    plannerStorage().remove(tempPath.c_str());

    Serial.println("Incomplete recording discarded.");

    return;
  }

  if (plannerStorage().exists(finalPath.c_str()) ||
      !plannerStorage().rename(
        tempPath.c_str(),
        finalPath.c_str())) {

    Serial.println("Recording commit failed.");

    return;
  }

  Serial.println("Recording saved permanently.");

  Serial.printf(
    "ID: %lu | Samples: %lu | Bytes: %lu\n",
    (unsigned long)id,
    (unsigned long)recorded,
    (unsigned long)VOICE_FILE_BYTES
  );

  Serial.printf(
    "Pending recordings: %d\n",
    voiceNoteCount()
  );
}

// ============ LOCAL SERIAL LIST ============

static void printVoiceNotes() {

  Serial.println("\n===== SAVED VOICE NOTES =====");

  if (!storageReady) return;

  File root = plannerStorage().open("/");

  if (!root) return;

  File file = root.openNextFile();

  while (file) {

    if (voiceFileID(file.name()) != 0) {

      Serial.printf(
        "%s | %u bytes\n",
        file.name(),
        (unsigned int)file.size()
      );
    }

    file.close();
    file = root.openNextFile();
  }

  root.close();

  Serial.printf(
    "Total notes: %d\n",
    voiceNoteCount()
  );
}

// ============ SEND NOTE LIST ============

static void sendVoiceNoteList() {

  if (!storageReady) {

    sendEncrypted("ERR|NOTES|storage");
    return;
  }

  File root = plannerStorage().open("/");

  if (!root) {

    sendEncrypted("ERR|NOTES|storage");
    return;
  }

  int count = 0;

  File file = root.openNextFile();

  while (file) {

    uint32_t id = voiceFileID(file.name());

    if (id != 0 && file.size() > 44) {

      char message[100];

      snprintf(
        message,
        sizeof(message),
        "NOTE|%lu|0|%u",
        (unsigned long)id,
        (unsigned int)file.size()
      );

      if (!sendEncrypted(message)) {

        file.close();
        root.close();

        return;
      }

      count++;
    }

    file.close();
    file = root.openNextFile();
  }

  root.close();

  char message[40];

  snprintf(
    message,
    sizeof(message),
    "NOTES_END|%d",
    count
  );

  sendEncrypted(message);

  Serial.printf(
    "Planner requested notes: %d available\n",
    count
  );
}

// ============ CANCEL TRANSFER ============

static void abortVoiceTransfer() {

  if (voiceTransferFile) {
    voiceTransferFile.close();
  }

  voiceTransferring = false;
  voiceTransferID = 0;
  voiceCompletedID = 0;
}

// ============ START AUDIO TRANSFER ============

static void startVoiceTransfer(uint32_t id, uint32_t first = 0, uint32_t count = 0) {

  abortVoiceTransfer();
  voiceBatchTransfer = count != 0;
  if (first == 0) {
    voiceBatchNote = voiceBatchTransfer ? id : 0;
    voiceBatchNext = 0;
  }

  if (!storageReady || id == 0) {

    sendEncrypted("ERR|NOTE|invalid");
    return;
  }

  String path = voicePath(id);

  voiceTransferFile = plannerStorage().open(
    path.c_str(), "r"
  );

  if (!voiceTransferFile) {

    sendEncrypted("ERR|NOTE|missing");
    return;
  }

  voiceTransferSize = voiceTransferFile.size();

  voiceTransferChunks =
      (voiceTransferSize + VOICE_CHUNK - 1)
      / VOICE_CHUNK;

  if (first >= voiceTransferChunks ||
      (voiceBatchTransfer && (voiceBatchNote != id || first > voiceBatchNext)) ||
      (first != 0 && !voiceTransferFile.seek(first * VOICE_CHUNK))) {
    abortVoiceTransfer();
    sendEncrypted("ERR|NOTE|range");
    return;
  }

  voiceBatchStart = first;
  voiceBatchEnd = voiceBatchTransfer
      ? first + min(count, voiceTransferChunks - first)
      : voiceTransferChunks;
  voiceTransferID = id;
  voiceTransferSeq = first;
  voiceTransferSum = 0;
  voiceTransferBytes = first * VOICE_CHUNK;

  char message[100];

  snprintf(
    message,
    sizeof(message),
    "DATA_START|%lu|%lu|%lu",
    (unsigned long)id,
    (unsigned long)voiceTransferSize,
    (unsigned long)voiceTransferChunks
  );

  if (!sendEncrypted(message)) {

    abortVoiceTransfer();
    return;
  }

  voiceTransferring = true;
  voiceLastPacket = millis();

  if (voiceBatchTransfer) {
    if (first == 0) {
      Serial.printf("Batch header published for note %lu, chunks %lu-%lu.\n",
                    (unsigned long)id, (unsigned long)first, (unsigned long)(voiceBatchEnd - 1));
    }
    return;
  }

  Serial.printf(
    "\nSending note %lu: %lu bytes, %lu chunks\n",
    (unsigned long)id,
    (unsigned long)voiceTransferSize,
    (unsigned long)voiceTransferChunks
  );
}

// ============ NONBLOCKING AUDIO TRANSFER ============

static void processVoiceTransfer() {

  if (!voiceTransferring) return;

  if (!mqtt.connected()) {
    Serial.printf("Transfer interrupted at chunk %lu/%lu. Recording retained.\n",
                  (unsigned long)voiceTransferSeq,
                  (unsigned long)voiceTransferChunks);
    abortVoiceTransfer();
    return;
  }

  // Pace encrypted MQTT packets. Batch retries recover the occasional packet
  // loss, so this can be much shorter than the original 50 ms interval.
  if (millis() - voiceLastPacket < VOICE_TRANSFER_PACKET_INTERVAL_MS) {
    return;
  }

  voiceLastPacket = millis();

  if (voiceTransferSeq >= voiceBatchEnd) {

    voiceTransferFile.close();

    if (voiceTransferBytes != min(voiceTransferSize, uint32_t(voiceBatchEnd * VOICE_CHUNK))) {

      abortVoiceTransfer();

      sendEncrypted("ERR|NOTE|size");

      return;
    }

    char message[80];

    if (voiceBatchTransfer) {
      snprintf(message, sizeof(message), "DATA_BATCH_END|%lu|%lu|%lu",
               (unsigned long)voiceTransferID, (unsigned long)voiceBatchStart,
               (unsigned long)voiceTransferSum);
      if (!sendEncrypted(message)) {
        abortVoiceTransfer();
        return;
      }
      if (voiceBatchStart == 0) {
        Serial.printf("Batch end published for note %lu, chunks %lu-%lu.\n",
                      (unsigned long)voiceTransferID, (unsigned long)voiceBatchStart,
                      (unsigned long)(voiceBatchEnd - 1));
      }
      voiceBatchNext = max(voiceBatchNext, voiceBatchEnd);
      voiceTransferring = false;
      if (voiceBatchEnd == voiceTransferChunks && voiceBatchNext == voiceTransferChunks) {
        voiceCompletedID = voiceTransferID;
        Serial.printf("Finished sending note %lu in batches. Waiting for planner acknowledgement.\n",
                      (unsigned long)voiceTransferID);
      }
      return;
    }

    snprintf(
      message,
      sizeof(message),
      "DATA_END|%lu|%lu",
      (unsigned long)voiceTransferID,
      (unsigned long)voiceTransferSum
    );

    if (!sendEncrypted(message)) {

      abortVoiceTransfer();
      return;
    }

    voiceCompletedID = voiceTransferID;
    voiceTransferring = false;

    Serial.println("\n===== TRANSFER SUMMARY =====");

    Serial.printf("Note ID: %lu\n",
              (unsigned long)voiceTransferID);

    Serial.printf("Expected bytes: %lu\n",
              (unsigned long)voiceTransferSize);

    Serial.printf("Sent bytes: %lu\n",
              (unsigned long)voiceTransferBytes);

    Serial.printf("Total chunks: %lu\n",
              (unsigned long)voiceTransferChunks);

    Serial.printf("Sent chunks: %lu\n",
              (unsigned long)voiceTransferSeq);

    Serial.printf("Checksum: %lu\n",
              (unsigned long)voiceTransferSum);

    Serial.printf("Free heap: %u bytes\n",
              ESP.getFreeHeap());

    Serial.printf("Minimum heap: %u bytes\n",
              ESP.getMinFreeHeap());

    Serial.println("DATA_END published locally.");
    Serial.println("Waiting for planner acknowledgement.");

    return;
  }

  uint8_t raw[VOICE_CHUNK];

  size_t remaining =
      voiceTransferSize - voiceTransferBytes;

  size_t required = min(
    remaining, VOICE_CHUNK
  );

  size_t bytesRead = voiceTransferFile.read(
    raw, required
  );

  if (bytesRead != required ||
      bytesRead == 0) {

    abortVoiceTransfer();

    sendEncrypted("ERR|NOTE|read");

    return;
  }

  unsigned char base64[165];

  size_t base64Length = 0;

  int result = mbedtls_base64_encode(
    base64,
    sizeof(base64),
    &base64Length,
    raw,
    bytesRead
  );

  if (result != 0) {

    Serial.printf("Base64 encoding failed: %d\n", result);
    abortVoiceTransfer();
    return;
  }

  base64[base64Length] = '\0';

  char message[180];

  snprintf(
    message,
    sizeof(message),
    "D|%lu|%s",
    (unsigned long)voiceTransferSeq,
    (char*)base64
  );

  if (!sendEncrypted(message)) {

    abortVoiceTransfer();
    return;
  }

  for (size_t i = 0; i < bytesRead; i++) {

    voiceTransferSum =
        (voiceTransferSum + raw[i]) & 0xFFFF;
  }

  voiceTransferBytes += bytesRead;
  voiceTransferSeq++;

  if (voiceTransferSeq % 100 == 0) {

    Serial.printf(
      "Audio progress: %lu/%lu chunks\n",
      (unsigned long)voiceTransferSeq,
      (unsigned long)voiceTransferChunks
    );
  }
}

// ============ ACKNOWLEDGE AND DELETE ============

static void acknowledgeVoiceNote(uint32_t id) {

  if (!storageReady || id == 0) {

    sendEncrypted("ERR|DEL|invalid");
    return;
  }

  String path = voicePath(id);

  // Repeated acknowledgement for an already removed file.
  if (!plannerStorage().exists(path.c_str())) {

    char response[60];

    snprintf(
      response, sizeof(response),
      "OK|DEL|%lu",
      (unsigned long)id
    );

    sendEncrypted(response);

    return;
  }

  // Do not delete a note that has not finished transferring.
  if (voiceTransferring ||
      id != voiceCompletedID) {

    sendEncrypted("ERR|DEL|not_transferred");
    return;
  }

  if (!plannerStorage().remove(path.c_str())) {

    sendEncrypted("ERR|DEL|storage");
    return;
  }

  voiceCompletedID = 0;
  voiceBatchNote = 0;
  voiceBatchNext = 0;

  char response[60];

  snprintf(
    response,
    sizeof(response),
    "OK|DEL|%lu",
    (unsigned long)id
  );

  sendEncrypted(response);

  Serial.printf(
    "Note %lu acknowledged and deleted.\n",
    (unsigned long)id
  );
}
