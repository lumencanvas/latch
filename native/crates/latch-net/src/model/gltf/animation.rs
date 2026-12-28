//! The clips: each animation's channels as three's tracks.

use super::{Parser, def, field, index, list, obj, object_name, text};
use latch_core::three::Three;
use latch_core::three::animation::{Clip, Interpolation, Track, TrackKind, TrackValues};
use latch_value::Value;

impl<'a> Parser<'a> {
    /// `loadAnimation(i)`.
    pub(super) fn animation(&mut self, three: &mut Three, a: usize) -> Result<Clip, String> {
        let ad = def(self.doc, "animations", a)?;
        let name = match text(field(ad, "name")).filter(|s| !s.is_empty()) {
            Some(s) => s.to_owned(),
            None => format!("animation_{a}"),
        };
        let samplers = list(field(ad, "samplers"));
        let mut tracks = Vec::new();
        for ch in list(field(ad, "channels")) {
            let Some(ch) = obj(ch) else { continue };
            let Some(target) = obj(field(ch, "target")) else { continue };
            if matches!(field(target, "node"), Value::Undefined) {
                continue;
            }
            let node = self.node(three, index(field(target, "node")).ok_or("a channel's node isn't one")?)?;
            let sampler = index(field(ch, "sampler")).and_then(|s| samplers.get(s)).and_then(obj).ok_or("a sampler")?;
            let input = self.accessor(index(field(sampler, "input")).ok_or("a sampler's input isn't one")?)?;
            let output = self.accessor(index(field(sampler, "output")).ok_or("a sampler's output isn't one")?)?;
            let property = match text(field(target, "path")) {
                Some("translation") => "position",
                Some("rotation") => "quaternion",
                Some("scale") => "scale",
                Some("weights") => "morphTargetInfluences",
                _ => "undefined",
            };
            // A weights track goes to the node if it has morph targets, and to a group's meshes
            // that do (a mesh of several primitives).
            let targets: Vec<String> = if property == "morphTargetInfluences" {
                let has = |three: &Three, o: u32| {
                    three.get(o).is_some_and(|it| it.props.contains_key("morphTargetInfluences"))
                };
                let mut morphed = Vec::new();
                if has(three, node) {
                    morphed.push(node);
                }
                if three.get(node).is_some_and(|it| it.kind == "Group") {
                    for c in three.get(node).map(|it| it.children.clone()).unwrap_or_default() {
                        if has(three, c) {
                            morphed.push(c);
                        }
                    }
                }
                morphed.into_iter().map(|o| object_name(three, self.file, o)).collect()
            } else {
                vec![object_name(three, self.file, node)]
            };
            let kind = match property {
                "morphTargetInfluences" => TrackKind::Number,
                "quaternion" => TrackKind::Quaternion,
                "position" | "scale" => TrackKind::Vector,
                _ if self.attrs.attrs[output].item_size == 1 => TrackKind::Number,
                _ => TrackKind::Vector,
            };
            let interpolation = match text(field(sampler, "interpolation")) {
                Some("STEP") => Interpolation::Discrete,
                Some("CUBICSPLINE") => Interpolation::GltfCubic,
                _ => Interpolation::Linear,
            };
            // `_getArrayFromAccessor`: a normalized one scaled into a Float32Array.
            let out = self.attrs.array(output);
            let values: Vec<f32> = if self.attrs.attrs[output].normalized {
                let scale = out.comp.normalized_scale()?;
                out.values.iter().map(|v| (v * scale) as f32).collect()
            } else {
                out.values.iter().map(|v| *v as f32).collect()
            };
            let times: Vec<f32> = self.attrs.array(input).values.iter().map(|v| *v as f32).collect();
            for t in targets {
                let track = format!("{t}.{property}");
                if times.is_empty() {
                    return Err(format!("THREE.KeyframeTrack: no keyframes in track named {track}"));
                }
                tracks.push(Track {
                    name: track,
                    kind,
                    interpolation,
                    times: times.clone(),
                    values: TrackValues::Numbers(values.clone()),
                });
            }
        }
        Ok(Clip::new(name, tracks))
    }
}
