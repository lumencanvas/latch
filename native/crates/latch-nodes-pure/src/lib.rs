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

/// How a node's recorded outputs are compared with ours.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Parity {
    /// Bit for bit (NaN equals NaN; -0 is not 0).
    Exact,
    /// Numbers may differ by this many ulps. Only where an output passes through `sin`, `cos`,
    /// `tan`, `exp`, `log`, `pow` or `atan2`: V8's results aren't correctly rounded and change
    /// between versions; ours come from the `libm` crate (`latch_value::math`).
    Ulps(u64),
    /// Numbers may differ by this fraction of `max(1, |value|)`: for a node that magnifies a
    /// last-bit difference no implementation can avoid.
    Relative(f64),
}

impl Parity {
    /// The ulp allowance (0 unless [`Parity::Ulps`]).
    pub fn ulps(self) -> u64 {
        if let Parity::Ulps(n) = self { n } else { 0 }
    }
}

/// A node's end of the message bus: a value travels from every Send to every Receive, past the
/// wires (what a tolerance downstream of a node follows).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum BusEnd {
    Sends,
    Receives,
}

/// A ported node: its id, how to make an instance, and what the parity tests need to know of it.
pub struct Ported {
    pub id: &'static str,
    pub create: fn() -> Box<dyn Node>,
    pub parity: Parity,
    pub bus: Option<BusEnd>,
    /// Why it declares no outputs, for a node whose values leave some other way.
    pub no_outputs: Option<&'static str>,
}

impl Ported {
    const fn new(id: &'static str, create: fn() -> Box<dyn Node>) -> Ported {
        Ported { id, create, parity: Parity::Exact, bus: None, no_outputs: None }
    }

    const fn parity(mut self, parity: Parity) -> Ported {
        self.parity = parity;
        self
    }

    const fn bus(mut self, end: BusEnd) -> Ported {
        self.bus = Some(end);
        self
    }

    const fn no_outputs(mut self, why: &'static str) -> Ported {
        self.no_outputs = Some(why);
        self
    }
}

fn make<T: Node + Default + 'static>() -> Box<dyn Node> {
    Box::new(T::default())
}

