//! The vision tasks, looked with here and now: what MediaPipe's Tasks C API gives for a picture. A look
//! takes milliseconds to tens of them, so a host has it done beside the frame ([`crate::beside`]).

use crate::ffi::*;
use crate::{categories, category, error, fetch_model, items, open_library, symbol};
use latch_core::host::{Frame, Saw};
use latch_core::net::{FaceResult, GestureResult, HandResult, MpDetection, MpLandmark, MpTimestamps, PoseResult};
use libloading::Library;
use std::collections::HashMap;
use std::ffi::{c_char, c_void};

fn landmarks(list: &MpLandmarks) -> Vec<MpLandmark> {
    items(list.landmarks, list.landmarks_count)
        .iter()
        .map(|l| MpLandmark {
            x: f64::from(l.x),
            y: f64::from(l.y),
            z: f64::from(l.z),
            visibility: if l.has_visibility { f64::from(l.visibility) } else { 0.0 },
            presence: l.has_presence.then(|| f64::from(l.presence)),
        })
        .collect()
}

fn all_landmarks(p: *const MpLandmarks, n: u32) -> Vec<Vec<MpLandmark>> {
    items(p, n).iter().map(landmarks).collect()
}

/// A task made, closed when dropped.
struct Task {
    ptr: TaskPtr,
    close: Close,
}

impl Drop for Task {
    fn drop(&mut self) {
        // SAFETY: `ptr` came from the task's `Create` and is closed once, here.
        unsafe { (self.close)(self.ptr, std::ptr::null_mut()) };
    }
}

/// The vision library and the tasks made from it.
struct Vision {
    lib: Library,
    tasks: HashMap<&'static str, Task>,
    /// The pose landmarker's `numPoses`, as it was made.
    num_poses: u32,
}

/// The vision library's tasks, each loaded the first time it's asked.
#[derive(Default)]
pub struct Tasks {
    vision: Option<Result<Vision, String>>,
    timestamps: MpTimestamps,
}

impl Tasks {
    fn vision(&mut self) -> Result<&mut Vision, String> {
        let v = self.vision.get_or_insert_with(|| {
            open_library("mediapipe_tasks_vision").map(|lib| Vision { lib, tasks: HashMap::new(), num_poses: 1 })
        });
        v.as_mut().map_err(|e| e.clone())
    }

    /// The time to hand `task`, the task closed first if the time went back (playback restarted).
    fn time(&mut self, task: &'static str, timestamp_ms: f64) -> i64 {
        let (safe, reset) = self.timestamps.check(task, timestamp_ms);
        if reset && let Some(Ok(v)) = self.vision.as_mut() {
            v.tasks.remove(task);
        }
        safe as i64
    }

    /// `task` looked at `frame` at `ts`: its result read by `read`, then closed.
    fn see<R, T>(
        &mut self,
        task: &'static str,
        frame: &Frame,
        ts: i64,
        names: (&str, &str),
        read: impl FnOnce(&R) -> T,
    ) -> Result<T, String> {
        let v = self.vision()?;
        let lib = &v.lib;
        let ptr = v.tasks.get(task).map(|t| t.ptr).ok_or_else(|| format!("MediaPipe's {task} task isn't made"))?;
        let for_video: ForVideo<R> = symbol(lib, names.0)?;
        let close_result: CloseResult<R> = symbol(lib, names.1)?;
        let create_image: ImageCreate = symbol(lib, "MpImageCreateFromUint8Data")?;
        let free_image: ImageFree = symbol(lib, "MpImageFree")?;
        let mut image: MpImagePtr = std::ptr::null_mut();
        let mut err: *mut c_char = std::ptr::null_mut();
        // SAFETY: the pixels are `width × height` RGBA (`Frame::new` holds it); the image copies them.
        let status = unsafe {
            create_image(
                MP_IMAGE_SRGBA,
                frame.width as i32,
                frame.height as i32,
                frame.rgba.as_ptr(),
                frame.rgba.len() as i32,
                &mut image,
                &mut err,
            )
        };
        if status != MP_OK {
            return Err(error(lib, status, err));
        }
        let options = [0u8; 32];
        // SAFETY: an all-zero `MpResult` is the empty result the call fills; the options are the
        // C API's `MpImageProcessingOptions` with no region and no rotation (all zero).
        let mut result: R = unsafe { std::mem::zeroed() };
        let status = unsafe { for_video(ptr, image, options.as_ptr().cast::<c_void>(), ts, &mut result, &mut err) };
        // SAFETY: made above, freed once.
        unsafe { free_image(image) };
        if status != MP_OK {
            return Err(error(lib, status, err));
        }
        let read = read(&result);
        // SAFETY: the result the call filled, closed once.
        unsafe { close_result(&mut result) };
        Ok(read)
    }

