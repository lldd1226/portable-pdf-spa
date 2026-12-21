import { t } from "./i18n.js";
import { user, root } from "./home.js?v=5";

import { rectAtPoint } from "./document.js";

const panel = document.querySelector("#notes");
const list = panel.querySelector(".note-list");
const form = panel.querySelector("form");
const removeButton = form.querySelector("[data-delete]");
const status = panel.querySelector("output");
const toggle = document.querySelector("[data-notes]");
const colors = ["gold", "rose", "mint", "blue"];
const prose = document.querySelector(".prose");
const pane = prose.parentElement;
const tip = document.querySelector("#note-tip");
const field = form.elements.text;
const wide = matchMedia("(min-width: 821px)");
let current;

function appendText(node, text) {
  let offset = 0;
  for (const match of text.matchAll(/(\*{1,3})([^*\n]+?)\1/g)) {
    node.append(text.slice(offset, match.index));
    const style = match[1].length;
    const part = document.createElement(style === 1 ? "em" : "strong");
    if (style === 3) part.append(document.createElement("em"));
    (part.firstChild || part).textContent = match[2];
    node.append(part);
    offset = match.index + match[0].length;
  }
  node.append(text.slice(offset));
}

function format(mark) {
  const { selectionStart: start, selectionEnd: end, value } = field;
  const selected = value.slice(start, end);
  const size = mark.length;
  const before = value.slice(0, start).match(/\*+$/)?.[0].length || 0;
  const after = value.slice(end).match(/^\*+/)?.[0].length || 0;
  const surrounding = Math.min(before, after);
  const unwrap = surrounding === size || surrounding === 3;
  const pos = unwrap ? start - size : start + size;
  if (unwrap) field.setRangeText(selected, pos, end + size);
  else field.setRangeText(mark + selected + mark, start, end);
  field.focus();
  field.setSelectionRange(pos, pos + selected.length);
}
for (const button of form.querySelectorAll("[data-mark]")) {
  button.onmousedown = event => event.preventDefault();
  button.onclick = () => format(button.dataset.mark);
}
field.onkeydown = event => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key !== "b" && key !== "i") return;
  event.preventDefault();
  format(key === "b" ? "**" : "*");
};

function url(owner) {
  return new URL(`notes/${owner}/${current.book.id}/${current.page}.json`, root);
}

function fitKeyboard() {
  if (wide.matches || panel.hidden || !window.visualViewport) return;
  const { height, offsetTop } = window.visualViewport;
  panel.style.setProperty("--visible", height + "px");
  panel.style.setProperty("--keyboard", Math.max(0, innerHeight - height - offsetTop) + "px");
  if (document.activeElement === field && panel.scrollHeight > panel.clientHeight)
    panel.scrollTop = panel.scrollHeight;
}
window.visualViewport?.addEventListener("resize", fitKeyboard);
window.visualViewport?.addEventListener("scroll", fitKeyboard);

const textToggle = document.querySelector("[data-text]");
const pdfToggle = document.querySelector("[data-toggle-pdf]");

export function syncPanes(pdfOpened = false) {
  if (pdfOpened && !panel.hidden) return edit(null, null, { all: false });
  CSS.highlights.delete("reading-note");
  textToggle.disabled = panel.hidden && pdfToggle.getAttribute("aria-pressed") !== "true";
  if (textToggle.disabled || !wide.matches) pane.hidden = false;
  textToggle.setAttribute("aria-pressed", String(!pane.hidden));
}

textToggle.onclick = () => {
  pane.hidden = !pane.hidden;
  syncPanes();
  alignNotes();
};
wide.addEventListener("change", () => syncPanes());

function followsText() {
  return current && !pane.hidden && !panel.hidden && !current.editing && !current.item &&
    wide.matches && document.body.classList.contains("text-only");
}

