import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { PNG } from "pngjs";
import { parse } from "yaml";
import { checkLive } from "./site-check.mjs";

function run(cwd, script, ...args) {
  return spawnSync(process.execPath, [path.join(import.meta.dirname, script), ...args], { cwd, encoding: "utf8" });
}

function check(cwd, ...args) {
  const result = run(cwd, "yalethomas-check.mjs", "--json", ...args);
  const json = JSON.parse(result.stdout);
  assert.equal(result.status, json.ok ? 0 : 1);
  for (const { file, field, fix } of json.errors) assert.ok(file && field && fix);
  return json;
}

async function scaffold(t, ...flags) {
  const dir = await mkdtemp(path.join(tmpdir(), "starter-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const result = run(dir, "new-project.mjs", "toy", "--dir", ".", "--title", "Toy <A> & B", ...flags);
  assert.equal(result.status, 0, result.stderr);
  return dir;
}

test("both starter presets pass source checks, pin CI and refuse overwrites", async t => {
  for (const single of [true, false]) {
    const dir = await scaffold(t, ...single ? ["--single-file"] : []);
    const read = file => readFile(path.join(dir, file), "utf8");
    assert.deepEqual(check(dir, "--slug", "toy"), { ok: true, errors: [], warnings: [] });
    assert.match(await read("index.html"), /Toy &lt;A&gt; &amp; B/);
    const config = await read("vite.config.ts");
    assert.equal(config.includes("iife") && config.includes("Content-Security-Policy"), single);
    const workflow = parse(await read(".github/workflows/pages.yml"));
    assert.ok(workflow.on.push && "pull_request" in workflow.on);
    for (const job of Object.values(workflow.jobs)) {
      for (const { uses } of job.steps) if (uses) assert.match(uses, /@[\da-f]{40}$/);
    }
    assert.match(await read("scripts/dev"), /TAILNET_DEV_LAUNCHER/);
    const retry = run(dir, "new-project.mjs", "oops", "--dir", ".", "--title", "Ouch");
    assert.equal(retry.status, 1);
    assert.match(retry.stderr, /non-empty/);
  }
});

test("source diagnostics include slug, missing SVG and manifest validation", async t => {
  const dir = await scaffold(t);
  await rm(path.join(dir, ".yalethomas/card.svg"));
  assert.deepEqual(check(dir, "--slug", "Toy").errors.map(e => e.field), ["link", "svg"]);
  const file = path.join(dir, ".yalethomas/project.yaml");
  const source = await readFile(file, "utf8");
  await writeFile(file, source.replace(".yalethomas/card.svg", "null"));
  assert.ok(check(dir).ok);
  await writeFile(file, source.replace("schema: 2", "schema: 3"));
  assert.equal(check(dir).errors[0].field, "schema");
});

const links = '<link rel="icon" href="./favicon.svg" type="image/svg+xml"><link rel="icon" href="./favicon.ico">';

test("dist checks real pixels, ICO frames, scoped icon paths, description and signature", async t => {
  const dir = await scaffold(t);
  const dist = path.join(dir, "public");
  const index = path.join(dist, "index.html");
  const html = await readFile(path.join(dir, "index.html"), "utf8");
  await writeFile(index, html);
  const ico = path.join(dist, "favicon.ico");
  await copyFile(path.join(import.meta.dirname, "../favicon.ico"), ico);
  const touch = new PNG({ width: 180, height: 180 });
  touch.data.fill(Buffer.from([14, 14, 13, 255]));
  const png = path.join(dist, "apple-touch-icon.png");
  await writeFile(png, PNG.sync.write(touch));
  const built = () => check(dir, "--dist", "public");
  assert.deepEqual(built().errors, []);

  touch.data[7] = 0;
  touch.data[0] = 255;
  await writeFile(png, PNG.sync.write(touch));
  const bytes = await readFile(ico);
  bytes.writeUInt16LE(2, 4);
  await writeFile(ico, bytes);
  await writeFile(index, html.replace("description", "unused").replace("#c1432e", "#ffff00")
    .replace("./favicon.svg", "/favicon.svg").replace('rel="icon"', 'rel="shortcut icon"'));
  assert.deepEqual(built().errors.map(e => e.field),
    ["description", "signature.dot", "rel", "href", "icon", "frames", "opacity", "ground"]);

  await writeFile(index, `<meta name="description" content="Toy">${links}<script src="app.js"></script>`);
  assert.equal(built().warnings[0].field, "signature");
  const svg = path.join(dist, "favicon.svg");
  await writeFile(svg, (await readFile(svg, "utf8")).replace("#0e0e0d", "#111111"));
  assert.ok(built().errors.some(e => e.field === "ground"));
});

test("live retries stale deployments, checks exact revision, HTTP and image types", async t => {
  let requests = 0, badIcon = false, type = "text/html; charset=utf-8";
  const server = createServer((req, res) => {
    if (req.url === "/toy/") {
      res.setHeader("content-type", type);
      if (++requests === 1) res.statusCode = 503;
      res.end(`<meta name="revision" content="${requests < 3 ? "old" : "abc"}">${links}`);
    } else {
      res.setHeader("content-type", badIcon ? "text/html" : "image/png");
      res.end();
    }
  });
  server.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/toy/`;
  const errors = [];
  const report = (_, field) => errors.push(field);
  await checkLive(url, "abc", report, [1, 1]);
  assert.equal(requests, 3);
  assert.deepEqual(errors, []);
  badIcon = true;
  await checkLive(url, "ab", report, []);
  assert.deepEqual(errors, ["revision", "content-type", "content-type"]);
  type = "text/plain";
  await checkLive(url, null, report, []);
  assert.equal(errors.length, 4);
  requests = 0;
  await checkLive(url, null, report, []);
  assert.equal(errors.at(-1), "status");
});