    /// Task `task` made, if it isn't yet: `make` builds its options for the model's path.
    fn ensure<O>(
        &mut self,
        task: &'static str,
        prefix: &str,
        make: impl FnOnce(MpBaseOptions) -> O,
    ) -> Result<(), String> {
        if self.vision()?.tasks.contains_key(task) {
            return Ok(());
        }
        let model = fetch_model(task)?;
        let v = self.vision()?;
        let create: Create<O> = symbol(&v.lib, &format!("{prefix}Create"))?;
        let close: Close = symbol(&v.lib, &format!("{prefix}Close"))?;
        let mut options = make(MpBaseOptions::model(model.as_ptr()));
        let mut ptr: TaskPtr = std::ptr::null_mut();
        let mut err: *mut c_char = std::ptr::null_mut();
        // SAFETY: the options are the task's, as its header lays them out; the model path lives
        // until the call returns (the task reads the file while it's made).
        let status = unsafe { create(&mut options, &mut ptr, &mut err) };
        if status != MP_OK || ptr.is_null() {
            return Err(error(&v.lib, status, err));
        }
        v.tasks.insert(task, Task { ptr, close });
        Ok(())
    }

    /// `task` made, if it isn't yet: a pose landmarker, to look for `people`.
    pub fn load(&mut self, task: &'static str, people: u32) -> Result<(), String> {
        if task == "pose" {
            let v = self.vision()?;
            // `setOptions({ numPoses })` on a change: made again with the new count.
            if v.num_poses != people {
                v.tasks.remove("pose");
                v.num_poses = people;
            }
        }
        match task {
            "pose" => self.ensure("pose", "MpPoseLandmarker", |base_options| MpPoseLandmarkerOptions {
                base_options,
                running_mode: MP_RUNNING_MODE_VIDEO,
                num_poses: people as i32,
                min_pose_detection_confidence: 0.5,
                min_pose_presence_confidence: 0.5,
                min_tracking_confidence: 0.5,
                output_segmentation_masks: false,
                result_callback: std::ptr::null(),
                result_callback_user_data: std::ptr::null_mut(),
            }),
            "face" => self.ensure("face", "MpFaceLandmarker", |base_options| MpFaceLandmarkerOptions {
                base_options,
                running_mode: MP_RUNNING_MODE_VIDEO,
                num_faces: 1,
                min_face_detection_confidence: 0.5,
                min_face_presence_confidence: 0.5,
                min_tracking_confidence: 0.5,
                output_face_blendshapes: true,
                output_facial_transformation_matrixes: true,
                result_callback: std::ptr::null(),
                result_callback_user_data: std::ptr::null_mut(),
            }),
            "hand" => self.ensure("hand", "MpHandLandmarker", |base_options| MpHandLandmarkerOptions {
                base_options,
                running_mode: MP_RUNNING_MODE_VIDEO,
                num_hands: 2,
                min_hand_detection_confidence: 0.5,
                min_hand_presence_confidence: 0.5,
                min_tracking_confidence: 0.5,
                result_callback: std::ptr::null(),
                result_callback_user_data: std::ptr::null_mut(),
            }),
            "gesture" => self.ensure("gesture", "MpGestureRecognizer", |base_options| MpGestureRecognizerOptions {
                base_options,
                running_mode: MP_RUNNING_MODE_VIDEO,
                num_hands: 2,
                min_hand_detection_confidence: 0.5,
                min_hand_presence_confidence: 0.5,
                min_tracking_confidence: 0.5,
                canned_gestures_classifier_options: MpClassifierOptions::new(-1, 0.0),
                custom_gestures_classifier_options: MpClassifierOptions::new(-1, 0.0),
                result_callback: std::ptr::null(),
                result_callback_user_data: std::ptr::null_mut(),
            }),
            "object" => self.ensure("object", "MpObjectDetector", |base_options| MpObjectDetectorOptions {
                base_options,
                running_mode: MP_RUNNING_MODE_VIDEO,
                display_names_locale: std::ptr::null(),
                max_results: 10,
                score_threshold: 0.5,
                category_allowlist: std::ptr::null(),
                category_allowlist_count: 0,
                category_denylist: std::ptr::null(),
                category_denylist_count: 0,
                result_callback: std::ptr::null(),
                result_callback_user_data: std::ptr::null_mut(),
            }),
            _ => Err(format!("MediaPipe has no {task} task here")),
        }
    }

