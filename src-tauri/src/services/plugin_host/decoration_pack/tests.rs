use super::super::package::{fixture, unpack, MANIFEST, SUMS};
use super::*;
use serde_json::json;
use std::fs;
use std::io::Write;

const BLUE: &str = r#"{
  "format":"DecorationPack/1","id":"blue",
  "images":[{"id":"tiles","width":96,"height":48}],
  "curves":["linear","hold",[0.42,0,0.58,1],{"steps":60}],
  "slots":[
    {"slot":"sidebar-rim","layers":[
      {"when":{},"width":16,"height":9,"fit":"fixed","anchor":[0,1],
       "root":{"kind":"image","x":0,"y":-7,"image":"tiles",
               "source":[0,0,48,48],"width":16,"height":16}},
      {"when":{"minWidth":380},"width":16,"height":9,"fit":"fixed","anchor":[1,1],
       "root":{"kind":"image","x":0,"y":-7,"image":"tiles",
               "source":[48,0,48,48],"width":16,"height":16}}
    ]},
    {"slot":"shell-corner","layers":[
      {"when":{"view":"chat"},"width":430,"height":150,"fit":"fixed","anchor":[0,1],
       "root":{"kind":"group","x":8,"y":130,"response":"offset",
         "tracks":[{"fields":["tx"],"durationMs":2539190,"delayMs":-30550,
                    "loop":true,"direction":"alternate","keys":[[0,2,0],[1,0,8]]}],
         "children":[{"kind":"image","x":0,"y":0,"image":"tiles",
                     "source":[0,0,48,48],"width":16,"height":16}]}}
    ]},
    {"slot":"toast-card",
     "light":{"tint":[0.93,0.07,78,0.75],"line":[0.78,0.13,70,0.9]},
     "dark":{"tint":[0.5,0.15,16,0.42],"line":[0.82,0.13,74,0.8]}},
    {"slot":"toast-emblem","layers":[
      {"when":{},"width":28,"height":28,"fit":"contain","anchor":[0.5,0.5],
       "root":{"kind":"group","x":14,"y":14,"response":"quadratic","appear":[0.2,0.3],
         "tracks":[{"fields":["angle"],"durationMs":60000,"delayMs":0,
                    "loop":true,"direction":"reverse","keys":[[0,3,0],[1,0,360]]},
                   {"fields":["opacity"],"durationMs":8000,"delayMs":0,
                    "loop":true,"keys":[[0,1,1],[0.5,2,0.8],[1,0,1]]}],
         "children":[{"kind":"image","x":-8,"y":-8,"image":"tiles",
                      "source":[0,0,48,48],"width":16,"height":16}]}}
    ]}
  ],
  "scenes":[{"id":"pass","durationMs":14000,"layers":[
    {"when":{},"width":360,"height":34,"fit":"fixed","anchor":[0,1],
     "root":{"kind":"image","x":0,"y":8,"image":"tiles","source":[48,0,48,48],
             "width":16,"height":16,"response":"saturate","pivot":[8,8],
             "base":{"tiltX":-36,"innerX":62},
             "tracks":[{"fields":["tx","turnY"],"durationMs":14000,"delayMs":0,
                        "loop":false,"keys":[[0,0,0,0],[1,0,210,360]]}]}}
  ]}],
  "completion":null
}"#;

const PACK: &str = "decorations/paper/packs/blue.json";
const TILES: &str = "decorations/paper/images/tiles.png";
const CORNER: &str = "/slots/1/layers/0/root";
const TRACK: &str = "/slots/1/layers/0/root/tracks/0";

fn blue() -> Value {
    raw::parse(BLUE.as_bytes()).unwrap()
}

fn check(doc: &Value) -> Result<()> {
    let bytes = serde_json::to_vec(doc).unwrap();
    validate(&raw::parse(&bytes)?, "blue", false).map(|_| ())
}

