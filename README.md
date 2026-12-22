# 便携式 PDF 对照阅读器

[English](#english) · [Deutsch](#deutsch)

使用 Python 3.10+ 或 Node.js 22.16+，以及支持 CSS Custom Highlight、CSS @scope、Intl.Segmenter 的现代浏览器。Python 本机服务需先运行 `python -m pip install "fastapi>=0.135.1" "starlette>=0.52.1" uvicorn`。Python 静态导出和 Node.js 后端只用标准库。首次安装 PDF.js 依赖时在仓库根目录运行 `npm install --omit=optional`。运行和导出都不需要 CDN。

## Node.js 快速启动

`node server.js` 与 `python server.py` 二选一即可。两版共用配置、笔记、端口和导出目录，参数相同。请避免同时运行两个服务写入同一份笔记。

```powershell
node server.js --user alice
```

静态导出可运行 `node server.js --export --user alice --volume 6`。下文 Python 示例均可替换为对应的 Node.js 命令，静态预览可直接使用任意 HTTP 静态服务器。

## 本机阅读

```powershell
python server.py --host 127.0.0.1 --user alice
```

打开 [书库](http://127.0.0.1:8000/) 或 [第六卷第 31 页](http://127.0.0.1:8000/book/?v=6&p=31)。可用 `--port 8100` 改端口。

### 监听地址与访问安全

Python 和 Node.js 都可用 `--host` 指定监听地址。Node.js 还支持环境变量 `HOST`，命令行参数优先。修改后重启服务。

| 使用范围 | 启动参数 | 访问方式 |
| --- | --- | --- |
| 仅本机 | `--host 127.0.0.1` | 在本机打开 `http://127.0.0.1:8000/` |
| 指定网卡 | `--host 192.168.1.20` | 将示例 IP 换成服务器实际的局域网 IP，其他设备打开 `http://192.168.1.20:8000/` |
| 所有 IPv4 网卡（默认） | `--host 0.0.0.0` | 用服务器实际 IP 或域名访问 |

**服务没有账户认证。** 能访问服务的人都能读取书籍和笔记，也能修改或删除当前作者（`--user`，默认 `local`）的笔记。其他作者的笔记只读。指定监听地址不能限制哪些客户端可以连接。

- 仅自己使用时，运行 `python server.py --host 127.0.0.1 --user alice` 或 `node server.js --host 127.0.0.1 --user alice`。
- 局域网共享时，用防火墙仅允许可信设备或网段访问服务端口。只加载可信的书籍 HTML，并定期备份笔记目录。
- 公网共享时，建议将后端绑定到同机回环地址，只通过启用 HTTPS 和身份认证的反向代理开放访问。代理须保留原始 `Host`（含非默认端口）。避免将后端端口直接映射到公网。
- 只需分享阅读时，可发布[只读静态站点](#生成只读站点)，导出前确认要公开的笔记范围。

- 触屏长按文字并拖动原生手柄，鼠标单击正文选词或拖选。选中后，点底栏带加号的批注图标为选文写笔记，清除选区后点击批注图标打开批注列表。打开 PDF 时会保留正文选区并定位到对应片段。PDF 已打开时，无论是否有选区，点 PDF 图标都会直接关闭扫描件。
- 选取正文后点「新增笔记」，可扩展到整句、换色、写笔记，留空只高亮。选中笔记文字后点 B / I 或按 Ctrl / Cmd + B / I，可插入 **粗体**、*斜体* 标记。编辑时显示星号，列表和悬停预览显示排版。只支持单行星号强调，HTML 按纯文本显示。
- 平时正文只显示自己的批注。点「批注」打开整页列表后，正文和列表显示所有作者的批注，按钮数字为全页批注总数。同一区段共用一段引文和一个页边图标，正文优先采用自己的高亮色。悬停或单击高亮可一起预览该处的批注。点列表中的单条批注可查看原文，自己的批注可修改、删除，其他作者的批注只读。
- 桌面点「正文」「PDF」「批注」开关各栏，PDF 和批注共用右栏。拖动分隔条或聚焦后按左右键调整宽度。关闭正文可单独查看右栏，关闭最后一栏自动回到正文。右栏批注跟随原文滚动，密集批注依次下排。窄屏点「批注」从底部打开列表，优先显示当前阅读位置附近的笔记。点已有笔记可先查看，轻触输入框再编辑。桌面批注列表保持打开，单条笔记和手机面板可点外部收起，点 × 关闭批注，切换或关闭前会提示确认放弃未保存的修改。
- 通过 HTTP 访问 localhost 或 127.0.0.1 时，阅读器优先读取项目根目录的 `default-settings.json`。界面调整自动写回，所有本地用户共享。缺少该文件时改用浏览器保存。通过局域网 IP、其他主机名或 HTTPS 访问时，以及使用静态导出时，阅读偏好保存在各自浏览器中。界面语言始终由浏览器保存。
- 未设置的字段依次使用书库 `settings` 和内置默认值。例如书库可设置 `"settings": {"readingMode":"file","textPercent":60}`。本地 `disablePdf` 在启动时生效，`--no-pdf` 优先。
- `readingMode` 可选 `continuous`（连续阅读）或 `file`（单文件阅读）。`textPercent` 指分栏时正文宽度的百分比（30–70）。
- 其他设置包括 `theme`（auto、light、dark）、`splitView`（默认打开 PDF）、`horizontal`、`invert`、`brightness`（50–160）、`paper`、`ink`（六位十六进制颜色）和 `scale`（page-width 或 0.25–10 的倍率）。扫描件显示设置中的「恢复默认」重置 PDF 色彩、亮度、方向和缩放。深色主题独立于扫描件反色。
- 点「PDF」开启或关闭对照，浏览器记住选择。开启后选取任意一侧的文字，另一侧显示对应片段。每个 HTML 文件从对应的 PDF 页起匹配到下一文件起始页之前，最后一个文件匹配到卷末。选区可跨 PDF 页。点击正文批注、页边图标或脚注引用会定位并高亮对应的 PDF 原文。遇到顺序不同的片段，会在整组中按原文和上下文查找。纯图片、OCR 差异过大或重复内容无法区分时可能无法定位。
- 正文连续滚动，按实际存在的 HTML 文件前后各预载两页。拖动右侧滑块预览全书页码，松开跳转。也可用 Alt+← / Alt+→ 翻页。PDF 仍按页标签同步，缺页归入前一个正文页。

## 自选配置与笔记目录

启动时可单独指定书库配置文件和笔记根目录。两版后端和静态导出都支持这两个参数。

```powershell
node server.js --config "D:\书库\文集\阅读.json" --notes "E:\我的笔记\文集" --user alice
python server.py --config "D:\书库\文集\阅读.json" --notes "E:\我的笔记\文集" --user alice --export
```

示例中第六卷第 31 页写到 `E:\我的笔记\文集\alice\6\31.json`。笔记目录可独立建 Git 仓库，首次保存自动创建所需子目录。命令行相对路径从当前工作目录计算。省略参数时分别使用程序目录下的 `mew-reader.json` 和 `notes/`。

切换时重启服务并刷新页面。原笔记不会自动迁移。不同书库若使用相同卷号和页码，请各选一个笔记目录。请勿将配置和笔记放在导出目录 dist 内。

## 书库配置

项目根目录的 `mew-reader.json` 支持单卷对象和带 `volumes` 数组的多卷书库。例如下列单卷配置。

```json
{
  "id": "6",
  "title": "马克思恩格斯文集 第六卷",
  "shortTitle": "第六卷",
  "htmlRoot": "6",
  "pdf": "pdf/马克思恩格斯文集[第6卷].pdf",
  "pagePattern": "^ME06-(?<page>[-A-Za-z0-9_Ⅰ-ⅿ一-鿿]+)\\.html?$",
  "pageLabel": "{page}",
  "toc": [{ "title": "货币资本的循环", "level": 2, "page": 31 }]
}
```

可在配置顶层或单卷中添加 `"css": "styles/正文.css"`。路径相对于配置文件，须指向书库内的 CSS 文件。单卷配置覆盖全库默认值，设为 `null` 可取消继承。修改配置后重启服务或重新导出，样式文件会自动随书发布。

阅读器将源网页的正文放进 `.text-page`，每次只加载一份正文 CSS，优先顺序为单卷、全集、内置的 `book/default.css`。单卷设为 `null` 时直接使用内置样式。书籍 CSS 的选择器仅作用于正文，开头的 `html`、`body` 和 `:root` 会映射到正文容器 `.prose`。笔记、PDF 和其他阅读器控件由 `reader.css` 管理。直接打开源 HTML 时仍沿用原网页样式。

书籍路径以配置文件所在目录为基准。本地服务允许 `pdf` 使用外部相对路径（如 `../马恩全集德文/mew_band04.pdf`）或绝对路径，按 `pdf/<卷号>.pdf` 提供该文件。正文和附件仍须在配置目录内。静态导出前需将外部 PDF 放入配置目录或其子目录，并更新 `pdf` 路径。每卷使用稳定且唯一的 id。后端启动和导出时扫描 htmlRoot 直属文件，按 pagePattern 的 page 分组提取页码。新增正文后重启或重新导出即可。配置可省略 pdf、toc、shortTitle。若正文依赖图片等资源，可用 `"assets": ["6/images", "media"]` 列出要一起公开的目录。

本机服务和静态导出保留书库相对路径。例如 `6/ME06-031.html` 可以直接打开，也供 SPA 读取。`htmlRoot` 内的 HTML、CSS、常见图片、字体和音视频会随书公开，包括子目录和未列入页表的 HTML。请将私人文件放在书籍目录外。若 `htmlRoot` 就是配置所在目录，只自动包含直属文件。其他共享资源目录通过 `assets` 指定，例如正文引用 `../images/a.png` 时可配置 `"assets": ["images"]`。

普通链接直接打开原文件。正文中形如 `<sup><a href="notes.htm#n1">1</a></sup>` 的同源脚注按需预览。点击「跳到对应脚注」时，页表内的目标在阅读器中定位，页表外的目标直接打开原文件并保留锚点。

仓库默认忽略 `6/`、`7/` 和 `pdf/*.pdf`。新克隆需自行放入相应正文和 PDF，也可以只放一卷并指定 `--volume 6`。换书时请保持页码与 PDF 页标签一致。

## 分享单条笔记

点页边气泡，再点其中的作者名或笔记内容，即可打开对应的笔记。也可以从「批注」列表打开。本人可以编辑，其他读者只读。

只有高亮时，点击高亮处弹出的用户名即可打开。点「复制链接」可单独分享链接，点「复制全文」可一起复制标注的原文、出处、已保存的笔记（如有）和链接。出现 ✓ 即表示已复制。如果浏览器不允许直接复制，可在弹窗中手动复制。富文本中点击出处页码即可返回笔记，纯文本会在末尾列出链接。点「复制 Markdown」可将摘录和出处作为引用块粘贴到 Obsidian 等应用，保留原文和笔记中的粗体、斜体。复制他人的文字批注时会附上署名。打开链接会定位到该条笔记并高亮原文。修改并保存后，原链接仍然有效。

「复制全文」和使用系统菜单或快捷键复制正文选区同时提供富文本和纯文本，可在支持富文本的应用中保留加粗、斜体和链接等格式。浏览器不支持时回退到纯文本。

链接只包含卷号、页码和笔记 ID，不会上传笔记或授予访问权限。请从收件人也能访问的站点复制链接。若地址是 `127.0.0.1` 或 `localhost`，请先同步笔记或发布静态站，再从共享站点复制链接。

## 用 Git 分享批注

个人使用时可以省略 `--user`，批注默认保存在 `notes/local/`。需要分享时，把 `local` 子目录改成一个与其他作者不重复的名字，例如 `notes/alice/`，即可按作者区分已有批注。若要继续编辑这些批注，请用 `--user alice` 重启服务。项目仅默认忽略自身的 notes/local/，外部仓库需自行配置忽略规则。每位作者每页只写一个 UTF-8 文件，例如 `notes/alice/6/31.json`。只保存 id、正文起点、选中原文、笔记和颜色。正文位置按 DOM 文本的 UTF-16 偏移计算。正文变化后尝试唯一原文匹配，无法定位的笔记仍可在列表读取。

```powershell
git add -- notes/alice
git commit -m "第六卷阅读批注"
```

可单独分享这个目录，或将它提交到自己的 fork。其他人放入同路径后刷新即可阅读。写笔记不会改正文、公共书目或共享索引。不同作者各写自己的目录，同作者不同页也分开。多个设备改同一作者的同一页仍可能产生 Git 冲突，开始阅读前先同步。也可以给每台设备不同的作者标识。

每条记录包含 `id、start、quote、text、color`。start 是正文中的 UTF-16 偏移。新建记录还附带原文前后各最多 32 个 UTF-16 单元的 prefix、suffix，帮助正文变化后重定位。旧记录仍可读写。使用新格式前请重启本机服务。

动态服务和静态站都通过 `mew-reader.json` 读取实际页表和每页作者列表，再按需 GET 对应 JSON。动态服务下，阅读器每隔 5 分钟在下次加载批注时更新全书库的作者列表，清空他人的批注缓存，再按需读取。停留在同一页时不会后台轮询。静态站的批注缓存保留到刷新网页。

连接动态服务的终端可 PUT 当前作者的页文件，请求体包含 previous 和 notes 两个数组。同一服务中旧版本写入返回 409，保留草稿供复制。删除最后一条批注后移除该页文件。

## 生成只读站点

```powershell
python server.py --export --user alice --volume 6
python -m http.server 8001 --directory dist --bind 127.0.0.1
```

在 [静态预览](http://127.0.0.1:8001/) 检查。导出时可重复指定 --volume，省略则包含所有卷。**省略 --user 会导出所有作者，包括 local**。导出会重建本程序生成的 dist，请勿在其中保存源文件。

把 `dist/` 的内容连同 `.nojekyll` 发布到独立的 GitHub Pages 发布分支根目录，或直接用静态托管平台发布 dist 目录。支持仓库子路径。只发布有权公开的书籍和笔记。静态页面保留批注阅读、PDF 定位与互选，没有写入入口。生成的页表、作者索引和 PDF.js 资源不需要合回源码分支。
## 禁用 PDF 对照

本地启动或静态导出时加 `--no-pdf`，例如 `python server.py --no-pdf` 或 `node server.js --export --no-pdf`。也可在配置文件的 `settings` 中设置 `"disablePdf": true`。禁用后隐藏 PDF 入口，不提供或导出卷册 PDF。默认开启此功能，面板初始状态仍由阅读偏好和 `splitView` 决定。

## English

The Portable PDF Reader displays HTML book pages alongside their scanned PDF originals. Select text in either pane to locate the corresponding passage in the other pane. You can highlight passages, add notes, and read annotations shared by other authors. PDF matching requires a usable text layer and can be affected by OCR errors.

### Run locally

Use Python 3.10+ or Node.js 22.16+ and a modern browser that supports CSS Custom Highlight, CSS `@scope`, and `Intl.Segmenter`. From the repository root, run `npm install --omit=optional` once to install PDF.js. The reader and the static export work without a CDN.

Start either server with `node server.js --user alice` or `python server.py --user alice`. Before starting the Python server, install its dependencies with `python -m pip install "fastapi>=0.135.1" "starlette>=0.52.1" uvicorn`. The Node.js backend and Python static exporter use only their standard libraries. Both servers use the same options and directories. Run only one at a time when writing to the same notes directory.

Open the [library](http://127.0.0.1:8000/) or go directly to [volume 6, page 31](http://127.0.0.1:8000/book/?v=6&p=31). Use `--port 8100` to change the port.

**Network access and security.** Both servers listen on all IPv4 interfaces by default (`0.0.0.0`). Add `--host 127.0.0.1` for local use or `--host 192.168.1.20` with the server’s actual LAN address for sharing. In Node.js, `--host` overrides the `HOST` environment variable.

There is no login. Anyone who can connect can read the books and notes and edit or delete the shared author’s notes (`--user`, default `local`). Other authors’ notes are read-only. Restrict clients with a firewall, load only trusted HTML and back up your notes. For internet access, keep the backend on loopback behind an authenticated HTTPS proxy on the same machine. Preserve the original `Host` including any nonstandard port. Do not expose the backend port directly.

On touchscreens, tap a word in the text or press and drag in either pane. Drag the handles to adjust the selection. For the browser’s own menu, enable **Text → System selection** and long-press again. This replaces the reader menu until you switch back or reload.

### Set up books and share notes

In `mew-reader.json`, configure a single volume or a library with a `volumes` array. Give each volume a unique, stable `id`, set `htmlRoot` and `pagePattern` to find its HTML pages, and optionally specify its `pdf`, `toc`, and `css`. Page numbers should match the PDF page labels. Add the HTML and PDF files for your books to the checkout. Use `--config` and `--notes` to choose a different configuration file and notes directory. See [the configuration example](#书库配置).

Select a passage to add a note or leave the note blank to highlight it. The text shows your annotations by default. Opening the annotations panel shows all authors’ annotations for the page. You can edit and delete your own annotations and read those of other authors. With `--user alice`, notes are stored in per-page UTF-8 JSON files such as `notes/alice/6/31.json`. Commit or share your author directory with Git and sync before editing the same page on multiple devices.

By default, notes are saved in `notes/local/`. When you want to share them, rename the `local` subdirectory to a unique author name, such as `alice`, so readers can distinguish your existing notes from those of other authors. To continue editing those notes, restart the server with `--user alice`.

### Export a read-only site

```powershell
node server.js --export --user alice --volume 6
python -m http.server 8001 --directory dist --bind 127.0.0.1
```

Open the [static preview](http://127.0.0.1:8001/). You can repeat `--volume` to include several volumes or omit it to include them all. **Omitting `--user` exports every author’s notes, including `local`.** Export regenerates `dist/`. Keep source files outside it. Put any external PDFs inside the configuration directory before exporting and update their paths. Publish `dist/` with its `.nojekyll` file to GitHub Pages or another static host. The exported site supports reading annotations and locating corresponding passages in the PDF.

Use `--no-pdf` when starting either server or exporting, or set `"disablePdf": true` under `settings`, to hide PDF comparison and exclude the PDFs from serving or export.

## Deutsch

Der portable PDF-Reader zeigt HTML-Buchseiten neben den eingescannten PDF-Originalen an. Wenn Sie in einer Ansicht Text markieren, zeigt die andere Ansicht die entsprechende Passage. Sie können Textstellen hervorheben, Notizen hinzufügen und geteilte Anmerkungen anderer lesen. Für den PDF-Abgleich ist eine nutzbare Textebene erforderlich. OCR-Fehler können die Zuordnung beeinträchtigen.

Tippen Sie auf ein Wort im Text oder drücken Sie in einer der beiden Ansichten länger und ziehen Sie den Finger über die Passage. Mit den Griffen passen Sie die Auswahl an. Für das Browsermenü aktivieren Sie **Text → Systemauswahl** und drücken erneut länger. Das Lesemenü erscheint wieder, wenn Sie die Option ausschalten oder die Seite neu laden.

### Lokal starten

Vorausgesetzt werden Python ab Version 3.10 oder Node.js ab Version 22.16 sowie ein aktueller Browser mit Unterstützung für CSS Custom Highlight, CSS `@scope` und `Intl.Segmenter`. Installieren Sie PDF.js einmalig mit `npm install --omit=optional` im Stammverzeichnis des Repositorys. Der Reader und der statische Export kommen ohne CDN aus.

Starten Sie einen der beiden Server mit `node server.js --user alice` oder `python server.py --user alice`. Installieren Sie für den Python-Server zuerst die Abhängigkeiten mit `python -m pip install "fastapi>=0.135.1" "starlette>=0.52.1" uvicorn`. Der Node.js-Server und der statische Export mit Python verwenden ausschließlich ihre Standardbibliotheken. Beide Server verwenden dieselben Optionen und Verzeichnisse. Wenn beide auf dasselbe Notizverzeichnis zugreifen, lassen Sie jeweils nur einen Server laufen.

Öffnen Sie die [Bibliothek](http://127.0.0.1:8000/) oder direkt [Band 6, Seite 31](http://127.0.0.1:8000/book/?v=6&p=31). Mit `--port 8100` ändern Sie den Port.

**Netzwerkzugriff und Sicherheit.** Beide Server lauschen standardmäßig auf allen IPv4-Schnittstellen (`0.0.0.0`). Verwenden Sie `--host 127.0.0.1` für den lokalen Betrieb oder `--host 192.168.1.20` mit der tatsächlichen LAN-Adresse des Servers für die Freigabe. Bei Node.js hat `--host` Vorrang vor der Umgebungsvariablen `HOST`.

Es gibt keine Anmeldung. Wer Zugriff hat, kann alle Bücher und Notizen lesen und die Notizen des gemeinsamen Autors (`--user`, standardmäßig `local`) ändern oder löschen. Die Notizen anderer Autoren bleiben schreibgeschützt. Beschränken Sie den Zugriff per Firewall, laden Sie nur vertrauenswürdige HTML-Dateien und sichern Sie Ihre Notizen regelmäßig. Binden Sie für den Internetzugriff den Server an die Loopback-Adresse und nutzen Sie auf demselben Rechner einen HTTPS-Proxy mit Authentifizierung. Der Proxy muss den ursprünglichen `Host`-Header samt abweichender Portnummer beibehalten. Geben Sie den Backend-Port nicht direkt im Internet frei.

### Bücher einrichten und Notizen teilen

In `mew-reader.json` können Sie einen einzelnen Band oder eine Bibliothek mit mehreren Bänden im Array `volumes` konfigurieren. Geben Sie jedem Band eine eindeutige, dauerhafte `id` und legen Sie mit `htmlRoot` und `pagePattern` fest, welche HTML-Dateien als Buchseiten eingelesen werden. `pdf`, `toc` und `css` sind optional. Die Seitenzahlen sollten mit den Seitenbezeichnungen im PDF übereinstimmen. Legen Sie die HTML- und PDF-Dateien Ihrer Bücher in der lokalen Kopie des Repositorys ab. Mit `--config` und `--notes` wählen Sie eine andere Konfigurationsdatei und ein anderes Notizverzeichnis. Siehe [Konfigurationsbeispiel](#书库配置).

Markieren Sie eine Textstelle, um eine Notiz hinzuzufügen. Ein leeres Notizfeld erzeugt eine reine Hervorhebung. Im Text erscheinen standardmäßig Ihre eigenen Anmerkungen. Wenn Sie die Anmerkungsleiste öffnen, sehen Sie die Anmerkungen aller Personen auf der Seite. Eigene Anmerkungen lassen sich bearbeiten und löschen. Anmerkungen anderer sind schreibgeschützt. Mit `--user alice` werden die Notizen seitenweise als UTF-8-JSON-Dateien gespeichert, etwa unter `notes/alice/6/31.json`. Teilen Sie Ihr Autorenverzeichnis über Git und synchronisieren Sie es, bevor Sie dieselbe Seite auf mehreren Geräten bearbeiten.

Standardmäßig werden Notizen unter `notes/local/` gespeichert. Zum Teilen benennen Sie den Unterordner `local` um und wählen einen eindeutigen Autorennamen, etwa `alice`. So lassen sich Ihre vorhandenen Notizen von denen anderer Personen unterscheiden. Wenn Sie diese Notizen weiter bearbeiten möchten, starten Sie den Server mit `--user alice` neu.

### Statische Website mit Lesezugriff exportieren

```powershell
node server.js --export --user alice --volume 6
python -m http.server 8001 --directory dist --bind 127.0.0.1
```

Öffnen Sie die [statische Vorschau](http://127.0.0.1:8001/). Geben Sie `--volume` mehrmals an, um mehrere Bände auszuwählen. Ohne diese Option werden alle Bände exportiert. **Ohne `--user` werden sämtliche Notizen exportiert, einschließlich `local`.** Der Export erstellt `dist/` neu. Bewahren Sie Quelldateien außerhalb dieses Verzeichnisses auf. Legen Sie externe PDFs vor dem Export im Konfigurationsverzeichnis oder einem seiner Unterverzeichnisse ab und passen Sie die Pfade an. Veröffentlichen Sie `dist/` einschließlich `.nojekyll` auf GitHub Pages oder bei einem anderen Anbieter für statisches Hosting. Auf der exportierten Website können Sie Anmerkungen lesen und passende Textstellen im PDF finden.

Mit `--no-pdf` beim lokalen Start oder Export oder mit `"disablePdf": true` unter `settings` blenden Sie die PDF-Ansicht aus. Die PDF-Dateien werden dann weder über den Server bereitgestellt noch exportiert.
