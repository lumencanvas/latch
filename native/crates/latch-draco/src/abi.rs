//! The decoder's functions, by the names Emscripten's minifier gave them: `draco_wasm_wrapper.js`
//! beside it in three says which is which (`a._malloc = a.asm.Qb`), and
//! `tests/unit/native/draco.test.ts` holds this table against it.

/// Its memory, and its own start (constructors), which the wrapper calls first.
pub const MEMORY: &str = "e";
pub const START: &str = "f";

pub const MALLOC: &str = "Qb"; // _malloc
pub const FREE: &str = "Rb"; // _free

pub const DECODER: &str = "Ja"; // _emscripten_bind_Decoder_Decoder_0
pub const TO_CLOUD: &str = "Ka"; // _emscripten_bind_Decoder_DecodeArrayToPointCloud_3
pub const TO_MESH: &str = "La"; // _emscripten_bind_Decoder_DecodeArrayToMesh_3
pub const ATTRIBUTE: &str = "Qa"; // _emscripten_bind_Decoder_GetAttributeByUniqueId_2
pub const TRIANGLES: &str = "Wa"; // _emscripten_bind_Decoder_GetTrianglesUInt32Array_3
pub const VALUES: &str = "eb"; // _emscripten_bind_Decoder_GetAttributeDataArrayForAllPoints_5

pub const CLOUD: &str = "L"; // _emscripten_bind_PointCloud_PointCloud_0
pub const MESH: &str = "P"; // _emscripten_bind_Mesh_Mesh_0
pub const FACES: &str = "Q"; // _emscripten_bind_Mesh_num_faces_0
pub const POINTS: &str = "S"; // _emscripten_bind_Mesh_num_points_0

pub const OK: &str = "X"; // _emscripten_bind_Status_ok_0
pub const MESSAGE: &str = "Y"; // _emscripten_bind_Status_error_msg_0

pub const COMPONENTS: &str = "v"; // _emscripten_bind_PointAttribute_num_components_0

/// What it asks of its host: C++'s `throw`, `abort`, more memory, a long copy.
pub const THROW: &str = "b";
pub const ABORT: &str = "a";
pub const GROW: &str = "c";
pub const COPY: &str = "d";
