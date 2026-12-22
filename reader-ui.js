import { t } from "./i18n.js";
import { comparePages, settings, preference, setPreference } from "./home.js?v=7";

const color = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
const defaults = {
  paper: color(settings.paper, "#ffffff"),
  ink: color(settings.ink, "#000000"),
  brightness: Math.max(50, Math.min(160, Number(settings.brightness) || 100)),
  invert: settings.invert === true,
  horizontal: settings.horizontal === true,
  scale: Number(settings.scale) >= .25 && Number(settings.scale) <= 10 ? String(settings.scale) : "page-width"
};
const $ = selector => document.querySelector(selector);
const input = $("[data-page-input]");
const bar = $("#book-scroll");
const pane = $(".text-pane");
const stage = $(".pdf-stage");
const popover = $("[data-footnote-popover]");
const pdfBase = new URL("./vendor/pdfjs/", import.meta.url).href;

export async function copyText(button, text, content) {
  try {
    if (content && window.ClipboardItem && navigator.clipboard?.write) {
      const item = new ClipboardItem({
        "text/plain": new Blob([text], { type: "text/plain" }),
        "text/html": new Blob([content.innerHTML], { type: "text/html" })
      });
      await navigator.clipboard.write([item]).catch(() => navigator.clipboard.writeText(text));
    } else await navigator.clipboard.writeText(text);
  } catch {
    // 局域网 HTTP 下 Clipboard API 可能不可用。
    let copied = false;
    function onCopy(event) {
      if (!event.clipboardData) return;
      event.clipboardData.setData("text/plain", text);
      if (content) event.clipboardData.setData("text/html", content.innerHTML);
      event.preventDefault();
      copied = true;
    }
    document.addEventListener("copy", onCopy);
    try {
      copied = document.execCommand("copy") && copied;
    } catch {
      copied = false;
    } finally {
      document.removeEventListener("copy", onCopy);
    }
    if (!copied) {
      window.prompt(button.getAttribute("aria-label") || button.textContent.trim() || t("复制本页引用"), text);
      return;
    }
  }
  button.classList.add("copied");
  setTimeout(() => button.classList.remove("copied"), 1200);
}

export class ReaderUI {
  constructor(actions) {
    this.actions = actions;
    this.horizontal = preference("horizontal", defaults.horizontal);
    this.pdfOpen = !settings.disablePdf && preference("splitView", settings.splitView === true);
    this.bindDom();
  }

