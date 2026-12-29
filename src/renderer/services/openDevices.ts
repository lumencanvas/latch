/** Whichever one the system uses, as device controls save it. */
export const DEFAULT_DEVICE = 'default'

/**
 * The cameras or the microphones open now, by the device each was asked for as. Whoever opens one
 * closes it once nothing uses it: the browser shows that it's on until then.
 */
export class OpenDevices<T> {
  private readonly devices = new Map<string, { opened: T | null }>()

  /** `start` opens a device, asking the person if the browser has to; `stop` lets go of one. */
  constructor(
    private readonly start: (device: string) => Promise<T>,
    private readonly stop: (opened: T) => void,
  ) {}

  /** The one on `device`, while it's open. */
  get(device: string): T | null {
    return this.devices.get(device)?.opened ?? null
  }

  /** Opens the one on `device`, in place of one there. */
  async open(device: string): Promise<T> {
    this.close(device)
    const held: { opened: T | null } = { opened: null }
    this.devices.set(device, held)
    try {
      const opened = await this.start(device)
      // Closed while the person was asked: nothing else would ever stop it.
      if (this.devices.get(device) !== held) {
        this.stop(opened)
        throw new DOMException('Closed while it was opening', 'AbortError')
      }
      held.opened = opened
      return opened
    } catch (e) {
      if (this.devices.get(device) === held) this.devices.delete(device)
      throw e
    }
  }

  close(device: string): void {
    const held = this.devices.get(device)
    this.devices.delete(device)
    if (held?.opened) this.stop(held.opened)
  }
}
