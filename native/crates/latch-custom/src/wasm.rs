//! `executor.wasm`: a custom node in WebAssembly, of any language. The app runs it with the
//! browser's `WebAssembly`; this host runs it in wasmi, an interpreter. Both speak this ABI (1):
//!
//! The module imports nothing, and exports
//! - `memory`;
//! - `latch_alloc(len: i32) -> i32`: room for `len` bytes, where the host writes the frame's
//!   context;
//! - `latch_run(ptr: i32, len: i32) -> i64`: one frame. The context is at `ptr`, `len` bytes of
//!   UTF-8 JSON: `{"nodeId", "inputs", "controls", "overrides"?, "connectedOutputs", "deltaTime",
//!   "totalTime", "frameCount"}` (the app's `ExecutionContext`, its maps as objects). It returns
//!   where its outputs are, `(ptr << 32) | len`: a JSON object of output port to value, valid until
//!   the next call. Anything but an object is no outputs.
//!
//! Values cross as `JSON.stringify` writes them, typed arrays as arrays of numbers; what JSON
//! can't hold (a texture, a blob, an object of a class) arrives as `null`. Each node has its own
//! instance, so the module's memory is the node's state. A trap is the node's error, and the next
//! frame starts a fresh instance. A frame has [`TIME_LIMIT`] and the memory at most
//! [`MEMORY_LIMIT`], as a Function node's code; the browser has neither limit.

use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::{Map, Value};
use std::sync::Arc;
use std::time::Instant;
use wasmi::{Config, Engine, Linker, Memory, Module, Store, StoreLimits, StoreLimitsBuilder, TypedFunc};

/// The ABI's version, which a module may export as `latch_abi() -> i32`.
pub const ABI: i32 = 1;
/// A frame's time, as a Function node's code has.
pub const TIME_LIMIT: std::time::Duration = latch_code::code::TIME_LIMIT;
/// How much runs between looks at the clock: wasmi counts about one unit an instruction.
const FUEL_SLICE: u64 = 1_000_000;
/// A module's memory, as a Function node's heap.
pub const MEMORY_LIMIT: usize = latch_code::code::MEMORY_LIMIT;

/// A compiled `executor.wasm`.
#[derive(Clone)]
pub struct WasmCode {
    engine: Engine,
    module: Module,
}

impl WasmCode {
    /// The module, compiled and checked: it imports nothing, exports the ABI, and starts.
    pub fn new(bytes: &[u8], _id: &str) -> Result<WasmCode, String> {
        let mut config = Config::default();
        config.consume_fuel(true);
        let engine = Engine::new(&config);
        let module = Module::new(&engine, bytes).map_err(|e| e.to_string())?;
        if let Some(import) = module.imports().next() {
            return Err(format!(
                "it imports {}.{}: an executor.wasm imports nothing (build it for wasm32-unknown-unknown)",
                import.module(),
                import.name()
            ));
        }
        let code = WasmCode { engine, module };
        code.instantiate()?;
        Ok(code)
    }

    /// A node of this type.
    pub fn node(&self) -> WasmNode {
        WasmNode { code: self.clone(), live: None }
    }

    fn instantiate(&self) -> Result<Live, String> {
        let limits = StoreLimitsBuilder::new().memory_size(MEMORY_LIMIT).build();
        let mut store = Store::new(&self.engine, limits);
        store.limiter(|l| l);
        // Its start function, if it has one, gets a slice.
        store.set_fuel(FUEL_SLICE * 100).map_err(|e| e.to_string())?;
        let linker = Linker::<StoreLimits>::new(&self.engine);
        let instance = linker.instantiate_and_start(&mut store, &self.module).map_err(|e| e.to_string())?;
        let memory = instance.get_memory(&store, "memory").ok_or("it exports no memory")?;
        let export = |name: &str| format!("it exports no {name} of the ABI's type");
        let alloc = instance
            .get_typed_func::<i32, i32>(&store, "latch_alloc")
            .map_err(|_| export("latch_alloc(i32) -> i32"))?;
        let run = instance
            .get_typed_func::<(i32, i32), i64>(&store, "latch_run")
            .map_err(|_| export("latch_run(i32, i32) -> i64"))?;
        if let Ok(abi) = instance.get_typed_func::<(), i32>(&store, "latch_abi") {
            let v = abi.call(&mut store, ()).map_err(|e| e.to_string())?;
            if v != ABI {
                return Err(format!("it speaks ABI {v}; this host speaks {ABI}"));
            }
        }
        Ok(Live { store, memory, alloc, run })
    }
}

/// One node of a WebAssembly type.
pub struct WasmNode {
    code: WasmCode,
    live: Option<Live>,
}

struct Live {
    store: Store<StoreLimits>,
    memory: Memory,
    alloc: TypedFunc<i32, i32>,
    run: TypedFunc<(i32, i32), i64>,
}

