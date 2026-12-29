//! Approval-bound DecorationPack/1 validation. The caller runs load off the
//! UI thread and binds the entire immutable result to one current selection.
//! There is no file access on the IPC or playback paths.

use super::package::{ApprovedPackage, PackageError};
use crate::services::windows_names::is_reserved_windows_device_name;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

#[path = "decoration_pack/responsive.rs"]
mod responsive;

const MIB: usize = 1024 * 1024;
const PACK_LIMIT: usize = 4 * MIB;
const MAX_CURVES: usize = 256;
const MAX_CURVE_POINTS: usize = 512;
const MAX_SCALE: f64 = 10.;
const IMAGE_LIMIT: usize = 8 * MIB;
const TOTAL_IMAGES: usize = 32 * MIB;
const DECODE_LIMIT: usize = 32 * MIB;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ResourceKind {
    Image,
    Cue,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum PackError {
    Invalid,
    Tampered,
}

use PackError::Invalid;
type Result<T> = std::result::Result<T, PackError>;

impl From<PackageError> for PackError {
    fn from(error: PackageError) -> Self {
        match error {
            PackageError::Invalid(_) => Invalid,
            PackageError::Mismatch(_) | PackageError::Io(_) => Self::Tampered,
        }
    }
}

fn require(valid: bool) -> Result<()> {
    valid.then_some(()).ok_or(Invalid)
}

pub(super) struct ValidatedPack {
    document: Value,
    images: BTreeMap<String, Vec<u8>>,
    cues: BTreeMap<String, Vec<u8>>,
}

impl ValidatedPack {
    pub(super) fn document(&self) -> &Value {
        &self.document
    }

    pub(super) fn resource(&self, kind: ResourceKind, id: &str) -> Option<&[u8]> {
        match kind {
            ResourceKind::Image => self.images.get(id),
            ResourceKind::Cue => self.cues.get(id),
        }
        .map(Vec::as_slice)
    }
}

pub(super) fn load(
    root: &Path,
    approved_sums: &str,
    contribution_id: &str,
    pack_id: &str,
    completion_granted: bool,
) -> Result<ValidatedPack> {
    file_id(contribution_id)?;
    file_id(pack_id)?;
    let package = ApprovedPackage::open(root, approved_sums)?;
    let prefix = format!("decorations/{contribution_id}");
    let bytes = package.read(&format!("{prefix}/packs/{pack_id}.json"), PACK_LIMIT as u64)?;
    let document = raw::parse(&bytes)?;
    let resources = validate(&document, pack_id, completion_granted)?;
    let mut images = BTreeMap::new();
    let mut remaining = TOTAL_IMAGES;
    for (id, dimensions) in resources.images {
        let path = format!("{prefix}/images/{id}.png");
        let bytes = package.read(&path, remaining.min(IMAGE_LIMIT) as u64)?;
        remaining = remaining.checked_sub(bytes.len()).ok_or(Invalid)?;
        validate_png(&bytes, dimensions)?;
        images.insert(id.to_owned(), bytes);
    }
    let mut cues = BTreeMap::new();
    for id in resources.cues {
        let bytes = package.read(&format!("{prefix}/cues/{id}.wav"), MIB as u64)?;
        validate_wav(&bytes)?;
        cues.insert(id.to_owned(), bytes);
    }
    Ok(ValidatedPack {
        document,
        images,
        cues,
    })
}

// Build the wire document once. serde_json::Value by itself silently replaces
// repeated members. This visitor checks decoded names before insertion and
// charges the large collections as they arrive, including hidden layers.
mod raw {
    use super::*;
    use serde::de::{DeserializeSeed, Deserializer, Error, MapAccess, SeqAccess, Visitor};
    use std::fmt;

    struct Budget {
        nodes: usize,
        rows: usize,
        tracks: usize,
        keys: usize,
        samples: usize,
        values: usize,
    }

    struct Read<'a> {
        budget: &'a mut Budget,
        depth: u8,
        field: &'a str,
    }

    pub(super) fn parse(bytes: &[u8]) -> Result<Value> {
        require(bytes.len() <= PACK_LIMIT)?;
        let mut de = serde_json::Deserializer::from_slice(bytes);
        let mut budget = Budget {
            nodes: 4096,
            rows: responsive::PACK_ROWS,
            tracks: 4096,
            keys: 65536,
            samples: 196608,
            // Bound total allocation independently of individual array limits.
            values: 1_000_000,
        };
        let root = Read {
            budget: &mut budget,
            depth: 0,
            field: "",
        };
        let value = root.deserialize(&mut de).map_err(|_| Invalid)?;
        de.end().map_err(|_| Invalid)?;
        Ok(value)
    }

    fn charge<E: Error>(left: &mut usize, n: usize) -> std::result::Result<(), E> {
        *left = left.checked_sub(n).ok_or_else(|| E::custom("pack limit"))?;
        Ok(())
    }

    impl<'de> DeserializeSeed<'de> for Read<'_> {
        type Value = Value;

        fn deserialize<D: Deserializer<'de>>(self, de: D) -> std::result::Result<Value, D::Error> {
            charge(&mut self.budget.values, 1)?;
            de.deserialize_any(self)
        }
    }

    impl<'de> Visitor<'de> for Read<'_> {
        type Value = Value;

        fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
            f.write_str("a bounded pack value")
        }
        fn visit_unit<E>(self) -> std::result::Result<Value, E> {
            Ok(Value::Null)
        }
        fn visit_bool<E>(self, b: bool) -> std::result::Result<Value, E> {
            Ok(b.into())
        }
        fn visit_str<E>(self, s: &str) -> std::result::Result<Value, E> {
            Ok(s.into())
        }
        fn visit_i64<E>(self, n: i64) -> std::result::Result<Value, E> {
            Ok(n.into())
        }
        fn visit_u64<E>(self, n: u64) -> std::result::Result<Value, E> {
            Ok(n.into())
        }
        fn visit_f64<E: Error>(self, n: f64) -> std::result::Result<Value, E> {
            serde_json::Number::from_f64(n)
                .map(Value::Number)
                .ok_or_else(|| E::custom("number"))
        }

        fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> std::result::Result<Value, A::Error> {
            if self.depth >= 48 {
                return Err(A::Error::custom("pack depth"));
            }
            let mut out = serde_json::Map::new();
            while let Some(key) = map.next_key::<String>()? {
                if out.len() >= 16 || out.contains_key(&key) {
                    return Err(A::Error::custom("unexpected or repeated member"));
                }
                match key.as_str() {
                    "kind" => charge(&mut self.budget.nodes, 1)?,
                    "fields" => charge(&mut self.budget.tracks, 1)?,
                    _ => {}
                }
                let value = map.next_value_seed(Read {
                    budget: self.budget,
                    depth: self.depth + 1,
                    field: &key,
                })?;
                out.insert(key, value);
            }
            Ok(Value::Object(out))
        }

        fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> std::result::Result<Value, A::Error> {
            if self.depth >= 48 {
                return Err(A::Error::custom("pack depth"));
            }
            let max = match self.field {
                "keys" => 512,
                "layout" => responsive::LAYER_ROWS,
                "curves" => MAX_CURVES,
                "curve" => MAX_CURVE_POINTS,
                "images" | "children" => 128,
                "slots" | "layers" => 16,
                "scenes" | "tracks" => 8,
                "fields" => 13,
                "frame" => 15,
                _ => 4,
            };
            let field = match self.field {
                "keys" => "frame",
                "curves" => "curve",
                _ => "",
            };
            let mut out = Vec::new();
            while let Some(value) = seq.next_element_seed(Read {
                budget: self.budget,
                depth: self.depth + 1,
                field,
            })? {
                if out.len() >= max {
                    return Err(A::Error::custom("pack array length"));
                }
                if self.field == "layout" {
                    charge(&mut self.budget.rows, 1)?;
                }
                if self.field == "keys" {
                    charge(&mut self.budget.keys, 1)?;
                    let frame = value
                        .as_array()
                        .ok_or_else(|| A::Error::custom("expected frame"))?;
                    charge(&mut self.budget.samples, frame.len().saturating_sub(2))?;
                }
                out.push(value);
            }
            Ok(Value::Array(out))
        }
    }
}

