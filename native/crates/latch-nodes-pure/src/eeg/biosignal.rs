//! What `@hackbuild/biosignal`'s TypeScript does around its wasm core (`packages/biosignal/src/
//! index.ts` in hackbuild-browser-ai, 0.1.2): a covariance per band per window, the checks on
//! windows, a model's export and reload. The core is the `hackbuild-biosignal` crate at the commit
//! that release was built from, so filters, covariances, training and prediction are its code.
//!
//! The package hands the core JavaScript values: a band's `lo` and `hi`, a saved model's `fs`,
//! `shrink` and `notch` go in through `Number()`, and a saved model's `values` through
//! `Float64Array.from`. The core is wasm32 there, so [`import`] keeps its 32-bit arithmetic.

use super::typed_len;
use hackbuild_biosignal::classify::{self, LogReg, Model};
use hackbuild_biosignal::{filters, riemann};
use latch_value::number::{string_to_number, to_number};
use latch_value::{Map, Value, object, strict_eq};

/// `kind` of a model this core exports.
pub const MODEL_KIND: &str = "hackbuild-biosignal-riemann";

/// The covariances' shrinkage (`shrink = 0.08`, never given by the node).
const SHRINK: f64 = 0.08;

/// A window: `channels` by `samples`, row major (`Epoch`).
pub struct Epoch {
    pub data: Vec<f32>,
    pub channels: usize,
    pub samples: usize,
    pub label: usize,
    /// The take it was cut from; in cross-validation, its fold.
    pub trial: u32,
}

/// The bands a classifier filters by, as the node or a saved model gives them.
#[derive(Clone)]
pub enum Bands {
    /// A list: each entry read for `lo` and `hi`.
    List(Vec<Value>),
    /// Anything else, which has only its `length` here: `forEach` isn't a function on it (a band
    /// set's key that `Object.prototype` has, a saved model's `bands` that isn't a list).
    Other(Value),
}

impl Bands {
    /// A saved model's `bands`, as given.
    pub fn of(v: &Value) -> Bands {
        match v {
            Value::Array(items) => Bands::List(items.to_vec()),
            other => Bands::Other(object::get(other, "length").into_owned()),
        }
    }

    fn length(&self) -> Value {
        match self {
            Bands::List(items) => Value::Num(items.len() as f64),
            Bands::Other(length) => length.clone(),
        }
    }
}

/// `v[key]` as JavaScript reads it: `null` and `undefined` throw V8's `TypeError`.
pub(crate) fn read(v: &Value, key: &str) -> Result<Value, String> {
    match v {
        Value::Null => Err(format!("Cannot read properties of null (reading '{key}')")),
        Value::Undefined => Err(format!("Cannot read properties of undefined (reading '{key}')")),
        _ => Ok(object::get(v, key).into_owned()),
    }
}

/// A call into the core. A panic there is a trap in the browser's wasm, which throws a
/// `RuntimeError` saying `unreachable`; here it's caught and says the same. (After a trap inside
/// the core's state, the browser's instance stays broken until a reload; native goes on.)
fn core<T>(f: impl FnOnce() -> T) -> Result<T, String> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)).map_err(|_| "unreachable".to_owned())
}

/// `checkEpochs(what, epochs, bands, classes)`.
fn check_epochs(what: &str, epochs: &[Epoch], bands: &Bands, classes: usize) -> Result<(), String> {
    if epochs.is_empty() {
        return Err(format!("{what}: no epochs"));
    }
    if !bands.length().truthy() {
        return Err(format!("{what}: no bands"));
    }
    let c = epochs[0].channels;
    for e in epochs {
        if e.channels != c || e.data.len() != e.channels * e.samples {
            return Err(format!("{what}: every epoch needs {c} channels and channels times samples values"));
        }
        if e.label >= classes {
            return Err(format!("{what}: label {} is outside 0 to {}", e.label, classes - 1));
        }
    }
    Ok(())
}

