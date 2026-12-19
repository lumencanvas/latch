//! Replay bellows-voice's own outputs (tests/unit/vectors/voice.test.ts, in `_voice/`): every case
//! is the TypeScript's result for one input; the native one must match it, numbers to the bit
//! (or within a few ulps, which the table reports, where libm's last bit can differ from V8's).

use latch_voice::cmudict::{cmudict, parse_cmudict};
use latch_voice::data::ACCENTS;
use latch_voice::lyrics::accents::resolve_accent;
use latch_voice::lyrics::beat::{BeatStep, BeatTiming, beat_line, beat_step_seconds, format_beat, parse_beat};
use latch_voice::lyrics::numbers::{cardinal, letters, ordinal, spell_out, year};
use latch_voice::lyrics::pronounce::to_ipa;
use latch_voice::lyrics::read::{LyricOptions, lyrics_to_syllables};
use latch_voice::lyrics::sing::{PlanSungOptions, plan_sung};
use latch_voice::lyrics::speech::{Breath, SpeechOptions, speech_plan};
use latch_voice::lyrics::types::{Segment, SungNote, SungPlan, Syllable};
use latch_voice::speech_line::{SpeechLineOptions, speech_line};
use latch_voice::sung_events::{SungEventOptions, SungEvents, SungWindow, sung_events};
use latch_voice::vocal_lead::{VOCAL_PLAN_LEAD, vocal_glide_lead};
use serde_json::{Map, Value as J, json};
use std::path::PathBuf;

/// Numbers may differ by this many ulps (libm against V8 in pow, log2, exp); the table says how many did.
const ULPS: u64 = 4;

fn dir() -> Option<PathBuf> {
    let base = std::env::var_os("LATCH_VECTORS")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../vectors"));
    let d = base.join("_voice");
    if d.is_dir() {
        return Some(d);
    }
    assert!(
        std::env::var_os("LATCH_VECTORS_SKIP").is_some(),
        "no voice vectors at {}: run `LATCH_VECTORS=<dir> npx vitest run tests/unit/vectors/voice.test.ts` first",
        d.display()
    );
    None
}

fn load(name: &str) -> Option<Vec<J>> {
    let d = dir()?;
    let text = std::fs::read_to_string(d.join(format!("{name}.json"))).expect("the recording");
    let v: J = serde_json::from_str(&text).expect("JSON");
    Some(v["cases"].as_array().expect("cases").clone())
}

/// A number as the recorder wrote it.
fn num(v: &J) -> Option<f64> {
    if let Some(n) = v.as_f64() {
        return Some(n);
    }
    match v.get("$num")?.as_str()? {
        "NaN" => Some(f64::NAN),
        "Infinity" => Some(f64::INFINITY),
        "-Infinity" => Some(f64::NEG_INFINITY),
        "-0" => Some(-0.0),
        _ => None,
    }
}

/// A number as the recorder writes it.
fn n(x: f64) -> J {
    if x.is_nan() {
        json!({ "$num": "NaN" })
    } else if x == f64::INFINITY {
        json!({ "$num": "Infinity" })
    } else if x == f64::NEG_INFINITY {
        json!({ "$num": "-Infinity" })
    } else if x == 0.0 && x.is_sign_negative() {
        json!({ "$num": "-0" })
    } else if x.fract() == 0.0 && x.abs() < 1e15 {
        json!(x as i64)
    } else {
        json!(x)
    }
}

#[derive(Default)]
struct Tally {
    cases: usize,
    exact: usize,
    ulps: usize,
    max_ulp: u64,
    differ: Vec<String>,
}

impl Tally {
    fn check(&mut self, what: &str, expected: &J, got: &J) {
        self.cases += 1;
        let mut worst = 0;
        match diff(expected, got, &mut worst) {
            Err(at) => {
                if self.differ.len() < 12 {
                    self.differ.push(format!("{what}: {at}"));
                } else {
                    self.differ.push(String::new());
                }
            }
            Ok(()) if worst == 0 => self.exact += 1,
            Ok(()) => {
                self.ulps += 1;
                self.max_ulp = self.max_ulp.max(worst);
            }
        }
    }

