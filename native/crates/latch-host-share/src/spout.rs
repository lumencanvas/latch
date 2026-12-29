//! Spout, as its SDK speaks it (`SpoutSenderNames`, `SpoutSharedMemory`, `SpoutFrameCount`,
//! `SpoutDirectX`):
//!
//! - `SpoutSenderNames` is shared memory with every sender's name, 256 bytes each, sorted, ended by
//!   an empty one; `ActiveSenderName` has the one a receiver takes unless told otherwise.
//! - Each sender has shared memory by its own name, saying its size and its texture's handle.
//! - The texture is Direct3D 11's, shared between programs; a mutex keeps one from reading it while
//!   it's written, and a semaphore's count is its frame number.
//!
//! Each piece of shared memory has a mutex of its own, `<name>_mutex`.

use crate::{Picture, Source, swap_copy};
use std::collections::BTreeSet;
use std::sync::{Mutex, MutexGuard};
use windows::Win32::Foundation::{CloseHandle, HANDLE, HMODULE, INVALID_HANDLE_VALUE, WAIT_ABANDONED, WAIT_OBJECT_0};
use windows::Win32::Graphics::Direct3D::{D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP};
use windows::Win32::Graphics::Direct3D11::{
    D3D11_BIND_RENDER_TARGET, D3D11_BIND_SHADER_RESOURCE, D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
    D3D11_MAP_READ, D3D11_MAPPED_SUBRESOURCE, D3D11_RESOURCE_MISC_SHARED, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC,
    D3D11_USAGE_DEFAULT, D3D11_USAGE_STAGING, D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D,
};
use windows::Win32::Graphics::Dxgi::Common::{
    DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_FORMAT_B8G8R8X8_UNORM, DXGI_FORMAT_R8G8B8A8_UNORM, DXGI_SAMPLE_DESC,
};
use windows::Win32::Graphics::Dxgi::IDXGIResource;
use windows::Win32::System::Memory::{
    CreateFileMappingA, FILE_MAP_ALL_ACCESS, MEMORY_MAPPED_VIEW_ADDRESS, MapViewOfFile, OpenFileMappingA,
    PAGE_READWRITE, UnmapViewOfFile,
};
use windows::Win32::System::Threading::{
    CreateMutexA, CreateSemaphoreA, OpenSemaphoreW, ReleaseMutex, ReleaseSemaphore, SEMAPHORE_MODIFY_STATE,
    SYNCHRONIZATION_SYNCHRONIZE, WaitForSingleObject,
};
use windows::core::{Interface, PCSTR, PCWSTR};

pub const NAME: &str = "Spout";

const NAMES: &str = "SpoutSenderNames";
const ACTIVE: &str = "ActiveSenderName";
const NAME_BYTES: usize = 256;
/// The SDK's own default.
const MOST_SENDERS: usize = 64;
/// `SharedTextureInfo`: the handle, width, height, format and usage, a description (the program's
/// path), and the partner's flags.
const INFO_BYTES: usize = 280;
/// How long the SDK waits for a mutex: four frames at 60 a second.
const PATIENCE_MS: u32 = 67;

fn why(what: &str, e: windows::core::Error) -> String {
    format!("Spout: {what}: {}", e.message())
}

fn c(name: &str) -> Vec<u8> {
    name.bytes().filter(|b| *b != 0).chain([0]).collect()
}

/// A handle closed with it.
struct Handle(HANDLE);
// SAFETY: a kernel object's handle may be used from any thread.
unsafe impl Send for Handle {}
impl Drop for Handle {
    fn drop(&mut self) {
        // SAFETY: this is its only owner.
        let _ = unsafe { CloseHandle(self.0) };
    }
}

fn mutex(name: &str) -> Option<Handle> {
    let name = c(name);
    // SAFETY: a C string.
    unsafe { CreateMutexA(None, false, PCSTR(name.as_ptr())) }.ok().map(Handle)
}

/// Runs `f` holding `mutex`, unless it isn't to be had in time.
fn holding<T>(mutex: &Handle, f: impl FnOnce() -> T) -> Option<T> {
    // SAFETY: the handle is a mutex's.
    let got = unsafe { WaitForSingleObject(mutex.0, PATIENCE_MS) };
    // (abandoned: its holder crashed, and it's this thread's now)
    if got != WAIT_OBJECT_0 && got != WAIT_ABANDONED {
        return None;
    }
    let out = f();
    // SAFETY: held.
    let _ = unsafe { ReleaseMutex(mutex.0) };
    Some(out)
}

