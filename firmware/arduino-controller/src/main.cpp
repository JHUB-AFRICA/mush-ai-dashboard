// ============================================================
// SMARTMUSHROOM SYSTEM
// Arduino <-> Raspberry Pi 4 over USB Serial
// Also supports HC-06 Bluetooth, LCD, IR remote and 5 relays
// Includes 1D Kalman filtering & Time-Proportioned PID control
// ============================================================

// Force IRremote to use AVR Timer 1 before including headers
#define IR_USE_AVR_TIMER1
#include <Arduino.h>
#include <IRremote.hpp>
#include <SoftwareSerial.h>
#include <Wire.h>
#include <math.h>

// ============================================================
// PIN DEFINITIONS
// ============================================================

// Sensors
#define LDR_PIN       A0
#define CO2_PIN       A1   // MQ-135 analog output
#define MOISTURE_PIN  A3

// MQ-135 calibration constants (adjust R0 after clean-air burn-in)
#define MQ135_RL_KOHM     10.0
#define MQ135_R0_KOHM     76.63
#define MQ135_PARA        116.6020682
#define MQ135_PARB        -2.769034857
#define ATMOSPHERIC_CO2   410.0

// LDR lux calibration constants (LDR to 5V, 10k resistor to GND)
#define LDR_FIXED_KOHM    10.0
#define LDR_R10_KOHM      18.0
#define LDR_GAMMA         0.70

// SHTC3 / SHTC1 I2C address
#define SHTC_ADDR         0x70

// Infrared receiver
#define IR_RECEIVE_PIN 8

// Shift Register 1: LCD driver
#define SR1_DS_PIN    2
#define SR1_SHCP_PIN  3
#define SR1_STCP_PIN  4

// Shift Register 2: Relay driver
#define SR2_DS_PIN    5
#define SR2_SHCP_PIN  6
#define SR2_STCP_PIN  7

// HC-06 Bluetooth module
#define BT_RX_PIN     13
#define BT_TX_PIN     11
#define BT_STATE_PIN  12

// ============================================================
// IR REMOTE BUTTON CODES
// ============================================================

#define IR_BTN_UP     0x18
#define IR_BTN_DOWN   0x52
#define IR_BTN_RIGHT  0x5A
#define IR_BTN_LEFT   0x08
#define IR_BTN_OK     0x1C

// ============================================================
// BUTTON MUSHROOM PID SETPOINTS & WINDOW
// ============================================================

#define HUM_SETPOINT      87.0f    // %RH target (Relay 1 - Humidifier)
#define CO2_SETPOINT      900.0f   // ppm target (Relay 2 - Fresh air / Exhaust)
#define TEMP_SETPOINT     18.0f    // C target   (Relay 3 - Cooling / Vent)
#define PID_WINDOW_MS     30000UL  // 30s time-proportioning window for relays

// ============================================================
// COMMUNICATION
// ============================================================

// Arduino USB serial connected to Raspberry Pi
// Baud rate: 115200
//
// Bluetooth remains on SoftwareSerial at 9600 baud.

SoftwareSerial btSerial(BT_RX_PIN, BT_TX_PIN);

// ============================================================
// 1D KALMAN FILTER & TIME-PROPORTIONED PID STRUCTS
// ============================================================

struct Kalman1D {
  float q; // Process noise covariance
  float r; // Measurement noise covariance
  float x; // Filtered estimate
  float p; // Estimation error covariance
  bool initialized;

  Kalman1D(float processNoise, float measurementNoise)
    : q(processNoise), r(measurementNoise), x(0.0f), p(1.0f), initialized(false) {}

  float update(float measurement) {
    if (!initialized) {
      x = measurement;
      initialized = true;
      return x;
    }

    p = p + q;
    float k = p / (p + r);
    x = x + k * (measurement - x);
    p = (1.0f - k) * p;
    return x;
  }

  void reset() {
    initialized = false;
    p = 1.0f;
    x = 0.0f;
  }
};

