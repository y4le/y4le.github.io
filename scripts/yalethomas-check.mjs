#!/usr/bin/env node
import path from "node:path";
import { parseArgs } from "node:util";
import { assert, parseYamlMapping, projectSlug, validateProject } from "./project-manifest.mjs";
import { readCard, readLocal } from "./card-svg.mjs";
import { checkDist, checkLive } from "./site-check.mjs";

const manifest = ".yalethomas/project.yaml";
const usage = "yalethomas-check [root] [--slug slug] [--dist dir] [--live [--rev sha]] [--json]";
const errors = [], warnings = [];
function issue(file, field, fix, warning = false) {
  (warning ? warnings : errors).push({ file, field, fix });
}

async function check() {
  const string = { type: "string" }, boolean = { type: "boolean" };
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { slug: string, dist: string, live: boolean, rev: string, json: boolean, help: boolean },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  assert(positionals.length <= 1 && (values.rev === undefined || values.live), usage);
  assert(![values.rev, values.slug, values.dist].includes(""), usage);
  const [root = "."] = positionals;
  let project;
  try {
    project = validateProject(parseYamlMapping(String(await readLocal(root, manifest)), manifest));
  } catch (error) {
    const field = /^project\.(\S+)|field\(s\): (.+)/.exec(error.message);
    issue(manifest, field?.[1] ?? field?.[2] ?? "project", error.message);
    return;
  }
  if (values.slug !== undefined && values.slug !== projectSlug(project)) {
    issue(manifest, "link", `Set the canonical link to https://yalethom.as/${values.slug}/`);
  }
  if (project.svg) {
    try {
      await readCard(root, project, (...args) => issue(project.svg, ...args));
    } catch (error) {
      issue(project.svg, "svg", error.message);
    }
  }
  if (values.dist) {
    const dist = path.resolve(root, values.dist);
    try {
      await checkDist(project, dist, issue);
    } catch (error) {
      issue(dist + "/index.html", "dist", "Build the project first. " + error.message);
    }
  }
  if (values.live) await checkLive(project.link, values.rev, issue);
}

try {
  await check();
} catch (error) {
  issue("yalethomas-check", "arguments", error.message);
}
if (process.argv.includes("--json") && !process.argv.includes("--help")) {
  console.log(JSON.stringify({ ok: !errors.length, errors, warnings }));
} else if (!process.argv.includes("--help")) {
  for (const item of warnings) console.warn(`Warning: ${item.file} (${item.field}) ${item.fix}`);
  for (const item of errors) console.error(`${item.file} (${item.field}) ${item.fix}`);
  if (!errors.length) console.log("Project checks passed");
}
if (errors.length) process.exitCode = 1;
