//! Render 3D's draws natively against the app's (docs/agents/plans/N9_3D_2026-12-18.md §2): each
//! reference scene `tests/pixels/three.ts` drew in Chrome with the app's own `ThreeRenderer`,
//! loaded from its description into a store as a replay loads one, drawn by [`Renderer`]'s
//! three.c host as Render 3D draws to its canvas, and compared channel by channel with the
//! texture the app's Render 3D handed on. `LATCH_PIXELS3D` names the directory the page's
//! receiver wrote. Needs a GPU; skipped (said so) without `LATCH_PIXELS3D`.
//!
//! three.c draws r187's node renderer's programs and the app the classic WebGLRenderer's, so a
//! case is held to what those two differ by (§2): within 1 a channel wherever they agree, and a
//! measured share of pixels past that where they don't. Measured 2026-12-28 (Apple M-series,
//! Metal): the edges, where Chrome's and Metal's 4x MSAA cover a pixel differently (0.2 to 0.6%
//! of the frame past 1, mean difference 0.04 to 0.13 levels), and PCF shadow edges. Colours blend
//! as WebGL's do, encoded (three.c's `t3_renderer_set_encoded_blending`); mixed as linear light,
//! as the node renderer does, `splats` was off in a third of the frame, by 9 levels on average.
//! Environment 3D's sky: native draws it into an equirect that three.c's PMREM resamples, where
//! the app renders the cube's faces directly (3% of the frame past 1, 0.7% past 8).
//! `LATCH_PIXELS3D_OUT` writes native's pictures; `LATCH_PIXELS3D_CASE` runs one case.

#![cfg(feature = "gpu")]

use latch_core::gfx::{Gfx, PostEffects, ThreeDraw};
use latch_core::net::Picture;
use latch_core::three::describe::Ids;
use latch_core::three::environment::EnvSettings;
use latch_core::three::{AIM, Three, handle};
use latch_gfx::gpu::Renderer;
use latch_value::Value;
use std::path::PathBuf;

/// A case's limits: the share of pixels (in thousandths) allowed past 1 and past 8 levels in any
/// channel.
struct Held {
    past1: f64,
    past8: f64,
}

