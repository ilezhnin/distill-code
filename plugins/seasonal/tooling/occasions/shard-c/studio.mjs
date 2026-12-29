import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { build, normalizePath } from "vite";

export const names = [
  "harvest",
  "lunar-new-year",
  "perseids",
  "programmers-day",
];
export async function studio(name, reference) {
  if (!names.includes(name)) throw Error("Unknown occasion");
  const root = fileURLToPath(new URL("../../../authoring/", import.meta.url));
  const entry = normalizePath(
    join(root, "src/shared/seasonal/visuals/studio.tsx"),
  );
  const [{ output }] = await build({
    root,
    configFile: false,
    ...(reference && {
      resolve: {
        alias: { "@": join(reference, "src") },
        dedupe: ["react", "react-dom"],
      },
    }),
    publicDir: false,
    envFile: false,
    logLevel: "error",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "occasion-art",
        resolveId(id) {
          if (normalizePath(id) === entry) return entry;
          if (reference && id === `./themes/${name}`)
            return normalizePath(
              join(
                reference,
                "src/shared/seasonal/visuals/themes",
                name,
                "index.tsx",
              ),
            );
        },
        load(id) {
          if (id === entry)
            return `
 import {flushSync} from 'react-dom';
 import {createRoot} from 'react-dom/client';
 import './seasonal.css';
 import theme from './themes/${name}';
 const {Atmosphere,ornaments,scenes}=theme('celebration');
 export function draw(boxes){
 const root=createRoot(document.body);
 flushSync(()=>root.render(boxes.map(({id,slot,width,height,view,sidebar=0,chatWidth,queue})=>{
 const style={position:'relative',width,height};
 if(view)return <section key={id} id={id} data-seasonal-shell={view==='chat'?undefined:view==='strip'?'chat':view} data-seasonal-chat-atmosphere={view==='chat'?'':undefined} data-seasonal-queue={queue?'':undefined}
 style={{...style,'--app-sidebar-outer-width':sidebar+'px'}}><Atmosphere placement={view==='chat'?'chat':'shell'} intensity={1}/></section>;
 const Art=ornaments[slot];
 return <div key={id} style={{width:chatWidth??width+24,containerType:'inline-size',containerName:'seasonal-chat'}}><div id={id} style={style} data-seasonal-slot={slot}><Art intensity={1}/></div></div>
 } ).concat(scenes.map(({id,durationMs,Art})=><div key={id} id={id} className="seasonal-scene" style={{position:'relative',width:360,height:34,'--seasonal-scene-duration':durationMs+'ms'}}><Art intensity={1}/></div>))));
 return {slots:Object.keys(ornaments),scenes:scenes.map(({id,durationMs})=>({id,durationMs}))}
 }`;
        },
      },
    ],
    build: {
      write: false,
      cssMinify: false,
      lib: { entry, name: "Studio", formats: ["iife"], fileName: "studio" },
    },
  });
  const css = output.find((o) => o.fileName.endsWith(".css")).source;
  const { code } = output.find((o) => o.type === "chunk");
  return async (page, scheme, boxes) => {
    await page.setContent(`<!doctype html><html data-theme="${scheme}"><style>${css}
 body{margin:0}.kit-piece,.kit-corner-piece{transition:none}
 </style><body class="seasonal-layer"></body></html>`);
    await page.addScriptTag({ content: code });
    return page.evaluate((b) => window.Studio.draw(b), boxes);
  };
}

export function layouts(name) {
  const boxes = [];
  function add(slot, width, height, side, when = {}, chatWidth) {
    boxes.push({
      id: `box${boxes.length}`,
      slot,
      width,
      height,
      side,
      when,
      chatWidth,
    });
  }
  add("sidebar-rim", 430, 9, "left");
  add("sidebar-rim", 430, 9, "right", { minWidth: 380 });
  add("chat-rim", 1050, 9, "left");
  add("chat-rim", 1050, 9, "right", {
    minWidth: 860,
    ...(name === "lunar-new-year" && { maxWidth: 1186 }),
  });
  if (name === "lunar-new-year")
    add("chat-rim", 1400, 9, "right", { minWidth: 1186 });
  add("chat-hang", 1050, 17);
  add("composer", 600, 9, "left");
  if (name === "perseids") {
    // Home has no chat panel. Only narrow chats need a small observatory.
    add("composer", 600, 9, "right", { maxPanelWidth: 1 }, 1200);
    add(
      "composer",
      600,
      9,
      "right",
      { minPanelWidth: 1, maxPanelWidth: 1100 },
      660,
    );
    add("composer", 600, 9, "right", { minPanelWidth: 1100 }, 1200);
  } else add("composer", 600, 9, "right");
  const large = 72 + 2 ** -46;
  add("avatar", 36, 36, undefined, { maxWidth: large });
  add("avatar", 160, 160, undefined, { minWidth: large });
  add("toast-rim", 180, 9, "left");
  add("toast-emblem", 28, 28);
  add("toast-card", 356, 74);
  return [
    ...boxes,
    ...["home", "chat", "strip"].map((view) => ({
      id: view,
      view,
      width: view === "strip" ? 430 : 2300,
      height: view === "strip" ? 220 : 1300,
      sidebar: view === "chat" ? 0 : 430,
    })),
  ];
}
