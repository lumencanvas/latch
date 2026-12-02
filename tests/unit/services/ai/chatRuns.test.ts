import { describe, it, expect } from 'vitest'
import type { ChatEvent, ChatResult } from '@hackbuild/chat'
import { chatState, disposeChat, gcChats, startChat, stopChat } from '@/services/ai/chatRuns'

const flush = () => new Promise((r) => setTimeout(r, 0))

function streamOf(parts: string[], hold?: Promise<void>) {
  return async function* (): AsyncGenerator<ChatEvent, ChatResult | void> {
    for (const p of parts) {
      if (hold) await hold
      yield { type: 'text', text: p }
    }
  }
}

describe('chat runs (the non-WebLLM engines)', () => {
  it('streams text into the node\'s state through to done', async () => {
    await startChat('a', () => streamOf(['He', 'llo'])())
    expect(chatState('a')).toMatchObject({ status: 'done', text: 'Hello' })
  })

  it('an image question (one answer) and an error both land in the state', async () => {
    await startChat('b', async () => 'a cat')
    expect(chatState('b')).toMatchObject({ status: 'done', text: 'a cat' })
    await startChat('c', async () => { throw new Error('endpoint answered 500') })
    expect(chatState('c')).toMatchObject({ status: 'error', error: 'endpoint answered 500' })
  })

  it('a new run aborts the one before, and Stop keeps what was written', async () => {
    let release!: () => void
    const hold = new Promise<void>((r) => (release = r))
    let firstSignal: AbortSignal | null = null
    void startChat('d', (signal) => {
      firstSignal = signal
      return streamOf(['slow'], hold)()
    })
    await flush()
    void startChat('d', () => streamOf(['fast'])())
    await flush()
    expect(firstSignal!.aborted).toBe(true)
    release()
    await flush()
    expect(chatState('d').text).toBe('fast')

    let release2!: () => void
    const hold2 = new Promise<void>((r) => (release2 = r))
    void startChat('e', () => streamOf(['one', 'two'], hold2)())
    await flush()
    stopChat('e')
    expect(chatState('e').status).toBe('done')
    release2()
    await flush()
    expect(chatState('e').text).toBe('') // nothing after Stop
  })

  it('forgets deleted nodes', async () => {
    await startChat('f', async () => 'x')
    gcChats(new Set(['other']))
    expect(chatState('f').status).toBe('idle')
    disposeChat('nothing') // no throw
  })
})
