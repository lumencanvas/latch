# The Control Panel

The Control Panel is the side of a flow you play. It has the sliders, pads, keys and pictures, without
the wiring. Switch to it with the **Control Panel** tab in the header.

![The Control Panel: the output, a scope, knobs, faders, a synth and a keyboard](../images/control-panel.webp)

## What's on it

Nodes you'd use or watch while playing are there by themselves: Slider, Knob, Trigger, XY Pad, Constant,
LFO, Keyboard, Gamepad, Synth, Wavetable, Envelope, Parametric EQ, Monitor, Oscilloscope and Main Output.

Anything else can join them. Click a node in the editor and press the crosshair button beside a
control, or use **Add** on the panel.

## Arranging it

Press **Edit Layout**, then:

- drag a tile to move it, or its corner to resize it. With the keyboard, focus a tile: arrows move it,
  Shift+arrows resize it.
- **×** takes a tile off, and **Add** brings it back.
- **Auto Layout** arranges them all for you.

A panel made on a wide screen is packed again for a narrow one, such as a phone. Your own layout is
kept unless you edit it there.

## Scenes

A scene is how every control is set at one moment. Name one and press **Save scene**; click its name to
go back to it, or double-click to rename it. With two or more, the slider at the end morphs from one to
another.

## MIDI and keys

To map several controls, press **Map** on the panel's bar. Every control that can be mapped is outlined:
press one, then move something on your MIDI controller or press a key, then go on to the next. **Done** or
Escape ends it.

For a single control, on the panel or in the editor, right-click it and choose **Learn MIDI** or
**Learn key**. A mapped tile shows what plays it beside its name, such as `CC 21`; press that to change or
remove it.

## From a phone

Press **Phone** on the panel's bar and **Turn on**, then scan the code with a phone or tablet. The panel
opens in its browser. There's nothing to install, and it needn't be on the same network.

The phone shows a four-digit number. LATCH shows the same one beside **Allow**: check that they match,
then let it in. Several phones can play at once. For an audience, **Let phones in without asking** lets
in anyone who has the link.

- The flow keeps running while a phone is in, even with LATCH's window hidden.
- A move takes a fifth of a second or so to arrive. That suits faders and cues; for playing in time, use
  MIDI.
- A phone that loses its signal lets go of whatever it was holding after a few seconds, and carries on
  when it's back.
- A phone can start and stop the flow, and go to a scene.
- **Remove** puts one phone out. **Turn off** puts them all out, and the old code stops working.

A phone gets the panel's tiles, their values and your scenes, and nothing else from your flow: no
pictures or sound, no files, no code, no keys or passwords. So Main Output and Oscilloscope aren't on it.
Everything goes through relay.clasp.to, a public relay, encrypted so that the relay can't read it. Anyone
with the link can ask to join, so only share it with people you'd let play.

If LATCH is open at a `localhost` address, a phone can't reach it, and the dialog says so.

## Performing

The **Perform** button on a Main Output node shows the output large, with the panel beside it. Escape
brings the editor back.
