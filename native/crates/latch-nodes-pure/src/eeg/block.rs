//! `services/eeg/eegBlock.ts`'s `isEegBlock`: a reader (Muse EEG) puts out one block a frame
//! holding every sample since the last, so a node sees the whole stream.

use latch_value::Value;

/// A block as `isEegBlock` accepts it.
pub struct Block<'a> {
    /// Samples per second, per channel (above 0).
    pub fs: f64,
    /// The channel names, as given (any values: they're only compared, as `join()` prints them).
    pub channels: &'a Value,
    /// One run of samples per channel, all the same length (which may be 0).
    pub data: Vec<&'a [f32]>,
}

impl Block<'_> {
    /// `block.data[0].length`.
    pub fn len(&self) -> usize {
        self.data[0].len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

/// `isEegBlock(v)`: `kind` `'eeg'`, a number `fs` above 0, as many `Float32Array`s of one length
/// in `data` as names in `channels`, and at least one.
pub fn eeg_block(v: &Value) -> Option<Block<'_>> {
    let Value::Object(m) = v else { return None };
    if !matches!(m.get("kind"), Some(Value::Str(k)) if k == "eeg") {
        return None;
    }
    let fs = match m.get("fs") {
        Some(Value::Num(fs)) if *fs > 0.0 => *fs,
        _ => return None,
    };
    let channels = m.get("channels")?;
    let (Value::Array(names), Some(Value::Array(data))) = (channels, m.get("data")) else { return None };
    if data.len() != names.len() || data.is_empty() {
        return None;
    }
    let Value::F32(first) = &data[0] else { return None };
    let runs = data.iter().map(|d| match d {
        Value::F32(f) if f.len() == first.len() => Some(f.as_slice()),
        _ => None,
    });
    Some(Block { fs, channels, data: runs.collect::<Option<_>>()? })
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_value::Map;

    fn block(fs: Value, names: Vec<Value>, data: Vec<Value>) -> Value {
        Value::object(Map::from_iter([
            ("kind".to_owned(), "eeg".into()),
            ("fs".to_owned(), fs),
            ("channels".to_owned(), Value::array(names)),
            ("data".to_owned(), Value::array(data)),
        ]))
    }

    #[test]
    fn a_block_is_what_is_eeg_block_accepts() {
        let run = |n: usize| Value::f32s(vec![0.5; n]);
        assert_eq!(
            eeg_block(&block(256.0.into(), vec!["a".into(), "b".into()], vec![run(3), run(3)])).map(|b| b.len()),
            Some(3)
        );
        assert!(eeg_block(&block(256.0.into(), vec!["a".into()], vec![run(0)])).is_some_and(|b| b.is_empty()));
        assert!(eeg_block(&block(f64::INFINITY.into(), vec!["a".into()], vec![run(1)])).is_some());
        assert!(eeg_block(&block(0.0.into(), vec!["a".into()], vec![run(1)])).is_none());
        assert!(eeg_block(&block("256".into(), vec!["a".into()], vec![run(1)])).is_none());
        assert!(eeg_block(&block(256.0.into(), vec![], vec![])).is_none());
        assert!(eeg_block(&block(256.0.into(), vec!["a".into(), "b".into()], vec![run(3), run(2)])).is_none());
        assert!(eeg_block(&block(256.0.into(), vec!["a".into()], vec![Value::array(vec![1.0.into()])])).is_none());
        assert!(eeg_block(&block(256.0.into(), vec!["a".into(), "b".into()], vec![run(3)])).is_none());
    }
}
