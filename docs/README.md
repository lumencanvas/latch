# LATCH documentation

LATCH is an open-source, node-based environment for live visuals, sound, interaction and devices.
These are the docs for people using it, writing nodes for it, and building on it.

## Using LATCH

- [Node reference](nodes/README.md): every built-in node by category, with its ports, controls and
  tips. Generated from the code, so it matches what's in the app.
- [Subflows](nodes/subflows.md) and [port types](nodes/node-types.md).
- [Kiosk mode](KIOSK.md): play one flow fullscreen for an installation, restarted if it stops
  (desktop app).
- [Export App](EXPORT_APP.md): make a flow a program of its own, to hand over or leave at a venue
  (desktop app).
- [Driving LATCH from an AI agent (WebMCP)](AGENT_ACCESS.md): let an agent read and build flows in
  your open tab, with the access you choose.

## Writing flows with a language model

- [LLM reference](LLM_REFERENCE.md): the flow file format, how values and wires behave, every node,
  and complete example flows, in one file. Give it to a model and it can write flows you paste into
  LATCH. Also served at [latch.design/llms.txt](https://latch.design/llms.txt) (a short index and
  node catalog) and [latch.design/llms-full.txt](https://latch.design/llms-full.txt) (the whole
  reference). Generated from the code (`npm run docs:llm`).

## Writing nodes and contributing

- [Author a node](nodes/contributing.md): the practical guide, from a 60-second quickstart to
  stateful nodes, custom UI and tests.
- [Architecture](architecture/ARCHITECTURE.md): how the engine, registry, stores and services fit.
- [Node specification](architecture/NODE_SPEC.md): the `defineNode` contract, ports, controls,
  the `ui` schema and lifecycle.
- [Contributing guide](../CONTRIBUTING.md) and [changelog](../CHANGELOG.md).
- [Design system](design-system.html): colours, type and components.

## For maintainers and coding agents

Plans, audits, strategy and the running session log live in [agents/](agents/README.md). They're
working notes, not user documentation.
