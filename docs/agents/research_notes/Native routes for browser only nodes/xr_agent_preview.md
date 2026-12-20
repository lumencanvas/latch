# Native routes for XR Input / Render 3D XR, the Agent node, and Texture Display (Rust host, late 2026)

Research date: 2026-12-20. About 17 search and fetch calls. Claims marked "(unverified, training knowledge)" come from the researcher's prior knowledge and were not re-checked this session. Treat them as leads, not facts.

## (A) WebXR equivalents natively: OpenXR from Rust, wgpu interop, runtimes per platform, hand tracking/passthrough, and what is impossible on macOS

### Takeaway
On Windows and Linux the native route is the `openxr` crate plus wgpu's Vulkan backend: create the Vulkan instance and device through XR_KHR_vulkan_enable2 and wrap the runtime's swapchain images with wgpu's hal-interop calls. wgpu has no built-in OpenXR support, and the maintainers do not plan an in-repo example. macOS no longer has "no OpenXR runtime". Since 2026 there are several unofficial, streaming-only runtimes (OpenXR OSX, OXRSys, alvrxr), and Meta ships an XR Simulator for Apple Silicon. None of them is from Khronos, Valve or Apple, and visionOS still has no OpenXR. The macOS route is therefore possible but fragile and experimental. Pointing the headset's browser at a split flow (WebXR on Quest Browser) is the most robust "Mac plus headset" answer.