    /// What `task` sees in `frame` at `at_ms`, loaded first if it isn't.
    pub fn look(&mut self, task: &'static str, frame: &Frame, at_ms: f64, people: u32) -> Result<Saw, String> {
        let ts = self.time(task, at_ms);
        self.load(task, people)?;
        Ok(match task {
            "pose" => Saw::Pose(self.see(
                "pose",
                frame,
                ts,
                ("MpPoseLandmarkerDetectForVideo", "MpPoseLandmarkerCloseResult"),
                |r: &MpPoseLandmarkerResult| PoseResult {
                    landmarks: all_landmarks(r.pose_landmarks, r.pose_landmarks_count),
                    world_landmarks: all_landmarks(r.pose_world_landmarks, r.pose_world_landmarks_count),
                },
            )?),
            "face" => Saw::Face(self.see(
                "face",
                frame,
                ts,
                ("MpFaceLandmarkerDetectForVideo", "MpFaceLandmarkerCloseResult"),
                |r: &MpFaceLandmarkerResult| {
                    FaceResult {
                        landmarks: all_landmarks(r.face_landmarks, r.face_landmarks_count),
                        blendshapes: items(r.face_blendshapes, r.face_blendshapes_count)
                            .iter()
                            .map(categories)
                            .collect(),
                        matrices: items(r.facial_transformation_matrixes, r.facial_transformation_matrixes_count)
                            .iter()
                            .map(|m| items(m.data, m.rows * m.cols).iter().map(|&x| f64::from(x)).collect())
                            .collect(),
                    }
                },
            )?),
            "hand" => Saw::Hands(self.see(
                "hand",
                frame,
                ts,
                ("MpHandLandmarkerDetectForVideo", "MpHandLandmarkerCloseResult"),
                |r: &MpHandLandmarkerResult| HandResult {
                    landmarks: all_landmarks(r.hand_landmarks, r.hand_landmarks_count),
                    world_landmarks: all_landmarks(r.hand_world_landmarks, r.hand_world_landmarks_count),
                    handedness: items(r.handedness, r.handedness_count).iter().flat_map(categories).collect(),
                },
            )?),
            "gesture" => Saw::Gestures(self.see(
                "gesture",
                frame,
                ts,
                ("MpGestureRecognizerRecognizeForVideo", "MpGestureRecognizerCloseResult"),
                |r: &MpGestureRecognizerResult| {
                    GestureResult {
                        gestures: items(r.gestures, r.gestures_count)
                            .iter()
                            .map(|g| categories(g).into_iter().map(|c| (c.name, c.score)).collect())
                            .collect(),
                        handedness: items(r.handedness, r.handedness_count).iter().flat_map(categories).collect(),
                        landmarks: all_landmarks(r.hand_landmarks, r.hand_landmarks_count),
                        world_landmarks: all_landmarks(r.hand_world_landmarks, r.hand_world_landmarks_count),
                    }
                },
            )?),
            "object" => Saw::Objects(self.see(
                "object",
                frame,
                ts,
                ("MpObjectDetectorDetectForVideo", "MpObjectDetectorCloseResult"),
                |r: &MpDetectionResult| {
                    items(r.detections, r.detections_count)
                        .iter()
                        .map(|d| MpDetection {
                            bounding_box: rect_box(&d.bounding_box),
                            categories: items(d.categories, d.categories_count).iter().map(category).collect(),
                        })
                        .collect()
                },
            )?),
            _ => return Err(format!("MediaPipe has no {task} task here")),
        })
    }
}

fn rect_box(r: &MpRect) -> [f64; 5] {
    let (l, t) = (f64::from(r.left), f64::from(r.top));
    [l, t, f64::from(r.right) - l, f64::from(r.bottom) - t, 0.0]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_box_is_its_corner_and_its_size() {
        assert_eq!(rect_box(&MpRect { left: 10, top: 20, bottom: 70, right: 40 }), [10.0, 20.0, 30.0, 50.0, 0.0]);
    }
}