struct RelayPID {
  float kp;
  float ki;
  float kd;
  float setpoint;
  float integral;
  float prevError;
  unsigned long lastComputeMs;
  unsigned long windowStartMs;
  unsigned long windowSizeMs;
  float outputPercent; // 0.0 to 100.0
  bool reverseActing;  // true when actuator turns ON as measurement rises above setpoint
  bool initialized;

  RelayPID(
    float p,
    float i,
    float d,
    float sp,
    unsigned long winMs,
    bool reverse
  )
    : kp(p),
      ki(i),
      kd(d),
      setpoint(sp),
      integral(0.0f),
      prevError(0.0f),
      lastComputeMs(0),
      windowStartMs(0),
      windowSizeMs(winMs),
      outputPercent(0.0f),
      reverseActing(reverse),
      initialized(false) {}

  bool update(float measured, unsigned long nowMs) {
    if (!initialized) {
      windowStartMs = nowMs;
      lastComputeMs = nowMs;
      initialized = true;
    }

    if (nowMs - lastComputeMs >= 1000) {
      float dt = (nowMs - lastComputeMs) / 1000.0f;
      lastComputeMs = nowMs;

      float error = reverseActing
        ? (measured - setpoint)
        : (setpoint - measured);

      integral += error * dt;
      if (integral > 100.0f) integral = 100.0f;
      if (integral < -100.0f) integral = -100.0f;

      float derivative = (error - prevError) / dt;
      prevError = error;

      float out = (kp * error) + (ki * integral) + (kd * derivative);
      if (out > 100.0f) out = 100.0f;
      if (out < 0.0f) out = 0.0f;
      outputPercent = out;
    }

    while (nowMs - windowStartMs >= windowSizeMs) {
      windowStartMs += windowSizeMs;
    }

    unsigned long onTimeMs =
      (unsigned long)((outputPercent / 100.0f) * (float)windowSizeMs);

    return (nowMs - windowStartMs) < onTimeMs;
  }

  void resetWindow(unsigned long nowMs) {
    integral = 0.0f;
    prevError = 0.0f;
    outputPercent = 0.0f;
    lastComputeMs = nowMs;
    windowStartMs = nowMs;
    initialized = true;
  }
};

// Kalman filters per measurement stream
Kalman1D kfCo2(0.5f, 25.0f);
Kalman1D kfMoisture(0.1f, 15.0f);
Kalman1D kfLight(1.0f, 10.0f);
Kalman1D kfTemp(0.05f, 0.5f);
Kalman1D kfHumidity(0.1f, 0.8f);

// PID controllers for chamber relays
RelayPID pidHumidity(3.5f, 0.25f, 1.2f, HUM_SETPOINT, PID_WINDOW_MS, false); // Relay 1
RelayPID pidCo2(0.15f, 0.01f, 0.05f, CO2_SETPOINT, PID_WINDOW_MS, true);   // Relay 2
RelayPID pidTemp(8.0f, 0.4f, 2.0f, TEMP_SETPOINT, PID_WINDOW_MS, true);     // Relay 3

bool autoControlEnabled = true;

// ============================================================
// SENSOR DATA
// ============================================================

int ldrValue = 0;
int co2Value = 0;
int moistureValue = 0;

float temperature = 0.0;
float humidity = 0.0;
bool shtcConnected = false;

// ============================================================
// RELAYS AND LCD STATE
// ============================================================

// Bit 0 = Relay 1 (Humidity PID)
// Bit 1 = Relay 2 (CO2 PID)
// Bit 2 = Relay 3 (Temperature PID)
// Bit 3 = Relay 4
// Bit 4 = Relay 5
//
// 1 = ON
// 0 = OFF

byte relayState = 0x00;

int currentLcdPage = 0;
int selectedRelayIndex = 0;

// ============================================================
// TIMERS
// ============================================================

unsigned long lastSensorRead = 0;
unsigned long lastSerialSend = 0;
unsigned long lastMarqueeScroll = 0;
unsigned long lastIrPressTime = 0;

