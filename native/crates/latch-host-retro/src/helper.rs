//! The helper: one core and one game in a process of their own (a core that crashes takes only
//! this down), run at the core's frame rate. Its pictures and sound go up its stdout, the pads'
//! changes come down its stdin ([`crate::wire`]), and its stdin closing ends it.
//!
//! Software-rendered cores only: a core asking for a GPU context (`SET_HW_RENDER`) is told no,
//! and fails to load as it would in a frontend without one.

use crate::libretro::{self as lr, Core, GameInfo, SystemAvInfo, SystemInfo, env};
use crate::wire::{Down, Up};
use std::ffi::{CStr, CString, c_char, c_uint, c_void};
use std::io::Write;
use std::path::Path;
use std::sync::Mutex;
use std::sync::mpsc::TryRecvError;
use std::time::{Duration, Instant};

/// What the core's callbacks share (one core per process, so a static).
struct Run {
    format: u32,
    frame: Option<(u32, u32, Vec<u8>)>,
    sound: Vec<i16>,
    /// Each seat's inputs by EmulatorJS's index (0–15 buttons, 16–23 half-axes).
    pads: [[i16; 24]; 4],
    av: Option<SystemAvInfo>,
    /// The system and save directory (BIOS files, saves): the helper's own.
    dir: CString,
}

static RUN: Mutex<Option<Run>> = Mutex::new(None);

fn with<R>(f: impl FnOnce(&mut Run) -> R) -> Option<R> {
    RUN.lock().unwrap_or_else(|e| e.into_inner()).as_mut().map(f)
}

unsafe extern "C" fn environment(cmd: c_uint, data: *mut c_void) -> bool {
    // SAFETY: each command's `data` is the type libretro.h gives it.
    unsafe {
        match cmd & !lr::EXPERIMENTAL {
            env::GET_CAN_DUPE => {
                *(data as *mut bool) = true;
                true
            }
            env::SET_PIXEL_FORMAT => {
                let f = *(data as *const u32);
                let ok = matches!(f, lr::PIXEL_FORMAT_0RGB1555 | lr::PIXEL_FORMAT_XRGB8888 | lr::PIXEL_FORMAT_RGB565);
                if ok {
                    with(|r| r.format = f);
                }
                ok
            }
            env::GET_SYSTEM_DIRECTORY | env::GET_SAVE_DIRECTORY => {
                let Some(p) = with(|r| r.dir.as_ptr()) else { return false };
                *(data as *mut *const c_char) = p;
                true
            }
            env::GET_VARIABLE => {
                // Every option at its default.
                (*(data as *mut lr::Variable)).value = std::ptr::null();
                false
            }
            env::GET_VARIABLE_UPDATE => {
                *(data as *mut bool) = false;
                true
            }
            env::GET_CORE_OPTIONS_VERSION | env::GET_LANGUAGE => {
                *(data as *mut c_uint) = 0;
                true
            }
            env::SET_SYSTEM_AV_INFO => {
                let av = *(data as *const SystemAvInfo);
                with(|r| r.av = Some(av));
                true
            }
            env::SET_GEOMETRY => {
                let g = *(data as *const lr::GameGeometry);
                with(|r| {
                    if let Some(av) = r.av.as_mut() {
                        av.geometry = g;
                    }
                });
                true
            }
            env::SET_MESSAGE => {
                let msg = *(data as *const *const c_char);
                if !msg.is_null() {
                    eprintln!("latch-retro: {}", CStr::from_ptr(msg).to_string_lossy());
                }
                true
            }
            env::SET_VARIABLES
            | env::SET_INPUT_DESCRIPTORS
            | env::SET_CONTROLLER_INFO
            | env::SET_SUBSYSTEM_INFO
            | env::SET_SUPPORT_NO_GAME
            | env::SET_PERFORMANCE_LEVEL => true,
            env::SET_HW_RENDER | env::SHUTDOWN => false,
            _ => false,
        }
    }
}

unsafe extern "C" fn video_refresh(data: *const c_void, width: c_uint, height: c_uint, pitch: usize) {
    // A null picture repeats the last (`GET_CAN_DUPE`).
    if data.is_null() || width == 0 || height == 0 {
        return;
    }
    // SAFETY: the core's picture is `pitch` bytes a row, `height` rows.
    let bytes = unsafe { std::slice::from_raw_parts(data as *const u8, pitch * height as usize) };
    with(|r| {
        let rgba = lr::to_rgba(r.format, bytes, width as usize, height as usize, pitch);
        r.frame = Some((width, height, rgba));
    });
}

unsafe extern "C" fn audio_sample(left: i16, right: i16) {
    with(|r| r.sound.extend_from_slice(&[left, right]));
}

unsafe extern "C" fn audio_sample_batch(data: *const i16, frames: usize) -> usize {
    // SAFETY: `frames` stereo frames, interleaved.
    let s = unsafe { std::slice::from_raw_parts(data, frames * 2) };
    with(|r| r.sound.extend_from_slice(s));
    frames
}

unsafe extern "C" fn input_poll() {}

