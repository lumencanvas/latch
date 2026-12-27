/**
 * The emulator a node's component runs, for the recorders (tests/unit/vectors/): in the app the
 * Emulator node's Vue component makes an EmulatorJS loader and registers it with the executor on
 * mount (`registerEmulatorNode`), which no recorder mounts. A story registers one for its node
 * (`{ emulator: core }`, the system its ROM resolved to) and says how it goes: a game running or
 * not (`{ emuReady: true }`), what it draws on (`{ emuCanvas: [w, h] }`, or `null` for nothing
 * yet) and whether it has sound (`{ emuAudio: true }`). Each is logged as it lands, so the native
 * replay's emulator answers the same.
 *
 * The component's Load, Stop and Reset are logged as the executor calls them (`emuCall`), each
 * input injected (`emuInput`: seat, index, value) and each teardown (`emuTeardown`, which ends the
 * game). Its canvas is the handle `emulator#1` (fakeCanvas draws it as itself) and its sound a
 * stream of the same handle (fakeAudio's `MediaStreamSource` logs it).
 */
import { registerEmulatorNode, unregisterEmulator } from '@/services/emulation/emulators'
import type { EmulatorJSLoader } from '@/services/emulation/emulatorjs'
import { drawnAsThemselves } from './fakeCanvas'
import type { NetCall, NetEvent } from './vectorFormat'

const HANDLE = Symbol.for('latch.handle')
const NAME = 'emulator#1'

/** Its sound: an object of a class, as the browser's is. */
class FakeStream {
  readonly [HANDLE] = NAME
  getAudioTracks = (): object[] => [{}]
}

export class FakeEmulators {
  /** The story's node, which a story's emulator registers for (net.test.ts says which). */
  node = ''
  private registered = ''
  private ready = false
  private canvas: { width: number; height: number } | null = null
  private audio: MediaStream | null = null
  /** Quiet while letting go of the last story's: its teardown isn't this story's. */
  private quiet = false

  constructor(
    private readonly log: (c: NetCall) => void,
    private readonly made: (e: NetEvent) => void,
  ) {}

  private call(c: NetCall): void {
    if (!this.quiet) this.log(c)
  }

  private loader(): EmulatorJSLoader {
    return {
      isReady: () => this.ready,
      simulate: (seat: number, index: number, value: number) => this.call(['emuInput', seat, index, value]),
      getCanvas: () => (this.ready ? (this.canvas as HTMLCanvasElement | null) : null),
      getAudioStream: () => this.audio,
      getHost: () => null,
      teardown: () => {
        this.call(['emuTeardown'])
        this.ready = false
      },
    } as unknown as EmulatorJSLoader
  }

  /** A story's event, if it's the emulator's. */
  script(e: NetEvent): boolean {
    if ('emulator' in e) {
      const core = e.emulator
      registerEmulatorNode(this.node, {
        loader: this.loader(),
        getCoreKey: () => core,
        onStart: () => this.call(['emuCall', 'start']),
        onStop: () => this.call(['emuCall', 'stop']),
        onReset: () => this.call(['emuCall', 'reset']),
      })
      this.registered = this.node
    } else if ('emuReady' in e) this.ready = e.emuReady
    else if ('emuCanvas' in e) {
      this.canvas = e.emuCanvas && Object.assign({ width: e.emuCanvas[0], height: e.emuCanvas[1] }, { [HANDLE]: NAME })
      if (this.canvas) drawnAsThemselves.add(this.canvas)
    } else if ('emuAudio' in e) {
      this.audio = e.emuAudio ? (new FakeStream() as unknown as MediaStream) : null
    } else return false
    this.made(e)
    return true
  }

  reset(): void {
    if (this.registered) {
      this.quiet = true
      unregisterEmulator(this.registered)
      this.quiet = false
    }
    this.registered = ''
    this.ready = false
    this.canvas = null
    this.audio = null
  }
}
