/**
 * The emulators of the Emulator nodes, for the Rust ones: each node's component runs its own (with
 * its ROM, and its Load, Stop and Reset buttons) and registers it. The app tears it down on Stop
 * and when the node goes.
 */
import * as Tone from 'tone'
import { emulatorControls } from '@/services/emulation/emulators'
import { setExcludedAudioContext } from '@/services/emulation/emulatorjs'

const CALLS = { start: 'onStart', stop: 'onStop', reset: 'onReset' } as const

export class EmulatorsHost {
  /** The system it runs and whether a game is on; undefined where no component has registered. */
  surface(node: string): { core: string; ready: boolean } | undefined {
    // LATCH's own sound is never taken for the game's: said before the game's connects.
    setExcludedAudioContext(Tone.getContext().rawContext as unknown as BaseAudioContext)
    const controls = emulatorControls(node)
    return controls && { core: controls.getCoreKey(), ready: controls.loader.isReady() }
  }

  call(node: string, what: keyof typeof CALLS): void {
    emulatorControls(node)?.[CALLS[what]]()
  }

  input(node: string, seat: number, index: number, value: number): void {
    emulatorControls(node)?.loader.simulate(seat, index, value)
  }

  canvas(node: string): HTMLCanvasElement | null {
    return emulatorControls(node)?.loader.getCanvas() ?? null
  }

  /** Its sound, once it has some. */
  audio(node: string): MediaStream | null {
    const stream = emulatorControls(node)?.loader.getAudioStream()
    return stream && stream.getAudioTracks().length > 0 ? stream : null
  }
}
