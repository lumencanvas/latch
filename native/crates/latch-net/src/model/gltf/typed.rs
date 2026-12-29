//! JavaScript's typed arrays, and three's attributes over them.

use super::text;
use latch_core::three::f32_numbers;
use latch_value::number::{js_max, js_round, number_to_string, to_int32, to_number};
use latch_value::{Map, Value};

/// `WEBGL_COMPONENT_TYPES`: a glTF component type's typed array.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Comp {
    I8,
    U8,
    I16,
    U16,
    U32,
    F32,
}

impl Comp {
    pub(super) fn of(v: &Value) -> Option<Comp> {
        Some(match to_number(v) {
            5120.0 => Comp::I8,
            5121.0 => Comp::U8,
            5122.0 => Comp::I16,
            5123.0 => Comp::U16,
            5125.0 => Comp::U32,
            5126.0 => Comp::F32,
            _ => return None,
        })
    }

    pub(super) fn bytes(self) -> usize {
        match self {
            Comp::I8 | Comp::U8 => 1,
            Comp::I16 | Comp::U16 => 2,
            Comp::U32 | Comp::F32 => 4,
        }
    }

    pub(super) fn name(self) -> &'static str {
        match self {
            Comp::I8 => "Int8Array",
            Comp::U8 => "Uint8Array",
            Comp::I16 => "Int16Array",
            Comp::U16 => "Uint16Array",
            Comp::U32 => "Uint32Array",
            Comp::F32 => "Float32Array",
        }
    }

    /// A number as storing it in this array converts it.
    pub(super) fn store(self, v: f64) -> f64 {
        match self {
            Comp::I8 => f64::from(to_int32(v) as i8),
            Comp::U8 => f64::from(to_int32(v) as u8),
            Comp::I16 => f64::from(to_int32(v) as i16),
            Comp::U16 => f64::from(to_int32(v) as u16),
            Comp::U32 => f64::from(to_int32(v) as u32),
            Comp::F32 => f64::from(v as f32),
        }
    }

    pub(super) fn decode(self, b: &[u8]) -> f64 {
        match self {
            Comp::I8 => f64::from(b[0] as i8),
            Comp::U8 => f64::from(b[0]),
            Comp::I16 => f64::from(i16::from_le_bytes([b[0], b[1]])),
            Comp::U16 => f64::from(u16::from_le_bytes([b[0], b[1]])),
            Comp::U32 => f64::from(u32::from_le_bytes([b[0], b[1], b[2], b[3]])),
            Comp::F32 => f64::from(f32::from_le_bytes([b[0], b[1], b[2], b[3]])),
        }
    }

    /// A stored value's bytes (it holds what the array can).
    pub(super) fn encode(self, v: f64, out: &mut Vec<u8>) {
        match self {
            Comp::I8 => out.push(v as i8 as u8),
            Comp::U8 => out.push(v as u8),
            Comp::I16 => out.extend((v as i16).to_le_bytes()),
            Comp::U16 => out.extend((v as u16).to_le_bytes()),
            Comp::U32 => out.extend((v as u32).to_le_bytes()),
            Comp::F32 => out.extend((v as f32).to_le_bytes()),
        }
    }

    /// `getNormalizedComponentScale(constructor)`.
    pub(super) fn normalized_scale(self) -> Result<f64, String> {
        Ok(match self {
            Comp::I8 => 1.0 / 127.0,
            Comp::U8 => 1.0 / 255.0,
            Comp::I16 => 1.0 / 32767.0,
            Comp::U16 => 1.0 / 65535.0,
            _ => return Err("THREE.GLTFLoader: Unsupported normalized accessor component type.".into()),
        })
    }

    /// `MathUtils.denormalize(value, array)`.
    pub(super) fn denormalize(self, v: f64) -> f64 {
        match self {
            Comp::F32 => v,
            Comp::U32 => v / 4_294_967_295.0,
            Comp::U16 => v / 65535.0,
            Comp::U8 => v / 255.0,
            Comp::I16 => js_max(v / 32767.0, -1.0),
            Comp::I8 => js_max(v / 127.0, -1.0),
        }
    }

    /// `MathUtils.normalize(value, array)`.
    pub(super) fn normalize(self, v: f64) -> f64 {
        match self {
            Comp::F32 => v,
            Comp::U32 => js_round(v * 4_294_967_295.0),
            Comp::U16 => js_round(v * 65535.0),
            Comp::U8 => js_round(v * 255.0),
            Comp::I16 => js_round(v * 32767.0),
            Comp::I8 => js_round(v * 127.0),
        }
    }
}

