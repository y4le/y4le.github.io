import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { stringify } from "yaml";
import { assert, validateProject } from "./project-manifest.mjs";

const usage = 'npm run new -- <slug> --title "Project name" [--single-file] [--dir path]';

async function create() {
  const { values, positionals: [slug, ...rest] } = parseArgs({
    allowPositionals: true,
    options: { title: { type: "string" }, "single-file": { type: "boolean" }, dir: { type: "string" } },
  });
  assert(slug && !rest.length && values.title, usage);
  assert(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug), "Use a lowercase kebab-case slug");
  const project = validateProject({
    schema: 2, title: values.title, description: "A simple counter in your browser.",
    bullets: ["Count button presses until the page reloads."],
    date: { start: new Date().toISOString().slice(0, 7), end: "present" },
    link: `https://yalethom.as/${slug}/`, type: "app", tags: [], skills: ["TypeScript", "JavaScript"],
    svg: ".yalethomas/card.svg",
  });
  const dir = path.resolve(values.dir ?? "../" + slug);
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: import.meta.dirname, encoding: "utf8" }).trim();
  const pkg = {
    name: slug, private: true, type: "module", engines: { node: ">=24" },
    scripts: {
      dev: "vite", "dev:tailnet": "node scripts/dev run --tailnet",
      icons: "yalethomas-icons", build: "tsc --noEmit && vite build",
      check: `npm run build && yalethomas-check --slug ${slug} --dist dist`,
    },
    devDependencies: {
      "@types/node": "24.19.2", playwright: "1.64.0", typescript: "7.0.2", vite: "8.3.7",
      "y4le-github-io": "https://codeload.github.com/y4le/y4le.github.io/tar.gz/" + sha,
    },
  };
  const tsconfig = {
    compilerOptions: {
      target: "ES2022", module: "ESNext", moduleResolution: "Bundler",
      strict: true, noEmit: true, skipLibCheck: true,
    },
    include: ["src", "vite.config.ts"],
  };

  await mkdir(dir, { recursive: true });
  assert(!(await readdir(dir)).length, "Refusing to overwrite non-empty directory " + dir);
  async function write(file, text) {
    const dest = path.join(dir, file);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, text.trim() + "\n", { flag: "wx", mode: file === "scripts/dev" ? 0o755 : 0o644 });
  }
  const title = project.title.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const fields = { slug, title, description: project.description };
  async function template(file, output = file) {
    const text = await readFile(new URL("./starter/" + file, import.meta.url), "utf8");
    await write(output, text.replace(/\{\{(\w+)\}\}/g, (_, key) => fields[key]));
  }
  await write(".gitignore", "node_modules/\ndist/\n.dev/\n.env*");
  await write("package.json", JSON.stringify(pkg, null, 2));
  await write("tsconfig.json", JSON.stringify(tsconfig, null, 2));
  await write(".yalethomas/project.yaml", stringify(project, { lineWidth: 0 }));
  await write("src/main.ts", `const button = document.querySelector("button")!;
let count = 0;
button.addEventListener("click", () => { button.textContent = "Count " + ++count; });`);
  await template("index.html");
  await template("dev", "scripts/dev");
  await template("pages.yml", ".github/workflows/pages.yml");
  await template("card.svg", project.svg);
  await template("favicon.svg", "public/favicon.svg");
  if (values["single-file"]) await template("single-file.ts", "vite.config.ts");
  else await write("vite.config.ts", `import { defineConfig } from "vite";\n\nexport default defineConfig({ base: "/${slug}/" });`);

  const published = spawnSync("git", ["merge-base", "--is-ancestor", sha, "origin/master"], { cwd: import.meta.dirname });
  if (published.status !== 0) {
    console.warn(`Warning: local Git cannot confirm that origin/master contains HEAD ${sha}. The pinned codeload archive must be public before npm install.`);
  }
  console.log(`Created ${dir}. In that directory, run:
npm install && npx playwright install chromium
npm run icons && npm run check
Commit the lockfile and public icons. Replace the demo copy and artwork before publishing.`);
}

create().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
