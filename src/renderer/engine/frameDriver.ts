/**
 * What drives the engine's frames: the requestAnimationFrame loop with its FPS cap, pausing while the
 * page is hidden, the keep-awake holds and the worker clock that drives frames while hidden, and
 * `tick()` for an output window. Out of the engine class (refactor 3.2); the engine owns the run
 * (its generation, frame timing, outputs) and tells the driver when a run starts, stops, pauses and
 * resumes.
 */
import { startHiddenTicker, type TickerFactory } from './hiddenTicker'

/**
 * Pure FPS-cap gate: should a frame execute now given the last execution time
 * and the target fps? `targetFps <= 0` means uncapped (always execute). The 1ms
 * tolerance prevents a 60fps cap from skipping every other frame due to rAF
 * timestamp jitter.
 */
export function shouldRenderFrame(now: number, lastRenderTime: number, targetFps: number): boolean {
  if (targetFps <= 0) return true
  const interval = 1000 / targetFps
  return now - lastRenderTime >= interval - 1
}

/** What the driver needs from the engine. */
export interface FrameHost {
  isRunning(): boolean
  /** The current run generation (bumped by start and stop). */
  generation(): number
  executeFrame(gen: number): Promise<void>
  /** Forget the last frame's time so the next frame reports a normal delta, not a spike. */
  resetFrameTime(): void
}

export class FrameDriver {
  /** Target frames per second; 0 = uncapped (run at the display refresh rate). */
  private targetFps: number = 0
  /** Timestamp of the last executed frame, for the FPS-cap gate. */
  private lastRenderTime: number = 0
  private animationFrameId: number | null = null
  /** True when the loop was paused because the tab/document was hidden. */
  private autoPausedByVisibility: boolean = false
  /** Bound visibility handler; stored so it can be removed. */
  private visibilityHandler: (() => void) | null = null
  /**
   * Monotonic token identifying the currently-active loop. Any loop whose
   * captured token no longer matches must not re-arm. This prevents a second
   * concurrent loop if the loop is paused (stop/pause/hidden) during the async
   * `await executeFrame()` gap and then resumed.
   */
  private loopToken: number = 0

  // --- Frame driver (node parity plan, E10) ---
  /**
   * Holds that keep the engine running while the page is hidden (an output window, a
   * recorder, a schedule). Without one, a hidden page pauses as before.
   */
  private keepAwakeHolds = new Map<number, string>()
  private keepAwakeSeq = 0
  /** Stops the hidden-page ticker; null when it isn't running. */
  private stopHiddenTicker: (() => void) | null = null
  private tickerFactory: TickerFactory = startHiddenTicker
  /** A frame is executing; the rAF loop, tick() and the hidden ticker never overlap. */
  private frameInFlight = false
  /** What the last frame failed with, so a frame that fails sixty times a second is said once. */
  private failure: string | null = null
  /** When an output window last drove a frame; the worker clock stands down meanwhile. */
  private lastExternalTickAt = -Infinity

  constructor(private readonly host: FrameHost) {}

  /** A new run (or the end of one): a frame of the earlier run no longer holds up the next. */
  releaseFrame(): void {
    this.frameInFlight = false
  }

  /** Start the loop for a run that has just started or resumed. */
  run(): void {
    this.addVisibilityListener()
    this.scheduleLoop()
    // Started in a hidden page (e.g. by a schedule): take the hidden path straight away.
    if (typeof document !== 'undefined' && document.hidden) this.onVisibilityChange()
  }

  /**
   * Schedule the requestAnimationFrame loop. Shared by start(), resume(), and
   * visibility-driven resume so timing/FPS-cap behavior stays consistent.
   */
  private scheduleLoop(): void {
    // Claim a fresh token; any previously-running loop is now superseded.
    const token = ++this.loopToken

    const loop = async (timestamp?: number) => {
      if (!this.host.isRunning() || token !== this.loopToken) return

      // FPS cap: only execute when enough time has elapsed (uncapped by default).
      await this.runFrame(timestamp ?? performance.now(), this.targetFps)

      // Re-arm only if this loop is still the active one (it may have been
      // stopped/paused/hidden during the await above).
      if (this.host.isRunning() && token === this.loopToken) {
        this.animationFrameId = requestAnimationFrame(loop)
      }
    }

    this.animationFrameId = requestAnimationFrame(loop)
  }

  /**
   * One frame through the FPS cap, never overlapping another: the rAF loop, `tick()` and the
   * hidden-page ticker all come through here and share `lastRenderTime`.
   *
   * A node's error is the engine's to catch. What fails here is the frame itself (a hook run at its start or
   * end), and the next one still comes: the loop ending would leave a flow standing still that says it runs.
   */
  private async runFrame(now: number, fpsCap: number): Promise<void> {
    if (this.frameInFlight || !this.host.isRunning()) return
    if (!shouldRenderFrame(now, this.lastRenderTime, fpsCap)) return
    this.lastRenderTime = now
    const gen = this.host.generation()
    this.frameInFlight = true
    try {
      await this.host.executeFrame(gen)
      this.failure = null
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      if (message !== this.failure) console.error('[engine] A frame failed:', e)
      this.failure = message
    } finally {
      // A frame of an earlier run doesn't hold up this one: stop() already let go of its flag.
      if (gen === this.host.generation()) this.frameInFlight = false
    }
  }

  /** The cap for frames driven from outside the rAF loop (ticker, output windows). */
  private get drivenFpsCap(): number {
    return this.targetFps || 60
  }

