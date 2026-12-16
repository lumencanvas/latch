//! `blob-track`: src/renderer/registry/visual/blob-track/node.ts
//!
//! The blob-tracking look: the source shrunk onto an 80-wide grid and read back, cells that
//! changed (or are bright, or dark) grouped into blobs, each drawn as a box with an id and its
//! coordinates, linked to its neighbours. The grid canvas is a second [`Canvas2d`] of the node's,
//! read back as the browser's `getImageData` reads it; the boxes go on the overlay surface.

use latch_core::canvas::{Canvas2d, Op, Prop};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_hypot, js_max, js_min, js_round, to_fixed};
use latch_value::{Map, Value};

use crate::overlay::{Surface, drawable, tech_label};

pub const NODES: &[Ported] = &[Ported::new::<BlobTrack>("blob-track")];

const GRID_W: f64 = 80.0;

/// A blob: its centre and size as fractions of the frame, and its cells.
#[derive(Clone, Copy)]
struct Blob {
    id: f64,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    size: f64,
}

/// `findBlobs`: cells on, grouped into 4-connected blobs (bounding boxes in cell units), each of at
/// least `min_size` cells, in the order their first cell is met.
fn find_blobs(active: &[u8], gw: usize, gh: usize, min_size: f64) -> Vec<Blob> {
    let mut seen = vec![0u8; active.len()];
    let mut out = Vec::new();
    let mut stack: Vec<usize> = Vec::new();
    for i in 0..active.len() {
        if active[i] == 0 || seen[i] != 0 {
            continue;
        }
        let (mut min_x, mut min_y, mut max_x, mut max_y, mut n) = (gw, gh, 0, 0, 0usize);
        stack.push(i);
        seen[i] = 1;
        while let Some(c) = stack.pop() {
            let (cx, cy) = (c % gw, c / gw);
            n += 1;
            min_x = min_x.min(cx);
            max_x = max_x.max(cx);
            min_y = min_y.min(cy);
            max_y = max_y.max(cy);
            let nb = [
                (cx > 0).then(|| c - 1),
                (cx < gw - 1).then(|| c + 1),
                (cy > 0).then(|| c - gw),
                (cy < gh - 1).then(|| c + gw),
            ];
            for k in nb.into_iter().flatten() {
                if active[k] != 0 && seen[k] == 0 {
                    seen[k] = 1;
                    stack.push(k);
                }
            }
        }
        if n as f64 >= min_size {
            let (gw, gh) = (gw as f64, gh as f64);
            let (x0, x1, y0, y1) = (min_x as f64, max_x as f64, min_y as f64, max_y as f64);
            out.push(Blob {
                id: 0.0,
                x: (x0 + x1 + 1.0) / 2.0 / gw,
                y: (y0 + y1 + 1.0) / 2.0 / gh,
                w: (x1 - x0 + 1.0) / gw,
                h: (y1 - y0 + 1.0) / gh,
                size: n as f64,
            });
        }
    }
    out
}

/// What the node's options draw.
struct Style {
    style: String,
    links: String,
    labels: String,
    color: String,
    line_width: f64,
}

/// `Math.hypot(a.x - b.x, a.y - b.y)`.
fn dist(a: &Blob, b: &Blob) -> f64 {
    js_hypot(&[a.x - b.x, a.y - b.y])
}

