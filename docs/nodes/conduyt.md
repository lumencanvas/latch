# CONDUYT Category

> Microcontrollers (Arduino, ESP32, Pico and others) running CONDUYT firmware, over USB: a Board node holds the connection and one node per thing the board can do drives pins, servos, NeoPixels, an OLED, sensors and steppers.

**Category Color:** `#F97316`

Wire one **Board** per physical board into as many pin and module nodes as you like; they share its connection, one command at a time, newest value first. Modules (servo, NeoPixel, OLED, DHT, encoder, stepper) come from the firmware, which has one of each: a second node for the same module on the same board says so. Needs Chrome, Edge or the desktop app (Web Serial).

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## Analog In

Reads a knob, slider, light or other analog sensor on the board, as 0–1.

### Info

Reads an analog pin of a CONDUYT board about 40 times a second and gives it as 0–1, smoothed. Potentiometers, light sensors (LDR), flex and force sensors, joysticks: anything that turns into a voltage.

**Tips:**
- Type the pin's number: on an Uno, Nano or Uno R4, A0 is 14 (on a Mega, 54). If the pin can't read analog, the node lists the board's pins that can.
- Value into a Map Range drives any control in the flow.
- Set Board ADC to 12-bit on an ESP32 or Pico, or the value only reaches a quarter.
- Turn Smoothing down for fast gestures, up for slow sensors.

**Works well with:** [CONDUYT Board](#conduyt-board), [Map Range](./math.md#map-range), [Smooth](./math.md#smooth)

| Property | Value |
|----------|-------|
| **ID** | `conduyt-analog-in` |
| **Icon** | `gauge` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `serial` |
| **Tags** | conduyt, arduino, esp32, pico, microcontroller, hardware, analog read, adc, potentiometer, knob, sensor, ldr, input, pin |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `board` | `device` | Board: A CONDUYT Board node's Board output (required) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value: 0–1 |
| `raw` | `number` | Raw: As the board reads it (0–1023 or 0–4095) |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `pin` | `text` | `A0` |  | Pin: The pin's number (an Uno's A0 is 14), or A0–A15 on boards that number analog pins from 0 |
| `resolution` | `select` | `1023` | `1023`, `4095` | Board ADC |
| `smoothing` | `slider` | `0.5` | 0 – 0.98, step 0.01 | Smoothing: Steadies a jittery sensor; higher is smoother but slower |

---

## CONDUYT Board

Connects to a microcontroller running CONDUYT firmware over USB, for the CONDUYT pin and module nodes.

### Info

Connects to a microcontroller (Arduino, ESP32, Pico and others) running CONDUYT firmware, over USB. Press Choose board… once; after that Play connects by itself. Wire its Board output into the CONDUYT nodes, one per thing you want the board to do: Digital Out / In, PWM Out, Analog In, Servo, NeoPixel, OLED Text, DHT, Encoder, Stepper and Datastream. They share this one connection. Firmware and Modules say what the board supports. Needs Chrome, Edge or the desktop app.

**Tips:**
- One Board node per physical board; wire its Board output into as many pin and module nodes as you like.
- Modules (servo, NeoPixel, OLED…) come from the firmware: Modules lists the ones yours has.
- Flash the firmware first: see the CONDUYT project for one-click flashing.
- Flows from 1.6 keep this node's built-in pins (the Built-in pins toggle).

