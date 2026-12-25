import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { parseYamlMapping, validateProjectList } from "./project-manifest.mjs";
import { readCard } from "./card-svg.mjs";

const root = path.resolve(import.meta.dirname, "..");
const template = (await readFile(path.join(root, "scripts/starter/card.svg"), "utf8")).replaceAll("{{title}}", "Example");

test("all published cards pass shared source checks", async () => {
  const manifest = await readFile(path.join(root, "projects.yaml"), "utf8");
  for (const project of validateProjectList(parseYamlMapping(manifest, "projects.yaml").projects)) {
    if (project.svg) await readCard(root, project, (field, fix, warning) => {
      assert.ok(warning && project.title === "Veil", `${project.svg}: ${field} ${fix}`);
    });
  }
});

async function fixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), "card-svg-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return async source => {
    const target = path.join(dir, "card.svg");
    if (source) await writeFile(target, source);
    else await symlink(path.join(root, "favicon.svg"), target);
    const issues = [];
    await readCard(dir, { title: "Example", svg: "card.svg" }, field => issues.push(field));
    return issues;
  };
}

test("rejects an escaping symlink, mismatched title, frame, scheme and opaque backdrop", async t => {
  const check = await fixture(t);
  const bad = template.replace("Example", "example").replace("1618", "1000")
    .replace("light dark", "dark").replace('="light"', '="invalid"')
    .replace("</svg>", '<rect width="100%" height="100%" fill="white"/></svg>');
  assert.deepEqual(await check(bad), ["title", "viewBox", "background", "color-scheme", "data-color-scheme"]);
  assert.ok((await check(template.replace("1618 1000", "-1618 -1000"))).includes("viewBox"));
  await assert.rejects((await fixture(t))(null), /inside/);
});

test("rejects active content and external SVG references including escaped values", async t => {
  const check = await fixture(t);
  const issues = await check(template.replace("</svg>", `<script/><foreignObject onload="x"/>
    <image href="&#x68;ttps://example.org/x"/><style>.a { fill:url('//example.org') }</style></svg>`));
  assert.deepEqual(issues, ["script", "foreignObject", "onload", "href", "url"]);
});

test("enforces CSS cycles, shorthand delays and matching SMIL durations", async t => {
  const check = await fixture(t);
  const animated = css => template.replace("</svg>",
    `<style>.a { animation: run 2s infinite; ${css} }</style><animate dur="4s"/></svg>`);
  assert.deepEqual(await check(animated("animation-duration: 4000ms")), []);
  assert.deepEqual(await check(animated("animation: hop 3s, skip 2s -1s; animation-delay: 1s")),
    ["animation-delay", "animation-delay", "animation-duration", "dur"]);
});

test("CSS resets and reduced-motion overrides do not affect normal cycles", async t => {
  const check = await fixture(t);
  const resets = ["none", "initial", "inherit", "unset", "revert", "revert-layer"]
    .map(value => `animation: ${value} !important`).join(";");
  const card = template.replace("</style>", `
    .a { animation: run 2s !important }
    .b { ${resets} }
    @media (prefers-reduced-motion: reduce) {
      .a { animation: none !important }
      .b { animation-duration: .01ms !important }
    }
    .c { animation: loop 4s }
  </style>`);
  assert.deepEqual(await check(card), []);
  assert.deepEqual(await check(card.replace("loop 4s", "loop 3s")), ["animation-duration"]);
});