function followText() {
  if (!followsText()) return;
  // Once an anchor passes the top, allow its card to scroll past as well.
  const y = pane.scrollTop;
  const previous = current.marks.findLastIndex(mark => mark.y < y);
  panel.scrollTop = Math.max(y, current.marks[previous]?.bottom || 0);
  if (pinned) return;
  const next = current.marks[previous + 1];
  if (next && next.y < y + pane.clientHeight)
    CSS.highlights.set("reading-note", new Highlight(next.range));
  else CSS.highlights.delete("reading-note");
}

function alignNotes() {
  if (!current || pane.hidden) return;
  const bounds = pane.getBoundingClientRect();
  let nextTag = 0;
  const following = followsText();
  const top = bounds.top - pane.scrollTop;
  for (const mark of current.marks) {
    const { tag, range } = mark;
    if (following) {
      mark.y = range.getBoundingClientRect().top - top;
      mark.height = mark.item.offsetHeight;
    }
    if (!tag) continue;
    const rect = range.getClientRects()[0];
    tag.hidden = !rect;
    if (!rect) continue;
    const y = Math.max(nextTag, rect.top + rect.height / 2 - top - 11);
    tag.style.top = y + "px";
    nextTag = y + 22;
  }
  if (!following) return;
  // Measure in document coordinates only when the layout changes.
  if (!current.marks.length) {
    list.style.removeProperty("--page-height");
    return;
  }
  const headerHeight = list.getBoundingClientRect().top + panel.scrollTop - bounds.top;
  let next = headerHeight;
  const pageHeight = pane.scrollHeight - headerHeight - 16;
  for (const mark of current.marks) {
    const gap = Math.max(12, mark.y - next);
    mark.item.style.setProperty("--gap", gap + "px");
    next += gap + mark.height;
    mark.bottom = next - headerHeight;
  }
  const last = current.marks.at(-1);
  const overflow = next - last.height - last.y;
  list.style.setProperty("--page-height", Math.max(0, pageHeight + overflow) + "px");
  followText();
}

const layout = new ResizeObserver(alignNotes);
layout.observe(pane);
layout.observe(prose);
layout.observe(panel);

function preview(range) {
  const color = form.elements.color.value;
  form.dataset.color = color;
  document.documentElement.style.setProperty("--note-preview", `var(--${color})`);
  if (range) {
    const highlight = new Highlight(range);
    highlight.priority = 1;
    CSS.highlights.set("active-note", highlight);
  }
}

function edit(anchor, item, { all = current.all, refresh = false } = {}) {
  hideTip();
  CSS.highlights.delete("active-note");
  current.item?.removeAttribute("aria-current");
  panel.querySelector("[data-back]").hidden = !item || Boolean(anchor);
  current.item = item;
  refresh ||= Boolean(current.all && !current.editing) !== (all && !anchor);
  current.all = all;
  current.editing = anchor;
  panel.hidden = !all && !anchor;
  toggle.setAttribute("aria-expanded", String(!panel.hidden));
  form.hidden = !anchor;
  list.hidden = Boolean(anchor);
  syncPanes();
  if (!panel.hidden) fitKeyboard();
  if (refresh) render();
  status.textContent = "";
  panel.querySelector("strong").textContent = anchor ? (anchor.id ? t("编辑笔记") : t("新增笔记"))
    : item ? t("查看笔记") : t("本页批注");
  if (!anchor) {
    item?.setAttribute("aria-current", "true");
    if (!item && !panel.hidden && !refresh) requestAnimationFrame(alignNotes);
    return;
  }
  form.querySelector("blockquote").textContent = anchor.quote;
  field.value = anchor.text || "";
  form.elements.color.value = anchor.color || "gold";
  removeButton.hidden = !anchor.id;
  removeButton.textContent = t("删除");
  preview();
  panel.scrollTop = 0;
  form.querySelector("[data-sentence]").hidden = Boolean(anchor.id);
}

export function canCloseNotes({ scroll = false } = {}) {
  if (current?.saving) return false;
  const note = current?.editing;
  if (scroll) return !note;
  return !note || (field.value === (note.text || "") && form.elements.color.value === (note.color || "gold"))
    || confirm(t("放弃尚未保存的笔记修改？"));
}

