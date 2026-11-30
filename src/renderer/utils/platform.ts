/**
 * Platform Detection Utilities
 *
 * Detect whether the app is running in Electron or web browser.
 */

import type { Platform } from '@/services/connections/types'

/**
 * Check if running in Electron environment
 */
export function isElectron(): boolean {
  // Check for Electron-specific globals
  if (typeof window !== 'undefined') {
    // Check for electronAPI (preload script)
    if ('electronAPI' in window) {
      return true
    }

    // Check for process.versions.electron
    if (
      typeof process !== 'undefined' &&
      process.versions &&
      'electron' in process.versions
    ) {
      return true
    }

    // Check userAgent (less reliable but fallback)
    if (navigator.userAgent.toLowerCase().includes('electron')) {
      return true
    }
  }

  return false
}

/**
 * Check if running in web browser
 */
export function isWeb(): boolean {
  return !isElectron()
}

/**
 * Get the current platform
 */
export function getPlatform(): Platform {
  return isElectron() ? 'electron' : 'web'
}

/**
 * Check if a feature is available on the current platform
 */
export function isPlatformSupported(platforms: Platform[]): boolean {
  return platforms.includes(getPlatform())
}

/**
 * Platform-specific capabilities
 */
export interface PlatformCapabilities {
  /** UDP sockets available */
  udp: boolean
  /** Full filesystem access */
  filesystem: boolean
  /** Native serial ports (not Web Serial) */
  nativeSerial: boolean
  /** Native MIDI (not Web MIDI) */
  nativeMidi: boolean
  /** Art-Net / sACN support */
  dmx: boolean
  /** mDNS discovery */
  mdns: boolean
  /** CLASP router can run natively */
  nativeClaspRouter: boolean
  /** Web Serial API available */
  webSerial: boolean
  /** Web MIDI API available */
  webMidi: boolean
  /** Web Bluetooth API available */
  webBluetooth: boolean
  /** WebGPU available (presence of navigator.gpu; an adapter still needs a check) */
  webgpu: boolean
  /** Camera/microphone capture (getUserMedia) available */
  camera: boolean
  /** Phone/tablet motion and orientation events (not the desktop app, which has no sensors) */
  deviceMotion: boolean
  /** Screen/window capture (getDisplayMedia) */
  screenCapture: boolean
  /** Window Management API (which display an output window opens on) */
  windowManagement: boolean
  /** WebHID (Stream Deck and other HID devices) */
  webHid: boolean
  /** WebXR (VR/AR) */
  webXr: boolean
  /** File System Access API (open/save pickers, folders) */
  fileSystemAccess: boolean
  /** MediaRecorder (recording video/audio) */
  mediaRecorder: boolean
  /** Screen Wake Lock (keep the display on) */
  wakeLock: boolean
  /** Geolocation */
  geolocation: boolean
}

/**
 * Get capabilities for current platform
 */
export function getPlatformCapabilities(): PlatformCapabilities {
  const electron = isElectron()
  const nav = typeof navigator !== 'undefined' ? navigator : undefined
  const win = typeof window !== 'undefined' ? window : undefined

  return {
    // Electron-only capabilities
    udp: electron,
    filesystem: electron,
    nativeSerial: electron,
    nativeMidi: electron,
    dmx: electron,
    mdns: electron,
    nativeClaspRouter: electron,

    // Web APIs (check availability)
    webSerial: typeof navigator !== 'undefined' && 'serial' in navigator,
    webMidi: typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator,
    webBluetooth: typeof navigator !== 'undefined' && 'bluetooth' in navigator,
    webgpu: typeof navigator !== 'undefined' && 'gpu' in navigator,
    camera:
      typeof navigator !== 'undefined' &&
      !!navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function',

    // Browser features. In the desktop app each is true only where src/main grants it
    // (security.ts permission policy, deviceChooser.ts); otherwise it reports false.
    // Desktop browsers define the API but have no sensors: require a phone, tablet or touch device.
    deviceMotion:
      !electron && typeof DeviceMotionEvent !== 'undefined' && (isMobile() || (nav?.maxTouchPoints ?? 0) > 0),
    // Desktop: the screen chooser in src/main/deviceChooser.ts supplies the source.
    screenCapture: typeof nav?.mediaDevices?.getDisplayMedia === 'function',
    windowManagement: !!win && 'getScreenDetails' in win,
    webHid: !!nav && 'hid' in nav,
    // Electron doesn't implement WebXR.
    webXr: !electron && !!nav && 'xr' in nav,
    // Desktop: enabled with the Phase 4 file nodes (needs the `fileSystem` permission).
    // Desktop: granted for picked files by the main process's permission policy (4.3).
    fileSystemAccess: !!win && 'showOpenFilePicker' in win,
    mediaRecorder: typeof MediaRecorder !== 'undefined',
    // Desktop: wake lock has no Electron permission; keep-awake there uses the main process
    // (`electronAPI.power`, a display-sleep blocker).
    wakeLock: electron ? !!win?.electronAPI?.power : !!nav && 'wakeLock' in nav,
    // Desktop: needs a macOS usage string and, elsewhere, a Google API key Electron lacks.
    geolocation: !electron && !!nav && 'geolocation' in nav,
  }
}