#[test]
fn audit_native_27_regression() {
    for &(id, plain, file) in super::super::types::SLUG_CASES {
        let mut doc = blue();
        doc["scenes"][0]["id"] = json!(id);
        assert_eq!(check(&doc).is_ok(), plain, "{id}");
        let mut doc = blue();
        doc["completion"] = json!({"id":"set","cues":[id]});
        assert_eq!(validate(&doc, "blue", true).is_ok(), file, "{id}");
        doc["completion"] = json!({"id":id,"cues":["first"]});
        assert_eq!(validate(&doc, "blue", true).is_ok(), plain, "{id}");
    }
}

#[test]
fn raw_json_has_one_value_and_bounded_unique_members_after_unescaping() {
    let duplicate = BLUE.replacen(
        r#""image":"tiles""#,
        r#""image":"tiles","im\u0061ge":"tiles""#,
        1,
    );
    for bad in [
        duplicate,
        format!("{BLUE}null"),
        String::from(r#"{"a":"\ud800"}"#),
        String::from("1e900"),
    ] {
        assert_eq!(raw::parse(bad.as_bytes()), Err(Invalid));
    }
    assert!(raw::parse(&[b'"', 0xff, b'"']).is_err());
    let nested = |n| format!("{}0{}", "[".repeat(n), "]".repeat(n));
    assert!(raw::parse(nested(48).as_bytes()).is_ok());
    assert!(raw::parse(nested(49).as_bytes()).is_err());
    let mut large = BLUE.as_bytes().to_vec();
    large.resize(PACK_LIMIT, b' ');
    assert!(raw::parse(&large).is_ok());
    large.push(b' ');
    assert!(raw::parse(&large).is_err());
}

#[test]
fn refuse_unknown_missing_null_mistyped_or_disallowed_fields_even_in_hidden_layers() {
    check(&blue()).unwrap();
    for (path, value) in [
        ("/format", json!("DecorationPack/2")),
        ("/id", json!("different")),
        ("/images/0/id", json!("con")),
        ("/images/0/width", json!(4097)),
        ("/slots/0/slot", json!("titlebar")),
        ("/slots/0/slot", json!("shell-corner")),
        ("/slots/0/layers", json!([])),
        (
            "/slots/0/layers/1/when",
            json!({"minWidth":260,"maxWidth":260}),
        ),
        ("/slots/0/layers/1/when", json!({"maxHeight":0})),
        ("/slots/0/layers/1/when", json!({"scheme":null})),
        ("/slots/0/layers/1/root/source", json!([49, 0, 48, 48])),
        ("/slots/0/layers/1/root/source", json!([0.5, 0, 1, 1])),
        ("/slots/0/layers/1/root/image", json!("file:///a.png")),
        ("/slots/1/layers/0/fit", json!("stretch")),
        ("/slots/1/layers/0/anchor", json!([1, 1])),
        ("/slots/1/layers/0/root/response", json!("glow")),
        ("/slots/2/dark/line", json!("red")),
        ("/slots/2/light/tint/2", json!(360)),
        ("/slots/2/dark/tint/3", json!(1.01)),
        ("/slots/3/layers/0/when", json!({"view":"chat"})),
        ("/slots/3/layers/0/root/appear", json!([0.8, 0.2])),
        ("/curves/3", json!({"steps":0})),
        ("/curves/3", json!({"steps":513})),
        ("/curves/3", json!([0, 0, 1, 3.1])),
        ("/curves/3", json!([[0, 0], [0, 1], [1, 1]])),
        ("/scenes/0/durationMs", json!(60001)),
        ("/scenes/0/layers/0/root/base", json!({"ux":4.1})),
        (
            "/scenes/0/layers/0/root/base",
            json!({"transform":"scale(1)"}),
        ),
        ("/scenes/0/layers/0/root/pivot", json!([0, 1, 2])),
        (
            "/scenes/0/layers/0/root/tracks/0/fields",
            json!(["opacity", "turnY"]),
        ),
        (
            "/scenes/0/layers/0/root/tracks/0/fields",
            json!(["tx", "tx"]),
        ),
    ] {
        let mut doc = blue();
        *doc.pointer_mut(path).unwrap() = value;
        assert_eq!(check(&doc), Err(Invalid), "{path}");
    }
    for (path, key, value) in [
        (CORNER, "face", json!("left")),
        (CORNER, "style", json!({})),
        (CORNER, "clip", json!([0, 0, -1, 1])),
        (CORNER, "base", Value::Null),
        ("/slots/2", "layers", json!([])),
        (TRACK, "loop", json!(1)),
        (TRACK, "keys", json!([[0, 0, 0], [1, 4, 0]])),
        (TRACK, "keys", json!([[0, 0, 0], [1, 0]])),
        (TRACK, "keys", json!([[0, 0, 0], [0, 0, 1], [1, 0, 1]])),
        (TRACK, "durationMs", json!(100.5)),
        (TRACK, "durationMs", json!(3600001)),
        (TRACK, "delayMs", json!(-3600001)),
        (TRACK, "direction", json!("backwards")),
    ] {
        let mut doc = blue();
        doc.pointer_mut(path).unwrap()[key] = value;
        assert_eq!(check(&doc), Err(Invalid), "{key}");
    }
    for (path, key) in [
        ("", "completion"),
        ("/slots/2/dark", "line"),
        (TRACK, "loop"),
    ] {
        let mut doc = blue();
        doc.pointer_mut(path)
            .unwrap()
            .as_object_mut()
            .unwrap()
            .remove(key)
            .unwrap();
        assert_eq!(check(&doc), Err(Invalid), "{key}");
    }
}

#[test]
fn piecewise_points_and_curve_table_have_separate_limits() {
    let mut doc = blue();
    for n in [2, 309, 336, 508, 512, 513] {
        doc["curves"][2] = Value::Array(
            (0..n)
                .map(|j| {
                    let t = j as f64 / (n - 1) as f64;
                    json!([t, t])
                })
                .collect(),
        );
        assert_eq!(check(&doc).is_ok(), n <= 512, "{n} points");
        assert_eq!(validate(&doc, "blue", false).is_ok(), n <= 512);
    }
    doc["curves"][2] = json!([[0, 0]]);
    assert_eq!(check(&doc), Err(Invalid));

    let pair = json!([[0, 0], [1, 1]]);
    doc["curves"] = Value::Array(vec![pair.clone(); 256]);
    doc.pointer_mut(TRACK).unwrap()["keys"][1][1] = json!(255);
    check(&doc).unwrap();
    doc.pointer_mut(TRACK).unwrap()["keys"][1][1] = json!(256);
    assert_eq!(check(&doc), Err(Invalid));
    doc.pointer_mut(TRACK).unwrap()["keys"][1][1] = json!(255);
    doc["curves"].as_array_mut().unwrap().push(pair);
    assert_eq!(check(&doc), Err(Invalid));
    assert!(validate(&doc, "blue", false).is_err());
}

#[test]
fn scale_limits_apply_before_interpolation_and_after_clamping() {
    for field in ["sx", "sy"] {
        for value in [9.973_f64, 10., -10., 10.001, -10.001] {
            let mut doc = blue();
            doc.pointer_mut(CORNER).unwrap()["base"] = json!({(field): value});
            assert_eq!(
                check(&doc).is_ok(),
                value.abs() <= 10.,
                "base {field} {value}"
            );
            let mut doc = blue();
            let track = doc.pointer_mut(TRACK).unwrap();
            track["fields"] = json!([field]);
            track["keys"] = json!([[0, 0, 1], [1, 0, value]]);
            assert_eq!(
                check(&doc).is_ok(),
                value.abs() <= 10.,
                "key {field} {value}"
            );
        }
        for (parent, child, valid) in [(8, 8, true), (10, 7, false)] {
            let mut doc = blue();
            let root = doc.pointer_mut(CORNER).unwrap();
            root["base"] = json!({(field): parent});
            root["children"][0]["base"] = json!({(field): child});
            assert_eq!(check(&doc).is_ok(), valid);
        }
        let mut doc = blue();
        doc["curves"][2] = json!([[0, 0], [0.5, 2], [1, 1]]);
        let root = doc.pointer_mut(CORNER).unwrap();
        root["children"][0]["tracks"] = json!([{
            "fields":[field], "durationMs":1000, "delayMs":0, "loop":true,
            "keys":[[0,2,1],[1,0,6]]
        }]);
        // The interpolated peak of 11 clamps to 10 before multiplication.
        root["base"] = json!({(field): 6});
        check(&doc).unwrap();
        doc.pointer_mut(CORNER).unwrap()["base"] = json!({(field): 7});
        assert_eq!(check(&doc), Err(Invalid));
    }
}

#[test]
fn edge_fade_is_closed_and_only_allowed_on_drawing_and_scene_layers() {
    let mut doc = blue();
    doc["slots"][1]["layers"][0]["edgeFade"] = json!({"rightPx":22,"belowWidth":370});
    doc["slots"][0]["layers"][1]["edgeFade"] =
        json!({"rightPx":32,"belowWidth":380,"mode":"shrink"});
    doc["scenes"][0]["layers"][0]["edgeFade"] =
        json!({"rightPx":64,"belowWidth":16384,"mode":"fixed"});
    check(&doc).unwrap();
    for fade in [
        Value::Null,
        json!({"rightPx":1}),
        json!({"belowWidth":1}),
        json!({"rightPx":"1","belowWidth":1}),
        json!({"rightPx":1,"belowWidth":"1"}),
        json!({"rightPx":0,"belowWidth":1}),
        json!({"rightPx":1,"belowWidth":0}),
        json!({"rightPx":64.001,"belowWidth":1}),
        json!({"rightPx":1,"belowWidth":16384.001}),
        json!({"rightPx":1,"belowWidth":1,"mode":null}),
        json!({"rightPx":1,"belowWidth":1,"mode":"auto"}),
        json!({"rightPx":1,"belowWidth":1,"leftPx":1}),
    ] {
        doc["slots"][0]["layers"][1]["edgeFade"] = fade;
        assert_eq!(check(&doc), Err(Invalid));
    }
    for path in [CORNER, "/slots/2", "/slots/0", "/scenes/0", TRACK] {
        let mut doc = blue();
        doc.pointer_mut(path).unwrap()["edgeFade"] = json!({"rightPx":1,"belowWidth":1});
        assert_eq!(check(&doc), Err(Invalid), "{path}");
    }
}

#[test]
fn gentle_is_a_named_response_and_one_shots_have_no_clock_field() {
    let mut doc = blue();
    let emblem = &mut doc["slots"][3]["layers"][0]["root"];
    emblem["response"] = json!("gentle");
    emblem["children"][0]["response"] = json!("gentle");
    emblem["tracks"][0]["loop"] = json!(false);
    check(&doc).unwrap();
    for response in [
        json!(0.6),
        json!([0.2, 0.6]),
        json!("0.2+0.6*i"),
        json!("glow"),
    ] {
        doc.pointer_mut(CORNER).unwrap()["response"] = response;
        assert_eq!(check(&doc), Err(Invalid));
    }
    let mut doc = blue();
    let track = &mut doc["slots"][3]["layers"][0]["root"]["tracks"][0];
    track["loop"] = json!(false);
    track["clock"] = json!("mount");
    assert_eq!(check(&doc), Err(Invalid));
}

#[test]
fn motion_limits_apply_to_writers_and_interpolated_branch_scale() {
    let mut doc = blue();
    let points: Vec<_> = (0..256).map(|j| json!([j as f64 / 255., 0])).collect();
    doc["curves"][2] = json!(points);
    let keys: Vec<_> = (0..512).map(|j| json!([j as f64 / 511., 2, j])).collect();
    let t = doc.pointer_mut(TRACK).unwrap();
    t["durationMs"] = json!(3600000);
    t["keys"] = json!(keys);
    t["direction"] = json!("alternate-reverse");
    check(&doc).unwrap();
    doc.pointer_mut(TRACK).unwrap()["keys"] =
        Value::Array((0..=512).map(|j| json!([j as f64 / 512., 2, j])).collect());
    assert_eq!(check(&doc), Err(Invalid));
    let mut doc = blue();
    let track = doc.pointer(TRACK).unwrap().clone();
    doc.pointer_mut(CORNER).unwrap()["tracks"][0]["fields"] = json!(["sx"]);
    doc.pointer_mut(CORNER).unwrap()["tracks"][0]["keys"] = json!([[0, 2, 1], [1, 0, 4]]);
    let child = &mut doc.pointer_mut(CORNER).unwrap()["children"][0];
    child["base"] = json!({"sx":8,"skewX":45});
    check(&doc).unwrap();
    for curve in [json!([0, 3, 1, 3]), json!([[0, 0], [0.5, 2], [1, 1]])] {
        doc["curves"][2] = curve;
        assert_eq!(check(&doc), Err(Invalid));
    }
    let mut doc = blue();
    doc.pointer_mut(CORNER).unwrap()["tracks"]
        .as_array_mut()
        .unwrap()
        .push(track);
    assert_eq!(check(&doc), Err(Invalid));
}

fn group(children: Vec<Value>) -> Value {
    json!({"kind":"group","x":0,"y":0,"children":children})
}

#[test]
fn count_every_layer_node_and_reference() {
    let mut doc = blue();
    let picture = doc["slots"][0]["layers"][0]["root"].clone();
    let mut node = picture.clone();
    for _ in 1..12 {
        node = group(vec![node]);
    }
    *doc.pointer_mut(CORNER).unwrap() = node.clone();
    check(&doc).unwrap();
    *doc.pointer_mut(CORNER).unwrap() = group(vec![node]);
    assert_eq!(check(&doc), Err(Invalid));
    let mut children = vec![group(vec![picture.clone(); 127]); 3];
    children.push(group(vec![picture.clone(); 126]));
    *doc.pointer_mut(CORNER).unwrap() = group(children.clone());
    check(&doc).unwrap(); // 512 nodes
    children.push(picture);
    *doc.pointer_mut(CORNER).unwrap() = group(children.clone());
    assert_eq!(check(&doc), Err(Invalid));
    children.pop();
    *doc.pointer_mut(CORNER).unwrap() = group(children);
    let layer = doc["slots"][1]["layers"][0].clone();
    doc["slots"][1]["layers"] = json!(vec![layer.clone(); 7]);
    check(&doc).unwrap();
    doc["slots"][1]["layers"] = json!(vec![layer; 8]);
    assert_eq!(check(&doc), Err(Invalid));
    let mut doc = blue();
    let layer = doc["slots"][0]["layers"][0].clone();
    doc["slots"][0]["layers"] = json!(vec![layer; 17]);
    assert_eq!(check(&doc), Err(Invalid));
    let mut doc = blue();
    doc["images"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"unused","width":1,"height":1}));
    assert_eq!(check(&doc), Err(Invalid));
    doc["images"][1]["id"] = json!("tiles");
    assert_eq!(check(&doc), Err(Invalid));
}

