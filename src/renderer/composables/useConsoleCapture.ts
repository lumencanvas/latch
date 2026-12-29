/**
 * What the page writes to the console, kept for as long as the component that asks is on screen: the
 * browser's own console still gets all of it.
 */
import { onMounted, onUnmounted, ref } from 'vue'

const LEVELS = ['log', 'info', 'warn', 'error'] as const
export type ConsoleLevel = (typeof LEVELS)[number]

export interface ConsoleMessage {
  id: number
  type: ConsoleLevel
  message: string
  timestamp: Date
}

const MAX_MESSAGES = 100
/** A longer one is cut: a flow can log a whole model, every frame. */
const MAX_LENGTH = 4000

/** One thing logged, as text. */
function textOf(value: unknown): string {
  // JSON has nothing of an error but `{}`.
  if (typeof value !== 'object' || value === null || value instanceof Error || value instanceof DOMException) return String(value)
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
    return `${value.constructor.name}(${(value as unknown as ArrayLike<number>).length})`
  }
  try {
    return JSON.stringify(value, null, 2) ?? String(value)
  } catch {
    return String(value)
  }
}

export function consoleText(args: readonly unknown[]): string {
  const text = args.map(textOf).join(' ')
  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH)}…` : text
}

export function useConsoleCapture() {
  const messages = ref<ConsoleMessage[]>([])
  const own = new Map<ConsoleLevel, (...args: unknown[]) => void>()
  let nextId = 0

  onMounted(() => {
    for (const level of LEVELS) {
      const write = console[level]
      own.set(level, write)
      console[level] = (...args: unknown[]) => {
        write.apply(console, args)
        const message = { id: nextId++, type: level, message: consoleText(args), timestamp: new Date() }
        messages.value = [...messages.value.slice(1 - MAX_MESSAGES), message]
      }
    }
  })
  onUnmounted(() => {
    for (const [level, write] of own) console[level] = write
  })

  return { messages, clear: () => { messages.value = [] } }
}