// Non-blocking command line buffers (USB Serial & Bluetooth)
const size_t CMD_BUF_SIZE = 24;
char piCmdBuf[CMD_BUF_SIZE];
size_t piCmdIdx = 0;
bool piCmdOverflow = false;

char btCmdBuf[CMD_BUF_SIZE];
size_t btCmdIdx = 0;
bool btCmdOverflow = false;

// Forward declarations required in .cpp
void updateLCDDisplay();

// ============================================================
// CONTINUOUS SENSOR MARQUEE MESSAGE
// ============================================================

int marqueeIndex = 0;

char liveTickerText[184];
int liveTickerLen = 0;

const char welcomePrefix[] =
  "SmartMushroom Farm (JHUB) | ";

void buildLiveTickerText() {

  char tempBuf[10];
  char humBuf[10];
  char rlyBuf[6];

  if (shtcConnected) {
    dtostrf(temperature, 4, 1, tempBuf);
    dtostrf(humidity, 4, 1, humBuf);
  } else {
    snprintf(tempBuf, sizeof(tempBuf), "N/A");
    snprintf(humBuf, sizeof(humBuf), "N/A");
  }

  for (int i = 0; i < 5; i++) {
    rlyBuf[i] = (relayState & (1 << i)) ? '1' : '0';
  }
  rlyBuf[5] = '\0';

  snprintf(
    liveTickerText,
    sizeof(liveTickerText),
    "%s[%s] CO2:%dppm | Moist:%d | Temp:%sC | Hum:%s%% | Lux:%d | RLY:%s   ",
    welcomePrefix,
    autoControlEnabled ? "AUTO" : "MAN",
    co2Value,
    moistureValue,
    tempBuf,
    humBuf,
    ldrValue,
    rlyBuf
  );

  liveTickerLen = strlen(liveTickerText);

  if (liveTickerLen > 0 && marqueeIndex >= liveTickerLen) {
    marqueeIndex = marqueeIndex % liveTickerLen;
  }
}

// ============================================================
// SHIFT REGISTER HELPERS
// ============================================================

void writeShiftRegister(
  int dsPin,
  int shcpPin,
  int stcpPin,
  byte data
) {
  digitalWrite(stcpPin, LOW);

  shiftOut(dsPin, shcpPin, MSBFIRST, data);

  digitalWrite(stcpPin, HIGH);
}

// ============================================================
// LCD CONTROL
// ============================================================

void lcdPulseEnable(byte srData) {

  writeShiftRegister(
    SR1_DS_PIN,
    SR1_SHCP_PIN,
    SR1_STCP_PIN,
    srData | 0x02
  );

  delayMicroseconds(1);

  writeShiftRegister(
    SR1_DS_PIN,
    SR1_SHCP_PIN,
    SR1_STCP_PIN,
    srData & ~0x02
  );

  delayMicroseconds(50);
}

void lcdSendNibble(byte nibble, bool isData) {

  byte srData = isData ? 0x01 : 0x00;

  srData |= ((nibble & 0x0F) << 2);

  writeShiftRegister(
    SR1_DS_PIN,
    SR1_SHCP_PIN,
    SR1_STCP_PIN,
    srData
  );

  lcdPulseEnable(srData);
}

void lcdCommand(byte cmd) {

  lcdSendNibble(cmd >> 4, false);

  lcdSendNibble(cmd & 0x0F, false);

  delay(2);
}

void lcdWriteChar(char ch) {

  lcdSendNibble(ch >> 4, true);

  lcdSendNibble(ch & 0x0F, true);
}

void lcdPrintString(const char* str) {

  while (*str) {
    lcdWriteChar(*str++);
  }
}

void initLCD() {

  delay(50);

  lcdSendNibble(0x03, false);
  delay(5);

  lcdSendNibble(0x03, false);
  delay(5);

  lcdSendNibble(0x03, false);
  delay(1);

  lcdSendNibble(0x02, false);

  lcdCommand(0x28);  // 4-bit, 2-line display
  lcdCommand(0x0C);  // Display ON, cursor OFF
  lcdCommand(0x01);  // Clear display

  delay(2);
}

