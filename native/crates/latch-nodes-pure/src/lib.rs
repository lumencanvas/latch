//! Native executors for LATCH's pure nodes. Each module mirrors one `node.ts` under
//! `src/renderer/registry/<category>/<id>/` line for line; the replay vectors recorded from the
//! TypeScript tests (`tests/vectors.rs`) are what keep the two the same behaviour.
//!
//! Adding a node: write `<category>/<id_with_underscores>.rs`, add it to [`REGISTRY`], run
//! `LATCH_WRITE_PORTED=1 cargo test --test vectors ported_json` to list it in `native/ported.json`
//! (so the TypeScript side records vectors for it), then record and replay.
//!
//! A host adds these nodes to its [`latch_core::registry::Registry`] with [`register`].

use latch_core::Node;
use latch_core::registry::Registry;

pub mod code;
pub mod curve;
pub mod data;
pub mod debug;
pub mod inputs;
pub mod logic;
pub mod math;
pub mod messaging;
pub mod string;
pub mod subflows;
pub mod timing;

/// A ported node: its id, how to make an instance, and how many ulps its numeric outputs may
/// differ from V8's by. Non-zero only where an output passes through `sin`, `cos`, `tan`, `exp`,
/// `log`, `pow` or `atan2`: V8's results aren't correctly rounded and change between versions;
/// ours come from the `libm` crate (`latch_value::math`).
pub struct Ported {
    pub id: &'static str,
    pub create: fn() -> Box<dyn Node>,
    pub ulps: u64,
}

fn make<T: Node + Default + 'static>() -> Box<dyn Node> {
    Box::new(T::default())
}

/// Nodes compared within a relative tolerance (of `max(1, |value|)`) rather than in ulps, because
/// they magnify a last-bit difference that no implementation can avoid.
///
/// `random`: a wired seed on Uniform hashes as `fract(sin(seed × 12.9898) × 43758.5453)`. V8's
/// `sin` itself changes in the last bit between versions (Node 22 and 24 disagree), and the hash
/// multiplies that bit by about 2^15, about 2e-11 in the draw. Scaled by Max − Min, 1e-9 covers it
/// and is still far below any real mistake.
pub static TOLERANCE: &[(&str, f64)] = &[("random", 1e-9)];

/// A node's relative tolerance, if it has one (see [`TOLERANCE`]).
pub fn tolerance(id: &str) -> Option<f64> {
    TOLERANCE.iter().find(|(t, _)| *t == id).map(|&(_, tol)| tol)
}

