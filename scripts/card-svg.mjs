import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { DomUtils, parseDocument } from "htmlparser2";
import { assert } from "./project-manifest.mjs";

export async function readLocal(root, file) {
  const base = await realpath(root);
  const target = await realpath(path.resolve(base, file)).catch(() => null);
  assert(target && (await stat(target)).isFile(), "Provide the missing file " + file);
  const relative = path.relative(base, target);
  assert(relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative), "Keep the file inside " + root);
  return readFile(target);
}

// Use the same small, offline rasterizer for card transparency and favicon pixels.
let ready;
export async function renderSvg(source, report) {
  const doc = parseDocument(source, { xmlMode: true });
  const nodes = DomUtils.findAll(() => true, doc.children);
  const styles = [];
  for (const node of nodes) {
    if (/^(?:.*:)?(?:script|foreignObject)$/i.test(node.name)) report(node.name, "Remove active SVG content");
    if (node.name === "style") styles.push(DomUtils.textContent(node));
    for (const [name, value] of Object.entries(node.attribs)) {
      if (/^(?:.*:)?on/i.test(name)) report(name, "Remove event handlers");
      if (name === "style") styles.push(value);
      if (/^(?:.*:)?(?:href|src|base)$/i.test(name) && !value.trim().startsWith("#")) {
        report(name, "Use a local #fragment inside the SVG");
      }
    }
  }
  const css = styles.join(";").replace(/\/\*[\s\S]*?\*\//g, "");
  const references = [css, ...nodes.flatMap(node => Object.values(node.attribs))].join("\n");
  if (/<!DOCTYPE|<\?xml-stylesheet/i.test(source) || /@import\b|url\(\s*['"]?(?![#'"\s])/i.test(references)) {
    report("url", "Remove external resources, imports and document types");
  }

  ready ??= initWasm(readFile(new URL(import.meta.resolve("@resvg/resvg-wasm/index_bg.wasm"))));
  await ready;
  let svg, image;
  try {
    svg = new Resvg(source, { fitTo: { mode: "width", value: 96 }, font: { fontBuffers: [] } });
    assert(svg.width > 0 && svg.height / svg.width <= 2, "Use a landscape or square frame");
    image = svg.render();
    return { nodes, css, width: image.width, height: image.height, data: image.pixels };
  } catch (error) {
    report("svg", "Supply a valid SVG with xmlns and a viewBox. " + error.message);
    return { nodes, css };
  } finally {
    image?.free();
    svg?.free();
  }
}

export function opaque(data) {
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return false;
  return true;
}

function milliseconds(value) {
  const time = /^([\d.]+)(ms|s)$/.exec(value);
  return time ? Number(time[1]) * (time[2] === "s" ? 1000 : 1) : NaN;
}

// Reduced-motion overrides (often .01ms) are not part of the normal timeline.
function motionStyles(css) {
  const reduced = /@media\s*(?:screen\s+and\s*)?\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/i;
  let match;
  while ((match = reduced.exec(css))) {
    let end = match.index + match[0].length;
    for (let depth = 1; depth && end < css.length; end++) {
      if (css[end] === "{") depth++;
      if (css[end] === "}") depth--;
    }
    css = css.slice(0, match.index) + css.slice(end);
  }
  return css.replace(/!\s*important\b/gi, "");
}

function checkAnimation(css, nodes, source, report) {
  css = motionStyles(css);
  const variables = new Map(Array.from(css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g), m => [m[1], m[2].trim()]));
  const resolved = css.replace(/var\(\s*(--[\w-]+)\s*\)/g, (ref, key) => variables.get(key) ?? ref)
    .replace(/calc\(\s*([\d.]+m?s)\s*\*\s*([\d.]+)\s*\)/gi, (_, time, n) => milliseconds(time) * n + "ms");
  const durations = new Set();
  if (/:hover\b/i.test(css)) report("animation", "Start on the document timeline without hover");
  for (const [, property, value] of resolved.matchAll(/\banimation(-duration|-delay)?\s*:\s*([^;}]+)/gi)) {
    for (const part of value.split(/,(?![^()]*\))/)) {
      if (/^(?:none|initial|inherit|unset|revert|revert-layer)$/i.test(part.trim())) continue;
      const times = part.match(/(?<![\w.-])-?[\d.]+m?s\b/g) ?? [];
      if (property?.toLowerCase() === "-delay" || (!property && times.length > 1)) {
        report("animation-delay", "Remove delays, including shorthand delays");
      } else if (!(milliseconds(times[0]) > 0)) {
        report("animation-duration", "Use a positive duration in s or ms");
      } else {
        durations.add(milliseconds(times[0]));
      }
    }
  }
  const shortest = Math.min(...durations);
  if ([...durations].some(t => Math.abs(t / shortest - Math.round(t / shortest)) > 1e-8)) {
    // Retire this waiver when Veil's source replaces its 900ms and 1s cycles.
    const legacy = createHash("sha256").update(source).digest("hex") === "1097f5fde0295d52e354f4a0ba4eaf2df69180f8500d7cf82e9a6f636117aa75";
    report("animation-duration", "Use one duration or integer multiples of the shortest", legacy);
  }
  for (const { name, attribs } of nodes) {
    if (!/^(animate(?:Motion|Transform|Color)?|set)$/i.test(name)) continue;
    if (!durations.has(milliseconds(attribs.dur))) report("dur", "Pair SMIL with a CSS animation of the same duration");
    if (attribs.begin && milliseconds(attribs.begin) !== 0) report("begin", "Start SMIL at 0s");
  }
}

export async function readCard(root, project, report) {
  const contents = await readLocal(root, project.svg);
  const source = contents.toString();
  const { nodes, css, data } = await renderSvg(source, report);
  const svg = nodes[0];
  const title = svg?.children.find(node => node.name === "title");
  if (!title || DomUtils.textContent(title) !== project.title) report("title", "Set <title> to " + project.title);
  const box = svg?.attribs.viewBox?.trim().split(/[\s,]+/).map(Number) ?? [];
  const [, , w, h] = box;
  if (svg?.name !== "svg" || box.length !== 4 || !box.every(Number.isFinite) ||
      !(w > 0 && h > 0) || Math.abs(w / h / 1.618 - 1) > 0.005) {
    report("viewBox", "Use a positive golden-ratio frame such as 0 0 1618 1000");
  }
  if ((data && opaque(data)) || /\bbackground(?:-color)?\s*:\s*(?!transparent\b|none\b)\S/i.test(css)) {
    report("background", "Remove the opaque full-frame backdrop");
  }
  if (!/\bcolor-scheme\s*:\s*light\s+dark\b/i.test(css)) report("color-scheme", "Declare color-scheme: light dark");
  for (const scheme of ["light", "dark"]) {
    const override = new RegExp(String.raw`\[data-color-scheme\s*=\s*["']?${scheme}["']?\s*\][^{}]*\{[^{}]*color-scheme\s*:\s*only\s+${scheme}\b`, "i");
    if (!override.test(css)) report("data-color-scheme", "Add a root override for " + scheme);
  }
  checkAnimation(css, nodes, source, report);
  return contents;
}
