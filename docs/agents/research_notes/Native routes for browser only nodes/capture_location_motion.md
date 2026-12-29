# Native routes for the Screen Capture, Location and Device Motion nodes (Rust host, macOS first)

Research date: 2026-12-20. I made 16 search and fetch calls, so coverage is broad, not exhaustive. Anything not confirmed by a source fetched this session is in Inferences (marked "prior knowledge") or in Gaps. Dates on sources are noted where they matter. Many of the macOS permission sources are from 2024 (Sequoia 15.0/15.1).

## Screen capture: ScreenCaptureKit, WGC, portal + PipeWire, and the cross-platform crates

### Takeaway
All three desktop platforms can do this natively, each with a system picker: SCContentSharingPicker (macOS 14+), GraphicsCapturePicker (Windows), and the xdg-desktop-portal ScreenCast dialog (Linux Wayland, including Pi OS labwc through xdg-desktop-portal-wlr). That picker is in fact the closest native match to getDisplayMedia. On macOS, the maintained `screencapturekit` crate (doom-fish/screencapturekit-rs) already wraps the picker and zero-copy IOSurface/Metal, so it is the obvious pick. System audio works natively on macOS (SCStream audio, or Core Audio taps). Linux audio comes from PipeWire monitor sources, not from the portal itself.