/// Memory shared by name, there while anyone has it open.
struct Shared {
    view: MEMORY_MAPPED_VIEW_ADDRESS,
    len: usize,
    mutex: Handle,
    _map: Handle,
}
// SAFETY: the view is only reached under its mutex.
unsafe impl Send for Shared {}

impl Shared {
    fn create(name: &str, len: usize) -> Option<Shared> {
        let c_name = c(name);
        let size = u32::try_from(len).ok()?;
        // SAFETY: a C string, and memory of no file.
        let map =
            unsafe { CreateFileMappingA(INVALID_HANDLE_VALUE, None, PAGE_READWRITE, 0, size, PCSTR(c_name.as_ptr())) };
        Shared::view(Handle(map.ok()?), name, len)
    }
    fn open(name: &str, len: usize) -> Option<Shared> {
        let c_name = c(name);
        // SAFETY: a C string.
        let map = unsafe { OpenFileMappingA(FILE_MAP_ALL_ACCESS.0, false, PCSTR(c_name.as_ptr())) };
        Shared::view(Handle(map.ok()?), name, len)
    }
    /// The first `len` bytes. (Asked for more than there is, Windows says no.)
    fn view(map: Handle, name: &str, len: usize) -> Option<Shared> {
        let mutex = mutex(&format!("{name}_mutex"))?;
        // SAFETY: a mapping's handle.
        let view = unsafe { MapViewOfFile(map.0, FILE_MAP_ALL_ACCESS, 0, 0, len) };
        (!view.Value.is_null()).then_some(Shared { view, len, mutex, _map: map })
    }
    fn with<T>(&self, f: impl FnOnce(&mut [u8]) -> T) -> Option<T> {
        holding(&self.mutex, || {
            // SAFETY: the view has `len` bytes, and every program reaches them under the mutex.
            f(unsafe { std::slice::from_raw_parts_mut(self.view.Value.cast::<u8>(), self.len) })
        })
    }
}

impl Drop for Shared {
    fn drop(&mut self) {
        // SAFETY: mapped in `view`.
        let _ = unsafe { UnmapViewOfFile(self.view) };
    }
}

fn read_name(bytes: &[u8]) -> Vec<u8> {
    bytes.iter().copied().take_while(|b| *b != 0).collect()
}

fn read_names(list: &[u8]) -> BTreeSet<Vec<u8>> {
    list.chunks_exact(NAME_BYTES).map(read_name).take_while(|n| !n.is_empty()).collect()
}

fn write_names(list: &mut [u8], names: &BTreeSet<Vec<u8>>) {
    list.fill(0);
    for (slot, name) in list.chunks_exact_mut(NAME_BYTES).zip(names) {
        slot[..name.len()].copy_from_slice(name);
    }
}

/// A sender's `SharedTextureInfo`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Info {
    handle: u32,
    width: u32,
    height: u32,
    format: u32,
}

impl Info {
    fn read(bytes: &[u8]) -> Info {
        let n = |i: usize| u32::from_le_bytes([bytes[i * 4], bytes[i * 4 + 1], bytes[i * 4 + 2], bytes[i * 4 + 3]]);
        Info { handle: n(0), width: n(1), height: n(2), format: n(3) }
    }
    fn write(&self, bytes: &mut [u8], program: &str) {
        bytes.fill(0);
        for (i, n) in [self.handle, self.width, self.height, self.format].into_iter().enumerate() {
            bytes[i * 4..][..4].copy_from_slice(&n.to_le_bytes());
        }
        let path = &program.as_bytes()[..program.len().min(NAME_BYTES - 1)];
        bytes[20..][..path.len()].copy_from_slice(path);
    }
}

/// This program's own senders, by name.
fn ours() -> MutexGuard<'static, BTreeSet<String>> {
    static OURS: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());
    OURS.lock().unwrap_or_else(|e| e.into_inner())
}

/// The senders there are. One whose program crashed left its name behind, but not its memory.
pub fn sources() -> Vec<Source> {
    let names = Shared::open(NAMES, MOST_SENDERS * NAME_BYTES).and_then(|s| s.with(|list| read_names(list)));
    let source = |name: Vec<u8>| {
        let name = String::from_utf8(name).ok()?;
        let path = Shared::open(&name, INFO_BYTES)?.with(|b| read_name(&b[20..20 + NAME_BYTES]))?;
        let path = String::from_utf8_lossy(&path).into_owned();
        let app = path.rsplit(['\\', '/']).next().unwrap_or_default();
        let app = app.strip_suffix(".exe").unwrap_or(app).to_owned();
        let ours = ours().contains(&name);
        Some(Source { id: name.clone(), name, app, ours })
    };
    names.unwrap_or_default().into_iter().filter_map(source).collect()
}

