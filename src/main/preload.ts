import { contextBridge, ipcRenderer } from 'electron'

/**
 * The renderer's entire view of the main process. Runs in a sandboxed preload
 * (Electron 45: no Buffer/timers/url shims), so it only touches `electron` +
 * `process.platform`. Keep it minimal — no generic channel access.
 */

type FileFilter = { name: string; extensions: string[] }

export interface DeviceChooserDevice {
  id: string
  name: string
  detail?: string
  /** Screen capture: a small PNG data URL of the screen or window. */
  thumbnail?: string
}

export type DeviceChooserUpdate =
  | { requestId: number; kind: 'bluetooth' | 'serial' | 'hid' | 'screen'; devices: DeviceChooserDevice[]; closed?: undefined }
  | { requestId: number; kind: 'bluetooth' | 'serial' | 'hid' | 'screen'; closed: true; devices?: undefined }

type FileChange = { eventType: string; packageName: string; filename: string }
/** Desktop updates (src/main/updates.ts; kept in step by hand: the preload can't import main code). */
type UpdateState = { current: string; latest: string | null; ready: boolean }
// Kiosk mode (main: kiosk.ts) and remembered devices (devices.ts).
export interface KioskSettings { flowId: string | null; flowName: string; displayId: number | null; startAtLaunch: boolean; openAtLogin: boolean; native: boolean }
export interface KioskState {
  active: boolean
  flow: string | null
  native: boolean
  gaveUp: string | null
  restarts: number
  settings: KioskSettings
  displays: { id: number; label: string; primary: boolean; width: number; height: number }[]
  canOpenAtLogin: boolean
  canPlayNatively: boolean
}
/** Play natively (main: player.ts). */
export interface PlayRequest { flowId: string; name: string; flow: string; connections: string; kokoro?: boolean }
export interface PlayerState {
  available: boolean
  flowId: string | null
  fps: number | null
  errors: Record<string, string>
  failed: string | null
}
/** Syphon and Spout (main: share.ts). */
export interface SharePicture { width: number; height: number; pixels: Uint8Array }
export interface ShareAnswer { error?: string; sources?: string[]; looking?: boolean; here?: boolean; picture?: SharePicture }
/** Export App (main: exportApp.ts): how its window shows, and what came of it. */
export type AppWindow = 'window' | 'fullscreen' | 'kiosk'
export interface AppExport { path?: string; cancelled?: boolean; error?: string }
export interface RememberedDevice { type: 'serial' | 'hid'; vendorId: number; productId: number; serialNumber?: string; name: string }

