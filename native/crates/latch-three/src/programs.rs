//! The programs three.c's tables don't have, made off the frame and kept between runs.
//!
//! A material three.c has no program for (a VRM's toon, a glTF's glass in this many lights) is captured from three.js
//! in a small JavaScript engine, which takes a tenth to a third of a second. Built where it's first drawn, that is a
//! stop the audience sees. So the renderer asks [`Programs`] for each one ([`t3_renderer_set_program_source`]):
//!
//! - one built before, by any flow on this computer, is read from a folder;
//! - any other is built on another thread while the show goes on, and what needs it isn't drawn until it's there
//!   ([`Programs::take_pending`] says so, and the host shows the last whole picture). The driver compiles it on one too
//!   ([`t3_renderer_set_async_pipelines`]): a shader it hasn't seen takes it 40 to 100 ms;
//! - a host whose frames must be whole (a test, a run that takes its time over each) has both done there and then.

use crate::sys::*;
use crate::workers;
use std::cell::OnceCell;
use std::collections::{HashMap, HashSet};
use std::ffi::{CStr, CString, c_char, c_void};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

/// How a host wants its programs.
#[derive(Clone, Debug, Default)]
pub struct How {
    /// The folder they're kept in between runs, if they are.
    pub keep: Option<PathBuf>,
    /// Whether a new one is built on another thread while frames go on without it.
    pub background: bool,
}

type Model = Result<CString, String>;

/// What the threads that build them share with the renderer's: those built and not yet taken.
#[derive(Default)]
struct Building {
    ready: Mutex<HashMap<String, Model>>,
    /// The renderer is gone: what isn't begun needn't be.
    over: AtomicBool,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// A renderer's source of programs. It stays where it is while the renderer has it (`install`).
pub struct Programs {
    /// This build's own folder: a model is good for the three.js and the extensions it was made with.
    folder: Option<PathBuf>,
    background: bool,
    building: Arc<Building>,
    /// Asked for, and not taken yet.
    asked: HashSet<String>,
    /// The model last given, which three.c reads until it calls again.
    given: CString,
}

impl Programs {
    pub fn new(how: &How) -> Programs {
        Programs {
            folder: how.keep.as_deref().map(folder),
            background: how.background,
            building: Arc::default(),
            asked: HashSet::new(),
            given: CString::default(),
        }
    }

    /// Makes this the renderer's source.
    ///
    /// # Safety
    /// `r` is live, and draws no more once `self` is dropped or moved.
    pub unsafe fn install(self: &mut Box<Self>, r: *mut t3_renderer) {
        // Safety: as the caller promises.
        unsafe {
            t3_renderer_set_program_source(r, Some(source), &raw mut **self as *mut c_void);
            t3_renderer_set_async_pipelines(r, self.background);
        }
    }

    /// Whether the picture drawn since this was last asked is missing something whose program isn't there yet.
    ///
    /// # Safety
    /// `r` is live.
    pub unsafe fn take_pending(r: *mut t3_renderer) -> bool {
        // Safety: as the caller promises.
        unsafe { t3_renderer_take_pending(r) > 0 }
    }

    /// The model of `state`: `None` when it isn't built yet.
    fn model(&mut self, state: &str) -> Option<Model> {
        if let Some(model) = lock(&self.building.ready).remove(state) {
            self.asked.remove(state);
            return Some(model);
        }
        if self.asked.contains(state) {
            return None;
        }
        if let Some(model) = self.folder.as_deref().and_then(|f| read(f, state)) {
            return Some(Ok(model));
        }
        if !self.background {
            return Some(build(state, self.folder.as_deref()));
        }
        self.asked.insert(state.to_owned());
        let (building, folder, state) = (self.building.clone(), self.folder.clone(), state.to_owned());
        workers::run(move || {
            if !building.over.load(Ordering::Relaxed) {
                let model = build(&state, folder.as_deref());
                lock(&building.ready).insert(state, model);
            }
        });
        None
    }
}

impl Drop for Programs {
    fn drop(&mut self) {
        self.building.over.store(true, Ordering::Relaxed);
    }
}

/// Builds `state`'s model on this thread, and keeps it.
fn build(state: &str, folder: Option<&Path>) -> Model {
    thread_local! {
        /// Kept while the thread lasts: it has three.js parsed.
        static BUILDER: OnceCell<Builder> = const { OnceCell::new() };
    }
    let model = BUILDER.with(|b| b.get_or_init(Builder::new).model(state));
    if let (Some(f), Ok(m)) = (folder, &model) {
        write(f, state, m);
    }
    model
}

/// three.c's builder: one thread's.
struct Builder(*mut t3_program_builder);

impl Builder {
    fn new() -> Builder {
        // Safety: a new builder, freed once by `drop`.
        Builder(unsafe { t3_program_builder_new() })
    }

