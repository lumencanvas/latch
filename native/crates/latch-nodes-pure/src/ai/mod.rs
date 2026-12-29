//! The AI nodes: retrieval over embeddings, EEG Classify, which trains its own small model, Text
//! to Speech and Clone Voice (the host's voices), the Audio Classifier and Pose, whose models are the
//! host's MediaPipe, and Depth, the live detectors, Sentiment, Text Generate and Text to Image,
//! whose are the host's AI service.

use latch_core::registry::Ported;

pub mod audio_buffer;
pub mod clone_voice;
pub mod depth;
pub mod detect;
pub mod eeg_classify;
pub mod image_models;
pub mod infer;
pub mod listen;
pub mod mediapipe;
pub mod mediapipe_audio;
pub mod mediapipe_face;
pub mod mediapipe_gesture;
pub mod mediapipe_hand;
pub mod mediapipe_object;
pub mod mediapipe_pose;
pub mod mediapipe_segmentation;
pub mod people;
pub mod rag;
pub mod segment;
pub mod stt;
pub mod text_models;
pub mod text_to_image;
pub mod text_to_speech;
pub mod vector_store;
pub mod vision;
mod voices;

pub const NODES: &[&[Ported]] = &[
    rag::NODES,
    eeg_classify::NODES,
    text_to_speech::NODES,
    clone_voice::NODES,
    mediapipe_audio::NODES,
    mediapipe_pose::NODES,
    mediapipe_face::NODES,
    mediapipe_hand::NODES,
    mediapipe_gesture::NODES,
    mediapipe_object::NODES,
    mediapipe_segmentation::NODES,
    depth::NODES,
    detect::NODES,
    text_models::NODES,
    image_models::NODES,
    vision::NODES,
    stt::NODES,
    text_to_image::NODES,
    segment::NODES,
];
