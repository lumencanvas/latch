//! The part of libretro's API (`libretro.h`, MIT) a frontend for software-rendered cores needs:
//! the core's entry points, loaded from its shared library, and the types they pass.

use std::ffi::{c_char, c_uint, c_void};

pub const API_VERSION: c_uint = 1;

pub const DEVICE_JOYPAD: c_uint = 1;
pub const DEVICE_ANALOG: c_uint = 5;
pub const DEVICE_INDEX_ANALOG_LEFT: c_uint = 0;
pub const DEVICE_INDEX_ANALOG_RIGHT: c_uint = 1;
pub const DEVICE_ID_ANALOG_X: c_uint = 0;
pub const DEVICE_ID_ANALOG_Y: c_uint = 1;
/// `RETRO_DEVICE_ID_JOYPAD_MASK`: all the pad's buttons at once, as bits.
pub const DEVICE_ID_JOYPAD_MASK: c_uint = 256;

pub const PIXEL_FORMAT_0RGB1555: u32 = 0;
pub const PIXEL_FORMAT_XRGB8888: u32 = 1;
pub const PIXEL_FORMAT_RGB565: u32 = 2;

/// `RETRO_ENVIRONMENT_EXPERIMENTAL`.
pub const EXPERIMENTAL: c_uint = 0x10000;

/// The environment calls this frontend answers.
pub mod env {
    use std::ffi::c_uint;
    pub const GET_CAN_DUPE: c_uint = 3;
    pub const SET_MESSAGE: c_uint = 6;
    pub const SHUTDOWN: c_uint = 7;
    pub const SET_PERFORMANCE_LEVEL: c_uint = 8;
    pub const GET_SYSTEM_DIRECTORY: c_uint = 9;
    pub const SET_PIXEL_FORMAT: c_uint = 10;
    pub const SET_INPUT_DESCRIPTORS: c_uint = 11;
    pub const SET_HW_RENDER: c_uint = 14;
    pub const GET_VARIABLE: c_uint = 15;
    pub const SET_VARIABLES: c_uint = 16;
    pub const GET_VARIABLE_UPDATE: c_uint = 17;
    pub const SET_SUPPORT_NO_GAME: c_uint = 18;
    pub const GET_SAVE_DIRECTORY: c_uint = 31;
    pub const SET_SYSTEM_AV_INFO: c_uint = 32;
    pub const SET_SUBSYSTEM_INFO: c_uint = 34;
    pub const SET_CONTROLLER_INFO: c_uint = 35;
    pub const SET_GEOMETRY: c_uint = 37;
    pub const GET_LANGUAGE: c_uint = 39;
    pub const GET_CORE_OPTIONS_VERSION: c_uint = 52;
}