    fn model(&self, state: &str) -> Model {
        let name = CString::new(state).map_err(|e| e.to_string())?;
        let mut err = [0 as c_char; 1024];
        // Safety: our builder; the text is ours until it's freed.
        unsafe {
            let text = t3_program_builder_model(self.0, name.as_ptr(), true, err.as_mut_ptr(), err.len());
            if text.is_null() {
                return Err(CStr::from_ptr(err.as_ptr()).to_string_lossy().into_owned());
            }
            let model = CStr::from_ptr(text).to_owned();
            t3_program_model_free(text);
            Ok(model)
        }
    }
}

impl Drop for Builder {
    fn drop(&mut self) {
        // Safety: ours, given up once.
        unsafe { t3_program_builder_free(self.0) }
    }
}

/// This build's folder in `keep`. Those of other builds go: nothing would read them again.
fn folder(keep: &Path) -> PathBuf {
    // Safety: it reads three.c's embedded files.
    let mine = keep.join(format!("{:016x}", unsafe { t3_program_builder_version() }));
    if !mine.exists() {
        for old in std::fs::read_dir(keep).into_iter().flatten().flatten() {
            let named =
                old.file_name().to_str().is_some_and(|n| n.len() == 16 && n.bytes().all(|b| b.is_ascii_hexdigit()));
            if named {
                let _ = std::fs::remove_dir_all(old.path());
            }
        }
    }
    mine
}

/// A state's file: its name can be longer than a file's may be.
fn file(folder: &Path, state: &str) -> PathBuf {
    let hash = state.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x100_0000_01b3));
    folder.join(format!("{hash:016x}.json"))
}

fn read(folder: &Path, state: &str) -> Option<CString> {
    CString::new(std::fs::read(file(folder, state)).ok()?).ok()
}

/// Kept if it can be (a full disk or a folder that can't be written only means it's built again), and whole or not at
/// all: another LATCH may be reading.
fn write(folder: &Path, state: &str, model: &CStr) {
    let to = file(folder, state);
    let part = to.with_extension(format!("{}.part", std::process::id()));
    let kept = std::fs::create_dir_all(folder)
        .and_then(|()| std::fs::write(&part, model.to_bytes()))
        .and_then(|()| std::fs::rename(&part, &to));
    if kept.is_err() {
        let _ = std::fs::remove_file(&part);
    }
}

/// three.c's question ([`t3_program_source_fn`]).
unsafe extern "C" fn source(
    user: *mut c_void,
    state: *const c_char,
    _wgpu: bool,
    model: *mut *const c_char,
) -> t3_program_answer {
    // Safety: `user` is the `Programs` `install` was given, which outlives the renderer's draws; three.c's name for the
    // state, and its place for the model.
    unsafe {
        let programs = &mut *(user as *mut Programs);
        let Ok(state) = CStr::from_ptr(state).to_str() else { return T3_PROGRAM_BUILD };
        match programs.model(state) {
            None => T3_PROGRAM_PENDING,
            Some(Ok(text)) => {
                programs.given = text;
                *model = programs.given.as_ptr();
                T3_PROGRAM_GIVEN
            }
            // (tried again there, where three.c says what went wrong)
            Some(Err(_)) => T3_PROGRAM_BUILD,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    const TOON: &str = "lambert+l1001+xmtoon";

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("latch-programs-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn wait(p: &mut Programs, state: &str) -> Model {
        for _ in 0..1200 {
            if let Some(m) = p.model(state) {
                return m;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        panic!("{state} never came");
    }

    #[test]
    fn one_built_on_another_thread_is_the_one_built_here_and_is_read_the_next_time() {
        let keep = scratch("kept");
        let stale = keep.join("0123456789abcdef");
        std::fs::create_dir_all(&stale).unwrap();
        std::fs::write(keep.join("mine.txt"), "not a build's").unwrap();
        let here = Programs::new(&How::default()).model(TOON).unwrap().unwrap();

        let how = How { keep: Some(keep.clone()), background: true };
        let mut p = Programs::new(&how);
        assert!(!stale.exists(), "another build's folder is let go of");
        assert!(keep.join("mine.txt").exists(), "and nothing else");
        assert!(p.model(TOON).is_none(), "not there yet: the frame goes on");
        assert!(p.model(TOON).is_none(), "asked for once");
        assert_eq!(p.asked.len(), 1);
        assert_eq!(wait(&mut p, TOON).unwrap(), here);

        // The next run reads it.
        let mut p = Programs::new(&how);
        assert_eq!(p.model(TOON).unwrap().unwrap(), here);
        assert!(p.asked.is_empty(), "with nothing to build");
        std::fs::remove_dir_all(&keep).unwrap();
    }

    #[test]
    fn one_that_cant_be_built_says_why_and_isnt_kept() {
        let keep = scratch("wrong");
        let mut p = Programs::new(&How { keep: Some(keep.clone()), background: true });
        assert!(wait(&mut p, "lambert+l1001+nonsense").unwrap_err().contains("unknown feature nonsense"));
        assert!(!keep.exists());
    }

    #[test]
    fn a_folder_that_cant_be_written_still_has_its_programs_built() {
        let keep = scratch("file");
        std::fs::write(&keep, "a file where the folder should be").unwrap();
        let mut p = Programs::new(&How { keep: Some(keep.clone()), background: false });
        assert!(p.model(TOON).unwrap().is_ok());
        std::fs::remove_file(&keep).unwrap();
    }
}