/// Each a little above what was measured (in the module's doc).
const CASES: &[(&str, Held)] = &[
    ("default-lights", Held { past1: 3.0, past8: 2.0 }),
    ("torus", Held { past1: 5.5, past8: 4.0 }),
    ("shadows", Held { past1: 6.5, past8: 4.5 }),
    ("group", Held { past1: 5.0, past8: 4.0 }),
    ("aces", Held { past1: 6.0, past8: 4.5 }),
    ("agx", Held { past1: 5.5, past8: 4.0 }),
    ("neutral", Held { past1: 5.5, past8: 4.0 }),
    ("room", Held { past1: 8.0, past8: 3.5 }),
    ("sky", Held { past1: 37.0, past8: 7.0 }),
    ("effects", Held { past1: 15.0, past8: 0.5 }),
    ("glow", Held { past1: 7.5, past8: 7.0 }),
    ("copies", Held { past1: 11.0, past8: 4.8 }),
    // Inside, every texel as Chrome samples it; the plane's edges lie on pixel boundaries, where the two MSAAs split
    // a pixel differently (all of it past 8 is the plane's and the box's outlines).
    ("maps", Held { past1: 7.0, past8: 7.0 }),
    // Lifted as the app lifts it (the latch-three `heightfield` extension: r187's displacement and bump code), the
    // differences on the outline. As a wireframe (`heightwire`, no bump: r187 leaves it out of a wireframe, WebGL
    // doesn't), each row's brightest line pixel as Chrome's, the rest the lines' coverage as in `wireframe`.
    ("heightfield", Held { past1: 4.5, past8: 3.5 }),
    ("heightfield-wire", Held { past1: 110.0, past8: 110.0 }),
    // Environment 3D's HDRI (a small RGBE sky with a bright sun, read by the HDRLoader port):
    // light and background match; the differences are the spheres' outlines.
    ("hdri", Held { past1: 8.5, past8: 4.5 }),
    // Points 3D's look (PointsMaterial, its dot; attenuated and added, fixed and blended, under a
    // pixel): every point where and as large as Chrome's. The dot is an sRGB CanvasTexture,
    // mipmapped and its levels averaged in linear light, and read through an sRGB view, as WebGL 2
    // does.
    ("points", Held { past1: 11.0, past8: 5.0 }),
    // A cloud whose points have their own colours, and one with an alpha each.
    ("colourPoints", Held { past1: 6.0, past8: 6.0 }),
    // Depth to 3D's point cloud (its node's point shader): the picture-coloured sheet as Chrome's;
    // the scattered one differs, because its hash (fract(sin(x) * 43758.5453) at x near 10^5)
    // follows the GPU's sin, which Chrome's GPU gets wrong by up to 0.025 there (measured), so its
    // scatter is that GPU's own and no emulation reproduces it.
    // A fine checker shown small (a floor into the distance, a small card): drawn from the map's
    // mips as WebGL's are (182.85‰ past 1 without them).
    ("mipmaps", Held { past1: 2.5, past8: 2.5 }),
    // Maps wrapping mirrored or each axis its own way, smooth and nearest: the panels' edges alone
    // differ (none of these was drawn while three.c's programs took one wrapping for both axes).
    ("wraps", Held { past1: 0.5, past8: 0.5 }),
    // A glTF's maps (3D Model's textures: a decoded bitmap, `flipY` off): an sRGB map moved and
    // scaled, one turned by glTF's matrix, metal-roughness, occlusion and an emissive map on the
    // second UVs, as Chrome's (426.95‰ past 8 before sRGB maps were read through sRGB views).
    ("gltfMaps", Held { past1: 3.5, past8: 2.5 }),
    // A rigged glTF's meshes (3D Model, Avatar): two posts on one bent skeleton, one swollen by a morph target, each
    // casting its bent shadow (no shadow, 70.62‰ past 8, before three.c's casters took both at once).
    ("skinned", Held { past1: 15.5, past8: 5.5 }),
    // A script's canvas behind the scene (upside down, 866.55‰, before its rows were read bottom
    // first), and a plain light made before a casting one: the box's outline alone.
    ("picture-background", Held { past1: 3.0, past8: 2.0 }),
    ("plain-then-casting", Held { past1: 6.0, past8: 5.0 }),
    // A VRM's toon materials (three-vrm's MToon shader as the `mtoon` extension) under four kinds of lamp, with every
    // map: the differences are outlines and shadow edges alone.
    ("toon", Held { past1: 25.5, past8: 6.5 }),
    // Their outlines, thin dark lines whose edges two MSAAs cover differently,
    // round surfaces speckled by the shadow map in both (an outline casts with its front faces): the same speckle.
    ("toon-outlines", Held { past1: 214.0, past8: 27.0 }),
    ("depthPoints", Held { past1: 10.0, past8: 10.0 }),
    // Splat Galaxy's galaxy (Spark's splat shaders as the `splat` extension): every splat where Chrome's is, in its
    // order, no pixel more than five levels off.
    ("splats", Held { past1: 51.0, past8: 0.5 }),
    // A scan with every degree of spherical harmonics: each splat its colour seen from here.
    ("shinySplats", Held { past1: 155.5, past8: 4.0 }),
    // Spark Fountain's sparks (three.quarks' SpriteBatch): the same particles in the same places.
    ("particles", Held { past1: 2.0, past8: 1.0 }),
    // Every line where Chrome's is, at its colour, but WebGL's lines (ANGLE) and wgpu's (Metal) cover a multisampled
    // pixel differently, and the grid is mostly line edges.
    ("wireframe", Held { past1: 133.0, past8: 131.5 }),
    // A glTF's finishes (clear coat, sheen, iridescence, anisotropy, specular, rough diffuse, a stronger glow) and its
    // glass: the outlines, a few speckles on the brushed metal, and the stripes' edges bent through the clear ball.
    ("finishes", Held { past1: 25.0, past8: 12.5 }),
    ("glass", Held { past1: 20.5, past8: 5.5 }),
    // The maps that shape those finishes, each on a ball of its own, a third of them on the second UVs, and glass that
    // splits its colours.
    ("finishMaps", Held { past1: 34.0, past8: 14.0 }),
    ("specularMap", Held { past1: 3.5, past8: 2.0 }),
    // Glass with nothing behind part of it (half-transparent white shows through, as in WebGL), and a translucent pane
    // before it, tone mapped: outlines.
    ("glassClear", Held { past1: 14.0, past8: 8.0 }),
    // Its lights, each aimed along its own -Z by a target that is its child, one under a turned node: outlines alone.
    ("gltfLights", Held { past1: 3.5, past8: 3.0 }),
    // Models from three.js's OBJ, FBX and USD loaders: outlines and lines; on the FBX's bumpy side, most pixels two
    // levels off (a bump map's slopes are differences between neighbouring pixels); on the stage,
    // outlines.
    ("objModel", Held { past1: 4.5, past8: 4.5 }),
    ("fbxModel", Held { past1: 96.0, past8: 4.5 }),
    ("usdModel", Held { past1: 20.5, past8: 3.0 }),
    // Transparent double-sided materials in two passes and in one, a normal map seen from behind, and a bump map:
    // outlines, and the faces' edges where they cross.
    ("twoSided", Held { past1: 23.5, past8: 13.5 }),
    // Light maps, and toon steps from a gradient map: outlines.
    ("bakedAndToon", Held { past1: 14.0, past8: 9.5 }),
    // Render 3D's ambient occlusion: the speckle along the corners is the denoise's noise, random each time in
    // three.js (two runs of the app differ by as much: 100.46‰ past 1, 8.85‰ past 8, mean 0.53). Through a flat
    // camera, then depth of field, which blurs it.
    ("occlusion", Held { past1: 115.0, past8: 11.0 }),
    ("occlusionFlat", Held { past1: 100.0, past8: 3.0 }),
    // Its depth's picture: no pixel more than a level apart.
    ("depth", Held { past1: 0.5, past8: 0.1 }),
    ("depthFlat", Held { past1: 0.5, past8: 0.1 }),
    ("clear", Held { past1: 2.0, past8: 2.0 }),
];