impl Live {
    /// One call: the context in, the outputs' JSON out, within the frame's time.
    fn call(&mut self, input: &str) -> Result<String, String> {
        let deadline = Instant::now() + TIME_LIMIT;
        let len = i32::try_from(input.len()).map_err(|_| "the context is too big")?;
        let ptr = finish(&mut self.store, &self.alloc, len, deadline)?;
        self.memory
            .write(&mut self.store, ptr as u32 as usize, input.as_bytes())
            .map_err(|_| "latch_alloc gave room outside its memory")?;
        let packed = finish(&mut self.store, &self.run, (ptr, len), deadline)? as u64;
        let (at, n) = ((packed >> 32) as usize, (packed & 0xffff_ffff) as usize);
        let bytes =
            self.memory.data(&self.store).get(at..at + n).ok_or("latch_run's outputs are outside its memory")?;
        String::from_utf8(bytes.to_vec()).map_err(|_| "latch_run's outputs aren't UTF-8".to_owned())
    }
}

/// `func` called to the end, in slices of [`FUEL_SLICE`] with the clock read between them, so
/// the limit is time (as a Function node's), whatever the build's speed.
fn finish<P: wasmi::WasmParams, R: wasmi::WasmResults>(
    store: &mut Store<StoreLimits>,
    func: &TypedFunc<P, R>,
    params: P,
    deadline: Instant,
) -> Result<R, String> {
    use wasmi::TypedResumableCall as Call;
    store.set_fuel(FUEL_SLICE).map_err(|e| e.to_string())?;
    let mut call = func.call_resumable(&mut *store, params).map_err(|e| e.to_string())?;
    loop {
        call = match call {
            Call::Finished(r) => return Ok(r),
            Call::OutOfFuel(paused) => {
                if Instant::now() >= deadline {
                    return Err(format!("Stopped: the node ran longer than {} ms", TIME_LIMIT.as_millis()));
                }
                store.set_fuel(FUEL_SLICE).map_err(|e| e.to_string())?;
                paused.resume(&mut *store).map_err(|e| e.to_string())?
            }
            // It imports nothing, so nothing of the host's can trap.
            Call::HostTrap(_) => return Err("a host function trapped".into()),
        };
    }
}

impl Node for WasmNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        if self.live.is_none() {
            self.live = Some(self.code.instantiate().map_err(NodeError::new)?);
        }
        let live = self.live.as_mut().unwrap_or_else(|| unreachable!("just made"));
        let input = latch_value::json::stringify(&context(ctx)).unwrap_or_else(|| "{}".into());
        match live.call(&input) {
            Ok(text) => match latch_value::json::parse(&text) {
                Ok(Value::Object(out)) => Ok(Arc::unwrap_or_clone(out)),
                Ok(_) => Ok(Map::new()),
                Err(e) => Err(NodeError::new(format!("latch_run's outputs aren't JSON: {e}"))),
            },
            Err(e) => {
                // What a trap left isn't to be trusted: the next frame starts again.
                self.live = None;
                Err(NodeError::new(e))
            }
        }
    }
}

/// The frame's context as the ABI gives it.
fn context(ctx: &Ctx<'_>) -> Value {
    let object = |m: &Map| Value::Object(Arc::new(m.iter().map(|(k, v)| (k.clone(), plain(v))).collect()));
    let mut c = Map::new();
    c.insert("nodeId".into(), Value::from(ctx.node_id));
    c.insert("inputs".into(), object(ctx.inputs));
    c.insert("controls".into(), object(ctx.controls));
    if let Some(o) = ctx.overrides {
        c.insert("overrides".into(), object(o));
    }
    c.insert(
        "connectedOutputs".into(),
        Value::array(ctx.wired_outputs().iter().map(|p| Value::from(p.as_str())).collect()),
    );
    c.insert("deltaTime".into(), Value::Num(ctx.delta_time));
    c.insert("totalTime".into(), Value::Num(ctx.total_time));
    c.insert("frameCount".into(), Value::Num(ctx.frame_count));
    Value::Object(Arc::new(c))
}

