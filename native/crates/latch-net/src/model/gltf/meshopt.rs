//! `GLTFMeshoptCompression`: buffer views packed with meshopt (`EXT_meshopt_compression`, or `KHR_`),
//! unpacked as three's `MeshoptDecoder.decodeGltfBuffer` does.

use super::{field, obj, text};
use latch_value::Map;
use latch_value::number::to_number;
use meshoptimizer as meshopt;

pub(super) const NAMES: [&str; 2] = ["EXT_meshopt_compression", "KHR_meshopt_compression"];

/// How a buffer view is packed, where it is: which buffer its bytes are in, and which of them.
pub(super) fn packed(view: &Map) -> Option<&Map> {
    let extensions = obj(field(view, "extensions"))?;
    NAMES.iter().find_map(|n| obj(field(extensions, n)))
}

/// The view's own bytes, out of `buffer`.
pub(super) fn unpack(buffer: &[u8], packed: &Map) -> Result<Vec<u8>, String> {
    let whole = |k: &str| match to_number(field(packed, k)) {
        n if n > 0.0 => n as usize,
        _ => 0,
    };
    let (count, stride, start) = (whole("count"), whole("byteStride"), whole("byteOffset"));
    let source = start
        .checked_add(whole("byteLength"))
        .and_then(|end| buffer.get(start..end))
        .ok_or_else(|| format!("Invalid typed array length: {}", whole("byteLength")))?;
    // The encoding takes at least a bit a value, so a count past that is a broken file, not a reason to
    // ask for the memory.
    let size = count
        .checked_mul(stride)
        .filter(|_| count / 8 <= source.len() * 256)
        .ok_or("Array buffer allocation failed")?;
    let mut out = vec![0u8; size];
    let done = match (text(field(packed, "mode")).unwrap_or_default(), stride) {
        ("ATTRIBUTES", _) => meshopt::decode_vertex_buffer(&mut out, count, stride, source, source.len()),
        ("TRIANGLES", 2) => {
            indices(&mut out, |to: &mut [u16]| meshopt::decode_index_buffer(to, count, source, source.len()))
        }
        ("TRIANGLES", 4) => {
            indices(&mut out, |to: &mut [u32]| meshopt::decode_index_buffer(to, count, source, source.len()))
        }
        ("INDICES", 2) => {
            indices(&mut out, |to: &mut [u16]| meshopt::decode_index_sequence(to, count, source, source.len()))
        }
        ("INDICES", 4) => {
            indices(&mut out, |to: &mut [u32]| meshopt::decode_index_sequence(to, count, source, source.len()))
        }
        (mode, _) => return Err(format!("3D Model: meshopt's {mode} mode isn't one LATCH knows")),
    };
    done.map_err(malformed)?;
    match text(field(packed, "filter")).unwrap_or("NONE") {
        "OCTAHEDRAL" => meshopt::decode_filter_oct(&mut out, count, stride),
        "QUATERNION" => meshopt::decode_filter_quat(&mut out, count, stride),
        "EXPONENTIAL" => meshopt::decode_filter_exp(&mut out, count, stride),
        "COLOR" => meshopt::decode_filter_color(&mut out, count, stride),
        _ => Ok(()),
    }
    .map_err(malformed)?;
    Ok(out)
}

/// `decodeGltfBuffer`'s own error, with the decoder's code.
fn malformed(e: meshopt::Error) -> String {
    match e {
        meshopt::Error::Decode(code) => format!("Malformed buffer data: {code}"),
        e => format!("Malformed buffer data: {e}"),
    }
}

/// Indices unpacked as numbers, then written as the file would have them.
fn indices<T: Copy + Default + ToLe<N>, const N: usize>(
    out: &mut [u8],
    decode: impl FnOnce(&mut [T]) -> meshopt::Result<()>,
) -> meshopt::Result<()> {
    let mut to = vec![T::default(); out.len() / N];
    decode(&mut to)?;
    for (bytes, i) in out.chunks_exact_mut(N).zip(to) {
        bytes.copy_from_slice(&i.to_le());
    }
    Ok(())
}

trait ToLe<const N: usize> {
    fn to_le(self) -> [u8; N];
}
impl ToLe<2> for u16 {
    fn to_le(self) -> [u8; 2] {
        self.to_le_bytes()
    }
}
impl ToLe<4> for u32 {
    fn to_le(self) -> [u8; 4] {
        self.to_le_bytes()
    }
}
