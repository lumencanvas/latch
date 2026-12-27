import { app, BrowserWindow, dialog, shell } from 'electron'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { lastPicked } from './devices'
import { playerPath } from './player'
import { handleTrusted } from './security'
import { removeShow, showRequest, writeShow, type ShowFolders } from './show'

/**
 * Export App: a flow as a program of its own, made by `latch export`
 * (`native/crates/latch-cli/src/export.rs`): a copy of the native player with the show in it. The
 * person picks where in the system's dialog; the hardware is what they last picked in the chooser
 * this session, as when it plays natively.
 */
const WINDOWS = ['window', 'fullscreen', 'kiosk'] as const
export type AppWindow = (typeof WINDOWS)[number]

export interface AppExport {
  /** What was made. */
  path?: string
  cancelled?: boolean
  error?: string
}

let exporting = false

async function exportApp(owner: BrowserWindow, raw: unknown, how: unknown, folders: ShowFolders): Promise<AppExport> {
  const request = showRequest(raw)
  const window = WINDOWS.find((w) => w === how)
  const latch = playerPath()
  if (!request || !window || !latch) return { error: latch ? "That flow can't be exported." : 'This LATCH came without its native player.' }
  if (exporting) return { error: 'An app is being exported already.' }
  exporting = true
  const show = join(app.getPath('userData'), 'export')
  try {
    const picked = await dialog.showOpenDialog(owner, {
      title: 'Export App',
      message: 'Choose the folder to put the app in',
      buttonLabel: 'Export Here',
      properties: ['openDirectory', 'createDirectory'],
    })
    if (picked.canceled || !picked.filePaths[0]) return { cancelled: true }
    writeShow(show, request, folders, { ...lastPicked(), ...(window === 'window' ? {} : { [window]: true }) })
    const { stdout } = await promisify(execFile)(latch, ['export', show, '--to', picked.filePaths[0]])
    const path = stdout.trimEnd()
    shell.showItemInFolder(path)
    return { path }
  } catch (e) {
    const said = String((e as { stderr?: unknown }).stderr ?? '').split('\n').filter((line) => line.startsWith('latch: ')).pop()
    return { error: said ? said.slice('latch: '.length) : e instanceof Error ? e.message : String(e) }
  } finally {
    removeShow(show)
    exporting = false
  }
}

export function registerExportIpc(folders: ShowFolders): void {
  // Left by an app that went down while exporting.
  removeShow(join(app.getPath('userData'), 'export'))
  handleTrusted('player:export', (event, request: unknown, window: unknown) =>
    exportApp(BrowserWindow.fromWebContents(event.sender)!, request, window, folders))
}
