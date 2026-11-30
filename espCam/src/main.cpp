#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include "esp_camera.h"

// ---------------------------------------------------------------------------
// 1. Per-Camera & Network Settings (Customize per ESP32-CAM unit)
// ---------------------------------------------------------------------------
static const char* WIFI_SSID = "BridgeAi";
static const char* WIFI_PASS = "123456789";

// Raspberry Pi HTTP bridge endpoint
static const char* UPLOAD_URL = "http://192.168.100.240:8000/upload";

// Unique identity & location metadata for each of the 4 ESP32-CAMs
// Example roles/positions: "toppie", "leftpie", "rightpie", "basepie"
static const char* CAM_ID        = "cam01";        // e.g., cam01, cam02, cam03, cam04
static const char* NODE_NAME     = "bridgeai";     // target node label
static const char* SOURCE_HINT   = "toppie";       // e.g., "toppie" or "leftpie"

// Timing & retry controls (staggered per camera to reduce Wi-Fi bursts)
static const unsigned long CAPTURE_INTERVAL_MS = 14400000UL; // 15s between cycles
static const unsigned long CAPTURE_OFFSET_MS   = 0;     // cam01: 0, cam02: 2000, cam03: 4000, cam04: 6000
static const int MAX_UPLOAD_RETRIES            = 3;
static const int HTTP_TIMEOUT_MS               = 10000;

// ---------------------------------------------------------------------------
// 2. AI-Thinker ESP32-CAM Pinout
// ---------------------------------------------------------------------------
#define PWDN_GPIO_NUM     32
#define RESET_GPIO_NUM    -1
#define XCLK_GPIO_NUM      0
#define SIOD_GPIO_NUM     26
#define SIOC_GPIO_NUM     27

#define Y9_GPIO_NUM       35
#define Y8_GPIO_NUM       34
#define Y7_GPIO_NUM       39
#define Y6_GPIO_NUM       36
#define Y5_GPIO_NUM       21
#define Y4_GPIO_NUM       19
#define Y3_GPIO_NUM       18
#define Y2_GPIO_NUM        5
#define VSYNC_GPIO_NUM    25
#define HREF_GPIO_NUM     23
#define PCLK_GPIO_NUM     22

// Onboard flash LED (GPIO 4) - keep off during normal capture to avoid heat/brownouts
#define FLASH_LED_GPIO     4

static String getMacString() {
  uint8_t mac[6];
  WiFi.macAddress(mac);
  char buf[18];
  snprintf(
      buf,
      sizeof(buf),
      "%02X:%02X:%02X:%02X:%02X:%02X",
      mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]
  );
  return String(buf);
}

static bool initCamera() {
  camera_config_t config;
  config.ledc_channel = LEDC_CHANNEL_0;
  config.ledc_timer   = LEDC_TIMER_0;
  config.pin_d0       = Y2_GPIO_NUM;
  config.pin_d1       = Y3_GPIO_NUM;
  config.pin_d2       = Y4_GPIO_NUM;
  config.pin_d3       = Y5_GPIO_NUM;
  config.pin_d4       = Y6_GPIO_NUM;
  config.pin_d5       = Y7_GPIO_NUM;
  config.pin_d6       = Y8_GPIO_NUM;
  config.pin_d7       = Y9_GPIO_NUM;
  config.pin_xclk     = XCLK_GPIO_NUM;
  config.pin_pclk     = PCLK_GPIO_NUM;
  config.pin_vsync    = VSYNC_GPIO_NUM;
  config.pin_href     = HREF_GPIO_NUM;
  config.pin_sccb_sda = SIOD_GPIO_NUM;
  config.pin_sccb_scl = SIOC_GPIO_NUM;
  config.pin_pwdn     = PWDN_GPIO_NUM;
  config.pin_reset    = RESET_GPIO_NUM;
  config.xclk_freq_hz = 20000000;
  config.pixel_format = PIXFORMAT_JPEG;

  // Use PSRAM if available for higher resolution & smoother buffering
  if (psramFound()) {
    config.frame_size   = FRAMESIZE_VGA; // 640x480 (bump to SVGA/XGA if needed)
    config.jpeg_quality = 12;            // 0-63 (lower = higher quality, larger file)
    config.fb_count     = 2;
    config.grab_mode    = CAMERA_GRAB_LATEST;
  } else {
    config.frame_size   = FRAMESIZE_QVGA; // 320x240 fallback without PSRAM
    config.jpeg_quality = 15;
    config.fb_count     = 1;
    config.grab_mode    = CAMERA_GRAB_WHEN_EMPTY;
  }

  esp_err_t err = esp_camera_init(&config);
  if (err != ESP_OK) {
    Serial.printf("[CAM] Init failed (0x%x)\n", err);
    return false;
  }

  sensor_t* s = esp_camera_sensor_get();
  if (s != nullptr) {
    s->set_whitebal(s, 1);
    s->set_exposure_ctrl(s, 1);
    s->set_gain_ctrl(s, 1);
  }
  return true;
}