void setLcdCursor(uint8_t col, uint8_t row) {

  uint8_t rowOffsets[] = {0x00, 0x40};

  lcdCommand(0x80 | (col + rowOffsets[row]));
}

// ============================================================
// RELAY CONTROL
// ============================================================

// The relay driver is active LOW.
// A stored state bit of 1 means the relay is ON.
// The output bits are inverted before transmission.

void updateRelays(byte state) {

  relayState = state & 0x1F;

  writeShiftRegister(
    SR2_DS_PIN,
    SR2_SHCP_PIN,
    SR2_STCP_PIN,
    (byte)~relayState
  );

  buildLiveTickerText();
}

void runPidControl(unsigned long nowMs) {

  if (!autoControlEnabled) {
    return;
  }

  byte nextState = relayState & 0x18; // Preserve manual bits 3 & 4 (Relays 4 & 5)

  if (shtcConnected) {
    if (pidHumidity.update(humidity, nowMs)) {
      nextState |= (1 << 0); // Relay 1: Humidifier
    }
    if (pidTemp.update(temperature, nowMs)) {
      nextState |= (1 << 2); // Relay 3: Temp control
    }
  }

  if (pidCo2.update((float)co2Value, nowMs)) {
    nextState |= (1 << 1); // Relay 2: CO2 exhaust/vent
  }

  if (nextState != relayState) {
    updateRelays(nextState);
    if (currentLcdPage == 4 || currentLcdPage == 3 || currentLcdPage == 0) {
      updateLCDDisplay();
    }
  }
}

// ============================================================
// MQ-135 CO2 & LDR LUX READINGS
// ============================================================

int readMQ135Ppm() {

  int rawAdc = analogRead(CO2_PIN);

  if (rawAdc <= 0) {
    return 0;
  }

  if (rawAdc >= 1023) {
    return 9999;
  }

  float rs = MQ135_RL_KOHM * ((1023.0f / (float)rawAdc) - 1.0f);
  float ratio = rs / MQ135_R0_KOHM;
  float ppm = MQ135_PARA * pow(ratio, MQ135_PARB) + ATMOSPHERIC_CO2;

  if (ppm < 0.0f) {
    ppm = 0.0f;
  } else if (ppm > 9999.0f) {
    ppm = 9999.0f;
  }

  return (int)round(ppm);
}

int readLdrLux() {

  int rawAdc = analogRead(LDR_PIN);

  if (rawAdc <= 5) {
    return 0;
  }

  if (rawAdc >= 1018) {
    return 9999;
  }

  float rLdr = LDR_FIXED_KOHM * ((1023.0f / (float)rawAdc) - 1.0f);
  float lux = 10.0f * pow((LDR_R10_KOHM / rLdr), (1.0f / LDR_GAMMA));

  if (lux < 1.0f) {
    return 0;
  }
  if (lux > 9999.0f) {
    lux = 9999.0f;
  }

  return (int)round(lux);
}

// ============================================================
// SHTC3 / SHTC1 I2C TEMPERATURE AND HUMIDITY (ADDRESS 0x70)
// With CRC-8 verification and disconnected-bus protection
// ============================================================

uint8_t shtcCrc8(const uint8_t* data, uint8_t len) {
  uint8_t crc = 0xFF;
  for (uint8_t i = 0; i < len; i++) {
    crc ^= data[i];
    for (uint8_t bit = 8; bit > 0; bit--) {
      if (crc & 0x80) {
        crc = (crc << 1) ^ 0x31;
      } else {
        crc <<= 1;
      }
    }
  }
  return crc;
}