    fn report(&self, name: &str) {
        println!(
            "{name:<10} {:>6} cases {:>6} exact {:>4} in ulps {:>3} max ulp {:>4} differ",
            self.cases,
            self.exact,
            self.ulps,
            self.max_ulp,
            self.differ.len()
        );
        let shown: Vec<&String> = self.differ.iter().filter(|s| !s.is_empty()).collect();
        assert!(
            self.differ.is_empty(),
            "{name}: {} differ, the first:\n{}",
            self.differ.len(),
            shown.iter().map(|s| s.as_str()).collect::<Vec<_>>().join("\n")
        );
    }
}

fn short(v: &J) -> String {
    let s = v.to_string();
    if s.len() > 300 {
        format!("{}…", &s[..s.char_indices().take_while(|(i, _)| *i < 300).last().map_or(0, |(i, _)| i)])
    } else {
        s
    }
}

/// Where `got` first departs from `expected` (objects by key, in any order).
fn diff(expected: &J, got: &J, worst: &mut u64) -> Result<(), String> {
    if let (Some(x), Some(y)) = (num(expected), num(got))
        && (expected.is_number() || expected.get("$num").is_some())
        && (got.is_number() || got.get("$num").is_some())
    {
        if x.to_bits() == y.to_bits() || (x.is_nan() && y.is_nan()) {
            return Ok(());
        }
        if x.is_finite() && y.is_finite() && x.is_sign_negative() == y.is_sign_negative() {
            let d = (x.to_bits() as i64 - y.to_bits() as i64).unsigned_abs();
            if d <= ULPS {
                *worst = (*worst).max(d);
                return Ok(());
            }
        }
        return Err(format!("{x:?} ≠ {y:?}"));
    }
    match (expected, got) {
        (J::Array(a), J::Array(b)) => {
            if a.len() != b.len() {
                return Err(format!("length {} ≠ {}: {} ≠ {}", a.len(), b.len(), short(expected), short(got)));
            }
            for (i, (x, y)) in a.iter().zip(b).enumerate() {
                diff(x, y, worst).map_err(|e| format!("[{i}] {e}"))?;
            }
            Ok(())
        }
        (J::Object(a), J::Object(b)) => {
            for k in a.keys().chain(b.keys()) {
                match (a.get(k), b.get(k)) {
                    (Some(x), Some(y)) => diff(x, y, worst).map_err(|e| format!(".{k} {e}"))?,
                    _ => return Err(format!("key {k}: {} ≠ {}", short(expected), short(got))),
                }
            }
            Ok(())
        }
        _ if expected == got => Ok(()),
        _ => Err(format!("{} ≠ {}", short(expected), short(got))),
    }
}

fn seg(s: &Segment) -> J {
    let mut m = Map::new();
    m.insert("ipa".into(), json!(s.ipa));
    if let Some(x) = s.stress {
        m.insert("stress".into(), json!(x));
    }
    if let Some(x) = s.dur {
        m.insert("dur".into(), n(x));
    }
    if let Some(x) = s.set {
        m.insert("set".into(), json!(x));
    }
    if let Some(x) = s.hold {
        m.insert("hold".into(), n(x));
    }
    J::Object(m)
}

fn syl(s: &Syllable) -> J {
    let mut m = Map::new();
    m.insert("text".into(), json!(s.text));
    m.insert("onset".into(), J::Array(s.onset.iter().map(seg).collect()));
    m.insert("nucleus".into(), seg(&s.nucleus));
    m.insert("coda".into(), J::Array(s.coda.iter().map(seg).collect()));
    if s.melisma {
        m.insert("melisma".into(), json!(true));
    }
    m.insert("wordEnd".into(), json!(s.word_end));
    m.insert("phraseEnd".into(), json!(s.phrase_end));
    J::Object(m)
}

