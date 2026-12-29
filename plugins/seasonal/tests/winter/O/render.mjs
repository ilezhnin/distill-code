// Browser-side comparison helpers. Give the unmodified source its normal
// containers and guards. Only the reference page has access to theme CSS.
export function arrange({ boxes, card }) {
  let y = 0;
  for (const box of boxes) {
    const inner = document.getElementById(box.id);
    const guard = inner.parentElement;
    const { height, width, slot } = box;
    const panel = slot === "sidebar-rim" || slot === "chat-rim";
    box.h = panel ? 18 : slot === "composer" ? 26 : height;
    box.top = panel ? 10 : box.h - height;
    box.y = y;
    y += box.h;
    Object.assign(guard.style, {
      position: "absolute",
      left: 0,
      top: `${y - box.h}px`,
      height: `${box.h}px`,
      overflow: "clip",
    });
    inner.style.top = `${box.top}px`;
    if (slot === "sidebar-rim") {
      guard.style.maskImage = getComputedStyle(inner).maskImage;
      inner.style.maskImage = "none";
    }
    if (slot === "toast-card") {
      // Recreate C7 with the exported numeric colors over transparency.
      const gradient = (angle, [l, c, h, a], stops) =>
        "linear-gradient(" +
        angle +
        "deg," +
        stops
          .map(
            ([at, k]) =>
              "oklch(" +
              l +
              " " +
              c +
              " " +
              h +
              " / " +
              a * k +
              ") " +
              at +
              "%",
          )
          .join(",") +
        ")";
      const tile = document.createElement("div");
      const line = document.createElement("div");
      inner.style.borderRadius = "12px";
      Object.assign(tile.style, {
        position: "absolute",
        left: `${width}px`,
        top: `${box.y}px`,
        width: `${width}px`,
        height: `${height}px`,
        borderRadius: "12px",
        background: gradient(100, card.tint, [
          [0, 1],
          [14, 0.62],
          [32, 0.26],
          [50, 0.07],
          [68, 0],
        ]),
      });
      Object.assign(line.style, {
        position: "absolute",
        inset: 0,
        borderRadius: "inherit",
        padding: "1px",
        mask: "linear-gradient(black 0 0) content-box exclude, linear-gradient(black 0 0)",
        background: gradient(96, card.line, [
          [0, 1],
          [16, 0.7],
          [40, 0.26],
          [72, 0],
        ]),
      });
      document.body.append(tile);
      tile.append(line);
    }
  }
  return boxes;
}

// Reuse the pack-format canvas evaluator for all node poses and compositing.
// Its fixed test slot becomes a viewport for one fitted layer at a time.
export async function install({ pack, images, palette, boxes }) {
  const viewport = { when: { scheme: palette } };
  await window.player({
    pack: { ...pack, slots: [{ slot: "toast-rim", layers: [viewport] }] },
    images,
    palette,
  });
  const paint = window.frame;
  const canvas = (w, h) =>
    Object.assign(document.createElement("canvas"), {
      width: w * 3,
      height: h * 3,
    });
  const frames = new Map();
  function render({ slot, width, height, h, top }, ms) {
    const output = canvas(width, h);
    const layers = pack.slots.find((s) => s.slot === slot).layers;
    for (const {
      when,
      width: w,
      height: b,
      anchor,
      fit,
      root,
      edgeFade,
    } of layers) {
      if (
        when.scheme !== palette ||
        width < (when.minWidth ?? 0) ||
        width >= (when.maxWidth ?? Infinity)
      )
        continue;
      if (!["fixed", "contain"].includes(fit)) throw Error("Unexpected fit");
      const scale = fit === "fixed" ? 1 : Math.min(width / w, height / b);
      Object.assign(viewport, {
        width,
        height: h,
        root: {
          kind: "group",
          x: anchor[0] * (width - scale * w),
          y: top + anchor[1] * (height - scale * b),
          base: { sx: scale, sy: scale },
          children: [root],
        },
      });
      const layer = paint("rim", ms, 3, 1);
      if (edgeFade && width < edgeFade.belowWidth) {
        const fade =
          edgeFade.mode === "shrink"
            ? Math.min(edgeFade.rightPx, edgeFade.belowWidth - width)
            : edgeFade.rightPx;
        const ctx = layer.getContext("2d");
        ctx.resetTransform();
        const mask = ctx.createLinearGradient(
          (width - fade) * 3,
          0,
          width * 3,
          0,
        );
        mask.addColorStop(0, "black");
        mask.addColorStop(1, "transparent");
        ctx.globalCompositeOperation = "destination-in";
        ctx.fillStyle = mask;
        ctx.fillRect(0, 0, layer.width, layer.height);
      }
      output.getContext("2d").drawImage(layer, 0, 0);
    }
    return output;
  }
  window.frame = (name, ms) => frames.get(`${name}@${ms}`);
  window.rows = async (src, ms, preview) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const rows = [];
    for (const box of boxes) {
      const { slot, width, h, y, id } = box;
      const crop = (from, x, top, w) => {
        const tmp = canvas(w, h);
        tmp.getContext("2d").drawImage(from, -3 * x, -3 * top);
        return tmp;
      };
      const result =
        slot === "toast-card" ? crop(image, width, y, width) : render(box, ms);
      const save = (name, x, w) => {
        frames.set(`${name}@${ms}`, crop(result, x, 0, w));
        rows.push({ name, ms, h, w, src: crop(image, x, y, w).toDataURL() });
      };
      if (preview && width > 430) {
        save(`${id} left`, 0, 430);
        if (slot !== "chat-hang")
          save(
            `${id} right`,
            width - 430 - (slot === "chat-rim" ? 378 : 0),
            430,
          );
      } else save(id, 0, width);
    }
    return rows;
  };
}
