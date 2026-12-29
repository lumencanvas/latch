import { app, BrowserWindow, dialog, shell } from 'electron'
import { join, resolve, sep } from 'path'
import { readdir, readFile, stat, writeFile, unlink, mkdir } from 'fs/promises'
import { watch, type FSWatcher, existsSync } from 'fs'
import { stripTypeScriptTypes } from 'node:module'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { APP_ENTRY_URL, handleAppScheme, registerAppScheme } from './protocol'
import {
  handleTrusted,
  installNavigationGuards,
  installPermissionPolicy,
  isHttpUrl,
  setDevRendererUrl,
} from './security'
import { attachDeviceChooser, installDisplayMediaPicker, registerDeviceChooserIpc } from './deviceChooser'
import { migrateFileOriginStorage } from './storageMigration'
import { registerPowerIpc } from './power'
import { registerSecretsIpc } from './secrets'
import { registerUpdatesIpc, startUpdates } from './updates'
import { attachKiosk, kioskHidesEditor, registerKioskIpc } from './kiosk'
import { registerDevicesIpc } from './devices'
import { registerPlayerIpc } from './player'
import { registerShareIpc } from './share'
import { registerExportIpc } from './exportApp'
import { isOnlyCopy } from './oneCopy'

let mainWindow: BrowserWindow | null = null
let customNodesWatcher: FSWatcher | null = null

const devRendererUrl = is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined
setDevRendererUrl(devRendererUrl)

// Must happen before the 'ready' event.
registerAppScheme()

/**
 * Resolve `userPath` under `base` and refuse anything that escapes it (path
 * traversal via `..`). Returns the absolute path, or null if it would escape.
 */
function containedPath(base: string, userPath: string): string | null {
  if (typeof userPath !== 'string') return null
  const full = resolve(base, userPath)
  const baseResolved = resolve(base)
  if (full === baseResolved || full.startsWith(baseResolved + sep)) return full
  return null
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 16 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
    },
  })

  mainWindow.on('ready-to-show', () => {
    if (!kioskHidesEditor()) mainWindow?.show()
  })
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // Web Bluetooth / Web Serial: route Chromium's device pick to the renderer chooser.
  attachDeviceChooser(mainWindow.webContents)
  // Kiosk mode: its keys, close guard and watchdog; starts it now if launched for it.
  attachKiosk(mainWindow)

  if (devRendererUrl) {
    void mainWindow.loadURL(devRendererUrl)
  } else {
    void mainWindow.loadURL(APP_ENTRY_URL)
  }
}

// App lifecycle
const onlyCopy = isOnlyCopy({ window: () => mainWindow, open: createWindow })

app.whenReady().then(async () => {
  if (!onlyCopy) return // quitting

  // Set app user model id for Windows
  electronApp.setAppUserModelId('com.lumencanvas.latch')

  handleAppScheme(join(__dirname, '../renderer'))
  installNavigationGuards()
  installPermissionPolicy()
  installDisplayMediaPicker()
  registerDeviceChooserIpc()
  registerUpdatesIpc()
  registerKioskIpc()
  registerDevicesIpc()
  const showFolders = { assets: getAssetsPath, nodes: customNodesDir }
  registerPlayerIpc({ target: () => mainWindow?.webContents ?? null, ...showFolders })
  registerShareIpc()
  registerExportIpc(showFolders)

  // Default open or close DevTools by F12 in dev mode
  // and ignore CommandOrControl + R in production
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // Packaged builds only: carry saved flows/prefs over from the pre-app:// (file://) origin.
  if (!devRendererUrl) await migrateFileOriginStorage()

  createWindow()

  // Packaged builds only: a dev build's version isn't a release.
  if (app.isPackaged) startUpdates({ target: () => mainWindow?.webContents ?? null })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// ============================================================================
// IPC Handlers — every channel is sender-validated (top-level frame of our
// renderer origin only). Keep this surface minimal: it is what a compromised
// renderer could reach.
// ============================================================================

type FileFilter = { name: string; extensions: string[] }

function sanitizeFilters(filters: unknown): FileFilter[] | undefined {
  if (!Array.isArray(filters)) return undefined
  return filters
    .filter((f): f is FileFilter => !!f && typeof f.name === 'string' && Array.isArray(f.extensions))
    .map((f) => ({ name: f.name, extensions: f.extensions.filter((e) => typeof e === 'string') }))
}

// File dialogs (parented to the requesting window)
handleTrusted('dialog:openFile', async (event, options?: { filters?: unknown }) => {
  return dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender)!, {
    properties: ['openFile'],
    filters: sanitizeFilters(options?.filters) ?? [
      { name: 'CLASP Flow', extensions: ['cfp', 'json'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  })
})

handleTrusted('dialog:saveFile', async (event, options?: { filters?: unknown }) => {
  return dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender)!, {
    filters: sanitizeFilters(options?.filters) ?? [
      { name: 'CLASP Flow', extensions: ['cfp'] },
      { name: 'JSON', extensions: ['json'] },
    ],
  })
})

handleTrusted('dialog:openDirectory', async (event) => {
  return dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender)!, {
    properties: ['openDirectory'],
  })
})

