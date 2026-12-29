// @vitest-environment node
/**
 * An app made as a browser makes one. The last part runs with LATCH_PLAYER_PARTS, a folder that
 * scripts/pack-player.mjs filled: the release makes one of each system's real player and tries it there.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { librariesOf } from '@/services/exportApp/libraries'
import { fileName, makeApp, noConsole } from '@/services/exportApp/makeApp'
import type { AppSystem, PlayerParts } from '@/services/exportApp/parts'

const bytes = (text: string) => new TextEncoder().encode(text)
const show = () => ({
  'flow.latch': new Uint8Array(readFileSync('native/flows/loops-and-oddities.latch')),
  'connections.json': bytes('[]'),
  'show.json': bytes('{}'),
  'assets/sample_a & b.png': bytes('a picture'),
})
const icon = () => new Uint8Array(readFileSync('public/icon.icns'))
const windowsProgram = () => {
  const exe = new Uint8Array(0x80 + 24 + 100)
  exe.set(bytes('MZ'))
  exe[0x3c] = 0x80
  exe.set(bytes('PE'), 0x80)
  exe[0x80 + 24 + 68] = 3
  return exe
}

describe('an app made in a browser', () => {
  it('is named as latch export names one', () => {
    expect(fileName('Lobby: "wall" 1/2')).toBe('Lobby- -wall- 1-2')
    expect(fileName(' ../.. ')).toBe('-')
    expect(fileName('...')).toBe('LATCH show')
  })

  it('brings the libraries its nodes run on, and FFmpeg for a camera off a Mac', () => {
    expect(librariesOf({ type: 'lfo' }, 'linux')).toEqual([])
    expect(librariesOf({ type: 'mediapipe-hand' }, 'linux')).toEqual(['libmediapipe'])
    expect(librariesOf({ type: 'text-to-speech', controls: { engine: 'kokoro' } }, 'win')).toEqual(['onnxruntime'])
    expect(librariesOf({ type: 'text-to-speech' }, 'win')).toEqual([])
    expect(librariesOf({ type: 'webcam' }, 'mac-arm64')).toEqual([])
    expect(librariesOf({ type: 'webcam' }, 'win')).toEqual(['ffmpeg'])
  })

  it('is a folder with the show beside the program on Windows, which opens no console', async () => {
    const part = zipSync({ 'latch.exe': windowsProgram(), 'runtime/ffmpeg/windows-x86_64/ffmpeg.exe': bytes('films') })
    const app = await makeApp({ system: 'win', name: 'Bar / Night', show: show(), parts: [part], run: [], icon: icon() })
    const files = unzipSync(new Uint8Array(await app.arrayBuffer()))
    expect(Object.keys(files).sort()).toEqual([
      'Bar - Night/Bar - Night.exe',
      'Bar - Night/runtime/ffmpeg/windows-x86_64/ffmpeg.exe',
      'Bar - Night/show/assets/sample_a & b.png',
      'Bar - Night/show/connections.json',
      'Bar - Night/show/flow.latch',
      'Bar - Night/show/show.json',
    ])
    expect(files['Bar - Night/Bar - Night.exe'][0x80 + 24 + 68]).toBe(2)
    expect(() => noConsole(bytes('not a program'))).toThrow('Windows program')
  })

  it("is a Mac's signed player with the show where its signature doesn't look", async () => {
    const parts = [
      { 'Contents/MacOS/latch': bytes('signed'), 'Contents/PkgInfo': bytes('APPL????'), 'Contents/CodeResources': bytes('a ticket') },
      { 'Contents/Resources/runtime/ffmpeg.lproj/macos-arm64/ffmpeg': bytes('films') },
    ].map((files) => zipSync(files))
    const app = await makeApp({ system: 'mac-arm64', name: 'Bar / Night', show: show(), parts, run: ['Contents/MacOS/latch'], icon: icon() })
    const { 'Bar - Night.app/Contents/PkgInfo': packed, ...player } = unzipSync(new Uint8Array(await app.arrayBuffer()))
    // As it came, every byte: anything else and the signature is broken.
    expect(Object.fromEntries(Object.entries(player).map(([path, file]) => [path, new TextDecoder().decode(file)]))).toEqual({
      'Bar - Night.app/Contents/MacOS/latch': 'signed',
      'Bar - Night.app/Contents/CodeResources': 'a ticket',
      'Bar - Night.app/Contents/Resources/runtime/ffmpeg.lproj/macos-arm64/ffmpeg': 'films',
    })
    expect(new TextDecoder().decode(packed.slice(0, 8))).toBe('APPL????')
    expect(unzipSync(packed.slice(8))).toEqual(show())
  })
})

const at = process.env.LATCH_PLAYER_PARTS
const parts = at ? (JSON.parse(readFileSync(join(at, 'player-parts.json'), 'utf8')) as PlayerParts) : { systems: {} }
const UNZIP = { darwin: ['/usr/bin/tar', '-xf'], win32: ['C:\\Windows\\System32\\tar.exe', '-xf'], linux: ['unzip', '-q'] }
const here: Partial<Record<string, AppSystem>> = { 'darwin arm64': 'mac-arm64', 'darwin x64': 'mac-x64', 'win32 x64': 'win', 'linux x64': 'linux' }

describe.skipIf(!at)('an app made of the real player', () => {
  for (const [system, there] of Object.entries(parts.systems) as [AppSystem, NonNullable<PlayerParts['systems'][AppSystem]>][]) {
    it(`for ${system}`, { timeout: 180_000 }, async () => {
      const app = await makeApp({
        system,
        name: 'Rock & Roll 1/2',
        show: show(),
        parts: Object.values(there).map((p) => new Uint8Array(readFileSync(join(at!, p.file)))),
        run: Object.values(there).flatMap((p) => p.run),
        icon: icon(),
      })
      const folder = mkdtempSync(join(tmpdir(), 'latch-app-'))
      try {
        writeFileSync(join(folder, 'app.zip'), new Uint8Array(await app.arrayBuffer()))
        // The system's own unzipping, which gives programs their permission to run.
        const [unzip, ...how] = UNZIP[process.platform as keyof typeof UNZIP]
        execFileSync(unzip, [...how, 'app.zip'], { cwd: folder, stdio: 'pipe' })
        const name = 'Rock & Roll 1-2'
        const mac = system.startsWith('mac')
        const program = join(folder, mac ? `${name}.app/Contents/MacOS/latch` : `${name}/${name}${system === 'win' ? '.exe' : ''}`)
        expect(existsSync(program)).toBe(true)
        if (mac && process.platform === 'darwin') {
          execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', join(folder, `${name}.app`)], { stdio: 'pipe' })
        }
        // A Mac ends a program whose signature isn't right before it says a word.
        if (here[`${process.platform} ${process.arch}`] === system) {
          const said = execFileSync(program, ['check', 'native/flows/loops-and-oddities.latch'], { encoding: 'utf8' })
          expect(said).toContain('every node type runs natively')
          // The show it was made with, as the page packed it.
          const env = { ...process.env, LATCH_DATA: join(folder, 'kept'), LATCH_CACHE: join(folder, 'cache') }
          expect(execFileSync(program, ['play', '--frames', '3'], { encoding: 'utf8', env })).toContain('"event":"playing"')
        }
      } finally {
        rmSync(folder, { recursive: true, force: true })
      }
    })
  }
})
