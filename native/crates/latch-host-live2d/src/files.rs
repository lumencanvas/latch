//! `ModelFiles.read(path)` (`registry/characters/live2d/files.ts`): a file the settings name, by
//! its path relative to the `.model3.json`, from the web beside it or from the zip of its folder.

use latch_core::net::ModelSource;
use std::io::Read;

/// The most a file may be (the browser's zip limit, `MAX_ZIP_BYTES`).
const MAX_BYTES: u64 = 512 * 1024 * 1024;

/// `files.read(rel)`: its bytes, or the message the browser rejects with.
pub fn read(source: &ModelSource, rel: &str) -> Result<Vec<u8>, String> {
    match source {
        ModelSource::Url(base) => {
            // `new URL(rel, url).href`: what the browser fetches and names in its message.
            let url = url::Url::parse(base)
                .and_then(|b| b.join(rel))
                .map_err(|_| "Failed to construct 'URL': Invalid URL".to_owned())?;
            get(url.as_str())
        }
        ModelSource::Zip { dir, files } => {
            let missing = || format!("\"{rel}\" isn't in the zip");
            let path = join_path(dir, rel).ok_or_else(missing)?;
            // A zip's names are case-sensitive; a model made on Windows may name its files in
            // another case, so any case does after the exact name (the last such, as the
            // browser's map of lower-case names keeps).
            let lower = latch_value::jsstr::to_lower(&path);
            let found = files
                .iter()
                .rev()
                .find(|(n, _)| *n == path)
                .or_else(|| files.iter().rev().find(|(n, _)| latch_value::jsstr::to_lower(n) == lower));
            found.map(|(_, b)| b.clone()).ok_or_else(missing)
        }
    }
}

/// `joinPath(dir, rel)`: `dir` and a relative path, `.` and `..` resolved (backslashes as
/// slashes); `None` when it climbs out of the zip.
pub fn join_path(dir: &str, rel: &str) -> Option<String> {
    let mut parts: Vec<&str> = if dir.is_empty() { Vec::new() } else { dir.split('/').collect() };
    let rel = rel.replace('\\', "/");
    for seg in rel.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            s => parts.push(s),
        }
    }
    Some(parts.join("/"))
}

/// `fetchBytes(url)`: a GET's body when it's ok, else `"{url} answered {status}"`; a request that
/// gets no answer is the browser's `TypeError`.
fn get(url: &str) -> Result<Vec<u8>, String> {
    let failed = || "Failed to fetch".to_owned();
    let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
    let mut res = agent.get(url).call().map_err(|_| failed())?;
    let status = res.status().as_u16();
    if !(200..300).contains(&status) {
        return Err(format!("{url} answered {status}"));
    }
    let mut body = Vec::new();
    res.body_mut().with_config().limit(MAX_BYTES).reader().read_to_end(&mut body).map_err(|_| failed())?;
    Ok(body)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn paths_resolve_as_the_browser_resolves_them() {
        assert_eq!(join_path("model", "./tex/a.png").as_deref(), Some("model/tex/a.png"));
        assert_eq!(join_path("model/sub", "..\\b.png").as_deref(), Some("model/b.png"));
        assert_eq!(join_path("", "a//b").as_deref(), Some("a/b"));
        assert_eq!(join_path("m", "../../x"), None);
        let files = Arc::new(vec![("m/Tex/A.png".to_owned(), vec![1]), ("m/b.moc3".to_owned(), vec![2])]);
        let zip = ModelSource::Zip { dir: "m".into(), files };
        assert_eq!(read(&zip, "tex/a.PNG"), Ok(vec![1]));
        assert_eq!(read(&zip, "b.moc3"), Ok(vec![2]));
        assert_eq!(read(&zip, "c.moc3"), Err("\"c.moc3\" isn't in the zip".into()));
        assert_eq!(read(&zip, "../../c"), Err("\"../../c\" isn't in the zip".into()));
    }
}
