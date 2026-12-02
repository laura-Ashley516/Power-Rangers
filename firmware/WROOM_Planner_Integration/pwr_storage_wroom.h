#pragma once

#include "pwr_config.h"

#if PWR_USE_SD
#include <SD.h>

static SPIClass plannerSdSpi(HSPI);
#else
#include <LittleFS.h>
#endif

inline void preparePlannerStoragePins() {
#if PWR_USE_SD
  pinMode(PIN_SD_CS, OUTPUT);
  digitalWrite(PIN_SD_CS, HIGH);
#endif
}

inline auto& plannerStorage() {
#if PWR_USE_SD
  return SD;
#else
  return LittleFS;
#endif
}

inline const char* plannerStorageName() {
#if PWR_USE_SD
  return "microSD";
#else
  return "LittleFS";
#endif
}

inline bool beginPlannerStorage() {
  // Leave data intact when a card or flash volume fails to mount.
#if PWR_USE_SD
  Serial.printf("microSD SPI: CLK=%d MOSI=%d MISO=%d CS=%d at %lu Hz.\n",
                PIN_SD_SCK, PIN_SD_MOSI, PIN_SD_MISO, PIN_SD_CS,
                (unsigned long)SD_SPI_FREQUENCY);
  if (!plannerSdSpi.begin(PIN_SD_SCK, PIN_SD_MISO, PIN_SD_MOSI, PIN_SD_CS)) {
    Serial.println("Could not start the dedicated microSD SPI bus.");
    return false;
  }
  for (int attempt = 1; attempt <= 3; attempt++) {
    if (SD.begin(PIN_SD_CS, plannerSdSpi, SD_SPI_FREQUENCY)) return true;
    Serial.printf("microSD mount attempt %d/3 failed.\n", attempt);
    SD.end();
    if (attempt < 3) delay(250);
  }
  return false;
#else
  return LittleFS.begin(false);
#endif
}

inline bool readPlannerFreeSpace(uint64_t& freeBytes) {
  const uint64_t total = plannerStorage().totalBytes();
  if (total == 0) return false;
  const uint64_t used = plannerStorage().usedBytes();
  if (used > total) return false;
  freeBytes = total - used;
  return true;
}
