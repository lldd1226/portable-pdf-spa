import { t, setupLanguage } from "./i18n.js";
import { user, volumes, preference, setPreference, root as ROOT } from "./home.js?v=5";
import { DocumentModel, rectAtPoint, rangeContent } from "./document.js?v=3";
import { previewAt, addNote, loadNotes, syncPanes, canCloseNotes } from "./notes.js?v=15";
import { ReaderUI, copyText } from "./reader-ui.js?v=12";

const BOOK_PATH = new URL("./book/", import.meta.url).pathname;
const sourcePages = new Map();
for (const volume of Object.values(volumes)) {
  for (const [index, page] of volume.pages.entries()) {
    sourcePages.set(new URL(volume.files[page], ROOT).pathname, { volume, index });
  }
}
const state = { volume: null, active: null, request: 0 };
const ui = new ReaderUI({
  volume: id => navigate(id),
  page: page => navigate(state.volume, page),
  adjacent: direction => state.active && navigate(state.volume, state.active.index + direction),
  beforePdfOpen: canCloseNotes,
  pdfToggle: syncPanes,
  pdfGroup: (...args) => state.model?.bindPdf(...args),
  layer: page => state.model?.highlight(page),
  pdfPage(pageNumber) {
    const volume = volumes[state.volume];
    const page = htmlPageForPdf(volume, ui.pdfLabels, pageNumber);
    if (page != null && page !== state.active.page) navigate(state.volume, page, { fromPdf: true });
  },
  footnotePage,
  footnote(block) {
    const range = document.createRange();
    range.selectNodeContents(block);
    selectText(range);
  }
});

// Keep the sheet inactive until its selectors are confined to the text pane.
function scopeBookStyles(sheet) {
  for (const [index, rule] of Array.from(sheet.cssRules).entries()) {
    if (rule instanceof CSSStyleRule) {
      rule.selectorText = rule.selectorText.replace(/(^|,\s*)(?:html\s+body|html|body|:root)(?![\w-])/gi, "$1.prose");
      sheet.insertRule(`@scope (.text-pane) to (.note-tag) { ${rule.cssText} }`, index);
      sheet.deleteRule(index + 1);
    } else if (rule instanceof CSSGroupingRule) {
      scopeBookStyles(rule);
    } else if (rule instanceof CSSImportRule && rule.styleSheet) {
      scopeBookStyles(rule.styleSheet);
    }
  }
}