### Cited Findings
**macOS: crates**
- The `screencapturekit` crate (repo doom-fish/screencapturekit-rs) has had releases from 0.4 up to 11.0. It offers zero-copy frame delivery through IOSurface and Metal, gets an IOSurface from the captured CVPixelBuffer, and newer versions ship Metal helpers including BGRA/YCbCr conversion shaders. It wraps the system content picker (macOS 14.0+, behind the `macos_14_0` feature, with async picker support behind `async`). Recording and HDR sit behind `macos_15_0`. 11.0 turns panics into `Result`s. Examples include `11_content_picker` and `16_full_metal_app`. — [docs.rs screencapturekit 8.0.1](https://docs.rs/crate/screencapturekit/8.0.1), [examples README 8.0.1](https://docs.rs/crate/screencapturekit/8.0.1/source/examples/README.md), [CHANGELOG 5.0.0](https://docs.rs/crate/screencapturekit/5.0.0/source/CHANGELOG.md), [docs.rs latest](https://docs.rs/screencapturekit)
- A separate `screen-capture-kit` crate (0.7.1) also exists. — [docs.rs screen-capture-kit stream.rs](https://docs.rs/crate/screen-capture-kit/0.7.1/source/src/stream.rs)

**macOS: permission and TCC**
- In the Sequoia 15.0 betas Apple cut the screen-recording re-confirmation prompt from weekly to monthly, and reboots no longer trigger it. — [9to5Mac, 2024-08-14](https://9to5mac.com/2024/08/14/macos-sequoia-screen-recording-prompt-monthly/), [TidBITS, 2024-08-19](https://tidbits.com/2024/08/19/apple-reduces-excessive-sequoia-permission-requests-shifts-to-monthly)
- 15.1 cut the popups further for apps the user uses regularly. — [MacRumors, 2024-10-07](https://macrumors.com/2024/10/07/apple-screen-recording-popup-update)
- The `com.apple.developer.persistent-content-capture` entitlement is described for VNC/remote-access apps. Developers suggested it as a way to avoid the prompt, but Apple has not said whether it applies to other apps, and it is a managed entitlement. — [TidBITS](https://tidbits.com/2024/08/19/apple-reduces-excessive-sequoia-permission-requests-shifts-to-monthly), [Apple Dev Forums 761641](https://developer.apple.com/forums/thread/761641), [Michael Tsai, 2024-08-08](https://mjtsai.com/blog/2024/08/08/sequoia-screen-recording-prompts-and-the-persistent-content-capture-entitlement/)
- On Sequoia, apps that capture without going through Apple's picker get an alert saying the app is "requesting to bypass the system private window picker". Apple's ScreenCaptureKit guidance names two consent paths: the Screen Recording permission and the picker. — [Apple Dev Forums 765103](https://developer.apple.com/forums/thread/765103), [addpipe blog on the System Private Window Picker](https://blog.addpipe.com/screen-sharing-got-smarter-and-more-private-on-macos-understanding-the-system-private-window-picker/), [Apple Dev Forums 760483](https://developer.apple.com/forums/thread/760483)
- One developer using the picker still reported weekly/monthly "can record your screen" notices on macOS 15, so it is not certain the picker suppresses every alert. — [Apple Dev Forums 777880](https://developer.apple.com/forums/thread/777880)
- macOS 26.1 (Tahoe): developers report plain Unix executables (not .app bundles) do not show up under "Screen & System Audio Recording" in System Settings. — [Apple Dev Forums 807898](https://developer.apple.com/forums/thread/807898), [807323](https://developer.apple.com/forums/thread/807323)

**macOS: system audio**
- `SCStreamConfiguration.capturesAudio` and `excludesCurrentProcessAudio` control system/app audio in the same SCStream. `captureMicrophone` and `microphoneCaptureDeviceID` arrived at WWDC 2024 (macOS 15). App and mic audio come as separate sample buffers with different formats. — [Apple SCStreamConfiguration](https://developer.apple.com/documentation/screencapturekit/scstreamconfiguration), [WWDC24 10088](https://developer.apple.com/videos/play/wwdc2024/10088/?time=578), [Apple Dev Forums 805892](https://developer.apple.com/forums/thread/805892)
- Core Audio taps (`AudioHardwareCreateProcessTap`, read through an aggregate device) capture system or per-process audio without screen capture. They need `NSAudioCaptureUsageDescription` in Info.plist. Without the key, TCC denies silently and you get all-zero buffers. There is no API to query the permission status. Sources disagree on whether this arrived in macOS 14.2 or 14.4. — [Apple AudioHardwareTap docs](https://developer.apple.com/documentation/coreaudio/audiohardwaretap), [insidegui/AudioCap](https://github.com/insidegui/AudioCap), [DEV "2000 buffers of nothing"](https://dev.to/nickdelv/2000-buffers-of-nothing-3i8), [Apple Dev Forums 825780](https://developer.apple.com/forums/thread/825780)

**Windows**
- `windows-capture` (2.0.0) is a Rust/Python library on Windows.Graphics.Capture. It exposes `GraphicsCapturePicker::pick_item()`, which opens the system picker. — [docs.rs windows-capture 2.0.0](https://docs.rs/crate/windows-capture/2.0.0), [lib.rs source](https://docs.rs/windows-capture/2.0.0/src/windows_capture/lib.rs.html)
- The `wgc` crate is an ergonomic WGC wrapper with `new_item_with_picker(owner_hwnd)`, which shows the built-in picker UI. — [docs.rs wgc picker.rs](https://docs.rs/crate/wgc/latest/source/src/utils/picker.rs)

**Linux / Wayland / Raspberry Pi**
- `ashpd` (latest 0.13.10) wraps the ScreenCast portal: `SelectSources` takes `persist_mode` (none, transient, persistent) and `restore_token`, and the `Streams` response returns a new restore token. The repo has a PipeWire example `examples/screen_cast_pw.rs`. — [ashpd screencast.rs (latest)](https://docs.rs/crate/ashpd/latest/source/src/desktop/screencast.rs), [ashpd mod.rs PersistMode](https://docs.rs/crate/ashpd/latest/source/src/desktop/mod.rs)
- Restore tokens are single-use: the portal returns a fresh one each time. Persistence came with ScreenCast interface version 4. — [xdg-desktop-portal design commit](https://invent.kde.org/neon/backports-focal/xdg-desktop-portal/commit/ab515cda45bc90d5ef80541ce10ca17bd299f1b3), [WebKit bug 240207](https://bugs.webkit.org/show_bug.cgi?id=240207)
- libwebrtc (Chrome's getDisplayMedia on Linux) uses this same portal path. — [webrtc screencast_portal.h](https://webrtc.googlesource.com/src/+/main/modules/desktop_capture/linux/wayland/screencast_portal.h)
- Raspberry Pi OS runs Wayland on labwc by default on all models, and Wayfire is no longer supported. — [Raspberry Pi news: a new release of Raspberry Pi OS](https://raspberrypi.com/news/a-new-release-of-raspberry-pi-os)
- xdg-desktop-portal-wlr is the screencast/screenshot portal backend for wlroots compositors (labwc is one). It needs PipeWire running, and the portal can fail when `XDG_CURRENT_DESKTOP` is not set. — [xdpw FAQ](https://github.com/emersion/xdg-desktop-portal-wlr/wiki/FAQ), [xdpw screencast compatibility](https://www.github.com/emersion/xdg-desktop-portal-wlr/wiki/Screencast-Compatibility), [Arch BBS 281800](https://bbs.archlinux.org/viewtopic.php?id=281800), [Gentoo wiki labwc](https://wiki.gentoo.org/wiki/Labwc)

**Cross-platform crates**
- `xcap` (0.9.x) covers screenshots on X11, Wayland, macOS and Windows. Recording is still marked work in progress, Wayland has limitations, and it needs PipeWire dev headers on Linux. — [xcap 0.9.8 README](https://docs.rs/crate/xcap/0.9.8/source/README.md)
- `scap` (0.0.8, helmerapp) uses ScreenCaptureKit, WGC and PipeWire. A 2026 blog post calls it unmaintained and reports PipeWire 0.8 build breakage. Forks exist (e.g. Latias94/scap for Open GPUI). — [scap README](https://docs.rs/crate/scap/0.0.8/source/README.md), [DEV: pinray post](https://dev.to/agasta/i-needed-cross-platform-screen-capture-in-rust-so-i-built-pinray-4gi), [Latias94/scap](https://github.com/Latias94/scap)
- `pinray` (2026, new) uses portal + PipeWire on Wayland and XGetImage on X11. — [DEV: pinray](https://dev.to/agasta/i-needed-cross-platform-screen-capture-in-rust-so-i-built-pinray-4gi), [pinray-platform-linux portal.rs](https://docs.rs/crate/pinray-platform-linux/0.1.0/source/src/portal.rs)

### Inferences
- **Recommended stack:** use per-platform backends behind one LATCH trait, not a single cross-platform crate. macOS: `screencapturekit` with the picker. Windows: `windows-capture` or `wgc`. Linux: `ashpd` + `pipewire` (pipewire-rs). scap is effectively abandoned, and xcap is screenshot-first.
- **macOS UX:** the picker should be the default, since it is the getDisplayMedia analogue. Prior knowledge, not verified this session: the bundle needs `NSScreenCaptureUsageDescription` only for the non-picker path, and a picker-granted filter is good only for that session.
- **macOS packaging:** ship the host as a signed .app bundle, not a bare binary. The 26.1 reports show bare executables do not appear in the Screen Recording list, and TCC keys grants to bundle id and code signature.
- **Zero-copy into wgpu (prior knowledge):** wrap the IOSurface as an MTLTexture via `newTextureWithDescriptor:iosurface:plane:` (objc2-metal), then import it with wgpu's Metal HAL (`create_texture_from_hal`). Frames are usually NV12/420v unless the stream asks for BGRA, so request BGRA (`kCVPixelFormatType_32BGRA`) to avoid a YUV shader.
- **Windows zero-copy (prior knowledge):** WGC hands out D3D11 textures. wgpu on DX12 needs a shared-handle hop, or a CPU copy, which is simpler.
- **Linux zero-copy (prior knowledge):** PipeWire can negotiate DMA-BUF. Importing it into wgpu Vulkan needs external-memory extensions through the HAL. A mmap'd CPU copy is the safe first version, especially on a Pi.
- **X11 fallback:** the portal often works on X11 sessions too, with an X11 backend. Otherwise use XGetImage or XShm via x11rb (pinray's approach).
- **System audio on Windows (prior knowledge, not sourced this session):** WASAPI loopback (`AUDCLNT_STREAMFLAGS_LOOPBACK`, or process loopback on Win10 2004+), reachable via the `windows` crate or cpal. No permission prompt.
- **System audio on Linux:** capture a PipeWire or PulseAudio sink monitor. The ScreenCast portal itself carries no audio.

### Gaps
- No Apple primary doc found confirming whether SCContentSharingPicker sessions are exempt from the monthly re-prompt on macOS 15/26. Test on hardware.
- No status found for `objc2-screen-capture-kit` (whether objc2 generates ScreenCaptureKit bindings, and since which version). Check crates.io.
- No results for crabgrab, so its maintenance status is unknown.
- Not confirmed whether Raspberry Pi OS installs xdg-desktop-portal-wlr by default under labwc, or how labwc's portal picker behaves (xdpw uses a chooser command such as slurp or wofi, not a built-in dialog). In kiosk mode a picker may not be wanted at all. A persistent restore token, or a wlr-screencopy direct path, are the options to verify.
- Windows: not verified whether `windows-capture` exposes the border/cursor toggles (`IsBorderRequired`, Win11) or a D3D11-to-wgpu path.

## Geolocation: CoreLocation, Windows.Devices.Geolocation, GeoClue2, gpsd, IP fallback

### Takeaway
Location works natively everywhere, but macOS needs a real signed .app bundle with a usage string (bare CLI binaries are unreliable). Windows unpackaged apps share one global "Let desktop apps access your location" toggle. Linux GeoClue lost Mozilla Location Service in June 2024 and now commonly uses BeaconDB, with coarse accuracy and capacity concerns. A Pi with a GPS module should go to gpsd directly.

### Cited Findings
- Developers report that embedding an Info.plist in a bare binary (`-sectcreate __TEXT __info_plist`) is unreliable for TCC/CoreLocation. One Ventura report says CoreLocation worked in a GUI app but not in a CLI tool even with the embedded plist. — [n8henrie/test-location summary](https://awesome.ecosyste.ms/projects/github.com%2Fn8henrie%2Ftest-location), [steipete 2025 guide to embedded Info.plist](https://steipete.me/posts/2025/applescript-cli-macos-complete-guide), [Apple Dev Forums 675773 (Bluetooth CLI)](https://developer.apple.com/forums/thread/675773)
- For CLI tools, locationd derives a bundle id from the binary's path (macOS 10.15-era report). — [Apple Dev Forums 124189](https://developer.apple.com/forums/thread/124189)
- A signed LaunchAgent's CLLocationManager can get stuck at `notDetermined` on macOS 14. — [Apple Dev Forums 840513](https://developer.apple.com/forums/thread/840513)
- `corelocationcli` is an open-source reference CLI. — [fulldecent/corelocationcli](https://www.GitHub.com/fulldecent/corelocationcli)
- Windows `Geolocator.RequestAccessAsync` must be called from the UI thread while the app is in the foreground. The user is prompted once per app. Denials should deep-link to `ms-settings:privacy-location`, and status changes come through `StatusChanged`. These docs target UWP/packaged apps. — [Microsoft Learn: RequestAccessAsync](https://learn.microsoft.com/en-us/uwp/api/windows.devices.geolocation.geolocator.requestaccessasync), [Geolocator class](https://learn.microsoft.com/en-us/uwp/api/Windows.Devices.Geolocation.Geolocator)
- Unpackaged desktop apps have no per-app location permission. They share one global "Let desktop apps access your location" toggle (Settings > Privacy & security > Location). Since 24H2, Wi-Fi BSSID scanning counts as location. — [Citrix KB on 24H2](https://docs.citrix.com/en-us/device-trust/25-7/kb/properties/location_and_network_improvements_in_windows11_24h2/), [Barco KB](https://www.barco.com/en/support/knowledge-base/can-i-use-app-id-to-manage-location-services-for-the-clickshare-app-on-windows-11-24h2-or-later), [Microsoft Learn Wi-Fi access location changes](https://learn.microsoft.com/en-us/windows/win32/nativewifi/wi-fi-access-location-changes), [Microsoft "Windows desktop apps and privacy"](https://support.microsoft.com/topic/8b3b13bc-d8ff-5460-8423-7d5d5c1f6665)
- Mozilla announced the MLS retirement in March 2024 and shut it down on 12 June 2024. GeoClue queries then failed with "Not Found". — [Mozilla Discourse](https://discourse.mozilla.org/t/retiring-the-mozilla-location-service/128693), [Red Hat bug 2284621](https://bugzilla.redhat.com/show_bug.cgi?id=2284621), [Wikipedia MLS](https://en.wikipedia.org/wiki/Mozilla_Location_Service)
- BeaconDB is an Ichnaea-compatible (MLS-protocol) replacement with public-domain, obfuscated dumps. NixOS made it the default, Arch and Alpine have MRs, and a fix was upstreamed to GeoClue (via Fedora). — [beacondb GitHub](https://github.com/beacondb/beacondb), [codeberg beacondb](https://codeberg.org/sim6/beacondb), [Arch MR](https://gitlab.archlinux.org/archlinux/packaging/packages/geoclue/-/merge_requests/1), [Alpine MR](https://gitlab.alpinelinux.org/alpine/aports/-/merge_requests/76764)
- The BeaconDB admin has said their infrastructure can't handle GeoClue-scale demand. — [ichnaea issue 2065](https://github.com/mozilla/ichnaea/issues/2065) (as summarized in search, not fetched)
- After the MLS shutdown, GeoClue accuracy reportedly dropped to about 25 km for many users. A 2026 project broadcasts GPS as NMEA on the LAN for GeoClue to consume. — [Hackaday, 2026-05-08](https://hackaday.com/2026/05/08/broadcasting-gps-on-the-local-network-to-help-geoclue-find-you/)

### Inferences
- **macOS (prior knowledge, sound but not re-fetched):**
  - Use `objc2-core-location` (CLLocationManager + a delegate built with `define_class!`).
  - Put `NSLocationUsageDescription` (macOS) and `NSLocationWhenInUseUsageDescription` in the app's Info.plist and call `requestWhenInUseAuthorization` (macOS 10.15+).
  - Sandboxed apps need `com.apple.security.personal-information.location`, and hardened-runtime apps need the matching entitlement.
  - The run loop must be running for delegate callbacks.
  - Mac accuracy comes from Wi-Fi positioning: tens of metres, no altitude or heading in practice, speed and course usually -1. So `altitude`/`heading`/`speed` should come out as null, as browsers do.
  - Plan on dev builds running from a bundled .app (e.g. cargo-bundle), not `cargo run`.
- **Windows:** use `windows` crate `Windows::Devices::Geolocation::Geolocator` (`GetGeopositionAsync`, `PositionChanged` for watchPosition). Treat access as the global toggle. An MSIX package identity would give per-app consent, which is worth considering if LATCH ships MSIX.
- **Linux:** talk to GeoClue2 over D-Bus with `zbus` (`org.freedesktop.GeoClue2.Manager.GetClient`, then set DesktopId and RequestedAccuracyLevel, then the `LocationUpdated` signal), or use the Location portal via `ashpd` for Flatpak. Quality depends on the distro's Wi-Fi backend.
- **Pi with GPS:** connect to gpsd on TCP 2947 and read its JSON stream (crates such as `gpsd_proto`). That gives true altitude, speed and track. Or parse NMEA from serial directly.
- **IP fallback** (e.g. ip-api, ipinfo): city-level only, and it sends the user's IP to a third party. Make it opt-in and off by default, and label it coarse.

### Gaps
- GeoClue's NEWS page (freedesktop GitLab) was behind Anubis bot protection, so I could not confirm which GeoClue release switched the default to BeaconDB, or whether the default is now empty or unset.
- No Microsoft primary doc found on Geolocator behaviour for unpackaged Win32 (whether RequestAccessAsync prompts or just reflects the global toggle).
- macOS 15/26 behaviour for an unsigned dev bundle's location prompt was not verified.

## Device motion: Apple Silicon IMU, Windows/Linux sensors, Pi IMUs, phone relay

### Takeaway
This is the only node where "native" is partly impossible. Most desktops have no motion sensor, so there is nothing to read, and Apple's only route is an undocumented HID device that needs root. The robust native designs are a 2-in-1 sensor API (Windows Sensors, Linux IIO), an I2C IMU on a Pi, and a phone relay. The relay is a phone web page sending DeviceMotion over WebSocket/CLASP, which needs HTTPS plus a tap-to-grant on iOS.

### Cited Findings
- Apple Silicon MacBooks (M2 and later, per the macimu README) expose an IMU under `AppleSPUHIDDevice` in IOKit, on vendor usage page 0xFF00 (usage 3 is the accelerometer, usage 9 the gyroscope), believed to be a Bosch BMI286. Reports are 22 bytes, with x/y/z as little-endian int32 at offsets 6/10/14 divided by 65536 (g or deg/s). The native rate is about 800 Hz. It is read with `IOHIDDeviceCreate` plus an input-report callback, and needs sudo ("not strictly necessary on all configurations"). Known incompatible: Intel Macs, the M1 MacBook Pro 2020, and the Mac Studio M4 Max. Tested only on an M3 Pro with macOS 15.6.1. The author calls it experimental and warns it may break with future macOS updates. MIT licensed. — [olvvier/apple-silicon-accelerometer (macimu)](https://github.com/olvvier/apple-silicon-accelerometer), [PyPI macimu](https://pypi.org/project/macimu/)
- A Go port with a `sensord` daemon exists (taigrr/apple-silicon-accelerometer), as does MacSense (JorenSix). The topic was covered widely in early 2026. — [taigrr mirror](https://gh.r-mj.com/taigrr/apple-silicon-accelerometer), [JorenSix/MacSense](https://github.com/JorenSix/MacSense), [QbitAI 2026-02](https://www.qbitai.com/2026/02/381802.html)
- Linux iio-sensor-proxy offers D-Bus `net.hadess.SensorProxy`: `HasAccelerometer`, `ClaimAccelerometer`/`ReleaseAccelerometer`, and an `AccelerometerOrientation` string (normal, left-up and so on), corrected by udev `ACCEL_MOUNT_MATRIX`. Only GeoClue may use the Compass interface. Development has moved to freedesktop GitLab. — [Librem 5 docs](https://developer.puri.sm/Librem5/Development_Environment/Boards/HowTo/Inertial_Module.html), [iio-sensor-proxy README fork](https://github.com/janbrummer/iio-sensor-proxy), [maemo-leste fork](https://github.com/maemo-leste-upstream-forks/iio-sensor-proxy), [hadess releases](https://github.com/hadess/iio-sensor-proxy/releases), [Phosh DBusSensorProxy](https://world.pages.gitlab.gnome.org/Phosh/phosh/iface.DBusSensorProxy.html)
- `DeviceMotionEvent.requestPermission()` (iOS 13+) is secure-context only (HTTPS, file or loopback) and must be called from a user gesture. Bouncing through a Worker postMessage breaks the gesture. A denied user reportedly can't be re-prompted without clearing site settings. Cross-origin iframes don't get events (an iOS 26 report). — [MDN requestPermission](https://developer.mozilla.org/en-US/docs/Web/API/DeviceMotionEvent/requestPermission_static), [WebKit bug 203287](https://bugs.webkit.org/show_bug.cgi?id=203287), [WebKit 269706](https://bugs.webkit.org/show_bug.cgi?id=269706), [WebKit 301294](https://bugs.webkit.org/show_bug.cgi?id=301294), [Apple Discussions 255598032](https://discussions.apple.com/thread/255598032)
- Chromium also shipped a DeviceOrientation permission-request API, and caniuse lists Edge 152+ supporting `requestPermission`. — [blink-dev Intent to Ship](https://groups.google.com/a/chromium.org/d/msgid/blink-dev/df21cbad-a913-4d3b-8eca-f60ec051cfb1n%40chromium.org), [caniuse](https://caniuse.com/mdn-api_devicemotionevent_requestpermission_static)

### Inferences
- **Mac IMU in Rust:**
  - Possible via `objc2-io-kit` or `io-kit-sys` plus IOHIDManager matching usage page 0xFF00, usages 3/9.
  - Root makes it unusable as a default for a GUI app. A privileged helper (SMAppService daemon) would be the only clean path, which is heavy and fragile on an undocumented interface.
  - Treat it as an opt-in "experimental" source. Map gyro deg/s straight to `rotationRate`. Derive alpha/beta/gamma with a Mahony/Madgwick filter (crates `ahrs`). Separating gravity from acceleration also needs the filter.
- **Intel Sudden Motion Sensor (prior knowledge):** SMCMotionSensor/AppleSMC, only on pre-2016 HDD-era MacBooks. Low value, legacy.
- **Windows (prior knowledge, no source fetched this session):** `windows` crate `Windows::Devices::Sensors::{Accelerometer, Gyrometer, Inclinometer, OrientationSensor}`, with `GetDefault()` returning null when the hardware is absent. These are only present on 2-in-1s and tablets, and no permission prompt is expected.
- **Linux:** iio-sensor-proxy gives only a coarse orientation string (no raw vectors or gyro, per the cited interface). For raw data, read `/sys/bus/iio/devices/iio:deviceN/in_accel_*_raw` and `*_scale` (or the `industrial-io` crate), which needs read access via udev rules.
- **Pi (prior knowledge):** `rppal` I2C or `linux-embedded-hal` plus driver crates (`mpu6050`, `bno055`, `lsm6dsox` and others; check names and maintenance on crates.io). BNO055 does on-chip fusion, giving Euler/quaternion and linear acceleration plus gravity vectors, which map well to the full DeviceMotion + DeviceOrientation shape. Needs I2C enabled and the user in the `i2c` group, not root.
- **Phone relay (most universal):**
  - The LATCH host serves a page, or uses the relay at relay.clasp.to. The phone page listens to `devicemotion`/`deviceorientation` and publishes to CLASP.
  - iOS needs HTTPS. A LAN IP with a self-signed cert triggers warnings, so a public HTTPS relay (or a tunnel) is the practical route.
  - Expect a "Tap to enable motion" button. Throttle to about 60 Hz.

### Gaps
- Not verified whether the AppleSPU IMU is readable without root on macOS 26, or on M4/M5 MacBook Air.
- Not verified that iio-sensor-proxy has gained gyro or raw-accel D-Bus properties in recent releases.
- Rust IMU driver crate names and maintenance status were not checked on crates.io this session.

## Anything genuinely impossible natively, and why

### Takeaway
None of the three nodes is impossible natively. Screen capture and location are fully achievable on all targets. Device motion cannot work on hardware without a sensor (desktops, Mac minis, Studios, most Windows laptops, Pis with no IMU), and on Macs it only works through an undocumented, root-only path.

### Cited Findings
- The Mac IMU is undocumented, needs root, and is absent on Intel, M1 MacBook Pro and Mac Studio. — [olvvier/apple-silicon-accelerometer](https://github.com/olvvier/apple-silicon-accelerometer)
- No user-facing setting permanently grants Screen Recording on Sequoia: periodic re-confirmation is by design. — [MacRumors 2024-08-15](https://www.macrumors.com/2024/08/15/macos-sequoia-screen-recording-app-permissions/)
- Wayland deliberately blocks direct screen reading: an app must go through the portal with user approval. — [DEV: pinray](https://dev.to/agasta/i-needed-cross-platform-screen-capture-in-rust-so-i-built-pinray-4gi), [scrannotate](https://docs.rs/crate/scrannotate/0.2.0)

### Inferences
- **Impossible, or not worth doing:**
  - A silent, permanent screen-capture grant on macOS for a non-VNC app (the entitlement is undocumented for this use).
  - Precise location on Linux or Mac without Wi-Fi or GPS hardware (fallbacks are coarse).
  - Device motion on sensorless hardware. The phone relay is the fallback, which makes the node "native host + any phone".
- **iOS phone relay:** HTTPS and a user gesture are hard requirements. Plain-HTTP LAN serving to iPhones will not work.
- The earlier "browser-only" label is wrong for all three nodes.
