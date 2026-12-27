//! `MToonMaterial.update(delta)`: the textures it scrolls and turns. (What else it does there is
//! copying its fields into the shader's uniforms, which whoever draws it reads for themselves.)

use crate::three::Three;
use latch_value::Value;
use latch_value::number::to_number;

const MOVES: [(&str, &str); 3] = [
    ("uvAnimationScrollXOffset", "uvAnimationScrollXSpeedFactor"),
    ("uvAnimationScrollYOffset", "uvAnimationScrollYSpeedFactor"),
    ("uvAnimationRotationPhase", "uvAnimationRotationSpeedFactor"),
];

/// A material that doesn't move is left alone.
pub fn update(three: &mut Three, material: u32, delta: f64) {
    for (at, speed) in MOVES {
        let Some(item) = three.get(material) else { return };
        let speed = to_number(item.get(speed));
        if speed == 0.0 {
            continue;
        }
        let v = to_number(item.get(at)) + delta * speed;
        if let Some(item) = three.get_mut(material) {
            item.set(at, Value::Num(v));
        }
    }
}