#[test]
fn charge_keys_and_samples_across_tracks_at_the_raw_boundary() {
    // 128 distinct writers on separate leaves, each with 512 three-channel
    // keys. Both aggregate limits bind exactly.
    let mut doc = blue();
    let mut layer = doc["slots"][0]["layers"][0].clone();
    let mut leaf = layer["root"].clone();
    let mut track = doc.pointer(TRACK).unwrap().clone();
    track["fields"] = json!(["tx", "ty", "dy"]);
    track["keys"] = Value::Array(
        (0..512)
            .map(|j| json!([j as f64 / 511., 0, 1, 2, 3]))
            .collect(),
    );
    leaf["tracks"] = json!([track]);
    layer["root"] = group(vec![leaf; 128]);
    doc["scenes"] = json!([]);
    doc["slots"] = json!([{"slot":"sidebar-rim","layers":[layer]}]);
    check(&doc).unwrap();
    let t = &mut doc["slots"][0]["layers"][0]["root"]["children"][0]["tracks"][0];
    t["fields"] = json!(["tx", "ty", "dy", "angle"]);
    for frame in t["keys"].as_array_mut().unwrap() {
        frame.as_array_mut().unwrap().push(json!(0));
    }
    assert_eq!(check(&doc), Err(Invalid));
    let leaf = &mut doc["slots"][0]["layers"][0]["root"]["children"][0];
    leaf["tracks"][0]["fields"] = json!(["tx"]);
    for frame in leaf["tracks"][0]["keys"].as_array_mut().unwrap() {
        frame.as_array_mut().unwrap().truncate(3);
    }
    let mut extra = blue().pointer(TRACK).unwrap().clone();
    extra["fields"] = json!(["ty"]);
    leaf["tracks"].as_array_mut().unwrap().push(extra);
    assert_eq!(check(&doc), Err(Invalid));
}

