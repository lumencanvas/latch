/** Stories on a scripted relay (tests/helpers/claspStory.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { accept, at, drop, hangUp, refuse, refuseToken } from '../../../../../tests/helpers/claspStory'

const C = { connectionId: 'stage', url: 'ws://relay.test:7330', name: 'latch', token: '', autoConnect: true, autoReconnect: true, reconnectDelay: 500 }
const on = (t: number, net: Parameters<typeof at>[1] = [], inputs: Record<string, unknown> = {}, controls: Record<string, unknown> = {}) =>
  at(t, net, inputs, { ...C, ...controls })

export default defineVectors({
  net: [
    // Connects on its own; drops; backs off 0.5 s, then 1 s, then 2 s while refused; connects again.
    [
      on(1, [accept(0, 'first')]),
      on(1.1, [...drop(0), refuse(1), refuse(2), accept(3, 'again')]),
      on(1.5),
      on(1.7),
      on(2.6),
      on(2.8),
      on(4.7),
      on(4.9),
    ],
    // Disconnect and connect inputs (rising edges); autoConnect off waits for connect.
    [
      on(1, [], {}, { autoConnect: false }),
      on(1.1, [accept(0)], { connect: true }, { autoConnect: false }),
      on(1.2, [], { connect: true, disconnect: true }, { autoConnect: false }),
      on(1.3, [], {}, { autoConnect: false }),
      on(1.4, [accept(1)], { connect: true }, { autoConnect: false }),
    ],
    // A token, a URL the WebSocket constructor refuses, a socket closed before WELCOME, autoReconnect off.
    [on(1, [accept(0)], {}, { token: 'secret' }), on(1.1, [], {}, { url: 'not a url' }), on(1.2, [], { connect: true }, { url: 'not a url' })],
    [on(1, [hangUp(0)], {}, { autoReconnect: false }), on(1.1), on(5)],
    // The relay refuses the token: the error shows and it isn't tried again (it would be refused
    // every time); connecting again tries once more. An expired token (302) the same.
    [
      on(1, [refuseToken(0)], {}, { token: 'old', autoConnect: false }),
      on(1.1, [], { connect: true }, { token: 'old', autoConnect: false }),
      on(1.2, [], {}, { token: 'old', autoConnect: false }),
      on(3, [], {}, { token: 'old', autoConnect: false }),
      on(3.1, [refuseToken(1, 302, 'Token expired')], { connect: false }, { token: 'old', autoConnect: false }),
      on(3.2, [], { connect: true }, { token: 'old', autoConnect: false }),
      on(3.3, [], {}, { token: 'old', autoConnect: false }),
      on(9, [], {}, { token: 'old', autoConnect: false }),
    ],
    [on(1, [refuseToken(0)], {}, { token: 'old' }), on(1.1), on(1.7), on(5)],
    // A wired URL wins over the control; the connection id changes (the old one is let go).
    [on(1, [accept(0)], { url: 'ws://wired.test:1' }), on(1.1, [accept(1)], {}, { connectionId: 'other' })],
  ],
})
