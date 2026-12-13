// Builds the site into dist/.  Run: npm run build   (npm run dev for a local preview)
//
// - Pages: assets/kit/*.kit (CodeKit-style @import partials and $variables) -> HTML
// - Styles: assets/scss -> one minified CSS file, with a content hash in its name
// - Script: assets/js -> one minified JS file, with a content hash in its name
// - Images: only images the pages actually use are published. PNG/GIF become lossless
//   WebP (identical pixels). Large images also get smaller copies so phones download less;
//   the browser picks the right size (srcset). Originals are never changed.
// - Also writes: fonts, sitemap.xml, robots.txt, site.webmanifest, _headers and _redirects.

import { readFileSync, writeFileSync, mkdirSync, cpSync, readdirSync, statSync, rmSync, existsSync } from "node:fs";
import { join, dirname, relative, resolve, extname, basename } from "node:path";
import { createHash } from "node:crypto";
import * as sass from "sass";
import { minify } from "terser";
import sharp from "sharp";

const SRC = "assets";
const OUT = "dist";
const SITE = "https://afivos.com";
const DEV = !!process.env.DEV; // quick builds for local preview: no image conversion

const hash = (buf) => createHash("sha256").update(buf).digest("hex").slice(0, 10);
const walk = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const write = (file, data) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, data); };

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// ---------- 1. Styles and script (hashed names, so browsers can cache them for a year) ----------
const css = sass.compile(join(SRC, "scss/style.scss"), { style: "compressed" }).css;
const cssUrl = `/css/style.${hash(css)}.css`;
write(join(OUT, cssUrl), css);

const js = (await minify(readFileSync(join(SRC, "js/scripts.js"), "utf8"))).code;
const jsUrl = `/js/scripts.${hash(js)}.js`;
write(join(OUT, jsUrl), js);

// ---------- 2. Fonts (self-hosted Inter) ----------
const fontDir = "node_modules/@fontsource-variable/inter/files";
write(join(OUT, "fonts/inter-latin.woff2"), readFileSync(join(fontDir, "inter-latin-wght-normal.woff2")));
write(join(OUT, "fonts/inter-latin-ext.woff2"), readFileSync(join(fontDir, "inter-latin-ext-wght-normal.woff2")));

// ---------- 3. Pages ----------
function expandImports(file, seen = []) {
  if (seen.includes(file)) throw new Error("Import loop: " + file);
  return readFileSync(file, "utf8").replace(/<!--\s*@(?:import|include)\s+["']?([^"'\s]+)["']?\s*-->/g, (_, name) => {
    const base = resolve(dirname(file), name);
    const dir = dirname(base), stem = basename(base).replace(/\.kit$/, "");
    const found = [join(dir, `_${stem}.kit`), join(dir, `${stem}.kit`)].find(existsSync);
    if (!found) throw new Error(`Missing import "${name}" in ${file}`);
    return expandImports(found, [...seen, file]);
  });
}

function applyVariables(text, file) {
  const vars = {};
  const html = text.replace(/<!--\s*\$([\w-]+)\s*=\s*([\s\S]*?)\s*-->\n?|<!--\s*\$([\w-]+)\s*-->/g, (_, setName, value, getName) => {
    if (setName) { vars[setName] = value; return ""; }
    if (!(getName in vars)) throw new Error(`Variable $${getName} not set in ${file}`);
    return vars[getName];
  });
  return { html, vars };
}

const kitDir = join(SRC, "kit");
const pages = [];
for (const file of walk(kitDir)) {
  if (!file.endsWith(".kit") || basename(file).startsWith("_")) continue;
  const rel = relative(kitDir, file).replace(/\.kit$/, ".html");
  const { html, vars } = applyVariables(expandImports(file), file);
  pages.push({ rel, html, vars, url: vars.path });
}

// Which images do the pages use? Only those get published.
const used = new Set();
for (const p of pages) {
  for (const m of p.html.matchAll(/src="(\/img\/[^"]+)"/g)) used.add(m[1]);
  used.add("/img/" + p.vars.image);
}

