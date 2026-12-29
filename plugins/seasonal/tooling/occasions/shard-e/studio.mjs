import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, normalizePath } from "vite";

export const occasions = [
  "talk-like-a-pirate-day",
  "tanabata",
  "valentines",
  "winter-wonderland",
];
export const ornaments = [
  ["sidebar-rim", 430, 9],
  ["chat-rim", 940, 9],
  ["chat-hang", 1060, 17],
  ["composer", 550, 9],
  ["avatar", 36, 36],
  ["avatar", 160, 160],
  ["toast-card", 356, 74],
  ["toast-rim", 330, 9],
  ["toast-emblem", 28, 28],
];

// Use the same mount geometry when reading animation targets and when
// comparing a frame to the live theme. The narrow pirate lantern reads
// both dimensions of the surrounding chat, outside the inset slot.
export async function studio(
  id,
  source = fileURLToPath(new URL("../../../authoring/", import.meta.url)),
  extra = "",
) {
  if (!occasions.includes(id)) throw Error("Unknown occasion");
  const entry = normalizePath(
    join(source, "src/shared/seasonal/visuals/studio.tsx"),
  );
  const [{ output }] = await build({
    root: source,
    configFile: false,
    publicDir: false,
    envFile: false,
    logLevel: "error",
    define: { "process.env.NODE_ENV": '"production"' },
    resolve: { alias: { "@": join(source, "src") } },
    plugins: [
      {
        name: "paper-stage",
        resolveId(path) {
          if (normalizePath(path) === entry) return entry;
        },
        load(path) {
          if (path === entry)
            return `
      import {flushSync} from "react-dom";
      import {createRoot} from "react-dom/client";
      import "./seasonal.css";
      import theme from "./themes/${id}";
      ${extra}
      const root=createRoot(document.body);
      export function draw(boxes){
        const {Atmosphere,ornaments,scenes}=theme("celebration");
        flushSync(()=>root.render(boxes.map(({name,width,height,slot,view,inset,combined,chatHeight=900})=>{
          const style={position:"relative",width,height,"--app-sidebar-outer-width":(inset??0)+"px"};
          if(view)return <section key={name} id={name} style={style} data-seasonal-shell={view==="panel"?undefined:view}
            data-seasonal-chat-atmosphere={view==="panel"?"":undefined}>
              <Atmosphere placement={view==="panel"?"chat":"shell"} intensity={1}/>
          </section>;
          if(slot==="scene"){
            const {Art,durationMs}=scenes.find(s=>s.id===name);
            if(combined){
              const Composer=ornaments.composer;
              return <main key={name} className="seasonal-composer-ledge" style={{width:width+20}}>
                <div id={name} style={style} data-seasonal-slot="composer">
                  <div className="seasonal-surface-art"><Composer intensity={1}/></div>
                  <div className="seasonal-scene-anchor"><div className="seasonal-scene"
                    style={{"--seasonal-scene-duration":durationMs+"ms"}}><Art intensity={1}/></div></div>
                </div>
              </main>;
            }
            return <div key={name} id={name} className="seasonal-scene"
              style={{...style,"--seasonal-scene-duration":durationMs+"ms"}}><Art intensity={1}/></div>;
          }
          const Art=ornaments[slot];
          const framed=combined && !slot.startsWith("toast-");
          const chat=slot.startsWith("chat-");
          const surface=framed && slot==="chat-hang"?{...style,width:width+24}:style;
          return <main key={name} style={chat?{width:width+24,height:chatHeight,container:"seasonal-chat / size"}:{}}>
            <div id={name} className={framed?"seasonal-ornament":undefined} style={{...surface,margin:0}} data-seasonal-slot={slot}>
              {framed?<div className="seasonal-surface-art"><Art intensity={1}/></div>:<Art intensity={1}/>}
            </div>
          </main>;
        })));
      }
      export const scenes=theme("celebration").scenes.map(({id,durationMs})=>({id,durationMs}));
      `;
        },
      },
    ],
    build: {
      write: false,
      cssMinify: false,
      lib: { entry, name: "Stage", formats: ["iife"], fileName: "stage" },
    },
  });
  const css = output.find((f) => f.fileName.endsWith(".css")).source;
  const code = output.find((f) => f.type === "chunk").code;
  return async (page, scheme) => {
    await page.setContent(`<!doctype html><html data-theme="${scheme}"><style>${css}
      body {margin:0; --seasonal-intensity:1; --seasonal-play-state:paused}
      .kit-piece,.kit-corner-piece {transition:none}
      section {overflow:clip}
      #panel {container:seasonal-chat / size}
      .seasonal-scene {overflow:hidden}
    </style><body class="seasonal-layer"></body></html>`);
    await page.addScriptTag({ content: code });
    return page.evaluate(() => window.Stage.scenes);
  };
}

export function mounts(id, scenes) {
  const boxes = ornaments.map(([slot, width, height], i) => ({
    name: `trim${i}`,
    slot,
    width,
    height,
  }));
  boxes.push(
    { name: "panel", view: "panel", width: 2500, height: 1400 },
    { name: "corner", view: "chat", width: 430, height: 300, inset: 430 },
  );
  if (id === occasions[0])
    boxes.push({
      name: "home",
      view: "home",
      width: 2500,
      height: 1400,
      inset: 300,
    });
  for (const scene of scenes)
    boxes.push({ name: scene.id, slot: "scene", width: 360, height: 34 });
  return boxes;
}