/// A typed array: its kind and the values JavaScript reads from it.
#[derive(Debug, Clone)]
pub(super) struct Typed {
    pub(super) comp: Comp,
    pub(super) values: Vec<f64>,
}

impl Typed {
    /// `new TypedArray(length)`.
    pub(super) fn zeros(comp: Comp, len: f64) -> Result<Typed, String> {
        if len < 0.0 {
            return Err(format!("Invalid typed array length: {}", number_to_string(len)));
        }
        let n = if len.is_finite() { len as usize } else { 0 };
        Ok(Typed { comp, values: vec![0.0; n] })
    }

    /// `new TypedArray(buffer, byteOffset, length)`, refused as V8 refuses a bad one.
    pub(super) fn view(comp: Comp, buffer: &[u8], byte_offset: f64, length: f64) -> Result<Typed, String> {
        let size = comp.bytes();
        let offset = if byte_offset.is_finite() { byte_offset.trunc().max(0.0) as usize } else { 0 };
        if offset % size != 0 {
            return Err(format!("start offset of {} should be a multiple of {size}", comp.name()));
        }
        if length < 0.0 {
            return Err(format!("Invalid typed array length: {}", number_to_string(length)));
        }
        let n = if length.is_nan() { 0 } else { length.trunc() as usize };
        if offset > buffer.len() {
            return Err(format!("Start offset {offset} is outside the bounds of the buffer"));
        }
        if offset + n * size > buffer.len() {
            return Err(format!("Invalid typed array length: {}", number_to_string(length)));
        }
        let values = buffer[offset..offset + n * size].chunks_exact(size).map(|b| comp.decode(b)).collect();
        Ok(Typed { comp, values })
    }

    pub(super) fn bytes(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(self.values.len() * self.comp.bytes());
        for v in &self.values {
            self.comp.encode(*v, &mut out);
        }
        out
    }

    /// `array[i] = v` (nothing past its end).
    pub(super) fn set(&mut self, i: usize, v: f64) {
        let c = self.comp;
        if let Some(slot) = self.values.get_mut(i) {
            *slot = c.store(v);
        }
    }

    /// `array[i]` (`undefined`, so NaN, past its end).
    pub(super) fn get(&self, i: usize) -> f64 {
        self.values.get(i).copied().unwrap_or(f64::NAN)
    }

    /// `numbers(array)` of threeDescribe.ts: written out up to 48; past that a float array's
    /// values hashed on a grid, an integer array's bytes.
    pub(super) fn described(&self) -> Value {
        if self.comp == Comp::F32 {
            return f32_numbers(&self.values.iter().map(|v| *v as f32).collect::<Vec<_>>());
        }
        if self.values.len() <= 48 {
            return Value::array(self.values.iter().map(|v| Value::Num(*v)).collect());
        }
        let mut h: u32 = 0x811c_9dc5;
        for b in self.bytes() {
            h ^= u32::from(b);
            h = h.wrapping_mul(0x0100_0193);
        }
        let mut m = Map::new();
        m.insert("length".into(), Value::Num(self.values.len() as f64));
        m.insert("hash".into(), Value::Str(format!("{h:08x}")));
        Value::object(m)
    }
}

/// `WEBGL_TYPE_SIZES`.
pub(super) fn type_size(v: &Value) -> Option<usize> {
    Some(match text(v)? {
        "SCALAR" => 1,
        "VEC2" => 2,
        "VEC3" => 3,
        "VEC4" | "MAT2" => 4,
        "MAT3" => 9,
        "MAT4" => 16,
        _ => return None,
    })
}

/// `setIndex(array)`: a `Uint16BufferAttribute`, or 32-bit where an index needs it.
pub(super) fn index_array(values: Vec<f64>) -> Typed {
    let comp = if values.iter().any(|v| *v >= 65535.0) { Comp::U32 } else { Comp::U16 };
    let values = values.into_iter().map(|v| comp.store(v)).collect();
    Typed { comp, values }
}

/// An `InterleavedBuffer`: its array and stride.
#[derive(Debug, Clone)]
pub(super) struct Interleaved {
    pub(super) array: Typed,
    pub(super) stride: usize,
}

/// A `BufferAttribute`, or an `InterleavedBufferAttribute` (its buffer and offset).
#[derive(Debug, Clone)]
pub(super) enum Data {
    Plain(Typed),
    Inter(usize, usize),
}

#[derive(Debug, Clone)]
pub(super) struct Attr {
    pub(super) data: Data,
    pub(super) item_size: usize,
    pub(super) normalized: bool,
}

/// The attributes made, shared as three's objects are (a skin's weights normalized once show in
/// every geometry that has them).
#[derive(Default)]
pub(super) struct Attrs {
    pub(super) attrs: Vec<Attr>,
    pub(super) interleaved: Vec<Interleaved>,
}