void readI2CDHT() {

  // 1. Wake up sensor from sleep mode (0x3517)
  Wire.beginTransmission(SHTC_ADDR);
  Wire.write(0x35);
  Wire.write(0x17);
  if (Wire.endTransmission() != 0) {
    shtcConnected = false;
    kfTemp.reset();
    kfHumidity.reset();
    temperature = 0.0;
    humidity = 0.0;
    return;
  }
  delay(1);

  // 2. Trigger measurement: Normal power, clock stretching, T first (0x7CA2)
  Wire.beginTransmission(SHTC_ADDR);
  Wire.write(0x7C);
  Wire.write(0xA2);
  if (Wire.endTransmission() != 0) {
    shtcConnected = false;
    kfTemp.reset();
    kfHumidity.reset();
    temperature = 0.0;
    humidity = 0.0;
    return;
  }

  delay(15);

  // 3. Request all 6 bytes and verify exact count
  uint8_t bytesReceived = Wire.requestFrom((uint8_t)SHTC_ADDR, (uint8_t)6);
  if (bytesReceived != 6 || Wire.available() < 6) {
    while (Wire.available()) {
      Wire.read();
    }
    shtcConnected = false;
    kfTemp.reset();
    kfHumidity.reset();
    temperature = 0.0;
    humidity = 0.0;
    return;
  }

  uint8_t buf[6];
  for (uint8_t i = 0; i < 6; i++) {
    buf[i] = Wire.read();
  }

  // 4. Verify CRC-8 for Temperature (buf[0..1] vs buf[2]) and Humidity (buf[3..4] vs buf[5])
  bool tempOk = (shtcCrc8(buf, 2) == buf[2]);
  bool humOk  = (shtcCrc8(&buf[3], 2) == buf[5]);

  if (tempOk && humOk) {
    uint16_t rawTemp = ((uint16_t)buf[0] << 8) | buf[1];
    uint16_t rawHum  = ((uint16_t)buf[3] << 8) | buf[4];

    float rawTempC = -45.0f + 175.0f * ((float)rawTemp / 65535.0f);
    float rawHumRh = 100.0f * ((float)rawHum / 65535.0f);

    temperature = kfTemp.update(rawTempC);
    humidity    = kfHumidity.update(rawHumRh);
    shtcConnected = true;
  } else {
    shtcConnected = false;
    kfTemp.reset();
    kfHumidity.reset();
    temperature = 0.0;
    humidity = 0.0;
  }

  // 5. Put sensor back to sleep (0xB098)
  Wire.beginTransmission(SHTC_ADDR);
  Wire.write(0xB0);
  Wire.write(0x98);
  Wire.endTransmission();
}

// ============================================================
// LCD DISPLAY REFRESH
// ============================================================

void updateLCDDisplay() {

  lcdCommand(0x01);
  delay(2);

  // ----------------------------------------------------------
  // PAGE 0: CONTINUOUS MOVING SENSOR STREAM
  // ----------------------------------------------------------

  if (currentLcdPage == 0) {

    setLcdCursor(0, 0);

    lcdPrintString("SmartMushroom   ");

    setLcdCursor(0, 1);

    char buffer[17];

    if (liveTickerLen > 0) {
      for (int i = 0; i < 16; i++) {
        buffer[i] = liveTickerText[(marqueeIndex + i) % liveTickerLen];
      }
    } else {
      for (int i = 0; i < 16; i++) {
        buffer[i] = ' ';
      }
    }

    buffer[16] = '\0';

    lcdPrintString(buffer);
  }

  // ----------------------------------------------------------
  // PAGE 1: TEMPERATURE AND HUMIDITY
  // ----------------------------------------------------------

  else if (currentLcdPage == 1) {

    char valBuf[10];

    setLcdCursor(0, 0);

    lcdPrintString("Temp : ");
    if (shtcConnected) {
      dtostrf(temperature, 1, 1, valBuf);
      lcdPrintString(valBuf);
      lcdPrintString("C");
    } else {
      lcdPrintString("N/A");
    }

    setLcdCursor(0, 1);

    lcdPrintString("Humid: ");
    if (shtcConnected) {
      dtostrf(humidity, 1, 1, valBuf);
      lcdPrintString(valBuf);
      lcdPrintString("%");
    } else {
      lcdPrintString("N/A");
    }
  }

  // ----------------------------------------------------------
  // PAGE 2: AIR AND SOIL
  // ----------------------------------------------------------

  else if (currentLcdPage == 2) {

    char lineBuf[17];

    setLcdCursor(0, 0);
    snprintf(lineBuf, sizeof(lineBuf), "CO2  : %d PPM", co2Value);
    lcdPrintString(lineBuf);

    setLcdCursor(0, 1);
    snprintf(lineBuf, sizeof(lineBuf), "Moist: %d", moistureValue);
    lcdPrintString(lineBuf);
  }

  // ----------------------------------------------------------
  // PAGE 3: LIGHT AND RELAY STATUS
  // ----------------------------------------------------------

  else if (currentLcdPage == 3) {

    char lineBuf[17];

    setLcdCursor(0, 0);
    snprintf(lineBuf, sizeof(lineBuf), "Lux  : %d", ldrValue);
    lcdPrintString(lineBuf);

    setLcdCursor(0, 1);

    lcdPrintString("Relays: ");

    for (int i = 0; i < 5; i++) {

      lcdWriteChar(
        (relayState & (1 << i)) ? '1' : '0'
      );
    }
  }

  // ----------------------------------------------------------
  // PAGE 4: INTERACTIVE RELAY CONTROL
  // ----------------------------------------------------------

  else if (currentLcdPage == 4) {

    char lineBuf[17];

    setLcdCursor(0, 0);
    snprintf(
      lineBuf,
      sizeof(lineBuf),
      "Relay R%d %s",
      selectedRelayIndex + 1,
      autoControlEnabled ? "[AUTO]" : "[MAN]"
    );
    lcdPrintString(lineBuf);

    setLcdCursor(0, 1);

    lcdPrintString("Status: ");

    lcdPrintString(
      (relayState & (1 << selectedRelayIndex))
        ? "ON "
        : "OFF"
    );
  }
}