/// `drawBlobs`: links under the boxes, then each box, its centre and its label.
fn draw_blobs(c: &mut Canvas2d, g: &mut dyn latch_core::gfx::Gfx, w: f64, h: f64, blobs: &[Blob], o: &Style) {
    c.set(Prop::LineWidth, o.line_width);
    c.set(Prop::StrokeStyle, o.color.as_str());
    if o.links != "none" && blobs.len() > 1 {
        c.op(Op::Save);
        c.set(Prop::GlobalAlpha, 0.7);
        c.op(Op::BeginPath);
        if o.links == "all" {
            let n = blobs.len().min(16);
            for i in 0..n {
                for j in i + 1..n {
                    c.op(Op::MoveTo(blobs[i].x * w, blobs[i].y * h));
                    c.op(Op::LineTo(blobs[j].x * w, blobs[j].y * h));
                }
            }
        } else if o.links == "chain" {
            let mut by_id = blobs.to_vec();
            by_id.sort_by(|a, b| (a.id - b.id).total_cmp(&0.0));
            c.op(Op::MoveTo(by_id[0].x * w, by_id[0].y * h));
            for b in &by_id[1..] {
                c.op(Op::LineTo(b.x * w, b.y * h));
            }
        } else {
            for (i, b) in blobs.iter().enumerate() {
                let mut near: Vec<&Blob> = blobs.iter().enumerate().filter(|&(j, _)| j != i).map(|(_, c)| c).collect();
                near.sort_by(|p, q| (dist(p, b) - dist(q, b)).total_cmp(&0.0));
                for n in near.into_iter().take(2) {
                    c.op(Op::MoveTo(b.x * w, b.y * h));
                    c.op(Op::LineTo(n.x * w, n.y * h));
                }
            }
        }
        c.op(Op::Stroke);
        c.op(Op::Restore);
    }
    for b in blobs {
        let pad = 4.0;
        let x = (b.x - b.w / 2.0) * w - pad;
        let y = (b.y - b.h / 2.0) * h - pad;
        let bw = b.w * w + pad * 2.0;
        let bh = b.h * h + pad * 2.0;
        match o.style.as_str() {
            "invert" => {
                c.op(Op::Save);
                c.set(Prop::GlobalCompositeOperation, "difference");
                c.set(Prop::FillStyle, "#ffffff");
                c.op(Op::FillRect(x, y, bw, bh));
                c.op(Op::Restore);
                c.op(Op::StrokeRect(x, y, bw, bh));
            }
            "fill" => {
                c.op(Op::Save);
                c.set(Prop::GlobalAlpha, 0.25);
                c.set(Prop::FillStyle, o.color.as_str());
                c.op(Op::FillRect(x, y, bw, bh));
                c.op(Op::Restore);
                c.op(Op::StrokeRect(x, y, bw, bh));
            }
            "corners" => {
                let k = bw.min(bh) * 0.3;
                c.op(Op::BeginPath);
                for (a, b, d) in [
                    ((x, y + k), (x, y), (x + k, y)),
                    ((x + bw - k, y), (x + bw, y), (x + bw, y + k)),
                    ((x + bw, y + bh - k), (x + bw, y + bh), (x + bw - k, y + bh)),
                    ((x + k, y + bh), (x, y + bh), (x, y + bh - k)),
                ] {
                    c.op(Op::MoveTo(a.0, a.1));
                    c.op(Op::LineTo(b.0, b.1));
                    c.op(Op::LineTo(d.0, d.1));
                }
                c.op(Op::Stroke);
            }
            _ => c.op(Op::StrokeRect(x, y, bw, bh)),
        }
        // The centre marker.
        c.set(Prop::FillStyle, o.color.as_str());
        c.op(Op::FillRect(b.x * w - 2.0, b.y * h - 2.0, 4.0, 4.0));
        if o.labels != "none" {
            let id = format!("#{:0>3}", latch_value::number::number_to_string(b.id));
            let text =
                if o.labels == "coords" { format!("{id} {},{}", to_fixed(b.x, 2), to_fixed(b.y, 2)) } else { id };
            tech_label(c, g, &text, x, js_max(11.0, y - 3.0), &o.color, 10.0);
        }
    }
}

/// Blob Track: its canvases, made on its first frame with a renderer, and what it tracks.
#[derive(Default)]
pub struct BlobTrack {
    surface: Option<Surface>,
    /// The analysis grid's canvas (`small`), and its size.
    small: Option<Canvas2d>,
    grid: (u32, u32),
    /// The texture the surface last published (`surface.texture`), output while there's no source.
    texture: Option<Value>,
    /// Motion mode: each cell's running-average luma, as a `Float32Array` keeps it.
    prev: Option<Vec<f32>>,
    tracked: Vec<Blob>,
    next_id: f64,
    was_active: bool,
}

impl Node for BlobTrack {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let source = ctx.inputs.get("source").cloned().unwrap_or(Value::Undefined);
        let mode = ctx.str("mode", "motion");
        let sens = js_max(0.0, js_min(1.0, ctx.num("sensitivity", 0.6)));
        let max_blobs = js_max(1.0, js_min(64.0, js_round(ctx.num("maxBlobs", 24.0))));
        let min_size = js_max(1.0, js_round(ctx.num("minSize", 2.0)));
        let show_source = ctx.bool("showSource", true);
        let o = Style {
            style: ctx.str("style", "outline"),
            links: ctx.str("links", "nearest"),
            labels: ctx.str("labels", "coords"),
            color: ctx.str("color", "#ffffff"),
            line_width: ctx.num("lineWidth", 1.0),
        };
        let node_id = ctx.node_id.to_owned();

