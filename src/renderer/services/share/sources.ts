/** The pictures other apps share (Syphon, Spout), for a picker: apart from pictures.ts, which draws. */
import { ref } from 'vue'

const sources = ref<string[]>([])
let askedAt = -Infinity

/** Reactive: read again at most once a second, as often as a picker is drawn. */
export function pictureSources(): string[] {
  const share = window.electronAPI?.share
  const now = performance.now()
  if (share && now - askedAt > 1000) {
    askedAt = now
    share
      .list()
      .then((said) => (sources.value = said.sources ?? []))
      .catch(() => {}) // The node says what's wrong.
  }
  return sources.value
}