fn compressed(bytes: &[u8]) -> Vec<u8> {
    let mut enc = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::fast());
    enc.write_all(bytes).unwrap();
    enc.finish().unwrap()
}

fn chunk(buf: &mut Vec<u8>, name: &[u8; 4], bytes: &[u8]) {
    buf.extend_from_slice(&(bytes.len() as u32).to_be_bytes());
    buf.extend_from_slice(name);
    buf.extend_from_slice(bytes);
    let mut crc = flate2::Crc::new();
    crc.update(name);
    crc.update(bytes);
    buf.extend_from_slice(&crc.sum().to_be_bytes());
}

const IHDR: [u8; 13] = [0, 0, 0, 96, 0, 0, 0, 48, 8, 6, 0, 0, 0];

fn png_with(header: &[u8], data: &[u8], extra: Option<&[u8; 4]>) -> Vec<u8> {
    let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
    chunk(&mut png, b"IHDR", header);
    let (first, rest) = data.split_at(data.len() / 2);
    chunk(&mut png, b"IDAT", first);
    if let Some(name) = extra {
        chunk(&mut png, name, &[]);
    }
    chunk(&mut png, b"IDAT", rest);
    chunk(&mut png, b"IEND", &[]);
    png
}

fn tiles() -> Vec<u8> {
    png_with(&IHDR, &compressed(&vec![0; 48 * (1 + 96 * 4)]), None)
}

