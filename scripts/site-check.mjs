import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseDocument, DomUtils } from "htmlparser2";
import { PNG } from "pngjs";
import { opaque, readLocal, renderSvg } from "./card-svg.mjs";
import { assert, projectSlug } from "./project-manifest.mjs";

const { getElementsByTagName: tags, textContent } = DomUtils;
const requiredSizes = [16, 32, 48];

function localURL(href, base) {
  const url = new URL(href, base);
  assert(href && url.origin === base.origin && url.pathname.startsWith(base.pathname),
    `Link a file under ${base.pathname} instead of ${href}`);
  return url;
}

function icons(doc, base, report, live = false) {
  const links = [];
  for (const { attribs: { rel, href, type, sizes } } of tags("link", doc.children)) {
    const tokens = rel?.toLowerCase().split(/\s+/) ?? [];
    const touch = tokens.includes("apple-touch-icon");
    if (!touch && !tokens.includes("icon")) continue;
    if (!live && tokens.includes("shortcut")) report("rel", 'Use rel="icon" without shortcut');
    try {
      const url = localURL(href, base);
      const ext = path.extname(url.pathname).toLowerCase();
      if (!live && touch && ext !== ".png") report("apple-touch-icon", "Link a 180×180 PNG");
      if (!live && ext === ".svg" && type !== "image/svg+xml") report("type", 'Set type="image/svg+xml" on SVG icons');
      links.push({ url, ext, touch, sizes });
    } catch (error) {
      report("href", error.message);
    }
  }
  if (live) {
    if (!links.length) report("icon", "Declare project icons in the live page");
    return links;
  }
  const formats = links.filter(link => !link.touch).map(link => link.ext);
  if (!formats.includes(".svg")) report("icon", "Link a project SVG favicon");
  if (!formats.some(ext => [".png", ".ico"].includes(ext))) report("icon", "Link an ICO or PNG fallback");
  return links;
}

function checkPixels({ width, height, data }, expected, report) {
  if (width !== height || (expected && width !== expected)) {
    report("size", expected ? `Provide a ${expected}×${expected} icon` : "Provide a square favicon");
  }
  if (!opaque(data)) report("opacity", "Make the entire icon opaque");
  const corners = [0, width - 1, width * (height - 1), width * height - 1];
  if (corners.some(i => data[i * 4] !== 14 || data[i * 4 + 1] !== 14 || data[i * 4 + 2] !== 13)) {
    report("ground", "Paint every corner #0e0e0d");
  }
}

function checkIco(bytes, report) {
  const count = bytes.readUInt16LE(4);
  const end = 6 + count * 16;
  assert(bytes.readUInt32LE(0) === 65536 && end <= bytes.length, "Regenerate the ICO directory");
  const frames = new Set();
  for (let offset = 6; offset < end; offset += 16) {
    const size = bytes[offset] || 256;
    const start = bytes.readUInt32LE(offset + 12);
    const length = bytes.readUInt32LE(offset + 8);
    assert(size === (bytes[offset + 1] || 256) && start >= end && length && start + length <= bytes.length,
      "Regenerate the square ICO frames");
    const frame = bytes.subarray(start, start + length);
    if (frame.readUInt32BE() === 0x89504e47) checkPixels(PNG.sync.read(frame), size, report);
    else assert(frame.readUInt32LE() >= 40 && frame.readInt32LE(4) === size && frame.readInt32LE(8) === size * 2 &&
      frame.length >= 40 + size * size, "Regenerate the ICO bitmap");
    frames.add(size);
  }
  if (!requiredSizes.every(size => frames.has(size))) report("frames", "Include 16, 32 and 48 pixel ICO frames");
  return frames;
}

function switcherLabel(anchor) {
  let suffix = "";
  for (let node = anchor.next; node; node = node.next) {
    suffix += textContent(node).trim();
    if (suffix && suffix !== "/") break;
  }
  return "yalethom.as" + suffix;
}

function dotColor(style) {
  return /(?:^|;)\s*color\s*:\s*([^;!]+)/i.exec(style)?.[1].trim().toLowerCase();
}

