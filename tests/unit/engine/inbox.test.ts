import { describe, it, expect } from 'vitest'
import { deliver, INBOX_MAX, newInbox, receive } from '@/engine/inbox'

describe('inbox (every message counts)', () => {
  it('Latest: the newest of a burst, a pulse even for a repeat, and the whole batch', () => {
    const box = newInbox<string>()
    expect(deliver(box, 'latest')).toMatchObject({ received: false, batch: [] })
    receive(box, 'a')
    receive(box, 'b')
    receive(box, 'c')
    expect(deliver(box, 'latest')).toMatchObject({ received: true, item: 'c', batch: ['a', 'b', 'c'] })
    expect(deliver(box, 'latest').received).toBe(false)
    receive(box, 'c') // the same value again: still a message
    expect(deliver(box, 'latest')).toMatchObject({ received: true, item: 'c' })
  })

  it('Every message: a burst of 100 between two frames comes out as 100 messages, in order', () => {
    const box = newInbox<number>()
    for (let i = 0; i < 100; i++) receive(box, i)
    const out: number[] = []
    for (let f = 0; f < 120; f++) {
      const d = deliver(box, 'every')
      if (d.received) out.push(d.item!)
    }
    expect(out).toEqual(Array.from({ length: 100 }, (_, i) => i))
    expect(deliver(box, 'every')).toMatchObject({ received: false, waiting: 0, dropped: 0 })
  })

  it('drops the oldest past the limit, counts them, and never grows while nothing takes', () => {
    const box = newInbox<number>()
    for (let i = 0; i < INBOX_MAX + 10; i++) receive(box, i)
    expect(box.arrived).toHaveLength(INBOX_MAX)
    expect(box.dropped).toBe(10)
    const d = deliver(box, 'every')
    expect(d.item).toBe(10)
    expect(d.waiting).toBe(INBOX_MAX - 1)
    for (let i = 0; i < 20; i++) receive(box, 1000 + i)
    expect(deliver(box, 'every').dropped).toBe(10 + 20 - 1) // the queue held INBOX_MAX - 1, room for one more
  })

  it('switching back to Latest lets the backlog go', () => {
    const box = newInbox<number>()
    for (let i = 0; i < 5; i++) receive(box, i)
    deliver(box, 'every')
    expect(deliver(box, 'latest')).toMatchObject({ received: false, waiting: 0 })
    expect(deliver(box, 'every').received).toBe(false)
  })
})
