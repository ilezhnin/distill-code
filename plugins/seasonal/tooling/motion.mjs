import assert from "node:assert/strict";

export const individual = {
  x: "tx",
  y: "ty",
  turn: "angle",
  sx: "sx",
  sy: "sy",
  opacity: "opacity",
};

// Preserve CSS multiplication order. A lone translateY follows individual
// rotation and scale. Leading translate(x,y) moves in the parent's axes.
const transforms = new Map([
  ["rotate", ["angle"]],
  ["rotate,rotateY", ["angle", "turnY"]],
  ["rotateX,rotateY,rotateX", ["tiltX", "turnY", "innerX"]],
  ["rotateX", ["tiltX"]],
  ["rotateY", ["turnY"]],
  ["rotate,scaleX", ["angle", "sx"]],
  ["rotate,scaleX,scaleY", ["angle", "sx", "sy"]],
  ["skewX,scaleX", ["skewX", "sx"]],
  ["skewX,scaleY", ["skewX", "sy"]],
  ["translateX", ["tx"]],
  ["translateY", ["dy"]],
  ["translateX,translateY", ["tx", "ty"]],
  ["translateX,translateY,rotate", ["tx", "ty", "angle"]],
  ["translateX,translateY,skewX", ["tx", "ty", "skewX"]],
  ["translateX,translateY,scaleX", ["tx", "ty", "sx"]],
  ["translateX,translateY,scaleX,scaleY", ["tx", "ty", "sx", "sy"]],
  ["scaleX", ["sx"]],
  ["scaleY", ["sy"]],
  ["scaleX,scaleY", ["sx", "sy"]],
]);

function ms(value, where) {
  assert(Number.isFinite(value), `${where} Non-finite time`);
  return Math.sign(value) * Math.round(Math.abs(value)) || 0;
}

export function mapTrack(t, where) {
  const { fields, duration, delay, fill, loop, direction, keys } = t;
  assert(
    direction === undefined ||
      ["normal", "reverse", "alternate", "alternate-reverse"].includes(
        direction,
      ),
    `${where} unsupported direction`,
  );
  assert(
    ["none", "backwards", "forwards", "both", "auto"].includes(fill) &&
      (delay <= 0 || ["backwards", "both"].includes(fill)) &&
      (loop || ["forwards", "both"].includes(fill)),
    `${where} unsupported fill`,
  );
  const list = fields.filter((f) => !Object.hasOwn(individual, f));
  const ops = transforms.get(list.join(","));
  assert(!list.length || ops, `${where} unsupported transform list ${list}`);
  assert(
    !list.length ||
      list[0] === "translateY" ||
      !fields.some((f) => ["turn", "sx", "sy"].includes(f)),
    `${where} incompatible individual and list transforms`,
  );
  let index = 0;
  const mapped = fields.map((f) =>
    Object.hasOwn(individual, f) ? individual[f] : ops[index++],
  );
  assert(
    mapped.length && new Set(mapped).size === mapped.length,
    `${where} missing or overlapping channels`,
  );
  return {
    fields: mapped,
    durationMs: ms(duration, where),
    delayMs: ms(delay, where),
    loop,
    direction,
    keys,
  };
}
