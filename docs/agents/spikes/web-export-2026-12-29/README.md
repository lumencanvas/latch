# Export App from the web app: can it be done?

He asked on 2026-12-29. **Yes.** Nothing is built yet beyond `mac.mjs` here.

**Shown:**
- *A Mac app can be made and signed without a Mac.* `mac.mjs` uses only what a page has: it writes the bundle, seals it,
  signs the program ad hoc and zips it. `codesign --verify --deep --strict` (macOS 12.7) passes, a changed file fails it, and
  the app ran at 60 fps. Signing took 0.24 s and zipping 2.9 s in Node; the zip is 27 MB.
- *Gatekeeper treats it as it does the desktop's exports*: `spctl` rejects both once quarantined, so both need **Open Anyway**.
- *GitHub can't serve the player to a page*: its release files send no CORS header. The site has to host it.

**Sizes** (1.21.0, the program gzipped at -9): mac-arm64 26 MB, mac-x64 29 MB, Windows 28 MB, Linux 30 MB. With every library
that system has: mac-arm64 86 MB, mac-x64 42 MB, Windows 99 MB, Linux 140 MB. A flow needs only its own nodes' libraries.

**Not tried:** in a real browser, the Windows and Linux ones (a subsystem byte and a zip: `export.rs` does the same), Safari's
and Finder's unzipping, opening a downloaded one by hand on a new macOS, and the libraries.

**What it takes:**
1. The release puts each system's program and libraries on the site, packed, one file each, fetched when picked. The player and
   the site's core must be the same version.
2. A module behind the Share menu: pick the system, gather the show (`export.rs`'s `gather`: the flow, its asset library files,
   its custom nodes, its connections with the secrets chosen), sign and zip.
3. One source for what `export.rs` and the page both know: the libraries a node needs, `Info.plist`, `file_name`.
4. Devices picked in a browser don't carry over: the app uses the computer's own.