#[repr(C)]
pub struct SystemInfo {
    pub library_name: *const c_char,
    pub library_version: *const c_char,
    pub valid_extensions: *const c_char,
    pub need_fullpath: bool,
    pub block_extract: bool,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct GameGeometry {
    pub base_width: c_uint,
    pub base_height: c_uint,
    pub max_width: c_uint,
    pub max_height: c_uint,
    pub aspect_ratio: f32,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct SystemTiming {
    pub fps: f64,
    pub sample_rate: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct SystemAvInfo {
    pub geometry: GameGeometry,
    pub timing: SystemTiming,
}

#[repr(C)]
pub struct GameInfo {
    pub path: *const c_char,
    pub data: *const c_void,
    pub size: usize,
    pub meta: *const c_char,
}

#[repr(C)]
pub struct Variable {
    pub key: *const c_char,
    pub value: *const c_char,
}

pub type EnvironmentFn = unsafe extern "C" fn(cmd: c_uint, data: *mut c_void) -> bool;
pub type VideoRefreshFn = unsafe extern "C" fn(data: *const c_void, width: c_uint, height: c_uint, pitch: usize);
pub type AudioSampleFn = unsafe extern "C" fn(left: i16, right: i16);
pub type AudioSampleBatchFn = unsafe extern "C" fn(data: *const i16, frames: usize) -> usize;
pub type InputPollFn = unsafe extern "C" fn();
pub type InputStateFn = unsafe extern "C" fn(port: c_uint, device: c_uint, index: c_uint, id: c_uint) -> i16;

/// A core's entry points, from its shared library (kept loaded while this lives).
pub struct Core {
    pub api_version: unsafe extern "C" fn() -> c_uint,
    pub set_environment: unsafe extern "C" fn(EnvironmentFn),
    pub set_video_refresh: unsafe extern "C" fn(VideoRefreshFn),
    pub set_audio_sample: unsafe extern "C" fn(AudioSampleFn),
    pub set_audio_sample_batch: unsafe extern "C" fn(AudioSampleBatchFn),
    pub set_input_poll: unsafe extern "C" fn(InputPollFn),
    pub set_input_state: unsafe extern "C" fn(InputStateFn),
    pub init: unsafe extern "C" fn(),
    pub deinit: unsafe extern "C" fn(),
    pub get_system_info: unsafe extern "C" fn(*mut SystemInfo),
    pub get_system_av_info: unsafe extern "C" fn(*mut SystemAvInfo),
    pub set_controller_port_device: unsafe extern "C" fn(c_uint, c_uint),
    pub reset: unsafe extern "C" fn(),
    pub run: unsafe extern "C" fn(),
    pub load_game: unsafe extern "C" fn(*const GameInfo) -> bool,
    pub unload_game: unsafe extern "C" fn(),
    _library: libloading::Library,
}

impl Core {
    /// The core at `path`, or why it can't be one.
    ///
    /// # Safety
    /// Loading a library runs its initialisers: `path` must be a libretro core.
    pub unsafe fn load(path: &std::path::Path) -> Result<Core, String> {
        // SAFETY: the caller's; each symbol is looked up by its libretro name and given its
        // libretro signature.
        unsafe {
            let library = libloading::Library::new(path).map_err(|e| format!("{}: {e}", path.display()))?;
            macro_rules! sym {
                ($name:literal) => {
                    *library.get($name).map_err(|e| format!("not a libretro core ({e})"))?
                };
            }
            Ok(Core {
                api_version: sym!(b"retro_api_version"),
                set_environment: sym!(b"retro_set_environment"),
                set_video_refresh: sym!(b"retro_set_video_refresh"),
                set_audio_sample: sym!(b"retro_set_audio_sample"),
                set_audio_sample_batch: sym!(b"retro_set_audio_sample_batch"),
                set_input_poll: sym!(b"retro_set_input_poll"),
                set_input_state: sym!(b"retro_set_input_state"),
                init: sym!(b"retro_init"),
                deinit: sym!(b"retro_deinit"),
                get_system_info: sym!(b"retro_get_system_info"),
                get_system_av_info: sym!(b"retro_get_system_av_info"),
                set_controller_port_device: sym!(b"retro_set_controller_port_device"),
                reset: sym!(b"retro_reset"),
                run: sym!(b"retro_run"),
                load_game: sym!(b"retro_load_game"),
                unload_game: sym!(b"retro_unload_game"),
                _library: library,
            })
        }
    }
}

/// A frame's pixels as RGBA rows (opaque), from the core's format and pitch.
pub fn to_rgba(format: u32, data: &[u8], width: usize, height: usize, pitch: usize) -> Vec<u8> {
    let mut out = Vec::with_capacity(width * height * 4);
    for row in data.chunks(pitch).take(height) {
        match format {
            PIXEL_FORMAT_XRGB8888 => {
                for px in row[..width * 4].chunks_exact(4) {
                    // Little-endian 0x00RRGGBB: B, G, R, X.
                    out.extend_from_slice(&[px[2], px[1], px[0], 255]);
                }
            }
            PIXEL_FORMAT_RGB565 => {
                for px in row[..width * 2].chunks_exact(2) {
                    let v = u16::from_le_bytes([px[0], px[1]]);
                    let (r, g, b) = ((v >> 11) & 31, (v >> 5) & 63, v & 31);
                    out.extend_from_slice(&[(r * 255 / 31) as u8, (g * 255 / 63) as u8, (b * 255 / 31) as u8, 255]);
                }
            }
            _ => {
                for px in row[..width * 2].chunks_exact(2) {
                    let v = u16::from_le_bytes([px[0], px[1]]);
                    let (r, g, b) = ((v >> 10) & 31, (v >> 5) & 31, v & 31);
                    out.extend_from_slice(&[(r * 255 / 31) as u8, (g * 255 / 31) as u8, (b * 255 / 31) as u8, 255]);
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pixels_become_rgba_from_each_format() {
        // One white-ish and one pure-red pixel per format, with a padded pitch.
        let x = [0x10, 0x20, 0x30, 0x00, 0x00, 0x00, 0xFF, 0x00, 9, 9];
        assert_eq!(to_rgba(PIXEL_FORMAT_XRGB8888, &x, 2, 1, 10), vec![0x30, 0x20, 0x10, 255, 0xFF, 0, 0, 255]);
        let red565 = 0xF800u16.to_le_bytes();
        let white565 = 0xFFFFu16.to_le_bytes();
        let y = [white565[0], white565[1], red565[0], red565[1]];
        assert_eq!(to_rgba(PIXEL_FORMAT_RGB565, &y, 2, 1, 4), vec![255, 255, 255, 255, 255, 0, 0, 255]);
        let red1555 = 0x7C00u16.to_le_bytes();
        assert_eq!(to_rgba(PIXEL_FORMAT_0RGB1555, &red1555, 1, 1, 2), vec![255, 0, 0, 255]);
    }
}