        let mut out = Outputs::new();
        for (k, v) in [("count", 0.0), ("activity", 0.0), ("x", 0.5), ("y", 0.5), ("onset", 0.0)] {
            out.insert(k.into(), Value::Num(v));
        }
        out.insert("blobs".into(), Value::array(Vec::new()));
        let Some(g) = ctx.net().and_then(|n| n.gfx()) else {
            out.insert("texture".into(), Value::Null);
            return Ok(out);
        };
        if self.surface.is_none() {
            self.next_id = 1.0;
            self.small = Canvas2d::new(g, &node_id);
            self.surface = Surface::new(g, &node_id);
        }
        let (Some(surface), Some(small)) = (self.surface.as_mut(), self.small.as_mut()) else {
            out.insert("texture".into(), Value::Null);
            return Ok(out);
        };
        let Some((src, sw, sh)) = drawable(g, &source) else {
            out.insert("texture".into(), self.texture.clone().unwrap_or(Value::Null));
            return Ok(out);
        };
        let gw = GRID_W;
        let gh = js_max(8.0, js_round((GRID_W * sh) / js_max(1.0, sw)));
        if self.grid != (gw as u32, gh as u32) {
            small.set_width(gw);
            small.set_height(gh);
            self.grid = (gw as u32, gh as u32);
            self.prev = None;
        }
        small.op(Op::DrawImage(src.clone(), 0.0, 0.0, gw, gh));
        let px = small.get_image_data(g, 0.0, 0.0, gw, gh).map_err(NodeError::new)?.rgba;
        let (gw, gh) = (gw as usize, gh as usize);
        // A `Float32Array`: each luma rounded to single precision as it's stored.
        let luma: Vec<f32> = (0..gw * gh)
            .map(|i| {
                let (r, g, b) = (f64::from(px[i * 4]), f64::from(px[i * 4 + 1]), f64::from(px[i * 4 + 2]));
                (0.299 * r + 0.587 * g + 0.114 * b) as f32
            })
            .collect();

        let mut active = vec![0u8; gw * gh];
        let mut on = 0usize;
        if mode == "motion" {
            // Against a running-average background, not just the last frame.
            let thr = 60.0 - sens * 52.0;
            let bg = self.prev.get_or_insert_with(|| luma.clone());
            for i in 0..luma.len() {
                let (l, b) = (f64::from(luma[i]), f64::from(bg[i]));
                if (l - b).abs() > thr {
                    active[i] = 1;
                    on += 1;
                }
                bg[i] = (b + (l - b) * 0.15) as f32;
            }
        } else {
            let bright = mode == "bright";
            let thr = if bright { 250.0 - sens * 120.0 } else { 5.0 + sens * 120.0 };
            for i in 0..luma.len() {
                let l = f64::from(luma[i]);
                if if bright { l > thr } else { l < thr } {
                    active[i] = 1;
                    on += 1;
                }
            }
            self.prev = None;
        }

        let mut found = find_blobs(&active, gw, gh, min_size);
        found.sort_by(|a, b| (b.size - a.size).total_cmp(&0.0));
        found.truncate(max_blobs as usize);
        // `assignIds`: each takes the id of the nearest previous blob within reach.
        let mut free = self.tracked.clone();
        let blobs: Vec<Blob> = found
            .into_iter()
            .map(|b| {
                let (mut best, mut best_d) = (None, 0.08);
                for (i, f) in free.iter().enumerate() {
                    let d = dist(f, &b);
                    if d < best_d {
                        best_d = d;
                        best = Some(i);
                    }
                }
                let id = match best {
                    Some(i) => free.remove(i).id,
                    None => {
                        let id = self.next_id % 1000.0;
                        self.next_id += 1.0;
                        id
                    }
                };
                Blob { id, ..b }
            })
            .collect();
        let new_blob = blobs.iter().any(|b| !self.tracked.iter().any(|t| t.id == b.id));
        self.tracked = blobs.clone();

        surface.fit(sw, sh);
        let (w, h) = surface.size();
        let c = &mut surface.canvas;
        if show_source {
            c.op(Op::DrawImage(src, 0.0, 0.0, w, h));
        } else {
            c.set(Prop::FillStyle, "#000");
            c.op(Op::FillRect(0.0, 0.0, w, h));
        }
        draw_blobs(c, g, w, h, &blobs, &o);

        let is_active = !blobs.is_empty();
        self.texture = surface.publish(g);
        out.insert("texture".into(), self.texture.clone().unwrap_or(Value::Null));
        let list = blobs
            .iter()
            .map(|b| {
                Value::object(Map::from_iter(
                    [("x", b.x), ("y", b.y), ("w", b.w), ("h", b.h), ("size", b.size), ("id", b.id)]
                        .map(|(k, v)| (k.to_owned(), Value::Num(v))),
                ))
            })
            .collect();
        out.insert("blobs".into(), Value::array(list));
        out.insert("count".into(), Value::Num(blobs.len() as f64));
        out.insert("activity".into(), Value::Num(on as f64 / (gw * gh) as f64));
        if let Some(b) = blobs.first() {
            out.insert("x".into(), Value::Num(b.x));
            out.insert("y".into(), Value::Num(b.y));
        }
        // `(newBlob && isActive) || (isActive && !wasActive)`.
        let onset = is_active && (new_blob || !self.was_active);
        out.insert("onset".into(), Value::Num(if onset { 1.0 } else { 0.0 }));
        self.was_active = is_active;
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn latch_core::net::Net) {
        if let Some(g) = net.gfx() {
            if let Some(s) = self.surface.take() {
                s.free(g);
            }
            if let Some(c) = self.small.take() {
                c.free(g);
            }
        }
    }
}