/// `features(epochs, bands, fs, shrink, notch)`: each window band-passed channel by channel, then
/// its covariance, per band (`[epoch][band]`, each c × c).
fn features(epochs: &[Epoch], bands: &Bands, fs: f64, shrink: f64, notch: f64) -> Result<Vec<Vec<Vec<f64>>>, String> {
    let c = epochs.first().map_or(0, |e| e.channels);
    // The result's buffer is made first: `new Float64Array(epochs.length * bands.length * c * c)`.
    typed_len(epochs.len() as f64 * to_number(&bands.length()) * c as f64 * c as f64, 8.0)?;
    let items = match bands {
        Bands::List(items) => items,
        Bands::Other(_) if epochs.is_empty() => return Ok(Vec::new()),
        Bands::Other(_) => return Err("bands.forEach is not a function".to_owned()),
    };
    let band = |e: &Epoch, b: &Value| -> Result<Vec<f64>, String> {
        let s = e.samples;
        let mut f = vec![0f32; e.data.len()];
        for ch in 0..c {
            let (lo, hi) = (to_number(&read(b, "lo")?), to_number(&read(b, "hi")?));
            let y = core(|| filters::bandpass_zero_phase(&e.data[ch * s..(ch + 1) * s], fs, lo, hi, notch))?;
            f[ch * s..(ch + 1) * s].copy_from_slice(&y);
        }
        core(|| riemann::covariance(&f, c, s, shrink))
    };
    epochs.iter().map(|e| items.iter().map(|b| band(e, b)).collect()).collect()
}

/// `Biosignal.train(epochs, bands, fs, { classes }, undefined, notch)`.
pub fn train(epochs: &[Epoch], bands: &Bands, fs: f64, classes: usize, notch: f64) -> Result<Classifier, String> {
    check_epochs("train", epochs, bands, classes)?;
    let c = epochs[0].channels;
    let covs = features(epochs, bands, fs, SHRINK, notch)?;
    let y: Vec<usize> = epochs.iter().map(|e| e.label).collect();
    let model = core(|| classify::fit(&covs, &y, classes, c, &classify::DEFAULT))?;
    let channels = c as f64;
    Ok(Classifier { model, bands: bands.clone(), fs: fs.into(), shrink: SHRINK.into(), notch: notch.into(), channels })
}

/// `Biosignal.crossValidate(epochs, bands, fs, { classes, folds, seed: 1 }, undefined, notch)`:
/// accuracy per fold, each trial (here a fold already) kept whole.
pub fn cross_validate(
    epochs: &[Epoch],
    bands: &Bands,
    fs: f64,
    classes: usize,
    folds: usize,
    notch: f64,
) -> Result<Vec<f64>, String> {
    check_epochs("crossValidate", epochs, bands, classes)?;
    let c = epochs[0].channels;
    let covs = features(epochs, bands, fs, SHRINK, notch)?;
    let y: Vec<usize> = epochs.iter().map(|e| e.label).collect();
    let trials: Vec<u32> = epochs.iter().map(|e| e.trial).collect();
    core(|| classify::cross_validate(&covs, &y, &trials, classes, c, folds, true, 1, &classify::DEFAULT))
}

/// `Float64Array.from(v)`: an iterable's items (an array's, a string's code points, a typed
/// array's), else an array-like's first `length` (none for a number or a boolean), each through
/// `Number()`.
fn float64_from(v: &Value) -> Result<Vec<f64>, String> {
    let not_iterable =
        |what: &str| Err(format!("{what} is not iterable (cannot read property Symbol(Symbol.iterator))"));
    let out: Vec<f64> = match v {
        Value::Undefined => return not_iterable("undefined"),
        Value::Null => return not_iterable("object null"),
        Value::Array(items) => items.iter().map(to_number).collect(),
        Value::Str(s) => s.chars().map(|ch| string_to_number(ch.encode_utf8(&mut [0; 4]))).collect(),
        Value::F32(f) => f.iter().map(|x| f64::from(*x)).collect(),
        Value::Bytes(b) => b.iter().map(|x| f64::from(*x)).collect(),
        Value::Object(_) => {
            // ToLength: an integer from 0 to 2⁵³ − 1.
            let n = to_number(&object::get(v, "length"));
            let n = if n.is_nan() { 0.0 } else { n.trunc().clamp(0.0, 9_007_199_254_740_991.0) };
            let len = typed_len(n, 8.0)?;
            return Ok((0..len).map(|i| to_number(&object::get(v, &i.to_string()))).collect());
        }
        // Not iterable and no `length`: a Blob is an empty array-like.
        Value::Bool(_) | Value::Num(_) | Value::Opaque(_) | Value::Blob(_) => Vec::new(),
    };
    typed_len(out.len() as f64, 8.0)?;
    Ok(out)
}

