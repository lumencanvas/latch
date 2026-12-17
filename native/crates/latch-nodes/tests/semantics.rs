//! Replay the JavaScript value-semantics table (tests/unit/vectors/semantics.test.ts) through
//! latch-value and the context accessors: `Number(v)`, `parseFloat`, `String(v)`,
//! `JSON.stringify`, `+`, `ctx.num/bool/str`, `isHigh`, `toStr`. All exact.

mod common;

use common::{Cmp, compare, vectors_dir};
use latch_core::is_high;
use latch_core::{Ctx, EdgeState};
use latch_nodes_pure::string::str_helpers::to_str;
use latch_value::json::stringify;
use latch_value::number::{parse_float, to_js_string, to_number};
use latch_value::tagged::decode;
use latch_value::{Map, Value, js_add, js_le, js_lt, loose_eq};
use serde_json::Value as J;
use std::fs;

#[test]
fn value_semantics() {
    let Some(dir) = vectors_dir() else { return };
    let path = dir.join("_semantics/values.json");
    let doc: J =
        serde_json::from_str(&fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))).unwrap();
    let rows = doc["rows"].as_array().unwrap();
    let mut failures = Vec::new();
    let mut checks = 0;
    for row in rows {
        let v = decode(&row["v"]).unwrap();
        let mut check = |what: &str, expected: Value, got: Value| {
            checks += 1;
            if !matches!(compare(&expected, &got, 0), Cmp::Exact) {
                failures.push(format!("{what}({v:?}): expected {expected:?}, got {got:?}"));
            }
        };
        let d = |k: &str| decode(&row[k]).unwrap();
        check("Number", d("num"), Value::Num(to_number(&v)));
        if let (Some(_), Value::Str(s)) = (row.get("parseFloat"), &v) {
            check("parseFloat", d("parseFloat"), Value::Num(parse_float(s)));
        }
        check("String", d("str"), Value::Str(to_js_string(&v)));
        check("JSON.stringify", d("json"), stringify(&v).map_or(Value::Undefined, Value::Str));
        check("v + 1", d("add1"), js_add(&v, &Value::Num(1.0)));
        check("1 + v", d("oneAdd"), js_add(&Value::Num(1.0), &v));
        check("v + 'x'", d("addS"), js_add(&v, &Value::from("x")));
        check("toStr", d("toStr"), Value::Str(to_str(&v)));
        check("isHigh", d("high"), Value::Bool(is_high(&v)));

        let mut inputs = Map::new();
        inputs.insert("v".into(), v.clone());
        let controls = Map::new();
        let mut edges = EdgeState::default();
        let ctx = Ctx::new(&inputs, &controls, &mut edges);
        check("ctx.num", d("ctxNum"), Value::Num(ctx.num("v", 7.0)));
        check("ctx.bool", d("ctxBool"), Value::Bool(ctx.bool("v", true)));
        check("ctx.str", d("ctxStr"), Value::Str(ctx.str("v", "fb")));
    }
    println!("value semantics: {} rows, {checks} checks, {} differ", rows.len(), failures.len());
    assert!(failures.is_empty(), "{} differ from JavaScript:\n{}", failures.len(), failures.join("\n"));
}

