// Runs only in the offline authoring page, before paper.collect moves the SVGs.
export function prepare(boxes) {
  const style = (el) => getComputedStyle(el);
  const tint = document.querySelector(".kit-tint");
  function color(name) {
    const value = style(tint).getPropertyValue(name).trim();
    const match =
      /^oklch\(([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)\s*\/\s*([\d.]+)\)$/.exec(
        value,
      );
    if (!match) throw Error(`${name} unsupported card color ${value}`);
    const [, l, percent, c, h, a] = match;
    return [Number(l) / (percent ? 100 : 1), Number(c), Number(h), Number(a)];
  }
  const card = { tint: color("--tint"), line: color("--line") };
  tint.closest("[data-seasonal-slot]").remove();
  for (const { id, side, slot } of boxes) {
    const el = document.getElementById(id);
    if (!el) throw Error(`Missing ${id}`);
    if (side) {
      // Separate fixed ends. Keep actual CSS layout including the chat reserve.
      for (const stand of el.querySelectorAll(".kit-stand")) {
        if (stand.matches(".kit-answer") !== (side === "right")) stand.remove();
        else if (!stand.children.length) stand.remove();
        else if (style(stand).display === "none")
          throw Error(`${id} hidden stand`);
      }
      if (!el.querySelector(".kit-stand") || el.querySelector(".kit-run"))
        throw Error(`${id} unsupported rim`);
      for (const rim of el.querySelectorAll(".kit-rim")) {
        if (!rim.children.length) rim.parentElement.remove();
      }
    }
    // Atlas packing removes query containers. Resolve the authored choices now.
    for (const part of el.querySelectorAll(
      ".christmas-lamplight, .christmas-lamplet",
    )) {
      if (style(part).display === "none") part.remove();
    }
    if (slot === "avatar") {
      const mat = el.querySelector(".kit-mat > svg");
      const { width, height } = style(mat);
      mat.style.setProperty(
        "--kit-edge",
        style(mat).getPropertyValue("--kit-edge"),
      );
      // The large mat's scaled shadow extends far beyond its own square.
      // Clip at the source mount before packing it next to a different tile.
      Object.assign(mat.style, { width, height, overflow: "hidden" });
    }
  }
  // CSS threads are solid rectangles. Rasterize each with its actual ink
  // and keep it inside the hanging pivot, in front of the snow.
  for (const thread of document.querySelectorAll(".kit-thread")) {
    const { width, height, backgroundColor, opacity, top, left } =
      style(thread);
    if (
      width !== "1px" ||
      thread.children.length ||
      style(thread).backgroundImage !== "none"
    )
      throw Error("Unsupported .kit-thread");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    Object.assign(svg.style, {
      position: "absolute",
      width,
      height,
      top,
      left,
      opacity,
    });
    const rect = document.createElementNS(svg.namespaceURI, "rect");
    rect.setAttribute("width", width);
    rect.setAttribute("height", height);
    rect.setAttribute("fill", backgroundColor);
    svg.append(rect);
    thread.replaceWith(svg);
  }

  return card;
}