contextBridge.exposeInMainWorld('electronAPI', {
  // Platform info
  isElectron: true,
  platform: process.platform,
  getVersion: () => ipcRenderer.invoke('app:getVersion'),
  getPlatform: () => ipcRenderer.invoke('app:getPlatform'),

  // File dialogs
  openFile: (options?: { filters?: FileFilter[] }) => ipcRenderer.invoke('dialog:openFile', options),
  saveFile: (options?: { filters?: FileFilter[] }) => ipcRenderer.invoke('dialog:saveFile', options),
  openDirectory: () => ipcRenderer.invoke('dialog:openDirectory'),

  // Window controls
  minimize: () => ipcRenderer.invoke('window:minimize'),
  maximize: () => ipcRenderer.invoke('window:maximize'),
  close: () => ipcRenderer.invoke('window:close'),
  isMaximized: () => ipcRenderer.invoke('window:isMaximized'),

  // Shell (http/https only, enforced in main)
  openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),

  // A connection's secrets, encrypted with the system's key before they're saved (main: secrets.ts)
  secrets: {
    seal: (texts: string[]): Promise<(string | null)[]> => ipcRenderer.invoke('secrets:seal', texts),
    open: (sealed: string[]): Promise<(string | null)[]> => ipcRenderer.invoke('secrets:open', sealed),
  },

  // Custom Nodes API
  customNodes: {
    getPath: () => ipcRenderer.invoke('customNodes:getPath'),
    openFolder: () => ipcRenderer.invoke('customNodes:openFolder'),
    scanDirectory: () => ipcRenderer.invoke('customNodes:scanDirectory'),
    readDefinition: (packageName: string) => ipcRenderer.invoke('customNodes:readDefinition', packageName),
    readExecutor: (packageName: string) => ipcRenderer.invoke('customNodes:readExecutor', packageName),
    watchDirectory: () => ipcRenderer.invoke('customNodes:watchDirectory'),
    stopWatching: () => ipcRenderer.invoke('customNodes:stopWatching'),
    onFileChange: (callback: (data: FileChange) => void) => {
      const subscription = (_event: Electron.IpcRendererEvent, data: FileChange) => callback(data)
      ipcRenderer.on('customNodes:fileChanged', subscription)
      return () => {
        ipcRenderer.removeListener('customNodes:fileChanged', subscription)
      }
    },
  },

  // Assets API (confined to <userData>/assets in main)
  assets: {
    getBasePath: () => ipcRenderer.invoke('assets:getBasePath'),
    saveFile: (data: Uint8Array, filename: string) => ipcRenderer.invoke('assets:saveFile', data, filename),
    readFile: (filename: string) => ipcRenderer.invoke('assets:readFile', filename),
    deleteFile: (filename: string) => ipcRenderer.invoke('assets:deleteFile', filename),
    listFiles: () => ipcRenderer.invoke('assets:listFiles'),
  },

  // Web Bluetooth / Web Serial / WebHID / screen-capture chooser (see src/main/deviceChooser.ts)
  deviceChooser: {
    onUpdate: (callback: (update: DeviceChooserUpdate) => void) => {
      const subscription = (_event: Electron.IpcRendererEvent, update: DeviceChooserUpdate) => callback(update)
      ipcRenderer.on('deviceChooser:update', subscription)
      return () => {
        ipcRenderer.removeListener('deviceChooser:update', subscription)
      }
    },
    respond: (requestId: number, deviceId: string | null) =>
      ipcRenderer.invoke('deviceChooser:respond', requestId, deviceId),
  },

  // Keep the display awake: on/off only, released by the main process if this page goes away.
  power: {
    keepAwake: (on: boolean) => ipcRenderer.invoke('power:keepAwake', on === true),
  },

  // Desktop updates: the state, and the notice's button (install on macOS, else the release page)
  updates: {
    get: () => ipcRenderer.invoke('updates:get'),
    install: () => ipcRenderer.invoke('updates:install'),
    onChange: (callback: (state: UpdateState) => void) => {
      const subscription = (_: Electron.IpcRendererEvent, state: UpdateState) => callback(state)
      ipcRenderer.on('updates:changed', subscription)
      return () => ipcRenderer.removeListener('updates:changed', subscription)
    },
  },

  // Kiosk mode: read it, change its settings, start it; the page's beat and its problems.
  kiosk: {
    get: () => ipcRenderer.invoke('kiosk:get'),
    setSettings: (patch: Partial<KioskSettings>) => ipcRenderer.invoke('kiosk:setSettings', patch),
    start: (flowId?: string) => ipcRenderer.invoke('kiosk:start', typeof flowId === 'string' ? flowId : null),
    alive: () => ipcRenderer.invoke('kiosk:alive'),
    show: (request: PlayRequest) => ipcRenderer.invoke('kiosk:show', request),
    problem: (message: string) => ipcRenderer.invoke('kiosk:problem', String(message)),
    onChange: (callback: (state: KioskState) => void) => {
      const subscription = (_: Electron.IpcRendererEvent, state: KioskState) => callback(state)
      ipcRenderer.on('kiosk:changed', subscription)
      return () => ipcRenderer.removeListener('kiosk:changed', subscription)
    },
  },

  // Play natively: a flow in `latch`, its own program and window.
  player: {
    get: () => ipcRenderer.invoke('player:get'),
    play: (request: PlayRequest) => ipcRenderer.invoke('player:play', request),
    stop: () => ipcRenderer.invoke('player:stop'),
    forget: (flowId: string) => ipcRenderer.invoke('player:forget', flowId),
    exportApp: (request: PlayRequest, window: AppWindow) => ipcRenderer.invoke('player:export', request, window),
    onChange: (callback: (state: PlayerState) => void) => {
      const subscription = (_: Electron.IpcRendererEvent, state: PlayerState) => callback(state)
      ipcRenderer.on('player:changed', subscription)
      return () => ipcRenderer.removeListener('player:changed', subscription)
    },
  },

  // Pictures shared with other apps, by node: Syphon on a Mac, Spout on Windows.
  share: {
    list: () => ipcRenderer.invoke('share:list'),
    send: (node: string, name: string, flip: boolean, picture: SharePicture | null) => ipcRenderer.invoke('share:send', node, name, flip, picture),
    receive: (node: string, source: string, flip: boolean) => ipcRenderer.invoke('share:receive', node, source, flip),
    drop: (node: string) => ipcRenderer.invoke('share:drop', node),
  },

  // Devices remembered from the chooser, for kiosk mode: list and forget.
  devices: {
    list: () => ipcRenderer.invoke('devices:list'),
    forget: (index: number) => ipcRenderer.invoke('devices:forget', Number(index)),
  },
})