fn slug(s: &str) -> Result<()> {
    require(
        (1..=32).contains(&s.len())
            && s.bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-'),
    )
}

fn file_id(s: &str) -> Result<()> {
    slug(s)?;
    require(!is_reserved_windows_device_name(s))
}

fn object<'a>(v: &'a Value, allowed: &[&str]) -> Result<&'a serde_json::Map<String, Value>> {
    let map = v.as_object().ok_or(Invalid)?;
    require(map.keys().all(|k| allowed.contains(&k.as_str())))?;
    Ok(map)
}

fn array(v: &Value, min: usize, max: usize) -> Result<&[Value]> {
    let a = v.as_array().ok_or(Invalid)?;
    require((min..=max).contains(&a.len()))?;
    Ok(a)
}

fn text(v: &Value) -> Result<&str> {
    v.as_str().ok_or(Invalid)
}

fn number(v: &Value, min: f64, max: f64) -> Result<f64> {
    v.as_f64()
        .filter(|n| (min..=max).contains(n))
        .ok_or(Invalid)
}

fn int(v: &Value, min: i32, max: i32) -> Result<i32> {
    let n = number(v, min.into(), max.into())?;
    require(n.fract() == 0.0)?;
    Ok(n as i32)
}

fn size(v: &Value) -> Result<()> {
    require(number(v, 0., 8192.)? > 0.)
}

