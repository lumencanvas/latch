//! The AI nodes that need no downloaded model: retrieval over embeddings, EEG Classify, which
//! trains its own small one, and Text to Speech's system voice (the host's).

use latch_core::registry::Ported;

pub mod eeg_classify;
pub mod rag;
pub mod text_to_speech;
pub mod vector_store;

pub const NODES: &[&[Ported]] = &[rag::NODES, eeg_classify::NODES, text_to_speech::NODES];