**Works well with:** [Digital Out](#digital-out), [Analog In](#analog-in), [Servo](#servo), [NeoPixel](#neopixel)

| Property | Value |
|----------|-------|
| **ID** | `conduyt-board` |
| **Icon** | `cpu` |
| **Version** | 2.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [connectivity](./connectivity.md) |
| **Requires** | `serial` |
| **Tags** | conduyt, arduino, esp32, pico, microcontroller, gpio, pwm, servo, neopixel, led, sensor, serial, firmata, hardware |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `out` | `number` | Output: Value for the output pin: on/off (digital) or 0–255 (PWM) Shown when `legacyPins` is `true`. |
| `angle` | `number` | Servo angle: 0–180 degrees Shown when `legacyPins` is `true`. |
| `colors` | `any` | Pixel colors: One colour for the whole strip, or a list (one per pixel): "#ff8000", [255,128,0] or 0–1 values Shown when `legacyPins` is `true`. |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `device` | `device` | Board: Wire into the CONDUYT pin and module nodes (Digital Out, Analog In, Servo, NeoPixel …) |
| `connected` | `boolean` | Connected |
| `board` | `string` | Firmware: Firmware name and version |
| `modules` | `array` | Modules: What the firmware can drive (servo, neopixel …) |
| `datastreams` | `array` | Datastreams: Named values the firmware declares (for the Datastream node) |
| `error` | `string` | Error |
| `in` | `number` | Input: Built-in pins (older flows): the input pin, 0/1 digital, 0–1023 analog Shown when `legacyPins` is `true`. |
| `inNorm` | `number` | Input 0–1: Built-in pins (older flows): analog input scaled to 0–1 Shown when `legacyPins` is `true`. |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `baudRate` | `select` | `115200` | `9600`, `57600`, `115200`, `230400`, `460800` | Baud rate |
| `legacyPins` | `toggle` | `false` |  | Built-in pins: The pins this node drove itself before the CONDUYT category (1.6 flows). New flows: use the pin and module nodes. |
| `outPin` | `number` | `13` | -1 – …, step 1 | Output pin: -1: none Shown when `legacyPins` is `true`. |
| `outMode` | `select` | `digital` | `digital`, `pwm` | Output as Shown when `legacyPins` is `true`. |
| `inPin` | `text` | `A0` |  | Input pin: A number, or A0–A15 (empty: none) Shown when `legacyPins` is `true`. |
| `inMode` | `select` | `analog` | `analog`, `digital`, `pullup` | Input as Shown when `legacyPins` is `true`. |
| `servoPin` | `number` | `-1` | -1 – …, step 1 | Servo pin: -1: none Shown when `legacyPins` is `true`. |
| `pixelPin` | `number` | `-1` | -1 – …, step 1 | NeoPixel pin: -1: none Shown when `legacyPins` is `true`. |
| `pixelCount` | `number` | `8` | 1 – 512, step 1 | Pixels Shown when `legacyPins` is `true`. |

---

## Datastream

Reads or writes a named value the board firmware declares (temperature, setpoint, mode…).

### Info

CONDUYT firmware can declare named values (datastreams) with a type and unit: a sensor reading, a setpoint, a mode. This node reads one (Value, 10 times a second) and, if the firmware made it writable, sends Write to it whenever Write changes.

**Tips:**
- Check the Board node's Datastreams output for the names your firmware has.
- A writable setpoint plus a read-back makes a thermostat or motor speed loop.

**Works well with:** [CONDUYT Board](#conduyt-board), [Slider](./inputs.md#slider), `format`

| Property | Value |
|----------|-------|
| **ID** | `conduyt-datastream` |
| **Icon** | `radio` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `serial` |
| **Tags** | conduyt, arduino, esp32, pico, microcontroller, hardware, datastream, firmware, variable, telemetry, setpoint, input, output |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `board` | `device` | Board: A CONDUYT Board node's Board output (required) |
| `value` | `any` | Write: Sent to the board when it changes (writable datastreams only) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |
| `unit` | `string` | Unit |
| `writable` | `boolean` | Writable |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `name` | `text` | `""` |  | Name: As the firmware names it: the Board node's Datastreams output lists them |
| `read` | `toggle` | `true` |  | Read: Also ask the board for the value 10 times a second. Values the firmware sends by itself arrive either way. |

---

## DHT Sensor

Reads temperature and humidity from a DHT11 or DHT22, through the board firmware's DHT module.

### Info

Reads a DHT temperature and humidity sensor on a CONDUYT board every 2 seconds (as often as these sensors allow). Outputs hold the last reading in between.

**Tips:**
- Into OLED Text through a Format node for a little weather station.
- Humidity into Map Range drives visuals that react to breath (breathe on the sensor).

**Works well with:** [CONDUYT Board](#conduyt-board), [OLED Text](#oled-text), `format`, [Map Range](./math.md#map-range)

| Property | Value |
|----------|-------|
| **ID** | `conduyt-dht` |
| **Icon** | `thermometer` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `serial` |
| **Tags** | conduyt, arduino, esp32, pico, microcontroller, hardware, dht, dht22, dht11, temperature, humidity, weather, sensor, input |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `board` | `device` | Board: A CONDUYT Board node's Board output (required) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `temperature` | `number` | Temperature (°C) |
| `fahrenheit` | `number` | Temperature (°F) |
| `humidity` | `number` | Humidity (%) |
| `ready` | `boolean` | Ready: A reading has arrived |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `pin` | `number` | `2` | 0 – 99, step 1 | Pin |
| `type` | `select` | `22` | `22`, `11` | Sensor |

---

## Digital In

Reads a button, switch or sensor pin on the board.

### Info

Reads one pin of a CONDUYT board about 40 times a second. With Pull-up on (the default), a button wired from the pin to GND just works: Pressed is on while it is held, and Down / Up fire on each press and release.

**Tips:**
- Down into a Counter, Toggle or Sampler trigger makes a physical controller.
- PIR motion sensors and reed switches work too (turn Pressed Reads Low off for sensors that go high).

**Works well with:** [CONDUYT Board](#conduyt-board), [Counter](./code.md#counter), [Toggle](./code.md#toggle), `sampler`

| Property | Value |
|----------|-------|
| **ID** | `conduyt-digital-in` |
| **Icon** | `square-dot` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `serial` |
| **Tags** | conduyt, arduino, esp32, pico, microcontroller, hardware, digital read, button, switch, gpio, input, pin, pir, reed |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `board` | `device` | Board: A CONDUYT Board node's Board output (required) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `pressed` | `boolean` | Pressed: On while pressed (Pressed Reads Low taken into account) |
| `down` | `trigger` | Down: Fires when pressed |
| `up` | `trigger` | Up: Fires when released |
| `raw` | `number` | Raw: The pin as read: 0 or 1 |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `pin` | `text` | `2` |  | Pin: A number, or A0–A15 |
| `pullup` | `toggle` | `true` |  | Pull-up: Uses the board's pull-up resistor: wire the button between the pin and GND, no resistor needed |
| `activeLow` | `toggle` | `true` |  | Pressed Reads Low: With a pull-up, a pressed button reads 0 |

---

## Digital Out

Turns a board pin on or off: an LED, a relay, a buzzer.

### Info

Sets one pin of a CONDUYT board high (on) or low (off). Wire a Board into Board, then anything true/false or a number into On. The value is only sent when it changes.

**Tips:**
- Pin 13 is the built-in LED on most Arduinos.
- A Gate, Compare or a Button node makes a good On.
- For brightness or speed use PWM Out instead.

**Works well with:** [CONDUYT Board](#conduyt-board), [Compare](./logic.md#compare), [Gate](./logic.md#gate), `button`

| Property | Value |
|----------|-------|
| **ID** | `conduyt-digital-out` |
| **Icon** | `toggle-right` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `serial` |
| **Tags** | conduyt, arduino, esp32, pico, microcontroller, hardware, digital, gpio, led, relay, output, pin |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `board` | `device` | Board: A CONDUYT Board node's Board output (required) |
| `value` | `boolean` | On: On / off (numbers above 0 are on) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `pin` | `number` | `13` | 0 – 99, step 1 | Pin |
| `value` | `toggle` | `false` |  | On |
| `invert` | `toggle` | `false` |  | Invert: For things that switch on when the pin is low (many relay boards) |

---

## Encoder

Counts a rotary encoder's clicks, through the board firmware's encoder module.

### Info

Reads a rotary encoder on a CONDUYT board: Count goes up turning one way and down the other, without end, unlike a potentiometer. Change gives the clicks since the last frame, which suits scrolling, nudging a value or stepping through presets.

**Tips:**
- Use interrupt-capable pins for A and B (2 and 3 on an Uno).
- Change into an Accumulator or Counter steps a value; Count into Map Range turns it into a dial.

**Works well with:** [CONDUYT Board](#conduyt-board), [Counter](./code.md#counter), [Map Range](./math.md#map-range)

| Property | Value |
|----------|-------|
| **ID** | `conduyt-encoder` |
| **Icon** | `disc` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `serial` |
| **Tags** | conduyt, arduino, esp32, pico, microcontroller, hardware, encoder, rotary, knob, dial, jog, input |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `board` | `device` | Board: A CONDUYT Board node's Board output (required) |
| `reset` | `trigger` | Reset: Back to 0 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `count` | `number` | Count |
| `delta` | `number` | Change: Clicks since the last frame (+ one way, − the other) |
| `turned` | `trigger` | Turned |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `pinA` | `number` | `2` | 0 – 99, step 1 | Pin A |
| `pinB` | `number` | `3` | 0 – 99, step 1 | Pin B |

---

## NeoPixel

Colours a NeoPixel (WS2812) strip or ring, through the board firmware's NeoPixel module.

### Info

Sets the colours of a NeoPixel strip on a CONDUYT board. Give one colour for all of it or a list with one per pixel. A strip update is many commands, so while one is being sent only the newest waits: the strip follows fast changes without lagging behind. The firmware's module drives one strip per board.

**Tips:**
- Keep Brightness low on USB power: a full white strip draws more than a USB port gives.
- A gradient or the audio spectrum as a list makes a VU meter.
- Turned black on Stop and delete.

**Works well with:** [CONDUYT Board](#conduyt-board), [Color Ramp](./visual.md#color-ramp), [Audio Analyzer](./audio.md#audio-analyzer), [LFO](./timing.md#lfo)

| Property | Value |
|----------|-------|
| **ID** | `conduyt-neopixel` |
| **Icon** | `lightbulb` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `serial` |
| **Tags** | conduyt, arduino, esp32, pico, microcontroller, hardware, neopixel, ws2812, led strip, rgb, pixels, ring, output |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `board` | `device` | Board: A CONDUYT Board node's Board output (required) |
| `colors` | `any` | Colors: One colour for the whole strip, or a list (one per pixel): "#ff8000", [255,128,0] or 0–1 values |
| `brightness` | `number` | Brightness: 0–1 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `pin` | `number` | `6` | 0 – 99, step 1 | Pin |
| `count` | `number` | `8` | 1 – 512, step 1 | Pixels |
| `colors` | `color` | `#ff3df0` |  | Color |
| `brightness` | `slider` | `0.3` | 0 – 1, step 0.01 | Brightness |

---

## OLED Text

Shows text on a small SSD1306 OLED screen, through the board firmware's OLED module.

### Info

Writes text to a 128×64 (or 128×32) SSD1306 OLED on the board's I2C pins. Each new line in Text is a row; what doesn't fit is cut off. The screen is redrawn only when the text changes, and while one redraw is going out only the newest text waits.

**Tips:**
- A Format node turns sensor values into a readout ("Temp: 21.5°").
- Size 2 fits 10 characters by 4 rows on 128×64.
- Cleared on Stop and delete.

**Works well with:** [CONDUYT Board](#conduyt-board), `format`, [DHT Sensor](#dht-sensor)

| Property | Value |
|----------|-------|
| **ID** | `conduyt-oled` |
| **Icon** | `monitor` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `serial` |
| **Tags** | conduyt, arduino, esp32, pico, microcontroller, hardware, oled, ssd1306, display, screen, text, i2c, output |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `board` | `device` | Board: A CONDUYT Board node's Board output (required) |
| `text` | `string` | Text: New lines start new rows; numbers work too |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `text` | `text` | `Hello from LATCH` |  | Text |
| `size` | `select` | `1` | `1`, `2`, `3`, `4` | Text size |
| `width` | `number` | `128` | 32 – 256, step 1 | Width |
| `height` | `select` | `64` | `32`, `64` | Height |
| `address` | `select` | `60` | `60`, `61` | I2C address |

---

## PWM Out

Drives a board pin with PWM: dim an LED, set a motor speed.

### Info

Sets the duty cycle of a PWM pin on a CONDUYT board, which reads as brightness for an LED or speed for a motor (through a driver). Level is 0–1 by default; the board gets 0–255. Sent only when the level changes, newest value first on a slow link.

**Tips:**
- Only some pins do PWM (marked ~ on Arduino boards).
- An LFO into Level breathes an LED.
- Audio Analyzer level into Level makes a light that follows the music.

**Works well with:** [CONDUYT Board](#conduyt-board), [LFO](./timing.md#lfo), [Slider](./inputs.md#slider), [Audio Analyzer](./audio.md#audio-analyzer)

| Property | Value |
|----------|-------|
| **ID** | `conduyt-pwm-out` |
| **Icon** | `activity` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `serial` |
| **Tags** | conduyt, arduino, esp32, pico, microcontroller, hardware, pwm, analog write, dimmer, fade, motor, output, pin |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `board` | `device` | Board: A CONDUYT Board node's Board output (required) |
| `value` | `number` | Level: 0–1 (or 0–255 with Range set so) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `pin` | `number` | `9` | 0 – 99, step 1 | Pin |
| `value` | `slider` | `0` | 0 – 1, step 0.001 | Level |
| `range` | `select` | `unit` | `unit`, `byte` | Range |

---

## Servo

Turns a hobby servo to an angle, through the board firmware's servo module.

### Info

Moves a hobby servo on a CONDUYT board to Angle (0–180°). Uses the firmware's servo module, which drives one servo per board. Angles are sent only when they change, newest first, so a fast LFO doesn't queue up moves.

**Tips:**
- Power bigger servos from their own supply (common ground with the board).
- If the servo buzzes at the ends, narrow Min / Max pulse.
- Face Tracking or a mouse X into Map Range into Angle makes a head that follows.

**Works well with:** [CONDUYT Board](#conduyt-board), [Map Range](./math.md#map-range), [LFO](./timing.md#lfo), [Smooth](./math.md#smooth)

| Property | Value |
|----------|-------|
| **ID** | `conduyt-servo` |
| **Icon** | `rotate-cw` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `serial` |
| **Tags** | conduyt, arduino, esp32, pico, microcontroller, hardware, servo, motor, angle, robot, puppet, output |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `board` | `device` | Board: A CONDUYT Board node's Board output (required) |
| `angle` | `number` | Angle: 0–180 degrees |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `pin` | `number` | `9` | 0 – 99, step 1 | Pin |
| `angle` | `slider` | `90` | 0 – 180, step 1 | Angle |
| `minUs` | `number` | `544` | 300 – 1500, step 1 | Min pulse (µs) |
| `maxUs` | `number` | `2400` | 1500 – 3000, step 1 | Max pulse (µs) |

---

## Stepper

Moves a stepper motor to a position through a step/dir driver, with the board firmware's stepper module.

### Info

Drives a stepper motor through a STEP/DIR driver (A4988, DRV8825, TMC…) on a CONDUYT board. Set Position and it moves there at Speed; changing Position on the way sends the new target. Arrived fires when it gets there. The firmware's module drives one stepper per board.

**Tips:**
- Units: Turns with Steps per turn set (200 for most motors, times your microstepping) makes 1 = one full turn.
- A Sequencer or Counter into Position steps a turntable through stops for a kinetic piece.
- Stopped on Stop and delete.

**Works well with:** [CONDUYT Board](#conduyt-board), [Counter](./code.md#counter), `sequencer`, [Map Range](./math.md#map-range)

| Property | Value |
|----------|-------|
| **ID** | `conduyt-stepper` |
| **Icon** | `cog` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `serial` |
| **Tags** | conduyt, arduino, esp32, pico, microcontroller, hardware, stepper, motor, a4988, drv8825, tmc, cnc, position, kinetic, output |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `board` | `device` | Board: A CONDUYT Board node's Board output (required) |
| `position` | `number` | Position: Where to go, in steps (or turns, with Units set so) |
| `speed` | `number` | Speed: Steps per second |
| `stop` | `trigger` | Stop: Stop now |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `position` | `number` | Position: Where it last arrived |
| `moving` | `boolean` | Moving |
| `done` | `trigger` | Arrived |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `position` | `number` | `0` |  | Position |
| `units` | `select` | `steps` | `steps`, `turns` | Units |
| `speed` | `number` | `400` | 1 – 20000, step 1 | Speed (steps/s) |
| `stepsPerRev` | `number` | `200` | 1 – 100000, step 1 | Steps per turn |
| `stepPin` | `number` | `2` | 0 – 99, step 1 | STEP pin |
| `dirPin` | `number` | `5` | 0 – 99, step 1 | DIR pin |
| `enablePin` | `number` | `8` | 0 – 255, step 1 | ENABLE pin |

---
<!-- END GENERATED NODES -->
