//! A graph on ONNX Runtime, with the tensors the tasks feed it.

use ort::session::Session;
use ort::value::{DynValue, Tensor};
use std::path::Path;

/// A tensor handed in or read out: its shape and its values.
#[derive(Debug, Clone, PartialEq)]
pub enum Data {
    F32(Vec<f32>),
    I64(Vec<i64>),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Tensorish {
    pub shape: Vec<i64>,
    pub data: Data,
}

impl Tensorish {
    pub fn f32(shape: &[usize], data: Vec<f32>) -> Tensorish {
        Tensorish { shape: shape.iter().map(|&d| d as i64).collect(), data: Data::F32(data) }
    }
    pub fn i64(shape: &[usize], data: Vec<i64>) -> Tensorish {
        Tensorish { shape: shape.iter().map(|&d| d as i64).collect(), data: Data::I64(data) }
    }
    /// The values as floats, or an error naming the tensor that isn't.
    pub fn floats(self, name: &str) -> Result<(Vec<i64>, Vec<f32>), String> {
        match self.data {
            Data::F32(v) => Ok((self.shape, v)),
            Data::I64(_) => Err(format!("The model's {name} isn't float32")),
        }
    }

    fn value(&self) -> Result<DynValue, String> {
        let shape: Vec<usize> = self.shape.iter().map(|&d| d as usize).collect();
        let v = match &self.data {
            Data::F32(v) => Tensor::from_array((shape, v.clone())).map(Tensor::into_dyn),
            Data::I64(v) => Tensor::from_array((shape, v.clone())).map(Tensor::into_dyn),
        };
        v.map_err(|e| format!("Couldn't make a tensor: {e}"))
    }
}

/// A loaded graph.
pub struct Graph {
    session: Session,
}

impl Graph {
    /// The graph in `path` (its external data beside it).
    pub fn file(path: &Path) -> Result<Graph, String> {
        let env = crate::runtime::environment()?;
        let session = Session::builder(env)
            .and_then(|mut b| b.commit_from_file(path))
            .map_err(|e| format!("Couldn't load {}: {e}", path.display()))?;
        Ok(Graph { session })
    }

    /// A graph from its bytes (transformers.js's tensor ops).
    pub fn bytes(bytes: &[u8]) -> Result<Graph, String> {
        let env = crate::runtime::environment()?;
        let session = Session::builder(env)
            .and_then(|mut b| b.commit_from_memory(bytes))
            .map_err(|e| format!("Couldn't load an op graph: {e}"))?;
        Ok(Graph { session })
    }

    /// The graph run on `inputs` (by name): every output, by name, in the graph's order.
    pub fn run(&mut self, inputs: &[(&str, &Tensorish)]) -> Result<Vec<(String, Tensorish)>, String> {
        let feed: Vec<(String, DynValue)> =
            inputs.iter().map(|(n, t)| Ok(((*n).to_owned(), t.value()?))).collect::<Result<_, String>>()?;
        let outputs = self.session.run(feed).map_err(|e| format!("The model failed: {e}"))?;
        let mut out = Vec::new();
        for (name, value) in outputs.iter() {
            let t = if let Ok((shape, data)) = value.try_extract_tensor::<f32>() {
                Tensorish { shape: shape.to_vec(), data: Data::F32(data.to_vec()) }
            } else if let Ok((shape, data)) = value.try_extract_tensor::<i64>() {
                Tensorish { shape: shape.to_vec(), data: Data::I64(data.to_vec()) }
            } else {
                return Err(format!("The model's {name} is a type the native host doesn't read yet"));
            };
            out.push((name.to_owned(), t));
        }
        Ok(out)
    }

    /// The output named `name` of a run.
    pub fn output(outputs: Vec<(String, Tensorish)>, name: &str) -> Result<Tensorish, String> {
        outputs.into_iter().find(|(n, _)| n == name).map(|(_, t)| t).ok_or_else(|| format!("The model has no {name}"))
    }
}
