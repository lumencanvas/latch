//! The live avatars, and what the nodes say to them (services/visual/avatars.ts).

use super::Vrm;
use super::humanoid::HUMAN_BONES;
use super::matrices::{Matrices, set_quat};
use crate::three::math::{Quat, V3};
use crate::three::{Three, id_of};
use latch_value::Value;
use latch_value::number::{js_max, js_min};
use std::collections::HashMap;

/// Where an avatar was loaded from: the URL fetched and the name it was told by (`handle.source`).
pub type Source = Option<(String, Option<String>)>;

/// A live avatar (`AvatarHandle`): what the nodes pose, whoever runs it.
#[derive(Debug)]
pub struct Avatar {
    /// Its root object.
    pub root: u32,
    /// The body-aligned skeleton every node poses: each humanoid bone it has.
    pub bones: HashMap<&'static str, u32>,
    pub source: Source,
    body: Body,
}

/// What runs an avatar.
#[derive(Debug)]
enum Body {
    /// Here, with the seconds since the last frame its node gave.
    Ours(Box<Vrm>, f64),
    /// The host (a page's three-vrm): what the nodes say to it is in [`Avatars::cues`].
    Hosts,
}

/// What a node said to an avatar the host runs.
#[derive(Debug, Clone, PartialEq)]
pub enum Cue {
    /// `expressions.setValue(name, weight)`.
    Express(String, f64),
    /// The seconds since the last frame (`handle.dt`).
    Pace(f64),
    /// Its parts as the file had them, but for the ones this names (Hide Parts).
    Hide(String),
}

/// The live avatars (services/visual/avatars.ts): by their root object, in the order registered,
/// each updated once a frame.
#[derive(Debug, Default)]
pub struct Avatars {
    pub live: Vec<Avatar>,
    /// Each Avatar node's avatar, by its root.
    pub by_node: HashMap<String, u32>,
    /// What each node that adds to an avatar's pose (Alive) puts back when it goes.
    pub releases: HashMap<String, Release>,
    pub matrices: Matrices,
    frame: u64,
    updated_in: Option<u64>,
    /// What was said this frame to those the host runs, and how much was before it.
    cues: Vec<(u32, Cue)>,
    cues_before: usize,
}

impl Avatars {
    /// `beginFrame`: a new frame.
    pub fn begin_frame(&mut self) {
        self.frame += 1;
        self.cues_before += self.cues.len();
        self.cues.clear();
    }

    /// What was said to the avatars the host runs since `told` of it was passed on, in order, and how
    /// much there is now.
    pub fn cues(&self, told: usize) -> (&[(u32, Cue)], usize) {
        let now = self.cues_before + self.cues.len();
        (&self.cues[told.saturating_sub(self.cues_before).min(self.cues.len())..], now)
    }

    /// The avatar whose root is `root` (`avatarOf`).
    pub fn of(&mut self, root: &Value) -> Option<&mut Avatar> {
        let id = id_of(root)?;
        self.live.iter_mut().find(|a| a.root == id)
    }

    /// `registerAvatar`, of one that runs here.
    pub fn register(&mut self, vrm: Vrm, source: Source) {
        let (root, bones) = (vrm.scene, vrm.humanoid.normalized.clone());
        self.live.push(Avatar { root, bones, source, body: Body::Ours(Box::new(vrm), 1.0 / 60.0) });
    }

    /// `registerAvatar`, of one the host runs. `bones`: by VRM's names.
    pub fn register_hosts(&mut self, root: u32, bones: &[(String, u32)], source: Source) {
        let bones =
            HUMAN_BONES.iter().filter_map(|n| bones.iter().find(|(b, _)| b == n).map(|(_, id)| (*n, *id))).collect();
        self.unregister(root);
        self.live.push(Avatar { root, bones, source, body: Body::Hosts });
    }

    /// Whether the host runs this one.
    pub fn hosts(&self, root: u32) -> bool {
        self.live.iter().any(|a| a.root == root && matches!(a.body, Body::Hosts))
    }

    /// Those the host runs, by their roots.
    pub fn hosted(&self) -> Vec<u32> {
        self.live.iter().filter(|a| matches!(a.body, Body::Hosts)).map(|a| a.root).collect()
    }