/** User-agent string, or '' outside a browser. */
function userAgent(): string {
  return typeof navigator !== 'undefined' ? navigator.userAgent || '' : ''
}

/** iOS / iPadOS (incl. iPadOS reporting as desktop Safari with touch). */
export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = userAgent()
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1)
  )
}

export function isAndroid(): boolean {
  return /Android/i.test(userAgent())
}

/** A phone/tablet-class device (web only; Electron is treated as desktop). */
export function isMobile(): boolean {
  if (isElectron()) return false
  return isIOS() || isAndroid() || /Mobi/i.test(userAgent())
}

/** Capability tier used to pick a reduced experience and explain unavailable nodes. */
export type PlatformTier = 'electron' | 'ios-web' | 'android-web' | 'desktop-web'

export function getPlatformTier(): PlatformTier {
  if (isElectron()) return 'electron'
  if (isIOS()) return 'ios-web'
  if (isAndroid()) return 'android-web'
  return 'desktop-web'
}

/** Availability of a capability plus, when missing, why and what to do instead. */
export interface CapabilityStatus {
  available: boolean
  /** Human-readable reason it's unavailable (undefined when available). */
  reason?: string
  /** Suggested alternative (undefined when available). */
  suggestion?: string
}

const USE_BRIDGE = 'Use the desktop app or a CLASP Bridge.'
const USE_DESKTOP = 'Use the desktop app.'

const CAPABILITY_GAPS: Record<keyof PlatformCapabilities, { reason: string; suggestion: string }> = {
  webSerial: { reason: "Web Serial isn't available in this browser.", suggestion: USE_BRIDGE },
  webMidi: { reason: "Web MIDI isn't available in this browser.", suggestion: USE_BRIDGE },
  webBluetooth: { reason: "Web Bluetooth isn't available in this browser.", suggestion: USE_BRIDGE },
  webgpu: {
    reason: "WebGPU isn't available in this browser.",
    suggestion: 'Use a Chromium-based browser (Chrome/Edge) or the desktop app.',
  },
  camera: {
    reason: 'Camera/microphone access is unavailable.',
    suggestion: 'Grant permission, or use a supported browser over HTTPS.',
  },
  udp: { reason: 'UDP sockets require the desktop app.', suggestion: USE_BRIDGE },
  filesystem: { reason: 'Full filesystem access requires the desktop app.', suggestion: USE_DESKTOP },
  nativeSerial: { reason: 'Native serial requires the desktop app.', suggestion: USE_BRIDGE },
  nativeMidi: { reason: 'Native MIDI requires the desktop app.', suggestion: USE_BRIDGE },
  dmx: { reason: 'Art-Net / sACN (DMX) requires the desktop app.', suggestion: USE_BRIDGE },
  mdns: { reason: 'mDNS discovery requires the desktop app.', suggestion: USE_DESKTOP },
  nativeClaspRouter: { reason: 'The native CLASP router requires the desktop app.', suggestion: USE_DESKTOP },
  deviceMotion: { reason: 'Motion sensors are only on phones and tablets.', suggestion: 'Open LATCH in a phone browser.' },
  screenCapture: { reason: "Screen capture isn't available here.", suggestion: 'Use desktop Chrome, Edge, Firefox or Safari.' },
  windowManagement: {
    reason: "Choosing a display for an output window isn't supported here.",
    suggestion: 'Use Chrome or Edge, or move the window by hand.',
  },
  webHid: { reason: "WebHID isn't available in this browser.", suggestion: 'Use Chrome or Edge, or the desktop app.' },
  webXr: { reason: "WebXR isn't available here.", suggestion: 'Use a WebXR browser (Chrome on Android, Quest Browser).' },
  fileSystemAccess: {
    reason: "Opening and saving files directly isn't supported here.",
    suggestion: 'Files download instead; use Chrome or Edge to save in place.',
  },
  mediaRecorder: { reason: "Recording isn't supported in this browser.", suggestion: 'Use a current Chrome, Edge, Firefox or Safari.' },
  wakeLock: { reason: "Keeping the screen awake isn't supported here.", suggestion: 'Change the display sleep setting by hand.' },
  geolocation: { reason: "Location isn't available here.", suggestion: 'Use a browser and allow location access.' },
}

/**
 * Status of a single capability on the current platform — so a node can render a
 * clear "unavailable here, do X instead" state rather than failing silently.
 */
