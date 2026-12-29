//! Natori (Live2D's sample model) drawn natively beside the browser's picture of the same frame
//! (ignored: it needs a GPU and the model, which is kept out of git in `native/vectors/_ai`):
//!
//!   cargo test -p latch-host-live2d --features gpu --test picture -- --ignored --nocapture
//!
//! Writes `natori-native-<case>.png` there; where `natori-chrome-<case>.png` is there too (the
//! browser's canvas for the same drive, `toDataURL`), prints how far apart they are.

#![cfg(feature = "gpu")]

use latch_core::net::{Live2DDrive, ModelFiles, ModelSource};
use latch_host_live2d::model;
use latch_host_live2d::render::{Drawing, Gpu};
use std::path::{Path, PathBuf};
use std::sync::Arc;

fn dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../vectors/_ai")
}

/// The model's folder as a zip's files would be.
fn natori() -> ModelFiles {
    let root = dir().join("natori");
    let mut files = Vec::new();
    fn walk(root: &Path, at: &Path, out: &mut Vec<(String, Vec<u8>)>) {
        for e in std::fs::read_dir(at).unwrap() {
            let p = e.unwrap().path();
            if p.is_dir() {
                walk(root, &p, out);
            } else {
                let name = p.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
                out.push((name, std::fs::read(&p).unwrap()));
            }
        }
    }
    walk(&root, &root, &mut files);
    let settings = std::fs::read(root.join("Natori.model3.json")).unwrap();
    ModelFiles {
        name: "Natori".into(),
        settings,
        source: ModelSource::Zip { dir: String::new(), files: Arc::new(files) },
    }
}

/// How far apart two pictures are: mean channel difference (0–255) and the share of pixels any
/// channel of which is more than 8 off.
fn compare(a: &[u8], b: &[u8]) -> (f64, f64) {
    let mut sum = 0u64;
    let mut off = 0usize;
    for (p, q) in a.chunks_exact(4).zip(b.chunks_exact(4)) {
        let d: Vec<u32> = p.iter().zip(q).map(|(x, y)| u32::from(x.abs_diff(*y))).collect();
        sum += d.iter().map(|&x| u64::from(x)).sum::<u64>();
        if d.iter().any(|&x| x > 8) {
            off += 1;
        }
    }
    (sum as f64 / a.len() as f64, off as f64 / (a.len() / 4) as f64)
}

#[test]
#[ignore]
fn natori_beside_the_browser() {
    let Some(gpu) = Gpu::open() else { panic!("no GPU") };
    let (w, h) = (512, 512);
    let cases: [(&str, f64, f64, f64, [f64; 2]); 3] = [
        ("rest", 1.0, 0.0, 0.0, [0.0, 0.0]),
        ("zoomed", 2.5, 0.0, -0.6, [0.0, 0.0]),
        ("looking", 1.0, 0.0, 0.0, [0.8, 0.5]),
    ];
    for (name, zoom, x, y, look) in cases {
        let loaded = model::load(&natori()).expect("Natori loads");
        assert!(loaded.info.warnings.is_empty(), "{:?}", loaded.info.warnings);
        let mut m = loaded.model;
        let mut drawing = Drawing::new(&gpu, &m, &loaded.textures, w, h).expect("it can be drawn");
        let drive = Live2DDrive { values: &[], mouth: 0.0, look, blink: false, breath: false, idle: false, zoom, x, y };
        // Looking takes a while to get there.
        let frames = if look == [0.0, 0.0] { 1 } else { 60 };
        let mut rgba = Vec::new();
        for _ in 0..frames {
            m.step(1.0 / 60.0, &drive);
            let t = m.transform(w, h, zoom, x, y);
            rgba = drawing.draw(&gpu, &m, t).expect("it draws");
        }
        let out = dir().join(format!("natori-native-{name}.png"));
        image::save_buffer(&out, &rgba, w, h, image::ColorType::Rgba8).unwrap();
        let chrome = dir().join(format!("natori-chrome-{name}.png"));
        match image::open(&chrome) {
            Ok(c) => {
                let c = c.to_rgba8();
                let (mean, off) = compare(&rgba, c.as_raw());
                println!("{name}: mean difference {mean:.2}, {:.2}% of pixels more than 8 off", off * 100.0);
                // Native, the browser's, and their difference ×8, over grey.
                let mut side = vec![0u8; (w * 3 * h * 4) as usize];
                let over = |p: &[u8]| -> [u8; 4] {
                    let a = u32::from(p[3]);
                    let c = |v: u8| ((u32::from(v) * a + 128 * (255 - a)) / 255) as u8;
                    [c(p[0]), c(p[1]), c(p[2]), 255]
                };
                for yy in 0..h as usize {
                    for xx in 0..w as usize {
                        let i = (yy * w as usize + xx) * 4;
                        let (p, q) = (&rgba[i..i + 4], &c.as_raw()[i..i + 4]);
                        let d: Vec<u8> =
                            (0..3).map(|k| (u32::from(over(p)[k].abs_diff(over(q)[k])) * 8).min(255) as u8).collect();
                        for (col, px) in [over(p), over(q), [d[0], d[1], d[2], 255]].into_iter().enumerate() {
                            let o = (yy * 3 * w as usize + col * w as usize + xx) * 4;
                            side[o..o + 4].copy_from_slice(&px);
                        }
                    }
                }
                let cmp = dir().join(format!("natori-cmp-{name}.png"));
                image::save_buffer(&cmp, &side, w * 3, h, image::ColorType::Rgba8).unwrap();
            }
            Err(_) => println!("{name}: wrote {} (no Chrome picture to compare)", out.display()),
        }
    }
}