fn syls(v: &[Syllable]) -> J {
    J::Array(v.iter().map(syl).collect())
}

fn ok(v: J) -> J {
    json!({ "ok": v })
}

fn res(r: Result<J, String>) -> J {
    match r {
        Ok(v) => ok(v),
        Err(e) => json!({ "err": e }),
    }
}

fn lyric_opts<'a>(
    o: &J,
    dictionary: Option<&'a latch_voice::lyrics::types::Dictionary>,
) -> Result<LyricOptions<'a>, String> {
    let accent = match o.get("accent").and_then(J::as_str) {
        Some(id) => Some(resolve_accent(Some(id))?),
        None => None,
    };
    Ok(LyricOptions {
        dictionary: if o.get("dictionary").is_some() { dictionary } else { None },
        allophones: o.get("allophones").and_then(J::as_bool),
        accent,
        reduce: o.get("reduce").and_then(J::as_bool).unwrap_or(false),
        numbers: o.get("numbers").and_then(J::as_bool),
    })
}

#[test]
fn lyrics_and_ipa() {
    let Some(cases) = load("lyrics") else { return };
    let dict = cmudict();
    let mut t = Tally::default();
    for c in &cases {
        let text = c["text"].as_str().unwrap();
        let got = res(lyric_opts(&c["opts"], Some(dict)).and_then(|o| lyrics_to_syllables(text, o)).map(|s| syls(&s)));
        t.check(&format!("{text:?} {}", c["opts"]), &c["out"], &got);
    }
    t.report("lyrics");

    let Some(cases) = load("ipa") else { return };
    let mut t = Tally::default();
    for c in &cases {
        let text = c["text"].as_str().unwrap();
        let got = res(lyric_opts(&c["opts"], Some(dict)).and_then(|o| to_ipa(text, o)).map(|s| json!(s)));
        t.check(&format!("{text:?} {}", c["opts"]), &c["out"], &got);
    }
    t.report("ipa");
}

#[test]
fn numbers_and_cmudict() {
    let Some(cases) = load("numbers") else { return };
    let mut t = Tally::default();
    for c in &cases {
        let f = c["fn"].as_str().unwrap();
        let text = c.get("text").and_then(J::as_str).unwrap_or("");
        let x = c.get("n").and_then(num).unwrap_or(0.0);
        let got = match f {
            "spellOut" => spell_out(text),
            "cardinal" => cardinal(x),
            "ordinal" => ordinal(x),
            "year" => year(x),
            "letters" => letters(text, ""),
            "lettersZ" => letters(text, "z"),
            _ => panic!("{f}"),
        };
        t.check(&format!("{f} {text:?} {x}"), &c["out"], &ok(json!(got)));
    }
    t.report("numbers");

    let Some(cases) = load("cmudict") else { return };
    let mut t = Tally::default();
    for c in &cases {
        let d = parse_cmudict(c["text"].as_str().unwrap());
        let mut got: Vec<(String, String)> = d.into_iter().collect();
        got.sort();
        let mut expected: Vec<(String, String)> = c["out"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| (e[0].as_str().unwrap().to_owned(), e[1].as_str().unwrap().to_owned()))
            .collect();
        expected.sort();
        t.check("parseCmudict", &json!(expected), &json!(got));
    }
    t.report("cmudict");
}

fn plan_json(p: &SungPlan) -> J {
    json!({
        "phrases": p.phrases.iter().map(|ph| json!({
            "start": n(ph.start),
            "end": n(ph.end),
            "vel": n(ph.vel),
            "spans": ph.spans.iter().map(|s| json!({ "ipa": s.ipa, "start": n(s.start), "end": n(s.end), "kind": s.kind.name() })).collect::<Vec<_>>(),
            "pitches": ph.pitches.iter().map(|q| json!({ "time": n(q.time), "hz": n(q.hz) })).collect::<Vec<_>>(),
        })).collect::<Vec<_>>(),
        "leadIn": n(p.lead_in),
    })
}

