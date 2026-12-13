// Builds the site into dist/ – does what CodeKit used to do, plus image optimisation.
// Run: npm run build
import { readFileSync, writeFileSync, mkdirSync, cpSync, readdirSync, statSync, rmSync, existsSync } from "node:fs";
import { join, dirname, relative, resolve, extname } from "node:path";
import * as sass from "sass";
import { minify } from "terser";
import sharp from "sharp";

const SRC = "assets";
const OUT = "dist";

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

// 1. Images: copy, and make a lossless WebP of every PNG/GIF (identical pixels, smaller file).
//    The original stays alongside; pages use the WebP only where it is smaller.
const imgSrc = join(SRC, "img");
const imgOut = join(OUT, "img");
const webp = new Map(); // "/img/x.png" -> "/img/x.webp"
const sizes = new Map(); // "/img/x.png" -> { width, height }
for (const file of walk(imgSrc)) {
  const rel = relative(imgSrc, file);
  const out = join(imgOut, rel);
  mkdirSync(dirname(out), { recursive: true });
  cpSync(file, out);
  const url = "/img/" + rel.split("\\").join("/");
  const ext = extname(file).toLowerCase();
  if (![".png", ".gif", ".jpg", ".jpeg"].includes(ext)) continue;
  const meta = await sharp(file).metadata();
  sizes.set(url, { width: meta.width, height: meta.pageHeight || meta.height });
  if ((ext === ".png" || ext === ".gif") && !process.env.DEV) {
    const buf = await sharp(file, { animated: true }).webp({ lossless: true, exact: true, effort: 4 }).toBuffer();
    if (buf.length < statSync(file).size) {
      const outWebp = out.replace(/\.(png|gif)$/i, ".webp");
      writeFileSync(outWebp, buf);
      webp.set(url, url.replace(/\.(png|gif)$/i, ".webp"));
    }
  }
}
console.log(`images: ${sizes.size}, webp: ${webp.size}`);

// 2. Pages: .kit files → .html (partials start with "_" and are not built)
//    Supports CodeKit's <!-- @import name --> and <!-- $var = value --> / <!-- $var -->.
function expandImports(file, seen = []) {
  if (seen.includes(file)) throw new Error("Import loop: " + file);
  const text = readFileSync(file, "utf8");
  return text.replace(/<!--\s*@(?:import|include)\s+["']?([^"'\s]+)["']?\s*-->/g, (_, name) => {
    const base = resolve(dirname(file), name);
    const dir = dirname(base), stem = base.slice(dir.length + 1).replace(/\.kit$/, "");
    const found = [join(dir, `_${stem}.kit`), join(dir, `${stem}.kit`)].find(existsSync);
    if (!found) throw new Error(`Missing import "${name}" in ${file}`);
    return expandImports(found, [...seen, file]);
  });
}

function applyVariables(text, file) {
  const vars = {};
  return text
    .replace(/<!--\s*\$([\w-]+)\s*=\s*([\s\S]*?)\s*-->\n?|<!--\s*\$([\w-]+)\s*-->/g, (_, setName, value, getName) => {
      if (setName) { vars[setName] = value; return ""; }
      if (!(getName in vars)) throw new Error(`Variable $${getName} not set in ${file}`);
      return vars[getName];
    });
}

// Image tags: use WebP where smaller, add width/height (no layout jumps) and lazy loading.
// The first image on a page loads straight away, as it's usually visible.
function improveImages(html, pageUrl) {
  let count = 0;
  return html.replace(/<img\b([^>]*?)\s*\/?>/g, (tag, attrs) => {
    const src = (attrs.match(/\ssrc="([^"]+)"/) || [])[1];
    if (!src) return tag;
    const abs = new URL(src, "https://afivos.com" + pageUrl).pathname;
    if (webp.has(abs)) attrs = attrs.replace(/\ssrc="[^"]+"/, ` src="${webp.get(abs)}"`);
    const size = sizes.get(abs);
    if (size && !/\swidth=/.test(attrs)) attrs += ` width="${size.width}" height="${size.height}"`;
    attrs = attrs.replace(/\sclass="lozad"/, "").replace(/\blozad\s+/, "");
    if (count++ > 0 && !/\sloading=/.test(attrs)) attrs += ` loading="lazy"`;
    if (!/\sdecoding=/.test(attrs)) attrs += ` decoding="async"`;
    return `<img${attrs}>`;
  });
}

const kitDir = join(SRC, "kit");
for (const file of walk(kitDir)) {
  const name = file.split("/").pop();
  if (!name.endsWith(".kit") || name.startsWith("_")) continue;
  const relHtml = relative(kitDir, file).replace(/\.kit$/, ".html");
  const pageUrl = "/" + relHtml.split("\\").join("/");
  const html = improveImages(applyVariables(expandImports(file), file), pageUrl);
  const out = join(OUT, relHtml);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html);
  console.log("page ", out);
}

// 3. Styles
mkdirSync(join(OUT, "css"), { recursive: true });
const css = sass.compile(join(SRC, "scss/style.scss"), { style: "compressed", silenceDeprecations: ["import", "global-builtin", "color-functions"] }).css;
writeFileSync(join(OUT, "css/style.css"), css);

// 4. Scripts
mkdirSync(join(OUT, "js"), { recursive: true });
const js = await minify(readFileSync(join(SRC, "js/scripts.js"), "utf8"));
writeFileSync(join(OUT, "js/scripts.min.js"), js.code);

// 5. Root files
for (const f of ["favicon.ico", "apple-touch-icon.png", "FivosAvgerinos_CV.pdf"]) cpSync(f, join(OUT, f));
console.log("done");