/// Render 3D's effects as `readPostFx` reads the case's controls (`fx`), numbers as given.
fn post_effects(json: &serde_json::Value) -> Option<PostEffects> {
    let fx = json.get("fx").filter(|f| f.is_object())?;
    let on = |k: &str| fx[k].as_bool() == Some(true);
    let n = |k: &str| fx[k].as_f64().unwrap();
    let or = |k: &str, default: f64| fx[k].as_f64().unwrap_or(default);
    let (w, h) = (json["size"][0].as_f64().unwrap(), json["size"][1].as_f64().unwrap());
    Some(PostEffects {
        size: [Value::Num(w), Value::Num(h)],
        ao: on("ao").then(|| [or("aoRadius", 0.5), or("aoIntensity", 1.0)]),
        dof: on("dof").then(|| [n("focus"), n("aperture") / 1000.0, n("maxBlur"), w / h]),
        bloom: on("bloom").then(|| [n("bloomStrength"), n("bloomRadius"), n("bloomThreshold")]),
        vignette: on("vignette").then(|| n("vignetteAmount")),
    })
}

/// A light with a child aims at it, as a glTF's do: a description has only where the target is.
fn aim_lights(three: &mut Three, id: u32) {
    let item = three.get(id).expect("an object of the scene");
    let (children, light) = (item.children.clone(), item.kind.ends_with("Light"));
    if light
        && let Some(target) = children.first()
        && let Some(item) = three.get_mut(id)
    {
        item.set(AIM, handle(*target));
    }
    for c in children {
        aim_lights(three, c);
    }
}

fn tagged(j: &serde_json::Value) -> Value {
    latch_value::tagged::decode(j).expect("a tagged value")
}