fn pair(v: &Value, min: f64, max: f64) -> Result<[f64; 2]> {
    let a = array(v, 2, 2)?;
    Ok([number(&a[0], min, max)?, number(&a[1], min, max)?])
}

fn choice(v: Option<&Value>, allowed: &[&str]) -> Result<()> {
    if let Some(value) = v {
        require(allowed.contains(&text(value)?))?;
    }
    Ok(())
}

type Dimensions = (u32, u32);

#[derive(Default)]
struct Resources<'a> {
    images: BTreeMap<&'a str, Dimensions>,
    cues: BTreeSet<&'a str>,
}

const DRAWINGS: &[&str] = &[
    "shell-background",
    "shell-corner",
    "chat-background",
    "shell-left",
    "shell-right",
    "chat-left",
    "chat-right",
    "sidebar-rim",
    "chat-rim",
    "chat-hang",
    "composer",
    "composer-hang",
    "avatar",
    "toast-rim",
    "toast-emblem",
];

fn validate<'a>(pack: &'a Value, id: &str, completion_granted: bool) -> Result<Resources<'a>> {
    let map = object(
        pack,
        &[
            "format",
            "id",
            "images",
            "curves",
            "slots",
            "scenes",
            "completion",
        ],
    )?;
    require(map.len() == 7 && pack["format"] == "DecorationPack/1" && pack["id"] == id)?;
    let mut resources = Resources::default();
    let mut pixels = 0_u32;
    for image in array(&pack["images"], 0, 128)? {
        object(image, &["id", "width", "height"])?;
        let name = text(&image["id"])?;
        file_id(name)?;
        let w = int(&image["width"], 1, 4096)? as u32;
        let h = int(&image["height"], 1, 4096)? as u32;
        let area = w.checked_mul(h).ok_or(Invalid)?;
        pixels = pixels.checked_add(area).ok_or(Invalid)?;
        require(area <= 8388608 && pixels <= 25165824)?;
        require(resources.images.insert(name, (w, h)).is_none())?;
    }
    let completion = &pack["completion"];
    if !completion.is_null() {
        require(completion_granted)?;
        object(completion, &["id", "cues"])?;
        slug(text(&completion["id"])?)?;
        for cue in array(&completion["cues"], 1, 4)? {
            let name = text(cue)?;
            file_id(name)?;
            require(resources.cues.insert(name))?;
        }
    }
    let mut graph = Graph {
        images: &resources.images,
        used: BTreeSet::new(),
        curves: array(&pack["curves"], 0, MAX_CURVES)?
            .iter()
            .map(curve_range)
            .collect::<Result<_>>()?,
        layer_nodes: 0,
        remaining_rows: responsive::PACK_ROWS,
    };
    let mut slots = BTreeSet::new();
    for slot in array(&pack["slots"], 0, DRAWINGS.len() + 1)? {
        let name = text(&slot["slot"])?;
        require(slots.insert(name))?;
        if name == "toast-card" {
            object(slot, &["slot", "light", "dark"])?;
            for scheme in ["light", "dark"] {
                let card = &slot[scheme];
                object(card, &["tint", "line"])?;
                for field in ["tint", "line"] {
                    let color = array(&card[field], 4, 4)?;
                    number(&color[0], 0., 1.)?;
                    number(&color[1], 0., 0.4)?;
                    require(number(&color[2], 0., 360.)? < 360.)?;
                    number(&color[3], 0., 1.)?;
                }
            }
        } else {
            object(slot, &["slot", "layers"])?;
            require(DRAWINGS.contains(&name))?;
            graph.layers(&slot["layers"], Some(name))?;
        }
    }
    let mut scenes = BTreeSet::new();
    for scene in array(&pack["scenes"], 0, 8)? {
        object(scene, &["id", "durationMs", "layers"])?;
        let name = text(&scene["id"])?;
        slug(name)?;
        require(scenes.insert(name))?;
        int(&scene["durationMs"], 10000, 60000)?;
        graph.layers(&scene["layers"], None)?;
    }
    require(!slots.is_empty() || !scenes.is_empty())?;
    require(graph.used.len() == resources.images.len())?;
    Ok(resources)
}