/// Nothing needs hearing on Windows: see the Mac's.
pub fn pump() {}

// ---- Direct3D ----

struct Gpu {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
}

fn gpu() -> Result<Gpu, String> {
    let mut failed = None;
    for driver in [D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP] {
        let (mut device, mut context) = (None, None);
        // SAFETY: both are written when it succeeds.
        let made = unsafe {
            D3D11CreateDevice(
                None,
                driver,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )
        };
        match (made, device, context) {
            (Ok(()), Some(device), Some(context)) => return Ok(Gpu { device, context }),
            (Err(e), ..) => failed = Some(e),
            _ => {}
        }
    }
    Err(failed.map_or_else(|| "Spout: no graphics device".into(), |e| why("no graphics device", e)))
}

impl Gpu {
    fn texture(&self, desc: &D3D11_TEXTURE2D_DESC) -> Result<ID3D11Texture2D, String> {
        let mut texture = None;
        // SAFETY: written when it succeeds.
        unsafe { self.device.CreateTexture2D(desc, None, Some(&mut texture)) }
            .map_err(|e| why("no memory for the picture", e))?;
        texture.ok_or_else(|| "Spout: no memory for the picture".into())
    }
}

fn picture_desc(width: u32, height: u32) -> D3D11_TEXTURE2D_DESC {
    D3D11_TEXTURE2D_DESC {
        Width: width,
        Height: height,
        MipLevels: 1,
        ArraySize: 1,
        Format: DXGI_FORMAT_B8G8R8A8_UNORM,
        SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
        ..Default::default()
    }
}

// ---- Sending ----

/// A picture this program shares, there for others until it's dropped.
pub struct Sender {
    name: String,
    names: Shared,
    /// Held so the active sender's name stays.
    _active: Option<Shared>,
    info: Shared,
    access: Handle,
    frames: Handle,
    gpu: Gpu,
    texture: Option<(ID3D11Texture2D, u32, u32)>,
    ready: Vec<u8>,
    program: String,
}

impl Sender {
    /// Shares under `name`, or under `name_1`, `name_2`… when it's taken.
    pub fn new(name: &str) -> Result<Sender, String> {
        let gpu = gpu()?;
        let no = |what: &str| format!("Spout: the system gave no {what}");
        let wanted: String = name.chars().filter(|c| *c != '\0').collect();
        let wanted = if wanted.trim().is_empty() { "LATCH".to_owned() } else { wanted };
        // (room for `_12`, on a character's edge)
        let mut end = wanted.len().min(NAME_BYTES - 8);
        while !wanted.is_char_boundary(end) {
            end -= 1;
        }
        let wanted = &wanted[..end];

        let names = Shared::create(NAMES, MOST_SENDERS * NAME_BYTES).ok_or_else(|| no("shared memory"))?;
        let (name, info) = names
            .with(|list| {
                let mut all = read_names(list);
                // Names whose programs crashed go, as the SDK clears them.
                all.retain(|n| std::str::from_utf8(n).is_ok_and(|n| Shared::open(n, INFO_BYTES).is_some()));
                if all.len() >= MOST_SENDERS {
                    return None;
                }
                let mut name = wanted.to_owned();
                let mut n = 0;
                while all.contains(name.as_bytes()) {
                    n += 1;
                    name = format!("{wanted}_{n}");
                }
                let info = Shared::create(&name, INFO_BYTES)?;
                all.insert(name.clone().into_bytes());
                write_names(list, &all);
                Some((name, info))
            })
            .flatten()
            .ok_or_else(|| no("room for another sender"))?;
        let active = Shared::create(ACTIVE, NAME_BYTES);
        if let Some(a) = &active {
            a.with(|b| {
                b.fill(0);
                b[..name.len()].copy_from_slice(name.as_bytes());
            });
        }
        let access = mutex(&format!("{name}_SpoutAccessMutex")).ok_or_else(|| no("mutex"))?;
        let count = c(&format!("{name}_Count_Semaphore"));
        // SAFETY: a C string.
        let frames = unsafe { CreateSemaphoreA(None, 1, i32::MAX, PCSTR(count.as_ptr())) }
            .map(Handle)
            .map_err(|e| why("no frame count", e))?;
        ours().insert(name.clone());
        let program = std::env::current_exe().map(|p| p.display().to_string()).unwrap_or_default();
        Ok(Sender {
            name,
            names,
            _active: active,
            info,
            access,
            frames,
            gpu,
            texture: None,
            ready: Vec::new(),
            program,
        })
    }

