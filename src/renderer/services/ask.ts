/**
 * Asks the person a yes or no question from code that isn't a component: a node's button, say. The
 * app's one `AskModal` shows it. Never `window.confirm`: it stops the frames, the sound and the show.
 */
import { shallowRef } from 'vue'

export interface Question {
  title: string
  text: string
  /** What the button that agrees says. */
  yes: string
}

const asked = shallowRef<(Question & { answer: (yes: boolean) => void }) | null>(null)

/** The question waiting for an answer, for the dialog. */
export const openQuestion = asked

export function ask(question: Question): Promise<boolean> {
  asked.value?.answer(false) // a second question takes the first one's place
  return new Promise((resolve) => {
    asked.value = { ...question, answer: (yes) => { asked.value = null; resolve(yes) } }
  })
}