// ============================================================
// ACTUATOR COMMAND PARSER
// ============================================================

// Accepted commands:
//
// R1_ON ... R5_OFF, RALL_ON, RALL_OFF (switches to MANUAL mode)
// AUTO_ON (enables PID AUTO mode)
// AUTO_OFF (enables MANUAL mode)
//
// Commands can come from the Raspberry Pi or HC-06.

void processActuatorCommand(char* rawCmd, Stream& replyStream) {

  // Trim leading whitespace
  char* cmd = rawCmd;
  while (*cmd == ' ' || *cmd == '\t') {
    cmd++;
  }

  // Trim trailing whitespace and normalize to uppercase
  size_t len = strlen(cmd);
  while (len > 0 && (cmd[len - 1] == ' ' || cmd[len - 1] == '\t')) {
    cmd[--len] = '\0';
  }
  if (len == 0) {
    return;
  }

  for (size_t i = 0; i < len; i++) {
    if (cmd[i] >= 'a' && cmd[i] <= 'z') {
      cmd[i] = cmd[i] - ('a' - 'A');
    }
  }

  bool valid = true;

  if (strcmp(cmd, "AUTO_ON") == 0) {
    unsigned long nowMs = millis();
    autoControlEnabled = true;
    pidHumidity.resetWindow(nowMs);
    pidCo2.resetWindow(nowMs);
    pidTemp.resetWindow(nowMs);
    buildLiveTickerText();
  }

  else if (strcmp(cmd, "AUTO_OFF") == 0) {
    autoControlEnabled = false;
    buildLiveTickerText();
  }

  else if (strcmp(cmd, "RALL_ON") == 0) {
    autoControlEnabled = false;
    updateRelays(0x1F);
  }

  else if (strcmp(cmd, "RALL_OFF") == 0) {
    autoControlEnabled = false;
    updateRelays(0x00);
  }

  else if (
    cmd[0] == 'R' &&
    cmd[1] >= '1' &&
    cmd[1] <= '5' &&
    (strcmp(cmd + 2, "_ON") == 0 || strcmp(cmd + 2, "_OFF") == 0)
  ) {
    int relayNum = cmd[1] - '0';
    autoControlEnabled = false;

    byte nextState = relayState;
    if (strcmp(cmd + 2, "_ON") == 0) {
      nextState |= (1 << (relayNum - 1));
    } else {
      nextState &= ~(1 << (relayNum - 1));
    }

    updateRelays(nextState);
  }

  else {
    valid = false;
  }

  if (!valid) {
    replyStream.print("NACK:");
    replyStream.println(cmd);
    return;
  }

  if (currentLcdPage == 4 || currentLcdPage == 3 || currentLcdPage == 0) {
    updateLCDDisplay();
  }

  replyStream.print("ACK:");
  replyStream.println(cmd);
}

