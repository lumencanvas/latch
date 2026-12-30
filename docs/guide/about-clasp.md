# About CLASP

CLASP is how LATCH talks to other screens, programs and equipment while a flow plays. To use it, start with [A
remote for another screen](../tutorials/clasp-two-screens.md). This page is about what's going on.

## The idea

Shows are made of things that don't speak the same language. A lighting desk speaks DMX. A tablet speaks OSC, a
keyboard MIDI, and a web page neither. You could join each to each, but five things make ten joins, and every one is
different.

So put something in the middle. Everything says what it has to say to one **relay**, and hears what it wants to hear
from there. That's CLASP. The letters stand for *Creative Low-Latency Application Streaming Protocol*, and it's made
by the same people as LATCH. It's free and open source, like LATCH.

## Addresses

Every message has an address, written like a folder: `/purple-otter-42/spin`. Whoever sends chooses it. Whoever
listens asks for it, and never needs to know who's sending.

You can listen to many at once. `/stage/*/brightness` is the brightness of everything on the stage, and `/stage/**`
is everything about it.

## Things that stay, and things that happen

Some values *stay*. A light's brightness is 0.7 until someone changes it. **CLASP Set** sends those, and the relay
remembers the last one. A screen that joins late is told straight away.

Others *happen*. "Go!" isn't true for ever, only once. **CLASP Emit** sends those, and nobody hears about it
afterwards.

Choosing the wrong one is the usual mistake. If a screen that joins late shows nothing until you touch something, you
want Set.

## Which relay

| Relay | Good for | Mind that |
|---|---|---|
| `wss://relay.clasp.to` | trying things, and joining two places on the internet | it's public: anyone who knows your address can listen, and send |
| [CLASP Bridge](https://github.com/lumencanvas/clasp/releases/latest), on your computer | a show, and joining MIDI, OSC, DMX and the rest | the other computers need to be on the same network |
| A relay you run | an installation, or anything private | you look after it. [CLASP's docs](https://docs.clasp.to) say how |

A show shouldn't depend on the internet if it needn't. In a venue, run CLASP Bridge on one computer and point the
others at it: `ws://` followed by that computer's address and `:7330`.

One thing on the public relay *is* private: [playing a flow from your phone](control-panel.md#from-a-phone), which
LATCH encrypts so the relay can't read it. What the CLASP nodes send isn't.

![CLASP Bridge: an iPad's faders cabled to Resolume, stage lights and a dashboard](../images/clasp-bridge.webp)

## Video

**CLASP Video Send** squeezes each picture and sends it to a **room** on the relay. **CLASP Video Receive** asks for
that room, unpacks it, and gives you a texture. It goes by way of the relay, so expect a small delay.

For two programs on the *same* computer, there's something faster: [Syphon and
Spout](sharing.md#into-another-app-on-the-same-computer) hand the picture over without packing it at all.

## See also

- [CLASP nodes](../nodes/clasp.md): all of them.
- [clasp.to](https://clasp.to): CLASP itself, for Python, Rust, the web and hardware.
