import fs from "node:fs";
import path from "node:path";
import { createServer } from "node:http";
import { parseArgs, isDeepStrictEqual } from "node:util";
import { pipeline } from "node:stream/promises";

const { values: args } = parseArgs({ options: {
  config: { type: "string", short: "c" },
  notes: { type: "string", short: "n" },
  user: { type: "string", short: "u" },
  port: { type: "string", short: "p", default: "8000" },
  volume: { type: "string", short: "v", multiple: true, default: [] },
  "no-pdf": { type: "boolean" },
  export: { type: "boolean" },
  host: {type: "string"}
} });
const root = import.meta.dirname;
const configPath = path.resolve(args.config ?? path.join(root, "mew-reader.json"));
const bookRoot = path.dirname(configPath);
const notes = path.resolve(args.notes ?? path.join(root, "notes"));
const dist = path.join(root, "dist");
for (const dir of [bookRoot, notes]) {
  if (inside(dist, dir)) throw Error("配置和笔记不能存放在 dist 中");
}
console.log("书库", configPath, "\n笔记", notes);
const port = Number(args.port);
const host = args.host || process.env.HOST || "0.0.0.0";
const idPattern = /^[\p{L}\p{N}_-]{1,64}$/u;
const notePattern = /^notes\/([\p{L}\p{N}_-]+)\/([\p{L}\p{N}_-]+)\/([\p{L}\p{N}_-]{1,64})\.json$/u;
const user = args.user ?? "local";
if (!idPattern.test(user)) throw Error("无效作者名");

function inside(base, file) {
  const rel = path.relative(base, file);
  return !path.isAbsolute(rel) && rel.split(path.sep)[0] !== "..";
}

function local(name, base = root) {
  const file = path.resolve(base, name);
  const relative = path.relative(base, file);
  if (path.isAbsolute(relative) || relative.split(path.sep).some(part =>
    part === ".." || part.toLowerCase() === ".git")) throw Error("无效路径 " + name);
  for (let p = file; p !== base; p = path.dirname(p)) {
    if (fs.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink())
      throw Error("不支持链接目录或文件 " + p);
  }
  return file;
}

function relative(file, base = root) {
  return path.relative(base, file).split(path.sep).join("/");
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

const config = readJson(configPath);
const preferenceFile = "default-settings.json";
function readPreferences() {
  if (args.export) return;
  const file = local(preferenceFile);
  if (fs.existsSync(file)) return readJson(file);
}
const settings = config.settings ?? {};
settings.disablePdf = args["no-pdf"] === true || (readPreferences()?.disablePdf ?? settings.disablePdf) === true;
const files = new Map();
const pdfjs = "node_modules/pdfjs-dist/";

function add(name, base = root, alias) {
  const file = alias ? name : local(name, base);
  const src = alias ?? relative(file, base);
  if (inside(notes, file) || src.startsWith("notes/") || src === "mew-reader.json")
    throw Error("书籍资源与笔记或配置重叠 " + src);
  const url = src.startsWith(pdfjs)
    ? src.replace(pdfjs, "vendor/pdfjs/").replace(/\.mjs$/, ".js") : src;
  if (files.has(url) && files.get(url) !== file) throw Error("资源重名 " + url);
  files.set(url, file);
  return url;
}

function addFolder(name, base = root, pages, pattern) {
  const dir = local(name, base);
  if (dir === base && !pages) throw Error("资源目录不能是项目根目录");
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, item.name);
    const match = pattern?.exec(item.name);
    if (match && item.isFile()) {
      const page = match.groups?.page?.replace(/^0+(?=\d+$)/, "");
      if (!page || !idPattern.test(page) || page in pages)
        throw Error("页码无效或重复 " + item.name);
      pages[page] = add(file, base, relative(file, base));
      continue;
    }
    if (pages && (item.name.startsWith(".") || inside(notes, file))) continue;
    if (item.isDirectory()) {
      if (dir !== base) addFolder(file, base, pages);
      continue;
    }
    if (pages && !/\.(html?|css|svg|png|jpe?g|gif|webp|avif|woff2?|ttf|otf|mp3|mp4|webm|ogg)$/i.test(item.name)) continue;
    if (!item.isFile() || (settings.disablePdf && /\.pdf$/i.test(file))) continue;
    add(file, base);
  }
}

