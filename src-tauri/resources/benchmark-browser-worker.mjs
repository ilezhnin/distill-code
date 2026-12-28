// The browser receives only the candidate artifact and public test inputs.
// Expected values and assertions remain in this controller process.
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const MAX_INPUT = 4 * 1024 * 1024;
const MAX_ARTIFACT = 2 * 1024 * 1024;
const MAX_RESULT = 262144;
const MAX_RENDER_PNG = ((6 * 1024 * 1024) / 4) * 3;
const ASSERTIONS = new Set([
  "expectAccessibleName",
  "expectAccessibleDescription",
  "expectAccessibleError",
  "expectText",
  "expectValue",
  "expectCount",
  "expectSize",
  "expectBounds",
]);
const normalizeAccessibleText = (text) => text.replace(/\s+/gu, " ").trim();

async function createBoundsContext(client) {
  const { frameTree } = await client.send("Page.getFrameTree");
  const { executionContextId } = await client.send("Page.createIsolatedWorld", {
    frameId: frameTree.frame.id,
    worldName: `distill-bounds-${randomUUID()}`,
  });
  return executionContextId;
}

async function readRenderedBounds(
  client,
  executionContextId,
  selector,
  relativeTo,
  coordinateSpace,
) {
  // A fresh world per step supplies native DOM methods. One synchronous observation
  // keeps target and reference coherent during script and CSS animation.
  // Only selectors and the coordinate mode cross; expected geometry stays in Node.
  const { result, exceptionDetails } = await client.send(
    "Runtime.callFunctionOn",
    {
      executionContextId,
      functionDeclaration: ((targetSelector, referenceSelector, space) => {
        const find = (css) => {
          const elements = Document.prototype.querySelectorAll.call(
            document,
            css,
          );
          if (elements.length !== 1)
            throw new Error("Expected one positioned element");
          const element = elements[0];
          if (!Element.prototype.getClientRects.call(element).length)
            throw new Error("Expected rendered element");
          return element;
        };
        const target = find(targetSelector);
        const reference =
          referenceSelector === null ? null : find(referenceSelector);
        if (space === "svg") {
          if (
            !(target instanceof SVGRectElement) ||
            !(reference instanceof SVGSVGElement)
          )
            throw new Error("Expected SVG rectangle and viewport");
          const box = SVGGraphicsElement.prototype.getBBox.call(target);
          const targetMatrix =
            SVGGraphicsElement.prototype.getScreenCTM.call(target);
          const referenceMatrix =
            SVGGraphicsElement.prototype.getScreenCTM.call(reference);
          const finiteMatrix = (matrix) =>
            matrix &&
            [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f].every(
              Number.isFinite,
            );
          if (!finiteMatrix(targetMatrix) || !finiteMatrix(referenceMatrix))
            throw new Error("SVG transform unavailable");
          const inverse = SVGMatrix.prototype.inverse.call(referenceMatrix);
          if (!finiteMatrix(inverse))
            throw new Error("SVG viewport transform is singular");
          const transform = SVGMatrix.prototype.multiply.call(
            inverse,
            targetMatrix,
          );
          if (!finiteMatrix(transform))
            throw new Error("SVG relative transform unavailable");
          return [
            [box.x, box.y],
            [box.x + box.width, box.y],
            [box.x + box.width, box.y + box.height],
            [box.x, box.y + box.height],
          ].map(([x, y]) => {
            const point =
              SVGSVGElement.prototype.createSVGPoint.call(reference);
            point.x = x;
            point.y = y;
            const mapped = SVGPoint.prototype.matrixTransform.call(
              point,
              transform,
            );
            return { x: mapped.x, y: mapped.y };
          });
        }
        const read = (element) => {
          const rect = Element.prototype.getBoundingClientRect.call(element);
          return {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
          };
        };
        const actual = read(target);
        const origin = reference === null ? { x: 0, y: 0 } : read(reference);
        return {
          x: actual.x - origin.x,
          y: actual.y - origin.y,
          width: actual.width,
          height: actual.height,
        };
      }).toString(),
      arguments: [
        { value: selector },
        { value: relativeTo ?? null },
        { value: coordinateSpace },
      ],
      returnByValue: true,
    },
  );
  if (exceptionDetails || !result.value)
    throw new Error("Rendered bounds unavailable");
  return result.value;
}