async function loadSource(url) {
  const response = await fetch(url, { cache: "no-cache" });
  if (!response.ok) throw new Error(t("找不到 {}", url));
  let source = (await response.text()).replace(/^\uFEFF/, "").trim();
  source = source.replace(/^```(?:html)?\s*/i, "").replace(/\s*```\s*$/i, "");
  const doc = new DOMParser().parseFromString(source, "text/html");
  doc.body.querySelectorAll("style, link[rel~=stylesheet]").forEach(node => node.remove());
  for (const element of doc.body.querySelectorAll("[src], [poster], a[href]")) {
    for (const attr of ["src", "poster", "href"]) {
      const value = element.getAttribute(attr);
      if (!value || value.startsWith("data:")) continue;
      if (attr === "href" && (!element.matches("a") || /^(?:#|[a-z]+:|\/\/)/i.test(value))) continue;
      element.setAttribute(attr, new URL(value, response.url).href);
    }
  }
  return doc;
}

async function loadPage(volume, index) {
  const page = volume.pages[index];
  const doc = await loadSource(new URL(volume.files[page], ROOT));
  const lang = doc.body.lang.trim() || doc.documentElement.lang.trim() || volume.lang || "";
  const language = lang.trim().toLowerCase().split("-")[0];
  const prefix = language === "de" ? "S. " : language === "ru" ? "стр. " : language === "zh" ? "第" : "p. ";
  const suffix = language === "zh" ? "页" : "";
  const node = document.createElement("section");
  node.className = "text-page";
  node.lang = lang || "zh-CN";
  node.dataset.page = page;
  node.append(...doc.body.childNodes);
  const anchors = [];
  function mark(link, number) {
    link.classList.add("page-link");
    link.dataset.page = number;
    link.href = pageHref(volume.id, number);
    link.setAttribute("aria-label", prefix + number + suffix);
  }
  for (const link of node.querySelectorAll('a[id^="s" i]')) {
    const match = /^s(?:.+?-p?)?(\d+)$/i.exec(link.id);
    if (!match || link.closest("aside") || link.hasAttribute("href")) continue;
    const number = String(Number(match[1]));
    if (number === page) continue;
    mark(link, number);
    link.classList.add("inline-page");
    anchors.push(link);
  }
  if (index === volume.pages.length - 1 && anchors.length) volume.lastNumber = anchors.at(-1).dataset.page;
  const boundary = document.createElement("a");
  mark(boundary, page);
  if (continuous) node.prepend(boundary);
  const title = doc.title || volume.shortTitle + prefix + page + suffix;
  return { node, page, index, anchors, title, prefix, suffix, boundary };
}

function parseRoute() {
  const params = new URLSearchParams(location.search);
  return { volume: params.get("v"), page: params.get("p"), note: params.has("note") };
}

function pageIndex(pages, requested) {
  if (requested == null) return 0;
  const exact = pages.indexOf(requested);
  if (exact >= 0) return exact;
  if (!/^\d+$/.test(requested)) {
    const key = requested.toLowerCase();
    return pages.findIndex(page => page.toLowerCase() === key);
  }
  let best = -1;
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    if (!/^\d+$/.test(page)) continue;
    if (+page > +requested) return best < 0 ? i : best;
    best = i;
  }
  return best;
}

function htmlPageForPdf(volume, labels, pageNumber) {
  const [prefix, suffix] = (volume.pageLabel || "{page}").split("{page}");
  // Missing HTML pages belong to the preceding page in physical PDF order.
  for (let i = pageNumber - 1; i >= 0; i--) {
    const label = labels[i];
    if (!label.startsWith(prefix) || !label.endsWith(suffix)) continue;
    const key = label.slice(prefix.length, label.length - suffix.length);
    if (Object.hasOwn(volume.files, key)) return key;
  }
  return null;
}

function citation(volume, page, { prefix, suffix }) {
  const c = volume.citation || {};
  const zh = prefix === "第";
  const label = c.pageParam?.replace("${page}", page) || prefix + page + suffix;
  const publisher = [c.place, c.publisher].filter(Boolean).join(zh ? "：" : ": ");
  const name = c.volume || volume.volume || (c.title && volume.shortTitle);
  const title = c.title || volume.title;
  const year = zh && /^\d{4}$/.test(c.year) ? c.year + "年" : c.year;
  const parts = zh ? [c.prefix, title + (name || ""), publisher, year] : [c.prefix, title, name, publisher, year];
  const separator = zh ? "，" : ", ";
  return [parts.filter(Boolean).join(separator) + separator, label, zh ? "。" : "."];
}

function pageHref(volume, page) {
  return `${BOOK_PATH}?v=${encodeURIComponent(volume)}&p=${page}`;
}

const pane = document.querySelector(".text-pane");
const stage = document.querySelector(".pdf-stage");
const prose = document.querySelector(".prose");
let visible = [];
const textOptions = document.querySelector("#text-options");
let continuous;

function setMode(mode) {
  continuous = mode !== "file";
  pane.classList.toggle("continuous", continuous);
  for (const button of textOptions.querySelectorAll("[data-mode]")) {
    const selected = button.dataset.mode === mode;
    button.ariaPressed = String(selected);
    if (selected) document.querySelector("[data-text]").title = t("正文") + " · " + button.textContent;
  }
}
setMode(preference("readingMode") === "file" ? "file" : "continuous");
textOptions.onclick = ({ target }) => {
  textOptions.hidePopover();
  const mode = target.dataset.mode;
  if (!mode) return;
  if (pane.hidden) textOptions.querySelector("[data-visibility]").click();
  if (target.ariaPressed === "true") return;
  setPreference("readingMode", mode);
  setMode(mode);
  if (!visible.length) return;
  const { node, boundary, index } = state.active;
  const offset = pane.scrollTop - pageTop;
  const top = offset - boundary.offsetHeight;
  if (continuous) node.prepend(boundary);
  else boundary.remove();
  positionPage(offset > 0 ? top + boundary.offsetHeight : 0);
  fillPages(volumes[state.volume], index, state.request);
};

function visiblePage(volume, index) {
  if (volume.id === state.volume && visible.length) return visible[index - visible[0].index];
}
let lastScroll = 0;
let pageTop = 0;

// Keep the offset within the active page when preceding content reflows.
function positionPage(offset) {
  pageTop = state.active.node.offsetTop - prose.offsetTop;
  pane.scrollTop = pageTop + offset;
  lastScroll = pane.scrollTop;
}

new ResizeObserver(() => {
  if (pane.hidden || !visible.length) return;
  if (state.active.node.offsetTop - prose.offsetTop !== pageTop) positionPage(lastScroll - pageTop);
}).observe(prose);

async function fillPages(volume, index, request) {
  const radius = continuous ? 2 : 0;
  const start = Math.max(0, index - radius);
  const nearby = await Promise.all(volume.pages.slice(start, index + radius + 1).map((_, i) =>
    visiblePage(volume, start + i) || loadPage(volume, start + i).catch(error => {
      console.warn(error);
      return null;
    })));
  if (request !== state.request || !visiblePage(volume, index) || (radius && !continuous)) return;
  // Never join text across a failed request.
  const center = index - start;
  const gap = nearby.indexOf(null, center);
  const next = nearby.slice(nearby.lastIndexOf(null, center) + 1, gap < 0 ? nearby.length : gap);
  const offset = pane.scrollTop - pageTop;
  for (const item of visible) {
    if (item.index < next[0].index || item.index > next.at(-1).index) item.node.remove();
  }
  for (const [i, item] of next.entries()) {
    if (!item.node.isConnected) prose.insertBefore(item.node, prose.children[i] || null);
  }
  visible = next;
  positionPage(offset);
}

function showNumber(number) {
  state.number = number;
  ui.renderNumber(number, citation(volumes[state.volume], number, state.active).join(""));
}

async function navigate(targetVolume, targetPage, { replace = false, fromPdf = false, fromHistory = false, scroll = false, preview } = {}) {
  const volume = volumes[targetVolume];
  if (!volume) return navigate(Object.keys(volumes)[0], null, { replace: true });
  const volumeChanged = state.volume !== volume.id;
  const index = typeof targetPage === "number" ? targetPage : pageIndex(volume.pages, targetPage);
  const page = volume.pages[index];
  if (page == null || !canCloseNotes({ scroll })) return false;
  const request = ++state.request;
  try {
    const cached = visiblePage(volume, index);
    const pageDoc = cached || preview || await loadPage(volume, index);
    if (request !== state.request) return false;
    const requested = typeof targetPage === "string" && /^\d+$/.test(targetPage) ? String(+targetPage) : page;
    const anchor = pageDoc.anchors.find(link => link.dataset.page === requested);
    // Without a printed page marker, retain nearest-file navigation.
    if (!anchor && volume.pages[index + 1] - requested < requested - page) {
      return navigate(targetVolume, index + 1, { replace, fromHistory });
    }
    if (!cached) {
      visible = [pageDoc];
      prose.replaceChildren(pageDoc.node);
    }
    if (pageDoc !== state.active) {
      state.active?.node.removeAttribute("aria-current");
      state.active = pageDoc;
      pageDoc.node.setAttribute("aria-current", "page");
      prose.lang = pageDoc.node.lang;
      state.model?.bindPdf();
      state.model = new DocumentModel(pageDoc.node);
      const label = n => (volume.pageLabel || "{page}").replace("{page}", n);
      const next = volume.pages[index + 1];
      ui.pdfSyncGroup = { startLabel: label(page), endLabel: next ? label(next) : null };
    } else state.model.clear();
    if (volumeChanged) {
      state.volume = volume.id;
      const css = volume.css || "book/default.css";
      const link = document.querySelector("link[data-book-css]");
      const href = new URL(css.split("/").map(encodeURIComponent).join("/"), ROOT).href;
      if (link.href !== href) {
        link.media = "not all";
        link.onload = () => {
          scopeBookStyles(link.sheet);
          link.media = "all";
        };
        link.href = href;
      }
      ui.renderVolumes(volumes, targetVolume);
    }
    ui.renderPage(volume, pageDoc);
    showNumber(anchor ? requested : page);
    if (volumeChanged) ui.configurePdf(volume.pdf && new URL(volume.pdf, ROOT).href, !!anchor);
    else {
      if (!fromPdf) ui.keepTextPosition = scroll || !!anchor;
      ui.bindPdfGroup(!fromPdf);
    }
    loadNotes(volume, page, state.model, selectText, range => {
      const marker = range && pageDoc.anchors.findLast(link => range.comparePoint(link, 0) < 0);
      return citation(volume, marker?.dataset.page || page, pageDoc);
    });
    if (scroll) pageTop = pageDoc.node.offsetTop - prose.offsetTop;
    else positionPage(anchor ? anchor.getBoundingClientRect().top - pageDoc.node.getBoundingClientRect().top : 0);
    if (continuous) fillPages(volume, index, request);
    document.title = `${pageDoc.title} · ${volume.shortTitle} ${t("PDF.js 对照阅读")}`;
    if (!fromHistory) history[replace ? "replaceState" : "pushState"](null, "", pageHref(targetVolume, state.number));
    return true;
  } catch (error) {
    if (request === state.request) {
      visible = [];
      ui.showError(error.message);
    }
    return false;
  }
}

function activatePage(item) {
  if (!item) return false;
  if (item !== state.active) navigate(state.volume, item.index, { scroll: true, replace: true });
  return item === state.active;
}

pane.addEventListener("scroll", () => {
  if (!visible.length || pane.hidden || pane.scrollTop === lastScroll) return;
  lastScroll = pane.scrollTop;
  const y = pane.scrollTop + prose.offsetTop + 1;
  const end = (!continuous || visible.at(-1).page === volumes[state.volume].pages.at(-1)) &&
    pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 1;
  const item = end ? visible.at(-1) : visible.findLast(item => item.node.offsetTop <= y);
  if (!activatePage(item) || !item.anchors.length) return;
  const top = prose.getBoundingClientRect().top + pane.scrollTop + 2;
  const marker = item.anchors.findLast(link => end || link.getBoundingClientRect().top <= top);
  const number = marker?.dataset.page || item.page;
  if (number !== state.number) {
    showNumber(number);
    history.replaceState(null, "", pageHref(state.volume, number));
  }
});

async function footnotePage(link, selector) {
  const entry = sourcePages.get(link.pathname);
  if (!entry) return { node: (await loadSource(link.href)).body };
  const { volume, index } = entry;
  const preview = visiblePage(volume, index) || await loadPage(volume, index);
  async function jump() {
    if (await navigate(volume.id, index, { preview })) {
      state.active.node.querySelector(selector)?.scrollIntoView({ block: "center" });
    }
  }
  return { node: preview.node, jump };
}

function selectText(range, openPane) {
  if (openPane) {
    const top = range?.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    openPane();
    if (!range || pane.hidden) return;
    // Reflow changes both the preceding pages and the lines inside this page.
    const rect = range.getBoundingClientRect();
    const space = Math.max(0, pane.clientHeight - rect.height);
    const y = top >= 0 && top <= space ? top : Math.min(space, pane.clientHeight / 3);
    pageTop = state.active.node.offsetTop - prose.offsetTop;
    pane.scrollTop += rect.top - pane.getBoundingClientRect().top - y;
    lastScroll = pane.scrollTop;
  }
  const item = visible.find(item => item.node.contains(range.commonAncestorContainer));
  if (!activatePage(item)) return;
  ui.keepTextPosition = true;
  return state.model.select(range);
}

const menu = document.querySelector("#selectionMenu");
const copy = menu.querySelector("[data-copy]");
const pdf = menu.querySelector("[data-show-pdf]");
const note = menu.querySelector("[data-add-note]");
let anchor;
let timer;
let restoreFrame;
const handles = document.querySelectorAll(".selection-handle");
const systemSelection = textOptions.querySelector("[data-system-selection]");
const coarse = matchMedia("(pointer: coarse)");
let touchRange;
let hold;
let fixedEnd;
function updateSelectionMode() {
  dismissSelection();
  getSelection().removeAllRanges();
  systemSelection.hidden = !user || !coarse.matches;
  const custom = !systemSelection.hidden && systemSelection.ariaPressed !== "true";
  document.body.classList.toggle("touch-selection", custom);
  for (const target of [prose, stage, ...handles]) {
    target.ontouchstart = custom ? startTouch : null;
    target.ontouchmove = custom ? moveTouch : null;
    target.ontouchend = custom ? finishTouch : null;
    target.ontouchcancel = custom ? clearTouch : null;
    target.oncontextmenu = custom ? suppressCallout : null;
  }
}
systemSelection.onclick = () => {
  systemSelection.ariaPressed = String(systemSelection.ariaPressed !== "true");
  updateSelectionMode();
};
coarse.addEventListener("change", updateSelectionMode);
updateSelectionMode();

function clearTouch() {
  clearTimeout(hold);
  touchRange = fixedEnd = null;
  CSS.highlights.delete("touch-selection");
  for (const handle of handles) handle.hidden = true;
}

function textPoint(x, y) {
  const caret = document.caretPositionFromPoint?.(x, y);
  const range = caret ? document.createRange() : document.caretRangeFromPoint?.(x, y);
  if (caret) range.setStart(caret.offsetNode, caret.offset);
  if (range?.startContainer.nodeType !== Node.TEXT_NODE) return;
  const parent = range.startContainer.parentElement;
  if (!prose.contains(parent) && !parent.closest(".textLayer")) return;
  return range;
}

function paintTouch(range) {
  touchRange = range;
  CSS.highlights.set("touch-selection", new Highlight(range));
  const rects = range.getClientRects();
  if (!rects.length) return;
  handles.forEach((handle, i) => {
    const rect = rects[i ? rects.length - 1 : 0];
    handle.style.left = (i ? rect.right : rect.left) + "px";
    handle.style.top = (i ? rect.bottom : rect.top) + "px";
    handle.hidden = false;
  });
}

function startTouch(event) {
  if (event.touches.length !== 1) return clearTouch();
  if (touchRange && event.target.matches(".selection-handle")) {
    fixedEnd = touchRange.cloneRange();
    fixedEnd.collapse(event.target === handles[1]);
    hideMenu();
    event.preventDefault();
    return;
  }
  if (event.target.closest("a,button,input,textarea")) return;
  const point = event.touches[0];
  hold = setTimeout(() => {
    const range = wordAt(textPoint(point.clientX, point.clientY), point);
    if (!range) return;
    state.model?.clear();
    paintTouch(range);
    fixedEnd = range;
  }, 400);
}

function moveTouch(event) {
  clearTimeout(hold);
  if (!fixedEnd || event.touches.length !== 1) return;
  event.preventDefault();
  const point = event.touches[0];
  const offset = event.target === handles[0] ? 22 : event.target === handles[1] ? -22 : 0;
  const end = textPoint(point.clientX, point.clientY + offset);
  if (!end || prose.contains(end.startContainer) !== prose.contains(fixedEnd.startContainer)) return;
  const range = fixedEnd.cloneRange();
  const side = range.comparePoint(end.startContainer, end.startOffset);
  if (side < 0) range.setStart(end.startContainer, end.startOffset);
  if (side > 0) range.setEnd(end.startContainer, end.startOffset);
  if (!range.collapsed) paintTouch(range);
}

function finishTouch(event) {
  clearTimeout(hold);
  if (!fixedEnd) return;
  fixedEnd = null;
  event.preventDefault();
  showSelection(touchRange);
}

function suppressCallout(event) {
  if (!event.target.closest("a")) event.preventDefault();
}

function hideMenu() {
  clearTimeout(timer);
  timer = null;
  menu.hidden = true;
}
menu.onmousedown = event => event.preventDefault();
menu.onclick = event => {
  const button = event.target.closest("button");
  if (!button) return;
  const selected = touchRange;
  dismissSelection();
  if (button === copy) {
    const selection = getSelection();
    if (!selected && selection.isCollapsed) return;
    let range = selected || selection.getRangeAt(0);
    const text = range.toString();
    if (stage.contains(range.commonAncestorContainer) && anchor?.quote === text.trim()) {
      range = state.model.html.range(anchor.start, anchor.start + anchor.quote.length) || range;
    }
    return copyText(button, text, rangeContent(range).html);
  } else if (button === pdf) {
    if (ui.pdfOpen) state.model.match(anchor);
    else selectText(state.model.html.range(anchor.start, anchor.start + anchor.quote.length),
      () => document.querySelector("[data-toggle-pdf]").click());
    if (!ui.pdfOpen) return;
    if (matchMedia("(max-width: 820px)").matches) stage.parentElement.scrollIntoView({ block: "center" });
  } else if (button === note) {
    addNote(anchor);
  }
};
document.addEventListener("pointerdown", event => {
  if (menu.contains(event.target) || event.target.matches(".selection-handle")) return;
  dismissSelection();
  cancelAnimationFrame(restoreFrame);
  if (event.pointerType !== "touch") releaseSelection(event);
});
document.addEventListener("click", event => {
  if (event.pointerType === "touch" && document.body.classList.contains("touch-selection")) releaseSelection(event);
}, true);
function releaseSelection(event) {
  if (event.button !== 0 || event.shiftKey || !(pane.contains(event.target) || stage.contains(event.target))) return;
  const selection = getSelection();
  if (!selection.isCollapsed) {
    if (rectAtPoint(selection.getRangeAt(0), event)) return;
    selection.removeAllRanges();
  }
  state.model?.clear();
  anchor = null;
}
function dismissSelection() {
  hideMenu();
  clearTouch();
}
document.addEventListener("contextmenu", event => { if (!event.defaultPrevented) hideMenu(); });
document.addEventListener("keydown", event => { if (event.key === "Escape") dismissSelection(); });
window.addEventListener("resize", dismissSelection);
document.addEventListener("scroll", event => {
  const source = stage.contains(touchRange?.startContainer || getSelection().anchorNode) ? stage : pane;
  if (event.target === document || event.target === source) dismissSelection();
}, true);

prose.addEventListener("click", event => {
  if (event.defaultPrevented) return;
  const link = event.target.closest("a");
  if (link) {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (!link.matches(".page-link")) return ui.handleTextClick(event, link);
    event.preventDefault();
    return navigate(state.volume, link.dataset.page);
  }
  previewAt(event, true);
  if (event.defaultPrevented || !event.detail || event.target.closest("button,input")) return;
  if (coarse.matches) {
    if (!document.body.classList.contains("touch-selection")) return;
    const range = wordAt(textPoint(event.clientX, event.clientY), event);
    if (range) {
      paintTouch(range);
      showSelection(range);
    }
    return;
  }
  const selection = getSelection();
  if (!prose.contains(selection.anchorNode)) return;
  if (!selection.isCollapsed) {
    const range = selection.getRangeAt(0).cloneRange();
    restoreFrame = requestAnimationFrame(() => {
      if (selection.isCollapsed && range.startContainer.isConnected) {
        selection.removeAllRanges();
        selection.addRange(range);
      } else if (menu.hidden && !timer) showSelection();
    });
    return;
  }
  const range = wordAt(selection.getRangeAt(0), event);
  if (!range) return;
  selection.removeAllRanges();
  selection.addRange(range);
});

function wordAt(point, event) {
  const node = point?.startContainer;
  if (node?.nodeType !== Node.TEXT_NODE) return;
  const word = new Intl.Segmenter(prose.lang, { granularity: "word" })
    .segment(node.data).containing(Math.min(point.startOffset, node.length - 1));
  if (!word?.isWordLike) return;
  const range = document.createRange();
  range.setStart(node, word.index);
  range.setEnd(node, word.index + word.segment.length);
  if (rectAtPoint(range, event)) return range;
}

document.addEventListener("selectionchange", event => {
  // Page input updates also bubble here while the old text selection is still live.
  if (event.target === document && !coarse.matches) showSelection();
});
function showSelection(range) {
  hideMenu();
  if (!state.model) return;
  if (!range) {
    const selection = getSelection();
    if (selection.isCollapsed) return;
    range = selection.getRangeAt(0);
  }
  const parent = range.commonAncestorContainer;
  const reverse = stage.contains(parent);
  if (reverse) anchor = state.model.selectPdf(range);
  else if (prose.contains(parent)) anchor = selectText(range);
  else return;
  if (!range.toString().trim()) return;
  pdf.hidden = !anchor || !ui.source || reverse;
  note.hidden = !user || !anchor;
  timer = setTimeout(() => positionMenu(range, reverse ? stage : pane), 140);
}

function positionMenu(range, source) {
  const bounds = source.getBoundingClientRect();
  const rect = range.getBoundingClientRect();
  const top = Math.max(0, bounds.top);
  const bottom = Math.min(innerHeight, bounds.bottom);
  if (rect.bottom <= top || rect.top >= bottom || !rect.height) return;
  menu.hidden = false;
  const width = menu.offsetWidth;
  const height = menu.offsetHeight;
  const x = rect.left + (rect.width - width) / 2;
  const gap = touchRange ? 36 : 8;
  const above = rect.top - height - gap;
  const below = rect.bottom + gap;
  const useTop = above >= top || (below + height > bottom && rect.top - top > bottom - rect.bottom);
  menu.style.left = Math.max(8, Math.min(x, innerWidth - width - 8)) + "px";
  menu.style.top = Math.max(top, Math.min(useTop ? above : below, bottom - height)) + "px";
}

setupLanguage(canCloseNotes);

window.addEventListener("popstate", () => {
  const route = parseRoute();
  if (route.volume === state.volume && route.page === state.number) return;
  navigate(route.volume, route.page, { fromHistory: true });
});

const initial = parseRoute();
navigate(initial.volume, initial.page, { replace: true, fromHistory: initial.note });
