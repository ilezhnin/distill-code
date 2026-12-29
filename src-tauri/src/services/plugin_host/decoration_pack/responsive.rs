use super::{array, choice, int, number, object, pair, require, Invalid, Result, Value, MAX_SCALE};

pub(super) const LAYER_ROWS: usize = 512;
pub(super) const PACK_ROWS: usize = 4096;
const LIMIT: f64 = 16384.;

fn condition(value: &Value, slot: Option<&str>) -> Result<()> {
    let when = object(
        value,
        &[
            "scheme",
            "view",
            "clear",
            "composer",
            "minPanelWidth",
            "maxPanelWidth",
            "minWidth",
            "maxWidth",
            "minHeight",
            "maxHeight",
            "minViewportWidth",
            "maxViewportWidth",
            "minViewportHeight",
            "maxViewportHeight",
        ],
    )?;
    choice(when.get("scheme"), &["light", "dark"])?;
    if when.contains_key("view") {
        require(slot.is_some_and(|s| s.starts_with("shell-")))?;
        choice(when.get("view"), &["home", "page", "chat"])?;
    }
    if let Some(clear) = when.get("clear") {
        require(slot == Some("shell-background") && clear.is_boolean())?;
    }
    if let Some(composer) = when.get("composer") {
        require(slot.is_none() && composer.is_boolean())?;
    }
    for (min, max, allowed) in [
        ("minWidth", "maxWidth", true),
        ("minHeight", "maxHeight", true),
        (
            "minPanelWidth",
            "maxPanelWidth",
            matches!(slot, Some("composer" | "composer-hang")),
        ),
        ("minViewportWidth", "maxViewportWidth", slot.is_some()),
        ("minViewportHeight", "maxViewportHeight", slot.is_some()),
    ] {
        if !allowed {
            require(!when.contains_key(min) && !when.contains_key(max))?;
            continue;
        }
        let lower = when
            .get(min)
            .map(|v| number(v, 0., LIMIT))
            .transpose()?
            .unwrap_or(0.);
        if let Some(upper) = when.get(max) {
            require(lower < number(upper, 0., LIMIT)?)?;
        }
    }
    Ok(())
}

#[test]
fn panel_width_and_composer_presence_are_local_to_their_slots() {
    use serde_json::json;

    let panel = json!({"minPanelWidth": 1, "maxPanelWidth": 1100});
    let foreground = json!({"composer": false});
    for slot in ["composer", "composer-hang"] {
        assert!(condition(&panel, Some(slot)).is_ok());
        assert!(condition(&foreground, Some(slot)).is_err());
        for invalid in [
            json!({"maxPanelWidth": 0}),
            json!({"minPanelWidth": 1, "maxPanelWidth": 1}),
            json!({"minPanelWidth": 16385}),
        ] {
            assert!(condition(&invalid, Some(slot)).is_err());
        }
    }
    assert!(condition(&panel, Some("avatar")).is_err());
    assert!(condition(&panel, None).is_err());
    assert!(condition(&foreground, None).is_ok());
    assert!(condition(&json!({"composer": 1}), None).is_err());
}

// The largest valid index is 511. A row sees only the already checked prefix.
fn index(value: &Value, len: usize) -> Result<usize> {
    let i = int(value, 0, (LAYER_ROWS - 1) as i32)? as usize;
    require(i < len)?;
    Ok(i)
}

fn row_range(row: &Value, slot: &str, previous: usize) -> Result<[f64; 2]> {
    object(row, &["range", "terms", "bias", "when"])?;
    let [lo, hi] = pair(&row["range"], -LIMIT, LIMIT)?;
    require(lo <= hi)?;
    if let Some(when) = row.get("when") {
        condition(when, Some(slot))?;
        require(lo <= 0. && hi >= 0.)?;
    }
    if let Some(bias) = row.get("bias") {
        number(bias, -LIMIT, LIMIT)?;
    }
    for term in array(&row["terms"], 0, 4)? {
        let term = array(term, 2, 2)?;
        match term[0].as_str() {
            Some(
                "width" | "height" | "viewportWidth" | "viewportHeight" | "insetLeft"
                | "availableWidth" | "availableHeight",
            ) => {}
            _ => {
                index(&term[0], previous)?;
            }
        }
        number(&term[1], -LIMIT, LIMIT)?;
    }
    Ok([lo, hi])
}

// Only the declared worst case matters at install time. Never evaluate rows
// against a particular window size or expand their dependencies.
pub(super) struct Layout<'a> {
    pub(super) slot: Option<&'a str>,
    magnitudes: Vec<f64>,
}

impl<'a> Layout<'a> {
    pub(super) fn parse(
        layer: &Value,
        slot: Option<&'a str>,
        remaining: &mut usize,
    ) -> Result<Self> {
        condition(&layer["when"], slot)?;
        let mut magnitudes = Vec::new();
        if let Some(layout) = layer.get("layout") {
            let drawing = slot.ok_or(Invalid)?;
            let rows = array(layout, 1, LAYER_ROWS)?;
            *remaining = remaining.checked_sub(rows.len()).ok_or(Invalid)?;
            magnitudes.reserve_exact(rows.len());
            for row in rows {
                let [lo, hi] = row_range(row, drawing, magnitudes.len())?;
                magnitudes.push(lo.abs().max(hi.abs()));
            }
        }
        Ok(Self { slot, magnitudes })
    }

    pub(super) fn bindings(&self, node: &Value) -> Result<Bindings> {
        if let Some(when) = node.get("when") {
            require(self.slot.is_some())?;
            condition(when, self.slot)?;
        }
        let mut bounds = Bindings::default();
        let Some(bind) = node.get("bind") else {
            return Ok(bounds);
        };
        let fields = bind.as_object().ok_or(Invalid)?;
        require(!fields.is_empty())?;
        for (target, value) in fields {
            if target == "above" {
                let gate = array(value, 2, 2)?;
                index(&gate[0], self.magnitudes.len())?;
                number(&gate[1], -LIMIT, LIMIT)?;
                continue;
            }
            let magnitude = self.magnitudes[index(value, self.magnitudes.len())?];
            require(magnitude <= 8192.)?;
            match target.as_str() {
                "x" | "y" | "pivotX" | "pivotY" => {}
                "sx" if magnitude <= MAX_SCALE => bounds.sx = Some(magnitude),
                "sy" if magnitude <= MAX_SCALE => bounds.sy = Some(magnitude),
                "txGain" => bounds.tx_gain = Some(magnitude),
                "tyGain" => bounds.ty_gain = Some(magnitude),
                _ => return Err(Invalid),
            }
        }
        Ok(bounds)
    }
}

#[derive(Default)]
pub(super) struct Bindings {
    pub(super) sx: Option<f64>,
    pub(super) sy: Option<f64>,
    tx_gain: Option<f64>,
    ty_gain: Option<f64>,
}

impl Bindings {
    pub(super) fn channel(&self, field: &str, value: &Value) -> Result<f64> {
        let v = super::channel(field, value)?;
        match field {
            "sx" => require(self.sx.is_none())?,
            "sy" => require(self.sy.is_none())?,
            "tx" => require(v.abs() * self.tx_gain.unwrap_or(1.) <= 8192.)?,
            "ty" => require(v.abs() * self.ty_gain.unwrap_or(1.) <= 8192.)?,
            _ => {}
        }
        Ok(v)
    }
}
