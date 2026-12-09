# Devices Category

> Hardware you pair from the browser or desktop app: Bluetooth LE devices, the Muse EEG headband, Neosensory Buzz and thermal printers.

**Category Color:** Cyan (`#0891B2`)
**Icon:** `usb`

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## BLE Characteristic

Read, write, and subscribe to BLE characteristic values — pick a device, then a service & characteristic

### Info

Reads, writes, and subscribes to individual BLE characteristic values. Pair a device on the node (or wire a BLE Device), and it discovers the device's services and characteristics for you — pick them from the dropdowns by name instead of typing UUIDs. Notifications push updated values as they arrive.

**Tips:**
- Click "Pair device…" on the node to bind a device directly — no separate BLE Scanner/Device node needed.
- Once connected, choose the Service then the Characteristic from the dropdowns; R/W/N badges show what each supports.
- Enable notifications to receive continuous updates without polling; use Auto format for standard Bluetooth SIG profiles.

**Works well with:** [BLE Scanner](#ble-scanner), [BLE Device](#ble-device), [Monitor](./debug.md#monitor), [JSON Parse](./data.md#json-parse)

| Property | Value |
|----------|-------|
| **ID** | `ble-characteristic` |
| **Icon** | `radio-receiver` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `bluetooth` |
| **Tags** | ble, bluetooth, characteristic, gatt, read, write, notify |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `device` | `data` | Device |
| `read` | `trigger` | Read |
| `write` | `data` | Write Data |
| `writeTrigger` | `trigger` | Write Trigger |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |
| `rawValue` | `data` | Raw Value |
| `text` | `string` | Text |
| `formatted` | `string` | Formatted |
| `notified` | `trigger` | Notified |
| `properties` | `data` | Properties |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `deviceId` | `ble-pair` | `""` |  | Device ID |
| `serviceUUID` | `text` | `""` |  | Service UUID |
| `characteristicUUID` | `text` | `""` |  | Characteristic UUID |
| `dataFormat` | `select` | `auto` | `auto`, `uint8`, `int8`, `uint16`, `int16`, `uint32`, `int32`, `float32`, … (11) | Data Format |
| `enableNotifications` | `toggle` | `true` |  | Enable Notifications |
| `continuous` | `toggle` | `false` |  | Continuous Read |

<!-- notes: ble-characteristic -->
### Implementation
Provides full access to BLE characteristic operations. Supports standard GATT profiles with automatic formatting for common characteristics like Heart Rate, Battery Level, etc.
<!-- /notes -->

---

## BLE Device

Connect to a Bluetooth LE device and enumerate its services

### Info

Connects to a specific Bluetooth LE device and enumerates its services and characteristics. Pass in a device reference from a BLE Scanner node, and this node manages the connection lifecycle including optional auto-reconnect.

**Tips:**
- Enable Auto Reconnect to recover from dropped connections without manual intervention.
- Use the Service UUID filter to limit enumeration to a single service for faster discovery.
- Check the Connected output to gate downstream logic on active connection state.

**Works well with:** [BLE Scanner](#ble-scanner), [BLE Characteristic](#ble-characteristic), [Monitor](./debug.md#monitor), [Gate](./logic.md#gate)

| Property | Value |
|----------|-------|
| **ID** | `ble-device` |
| **Icon** | `bluetooth-connected` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `bluetooth` |
| **Tags** | ble, bluetooth, device, gatt, connect, peripheral |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `device` | `data` | Device |
| `connect` | `trigger` | Connect |
| `disconnect` | `trigger` | Disconnect |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `services` | `data` | Services |
| `characteristics` | `data` | Characteristics |
| `deviceName` | `string` | Device Name |
| `deviceId` | `string` | Device ID |
| `connected` | `boolean` | Connected |
| `status` | `string` | Status |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `autoConnect` | `toggle` | `false` |  | Auto Connect |
| `autoReconnect` | `toggle` | `true` |  | Auto Reconnect |
| `serviceUUID` | `text` | `""` |  | Service UUID (optional) |

<!-- notes: ble-device -->
### Implementation
Manages BLE device connection lifecycle. Enumerates services and characteristics for use with BLE Characteristic node.
<!-- /notes -->

---

## BLE Scanner

Scan for Bluetooth LE devices and select one to connect

### Info

Scans for nearby Bluetooth LE devices and lets the user select one. You can filter by standard service types, a custom UUID, or a device name prefix. The selected device reference is passed to a BLE Device node for connection.

**Tips:**
- Use a service filter to narrow results to relevant devices and speed up discovery.
- Set a name prefix filter when multiple devices of the same type are nearby.
- Trigger a new scan whenever you need to refresh the list of available devices.
- The Scan trigger must come from a user action (e.g. a Button click) — Web Bluetooth blocks automated scans. For a pre-bound device, use the header's "Add Bluetooth Device" panel instead.

**Works well with:** [BLE Device](#ble-device), [BLE Characteristic](#ble-characteristic), [Trigger](./inputs.md#trigger), [Console](./debug.md#console)

| Property | Value |
|----------|-------|
| **ID** | `ble-scanner` |
| **Icon** | `bluetooth-searching` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `bluetooth` |
| **Tags** | ble, bluetooth, scanner, scan, discover, devices |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `trigger` | `trigger` | Scan |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `device` | `data` | Device |
| `deviceName` | `string` | Device Name |
| `deviceId` | `string` | Device ID |
| `scanning` | `boolean` | Scanning |
| `status` | `string` | Status |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `serviceFilter` | `select` | `any` | `any`, `180d`, `180f`, `180a`, `181a`, `1816`, `1814`, `custom` | Service Filter |
| `customServiceUUID` | `text` | `""` |  | Custom Service UUID |
| `nameFilter` | `text` | `""` |  | Name Filter |
| `deviceId` | `text` | `""` |  | Bound Device ID |

<!-- notes: ble-scanner -->
### Implementation
Initiates Web Bluetooth device picker. Connect the `device` output to BLE Device node's input.
<!-- /notes -->

---

## Muse EEG

Muse 2 EEG headband: raw channels, δ/θ/α/β/γ band powers, blink & jaw-clench, focus/calm, contact & battery

### Info

Streams live EEG from a Muse 2 headband: four raw electrode channels (TP9/AF7/AF8/TP10), δ/θ/α/β/γ band powers, blink and jaw-clench triggers, focus (β/α) and calm (α/θ) indices, per-electrode contact quality, and battery. Pair the headband with the "Add Bluetooth Device" panel, then Play.

**Tips:**
- Click "Pair device…" on this node to bind a Muse, or use the "Add Bluetooth Device" panel (Bluetooth icon in the header) to drop a pre-bound node.
- Watch the head map: the electrode halos fill in as contact improves. Green ≈ good contact.
- Blink and Jaw Clench are trigger outputs — wire them to fire events; tune their thresholds if they miss or double-fire.

**Works well with:** [Smooth](./math.md#smooth), `threshold`, [Trigger](./inputs.md#trigger), [Oscilloscope](./debug.md#oscilloscope), [Console](./debug.md#console)

| Property | Value |
|----------|-------|
| **ID** | `muse-eeg` |
| **Icon** | `brain` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `bluetooth` |
| **Tags** | muse, eeg, brain, bci, bluetooth, ble, neuro, alpha, meditation |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `TP9` | `number` | TP9 |
| `AF7` | `number` | AF7 |
| `AF8` | `number` | AF8 |
| `TP10` | `number` | TP10 |
| `delta` | `number` | δ Delta |
| `theta` | `number` | θ Theta |
| `alpha` | `number` | α Alpha |
| `beta` | `number` | β Beta |
| `gamma` | `number` | γ Gamma |
| `focus` | `number` | Focus (β/α) |
| `calm` | `number` | Calm (α/θ) |
| `blink` | `trigger` | Blink |
| `clench` | `trigger` | Jaw Clench |
| `contact` | `data` | Contact |
| `battery` | `number` | Battery |
| `eeg` | `data` | EEG (all samples): Every sample since the last frame from all four electrodes, 256 a second: wire it into EEG Classify. |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `deviceId` | `ble-pair` | `""` |  | Device ID |
| `preset` | `select` | `p50` | `p50`, `p21`, `p20` | Preset |
| `blinkThreshold` | `number` | `110` | 20 – 400, step 5 | Blink Threshold (µV) |
| `clenchThreshold` | `number` | `3` | 1.5 – 8, step 0.5 | Clench Threshold (×) |
| `bandMode` | `select` | `absolute` | `absolute`, `relative` | Band Mode |

---

## Neosensory Buzz

Drive a Neosensory Buzz haptic wristband — 4 vibration motors, battery, buttons, LED

### Info

Drives a Neosensory Buzz haptic wristband over Bluetooth. Four motor inputs (0–1) map to the four LRAs and stream live, so vibration can follow audio, an LFO, EEG, or any signal. A Pulse trigger fires a short tap; battery, button presses, and an experimental LED colour are exposed too.

**Tips:**
- Click "Pair device…" on this node to bind your Buzz, then press Play.
- Wire an audio level or LFO into the motor inputs for continuous haptics; use Pulse for discrete taps.
- Min/Max Intensity set the byte range each 0–1 value maps into — raise Min if low values feel like nothing.
- Closed-loop LRA is louder but can damage the motors at high intensity — leave it off unless you know why.

**Works well with:** `audio-analyser`, [LFO](./timing.md#lfo), [Muse EEG](#muse-eeg), [Trigger](./inputs.md#trigger), [Smooth](./math.md#smooth)

| Property | Value |
|----------|-------|
| **ID** | `neosensory-buzz` |
| **Icon** | `vibrate` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `bluetooth` |
| **Tags** | neosensory, buzz, haptic, vibration, wristband, bluetooth, ble, motor, sensory |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `motor1` | `number` | Motor 1 |
| `motor2` | `number` | Motor 2 |
| `motor3` | `number` | Motor 3 |
| `motor4` | `number` | Motor 4 |
| `motors` | `data` | Motors |
| `intensity` | `number` | Intensity |
| `pulse` | `trigger` | Pulse |
| `led` | `string` | LED (hex) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `connected` | `boolean` | Connected |
| `battery` | `number` | Battery |
| `button` | `trigger` | Button |
| `status` | `string` | Status |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `deviceId` | `ble-pair` | `""` |  | Device ID |
| `minIntensity` | `number` | `0.12` | 0 – 1, step 0.01 | Min Intensity |
| `maxIntensity` | `number` | `1` | 0 – 1, step 0.01 | Max Intensity |
| `closedLoop` | `toggle` | `false` |  | Closed-loop LRA |

---

## Thermal Printer

Print images, textures, or text to a Bluetooth thermal printer (cat printers, Phomemo, YHK, ORGBRO and ESC/POS), with a live dithered preview

### Info

Prints an image, a live texture (shader/webcam/render), or text to a Bluetooth thermal printer: cat printers (GB01, GT01, MX, YT), Phomemo M02/T02, YHK / WalkPrint, LuckPrinter rebrands (ORGBRO X3 Pods) and ESC/POS BLE-serial printers. The preview shows the exact 1-bit dithered output; trigger Print to send it.

**Tips:**
- Click "Pair device…" on this node to bind a printer, or use the "Add Bluetooth Device" panel to drop a pre-bound node.
- Wire a shader or webcam texture into Image to print live visuals; try the Atkinson dither for photos.
- The preview IS the print — what you see dithered is exactly what the printer lays down.
- The line under the title names the printer and how LATCH talks to it. If nothing prints, try another Printer; if it prints upside down, turn on Flip 180°; if the bottom breaks into noise, set Pace slower.
- Darkness sets the heat on cat printers, the density on ESC/POS, YHK and LuckPrinter ones; the MXW01 has no setting LATCH knows of.
- A printer paired before LATCH knew its service may need pairing again, so the browser lets LATCH use it.
- Print takes the picture there at the press. Pressed while the printer is connecting or busy, it prints next; pressed again before then, the latest press is the one it prints.

**Works well with:** [Webcam](./inputs.md#webcam), [Shader](./visual.md#shader), `text`, [Trigger](./inputs.md#trigger), [Image Loader](./visual.md#image-loader)

| Property | Value |
|----------|-------|
| **ID** | `thermal-printer` |
| **Icon** | `printer` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [outputs](./outputs.md) |
| **Requires** | `bluetooth` |
| **Tags** | printer, thermal, escpos, receipt, bluetooth, ble, phomemo, cat printer, yhk, gb01, orgbro, print, photo booth |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `image` | `texture` | Image |
| `text` | `string` | Text |
| `print` | `trigger` | Print |
| `feed` | `trigger` | Feed |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `connected` | `boolean` | Connected |
| `ready` | `boolean` | Ready |
| `printing` | `boolean` | Printing |
| `status` | `string` | Status |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `deviceId` | `ble-pair` | `""` |  | Device ID |
| `protocol` | `select` | `auto` | `auto`, `escpos`, `phomemo`, `cat`, `mxw`, `yhk`, `luck` | Printer: The language it speaks. Auto goes by its name and service: YHK… is YHK, GB01 and MX are cat printers, FF00 is Phomemo |
| `transport` | `select` | `auto` | `auto`, `cat`, `phomemo`, `fff0`, `x18f0`, `issc`, `nus`, `hm10` | Transport: The Bluetooth service it prints over. Auto takes the first it has |
| `flip` | `toggle` | `false` |  | Flip 180°: Turn the print over, if it comes out upside down |
| `darkness` | `slider` | `50` | 1 – 100, step 1 | Darkness: Print heat or density: darker is slower |
| `pace` | `select` | `28` | `12`, `18`, `28`, `44` | Pace: Time between chunks sent: if the bottom of a print breaks into noise, go slower |
| `width` | `select` | `384` | `384`, `576` | Width |
| `dither` | `select` | `floyd` | `floyd`, `atkinson`, `ordered`, `threshold` | Dither |
| `threshold` | `number` | `128` | 1 – 254, step 1 | Threshold |
| `fontSize` | `number` | `24` | 10 – 64, step 2 | Text Size |
| `feedLines` | `number` | `3` | 0 – 40, step 1 | Feed Lines |

---
<!-- END GENERATED NODES -->
