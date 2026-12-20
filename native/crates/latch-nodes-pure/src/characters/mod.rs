//! Characters that need no avatar: Speech Actions, on `@hackbuild/act` (ported in `act`). The
//! avatar nodes are in latch-net, beside the 3D scene they draw in.

use latch_core::registry::Ported;

pub mod act;
pub mod speech_actions;

pub const NODES: &[&[Ported]] = &[speech_actions::NODES];