/// `bs_import` as the browser's wasm32 build runs it: `usize` is 32 bits there, so a header value
/// saturates into it and the layout's sum wraps (a release build), and a slice past the end traps.
/// `Ok(None)` is its `u32::MAX`, for a layout that doesn't match.
fn import(v: &[f64]) -> Result<Option<Model>, String> {
    let trap = || "unreachable".to_owned();
    let n = v.len() as u32;
    if n < 4 {
        return Ok(None);
    }
    let (c, bands, k, d) = (v[0] as u32, v[1] as u32, v[2] as u32, v[3] as u32);
    let need = 4u32
        .wrapping_add(bands.wrapping_mul(c).wrapping_mul(c))
        .wrapping_add(k.wrapping_mul(d))
        .wrapping_add(k)
        .wrapping_add(2u32.wrapping_mul(d));
    if n != need {
        return Ok(None);
    }
    // Past a million (empty) projectors the wasm would run out of memory; here that trap comes at once.
    if bands > 1 << 20 {
        return Err(trap());
    }
    let mut at: u32 = 4;
    let mut take = |len: u32| -> Result<Vec<f64>, String> {
        let end = at.checked_add(len).filter(|&e| e <= n).ok_or_else(trap)?;
        let part = v[at as usize..end as usize].to_vec();
        at = end;
        Ok(part)
    };
    let projectors = (0..bands).map(|_| take(c.wrapping_mul(c))).collect::<Result<Vec<_>, _>>()?;
    let reg =
        LogReg { w: take(k.wrapping_mul(d))?, b: take(k)?, mu: take(d)?, sd: take(d)?, k: k as usize, d: d as usize };
    Ok(Some(Model { c: c as usize, bands: bands as usize, projectors, reg }))
}

/// `Biosignal.load(m)`: a saved model (`toJSON`'s), checked against its own header.
pub fn load(m: &Value) -> Result<Classifier, String> {
    let get = |key: &str| object::get(m, key).into_owned();
    if !strict_eq(&get("kind"), &MODEL_KIND.into()) || !strict_eq(&get("version"), &Value::Num(1.0)) {
        return Err("not a hackbuild biosignal model, or a newer version".to_owned());
    }
    let v = float64_from(&get("values"))?;
    let header = || "model values do not match their header".to_owned();
    let at = |i: usize| v.get(i).copied().unwrap_or(0.0);
    let (c, nb, k, d) = (at(0), at(1), at(2), at(3));
    if v.len() < 4 {
        return Err(header());
    }
    let bands = get("bands");
    if !strict_eq(&Value::Num(nb), &read(&bands, "length")?) || d != (nb * c * (c + 1.0)) / 2.0 || k < 2.0 || k.is_nan()
    {
        return Err(header());
    }
    let model = import(&v)?.ok_or_else(header)?;
    Ok(Classifier {
        model,
        bands: Bands::of(&bands),
        fs: get("fs"),
        shrink: get("shrink"),
        notch: get("notch"),
        channels: v[0],
    })
}

/// A trained or loaded classifier (`Classifier`): the core's model, and what its windows are
/// filtered by, as given (a loaded model's are the saved values, whatever they are).
pub struct Classifier {
    model: Model,
    bands: Bands,
    pub fs: Value,
    shrink: Value,
    notch: Value,
    /// The channels it was trained on: `values[0]` for a loaded one, as saved.
    pub channels: f64,
}

impl Classifier {
    /// `proba(e)`: class probabilities for one window.
    pub fn proba(&self, e: Epoch) -> Result<Vec<f64>, String> {
        let (fs, shrink, notch) = (to_number(&self.fs), to_number(&self.shrink), to_number(&self.notch));
        let covs = features(std::slice::from_ref(&e), &self.bands, fs, shrink, notch)?;
        core(|| self.model.proba(&covs[0]))
    }