// ---------- 4. Images ----------
const images = new Map(); // "/img/x.png" -> { width, height, src, srcset }
const WIDTHS = [640, 1024, 1440];
for (const url of used) {
  const file = join(SRC, url);
  if (!existsSync(file)) throw new Error("Missing image " + url);
  write(join(OUT, url), readFileSync(file)); // the original is always published too
  const ext = extname(file).toLowerCase();
  if (![".png", ".gif", ".jpg", ".jpeg"].includes(ext)) continue;

  const meta = await sharp(file).metadata();
  const width = meta.width, height = meta.pageHeight || meta.height;
  const info = { width, height, src: url, srcset: [] };
  images.set(url, info);
  if (DEV) continue;

  const animated = (meta.pages || 1) > 1;
  const stem = url.replace(/\.\w+$/, "");

  // Full size: PNG/GIF -> lossless WebP (exactly the same pixels). JPG stays as it is.
  if (ext === ".png" || ext === ".gif") {
    const buf = await sharp(file, { animated: true }).webp({ lossless: true, exact: true, effort: 4 }).toBuffer();
    if (buf.length < statSync(file).size) {
      write(join(OUT, `${stem}.webp`), buf);
      info.src = `${stem}.webp`;
    }
  }
  info.srcset.push(`${info.src} ${width}w`);

  // Smaller copies for smaller screens: same quality, fewer pixels
  if (!animated) {
    for (const w of WIDTHS.filter((w) => w < width * 0.85)) {
      const resized = sharp(file).resize({ width: w });
      const buf = ext === ".png"
        ? await resized.webp({ lossless: true, exact: true, effort: 4 }).toBuffer()
        : await resized.webp({ quality: 90, effort: 4 }).toBuffer();
      write(join(OUT, `${stem}-${w}.webp`), buf);
      info.srcset.unshift(`${stem}-${w}.webp ${w}w`);
    }
  }
}
console.log(`images: ${used.size} published (of ${walk(join(SRC, "img")).length} in assets/img)`);

const SIZES = {
  card: "(min-width: 1024px) 52vw, 85vw", // homepage and About photo
  full: "85vw",                           // project pages
};

function improveImages(html) {
  let first = true;
  return html.replace(/<img\b([^>]*?)\s*\/?>/g, (tag, attrs) => {
    const src = (attrs.match(/\ssrc="([^"]+)"/) || [])[1];
    const info = src && images.get(src);
    const sizesKey = (attrs.match(/\sdata-sizes="(\w+)"/) || [])[1];
    attrs = attrs.replace(/\sdata-sizes="\w+"/, "");
    if (info) {
      attrs = attrs.replace(/\ssrc="[^"]+"/, ` src="${info.src}"`);
      if (info.srcset.length > 1 && sizesKey) attrs += ` srcset="${info.srcset.join(", ")}" sizes="${SIZES[sizesKey]}"`;
      if (!/\swidth=/.test(attrs)) attrs += ` width="${info.width}" height="${info.height}"`;
      // The first big image is probably on screen: load it straight away. The rest load as you scroll.
      if (sizesKey && first) { first = false; if (!/fetchpriority/.test(attrs)) attrs += ` fetchpriority="high"`; }
      else if (!/\sloading=/.test(attrs)) attrs += ` loading="lazy"`;
    }
    if (!/\sdecoding=/.test(attrs)) attrs += ` decoding="async"`;
    return `<img${attrs}>`;
  });
}

function finishPage(page) {
  let html = page.html;
  html = html.replace('href="/css/style.css"', `href="${cssUrl}"`).replace('src="/js/scripts.js"', `src="${jsUrl}"`);
  // Mark the current menu item
  html = html.replace(/<a href="(\/[^"]*)">(Projects|Information)<\/a>/g, (m, href, label) => {
    if (href === page.url) return `<a href="${href}" aria-current="page">${label}</a>`;
    if (href === "/" && page.url.startsWith("/work/")) return `<a href="${href}" aria-current="true">${label}</a>`;
    return m;
  });
  // Tell screen reader users when a link opens a new tab
  html = html.replace(/(<a\b[^>]*target="_blank"[^>]*>)([\s\S]*?)<\/a>/g,
    (m, open, text) => `${open}${text}<span class="visually-hidden"> (opens in a new tab)</span></a>`);
  html = improveImages(html);
  // Drop source comments and extra blank lines
  html = html.replace(/<!--(?!\[if)[\s\S]*?-->/g, "").replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, "\n\n");
  return html;
}

for (const page of pages) {
  write(join(OUT, page.rel), finishPage(page));
  console.log("page ", page.url);
}

// ---------- 5. Small files ----------
for (const f of ["favicon.ico", "apple-touch-icon.png"]) cpSync(f, join(OUT, f));

write(join(OUT, "site.webmanifest"), JSON.stringify({
  name: "Fivos Avgerinos",
  short_name: "Fivos",
  icons: [{ src: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  theme_color: "#ffffff",
  background_color: "#ffffff",
  display: "browser",
}, null, 2));

const indexable = pages.filter((p) => p.vars.robots.startsWith("index"));
write(join(OUT, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  indexable.map((p) => `  <url><loc>${SITE}${p.url}</loc></url>`).join("\n") + `\n</urlset>\n`);

write(join(OUT, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);

// Caching and basic security headers for Cloudflare Pages
write(join(OUT, "_headers"), `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()

/css/*
  Cache-Control: public, max-age=31536000, immutable

/js/*
  Cache-Control: public, max-age=31536000, immutable

/fonts/*
  Cache-Control: public, max-age=31536000, immutable

/img/*
  Cache-Control: public, max-age=2592000, stale-while-revalidate=86400
`);

// Old addresses that no longer exist
write(join(OUT, "_redirects"), `/FivosAvgerinos_CV.pdf / 301\n/_lab.html / 301\n`);

console.log("done");
