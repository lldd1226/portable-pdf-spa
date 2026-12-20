const PDF_SCALE_KEY = "portablePdfReader.scale";
const PDF_DIRECTION_KEY = "portablePdfReader.horizontal";
const PDF_INVERT_KEY = "portablePdfReader.inverted";
const SPLIT_KEY = "portablePdfReader.textPercent";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export class ReaderUI {
  constructor() {
    this.handlers = {};
    this.pdfRuntime = null;
    this.pdfViewer = null;
    this.pdfLinkService = null;
    this.pdfLoadingTask = null;
    this.pdfDocument = null;
    this.pdfUrl = "";
    this.pdfLabels = null;
    this.pendingLabel = "1";
    this.pdfRevision = 0;
    this.pdfSyncGroup = null;
    this.pdfSyncFrame = 0;
    this.footnoteLink = null;
    this.footnoteTarget = null;
    this.horizontal = localStorage.getItem(PDF_DIRECTION_KEY) === "1";
    this.inverted = localStorage.getItem(PDF_INVERT_KEY) === "1";
    this.bindDom();
  }

  on(name, handler) {
    this.handlers[name] = handler;
  }

  emit(name, ...args) {
    return this.handlers[name]?.(...args);
  }

  bindDom() {
    $("[data-volume-select]").addEventListener("change", (event) => this.emit("volume", event.target.value));
    $("[data-page-form]").addEventListener("submit", (event) => {
      event.preventDefault();
      this.emit("page", Number($("[data-page-input]").value));
    });
    $("[data-prev]").addEventListener("click", () => this.emit("adjacent", -1));
    $("[data-next]").addEventListener("click", () => this.emit("adjacent", 1));
    $("[data-open-toc]").addEventListener("click", () => this.setToc(true));
    $$('[data-close-toc]').forEach((button) => button.addEventListener("click", () => this.setToc(false)));
    $(".toc-list").addEventListener("click", (event) => {
      const link = event.target.closest("[data-page]");
      if (!link) return;
      event.preventDefault();
      this.setToc(false);
      this.emit("page", Number(link.dataset.page));
    });
    $("[data-copy-citation]").addEventListener("click", () => this.copyCitation());
    $("[data-pdf-direction]").addEventListener("click", () => this.setDirection(!this.horizontal));
    $("[data-invert]").addEventListener("click", () => this.setInverted(!this.inverted));
    $("[data-zoom-out]").addEventListener("click", () => this.pdfViewer?.decreaseScale());
    $("[data-zoom-in]").addEventListener("click", () => this.pdfViewer?.increaseScale());
    $("[data-zoom-fit]").addEventListener("click", () => {
      if (this.pdfViewer) this.pdfViewer.currentScaleValue = "page-width";
    });
    $("[data-fullscreen]").addEventListener("click", () => this.toggleFullscreen());
    $(".prose").addEventListener("click", (event) => this.handleTextClick(event));
    document.addEventListener("click", (event) => {
      const popover = $("[data-footnote-popover]");
      if (popover.classList.contains("is-visible") && !popover.contains(event.target) && !event.target.closest(".prose sup a")) {
        this.closeFootnote();
      }
    });
    $("[data-footnote-jump]").addEventListener("click", (event) => {
      if (!this.footnoteTarget) return;
      event.preventDefault();
      const target = this.footnoteTarget;
      this.closeFootnote();
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        this.setToc(false);
        this.closeFootnote();
      }
      if (event.altKey && event.key === "ArrowLeft") this.emit("adjacent", -1);
      if (event.altKey && event.key === "ArrowRight") this.emit("adjacent", 1);
    });
    window.addEventListener("resize", () => this.positionFootnote(), { passive: true });
    $(".text-pane").addEventListener("scroll", () => this.positionFootnote(), { passive: true });
    document.addEventListener("fullscreenchange", () => {
      $("[data-fullscreen]").textContent = document.fullscreenElement ? "退出全屏" : "全屏";
      requestAnimationFrame(() => this.pdfViewer?.update());
    });
    this.bindSplitter();
    this.setDirection(this.horizontal);
    this.setInverted(this.inverted);
  }

  bindSplitter() {
    const grid = $(".pdf-reader-grid");
    const splitter = $(".pane-splitter");
    const saved = Number(localStorage.getItem(SPLIT_KEY));
    if (saved >= 30 && saved <= 70) grid.style.setProperty("--text-percent", `${saved}%`);
    const setFromX = (clientX) => {
      const rect = grid.getBoundingClientRect();
      const percent = Math.max(30, Math.min(70, ((clientX - rect.left) / rect.width) * 100));
      grid.style.setProperty("--text-percent", `${percent}%`);
      localStorage.setItem(SPLIT_KEY, String(percent));
      this.pdfViewer?.update();
    };
    splitter.addEventListener("pointerdown", (event) => {
      splitter.setPointerCapture(event.pointerId);
      setFromX(event.clientX);
    });
    splitter.addEventListener("pointermove", (event) => {
      if (splitter.hasPointerCapture(event.pointerId)) setFromX(event.clientX);
    });
    splitter.addEventListener("keydown", (event) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const current = parseFloat(getComputedStyle(grid).getPropertyValue("--text-percent")) || 53;
      const next = Math.max(30, Math.min(70, current + (event.key === "ArrowLeft" ? -2 : 2)));
      grid.style.setProperty("--text-percent", `${next}%`);
      localStorage.setItem(SPLIT_KEY, String(next));
      this.pdfViewer?.update();
    });
  }

  renderVolumes(volumes, selected) {
    $("[data-volume-select]").innerHTML = Object.entries(volumes).map(([id, volume]) =>
      `<option value="${id}">${volume.shortTitle}</option>`).join("");
    $("[data-volume-select]").value = String(selected);
  }

  renderToc(shortTitle, entries, activePage) {
    $(".toc-header strong").textContent = `${shortTitle}目录`;
    $(".toc-list").innerHTML = entries.map((entry) => `<li style="--level:${entry.level}">
      <a href="#" data-page="${entry.page}"${entry.page === activePage ? ' class="active" aria-current="location"' : ""}>
        <span class="toc-page">${entry.page}</span>${this.escape(entry.title)}
      </a></li>`).join("");
  }

  renderPage(view) {
    $(".prose").innerHTML = view.body;
    $("[data-page-section]").textContent = view.section;
    $("[data-page-context]").textContent = view.context;
    $("[data-page-input]").value = view.page;
    $("[data-volume-select]").value = String(view.volume);
    $(".page-position").textContent = `第 ${view.page} 页 · ${view.index + 1} / ${view.total}`;
    $("[data-prev]").disabled = !view.hasPrevious;
    $("[data-next]").disabled = !view.hasNext;
    $("[data-copy-citation]").dataset.citation = view.citation;
    $(".text-pane").scrollTop = 0;
    this.closeFootnote();
  }

  showError(message) {
    $(".prose").innerHTML = `<h1>页面加载失败</h1><p>${this.escape(message)}</p>`;
  }

  setToc(open) {
    document.documentElement.classList.toggle("toc-open", open);
    $("[data-open-toc]").setAttribute("aria-expanded", String(open));
  }

  async copyCitation() {
    const button = $("[data-copy-citation]");
    const label = button.textContent;
    try {
      await navigator.clipboard.writeText(button.dataset.citation || "");
      button.textContent = "已复制";
    } catch {
      window.prompt("复制本页引用", button.dataset.citation || "");
    }
    setTimeout(() => { button.textContent = label; }, 1200);
  }

  handleTextClick(event) {
    const link = event.target.closest('a[href^="#"]');
    if (!link || link.parentElement?.tagName !== "SUP") return;
    const target = document.getElementById(decodeURIComponent(link.hash.slice(1)));
    const block = target?.closest("p,li,aside,blockquote,div");
    if (!block) return;
    event.preventDefault();
    const clone = block.cloneNode(true);
    $$('[id]', clone).forEach((node) => node.removeAttribute("id"));
    $$('a[href^="#"]', clone).forEach((node) => node.removeAttribute("href"));
    $("[data-footnote-body]").replaceChildren(clone);
    this.footnoteLink = link;
    this.footnoteTarget = target;
    const popover = $("[data-footnote-popover]");
    popover.classList.add("is-visible");
    popover.setAttribute("aria-hidden", "false");
    this.positionFootnote();
  }

  closeFootnote() {
    const popover = $("[data-footnote-popover]");
    popover.classList.remove("is-visible");
    popover.setAttribute("aria-hidden", "true");
    $("[data-footnote-body]").replaceChildren();
    this.footnoteLink = this.footnoteTarget = null;
  }

  positionFootnote() {
    const popover = $("[data-footnote-popover]");
    if (!this.footnoteLink || !popover.classList.contains("is-visible")) return;
    if (matchMedia("(max-width: 900px)").matches) {
      popover.style.removeProperty("left");
      popover.style.removeProperty("top");
      return;
    }
    const rect = this.footnoteLink.getBoundingClientRect();
    let left = rect.right + 10;
    if (left + 360 > innerWidth) left = Math.max(12, rect.left - 370);
    popover.style.left = `${left}px`;
    popover.style.top = `${Math.max(12, Math.min(rect.top - 8, innerHeight - 280))}px`;
  }

  setDirection(horizontal) {
    this.horizontal = Boolean(horizontal);
    document.body.classList.toggle("pdf-horizontal", this.horizontal);
    const button = $("[data-pdf-direction]");
    button.setAttribute("aria-pressed", String(this.horizontal));
    button.textContent = this.horizontal ? "上下翻页" : "左右翻页";
    button.title = this.horizontal ? "改为上下连续翻页" : "改为左右连续翻页";
    if (this.pdfViewer && this.pdfRuntime) {
      this.pdfViewer.scrollMode = this.horizontal
        ? this.pdfRuntime.viewer.ScrollMode.HORIZONTAL
        : this.pdfRuntime.viewer.ScrollMode.VERTICAL;
    }
    localStorage.setItem(PDF_DIRECTION_KEY, this.horizontal ? "1" : "0");
    if (!this.horizontal) this.schedulePdfTextSync();
  }

  setPdfSyncGroup(startLabel, endLabel = null) {
    this.pdfSyncGroup = {
      startLabel: String(startLabel),
      endLabel: endLabel == null ? null : String(endLabel)
    };
    this.schedulePdfTextSync();
  }

  schedulePdfTextSync() {
    if (this.horizontal || this.pdfSyncFrame) return;
    this.pdfSyncFrame = requestAnimationFrame(() => {
      this.pdfSyncFrame = 0;
      this.syncTextToPdfGroup();
    });
  }

  syncTextToPdfGroup() {
    if (this.horizontal || !this.pdfSyncGroup || !this.pdfViewer?.pdfDocument) return;
    const stage = $(".pdf-stage");
    const textPane = $(".text-pane");
    const startNumber = this.pdfViewer.pageLabelToPageNumber(this.pdfSyncGroup.startLabel);
    const endNumber = this.pdfSyncGroup.endLabel == null
      ? null
      : this.pdfViewer.pageLabelToPageNumber(this.pdfSyncGroup.endLabel);
    const startView = startNumber == null ? null : this.pdfViewer.getPageView(startNumber - 1);
    const endView = endNumber == null ? null : this.pdfViewer.getPageView(endNumber - 1);
    const lastView = this.pdfViewer.getPageView(this.pdfViewer.pagesCount - 1);
    if (!startView?.div || (!endView?.div && !lastView?.div)) return;

    const stageRect = stage.getBoundingClientRect();
    const contentY = (element, edge = "top") => {
      const rect = element.getBoundingClientRect();
      return stage.scrollTop + rect[edge] - stageRect.top;
    };
    const startY = contentY(startView.div);
    const endY = endView?.div ? contentY(endView.div) : contentY(lastView.div, "bottom");
    if (!(endY > startY)) return;

    const progress = Math.max(0, Math.min(1, (stage.scrollTop - startY) / (endY - startY)));
    const target = progress * Math.max(0, textPane.scrollHeight - textPane.clientHeight);
    if (Math.abs(textPane.scrollTop - target) > 0.5) textPane.scrollTop = target;
  }

  setInverted(inverted) {
    this.inverted = Boolean(inverted);
    document.body.classList.toggle("pdf-inverted", this.inverted);
    const button = $("[data-invert]");
    button.setAttribute("aria-pressed", String(this.inverted));
    button.textContent = this.inverted ? "还原" : "反色";
    localStorage.setItem(PDF_INVERT_KEY, this.inverted ? "1" : "0");
  }

  setPdfStatus(message = "") {
    const status = $("[data-pdf-status]");
    status.hidden = !message;
    status.textContent = message;
    $("[data-fullscreen]").disabled = Boolean(message);
  }

  async ensurePdfRuntime() {
    if (this.pdfRuntime) return this.pdfRuntime;
    const pdfjs = await import(new URL("./node_modules/pdfjs-dist/build/pdf.js", import.meta.url));
    globalThis.pdfjsLib = pdfjs;
    const viewer = await import(new URL("./node_modules/pdfjs-dist/web/pdf_viewer.js", import.meta.url));
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("./node_modules/pdfjs-dist/build/pdf.worker.js", import.meta.url).href;
    const eventBus = new viewer.EventBus();
    this.pdfLinkService = new viewer.PDFLinkService({ eventBus });
    this.pdfViewer = new viewer.PDFViewer({
      container: $(".pdf-stage"),
      viewer: $("[data-pdf-viewer]"),
      eventBus,
      linkService: this.pdfLinkService,
      imageResourcesPath: new URL("./node_modules/pdfjs-dist/web/images/", import.meta.url).href
    });
    this.pdfLinkService.setViewer(this.pdfViewer);
    this.pdfRuntime = { pdfjs, viewer };
    eventBus.on("pagesinit", () => {
      this.pdfViewer.setPageLabels(this.pdfLabels);
      this.pdfViewer.currentScaleValue = localStorage.getItem(PDF_SCALE_KEY) || "page-width";
      this.setDirection(this.horizontal);
      this.showPendingLabel();
      this.setPdfStatus();
      this.schedulePdfTextSync();
    });
    eventBus.on("pagechanging", ({ pageNumber, pageLabel }) => {
      const label = pageLabel ?? this.pdfLabels?.[pageNumber - 1] ?? String(pageNumber);
      this.emit("pdfPageLabel", label);
    });
    eventBus.on("scalechanging", ({ scale, presetValue }) => {
      const percent = Number((scale * 100).toFixed(1));
      const button = $("[data-zoom-fit]");
      button.textContent = `${percent}%`;
      button.title = `当前缩放 ${percent}%；点击适合页宽`;
      localStorage.setItem(PDF_SCALE_KEY, presetValue || String(scale));
    });
    eventBus.on("updateviewarea", () => this.schedulePdfTextSync());
    return this.pdfRuntime;
  }

  showPendingLabel() {
    if (!this.pdfViewer?.pdfDocument) return;
    if (this.pdfViewer.pageLabelToPageNumber(this.pendingLabel) == null) {
      this.setPdfStatus(`PDF 中找不到页面标签“${this.pendingLabel}”`);
      return;
    }
    this.pdfViewer.currentPageLabel = this.pendingLabel;
  }

  async setPdf(url, pageLabel) {
    this.pendingLabel = String(pageLabel ?? "1");
    const revision = ++this.pdfRevision;
    const { pdfjs } = await this.ensurePdfRuntime();
    if (revision !== this.pdfRevision) return;
    if (url === this.pdfUrl && (this.pdfDocument || this.pdfLoadingTask)) {
      this.showPendingLabel();
      return;
    }
    this.pdfUrl = url || "";
    this.setPdfStatus(url ? "正在载入整卷 PDF…" : "此卷未配置 PDF");
    this.pdfViewer.setDocument(null);
    this.pdfLinkService.setDocument(null);
    this.pdfLabels = null;
    this.pdfDocument = null;
    await this.pdfLoadingTask?.destroy();
    this.pdfLoadingTask = null;
    if (!url || revision !== this.pdfRevision) return;
    try {
      this.pdfLoadingTask = pdfjs.getDocument({
        url,
        cMapUrl: new URL("./node_modules/pdfjs-dist/cmaps/", import.meta.url).href,
        cMapPacked: true,
        standardFontDataUrl: new URL("./node_modules/pdfjs-dist/standard_fonts/", import.meta.url).href,
        wasmUrl: new URL("./node_modules/pdfjs-dist/wasm/", import.meta.url).href
      });
      const pdfDocument = await this.pdfLoadingTask.promise;
      if (revision !== this.pdfRevision) return pdfDocument.destroy();
      this.pdfLabels = await pdfDocument.getPageLabels()
        || Array.from({ length: pdfDocument.numPages }, (_, index) => String(index + 1));
      if (revision !== this.pdfRevision) return pdfDocument.destroy();
      this.pdfDocument = pdfDocument;
      this.pdfViewer.setDocument(pdfDocument);
      this.pdfLinkService.setDocument(pdfDocument);
      this.pdfLoadingTask = null;
    } catch (error) {
      if (revision !== this.pdfRevision) return;
      this.pdfLoadingTask = null;
      this.setPdfStatus(`PDF 载入失败：${error.message}`);
    }
  }

  async toggleFullscreen() {
    const pane = $(".pdf-pane");
    if (document.fullscreenElement === pane) await document.exitFullscreen();
    else await pane.requestFullscreen();
  }

  escape(value) {
    return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  }
}