    /// `toJSON()`: the model as plain values (`bs_export`'s layout: c, bands, k, d, then each
    /// band's projector, the weights, biases, means and spreads).
    pub fn to_json(&self) -> Value {
        let (m, r) = (&self.model, &self.model.reg);
        let mut values = vec![m.c as f64, m.bands as f64, r.k as f64, r.d as f64];
        values.extend(m.projectors.iter().flatten());
        for part in [&r.w, &r.b, &r.mu, &r.sd] {
            values.extend(part);
        }
        let bands = match &self.bands {
            Bands::List(items) => Value::array(items.clone()),
            Bands::Other(_) => unreachable!("a trained classifier's bands are a list"),
        };
        Value::object(Map::from_iter([
            ("kind".to_owned(), MODEL_KIND.into()),
            ("version".to_owned(), 1.0.into()),
            ("bands".to_owned(), bands),
            ("fs".to_owned(), self.fs.clone()),
            ("shrink".to_owned(), self.shrink.clone()),
            ("notch".to_owned(), self.notch.clone()),
            ("values".to_owned(), Value::array(values.into_iter().map(Value::Num).collect())),
        ]))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn float64_from_reads_as_v8_does() {
        let obj =
            |pairs: Vec<(&str, Value)>| Value::object(pairs.into_iter().map(|(k, v)| (k.to_owned(), v)).collect());
        assert_eq!(float64_from(&Value::Num(5.0)), Ok(vec![]));
        assert_eq!(
            float64_from(&Value::Undefined),
            Err("undefined is not iterable (cannot read property Symbol(Symbol.iterator))".into())
        );
        assert_eq!(
            float64_from(&Value::Null),
            Err("object null is not iterable (cannot read property Symbol(Symbol.iterator))".into())
        );
        let s = float64_from(&"1 x".into()).unwrap();
        assert_eq!((s[0], s[1]), (1.0, 0.0));
        assert!(s[2].is_nan());
        let like = obj(vec![("length", "2".into()), ("0", "3".into()), ("1", Value::array(vec![4.0.into()]))]);
        assert_eq!(float64_from(&like), Ok(vec![3.0, 4.0]));
        assert_eq!(float64_from(&obj(vec![("length", (-1.0).into())])), Ok(vec![]));
        assert_eq!(
            float64_from(&obj(vec![("length", 1e17.into())])),
            Err("Invalid typed array length: 9007199254740991".into())
        );
        let items = vec![
            Value::Null,
            true.into(),
            "".into(),
            " 2 ".into(),
            Value::array(vec![]),
            Value::array(vec![7.0.into()]),
        ];
        assert_eq!(float64_from(&Value::array(items)), Ok(vec![0.0, 1.0, 0.0, 2.0, 0.0, 7.0]));
        let odd =
            float64_from(&Value::array(vec![Value::array(vec![1.0.into(), 2.0.into()]), obj(vec![]), "0x10".into()]))
                .unwrap();
        assert!(odd[0].is_nan() && odd[1].is_nan() && odd[2] == 16.0);
    }

    #[test]
    fn import_keeps_wasm32_arithmetic() {
        // c = 2, one band: 4 + 4 + 2·3 + 2 + 2·3 = 22 values.
        let mut v = vec![2.0, 1.0, 2.0, 3.0];
        v.resize(22, 0.5);
        assert!(import(&v).unwrap().is_some());
        assert!(import(&v[..21]).unwrap().is_none());
        // 65536² wraps to 0 in 32 bits: the projectors are empty, and the layout fits.
        let mut w = vec![65536.0, 1.0, 2.0, 1.0];
        w.resize(4 + 2 + 2 + 2, 0.0);
        let m = import(&w).unwrap().expect("wraps as wasm32 does");
        assert_eq!((m.c, m.projectors.len(), m.projectors[0].len()), (65536, 1, 0));
        // A header value past u32::MAX saturates; one that's negative or NaN is 0.
        assert!(import(&[f64::NAN, -3.0, 2.0, 0.0, 1.0, 1.0]).unwrap().is_some());
    }
}
