# 便携式 PDF.js 对照阅读 SPA

这是一个可以直接把当前文件夹作为静态服务器根目录部署的只读 SPA：左侧加载逐页 HTML，右侧用本地 PDF.js 加载整卷 PDF。没有打包或编译步骤，也不依赖父目录或 CDN。

## 目录结构

```text
portable-pdf-spa/
  index.html
  base.css
  reader.css
  home.js
  reader-app.js
  reader-ui.js
  contents.js
  library.js
  book/
    index.html
  6/
    ME06-003.html
    ...
  7/
    ME07-003.html
    ...
  pdf/
    马克思恩格斯文集[第6卷].pdf
    马克思恩格斯文集[第7卷].pdf
  vendor/pdfjs/
```

## 本地预览

在 SPA 文件夹中启动任意普通静态服务器：

```powershell
cd D:\马恩列总装\MEAS_zh\portable-pdf-spa
python -m http.server 8000
```

打开：

```text
http://127.0.0.1:8000/
http://127.0.0.1:8000/book/?v=6&p=31
```

部署到站点子路径同样可用，例如把整个文件夹挂载到 `/reader/` 后访问 `/reader/`。应用内路由和资源地址均根据当前模块位置生成，不假定站点域名或固定部署路径。

## 页面对应规则

- HTML 文本页码是主导航页码。
- 切换文本页时，PDF.js 跳到同名 PDF 页标签，不使用固定物理页偏移。
- 在 PDF 中滚动翻页时，读取当前 PDF 页标签，并选中不大于它的最近一个现有 HTML 页。因此缺少独立 HTML 输出的页仍会停留在其所属文本页。
- 在上下连续模式中，右侧 PDF 位于当前页组的竖向百分比会同步映射到左侧 HTML 的阅读进度；左右连续模式不启用该同步。
- `contents.js` 中保存当前实际存在的 HTML 页范围，跳转和上一页/下一页不会探测不存在的文件。

## 增加卷册

在 `library.js` 中增加卷册的标题、目录和文本命名配置，再在 `contents.js` 的 `resources` 中配置实际页面范围与 `pdfFile`。HTML 与 PDF 必须放在本目录内，路径相对于本 SPA 根目录填写。