#[test]
fn require_a_full_decodable_frame_and_exactly_one_zlib_stream() {
    let check = |bytes: &[u8]| validate_png(bytes, (96, 48));
    let png = tiles();
    check(&png).unwrap();
    let mut rgb = IHDR;
    rgb[9] = 2;
    check(&png_with(
        &rgb,
        &compressed(&vec![0; 48 * (1 + 96 * 3)]),
        None,
    ))
    .unwrap();
    assert!(validate_png(&png, (48, 96)).is_err());
    let size = 48 * (1 + 96 * 4);
    let data = compressed(&vec![0; size]);
    let mut adler = data.clone();
    *adler.last_mut().unwrap() ^= 1;
    for invalid in [
        vec![],
        adler,
        data[..data.len() - 1].to_vec(),
        [data.clone(), data.clone()].concat(),
        [data.clone(), vec![0]].concat(),
        compressed(&vec![0; size + 1]),
        compressed(&vec![0; size - 1]),
        compressed(&vec![0; size * 8]),
        compressed(&vec![5; size]),
    ] {
        assert!(check(&png_with(&IHDR, &invalid, None)).is_err());
    }
    for kind in [b"tEXt", b"acTL", b"IHDR", b"IEND", b"PLTE"] {
        assert!(check(&png_with(&IHDR, &data, Some(kind))).is_err());
    }
    for i in 8..13 {
        let mut header = IHDR;
        header[i] = 1;
        assert!(check(&png_with(&header, &data, None)).is_err());
    }
    for i in [0, 8, 29, png.len() - 13, png.len() - 1] {
        let mut broken = png.clone();
        broken[i] ^= 255;
        assert!(check(&broken).is_err());
    }
    assert!(check(&png[..png.len() - 12]).is_err());
    assert!(check(&[png, vec![0]].concat()).is_err());
}

