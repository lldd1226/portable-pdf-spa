"""Local reader and static site export. Python 3.10+."""
import argparse
import json
import re
import shutil
import os
import stat
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PDFJS = "node_modules/pdfjs-dist"
APP = ("index.html", "book/index.html", "book/default.css", "base.css", "reader.css", "home.js", "i18n.js",
       "reader-app.js", "reader-ui.js", "document.js", "notes.js",
       "pdfdiff/pdf-selection-diff.js", "pdfdiff/pdf-connection.js", "pdfdiff/pdf-review-provider.js")
BOOK = ROOT
NOTES = ROOT / "notes"


def local(name, base=ROOT):
    path = (base / name).resolve()
    if not path.is_relative_to(base) or ".git" in path.parts:
        raise ValueError(f"路径超出书库 {name}")
    return path


def identifier(value):
    if not re.fullmatch(r"[\w-]{1,64}", str(value)):
        raise ValueError(f"无效标识 {value}")
    return str(value)


def catalog(selected, config_path=ROOT / "mew-reader.json"):
    config = json.loads(config_path.read_text("utf-8-sig"))
    books = {}
    for entry in config.get("volumes", [config]):
        key = identifier(entry.get("id", "1"))
        if selected and key not in selected:
            continue
        if key in books:
            raise ValueError(f"重复卷号 {key}")
        book = dict(entry, id=key)
        book.setdefault("shortTitle", book["title"])
        for field in ("css", "lang"):
            if field in config:
                book.setdefault(field, config[field])
        if config.get("citation"):
            book["citation"] = config["citation"] | (entry.get("citation") or {})
        books[key] = book
    if not books or set(selected) - books.keys():
        raise ValueError("未找到指定卷册")
    return books, config.get("settings", {}), config.get("title")


def preferences():
    path = ROOT / "default-settings.json"
    if path.is_symlink():
        raise ValueError("不支持设置文件链接")
    return json.loads(path.read_bytes()) if path.is_file() else None


def note_path(user, key, page):
    return local(f"{identifier(user)}/{identifier(key)}/{identifier(page)}.json", NOTES)


def manifest(books, settings, title, user, include=None, files=None):
    for book in books.values():
        book["notes"] = {}
    for directory in sorted(NOTES.glob("*/*")):
        book = books.get(directory.name)
        owner = directory.parent.name
        if not book or (include is not None and owner != include):
            continue
        for path in sorted(directory.glob("*.json")):
            page = path.stem
            if page not in book["files"]:
                continue
            book["notes"].setdefault(page, []).append(identifier(owner))
            if files is not None:
                files[f"notes/{owner}/{book['id']}/{page}.json"] = note_path(owner, book["id"], page)
    data = dict(title=title, settings=settings, volumes=list(books.values()), user=user)
    if user is not None:
        data["preferences"] = preferences()
    return json.dumps(data, ensure_ascii=False, indent=2 if user is None else None).encode()


def assets(disable_pdf):
    yield from APP
    if disable_pdf:
        return
    yield f"{PDFJS}/LICENSE"
    yield f"{PDFJS}/web/pdf_viewer.css"
    for name in ("build/pdf.mjs", "build/pdf.worker.mjs", "web/pdf_viewer.mjs"):
        yield f"{PDFJS}/{name}"
    for folder in ("web/images", "cmaps", "standard_fonts", "wasm", "iccs"):
        for file in local(f"{PDFJS}/{folder}").rglob("*"):
            if file.is_file():
                yield file.relative_to(ROOT).as_posix()

