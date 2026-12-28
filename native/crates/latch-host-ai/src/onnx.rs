//! A graph on ONNX Runtime, with the tensors the tasks feed it.

use ort::session::Session;
use ort::value::{DynValue, Tensor};
use std::path::Path;

/// A tensor handed in or read out: its shape and its values.
#[derive(Debug, Clone, PartialEq)]
pub enum Data {
    F32(Vec<f32>),
    I64(Vec<i64>),
    Bool(Vec<bool>),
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
    pub fn bool(shape: &[usize], data: Vec<bool>) -> Tensorish {
        Tensorish { shape: shape.iter().map(|&d| d as i64).collect(), data: Data::Bool(data) }
    }
    /// The values as floats, or an error naming the tensor that isn't.
    pub fn floats(self, name: &str) -> Result<(Vec<i64>, Vec<f32>), String> {
        match self.data {
            Data::F32(v) => Ok((self.shape, v)),
            _ => Err(format!("The model's {name} isn't float32")),
        }
    }

    /// The values as floats, borrowed.
    pub fn floats_ref(&self, name: &str) -> Result<(&[i64], &[f32]), String> {
        match &self.data {
            Data::F32(v) => Ok((&self.shape, v)),
            _ => Err(format!("The model's {name} isn't float32")),
        }
    }

    fn value(&self) -> Result<DynValue, String> {
        let shape: Vec<usize> = self.shape.iter().map(|&d| d as usize).collect();
        let v = match &self.data {
            Data::F32(v) => Tensor::from_array((shape, v.clone())).map(Tensor::into_dyn),
            Data::I64(v) => Tensor::from_array((shape, v.clone())).map(Tensor::into_dyn),
            Data::Bool(v) => Tensor::from_array((shape, v.clone())).map(Tensor::into_dyn),
        };
        v.map_err(|e| format!("Couldn't make a tensor: {e}"))
    }
}

/// An input as the graph declares it: its name, element type and shape (a symbolic dimension
/// −1, with its symbol).
#[derive(Debug, Clone)]
pub struct InputSpec {
    pub name: String,
    pub float: bool,
    pub shape: Vec<i64>,
    pub symbols: Vec<String>,
}

impl InputSpec {
    /// `addPastKeyValues`' empty cache entry: `batch_size` resolved, every other symbol 0.
    pub fn empty(&self, batch: usize) -> Result<Tensorish, String> {
        if !self.float {
            return Err(format!("{} isn't a float32 cache, which the native host doesn't make yet", self.name));
        }
        let shape: Vec<usize> = self
            .shape
            .iter()
            .zip(self.symbols.iter().chain(std::iter::repeat(&String::new())))
            .map(|(&d, s)| {
                if d >= 0 {
                    d as usize
                } else if s == "batch_size" {
                    batch
                } else {
                    0
                }
            })
            .collect();
        Ok(Tensorish::f32(&shape, Vec::new()))
    }
}

/// A loaded graph.
pub struct Graph {
    session: Session,
}

impl Graph {
    /// The graph in `path` (its external data beside it).
    ///
    /// If ONNX Runtime can't optimise it, it loads again with the QDQ fusions off: 1.26's
    /// rewrite of DequantizeLinear into MatMulNBits fails on some of the q8 exports the browser's
    /// newer runtime takes (Whisper's merged decoder, its tied embedding).
    ///
    /// A q8 model's convolutions along a line are made fast as it loads ([`crate::quantised`]).
    pub fn file(path: &Path) -> Result<Graph, String> {
        if std::fs::metadata(path).is_ok_and(|m| m.len() <= crate::quantised::LARGEST)
            && let Ok(bytes) = std::fs::read(path)
            && let Some(fast) = crate::quantised::fast(&bytes)
            // (If it won't load, the file as it is may.)
            && let Ok(graph) = Graph::bytes(&fast)
        {
            return Ok(graph);
        }
        let env = crate::runtime::environment()?;
        let first = Session::builder(env).and_then(|mut b| b.commit_from_file(path));
        let session = match first {
            Ok(s) => s,
            Err(e) => Session::builder(env)
                .and_then(|b| b.with_quant_qdq(false).map_err(ort::Error::from))
                .and_then(|mut b| b.commit_from_file(path))
                .map_err(|_| format!("Couldn't load {}: {e}", path.display()))?,
        };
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

    /// The graph's input names, in order.
    pub fn inputs(&self) -> Vec<String> {
        self.session.inputs().iter().map(|i| i.name().to_owned()).collect()
    }

    /// The graph's inputs as it declares them.
    pub fn input_specs(&self) -> Vec<InputSpec> {
        self.session
            .inputs()
            .iter()
            .map(|i| match i.dtype() {
                ort::value::ValueType::Tensor { ty, shape, dimension_symbols } => InputSpec {
                    name: i.name().to_owned(),
                    float: *ty == ort::value::TensorElementType::Float32,
                    shape: shape.to_vec(),
                    symbols: dimension_symbols.iter().map(|s| s.to_string()).collect(),
                },
                _ => InputSpec { name: i.name().to_owned(), float: false, shape: Vec::new(), symbols: Vec::new() },
            })
            .collect()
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
