// Builds the site into dist/ – does what CodeKit used to do.
// Run: npm run build
import { readFileSync, writeFileSync, mkdirSync, cpSync, readdirSync, statSync, rmSync, existsSync } from "node:fs";
import { join, dirname, relative, resolve } from "node:path";
import * as sass from "sass";
import { minify } from "terser";

const SRC = "assets";
const OUT = "dist";

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// 1. Pages: .kit files → .html (partials start with "_" and are not built)
function kit(file, seen = []) {
  if (seen.includes(file)) throw new Error("Import loop: " + file);
  const text = readFileSync(file, "utf8");
  return text.replace(/<!--\s*@(?:import|include)\s+["']?([^"'\s]+)["']?\s*-->/g, (_, name) => {
    const base = resolve(dirname(file), name);
    const dir = dirname(base), stem = base.slice(dir.length + 1).replace(/\.kit$/, "");
    const options = [join(dir, `_${stem}.kit`), join(dir, `${stem}.kit`)];
    const found = options.find(existsSync);
    if (!found) throw new Error(`Missing import "${name}" in ${file}`);
    return kit(found, [...seen, file]);
  });
}

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const kitDir = join(SRC, "kit");
for (const file of walk(kitDir)) {
  const name = file.split("/").pop();
  if (!name.endsWith(".kit") || name.startsWith("_")) continue;
  const out = join(OUT, relative(kitDir, file).replace(/\.kit$/, ".html"));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, kit(file));
  console.log("page ", out);
}

// 2. Styles
mkdirSync(join(OUT, "css"), { recursive: true });
const css = sass.compile(join(SRC, "scss/style.scss"), { style: "compressed" }).css;
writeFileSync(join(OUT, "css/style.css"), css);
console.log("style", join(OUT, "css/style.css"));

// 3. Scripts
mkdirSync(join(OUT, "js"), { recursive: true });
const js = await minify(readFileSync(join(SRC, "js/scripts.js"), "utf8"));
writeFileSync(join(OUT, "js/scripts.min.js"), js.code);
console.log("js   ", join(OUT, "js/scripts.min.js"));

// 4. Images and root files
cpSync(join(SRC, "img"), join(OUT, "img"), { recursive: true });
for (const f of ["favicon.ico", "apple-touch-icon.png", "FivosAvgerinos_CV.pdf"]) cpSync(f, join(OUT, f));
console.log("done");
