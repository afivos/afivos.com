// Local preview: builds the site, serves dist/ on http://localhost:8080
// and rebuilds when anything in assets/ changes. Images aren't converted to WebP here (faster).
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { watch } from "node:fs";
import { spawn } from "node:child_process";
import { join, extname, normalize } from "node:path";

const PORT = 8080;
const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".pdf": "application/pdf" };

let building = false, again = false;
function build() {
  if (building) { again = true; return; }
  building = true;
  const p = spawn("node", ["build.mjs"], { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, DEV: "1" } });
  p.on("exit", (code) => {
    building = false;
    console.log(code === 0 ? `Built ${new Date().toLocaleTimeString()} – refresh the page` : "Build failed – see the error above");
    if (again) { again = false; build(); }
  });
}

build();
let timer;
watch("assets", { recursive: true }, () => { clearTimeout(timer); timer = setTimeout(build, 200); });

createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  let file = join("dist", path);
  try { if ((await stat(file)).isDirectory()) file = join(file, "index.html"); } catch {
    if (!extname(file)) file += ".html"; // clean addresses: /about -> about.html
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": types[extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
    res.end(await readFile("dist/404.html").catch(() => "Not found"));
  }
}).listen(PORT, () => console.log(`Preview: http://localhost:${PORT}`));
