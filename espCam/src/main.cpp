#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include "esp_camera.h"
#include "esp_sleep.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

static const char* WIFI_SSID  = "BridgeAi";
static const char* WIFI_PASS  = "123456789";

static const char* SERVER_IP    = "192.168.100.240";
static const uint16_t SERVER_PORT = 8000;

static const char* CAM_ID      = "cam4";
static const char* NODE_NAME   = "bridgeai";
static const char* SOURCE_HINT = "left2";

static const uint32_t SCHEDULE_INTERVAL_MS  = 8UL * 60UL * 60UL * 1000UL;
static const uint64_t LIGHT_SLEEP_POLL_US   = 1500ULL * 1000ULL;
static const uint32_t CAPTURE_OFFSET_MS     = 20000;
static const int      MAX_UPLOAD_RETRIES    = 3;
static const int      HTTP_TIMEOUT_MS       = 10000;
static const int      WARMUP_FRAMES         = 3;
static const uint32_t COMMAND_POLL_MS       = 1500;
static const uint32_t STREAM_FRAME_DELAY    = 80;
static const uint32_t FLASH_WARMUP_MS       = 120;

#if defined(CAMERA_MODEL_XIAO_ESP32S3)
  #define PWDN_GPIO_NUM   -1
  #define RESET_GPIO_NUM  -1
  #define XCLK_GPIO_NUM   10
  #define SIOD_GPIO_NUM   40
  #define SIOC_GPIO_NUM   39
  #define Y9_GPIO_NUM     48
  #define Y8_GPIO_NUM     11
  #define Y7_GPIO_NUM     12
  #define Y6_GPIO_NUM     14
  #define Y5_GPIO_NUM     16
  #define Y4_GPIO_NUM     18
  #define Y3_GPIO_NUM     17
  #define Y2_GPIO_NUM     15
  #define VSYNC_GPIO_NUM  38
  #define HREF_GPIO_NUM   47
  #define PCLK_GPIO_NUM   13
  #define FLASH_LED_GPIO  -1
#else
  #define PWDN_GPIO_NUM   32
  #define RESET_GPIO_NUM  -1
  #define XCLK_GPIO_NUM    0
  #define SIOD_GPIO_NUM   26
  #define SIOC_GPIO_NUM   27
  #define Y9_GPIO_NUM     35
  #define Y8_GPIO_NUM     34
  #define Y7_GPIO_NUM     39
  #define Y6_GPIO_NUM     36
  #define Y5_GPIO_NUM     21
  #define Y4_GPIO_NUM     19
  #define Y3_GPIO_NUM     18
  #define Y2_GPIO_NUM      5
  #define VSYNC_GPIO_NUM  25
  #define HREF_GPIO_NUM   23
  #define PCLK_GPIO_NUM   22
  #define FLASH_LED_GPIO   4
#endif

struct CapturePayload {
  uint8_t* data;
  size_t   len;
  char     mac[18];
  const char* hint;
};

static volatile bool g_camInitialized = false;
static uint64_t g_lastScheduledCaptureUs = 0;
static bool g_hasCapturedOnce = false;

static void setFlashState(bool enabled) {
  if (FLASH_LED_GPIO >= 0) {
    pinMode(FLASH_LED_GPIO, OUTPUT);
    digitalWrite(FLASH_LED_GPIO, enabled ? HIGH : LOW);
  }
}

