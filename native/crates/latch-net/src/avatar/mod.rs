//! Avatar (`avatar`, registry/characters/avatar/node.ts): a character loaded in the background
//! from a URL or a library file through `@hackbuild/avatar`'s `loadAvatar` with three-vrm, its
//! expression and hidden parts set every frame, its pose, expressions and spring bones applied at
//! the end of the frame ([`latch_core::three::vrm`]).
//!
//! A page loads the file with that library and runs the avatar with three-vrm (`SceneHost::load`):
//! the nodes pose the skeleton it gives and say the rest to it (`three::vrm::Cue`). Where there is no
//! page, [`files`] loads the character (a VRM, GLB, glTF or FBX) and it runs here.

pub mod alive;
pub mod face;
#[cfg(not(target_arch = "wasm32"))]
pub(crate) mod files;
pub mod lip;
pub mod lipsync;
#[cfg(not(target_arch = "wasm32"))]
pub mod load;
pub mod motion;
#[cfg(not(target_arch = "wasm32"))]
pub mod motion_files;
pub mod pose;
pub mod presence;
pub mod reach;
#[cfg(not(target_arch = "wasm32"))]
pub mod wardrobe;

use latch_core::host::{SceneFile, SceneLoad};
use latch_core::net::{Net, Ticket};
use latch_core::registry::{Parity, Ported};
use latch_core::three::{Three, handle};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::{Map, Value};

/// What the node shows of a loaded model.
#[derive(Default, Clone)]
struct Info {
    /// The format and rig.
    status: String,
    licence: String,
    warnings: String,
    clips: Vec<String>,
    parts: Vec<String>,
    expressions: Vec<String>,
}

impl Info {
    /// What the page says of a model it loaded.
    fn of(about: &Map) -> Info {
        let text = |k: &str| match about.get(k) {
            Some(Value::Str(s)) => s.clone(),
            _ => String::new(),
        };
        let texts = |k: &str| match about.get(k) {
            Some(Value::Array(xs)) => xs
                .iter()
                .filter_map(|x| match x {
                    Value::Str(s) => Some(s.clone()),
                    _ => None,
                })
                .collect(),
            _ => Vec::new(),
        };
        Info {
            status: text("status"),
            licence: text("licence"),
            warnings: text("warnings"),
            clips: texts("clips"),
            parts: texts("parts"),
            expressions: texts("expressions"),
        }
    }
}

/// `statusLine` for a model that's here: its format, and whose naming its bones follow.
#[cfg(not(target_arch = "wasm32"))]
fn status_of(format: &str, dialect: &str) -> String {
    let kind = format.to_uppercase();
    if dialect == format { kind } else { format!("{kind} · {dialect}") }
}

/// The node's rig (`AvatarRig`).
#[derive(Default)]
pub struct Avatar {
    source: String,
    loading: bool,
    error: String,
    /// The avatar's root, once loaded.
    root: Option<u32>,
    info: Info,
    expression: String,
    hide: String,
    /// The load the page does.
    hosted: Option<Ticket>,
    #[cfg(not(target_arch = "wasm32"))]
    files: files::Files,
}

/// `decodeURIComponent`: `None` where it throws.
pub(crate) fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = s.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

impl Avatar {
    /// `release(rig)`.
    fn release(&mut self, three: &mut Three, node: &str) {
        self.loading = false;
        #[cfg(not(target_arch = "wasm32"))]
        self.files.cancel();
        if self.root.take().is_some()
            && let Some(root) = three.avatars.by_node.remove(node)
        {
            three.release_avatar(root);
        }
    }

    /// The page's load let go of.
    fn unload(&mut self, net: &mut dyn Net) {
        if let Some(ticket) = self.hosted.take()
            && let Some(scene) = net.scene_host()
        {
            scene.unload(ticket);
        }
    }

    /// `load(rig, source)`: by the page where there is one.
    fn start(&mut self, net: Option<&mut dyn Net>, source: &str) {
        self.loading = true;
        self.error.clear();
        if let Some(net) = net {
            if let Some(scene) = net.scene_host() {
                let file = SceneFile { kind: "avatar", url: &Value::Undefined, file: source, format: "" };
                self.hosted = Some(scene.load(&file));
            } else {
                #[cfg(not(target_arch = "wasm32"))]
                self.files.start(Some(net), source);
            }
        } else {
            #[cfg(not(target_arch = "wasm32"))]
            self.files.start(None, source);
        }
    }