function focusNote(owner, note, range, item) {
  if (current.item === item || !canCloseNotes()) return;
  const own = owner === user;
  edit(own ? note : null, item);
  if (own) field.focus({ preventScroll: true });
  else panel.scrollTop = 0;
  if (!range) {
    status.textContent = t("正文已变化，无法唯一定位原文。");
    return;
  }
  if (pane.hidden) return;
  const rect = range.getBoundingClientRect();
  const bounds = pane.getBoundingClientRect();
  if (rect.bottom <= bounds.top || rect.top >= bounds.bottom)
    pane.scrollTop += rect.top - bounds.top - pane.clientHeight / 3;
  current.onFocus();
  current.model.select(range);
  if (!own) document.documentElement.style.setProperty("--note-preview", "var(--" + note.color + ")");
  CSS.highlights.set("active-note", new Highlight(range));
}

function render() {
  hideTip();
  for (const mark of current.marks) mark.tag?.remove();
  list.replaceChildren();
  const { groups, model, all, editing } = current;
  const marks = current.marks = [];
  const entries = [];
  let count = 0;
  for (const color of colors) CSS.highlights.set(color, new Highlight());
  for (const [owner, notes] of groups) {
    count += notes.length;
    for (const note of notes) entries.push({ owner, note, start: model.html.locate(note) });
  }

  // Group by relocated offsets before creating one DOM range per passage.
  entries.sort((a, b) => {
    if (a.start == null || b.start == null) return Number(a.start == null) - Number(b.start == null);
    return a.start - b.start || a.note.quote.length - b.note.quote.length;
  });
  for (const entry of entries) {
    const { owner, note, start } = entry;
    const end = start == null ? null : start + note.quote.length;
    let mark = marks.at(-1);
    if (start == null || mark?.start !== start || mark.end !== end) {
      const card = document.createElement("div");
      list.append(card);
      mark = { start, end, range: model.html.range(start, end), item: card, entries: [] };
      if (mark.range) marks.push(mark);
    }
    const { range } = mark;
    mark.entries.push(entry);
    if (owner === user) mark.own ??= note;
    const item = document.createElement("button");
    item.type = "button";
    item.dataset.color = note.color;
    const quote = document.createElement("span");
    quote.textContent = note.quote;
    item.append(quote);
    if (all || owner !== user || !range) {
      const source = document.createElement("small");
      source.textContent = (owner === user ? t("我") : owner) + (range ? "" : t(" · 原文已变化"));
      item.append(source);
    }
    appendText(item, note.text || t("仅高亮"));
    entry.open = item.onclick = () => focusNote(owner, note, range, item);
    mark.item.append(item);
  }
  for (const mark of marks) {
    const { entries, range } = mark;
    const note = mark.own || entries[0].note;
    mark.visible = all && !editing ? entries : entries.filter(entry => entry.owner === user);
    if (mark.visible.length) CSS.highlights.get(note.color)?.add(range);
    if (entries.length === 1 && !note.text) continue;
    const tag = mark.tag = document.createElement("button");
    tag.className = "note-tag";
    tag.dataset.color = note.color;
    tag.setAttribute("aria-label", t("查看 {} 条批注", entries.length) + " " + note.quote.slice(0, 24));
    if (entries.length > 1) tag.textContent = entries.length;
    tag.onclick = () => showTip([mark], tag.getBoundingClientRect(), true);
    pane.append(tag);
  }
  alignNotes();
  panel.querySelector("[data-count]").textContent = entries.length;
  toggle.querySelector("span").textContent = count || "";
  toggle.title = count ? `${t("批注")} (${count})` : t("批注");
  toggle.hidden = !user && !count;
}