// Type definitions for renderer
declare global {
  interface Window {
    electronAPI?: {
      isElectron: boolean
      platform: NodeJS.Platform
      getVersion: () => Promise<string>
      getPlatform: () => Promise<NodeJS.Platform>
      openFile: (options?: { filters?: FileFilter[] }) => Promise<Electron.OpenDialogReturnValue>
      saveFile: (options?: { filters?: FileFilter[] }) => Promise<Electron.SaveDialogReturnValue>
      openDirectory: () => Promise<Electron.OpenDialogReturnValue>
      minimize: () => Promise<void>
      maximize: () => Promise<void>
      close: () => Promise<void>
      isMaximized: () => Promise<boolean>
      openExternal: (url: string) => Promise<void>
      customNodes: {
        getPath: () => Promise<string>
        /** Resolves to what went wrong, or ''. */
        openFolder: () => Promise<string>
        scanDirectory: () => Promise<{ success: boolean; packages: string[]; error?: string }>
        readDefinition: (packageName: string) => Promise<{ success: boolean; definition?: unknown; error?: string }>
        readExecutor: (packageName: string) => Promise<{ success: boolean; code?: string; wasm?: Uint8Array; error?: string }>
        watchDirectory: () => Promise<{ success: boolean; error?: string }>
        stopWatching: () => Promise<{ success: boolean }>
        onFileChange: (callback: (data: FileChange) => void) => () => void
      }
      assets: {
        getBasePath: () => Promise<string>
        saveFile: (data: Uint8Array, filename: string) => Promise<{ success: boolean; path?: string; error?: string }>
        readFile: (filename: string) => Promise<{ success: boolean; data?: Uint8Array; error?: string }>
        deleteFile: (filename: string) => Promise<{ success: boolean; error?: string }>
        listFiles: () => Promise<{ success: boolean; files?: string[]; error?: string }>
      }
      deviceChooser: {
        onUpdate: (callback: (update: DeviceChooserUpdate) => void) => () => void
        respond: (requestId: number, deviceId: string | null) => Promise<boolean>
      }
      power?: {
        keepAwake: (on: boolean) => Promise<boolean>
      }
      updates?: {
        get: () => Promise<UpdateState>
        install: () => Promise<boolean>
        onChange: (callback: (state: UpdateState) => void) => () => void
      }
      kiosk?: {
        get: () => Promise<KioskState>
        setSettings: (patch: Partial<KioskSettings>) => Promise<KioskState>
        start: (flowId?: string) => Promise<KioskState>
        alive: () => Promise<void>
        show: (request: PlayRequest) => Promise<void>
        problem: (message: string) => Promise<void>
        onChange: (callback: (state: KioskState) => void) => () => void
      }
      player?: {
        get: () => Promise<PlayerState>
        play: (request: PlayRequest) => Promise<PlayerState>
        stop: () => Promise<PlayerState>
        /** What a deleted flow kept when it was played natively goes too. */
        forget: (flowId: string) => Promise<void>
        exportApp: (request: PlayRequest, window: AppWindow) => Promise<AppExport>
        onChange: (callback: (state: PlayerState) => void) => () => void
      }
      share?: {
        list: () => Promise<ShareAnswer>
        send: (node: string, name: string, flip: boolean, picture: SharePicture | null) => Promise<ShareAnswer>
        receive: (node: string, source: string, flip: boolean) => Promise<ShareAnswer>
        drop: (node: string) => Promise<ShareAnswer>
      }
      devices?: {
        list: () => Promise<RememberedDevice[]>
        forget: (index: number) => Promise<RememberedDevice[]>
      }
    }
  }
}