fn events_json(e: &SungEvents) -> J {
    json!({
        "events": e.events.iter().map(|k| json!({ "time": n(k.time), "kind": n(k.kind), "target": n(k.target), "a": n(k.a), "b": n(k.b), "c": n(k.c) })).collect::<Vec<_>>(),
        "unknown": e.unknown,
        "windows": e.windows.iter().map(|w| json!({ "start": n(w.start), "end": n(w.end), "resets": w.resets })).collect::<Vec<_>>(),
        "leadIn": n(e.lead_in),
        "trimmed": n(e.trimmed),
    })
}

/// voice.test.ts's EVENT_OPTS.
fn event_opts(name: &str) -> SungEventOptions {
    match name {
        "plain" => SungEventOptions { channel: 3.0, phoneme_param: 7.0, bend_param: 8.0, ..Default::default() },
        "lead" => SungEventOptions {
            channel: 1.0,
            phoneme_param: 2.0,
            bend_param: 3.0,
            next_phoneme_param: Some(4.0),
            next_in_param: Some(5.0),
            plan_lead: Some(VOCAL_PLAN_LEAD),
            bend_lead: Some(vocal_glide_lead(None, None, None)),
            first_note_id: Some(40.0),
            ..Default::default()
        },
        "rest" => SungEventOptions {
            channel: 0.0,
            phoneme_param: 11.0,
            bend_param: 12.0,
            next_phoneme_param: Some(13.0),
            next_in_param: Some(14.0),
            plan_lead: Some(0.1),
            bend_lead: Some(0.05),
            rest_phoneme: Some(9.0),
            rest_bend: Some(-2.0),
            not_before: Some(0.2),
            ..Default::default()
        },
        "busy" => SungEventOptions {
            channel: 2.0,
            phoneme_param: 1.0,
            bend_param: 2.0,
            next_phoneme_param: Some(3.0),
            next_in_param: Some(4.0),
            plan_lead: Some(VOCAL_PLAN_LEAD),
            bend_lead: Some(0.02),
            busy: vec![
                SungWindow { start: 1.2, end: 1.9, resets: true },
                SungWindow { start: -1.0, end: 0.1, resets: false },
                SungWindow { start: 3.0, end: 3.5, resets: true },
            ],
            ..Default::default()
        },
        _ => panic!("{name}"),
    }
}

#[test]
fn sung_plans_and_events() {
    let Some(cases) = load("sung") else { return };
    let mut plans = Tally::default();
    let mut events = Tally::default();
    for c in &cases {
        let text = c["text"].as_str().unwrap();
        let syllables = lyrics_to_syllables(text, LyricOptions::default()).unwrap();
        let notes: Vec<SungNote> = c["notes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|x| SungNote {
                time: num(&x["time"]).unwrap(),
                dur: num(&x["dur"]).unwrap(),
                hz: num(&x["hz"]).unwrap(),
                vel: x.get("vel").and_then(num),
            })
            .collect();
        let consonant_scale = c.get("consonantScale").and_then(num);
        let plan = plan_sung(&notes, &syllables, PlanSungOptions { consonant_scale });
        let what = format!("{text:?} {} notes, scale {consonant_scale:?}", notes.len());
        plans.check(&what, &c["plan"], &plan_json(&plan));
        for e in c["events"].as_array().unwrap() {
            let name = e["name"].as_str().unwrap();
            let got = sung_events(&plan, &event_opts(name));
            events.check(&format!("{what} {name}"), &e["out"], &ok(events_json(&got)));
        }
    }
    plans.report("planSung");
    events.report("events");
}

