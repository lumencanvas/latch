//! `VRMMetaLoaderPlugin`: who made it, and what may be done with it.

use super::not_native;
use crate::model::gltf::{field, obj, text};
use latch_value::number::to_js_string;
use latch_value::{Map, Value};

/// `VRMMetaLoaderPlugin._v1Import`: the file's metadata, its licence URL one three-vrm accepts.
pub fn meta(vrm: &Map) -> Result<Map, String> {
    let Some(m) = obj(field(vrm, "meta")) else { return Err(not_native("a VRM without metadata")) };
    let url = field(m, "licenseUrl");
    if text(url) != Some("https://vrm.dev/licenses/1.0/") {
        return Err(format!("VRMMetaLoaderPlugin: The license url \"{}\" is not accepted", to_js_string(url)));
    }
    let mut out = Map::new();
    out.insert("metaVersion".into(), Value::Str("1".into()));
    for k in [
        "name",
        "version",
        "authors",
        "copyrightInformation",
        "contactInformation",
        "references",
        "thirdPartyLicenses",
        "licenseUrl",
        "avatarPermission",
        "allowExcessivelyViolentUsage",
        "allowExcessivelySexualUsage",
        "commercialUsage",
        "allowPoliticalOrReligiousUsage",
        "allowAntisocialOrHateUsage",
        "creditNotation",
        "allowRedistribution",
        "modification",
        "otherLicenseUrl",
    ] {
        out.insert(k.into(), field(m, k).clone());
    }
    Ok(out)
}