["index.html", "book/index.html", "book/default.css", "base.css", "reader.css", "home.js", "i18n.js", "reader-app.js",
  "reader-ui.js", "document.js", "notes.js", "pdfdiff/pdf-selection-diff.js", "pdfdiff/pdf-connection.js",
  "pdfdiff/pdf-review-provider.js"].forEach(name => add(name));
add(pdfjs + "LICENSE");
add(pdfjs + "web/pdf_viewer.css");
if (!settings.disablePdf) {
  for (const file of ["build/pdf.mjs", "build/pdf.worker.mjs", "web/pdf_viewer.mjs"]) add(pdfjs + file);
  for (const dir of ["web/images", "cmaps", "standard_fonts", "wasm", "iccs"]) addFolder(pdfjs + dir);
}
const books = new Map();
const selected = new Set();
for (const entry of config.volumes ?? [config]) {
  const id = String(entry.id ?? "1");
  if (args.volume.length && !args.volume.includes(id)) continue;
  if (!idPattern.test(id) || selected.has(id)) throw Error("卷号无效或重复 " + id);
  selected.add(id);
  const pdf = !settings.disablePdf && entry.pdf && path.resolve(bookRoot, entry.pdf);
  if (pdf && !args.export && !fs.statSync(pdf, { throwIfNoEntry: false })?.isFile()) continue;
  const pattern = new RegExp("^(?:" + entry.pagePattern + ")$");
  const pages = {};
  addFolder(entry.htmlRoot, bookRoot, pages, pattern);
  if (!Object.keys(pages).length) throw Error("没有匹配的正文 " + entry.htmlRoot);
  const book = { ...entry, id, files: pages, shortTitle: entry.shortTitle ?? entry.title };
  book.lang ??= config.lang;
  if (book.css === undefined) book.css = config.css;
  if (config.citation) book.citation = { ...config.citation, ...entry.citation };
  if (book.css) {
    const css = local(book.css, bookRoot);
    if (!/\.css$/i.test(css) || !fs.statSync(css).isFile()) throw Error("无效样式文件 " + css);
    book.css = add(css, bookRoot, relative(css, bookRoot));
  }
  if (settings.disablePdf) delete book.pdf;
  else if (pdf) {
    if (args.export || inside(bookRoot, pdf)) book.pdf = add(pdf, bookRoot);
    else {
      const file = fs.realpathSync(pdf);
      if (path.extname(file).toLowerCase() !== ".pdf" || file.toLowerCase().split(path.sep).includes(".git") || !fs.statSync(file).isFile())
        throw Error("无效外部 PDF " + file);
      book.pdf = add(file, bookRoot, `pdf/${book.id}.pdf`);
    }
  }
  for (const dir of book.assets ?? []) addFolder(dir, bookRoot);
  books.set(id, book);
}
if (!selected.size || args.volume.some(id => !selected.has(id))) throw Error("未找到指定卷册");
if (!books.size) throw Error("未找到对应的 PDF 文件");

function manifest() {
  const owners = fs.existsSync(notes) ? fs.readdirSync(notes)
    .filter(owner => idPattern.test(owner) && (!args.export || !args.user || owner === user)).sort() : [];
  for (const book of books.values()) {
    book.notes = {};
    for (const owner of owners) {
      const dir = local(path.join(owner, book.id), notes);
      if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
      for (const file of fs.readdirSync(dir)) {
        const page = file.match(/^(.+)\.json$/)?.[1];
        if (!page || !Object.hasOwn(book.files, page)) continue;
        (book.notes[page] ??= []).push(owner);
        if (args.export) files.set("notes/" + owner + "/" + book.id + "/" + file, local(path.join(dir, file), notes));
      }
    }
  }
  return JSON.stringify({ title: config.title, settings, preferences: readPreferences(), volumes: [...books.values()], user: args.export ? null : user }, null, 2);
}