/// `==`, `<`, `<=` over every pair of a value set, and `JSON.parse` over valid and invalid texts
/// (`_semantics/compare.json`).
#[test]
fn comparison_and_json() {
    let Some(dir) = vectors_dir() else { return };
    let path = dir.join("_semantics/compare.json");
    let Ok(text) = fs::read_to_string(&path) else {
        assert!(common::skip_allowed(), "{} missing", path.display());
        return;
    };
    let doc: J = serde_json::from_str(&text).unwrap();
    let mut failures = Vec::new();
    let pairs = doc["pairs"].as_array().unwrap();
    for p in pairs {
        let (a, b) = (decode(&p["a"]).unwrap(), decode(&p["b"]).unwrap());
        for (what, got) in [("==", loose_eq(&a, &b)), ("<", js_lt(&a, &b)), ("<=", js_le(&a, &b))] {
            let key = match what {
                "==" => "loose",
                "<" => "lt",
                _ => "le",
            };
            if p[key].as_bool() != Some(got) {
                failures.push(format!("{a:?} {what} {b:?}: expected {}, got {got}", p[key]));
            }
        }
    }
    let texts = doc["json"].as_array().unwrap();
    for t in texts {
        let text = t["text"].as_str().unwrap();
        match (t["ok"].as_bool().unwrap(), latch_value::json::parse(text)) {
            (true, Ok(v)) => {
                let want = decode(&t["value"]).unwrap();
                let same = matches!(compare(&want, &v, 0), Cmp::Exact)
                    && stringify(&want) == stringify(&v)
                    && format!("{want:?}") == format!("{v:?}");
                if !same {
                    failures.push(format!("JSON.parse({text:?}): expected {want:?}, got {v:?}"));
                }
            }
            (false, Err(_)) => {}
            (ok, got) => failures.push(format!("JSON.parse({text:?}): JavaScript ok={ok}, got {got:?}")),
        }
    }
    println!("comparisons: {} pairs, JSON.parse: {} texts, {} differ", pairs.len(), texts.len(), failures.len());
    assert!(failures.is_empty(), "{} differ from JavaScript:\n{}", failures.len(), failures.join("\n"));
}

/// Regular expressions against V8 (`_semantics/regexp.json`): which patterns and flags construct,
/// `exec` (index and groups), `replace` with every kind of substitution, and `split`.
#[test]
fn regular_expressions() {
    use latch_value::jsstr::units;
    use latch_value::regexp::RegExp;
    let Some(dir) = vectors_dir() else { return };
    let path = dir.join("_semantics/regexp.json");
    let Ok(text) = fs::read_to_string(&path) else {
        assert!(common::skip_allowed(), "{} missing", path.display());
        return;
    };
    let doc: J = serde_json::from_str(&text).unwrap();
    let replacements: Vec<&str> = doc["replacements"].as_array().unwrap().iter().map(|r| r.as_str().unwrap()).collect();
    let rows = doc["rows"].as_array().unwrap();
    let mut failures = Vec::new();
    let opt = |v: Option<String>| v.map_or(J::Null, J::String);
    for row in rows {
        let (pattern, flags) = (row["pattern"].as_str().unwrap(), row["flags"].as_str().unwrap());
        let re = RegExp::new(pattern, flags);
        let ok = row["ok"].as_bool().unwrap();
        let re = match (ok, re) {
            (true, Ok(re)) => re,
            (false, Err(_)) => continue,
            (ok, got) => {
                failures.push(format!("new RegExp({pattern:?}, {flags:?}): JavaScript ok={ok}, got {:?}", got.err()));
                continue;
            }
        };
        let input = row["input"].as_str().unwrap();
        let su = units(input);
        let exec = re.exec(&su).map(|m| {
            let groups: Vec<J> = (0..=m.captures.len()).map(|i| opt(m.group(&su, i))).collect();
            serde_json::json!({"index": m.start, "groups": groups})
        });
        let exec = exec.unwrap_or(J::Null);
        if exec != row["exec"] {
            failures.push(format!("/{pattern}/{flags}.exec({input:?}): expected {}, got {exec}", row["exec"]));
        }
        for (i, r) in replacements.iter().enumerate() {
            let got = re.replace(input, r);
            if row["replaced"][i].as_str() != Some(got.as_str()) {
                failures.push(format!(
                    "{input:?}.replace(/{pattern}/{flags}, {r:?}): expected {}, got {got:?}",
                    row["replaced"][i]
                ));
            }
        }
        for (key, limit) in [("split", None), ("split2", Some(2))] {
            let got = J::Array(re.split(input, limit).into_iter().map(opt).collect());
            if got != row[key] {
                failures
                    .push(format!("{input:?}.split(/{pattern}/{flags}, {limit:?}): expected {}, got {got}", row[key]));
            }
        }
    }
    println!("regexp: {} rows, {} differ", rows.len(), failures.len());
    assert!(
        failures.is_empty(),
        "{} differ from V8:\n{}",
        failures.len(),
        failures.iter().take(40).cloned().collect::<Vec<_>>().join("\n")
    );
}