/// Every ported node, sorted by id.
pub static REGISTRY: &[Ported] = &[
    Ported { id: "abs", create: make::<math::abs::Abs>, ulps: 0 },
    Ported { id: "add", create: make::<math::add::Add>, ulps: 0 },
    Ported { id: "and", create: make::<logic::and::And>, ulps: 0 },
    Ported { id: "array-contains", create: make::<data::array_contains::ArrayContains>, ulps: 0 },
    Ported { id: "array-filter-nulls", create: make::<data::array_filter_nulls::ArrayFilterNulls>, ulps: 0 },
    Ported { id: "array-first-last", create: make::<data::array_first_last::ArrayFirstLast>, ulps: 0 },
    Ported { id: "array-get", create: make::<data::array_get::ArrayGet>, ulps: 0 },
    Ported { id: "array-join", create: make::<data::array_join::ArrayJoin>, ulps: 0 },
    Ported { id: "array-length", create: make::<data::array_length::ArrayLength>, ulps: 0 },
    Ported { id: "array-push", create: make::<data::array_push::ArrayPush>, ulps: 0 },
    Ported { id: "array-range", create: make::<data::array_range::ArrayRange>, ulps: 0 },
    Ported { id: "array-reverse", create: make::<data::array_reverse::ArrayReverse>, ulps: 0 },
    Ported { id: "array-slice", create: make::<data::array_slice::ArraySlice>, ulps: 0 },
    Ported { id: "array-unique", create: make::<data::array_unique::ArrayUnique>, ulps: 0 },
    Ported { id: "atan2", create: make::<math::atan2::Atan2>, ulps: 4 },
    Ported { id: "batch", create: make::<data::batch::Batch>, ulps: 0 },
    Ported { id: "catch-errors", create: make::<logic::catch_errors::CatchErrors>, ulps: 0 },
    Ported { id: "chance", create: make::<logic::chance::Chance>, ulps: 0 },
    Ported { id: "changed", create: make::<logic::changed::Changed>, ulps: 0 },
    Ported { id: "clamp", create: make::<math::clamp::Clamp>, ulps: 0 },
    Ported { id: "coalesce", create: make::<logic::coalesce::Coalesce>, ulps: 0 },
    Ported { id: "compare", create: make::<logic::compare::Compare>, ulps: 0 },
    Ported { id: "constant", create: make::<inputs::Constant>, ulps: 0 },
    Ported { id: "copy-index", create: make::<subflows::CopyIndex>, ulps: 0 },
    Ported { id: "counter", create: make::<code::counter::Counter>, ulps: 0 },
    Ported { id: "cue-list", create: make::<timing::cue_list::CueList>, ulps: 0 },
    Ported { id: "debounce", create: make::<data::debounce::Debounce>, ulps: 0 },
    Ported { id: "default-value", create: make::<logic::default_value::DefaultValue>, ulps: 0 },
    Ported { id: "delay", create: make::<timing::delay::Delay>, ulps: 0 },
    Ported { id: "derivative", create: make::<math::signal::Derivative>, ulps: 0 },
    Ported { id: "dispatch", create: make::<logic::dispatch::Dispatch>, ulps: 0 },
    Ported { id: "divide", create: make::<math::divide::Divide>, ulps: 0 },
    Ported { id: "easing", create: make::<math::easing::Easing>, ulps: 4 },
    Ported { id: "edge", create: make::<logic::edge::Edge>, ulps: 0 },
    Ported { id: "equals", create: make::<logic::equals::Equals>, ulps: 0 },
    Ported { id: "euclidean", create: make::<timing::euclidean::Euclidean>, ulps: 0 },
    Ported { id: "gate", create: make::<logic::gate::Gate>, ulps: 0 },
    Ported { id: "histogram", create: make::<math::histogram::Histogram>, ulps: 0 },
    Ported { id: "in-range", create: make::<logic::in_range::InRange>, ulps: 0 },
    Ported { id: "integral", create: make::<math::signal::Integral>, ulps: 0 },
    Ported { id: "interval", create: make::<timing::interval::Interval>, ulps: 0 },
    Ported { id: "is-empty", create: make::<logic::is_empty::IsEmpty>, ulps: 0 },
    Ported { id: "is-null", create: make::<logic::is_null::IsNull>, ulps: 0 },
    Ported { id: "join", create: make::<data::join::Join>, ulps: 0 },
    Ported { id: "json-parse", create: make::<data::json_parse::JsonParse>, ulps: 0 },
    Ported { id: "json-stringify", create: make::<data::json_stringify::JsonStringify>, ulps: 0 },
    Ported { id: "keyboard", create: make::<inputs::Keyboard>, ulps: 0 },
    Ported { id: "knob", create: make::<inputs::Knob>, ulps: 0 },
    Ported { id: "latch", create: make::<logic::latch::Latch>, ulps: 0 },
    Ported { id: "lerp", create: make::<math::lerp::Lerp>, ulps: 0 },
    Ported { id: "lfo", create: make::<timing::lfo::Lfo>, ulps: 4 },
    Ported { id: "map-range", create: make::<math::map_range::MapRange>, ulps: 0 },
    Ported { id: "match-value", create: make::<logic::match_value::MatchValue>, ulps: 0 },
    Ported { id: "max", create: make::<math::max::Max>, ulps: 0 },
    Ported { id: "metronome", create: make::<timing::metronome::Metronome>, ulps: 0 },
    Ported { id: "min", create: make::<math::min::Min>, ulps: 0 },
    Ported { id: "modulo", create: make::<math::modulo::Modulo>, ulps: 0 },
    Ported { id: "monitor", create: make::<debug::Monitor>, ulps: 0 },
    Ported { id: "multiply", create: make::<math::multiply::Multiply>, ulps: 0 },
    Ported { id: "noise", create: make::<math::noise::Noise>, ulps: 0 },
    Ported { id: "not", create: make::<logic::not::Not>, ulps: 0 },
    Ported { id: "object-create", create: make::<data::object_create::ObjectCreate>, ulps: 0 },
    Ported { id: "object-entries", create: make::<data::object_entries::ObjectEntries>, ulps: 0 },
    Ported { id: "object-get", create: make::<data::object_get::ObjectGet>, ulps: 0 },
    Ported { id: "object-has", create: make::<data::object_has::ObjectHas>, ulps: 0 },
    Ported { id: "object-keys", create: make::<data::object_keys::ObjectKeys>, ulps: 0 },
    Ported { id: "object-merge", create: make::<data::object_merge::ObjectMerge>, ulps: 0 },
    Ported { id: "object-set", create: make::<data::object_set::ObjectSet>, ulps: 0 },
    Ported { id: "object-values", create: make::<data::object_values::ObjectValues>, ulps: 0 },
    Ported { id: "or", create: make::<logic::or::Or>, ulps: 0 },
    Ported { id: "oscilloscope", create: make::<debug::Oscilloscope>, ulps: 0 },
    Ported { id: "parse-float", create: make::<data::parse_float::ParseFloat>, ulps: 0 },
    Ported { id: "parse-int", create: make::<data::parse_int::ParseInt>, ulps: 0 },
    Ported { id: "pass-if", create: make::<logic::pass_if::PassIf>, ulps: 0 },
    Ported { id: "power", create: make::<math::power::Power>, ulps: 4 },
    Ported { id: "quantize", create: make::<math::quantize::Quantize>, ulps: 0 },
    Ported { id: "ramp", create: make::<timing::ramp::Ramp>, ulps: 0 },
    Ported { id: "random", create: make::<math::random::Random>, ulps: 0 },
    Ported { id: "receive", create: make::<messaging::ReceiveNode>, ulps: 0 },
    Ported { id: "remap", create: make::<math::remap::Remap>, ulps: 0 },
    Ported { id: "repeat", create: make::<timing::repeat::Repeat>, ulps: 0 },
    Ported { id: "replicator", create: make::<subflows::Replicator>, ulps: 0 },
    Ported { id: "router", create: make::<data::router::Router>, ulps: 0 },
    Ported { id: "sample-hold", create: make::<logic::sample_hold::SampleHold>, ulps: 0 },
    Ported { id: "select", create: make::<logic::select::Select>, ulps: 0 },
    Ported { id: "send", create: make::<messaging::SendNode>, ulps: 0 },
    Ported { id: "slew-limiter", create: make::<math::signal::SlewLimiter>, ulps: 0 },
    Ported { id: "slider", create: make::<inputs::Slider>, ulps: 0 },
    Ported { id: "smooth", create: make::<math::smooth::Smooth>, ulps: 4 },
    Ported { id: "smoothstep", create: make::<math::smoothstep::Smoothstep>, ulps: 0 },
    Ported { id: "split", create: make::<data::split::Split>, ulps: 0 },
    Ported { id: "spring", create: make::<math::spring::Spring>, ulps: 0 },
    Ported { id: "start", create: make::<timing::start::Start>, ulps: 0 },
    Ported { id: "step", create: make::<math::step::Step>, ulps: 0 },
    Ported { id: "step-sequencer", create: make::<timing::step_sequencer::StepSequencer>, ulps: 0 },
    Ported { id: "string-case", create: make::<string::string_case::StringCase>, ulps: 0 },
    Ported { id: "string-concat", create: make::<string::string_concat::StringConcat>, ulps: 0 },
    Ported { id: "string-contains", create: make::<string::string_contains::StringContains>, ulps: 0 },
    Ported { id: "string-length", create: make::<string::string_length::StringLength>, ulps: 0 },
    Ported { id: "string-match", create: make::<string::string_match::StringMatch>, ulps: 0 },
    Ported { id: "string-pad", create: make::<string::string_pad::StringPad>, ulps: 0 },
    Ported { id: "string-replace", create: make::<string::string_replace::StringReplace>, ulps: 0 },
    Ported { id: "string-slice", create: make::<string::string_slice::StringSlice>, ulps: 0 },
    Ported { id: "string-split", create: make::<string::string_split::StringSplit>, ulps: 0 },
    Ported { id: "string-starts-ends", create: make::<string::string_starts_ends::StringStartsEnds>, ulps: 0 },
    Ported { id: "string-template", create: make::<string::string_template::StringTemplate>, ulps: 0 },
    Ported { id: "string-trim", create: make::<string::string_trim::StringTrim>, ulps: 0 },
    Ported { id: "subflow", create: make::<subflows::Subflow>, ulps: 0 },
    Ported { id: "subflow-input", create: make::<subflows::SubflowInput>, ulps: 0 },
    Ported { id: "subflow-output", create: make::<subflows::SubflowOutput>, ulps: 0 },
    Ported { id: "subtract", create: make::<math::subtract::Subtract>, ulps: 0 },
    Ported { id: "switch", create: make::<logic::switch::Switch>, ulps: 0 },
    Ported { id: "tap-tempo", create: make::<timing::tap_tempo::TapTempo>, ulps: 0 },
    Ported { id: "template", create: make::<code::template::Template>, ulps: 0 },
    Ported { id: "textbox", create: make::<inputs::Textbox>, ulps: 0 },
    Ported { id: "throttle", create: make::<data::throttle::Throttle>, ulps: 0 },
    Ported { id: "time", create: make::<timing::time::Time>, ulps: 0 },
    Ported { id: "timeline", create: make::<timing::timeline::Timeline>, ulps: 0 },
    Ported { id: "timer", create: make::<timing::timer::Timer>, ulps: 0 },
    Ported { id: "to-array", create: make::<data::to_array::ToArray>, ulps: 0 },
    Ported { id: "to-boolean", create: make::<data::to_boolean::ToBoolean>, ulps: 0 },
    Ported { id: "to-number", create: make::<data::to_number::ToNumber>, ulps: 0 },
    Ported { id: "to-string", create: make::<data::to_string::ToString>, ulps: 0 },
    Ported { id: "toggle", create: make::<code::toggle::Toggle>, ulps: 0 },
    Ported { id: "trig", create: make::<math::trig::Trig>, ulps: 4 },
    Ported { id: "trigger", create: make::<inputs::trigger::Trigger>, ulps: 0 },
    Ported { id: "tween-to-target", create: make::<math::signal::TweenToTarget>, ulps: 4 },
    Ported { id: "type-of", create: make::<logic::type_of::TypeOf>, ulps: 0 },
    Ported { id: "value-delay", create: make::<code::value_delay::ValueDelay>, ulps: 0 },
    Ported { id: "vector-math", create: make::<math::vector_math::VectorMath>, ulps: 0 },
    Ported { id: "wrap", create: make::<math::wrap::Wrap>, ulps: 0 },
    Ported { id: "xy-pad", create: make::<inputs::XyPad>, ulps: 0 },
];

pub fn find(id: &str) -> Option<&'static Ported> {
    REGISTRY.iter().find(|p| p.id == id)
}

/// Add every node of this crate to a host's registry.
pub fn register(r: &mut Registry) {
    for p in REGISTRY {
        r.add(p.id, p.create);
    }
}

/// A registry of this crate's nodes alone.
pub fn registry() -> Registry {
    let mut r = Registry::new();
    register(&mut r);
    r
}

/// A new instance of a node type's native executor (an [`latch_core::registry::Executors`]).
pub fn create(id: &str) -> Option<Box<dyn Node>> {
    find(id).map(|p| (p.create)())
}