function exportSite() {
  const data = manifest();
  const out = local("dist");
  const marker = local("dist/.reader-export");
  if (fs.existsSync(out)) {
    if (!fs.statSync(marker, { throwIfNoEntry: false })?.isFile())
      throw Error("dist 不是本程序生成的目录");
    fs.rmSync(out, { recursive: true });
  }
  fs.mkdirSync(out);
  fs.writeFileSync(marker, "");
  fs.writeFileSync(path.join(out, ".nojekyll"), "");
  fs.writeFileSync(path.join(out, "mew-reader.json"), data);
  for (const [name, file] of files) {
    const target = path.join(out, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(file, target);
  }
  console.log(out);
}

function valid(note) {
  if (!note) return false;
  const size = Object.keys(note).length;
  return (size === 5 ||
    (size === 7 && typeof note.prefix === "string" && typeof note.suffix === "string")) && typeof note.id === "string" &&
    idPattern.test(note.id) && Number.isSafeInteger(note.start) && note.start >= 0 &&
    typeof note.quote === "string" && note.quote.trim() && typeof note.text === "string" &&
    ["gold", "rose", "mint", "blue"].includes(note.color);
}

async function save(req, name) {
  const host = req.headers.host;
  const match = notePattern.exec(name);
  if (!match && name !== preferenceFile) return 404;
  if (!host || ![`http://${host}`, `https://${host}`].includes(req.headers.origin)) return 403;
  if (!match && ![`http://localhost:${port}`, `http://127.0.0.1:${port}`].includes(req.headers.origin)) return 403;
  const size = Number(req.headers["content-length"]);
  if (!(size > 0 && size <= 2_000_000)) return 413;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return 400;
  }
  if (!match) {
    const current = readPreferences();
    if (!current) return 404;
    if (!body || typeof body !== "object" || Array.isArray(body)) return 400;
    for (const [key, value] of Object.entries(body)) {
      if (!["theme", "readingMode", "splitView", "textPercent", "horizontal", "scale", "invert",
        "paper", "ink", "brightness"].includes(key) || (value !== null && typeof value === "object")) return 400;
      if (value === null) delete current[key];
      else current[key] = value;
    }
    const temp = local(preferenceFile + ".tmp");
    fs.writeFileSync(temp, JSON.stringify(current, null, 2) + "\n", { flag: "wx" });
    fs.renameSync(temp, local(preferenceFile));
    return 204;
  }
  const [, owner, id, page] = match;
  if (owner !== user || !Object.hasOwn(books.get(id)?.files ?? {}, page)) return 403;
  if (!Array.isArray(body?.notes) || !body.notes.every(valid) || !("previous" in body)) return 400;

  // Keep comparison and replacement synchronous so two requests cannot interleave.
  const file = local(name.slice(6), notes);
  const previous = fs.existsSync(file) ? readJson(file) : [];
  if (!isDeepStrictEqual(previous, body.previous)) return 409;
  if (body.notes.length) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = local(file.replace(/\.json$/, ".tmp"), notes);
    fs.writeFileSync(temp, JSON.stringify(body.notes, null, 2) + "\n");
    fs.renameSync(temp, file);
  } else {
    fs.rmSync(file, { force: true });
  }
  return 204;
}

const types = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript",
  ".json": "application/json", ".pdf": "application/pdf", ".wasm": "application/wasm",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".htm": "text/html; charset=utf-8", ".avif": "image/avif",
  ".gif": "image/gif", ".webp": "image/webp", ".woff2": "font/woff2",
  ".mp3": "audio/mpeg", ".mp4": "video/mp4", ".webm": "video/webm", ".ogg": "audio/ogg"
};

async function handle(req, res) {
  const url = new URL(req.url, "http://localhost");
  let name = decodeURIComponent(url.pathname.slice(1));
  if (req.method === "PUT") return res.writeHead(await save(req, name)).end();
  if (!["GET", "HEAD"].includes(req.method)) return res.writeHead(405).end();
  if (name === "book") return res.writeHead(301, { Location: "/book/" + url.search }).end();
  if (!name || name === "book/") name += "index.html";
  if (name === "mew-reader.json") {
    const data = Buffer.from(manifest());
    return res.writeHead(200, { "Content-Type": types[".json"], "Content-Length": data.length,
      "Cache-Control": "no-store" }).end(data);
  }
  const file = notePattern.test(name) ? local(name.slice(6), notes) : files.get(name);
  const stat = file && fs.statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) return res.writeHead(404).end();
  res.writeHead(200, {
    "Content-Type": types[path.extname(name).toLowerCase()] ?? "application/octet-stream",
    "Content-Length": stat.size
  });
  if (req.method === "HEAD") return res.end();
  await pipeline(fs.createReadStream(file), res);
}

if (args.export) exportSite();
else createServer((req, res) => {
  handle(req, res).catch(error => {
    if (res.destroyed) return;
    if (res.headersSent) return res.destroy();
    console.error(error);
    res.writeHead(error instanceof URIError ? 400 : 500).end();
  });
}).listen(port, host, () => console.log(`http://${host.includes(":") ? `[${host}]` : host}:${port}/`));
