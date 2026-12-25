import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  build: { modulePreload: false, rolldownOptions: { output: { format: "iife" } } },
  plugins: [{
    name: "inline-entry",
    apply: "build",
    enforce: "post",
    generateBundle(_, bundle) {
      const page = bundle["index.html"];
      const chunks = Object.values(bundle).filter(file => file.type === "chunk");
      if (page?.type !== "asset" || chunks.length !== 1) this.error("Expected one page and one script");
      const [entry] = chunks;
      const html = String(page.source);
      const tag = /<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/;
      if (html.match(tag)?.[1] !== "./" + entry.fileName) this.error("Missing Vite entry");
      const script = entry.code.replace(/<\/script/gi, "<\\/script");
      const policy = "default-src 'none'; img-src 'self' data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'";
      page.source = html.replace(tag, "")
        .replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${policy}">`)
        .replace("</body>", () => `<script>${script}</script>\n</body>`);
      delete bundle[entry.fileName];
    },
  }],
});
