/** The page itself: its address, its console, and what it keeps in localStorage. */
import { printToConsole } from '@/services/debugPrint'

export class PageItself {
  /** What a relative URL is resolved against. */
  url(): string {
    return location.href
  }

  print(line: string, value: unknown): void {
    printToConsole(line, value)
  }

  /** Null too where storage is refused (private mode). */
  localGet(key: string): string | null {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  }

  localSet(key: string, value: string): void {
    try {
      localStorage.setItem(key, value)
    } catch {
      /* full, or refused: it isn't kept */
    }
  }
}