fn pcm(n: usize) -> Vec<u8> {
    let mut wav = b"RIFF\0\0\0\0WAVEfmt \x10\0\0\0\x01\0\x02\0\x80\xbb\0\0\x00\xee\x02\0\x04\0\x10\0data\0\0\0\0".to_vec();
    wav[4..8].copy_from_slice(&((n + 36) as u32).to_le_bytes());
    wav[40..44].copy_from_slice(&(n as u32).to_le_bytes());
    wav.resize(44 + n, 0);
    wav
}

#[test]
fn only_canonical_stereo_pcm_up_to_five_seconds() {
    validate_wav(&pcm(4)).unwrap();
    validate_wav(&pcm(960000)).unwrap();
    for n in [0, 3, 6, 960004] {
        assert_eq!(validate_wav(&pcm(n)), Err(Invalid));
    }
    for i in 0..44 {
        let mut bytes = pcm(8);
        bytes[i] ^= 1;
        assert_eq!(validate_wav(&bytes), Err(Invalid), "byte {i}");
    }
    let mut bytes = pcm(8);
    bytes.push(0);
    assert!(validate_wav(&bytes).is_err());
    assert!(validate_wav(&bytes[..43]).is_err());
}

struct Installed {
    _dir: tempfile::TempDir,
    root: std::path::PathBuf,
    sums: String,
}

