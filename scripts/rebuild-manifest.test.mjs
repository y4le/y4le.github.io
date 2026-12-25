import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { stringify } from "yaml";
import { parseYamlMapping, validateProjectList } from "./project-manifest.mjs";
import { parseArguments, rebuildManifest } from "./rebuild-manifest.mjs";

function project(title, overrides = {}) {
  const slug = title.toLocaleLowerCase("en-US").replaceAll(/[^a-z0-9]+/g, "-");
  return {
    schema: 2,
    title,
    description: `${title} does one useful thing well.`,
    bullets: [`Explains the concrete value of ${title}.`],
    date: { start: "2026-01", end: "present" },
    link: `https://yalethom.as/${slug}/`,
    type: "tool",
    tags: ["testing"],
    skills: ["JavaScript"],
    svg: ".yalethomas/card.svg",
    ...overrides,
  };
}

async function card(title) {
  const source = await readFile(new URL("./starter/card.svg", import.meta.url), "utf8");
  return source.replaceAll("{{title}}", title);
}

async function writeSourceProject(scanRoot, directory, declaration) {
  const metadata = path.join(scanRoot, directory, ".yalethomas");
  await mkdir(metadata, { recursive: true });
  await writeFile(path.join(metadata, "project.yaml"), stringify(declaration));
  if (declaration.svg !== null) {
    await writeFile(path.join(scanRoot, directory, declaration.svg), await card(declaration.title));
  }
}

async function readAggregate(manifestPath) {
  const source = await readFile(manifestPath, "utf8");
  return { source, value: parseYamlMapping(source, manifestPath) };
}

test("rebuild mode replaces projects, copies SVGs, and leaves unrelated files alone", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "y4le-manifest-rebuild-"));
  const scanRoot = path.join(workspace, "sources");
  const siteRoot = path.join(workspace, "site");
  const manifestPath = path.join(siteRoot, "projects.yaml");
  const assetDirectory = path.join(siteRoot, "images", "projects");
  const unrelatedPath = path.join(siteRoot, "index.html");
  const unmatchedAsset = path.join(assetDirectory, "old.svg");

  await mkdir(assetDirectory, { recursive: true });
  await writeFile(unrelatedPath, "do not rebuild me\n");
  await writeFile(unmatchedAsset, "do not delete me\n");
  await writeFile(manifestPath, stringify({ projects: [project("Old", { svg: null })] }));
  await mkdir(path.join(scanRoot, "not-published", ".yalethomas"), { recursive: true });
  await writeSourceProject(scanRoot, "zeta", project("Zeta"));
  await writeSourceProject(scanRoot, "alpha", project("Alpha"));

  const result = await rebuildManifest({ scanRoot, manifestPath, assetDirectory });
  const aggregate = await readAggregate(manifestPath);

  assert.equal(result.mode, "rebuild");
  assert.equal(result.scannedCount, 2);
  assert.equal(Object.hasOwn(aggregate.value, "site"), false);
  assert.deepEqual(validateProjectList(aggregate.value.projects).map(({ title }) => title), ["Alpha", "Zeta"]);
  assert.equal(aggregate.value.projects[0].svg, "images/projects/alpha.svg");
  assert.equal(await readFile(path.join(assetDirectory, "alpha.svg"), "utf8"), await card("Alpha"));
  assert.equal(await readFile(path.join(assetDirectory, "zeta.svg"), "utf8"), await card("Zeta"));
  assert.equal(await readFile(unrelatedPath, "utf8"), "do not rebuild me\n");
  assert.equal(await readFile(unmatchedAsset, "utf8"), "do not delete me\n");
  assert.match(aggregate.source, /start: "2026-01"/);
  assert.match(aggregate.source, /end: "present"/);
});

test("update mode replaces named projects and preserves unmatched entries in slug order", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "y4le-manifest-update-"));
  const scanRoot = path.join(workspace, "sources");
  const siteRoot = path.join(workspace, "site");
  const manifestPath = path.join(siteRoot, "projects.yaml");
  const assetDirectory = path.join(siteRoot, "images", "projects");
  const legacyAsset = path.join(assetDirectory, "legacy.svg");
  const legacy = project("Legacy", { svg: "images/projects/legacy.svg" });
  const staleAlpha = project("Alpha", {
    description: "This stale description should be replaced.",
    svg: null,
  });

  await mkdir(assetDirectory, { recursive: true });
  await writeFile(legacyAsset, "legacy-svg\n");
  await writeFile(manifestPath, stringify({ projects: [legacy, staleAlpha] }));
  await writeSourceProject(scanRoot, "alpha", project("alpha", {
    description: "The current Alpha declaration replaces the stale entry.",
  }));
  await writeSourceProject(scanRoot, "beta", project("Beta"));

  const result = await rebuildManifest({
    scanRoot,
    update: true,
    manifestPath,
    assetDirectory,
  });
  const { value } = await readAggregate(manifestPath);

  assert.equal(result.mode, "update");
  assert.deepEqual(value.projects.map(({ title }) => title), ["alpha", "Beta", "Legacy"]);
  assert.equal(value.projects[0].description, "The current Alpha declaration replaces the stale entry.");
  assert.deepEqual(value.projects[2], legacy);
  assert.equal(await readFile(legacyAsset, "utf8"), "legacy-svg\n");
});