### Cited Findings
**openxr crate**
- `openxr` 0.23.0 was released 2026-12-06 and is licensed MIT/Apache-2.0. Its loader features are `static` (builds the Khronos loader in, `Entry::linked()`, needs CMake and a C++ compiler), `linked` (uses a system loader, suited to desktop Linux) and `loaded` (load a runtime at run time). It has an `OPENXRS_ANDROID_STL` knob for Android builds. Its high-performance rendering example is `examples/vulkan.rs` — [docs.rs openxr](https://docs.rs/crate/openxr/latest)
- In 2022 a wgpu issue commenter noted that the openxr crate's `Graphics` trait had implementations only for OpenGL and Vulkan (older info) — [gfx-rs/wgpu#602](https://github.com/gfx-rs/wgpu/issues/602)

**wgpu interop**
- wgpu's OpenXR tracking issue #602 was closed as "completed" on 2024-12-11. The maintainer said support "now seems possible" through wgpu-hal exposing raw backend types. Maintainers said an in-repo example is unlikely, and they welcome links to external examples — [gfx-rs/wgpu#602](https://github.com/gfx-rs/wgpu/issues/602)
- philpax/wgpu-openxr-example (Oct 2022) is the reference external example. It is Vulkan-only, covers headless use, controller poses and rendering to both headset and window, handles colour-format mismatches between wgpu and the runtime, and has "a few quirks and bugs" — [gfx-rs/wgpu#602](https://github.com/gfx-rs/wgpu/issues/602), [awesome.ecosyste.ms entry](https://awesome.ecosyste.ms/projects/github.com%2Fphilpax%2Fwgpu-openxr-example)
- Early interop PRs (#1609 draft, #1850) added wgpu objects from raw Vulkan handles. The author noted that OpenXR has two Vulkan init paths (enable v1 and v2) and that drop order must be enforced — [wgpu PR #1609](https://github.com/gfx-rs/wgpu/pull/1609), [wgpu PR #1850](https://github.com/gfx-rs/wgpu/pull/1850)
- The current route for wrapping caller-owned Vulkan images is `vulkan::Device::texture_from_raw(VkImage, desc, drop_callback, memory)` then `wgpu::Device::create_texture_from_hal(...)`, with the instance built via `vulkan::Instance::from_raw(entry, instance, api_version, ..., extensions, flags, ...)` — [emberwave issue #115](https://github.com/with-developer/emberwave/issues/115) (third-party, secondary)
- In wgpu v30, `create_texture_from_hal` takes an explicit `initial_state: wgt::TextureUses` — [search summary of wgpu v30 release, via clonk-rs renovate PR](https://github.com/clonk-org/clonk-rs/pull/660) (secondary, so check the wgpu CHANGELOG)
- An open wgpu proposal (PR #10304) would add `create_texture_from_raw`, replacing both the hal `texture_from_raw` APIs and `create_texture_from_hal`. The interop API is still moving — [wgpu PR #10304](https://github.com/gfx-rs/wgpu/pull/10304)
- The Vulkan side of the handshake is XR_KHR_vulkan_enable2 — [Vulkan tutorial: OpenXR-Vulkan handshake](https://docs.vulkan.org/tutorial/latest/OpenXR_Vulkan_Spatial_Computing/02_OpenXR_Vulkan_Handshake/01_introduction.html)

**Rust prior art**
- bevy_oxr went through a rewrite. 0.3.0 used bevy 0.14, wgpu 0.20, wgpu-hal 0.21, ash 0.37 and openxr 0.18. The rewrite is published as `bevy_mod_openxr` (0.4.0 targets bevy 0.17, wgpu 26, openxr 0.19) and is intended to be upstreamed into Bevy — [docs.rs bevy_oxr](https://docs.rs/crate/bevy_oxr/latest), [docs.rs bevy_mod_openxr](https://docs.rs/crate/bevy_mod_openxr/latest)
- `nightshade` 0.13.4 has an `xr/context.rs`, another Rust wgpu-plus-OpenXR context to read — [docs.rs nightshade xr/context.rs](https://docs.rs/crate/nightshade/0.13.4/source/src/xr/context.rs)
- dawnxr (blitz-research) is OpenXR on Dawn, the C++ WebGPU implementation, which is relevant if three.c ever targets Dawn — [github.com/blitz-research/dawnxr](https://github.com/blitz-research/dawnxr)

**Runtimes per platform**
- Monado is an officially conformant OpenXR runtime, "currently being developed for GNU/Linux, Android and Windows". macOS is not listed. On Windows mostly simulated devices work, and most hardware drivers are Linux-only. Monado's XR_EXT_hand_tracking works with Index controllers (Vive/libsurvive drivers) and with Leap Motion via Ultraleap v2 — [monado.freedesktop.org](https://monado.freedesktop.org/)
- macOS, 2026, unofficial:
  - **OpenXR OSX** (Yannick Comte / demonixis) is "a barebones SteamVR for macOS": a Mac runtime plus a thin headset client over Wi-Fi only (no USB). It has a Quest 2/3 client, a Vision Pro client tested only in the simulator, hand tracking and controllers, visible latency, launch through command-line loader pointing, and a single maintainer. It was announced in March 2026 and reached GitHub in May 2026 — [Skarredghost, 2026-05-07](https://skarredghost.com/2026/05/07/openxr-osx-vr-mac/), [author on X](https://x.com/cyannick/status/2033602617339789495). A secondary blog says it runs one OpenXR app at a time — [dreamsaga.net](https://dreamsaga.net/breaking-the-silicon-barrier-openxr-osx-and-the-quest-to-bring-pcvr-to-the-mac-ecosystem/)
  - **OXRSys** (demonixis) is an MPL-2.0 macOS runtime for Apple Silicon and Intel. It supports `XR_KHR_metal_enable` (including blit-to-swapchain apps such as Blender) and Vulkan through MoltenVK. It streams with VideoToolbox (H.264/H.265/HEVC Main10) over Wi-Fi UDP, USB ADB reverse or Vision Pro USB-Ethernet, to Quest 2/Pro/3/3S, Pico, Vision Pro and an iOS Cardboard-style viewer. It does hand tracking (Quest, visionOS), passthrough, reprojection and foveation, and has a pinned OpenXR-CTS lane. It has no tagged releases, and device qualification is tracked separately from build status — [github.com/demonixis/OXRSys](https://github.com/demonixis/OXRSys)
  - **alvrxr / MacVapoR** (fayep) implements XR_KHR_metal_enable, streams to Vision Pro and installs per user. Its author sent Khronos loader PR #619 so the macOS loader can find a per-user active runtime — [OpenXR-SDK-Source PR #619](https://github.com/KhronosGroup/OpenXR-SDK-Source/pull/619)
  - **Meta XR Simulator (Mac ARM)** is a lightweight OpenXR runtime from Meta that simulates Quest devices at the API level. It is for development, not real headsets — [Meta developer downloads](https://developers.meta.com/horizon/downloads/package/meta-xr-simulator-mac-arm/)
  - Someone has tried bridging CrossOver (Windows apps on Mac) OpenXR to OpenXR-OSX — [Nicholas Clooney notes](https://blog.nicholas.clooney.io/notes/openxr-osx-crossover-bridge/), [hello_xr MVP on Quest](https://blog.nicholas.clooney.io/timeline/2026-05-22-published-openxr-osx-hello-xr-quest-mvp/)

**visionOS**
- Fully immersive Metal rendering on visionOS goes through Compositor Services (`CompositorLayer`). MTKView is not supported for immersive apps — [Apple forums #746463](https://developer.apple.com/forums/thread/746463), [Compositor Services docs](https://developer.apple.com/documentation/compositorservices.md)
- macOS spatial streaming to Vision Pro (WWDC25 `RemoteImmersiveSpace`) supports only full and progressive immersion, not mixed. It needs Metal 3/4 rendering, with no RealityKit — [Apple forums #787528](https://developer.apple.com/forums/thread/787528), [WWDC25 session 294](https://developer.apple.com/videos/play/wwdc2025/294/?time=261)
- At first Compositor Services could not enable passthrough. Unity's docs say that since visionOS 2 Metal apps using it can show passthrough — [Apple forums #736108](https://developer.apple.com/forums/thread/736108), [Unity PolySpatial MetalApps](https://docs.unity3d.com/Packages/com.unity.polyspatial.visionos@2.0/manual/MetalApps.html)
- RealityKit content cannot be combined with Compositor Services in one immersive scene — [Apple forums #766237](https://developer.apple.com/forums/thread/766237)

### Inferences
- **Recommended native design:**
  - Put an `XrSession` service in the Rust host behind a cargo feature, using the `openxr` crate with the `static` loader on Windows and `linked` or `static` on Linux. Create wgpu with the Vulkan backend from hal: OpenXR picks the VkInstance, VkPhysicalDevice and VkDevice through `xrCreateVulkanInstanceKHR` and `xrCreateVulkanDeviceKHR`. Wrap each swapchain VkImage with `create_texture_from_hal` and have three.c render one multiview, or two-pass, stereo view into them.
  - XR forces the Vulkan backend on Windows. wgpu's default there is D3D12, and the openxr crate has no wgpu-D3D12 path. Pin the version, because the interop API changes across wgpu releases (v30 signature change, PR #10304).
  - XR Input maps cleanly to OpenXR. Head pose is `xrLocateSpace` (VIEW in LOCAL/STAGE). Controller poses and buttons come from action sets with interaction profiles. Hand joints come from XR_EXT_hand_tracking, which has 26 joints, the same as WebXR's 25 plus palm. Check that joint count against the spec before relying on it.
- **Passthrough/AR:** OpenXR has no single cross-vendor passthrough extension. AR on Quest via Link uses Meta's vendor extensions (XR_FB_passthrough, unverified, training knowledge), and on Monado/SteamVR it depends on the device. AR is best-effort per runtime. The WebXR `immersive-ar` on a Quest browser is the most portable AR face.
- **Windows runtimes (unverified, training knowledge):**
  - SteamVR and Meta Quest Link (Windows-only) are the realistic OpenXR runtimes.
  - Windows Mixed Reality was deprecated in 2023 and removed in Windows 11 24H2, so do not target it.
- **Linux:** Monado, which is conformant (cited), plus SteamVR for Linux and WiVRn/ALVR for Quest streaming (unverified, training knowledge).
- **Raspberry Pi kiosks:** treat XR as out of scope. Pi 5 has Vulkan through Mesa V3DV, but no OpenXR runtime is known to be tested there.
- **macOS: what is truly impossible**
  1. There is no first-party OpenXR runtime from Apple, Valve or Meta. SteamVR's macOS support was dropped years ago (unverified, training knowledge).
  2. No tethered PC-VR hardware path exists. Every 2026 macOS runtime is a video-streaming runtime, so latency is visible.
  3. visionOS has no OpenXR runtime for native apps. Native Vision Pro means a Swift/Metal Compositor Services app or RealityKit, and no OpenXR loader is involved. The only Mac-to-Vision-Pro paths are Apple's RemoteImmersiveSpace (Metal-only, no mixed immersion) or third-party streaming runtimes.
  4. wgpu-on-Metal plus OpenXR would need XR_KHR_metal_enable bindings. Neither the openxr crate nor wgpu ships these (inferred from the crate docs pointing only to Vulkan). Vulkan through MoltenVK on OXRSys is the likelier hack.
- **Quest standalone native:** an Android (aarch64) build of the host against Meta's OpenXR loader is technically the same code path: Vulkan plus openxr plus Android NDK. It is a large separate packaging project (APK, permissions, store), so defer it.
- **Ranked plan:**
  - Ship native XR on Windows and Linux via OpenXR plus Vulkan.
  - On macOS, ship the split flow: the engine runs natively on the Mac, Render 3D's XR view runs in the headset's browser over CLASP, and XR Input poses stream back over CLASP.
  - Optionally document OXRSys or OpenXR OSX as an experimental "works if you install it" path, never a supported one.
  - Make XR Input's "not in a session" an explicit state with a reason ("no OpenXR runtime found" or "runtime found, session not started").

### Gaps
- I did not verify whether the openxr crate 0.23 adds D3D12 or Metal graphics bindings. docs.rs only showed the Vulkan example. Check `openxr/src/graphics/`.
- I did not confirm the current names of wgpu's `Instance::from_hal` and `Adapter::create_device_from_hal` in wgpu v30 or later, or whether `bevy_mod_openxr` has a newer release than 0.4.0.
- I found no source on Stardust XR's current graphics stack, and none on ALVR server support for macOS. My training knowledge says ALVR is Windows and Linux only.
- I found no primary source this session for WMR removal, Quest Link being Windows-only, or Meta's passthrough extension names. They are training knowledge only.
- I did not check OpenXR OSX's or OXRSys's exact extension lists, including XR_EXT_hand_tracking.

## (B) Hosting an LLM agent that edits the running node graph natively: prior art, MCP/rmcp, approval UI, security

### Takeaway
Most creative-tool integrations (TouchDesigner, Blender) put an MCP server inside the tool and let an external agent client (Claude Code, Codex, Cursor) drive it. Approval is usually left to the client, and these servers mostly have no per-change confirmation. LATCH's Agent node is the reverse: the agent loop lives in the flow. Natively, keep the loop in the engine and put an approval broker between the tool calls and the graph mutation. Route approval prompts to whichever UI is attached: the CLASP-connected browser editor, a native window, or a TTY prompt. Deny by default when headless. `rmcp` (the official Rust MCP SDK, 3.12.x) can additionally expose the same graph-editing tools as an MCP server, using MCP elicitation as a standards-based approval round-trip.

### Cited Findings
**TouchDesigner and other prior art**
- Derivative's official **TDMCP** (beta, posted 2026-09-25, v1.1.51, needs TD 2025.33070 or later):
  - It is one .tox that runs an MCP server inside TouchDesigner on localhost, with no separate process.
  - It has 26 tools: inspect networks, read parameters, DATs and errors, profile cook times, sample live CHOP/TOP/SOP/POP/DAT values, render an operator's output to an image, set parameters, and create, wire and edit operators.
  - Tools return structured errors.
  - Derivative calls an MCP endpoint in TD a code-execution service. It is localhost-only by default and requires authentication and HTTPS before serving beyond localhost.
  - No confirmation prompts, read-only mode or undo are described.
  - Derivative says building networks from scratch "has not been our focus", and that an agent cannot judge how a network reads visually.
  - Source: [Derivative TDMCP post](https://derivative.ca/community-post/derivative-tdmcp-mcp-server-touchdesigner-beta/75406)
- Community TouchDesigner MCP servers bridge through a Web Server DAT and offer create, modify and delete nodes, batch creation with connections, and network export as JSON — [touchdesigner-mcp on PyPI](https://pypi.org/project/touchdesigner-mcp/), [8beeeaaat/touchdesigner-mcp](https://mcpservers.org/servers/8beeeaaat/touchdesigner-mcp). Pantani's **tdmcp** has 102+ tools, builds whole networks from plain language, and recommends a bridge token (`TDMCP_BRIDGE_TOKEN`) and disabling exec endpoints on untrusted networks — [github.com/Pantani/tdmcp](https://github.com/Pantani/tdmcp), [forum thread](https://forum.derivative.ca/t/minddesigner-tdmcp-an-mcp-server-that-builds-real-touchdesigner-networks-from-plain-language/993195)

**rmcp**
- `rmcp` is the official Rust MCP SDK. It builds servers that expose tools, resources and prompts, as well as clients. Its built-in transports are stdio and Streamable HTTP. The latest version seen is 3.12.1, which makes the default `chrono` feature optional because of RUSTSEC-2026-0543; `auth` features still pull chrono in — [docs.rs rmcp 3.12.1](https://docs.rs/crate/rmcp/3.12.1)

**MCP elicitation (spec 2025-11-25)**
- Servers send `elicitation/create` to ask the user for input through the client.
- Form mode uses a flat JSON schema of primitives only: string, number, boolean or enum. URL mode is new in 2025-11-25 and is for out-of-band sensitive flows.
- Responses carry `accept`, `decline` or `cancel`.
- Clients MUST show which server is asking, offer decline and cancel, and let users review and modify form responses. Clients SHOULD implement user approval controls and rate limiting.
- Servers MUST NOT request secrets through form mode.
- Source: [MCP spec: Elicitation](https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation)

**Security (prompt injection)**
- The "lethal trifecta" is private data, exposure to untrusted content, and the ability to communicate externally. Willison argues that the only safe answer is to avoid the combination, because vendors will not reliably filter injection — [Simon Willison, 2025-06-16](https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/)
- Meta's "Agents Rule of Two" says an agent should hold at most two of the three in a session, with human approval if all three are needed. Willison called it the best practical advice available — [Willison lethal-trifecta tag](https://simonwillison.net/tags/lethal-trifecta) (secondary summary via search)
- Fowler's article, which is secondary, says rules in system prompts can be overridden by injected text, so approval gates must be enforced outside the model — [martinfowler.com: Agentic AI and Security](https://martinfowler.com/articles/agentic-ai-security.html)

### Inferences
- **Architecture: one tool layer, several transports.** Define the flow-editing tools once in the Rust engine: `list_nodes`, `get_node`, `add_node`, `remove_node`, `connect`, `disconnect`, `set_control`, `read_output` and `snapshot_texture`. Each tool is tagged with its tier, for example read, edit, structural or code.
  - Every mutating call goes through a **ChangeProposal** queue. The proposal holds a diff against the graph: node ids, before and after values, and the tier.
  - An **ApprovalBroker** resolves each proposal. Its sources are, in order: the attached CLASP browser editor, which shows a diff card on the canvas; a native winit/egui dialog when an output window exists; or a TTY prompt when the host is a terminal. With no approver at all, deny.
  - Expose three transports over the same layer: the Agent node's in-flow loop, which calls the OpenAI-compatible HTTP endpoint the host already has; an optional `rmcp` server over stdio or Streamable HTTP so external agents (Claude Code, Codex) can edit a running native flow; and CLASP messages for the browser editor.
  - When an external MCP client drives the flow, use `elicitation/create` form mode (a boolean `approve` plus an optional reason) as the approval round-trip. Do not trust the client to have asked: the engine still enforces its own tier policy, and anything above "edit" also requires approval through LATCH's own UI.
- **Security rules for an agent editing a live flow:**
  1. Treat the flow itself as untrusted input. Node labels, Text/Note nodes, fetched HTTP, OCR and STT outputs that reach the agent's context are prompt-injection vectors.
  2. Keep the existing code-trust rule, and enforce it in the engine, not in the prompt. The agent must not create or enable Code/Shader/Script nodes in a flow that has not been marked trusted. Code-tier changes always require explicit approval, with no "always allow".
  3. Show approvals as concrete diffs, not as the model's prose summary. The summary can be injected; the diff cannot.
  4. Rate-limit and batch approvals, with "approve this batch" covering exactly the listed changes. Expire pending proposals. Every approved change is undoable as a single undo step.
  5. Network-capable nodes (HTTP, CLASP publish, MQTT, OSC) give the agent an exfiltration channel. Adding one, or changing its URL or topic, should be a higher tier (Rule of Two).
  6. Bind the MCP and CLASP control surfaces to localhost by default, and require a token when they listen beyond it, as TDMCP does.
  7. In a headless kiosk run, the Agent node must not mutate the graph unless the flow is trusted and the operator explicitly pre-approved an allowlist of tiers at launch, for example `--agent-approve=read,edit`.
- The fact that TDMCP and similar servers have no per-change approval suggests that LATCH's per-change approval is a differentiator worth keeping in the native host, not a cost to drop.

### Gaps
- I did not fetch the rmcp GitHub repo to confirm that the client side handles `elicitation/create` (needed if the engine is the MCP client) or the server-side elicitation API shape in 3.12.
- I did not research Blender MCP (ahujasid/blender-mcp; training knowledge says it exposes an arbitrary `execute_blender_code` tool), ComfyUI agents, or Zed's agent tool-permission model this session. I have no citations for them.
- I did not look up how MCP clients present elicitation today (Claude Code, Codex) or whether they support it at all.

## (C) In-node texture previews natively: native editor UI options vs streaming previews to the browser, and preview nodes in headless runs

### Takeaway
If a native editor is ever built, egui (via egui-wgpu) is the only mature Rust UI where putting a live wgpu texture in a node body is a documented one-liner: `register_native_texture` / `update_egui_texture_from_wgpu_texture` gives a TextureId for an Image widget. Node-graph crates exist (egui-snarl; the original egui_node_graph is archived, and a maintained fork exists). Until there is a native editor, Texture Display in a split flow means the engine downscales the texture on the GPU, encodes JPEG or WebP at about 10 to 30 fps, and sends it over CLASP only while a browser editor subscribes. In a headless run it should be a no-op. That matches TouchDesigner's pull model, where viewers are what request cooks.

### Cited Findings
**egui**
- `egui_wgpu::Renderer::register_native_texture(device, &TextureView, FilterMode)` returns an egui `TextureId` usable by image widgets. This is the documented route for offscreen wgpu rendering shown inside egui. `update_egui_texture_from_wgpu_texture` rebinds a new wgpu texture to an existing id, which helps on resize. The docs for the version found say the texture must be `Rgba8UnormSrgb`, and signatures changed across versions — [egui-wgpu 0.34.2 renderer.rs](https://docs.rs/egui-wgpu/0.34.2/src/egui_wgpu/renderer.rs.html), [egui-wgpu latest renderer.rs](https://docs.rs/crate/egui-wgpu/latest/source/src/renderer.rs), [older comfy-wgpu usage](https://docs.rs/comfy-wgpu/0.1.0/src/comfy_wgpu/egui_integration.rs.html)
- egui-wgpu also has a `capture.rs` module for framebuffer capture (0.32.3 and later) — [egui-wgpu capture.rs](https://docs.rs/crate/egui-wgpu/latest/source/src/capture.rs)

**Node-graph crates**
- egui-snarl is a typed, serializable node-graph widget for egui. The latest docs seen are 0.5.0 — [docs.rs egui-snarl](https://docs.rs/egui-snarl/), [github zakarumych/egui-snarl](https://www.Github.com/zakarumych/egui-snarl). A December 2025 fork, egui-treeize, targets tree graphs — [lib.rs egui-treeize](https://lib.rs/crates/egui-treeize)
- setzer22/egui_node_graph is archived. A maintained fork, published as `egui_node_graph2`, is on Codeberg, with commits seen through July 2025 — [codeberg alecmiller/egui_node_graph](https://codeberg.org/alecmiller/egui_node_graph), [ecosyste.ms entry](https://awesome.ecosyste.ms/projects/github.com%2Fsetzer22%2Fegui_node_graph)

**How TouchDesigner handles viewers and cooking**
- TouchDesigner cooks a node only when there is both a cook request ("A viewer is looking at the node's data" or a `cook()` call) and a reason (an input cooked or a parameter changed). Nodes feeding data out of TD are considered each frame, and output nodes such as Movie File Out TOP cook every frame — [Derivative: Cook](https://derivative.ca/UserGuide/Cook)
- Perform Mode renders only one specified Window COMP — [Derivative: Perform Mode](https://derivative.ca/UserGuide/Perform_Mode)
- TouchPlayer runs files only in Perform Mode — [Derivative: TouchPlayer](https://derivative.ca/UserGuide/TouchPlayer)
- A forum user says open viewer panes count as demand outside perform mode. That is community, not official — [Derivative forum, search summary](https://forum.derivative.ca/t/stop-cooking-of-an-operator-but-keep-its-output-active/996630)

**vvvv gamma export**
- Exported apps run without the editor; F9 opens the exporter — [vvvv blog 2019](https://vvvv.org/blog/2019/vl-exporting-an-application)
- Since 2022.5, non-Windows exports (including Raspberry Pi) are console apps only, with no GUI — [vvvv 2022.5 previews](https://vvvv.org/blog/2022/vvvv-gamma-2022.5-previews-available-now)

### Inferences
- **Headless semantics:** Texture Display has no outputs and only feeds the editor UI. It should be a **no-op when no viewer subscribes**: it does not read back, does not encode and holds no GPU resources. This is TouchDesigner's pull model, where a viewer is the cook request, and it mirrors Perform Mode/TouchPlayer only rendering the designated output.
  - Implement it as "preview sinks": the node registers a preview channel, and the engine runs the GPU downscale plus encode only while some UI holds a subscription (CLASP subscription count above zero, or a native egui panel visible).
  - Upstream nodes that only feed a Texture Display can be culled from a headless run. Do this only if the engine already does demand-driven culling; otherwise keep evaluation order identical to the browser so behaviour does not diverge.
- **Streaming to the browser editor (split flow):**
  - Downscale on the GPU to the node-body size, about 256 px on the long edge, with a blit or compute pass. Copy to a mapped buffer with `copy_texture_to_buffer` plus async `map_async`, keeping two or three buffers in flight to avoid stalls.
  - Encode JPEG (fast; for example turbojpeg or zune-jpeg encoders) or WebP. Send a CLASP Stream/Param with a binary payload at 10 to 15 fps by default, up to 30 fps on localhost. Drop frames when the socket backs up, keeping only the latest frame.
  - WebRTC (webrtc-rs or a GStreamer pipeline) is only worth it for full-rate, full-size monitoring of output windows, not thumbnails. Thumbnails over the existing CLASP socket are simpler and need no extra signalling.
- **Native editor choice, if built:**
  - egui plus egui-snarl (or egui_node_graph2) is the shortest path. Same-device wgpu textures show up through `register_native_texture` with zero copy, and the renderer must share the engine's wgpu Device. Watch the sRGB format requirement: convert or blit into an Rgba8UnormSrgb view.
  - iced (wgpu-based, `shader` widget), Slint (has wgpu texture import in recent versions) and Dioxus native/Blitz (Vello on wgpu) could also embed textures. None has a mature node-graph widget. These are unverified this session and need checking.
  - A native editor would mean re-implementing the Vue Flow editor, so the browser-editor-over-CLASP route should stay primary.
- **Raspberry Pi kiosks:** never run preview encoding unless a remote editor subscribes, to protect the Pi's GPU and CPU budget.

### Gaps
- I did not verify egui-snarl's 2026 activity or latest version, iced/Slint/Blitz texture-embedding APIs, or how Cables.gl standalone and Nodes.io treat preview nodes on export. No sources were fetched for these.
- I did not confirm whether TouchDesigner viewers cook in Perform Mode. Derivative's Cook page is silent on it.
- I found no documentation on whether vvvv gamma exported apps evaluate preview/tooltip nodes. My training knowledge says vvvv's tooltips and inspektor previews are editor-only and absent in exports, but this is unverified.