impl Installed {
    fn new(doc: &Value, image: &[u8], cue: &[u8]) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("approved");
        let bytes = fixture::package_of(&[
            (MANIFEST, br#"{"id":"paper-demo"}"#),
            (PACK, &serde_json::to_vec(doc).unwrap()),
            (TILES, image),
            ("decorations/paper/cues/first.wav", cue),
            ("decorations/paper/cues/second.wav", &pcm(8)),
        ]);
        let (path, digest) = fixture::write(dir.path(), "paper.flockplugin", &bytes);
        let sums = unpack(&path, &digest, &root).unwrap().sums;
        Self {
            _dir: dir,
            root,
            sums,
        }
    }

    fn load(&self, completion: bool) -> Result<ValidatedPack> {
        load(&self.root, &self.sums, "paper", "blue", completion)
    }
}

#[test]
fn serve_only_verified_originals_by_kind_and_reference() {
    let png = tiles();
    let wav = pcm(4);
    let files = Installed::new(&blue(), &png, &wav);
    let pack = files.load(false).unwrap();
    assert_eq!(pack.document(), &blue());
    assert_eq!(
        pack.resource(ResourceKind::Image, "tiles"),
        Some(png.as_slice())
    );
    assert!(pack.resource(ResourceKind::Cue, "first").is_none());
    assert!(pack.resource(ResourceKind::Image, "../tiles").is_none());
    let mut doc = blue();
    doc["completion"] = json!({"id":"pair","cues":["first","second"]});
    let files = Installed::new(&doc, &png, &wav);
    assert_eq!(files.load(false).err(), Some(Invalid));
    let pack = files.load(true).unwrap();
    assert_eq!(pack.document(), &doc);
    assert_eq!(
        pack.resource(ResourceKind::Cue, "first"),
        Some(wav.as_slice())
    );
    assert_eq!(
        pack.resource(ResourceKind::Cue, "second"),
        Some(pcm(8).as_slice())
    );
    assert!(pack.resource(ResourceKind::Image, "first").is_none());
    assert!(pack.resource(ResourceKind::Cue, "tiles").is_none());
    for bad in [
        json!([]),
        json!(["con"]),
        json!(["a", "a"]),
        json!(["a", "b", "c", "d", "e"]),
    ] {
        doc["completion"]["cues"] = bad;
        assert!(validate(&doc, "blue", true).is_err());
    }
}