export function getCapabilityStatus(capability: keyof PlatformCapabilities): CapabilityStatus {
  if (getPlatformCapabilities()[capability]) return { available: true }
  const gap = CAPABILITY_GAPS[capability]
  return { available: false, reason: gap.reason, suggestion: gap.suggestion }
}

/**
 * An abstract hardware/runtime capability a node needs in order to function,
 * independent of HOW it's provided. Several of these are "dual": serial/midi/
 * bluetooth are satisfied by EITHER the native (Electron) path OR the Web API,
 * so a node can't gate on a single capability key without showing a false
 * "unavailable" badge on the platform where the other path works.
 */
export type NodeRequirement =
  | 'serial' | 'midi' | 'bluetooth' | 'webgpu' | 'camera'
  | 'deviceMotion' | 'screenCapture' | 'windowManagement' | 'webHid' | 'webXr'
  | 'fileSystemAccess' | 'mediaRecorder' | 'wakeLock' | 'geolocation'

/** Requirements that map one-to-one onto a capability key, with that key's explanation. */
const SINGLE_KEY_REQUIREMENTS = [
  'deviceMotion', 'screenCapture', 'windowManagement', 'webHid', 'webXr',
  'fileSystemAccess', 'mediaRecorder', 'wakeLock', 'geolocation',
] as const

/**
 * Each requirement is satisfied if ANY of its `satisfiedBy` capabilities is
 * present on the current platform; `reason`/`suggestion` explain the gap when
 * none are.
 */
const NODE_REQUIREMENTS: Record<
  NodeRequirement,
  { satisfiedBy: (keyof PlatformCapabilities)[]; reason: string; suggestion: string }
> = {
  serial: {
    satisfiedBy: ['nativeSerial', 'webSerial'],
    reason: 'Serial access needs the desktop app or a browser with Web Serial.',
    suggestion: USE_BRIDGE,
  },
  midi: {
    satisfiedBy: ['nativeMidi', 'webMidi'],
    reason: 'MIDI access needs the desktop app or a browser with Web MIDI.',
    suggestion: USE_BRIDGE,
  },
  bluetooth: {
    satisfiedBy: ['webBluetooth'],
    reason: "Web Bluetooth isn't available here.",
    suggestion: USE_BRIDGE,
  },
  webgpu: {
    satisfiedBy: ['webgpu'],
    reason: "WebGPU isn't available in this browser.",
    suggestion: 'Use a Chromium-based browser (Chrome/Edge) or the desktop app.',
  },
  camera: {
    satisfiedBy: ['camera'],
    reason: 'Camera/microphone access is unavailable.',
    suggestion: 'Grant permission, or use a supported browser over HTTPS.',
  },
  ...(Object.fromEntries(
    SINGLE_KEY_REQUIREMENTS.map((key) => [key, { satisfiedBy: [key], ...CAPABILITY_GAPS[key] }]),
  ) as Record<(typeof SINGLE_KEY_REQUIREMENTS)[number], { satisfiedBy: (keyof PlatformCapabilities)[]; reason: string; suggestion: string }>),
}

/** Every requirement a node may declare (custom nodes are validated against this). */
export const NODE_REQUIREMENT_IDS = Object.keys(NODE_REQUIREMENTS) as NodeRequirement[]

/**
 * Resolve a node's abstract requirement against the current platform, honoring
 * the native-or-web duality. Use this (not `getCapabilityStatus` on a single
 * key) to decide whether a node should render an "unavailable here" badge.
 */
export function resolveNodeRequirement(requirement: NodeRequirement): CapabilityStatus {
  const spec = NODE_REQUIREMENTS[requirement]
  const caps = getPlatformCapabilities()
  if (spec.satisfiedBy.some((cap) => caps[cap])) return { available: true }
  return { available: false, reason: spec.reason, suggestion: spec.suggestion }
}

/**
 * Whether the user has requested reduced motion at the OS level. Nodes and the
 * render loop can honor this to limit animation (accessibility + battery).
 */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * Clamp the device pixel ratio for renderer surfaces. Rendering at the full DPR
 * of a high-density display is expensive; capping trades a little sharpness for
 * a lot of GPU/battery headroom (use ~1.5 on phones, ~2 on desktop).
 */
export function clampDevicePixelRatio(max: number = 2): number {
  const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1
  return Math.min(dpr, max)
}

/**
 * Execute platform-specific code
 */
export function onPlatform<T>(options: {
  electron?: () => T
  web?: () => T
  default?: () => T
}): T | undefined {
  const platform = getPlatform()

  if (platform === 'electron' && options.electron) {
    return options.electron()
  }

  if (platform === 'web' && options.web) {
    return options.web()
  }

  if (options.default) {
    return options.default()
  }

  return undefined
}