impl Attrs {
    pub(super) fn add(&mut self, a: Attr) -> usize {
        self.attrs.push(a);
        self.attrs.len() - 1
    }

    /// `attribute.array` (an interleaved one's buffer's).
    pub(super) fn array(&self, a: usize) -> &Typed {
        match &self.attrs[a].data {
            Data::Plain(t) => t,
            Data::Inter(ib, _) => &self.interleaved[*ib].array,
        }
    }

    /// `attribute.count`.
    pub(super) fn count(&self, a: usize) -> f64 {
        let at = &self.attrs[a];
        match &at.data {
            Data::Plain(t) => t.values.len() as f64 / at.item_size as f64,
            Data::Inter(ib, _) => {
                let ib = &self.interleaved[*ib];
                ib.array.values.len() as f64 / ib.stride as f64
            }
        }
    }

    /// Where component `c` of item `i` is in the array.
    pub(super) fn slot(&self, a: usize, i: usize, c: usize) -> usize {
        let at = &self.attrs[a];
        match &at.data {
            Data::Plain(_) => i * at.item_size + c,
            Data::Inter(ib, offset) => i * self.interleaved[*ib].stride + offset + c,
        }
    }

    /// `getX`/`getY`/…: denormalized when the attribute is normalized.
    pub(super) fn get(&self, a: usize, i: usize, c: usize) -> f64 {
        let t = self.array(a);
        let v = t.get(self.slot(a, i, c));
        if self.attrs[a].normalized { t.comp.denormalize(v) } else { v }
    }

    /// `setX`/…: normalized when the attribute is.
    pub(super) fn set(&mut self, a: usize, i: usize, c: usize, v: f64) {
        let slot = self.slot(a, i, c);
        let normalized = self.attrs[a].normalized;
        let t = match &mut self.attrs[a].data {
            Data::Plain(t) => t,
            Data::Inter(ib, _) => &mut self.interleaved[*ib].array,
        };
        let v = if normalized { t.comp.normalize(v) } else { v };
        t.set(slot, v);
    }

    /// As threeDescribe.ts writes it: `{ itemSize, count, normalized, array }`.
    pub(super) fn described(&self, a: usize) -> Value {
        let mut m = Map::new();
        m.insert("itemSize".into(), Value::Num(self.attrs[a].item_size as f64));
        m.insert("count".into(), Value::Num(self.count(a)));
        m.insert("normalized".into(), Value::Bool(self.attrs[a].normalized));
        m.insert("array".into(), self.array(a).described());
        Value::object(m)
    }

    /// Its values item by item, denormalized: what Pick reads (and a renderer would).
    pub(super) fn floats(&self, a: usize) -> Vec<f32> {
        let n = self.count(a) as usize;
        let size = self.attrs[a].item_size;
        (0..n).flat_map(|i| (0..size).map(move |c| (i, c))).map(|(i, c)| self.get(a, i, c) as f32).collect()
    }

    /// `attribute.clone()` with no buffer to clone onto: a plain attribute of the values (an
    /// interleaved one's read out of its buffer).
    pub(super) fn clone_plain(&mut self, a: usize) -> usize {
        let at = self.attrs[a].clone();
        let n = self.count(a) as usize;
        let t = self.array(a);
        let mut values = Vec::with_capacity(n * at.item_size);
        for i in 0..n {
            for c in 0..at.item_size {
                values.push(t.get(self.slot(a, i, c)));
            }
        }
        let typed = Typed { comp: t.comp, values };
        self.add(Attr { data: Data::Plain(typed), ..at })
    }

    /// `attribute.clone(data)`, as `BufferGeometry.copy` clones one: a copy, an interleaved one
    /// on a copy of its buffer.
    pub(super) fn clone_attr(&mut self, a: usize) -> usize {
        let at = self.attrs[a].clone();
        let data = match at.data {
            Data::Plain(t) => Data::Plain(t),
            Data::Inter(ib, offset) => {
                self.interleaved.push(self.interleaved[ib].clone());
                Data::Inter(self.interleaved.len() - 1, offset)
            }
        };
        self.add(Attr { data, ..at })
    }
}

/// A geometry made: its attributes in the order set, its index.
#[derive(Debug, Clone, Default)]
pub(super) struct Geometry {
    pub(super) attributes: Vec<(String, usize)>,
    pub(super) index: Option<Typed>,
    /// `morphAttributes`: each kind's targets (position, normal, color, those any target has).
    pub(super) morphs: Vec<(String, Vec<usize>)>,
    /// `groups`: which triangles each of a mesh's materials draws (start, count, material).
    pub(super) groups: Vec<[f64; 3]>,
}
