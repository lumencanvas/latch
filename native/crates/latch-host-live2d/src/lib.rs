//! Live2D for a native host: the Live2D node's renderer (`registry/characters/live2d/runtime.ts`)
//! without a browser.
//!
//! The browser draws with Live2D's Cubism Core and Web Framework, which aren't open source and
//! can't be ported (their licence forbids it). This runs the same models on Mocari, an open
//! Cubism-compatible runtime and renderer (`third_party/mocari`), and does what the browser's
//! runtime does around them itself:
//!
//! - [`settings`]: a `.model3.json` read as the browser reads it.
//! - [`files`]: the files it names, from the web or a zip, with the browser's messages.
//! - [`model`]: a model loaded in the browser's order and moved in its order each frame.
//! - `render` and the service (the `gpu` feature): drawn on wgpu into the node's canvas.

pub mod files;
pub mod model;
#[cfg(feature = "gpu")]
pub mod render;
pub mod settings;

#[cfg(feature = "gpu")]
pub use service::Live2dService;

#[cfg(feature = "gpu")]
mod service {
    use crate::model::{self, Loaded, Model};
    use crate::render::{Drawing, Gpu};
    use latch_core::canvas::CanvasId;
    use latch_core::host::{Frame, Live2dHost};
    use latch_core::net::{Live2DDrive, Live2DInfo, ModelFiles, Ticket};
    use mocari::MotionPriority;
    use std::collections::HashMap;
    use std::sync::mpsc::{Receiver, Sender, channel};

    /// The browser's message where a canvas gets no WebGL.
    const NO_GPU: &str = "WebGL isn't available here";

    struct View {
        canvas: Option<CanvasId>,
        width: u32,
        height: u32,
        model: Option<(Model, Drawing)>,
    }

    /// The renderer behind `Net`'s `live2d_*` calls: views, the loads they ask for (each read and
    /// set up on its own thread, landing as a frame starts), and the GPU they draw on (opened
    /// with the first view).
    pub struct Live2dService {
        gpu: Option<Option<Gpu>>,
        views: HashMap<u32, View>,
        next_view: u32,
        next_ticket: Ticket,
        done_out: Sender<(Ticket, Result<Loaded, String>)>,
        done: Receiver<(Ticket, Result<Loaded, String>)>,
        /// Loads under way, by ticket: their view.
        pending: HashMap<Ticket, u32>,
        /// Answers not yet told.
        landed: HashMap<Ticket, Result<Live2DInfo, String>>,
        /// Models set up, waiting for their view to take them.
        ready: HashMap<Ticket, (u32, Model, Drawing)>,
    }

    impl Default for Live2dService {
        fn default() -> Self {
            Self::new()
        }
    }

    impl Live2dService {
        pub fn new() -> Live2dService {
            let (done_out, done) = channel();
            Live2dService {
                gpu: None,
                views: HashMap::new(),
                next_view: 1,
                next_ticket: 1,
                done_out,
                done,
                pending: HashMap::new(),
                landed: HashMap::new(),
                ready: HashMap::new(),
            }
        }

        fn gpu(&mut self) -> Option<&Gpu> {
            self.gpu.get_or_insert_with(Gpu::open).as_ref()
        }
    }

    impl Live2dHost for Live2dService {
        fn view(&mut self, canvas: Option<CanvasId>, width: u32, height: u32) -> Result<u32, String> {
            if self.gpu().is_none() {
                return Err(NO_GPU.into());
            }
            let id = self.next_view;
            self.next_view += 1;
            self.views.insert(id, View { canvas, width: width.max(1), height: height.max(1), model: None });
            Ok(id)
        }

        fn load(&mut self, view: u32, files: ModelFiles) -> Ticket {
            let ticket = self.next_ticket;
            self.next_ticket += 1;
            self.pending.insert(ticket, view);
            let out = self.done_out.clone();
            std::thread::spawn(move || {
                let _ = out.send((ticket, model::load(&files)));
            });
            ticket
        }

        fn loaded(&mut self, ticket: Ticket) -> Option<Result<Live2DInfo, String>> {
            self.landed.remove(&ticket)
        }

        fn use_load(&mut self, view: u32, ticket: Ticket) {
            let Some((for_view, model, drawing)) = self.ready.remove(&ticket) else { return };
            if let (true, Some(v)) = (for_view == view, self.views.get_mut(&view)) {
                v.model = Some((model, drawing));
            }
            // Loads of this view it has moved past aren't wanted.
            self.ready.retain(|t, (v, _, _)| *v != view || *t > ticket);
        }

        fn play(&mut self, view: u32, group: &str, index: Option<u32>) -> bool {
            let Some((m, _)) = self.views.get_mut(&view).and_then(|v| v.model.as_mut()) else { return false };
            m.play(group, index, MotionPriority::Force)
        }

        fn expression(&mut self, view: u32, name: Option<&str>) {
            if let Some((m, _)) = self.views.get_mut(&view).and_then(|v| v.model.as_mut()) {
                m.set_expression(name);
            }
        }

        fn frame(&mut self, view: u32, dt: f64, d: &Live2DDrive<'_>) -> Option<(CanvasId, Frame)> {
            let gpu = self.gpu.as_ref()?.as_ref()?;
            let v = self.views.get_mut(&view)?;
            let canvas = v.canvas?;
            let (w, h) = (v.width, v.height);
            let rgba = match &mut v.model {
                Some((m, drawing)) => {
                    m.step(dt, d);
                    let t = m.transform(w, h, d.zoom, d.x, d.y);
                    drawing.draw(gpu, m, t)?
                }
                None => vec![0; w as usize * h as usize * 4],
            };
            Some((canvas, Frame::new(w, h, rgba)?))
        }

        fn unload(&mut self, view: u32) {
            if let Some(v) = self.views.get_mut(&view) {
                v.model = None;
            }
        }

        fn dispose(&mut self, view: u32) {
            self.views.remove(&view);
            self.ready.retain(|_, (v, _, _)| *v != view);
        }

        fn frame_start(&mut self) {
            while let Ok((ticket, result)) = self.done.try_recv() {
                let Some(view) = self.pending.remove(&ticket) else { continue };
                let size = self.views.get(&view).map(|v| (v.width, v.height));
                let answer = match (result, size, self.gpu.as_ref().and_then(Option::as_ref)) {
                    (Ok(l), Some((w, h)), Some(gpu)) => match Drawing::new(gpu, &l.model, &l.textures, w, h) {
                        Ok(drawing) => {
                            self.ready.insert(ticket, (view, l.model, drawing));
                            Ok(l.info)
                        }
                        Err(e) => Err(e),
                    },
                    // Its view is gone: nothing wants it.
                    (Ok(_), None, _) => continue,
                    (Ok(_), _, None) => Err(NO_GPU.into()),
                    (Err(e), _, _) => Err(e),
                };
                self.landed.insert(ticket, answer);
            }
        }
    }
}
