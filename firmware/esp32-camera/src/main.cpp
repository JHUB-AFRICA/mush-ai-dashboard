#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include "esp_camera.h"
#include "esp_sleep.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

// ---------- 1. Settings you edit per camera ----------
static const char* WIFI_SSID  = "XXXXXX";
static const char* WIFI_PASS  = "XXXXXXXX";

static const char* SERVER_IP    = "192.168.100.240";
static const uint16_t SERVER_PORT = 8000;

static const char* CAM_ID      = "cam02";
static const char* NODE_NAME   = "bridgeai";
static const char* SOURCE_HINT = "left1pie";

static const uint64_t SLEEP_INTERVAL_US   = 30ULL * 60ULL * 1000000ULL; // 30 mins
static const uint32_t CAPTURE_OFFSET_MS   = 20000;     // cam02: 20000, cam03: 40000
static const int      MAX_UPLOAD_RETRIES  = 3;
static const int      HTTP_TIMEOUT_MS     = 10000;
static const int      WARMUP_FRAMES       = 3;
static const uint32_t FLASH_WARMUP_MS     = 120;

// ---------- 2. Camera Pins ----------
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

// ---------- Shared Pipeline Payload ----------
struct CapturePayload {
  uint8_t* data;
  size_t   len;
  char     mac[18];
  const char* hint;
};

static volatile bool g_camInitialized = false;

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
  // Power up OV2640 sensor cleanly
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

  // 8 MHz XCLK + DRAM buffer avoids SPI PSRAM DMA stalls (root cause of FB-OVF)
  config.xclk_freq_hz = 8000000;
  config.pixel_format = PIXFORMAT_JPEG;
  
    if (psramFound()) {
    config.frame_size   = FRAMESIZE_SVGA; // 800x600 (~25–45 KB) or FRAMESIZE_XGA (1024x768, ~45–80 KB)
    config.jpeg_quality = 10;             // Lower number = sharper image (10–12 is ideal)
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
  g_camInitialized = true;

  sensor_t* s = esp_camera_sensor_get();
  if (s) {
    s->set_whitebal(s, 1);
    s->set_exposure_ctrl(s, 1);
    s->set_gain_ctrl(s, 1);
  }
  return true;
}

// ---------- Step 1: Connect Wi-Fi ----------
static bool stepConnectWiFi(uint32_t timeoutMs = 15000) {
  Serial.println("[STEP 1] Connecting Wi-Fi...");
  if (WiFi.status() == WL_CONNECTED) return true;

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.begin(WIFI_SSID, WIFI_PASS);

  uint32_t elapsed = 0;
  while (WiFi.status() != WL_CONNECTED && elapsed < timeoutMs) {
    vTaskDelay(pdMS_TO_TICKS(250));
    elapsed += 250;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("[STEP 1] Wi-Fi OK | IP=%s RSSI=%d\n",
                  WiFi.localIP().toString().c_str(), WiFi.RSSI());
    return true;
  }
  Serial.println("[STEP 1] Wi-Fi timeout");
  return false;
}

// ---------- Step 2: Capture Frame & Immediately Cut Camera Power ----------
static bool stepCaptureFrame(CapturePayload& out) {
  Serial.println("[STEP 2] Initializing camera...");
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

  // Drain warmup frames immediately without long delays so DMA never overflows
  for (int i = 0; i < WARMUP_FRAMES; i++) {
    camera_fb_t* warmFb = esp_camera_fb_get();
    if (warmFb) esp_camera_fb_return(warmFb);
    vTaskDelay(pdMS_TO_TICKS(30));
  }

  camera_fb_t* fb = esp_camera_fb_get();
  if (!fb || !fb->buf || fb->len == 0) {
    if (fb) esp_camera_fb_return(fb);
    powerDownCameraHardware();
    Serial.println("[STEP 2] Frame capture failed");
    return false;
  }

  out.data = (uint8_t*)malloc(fb->len);
  if (!out.data) {
    esp_camera_fb_return(fb);
    powerDownCameraHardware();
    Serial.println("[STEP 2] Out of memory");
    return false;
  }

  memcpy(out.data, fb->buf, fb->len);
  out.len = fb->len;
  esp_camera_fb_return(fb);

  // Immediately shut down camera hardware before Wi-Fi upload starts
  powerDownCameraHardware();
  Serial.printf("[STEP 2] Captured %u bytes & powered down camera\n", (unsigned)out.len);
  return true;
}