/// `parseInt` against V8 (`_semantics/parseint.json`): every text in every radix, including long
/// digit strings, where V8 rounds differently per radix.
#[test]
fn parse_int_table() {
    use latch_value::number::{V8_FUSES_PARSE_INT, parse_int_as};
    let Some(dir) = vectors_dir() else { return };
    let path = dir.join("_semantics/parseint.json");
    let Ok(text) = fs::read_to_string(&path) else {
        assert!(common::skip_allowed(), "{} missing", path.display());
        return;
    };
    let doc: J = serde_json::from_str(&text).unwrap();
    let radices: Vec<f64> = doc["radices"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| match decode(r).unwrap() {
            latch_value::Value::Num(n) => n,
            _ => f64::NAN, // undefined: ToInt32 gives 0, as NaN does
        })
        .collect();
    // V8 rounds the long digit strings of some radices by the recording machine's arithmetic
    // (`parse_int`'s docs): check the code path that machine's V8 takes, whichever this is.
    let fused = doc["arch"].as_str().map_or(V8_FUSES_PARSE_INT, |arch| arch == "arm64");
    let mut failures = Vec::new();
    let rows = doc["rows"].as_array().unwrap();
    for row in rows {
        let text = row["text"].as_str().unwrap();
        for (r, expected) in radices.iter().zip(row["results"].as_array().unwrap()) {
            let latch_value::Value::Num(e) = decode(expected).unwrap() else { panic!("a number") };
            let got = parse_int_as(text, *r, fused);
            if got.to_bits() != e.to_bits() && !(got.is_nan() && e.is_nan()) {
                failures.push(format!("parseInt({text:?}, {r}): expected {e}, got {got}"));
            }
        }
    }
    let how = if fused { "fused" } else { "unfused" };
    println!("parseInt ({how}): {} texts x {} radices, {} differ", rows.len(), radices.len(), failures.len());
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

/// `Date`'s local time against V8 in 16 zones (`_semantics/dates.json`): the fields and offset of
/// instants either side of every offset change in the sample years, and local times built across
/// them (`new Date(y, m, d, h, min)`), plus rollover and the edges of the range.
///
/// V8 reads ICU's copy of the tz database, this the system's, and the two can be different
/// releases: Morocco leaves +01 in September 2026 in tzdata 2026f, not in ICU's 2025b. A zone whose
/// offsets differ within the database's years (where the port only asks the database) is a data
/// difference, so it is skipped and named; differing everywhere would be a bug, so UTC and most
/// zones must be compared.
#[test]
fn dates_in_time_zones() {
    use latch_core::TimeZone;
    use latch_value::date::{
        Setter, Shown, Zone, local_fields, new_local, set_local, time_clip, timezone_offset, to_date_string,
    };

    let Some(dir) = vectors_dir() else { return };
    let path = dir.join("_semantics/dates.json");
    let Ok(text) = fs::read_to_string(&path) else {
        assert!(common::skip_allowed(), "{} missing", path.display());
        return;
    };
    let doc: J = serde_json::from_str(&text).unwrap();
    let num = |v: &J| match decode(v).unwrap() {
        Value::Num(n) => n,
        other => panic!("not a number: {other:?}"),
    };
    // `Object.is`: -0 isn't 0 (no getter gives -0).
    let same = |a: f64, b: f64| latch_value::same_value(&Value::Num(a), &Value::Num(b));
    let (mut checks, mut failures, mut skipped) = (0, Vec::new(), Vec::new());
    let zones = doc["zones"].as_array().unwrap();
    for z in zones {
        let name = z["zone"].as_str().unwrap();
        let zone = TimeZone::named(name).unwrap_or_else(|| panic!("no time zone {name}"));
        // Years ±9999, where the database answers: the same offsets (to the minute, before
        // `getTimezoneOffset` truncates them, which is checked below), or different data.
        let data_differs = z["instants"].as_array().unwrap().iter().any(|row| {
            let t = num(&row["t"]);
            let in_db = t.abs() < 253_402_300_800_000.0;
            in_db && (-zone.offset_at(t) / 60_000.0 - num(&row["fields"][8])).abs() >= 1.0
        });
        if data_differs {
            skipped.push(name);
            continue;
        }
        for row in z["instants"].as_array().unwrap() {
            let t = num(&row["t"]);
            let f = local_fields(t, &zone);
            let got =
                [f.year, f.month, f.date, f.hours, f.minutes, f.seconds, f.ms, f.weekday, timezone_offset(t, &zone)];
            let want: Vec<f64> = row["fields"].as_array().unwrap().iter().map(num).collect();
            checks += 1;
            if !got.iter().zip(&want).all(|(g, w)| same(*g, *w)) {
                failures.push(format!("{name} {t}: expected {want:?}, got {got:?}"));
            }
            let strings = [Shown::DateAndTime, Shown::Date, Shown::Time].map(|s| to_date_string(t, s, &zone));
            checks += 1;
            if row["strings"].as_array().unwrap().iter().zip(&strings).any(|(w, g)| w.as_str() != Some(g.as_str())) {
                failures.push(format!("{name} {t}: expected {}, got {strings:?}", row["strings"]));
            }
        }
        for row in z["sets"].as_array().unwrap() {
            // `new Date(t)`: past the range, an invalid date.
            let t = time_clip(num(&row["t"]));
            let set = row["set"].as_str().unwrap();
            let setter = match set {
                "setMilliseconds" => Setter::Milliseconds,
                "setSeconds" => Setter::Seconds,
                "setMinutes" => Setter::Minutes,
                "setHours" => Setter::Hours,
                "setDate" => Setter::Date,
                "setMonth" => Setter::Month,
                "setFullYear" => Setter::FullYear,
                other => panic!("no setter {other}"),
            };
            let args: Vec<f64> = row["args"].as_array().unwrap().iter().map(num).collect();
            let (got, want) = (set_local(t, setter, &args, &zone), num(&row["to"]));
            checks += 1;
            if !same(got, want) {
                failures.push(format!("{name} new Date({t}).{set}{args:?}: expected {want}, got {got}"));
            }
        }
        for row in z["built"].as_array().unwrap() {
            let a: Vec<f64> = row["args"].as_array().unwrap().iter().map(num).collect();
            let arg = |i: usize, d: f64| a.get(i).copied().unwrap_or(d);
            let got = new_local(a[0], a[1], arg(2, 1.0), arg(3, 0.0), arg(4, 0.0), arg(5, 0.0), arg(6, 0.0), &zone);
            let want = num(&row["t"]);
            checks += 1;
            if !same(got, want) {
                failures.push(format!("{name} new Date{a:?}: expected {want}, got {got}"));
            }
        }
    }
    let tz = doc["tz"].as_str().unwrap_or("?");
    println!(
        "dates: {checks} checks in {} zones, {} differ; skipped as V8's tz {tz} data differs: {skipped:?}",
        zones.len() - skipped.len(),
        failures.len()
    );
    assert!(
        !skipped.contains(&"UTC") && skipped.len() * 4 <= zones.len(),
        "the offsets differ in too many zones to be data: {skipped:?}"
    );
    failures.truncate(40);
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

/// The code nodes' `Date` against V8 (`_semantics/code-dates.json`): a Function node running the
/// same code in each zone, its local time from the engine's clock (latch-code's clock.js).
#[test]
fn code_dates_in_time_zones() {
    use latch_core::errors::ErrorEvents;
    use latch_core::net::NoNet;
    use latch_core::shared::SharedState;
    use latch_core::{Clock, Env, RandomSource, TimeZone};

    struct At(f64, TimeZone);
    impl Clock for At {
        fn date_now(&mut self) -> f64 {
            self.0
        }
        fn performance_now(&mut self) -> f64 {
            0.0
        }
        fn time_zone(&self) -> &TimeZone {
            &self.1
        }
    }
    struct NoDraws;
    impl RandomSource for NoDraws {
        fn next_f64(&mut self) -> f64 {
            panic!("the code draws no random numbers")
        }
    }

    let Some(dir) = vectors_dir() else { return };
    let path = dir.join("_semantics/code-dates.json");
    let Ok(text) = fs::read_to_string(&path) else {
        assert!(common::skip_allowed(), "{} missing", path.display());
        return;
    };
    let doc: J = serde_json::from_str(&text).unwrap();
    let controls: Map = [("code".to_owned(), Value::from(doc["code"].as_str().unwrap()))].into_iter().collect();
    let mut failures = Vec::new();
    for z in doc["zones"].as_array().unwrap() {
        let name = z["zone"].as_str().unwrap();
        let mut node = (latch_nodes::find("function").expect("function is ported").create)();
        let (inputs, mut edges, errors, mut shared) =
            (Map::new(), EdgeState::default(), ErrorEvents::default(), SharedState::default());
        let mut clock = At(doc["now"].as_f64().unwrap(), TimeZone::named(name).unwrap());
        let env = Env {
            delta_time: 0.0,
            total_time: 0.0,
            frame_count: 0.0,
            random: &mut NoDraws,
            clock: &mut clock,
            errors: &errors,
            shared: &mut shared,
            net: &mut NoNet,
        };
        let id = format!("code-dates-{name}");
        let mut ctx = Ctx::running(&id, &inputs, &controls, None, &mut edges, env);
        let out = node.run(&mut ctx).unwrap();
        assert_eq!(out["error"], Value::Null, "{name}");
        let (Value::Array(got), Ok(Value::Array(want))) = (&out["result"], decode(&z["result"])) else {
            panic!("{name}: no array")
        };
        assert_eq!(got.len(), want.len(), "{name}");
        for (i, (g, w)) in got.iter().zip(want.iter()).enumerate() {
            if !matches!(compare(w, g, 0), Cmp::Exact) {
                failures.push(format!("{name} [{i}]: expected {w:?}, got {g:?}"));
            }
        }
    }
    println!("code dates: {} zones, {} differ", doc["zones"].as_array().unwrap().len(), failures.len());
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

/// `JSON.parse` failures against V8 (`_semantics/json-errors.json`): the same message for each.
#[test]
fn json_parse_errors() {
    let Some(dir) = vectors_dir() else { return };
    let path = dir.join("_semantics/json-errors.json");
    let Ok(text) = fs::read_to_string(&path) else {
        assert!(common::skip_allowed(), "{} missing", path.display());
        return;
    };
    let doc: J = serde_json::from_str(&text).unwrap();
    let rows = doc["rows"].as_array().unwrap();
    let mut failures = Vec::new();
    for row in rows {
        let text = row["text"].as_str().unwrap();
        let got = latch_value::json::parse(text).err();
        if got.as_deref() != row["message"].as_str() {
            failures.push(format!("JSON.parse({text:?}):\n  V8:   {}\n  here: {got:?}", row["message"]));
        }
    }
    println!("JSON.parse errors: {} texts, {} differ", rows.len(), failures.len());
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

/// `Intl` as Format Number and Array Sort use it (`_semantics/intl.json`), through `latch-intl`.
///
/// V8 formats with ICU4C and its CLDR, the port with ICU4X and the CLDR it compiles in, so the
/// two differ where the releases do. What must match exactly: every error, the default locale and
/// English, and both collators over the whole corpus. The rest is counted, and must stay under the
/// difference measured when this was written.
#[test]
fn intl_number_formats() {
    use latch_intl::number::{NumberFormat, Style};
    let Some(dir) = vectors_dir() else { return };
    let path = dir.join("_semantics/intl.json");
    let Ok(text) = fs::read_to_string(&path) else {
        assert!(common::skip_allowed(), "{} missing", path.display());
        return;
    };
    let doc: J = serde_json::from_str(&text).unwrap();
    let default = doc["locale"].as_str().unwrap();
    let values: Vec<f64> = doc["values"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| match decode(v).unwrap() {
            Value::Num(n) => n,
            other => panic!("not a number: {other:?}"),
        })
        .collect();
    // Where the two CLDR releases differ (measured): currency symbols (`USD 0` in es-MX, `0 JPY`
    // in sv-SE, ICU4X's `US$` and `JP¥`), de-CH's group separator (’ against '), Bengali's
    // grouping in percents, and the Arabic digits' percent sign and bidi marks. Then what ICU4X's
    // compiled data lacks (measured by the 2026-12-16 audit): languages V8 has data for that ICU4X
    // formats with root's (gsw, and some 50 others), ICU's region-to-script aliases (uz-AF and
    // pa-PK in Arabic script, ur-IN's arabext digits), and `-u-nu-`/`-u-va-` keywords it doesn't
    // take (fullwide, arabext's separators, POSIX). Everything else, and every error, must match.
    let data_differs = [
        "gsw",
        "uz-AF",
        "pa-PK",
        "ur-IN",
        "en-u-nu-fullwide",
        "ar-u-nu-arabext",
        "en-US-u-va-posix",
        "ar-EG",
        "ar-SA",
        "bn-BD",
        "de-CH",
        "en-u-nu-arab",
        "es-ES",
        "es-MX",
        "fa-IR",
        "fr-FR",
        "it-IT",
        "mo",
        "pl-PL",
        "sv-SE",
    ];
    let (mut checks, mut differ, mut failures) = (0, Vec::new(), Vec::new());
    for row in doc["formats"].as_array().unwrap() {
        let locale = row["locale"].as_str().unwrap();
        let style = match row["style"].as_str().unwrap() {
            "percent" => Style::Percent,
            "currency" => Style::Currency,
            _ => Style::Decimal,
        };
        let currency = row["currency"].as_str().unwrap();
        let d = u8::try_from(row["d"].as_u64().unwrap()).unwrap();
        let made = latch_intl::resolve(locale, default).and_then(|l| NumberFormat::new(&l, style, currency, d));
        let what = format!("{locale:?} {style:?} {currency} {d}");
        match (made, row.get("error")) {
            (Err(got), Some(want)) => {
                checks += 1;
                if want.as_str() != Some(got.as_str()) {
                    failures.push(format!("{what}: expected error {want}, got {got:?}"));
                }
            }
            (Err(got), None) => failures.push(format!("{what}: expected a format, got error {got:?}")),
            (Ok(_), Some(want)) => failures.push(format!("{what}: expected error {want}")),
            (Ok(f), None) => {
                for (x, want) in values.iter().zip(row["results"].as_array().unwrap()) {
                    checks += 1;
                    let got = f.format(*x);
                    if want.as_str() != Some(got.as_str()) {
                        let line = format!("{what} {x}: expected {want}, got {got:?}");
                        if data_differs.contains(&locale) { differ.push(line) } else { failures.push(line) }
                    }
                }
            }
        }
    }
    let strings: Vec<&str> = doc["strings"].as_array().unwrap().iter().map(|s| s.as_str().unwrap()).collect();
    let resolved = latch_intl::resolve("", default).unwrap();
    // Characters newer than V8's Unicode (17 and 18: ICU4X's collation data is Unicode 18, Node's
    // ICU 77 is 16), which V8 sorts after Han by code point and ICU4X by script.
    let newer = |s: &str| s.chars().any(|c| matches!(c, '\u{1FAEA}' | '\u{11DB0}'));
    for (key, natural) in [("plain", false), ("natural", true)] {
        let collator = latch_intl::collate::Collator::new(&resolved, natural);
        for (i, a) in strings.iter().enumerate() {
            for (j, b) in strings.iter().enumerate() {
                checks += 1;
                let want = doc[key][i][j].as_i64().unwrap();
                let got = collator.compare(a, b) as i64;
                if want != got {
                    let line = format!("{key} compare({a:?}, {b:?}): expected {want}, got {got}");
                    if newer(a) || newer(b) { differ.push(line) } else { failures.push(line) }
                }
            }
        }
    }
    println!("Intl: {checks} checks, {} differ in other locales, {} must-match failures", differ.len(), failures.len());
    assert!(failures.is_empty(), "{}", failures.join("\n"));
    // Measured 2026-12-16 (ICU 77.1 / CLDR 47 against ICU4X 2.4), with the audit's locales and
    // characters: see latch-intl's docs.
    assert!(differ.len() <= DIFFER_BUDGET, "{} differ, over the {DIFFER_BUDGET} measured", differ.len());
}

const DIFFER_BUDGET: usize = 7017;