void pollSerialCommands(
  Stream& stream,
  char* buf,
  size_t bufSize,
  size_t& idx,
  bool& overflow
) {
  while (stream.available() > 0) {
    char c = (char)stream.read();
    if (c == '\r') {
      continue;
    }
    if (c == '\n') {
      if (overflow) {
        overflow = false;
        idx = 0;
        stream.println("NACK:OVERFLOW");
      } else if (idx > 0) {
        buf[idx] = '\0';
        idx = 0;
        processActuatorCommand(buf, stream);
      }
    } else if (!overflow) {
      if (idx < bufSize - 1) {
        buf[idx++] = c;
      } else {
        overflow = true;
      }
    }
  }
}

// ============================================================
// TELEMETRY: SEND SENSOR DATA TO RASPBERRY PI AND BLUETOOTH
// ============================================================

// Streams JSON lines matching edge/telemetry-upload/client.py:
// - Keys: co2 (ppm), moisture (0-1023 ADC), light (lux),
//         temperature (C), humidity (%RH), RLY (5-bit mask)
// - Emits numeric 0.0 for temperature/humidity on SHTC dropout so
//   client.py MovingAverageFilter & backend dropout detection stay intact.
void sendTelemetry() {

  char tempBuf[10];
  char humBuf[10];
  char telemetry[160];

  float outTemp = shtcConnected ? temperature : 0.0f;
  float outHum  = shtcConnected ? humidity : 0.0f;

  dtostrf(outTemp, 1, 1, tempBuf);
  dtostrf(outHum, 1, 1, humBuf);

  snprintf(
    telemetry,
    sizeof(telemetry),
    "{\"co2\":%d,\"moisture\":%d,\"light\":%d,\"temperature\":%s,\"humidity\":%s,\"RLY\":%u,\"auto\":%d,\"shtc\":%d}",
    co2Value,
    moistureValue,
    ldrValue,
    tempBuf,
    humBuf,
    (unsigned int)relayState,
    autoControlEnabled ? 1 : 0,
    shtcConnected ? 1 : 0
  );

  // Raspberry Pi receives JSON through the Arduino USB cable.
  Serial.println(telemetry);

  // Bluetooth receives the same telemetry.
  btSerial.println(telemetry);
}

void readSensors(unsigned long nowMs) {
  bool prevShtcConnected = shtcConnected;

  ldrValue = (int)round(kfLight.update((float)readLdrLux()));
  co2Value = (int)round(kfCo2.update((float)readMQ135Ppm()));
  moistureValue = (int)round(kfMoisture.update((float)analogRead(MOISTURE_PIN)));

  readI2CDHT();

  if (!prevShtcConnected && shtcConnected) {
    pidHumidity.resetWindow(nowMs);
    pidTemp.resetWindow(nowMs);
  }

  buildLiveTickerText();
}

// ============================================================
// SETUP
// ============================================================

void setup() {

  Serial.begin(115200);
  btSerial.begin(9600);
  pinMode(BT_STATE_PIN, INPUT);

  Wire.begin();

  pinMode(SR1_DS_PIN, OUTPUT);
  pinMode(SR1_SHCP_PIN, OUTPUT);
  pinMode(SR1_STCP_PIN, OUTPUT);

  pinMode(SR2_DS_PIN, OUTPUT);
  pinMode(SR2_SHCP_PIN, OUTPUT);
  pinMode(SR2_STCP_PIN, OUTPUT);

  updateRelays(0x00);
  initLCD();

  IrReceiver.begin(
    IR_RECEIVE_PIN,
    DISABLE_LED_FEEDBACK
  );

  unsigned long nowMs = millis();
  pidHumidity.resetWindow(nowMs);
  pidCo2.resetWindow(nowMs);
  pidTemp.resetWindow(nowMs);

  readSensors(nowMs);
  lastSensorRead = nowMs;
  updateLCDDisplay();

  lastIrPressTime = nowMs;
}

