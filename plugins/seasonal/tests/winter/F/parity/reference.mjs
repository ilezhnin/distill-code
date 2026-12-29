// Keep the sidebar allocation separate from the window's media queries.
export async function capture(page, cdp, frame) {
  const { width, height, scale, ms, windowWidth } = frame;
  await page.emulateMedia({
    reducedMotion: ms === null ? "reduce" : "no-preference",
  });
  await page.setViewportSize({ width: windowWidth ?? width, height });
  await page.evaluate(({ view, width, height, intensity, ms }) => {
    document.body.style.setProperty("--seasonal-intensity", intensity);
    document.body.style.setProperty(
      "--app-sidebar-outer-width",
      `${view === "strip" ? width : 212}px`,
    );
    for (const el of document.querySelectorAll("section")) {
      Object.assign(el.style, {
        display: el.id === (view === "page" ? "home" : view) ? "block" : "none",
        width: `${width}px`,
        height: `${height}px`,
      });
    }
    document.getElementById("home").dataset.seasonalShell =
      view === "page" ? "page" : "home";
    for (const anim of document.getAnimations()) {
      anim.pause();
      anim.currentTime = ms ?? 0;
    }
  }, frame);
  await cdp.send("Emulation.setDefaultBackgroundColorOverride", {
    color: { r: 0, g: 0, b: 0, a: 0 },
  });
  const ref = await cdp.send("Page.captureScreenshot", {
    format: "png",
    clip: { x: 0, y: 0, width, height, scale },
  });
  return `data:image/png;base64,${ref.data}`;
}
