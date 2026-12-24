//! The service end to end (ignored: it fetches models and needs ONNX Runtime):
//!
//!   LATCH_AI_PICTURE=portrait.jpg cargo test -p latch-host-ai --test service -- --ignored --nocapture
//!
//! Prints what each task answers, to set beside the browser's for the same input;
//! `LATCH_AI_OUT` (a folder) also gets the depth map as a PNG.

use latch_core::host::{AiHost, Frame};
use latch_host_ai::AiService;
use std::time::{Duration, Instant};

fn picture() -> Frame {
    let path = std::env::var("LATCH_AI_PICTURE").expect("LATCH_AI_PICTURE names a picture");
    let img = image::open(&path).expect("the picture reads").to_rgba8();
    Frame::new(img.width(), img.height(), img.into_raw()).unwrap()
}

/// Frames started until `answer` gives something, at most `limit`.
fn wait<T>(ai: &mut AiService, limit: Duration, mut answer: impl FnMut(&mut AiService) -> Option<T>) -> T {
    let start = Instant::now();
    loop {
        ai.frame_start();
        if let Some(a) = answer(ai) {
            return a;
        }
        assert!(start.elapsed() < limit, "no answer in {limit:?}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
#[ignore]
fn depth_of_a_picture() {
    let frame = picture();
    let mut ai = AiService::new(true);
    let started = Instant::now();
    let ticket = ai.estimate_depth(Some(&frame), "");
    let map = wait(&mut ai, Duration::from_secs(600), |ai| ai.depth_answer(ticket)).expect("a depth map");
    println!("depth {}×{}×{} in {:?} (with the load)", map.width, map.height, map.channels, started.elapsed());
    let again = Instant::now();
    let ticket = ai.estimate_depth(Some(&frame), "");
    let second = wait(&mut ai, Duration::from_secs(60), |ai| ai.depth_answer(ticket)).expect("a depth map");
    println!("again in {:?}, the same: {}", again.elapsed(), second == map);
    let mean = map.data.iter().sum::<f64>() / map.data.len() as f64;
    let (min, max) = map.data.iter().fold((255.0f64, 0.0f64), |(a, b), &v| (a.min(v), b.max(v)));
    println!("min {min} max {max} mean {mean:.2}");
    if let Ok(dir) = std::env::var("LATCH_AI_OUT") {
        let bytes: Vec<u8> = map.data.iter().map(|&v| v as u8).collect();
        let img = image::GrayImage::from_raw(map.width, map.height, bytes).unwrap();
        let out = std::path::Path::new(&dir).join("depth.png");
        img.save(&out).unwrap();
        println!("wrote {}", out.display());
    }
}

#[test]
#[ignore]
fn sentiment_of_some_sentences() {
    let mut ai = AiService::new(true);
    for text in ["I love this!", "This is the worst film I have ever seen.", "It's fine, I guess.", ""] {
        let ticket =
            ai.infer("sentiment-analysis", "", "analyzeSentiment", &[latch_value::Value::Str(text.into())], None);
        let answer = wait(&mut ai, Duration::from_secs(600), |ai| ai.infer_answer(ticket)).expect("an answer");
        println!("{text:?} → {}", latch_value::json::stringify(&answer).unwrap_or_default());
    }
}

#[test]
#[ignore]
fn yolo_on_a_picture() {
    let frame = picture();
    let mut ai = AiService::new(true);
    let url = latch_value::Value::from(latch_nodes_pure_yolo_url());
    let t = std::env::var("LATCH_AI_THRESHOLD").ok().and_then(|t| t.parse().ok()).unwrap_or(0.25);
    let (threshold, iou) = (latch_value::Value::Num(t), latch_value::Value::Num(0.45));
    let started = Instant::now();
    let ticket = ai.detect(latch_core::net::Detector::Yolo, Some(&frame), &url, &threshold, &iou);
    let boxes = wait(&mut ai, Duration::from_secs(600), |ai| ai.detect_answer(ticket)).expect("boxes");
    let reports = ai.detect_progress();
    println!("{} download reports, the last {:?}", reports.len(), reports.last());
    println!("in {:?}: {}", started.elapsed(), latch_value::json::stringify(&boxes).unwrap_or_default());
    let again = Instant::now();
    let ticket = ai.detect(latch_core::net::Detector::Yolo, Some(&frame), &url, &threshold, &iou);
    let second = wait(&mut ai, Duration::from_secs(60), |ai| ai.detect_answer(ticket)).expect("boxes");
    println!("again in {:?}, the same: {}", again.elapsed(), second == boxes);
}

/// `LATCH_AI_MODEL`, or '' for the task's default.
fn model() -> String {
    std::env::var("LATCH_AI_MODEL").unwrap_or_default()
}

#[test]
#[ignore]
fn embedding_of_some_sentences() {
    let mut ai = AiService::new(true);
    let model = model();
    for text in ["A cat sat on the mat.", "A kitten rested on the rug.", "Stock prices fell sharply today."] {
        let ticket =
            ai.infer("feature-extraction", &model, "extractFeatures", &[latch_value::Value::Str(text.into())], None);
        let answer = wait(&mut ai, Duration::from_secs(600), |ai| ai.infer_answer(ticket)).expect("an embedding");
        let latch_value::Value::Array(v) = &answer else { panic!("not an array: {answer:?}") };
        let first: Vec<String> = v.iter().take(4).map(|x| format!("{x:?}")).collect();
        println!("{text:?} → {} numbers, first {}", v.len(), first.join(", "));
    }
}

#[test]
#[ignore]
fn classification_of_a_picture() {
    let frame = picture();
    let mut ai = AiService::new(true);
    let top_k =
        latch_value::Value::Num(std::env::var("LATCH_AI_TOPK").ok().and_then(|t| t.parse().ok()).unwrap_or(5.0));
    let mut arg = latch_value::Map::new();
    arg.insert("image".into(), latch_value::Value::Str("picture".into()));
    let args = [latch_value::Value::Object(arg.into()), top_k];
    let started = Instant::now();
    let ticket = ai.infer("image-classification", &model(), "classifyImage", &args, Some(&frame));
    let answer = wait(&mut ai, Duration::from_secs(600), |ai| ai.infer_answer(ticket)).expect("labels");
    println!("in {:?}: {}", started.elapsed(), latch_value::json::stringify(&answer).unwrap_or_default());
}

#[test]
#[ignore]
fn objects_in_a_picture() {
    let frame = picture();
    let mut ai = AiService::new(true);
    let t = std::env::var("LATCH_AI_THRESHOLD").ok().and_then(|t| t.parse().ok()).unwrap_or(0.5);
    let (model, threshold) = (latch_value::Value::Str(model()), latch_value::Value::Num(t));
    let started = Instant::now();
    let ticket =
        ai.detect(latch_core::net::Detector::Objects, Some(&frame), &model, &threshold, &latch_value::Value::Null);
    let boxes = wait(&mut ai, Duration::from_secs(900), |ai| ai.detect_answer(ticket)).expect("boxes");
    println!("in {:?}: {}", started.elapsed(), latch_value::json::stringify(&boxes).unwrap_or_default());
}

#[test]
#[ignore]
fn caption_of_a_picture() {
    let frame = picture();
    let mut ai = AiService::new(true);
    let mut arg = latch_value::Map::new();
    arg.insert("image".into(), latch_value::Value::Str("picture".into()));
    let picture = latch_value::Value::Object(arg.into());
    // LATCH_AI_QUESTION asks as VLA does; without it, a caption.
    let (task, method, args) = match std::env::var("LATCH_AI_QUESTION") {
        Ok(q) => ("image-text-to-text", "visionAction", vec![picture, q.into(), latch_value::Value::Num(64.0)]),
        Err(_) => ("image-to-text", "captionImage", vec![picture]),
    };
    for round in ["first", "again"] {
        let started = Instant::now();
        let ticket = ai.infer(task, &model(), method, &args, Some(&frame));
        let answer = wait(&mut ai, Duration::from_secs(900), |ai| ai.infer_answer(ticket)).expect("an answer");
        println!("{round} in {:?}: {}", started.elapsed(), latch_value::json::stringify(&answer).unwrap_or_default());
    }
}

#[test]
#[ignore]
fn voice_in_a_recording() {
    let audio = wav(&std::env::var("LATCH_AI_SPEECH").expect("LATCH_AI_SPEECH names a 16 kHz WAV"));
    let mut ai = AiService::new(true);
    // In two calls, as a stream arrives: the state carries over.
    let half = audio.len() / 2 / 512 * 512;
    let mut probs = Vec::new();
    for part in [&audio[..half], &audio[half..]] {
        let ticket = ai.vad_probs("stream", part);
        let answer = wait(&mut ai, Duration::from_secs(300), |ai| ai.infer_answer(ticket)).expect("probabilities");
        let latch_value::Value::Array(a) = answer else { panic!("not an array") };
        probs.extend(a.iter().map(latch_value::number::to_number));
    }
    ai.vad_release("stream");
    let speech = probs.iter().filter(|&&p| p >= 0.5).count();
    println!("{} frames, {speech} at 0.5 or more, max {:?}", probs.len(), probs.iter().copied().fold(0.0, f64::max));
    if let Ok(dir) = std::env::var("LATCH_AI_OUT") {
        let text: Vec<String> = probs.iter().map(|p| p.to_string()).collect();
        std::fs::write(std::path::Path::new(&dir).join("vad-native.json"), format!("[{}]", text.join(","))).unwrap();
    }
}

#[test]
#[ignore]
fn notes_of_a_recording() {
    let audio = wav(&std::env::var("LATCH_AI_MUSIC").expect("LATCH_AI_MUSIC names a 22.05 kHz WAV"));
    let mut ai = AiService::new(true);
    let mut opts = latch_value::Map::new();
    let env = |k: &str, d: &str| std::env::var(k).unwrap_or_else(|_| d.into());
    opts.insert("detail".into(), latch_value::Value::from(env("LATCH_AI_DETAIL", "normal").as_str()));
    opts.insert("melody".into(), latch_value::Value::Bool(true));
    opts.insert("drums".into(), latch_value::Value::Bool(true));
    opts.insert("tempo".into(), latch_value::Value::Num(env("LATCH_AI_TEMPO", "0").parse().unwrap()));
    let start = Instant::now();
    let ticket = ai.audio_to_midi(&audio, &latch_value::Value::object(opts));
    let mut seen = Vec::new();
    let answer = wait(&mut ai, Duration::from_secs(600), |ai| {
        seen.extend(ai.infer_progress(ticket));
        ai.infer_answer(ticket)
    })
    .expect("notes");
    let count = |k: &str| match latch_value::object::get(&answer, k).as_ref() {
        latch_value::Value::Array(a) => a.len(),
        _ => 0,
    };
    println!(
        "{} notes, {} drum hits, bpm {:?}, progress {seen:?}, {:.2?}",
        count("notes"),
        count("drums"),
        latch_value::object::get(&answer, "bpm"),
        start.elapsed()
    );
    if let Ok(dir) = std::env::var("LATCH_AI_OUT") {
        // The .mid as numbers, as a recording keeps it.
        let latch_value::Value::Object(o) = &answer else { panic!("not an object") };
        let mut o = (**o).clone();
        if let Some(latch_value::Value::Bytes(b)) = o.get("midi") {
            let bytes = b.iter().map(|&x| latch_value::Value::Num(f64::from(x))).collect();
            o.insert("midi".into(), latch_value::Value::array(bytes));
        }
        let json = latch_value::json::stringify(&latch_value::Value::object(o)).unwrap();
        std::fs::write(std::path::Path::new(&dir).join("midi-native.json"), json).unwrap();
    }
}

#[test]
#[ignore]
fn stems_of_a_recording() {
    let path = std::env::var("LATCH_AI_SONG").expect("LATCH_AI_SONG names a 44.1 kHz stereo WAV");
    let bytes = std::fs::read(&path).unwrap();
    let pcm: Vec<f32> =
        bytes[44..].chunks_exact(2).map(|b| f32::from(i16::from_le_bytes([b[0], b[1]])) / 32768.0).collect();
    let left: Vec<f32> = pcm.iter().step_by(2).copied().collect();
    let right: Vec<f32> = pcm.iter().skip(1).step_by(2).copied().collect();
    let quality = std::env::var("LATCH_AI_QUALITY").unwrap_or_else(|_| "fast".into());
    let mut ai = AiService::new(true);
    let start = Instant::now();
    let ticket = ai.separate_stems(&left, &right, &quality);
    let mut seen = Vec::new();
    let answer = wait(&mut ai, Duration::from_secs(1800), |ai| {
        seen.extend(ai.infer_progress(ticket));
        ai.infer_answer(ticket)
    })
    .expect("stems");
    let latch_value::Value::Array(stems) = &answer else { panic!("not an array") };
    let mut raw = Vec::new();
    for stem in stems.iter() {
        let latch_value::Value::Array(ch) = stem else { panic!("a stem isn't an array") };
        for c in ch.iter() {
            let latch_value::Value::F32(x) = c else { panic!("a channel isn't samples") };
            let rms = (x.iter().map(|v| f64::from(*v) * f64::from(*v)).sum::<f64>() / x.len().max(1) as f64).sqrt();
            print!("{rms:.4} ");
            raw.extend(x.iter().flat_map(|v| v.to_le_bytes()));
        }
    }
    seen.dedup();
    println!("rms by stem and channel; progress {seen:?}, {:.2?}", start.elapsed());
    if let Ok(dir) = std::env::var("LATCH_AI_OUT") {
        std::fs::write(std::path::Path::new(&dir).join(format!("stems-native-{quality}.f32")), raw).unwrap();
    }
}

#[test]
#[ignore]
fn a_cancelled_split_stops() {
    let mut ai = AiService::new(true);
    let song = vec![0.1f32; 44100 * 30];
    let ticket = ai.separate_stems(&song, &song, "fast");
    ai.infer_cancel(ticket);
    let answer = wait(&mut ai, Duration::from_secs(600), |ai| ai.infer_answer(ticket)).unwrap_err();
    assert_eq!(answer, "stopped");
}

/// Bytes as numbers, for a JSON a page can read.
fn plain(v: &latch_value::Value) -> latch_value::Value {
    use latch_value::Value;
    match v {
        Value::Bytes(b) => Value::array(b.iter().map(|&x| Value::Num(f64::from(x))).collect()),
        Value::Array(a) => Value::array(a.iter().map(plain).collect()),
        Value::Object(o) => Value::object(o.iter().map(|(k, v)| (k.clone(), plain(v))).collect()),
        v => v.clone(),
    }
}

#[test]
#[ignore]
fn segments_of_a_picture() {
    use latch_core::net::{SegmentAsk, SegmentWhat};
    let frame = picture();
    let image =
        latch_core::canvas::ImageData { id: 0, width: frame.width, height: frame.height, rgba: frame.rgba.to_vec() };
    let mut ai = AiService::new(true);
    let points = [(0.3, 0.55, 1.0)];
    let asks = [
        ("points", SegmentWhat::Points(&points), false),
        (
            "everything",
            SegmentWhat::Everything { per_side: 8.0, min_score: 0.8, min_area: 0.002, max_segments: 24.0 },
            true,
        ),
    ];
    for (name, what, reuse) in asks {
        let start = Instant::now();
        let ticket = ai.segment(&SegmentAsk { model: "", image: &image, what, reuse, key: "node" });
        let answer = wait(&mut ai, Duration::from_secs(600), |ai| ai.infer_answer(ticket)).expect("masks");
        let get = |k: &str| latch_value::object::get(&answer, k).into_owned();
        println!("{name}: {:?}×{:?} score {:?}, {:.2?}", get("width"), get("height"), get("score"), start.elapsed());
        if let Ok(dir) = std::env::var("LATCH_AI_OUT") {
            let json = latch_value::json::stringify(&plain(&answer)).unwrap();
            std::fs::write(std::path::Path::new(&dir).join(format!("sam-native-{name}.json")), json).unwrap();
        }
    }
}

/// The node's default weights (`DEFAULT_YOLO_URL`).
fn latch_nodes_pure_yolo_url() -> &'static str {
    "https://huggingface.co/onnx-community/yolov10s/resolve/main/onnx/model.onnx"
}

/// A 16-bit PCM WAV's first channel, as floats.
fn wav(path: &str) -> Vec<f32> {
    let bytes = std::fs::read(path).expect("the WAV reads");
    let mut i = 12;
    let (mut channels, mut data) = (1usize, None);
    while i + 8 <= bytes.len() {
        let id = &bytes[i..i + 4];
        let len = u32::from_le_bytes(bytes[i + 4..i + 8].try_into().unwrap()) as usize;
        if id == b"fmt " {
            channels = u16::from_le_bytes(bytes[i + 10..i + 12].try_into().unwrap()) as usize;
        } else if id == b"data" {
            data = Some(&bytes[i + 8..(i + 8 + len).min(bytes.len())]);
        }
        i += 8 + len + (len & 1);
    }
    let data = data.expect("a data chunk");
    data.chunks_exact(2 * channels).map(|f| f32::from(i16::from_le_bytes([f[0], f[1]])) / 32768.0).collect()
}

#[test]
#[ignore]
fn speech_of_a_recording() {
    let audio = wav(&std::env::var("LATCH_AI_SPEECH").expect("LATCH_AI_SPEECH names a 16 kHz WAV"));
    let mut ai = AiService::new(true);
    let started = Instant::now();
    let ticket = ai.transcribe(&model(), &audio);
    let text = wait(&mut ai, Duration::from_secs(600), |ai| ai.infer_answer(ticket)).expect("a transcript");
    println!(
        "{:.1} s of audio in {:?}: {}",
        audio.len() as f64 / 16000.0,
        started.elapsed(),
        latch_value::json::stringify(&text).unwrap_or_default()
    );
}

#[test]
#[ignore]
fn generation_from_a_prompt() {
    let model = std::env::var("LATCH_AI_LM").unwrap_or_else(|_| "onnx-community/gemma-3-270m-it-ONNX".into());
    let mut ai = AiService::new(true);
    let prompt = latch_value::Value::from("Write one short sentence about the sea.");
    let mut options = latch_value::Map::new();
    options.insert("maxLength".into(), latch_value::Value::Num(40.0));
    let args = [prompt, latch_value::Value::Object(std::sync::Arc::new(options))];
    for _ in 0..2 {
        let started = Instant::now();
        let ticket = ai.infer("text-generation", &model, "generateText", &args, None);
        let text = wait(&mut ai, Duration::from_secs(900), |ai| ai.infer_answer(ticket)).expect("some text");
        println!("{model} in {:?}: {}", started.elapsed(), latch_value::json::stringify(&text).unwrap_or_default());
    }
}