async function checkSignature(doc, base, dist, label, report) {
  const anchors = tags("a", doc.children);
  const combined = anchors.find(node => textContent(node).trim().startsWith("yalethom.as/"));
  const anchor = combined ?? anchors.find(node => textContent(node).trim() === "yalethom.as");
  if (!anchor) {
    const dynamic = tags("script", doc.children).length > 0;
    return report("signature", `Verify ${label} in the rendered page or add a static publisher link`, dynamic);
  }
  const valid = combined
    ? textContent(anchor).trim() === label && anchor.attribs["aria-label"]?.includes(label)
    : switcherLabel(anchor) === label;
  if (!valid || anchor.attribs.href !== "https://yalethom.as/") {
    report("signature", `Link ${label} to https://yalethom.as/ with aria-label="${label}, publisher home" or use a path switcher`);
  }
  const dot = DomUtils.findOne(node => textContent(node) === ".", anchor.children);
  let color = dotColor(dot?.attribs.style);
  if (!color && dot) {
    const selectors = node => [node.name, "#" + node.attribs.id,
      ...(node.attribs.class?.split(/\s+/).map(c => "." + c) ?? [])];
    const matches = selectors(dot).flatMap(child =>
      [child, ...selectors(anchor).map(parent => parent + " " + child)]);
    const styles = tags("style", doc.children).map(textContent);
    for (const { attribs } of tags("link", doc.children)) {
      if (attribs.rel !== "stylesheet") continue;
      try {
        const url = localURL(attribs.href, base);
        styles.push(String(await readLocal(dist, decodeURIComponent(url.pathname.slice(base.pathname.length)))));
      } catch { /* A missing or external style cannot verify the dot. */ }
    }
    for (const [, selector, rules] of styles.join("\n").matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
      if (selector.split(",").some(s => matches.includes(s.trim()))) color = dotColor(rules) ?? color;
    }
  }
  if (!color || /\bvar\(|^(?:currentcolor|inherit|initial|unset|revert|revert-layer)$/.test(color)) {
    report("signature.dot", "Verify the computed signature dot color is #c1432e in a browser", true);
  } else if (color !== "#c1432e") {
    report("signature.dot", "Set the signature dot color to #c1432e");
  }
}

export async function checkDist(project, dist, issue) {
  const file = path.join(dist, "index.html");
  const report = (field, fix, warning) => issue(file, field, fix, warning);
  const base = new URL(project.link);
  const doc = parseDocument(String(await readLocal(dist, "index.html")));
  if (!tags("meta", doc.children).some(({ attribs: a }) => a.name === "description" && a.content?.trim())) {
    report("description", 'Add <meta name="description" content="…">');
  }
  await checkSignature(doc, base, dist, "yalethom.as/" + projectSlug(project), report);
  for (const { url, ext, touch, sizes } of icons(doc, base, report)) {
    const name = decodeURIComponent(url.pathname.slice(base.pathname.length));
    const problem = (field, fix) => issue(path.join(dist, name), field, fix);
    try {
      const bytes = await readLocal(dist, name);
      if (ext === ".ico") {
        const frames = checkIco(bytes, problem);
        const actual = [...frames].map(size => size + "x" + size);
        if (sizes !== undefined && sizes.toLowerCase().trim().split(/\s+/).some(size => !actual.includes(size))) {
          report("sizes", "Declare only sizes present in " + name + ": " + actual.join(" "));
        }
      }
      if (ext === ".png") checkPixels(PNG.sync.read(bytes), touch ? 180 : null, problem);
      if (ext === ".svg") {
        const image = await renderSvg(String(bytes), problem);
        if (image.data) checkPixels(image, null, problem);
      }
    } catch (error) {
      problem("icon", "Provide a valid local icon. " + error.message);
    }
  }
}

export async function checkLive(link, rev, issue, waits = [2000, 5000, 10000, 15000]) {
  const base = new URL(link);
  for (let attempt = 0; attempt <= waits.length; attempt++) {
    if (attempt) await delay(waits[attempt - 1]);
    const errors = [];
    async function get(url, html = false) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: "manual" });
        const type = response.headers.get("content-type") ?? "";
        if (response.status !== 200) errors.push([url.href, "status", `Serve HTTP 200 (received ${response.status})`]);
        else if (!(html ? /^text\/html(?:;|$)/i : /^image\/[\w.+-]+(?:;|$)/i).test(type)) {
          errors.push([url.href, "content-type", `Serve ${html ? "text/html" : "an image"} (received ${type})`]);
        } else if (html) return await response.text();
        await response.body?.cancel();
      } catch (error) {
        errors.push([url.href, "request", "Check the public route. " + error.message]);
      }
    }
    const html = await get(base, true);
    if (html !== undefined) {
      const doc = parseDocument(html);
      if (rev && !tags("meta", doc.children).some(({ attribs: a }) => a.name === "revision" && a.content === rev)) {
        errors.push([link, "revision", `Deploy <meta name="revision" content="${rev}">`]);
      }
      const links = icons(doc, base, (...args) => errors.push([link, ...args]), true);
      await Promise.all(links.map(({ url }) => get(url)));
    }
    if (!errors.length) return;
    if (attempt === waits.length) errors.forEach(error => issue(...error));
  }
}
