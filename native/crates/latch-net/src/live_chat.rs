//! A live host's HTTP for AI Endpoint chats ([`UreqPost`]): requests sent as `fetch` sends them,
//! the response's body handed over as it arrives, for a reply streamed over server-sent events.
//! The chat itself is the host's [`ChatHost`](crate::chat::host::ChatHost) (`latch_code`'s).
//!
//! As in a page: no timeout on a reply (a model may think for minutes), and a request that gets
//! no response says "Failed to fetch". A connection broken mid-body says "network error", which
//! is Chrome's `TypeError` for most such breaks.

use std::io::Read;

use crate::chat::host::{BodyReader, StreamingPost};

/// How much of a body one read takes, at most.
const READ: usize = 16 << 10;

/// The live host's [`StreamingPost`].
#[derive(Debug, Default, Clone, Copy)]
pub struct UreqPost;

struct UreqBody(ureq::BodyReader<'static>);

impl BodyReader for UreqBody {
    fn next(&mut self) -> Result<Option<Vec<u8>>, String> {
        let mut buf = vec![0; READ];
        match self.0.read(&mut buf) {
            Ok(0) => Ok(None),
            Ok(n) => {
                buf.truncate(n);
                Ok(Some(buf))
            }
            Err(_) => Err("network error".into()),
        }
    }
}

impl StreamingPost for UreqPost {
    fn post(
        &self,
        url: &str,
        method: &str,
        headers: &[(String, String)],
        body: &str,
    ) -> Result<(u16, Box<dyn BodyReader>), String> {
        let failed = || "Failed to fetch".to_owned();
        let mut builder = ureq::http::Request::builder().method(method).uri(url);
        for (k, v) in headers {
            builder = builder.header(k.as_str(), v.as_str());
        }
        let request = builder.body(body.to_owned()).map_err(|_| failed())?;
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .tls_config(crate::live::fetch_tls())
            .build()
            .into();
        let response = agent.run(request).map_err(|_| failed())?;
        let status = response.status().as_u16();
        Ok((status, Box::new(UreqBody(response.into_body().into_reader()))))
    }
}
