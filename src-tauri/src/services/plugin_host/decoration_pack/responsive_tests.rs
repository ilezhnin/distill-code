use super::*;

const MINI: &str = r#"{
  "format":"DecorationPack/1","id":"mini",
  "images":[{"id":"tile","width":1,"height":1}],
  "curves":["linear"],"scenes":[],"completion":null,
  "slots":[
    {"slot":"chat-background","layers":[{
      "when":{"minWidth":960},"width":1,"height":1,"fit":"fixed","anchor":[0,0],
      "layout":[
        {"range":[0,8192],"bias":-154.8,"terms":[["width",0.18]]},
        {"range":[0,8192],"terms":[[0,1],["height",-0.216]]},
        {"range":[0,8192],"terms":[[0,1],[1,-1]]},
        {"range":[-8192,0],"terms":[[2,-0.5]]},
        {"range":[-10,10],"bias":1,"terms":[[2,-0.01]]}
      ],
      "root":{"kind":"group","x":0,"y":0,"when":{"minHeight":40},
        "base":{"ux":0.5,"tx":0.25},"bind":{"x":3,"txGain":2},
        "tracks":[{"fields":["tx"],"durationMs":1000,"delayMs":0,"loop":true,
                   "keys":[[0,0,0],[1,0,1]]}],
        "children":[{"kind":"image","image":"tile","source":[0,0,1,1],
          "width":1,"height":1,"x":0,"y":0,"bind":{"pivotY":3,"sx":4}}]}
    }]},
    {"slot":"shell-background","layers":[{
      "when":{"view":"home"},"width":1,"height":1,"fit":"fixed","anchor":[0,0],
      "layout":[
        {"range":[0,8192],"terms":[["insetLeft",1]]},
        {"range":[0,122],"when":{"clear":true,"minHeight":980,"maxWidth":1600},
         "bias":720,"terms":[["width",-0.45]]},
        {"range":[0,1],"bias":-1.0787878787878789,
         "terms":[["availableWidth",0.0015151515151515152],[1,0.0030303030303030303]]}
      ],
      "root":{"kind":"image","image":"tile","source":[0,0,1,1],"width":330,"height":1,
              "x":0,"y":0,"bind":{"x":0,"sx":2,"above":[2,0.29]}}
    }]},
    {"slot":"shell-corner","layers":[{
      "when":{"view":"chat"},"width":430,"height":150,"fit":"fixed","anchor":[0,1],
      "root":{"kind":"image","image":"tile","source":[0,0,1,1],"width":1,"height":1,
              "x":0,"y":0,"when":{"maxViewportWidth":1540}}
    }]}
  ]
}"#;

fn mini() -> Value {
    raw::parse(MINI.as_bytes()).unwrap()
}