unsafe extern "C" fn input_state(port: c_uint, device: c_uint, index: c_uint, id: c_uint) -> i16 {
    with(|r| {
        let Some(pad) = r.pads.get(port as usize) else { return 0 };
        match device {
            lr::DEVICE_JOYPAD if id == lr::DEVICE_ID_JOYPAD_MASK => {
                (0..16).filter(|&b| pad[b] != 0).fold(0i16, |m, b| m | (1 << b) as i16)
            }
            lr::DEVICE_JOYPAD => pad.get(id as usize).filter(|_| id < 16).map_or(0, |&v| i16::from(v != 0)),
            lr::DEVICE_ANALOG => {
                // EmulatorJS's half-axes: 16/17 the left stick's x + and −, 18/19 its y, 20–23
                // the right stick's.
                let base = match index {
                    lr::DEVICE_INDEX_ANALOG_LEFT => 16,
                    lr::DEVICE_INDEX_ANALOG_RIGHT => 20,
                    _ => return 0,
                };
                let at = base + if id == lr::DEVICE_ID_ANALOG_Y { 2 } else { 0 };
                (i32::from(pad[at]) - i32::from(pad[at + 1])).clamp(-0x7fff, 0x7fff) as i16
            }
            _ => 0,
        }
    })
    .unwrap_or(0)
}

/// `latch __retro <core> <rom>`: runs until its stdin closes. The exit code is 0 after a run, 1
/// when the game didn't start (a `Failed` said why).
pub fn main(core: &Path, rom: &Path) -> i32 {
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    let fail = |out: &mut std::io::BufWriter<std::io::StdoutLock<'_>>, why: String| {
        let _ = Up::Failed(why).write(out);
        let _ = out.flush();
        1
    };
    let dir = std::env::temp_dir().join("latch-retro");
    let _ = std::fs::create_dir_all(&dir);
    let Ok(dir) = CString::new(dir.to_string_lossy().into_owned()) else { return fail(&mut out, "bad dir".into()) };
    *RUN.lock().unwrap_or_else(|e| e.into_inner()) = Some(Run {
        format: lr::PIXEL_FORMAT_0RGB1555,
        frame: None,
        sound: Vec::new(),
        pads: [[0; 24]; 4],
        av: None,
        dir,
    });

    // SAFETY: the path is a libretro core the host found where cores go.
    let core = match unsafe { Core::load(core) } {
        Ok(c) => c,
        Err(e) => return fail(&mut out, e),
    };
    // SAFETY: libretro's order: callbacks, init, the game; then frames; then unload and deinit.
    unsafe {
        if (core.api_version)() != lr::API_VERSION {
            return fail(&mut out, "not a libretro API 1 core".into());
        }
        (core.set_environment)(environment);
        (core.set_video_refresh)(video_refresh);
        (core.set_audio_sample)(audio_sample);
        (core.set_audio_sample_batch)(audio_sample_batch);
        (core.set_input_poll)(input_poll);
        (core.set_input_state)(input_state);
        (core.init)();
        let mut info: SystemInfo = std::mem::zeroed();
        (core.get_system_info)(&mut info);
        let Ok(bytes) = std::fs::read(rom) else { return fail(&mut out, "the ROM can't be read".into()) };
        let Ok(path) = CString::new(rom.to_string_lossy().into_owned()) else {
            return fail(&mut out, "bad ROM path".into());
        };
        let game = GameInfo {
            path: path.as_ptr(),
            data: if info.need_fullpath { std::ptr::null() } else { bytes.as_ptr().cast() },
            size: if info.need_fullpath { 0 } else { bytes.len() },
            meta: std::ptr::null(),
        };
        if !(core.load_game)(&game) {
            (core.deinit)();
            return fail(&mut out, "the core couldn't load this game".into());
        }
        let mut av: SystemAvInfo = std::mem::zeroed();
        (core.get_system_av_info)(&mut av);
        with(|r| r.av = Some(av));
        for port in 0..4 {
            (core.set_controller_port_device)(port, lr::DEVICE_JOYPAD);
        }
        let mut told = SystemAvInfo::default();

        let (downs, heard) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut stdin = std::io::stdin().lock();
            while let Ok(d) = Down::read(&mut stdin) {
                if downs.send(d).is_err() {
                    break;
                }
            }
        });
        let mut next = Instant::now();
        'frames: loop {
            loop {
                match heard.try_recv() {
                    Ok(Down::Input { seat, index, value }) => {
                        with(|r| {
                            if let Some(v) = r.pads.get_mut(seat as usize).and_then(|p| p.get_mut(index as usize)) {
                                *v = value;
                            }
                        });
                    }
                    Ok(Down::Reset) => (core.reset)(),
                    Err(TryRecvError::Empty) => break,
                    Err(TryRecvError::Disconnected) => break 'frames,
                }
            }
            let av = with(|r| r.av.unwrap_or_default()).unwrap_or_default();
            if av.timing.fps != told.timing.fps || av.timing.sample_rate != told.timing.sample_rate {
                told = av;
                if (Up::Started { fps: av.timing.fps, sample_rate: av.timing.sample_rate }).write(&mut out).is_err() {
                    break;
                }
            }
            (core.run)();
            let (frame, sound) = with(|r| (r.frame.take(), std::mem::take(&mut r.sound))).unwrap_or_default();
            let sent = frame.map_or(Ok(()), |(width, height, rgba)| Up::Frame { width, height, rgba }.write(&mut out));
            let sent = sent.and_then(|()| if sound.is_empty() { Ok(()) } else { Up::Sound(sound).write(&mut out) });
            if sent.and_then(|()| out.flush()).is_err() {
                break;
            }
            let fps = if av.timing.fps > 1.0 && av.timing.fps.is_finite() { av.timing.fps } else { 60.0 };
            next += Duration::from_secs_f64(1.0 / fps);
            let now = Instant::now();
            if next > now {
                std::thread::sleep(next - now);
            } else if now - next > Duration::from_millis(250) {
                // Far behind (the machine was busy): catch up from now, not frame by frame.
                next = now;
            }
        }
        (core.unload_game)();
        (core.deinit)();
    }
    0
}