#[test]
fn invalid_bytes_with_matching_hashes_fail_before_exposure() {
    let mut doc = blue();
    doc["completion"] = json!({"id":"pair","cues":["first","second"]});
    for (image, cue) in [(tiles(), pcm(7)), (b"<svg/>".to_vec(), pcm(4))] {
        let files = Installed::new(&doc, &image, &cue);
        assert_eq!(files.load(true).err(), Some(Invalid));
    }
    doc["completion"]["cues"] = json!(["absent"]);
    assert_eq!(
        Installed::new(&doc, &tiles(), &pcm(4)).load(true).err(),
        Some(Invalid)
    );
}

#[test]
fn pin_sums_reject_substitution_and_never_reopen_for_delivery() {
    let files = Installed::new(&blue(), &tiles(), &pcm(4));
    let pack = files.load(false).unwrap();
    for id in [
        "../blue",
        "con",
        "BLUE",
        "",
        "lpt9",
        "abcdefghijklmnopqrstuvwxyz1234567",
    ] {
        assert_eq!(
            load(Path::new(""), "", "paper", id, false).err(),
            Some(Invalid)
        );
    }
    let package = ApprovedPackage::open(&files.root, &files.sums).unwrap();
    assert!(package.read(TILES, 1).is_err());
    assert!(package
        .read(&TILES.to_uppercase(), IMAGE_LIMIT as u64)
        .is_err());
    assert!(package.read("../plugin.json", 100).is_err());
    drop(package);
    fs::write(files.root.join(TILES), b"changed").unwrap();
    assert_eq!(files.load(false).err(), Some(PackError::Tampered));
    assert_eq!(
        pack.resource(ResourceKind::Image, "tiles"),
        Some(tiles().as_slice())
    );
    fs::write(files.root.join(TILES), tiles()).unwrap();
    fs::write(files.root.join(SUMS), b"changed").unwrap();
    assert_eq!(files.load(false).err(), Some(PackError::Tampered));
}

#[test]
fn reject_aliases_and_links_even_when_content_matches() {
    let files = Installed::new(&blue(), &tiles(), &pcm(4));
    let image = files.root.join(TILES);
    let alias = image.with_file_name("Tiles.png");
    fs::rename(&image, &alias).unwrap();
    assert_eq!(files.load(false).err(), Some(PackError::Tampered));
    fs::rename(&alias, &image).unwrap();
    fs::hard_link(&image, files._dir.path().join("alias")).unwrap();
    assert_eq!(files.load(false).err(), Some(PackError::Tampered));
}

#[cfg(unix)]
#[test]
fn reject_linked_ancestors() {
    let files = Installed::new(&blue(), &tiles(), &pcm(4));
    let folder = files.root.join("decorations");
    let outside = files._dir.path().join("outside");
    fs::rename(&folder, &outside).unwrap();
    std::os::unix::fs::symlink(&outside, &folder).unwrap();
    assert_eq!(files.load(false).err(), Some(PackError::Tampered));
}

#[path = "responsive_tests.rs"]
mod responsive;