function matchesRectangleCorners(actual, x, y, width, height, tolerance) {
  if (
    !Array.isArray(actual) ||
    actual.length !== 4 ||
    !actual.every(
      (point) => Number.isFinite(point.x) && Number.isFinite(point.y),
    )
  )
    return false;
  const expected = [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ];
  const match = (index, remaining) =>
    index === actual.length ||
    remaining.some(
      (point, position) =>
        Math.abs(actual[index].x - point.x) <= tolerance &&
        Math.abs(actual[index].y - point.y) <= tolerance &&
        match(
          index + 1,
          remaining.filter((_, i) => i !== position),
        ),
    );
  return match(0, expected);
}

async function readActiveErrorMessage(client, locator, nodeId, relations) {
  const { frameTree } = await client.send("Page.getFrameTree");
  let utilityContext;
  const onContext = ({ context }) => {
    if (
      context.auxData?.frameId === frameTree.frame.id &&
      context.name.startsWith("__playwright_utility_world_")
    )
      utilityContext = context.id;
  };
  client.on("Runtime.executionContextCreated", onContext);
  try {
    await client.send("Runtime.enable");
  } finally {
    client.off("Runtime.executionContextCreated", onContext);
  }
  if (!utilityContext) throw new Error("Accessible text runtime unavailable");
  const { object } = await client.send("DOM.resolveNode", {
    nodeId,
    executionContextId: utilityContext,
  });
  let restore;
  const references = [];
  try {
    for (const relation of relations) {
      const resolved = await client.send("DOM.resolveNode", {
        backendNodeId: relation.backendDOMNodeId,
        executionContextId: utilityContext,
      });
      references.push(resolved.object.objectId);
    }
    // Utility-world facades map private virtual IDREFs to active native
    // relations, including unnamed reflection targets. Resolve the live
    // reflection again inside the synchronous text computation, without
    // disabling candidate scripts or discarding pending timer callbacks.
    // No real DOM attributes or candidate-world properties are changed.
    const masked = await client.send("Runtime.callFunctionOn", {
      objectId: object.objectId,
      functionDeclaration: function (prefix, ...elements) {
        const root = this.getRootNode();
        const reflection = Object.getOwnPropertyDescriptor(
          Element.prototype,
          "ariaErrorMessageElements",
        )?.get;
        if (!reflection) throw new Error("Native error reflection unavailable");
        const ids = elements.map((_, index) => `${prefix}${index}`);
        const selectors = new Map(
          ids.map((id, index) => [`#${id}`, elements[index]]),
        );
        const previous = Object.getOwnPropertyDescriptor(this, "getAttribute");
        const original = this.getAttribute;
        const previousQuery = Object.getOwnPropertyDescriptor(
          root,
          "querySelector",
        );
        const originalQuery = root.querySelector;
        const restoreQuery = () => {
          if (previousQuery)
            Object.defineProperty(root, "querySelector", previousQuery);
          else delete root.querySelector;
        };
        Object.defineProperty(root, "querySelector", {
          configurable: true,
          value(selector) {
            return selectors.has(selector)
              ? selectors.get(selector)
              : originalQuery.call(this, selector);
          },
        });
        try {
          Object.defineProperty(this, "getAttribute", {
            configurable: true,
            value(name) {
              if (name !== "aria-errormessage")
                return original.call(this, name);
              const live = reflection.call(this) ?? [];
              return ids
                .filter((_, index) => live.includes(elements[index]))
                .join(" ");
            },
          });
        } catch (error) {
          restoreQuery();
          throw error;
        }
        return () => {
          try {
            if (previous) Object.defineProperty(this, "getAttribute", previous);
            else delete this.getAttribute;
          } finally {
            restoreQuery();
          }
        };
      }.toString(),
      arguments: [
        { value: `distill-error-${randomUUID()}-` },
        ...references.map((objectId) => ({ objectId })),
      ],
    });
    restore = masked.result?.objectId;
    if (!restore) throw new Error("Accessible error readback unavailable");
    // Pinned Playwright computes text alternatives in its isolated utility
    // world. Its private API returns received text only on a mismatch, so a
    // constant never-match requests readback. Protected expectations stay here.
    const actual = await locator._expect("to.have.accessible.error.message", {
      expectedText: [{ regexSource: "(?!)" }],
      isNot: false,
      timeout: 1,
    });
    if (typeof actual.received?.value !== "string")
      throw new Error("Accessible error readback missing");
    return actual.received.value;
  } finally {
    try {
      if (restore)
        await client.send("Runtime.callFunctionOn", {
          objectId: restore,
          functionDeclaration: "function() { this(); }",
        });
    } finally {
      if (restore)
        await client.send("Runtime.releaseObject", { objectId: restore });
      for (const objectId of references)
        await client.send("Runtime.releaseObject", { objectId });
      await client.send("Runtime.releaseObject", { objectId: object.objectId });
    }
  }
}