/// Every ported node, sorted by id.
pub static REGISTRY: &[Ported] = &[
    Ported::new("abs", make::<math::abs::Abs>),
    Ported::new("add", make::<math::add::Add>),
    Ported::new("and", make::<logic::and::And>),
    Ported::new("array-contains", make::<data::array_contains::ArrayContains>),
    Ported::new("array-filter-nulls", make::<data::array_filter_nulls::ArrayFilterNulls>),
    Ported::new("array-first-last", make::<data::array_first_last::ArrayFirstLast>),
    Ported::new("array-get", make::<data::array_get::ArrayGet>),
    Ported::new("array-join", make::<data::array_join::ArrayJoin>),
    Ported::new("array-length", make::<data::array_length::ArrayLength>),
    Ported::new("array-push", make::<data::array_push::ArrayPush>),
    Ported::new("array-range", make::<data::array_range::ArrayRange>),
    Ported::new("array-reverse", make::<data::array_reverse::ArrayReverse>),
    Ported::new("array-slice", make::<data::array_slice::ArraySlice>),
    Ported::new("array-unique", make::<data::array_unique::ArrayUnique>),
    Ported::new("atan2", make::<math::atan2::Atan2>).parity(Parity::Ulps(4)),
    Ported::new("batch", make::<data::batch::Batch>),
    Ported::new("catch-errors", make::<logic::catch_errors::CatchErrors>),
    Ported::new("chance", make::<logic::chance::Chance>),
    Ported::new("changed", make::<logic::changed::Changed>),
    Ported::new("clamp", make::<math::clamp::Clamp>),
    Ported::new("coalesce", make::<logic::coalesce::Coalesce>),
    Ported::new("compare", make::<logic::compare::Compare>),
    Ported::new("constant", make::<inputs::Constant>),
    Ported::new("copy-index", make::<subflows::CopyIndex>),
    Ported::new("counter", make::<code::counter::Counter>),
    Ported::new("cue-list", make::<timing::cue_list::CueList>),
    Ported::new("debounce", make::<data::debounce::Debounce>),
    Ported::new("default-value", make::<logic::default_value::DefaultValue>),
    Ported::new("delay", make::<timing::delay::Delay>),
    Ported::new("derivative", make::<math::signal::Derivative>),
    Ported::new("dispatch", make::<logic::dispatch::Dispatch>),
    Ported::new("divide", make::<math::divide::Divide>),
    Ported::new("easing", make::<math::easing::Easing>).parity(Parity::Ulps(4)),
    Ported::new("edge", make::<logic::edge::Edge>),
    Ported::new("equals", make::<logic::equals::Equals>),
    Ported::new("euclidean", make::<timing::euclidean::Euclidean>),
    Ported::new("gate", make::<logic::gate::Gate>),
    Ported::new("histogram", make::<math::histogram::Histogram>),
    Ported::new("in-range", make::<logic::in_range::InRange>),
    Ported::new("integral", make::<math::signal::Integral>),
    Ported::new("interval", make::<timing::interval::Interval>),
    Ported::new("is-empty", make::<logic::is_empty::IsEmpty>),
    Ported::new("is-null", make::<logic::is_null::IsNull>),
    Ported::new("join", make::<data::join::Join>),
    Ported::new("json-parse", make::<data::json_parse::JsonParse>),
    Ported::new("json-stringify", make::<data::json_stringify::JsonStringify>),
    Ported::new("keyboard", make::<inputs::Keyboard>),
    Ported::new("knob", make::<inputs::Knob>),
    Ported::new("latch", make::<logic::latch::Latch>),
    Ported::new("lerp", make::<math::lerp::Lerp>),
    Ported::new("lfo", make::<timing::lfo::Lfo>).parity(Parity::Ulps(4)),
    Ported::new("map-range", make::<math::map_range::MapRange>),
    Ported::new("match-value", make::<logic::match_value::MatchValue>),
    Ported::new("max", make::<math::max::Max>),
    Ported::new("metronome", make::<timing::metronome::Metronome>),
    Ported::new("min", make::<math::min::Min>),
    Ported::new("modulo", make::<math::modulo::Modulo>),
    Ported::new("monitor", make::<debug::Monitor>),
    Ported::new("multiply", make::<math::multiply::Multiply>),
    Ported::new("noise", make::<math::noise::Noise>),
    Ported::new("not", make::<logic::not::Not>),
    Ported::new("object-create", make::<data::object_create::ObjectCreate>),
    Ported::new("object-entries", make::<data::object_entries::ObjectEntries>),
    Ported::new("object-get", make::<data::object_get::ObjectGet>),
    Ported::new("object-has", make::<data::object_has::ObjectHas>),
    Ported::new("object-keys", make::<data::object_keys::ObjectKeys>),
    Ported::new("object-merge", make::<data::object_merge::ObjectMerge>),
    Ported::new("object-set", make::<data::object_set::ObjectSet>),
    Ported::new("object-values", make::<data::object_values::ObjectValues>),
    Ported::new("or", make::<logic::or::Or>),
    Ported::new("oscilloscope", make::<debug::Oscilloscope>).no_outputs("its outputs are for its own view"),
    Ported::new("parse-float", make::<data::parse_float::ParseFloat>),
    Ported::new("parse-int", make::<data::parse_int::ParseInt>),
    Ported::new("pass-if", make::<logic::pass_if::PassIf>),
    Ported::new("power", make::<math::power::Power>).parity(Parity::Ulps(4)),
    Ported::new("quantize", make::<math::quantize::Quantize>),
    Ported::new("ramp", make::<timing::ramp::Ramp>),
    Ported::new("random", make::<math::random::Random>)
        // A wired seed hashes as `fract(sin(seed × 12.9898) × 43758.5453)`. V8's `sin` changes in
        // the last bit between versions (Node 22 and 24 disagree), and the hash multiplies that
        // bit by about 2^15, about 2e-11 in the draw. Scaled by Max − Min, 1e-9 covers it and is
        // still far below any real mistake.
        .parity(Parity::Relative(1e-9)),
    Ported::new("receive", make::<messaging::ReceiveNode>).bus(BusEnd::Receives),
    Ported::new("remap", make::<math::remap::Remap>),
    Ported::new("repeat", make::<timing::repeat::Repeat>),
    Ported::new("replicator", make::<subflows::Replicator>).no_outputs("its ports come from its subflow"),
    Ported::new("router", make::<data::router::Router>),
    Ported::new("sample-hold", make::<logic::sample_hold::SampleHold>),
    Ported::new("select", make::<logic::select::Select>),
    Ported::new("send", make::<messaging::SendNode>)
        .bus(BusEnd::Sends)
        .no_outputs("its value leaves by the message bus"),
    Ported::new("slew-limiter", make::<math::signal::SlewLimiter>),
    Ported::new("slider", make::<inputs::Slider>),
    Ported::new("smooth", make::<math::smooth::Smooth>).parity(Parity::Ulps(4)),
    Ported::new("smoothstep", make::<math::smoothstep::Smoothstep>),
    Ported::new("split", make::<data::split::Split>),
    Ported::new("spring", make::<math::spring::Spring>),
    Ported::new("start", make::<timing::start::Start>),
    Ported::new("step", make::<math::step::Step>),
    Ported::new("step-sequencer", make::<timing::step_sequencer::StepSequencer>),
    Ported::new("string-case", make::<string::string_case::StringCase>),
    Ported::new("string-concat", make::<string::string_concat::StringConcat>),
    Ported::new("string-contains", make::<string::string_contains::StringContains>),
    Ported::new("string-length", make::<string::string_length::StringLength>),
    Ported::new("string-match", make::<string::string_match::StringMatch>),
    Ported::new("string-pad", make::<string::string_pad::StringPad>),
    Ported::new("string-replace", make::<string::string_replace::StringReplace>),
    Ported::new("string-slice", make::<string::string_slice::StringSlice>),
    Ported::new("string-split", make::<string::string_split::StringSplit>),
    Ported::new("string-starts-ends", make::<string::string_starts_ends::StringStartsEnds>),
    Ported::new("string-template", make::<string::string_template::StringTemplate>),
    Ported::new("string-trim", make::<string::string_trim::StringTrim>),
    Ported::new("subflow", make::<subflows::Subflow>).no_outputs("its ports come from its subflow"),
    Ported::new("subflow-input", make::<subflows::SubflowInput>),
    Ported::new("subflow-output", make::<subflows::SubflowOutput>).no_outputs("its value leaves through the instance"),
    Ported::new("subtract", make::<math::subtract::Subtract>),
    Ported::new("switch", make::<logic::switch::Switch>),
    Ported::new("tap-tempo", make::<timing::tap_tempo::TapTempo>),
    Ported::new("template", make::<code::template::Template>),
    Ported::new("textbox", make::<inputs::Textbox>),
    Ported::new("throttle", make::<data::throttle::Throttle>),
    Ported::new("time", make::<timing::time::Time>),
    Ported::new("timeline", make::<timing::timeline::Timeline>),
    Ported::new("timer", make::<timing::timer::Timer>),
    Ported::new("to-array", make::<data::to_array::ToArray>),
    Ported::new("to-boolean", make::<data::to_boolean::ToBoolean>),
    Ported::new("to-number", make::<data::to_number::ToNumber>),
    Ported::new("to-string", make::<data::to_string::ToString>),
    Ported::new("toggle", make::<code::toggle::Toggle>),
    Ported::new("trig", make::<math::trig::Trig>).parity(Parity::Ulps(4)),
    Ported::new("trigger", make::<inputs::trigger::Trigger>),
    Ported::new("tween-to-target", make::<math::signal::TweenToTarget>).parity(Parity::Ulps(4)),
    Ported::new("type-of", make::<logic::type_of::TypeOf>),
    Ported::new("value-delay", make::<code::value_delay::ValueDelay>),
    Ported::new("vector-math", make::<math::vector_math::VectorMath>),
    Ported::new("wrap", make::<math::wrap::Wrap>),
    Ported::new("xy-pad", make::<inputs::XyPad>),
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
