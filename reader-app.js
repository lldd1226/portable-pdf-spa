import { volumes } from "./contents.js";
import { ReaderUI } from "./reader-ui.js";

const ROOT = new URL("./", import.meta.url);
const BOOK_PATH = new URL("./book/", import.meta.url).pathname;
const ui = new ReaderUI();
const state = { volume: null, page: null, request: 0 };
const pad = (value, size) => String(value).padStart(size, "0");

function plainText(html) {
  const template = document.createElement("template");
  template.innerHTML = html;
  return (template.content.textContent || "").replace(/\s+/g, " ").trim();
}

function tocEntries(volume) {
  return (volume.toc || []).map(([html, page]) => ({
    level: Number(html.match(/^<h([1-6])\b/i)?.[1] || 1),
    title: plainText(html),
    page
  }));
}

function activeChapter(entries, page) {
  let active = entries[0] || null;
  for (const entry of entries) {
    if (entry.page <= page) active = entry;
    else break;
  }
  return active;
}

function sourceUrl(volume, page) {
  return new URL(`${volume.textDir.replace(/\/+$/, "")}/${volume.textPrefix}-${pad(page, 3)}.html`, ROOT);
}

function pdfUrl(volume) {
  return new URL(volume.pdfFile, ROOT).href;
}

function normalizeResources(doc, baseUrl) {
  for (const element of doc.body?.querySelectorAll("[src], [poster]") || []) {
    for (const attr of ["src", "poster"]) {
      const value = element.getAttribute(attr);
      if (value && !value.startsWith("data:")) element.setAttribute(attr, new URL(value, baseUrl).href);
    }
  }
  for (const link of doc.body?.querySelectorAll('a[href]:not([href^="#"])') || []) {
    const href = link.getAttribute("href");
    if (href && !/^(?:[a-z]+:|\/\/)/i.test(href)) link.href = new URL(href, baseUrl).href;
  }
}

async function loadPage(volume, page) {
  const url = sourceUrl(volume, page);
  const response = await fetch(url, { cache: "no-cache" });
  if (!response.ok) throw new Error(`找不到 ${volume.textPrefix}-${pad(page, 3)}.html`);
  let source = (await response.text()).replace(/^\uFEFF/, "").trim();
  source = source.replace(/^```(?:html)?\s*/i, "").replace(/\s*```\s*$/i, "");
  const doc = new DOMParser().parseFromString(source, "text/html");
  normalizeResources(doc, url);
  return { title: doc.title || `${volume.shortTitle}第${page}页`, body: doc.body?.innerHTML || source };
}

function parseRoute() {
  const params = new URLSearchParams(location.search);
  return { volume: params.get("v"), page: Number(params.get("p")) };
}

function nearestPage(pages, requested) {
  if (!pages.length || !Number.isFinite(requested)) return null;
  if (pages.includes(requested)) return requested;
  return pages.reduce((best, page) => Math.abs(page - requested) < Math.abs(best - requested) ? page : best);
}

function htmlPageForPdfLabel(volume, label) {
  const numericPrefix = String(label).match(/^(\d+)/)?.[1];
  if (!numericPrefix) return null;
  const labeledPage = Number(numericPrefix);
  return volume.pages.findLast((page) => page <= labeledPage) ?? null;
}

function citation(volume, id, page) {
  const c = volume.citation;
  return `${c.title}, 第${id}卷, ${c.place}: ${c.publisher}, ${c.year}年, 第${page}页`;
}

function syncUrl(volume, page, replace = false) {
  const href = `${BOOK_PATH}?v=${encodeURIComponent(volume)}&p=${page}`;
  history[replace ? "replaceState" : "pushState"](null, "", href);
}

async function navigate(targetVolume, targetPage, { replace = false, pdfLabel = null, fromHistory = false } = {}) {
  const volume = volumes[targetVolume];
  if (!volume) return navigate(Object.keys(volumes)[0], Object.values(volumes)[0].pages[0], { replace: true });
  const page = nearestPage(volume.pages, Number(targetPage));
  if (page == null) return false;
  const request = ++state.request;
  try {
    const pageDoc = await loadPage(volume, page);
    if (request !== state.request) return false;
    const volumeChanged = String(state.volume) !== String(targetVolume);
    state.volume = String(targetVolume);
    state.page = page;
    const entries = tocEntries(volume);
    const chapter = activeChapter(entries, page);
    const index = volume.pages.indexOf(page);
    if (volumeChanged) ui.renderVolumes(volumes, targetVolume);
    ui.renderToc(volume.shortTitle, entries, chapter?.page);
    ui.renderPage({
      body: pageDoc.body,
      section: chapter?.title || pageDoc.title,
      context: `${volume.shortTitle} · 第 ${page} 页`,
      volume: targetVolume,
      page,
      index,
      total: volume.pages.length,
      hasPrevious: index > 0,
      hasNext: index < volume.pages.length - 1,
      citation: citation(volume, targetVolume, page)
    });
    ui.setPdfSyncGroup(page, volume.pages[index + 1] ?? null);
    document.title = `${pageDoc.title} · ${volume.shortTitle} PDF.js 对照阅读`;
    if (!fromHistory) syncUrl(targetVolume, page, replace);
    ui.setPdf(pdfUrl(volume), String(pdfLabel ?? page))
      .catch((error) => ui.setPdfStatus(`PDF.js 初始化失败：${error.message}`));
    return true;
  } catch (error) {
    if (request === state.request) ui.showError(error.message);
    return false;
  }
}

function adjacent(direction) {
  const volume = volumes[state.volume];
  const index = volume?.pages.indexOf(state.page) ?? -1;
  const target = volume?.pages[index + direction];
  if (target != null) navigate(state.volume, target);
}

ui.on("volume", (id) => navigate(id, volumes[id].pages[0]));
ui.on("page", (page) => navigate(state.volume, page));
ui.on("adjacent", adjacent);
ui.on("pdfPageLabel", (label) => {
  const volume = volumes[state.volume];
  if (!volume) return;
  const page = htmlPageForPdfLabel(volume, label);
  if (page != null && page !== state.page) navigate(state.volume, page, { pdfLabel: label });
});

window.addEventListener("popstate", () => {
  const route = parseRoute();
  navigate(route.volume, route.page, { fromHistory: true });
});

const initial = parseRoute();
navigate(initial.volume, initial.page, { replace: true });
