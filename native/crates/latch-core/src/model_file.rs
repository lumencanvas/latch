//! A model file read by three.js's own loader for its format (OBJ, FBX, USD), for the node to put
//! in the 3D store: what a host without a page has in place of `ThreeRenderer.loadModel`. glTF is
//! read natively (`latch_net::model::gltf`).

use latch_value::Value;

/// A format three.js's own loader reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ModelFormat {
    Obj,
    Fbx,
    /// USDZ, USDA, USDC.
    Usd,
}

impl ModelFormat {
    /// 3D Model's Format control's value for it.
    pub fn id(self) -> &'static str {
        match self {
            Self::Obj => "obj",
            Self::Fbx => "fbx",
            Self::Usd => "usd",
        }
    }
}

/// A file read: its scene, and the pictures its textures wait for.
#[derive(Debug, Clone)]
pub struct ModelFile {
    /// The loaded group as [`Three::load`](crate::three::Three::load) takes it, its arrays whole
    /// under each geometry's `buffers`.
    pub scene: Value,
    /// Each light whose target is an object of the scene: their numbers in the description.
    pub aims: Vec<(u32, u32)>,
    /// The pictures inside the file (each a `Value::Blob`), in the order the loader made URLs of
    /// them.
    pub blobs: Vec<Value>,
    /// The pictures asked for, in order.
    pub pictures: Vec<ModelPicture>,
    /// The loader holds the model back until every picture has loaded or failed.
    pub waits: bool,
}

/// A picture of a [`ModelFile`]'s, loaded as an `<img>` is.
#[derive(Debug, Clone)]
pub struct ModelPicture {
    pub from: PictureFrom,
    /// The `<img>`'s `crossOrigin`.
    pub cross_origin: Option<String>,
    /// The textures that show it: each one's number in the description, and its description once
    /// the picture has loaded (but for its `image`). One whose picture fails stays as it was.
    pub textures: Vec<(u32, Value)>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PictureFrom {
    Url(String),
    /// One of the file's own, by its place in [`ModelFile::blobs`].
    Blob(usize),
}

/// What reads a model file for a host. Slow for a big file: a live host runs it on a thread.
pub trait ModelReader: Send + Sync {
    /// `file` read; `path` is where it was (`LoaderUtils.extractUrlBase`), for the pictures beside
    /// it.
    ///
    /// # Errors
    /// The loader's message for a file it can't read.
    fn read(&self, format: ModelFormat, file: &[u8], path: &str) -> Result<ModelFile, String>;
}