// ---------- Step 3: Upload JPEG via HTTP POST ----------
// Returns: 0 = failed, 1 = uploaded, 2 = uploaded + bridge asks for one
// more snapshot frame (dashboard "Take snapshot", via X-Take-Snapshot
// response header / takeSnapshot=true in the response body).
static int stepUploadFrame(const CapturePayload& payload) {
  Serial.println("[STEP 3] Uploading frame to Raspberry Pi...");
  String url = String("/upload?cam=") +  CAM_ID + "&pos=" + payload.hint +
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
      bool takeSnapshot = resp.indexOf("takeSnapshot=true") >= 0;
      Serial.printf("[STEP 3] Upload OK | HTTP %d | %s%s\n", code, resp.c_str(),
                    takeSnapshot ? " | SNAPSHOT REQUESTED" : "");
      return takeSnapshot ? 2 : 1;
    }
    Serial.printf("[STEP 3] Retry %d/%d failed (HTTP %d): %s\n",
                  attempt, MAX_UPLOAD_RETRIES, code, resp.c_str());
    vTaskDelay(pdMS_TO_TICKS(700 * attempt));
  }
  return 0;
}

// ---------- Step 4: Enter 30-Minute Deep Sleep ----------
static void stepEnterDeepSleep() {
  Serial.println("[STEP 4] Entering 30-minute deep sleep...");
  Serial.flush();

  powerDownCameraHardware();
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  vTaskDelay(pdMS_TO_TICKS(100));

  esp_sleep_enable_timer_wakeup(SLEEP_INTERVAL_US);
  esp_deep_sleep_start();
}

// ---------- Main FreeRTOS Pipeline Task ----------
static void cameraPipelineTask(void* pvParameters) {
  esp_sleep_wakeup_cause_t cause = esp_sleep_get_wakeup_cause();
  bool isScheduledWake = (cause == ESP_SLEEP_WAKEUP_TIMER);

  CapturePayload payload = {};
  payload.hint = isScheduledWake ? SOURCE_HINT : "boottest";

  Serial.printf("\n[BOOT] cam=%s | wake_mode=%s\n", CAM_ID, payload.hint);

  if (CAPTURE_OFFSET_MS > 0) {
    vTaskDelay(pdMS_TO_TICKS(CAPTURE_OFFSET_MS));
  }

  // Step 1: Network
  if (stepConnectWiFi(15000)) {
    fillMacString(payload.mac, sizeof(payload.mac));
    vTaskDelay(pdMS_TO_TICKS(200)); // Clear await before hardware init

    // Step 2: Camera Capture (Isolated from Wi-Fi traffic)
    if (stepCaptureFrame(payload)) {
      vTaskDelay(pdMS_TO_TICKS(200)); // Clear await before network POST

      // Step 3: HTTP Upload
      int uploadResult = stepUploadFrame(payload);
      free(payload.data);
      payload.data = nullptr;

      // Step 3b: On-demand snapshot requested from the dashboard.
      // The camera was powered down after the first frame, so
      // stepCaptureFrame re-initialises it for this second frame.
      if (uploadResult == 2) {
        Serial.println("[SNAPSHOT] Capturing requested snapshot frame...");
        payload.hint = "snapshot";
        vTaskDelay(pdMS_TO_TICKS(200));
        if (stepCaptureFrame(payload)) {
          vTaskDelay(pdMS_TO_TICKS(200));
          stepUploadFrame(payload);
          free(payload.data);
          payload.data = nullptr;
        }
      }
    }
  }

  vTaskDelay(pdMS_TO_TICKS(200)); // Clear await before sleep shutdown
  // Step 4: Deep Sleep
  stepEnterDeepSleep();
  vTaskDelete(NULL);
}

void setup() {
  Serial.begin(115200);
  vTaskDelay(pdMS_TO_TICKS(300));

  if (FLASH_LED_GPIO >= 0) {
	pinMode(FLASH_LED_GPIO, OUTPUT);
	digitalWrite(FLASH_LED_GPIO, LOW);
  }
  if (PWDN_GPIO_NUM >= 0) {
	pinMode(PWDN_GPIO_NUM, OUTPUT);
	 digitalWrite(PWDN_GPIO_NUM, HIGH); // Keep camera off until Step 2
	}


  // Pin pipeline task to Core 1 (Core 0 handles Wi-Fi/TCP stack)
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

