# 1.14.0 bundled CLASP: spike (2026-12-04)

What the CLASP release gives a desktop bundle today, checked against v4.5.0 (latest, 2026-03-30)
and the CLASP repo's own Bridge app. Read-only: nothing in the CLASP repo was changed.

## Findings

1. **The release tarballs have no router.** `clasp-<target>.tar.gz` holds `clasp` (the CLI) and
   `clasp-service` (the bridge worker) only. `release.yml`'s tarball job runs
   `cargo build -p clasp-service` and `-p clasp-cli`. The router the Bridge app runs,
   `clasp-router` (package `clasp-router-server`), is built only in the Bridge app's own job
   (`apps/bridge/scripts/build-rust.js`).
2. **The CLI's `server` is not that router.** `clasp server` defaults to QUIC on `0.0.0.0:7331`.
   `clasp server -p websocket -b 127.0.0.1 -P 17330` listens, but speaks JSON ("Format: JSON"), and
   `@clasp-to/core` (what LATCH's CLASP nodes use) connects and is dropped at once: "WebSocket
   error". So the plan's "`clasp server` on 127.0.0.1:7330" can't work. LATCH needs `clasp-router`.
3. **How the Bridge app runs the router** (`apps/bridge/electron/ipc/server-manager.js`):
   `clasp-router --listen <host>:<port> --name … [--announce] [--auth-mode authenticated
   --token-file …] [--quic …] [--mqtt …]`. It turns `localhost` into **`0.0.0.0`**: LATCH must
   always pass `127.0.0.1` itself, and must not pass `--announce` unless LAN is on.
4. **`clasp-service`** speaks JSON lines on stdin/stdout: it prints `{"type":"ready"}`, and exits
   cleanly on EOF. That matches the plan (main forwards its signals into the router, as the Bridge
   app's `router-connection.js` does).
5. **Signing:** the macOS binaries are ad-hoc, linker-signed, thin (arm64 and x64 separately). They
   link only system frameworks (CoreMIDI, CoreAudio, Security, SystemConfiguration) and libiconv,
   nothing to bundle beside them. `osxSign` will need to re-sign them with the Developer ID and
   the hardened runtime; notarization is still to prove on a tagged run.
6. **SHA-256 (v4.5.0):** `clasp-aarch64-apple-darwin.tar.gz`
   `c9049e5d3f19e06ab9058bae7365a63909efcf0585b852c31902ecda82c9f96f`;
   `clasp-x86_64-apple-darwin.tar.gz`
   `81dcefe7b5ebbb5ae6dd6a61a7cef4eedc7e0d09aa969d0a47a1320ee7df46ee`. Pin the release that
   adds the router, not these.
7. Targets published: macOS arm64 and x64, Windows x64, Linux x64. No Linux arm64.

## What 1.14.0 needs from the CLASP repo (the maintainer's call)

- Add `clasp-router` to the release tarballs: in `release.yml`'s tarball job,
  `cargo build --release --target … -p clasp-router-server` and copy `clasp-router` into `dist/`.
- Build `clasp-service` with the `full` feature (sACN, USB DMX, Socket.IO), as the plan asked.
- Optional: a Linux arm64 target.

Until such a release exists, 1.14.0 can't be bundled. The parts that don't need the binary (the
process manager with back-off, the IPC allow-list, Settings → Local CLASP) can be built and
tested against a fake router, but should wait for his answer so the arguments are the real ones.
