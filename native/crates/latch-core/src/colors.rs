//! Colours as the hardware services read them from a wire.

use latch_value::Value;
use latch_value::number::{js_max, js_min, js_round};

/// `toColors` (services/hardware/conduyt.ts; the Stream Deck uses it too): "#ff8000",
/// [255,128,0], {r,g,b} (0–255, or 0–1) or a list of those.
pub fn to_colors(value: &Value) -> Vec<[f64; 3]> {
    fn one(c: &Value) -> Option<[f64; 3]> {
        match c {
            Value::Str(s) => {
                let t = latch_value::number::js_trim(s);
                let hex = t.strip_prefix('#').unwrap_or(t);
                if hex.len() != 6 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
                    return None;
                }
                let n = u32::from_str_radix(hex, 16).ok()?;
                Some([f64::from((n >> 16) & 255), f64::from((n >> 8) & 255), f64::from(n & 255)])
            }
            Value::Array(a) if a.len() >= 3 => {
                let xs: Vec<f64> =
                    a[..3].iter().map_while(|x| if let Value::Num(n) = x { Some(*n) } else { None }).collect();
                if xs.len() < 3 {
                    return None;
                }
                let k = if xs.iter().all(|x| *x <= 1.0) { 255.0 } else { 1.0 };
                Some([0, 1, 2].map(|i| js_round(js_max(0.0, js_min(255.0, xs[i] * k)))))
            }
            Value::Object(o) if o.contains_key("r") => {
                let get = |k: &str| o.get(k).cloned().unwrap_or(Value::Undefined);
                one(&Value::array(vec![get("r"), get("g"), get("b")]))
            }
            _ => None,
        }
    }
    if let Some(c) = one(value) {
        return vec![c];
    }
    match value {
        Value::Array(a) => a.iter().filter_map(one).collect(),
        _ => Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_each_form() {
        let list = Value::array(vec![
            Value::from("#FF8000"),
            Value::from("nope"),
            Value::array(vec![Value::Num(0.5), Value::Num(0.25), Value::Num(1.0)]),
        ]);
        assert_eq!(to_colors(&list), vec![[255.0, 128.0, 0.0], [128.0, 64.0, 255.0]]);
        assert_eq!(to_colors(&Value::Null), Vec::<[f64; 3]>::new());
    }
}
