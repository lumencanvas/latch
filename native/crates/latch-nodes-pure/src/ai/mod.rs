//! The AI nodes that need no downloaded model: retrieval over embeddings, and EEG Classify, which
//! trains its own small one.

use latch_core::registry::Ported;

pub mod eeg_classify;
pub mod rag;
pub mod vector_store;

pub const NODES: &[&[Ported]] = &[rag::NODES, eeg_classify::NODES];