static bool ensureWiFiConnected(unsigned long timeoutMs = 15000) {
  if (WiFi.status() == WL_CONNECTED) {
    return true;
  }

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false); // Improves TCP/HTTP stability during uploads
  WiFi.begin(WIFI_SSID, WIFI_PASS);

  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - start) < timeoutMs) {
    delay(250);
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("[WIFI] Connected (%s) IP=%s RSSI=%d dBm\n",
                  CAM_ID, WiFi.localIP().toString().c_str(), WiFi.RSSI());
    return true;
  }

  Serial.printf("[WIFI] Connect timeout (%s)\n", CAM_ID);
  return false;
}

static bool uploadFrame(camera_fb_t* fb, const String& macStr) {
  if (fb == nullptr || fb->buf == nullptr || fb->len == 0) {
    return false;
  }

  String url = String(UPLOAD_URL) +
               "?cam=" + CAM_ID +
               "&pos=" + SOURCE_HINT +
               "&node=" + NODE_NAME +
               "&ts=" + String(millis());

  for (int attempt = 1; attempt <= MAX_UPLOAD_RETRIES; ++attempt) {
    if (!ensureWiFiConnected(10000)) {
      delay(500 * attempt);
      continue;
    }

    WiFiClient client;
    HTTPClient http;
    http.setTimeout(HTTP_TIMEOUT_MS);

    if (!http.begin(client, url)) {
      Serial.printf("[HTTP] begin() failed (attempt %d/%d)\n", attempt, MAX_UPLOAD_RETRIES);
      delay(500 * attempt);
      continue;
    }

    http.addHeader("Content-Type", "image/jpeg");
    http.addHeader("X-Cam-Id", CAM_ID);
    http.addHeader("X-Cam-Mac", macStr);
    http.addHeader("X-Node-Name", NODE_NAME);
    http.addHeader("X-Source-Hint", SOURCE_HINT);
    http.addHeader("X-Capture-Ts", String(millis()));

    int code = http.POST(fb->buf, fb->len);
    String resp = http.getString();
    http.end();

    if (code >= 200 && code < 300) {
      Serial.printf("[OK] %s (%s) -> HTTP %d (%u bytes): %s\n",
                    CAM_ID, SOURCE_HINT, code, (unsigned)fb->len, resp.c_str());
      return true;
    }

    Serial.printf("[WARN] %s upload attempt %d/%d failed: HTTP %d (%s)\n",
                  CAM_ID, attempt, MAX_UPLOAD_RETRIES, code, resp.c_str());
    delay(700 * attempt);
  }

  return false;
}

void setup() {
  Serial.begin(115200);
  delay(300);

  pinMode(FLASH_LED_GPIO, OUTPUT);
  digitalWrite(FLASH_LED_GPIO, LOW);

  ensureWiFiConnected(15000);
  Serial.printf("[BOOT] cam=%s pos=%s mac=%s\n", CAM_ID, SOURCE_HINT, getMacString().c_str());

  if (!initCamera()) {
    Serial.println("[FATAL] Camera init failed; restarting in 5s...");
    delay(5000);
    ESP.restart();
  }

  // Initial stagger so 4 cameras don't fire at the exact same instant
  if (CAPTURE_OFFSET_MS > 0) {
    delay(CAPTURE_OFFSET_MS);
  }
}

void loop() {
  unsigned long cycleStart = millis();
  String macStr = getMacString();

  if (ensureWiFiConnected(10000)) {
    camera_fb_t* fb = esp_camera_fb_get();
    if (fb == nullptr) {
      Serial.printf("[ERR] %s frame capture failed\n", CAM_ID);
    } else {
      uploadFrame(fb, macStr);
      // Always release frame buffer back to driver
      esp_camera_fb_return(fb);
    }
  }

  unsigned long elapsed = millis() - cycleStart;
  if (elapsed < CAPTURE_INTERVAL_MS) {
    delay(CAPTURE_INTERVAL_MS - elapsed);
  }
}
