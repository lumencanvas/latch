/// <reference lib="webworker" />
/**
 * MediaPipe beside the page: a look waits for the GPU to finish (10–20 ms), which on the page's own
 * thread is time nothing is drawn. `besideThePage.ts` is the page's end.
 */
import * as audio from '@mediapipe/tasks-audio'
import * as vision from '@mediapipe/tasks-vision'
import type { Answer, Ask } from './protocol'
import { MediaPipeTasks } from './tasks'

declare const self: DedicatedWorkerGlobalScope & { import?: (url: string) => Promise<void> }

// MediaPipe's loader is a classic script that sets a global, which a module worker can't
// `importScripts`: MediaPipe asks for `self.import` then. The URL is a blob: of the checked file.
self.import = async (url) => {
  ;(0, eval)(await (await fetch(url)).text())
}

const tasks = new MediaPipeTasks({ vision: async () => vision, audio: async () => audio })

function answer(ask: Ask): unknown {
  switch (ask.type) {
    case 'load':
      return tasks.load(ask.task, ask.people)
    case 'look':
      try {
        return tasks.look(ask.task, ask.frame, ask.at, ask.people)
      } finally {
        ask.frame.close()
      }
    case 'loadAudio':
      return tasks.loadAudio()
    case 'classify':
      return tasks.classify(ask.samples, ask.rate)
    case 'close':
      return tasks.close(ask.task)
  }
}

self.onmessage = async ({ data }: MessageEvent<Ask & { id: number }>) => {
  let said: Answer
  try {
    said = { id: data.id, value: await answer(data) }
  } catch (e) {
    said = { id: data.id, failed: e instanceof Error ? e.message : String(e) }
  }
  self.postMessage(said)
}
