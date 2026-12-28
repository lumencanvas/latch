//! A q8 model's convolutions along a line (sound's), made fast.
//!
//! A dynamically quantised model convolves integers (`ConvInteger`). On the CPU ONNX Runtime does that
//! quickly for pictures and very slowly along a line: 80 % of Kokoro's time. Its `Conv` on floats is
//! quick there. A float holds every whole number up to 2^24, so the same convolution of the same
//! integers as floats gives the same whole numbers (past that it's out by less than one part in ten
//! million), and what follows casts them to floats anyway. So each `ConvInteger` along a line is
//! rewritten as the model loads: its two inputs less their zero points, as floats, into a `Conv` with
//! the same attributes, and back to integers. The weights stay 8 bits a value in the file.
//!
//! Pictures' are left: as floats they answer the same too, and take up to three times as long
//! (measured on an M1: ResNet-50 0.16 s and 0.55 s, Kokoro 2.5 s and 1.1 s in its convolutions).
//!
//! An ONNX file is a protobuf message (onnx.proto3); only what has to change is taken apart.

use std::borrow::Cow;

/// Larger files are language models, which have no convolutions.
pub const LARGEST: u64 = 1 << 30;

// Field numbers, from onnx.proto3.
const MODEL_GRAPH: u32 = 7;
const GRAPH_NODE: u32 = 1;
const GRAPH_INITIALIZER: u32 = 5;
const NODE_INPUT: u32 = 1;
const NODE_OUTPUT: u32 = 2;
const NODE_NAME: u32 = 3;
const NODE_OP: u32 = 4;
const NODE_ATTRIBUTE: u32 = 5;
const TENSOR_DIMS: u32 = 1;
const TENSOR_NAME: u32 = 8;
const TENSOR_LOCATION: u32 = 14;
// `TensorProto.DataType`.
const FLOAT: u64 = 1;
const INT32: u64 = 6;

/// A field: its number, its value, and all of it as it's written.
struct Field<'a> {
    number: u32,
    value: Wire<'a>,
    raw: &'a [u8],
}

enum Wire<'a> {
    Varint(u64),
    Bytes(&'a [u8]),
    Fixed,
}

fn varint(b: &[u8], at: &mut usize) -> Option<u64> {
    let mut v = 0u64;
    for shift in (0..64).step_by(7) {
        let byte = *b.get(*at)?;
        *at += 1;
        v |= u64::from(byte & 0x7f) << shift;
        if byte & 0x80 == 0 {
            return Some(v);
        }
    }
    None
}

/// A message's fields, in order. None if it isn't one.
fn fields(b: &[u8]) -> Option<Vec<Field<'_>>> {
    let (mut out, mut at) = (Vec::new(), 0);
    while at < b.len() {
        let from = at;
        let key = varint(b, &mut at)?;
        let value = match key & 7 {
            0 => Wire::Varint(varint(b, &mut at)?),
            1 => {
                at += 8;
                Wire::Fixed
            }
            2 => {
                let n = usize::try_from(varint(b, &mut at)?).ok()?;
                let start = at;
                at = at.checked_add(n)?;
                Wire::Bytes(b.get(start..at)?)
            }
            5 => {
                at += 4;
                Wire::Fixed
            }
            _ => return None,
        };
        out.push(Field { number: u32::try_from(key >> 3).ok()?, value, raw: b.get(from..at)? });
    }
    Some(out)
}

fn put_varint(out: &mut Vec<u8>, mut v: u64) {
    while v >= 0x80 {
        out.push(v as u8 | 0x80);
        v >>= 7;
    }
    out.push(v as u8);
}

fn put_bytes(out: &mut Vec<u8>, number: u32, b: &[u8]) {
    put_varint(out, u64::from(number) << 3 | 2);
    put_varint(out, b.len() as u64);
    out.extend_from_slice(b);
}