def resources(books, *, exporting=False, disable_pdf=False):
    files = {public_name(name): local(name) for name in assets(disable_pdf)}
    source_type = re.compile(r"\.(html?|css|svg|png|jpe?g|gif|webp|avif|woff2?|ttf|otf|mp3|mp4|webm|ogg)", re.I)

    def add(name, url=None):
        file = local(name, BOOK) if url is None else name
        url = url or file.relative_to(BOOK).as_posix()
        if file.is_relative_to(NOTES) or url.startswith("notes/") or url == "mew-reader.json":
            raise ValueError(f"书籍资源与笔记或配置重叠 {url}")
        if url in files and files[url] != file:
            raise ValueError(f"资源重名 {url}")
        files[url] = file
        return url

    for book in books.values():
        if book.get("css"):
            css = local(book["css"], BOOK)
            if css.suffix.lower() != ".css" or not css.is_file():
                raise ValueError(f"无效样式文件 {css}")
            book["css"] = add(css, css.relative_to(BOOK).as_posix())
        root = local(book["htmlRoot"], BOOK)
        pattern = re.compile(book["pagePattern"].replace("(?<page>", "(?P<page>"))
        pages = book["files"] = {}
        for folder, dirs, names in os.walk(root):
            directory = Path(folder)
            dirs[:] = [] if root == BOOK else [d for d in dirs if not d.startswith(".")]
            for name in sorted(names, key=str.lower):
                file = directory / name
                match = directory == root and pattern.fullmatch(name)
                if match and file.is_file():
                    page = identifier(match["page"] or "")
                    if page.isascii() and page.isdigit():
                        page = str(int(page))
                    if page in pages:
                        raise ValueError(f"页码重复 {file}")
                    if file.is_symlink():
                        file = local(file, BOOK)
                    pages[page] = add(file, file.relative_to(BOOK).as_posix())
                elif not name.startswith(".") and source_type.fullmatch(file.suffix):
                    if not file.is_relative_to(NOTES) and not file.is_symlink() and file.is_file():
                        add(file)
        if not pages:
            raise ValueError(f"没有匹配的正文 {root}")
        if disable_pdf:
            book.pop("pdf", None)
        elif book.get("pdf"):
            pdf = (BOOK / book["pdf"]).resolve()
            if exporting or pdf.is_relative_to(BOOK):
                book["pdf"] = add(pdf)
            else:
                if pdf.suffix.lower() != ".pdf" or ".git" in pdf.parts or not pdf.is_file():
                    raise ValueError(f"无效外部 PDF {pdf}")
                book["pdf"] = add(pdf, f"pdf/{book['id']}.pdf")
        for folder in book.get("assets", []):
            directory = local(folder, BOOK)
            if directory == BOOK or not directory.is_dir():
                raise ValueError(f"无效资源目录 {folder}")
            for file in directory.rglob("*"):
                if file.is_file() and not (disable_pdf and file.suffix.lower() == ".pdf"):
                    add(file)
    return files


def public_name(name):
    if name.startswith(PDFJS + "/"):
        return name.replace(PDFJS, "vendor/pdfjs", 1).replace(".mjs", ".js")
    return name


def export(books, files, settings, title, include):
    data = manifest(books, settings, title, None, include, files)
    out = ROOT / "dist"
    marker = out / ".reader-export"
    if out.exists():
        if out.is_symlink() or out.resolve() != out or not marker.is_file():
            raise ValueError("dist 不是本程序生成的目录")
        shutil.rmtree(out)
    out.mkdir()
    marker.touch()
    (out / ".nojekyll").touch()
    (out / "mew-reader.json").write_bytes(data)
    for name, source in files.items():
        target = out / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
    print(out)


def valid(note):
    if not isinstance(note, dict):
        return False
    fields = {"id", "start", "quote", "text", "color"}
    keys = note.keys()
    if keys != fields:
        if keys != fields | {"prefix", "suffix"}:
            return False
        if not isinstance(note["prefix"], str) or not isinstance(note["suffix"], str):
            return False
    return (type(note["start"]) is int and note["start"] >= 0
            and all(isinstance(note[k], str) for k in ("id", "quote", "text", "color"))
            and note["quote"].strip() and note["color"] in ("gold", "rose", "mint", "blue")
            and re.fullmatch(r"[\w-]{1,64}", note["id"]))