// App info
handleTrusted('app:getVersion', () => app.getVersion())
handleTrusted('app:getPlatform', () => process.platform)

// Window controls
handleTrusted('window:minimize', () => {
  mainWindow?.minimize()
})

handleTrusted('window:maximize', () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize()
  } else {
    mainWindow?.maximize()
  }
})

handleTrusted('window:close', () => {
  mainWindow?.close()
})

handleTrusted('window:isMaximized', () => mainWindow?.isMaximized() ?? false)

// Keep the display awake (Main Output's Keep screen awake)
registerPowerIpc()
registerSecretsIpc()

// Shell: http(s) only — never file://, custom schemes or OS handlers.
handleTrusted('shell:openExternal', (_, url: unknown) => {
  if (!isHttpUrl(url)) return Promise.resolve()
  return shell.openExternal(url)
})

// ============================================================================
// Custom Nodes
// ============================================================================

function customNodesDir(): string {
  // In development, use the project root; in production, the user data folder.
  return is.dev ? join(process.cwd(), 'custom-nodes') : join(app.getPath('userData'), 'custom-nodes')
}

handleTrusted('customNodes:getPath', () => customNodesDir())

// Show the folder in the system's file manager. What went wrong, or '' .
handleTrusted('customNodes:openFolder', async () => {
  await mkdir(customNodesDir(), { recursive: true })
  return shell.openPath(customNodesDir())
})

// Scan custom-nodes directory for node packages
handleTrusted('customNodes:scanDirectory', async () => {
  const customNodesPath = customNodesDir()
  // First run: create the folder so users can drop packages in (and the scan/watch don't log
  // ENOENT errors on every launch).
  await mkdir(customNodesPath, { recursive: true }).catch(() => {})

  try {
    const entries = await readdir(customNodesPath, { withFileTypes: true })
    const packages: string[] = []

    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith('.')) {
        // Check if it has a definition.json
        const defPath = join(customNodesPath, entry.name, 'definition.json')
        try {
          await stat(defPath)
          packages.push(entry.name)
        } catch {
          // No definition.json, skip this folder
        }
      }
    }

    return { success: true, packages }
  } catch (error) {
    return { success: false, error: String(error), packages: [] }
  }
})

// Read a node's definition.json
handleTrusted('customNodes:readDefinition', async (_, packageName: string) => {
  const pkgDir = containedPath(customNodesDir(), packageName)
  if (!pkgDir) return { success: false, error: 'Invalid package name' }
  const defPath = join(pkgDir, 'definition.json')

  try {
    const content = await readFile(defPath, 'utf-8')
    const definition = JSON.parse(content)
    return { success: true, definition }
  } catch (error) {
    return { success: false, error: String(error) }
  }
})