struct Graph<'a> {
    images: &'a BTreeMap<&'a str, Dimensions>,
    used: BTreeSet<&'a str>,
    curves: Vec<[f64; 2]>,
    layer_nodes: usize,
    remaining_rows: usize,
}

impl<'a> Graph<'a> {
    fn layers(&mut self, layers: &'a Value, slot: Option<&str>) -> Result<()> {
        for layer in array(layers, 1, 16)? {
            object(
                layer,
                &[
                    "when", "width", "height", "fit", "anchor", "edgeFade", "root", "layout",
                ],
            )?;
            if let Some(fade) = layer.get("edgeFade") {
                object(fade, &["rightPx", "belowWidth", "mode"])?;
                require(number(&fade["rightPx"], 0., 64.)? > 0.)?;
                require(number(&fade["belowWidth"], 0., 16384.)? > 0.)?;
                choice(fade.get("mode"), &["fixed", "shrink"])?;
            }
            let layout = responsive::Layout::parse(layer, slot, &mut self.remaining_rows)?;
            size(&layer["width"])?;
            size(&layer["height"])?;
            choice(
                Some(&layer["fit"]),
                &["contain", "cover", "stretch", "fixed"],
            )?;
            let anchor = pair(&layer["anchor"], 0., 1.)?;
            if slot == Some("shell-corner") {
                require(layer["fit"] == "fixed" && anchor == [0., 1.])?;
            }
            self.layer_nodes = 0;
            self.node(&layer["root"], 1, 1., &layout)?;
        }
        Ok(())
    }