static void fillMacString(char* out, size_t outSize) {
  uint8_t mac[6];
  WiFi.macAddress(mac);
  snprintf(out, outSize, "%02X:%02X:%02X:%02X:%02X:%02X",
           mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

static void powerDownCameraHardware() {
  setFlashState(false);
  if (g_camInitialized) {
    esp_camera_deinit();
    g_camInitialized = false;
  }
  if (PWDN_GPIO_NUM >= 0) {
    pinMode(PWDN_GPIO_NUM, OUTPUT);
    digitalWrite(PWDN_GPIO_NUM, HIGH);
  }
}

static bool initCameraZeroOverflow() {
  if (g_camInitialized) return true;

  if (PWDN_GPIO_NUM >= 0) {
    pinMode(PWDN_GPIO_NUM, OUTPUT);
    digitalWrite(PWDN_GPIO_NUM, LOW);
    vTaskDelay(pdMS_TO_TICKS(100));
  }

  camera_config_t config = {};
  config.ledc_channel = LEDC_CHANNEL_0;
  config.ledc_timer   = LEDC_TIMER_0;
  config.pin_d0 = Y2_GPIO_NUM;  config.pin_d1 = Y3_GPIO_NUM;
  config.pin_d2 = Y4_GPIO_NUM;  config.pin_d3 = Y5_GPIO_NUM;
  config.pin_d4 = Y6_GPIO_NUM;  config.pin_d5 = Y7_GPIO_NUM;
  config.pin_d6 = Y8_GPIO_NUM;  config.pin_d7 = Y9_GPIO_NUM;
  config.pin_xclk = XCLK_GPIO_NUM;   config.pin_pclk = PCLK_GPIO_NUM;
  config.pin_vsync = VSYNC_GPIO_NUM; config.pin_href = HREF_GPIO_NUM;
  config.pin_sccb_sda = SIOD_GPIO_NUM; config.pin_sccb_scl = SIOC_GPIO_NUM;
  config.pin_pwdn = PWDN_GPIO_NUM;   config.pin_reset = RESET_GPIO_NUM;

  config.xclk_freq_hz = 8000000;
  config.pixel_format = PIXFORMAT_JPEG;

  if (psramFound()) {
    config.frame_size   = FRAMESIZE_SVGA;
    config.jpeg_quality = 10;
    config.fb_count     = 1;
    config.fb_location  = CAMERA_FB_IN_PSRAM;
    config.grab_mode    = CAMERA_GRAB_WHEN_EMPTY;
  } else {
    config.frame_size   = FRAMESIZE_QVGA;
    config.jpeg_quality = 12;
    config.fb_count     = 1;
    config.fb_location  = CAMERA_FB_IN_DRAM;
    config.grab_mode    = CAMERA_GRAB_WHEN_EMPTY;
  }

  esp_err_t err = esp_camera_init(&config);
  if (err != ESP_OK) {
    Serial.printf("[CAM] Init failed (0x%x)\n", err);
    return false;
  }

  sensor_t* s = esp_camera_sensor_get();
  if (s) {
    s->set_whitebal(s, 1);
    s->set_exposure_ctrl(s, 1);
    s->set_gain_ctrl(s, 1);
  }
  g_camInitialized = true;
  return true;
}

static bool stepConnectWiFi(uint32_t timeoutMs = 15000) {
  if (WiFi.status() == WL_CONNECTED) return true;

  Serial.println("[WIFI] Connecting...");
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.begin(WIFI_SSID, WIFI_PASS);

  uint32_t elapsed = 0;
  while (WiFi.status() != WL_CONNECTED && elapsed < timeoutMs) {
    vTaskDelay(pdMS_TO_TICKS(250));
    elapsed += 250;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("[WIFI] Connected | IP=%s RSSI=%d\n",
                  WiFi.localIP().toString().c_str(), WiFi.RSSI());
    return true;
  }
  Serial.println("[WIFI] Connection timeout");
  return false;
}

static bool stepCaptureFrame(CapturePayload& out, bool keepCamOnForStream = false) {
  bool camOk = false;
  for (int attempt = 1; attempt <= 3 && !camOk; attempt++) {
    camOk = initCameraZeroOverflow();
    if (!camOk) {
      powerDownCameraHardware();
      vTaskDelay(pdMS_TO_TICKS(500));
    }
  }
  if (!camOk) return false;

  setFlashState(true);
  vTaskDelay(pdMS_TO_TICKS(FLASH_WARMUP_MS));

  for (int i = 0; i < WARMUP_FRAMES; i++) {
    camera_fb_t* warmFb = esp_camera_fb_get();
    if (warmFb) esp_camera_fb_return(warmFb);
    vTaskDelay(pdMS_TO_TICKS(30));
  }

  camera_fb_t* fb = esp_camera_fb_get();
  if (!keepCamOnForStream) {
    setFlashState(false);
  }

  if (!fb || !fb->buf || fb->len == 0) {
    if (fb) esp_camera_fb_return(fb);
    if (!keepCamOnForStream) powerDownCameraHardware();
    Serial.println("[CAM] Frame capture failed");
    return false;
  }

  out.data = (uint8_t*)malloc(fb->len);
  if (!out.data) {
    esp_camera_fb_return(fb);
    if (!keepCamOnForStream) powerDownCameraHardware();
    Serial.println("[CAM] Out of memory");
    return false;
  }

  memcpy(out.data, fb->buf, fb->len);
  out.len = fb->len;
  esp_camera_fb_return(fb);

  if (!keepCamOnForStream) {
    powerDownCameraHardware();
  }
  Serial.printf("[CAM] Captured %u bytes\n", (unsigned)out.len);
  return true;
}

static bool stepUploadFrame(const CapturePayload& payload) {
  String url = String("/upload?cam=") + CAM_ID + "&pos=" + payload.hint +
               "&node=" + NODE_NAME + "&ts=" + String(millis());

  for (int attempt = 1; attempt <= MAX_UPLOAD_RETRIES; attempt++) {
    if (WiFi.status() != WL_CONNECTED && !stepConnectWiFi(10000)) {
      vTaskDelay(pdMS_TO_TICKS(500 * attempt));
      continue;
    }

    WiFiClient client;
    HTTPClient http;
    http.setTimeout(HTTP_TIMEOUT_MS);
    if (!http.begin(client, SERVER_IP, SERVER_PORT, url)) {
      vTaskDelay(pdMS_TO_TICKS(500 * attempt));
      continue;
    }

    http.addHeader("Content-Type", "image/jpeg");
    http.addHeader("X-Cam-Id", CAM_ID);
    http.addHeader("X-Cam-Mac", payload.mac);
    http.addHeader("X-Node-Name", NODE_NAME);
    http.addHeader("X-Source-Hint", payload.hint);
    http.addHeader("X-Capture-Ts", String(millis()));

    int code = http.POST(payload.data, payload.len);
    String resp = http.getString();
    http.end();

    if (code >= 200 && code < 300) {
      Serial.printf("[UPLOAD] OK | HTTP %d\n", code);
      return true;
    }
    Serial.printf("[UPLOAD] Retry %d/%d failed (HTTP %d)\n",
                  attempt, MAX_UPLOAD_RETRIES, code);
    vTaskDelay(pdMS_TO_TICKS(700 * attempt));
  }
  return false;
}

static void captureAndUploadOnce(const char* mac, const char* hint) {
  CapturePayload payload = {};
  payload.hint = hint;
  strlcpy(payload.mac, mac, sizeof(payload.mac));

  if (stepCaptureFrame(payload, false)) {
    vTaskDelay(pdMS_TO_TICKS(150));
    stepUploadFrame(payload);
    free(payload.data);
    payload.data = nullptr;
  }
}

static String pollServerCommand(const char* mac) {
  if (WiFi.status() != WL_CONNECTED && !stepConnectWiFi(10000)) return "";

  String url = String("/command?cam=") + CAM_ID + "&node=" + NODE_NAME;
  WiFiClient client;
  HTTPClient http;
  http.setTimeout(4000);
  if (!http.begin(client, SERVER_IP, SERVER_PORT, url)) return "";

  http.addHeader("X-Cam-Id", CAM_ID);
  http.addHeader("X-Cam-Mac", mac);
  http.addHeader("X-Node-Name", NODE_NAME);

  int code = http.GET();
  String cmd = (code == 200) ? http.getString() : "";
  http.end();
  cmd.trim();
  cmd.toLowerCase();
  return cmd;
}

static void streamLiveToServer(const char* mac) {
  Serial.println("[STREAM] Starting live stream");
  WiFi.setSleep(false);

  if (!initCameraZeroOverflow()) {
    Serial.println("[STREAM] Camera init failed");
    return;
  }

  setFlashState(true);
  vTaskDelay(pdMS_TO_TICKS(FLASH_WARMUP_MS));

  for (int i = 0; i < WARMUP_FRAMES; i++) {
    camera_fb_t* warmFb = esp_camera_fb_get();
    if (warmFb) esp_camera_fb_return(warmFb);
    vTaskDelay(pdMS_TO_TICKS(20));
  }

  uint32_t lastCmdCheck = millis();
  while (true) {
    if (WiFi.status() != WL_CONNECTED && !stepConnectWiFi(8000)) {
      break;
    }

    if (millis() - lastCmdCheck >= COMMAND_POLL_MS) {
      lastCmdCheck = millis();
      String cmd = pollServerCommand(mac);
      if (cmd == "stop" || cmd == "idle" || cmd == "sleep") {
        Serial.printf("[STREAM] Stopped by server: %s\n", cmd.c_str());
        break;
      }
    }

    camera_fb_t* fb = esp_camera_fb_get();
    if (fb && fb->buf && fb->len > 0) {
      String url = String("/stream?cam=") + CAM_ID + "&node=" + NODE_NAME + "&ts=" + String(millis());
      WiFiClient client;
      HTTPClient http;
      http.setTimeout(3000);
      if (http.begin(client, SERVER_IP, SERVER_PORT, url)) {
        http.addHeader("Content-Type", "image/jpeg");
        http.addHeader("X-Cam-Id", CAM_ID);
        http.addHeader("X-Cam-Mac", mac);
        http.addHeader("X-Node-Name", NODE_NAME);
        http.POST(fb->buf, fb->len);
        http.end();
      }
      esp_camera_fb_return(fb);
    } else if (fb) {
      esp_camera_fb_return(fb);
    }

    vTaskDelay(pdMS_TO_TICKS(STREAM_FRAME_DELAY));
  }

  setFlashState(false);
  powerDownCameraHardware();
  Serial.println("[STREAM] Live stream ended");
}

static void enterLightSleepInterval(uint64_t sleepUs) {
  powerDownCameraHardware();
  WiFi.setSleep(true);
  Serial.flush();

  esp_sleep_enable_timer_wakeup(sleepUs);
  esp_light_sleep_start();

  WiFi.setSleep(false);
}

static bool isScheduledCaptureDue() {
  uint64_t nowUs = esp_timer_get_time();
  if (!g_hasCapturedOnce) return true;
  return (nowUs - g_lastScheduledCaptureUs) >= (uint64_t)SCHEDULE_INTERVAL_MS * 1000ULL;
}

static void cameraPipelineTask(void* pvParameters) {
  char mac[18] = {0};

  if (CAPTURE_OFFSET_MS > 0) {
    vTaskDelay(pdMS_TO_TICKS(CAPTURE_OFFSET_MS));
  }

  if (stepConnectWiFi(15000)) {
    fillMacString(mac, sizeof(mac));
    captureAndUploadOnce(mac, "boottest");
    g_lastScheduledCaptureUs = esp_timer_get_time();
    g_hasCapturedOnce = true;
  }

  while (true) {
    if (stepConnectWiFi(10000)) {
      if (mac[0] == '\0') {
        fillMacString(mac, sizeof(mac));
      }

      if (isScheduledCaptureDue()) {
        captureAndUploadOnce(mac, SOURCE_HINT);
        g_lastScheduledCaptureUs = esp_timer_get_time();
        g_hasCapturedOnce = true;
      }

      String cmd = pollServerCommand(mac);
      if (cmd == "snap" || cmd == "capture") {
        captureAndUploadOnce(mac, "on_demand");
      } else if (cmd == "stream") {
        streamLiveToServer(mac);
      }
    }

    enterLightSleepInterval(LIGHT_SLEEP_POLL_US);
  }
}

void setup() {
  Serial.begin(115200);
  vTaskDelay(pdMS_TO_TICKS(300));

  setFlashState(false);

  if (PWDN_GPIO_NUM >= 0) {
    pinMode(PWDN_GPIO_NUM, OUTPUT);
    digitalWrite(PWDN_GPIO_NUM, HIGH);
  }

  xTaskCreatePinnedToCore(
      cameraPipelineTask,
      "CamPipeline",
      8192,
      NULL,
      2,
      NULL,
      1
  );
}

void loop() {
  vTaskDelay(pdMS_TO_TICKS(1000));
}