/// A `NodeProto` of `op`, written as the graph's field.
fn put_node(out: &mut Vec<u8>, op: &str, inputs: &[&str], output: &str, attributes: &[&[u8]]) {
    let mut n = Vec::new();
    for i in inputs {
        put_bytes(&mut n, NODE_INPUT, i.as_bytes());
    }
    put_bytes(&mut n, NODE_OUTPUT, output.as_bytes());
    put_bytes(&mut n, NODE_NAME, format!("{output}/latch").as_bytes());
    put_bytes(&mut n, NODE_OP, op.as_bytes());
    for a in attributes {
        n.extend_from_slice(a);
    }
    put_bytes(out, GRAPH_NODE, &n);
}

/// `Cast` to `to`: its attribute is an `AttributeProto` with a name (1), an integer (3) and a type (20).
fn put_cast(out: &mut Vec<u8>, input: &str, output: &str, to: u64) {
    let mut a = Vec::new();
    put_bytes(&mut a, 1, b"to");
    put_varint(&mut a, 3 << 3);
    put_varint(&mut a, to);
    put_varint(&mut a, 20 << 3);
    put_varint(&mut a, 2); // INT
    let mut field = Vec::new();
    put_bytes(&mut field, NODE_ATTRIBUTE, &a);
    put_node(out, "Cast", &[input], output, &[&field]);
}

/// What a tensor's initializer says that matters here.
struct Initializer<'a> {
    name: &'a [u8],
    dims: usize,
    values: u64,
    external: bool,
}

impl Initializer<'_> {
    fn dim(&mut self, d: u64) {
        self.dims += 1;
        self.values = self.values.saturating_mul(d);
    }
}

fn initializer(b: &[u8]) -> Option<Initializer<'_>> {
    let mut i = Initializer { name: b"", dims: 0, values: 1, external: false };
    for f in fields(b)? {
        match (f.number, f.value) {
            (TENSOR_DIMS, Wire::Varint(d)) => i.dim(d),
            // (`repeated int64 dims` packed, as proto3 writes it.)
            (TENSOR_DIMS, Wire::Bytes(b)) => {
                let mut at = 0;
                while at < b.len() {
                    i.dim(varint(b, &mut at)?);
                }
            }
            (TENSOR_NAME, Wire::Bytes(n)) => i.name = n,
            (TENSOR_LOCATION, Wire::Varint(l)) => i.external = l == 1,
            _ => {}
        }
    }
    Some(i)
}