#[test]
fn speech() {
    let Some(cases) = load("speech") else { return };
    let mut t = Tally::default();
    for c in &cases {
        if c.get("fn").and_then(J::as_str) == Some("speechPlan") {
            let syllables = lyrics_to_syllables("Are you there? Hello!", LyricOptions::default()).unwrap();
            let questions: Vec<bool> =
                c["questions"].as_array().unwrap().iter().map(|q| q.as_bool().unwrap()).collect();
            let prosody = resolve_accent(Some("australian")).unwrap().prosody;
            let plan = speech_plan(&syllables, &SpeechOptions { prosody, ..Default::default() }, &questions);
            let got = json!({
                "syllables": syls(&plan.syllables),
                "notes": plan.notes.iter().map(|x| {
                    let mut m = json!({ "time": n(x.note.time), "dur": n(x.note.dur), "hz": n(x.note.hz) });
                    if x.rest { m["rest"] = json!(true); }
                    m
                }).collect::<Vec<_>>(),
            });
            t.check(&format!("speechPlan {questions:?}"), &c["out"], &ok(got));
            continue;
        }
        let text = c["text"].as_str().unwrap();
        let o = &c["opts"];
        let accent = resolve_accent(c["accent"].as_str()).unwrap();
        let breath = match o.get("breath").and_then(J::as_str) {
            Some("all") => Breath::All,
            Some("none") => Breath::None,
            _ => Breath::Between,
        };
        let line = speech_line(
            text,
            SpeechLineOptions {
                dictionary: None,
                accent,
                hz: o.get("hz").and_then(num).unwrap_or(115.0),
                rate: o.get("rate").and_then(num),
                allophones: None,
                breath,
                numbers: None,
            },
        );
        let got = line.map(|l| {
            json!({
                "syllables": syls(&l.syllables),
                "notes": l.notes.iter().map(|(hz, dur)| json!({ "hz": hz.map_or(J::Null, n), "dur": n(*dur) })).collect::<Vec<_>>(),
            })
        });
        t.check(&format!("{text:?} {} {o}", accent.id), &c["out"], &res(got));
    }
    t.report("speech");
}

fn steps_json(steps: &[Option<BeatStep>]) -> J {
    J::Array(
        steps
            .iter()
            .map(|s| match s {
                None => J::Null,
                Some(s) => {
                    let mut m = json!({ "id": s.id });
                    if let Some(x) = s.note {
                        m["note"] = n(x);
                    }
                    if s.accent {
                        m["accent"] = json!(true);
                    }
                    m
                }
            })
            .collect(),
    )
}

#[test]
fn beats() {
    let Some(cases) = load("beat") else { return };
    let mut t = Tally::default();
    for c in &cases {
        match c["fn"].as_str().unwrap() {
            "parseBeat" => {
                let text = c["text"].as_str().unwrap();
                let steps = parse_beat(text);
                t.check(&format!("parseBeat {text:?}"), &c["out"], &steps_json(&steps));
                t.check(&format!("formatBeat {text:?}"), &c["formatted"], &json!(format_beat(&steps)));
            }
            "beatLine" => {
                let text = c["text"].as_str().unwrap();
                let tm = &c["timing"];
                let timing = BeatTiming {
                    bpm: tm.get("bpm").and_then(num),
                    swing: tm.get("swing").and_then(num),
                    repeat: tm.get("repeat").and_then(num),
                };
                let line = beat_line(&parse_beat(text), timing);
                let got = json!({
                    "syllables": syls(&line.syllables),
                    "durs": line.durs.iter().map(|d| n(*d)).collect::<Vec<_>>(),
                    "steps": steps_json(&line.steps),
                });
                t.check(&format!("beatLine {text:?} {tm}"), &c["out"], &ok(got));
            }
            "beatStepSeconds" => {
                let bpm = num(&c["bpm"]).unwrap();
                t.check(&format!("beatStepSeconds {bpm}"), &c["out"], &n(beat_step_seconds(bpm)));
            }
            "vocalGlideLead" => {
                let a: Vec<f64> = c["args"].as_array().unwrap().iter().map(|x| num(x).unwrap()).collect();
                let got = vocal_glide_lead(a.first().copied(), a.get(1).copied(), a.get(2).copied());
                t.check(&format!("vocalGlideLead {a:?}"), &c["out"], &n(got));
            }
            f => panic!("{f}"),
        }
    }
    t.report("beat");
    assert_eq!(ACCENTS.len(), 31);
}