    /// Spout doesn't say who's looking.
    pub fn watched(&self) -> bool {
        true
    }

    pub fn send(&mut self, width: u32, height: u32, rgba: &[u8], flip: bool) -> Result<(), String> {
        let (w, h) = (width as usize, height as usize);
        if w == 0 || h == 0 || rgba.len() < w * h * 4 {
            return Err("Spout: a picture without its pixels".into());
        }
        if self.texture.as_ref().is_none_or(|(_, tw, th)| (*tw, *th) != (width, height)) {
            let texture = self.gpu.texture(&D3D11_TEXTURE2D_DESC {
                Usage: D3D11_USAGE_DEFAULT,
                BindFlags: (D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_SHADER_RESOURCE.0) as u32,
                MiscFlags: D3D11_RESOURCE_MISC_SHARED.0 as u32,
                ..picture_desc(width, height)
            })?;
            let resource: IDXGIResource = texture.cast().map_err(|e| why("the picture can't be shared", e))?;
            // SAFETY: the texture was made to be shared.
            let handle = unsafe { resource.GetSharedHandle() }.map_err(|e| why("the picture can't be shared", e))?;
            // (a shared handle fits 32 bits, which is all the others read)
            let format = DXGI_FORMAT_B8G8R8A8_UNORM.0 as u32;
            let info = Info { handle: handle.0 as usize as u32, width, height, format };
            self.info.with(|b| info.write(b, &self.program)).ok_or("Spout: the sender's details are in use")?;
            self.texture = Some((texture, width, height));
        }
        let (texture, ..) = self.texture.as_ref().expect("made above");
        self.ready.resize(w * h * 4, 0);
        swap_copy(rgba, w * 4, &mut self.ready, w * 4, w, h, flip);
        let context = &self.gpu.context;
        // A receiver that holds on to the picture costs this frame, not the show.
        holding(&self.access, || {
            // SAFETY: `ready` has the texture's `h` rows of `w` pixels.
            unsafe { context.UpdateSubresource(texture, 0, None, self.ready.as_ptr().cast(), width * 4, 0) };
            // SAFETY: nothing to it. Other devices see what's been written once it's flushed.
            unsafe { context.Flush() };
        });
        // One more frame: the count taken and given back with another.
        // SAFETY: the handle is a semaphore's.
        unsafe {
            if WaitForSingleObject(self.frames.0, 0) == WAIT_OBJECT_0 {
                let _ = ReleaseSemaphore(self.frames.0, 2, None);
            }
        }
        Ok(())
    }
}

impl Drop for Sender {
    fn drop(&mut self) {
        ours().remove(&self.name);
        let left = self.names.with(|list| {
            let mut all = read_names(list);
            all.remove(self.name.as_bytes());
            write_names(list, &all);
            all.into_iter().next()
        });
        // The next one is active, if this was.
        if let (Some(Some(next)), Some(active)) = (left, &self._active) {
            active.with(|b| {
                if read_name(b) == self.name.as_bytes() {
                    b.fill(0);
                    b[..next.len()].copy_from_slice(&next);
                }
            });
        }
    }
}

// ---- Receiving ----

/// A sender's texture.
struct Opened {
    /// What its shared memory said when it was opened, and what the texture itself says.
    said: Info,
    is: Info,
    theirs: ID3D11Texture2D,
    mine: ID3D11Texture2D,
}

/// Another program's picture, being watched.
pub struct Receiver {
    name: String,
    gpu: Gpu,
    access: Option<Handle>,
    /// Its frame count, from a sender that keeps one.
    frames: Option<Handle>,
    seen: Option<i32>,
    /// Its texture as opened here, and one the processor can read.
    texture: Option<Opened>,
}

impl Receiver {
    pub fn open(source: &Source) -> Result<Receiver, String> {
        // (there's no OpenSemaphoreA here. A name that isn't ASCII isn't found, and every picture is new.)
        let count: Vec<u16> = format!("{}_Count_Semaphore\0", source.id).encode_utf16().collect();
        let access = SEMAPHORE_MODIFY_STATE | SYNCHRONIZATION_SYNCHRONIZE;
        // SAFETY: ends with a zero.
        let frames = unsafe { OpenSemaphoreW(access, false, PCWSTR(count.as_ptr())) };
        Ok(Receiver {
            gpu: gpu()?,
            access: mutex(&format!("{}_SpoutAccessMutex", source.id)),
            frames: frames.ok().map(Handle),
            name: source.id.clone(),
            seen: None,
            texture: None,
        })
    }

