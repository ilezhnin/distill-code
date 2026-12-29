import { join } from "node:path";
import { build, normalizePath } from "vite";

// Use the same standalone drawing context for export and for test-only renders
// of the original theme. No app shell, network or on-disk build involved.
export async function studio(root) {
  const entry = normalizePath(
    join(root, "src/shared/seasonal/visuals/ornaments.tsx"),
  );
  const result = await build({
    root,
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: "error",
    define: { "process.env.NODE_ENV": '"production"' },
    resolve: { alias: { "@": join(root, "src") } },
    plugins: [
      {
        name: "winter-ornaments",
        resolveId(source) {
          if (normalizePath(source) === entry) return entry;
        },
        load(id) {
          if (id === entry)
            return `
          import {flushSync} from "react-dom";
          import {createRoot} from "react-dom/client";
          import "./seasonal.css";
          import theme from "./themes/christmas-and-new-year";
          const root = createRoot(document.body);
          export function draw(stage, boxes) {
            const {ornaments} = theme(stage);
            flushSync(() => root.render(boxes.map(({id, slot, width, height}) => {
              const Art = ornaments[slot];
              if (!Art) throw Error("Missing " + slot);
              const chat = slot.startsWith("chat-");
              return <div key={id} style={{ width: width + (chat ? 24 : 0),
                    containerType: chat ? "inline-size" : undefined,
                    containerName: chat ? "seasonal-chat" : undefined }}>
                <div id={id} data-seasonal-slot={slot}
                     style={{position:"relative", width, height}}>
                  <Art intensity={1}/>
                </div>
              </div>;
            })));
            return Object.keys(ornaments);
          }
        `;
        },
      },
    ],
    build: {
      write: false,
      cssMinify: false,
      lib: {
        entry,
        name: "Ornaments",
        formats: ["iife"],
        fileName: "ornaments",
      },
    },
  });
  const { output } = Array.isArray(result) ? result[0] : result;
  const code = output.find((file) => file.type === "chunk").code;
  const css = output.find((file) => file.fileName.endsWith(".css")).source;
  return async (page, stage, scheme, boxes) => {
    await page.setContent(`<!doctype html><html data-theme="${scheme}"><style>${css}
      body { margin:0; --seasonal-play-state:paused; --seasonal-intensity:1 }
    </style><body class="seasonal-layer"></body></html>`);
    await page.addScriptTag({ content: code });
    return page.evaluate(
      ([stage, boxes]) => window.Ornaments.draw(stage, boxes),
      [stage, boxes],
    );
  };
}
