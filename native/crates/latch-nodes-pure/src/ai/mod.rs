//! The AI nodes that are plain maths, with no model: retrieval over embeddings.

use latch_core::registry::Ported;

pub mod rag;
pub mod vector_store;

pub const NODES: &[&[Ported]] = &[rag::NODES];