function decodeRequest(bytes) {
  const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  if (!bytes.subarray(0, 4).equals(Buffer.from("JS01")))
    return { request: JSON.parse(utf8.decode(bytes)), pool: [] };

  const end = 8 + bytes.readUInt32BE(4);
  if (end > bytes.length || bytes.length - end > MAX_ARTIFACT)
    throw new Error("Invalid JavaScript frame size");
  const text = utf8.decode(bytes.subarray(8, end));
  const header = JSON.parse(text);
  if (
    !Array.isArray(header) ||
    header.length !== 2 ||
    !Array.isArray(header[1])
  )
    throw new Error("Invalid JavaScript frame header");
  return {
    request: {
      kind: "javascript",
      spec: header[0],
      output: utf8.decode(bytes.subarray(end)),
      progressPath: "/workspace/candidate-started",
    },
    pool: header[1],
    headerText: text,
  };
}

// JSON.parse already checked the grammar. Slice only direct children of an
// array or object (alternating keys and values), skipping nested delimiters.
// Keep the sender's UTF-8 spelling: JS prints serde's 1e+20 as 21 digits.
function* members(text) {
  let start = 1;
  let depth = 0;
  for (let i = 1; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      while (++i < text.length && text[i] !== '"') {
        if (text[i] === "\\") i++;
      }
    } else if (c === "[" || c === "{") depth++;
    else if (depth && (c === "]" || c === "}")) depth--;
    else if (!depth && (c === "," || c === ":" || i === text.length - 1)) {
      const item = text.slice(start, i).trim();
      if (item) yield item;
      start = i + 1;
    }
  }
}

function field(text, name) {
  if (text[0] !== "{") throw new Error("Invalid JavaScript case");
  const entries = members(text);
  for (const key of entries) {
    const value = entries.next().value;
    if (JSON.parse(key) === name) return value;
  }
  throw new Error("Missing JavaScript transport field");
}

function packedSizes(headerText, count) {
  const [spec, pool] = members(headerText.trim());
  const sizes = new Uint32Array(count);
  let index = 0;
  for (const entry of members(pool)) sizes[index++] = Buffer.byteLength(entry);
  if (index !== count) throw new Error("Invalid JavaScript argument pool");
  let base = Buffer.byteLength(spec);
  for (const test of members(field(spec, "argsCases"))) {
    // Replace only the args value with [] and retain every other field.
    base += 2 - Buffer.byteLength(field(test, "args"));
  }
  return { base, sizes };
}

// Check the entire battery before launching Chromium or marking candidate
// time. Count each reference at its expanded size without expanding the pool.
function javascriptCases(spec, pool, headerText) {
  const { functionName, argsCases } = spec;
  if (
    typeof functionName !== "string" ||
    !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(functionName)
  )
    throw new Error("Invalid function name");
  if (
    !Array.isArray(argsCases) ||
    argsCases.length < 1 ||
    argsCases.length > 100
  )
    throw new Error("Expected 1-100 protected cases");
  const immutableArgs = spec.immutableArgs ?? [];
  if (
    !Array.isArray(immutableArgs) ||
    immutableArgs.some((index) => !Number.isInteger(index) || index < 0)
  )
    throw new Error("Invalid immutable argument indices");
  const inputs = argsCases.map((test) => {
    if (!test || !Object.hasOwn(test, "expected"))
      throw new Error("Missing JavaScript expectation");
    const args = pool.length ? test.args?.refs : test.args;
    if (
      !Array.isArray(args) ||
      (pool.length && Object.keys(test.args).length !== 1)
    )
      throw new Error("Invalid JavaScript arguments");
    if (immutableArgs.some((argument) => argument >= args.length))
      throw new Error("Immutable argument index is outside the case inputs");
    return args;
  });
  if (pool.length) {
    const { base, sizes } = packedSizes(headerText, pool.length);
    let expanded = base;
    for (const args of inputs) {
      for (const [position, id] of args.entries()) {
        if (!Number.isSafeInteger(id) || id < 0 || id >= pool.length)
          throw new Error("Invalid JavaScript argument reference");
        expanded += sizes[id] + (position ? 1 : 0);
        if (expanded > MAX_INPUT)
          throw new Error("Expanded JavaScript inputs exceed limit");
      }
    }
  }
  // Playwright preserves aliases within one evaluate call. Clone each position
  // separately so equal mutable inputs remain independent even in one realm.
  return (index) =>
    pool.length
      ? inputs[index].map((id) => structuredClone(pool[id]))
      : inputs[index];
}

