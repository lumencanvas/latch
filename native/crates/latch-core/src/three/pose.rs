//! `services/visual/poseLayer.ts`: what nodes add to a pose (Look At's turn) taken off before
//! they add again next frame, but only where no one has posed the bone since. One record per bone,
//! shared by every node adding to it; each node's layer, the bones it touched, for its release.

use super::math::Quat;
use std::collections::HashMap;

#[derive(Debug, Clone)]
struct Record {
    /// The frame this bone was last taken back to its pose.
    frame: u64,
    /// The pose under this frame's additions.
    under: Quat,
    /// What the additions left on it, last time one finished.
    left: Option<Quat>,
}

#[derive(Debug, Default)]
pub struct Poses {
    /// `frame`, counted by the lifecycle's `beginFrame`.
    frame: u64,
    records: HashMap<u32, Record>,
    /// Each node's `PoseLayer`: the bones it touched, in the order it first did.
    layers: HashMap<String, Vec<u32>>,
}

/// `Quaternion.equals`: each part `===`.
fn same(a: &Quat, b: &Quat) -> bool {
    a.iter().zip(b).all(|(x, y)| x == y)
}

fn finite(q: &Quat) -> bool {
    q.iter().all(|x| x.is_finite())
}

impl Poses {
    pub fn begin_frame(&mut self) {
        self.frame += 1;
    }

    /// `layer.begin(bones)`: `beginAdding`, the bones noted as the node's. `quat` reads and
    /// `set` writes a bone's quaternion.
    pub fn begin(&mut self, node: &str, bones: &[u32], quat: impl Fn(u32) -> Quat, mut set: impl FnMut(u32, Quat)) {
        for &b in bones {
            let q = quat(b);
            match self.records.get_mut(&b) {
                None => {
                    self.records.insert(b, Record { frame: self.frame, under: q, left: None });
                }
                Some(r) if r.frame == self.frame => {}
                Some(r) => {
                    let now = match r.left {
                        Some(left) if same(&q, &left) => {
                            set(b, r.under);
                            r.under
                        }
                        _ => q,
                    };
                    r.under = now;
                    r.frame = self.frame;
                }
            }
            let touched = self.layers.entry(node.to_owned()).or_default();
            if !touched.contains(&b) {
                touched.push(b);
            }
        }
    }

    /// `layer.end(bones)`: `endAdding`. A bone the additions left not finite goes back to the pose
    /// under them (NaN never equals itself, so it would never be taken off).
    pub fn end(&mut self, bones: &[u32], quat: impl Fn(u32) -> Quat, mut set: impl FnMut(u32, Quat)) {
        for &b in bones {
            let Some(r) = self.records.get_mut(&b) else { continue };
            let mut q = quat(b);
            if !finite(&q) && finite(&r.under) {
                set(b, r.under);
                q = r.under;
            }
            r.left = Some(q);
        }
    }

    /// `layer.release()`: `releaseAdding` over the bones `node` touched, each put back to the pose
    /// under the additions if it still holds them.
    pub fn release(&mut self, node: &str, quat: impl Fn(u32) -> Quat, mut set: impl FnMut(u32, Quat)) {
        for b in self.layers.remove(node).unwrap_or_default() {
            if let Some(r) = self.records.remove(&b)
                && let Some(left) = r.left
                && same(&quat(b), &left)
            {
                set(b, r.under);
            }
        }
    }

    /// The nodes with a layer.
    pub fn nodes(&self) -> Vec<String> {
        self.layers.keys().cloned().collect()
    }
}