    fn node(
        &mut self,
        node: &'a Value,
        depth: u8,
        scale: f64,
        layout: &responsive::Layout<'_>,
    ) -> Result<()> {
        require(depth <= 12 && self.layer_nodes < 512)?;
        self.layer_nodes += 1;
        let group = match text(&node["kind"])? {
            "group" => true,
            "image" => false,
            _ => return Err(Invalid),
        };
        let map = node.as_object().ok_or(Invalid)?;
        for name in map.keys() {
            require(match name.as_str() {
                "kind" | "x" | "y" | "pivot" | "base" | "tracks" | "response" | "appear"
                | "face" | "when" | "bind" => true,
                "children" | "clip" => group,
                "image" | "source" | "width" | "height" => !group,
                _ => false,
            })?;
        }
        number(&node["x"], -8192., 8192.)?;
        number(&node["y"], -8192., 8192.)?;
        if let Some(v) = map.get("pivot") {
            pair(v, -8192., 8192.)?;
        }
        if let Some(v) = map.get("appear") {
            let [lo, hi] = pair(v, -1., 1.)?;
            require(lo <= hi)?;
        }
        choice(map.get("face"), &["both", "front", "back"])?;
        choice(
            map.get("response"),
            &[
                "constant",
                "linear",
                "saturate",
                "offset",
                "quadratic",
                "gentle",
            ],
        )?;
        let bindings = layout.bindings(node)?;
        let mut local = Scale {
            x: bindings.sx.unwrap_or(1.),
            y: bindings.sy.unwrap_or(1.),
            skew: 0.,
        };
        if let Some(base) = map.get("base") {
            for (field, value) in base.as_object().ok_or(Invalid)? {
                let v = bindings.channel(field, value)?.abs();
                match field.as_str() {
                    "sx" => local.x = v,
                    "sy" => local.y = v,
                    "skewX" => local.skew = v,
                    _ => {}
                }
            }
        }
        if let Some(tracks) = map.get("tracks") {
            let mut writers = BTreeSet::new();
            let scene_root = depth == 1 && layout.slot.is_none();
            for track in array(tracks, 0, 8)? {
                self.track(track, &mut writers, &mut local, scene_root, &bindings)?;
            }
        }
        let scale = scale * local.x.max(local.y) * (1. + local.skew.to_radians().tan());
        require(scale <= 64.)?;
        if group {
            if let Some(clip) = map.get("clip") {
                let clip = array(clip, 4, 4)?;
                number(&clip[0], -8192., 8192.)?;
                number(&clip[1], -8192., 8192.)?;
                size(&clip[2])?;
                size(&clip[3])?;
            }
            for child in array(&node["children"], 1, 128)? {
                self.node(child, depth + 1, scale, layout)?;
            }
        } else {
            let id = text(&node["image"])?;
            let &(width, height) = self.images.get(id).ok_or(Invalid)?;
            self.used.insert(id);
            let source = array(&node["source"], 4, 4)?;
            for (i, limit) in [width, height].into_iter().enumerate() {
                let origin = int(&source[i], 0, limit as i32)?;
                int(&source[i + 2], 1, limit as i32 - origin)?;
            }
            size(&node["width"])?;
            size(&node["height"])?;
        }
        Ok(())
    }

    fn track(
        &self,
        track: &'a Value,
        writers: &mut BTreeSet<&'a str>,
        scale: &mut Scale,
        scene_root: bool,
        bindings: &responsive::Bindings,
    ) -> Result<()> {
        object(
            track,
            &[
                "fields",
                "durationMs",
                "delayMs",
                "loop",
                "direction",
                "keys",
            ],
        )?;
        int(&track["durationMs"], 100, 3600000)?;
        int(&track["delayMs"], -3600000, 3600000)?;
        require(track["loop"].is_boolean())?;
        choice(
            track.get("direction"),
            &["normal", "reverse", "alternate", "alternate-reverse"],
        )?;
        let fields = array(&track["fields"], 1, 13)?
            .iter()
            .map(text)
            .collect::<Result<Vec<_>>>()?;
        for &field in &fields {
            require(writers.insert(field) && !(scene_root && field == "opacity"))?;
        }
        let mut last = None;
        let mut from = [0.; 13];
        let mut range = [1.; 2];
        for key in array(&track["keys"], 2, 512)? {
            let len = fields.len() + 2;
            let key = array(key, len, len)?;
            let offset = number(&key[0], 0., 1.)?;
            require(last.map_or(offset == 0., |prev| offset > prev))?;
            let curve = int(&key[1], 0, (MAX_CURVES - 1) as i32)? as usize;
            for (i, &field) in fields.iter().enumerate() {
                let value = bindings.channel(field, &key[i + 2])?;
                let (peak, max) = match field {
                    "sx" => (&mut scale.x, MAX_SCALE),
                    "sy" => (&mut scale.y, MAX_SCALE),
                    "skewX" => (&mut scale.skew, 75.),
                    _ => continue,
                };
                *peak = peak.max(value.abs());
                if last.is_some() {
                    for y in range {
                        let v: f64 = from[i] + y * (value - from[i]);
                        *peak = peak.max(v.abs().min(max));
                    }
                }
                from[i] = value;
            }
            range = *self.curves.get(curve).ok_or(Invalid)?;
            last = Some(offset);
        }
        require(last == Some(1.))
    }
}

