//! An OpenCV op with its params and outputs as values: what the page's worker is posted and posts
//! back (`{ op, params }`, `extra`), on [`latch_cv`].

use latch_cv::Mat;
use latch_cv::worker::{Extra, Op, Worker};
use latch_value::number::{to_js_string, to_number};
use latch_value::{Map, Value, object};

/// `handleProcess`: `op` run on an RGBA picture; the picture it made and its outputs, or the
/// error it threw.
pub fn run_op(worker: &mut Worker, node: &str, op: &str, params: &Value, picture: &Mat) -> Result<(Mat, Map), String> {
    let field = |k: &str| object::get(params, k).into_owned();
    let op = Op::parse(
        op,
        |k| to_number(&field(k)),
        |k| match field(k) {
            Value::Str(s) => Some(s.to_string()),
            Value::Undefined | Value::Null => None,
            other => Some(to_js_string(&other)),
        },
        |k| field(k).truthy(),
    );
    let reply = worker.process(node, &op, picture)?;
    Ok((reply.frame, reply.extra.iter().map(|(k, v)| ((*k).to_owned(), extra(v))).collect()))
}

fn extra(v: &Extra) -> Value {
    match v {
        Extra::Num(n) => Value::Num(*n),
        Extra::Str(s) => Value::from(s.as_str()),
        Extra::Contours(list) => Value::array(
            list.iter()
                .map(|c| {
                    let fields = ["area", "x", "y", "width", "height"];
                    Value::object(fields.iter().zip(c).map(|(f, n)| ((*f).to_owned(), Value::Num(*n))).collect())
                })
                .collect(),
        ),
    }
}
