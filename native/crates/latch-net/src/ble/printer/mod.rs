//! Bluetooth thermal printers (registry/connectivity/thermal-printer). [`escpos`] dithers a picture
//! to dots, and [`protocols`] writes the dots in each printer's language
//! (`native/defs/printer-jobs.json`, which the app writes, checks both): public, so a host can
//! print with them too. `node` is the node and its adapter.

pub mod escpos;
mod node;
pub mod protocols;

pub(super) use node::NODES;

#[cfg(test)]
mod tests {
    use super::escpos::monochrome;
    use super::protocols::{JobOptions, PrintStep, build_job, cat_flow_control, feed_job, protocol_from_name};
    use serde_json::Value as J;

    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    fn unhex(s: &str) -> Vec<u8> {
        (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
    }

    /// A number as the table tags it (`{"$num":"NaN"}` and the like).
    fn num(j: &J) -> f64 {
        match j {
            J::Number(n) => n.as_f64().unwrap(),
            J::Object(o) => match o["$num"].as_str().unwrap() {
                "NaN" => f64::NAN,
                "Infinity" => f64::INFINITY,
                "-Infinity" => f64::NEG_INFINITY,
                "-0" => -0.0,
                t => panic!("{t}"),
            },
            _ => panic!("{j}"),
        }
    }

    fn steps(job: &[PrintStep]) -> J {
        J::Array(
            job.iter()
                .map(|p| {
                    let mut o = serde_json::Map::new();
                    o.insert("bytes".into(), J::from(hex(&p.bytes)));
                    // `...(p.waitMs ? { waitMs } : {})`: none is written for 0.
                    if let Some(ms) = p.wait_ms.filter(|&ms| ms != 0.0) {
                        // Every pause is a whole number of ms, which the JSON writes as one.
                        o.insert("waitMs".into(), J::from(ms as i64));
                    }
                    if p.data {
                        o.insert("target".into(), J::from("data"));
                    }
                    J::Object(o)
                })
                .collect(),
        )
    }

    /// Every row of the app's table: the same bitmaps, bytes, pauses and names.
    #[test]
    fn the_bytes_are_the_apps() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../defs/printer-jobs.json");
        let rows: Vec<J> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let mut pictures: Vec<(usize, usize, Vec<u8>)> = Vec::new();
        let mut checked = 0;
        for row in &rows {
            if let Some(p) = row.get("picture").filter(|p| p.is_object()) {
                let size = |k: &str| p[k].as_u64().unwrap() as usize;
                pictures.push((size("width"), size("height"), unhex(p["rgba"].as_str().unwrap())));
                continue;
            }
            let picture = |j: &J| &pictures[j["picture"].as_u64().unwrap() as usize];
            if let Some(m) = row.get("monochrome") {
                let (w, h, rgba) = picture(m);
                let out: String = monochrome(rgba, *w, *h, m["mode"].as_str().unwrap(), num(&m["threshold"]))
                    .iter()
                    .map(|b| char::from(b'0' + b))
                    .collect();
                assert_eq!(out, row["out"].as_str().unwrap(), "{m}");
            } else if let Some(j) = row.get("job") {
                let (w, h, rgba) = picture(j);
                let o = JobOptions {
                    mode: j["mode"].as_str().unwrap(),
                    threshold: num(&j["threshold"]),
                    darkness: num(&j["darkness"]),
                    feed_lines: num(&j["feedLines"]),
                    density: j["density"].as_bool().unwrap(),
                    flip: j["flip"].as_bool().unwrap(),
                };
                let job = build_job(j["protocol"].as_str().unwrap(), rgba, *w, *h, &o).unwrap();
                assert_eq!(steps(&job), row["steps"], "{j}");
            } else if let Some(f) = row.get("feed") {
                let job =
                    feed_job(f["protocol"].as_str().unwrap(), num(&f["lines"]), f["width"].as_u64().unwrap() as usize)
                        .unwrap();
                assert_eq!(steps(&job), row["steps"], "{f}");
            } else if let Some(v) = row.get("notification") {
                assert_eq!(
                    cat_flow_control(&unhex(v.as_str().unwrap())).map_or(J::Null, J::Bool),
                    row["paused"],
                    "{v}"
                );
            } else {
                let name = row["name"].as_str().unwrap();
                assert_eq!(protocol_from_name(name).map_or(J::Null, J::from), row["protocol"], "{name:?}");
            }
            checked += 1;
        }
        assert!(checked > 1000, "{checked} rows");
    }

    /// Feeds too long to make: a YHK picture asked to feed for ever fails as a typed array that
    /// long does, and the MXW01's stops at the rows its request can count.
    #[test]
    fn an_endless_feed() {
        let o = |feed_lines| JobOptions {
            mode: "floyd",
            threshold: 128.0,
            darkness: 50.0,
            feed_lines,
            density: false,
            flip: false,
        };
        assert_eq!(
            build_job("yhk", &[255; 4], 1, 1, &o(f64::INFINITY)).unwrap_err(),
            "Invalid typed array length: Infinity"
        );
        let job = build_job("mxw", &[255; 4], 1, 1, &o(f64::INFINITY)).unwrap();
        assert_eq!(job[1].bytes.len(), 0xffff);
        assert_eq!(&job[0].bytes[6..8], [0xff, 0xff]);
    }
}