// Keep the original set of running animations across seeks. Re-querying
// after the first pause would leave CSS frozen while SMIL kept advancing.
async function captureRendering(page, viewport, timeline) {
  const clock = await page.evaluateHandle(async (temporal) => {
    const css = Document.prototype.getAnimations
      .call(document)
      .filter(
        (animation) =>
          animation.playState === "running" &&
          animation.timeline instanceof DocumentTimeline,
      );
    // Nested SVG viewports in Chromium can have independent SMIL clocks.
    const roots = [
      ...Document.prototype.querySelectorAll.call(document, "svg"),
    ].filter(
      (svg) =>
        svg instanceof SVGSVGElement &&
        (temporal || !svg.ownerSVGElement) &&
        !svg.animationsPaused(),
    );
    for (const animation of css) animation.pause();
    for (const svg of roots) svg.pauseAnimations();
    // A pending pause can otherwise commit over the first seek at time zero.
    if (temporal) await Promise.all(css.map((animation) => animation.ready));
    return (ms) => {
      for (const animation of css) animation.currentTime = ms;
      for (const svg of roots) svg.setCurrentTime(ms / 1000);
    };
  }, Boolean(timeline));
  const capture = async (ms) => {
    await clock.evaluate(
      async (seek, { time, settle }) => {
        seek(time);
        if (settle)
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
      },
      { time: ms, settle: Boolean(timeline) },
    );
    const png = await page.screenshot({ type: "png", timeout: 0 });
    if (png.length > MAX_RENDER_PNG)
      throw new Error("Screenshot exceeds artifact cap");
    return png;
  };
  // Seek in chronological order, including the full view.
  const first = timeline?.timesMs[0] === 0 ? await capture(0) : null;
  const full = await capture(400);
  if (!timeline) return { png: full };

  // One detached canvas, never inserted into the candidate DOM. The full
  // viewport stays at native resolution. Decode and draw one PNG at a time.
  const sheet = await page.evaluateHandle(
    ({ width, height, topHeight, count }) => {
      const tileWidth = Math.floor(width / 2);
      const tileHeight = Math.floor(topHeight / 2);
      const label = 36;
      const canvas = Document.prototype.createElement.call(document, "canvas");
      canvas.width = width;
      canvas.height =
        height + label + Math.ceil(count / 2) * (tileHeight + label);
      const ctx = canvas.getContext("2d", {
        alpha: false,
        willReadFrequently: true,
      });
      ctx.fillStyle = "#182333";
      ctx.fillRect(0, 0, width, canvas.height);
      ctx.fillStyle = "#fff";
      ctx.font = "bold 22px sans-serif";
      return async ({ data, ms, index }) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        if (image.naturalWidth !== width || image.naturalHeight !== height)
          throw new Error("Wrong frame dimensions");
        const full = index < 0;
        const x = full ? 0 : (index % 2) * tileWidth;
        const y = full
          ? 0
          : height + label + Math.floor(index / 2) * (tileHeight + label);
        ctx.fillText(`${full ? "Full view   " : ""}${ms} ms`, x + 12, y + 26);
        if (full) ctx.drawImage(image, 0, label);
        else
          ctx.drawImage(
            image,
            0,
            0,
            width,
            topHeight,
            x,
            y + label,
            tileWidth,
            tileHeight,
          );
        if (index === count - 1) return canvas.toDataURL("image/png");
      };
    },
    {
      ...viewport,
      topHeight: timeline.topHeight,
      count: timeline.timesMs.length,
    },
  );
  const draw = (png, ms, index) =>
    sheet.evaluate((paint, frame) => paint(frame), {
      data: png.toString("base64"),
      ms,
      index,
    });
  await draw(full, 400, -1);
  const timesMs = [];
  let encoded;
  for (const [index, ms] of timeline.timesMs.entries()) {
    const frame = ms === 0 ? first : ms === 400 ? full : await capture(ms);
    encoded = await draw(frame, ms, index);
    timesMs.push(ms);
  }
  const prefix = "data:image/png;base64,";
  if (!encoded?.startsWith(prefix)) throw new Error("Missing rendering sheet");
  return {
    png: Buffer.from(encoded.slice(prefix.length), "base64"),
    timeline: { timesMs, topHeight: timeline.topHeight },
  };
}

