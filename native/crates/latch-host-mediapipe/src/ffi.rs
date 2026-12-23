//! The Tasks C API's types (MediaPipe v1.3.0's `mediapipe/tasks/c`, the release
//! `native/fetch-runtime.sh` pins), written out by hand: the library is loaded at run time, so
//! nothing here links against it. Only what the service uses.

#![allow(non_camel_case_types, dead_code)]

use std::os::raw::{c_char, c_int, c_uint, c_void};

pub type MpStatus = c_int;
pub const MP_OK: MpStatus = 0;

pub const MP_DELEGATE_CPU: c_int = 1;
pub const MP_RUNNING_MODE_VIDEO: c_int = 2;
pub const MP_AUDIO_CLIPS: c_int = 1;
pub const MP_IMAGE_SRGBA: c_int = 2;

#[repr(C)]
pub struct MpBaseOptions {
    pub model_asset_buffer: *const c_char,
    pub model_asset_buffer_count: c_uint,
    pub model_asset_path: *const c_char,
    pub file_descriptor: c_int,
    pub delegate: c_int,
    pub host_environment: c_int,
    pub host_system: c_int,
    pub host_version: *const c_char,
    pub ca_bundle_path: *const c_char,
    pub app_id: *const c_char,
    pub app_version: *const c_char,
    pub npu_dispatch_library_dir: *const c_char,
    pub cpu_num_threads: c_int,
    pub cpu_use_xnnpack: bool,
    pub gpu_cached_kernel_path: *const c_char,
    pub gpu_serialized_model_dir: *const c_char,
    pub gpu_model_token: *const c_char,
    pub gpu_backend: c_int,
    pub litert_runtime_handle: usize,
    pub litert_gpu_accelerator_handle: usize,
    pub litert_runtime_context: *const c_void,
}

impl MpBaseOptions {
    /// A model by path, on the CPU.
    pub fn model(path: *const c_char) -> Self {
        // SAFETY: every field is a pointer, a number or a bool; all zero is each one's default.
        let mut o: MpBaseOptions = unsafe { std::mem::zeroed() };
        o.model_asset_path = path;
        o.file_descriptor = -1;
        o.delegate = MP_DELEGATE_CPU;
        o
    }
}

#[repr(C)]
pub struct MpClassifierOptions {
    pub display_names_locale: *const c_char,
    pub max_results: c_int,
    pub score_threshold: f32,
    pub category_allowlist: *const *const c_char,
    pub category_allowlist_count: u32,
    pub category_denylist: *const *const c_char,
    pub category_denylist_count: u32,
}

impl MpClassifierOptions {
    pub fn new(max_results: c_int, score_threshold: f32) -> Self {
        MpClassifierOptions {
            display_names_locale: std::ptr::null(),
            max_results,
            score_threshold,
            category_allowlist: std::ptr::null(),
            category_allowlist_count: 0,
            category_denylist: std::ptr::null(),
            category_denylist_count: 0,
        }
    }
}

pub type MpImagePtr = *mut c_void;
pub type TaskPtr = *mut c_void;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct MpLandmark {
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub has_visibility: bool,
    pub visibility: f32,
    pub has_presence: bool,
    pub presence: f32,
    pub name: *mut c_char,
}

#[repr(C)]
pub struct MpLandmarks {
    pub landmarks: *mut MpLandmark,
    pub landmarks_count: u32,
}

#[repr(C)]
pub struct MpCategory {
    pub index: c_int,
    pub score: f32,
    pub category_name: *mut c_char,
    pub display_name: *mut c_char,
}

#[repr(C)]
pub struct MpCategories {
    pub categories: *mut MpCategory,
    pub categories_count: u32,
}

#[repr(C)]
pub struct MpMatrix {
    pub rows: u32,
    pub cols: u32,
    pub data: *mut f32,
}

#[repr(C)]
pub struct MpRect {
    pub left: c_int,
    pub top: c_int,
    pub bottom: c_int,
    pub right: c_int,
}

#[repr(C)]
pub struct MpDetection {
    pub categories: *mut MpCategory,
    pub categories_count: u32,
    pub bounding_box: MpRect,
    pub keypoints: *mut c_void,
    pub keypoints_count: u32,
}

#[repr(C)]
pub struct MpDetectionResult {
    pub detections: *mut MpDetection,
    pub detections_count: u32,
}

#[repr(C)]
pub struct MpFaceLandmarkerOptions {
    pub base_options: MpBaseOptions,
    pub running_mode: c_int,
    pub num_faces: c_int,
    pub min_face_detection_confidence: f32,
    pub min_face_presence_confidence: f32,
    pub min_tracking_confidence: f32,
    pub output_face_blendshapes: bool,
    pub output_facial_transformation_matrixes: bool,
    pub result_callback: *const c_void,
    pub result_callback_user_data: *mut c_void,
}

#[repr(C)]
pub struct MpFaceLandmarkerResult {
    pub face_landmarks: *mut MpLandmarks,
    pub face_landmarks_count: u32,
    pub face_blendshapes: *mut MpCategories,
    pub face_blendshapes_count: u32,
    pub facial_transformation_matrixes: *mut MpMatrix,
    pub facial_transformation_matrixes_count: u32,
}