/// A value as JSON may carry it: typed arrays as arrays, what isn't data as `null`.
fn plain(v: &Value) -> Value {
    match v {
        Value::Bytes(b) => Value::array(b.iter().map(|&n| Value::Num(f64::from(n))).collect()),
        Value::F32(f) => Value::array(f.iter().map(|&x| Value::Num(f64::from(x))).collect()),
        Value::Array(items) => Value::array(items.iter().map(plain).collect()),
        Value::Object(m) => Value::Object(Arc::new(m.iter().map(|(k, v)| (k.clone(), plain(v))).collect())),
        Value::Opaque(_) | Value::Blob(_) => Value::Null,
        other => other.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_core::EdgeState;

    fn frame(node: &mut WasmNode, inputs: &[(&str, Value)]) -> Result<Outputs, NodeError> {
        let inputs: Map = inputs.iter().map(|(k, v)| ((*k).to_owned(), v.clone())).collect();
        let (controls, mut edges) = (Map::new(), EdgeState::default());
        let mut ctx = Ctx::new(&inputs, &controls, &mut edges);
        node.run(&mut ctx)
    }

    const ALLOC: &str = r#"(func (export "latch_alloc") (param i32) (result i32) (i32.const 1024))"#;

    #[test]
    fn the_context_crosses_as_json_and_the_outputs_come_back() {
        // latch_run hands the context back as its outputs.
        let echo = format!(
            r#"(module (memory (export "memory") 1) {ALLOC}
                (func (export "latch_run") (param $p i32) (param $n i32) (result i64)
                  (i64.or (i64.shl (i64.extend_i32_u (local.get $p)) (i64.const 32)) (i64.extend_i32_u (local.get $n)))))"#
        );
        let mut node = WasmCode::new(echo.as_bytes(), "echo").unwrap().node();
        let out = frame(
            &mut node,
            &[
                ("n", Value::Num(1.5)),
                ("bytes", Value::bytes(vec![1, 2])),
                ("tex", Value::Opaque("Texture".into())),
                ("nan", Value::Num(f64::NAN)),
            ],
        )
        .unwrap();
        let inputs = match &out["inputs"] {
            Value::Object(m) => m.clone(),
            other => panic!("{other:?}"),
        };
        assert_eq!(inputs["n"], Value::Num(1.5));
        assert_eq!(inputs["bytes"], Value::array(vec![Value::Num(1.0), Value::Num(2.0)]));
        assert_eq!(inputs["tex"], Value::Null);
        assert_eq!(inputs["nan"], Value::Null, "as JSON.stringify writes NaN");
        assert_eq!(out["frameCount"], Value::Num(0.0));
        assert!(out.contains_key("connectedOutputs") && !out.contains_key("overrides"));
    }

    #[test]
    fn each_node_keeps_its_own_state_and_a_trap_starts_it_again() {
        // `{"n":0}` whose digit counts the frames.
        let counter = format!(
            r#"(module (memory (export "memory") 1) (data (i32.const 0) "{{\"n\":0}}") {ALLOC}
                (global $calls (mut i32) (i32.const 0))
                (func (export "latch_run") (param i32 i32) (result i64)
                  (global.set $calls (i32.add (global.get $calls) (i32.const 1)))
                  (if (i32.eq (global.get $calls) (i32.const 3)) (then unreachable))
                  (i32.store8 (i32.const 5) (i32.add (i32.load8_u (i32.const 5)) (i32.const 1)))
                  (i64.const 7)))"#
        );
        let code = WasmCode::new(counter.as_bytes(), "counter").unwrap();
        let (mut a, mut b) = (code.node(), code.node());
        let n = |out: Outputs| out["n"].clone();
        assert_eq!(n(frame(&mut a, &[]).unwrap()), Value::Num(1.0));
        assert_eq!(n(frame(&mut a, &[]).unwrap()), Value::Num(2.0));
        assert_eq!(n(frame(&mut b, &[]).unwrap()), Value::Num(1.0), "another node, another instance");
        assert!(frame(&mut a, &[]).unwrap_err().0.contains("unreachable"));
        assert_eq!(n(frame(&mut a, &[]).unwrap()), Value::Num(1.0), "fresh after the trap");
    }

    #[test]
    fn a_loop_stops_when_the_frame_s_fuel_is_spent() {
        let spin = format!(
            r#"(module (memory (export "memory") 1) {ALLOC}
                (func (export "latch_run") (param i32 i32) (result i64) (loop $l (br $l)) (i64.const 0)))"#
        );
        let mut node = WasmCode::new(spin.as_bytes(), "spin").unwrap().node();
        let started = std::time::Instant::now();
        let e = frame(&mut node, &[]).unwrap_err().0;
        assert!(e.contains("ran longer than 1000 ms"), "{e}");
        assert!(started.elapsed() < TIME_LIMIT * 2, "{:?}", started.elapsed());
        eprintln!("a frame's fuel ran out in {:?}", started.elapsed());
    }

    #[test]
    fn a_module_that_imports_or_lacks_the_abi_is_refused() {
        let imports = r#"(module (import "env" "log" (func (param i32))) (memory (export "memory") 1))"#;
        assert!(WasmCode::new(imports.as_bytes(), "x").err().unwrap().contains("imports env.log"));
        let bare = r#"(module (memory (export "memory") 1))"#;
        assert!(WasmCode::new(bare.as_bytes(), "x").err().unwrap().contains("latch_alloc"));
        let future = format!(
            r#"(module (memory (export "memory") 1) {ALLOC}
                (func (export "latch_run") (param i32 i32) (result i64) (i64.const 0))
                (func (export "latch_abi") (result i32) (i32.const 2)))"#
        );
        assert!(WasmCode::new(future.as_bytes(), "x").err().unwrap().contains("ABI 2"));
    }
}