const inputChunks = [];
let inputBytes = 0;
for await (const chunk of process.stdin) {
  inputBytes += chunk.length;
  if (inputBytes > MAX_INPUT) throw new Error("Worker input exceeds limit");
  inputChunks.push(chunk);
}
const { request, pool, headerText } = decodeRequest(
  Buffer.concat(inputChunks, inputBytes),
);
if (
  process.platform !== "linux" ||
  !["javascript", "browser", "render"].includes(request.kind) ||
  typeof request.output !== "string" ||
  Buffer.byteLength(request.output) > MAX_ARTIFACT ||
  !request.spec ||
  typeof request.spec !== "object" ||
  Array.isArray(request.spec)
)
  throw new Error("Invalid isolated Linux worker request");
const argumentsFor =
  request.kind === "javascript"
    ? javascriptCases(request.spec, pool, headerText)
    : null;
const imported = await import(pathToFileURL(process.argv[2]).href);
const { chromium } = imported.chromium ? imported : imported.default;
const viewport = request.spec.viewport ?? { width: 1000, height: 700 };
if (
  ![viewport.width, viewport.height].every(
    (n) => Number.isInteger(n) && n >= 320 && n <= 1600,
  ) &&
  !(
    request.kind === "render" &&
    viewport.width === 1920 &&
    viewport.height === 320
  )
)
  throw new Error("Invalid viewport");
const timeline = request.spec.timeline;
if (
  timeline !== undefined &&
  (request.kind !== "render" ||
    !request.screenshotPath ||
    !timeline ||
    Object.keys(timeline).length !== 2 ||
    !Number.isInteger(timeline.topHeight) ||
    timeline.topHeight < 320 ||
    timeline.topHeight > viewport.height ||
    ![
      [0, 750, 1500, 2250, 3000, 3750, 4500, 5250, 6000],
      [400, 1400, 2400, 3400, 4400],
    ].some((times) => isDeepStrictEqual(times, timeline.timesMs)))
)
  throw new Error("Invalid rendering timeline");
