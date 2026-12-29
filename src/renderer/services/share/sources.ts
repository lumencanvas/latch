/** The pictures other apps share (Syphon, Spout), for a picker: apart from pictures.ts, which draws. */
import { ref } from 'vue'

/** Apps come and go while a picker is up, and nothing says so to a page. */
const EVERY_MS = 2000

const sources = ref<string[]>([])
let looking = false

async function look(): Promise<void> {
  // A failure is the node's to say.
  const now = document.hidden ? undefined : (await window.electronAPI?.share?.list().catch(() => undefined))?.sources
  if (now && now.join('\n') !== sources.value.join('\n')) sources.value = now
}

/** Reactive. The first picker drawn starts looking, and it goes on for the session. */
export function pictureSources(): string[] {
  if (!looking && window.electronAPI?.share) {
    looking = true
    void look()
    // The first answer comes before the other apps have said they're there.
    setTimeout(() => void look(), 300)
    setInterval(() => void look(), EVERY_MS)
  }
  return sources.value
}
