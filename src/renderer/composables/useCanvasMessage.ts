/** The short message over the canvas (CanvasMessage.vue): the newest replaces the last, for two seconds. */
import { onScopeDispose, ref } from 'vue'

export function useCanvasMessage() {
  const message = ref<string | null>(null)
  let timer: ReturnType<typeof setTimeout> | undefined
  onScopeDispose(() => clearTimeout(timer))

  function say(text: string): void {
    message.value = text
    clearTimeout(timer)
    timer = setTimeout(() => { message.value = null }, 2000)
  }

  return { message, say }
}
