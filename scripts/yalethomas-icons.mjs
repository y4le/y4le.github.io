#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

function ico(frames) {
  const directory = Buffer.alloc(6 + frames.length * 16);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(frames.length, 4);
  let offset = directory.length;
  for (const [i, png] of frames.entries()) {
    const entry = 6 + i * 16;
    directory[entry] = directory[entry + 1] = png.readUInt32BE(16);
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(png.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  }
  return Buffer.concat([directory, ...frames]);
}

async function generate() {
  const require = createRequire(path.resolve("package.json"));
  let browser;
  try {
    browser = await require("playwright").chromium.launch();
  } catch (error) {
    throw new Error("In the app, run npm install -D playwright && npx playwright install chromium. " + error.message);
  }
  try {
    const page = await browser.newPage();
    const svg = await readFile("public/favicon.svg", "base64");
    const images = await page.evaluate(async source => {
      const image = new Image();
      image.src = "data:image/svg+xml;base64," + source;
      await image.decode();
      return [16, 32, 48, 180].map(size => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const context = canvas.getContext("2d");
        const margin = size === 180 ? 10 : 0;
        context.fillStyle = "#0e0e0d";
        context.fillRect(0, 0, size, size);
        context.drawImage(image, margin, margin, size - margin * 2, size - margin * 2);
        return canvas.toDataURL().split(",")[1];
      });
    }, svg);
    const frames = images.map(image => Buffer.from(image, "base64"));
    await writeFile("public/apple-touch-icon.png", frames.pop());
    await writeFile("public/favicon.ico", ico(frames));
  } finally {
    await browser.close();
  }
}

generate().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