test("validation completes before any manifest or SVG is written", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "y4le-manifest-invalid-"));
  const scanRoot = path.join(workspace, "sources");
  const siteRoot = path.join(workspace, "site");
  const manifestPath = path.join(siteRoot, "projects.yaml");
  const assetDirectory = path.join(siteRoot, "images", "projects");
  const original = stringify({ projects: [] });

  await mkdir(siteRoot, { recursive: true });
  await writeFile(manifestPath, original);
  await writeSourceProject(scanRoot, "one", project("Duplicate", {
    link: "https://yalethom.as/duplicate-one/",
  }));
  await writeSourceProject(scanRoot, "two", project("duplicate", {
    link: "https://yalethom.as/duplicate-two/",
  }));

  await assert.rejects(
    rebuildManifest({ scanRoot, manifestPath, assetDirectory }),
    /duplicate title/i,
  );
  assert.equal(await readFile(manifestPath, "utf8"), original);
  assert.equal(await stat(assetDirectory).catch(() => null), null);
});

test("CLI arguments default to rebuild mode and accept update mode", () => {
  assert.deepEqual(parseArguments(["/tmp/projects"]), {
    help: false,
    scanRoot: "/tmp/projects",
    update: false,
  });
  assert.deepEqual(parseArguments(["--update", "/tmp/projects"]), {
    help: false,
    scanRoot: "/tmp/projects",
    update: true,
  });
  assert.throws(() => parseArguments([]), /directory to scan is required/i);
});

test("the manifest is stored in canonical slug order regardless of the previous order", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "y4le-manifest-canonical-"));
  const scanRoot = path.join(workspace, "sources");
  const siteRoot = path.join(workspace, "site");
  const manifestPath = path.join(siteRoot, "projects.yaml");
  const assetDirectory = path.join(siteRoot, "images", "projects");

  await mkdir(siteRoot, { recursive: true });
  await writeFile(manifestPath, stringify({
    projects: [project("Zeta", { svg: null }), project("Alpha", { svg: null })],
  }));
  await writeSourceProject(scanRoot, "zeta", project("Zeta"));
  await writeSourceProject(scanRoot, "alpha", project("Alpha"));

  await rebuildManifest({ scanRoot, update: true, manifestPath, assetDirectory });
  const { value } = await readAggregate(manifestPath);

  assert.deepEqual(value.projects.map(({ title }) => title), ["Alpha", "Zeta"]);
});

test("rebuild mode migrates a manifest that still carries a site mapping", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "y4le-manifest-migrate-"));
  const scanRoot = path.join(workspace, "sources");
  const siteRoot = path.join(workspace, "site");
  const manifestPath = path.join(siteRoot, "projects.yaml");
  const assetDirectory = path.join(siteRoot, "images", "projects");

  await mkdir(siteRoot, { recursive: true });
  await writeFile(manifestPath, stringify({
    site: { title: "YaleThom.as", link: "https://yalethom.as" },
    projects: [project("Legacy", { svg: null })],
  }));
  await writeSourceProject(scanRoot, "alpha", project("Alpha"));

  const result = await rebuildManifest({ scanRoot, manifestPath, assetDirectory });
  const { value } = await readAggregate(manifestPath);

  assert.equal(result.mode, "rebuild");
  assert.equal(Object.hasOwn(value, "site"), false);
  assert.deepEqual(value.projects.map(({ title }) => title), ["Alpha"]);
});

test("rebuild mode replaces a manifest it cannot parse as a project list", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "y4le-manifest-unparsable-"));
  const scanRoot = path.join(workspace, "sources");
  const siteRoot = path.join(workspace, "site");
  const manifestPath = path.join(siteRoot, "projects.yaml");
  const assetDirectory = path.join(siteRoot, "images", "projects");

  await mkdir(siteRoot, { recursive: true });
  await writeFile(manifestPath, "projects:\n  - schema: 1\n    title: Truncated\n");
  await writeSourceProject(scanRoot, "alpha", project("Alpha"));

  const result = await rebuildManifest({ scanRoot, manifestPath, assetDirectory });
  const { value } = await readAggregate(manifestPath);

  assert.equal(result.mode, "rebuild");
  assert.deepEqual(value.projects.map(({ title }) => title), ["Alpha"]);
});

test("a manifest carrying a site mapping is rejected in update mode", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "y4le-manifest-legacy-site-"));
  const scanRoot = path.join(workspace, "sources");
  const siteRoot = path.join(workspace, "site");
  const manifestPath = path.join(siteRoot, "projects.yaml");
  const assetDirectory = path.join(siteRoot, "images", "projects");

  await mkdir(siteRoot, { recursive: true });
  await writeFile(manifestPath, stringify({
    site: { title: "YaleThom.as", link: "https://yalethom.as" },
    projects: [],
  }));
  await writeSourceProject(scanRoot, "alpha", project("Alpha"));

  await assert.rejects(
    rebuildManifest({ scanRoot, update: true, manifestPath, assetDirectory }),
    /still holds a site mapping; move it to site\.yaml/,
  );
});

test("rejects invalid artwork before copying assets or replacing the list", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "y4le-reject-card-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeSourceProject(root, "alpha", project("Alpha"));
  await writeFile(path.join(root, "alpha/.yalethomas/card.svg"), await card("Not Alpha"));
  const manifestPath = path.join(root, "projects.yaml");
  const assetDirectory = path.join(root, "images");
  await assert.rejects(rebuildManifest({ scanRoot: root, manifestPath, assetDirectory }), /Set <title> to Alpha/);
  await assert.rejects(stat(manifestPath), { code: "ENOENT" });
  await assert.rejects(stat(assetDirectory), { code: "ENOENT" });
});