  bindDom() {
    $(".reading-nav").addEventListener("click", event => {
      const item = event.target.closest("[data-volume], [data-page]");
      if (!item) return;
      item.parentElement.hidePopover();
      if (item.dataset.volume) this.actions.volume(item.dataset.volume);
      else this.actions.page(item.dataset.page);
    });
    input.onblur = () => { input.value = input.defaultValue; };
    input.onkeydown = event => {
      if (event.key === "Escape") input.blur();
    };
    input.onfocus = () => input.select();
    bar.onchange = () => this.actions.page(bar.valueAsNumber);
    $("#jump").onsubmit = event => {
      event.preventDefault();
      const page = input.value.trim();
      input.blur();
      this.actions.page(page);
    };
    $("[data-prev]").onclick = () => this.actions.adjacent(-1);
    $("[data-next]").onclick = () => this.actions.adjacent(1);
    const citation = $("[data-copy-citation]");
    citation.onclick = () => copyText(citation, citation.dataset.copy);
    $("[data-pdf-direction]").onclick = () => {
      this.setDirection(!this.horizontal);
      setPreference("horizontal", this.horizontal);
    };
    const dialog = $("#settingsDialog");
    $("#settings").onclick = () => dialog.showModal();
    dialog.oninput = ({ target }) => {
      if (target.id === "invert") setPreference("invert", target.checked);
      else setPreference(target.id, target.id === "brightness" ? target.valueAsNumber : target.value);
      this.applyScan();
    };
    $("#reset").onclick = () => {
      for (const key of ["paper", "ink", "brightness", "invert", "horizontal", "scale"]) {
        setPreference(key, null);
      }
      this.applyScan();
      this.setDirection(defaults.horizontal);
      if (this.pdfViewer) this.pdfViewer.currentScaleValue = defaults.scale;
    };
    const zoom = $("#zoomValue");
    zoom.onfocus = () => zoom.select();
    zoom.ondblclick = () => { if (this.pdfViewer) this.pdfViewer.currentScaleValue = "page-width"; };
    zoom.onkeydown = event => {
      if (event.key === "Escape") zoom.value = zoom.defaultValue;
      if (["Enter", "Escape"].includes(event.key)) zoom.blur();
    };
    zoom.onblur = () => {
      const value = zoom.value.trim().replace(/%$/, "");
      if (this.pdfViewer && zoom.value !== zoom.defaultValue) {
        if (value.toLowerCase() === t("页宽").toLowerCase()) this.pdfViewer.currentScaleValue = "page-width";
        else if (+value >= 25 && +value <= 1000) this.pdfViewer.currentScale = +value / 100;
      }
      zoom.value = zoom.defaultValue;
    };
    $("#zoomOut").onclick = () => this.pdfViewer?.decreaseScale();
    $("#zoomIn").onclick = () => this.pdfViewer?.increaseScale();
    const frame = $("#pdfFrame");
    frame.addEventListener("wheel", event => {
      if (!event.ctrlKey || !event.deltaY) return;
      event.preventDefault();
      $(event.deltaY < 0 ? "#zoomIn" : "#zoomOut").click();
    }, { passive: false });
    frame.onkeydown = event => {
      if (!(event.ctrlKey || event.metaKey) || !["+", "=", "-"].includes(event.key)) return;
      event.preventDefault();
      $(event.key === "-" ? "#zoomOut" : "#zoomIn").click();
    };
    const readerFullscreen = $("[data-reader-fullscreen]");
    readerFullscreen.hidden = !document.fullscreenEnabled;
    readerFullscreen.onclick = () => this.toggleFullscreen(document.documentElement);
    $("[data-fullscreen]").onclick = () => this.toggleFullscreen($(".pdf-pane"));
    document.addEventListener("click", (event) => {
      if (this.footnoteLink && !popover.contains(event.target) && !event.target.closest(".prose sup a")) {
        this.closeFootnote();
      }
    });
    $("[data-footnote-jump]").addEventListener("click", (event) => {
      const jump = this.footnoteJump;
      this.closeFootnote();
      if (!jump) return;
      event.preventDefault();
      jump();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.closeFootnote();
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.target.isContentEditable || event.target.closest("input, textarea, select, dialog, [role=separator], [popover]")) return;
      if (!event.altKey && event.key.toLowerCase() === "g") {
        event.preventDefault();
        input.focus();
        return;
      }
      const previous = event.key === "ArrowLeft" || (!event.altKey && event.key === "PageUp");
      const next = event.key === "ArrowRight" || (!event.altKey && event.key === "PageDown");
      if (!previous && !next) return;
      event.preventDefault();
      $(previous ? "[data-prev]" : "[data-next]").click();
    });
    window.addEventListener("resize", () => this.positionFootnote(), { passive: true });
    pane.addEventListener("scroll", () => this.positionFootnote(), { passive: true });
    document.addEventListener("fullscreenchange", () => {
      readerFullscreen.title = document.documentElement.matches(":fullscreen") ? t("退出全屏") : t("全屏阅读");
      readerFullscreen.setAttribute("aria-label", readerFullscreen.title);
      $("[data-fullscreen]").textContent = document.fullscreenElement === $(".pdf-pane") ? t("退出全屏") : t("全屏");
      requestAnimationFrame(() => this.pdfViewer?.update());
    });
    if (settings.disablePdf) return;
    const pdfToggle = $("[data-toggle-pdf]");
    pdfToggle.hidden = false;
    pdfToggle.onclick = () => {
      if (!this.pdfOpen && this.actions.beforePdfOpen() === false) return;
      // On phones the lower half becomes available again. Keep the last lines in place.
      if (this.pdfOpen && matchMedia("(max-width: 820px)").matches) {
        const space = Math.max(0, pane.scrollTop + $(".pdf-reader-grid").clientHeight - pane.scrollHeight);
        pane.style.setProperty("--end-space", space + "px");
      } else pane.style.removeProperty("--end-space");
      this.pdfOpen = !this.pdfOpen;
      setPreference("splitView", this.pdfOpen);
      this.configurePdf(this.source, true);
    };
    for (const event of ["wheel", "pointerdown", "touchstart", "keydown"]) {
      stage.addEventListener(event, () => { this.keepTextPosition = false; }, { passive: true });
    }
    this.bindSplitter();
    this.setDirection(this.horizontal);
    this.applyScan();
  }

  bindSplitter() {
    const grid = $(".pdf-reader-grid");
    const splitter = $(".pane-splitter");
    const saved = Number(preference("textPercent"));
    if (saved >= 30 && saved <= 70) grid.style.setProperty("--text-percent", `${saved}%`);
    const resize = value => {
      const percent = Math.max(30, Math.min(70, value));
      grid.style.setProperty("--text-percent", `${percent}%`);
      setPreference("textPercent", percent);
      this.pdfViewer?.update();
    };
    const setFromX = clientX => {
      const rect = grid.getBoundingClientRect();
      resize((clientX - rect.left) / rect.width * 100);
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
      resize(current + (event.key === "ArrowLeft" ? -2 : 2));
    });
  }

  renderVolumes(volumes, selected) {
    const { shortTitle, pages } = volumes[selected];
    bar.hidden = pages.length < 2;
    bar.max = pages.length - 1;
    bar.oninput = () => {
      input.value = pages[bar.valueAsNumber];
      bar.setAttribute("aria-valuetext", t("第 {} 页", input.value));
    };
    $('[popovertarget="volumes"]').textContent = shortTitle;
    $("#volumes").innerHTML = Object.entries(volumes).map(([id, volume]) =>
      `<button data-volume="${id}"${id === String(selected) ? ' aria-current="true"' : ""}>${this.escape(volume.shortTitle)}</button>`).join("");
  }

  renderPage(volume, { index, page, title, prefix, suffix }) {
    const entries = volume.toc || [];
    let chapter = entries[0];
    for (const entry of entries) {
      if (comparePages(entry.page, page) > 0) break;
      chapter = entry;
    }
    const section = $("[data-page-section]");
    section.textContent = section.title = chapter?.title || title;
    const menu = $("#chapters");
    $('[popovertarget="chapters"]').disabled = !entries.length;
    menu.onbeforetoggle = event => {
      if (event.newState !== "open") return;
      menu.innerHTML = entries.map(entry =>
        `<button data-page="${this.escape(entry.page)}"${entry.page === chapter?.page ? ' aria-current="location"' : ""}>
          <span>${prefix}${this.escape(entry.page)}${suffix}</span>${this.escape(entry.title)}
        </button>`).join("");
      requestAnimationFrame(() => menu.querySelector("[aria-current]")?.scrollIntoView({ block: "center" }));
    };
    const lastPage = volume.lastNumber || volume.pages.at(-1);
    $(".reading-nav :popover-open")?.hidePopover();
    $("[data-page-total]").textContent = `/ ${lastPage}`;
    input.setAttribute("aria-label", t("文本页码，最大页码 {}", lastPage));
    $(".site-header").style.setProperty("--progress", 100 * (index + 1) / volume.pages.length + "%");
    $("[data-prev]").disabled = index === 0;
    $("[data-next]").disabled = index === volume.pages.length - 1;
    bar.value = index;
    bar.setAttribute("aria-valuetext", t("第 {} 页", page));
    pane.style.removeProperty("--end-space");
    this.closeFootnote();
  }

  renderNumber(page, citation) {
    input.defaultValue = page;
    if (document.activeElement !== input) input.value = page;
    input.style.width = Math.min(14, Math.max(5, page.length + 1)) + "ch";
    $("[data-copy-citation]").dataset.copy = citation;
  }

  showError(message) {
    $(".prose").innerHTML = `<h1>${t("页面加载失败")}</h1><p>${this.escape(message)}</p>`;
  }

  async handleTextClick(event, link) {
    if (!link.hash) return;
    const local = link.getAttribute("href").startsWith("#");
    const sup = link.parentElement.tagName === "SUP";
    if (!local && (!sup || link.origin !== location.origin || !/\.html?$/i.test(link.pathname) || link.target || link.hasAttribute("download"))) return;
    let page = link.closest(".text-page");
    if (!page) return;
    event.preventDefault();
    let fragment = link.hash.slice(1);
    try { fragment = decodeURIComponent(fragment); } catch { /* Keep literal percent signs. */ }
    const id = CSS.escape(fragment);
    const selector = `#${id},a[name="${id}"]`;
    let jump;
    if (!local) {
      this.closeFootnote();
      this.footnoteLink = link;
      try {
        ({ node: page, jump } = await this.actions.footnotePage(link, selector));
      } catch (error) {
        console.warn(error);
        page = null;
      }
      if (this.footnoteLink !== link || !link.isConnected) return;
    }
    const target = page?.querySelector(selector);
    const block = sup && target?.closest("p,li,aside,blockquote,div");
    if (!local && !block) return location.assign(link.href);
    if (!target) return;
    if (!block) return target.scrollIntoView({ block: "start" });
    // PDF sync can switch pages and close the previous popover.
    if (this.pdfOpen) this.actions.footnote(block);
    const clone = block.cloneNode(true);
    clone.removeAttribute("id");
    for (const node of clone.querySelectorAll('[id],a[href^="#"]')) {
      node.removeAttribute("id");
      if (node.matches('a[href^="#"]')) node.removeAttribute("href");
    }
    $("[data-footnote-body]").replaceChildren(clone);
    this.footnoteLink = link;
    $("[data-footnote-jump]").href = link.href;
    this.footnoteJump = local ? () => target.scrollIntoView({ behavior: "instant", block: "center" }) : jump;
    popover.classList.add("is-visible");
    popover.setAttribute("aria-hidden", "false");
    this.positionFootnote();
  }

  closeFootnote() {
    if (!this.footnoteLink) return;
    popover.classList.remove("is-visible");
    popover.setAttribute("aria-hidden", "true");
    $("[data-footnote-body]").replaceChildren();
    this.footnoteLink = this.footnoteJump = null;
  }

  positionFootnote() {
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
    button.textContent = this.horizontal ? t("上下翻页") : t("左右翻页");
    button.title = this.horizontal ? t("改为上下连续翻页") : t("改为左右连续翻页");
    if (this.pdfViewer) {
      const { ScrollMode } = this.pdfRuntime.viewer;
      this.pdfViewer.scrollMode = this.horizontal ? ScrollMode.HORIZONTAL : ScrollMode.VERTICAL;
    }
    this.schedulePdfTextSync();
  }

  schedulePdfTextSync() {
    if (this.pdfSyncFrame || this.horizontal || !this.pdfOpen || this.keepTextPosition) return;
    this.pdfSyncFrame = requestAnimationFrame(() => this.syncTextToPdfGroup());
  }

  syncTextToPdfGroup() {
    this.pdfSyncFrame = 0;
    const { first, next } = this.pdfSyncGroup || {};
    if (first == null || this.horizontal || this.keepTextPosition || !this.pdfViewer?.pdfDocument) return;
    const start = this.pdfViewer.getPageView(first)?.div?.getBoundingClientRect().top;
    const last = this.pdfViewer.getPageView(next >= 0 ? next : this.pdfViewer.pagesCount - 1)?.div;
    if (start == null || !last) return;
    const top = stage.getBoundingClientRect().top;
    const end = last.getBoundingClientRect()[next >= 0 ? "top" : "bottom"];
    if (end <= start) return;
    const progress = Math.max(0, Math.min(1, (top - start) / (end - start)));
    const page = $(".text-page[aria-current]");
    if (!page) return;
    const target = page.offsetTop - $(".prose").offsetTop + progress * Math.max(0, page.offsetHeight - pane.clientHeight);
    if (Math.abs(pane.scrollTop - target) > 0.5) pane.scrollTop = target;
  }

  applyScan() {
    for (const id of ["paper", "ink", "brightness"]) {
      $("#" + id).value = preference(id, defaults[id]);
    }
    const invert = $("#invert").checked = preference("invert", defaults.invert);
    const brightness = $("#brightness").value;
    $("#brightnessValue").value = brightness + "%";
    const paper = $("#paper").value, ink = $("#ink").value;
    stage.style.setProperty("--paper", paper);
    const filters = [];
    if (paper !== "#ffffff" || ink !== "#000000") {
      ["R", "G", "B"].forEach((channel, i) => {
        const component = hex => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
        $("#filter" + channel).setAttribute("tableValues", component(ink) + " " + component(paper));
      });
      filters.push("url(#scanColorFilter)");
    }
    if (brightness !== "100") filters.push("brightness(" + brightness + "%)");
    if (invert) filters.push("invert(1)");
    stage.style.setProperty("--scan-filter", filters.join(" ") || "none");
  }

  setPdfStatus(message = "") {
    const status = $("[data-pdf-status]");
    status.hidden = !message;
    status.textContent = message;
    $("[data-fullscreen]").disabled = Boolean(message);
  }

  configurePdf(url, keepTextPosition = false) {
    if (settings.disablePdf) return;
    this.keepTextPosition = keepTextPosition;
    if (url !== this.source) this.releasePdf();
    this.source = url;
    const open = Boolean(url && this.pdfOpen);
    document.body.classList.toggle("text-only", !open);
    const toggle = $("[data-toggle-pdf]");
    toggle.disabled = !url;
    toggle.setAttribute("aria-pressed", String(open));
    this.actions.pdfToggle(open);
    if (!this.pdfSyncGroup) return;
    this.pdfSyncGroup.first = null;
    if (!open) return this.actions.pdfGroup();
    this.bindPdfGroup(true);
  }

  releasePdf() {
    this.pdfViewer?.setDocument(null);
    this.pdfLinkService?.setDocument(null);
    const task = this.pdfLoadingTask;
    this.pdfLoadingTask = this.pdfDocument = this.pdfLabels = this.labelIndex = null;
    task?.destroy().catch(error => console.warn(error));
  }

  bindPdfGroup(jump = false) {
    if (!this.pdfOpen || !this.source) return;
    if (!this.pdfLoadingTask) return this.setPdf(this.source);
    if (!this.pdfDocument) return;
    if (!this.pdfViewer.pdfDocument) return this.pdfViewer.setDocument(this.pdfDocument);
    const group = this.pdfSyncGroup;
    const first = group.first ?? this.labelIndex.get(group.startLabel);
    if (first == null) return this.setPdfStatus(t("PDF 中找不到页面标签“{}”", group.startLabel));
    if (jump) this.pdfViewer.currentPageNumber = first + 1;
    if (group.first != null) return;
    group.first = first;
    group.next = this.labelIndex.get(group.endLabel) ?? -1;
    this.setPdfStatus();
    const end = group.endLabel == null ? this.pdfDocument.numPages : Math.max(first + 1, group.next);
    this.actions.pdfGroup(this.pdfDocument, this.pdfViewer, first, end);
  }

  async ensurePdfRuntime() {
    if (this.pdfRuntime) return this.pdfRuntime;
    this.pdfStylesheet ??= new Promise((resolve, reject) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = pdfBase + "web/pdf_viewer.css";
      link.onload = resolve;
      link.onerror = () => {
        link.remove();
        this.pdfStylesheet = null;
        reject(new Error(`Failed to load ${link.href}`));
      };
      document.head.prepend(link);
    });
    await this.pdfStylesheet;
    const pdfjs = await import(pdfBase + "build/pdf.js");
    globalThis.pdfjsLib = pdfjs;
    const viewer = await import(pdfBase + "web/pdf_viewer.js");
    if (this.pdfRuntime) return this.pdfRuntime;
    pdfjs.GlobalWorkerOptions.workerSrc = pdfBase + "build/pdf.worker.js";
    const eventBus = new viewer.EventBus();
    this.pdfLinkService = new viewer.PDFLinkService({ eventBus });
    this.pdfViewer = new viewer.PDFViewer({
      container: stage,
      viewer: $("[data-pdf-viewer]"),
      eventBus,
      linkService: this.pdfLinkService,
      imageResourcesPath: pdfBase + "web/images/"
    });
    this.pdfLinkService.setViewer(this.pdfViewer);
    this.pdfRuntime = { pdfjs, viewer };
    eventBus.on("textlayerrendered", ({ pageNumber }) => this.actions.layer(pageNumber));
    eventBus.on("pagesinit", () => {
      this.pdfViewer.setPageLabels(this.pdfLabels);
      this.pdfViewer.currentScaleValue = preference("scale", defaults.scale);
      this.setDirection(this.horizontal);
      this.bindPdfGroup(true);
    });
    eventBus.on("pagechanging", ({ pageNumber }) => {
      if (!this.pdfOpen || !this.pdfDocument || this.keepTextPosition) return;
      this.actions.pdfPage(pageNumber);
    });
    eventBus.on("scalechanging", ({ scale, presetValue }) => {
      const percent = Number((scale * 100).toFixed(1));
      const zoom = $("#zoomValue");
      zoom.defaultValue = zoom.value = percent + "%";
      const value = presetValue || String(scale);
      if (value !== String(preference("scale", defaults.scale))) setPreference("scale", value);
    });
    eventBus.on("updateviewarea", () => this.schedulePdfTextSync());
    return this.pdfRuntime;
  }

  async setPdf(url) {
    let task;
    try {
      const { pdfjs } = await this.ensurePdfRuntime();
      if (url !== this.source || !this.pdfOpen || this.pdfLoadingTask) return;
      this.setPdfStatus(t("正在载入整卷 PDF…"));
      task = this.pdfLoadingTask = pdfjs.getDocument({
        url, disableAutoFetch: true, disableStream: true,
        httpHeaders: { "Cache-Control": "no-cache" },
        cMapUrl: pdfBase + "cmaps/",
        cMapPacked: true,
        standardFontDataUrl: pdfBase + "standard_fonts/",
        wasmUrl: pdfBase + "wasm/"
      });
      const pdfDocument = await task.promise;
      if (task !== this.pdfLoadingTask) return;
      const labels = await pdfDocument.getPageLabels()
        || Array.from({ length: pdfDocument.numPages }, (_, index) => String(index + 1));
      if (task !== this.pdfLoadingTask) return;
      this.pdfLabels = labels;
      this.labelIndex = new Map();
      // The first occurrence wins when a volume repeats a page label.
      for (let i = labels.length - 1; i >= 0; i--) this.labelIndex.set(labels[i], i);
      this.pdfDocument = pdfDocument;
      this.pdfLinkService.setDocument(pdfDocument);
      if (this.pdfOpen) this.pdfViewer.setDocument(pdfDocument);
    } catch (error) {
      if (url !== this.source || (task && task !== this.pdfLoadingTask)) return;
      this.releasePdf();
      this.setPdfStatus(t("PDF 载入失败：{}", error.message));
    }
  }

  toggleFullscreen(pane) {
    return document.fullscreenElement === pane ? document.exitFullscreen() : pane.requestFullscreen();
  }

  escape(value) {
    return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  }
}
