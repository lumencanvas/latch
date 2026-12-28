//! Draco meshes unpacked, as three's `DRACOLoader` has the app's browser unpack them: the same
//! decoder, Google's, built to WebAssembly (`decoder/`), so a mesh comes out the same to the bit.
//! There's no Draco in Rust, and its C++ would be one more library to build for every system.
//!
//! It runs in an interpreter, several times slower than a browser: half a million triangles take a
//! third of a second at best, so call [`decode`] off the frame. Each call starts the decoder afresh.

mod abi;

use std::sync::OnceLock;
use wasmi::{Caller, Engine, Error, Linker, Memory, Module, Store, TypedFunc};

static DECODER: &[u8] = include_bytes!("../decoder/draco_decoder.wasm");

/// The most memory the decoder may have, as its own glue has it.
const MEMORY_LIMIT: u64 = 1 << 31;
const PAGE: u64 = 65536;

/// The typed array an attribute's values are asked for as (`draco::DataType`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    I8 = 1,
    U8 = 2,
    I16 = 3,
    U16 = 4,
    U32 = 6,
    F32 = 9,
}

impl Kind {
    fn bytes(self) -> usize {
        match self {
            Kind::I8 | Kind::U8 => 1,
            Kind::I16 | Kind::U16 => 2,
            Kind::U32 | Kind::F32 => 4,
        }
    }
}

/// A mesh unpacked.
#[derive(Debug, Clone, PartialEq)]
pub struct Mesh {
    /// How many points every attribute has values for.
    pub points: usize,
    /// Its triangles, three points each.
    pub indices: Vec<u32>,
    /// Those asked for, in that order.
    pub attributes: Vec<Attribute>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Attribute {
    /// How many values a point has.
    pub size: usize,
    /// Every point's values, one after another, little-endian.
    pub bytes: Vec<u8>,
}

/// Why a file couldn't be unpacked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Failure {
    /// Its header is of neither thing Draco packs.
    Kind,
    /// The decoder's own words.
    Decoding(String),
    /// It stopped: what it was doing.
    Stopped(String),
}

/// `file`'s mesh, with the attributes of these unique ids.
///
/// # Errors
/// What the decoder says of a file it can't read (glTF's build reads no clouds of points).
pub fn decode(file: &[u8], wanted: &[(u32, Kind)]) -> Result<Mesh, Failure> {
    // `Decoder.GetEncodedGeometryType`.
    let cloud = match file.get(7) {
        Some(0) => true,
        Some(1) => false,
        _ => return Err(Failure::Kind),
    };
    let stopped = |e: Error| Failure::Stopped(e.to_string());
    let mut run = Run::new().map_err(stopped)?;
    match run.mesh(file, cloud, wanted) {
        Ok(Ok(mesh)) => Ok(mesh),
        Ok(Err(said)) => Err(Failure::Decoding(said)),
        Err(e) => Err(stopped(e)),
    }
}

/// The decoder, compiled once and checked as it is.
fn module() -> &'static Module {
    static MODULE: OnceLock<Module> = OnceLock::new();
    MODULE.get_or_init(|| Module::new(&Engine::default(), DECODER).expect("the decoder is a module"))
}

fn linker(engine: &Engine) -> Result<Linker<()>, Error> {
    let mut linker = Linker::new(engine);
    linker.func_wrap("a", abi::THROW, |_: i32, _: i32, _: i32| Err::<(), _>(Error::new("the decoder threw")))?;
    linker.func_wrap("a", abi::ABORT, || Err::<(), _>(Error::new("the decoder aborted")))?;
    linker.func_wrap("a", abi::GROW, |mut caller: Caller<'_, ()>, wanted: i32| -> i32 {
        let Some(memory) = caller.get_export(abi::MEMORY).and_then(wasmi::Extern::into_memory) else { return 0 };
        let (wanted, have) = (u64::from(wanted as u32), memory.size(&caller) * PAGE);
        if wanted > MEMORY_LIMIT {
            return 0;
        }
        // A fifth more than there is, so a mesh doesn't grow it a page at a time.
        let size = wanted.max(have + have / 5).min(MEMORY_LIMIT).div_ceil(PAGE);
        i32::from(memory.grow(&mut caller, size - have / PAGE).is_ok())
    })?;
    linker.func_wrap("a", abi::COPY, |mut caller: Caller<'_, ()>, to: i32, from: i32, n: i32| {
        let memory = caller.get_export(abi::MEMORY).and_then(wasmi::Extern::into_memory);
        let data = memory.ok_or_else(outside)?.data_mut(&mut caller);
        let (to, from, n) = (to as u32 as usize, from as u32 as usize, n as u32 as usize);
        if to.saturating_add(n) > data.len() || from.saturating_add(n) > data.len() {
            return Err(outside());
        }
        data.copy_within(from..from + n, to);
        Ok(())
    })?;
    Ok(linker)
}