#[repr(C)]
pub struct MpPoseLandmarkerOptions {
    pub base_options: MpBaseOptions,
    pub running_mode: c_int,
    pub num_poses: c_int,
    pub min_pose_detection_confidence: f32,
    pub min_pose_presence_confidence: f32,
    pub min_tracking_confidence: f32,
    pub output_segmentation_masks: bool,
    pub result_callback: *const c_void,
    pub result_callback_user_data: *mut c_void,
}

#[repr(C)]
pub struct MpPoseLandmarkerResult {
    pub segmentation_masks: *mut MpImagePtr,
    pub segmentation_masks_count: u32,
    pub pose_landmarks: *mut MpLandmarks,
    pub pose_landmarks_count: u32,
    pub pose_world_landmarks: *mut MpLandmarks,
    pub pose_world_landmarks_count: u32,
}

#[repr(C)]
pub struct MpHandLandmarkerOptions {
    pub base_options: MpBaseOptions,
    pub running_mode: c_int,
    pub num_hands: c_int,
    pub min_hand_detection_confidence: f32,
    pub min_hand_presence_confidence: f32,
    pub min_tracking_confidence: f32,
    pub result_callback: *const c_void,
    pub result_callback_user_data: *mut c_void,
}

#[repr(C)]
pub struct MpHandLandmarkerResult {
    pub handedness: *mut MpCategories,
    pub handedness_count: u32,
    pub hand_landmarks: *mut MpLandmarks,
    pub hand_landmarks_count: u32,
    pub hand_world_landmarks: *mut MpLandmarks,
    pub hand_world_landmarks_count: u32,
}

#[repr(C)]
pub struct MpGestureRecognizerOptions {
    pub base_options: MpBaseOptions,
    pub running_mode: c_int,
    pub num_hands: c_int,
    pub min_hand_detection_confidence: f32,
    pub min_hand_presence_confidence: f32,
    pub min_tracking_confidence: f32,
    pub canned_gestures_classifier_options: MpClassifierOptions,
    pub custom_gestures_classifier_options: MpClassifierOptions,
    pub result_callback: *const c_void,
    pub result_callback_user_data: *mut c_void,
}

#[repr(C)]
pub struct MpGestureRecognizerResult {
    pub gestures: *mut MpCategories,
    pub gestures_count: u32,
    pub handedness: *mut MpCategories,
    pub handedness_count: u32,
    pub hand_landmarks: *mut MpLandmarks,
    pub hand_landmarks_count: u32,
    pub hand_world_landmarks: *mut MpLandmarks,
    pub hand_world_landmarks_count: u32,
}

#[repr(C)]
pub struct MpObjectDetectorOptions {
    pub base_options: MpBaseOptions,
    pub running_mode: c_int,
    pub display_names_locale: *const c_char,
    pub max_results: c_int,
    pub score_threshold: f32,
    pub category_allowlist: *const *const c_char,
    pub category_allowlist_count: u32,
    pub category_denylist: *const *const c_char,
    pub category_denylist_count: u32,
    pub result_callback: *const c_void,
    pub result_callback_user_data: *mut c_void,
}

#[repr(C)]
pub struct MpClassifications {
    pub categories: *mut MpCategory,
    pub categories_count: u32,
    pub head_index: c_int,
    pub head_name: *mut c_char,
}

#[repr(C)]
pub struct MpClassificationResult {
    pub classifications: *mut MpClassifications,
    pub classifications_count: u32,
    pub timestamp_ms: i64,
    pub has_timestamp_ms: bool,
}

#[repr(C)]
pub struct MpAudioClassifierResult {
    pub results: *mut MpClassificationResult,
    pub results_count: c_int,
}

#[repr(C)]
pub struct MpAudioClassifierOptions {
    pub base_options: MpBaseOptions,
    pub classifier_options: MpClassifierOptions,
    pub running_mode: c_int,
    pub result_callback: *const c_void,
    pub result_callback_user_data: *mut c_void,
}

#[repr(C)]
pub struct MpAudioData {
    pub num_channels: c_int,
    pub sample_rate: f64,
    pub audio_data: *mut f32,
    pub audio_data_size: usize,
}

pub type Err = *mut *mut c_char;
pub type ImageCreate = unsafe extern "C" fn(c_int, c_int, c_int, *const u8, c_int, *mut MpImagePtr, Err) -> MpStatus;
pub type ImageFree = unsafe extern "C" fn(MpImagePtr);
pub type ErrorFree = unsafe extern "C" fn(*mut c_char);
pub type Create<O> = unsafe extern "C" fn(*mut O, *mut TaskPtr, Err) -> MpStatus;
pub type ForVideo<R> = unsafe extern "C" fn(TaskPtr, MpImagePtr, *const c_void, i64, *mut R, Err) -> MpStatus;
pub type CloseResult<R> = unsafe extern "C" fn(*mut R);
pub type Close = unsafe extern "C" fn(TaskPtr, Err) -> MpStatus;
pub type Classify = unsafe extern "C" fn(TaskPtr, *const MpAudioData, *mut MpAudioClassifierResult, Err) -> MpStatus;
