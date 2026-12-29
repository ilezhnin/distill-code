import { fileURLToPath } from "node:url";
import { build } from "vite";
export const occasions = [
  "saint-patrick",
  "sakura",
  "spring-festival",
  "summer-solstice",
];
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
      cssMinify: false,
      lib: {
        entry: fileURLToPath(new URL("./stage.tsx", import.meta.url)),
        formats: ["iife"],
        name: "Stage",
        fileName: "stage",
      },
    },
  });
  const { output } = Array.isArray(result) ? result[0] : result;
  const css = output.find((f) => f.fileName.endsWith(".css")).source;
  const code = output.find((f) => f.type === "chunk").code;
  return async (id, scheme, boxes, density = 3, combined = false) => {
    const page = await browser.newPage({
      offline: true,
      deviceScaleFactor: density,
      viewport: { width: boxes ? 960 : 512, height: 720 },
    });
    await page.setContent(`<!doctype html><html data-theme="${scheme}"><style>${css}
body{margin:0;--app-sidebar-outer-width:430px}
section{position:relative;overflow:clip;width:2300px;height:1300px}
#strip{width:430px;height:300px}
.kit-piece,.kit-corner-piece{transition:none}
.seasonal-scene{position:relative;width:360px;height:34px;overflow:hidden}
</style><body class="seasonal-layer"></body></html>`);
    await page.addScriptTag({ content: code });
    const info = await page.evaluate(
      (args) => window.Stage.render(...args),
      [id, boxes, combined],
    );
    return { page, ...info };
  };
}
