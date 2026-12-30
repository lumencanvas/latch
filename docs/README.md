# LATCH documentation

LATCH is an open-source, node-based environment for live visuals, sound, interaction and devices. You join
boxes with wires, press Play, and something happens.

[![A flow: drawn waves go through a watercolour shader and a kaleidoscope, and come out as a glowing flower](images/mandala.webp)](https://latch.design/?example=ink-mandala)

This one draws a few wavy lines and folds them into a flower that never stops changing. [Open
it](https://latch.design/?example=ink-mandala), press Play, and move something.

**New here?** Make [your first picture](tutorials/first-picture.md). You need a browser and nothing else.

These docs are a site too, with search: [latch.design/docs](https://latch.design/docs/).

## Learn

Lessons, from an empty canvas to something worth showing.

- [Getting started](guide/getting-started.md): where to open LATCH, and where things are.
- [All the tutorials](tutorials/README.md): start with [your first picture](tutorials/first-picture.md) and [make it move](tutorials/make-it-move.md),
  then
  - pictures: [a glitch mirror](tutorials/glitch-mirror.md), [visuals that move to
    music](tutorials/music-visuals.md), [paint in the air](tutorials/air-painting.md)
  - sound: [your first sound](tutorials/first-sound.md), [a synth with a wobble](tutorials/synth.md), [a beat that plays
    itself](tutorials/beat.md)
  - 3D, in four parts: [a shape](tutorials/3d-1-shape.md), [light](tutorials/3d-2-light.md), [a
    crowd](tutorials/3d-3-crowd.md), [music](tutorials/3d-4-music.md)
  - between screens: [a remote](tutorials/clasp-two-screens.md), [live video](tutorials/clasp-video.md)

## How-to guides

When you know what you want to do.

- [When something doesn't work](guide/troubleshooting.md)
- [Play with the Control Panel](guide/control-panel.md): scenes, MIDI, keys, and your phone.
- [Share and show a flow](guide/sharing.md): links, files, Syphon and Spout.
- [Make a flow an app](EXPORT_APP.md) of its own, for a Mac, Windows or Linux.
- [Run an installation](KIOSK.md): one flow fullscreen, restarted if it stops (desktop app).
- [Let an AI agent help](AGENT_ACCESS.md): it can read and build flows in your open tab, with the access you choose.
- [Make your own nodes](guide/custom-nodes.md) in JavaScript, TypeScript or Rust, for yourself.
- [Add a node to LATCH](nodes/contributing.md), for everyone. See also [contributing](../CONTRIBUTING.md).

## Understand

What's going on, and why.

- [How a flow works](guide/how-a-flow-works.md): nodes, wires, and what Play does.
- [How 3D works](guide/how-3d-works.md): scenes, cameras, light and materials.
- [About CLASP](guide/about-clasp.md): how LATCH talks to other screens and equipment.
- [How it runs](guide/how-it-runs.md): the engine, and where Rust and TypeScript meet.
- [Architecture](architecture/ARCHITECTURE.md): how the engine, registry, stores and services fit.

## Reference

What there is, exactly.

- [Words you'll meet](guide/words.md): LFO, texture, gate, shader and the rest, in plain English.
- [The editor](guide/editor.md): wiring, playing, subflows, shortcuts.
- [Every node](nodes/README.md), by category, with its ports, controls and tips. Generated from the code, so it
  matches the app. Also [subflows](nodes/subflows.md) and [port types](nodes/node-types.md).
- [Node specification](architecture/NODE_SPEC.md): the `defineNode` contract, ports, controls, the `ui` schema and
  lifecycle.
- [LLM reference](LLM_REFERENCE.md): the flow format, every node and complete examples in one file. Give it to a
  language model and it can write flows you paste into LATCH. Also at
  [latch.design/llms.txt](https://latch.design/llms.txt) (a short index) and
  [latch.design/llms-full.txt](https://latch.design/llms-full.txt) (all of it).
- [Design system](design-system.html): colours, type and components.
- [Changelog](../CHANGELOG.md).

## For maintainers and coding agents

Plans, audits, strategy and the running session log live in [agents/](agents/README.md). They're
working notes, not user documentation.

## Writing these docs

The four parts above are [Diátaxis](https://diataxis.fr)'s. A page is one of them, not two:

| A page in | is for someone who | and |
|---|---|---|
| Learn | is new, and following along | has one path, a visible result at every step, and hardly any explaining |
| How-to guides | knows what they want | gets them there, and assumes they know their way about |
| Understand | wonders why | explains, with no steps |
| Reference | needs a fact | is complete and dry |

A tutorial's finished flow is in `src/renderer/data/flow-snippets-tutorials.ts`. Change one and the other changes.

The site is these files, built by [VitePress](https://vitepress.dev) into the web app's build: `npm run docs:dev` to
write with it open, `npm run docs:build` to build it. A test checks every link.