export async function loadNotes(book, page, model, onFocus) {
  const all = Boolean(current?.all && wide.matches && document.body.classList.contains("text-only"));
  const context = current = { book, page, model, onFocus, groups: new Map(), marks: current?.marks || [] };
  edit(null, null, { all, refresh: true });
  if (!book.notes[page]?.length) return;
  try {
    const groups = await Promise.all(book.notes[page].map(async owner => {
      const response = await fetch(url(owner), { cache: "no-store" });
      if (!response.ok) throw Error(t("批注读取失败，请刷新。"));
      return [owner, await response.json()];
    }));
    if (current !== context) return;
    context.groups = new Map(groups);
    render();
  } catch (error) {
    if (current === context) status.textContent = error.message;
  }
}

export function addNote(anchor) {
  if (!user || !current || !canCloseNotes()) return;
  edit(anchor);
  field.focus({ preventScroll: true });
}

async function save(remove) {
  const context = current;
  const { editing, groups, book, page } = context;
  if (!user || !editing || context.saving) return;
  const previous = groups.get(user) || [];
  const notes = previous.filter(note => note.id !== editing.id);
  if (!remove) {
    const note = { ...editing, text: field.value.trim(), color: form.elements.color.value };
    if (!note.id) {
      const { start, quote } = note;
      const end = start + quote.length;
      const raw = context.model.html.raw;
      note.id = crypto.randomUUID();
      note.prefix = raw.slice(Math.max(0, start - 32), start).replace(/^[\uDC00-\uDFFF]/, "");
      note.suffix = raw.slice(end, end + 32).replace(/[\uD800-\uDBFF]$/, "");
    }
    notes.push(note);
    notes.sort((a, b) => a.start - b.start);
  }
  context.saving = true;
  try {
    const response = await fetch(url(user), {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ previous, notes })
    });
    if (response.status === 409) throw Error(t("本页已被其他窗口修改，请复制草稿后刷新。"));
    if (!response.ok) throw Error(t("未保存，请检查后端。"));
    groups.set(user, notes);
    book.notes[page] = [...groups.keys()].filter(key => groups.get(key).length);
    if (current !== context) return;
    edit(null, null, { refresh: true });
    getSelection().removeAllRanges();
    context.model.clear();
  } catch (error) {
    if (current === context) status.textContent = error.message;
  } finally {
    context.saving = false;
  }
}

toggle.onclick = () => {
  if (!current || !canCloseNotes()) return;
  edit(null, null, { all: panel.hidden });
  if (panel.hidden) return;
  if (wide.matches && pdfToggle.getAttribute("aria-pressed") === "true") pdfToggle.click();
  if (!wide.matches) {
    const top = pane.getBoundingClientRect().top;
    const next = current.marks.find(mark => mark.range.getBoundingClientRect().bottom >= top);
    const item = (next || current.marks.at(-1))?.item;
    panel.scrollTop = item ? item.offsetTop - list.offsetTop : 0;
  }
};
panel.querySelector("[data-back]").onclick = () => edit(null);
panel.querySelector("[data-close]").onclick = toggle.onclick;
document.addEventListener("click", event => {
  if (event.defaultPrevented || event.target.closest("#note-tip, .note-tag")) return;
  hideTip();
  if (panel.hidden || event.composedPath().includes(panel) ||
      event.target.closest("[data-notes], [data-text], .pane-splitter, [data-toggle-pdf], #selectionMenu")) return;
  // Navigation already checks the draft before changing pages.
  if (event.target.closest(".reading-nav, #jump, #book-scroll, [data-prev], [data-next]")) return;
  if (!wide.matches) toggle.onclick();
  else if ((current?.editing || current?.item) && canCloseNotes()) edit(null);
});
form.querySelector("[data-cancel]").onclick = () => {
  if (!current.saving) edit(null);
};
form.onchange = event => {
  if (event.target.name !== "color") return;
  getSelection().removeAllRanges();
  const { model, editing } = current;
  const start = model.html.locate(editing);
  preview(start == null ? null : model.html.range(start, start + editing.quote.length));
};
form.querySelector("[data-sentence]").onclick = () => {
  const { model, editing } = current;
  const segments = new Intl.Segmenter(prose.lang, { granularity: "sentence" })
    .segment(model.html.raw);
  const first = segments.containing(editing.start);
  const last = segments.containing(editing.start + editing.quote.length - 1);
  const end = last.index + last.segment.length;
  const range = model.html.range(first.index, end);
  const anchor = model.html.anchor(first.index, end);
  current.editing = anchor;
  form.querySelector("blockquote").textContent = anchor.quote;
  preview(range);
  model.match(anchor);
};
form.onsubmit = event => {
  event.preventDefault();
  save(false);
};
removeButton.onblur = () => { removeButton.textContent = t("删除"); };
removeButton.onclick = () => {
  if (removeButton.textContent === t("确认")) return save(true);
  removeButton.focus();
  removeButton.textContent = t("确认");
};
export function previewAt(event, fixed) {
  const marks = [];
  let anchor, tagged;
  if (!current || !getSelection().isCollapsed || event.target.closest("a")) return hideTip();
  for (const mark of current.marks) {
    const entries = mark.visible;
    if (!entries.length) continue;
    const rect = rectAtPoint(mark.range, event);
    if (!rect) continue;
    tagged ||= entries.length > 1 || entries[0].note.text;
    anchor ||= rect;
    marks.push({ ...mark, entries });
  }
  if (!anchor || (!fixed && !tagged)) return hideTip();
  if (fixed) event.preventDefault();
  showTip(marks, anchor, fixed);
}

