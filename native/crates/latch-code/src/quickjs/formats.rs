//! The data formats' libraries in QuickJS: `services/data/formats.ts` and what it loads, bundled
//! into `formats.js`.
//!
//! One runtime serves every format node, made the first time one runs, as the app loads each
//! library once and shares it.
//!
//! What differs, on purpose:
//! - **No loading frame.** The app loads a format's library the first time a node needs it, and
//!   the node outputs its defaults until it has (a frame or two). Here the libraries are in the
//!   binary, ready from the first frame.
//! - **A memory limit.** The runtime has [`MEMORY_LIMIT`] of heap; a parse that needs more fails
//!   with QuickJS's out-of-memory message on the error output. Nesting deeper than QuickJS's
//!   stack (about V8's depth, not exactly) fails with its message, not V8's.
//! - `console` is silent: yaml warns there about tags it doesn't know.
//!
//! The bundle holds the libraries' browser builds, as the app's does: YAML's `!!binary` reads into
//! bytes through `atob`. (Under Node, where the vector recorder runs, yaml makes a `Buffer`
//! instead, so the stories leave it out.)
//!
//! formats.js is generated, with the libraries' licences at its top: `npm run native:bundles`
//! rebuilds it from `formats.entry.js` (tests/unit/native/bundles.test.ts, which fails
//! while the one checked in is out of date).

use std::sync::{LazyLock, Mutex, PoisonError};

use latch_core::{Ctx, NodeError};
use latch_value::number::to_js_string;
use latch_value::{Map, Value};
use rquickjs::function::Args;
use rquickjs::{Array, Context, Function, Object, Promise, Runtime};

use crate::js::{bridge, from_js, message, runtime, to_js};

/// The runtime's heap, shared by every format node.
pub const MEMORY_LIMIT: usize = 256 << 20;

const BUNDLE: &str = include_str!("../formats.js");

/// The format runtime, or why it couldn't be made.
static FORMATS: LazyLock<Mutex<Result<Formats, String>>> = LazyLock::new(|| Mutex::new(Formats::new()));

struct Formats {
    /// `formatLoadError` for each format that has one.
    load_errors: Map,
    // The runtime after the context (fields drop in order).
    context: Context,
    _runtime: Runtime,
}

impl Formats {
    fn new() -> Result<Formats, String> {
        let (runtime, context) = runtime(MEMORY_LIMIT).map_err(|e| e.to_string())?;
        let load_errors = context.with(|js| {
            let made = (|| -> rquickjs::Result<Map> {
                js.eval::<(), _>(BUNDLE)?;
                js.globals().get::<_, Promise>("__latchFormatsReady")?.finish::<()>()?;
                let api: Object = js.globals().get("__latchFormats")?;
                let mut errors = Map::new();
                for pair in api.get::<_, Function>("loadErrors")?.call::<_, Array>(())?.iter::<Array>() {
                    let pair = pair?;
                    if let Some(e) = pair.get::<Option<String>>(1)? {
                        errors.insert(pair.get(0)?, Value::Str(e));
                    }
                }
                Ok(errors)
            })();
            made.map_err(|e| match e {
                rquickjs::Error::Exception => message(&js.catch()),
                e => e.to_string(),
            })
        })?;
        Ok(Formats { load_errors, context, _runtime: runtime })
    }
}

/// Whether a format's library is there: always, in the binary, unless the runtime couldn't be made.
pub fn ready(_ctx: &mut Ctx<'_>, kind: &str) -> Result<bool, String> {
    match &*FORMATS.lock().unwrap_or_else(PoisonError::into_inner) {
        Ok(f) => match f.load_errors.get(kind) {
            Some(why) => Err(to_js_string(why)),
            None => Ok(true),
        },
        Err(e) => Err(e.clone()),
    }
}

/// Call one of `formats.entry.js`'s functions.
pub fn call(_ctx: &mut Ctx<'_>, name: &str, args: &[Value]) -> Result<Value, NodeError> {
    let formats = FORMATS.lock().unwrap_or_else(PoisonError::into_inner);
    let formats = formats.as_ref().map_err(|e| NodeError::new(e.clone()))?;
    formats.context.with(|js| {
        let called = (|| -> rquickjs::Result<Value> {
            let bridge = bridge(&js)?;
            let f: Function = js.globals().get::<_, Object>("__latchFormats")?.get(name)?;
            let mut call = Args::new(js.clone(), args.len());
            for a in args {
                call.push_arg(to_js(&js, &bridge, a)?)?;
            }
            from_js(&bridge, f.call_arg(call)?)
        })();
        called.map_err(|e| match e {
            rquickjs::Error::Exception => NodeError::new(message(&js.catch())),
            e => NodeError::new(e.to_string()),
        })
    })
}
