import { fileURLToPath } from "node:url";
import { build } from "vite";

export async function studio(browser) {
  const result = await build({
    root: fileURLToPath(new URL("../../../authoring/", import.meta.url)),
    configFile: false,
    publicDir: false,
    envFile: false,
    logLevel: "error",
    define: { "process.env.NODE_ENV": '"production"' },
    build: {
      write: false,
      minify: false,
      cssMinify: false,
      lib: {
        entry: fileURLToPath(new URL("stage.tsx", import.meta.url)),
        name: "WinterScenes",
        formats: ["iife"],
        fileName: "scenes",
      },
    },
  });
  const { output } = Array.isArray(result) ? result[0] : result;
  const css = output.find((item) => item.fileName.endsWith(".css")).source;
  const { code } = output.find((item) => item.type === "chunk");

  return async (scheme, deviceScaleFactor, width = 360, intensity = 1) => {
    const page = await browser.newPage({
      offline: true,
      deviceScaleFactor,
      viewport: { width, height: 200 },
    });
    try {
      await page.setContent(`<!doctype html><html data-theme="${scheme}"><style>
        ${css}
        body { margin:0; --seasonal-intensity:${intensity} }
        .seasonal-scene { position:relative; overflow:hidden; height:34px }
      </style><body class="seasonal-layer"></body></html>`);
      await page.addScriptTag({ content: code });
      const source = await page.evaluate(
        (i) => window.WinterScenes.draw(i),
        intensity,
      );
      return { page, ...source };
    } catch (error) {
      await page.close();
      throw error;
    }
  };
}