struct Scale {
    x: f64,
    y: f64,
    skew: f64,
}

fn channel(field: &str, value: &Value) -> Result<f64> {
    let limit = match field {
        "tx" | "ty" | "dy" => 8192.,
        "ux" | "uy" => 4.,
        "angle" | "tiltX" | "turnY" | "innerX" => 36000.,
        "sx" | "sy" => MAX_SCALE,
        "skewX" => 75.,
        "opacity" => return number(value, 0., 1.),
        _ => return Err(Invalid),
    };
    number(value, -limit, limit)
}

// Include exact keys and the extrema of the outgoing interpolation. The
// monotone x coordinate changes when a cubic extremum occurs, not its value.
fn curve_range(curve: &Value) -> Result<[f64; 2]> {
    let mut low: f64 = 0.;
    let mut high: f64 = 1.;
    match curve {
        Value::String(name) => require(matches!(name.as_str(), "linear" | "hold" | "jump"))?,
        Value::Object(_) => {
            object(curve, &["steps"])?;
            int(&curve["steps"], 1, 512)?;
        }
        Value::Array(points) if points.len() == 4 && points[0].is_number() => {
            number(&points[0], 0., 1.)?;
            number(&points[2], 0., 1.)?;
            let p = number(&points[1], -2., 3.)?;
            let q = number(&points[3], -2., 3.)?;
            let a = 1. + 3. * (p - q);
            let b = q - 2. * p;
            let discriminant = b * b - a * p;
            if discriminant >= 0. {
                // Stable quadratic roots, including an almost linear derivative.
                let r = -b - discriminant.sqrt().copysign(b);
                for t in [r / a, p / r] {
                    if t > 0. && t < 1. {
                        let y = t * (3. * p + t * (3. * b + t * a));
                        low = low.min(y);
                        high = high.max(y);
                    }
                }
            }
        }
        Value::Array(_) => {
            let mut last = None;
            for point in array(curve, 2, MAX_CURVE_POINTS)? {
                let xy = array(point, 2, 2)?;
                let x = number(&xy[0], 0., 1.)?;
                let y = number(&xy[1], -2., 3.)?;
                require(last.map_or(x == 0., |prev| x > prev))?;
                low = low.min(y);
                high = high.max(y);
                last = Some(x);
            }
            require(last == Some(1.))?;
        }
        _ => return Err(Invalid),
    }
    Ok([low, high])
}

fn validate_wav(bytes: &[u8]) -> Result<()> {
    // Canonical PCM has no optional chunks. Even the longest cue is
    // 960000 bytes of sample data, below the separate 1 MiB file limit.
    let data = bytes.len().checked_sub(44).ok_or(Invalid)?;
    require((4..=5 * 192000).contains(&data) && data % 4 == 0)?;
    require(
        &bytes[..4] == b"RIFF"
            && bytes[4..8] == ((data + 36) as u32).to_le_bytes()
            && &bytes[8..16] == b"WAVEfmt "
            && bytes[16..20] == 16_u32.to_le_bytes()
            && bytes[20..22] == 1_u16.to_le_bytes()
            && bytes[22..24] == 2_u16.to_le_bytes()
            && bytes[24..28] == 48000_u32.to_le_bytes()
            && bytes[28..32] == 192000_u32.to_le_bytes()
            && bytes[32..34] == 4_u16.to_le_bytes()
            && bytes[34..36] == 16_u16.to_le_bytes()
            && &bytes[36..40] == b"data"
            && bytes[40..44] == (data as u32).to_le_bytes(),
    )
}