/// `node` as float operations, or None to leave it as it is.
fn as_floats(node: &[u8], initializers: &[Initializer<'_>]) -> Option<Vec<u8>> {
    let known = |name: &str| initializers.iter().find(|i| i.name == name.as_bytes());
    let (mut inputs, mut output, mut attributes) = (Vec::new(), "", Vec::new());
    for f in fields(node)? {
        match (f.number, f.value) {
            (NODE_INPUT, Wire::Bytes(b)) => inputs.push(std::str::from_utf8(b).ok()?),
            (NODE_OUTPUT, Wire::Bytes(b)) => output = std::str::from_utf8(b).ok()?,
            (NODE_ATTRIBUTE, _) => attributes.push(f.raw),
            _ => {}
        }
    }
    let ([x, w], zeros) = inputs.split_first_chunk::<2>()?;
    // Along a line: channels out, channels in, and the kernel's one length.
    if known(w)?.dims != 3 {
        return None;
    }
    let mut out = Vec::new();
    let mut floats = Vec::new();
    for (i, tensor) in [x, w].into_iter().enumerate() {
        let mut now = format!("{output}/latch/{i}");
        put_cast(&mut out, tensor, &now, FLOAT);
        if let Some(zero) = zeros.get(i).filter(|z| !z.is_empty()) {
            // The input's is always one value. The weights' can be one a channel, which would need
            // reshaping to be taken from them.
            if i == 1 && known(zero)?.values != 1 {
                return None;
            }
            let (z, less) = (format!("{now}/zero"), format!("{now}/less"));
            put_cast(&mut out, zero, &z, FLOAT);
            put_node(&mut out, "Sub", &[&now, &z], &less, &[]);
            now = less;
        }
        floats.push(now);
    }
    let whole = format!("{output}/latch/whole");
    put_node(&mut out, "Conv", &[&floats[0], &floats[1]], &whole, &attributes);
    put_cast(&mut out, &whole, output, INT32);
    Some(out)
}

/// `model` with its integer convolutions along a line done in floats. None when it has none, or isn't all in
/// one file.
pub fn fast(model: &[u8]) -> Option<Vec<u8>> {
    let is = |node: &[u8]| {
        fields(node)
            .is_some_and(|fs| fs.iter().any(|f| f.number == NODE_OP && matches!(f.value, Wire::Bytes(b"ConvInteger"))))
    };
    let top = fields(model)?;
    let graph = top.iter().find_map(|f| match f.value {
        Wire::Bytes(b) if f.number == MODEL_GRAPH => Some(b),
        _ => None,
    })?;
    let graph = fields(graph)?;
    let mut initializers = Vec::new();
    let mut any = false;
    for f in &graph {
        match f.value {
            Wire::Bytes(b) if f.number == GRAPH_NODE => any |= is(b),
            Wire::Bytes(b) if f.number == GRAPH_INITIALIZER => initializers.push(initializer(b)?),
            _ => {}
        }
    }
    if !any || initializers.iter().any(|i| i.external) {
        return None;
    }
    let mut rewritten = false;
    let mut out = Vec::new();
    for f in &graph {
        let now = match f.value {
            Wire::Bytes(b) if f.number == GRAPH_NODE && is(b) => as_floats(b, &initializers),
            _ => None,
        };
        rewritten |= now.is_some();
        out.extend_from_slice(&now.map_or(Cow::Borrowed(f.raw), Cow::Owned));
    }
    if !rewritten {
        return None;
    }
    let mut whole = Vec::with_capacity(out.len() + 1024);
    for f in &top {
        if f.number == MODEL_GRAPH {
            put_bytes(&mut whole, MODEL_GRAPH, &out);
        } else {
            whole.extend_from_slice(f.raw);
        }
    }
    Some(whole)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::onnx::{Graph, Tensorish};

    fn int(out: &mut Vec<u8>, number: u32, v: u64) {
        put_varint(out, u64::from(number) << 3);
        put_varint(out, v);
    }

    /// A `ValueInfoProto` of a tensor of floats, with as many dimensions as said.
    fn floats(name: &str, dims: usize) -> Vec<u8> {
        let (mut shape, mut tensor, mut ty, mut out) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
        for d in 0..dims {
            let mut dim = Vec::new();
            put_bytes(&mut dim, 2, format!("{name}{d}").as_bytes());
            put_bytes(&mut shape, 1, &dim);
        }
        int(&mut tensor, 1, FLOAT);
        put_bytes(&mut tensor, 2, &shape);
        put_bytes(&mut ty, 1, &tensor);
        put_bytes(&mut out, 1, name.as_bytes());
        put_bytes(&mut out, 2, &ty);
        out
    }

    /// A `TensorProto` of `values` (`INT8`, 3).
    fn weights(name: &str, dims: &[u64], values: &[i8]) -> Vec<u8> {
        let mut t = Vec::new();
        for &d in dims {
            int(&mut t, TENSOR_DIMS, d);
        }
        int(&mut t, 2, 3);
        put_bytes(&mut t, TENSOR_NAME, name.as_bytes());
        put_bytes(&mut t, 9, &values.iter().map(|&v| v as u8).collect::<Vec<u8>>());
        t
    }

    /// x → DynamicQuantizeLinear → ConvInteger (3 wide, padded, 2 channels to 2) → Cast → y, as
    /// `quantize_dynamic` writes one (its scale left out). `kernel`: along a line, or over a picture.
    /// `zeros`: the weights' zero points.
    fn model(kernel: &[u64], zeros: &[i8]) -> Vec<u8> {
        let mut g = Vec::new();
        let quantize = {
            let mut n = Vec::new();
            put_bytes(&mut n, NODE_INPUT, b"x");
            for o in ["q", "scale", "zero"] {
                put_bytes(&mut n, NODE_OUTPUT, o.as_bytes());
            }
            put_bytes(&mut n, NODE_OP, b"DynamicQuantizeLinear");
            n
        };
        put_bytes(&mut g, GRAPH_NODE, &quantize);
        let pads = {
            let (mut a, mut field) = (Vec::new(), Vec::new());
            put_bytes(&mut a, 1, b"pads");
            for _ in 0..kernel.len() * 2 {
                int(&mut a, 8, 1);
            }
            int(&mut a, 20, 7); // INTS
            put_bytes(&mut field, NODE_ATTRIBUTE, &a);
            field
        };
        put_node(&mut g, "ConvInteger", &["q", "w", "zero", "wz"], "whole", &[&pads]);
        put_cast(&mut g, "whole", "y", FLOAT);
        put_bytes(&mut g, 2, b"g");
        let w: Vec<i8> = (0..4 * kernel.iter().product::<u64>()).map(|i| (i as i64 * 37 % 255 - 127) as i8).collect();
        put_bytes(&mut g, GRAPH_INITIALIZER, &weights("w", &[&[2, 2], kernel].concat(), &w));
        let dims: &[u64] = if zeros.len() == 1 { &[] } else { &[2] };
        put_bytes(&mut g, GRAPH_INITIALIZER, &weights("wz", dims, zeros));
        put_bytes(&mut g, 11, &floats("x", 2 + kernel.len()));
        put_bytes(&mut g, 12, &floats("y", 2 + kernel.len()));
        let (mut m, mut opset) = (Vec::new(), Vec::new());
        int(&mut m, 1, 8);
        put_bytes(&mut m, MODEL_GRAPH, &g);
        int(&mut opset, 2, 17);
        put_bytes(&mut m, 8, &opset);
        m
    }

    fn ops(model: &[u8]) -> Vec<String> {
        let bytes = |f: Field<'_>| match f.value {
            Wire::Bytes(b) => b.to_vec(),
            _ => Vec::new(),
        };
        let all = |b: &[u8], n: u32| -> Vec<Vec<u8>> {
            fields(b).unwrap().into_iter().filter(|f| f.number == n).map(bytes).collect()
        };
        let graph = &all(model, MODEL_GRAPH)[0];
        all(graph, GRAPH_NODE).iter().map(|n| String::from_utf8(all(n, NODE_OP)[0].clone()).unwrap()).collect()
    }

    #[test]
    fn an_integer_convolution_becomes_a_float_one_in_its_place() {
        let fast = fast(&model(&[3], &[3])).unwrap();
        let want = ["DynamicQuantizeLinear", "Cast", "Cast", "Sub", "Cast", "Cast", "Sub", "Conv", "Cast", "Cast"];
        assert_eq!(ops(&fast), want);
        // Nothing left to do.
        assert!(super::fast(&fast).is_none());
    }

    #[test]
    fn a_picture_s_convolution_and_what_it_cannot_do_exactly_are_left() {
        assert!(fast(&model(&[3, 3], &[3])).is_none());
        // A zero point a channel; and what isn't a model.
        assert!(fast(&model(&[3], &[3, 4])).is_none());
        assert!(fast(b"not a model").is_none());
        assert!(fast(&[]).is_none());
    }

    #[test]
    #[ignore = "it needs ONNX Runtime"]
    fn the_float_convolution_answers_exactly_as_the_integer_one() {
        let x: Vec<f32> = (0..200).map(|i| ((i * 7919 % 1000) as f32 - 400.0) / 97.0).collect();
        let x = Tensorish::f32(&[1, 2, 100], x);
        let said = |m: &[u8]| Graph::output(Graph::bytes(m).unwrap().run(&[("x", &x)]).unwrap(), "y").unwrap();
        let whole = model(&[3], &[3]);
        assert_eq!(said(&whole), said(&fast(&whole).unwrap()));
    }
}
