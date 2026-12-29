# Syphon spike (2026-12-08)

> Built another way on 2026-12-28: `native/crates/latch-host-share` speaks Syphon and Spout itself, in Rust, so neither
> `node-syphon` nor `Syphon.framework` is needed. What's below is history.

DEFERRED_WORK_2026-12 §8.6 asked for a small spike before committing to Syphon output
(and later Spout) in the desktop app. This note covers what was read and measured, and what is
still open. Nothing has been added to LATCH yet.

## What was checked

`node-syphon` 1.6.0 (MIT, published 2026-12-07) was installed with `--ignore-scripts` into a
scratch folder, outside the repo, and its files were inspected. It has not been run, because the
postinstall step downloads a binary (see Supply chain).

| Question | Finding |
| --- | --- |
| Does it need rebuilding for Electron? | **No.** `syphon.node` is N-API: it exports `napi_register_module_v1` and imports 53 `napi_*` symbols. One build serves Node and every Electron version. |
| Which architectures? | A universal Mach-O (x86_64 + arm64), min macOS 10.15. |
| Where does Syphon itself come from? | The addon links `@rpath/Syphon.framework`, with rpaths `@loader_path/../Frameworks` and `@executable_path/../Frameworks`. The framework is not in the npm tarball. |
| Can it publish LATCH's output? | Yes: `SyphonMetalServer` / `SyphonOpenGLServer` have `publishImageData(Uint8ClampedArray RGBA, region, size, flipped)` (a CPU copy) and `publishSurfaceHandle(ioSurface Buffer, …)` (no copy). |
| Can it receive (a Syphon In node)? | Yes: `SyphonServerDirectory` (which runs as a child process) lists servers. `SyphonMetalClient` emits `texture` (an IOSurface handle, released with `release()`) or `data` (RGBA pixels). Only the latest frame is kept, and callbacks run on the JS thread. |
| Does our Electron have the zero-copy path? | Electron 43.9.1 (ours) has `sharedTexture` (`importSharedTexture`, `sendSharedTexture`, `setSharedTextureReceiver`; marked experimental), with `SharedTextureHandle.ioSurface` on darwin. The README says it was tried with Electron 44. |
| Author's figure | 1080p from VDMX in about 8 ms on a 2013 Mac Pro (the Electron client example, v0.6.1). |

## Supply chain (the blocker)

`postinstall.sh` runs `curl -L …/releases/latest/download/SyphonFramework.zip`, then unzips it into
`dist/Frameworks`. That is an **unpinned "latest" binary from a GitHub release, fetched at
install time with no checksum.** For LATCH that is not acceptable as is: every `npm install` (CI and
release builds included) would pull whatever that release holds at the time. Options:

1. **Build `Syphon.framework` ourselves** from the Syphon-Framework source (BSD-2) at a pinned
   commit, and keep the zip, or a script that builds it, in a desktop-only resources folder.
   Install `node-syphon` with scripts off (an `.npmrc` / `ignoredBuiltDependencies`-style rule
   for this package). This is the recommended option.
2. Pin a specific release asset URL plus its SHA-256 in our own install step. This is simpler but
   still trusts a prebuilt binary.
3. Wait for the package to vendor the framework.

## What full support needs

- **Packaging:** we use `asar: true`, so `node-syphon/dist/**` (the `.node`, the
  `server-directory.process` helper and `Frameworks/Syphon.framework`) must be in `asarUnpack`.
  Under the hardened runtime, the framework must be signed with our team ID. `osxSign` signs
  nested code, but check it. If it can't, we need
  `com.apple.security.cs.disable-library-validation`, which we would rather not add.
- **Desktop only:** load it lazily in the main process behind the existing preload bridge.
  The web build never sees it; a `platforms: ['electron']` node hides it there.
- **Output (LATCH → Resolume/MadMapper/OBS), in two steps:**
  - *Step 1 (S–M):* the renderer reads the output canvas (`readPixels` / `VideoFrame.copyTo`
    at a chosen size), sends it over IPC as a transferable `ArrayBuffer`, and the main process
    calls `publishImageData`. 1080p RGBA is about 8 MB per frame, so expect 720p at 60 or 1080p
    at 30 before IPC becomes the limit. **This needs measuring.**
  - *Step 2 (M–L):* zero copy. Electron's offscreen rendering with `useSharedTexture` gives a
    paint event's `textureInfo.handle.ioSurface`, which goes to `publishSurfaceHandle`. That means
    rendering the output in an offscreen `BrowserWindow`. Our output windows
    (`src/main/outputWindows.ts`) are on-screen today, so this changes how they work.
- **Input (Syphon In node, M):** a `SyphonMetalClient` in the main process, then
  `sharedTexture.importSharedTexture({ ioSurface })`, then `sendSharedTexture` to the renderer,
  which gets a `VideoFrame` and uploads it as a texture. The pixel `data` path over IPC works
  as a fallback. Release every texture; the directory is a child process that must be disposed
  on quit (`defineNodeState` dispose for the node; the main process owns the client).
- **Spout (Windows):** a different addon; no maintained N-API one was checked here. NDI stays
  deferred.

## Still open (needs the maintainer's OK)

- A live test: fetch `SyphonFramework.zip` (or build the framework from source), then publish
  a test pattern from Electron 43 and see it in Syphon Simple Client or Resolume. I did not
  download the binary (the policy is no unvetted binaries without an explicit yes).
- Which output step to build first. Step 1 is enough to tell whether VJ users want it.

## Recommendation

Use `node-syphon`: it is N-API, universal and recently maintained, and its API covers both
directions. Build `Syphon.framework` from pinned source instead of using the postinstall
download. Start with output step 1 (canvas pixels over IPC), measured at 720p and 1080p, as a
desktop-only **Syphon Out** node. Consider zero copy and Syphon In once someone uses step 1.
Size: S for step 1 plus packaging and signing, M–L in all.
