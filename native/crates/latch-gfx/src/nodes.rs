//! The nodes that render one effect preset (`makeImageFxExecutor(id)`, or `runImageFx(ctx,
//! preset)` in the node's own file): the `image-fx-*` effects, the texture generators and Edge
//! Blend. Color Map picks its colours first.

use crate::fx::{FxState, run_image_fx};
use crate::presets::{self, Preset};
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::object::inherited;
use std::sync::LazyLock;

/// Each node: its id, its preset, and whether it runs it as a generator (`asGenerator`).
const FX: &[(&str, &str, bool)] = &[
    ("image-fx-chroma-key", "chroma-key", false),
    ("image-fx-crop", "crop", false),
    ("image-fx-crt", "crt", false),
    ("image-fx-dither", "dither", false),
    ("image-fx-edges", "edge-detect", false),
    ("image-fx-emboss", "emboss", false),
    ("image-fx-film-grain", "film-grain", false),
    ("image-fx-glitch", "glitch", false),
    ("image-fx-glow", "glow", false),
    ("image-fx-kaleidoscope", "kaleidoscope", false),
    ("image-fx-lens", "lens", false),
    ("image-fx-levels", "levels", false),
    ("image-fx-luma-key", "luma-key", false),
    ("image-fx-mirror", "mirror", false),
    ("image-fx-normal-map", "normal-map", false),
    ("image-fx-painterly", "painterly", false),
    ("image-fx-pixelate", "pixelate", false),
    ("image-fx-posterize", "posterize", false),
    ("image-fx-rgb-shift", "chromatic-aberration", false),
    ("image-fx-scanlines", "scanlines", false),
    ("image-fx-threshold", "threshold", false),
    ("image-fx-tile", "tile", false),
    ("image-fx-tilt-shift", "tilt-shift", false),
    ("image-fx-zoom-blur", "zoom-blur", false),
    ("gradient-texture", "gradient", true),
    ("noise-texture", "noise", true),
    ("shape-texture", "shape-texture", false),
    ("test-pattern", "test-pattern", false),
    ("edge-blend", "edge-blend", false),
];

/// The presets the nodes run, `asGenerator` applied, in [`FX`]'s order.
static RUN: LazyLock<Vec<Preset>> = LazyLock::new(|| {
    FX.iter()
        .map(|(_, id, generator)| {
            let mut p = presets::get(id).unwrap_or_else(|| panic!("no preset '{id}'")).clone();
            p.generator |= *generator;
            p
        })
        .collect()
});

/// Node `FX[P]`.
#[derive(Default)]
pub struct Fx<const P: usize> {
    state: FxState,
}

impl<const P: usize> Node for Fx<P> {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let controls = ctx.controls;
        Ok(run_image_fx(ctx, &RUN[P], &mut self.state, controls))
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.state.dispose(net.gfx());
    }
}

/// Color Ramp's palettes (`PALETTES` in `packages/engine-ts/src/nodes/visual/color-ramp.ts`).
const PALETTES: &[(&str, &[[f64; 3]])] = &[
    ("viridis", &[[0.27, 0.0, 0.33], [0.23, 0.32, 0.55], [0.13, 0.57, 0.55], [0.37, 0.79, 0.38], [0.99, 0.91, 0.15]]),
    (
        "rainbow",
        &[
            [1.0, 0.0, 0.0],
            [1.0, 1.0, 0.0],
            [0.0, 1.0, 0.0],
            [0.0, 1.0, 1.0],
            [0.0, 0.0, 1.0],
            [1.0, 0.0, 1.0],
            [1.0, 0.0, 0.0],
        ],
    ),
    ("heat", &[[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [1.0, 1.0, 0.0], [1.0, 1.0, 1.0]]),
    ("fire", &[[0.0, 0.0, 0.0], [0.5, 0.0, 0.0], [1.0, 0.3, 0.0], [1.0, 0.8, 0.1], [1.0, 1.0, 0.85]]),
    ("ice", &[[0.0, 0.0, 0.1], [0.0, 0.3, 0.8], [0.0, 0.8, 1.0], [0.85, 1.0, 1.0]]),
    ("cool", &[[0.0, 1.0, 1.0], [1.0, 0.0, 1.0]]),
    ("grayscale", &[[0.0, 0.0, 0.0], [1.0, 1.0, 1.0]]),
];

/// Color Map: a named palette's stops as its colours, else Custom's.
#[derive(Default)]
pub struct ColorMap {
    state: FxState,
}

static COLOR_MAP: LazyLock<&'static Preset> = LazyLock::new(|| presets::get("color-map").expect("color-map"));

impl Node for ColorMap {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let palette = ctx.str("palette", "viridis");
        // `PALETTES[palette]`: an own palette, or what a plain object inherits (a function, the
        // prototype: there, but no list of colours).
        let stops = match PALETTES.iter().find(|(k, _)| *k == palette) {
            Some((_, stops)) => Some(Value::array(
                stops.iter().map(|c| Value::array(c.iter().map(|x| Value::Num(*x)).collect())).collect(),
            )),
            None => inherited(&palette).map(|_| Value::Opaque("Function".into())),
        };
        let Some(stops) = stops else {
            let controls = ctx.controls;
            return Ok(run_image_fx(ctx, &COLOR_MAP, &mut self.state, controls));
        };
        let mut controls = ctx.controls.clone();
        controls.insert("u_colors".into(), stops);
        Ok(run_image_fx(ctx, &COLOR_MAP, &mut self.state, &controls))
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.state.dispose(net.gfx());
    }
}

pub const NODES: &[Ported] = &[
    Ported::new::<Fx<0>>(FX[0].0),
    Ported::new::<Fx<1>>(FX[1].0),
    Ported::new::<Fx<2>>(FX[2].0),
    Ported::new::<Fx<3>>(FX[3].0),
    Ported::new::<Fx<4>>(FX[4].0),
    Ported::new::<Fx<5>>(FX[5].0),
    Ported::new::<Fx<6>>(FX[6].0),
    Ported::new::<Fx<7>>(FX[7].0),
    Ported::new::<Fx<8>>(FX[8].0),
    Ported::new::<Fx<9>>(FX[9].0),
    Ported::new::<Fx<10>>(FX[10].0),
    Ported::new::<Fx<11>>(FX[11].0),
    Ported::new::<Fx<12>>(FX[12].0),
    Ported::new::<Fx<13>>(FX[13].0),
    Ported::new::<Fx<14>>(FX[14].0),
    Ported::new::<Fx<15>>(FX[15].0),
    Ported::new::<Fx<16>>(FX[16].0),
    Ported::new::<Fx<17>>(FX[17].0),
    Ported::new::<Fx<18>>(FX[18].0),
    Ported::new::<Fx<19>>(FX[19].0),
    Ported::new::<Fx<20>>(FX[20].0),
    Ported::new::<Fx<21>>(FX[21].0),
    Ported::new::<Fx<22>>(FX[22].0),
    Ported::new::<Fx<23>>(FX[23].0),
    Ported::new::<Fx<24>>(FX[24].0),
    Ported::new::<Fx<25>>(FX[25].0),
    Ported::new::<Fx<26>>(FX[26].0),
    Ported::new::<Fx<27>>(FX[27].0),
    Ported::new::<Fx<28>>(FX[28].0),
    Ported::new::<ColorMap>("image-fx-color-map"),
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_node_per_entry_each_with_its_preset() {
        assert_eq!(NODES.len(), FX.len() + 1);
        for (i, (id, _, _)) in FX.iter().enumerate() {
            assert_eq!(NODES[i].id, *id);
        }
        assert_eq!(RUN.len(), FX.len());
    }
}