    fn info(&self) -> Option<Info> {
        Shared::open(&self.name, INFO_BYTES)?.with(|b| Info::read(b))
    }

    /// Its program still shares it.
    pub fn alive(&self) -> bool {
        Shared::open(&self.name, INFO_BYTES).is_some()
    }

    /// The sender's frame number: its semaphore's count, taken and given back.
    fn frame(&self) -> Option<i32> {
        let frames = self.frames.as_ref()?;
        let mut before = 0;
        // SAFETY: the handle is a semaphore's.
        unsafe {
            if WaitForSingleObject(frames.0, 0) != WAIT_OBJECT_0 {
                return None;
            }
            ReleaseSemaphore(frames.0, 1, Some(&mut before)).ok()?;
        }
        // (a sender that doesn't count leaves it where it was made)
        (before > 0).then_some(before)
    }

    /// The newest picture, unless it's known to be the one taken last.
    pub fn take(&mut self, flip: bool) -> Option<Picture> {
        let info = self.info()?;
        if info.handle == 0 || info.width == 0 || info.height == 0 {
            return None;
        }
        if self.texture.as_ref().is_none_or(|t| t.said != info) {
            self.texture = Some(self.open_texture(info)?);
            self.seen = None;
        }
        let frame = self.frame();
        if frame.is_some() && frame == self.seen {
            return None;
        }
        let Opened { is: info, theirs, mine, .. } = self.texture.as_ref()?;
        let context = &self.gpu.context;
        // SAFETY: two textures of this device, of one size and format.
        let copy = || unsafe { context.CopyResource(mine, theirs) };
        match &self.access {
            Some(access) => holding(access, copy)?,
            None => copy(),
        }
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        // SAFETY: `mine` was made to be read, and is unmapped below.
        unsafe { context.Map(mine, 0, D3D11_MAP_READ, 0, Some(&mut mapped)) }.ok()?;
        let (w, h, row) = (info.width as usize, info.height as usize, mapped.RowPitch as usize);
        // SAFETY: a mapped texture has `RowPitch` bytes for each of its rows, but perhaps not for its last.
        let from = unsafe { std::slice::from_raw_parts(mapped.pData.cast_const().cast::<u8>(), row * (h - 1) + w * 4) };
        let mut rgba = vec![0; w * h * 4];
        if info.format == DXGI_FORMAT_R8G8B8A8_UNORM.0 as u32 {
            for y in 0..h {
                let line = if flip { h - 1 - y } else { y };
                rgba[y * w * 4..][..w * 4].copy_from_slice(&from[line * row..][..w * 4]);
            }
        } else {
            swap_copy(from, row, &mut rgba, w * 4, w, h, flip);
        }
        if info.format == DXGI_FORMAT_B8G8R8X8_UNORM.0 as u32 {
            rgba.chunks_exact_mut(4).for_each(|p| p[3] = 255);
        }
        // SAFETY: mapped above.
        unsafe { context.Unmap(mine, 0) };
        self.seen = frame;
        Some(Picture { width: info.width, height: info.height, rgba })
    }

    /// The sender's texture, unless it's of a kind that isn't 8 bits a channel.
    fn open_texture(&self, info: Info) -> Option<Opened> {
        // As the SDK widens it: with its sign.
        let handle = HANDLE(info.handle.cast_signed() as isize as *mut std::ffi::c_void);
        let mut theirs: Option<ID3D11Texture2D> = None;
        // SAFETY: Windows refuses a handle that isn't a shared texture's.
        unsafe { self.gpu.device.OpenSharedResource(handle, &mut theirs) }.ok()?;
        let theirs = theirs?;
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        // SAFETY: written.
        unsafe { theirs.GetDesc(&mut desc) };
        if ![DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_FORMAT_B8G8R8X8_UNORM, DXGI_FORMAT_R8G8B8A8_UNORM].contains(&desc.Format)
        {
            return None;
        }
        // (what the texture says of itself, over what the shared memory does)
        let mine = self
            .gpu
            .texture(&D3D11_TEXTURE2D_DESC {
                Format: desc.Format,
                Usage: D3D11_USAGE_STAGING,
                CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                ..picture_desc(desc.Width, desc.Height)
            })
            .ok()?;
        let is = Info { width: desc.Width, height: desc.Height, format: desc.Format.0 as u32, ..info };
        Some(Opened { said: info, is, theirs, mine })
    }
}