// ============================================================
// MAIN LOOP
// ============================================================

void loop() {

  unsigned long nowMs = millis();

  // ----------------------------------------------------------
  // 1. READ SENSORS + APPLY KALMAN FILTERS EVERY 500 ms
  // ----------------------------------------------------------

  if (nowMs - lastSensorRead >= 500) {

    lastSensorRead = nowMs;

    readSensors(nowMs);

    if (currentLcdPage != 0) {
      updateLCDDisplay();
    }
  }

  // ----------------------------------------------------------
  // 2. RUN TIME-PROPORTIONED PID RELAY CONTROL
  // ----------------------------------------------------------

  runPidControl(nowMs);

  // ----------------------------------------------------------
  // 3. AUTO-SCROLL CONTINUOUS SENSOR STREAM
  // ----------------------------------------------------------

  if (
    currentLcdPage == 0 &&
    nowMs - lastMarqueeScroll >= 350
  ) {

    lastMarqueeScroll = nowMs;

    if (liveTickerLen > 0) {
      marqueeIndex = (marqueeIndex + 1) % liveTickerLen;
    }

    updateLCDDisplay();
  }

  // ----------------------------------------------------------
  // 4. RETURN TO CONTINUOUS SENSOR PAGE AFTER 10 SECONDS
  // ----------------------------------------------------------

  if (
    currentLcdPage != 0 &&
    nowMs - lastIrPressTime > 10000
  ) {

    currentLcdPage = 0;

    updateLCDDisplay();
  }

  // ----------------------------------------------------------
  // 5. INFRARED REMOTE CONTROL
  // ----------------------------------------------------------

  if (IrReceiver.decode()) {

    if (
      !(IrReceiver.decodedIRData.flags &
        IRDATA_FLAGS_IS_REPEAT)
    ) {

      uint16_t command =
        IrReceiver.decodedIRData.command;

      lastIrPressTime = nowMs;

      switch (command) {

        case IR_BTN_RIGHT:
          currentLcdPage = (currentLcdPage + 1) % 5;
          updateLCDDisplay();
          break;

        case IR_BTN_LEFT:
          currentLcdPage = (currentLcdPage + 4) % 5;
          updateLCDDisplay();
          break;

        case IR_BTN_UP:
          selectedRelayIndex = (selectedRelayIndex + 1) % 5;
          currentLcdPage = 4;
          updateLCDDisplay();
          break;

        case IR_BTN_DOWN:
          selectedRelayIndex = (selectedRelayIndex + 4) % 5;
          currentLcdPage = 4;
          updateLCDDisplay();
          break;

        case IR_BTN_OK:
          autoControlEnabled = false;
          relayState ^= (1 << selectedRelayIndex);
          updateRelays(relayState);
          currentLcdPage = 4;
          updateLCDDisplay();
          break;

        default:
          break;
      }
    }

    IrReceiver.resume();
  }

  // ----------------------------------------------------------
  // 6. RECEIVE COMMANDS FROM RASPBERRY PI OVER USB
  // ----------------------------------------------------------

  pollSerialCommands(Serial, piCmdBuf, CMD_BUF_SIZE, piCmdIdx, piCmdOverflow);

  // ----------------------------------------------------------
  // 7. RECEIVE COMMANDS FROM HC-06 BLUETOOTH
  // ----------------------------------------------------------

  pollSerialCommands(btSerial, btCmdBuf, CMD_BUF_SIZE, btCmdIdx, btCmdOverflow);

  // ----------------------------------------------------------
  // 8. SEND TELEMETRY EVERY SECOND
  // ----------------------------------------------------------

  if (nowMs - lastSerialSend >= 1000) {

    lastSerialSend = nowMs;
    sendTelemetry();
  }
}