fn load_mini(bytes: &[u8]) -> Result<ValidatedPack> {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("approved");
    let mut header = IHDR;
    header[3] = 1;
    header[7] = 1;
    let png = png_with(&header, &compressed(&[0, 255, 255, 255, 255]), None);
    let archive = fixture::package_of(&[
        (MANIFEST, br#"{"id":"paper-demo"}"#),
        ("decorations/paper/packs/mini.json", bytes),
        ("decorations/paper/images/tile.png", &png),
    ]);
    let (path, digest) = fixture::write(dir.path(), "paper.flockplugin", &archive);
    let sums = unpack(&path, &digest, &root).unwrap().sums;
    load(&root, &sums, "paper", "mini", false)
}

#[test]
fn shared_fixture_survives_verified_load() {
    let pack = load_mini(MINI.as_bytes()).unwrap();
    assert_eq!(pack.document(), &mini());
    assert_eq!(pack.images.len(), 1);
    assert!(pack.resource(ResourceKind::Image, "tile").is_some());
}

#[track_caller]
fn expect_mini(doc: &Value, valid: bool) {
    assert_eq!(validate(doc, "mini", false).is_ok(), valid, "typed");
    let result = load_mini(&serde_json::to_vec(doc).unwrap());
    if valid {
        assert_eq!(result.unwrap().document(), doc);
    } else {
        assert_eq!(result.err(), Some(Invalid), "verified package");
    }
}

#[test]
fn closed_rows_and_backward_references_even_when_unused() {
    let mut doc = mini();
    let rows = &mut doc["slots"][0]["layers"][0]["layout"];
    rows.as_array_mut().unwrap().push(json!({
        "range":[-16384,16384], "bias":-16384,
        "terms":[["viewportWidth",-16384],["viewportHeight",16384],["availableHeight",1],[4,1]]
    }));
    expect_mini(&doc, true);
    for row in [
        Value::Null,
        json!({"range":[0,0]}),
        json!({"terms":[]}),
        json!({"range":[0,1,2],"terms":[]}),
        json!({"range":[1,0],"terms":[]}),
        json!({"range":[-16384.1,0],"terms":[]}),
        json!({"range":[0,16385],"terms":[]}),
        json!({"range":[1,2],"terms":[],"when":{}}),
        json!({"range":[-2,-1],"terms":[],"when":{"scheme":"light"}}),
        json!({"range":[0,0],"terms":[],"when":null}),
        json!({"range":[0,0],"terms":[],"bias":16385}),
        json!({"range":[0,0],"terms":[],"bias":"1px"}),
        json!({"range":[0,0],"terms":[],"extra":true}),
        json!({"range":[0,0],"terms":[[0,1],[0,1],[0,1],[0,1],[0,1]]}),
    ] {
        doc["slots"][0]["layers"][0]["layout"][5] = row;
        expect_mini(&doc, false);
    }
    doc["slots"][0]["layers"][0]["layout"][5] = json!({"range":[0,0],"terms":[[4,1]]});
    for term in [
        json!([0]),
        json!([0, 1, 2]),
        json!([0, 16385]),
        json!([0, -16385]),
        json!([0, "1"]),
        json!([-1, 1]),
        json!([0.5, 1]),
        json!(["0", 1]),
        json!([5, 1]),
        json!([6, 1]),
        json!([null, 1]),
        json!([true, 1]),
        json!([9007199254740992_u64, 1]),
        json!(["width.px", 1]),
        json!([{"range":[0,1],"terms":[]},1]),
    ] {
        doc["slots"][0]["layers"][0]["layout"][5]["terms"][0] = term;
        expect_mini(&doc, false);
    }
    for bad in [Value::Null, json!([]), json!({})] {
        let mut doc = mini();
        // This layer has no bindings, so rejection cannot be due to a dangling reference.
        doc["slots"][2]["layers"][0]["layout"] = bad;
        expect_mini(&doc, false);
    }
}

#[test]
fn raw_duplicate_and_overflow_checks_reach_bindings_and_terms() {
    for (before, after) in [
        (r#""x":3"#, r#""x":3,"\u0078":3"#),
        (r#""terms":"#, r#""t\u0065rms":[],"terms":"#),
        ("0.18", "1e999"),
    ] {
        let bad = MINI.replacen(before, after, 1);
        assert_ne!(bad, MINI);
        assert_eq!(raw::parse(bad.as_bytes()), Err(Invalid));
        assert_eq!(load_mini(bad.as_bytes()).err(), Some(Invalid));
    }
}

#[test]
fn charge_rows_at_both_boundaries_and_allow_the_last_local_index() {
    let mut doc = mini();
    let mut layer = doc["slots"][0]["layers"][0].clone();
    let row = json!({"range":[0,0],"terms":[]});
    layer["layout"]
        .as_array_mut()
        .unwrap()
        .resize(512, row.clone());
    layer["root"]["bind"]["y"] = json!(511);
    doc["slots"] = json!([{"slot":"chat-background","layers":vec![layer.clone();8]}]);
    expect_mini(&doc, true);

    let mut extra = layer.clone();
    extra["layout"] = json!([row]);
    extra["root"] = mini()["slots"][2]["layers"][0]["root"].clone();
    doc["slots"]
        .as_array_mut()
        .unwrap()
        .push(json!({"slot":"shell-background","layers":[extra]}));
    assert_eq!(raw::parse(&serde_json::to_vec(&doc).unwrap()), Err(Invalid));
    expect_mini(&doc, false);

    layer["layout"].as_array_mut().unwrap().push(row);
    doc["slots"] = json!([{"slot":"chat-background","layers":[layer]}]);
    assert_eq!(raw::parse(&serde_json::to_vec(&doc).unwrap()), Err(Invalid));
    expect_mini(&doc, false);

    // Every term counts, even when all four read the same prior cell.
    let mut layer = mini()["slots"][0]["layers"][0].clone();
    layer["layout"] = Value::Array(
        (0..512)
            .map(|i| {
                let source = if i == 0 {
                    json!("height")
                } else {
                    json!(i - 1)
                };
                json!({"range":[0,1],"terms":vec![json!([source,1]);4]})
            })
            .collect(),
    );
    layer["root"]["bind"]["x"] = json!(511);
    doc["slots"] = json!([{"slot":"chat-background","layers":vec![layer;8]}]);
    expect_mini(&doc, true);
}

#[test]
fn conditions_share_slot_rules_on_layers_nodes_and_rows() {
    for path in [
        "/slots/1/layers/0",
        "/slots/1/layers/0/root",
        "/slots/1/layers/0/layout/0",
    ] {
        let mut doc = mini();
        doc.pointer_mut(path).unwrap()["when"] = json!({
            "view":"page","clear":false,"scheme":"dark",
            "minViewportWidth":0,"maxViewportWidth":16384,
            "minViewportHeight":600,"maxViewportHeight":800
        });
        expect_mini(&doc, true);
        for bad in [
            Value::Null,
            json!({"clear":1}),
            json!({"clear":null}),
            json!({"minViewportWidth":12,"maxViewportWidth":12}),
            json!({"minViewportHeight":800,"maxViewportHeight":600}),
            json!({"maxViewportHeight":0}),
            json!({"minViewportHeight":-1}),
            json!({"maxViewportWidth":16385}),
            json!({"minViewportWidth":"0"}),
            json!({"view":"other"}),
            json!({"unknown":1}),
        ] {
            doc.pointer_mut(path).unwrap()["when"] = bad;
            expect_mini(&doc, false);
        }
    }
    for path in [
        "/slots/0/layers/0",
        "/slots/0/layers/0/root",
        "/slots/0/layers/0/layout/0",
    ] {
        for bad in [json!({"clear":true}), json!({"view":"chat"})] {
            let mut doc = mini();
            doc.pointer_mut(path).unwrap()["when"] = bad;
            expect_mini(&doc, false);
        }
    }
    let mut doc = mini();
    doc["slots"][2]["layers"][0]["root"]["when"] =
        json!({"minViewportHeight":600,"maxViewportHeight":800});
    expect_mini(&doc, true);
    doc["slots"][2]["layers"][0]["fit"] = json!("stretch");
    expect_mini(&doc, false);
    for (path, key, value) in [
        (
            "/scenes/0/layers/0",
            "when",
            json!({"maxViewportWidth":100}),
        ),
        (
            "/scenes/0/layers/0",
            "layout",
            json!([{"range":[0,0],"terms":[]}]),
        ),
        ("/scenes/0/layers/0/root", "when", json!({})),
        ("/scenes/0/layers/0/root", "bind", json!({"x":0})),
        ("/slots/2", "layout", json!([{"range":[0,0],"terms":[]}])),
    ] {
        let mut doc = blue();
        doc.pointer_mut(path).unwrap()[key] = value;
        assert_eq!(check(&doc), Err(Invalid), "{path}/{key}");
    }
}

#[test]
fn bindings_are_closed_local_and_checked_in_hidden_subtrees() {
    let mut doc = mini();
    let home = &mut doc["slots"][1]["layers"][0];
    home["layout"][2] = json!({"range":[0,1],"bias":0.29,"terms":[]});
    expect_mini(&doc, true);
    doc["slots"][1]["layers"][0]["layout"][2]["bias"] = json!(0.290001);
    expect_mini(&doc, true);
    for bad in [
        Value::Null,
        json!({}),
        json!({"skewX":0}),
        json!({"x":"0"}),
        json!({"x":-1}),
        json!({"x":0.5}),
        json!({"x":3}),
        json!({"x":"calc(100% - 1px)"}),
        json!({"above":[3,0]}),
        json!({"above":[0,16385]}),
        json!({"above":[0,-16385]}),
        json!({"above":[0]}),
        json!({"above":[0,0,0]}),
        json!({"above":[0,false]}),
    ] {
        doc["slots"][1]["layers"][0]["root"]["bind"] = bad;
        expect_mini(&doc, false);
    }
    let mut doc = mini();
    doc["slots"][2]["layers"][0]["root"]["bind"] = json!({"x":0});
    expect_mini(&doc, false);

    let mut doc = mini();
    doc["slots"][0]["layers"][0]["root"]["bind"]["above"] = json!([0, 16384]);
    for (field, value) in [
        ("x", json!(8193)),
        ("pivot", json!([0, -8193])),
        ("image", json!("absent")),
        ("source", json!([0, 0, 2, 1])),
        ("bind", json!({"sx":5})),
    ] {
        let mut bad = doc.clone();
        bad["slots"][0]["layers"][0]["root"]["children"][0][field] = value;
        expect_mini(&bad, false);
    }
    for target in ["x", "y", "pivotX", "pivotY", "txGain", "tyGain", "sx", "sy"] {
        let mut case = doc.clone();
        let limit = if matches!(target, "sx" | "sy") {
            10.
        } else {
            8192.
        };
        case["slots"][0]["layers"][0]["root"]["children"][0]["bind"] = json!({(target):4});
        for (range, valid) in [
            (json!([-limit, limit]), true),
            (json!([-limit, limit + 0.001]), false),
            (json!([-limit - 1., limit]), false),
            (json!([0, limit + 1.]), false),
        ] {
            case["slots"][0]["layers"][0]["layout"][4]["range"] = range;
            expect_mini(&case, valid);
        }
    }
    doc["slots"][0]["layers"][0]["layout"][0]["range"] = json!([-16384, 16384]);
    expect_mini(&doc, true); // An above gate compares without writing a channel.
}

#[test]
fn images_in_gated_nodes_count_toward_reference_and_pixel_limits() {
    let mut doc = mini();
    let mut layer = doc["slots"][0]["layers"][0].clone();
    let picture = layer["root"]["children"][0].clone();
    layer["root"]["bind"]["above"] = json!([0, 16384]);
    let mut images = Vec::new();
    let mut children = Vec::new();
    for id in ["first", "second", "third"] {
        images.push(json!({"id":id,"width":4096,"height":2048}));
        let mut child = picture.clone();
        child["image"] = json!(id);
        children.push(child);
    }
    layer["root"]["children"] = Value::Array(children);
    doc["slots"] = json!([{"slot":"chat-background","layers":[layer]}]);
    doc["images"] = Value::Array(images);
    // Check declarations before decoding. Three full images reach 25,165,824 pixels.
    let check_images = |v: &Value| {
        let parsed = raw::parse(&serde_json::to_vec(v).unwrap()).unwrap();
        validate(&parsed, "mini", false).map(|r| r.images.len())
    };
    assert_eq!(check_images(&doc), Ok(3));
    doc["images"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"tile","width":1,"height":1}));
    doc["slots"][0]["layers"][0]["root"]["children"]
        .as_array_mut()
        .unwrap()
        .push(picture);
    assert_eq!(check_images(&doc), Err(Invalid));
    doc["images"][2]["height"] = json!(2047);
    assert_eq!(check_images(&doc), Ok(4));
    doc["slots"][0]["layers"][0]["root"]["children"][3]["image"] = json!("first");
    assert_eq!(check_images(&doc), Err(Invalid));
}

#[test]
fn gains_check_absolute_base_and_every_key_without_relaxing_channel_limits() {
    for (axis, gain) in [("tx", "txGain"), ("ty", "tyGain")] {
        let mut doc = mini();
        let root = &mut doc["slots"][0]["layers"][0]["root"];
        root["bind"] = json!({(gain):2});
        root["base"] = json!({(axis):1});
        root["tracks"][0]["fields"] = json!([axis]);
        expect_mini(&doc, true);
        doc["slots"][0]["layers"][0]["root"]["base"][axis] = json!(1.001);
        expect_mini(&doc, false);
        doc["slots"][0]["layers"][0]["root"]["base"][axis] = json!(-1);
        for k in [0, 1] {
            let mut bad = doc.clone();
            bad["slots"][0]["layers"][0]["root"]["tracks"][0]["keys"][k][2] = json!(1.001);
            expect_mini(&bad, false);
        }
        doc["slots"][0]["layers"][0]["layout"][2]["range"] = json!([-8192, 0]);
        expect_mini(&doc, true);
        doc["slots"][0]["layers"][0]["root"]["tracks"][0]["keys"][0][2] = json!(-1.001);
        expect_mini(&doc, false);
        doc["slots"][0]["layers"][0]["layout"][2]["range"] = json!([0, 0]);
        doc["slots"][0]["layers"][0]["root"]["tracks"][0]["keys"][0][2] = json!(8193);
        expect_mini(&doc, false);
    }
}

#[test]
fn scale_bindings_keep_exclusive_writers_and_worst_case_branch_limits() {
    for axis in ["sx", "sy"] {
        let mut doc = mini();
        let layer = &mut doc["slots"][0]["layers"][0];
        layer["layout"][4]["range"] = json!([-8, 8]);
        let root = &mut layer["root"];
        root["bind"] = json!({(axis):4});
        root["when"] = json!({"minHeight":40});
        root["children"][0]["when"] = json!({"maxHeight":40});
        root["children"][0]["bind"] = json!({"pivotX":3});
        root["children"][0]["base"] = json!({(axis):8});
        expect_mini(&doc, true);

        let mut bad = doc.clone();
        bad["slots"][0]["layers"][0]["root"]["base"][axis] = json!(1);
        expect_mini(&bad, false);
        let mut bad = doc.clone();
        bad["slots"][0]["layers"][0]["root"]["tracks"][0]["fields"] = json!([axis]);
        expect_mini(&bad, false);
        let mut bad = doc.clone();
        bad["slots"][0]["layers"][0]["root"]["base"]["skewX"] = json!(1);
        expect_mini(&bad, false);

        doc["slots"][0]["layers"][0]["layout"][4]["range"] = json!([-10, 0]);
        doc["slots"][0]["layers"][0]["root"]["children"][0]["base"][axis] = json!(7);
        expect_mini(&doc, false);
        doc["curves"][0] = json!([[0, 0], [0.5, 2], [1, 1]]);
        let child = &mut doc["slots"][0]["layers"][0]["root"]["children"][0];
        child["base"] = json!({});
        child["tracks"] = json!([{
            "fields":[axis],"durationMs":1000,"delayMs":0,"loop":true,
            "keys":[[0,0,1],[1,0,6]]
        }]);
        doc["slots"][0]["layers"][0]["layout"][4]["range"] = json!([-6, 6]);
        expect_mini(&doc, true);
        doc["slots"][0]["layers"][0]["layout"][4]["range"] = json!([-7, 7]);
        expect_mini(&doc, false);
    }
}