// An explicit, freshly allocated profile keeps Playwright's recursive cleanup
// retries outside the evaluation time budget. It is never reused by another run.
const profile = await mkdtemp(join(tmpdir(), "distill-benchmark-browser-"));
const launchOptions = {
  executablePath: process.argv[3],
  headless: true,
  chromiumSandbox: true,
  args: [
    // Do not composite a pending CSS tick over the first pose or reuse
    // antialiased pixels from a previous pose after a partial repaint.
    ...(timeline
      ? ["--disable-partial-raster", "--disable-threaded-animation"]
      : []),
    "--disable-background-networking",
    "--disable-extensions",
    "--disable-sync",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  ],
  viewport,
  locale: "en-US",
  timezoneId: "UTC",
  deviceScaleFactor: 1,
  colorScheme: "light",
  reducedMotion: "reduce",
  serviceWorkers: "block",
  acceptDownloads: false,
  permissions: [],
};
let blockedRequests = 0;
const checks = [];
const csp =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'";
let context;
let result;
let browserVersion;
let unexpectedNavigation = false;
try {
  context = await chromium.launchPersistentContext(profile, launchOptions);
  browserVersion = context.browser().version();
  await context.addInitScript(() => {
    for (const name of [
      "RTCPeerConnection",
      "webkitRTCPeerConnection",
      "RTCDataChannel",
      "WebTransport",
    ]) {
      Object.defineProperty(globalThis, name, {
        value: undefined,
        writable: false,
        configurable: false,
      });
    }
  });
  await context.route("**/*", (route) => {
    blockedRequests++;
    return route.abort("blockedbyclient");
  });
  await context.routeWebSocket("**/*", (socket) => {
    blockedRequests++;
    socket.close();
  });
  context.on("page", (page) => {
    if (context.pages().length > 1) void page.close();
  });
  const page = context.pages()[0] ?? (await context.newPage());
  page.on("framenavigated", (frame) => {
    // Candidate content is one standalone document. Even if a Chromium build
    // changes file/URL interception behavior, no protected local file may become
    // the artifact seen by the controller or a visual judge.
    if (
      frame === page.mainFrame() &&
      !/^about:blank(?:#.*)?$/u.test(frame.url())
    ) {
      unexpectedNavigation = true;
      void page.close().catch(() => {});
    }
  });
  page.setDefaultTimeout(1500);
  const shell = `<meta http-equiv="Content-Security-Policy" content="${csp}">`;
  const quietShell =
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:\">";
  await page.setContent(shell);
  const boundary = await page.evaluate(async () => ({
    node: typeof globalThis.process,
    require: typeof globalThis.require,
    tauri: typeof globalThis.__TAURI_INTERNALS__,
    network: await fetch("http://127.0.0.1:9/benchmark-boundary").then(
      () => true,
      () => false,
    ),
  }));
  if (
    boundary.node !== "undefined" ||
    boundary.require !== "undefined" ||
    boundary.tauri !== "undefined" ||
    boundary.network
  )
    throw new Error("Browser boundary verification failed");
  if (request.progressPath)
    await writeFile(request.progressPath, "candidate_started", { flag: "wx" });
  if (request.kind === "javascript") {
    const immutableArgs = request.spec.immutableArgs ?? [];
    for (const [index, test] of request.spec.argsCases.entries()) {
      const args = argumentsFor(index);
      try {
        // No expected value crosses this boundary. Each case receives a fresh realm.
        await page.goto("about:blank");
        await page.setContent(shell);
        const actual = await page.evaluate(
          async ({ source, name, args }) => {
            const run = new Function(
              "args",
              `"use strict";\n${source}\n;return ${name}(...args);`,
            );
            // Retain the actual argument references in the controller closure;
            // the candidate supplies its result, never an immutability verdict.
            return { result: await run(args), args };
          },
          {
            source: request.output,
            name: request.spec.functionName,
            args,
          },
        );
        const outputMatches = isDeepStrictEqual(actual.result, test.expected);
        const inputsPreserved = immutableArgs.every((argument) =>
          isDeepStrictEqual(actual.args[argument], args[argument]),
        );
        checks.push({
          index,
          pass: outputMatches && inputsPreserved,
          outputMatches,
          inputsPreserved,
        });
      } catch {
        checks.push({ index, pass: false });
      }
    }
  } else if (request.kind === "browser") {
    if (
      request.spec.timeoutSeconds !== undefined &&
      (!Number.isInteger(request.spec.timeoutSeconds) ||
        request.spec.timeoutSeconds < 1 ||
        request.spec.timeoutSeconds > 1200)
    )
      throw new Error("Invalid browser time budget");
    if (
      request.spec.stopOnFailure !== undefined &&
      typeof request.spec.stopOnFailure !== "boolean"
    )
      throw new Error("Invalid failure policy");
    if (
      !Array.isArray(request.spec.steps) ||
      request.spec.steps.length < 1 ||
      request.spec.steps.length > 200
    )
      throw new Error("Expected 1-200 protected interactions");
    for (const step of request.spec.steps) {
      if (
        step.timeoutMs !== undefined &&
        (!Number.isInteger(step.timeoutMs) ||
          step.timeoutMs < 1 ||
          step.timeoutMs > 5000)
      )
        throw new Error("Invalid interaction time budget");
    }
    await page.setContent(shell + request.output, {
      waitUntil: "domcontentloaded",
    });
    for (const [index, step] of request.spec.steps.entries()) {
      if (typeof step.selector !== "string" || step.selector.length > 1000)
        throw new Error("Invalid selector");
      const locator = page.locator(step.selector);
      const deadline = performance.now() + (step.timeoutMs ?? 0);
      const locatorOptions = () => ({
        timeout:
          step.timeoutMs === undefined
            ? 1500
            : Math.max(1, deadline - performance.now()),
      });
      let boundsClient;
      let boundsContext;
      let passed = false;
      let finalObservation = false;
      try {
        do {
          if (step.timeoutMs !== undefined && performance.now() >= deadline)
            finalObservation = true;
          // Action locators wait for readiness once; only observations retry.
          // Expectations and the retry clock remain in this controller process.
          try {
            if (step.action === "fill")
              await locator.fill(String(step.value), locatorOptions());
            else if (step.action === "click")
              await locator.click(locatorOptions());
            else if (step.action === "selectOption") {
              if (typeof step.value !== "string")
                throw new Error("Expected an option value");
              await locator.selectOption(
                { value: step.value },
                locatorOptions(),
              );
            } else if (step.action === "press")
              await locator.press(String(step.value), locatorOptions());
            else if (
              step.action === "expectAccessibleName" ||
              step.action === "expectAccessibleDescription" ||
              step.action === "expectAccessibleError"
            ) {
              // Chromium computes these properties; candidate JavaScript cannot
              // replace an element getter to report text the browser does not use.
              const property =
                step.action === "expectAccessibleName" ? "name" : "description";
              const errorMessage = step.action === "expectAccessibleError";
              if (
                (property === "description" || step.value !== undefined) &&
                typeof step.value !== "string"
              )
                throw new Error("Expected accessible text");
              const client = await context.newCDPSession(page);
              try {
                if ((await locator.count()) !== 1)
                  throw new Error("Expected one accessible control");
                const { root } = await client.send("DOM.getDocument");
                const { nodeId } = await client.send("DOM.querySelector", {
                  nodeId: root.nodeId,
                  selector: step.selector,
                });
                const { nodes } = await client.send(
                  "Accessibility.getPartialAXTree",
                  { nodeId, fetchRelatives: false },
                );
                if (errorMessage) {
                  const expected = normalizeAccessibleText(step.value);
                  if (!expected)
                    throw new Error("Expected nonempty error text");
                  let matched = nodes.some(
                    (node) =>
                      !node.ignored &&
                      normalizeAccessibleText(
                        node.description?.value ?? "",
                      ).includes(expected),
                  );
                  const relations = nodes
                    .filter((node) => !node.ignored)
                    .flatMap((node) => node.properties ?? [])
                    .filter((entry) => entry.name === "errormessage")
                    .flatMap((entry) => entry.value.relatedNodes ?? []);
                  if (!matched && relations.length) {
                    const actual = await readActiveErrorMessage(
                      client,
                      locator,
                      nodeId,
                      relations,
                    );
                    matched =
                      normalizeAccessibleText(actual).includes(expected);
                  }
                  if (!matched)
                    throw new Error("Accessible error text missing");
                  const after = await client.send("DOM.querySelector", {
                    nodeId: root.nodeId,
                    selector: step.selector,
                  });
                  if (after.nodeId !== nodeId)
                    throw new Error("Accessible control changed");
                  const afterTree = await client.send(
                    "Accessibility.getPartialAXTree",
                    { nodeId, fetchRelatives: false },
                  );
                  const activeState = (tree) =>
                    tree
                      .filter((node) => !node.ignored)
                      .map((node) => ({
                        description: node.description?.value,
                        relations: (node.properties ?? [])
                          .filter((entry) => entry.name === "errormessage")
                          .flatMap((entry) => entry.value.relatedNodes ?? [])
                          .map((relation) => relation.backendDOMNodeId),
                      }));
                  if (
                    !isDeepStrictEqual(
                      activeState(nodes),
                      activeState(afterTree.nodes),
                    )
                  )
                    throw new Error("Accessible error relation changed");
                } else if (
                  !nodes.some(
                    (node) =>
                      !node.ignored &&
                      (step.value === undefined
                        ? typeof node[property]?.value === "string" &&
                          node[property].value.trim()
                        : (node[property]?.value ?? "") === step.value),
                  )
                )
                  throw new Error("Accessible text mismatch");
              } finally {
                await client.detach();
              }
            } else if (step.action === "expectText") {
              if (
                (await locator.textContent(locatorOptions()))?.trim() !==
                step.value
              )
                throw new Error("Text mismatch");
            } else if (step.action === "expectValue") {
              if ((await locator.inputValue(locatorOptions())) !== step.value)
                throw new Error("Value mismatch");
            } else if (step.action === "expectCount") {
              if ((await locator.count()) !== step.value)
                throw new Error("Count mismatch");
            } else if (step.action === "expectSize") {
              const size = step.value;
              if (!size || typeof size !== "object" || Array.isArray(size))
                throw new Error("Expected rendered dimensions");
              const { width, height, tolerance = 0.5 } = size;
              if (
                ![width, height, tolerance].every(
                  (value) => Number.isFinite(value) && value >= 0,
                )
              )
                throw new Error("Invalid rendered dimensions");
              if ((await locator.count()) !== 1)
                throw new Error("Expected one sized element");
              // Playwright reads Chromium's layout box outside candidate scripts.
              // CSS and element attributes may produce the same rendered size.
              const actual = await locator.boundingBox(locatorOptions());
              if (
                !actual ||
                Math.abs(actual.width - width) > tolerance ||
                Math.abs(actual.height - height) > tolerance
              )
                throw new Error("Rendered size mismatch");
            } else if (step.action === "expectBounds") {
              const bounds = step.value;
              if (
                !bounds ||
                typeof bounds !== "object" ||
                Array.isArray(bounds)
              )
                throw new Error("Expected rendered bounds");
              const {
                x,
                y,
                width,
                height,
                relativeTo,
                coordinateSpace = "css",
                tolerance = 0.5,
              } = bounds;
              if (
                ![x, y].every(Number.isFinite) ||
                !["css", "svg"].includes(coordinateSpace) ||
                (coordinateSpace === "svg" && relativeTo === undefined) ||
                ![width, height, tolerance].every(
                  (value) => Number.isFinite(value) && value >= 0,
                ) ||
                (relativeTo !== undefined &&
                  (typeof relativeTo !== "string" ||
                    !relativeTo.trim() ||
                    relativeTo.length > 1000))
              )
                throw new Error("Invalid rendered bounds");
              boundsClient ??= await context.newCDPSession(page);
              boundsContext ??= await createBoundsContext(boundsClient);
              const actual = await readRenderedBounds(
                boundsClient,
                boundsContext,
                step.selector,
                relativeTo,
                coordinateSpace,
              );
              if (
                coordinateSpace === "svg"
                  ? !matchesRectangleCorners(
                      actual,
                      x,
                      y,
                      width,
                      height,
                      tolerance,
                    )
                  : ![actual.x, actual.y, actual.width, actual.height].every(
                      Number.isFinite,
                    ) ||
                    Math.abs(actual.x - x) > tolerance ||
                    Math.abs(actual.y - y) > tolerance ||
                    Math.abs(actual.width - width) > tolerance ||
                    Math.abs(actual.height - height) > tolerance
              )
                throw new Error("Rendered bounds mismatch");
            } else throw new Error("Unsupported interaction");
            passed = true;
            break;
          } catch {
            if (
              !ASSERTIONS.has(step.action) ||
              step.timeoutMs === undefined ||
              finalObservation
            )
              break;
            const remaining = deadline - performance.now();
            if (remaining > 0)
              await new Promise((resolve) =>
                setTimeout(resolve, Math.min(25, remaining)),
              );
          }
        } while (!finalObservation);
      } finally {
        await boundsClient?.detach();
      }
      checks.push({ index, pass: passed });
      if (!passed && request.spec.stopOnFailure) break;
    }
  } else if (request.kind === "render") {
    // A drawing or page for the judge panel: no scripts, no checks, one picture.
    // Filtered SVGs can take seconds to paint. Let bench-browser supervise
    // this whole render so a timeout reaches the host as a timed-out job.
    await page.setContent(quietShell + request.output, {
      waitUntil: "load",
      timeout: 0,
    });
  } else throw new Error("Unsupported artifact evaluator");
  if (unexpectedNavigation)
    throw new Error("Candidate navigated outside the artifact document");
  let captured;
  if (request.screenshotPath) {
    captured =
      request.kind === "render"
        ? await captureRendering(page, viewport, timeline)
        : { png: await page.screenshot({ type: "png", timeout: 3000 }) };
    const screenshot = captured.png;
    if (unexpectedNavigation)
      throw new Error("Candidate navigated outside the artifact document");
    // Judge dispatch accepts up to 6 MiB of base64 image data.
    const cap = request.kind === "render" ? MAX_RENDER_PNG : MAX_ARTIFACT;
    if (screenshot.length > cap)
      throw new Error("Screenshot exceeds artifact cap");
    await writeFile(request.screenshotPath, screenshot, { flag: "wx" });
  }
  result = {
    pass: checks.every((check) => check.pass),
    timeline: captured?.timeline,
    checks,
    boundary,
    blockedRequests,
    browserVersion,
  };
} catch (error) {
  if (unexpectedNavigation) {
    result = {
      pass: false,
      checks,
      blockedRequests,
      browserVersion,
      candidatePolicyViolation: "artifact_navigation",
    };
  } else {
    result = { error: String(error.message ?? error) };
    process.exitCode = 1;
  }
} finally {
  await context?.close();
  // Remove only this attempt's exact profile. OS-level cleanup still kills the
  // complete owned cgroup before removing the disposable Linux workspace.
  try {
    await rm(profile, { recursive: true, force: true, maxRetries: 0 });
  } catch (error) {
    result.cleanupWarning = { code: error.code, retainedProfile: profile };
  }
}
const response = JSON.stringify(result);
if (Buffer.byteLength(response) > MAX_RESULT) {
  process.exitCode = 1;
  process.stdout.write('{"error":"Browser controller response exceeded cap"}');
} else process.stdout.write(response);