#[test]
fn render_3d_matches_the_app() {
    let Some(dir) = std::env::var_os("LATCH_PIXELS3D").map(PathBuf::from) else {
        eprintln!("LATCH_PIXELS3D unset: the 3D pixel check skipped (tests/pixels/three.ts writes it)");
        return;
    };
    let mut r = Renderer::default();
    let mut failed = Vec::new();
    let only = std::env::var("LATCH_PIXELS3D_CASE").ok();
    if let Some(o) = &only {
        assert!(CASES.iter().any(|(name, _)| name == o), "no case is called {o}");
    }
    for (name, held) in CASES {
        if only.as_deref().is_some_and(|o| o != *name) {
            continue;
        }
        let json: serde_json::Value =
            serde_json::from_slice(&std::fs::read(dir.join(format!("{name}.json"))).expect("the case's json")).unwrap();
        let expected = std::fs::read(dir.join(format!("{name}.rgba"))).expect("the case's pixels");
        // A picture on a wire the scene's textures show, as the renderer's texture `px-<name>`.
        if let Some([w, h]) =
            json["picture"].as_array().map(|s| [s[0].as_u64().unwrap() as u32, s[1].as_u64().unwrap() as u32])
        {
            let rgba = std::fs::read(dir.join(format!("{name}.picture.rgba"))).expect("the case's picture");
            r.upload(&format!("px-{name}"), w, h, &rgba);
            // And as a glTF's decoded bitmap (`bitmap#1`): rows top first.
            let row = w as usize * 4;
            let top: Vec<u8> = rgba.chunks(row).rev().flatten().copied().collect();
            Gfx::bitmap_pixels(&mut r, 1, w, h, top.clone());
            // And as an `<img>` (`image#1`).
            Gfx::picture_pixels(&mut r, 1, w, h, top);
            Gfx::picture_shown(&mut r, &Picture { n: 1, width: w, height: h });
        }
        let mut three = Three::default();
        let mut ids = Ids::default();
        let scene = three.load(&tagged(&json["scene"]), &mut ids).expect("the scene");
        let camera = three.load(&tagged(&json["camera"]), &mut ids).expect("the camera");
        aim_lights(&mut three, scene);
        // Environment 3D's controls, applied as the node applies them, through this host.
        if let Some(env) = json.get("env").filter(|e| e.is_object()) {
            let get = |id: &str| env.get(id).map_or(Value::Undefined, tagged);
            let s = EnvSettings::read(get, &Value::Undefined);
            // An HDRI's file is the case's `<name>.hdr`, whatever its URL.
            let hdr = std::fs::read(dir.join(format!("{name}.hdr"))).ok();
            if let Some(bytes) = hdr.clone() {
                r.set_fetch(std::sync::Arc::new(move |_: &str| Ok(bytes.clone())));
            }
            three.environment_apply("px", scene, &s, 0.0, Some(&mut r));
            // It loads in the background: applied again until it has landed and been built.
            for _ in 0..200 {
                if hdr.is_none() || three.environment_apply("px", scene, &s, 0.0, Some(&mut r)).0 != "loading" {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
        }
        let size = [tagged(&json["size"][0]), tagged(&json["size"][1])];
        let draw = ThreeDraw {
            three: &three,
            scene,
            camera,
            asked: size.clone(),
            size,
            tone_mapping: json["toneMapping"].as_f64().unwrap(),
            exposure: json["exposure"].as_f64().unwrap(),
            effects: post_effects(&json),
            depth: json["depth"].as_f64(),
            owner: "px",
        };
        let Some((picture, depth)) = r.three_render(&draw) else {
            eprintln!("no GPU adapter: the 3D pixel check skipped");
            return;
        };
        let texture = depth.unwrap_or(picture);
        let (_, _, got) = r.read(&texture).expect("the draw's pixels");
        if let Ok(out) = std::env::var("LATCH_PIXELS3D_OUT") {
            std::fs::write(PathBuf::from(out).join(format!("{name}.rgba")), &got).unwrap();
        }
        assert_eq!(got.len(), expected.len(), "{name}: size");
        let (mut over1, mut over8, mut max, mut sum) = (0usize, 0usize, 0u8, 0u64);
        for (a, b) in got.chunks(4).zip(expected.chunks(4)) {
            let d = (0..4).map(|c| a[c].abs_diff(b[c])).max().unwrap();
            over1 += usize::from(d > 1);
            over8 += usize::from(d > 8);
            max = max.max(d);
            sum += u64::from(d);
        }
        let n = (got.len() / 4) as f64;
        let (p1, p8) = (over1 as f64 * 1000.0 / n, over8 as f64 * 1000.0 / n);
        eprintln!(
            "{name:16} past 1: {over1:6} ({p1:6.2}‰)  past 8: {over8:6} ({p8:6.2}‰)  max {max:3}  mean {:.3}",
            sum as f64 / n
        );
        if p1 > held.past1 || p8 > held.past8 {
            failed.push(format!(
                "{name}: {p1:.2}‰ past 1 (held to {}), {p8:.2}‰ past 8 (held to {})",
                held.past1, held.past8
            ));
        }
    }
    assert!(failed.is_empty(), "{}", failed.join("\n"));
}