def serve(books, files, settings, title, user, host, port):
    import mimetypes
    import uvicorn
    from fastapi import FastAPI, HTTPException, Request
    from fastapi.responses import RedirectResponse, Response
    from fastapi.staticfiles import StaticFiles

    mimetypes.add_type("text/javascript", ".mjs")
    mimetypes.add_type("text/javascript", ".js")
    mimetypes.add_type("application/wasm", ".wasm")
    app = FastAPI(openapi_url=None)
    static = StaticFiles()

    @app.api_route("/mew-reader.json", methods=["GET", "HEAD"])
    async def library():
        return Response(manifest(books, settings, title, user), media_type="application/json",
                        headers={"Cache-Control": "no-store"})

    @app.api_route("/book", methods=["GET", "HEAD"])
    async def redirect(request: Request):
        return RedirectResponse("/book/?" + request.url.query, status_code=301)

    @app.api_route("/{name:path}", methods=["GET", "HEAD"])
    async def read(name: str, request: Request):
        if name in ("", "book/"):
            name += "index.html"
        match = re.fullmatch(r"notes/([\w-]+)/([\w-]+)/([\w-]+)\.json", name)
        try:
            source = note_path(*match.groups()) if match else files.get(name)
            info = source.stat() if source else None
        except (ValueError, FileNotFoundError, NotADirectoryError):
            raise HTTPException(404)
        if not info or not stat.S_ISREG(info.st_mode):
            raise HTTPException(404)
        response = static.file_response(source, info, request.scope)
        if source.suffix.lower() == ".pdf":
            # PDF.js cancels the full GET before requesting individual byte ranges.
            response.headers["Cache-Control"] = "no-store"
        return response

    async def read_changes(request):
        authority = request.headers.get("host")
        if not authority or request.headers.get("origin") not in (f"http://{authority}", f"https://{authority}"):
            raise HTTPException(403)
        try:
            length = int(request.headers.get("content-length", 0))
            if not 0 < length <= 2_000_000:
                raise HTTPException(413)
            return await request.json()
        except ValueError:
            raise HTTPException(400)

    @app.put("/default-settings.json")
    async def save_preferences(request: Request):
        if request.headers.get("origin") not in (f"http://localhost:{port}", f"http://127.0.0.1:{port}"):
            raise HTTPException(403)
        changes = await read_changes(request)
        current = preferences()
        if current is None:
            raise HTTPException(404)
        keys = {"theme", "readingMode", "splitView", "textPercent", "horizontal", "scale",
                "invert", "paper", "ink", "brightness"}
        if not isinstance(changes, dict) or changes.keys() - keys:
            raise HTTPException(400)
        for key, value in changes.items():
            if isinstance(value, (dict, list)):
                raise HTTPException(400)
            if value is None:
                current.pop(key, None)
            else:
                current[key] = value
        temp = local("default-settings.json.tmp")
        with temp.open("x", encoding="utf8") as stream:
            stream.write(json.dumps(current, ensure_ascii=False, indent=2) + "\n")
        temp.replace(ROOT / "default-settings.json")
        return Response(status_code=204)

    @app.put("/notes/{owner}/{key}/{page}.json")
    async def save(owner: str, key: str, page: str, request: Request):
        if owner != user or page not in books.get(key, {}).get("files", {}):
            raise HTTPException(403)
        path = note_path(user, key, page)
        body = await read_changes(request)
        try:
            notes = body["notes"]
            if not isinstance(notes, list) or not all(map(valid, notes)):
                raise HTTPException(400)
            previous = json.loads(path.read_bytes()) if path.exists() else []
            if body["previous"] != previous:
                raise HTTPException(409)
            if notes:
                path.parent.mkdir(parents=True, exist_ok=True)
                temp = local(path.with_suffix(".tmp"), NOTES)
                temp.write_text(json.dumps(notes, ensure_ascii=False, indent=2) + "\n", "utf8")
                temp.replace(path)
            else:
                path.unlink(missing_ok=True)
        except (ValueError, KeyError, TypeError):
            raise HTTPException(400)
        return Response(status_code=204)

    try:
        uvicorn.run(app, host=host, port=port, proxy_headers=False, timeout_graceful_shutdown=1)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--user","-u", type=identifier)
    parser.add_argument("--port","-p", default=8000, type=int)
    parser.add_argument("--export", action="store_true")
    parser.add_argument("--no-pdf", action="store_true", help="禁用 PDF 对照及卷册 PDF 资源")
    parser.add_argument("--volume","-v", action="append", default=[])
    parser.add_argument("--config","-c", type=Path, default=ROOT / "mew-reader.json")
    parser.add_argument("--notes","-n", type=Path, default=ROOT / "notes")
    parser.add_argument("--host", type=str, default="0.0.0.0")
    args = parser.parse_args()
    config = args.config.resolve()
    BOOK = config.parent
    NOTES = args.notes.resolve()
    if any(folder.is_relative_to(ROOT / "dist") for folder in (BOOK, NOTES)):
        parser.error("配置和笔记不能存放在 dist 中")
    books, settings, title = catalog(args.volume, config)
    defaults = {} if args.export else preferences() or {}
    settings["disablePdf"] = args.no_pdf or defaults.get("disablePdf", settings.get("disablePdf")) is True
    if not args.export and not settings["disablePdf"]:
        books = {key: book for key, book in books.items()
                 if not book.get("pdf") or (BOOK / book["pdf"]).is_file()}
        if not books:
            parser.error("未找到对应的 PDF 文件")
    files = resources(books, exporting=args.export, disable_pdf=settings["disablePdf"])
    print(f"书库 {config}\n笔记 {NOTES}", flush=True)
    if args.export:
        export(books, files, settings, title, args.user)
    else:
        user = args.user or "local"
        host = args.host
        print(f"http://{host}:{args.port}/", flush=True)
        serve(books, files, settings, title, user, host, args.port)