  /**
   * Keep the engine running while the page is hidden, until the returned release is called.
   * Output windows, recorders and schedules hold this; the reason is for diagnostics.
   */
  keepAwake(reason: string): () => void {
    const id = ++this.keepAwakeSeq
    this.keepAwakeHolds.set(id, reason)
    if (this.autoPausedByVisibility && this.host.isRunning()) this.startHiddenDriving()
    let released = false
    return () => {
      if (released) return
      released = true
      this.keepAwakeHolds.delete(id)
      if (this.keepAwakeHolds.size === 0) this.stopHiddenDriving()
    }
  }

  /** What is keeping the engine awake while hidden (empty = it pauses when hidden). */
  getKeepAwakeReasons(): string[] {
    return [...this.keepAwakeHolds.values()]
  }

  /**
   * Run one frame now, for a visible output window's animation frame while the editor is
   * hidden. A no-op while the editor's own loop is running (or stopped/paused), so a window
   * can call it on every frame.
   */
  async tick(now: number = performance.now()): Promise<void> {
    if (!this.autoPausedByVisibility) return
    this.lastExternalTickAt = now
    await this.runFrame(now, this.drivenFpsCap)
  }

  /**
   * Run one frame now, for a loop that stands in for the page's: an XR session's. A headset stops
   * the page's requestAnimationFrame while it presents, and the page isn't hidden, so neither the
   * rAF loop nor the hidden-page clock would run the engine. Runs whether or not the page is
   * hidden, never overlapping another frame, under the target fps (60 when uncapped, as for other
   * driven frames: a headset runs at 72–120 Hz); a no-op while stopped or paused.
   */
  async drive(now: number = performance.now()): Promise<void> {
    await this.runFrame(now, this.drivenFpsCap)
  }

  /** Test seam: replace the hidden-page clock. */
  setHiddenTickerFactory(factory: TickerFactory): void {
    this.tickerFactory = factory
  }

  private startHiddenDriving(): void {
    if (this.stopHiddenTicker) return
    this.stopHiddenTicker = this.tickerFactory(this.drivenFpsCap, () => {
      const now = performance.now()
      // A visible output window is driving frames: let it.
      if (now - this.lastExternalTickAt < 100) return
      // The ticker is the clock: only skip a near-duplicate frame. Holding it to the fps cap
      // would drop ticks whose message arrived a hair early (measured ~38 of 60 per second).
      void this.runFrame(now, this.drivenFpsCap * 2)
    })
  }

  private stopHiddenDriving(): void {
    this.stopHiddenTicker?.()
    this.stopHiddenTicker = null
  }

  /** Invalidate the active loop so a pending re-arm is suppressed. */
  private invalidateLoop(): void {
    this.loopToken++
  }

  /** Reset frame timing so the next frame reports a normal delta, not a spike. */
  resetFrameTiming(): void {
    this.host.resetFrameTime()
    this.lastRenderTime = 0
  }

  /**
   * Pause/resume the loop when the document is hidden/visible. Backgrounded tabs
   * already throttle rAF; doing this explicitly also lets us reset timing on
   * return so time-based nodes don't jump, and stops burning the frame budget
   * when nothing is visible (battery/thermal — important on mobile).
   */
  private onVisibilityChange(): void {
    if (typeof document === 'undefined') return

    if (document.hidden) {
      if (this.host.isRunning() && !this.autoPausedByVisibility) {
        if (this.animationFrameId !== null) {
          cancelAnimationFrame(this.animationFrameId)
          this.animationFrameId = null
        }
        // Suppress re-arm if a frame is mid-await right now.
        this.invalidateLoop()
        this.autoPausedByVisibility = true
        // Something needs frames while hidden: a worker clock drives them (rAF won't).
        if (this.keepAwakeHolds.size > 0) this.startHiddenDriving()
      }
    } else if (this.autoPausedByVisibility) {
      this.autoPausedByVisibility = false
      this.stopHiddenDriving()
      if (this.host.isRunning()) {
        this.resetFrameTiming()
        this.scheduleLoop()
      }
    }
  }

  private addVisibilityListener(): void {
    if (this.visibilityHandler || typeof document === 'undefined') return
    this.visibilityHandler = () => this.onVisibilityChange()
    document.addEventListener('visibilitychange', this.visibilityHandler)
  }

  private removeVisibilityListener(): void {
    if (this.visibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler)
    }
    this.visibilityHandler = null
    this.autoPausedByVisibility = false
    this.stopHiddenDriving()
  }

  /**
   * Set the target frame rate. 0 (default) runs uncapped at the display refresh
   * rate. A positive value throttles execution — useful on battery/mobile.
   */
  setTargetFps(fps: number): void {
    this.targetFps = Number.isFinite(fps) && fps > 0 ? fps : 0
  }

  /** Current target fps (0 = uncapped). */
  getTargetFps(): number {
    return this.targetFps
  }

  /** Cancel the pending animation frame and make sure a frame mid-await doesn't re-arm. */
  private cancelLoop(): void {
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId)
      this.animationFrameId = null
    }
    this.invalidateLoop()
  }

  /** The run stopped: end the loop and hidden driving (holds survive for the next run). */
  stop(): void {
    this.cancelLoop()
    this.frameInFlight = false
    this.removeVisibilityListener()
  }

  /**
   * User-initiated pause: drop visibility handling so a tab focus change
   * doesn't silently resume execution behind the user's back.
   */
  pause(): void {
    this.cancelLoop()
    this.removeVisibilityListener()
  }

  /** The run resumed after a pause. */
  resume(): void {
    this.resetFrameTiming()
    this.run()
  }
}
