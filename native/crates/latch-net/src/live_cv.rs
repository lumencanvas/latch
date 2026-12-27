//! The OpenCV nodes' service for a host: the browser's worker (services/visual/opencv.worker.ts)
//! as a thread running [`latch_cv`], and the picture each node shows, held in a canvas and its
//! texture as the page holds them (engine/hybrid/host/cv.ts). There is nothing to load: the
//! operations are part of the program.

use crate::cv::run_op;
use latch_core::canvas::{CanvasId, ImageData, Op as Draw};
use latch_core::gfx::Gfx;
use latch_core::net::{CvAnswer, Ticket, image_data_number};
use latch_cv::Mat;
use latch_cv::worker::Worker;
use latch_value::{Map, Value};
use std::collections::HashMap;
use std::sync::mpsc::{Receiver, Sender, channel};

/// What the thread is asked, in order.
enum Ask {
    Run { ticket: Ticket, node: String, session: u64, op: String, params: Value, picture: Mat },
    Dispose(String),
    DisposeAll,
}

struct Done {
    ticket: Ticket,
    node: String,
    session: u64,
    answer: Result<(Mat, Map), String>,
}

/// A node's picture, from its first op until it's disposed.
struct Held {
    session: u64,
    canvas: Option<CanvasId>,
}

#[derive(Default)]
pub(crate) struct Cv {
    /// The thread's two ends, once an op was asked. It ends when the first is dropped.
    thread: Option<(Sender<Ask>, Receiver<Done>)>,
    held: HashMap<String, Held>,
    /// Answers that landed, until the node takes them.
    landed: HashMap<Ticket, Result<CvAnswer, String>>,
    asked: u64,
}

fn start() -> (Sender<Ask>, Receiver<Done>) {
    let (asks, asked) = channel::<Ask>();
    let (done, answers) = channel();
    std::thread::spawn(move || {
        let mut worker = Worker::default();
        for ask in asked {
            match ask {
                Ask::Run { ticket, node, session, op, params, picture } => {
                    let answer = run_op(&mut worker, &node, &op, &params, &picture);
                    if done.send(Done { ticket, node, session, answer }).is_err() {
                        return;
                    }
                }
                Ask::Dispose(node) => worker.dispose(&node),
                Ask::DisposeAll => worker.dispose_all(),
            }
        }
    });
    (asks, answers)
}

/// `sourceToImageData`: a texture, a `<video>` or a canvas read, at `width` × `height`.
fn read(g: &mut dyn Gfx, source: &Value, width: u32, height: u32) -> Option<ImageData> {
    let Some(n) = image_data_number(source) else { return g.texture_pixels(source, width, height) };
    let whole = g.image_data(n)?;
    if (whole.width, whole.height) == (width, height) {
        return Some(whole);
    }
    // Over the size the ops run at: shrunk through a canvas, as the page shrinks it.
    let canvas = g.canvas_shared("cv/image-data")?;
    let (w, h) = (whole.width, whole.height);
    g.canvas_draw(
        canvas,
        &[
            Draw::Width(f64::from(w)),
            Draw::Height(f64::from(h)),
            Draw::PutImageData(std::sync::Arc::new(whole), 0.0, 0.0),
        ],
    );
    let texture = g.canvas_publish(canvas, w, h)?;
    g.texture_pixels(&texture, width, height)
}

impl Cv {
    pub fn process(
        &mut self,
        gfx: Option<&mut (dyn Gfx + 'static)>,
        node: &str,
        (op, params): (&str, &Value),
        source: &Value,
        (width, height): (u32, u32),
    ) -> Ticket {
        self.asked += 1;
        let ticket = self.asked;
        let session = self.held.entry(node.to_owned()).or_insert(Held { session: ticket, canvas: None }).session;
        let Some(picture) = gfx.and_then(|g| read(g, source, width, height)) else {
            self.landed.insert(ticket, Err("the picture has gone".into()));
            return ticket;
        };
        let picture = Mat::from(picture.width as usize, picture.height as usize, 4, picture.rgba.to_vec());
        let (asks, _) = self.thread.get_or_insert_with(start);
        let ask =
            Ask::Run { ticket, node: node.to_owned(), session, op: op.to_owned(), params: params.clone(), picture };
        if asks.send(ask).is_err() {
            self.landed.insert(ticket, Err("OpenCV stopped".into()));
        }
        ticket
    }

    /// A frame starts: what finished since the last is shown in its node's picture.
    pub fn frame_start(&mut self, mut gfx: Option<&mut (dyn Gfx + 'static)>) {
        let Some((_, answers)) = &self.thread else { return };
        for Done { ticket, node, session, answer } in answers.try_iter() {
            // Stopped or deleted while the op ran: its picture would never be freed.
            let Some(held) = self.held.get_mut(&node).filter(|h| h.session == session) else { continue };
            let shown = answer.and_then(|(frame, extra)| {
                let g = gfx.as_deref_mut().ok_or("there is no renderer")?;
                if held.canvas.is_none() {
                    held.canvas = g.canvas_new(&node);
                }
                let canvas = held.canvas.ok_or("there is no 2D canvas")?;
                let (width, height) = (frame.width as u32, frame.height as u32);
                let (w, h) = (f64::from(width), f64::from(height));
                let image = ImageData { id: 0, width, height, rgba: frame.data.into() };
                let put = Draw::PutImageData(std::sync::Arc::new(image), 0.0, 0.0);
                g.canvas_draw(canvas, &[Draw::Width(w), Draw::Height(h), put]);
                let texture = g.canvas_publish(canvas, width, height).unwrap_or(Value::Null);
                Ok(CvAnswer { texture, width: w, height: h, extra })
            });
            self.landed.insert(ticket, shown);
        }
    }

    pub fn answer(&mut self, ticket: Ticket) -> Option<Result<CvAnswer, String>> {
        self.landed.remove(&ticket)
    }

    /// The node's picture freed, and what its ops kept (optical flow's last frame, MOG2's model).
    pub fn dispose(&mut self, gfx: Option<&mut (dyn Gfx + 'static)>, node: &str) {
        if let Some(canvas) = self.held.remove(node).and_then(|h| h.canvas)
            && let Some(g) = gfx
        {
            g.canvas_free(canvas);
        }
        self.tell(Ask::Dispose(node.to_owned()));
    }

    pub fn dispose_all(&mut self, mut gfx: Option<&mut (dyn Gfx + 'static)>) {
        for canvas in self.held.drain().filter_map(|(_, h)| h.canvas) {
            if let Some(g) = gfx.as_deref_mut() {
                g.canvas_free(canvas);
            }
        }
        self.landed.clear();
        self.tell(Ask::DisposeAll);
    }

    fn tell(&self, ask: Ask) {
        if let Some((asks, _)) = &self.thread {
            let _ = asks.send(ask);
        }
    }
}
