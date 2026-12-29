What an exported app is made of, read by both that make one: `latch export` (`crates/latch-cli/src/export.rs`)
and the web app (`src/renderer/services/exportApp`).

- `libraries.json`: the folders of `runtime/` a node needs. `nodes` by type, `families` by the start of a type,
  `engines` by its `engine` setting, `offMac` on Windows and Linux only.
- `Info.plist`: a Mac app's, the signed player's among them (`native/stage-player.sh`). `@NAME@` and `@ID@` are filled in.
