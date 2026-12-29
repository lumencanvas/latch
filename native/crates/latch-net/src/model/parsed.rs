//! A model three.js's own loader read ([`latch_core::model_file`]: an OBJ, an FBX, a USD): its
//! pictures asked for as the loader asks for them, and its scene put in the 3D store.
//!
//! TextureLoader hands a texture over at once and fills it in when its `<img>` loads, so an FBX is
//! there first and its pictures come later ([`Late`]); USDLoader holds the model back until each
//! has loaded or failed. A picture that fails leaves its texture blank.

use latch_core::model_file::{ModelFile, PictureFrom};
use latch_core::net::{Net, PictureLoad, Ticket};
use latch_core::three::describe::Ids;
use latch_core::three::{AIM, Three, handle};
use latch_value::Value;

/// A picture asked for.
struct Asked {
    ticket: Ticket,
    /// Its `blob:` URL, let go of once it ends.
    blob: Option<String>,
    textures: Vec<(u32, Value)>,
    end: Option<PictureLoad>,
}

/// A model read, its pictures on their way.
pub(crate) struct Parsed {
    scene: Value,
    aims: Vec<(u32, u32)>,
    waits: bool,
    pictures: Vec<Asked>,
}

/// A model in the store whose pictures are still loading.
pub(crate) struct Late {
    ids: Ids,
    pictures: Vec<Asked>,
}

/// Each picture that has ended since the last look, noted (its URL let go of).
fn look(pictures: &mut [Asked], net: &mut dyn Net) {
    for p in pictures.iter_mut().filter(|p| p.end.is_none()) {
        p.end = net.image_loaded(p.ticket);
        if p.end.is_some()
            && let Some(url) = p.blob.take()
        {
            net.object_url_revoke(&url);
        }
    }
}

/// Pictures nobody wants any more, let go of with the URLs made for them.
fn cancel(pictures: Vec<Asked>, net: &mut dyn Net) {
    for p in pictures.into_iter().filter(|p| p.end.is_none()) {
        net.image_cancel(p.ticket);
        if let Some(url) = p.blob {
            net.object_url_revoke(&url);
        }
    }
}

/// The textures of the pictures that have loaded, filled in: three's `texture.image = image`, with
/// what else its loader sets then. Those still loading are left.
fn fill(three: &mut Three, ids: &mut Ids, pictures: &mut Vec<Asked>, net: &mut dyn Net) -> Result<(), String> {
    for p in pictures.extract_if(.., |p| p.end.is_some()) {
        let Some(PictureLoad::Loaded(picture)) = p.end else { continue };
        for (id, texture) in &p.textures {
            // (one the model no longer holds, freed with it, is left gone)
            if ids.item(*id).is_none_or(|t| three.get(t).is_none()) {
                continue;
            }
            let item = three.load(texture, ids)?;
            if let Some(t) = three.get_mut(item) {
                t.set("image", Value::Opaque(format!("handle:image#{}", picture.n)));
            }
        }
        if let Some(g) = net.gfx() {
            g.picture_shown(&picture);
        }
    }
    Ok(())
}

impl Parsed {
    /// The file's pictures asked for: a URL made of each it holds, then each loaded.
    pub(super) fn ask(file: ModelFile, net: &mut dyn Net) -> Parsed {
        let urls: Vec<String> = file.blobs.iter().map(|b| net.object_url(b)).collect();
        let pictures = file
            .pictures
            .into_iter()
            .map(|p| {
                let blob = match &p.from {
                    PictureFrom::Blob(i) => Some(urls.get(*i).cloned().unwrap_or_default()),
                    PictureFrom::Url(_) => None,
                };
                let url = match (&blob, &p.from) {
                    (Some(url), _) | (None, PictureFrom::Url(url)) => url,
                    (None, PictureFrom::Blob(_)) => unreachable!("a blob has a URL"),
                };
                let ticket = net.image_load(url, p.cross_origin.as_deref());
                Asked { ticket, blob, textures: p.textures, end: None }
            })
            .collect();
        Parsed { scene: file.scene, aims: file.aims, waits: file.waits, pictures }
    }

    /// The pictures looked at: whether the loader would hand the model over now.
    pub(super) fn ready(&mut self, net: &mut dyn Net) -> bool {
        !self.waits || {
            look(&mut self.pictures, net);
            self.pictures.iter().all(|p| p.end.is_some())
        }
    }

    /// The model in the store: its root, and what fills in its textures later.
    pub(crate) fn build(mut self, three: &mut Three, net: &mut dyn Net) -> Result<(u32, Option<Late>), String> {
        let (root, mut ids) = self.place(three)?;
        fill(three, &mut ids, &mut self.pictures, net)?;
        let late = (!self.pictures.is_empty()).then_some(Late { ids, pictures: self.pictures });
        Ok((root, late))
    }

    /// The scene in the store, its lights aimed.
    fn place(&self, three: &mut Three) -> Result<(u32, Ids), String> {
        let mut ids = Ids::default();
        let root = three.load(&self.scene, &mut ids)?;
        for &(light, target) in &self.aims {
            if let (Some(light), Some(target)) = (ids.item(light), ids.item(target))
                && let Some(light) = three.get_mut(light)
            {
                light.set(AIM, handle(target));
            }
        }
        Ok((root, ids))
    }

    /// Its pictures not wanted: they're let go of.
    pub(crate) fn without_pictures(mut self, net: &mut dyn Net) -> Parsed {
        cancel(std::mem::take(&mut self.pictures), net);
        self
    }

    /// The model in a store nobody sees, without its pictures (Motion wants only its clips).
    pub(crate) fn build_bare(self, three: &mut Three) -> Result<u32, String> {
        self.place(three).map(|(root, _)| root)
    }

    /// The model no longer wanted: its pictures with it.
    pub(super) fn drop_pictures(self, net: &mut dyn Net) {
        cancel(self.pictures, net);
    }
}

impl Late {
    /// The pictures that have loaded since the last look, in their textures. Whether any are left.
    pub(super) fn pump(&mut self, three: &mut Three, net: &mut dyn Net) -> bool {
        look(&mut self.pictures, net);
        // (`load` refuses only a malformed description, and these came with the scene's.)
        let _ = fill(three, &mut self.ids, &mut self.pictures, net);
        !self.pictures.is_empty()
    }
}