// Read a node's executor: executor.js, executor.ts (its types stripped as Node strips them), or
// executor.wasm (its bytes, for the renderer to compile). A package has one; the native host
// (native/crates/latch-custom) reads them the same way.
const EXECUTORS = ['executor.js', 'executor.ts', 'executor.wasm'] as const
handleTrusted('customNodes:readExecutor', async (_, packageName: string) => {
  const pkgDir = containedPath(customNodesDir(), packageName)
  if (!pkgDir) return { success: false, error: 'Invalid package name' }
  const present = EXECUTORS.filter((f) => existsSync(join(pkgDir, f)))
  if (present.length === 0) return { success: false, error: `no executor: add one of ${EXECUTORS.join(', ')}` }
  if (present.length > 1) return { success: false, error: `more than one executor (${present.join(', ')}): keep one` }
  const file = present[0]
  try {
    if (file === 'executor.wasm') return { success: true, wasm: new Uint8Array(await readFile(join(pkgDir, file))) }
    const source = await readFile(join(pkgDir, file), 'utf-8')
    return { success: true, code: file === 'executor.ts' ? stripTypeScriptTypes(source) : source }
  } catch (error) {
    return { success: false, error: `${file}: ${error instanceof Error ? error.message : String(error)}` }
  }
})

// Start watching custom-nodes directory for changes
handleTrusted('customNodes:watchDirectory', () => {
  const customNodesPath = customNodesDir()

  // Stop existing watcher if any
  if (customNodesWatcher) {
    customNodesWatcher.close()
    customNodesWatcher = null
  }

  try {
    customNodesWatcher = watch(customNodesPath, { recursive: true }, (eventType, filename) => {
      if (filename) {
        // Extract package name from the changed file path
        const parts = filename.split(/[/\\]/)
        const packageName = parts[0]
        if (packageName && !packageName.startsWith('.')) {
          mainWindow?.webContents.send('customNodes:fileChanged', {
            eventType,
            packageName,
            filename,
          })
        }
      }
    })

    return { success: true }
  } catch (error) {
    return { success: false, error: String(error) }
  }
})

// Stop watching
handleTrusted('customNodes:stopWatching', () => {
  if (customNodesWatcher) {
    customNodesWatcher.close()
    customNodesWatcher = null
  }
  return { success: true }
})

app.on('will-quit', () => {
  customNodesWatcher?.close()
  customNodesWatcher = null
})

// ============================================================================
// Assets — confined to <userData>/assets (the renderer can no longer move it).
// ============================================================================

function getAssetsPath(): string {
  return join(app.getPath('userData'), 'assets')
}

async function ensureAssetsDir(): Promise<void> {
  const path = getAssetsPath()
  if (!existsSync(path)) {
    await mkdir(path, { recursive: true })
  }
}

handleTrusted('assets:getBasePath', () => getAssetsPath())

// Save file to assets directory
handleTrusted('assets:saveFile', async (_, data: Uint8Array, filename: string) => {
  try {
    if (!(data instanceof Uint8Array)) return { success: false, error: 'Invalid data' }
    await ensureAssetsDir()
    const filePath = containedPath(getAssetsPath(), filename)
    if (!filePath) return { success: false, error: 'Invalid filename' }
    await writeFile(filePath, Buffer.from(data))
    return { success: true, path: filePath }
  } catch (error) {
    return { success: false, error: String(error) }
  }
})

// Read file from assets directory
handleTrusted('assets:readFile', async (_, filename: string) => {
  try {
    const filePath = containedPath(getAssetsPath(), filename)
    if (!filePath) return { success: false, error: 'Invalid filename' }
    const data = await readFile(filePath)
    return { success: true, data: new Uint8Array(data) }
  } catch (error) {
    return { success: false, error: String(error) }
  }
})

// Delete file from assets directory
handleTrusted('assets:deleteFile', async (_, filename: string) => {
  try {
    const filePath = containedPath(getAssetsPath(), filename)
    if (!filePath) return { success: false, error: 'Invalid filename' }
    await unlink(filePath)
    return { success: true }
  } catch (error) {
    return { success: false, error: String(error) }
  }
})

// List files in assets directory
handleTrusted('assets:listFiles', async () => {
  try {
    await ensureAssetsDir()
    const files = await readdir(getAssetsPath())
    return { success: true, files }
  } catch (error) {
    return { success: false, error: String(error) }
  }
})