    /// A load that has ended taken: the avatar there now, or why not.
    fn settle(&mut self, ctx: &mut Ctx<'_>) {
        let node = ctx.node_id.to_owned();
        let (three, net, _) = ctx.shared_net::<Three>();
        let Some(net) = net else { return };
        let ended = match self.hosted {
            Some(ticket) => match net.scene_host().map(|scene| scene.loaded(ticket, three)) {
                None | Some(SceneLoad::Waiting(_)) => None,
                Some(SceneLoad::Here { root, about }) => Some(Ok((root, Info::of(&about)))),
                Some(SceneLoad::Failed(m)) => Some(Err(m)),
            },
            #[cfg(target_arch = "wasm32")]
            None => None,
            #[cfg(not(target_arch = "wasm32"))]
            None => self.files.settle(ctx),
        };
        let Some(ended) = ended else { return };
        let three = ctx.shared::<Three>();
        self.hosted = None;
        self.loading = false;
        match ended {
            Ok((root, info)) => {
                self.info = info;
                self.hide.clear();
                self.expression.clear();
                self.root = Some(root);
                three.avatars.by_node.insert(node, root);
            }
            Err(m) => self.error = format!("Couldn't load the model: {m}"),
        }
    }

    /// `statusLine`.
    fn status(&self) -> String {
        match (self.error.is_empty(), self.loading, self.root) {
            (false, _, _) => self.error.clone(),
            (true, true, _) => "Loading…".into(),
            (true, false, None) => "Choose a model file or give a URL".into(),
            (true, false, Some(_)) => self.info.status.clone(),
        }
    }
}

impl Node for Avatar {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let node = ctx.node_id.to_owned();
        self.settle(ctx);
        let asset = ctx.control("file").clone();
        let url = ctx.str("url", "").trim().to_owned();
        let source = if !url.is_empty() {
            url
        } else if let Value::Str(a) = &asset {
            a.clone()
        } else {
            String::new()
        };
        if source != self.source {
            if let Some(net) = ctx.net() {
                self.unload(net);
            }
            self.release(ctx.shared::<Three>(), &node);
            self.source.clone_from(&source);
            self.error.clear();
            self.info = Info::default();
            if !source.is_empty() {
                let (_, net, _) = ctx.shared_net::<Three>();
                self.start(net, &source);
            }
        }
        if let Some(root) = self.root {
            let dt = latch_value::number::js_max(0.0, ctx.delta_time);
            let expression = ctx.wired_or_typed("expression", "neutral");
            let amount = latch_value::number::js_min(1.0, latch_value::number::js_max(0.0, ctx.num("amount", 1.0)));
            let hide = ctx.str("hide", "");
            let three = ctx.shared::<Three>();
            three.avatars.pace(root, dt);
            if expression != self.expression && !self.expression.is_empty() && self.expression != "neutral" {
                three.avatars.express(root, &self.expression, 0.0);
            }
            if expression != "neutral" {
                three.avatars.express(root, &expression, amount);
            }
            self.expression = expression;
            if hide != self.hide {
                if three.avatars.hosts(root) {
                    three.avatars.hide(root, &hide);
                }
                #[cfg(not(target_arch = "wasm32"))]
                self.files.hide(three, &hide);
                self.hide = hide;
            }
        }
        let strings = |xs: &[String]| Value::array(xs.iter().map(|x| Value::Str(x.clone())).collect());
        let mut out = latch_core::outputs([
            ("object", self.root.map_or(Value::Null, handle)),
            ("ready", Value::Bool(self.root.is_some())),
            ("status", Value::Str(self.status())),
            ("licence", Value::Str(self.info.licence.clone())),
            ("warnings", Value::Str(self.info.warnings.clone())),
            ("clips", strings(&self.info.clips)),
            ("parts", strings(&self.info.parts)),
            ("expressions", strings(&self.info.expressions)),
        ]);
        if !self.error.is_empty() {
            out.insert("_error".into(), Value::Str(self.error.clone()));
        }
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.unload(net);
        // The model itself goes with the node's three.js objects (`Three::dispose_node`).
        *self = Avatar::default();
    }
}

const AVATAR: &[Ported] =
    // Its springs feed each frame's rotations into the next, so a last bit of V8's sine grows (1e-15
    // after 30 frames of tests/helpers/richBoxy.ts); without them it's exact.
    &[Ported::new::<Avatar>("avatar")
        .parity(Parity::Relative(1e-9))
        .faked_tests("they load a mocked @hackbuild/avatar")];

pub const NODES: &[&[Ported]] =
    &[AVATAR, alive::NODES, lip::NODES, motion::NODES, reach::NODES, pose::NODES, face::NODES];