let hoverTimer, pinned;
function hideTip() {
  clearTimeout(hoverTimer);
  tip.hidden = true;
  if (pinned) {
    pinned = false;
    CSS.highlights.delete("reading-note");
    followText();
  }
}

function showTip(marks, rect, fixed) {
  hideTip();
  pinned = fixed;
  if (fixed) {
    CSS.highlights.set("reading-note", new Highlight(...marks.map(mark => mark.range)));
    if (pdfToggle.getAttribute("aria-pressed") === "true") {
      current.onFocus();
      current.model.select(marks[0].range);
    }
  }
  tip.replaceChildren();
  for (const { start, end, entries, own } of marks) {
    for (const entry of entries) {
      const { owner, note, open } = entry;
      const row = document.createElement("div");
      row.dataset.color = note.color;
      if (marks.length > 1 || entries.length > 1 || owner !== user) {
        const by = document.createElement("small");
        by.textContent = owner === user ? t("我") : owner;
        row.append(by);
      }
      appendText(row, note.text || t("仅高亮"));
      const add = !own && entry === entries.at(-1);
      if (user && (add || (owner === user && current.editing !== note))) {
        const button = document.createElement("button");
        button.textContent = add ? t("＋添加我的笔记") : t("编辑");
        button.onclick = add ? () => addNote(current.model.html.anchor(start, end)) : open;
        row.append(button);
      }
      tip.append(row);
    }
  }
  tip.dataset.color = (marks[0].own || marks[0].entries[0].note).color;
  tip.hidden = false;
  tip.scrollTop = 0;
  const left = (rect.left + rect.right - tip.offsetWidth) / 2;
  tip.style.left = Math.max(8, Math.min(left, innerWidth - tip.offsetWidth - 8)) + "px";
  const below = rect.bottom + 6;
  tip.style.top = (below + tip.offsetHeight < innerHeight ? below : rect.top - tip.offsetHeight - 6) + "px";
}

function leaveTip() {
  if (pinned) return;
  clearTimeout(hoverTimer);
  hoverTimer = setTimeout(hideTip, 200);
}
tip.onpointerenter = () => clearTimeout(hoverTimer);
tip.onpointerleave = leaveTip;
tip.onpointerdown = () => { pinned = true; };
prose.addEventListener("pointerleave", leaveTip);
prose.addEventListener("pointermove", event => {
  if (pinned || event.buttons || event.pointerType === "touch") return;
  clearTimeout(hoverTimer);
  hoverTimer = setTimeout(() => previewAt(event, false), 250);
});
window.addEventListener("resize", hideTip);
document.addEventListener("keydown", event => {
  if (event.key === "Escape") hideTip();
});
pane.addEventListener("scroll", () => {
  hideTip();
  followText();
});