    /// `avatar.expressions.setValue(name, weight)`, which keeps it in 0 to 1.
    pub fn express(&mut self, root: u32, name: &str, weight: f64) {
        let weight = js_max(0.0, js_min(1.0, weight));
        match self.live.iter_mut().find(|a| a.root == root).map(|a| &mut a.body) {
            Some(Body::Ours(vrm, _)) => {
                if let Some(m) = vrm.expressions.as_mut() {
                    m.set_value(name, weight);
                }
            }
            Some(Body::Hosts) => self.cues.push((root, Cue::Express(name.to_owned(), weight))),
            None => {}
        }
    }

    /// `handle.dt = dt`.
    pub fn pace(&mut self, root: u32, dt: f64) {
        match self.live.iter_mut().find(|a| a.root == root).map(|a| &mut a.body) {
            Some(Body::Ours(_, d)) => *d = dt,
            Some(Body::Hosts) => self.cues.push((root, Cue::Pace(dt))),
            None => {}
        }
    }

    /// Hide Parts, on an avatar the host runs.
    pub fn hide(&mut self, root: u32, names: &str) {
        self.cues.push((root, Cue::Hide(names.to_owned())));
    }

    /// `unregisterAvatar`: the avatar out of the table, handed back to be freed.
    pub fn unregister(&mut self, root: u32) -> Option<Avatar> {
        let i = self.live.iter().position(|a| a.root == root)?;
        Some(self.live.remove(i))
    }
}

/// What an adder puts back when it goes (Alive's `release`): its pose layer taken off, the arms
/// it lowered back to their rest, and every expression its face wrote back to 0.
#[derive(Debug, Clone, Default)]
pub struct Release {
    /// The avatar's root.
    pub root: u32,
    pub arms: Vec<(u32, Quat)>,
    /// Positions to put back (Motion's hips).
    pub positions: Vec<(u32, V3)>,
    pub written: Vec<String>,
}

impl Three {
    /// An adder's `release` (see [`Release`]).
    pub fn release_adder(&mut self, node: &str) {
        self.pose_release(node);
        let Some(r) = self.avatars.releases.remove(node) else { return };
        for (bone, q) in r.arms {
            set_quat(self, bone, q);
        }
        for (bone, p) in r.positions {
            if let Some(item) = self.get_mut(bone) {
                item.set_nums("position", &p);
            }
        }
        for name in &r.written {
            self.avatars.express(r.root, name, 0.0);
        }
    }

    /// `unregisterAvatar(h)` and `h.avatar.dispose()`: out of the table, its objects freed.
    pub fn release_avatar(&mut self, root: u32) {
        self.avatars.unregister(root);
        let mut ids = Vec::new();
        let mut stack = vec![root];
        while let Some(o) = stack.pop() {
            let Some(item) = self.get(o) else { continue };
            ids.push(o);
            stack.extend(item.children.iter().copied());
        }
        self.avatars.matrices.forget(&ids);
        self.free_model(root);
    }

    /// What `WebGLRenderer.render` does first: the scene's world matrices updated, then a lone
    /// camera's. Kept in the avatars' copy of three's cache, which their next update reads; with
    /// no avatar nothing reads it.
    pub fn draw_updates_matrices(&mut self, scene: u32, camera: u32) {
        if self.avatars.live.is_empty() {
            return;
        }
        let mut mw = std::mem::take(&mut self.avatars.matrices);
        mw.update_matrix_world(self, scene, false);
        if self.parent(camera).is_none() {
            mw.update_matrix_world(self, camera, false);
        }
        self.avatars.matrices = mw;
    }

    /// `updateAvatars()`: each live avatar's update, once a frame.
    pub fn update_avatars(&mut self) {
        if self.avatars.updated_in == Some(self.avatars.frame) {
            return;
        }
        self.avatars.updated_in = Some(self.avatars.frame);
        let mut live = std::mem::take(&mut self.avatars.live);
        let mut mw = std::mem::take(&mut self.avatars.matrices);
        for a in &mut live {
            if let Body::Ours(vrm, dt) = &mut a.body {
                vrm.update(self, &mut mw, *dt);
            }
        }
        self.avatars.matrices = mw;
        self.avatars.live = live;
    }
}