fn be32(bytes: &[u8]) -> Result<u32> {
    Ok(u32::from_be_bytes(bytes.try_into().map_err(|_| Invalid)?))
}

fn png_stream(bytes: &[u8], dimensions: Dimensions) -> Result<(Vec<u8>, usize)> {
    let mut rest = bytes.strip_prefix(b"\x89PNG\r\n\x1a\n").ok_or(Invalid)?;
    let mut idat = Vec::new();
    let mut channels = 0;
    loop {
        require(rest.len() >= 12)?;
        let len = be32(&rest[..4])? as usize;
        require(len <= rest.len() - 12)?;
        let chunk = &rest[4..8 + len];
        let mut crc = flate2::Crc::new();
        crc.update(chunk);
        require(crc.sum() == be32(&rest[8 + len..12 + len])?)?;
        rest = &rest[12 + len..];
        let data = &chunk[4..];
        match &chunk[..4] {
            b"IHDR" if channels == 0 && len == 13 => {
                require((be32(&data[..4])?, be32(&data[4..8])?) == dimensions)?;
                require(data[8] == 8 && data[10..] == [0, 0, 0])?;
                channels = match data[9] {
                    2 => 3,
                    6 => 4,
                    _ => return Err(Invalid),
                };
            }
            b"IDAT" if channels != 0 => idat.extend_from_slice(data),
            b"IEND" if len == 0 && rest.is_empty() && !idat.is_empty() => {
                return Ok((idat, channels))
            }
            _ => return Err(Invalid),
        }
    }
}

fn validate_png(bytes: &[u8], dimensions: Dimensions) -> Result<()> {
    // One decoder budget across concurrent provider validations. Never hold
    // this during a package read, registry operation or renderer request.
    static DECODER: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = DECODER.lock().map_err(|_| Invalid)?;
    let (w, h) = (dimensions.0 as usize, dimensions.1 as usize);
    require(bytes.len() <= IMAGE_LIMIT && (1..=4096).contains(&w) && (1..=4096).contains(&h))?;
    require(w * h <= 8388608)?;
    let channels = {
        // A frame decoder can finish a frame before the end of its stream.
        // Independently account for every compressed and filtered byte, with
        // one spare byte so that an overlong stream cannot look complete.
        let (idat, channels) = png_stream(bytes, dimensions)?;
        let expected = h * (1 + w * channels);
        let mut filtered = vec![0; expected + 1];
        let mut zlib = flate2::Decompress::new(true);
        let status = zlib
            .decompress(&idat, &mut filtered, flate2::FlushDecompress::Finish)
            .map_err(|_| Invalid)?;
        require(
            status == flate2::Status::StreamEnd
                && zlib.total_in() == idat.len() as u64
                && zlib.total_out() == expected as u64,
        )?;
        channels
    };
    let mut decoder = png::Decoder::new_with_limits(
        std::io::Cursor::new(bytes),
        png::Limits {
            bytes: DECODE_LIMIT,
        },
    );
    decoder.ignore_checksums(false);
    let mut reader = decoder.read_info().map_err(|_| Invalid)?;
    let size = reader.output_buffer_size().ok_or(Invalid)?;
    require(size == w * h * channels && size <= DECODE_LIMIT)?;
    let mut pixels = vec![0; size];
    let frame = reader.next_frame(&mut pixels).map_err(|_| Invalid)?;
    require(frame.buffer_size() == size && (frame.width, frame.height) == dimensions)?;
    reader.finish().map_err(|_| Invalid)
}

#[cfg(test)]
#[path = "decoration_pack/tests.rs"]
mod tests;