fn outside() -> Error {
    Error::new("the decoder reached outside its memory")
}

/// One start of the decoder.
struct Run {
    store: Store<()>,
    instance: wasmi::Instance,
    memory: Memory,
}

impl Run {
    fn new() -> Result<Run, Error> {
        let module = module();
        let mut store = Store::new(module.engine(), ());
        let instance = linker(module.engine())?.instantiate_and_start(&mut store, module)?;
        let memory = instance.get_memory(&store, abi::MEMORY).ok_or_else(outside)?;
        instance.get_typed_func::<(), ()>(&store, abi::START)?.call(&mut store, ())?;
        Ok(Run { store, instance, memory })
    }

    /// One of its functions called: they take and give 32-bit numbers.
    fn call<P: wasmi::WasmParams>(&mut self, name: &str, params: P) -> Result<i32, Error> {
        let f: TypedFunc<P, i32> = self.instance.get_typed_func(&self.store, name)?;
        f.call(&mut self.store, params)
    }

    /// Room for `len` bytes.
    fn room(&mut self, len: usize) -> Result<i32, Error> {
        let len = i32::try_from(len).map_err(|_| outside())?;
        match self.call(abi::MALLOC, len)? {
            0 => Err(Error::new("the decoder ran out of memory")),
            at => Ok(at),
        }
    }

    fn free(&mut self, at: i32) -> Result<(), Error> {
        let f: TypedFunc<i32, ()> = self.instance.get_typed_func(&self.store, abi::FREE)?;
        f.call(&mut self.store, at)
    }

    fn bytes(&self, at: i32, len: usize) -> Result<&[u8], Error> {
        let at = at as u32 as usize;
        self.memory.data(&self.store).get(at..at.saturating_add(len)).ok_or_else(outside)
    }

    /// A C string.
    fn text(&self, at: i32) -> String {
        let from = self.memory.data(&self.store).get(at as u32 as usize..).unwrap_or_default();
        String::from_utf8_lossy(from.split(|b| *b == 0).next().unwrap_or_default()).into_owned()
    }

    /// `DRACOWorker`'s `decodeGeometry`: the mesh, or what the decoder says is wrong with the file.
    fn mesh(&mut self, file: &[u8], cloud: bool, wanted: &[(u32, Kind)]) -> Result<Result<Mesh, String>, Error> {
        let packed = self.room(file.len())?;
        self.memory.write(&mut self.store, packed as u32 as usize, file).map_err(|_| outside())?;
        let decoder = self.call(abi::DECODER, ())?;
        let (make, unpack) = if cloud { (abi::CLOUD, abi::TO_CLOUD) } else { (abi::MESH, abi::TO_MESH) };
        let mesh = self.call(make, ())?;
        let status = self.call(unpack, (decoder, packed, file.len() as i32, mesh))?;
        // (glTF's build takes no clouds: this is where it says so.)
        if self.call(abi::OK, status)? == 0 || cloud {
            let at = self.call(abi::MESSAGE, status)?;
            return Ok(Err(self.text(at)));
        }
        self.free(packed)?;
        let points = self.call(abi::POINTS, mesh)? as u32 as usize;
        let mut attributes = Vec::with_capacity(wanted.len());
        for &(id, kind) in wanted {
            let attribute = self.call(abi::ATTRIBUTE, (decoder, mesh, id as i32))?;
            if attribute == 0 {
                return Ok(Err(format!("it has no attribute {id}")));
            }
            let size = self.call(abi::COMPONENTS, attribute)? as usize;
            let len = points.saturating_mul(size * kind.bytes());
            let at = self.room(len)?;
            self.call(abi::VALUES, (decoder, mesh, attribute, kind as i32, len as i32, at))?;
            attributes.push(Attribute { size, bytes: self.bytes(at, len)?.to_vec() });
            self.free(at)?;
        }
        let len = (self.call(abi::FACES, mesh)? as u32 as usize).saturating_mul(12);
        let at = self.room(len)?;
        self.call(abi::TRIANGLES, (decoder, mesh, len as i32, at))?;
        let index = |b: &[u8]| u32::from_le_bytes([b[0], b[1], b[2], b[3]]);
        let indices = self.bytes(at, len)?.chunks_exact(4).map(index).collect();
        Ok(Ok(Mesh { points, indices, attributes }))
    }
}

#[cfg(test)]
mod tests;
