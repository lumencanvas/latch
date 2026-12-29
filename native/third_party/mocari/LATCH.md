# Mocari in LATCH

[Mocari](https://github.com/Eatgrapes/Mocari) (MIT, `LICENSE`) is an open runtime and renderer
for Live2D Cubism models. `latch-host-live2d` draws the Live2D node with it when LATCH runs
natively.

## Why Mocari, and why vendored

The browser draws Live2D with Live2D's Cubism Core and Web Framework. Their licences don't allow
a port. The Live2D Open Software License §5.1 forbids porting or translating the Framework, and
§5.7 forbids using a derivative of it with software that competes with it. Core is a closed
binary. Mocari is a clean-room runtime that covers the whole stack: the `.moc3` reader,
deformers, motions, expressions, physics, pose, and a wgpu renderer.

It is vendored for two reasons. Its release is built on wgpu 29 and LATCH is on wgpu 31. LATCH
also needs a few rendering changes to match the browser's picture.

## Origin

- Release: `mocari` 0.4.3 from crates.io, sha256
  `9efa6757e0c91e908a31c2a41b2e5ea13bd9b290a1a8aaa5dd2a4fdec5129619`.
- `src/` is identical to git `5037e7182c66f3717deedc81f0202c759110218c`, before LATCH's changes.
- `Cargo.toml` is LATCH's own. It has the release's dependencies, with wgpu at 31 and optional
  behind `wgpu`. The release's `noop` feature, dev-dependencies, examples and tests are dropped.
- `rustfmt.toml` turns formatting off. The workspace's `cargo fmt --all` reaches path
  dependencies even when they are excluded from the workspace, and it would otherwise rewrite
  every file.

## LATCH's changes (`LATCH.patch`)

Each one is marked `LATCH:` in the source, except the two wgpu 31 renames.

1. **wgpu 31.** `TextureDescriptor` gained `texture_binding_view_dimension`, so it is set to
   `None` in three places. `TextureFormat::is_srgb` is gone, so the swapchain-format pick uses
   `remove_srgb_suffix() == format` instead.
2. **Premultiplied textures** (`live2d.wgsl`, `live2d_masked.wgsl`). The browser uploads a
   model's textures premultiplied and blends them as such. Mocari takes straight alpha and
   premultiplies in the shader, so its filtered edges picked up the colour of transparent
   texels. The shaders now take premultiplied texels, and the screen colour is scaled by alpha
   as Cubism's shader scales it.
3. **Mipmaps.** The browser calls `generateMipmap` and samples between levels. The texture
   sampler's mipmap filter is now `Linear`, and `WgpuLive2dRenderer::create_rgba8_texture_levels`
   uploads a mip chain the host builds.

Against Chrome's picture of Natori, with the same drive and no blink, breath or idle, the
change took the mean channel difference from about 1.1 to about 0.06 in 255. Pixels more than
8 off fell from about 4.5% to about 0.2%. What remains sits on edges, where the browser's
canvas is antialiased and this one isn't. The ignored test
`crates/latch-host-live2d/tests/picture.rs` makes this comparison.

## Updating

1. Download the new release's `.crate` from crates.io, check its sha256, and unpack it.
2. Replace `src/`, `LICENSE` and `README.md` with the release's.
3. Apply `LATCH.patch` (`patch -p1 < LATCH.patch`, from this folder) and fix what no
   longer applies. Some changes may be upstream by then.
4. Bring `Cargo.toml`'s dependencies in line with the release's, keeping the workspace's wgpu.
5. Regenerate `LATCH.patch`, and update the release and checksum here and in `Cargo.toml`.
6. Run `latch-host-live2d`'s tests, including the ignored picture test against Chrome.
