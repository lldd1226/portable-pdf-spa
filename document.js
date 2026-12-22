// Load the reader matchers without Monaco.
window.PdfSelectionOptions = { nativeEditor: true };
await import("./pdfdiff/pdf-connection.js");
const { normalized, localTextDiff, lowerBound, PdfConnections } = window.PdfSelectionDiff;

export function rectAtPoint(range, { clientX: x, clientY: y }) {
  for (const rect of range.getClientRects()) {
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return rect;
  }
}

// Read styles at copy time, after the book stylesheet has been applied.
export function rangeContent(range, { markdown = false, tag = "div", fallback = "" } = {}) {
  const html = markdown ? null : document.createElement(tag);
  function visit(node, parent, bold = false, italic = false) {
    if (range && !range.intersectsNode(node)) return "";
    if (node.nodeType === Node.TEXT_NODE) {
      const start = node === range?.startContainer ? range.startOffset : 0;
      const end = node === range?.endContainer ? range.endOffset : node.length;
      const text = node.data.slice(start, end);
      parent?.append(text);
      return markdown ? text.replace(/[\\*]/g, "\\$&") : text;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches("script,style,button,.endOfContent")) return "";
    const style = getComputedStyle(node);
    const heavy = Number(style.fontWeight) >= 600;
    const slanted = style.fontStyle !== "normal";
    const addBold = markdown && !bold && (heavy || node.matches("strong,b"));
    const addItalic = markdown && !italic && (slanted || node.matches("em,i"));
    if (parent) {
      const link = node.matches("a[href]") && /^https?:/.test(node.href);
      const keep = node.matches("p,br,blockquote,h1,h2,h3,h4,h5,h6,ol,ul,li,pre,code,sup,sub,u,s,em,i,strong,b");
      const part = document.createElement(link ? "a" : keep ? node.localName : "span");
      if (link) part.href = node.href;
      if (heavy) part.style.fontWeight = "bold";
      if (slanted) part.style.fontStyle = style.fontStyle;
      if (style.textDecorationLine !== "none") part.style.textDecoration = style.textDecorationLine;
      if (keep || part.attributes.length) parent = parent.appendChild(part);
    }
    let text = node.localName === "br" ? "\n" : "";
    for (const child of node.childNodes) text += visit(child, parent, bold || addBold, italic || addItalic);
    const mark = (addBold ? "**" : "") + (addItalic ? "*" : "");
    if (mark) text = text.replace(/\S(?:.*\S)?/g, match => mark + match + mark);
    return node.matches("p,li") ? text + "\n\n" : text;
  }
  let root = range?.commonAncestorContainer;
  if (root?.nodeType === Node.TEXT_NODE) root = root.parentElement;
  while (root?.parentElement && getComputedStyle(root).display === "inline") root = root.parentElement;
  const text = visit(root || document.createTextNode(fallback), html).trim().replace(/\n\s*\n/g, "\n\n");
  return { html, text };
}

class TextIndex {
  constructor(root, pdf = false) {
    this.nodes = [];
    this.ends = [];
    this.raw = "";
    const walker = document.createTreeWalker(root, pdf ? NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT : NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const text = node.nodeName === "BR" ? "\n" : node.data;
      if (!text || node.parentElement.closest("script,style,.endOfContent")) continue;
      this.raw += text;
      this.nodes.push(node);
      this.ends.push(this.raw.length);
    }
    if (pdf) this.normalize();
  }

  normalize() {
    // Ignore PDF.js layout spaces while recording original DOM offsets.
    const { text, starts, ends } = normalized(this.raw);
    const keep = (_, i) => text[i] !== " ";
    this.text = text.replaceAll(" ", "");
    this.starts = starts.filter(keep);
    this.stops = ends.filter(keep);
  }

  offset(node, pos) {
    const text = node.nodeType === Node.TEXT_NODE || node.nodeName === "BR";
    if (!text && node.nodeType !== Node.ELEMENT_NODE) return null;
    const boundary = document.createRange();
    boundary.setStart(node, text ? 0 : pos);
    const i = lowerBound(this.nodes, 0, item => boundary.comparePoint(item, 0));
    if (text && this.nodes[i] !== node) return null;
    return (this.ends[i - 1] || 0) + (text ? pos : 0);
  }

  anchor(start, end) {
    const text = this.raw.slice(start, end);
    const quote = text.trim();
    return quote ? { start: start + text.indexOf(quote), quote } : null;
  }

  range(start, end) {
    if (!(start >= 0 && start < end && end <= this.raw.length)) return null;
    const a = lowerBound(this.ends, start + 1);
    const b = lowerBound(this.ends, end);
    const range = document.createRange();
    range.setStart(this.nodes[a], start - (this.ends[a - 1] || 0));
    range.setEnd(this.nodes[b], end - (this.ends[b - 1] || 0));
    return range;
  }

  locate({ start, quote, prefix = "", suffix = "" }) {
    const context = prefix + quote + suffix;
    if (start >= prefix.length && this.raw.startsWith(context, start - prefix.length)) return start;
    const match = this.raw.indexOf(context);
    if (match >= 0 && this.raw.indexOf(context, match + 1) < 0) return match + prefix.length;
    return context === quote ? null : this.locate({ quote });
  }
}

function reveal(range, pane) {
  const rect = range.getBoundingClientRect();
  const box = pane.getBoundingClientRect();
  if (rect.top < box.top || rect.bottom > box.bottom)
    pane.scrollTop += rect.top - box.top - box.height / 3;
  if (rect.left < box.left || rect.right > box.right)
    pane.scrollLeft += rect.left - box.left - box.width / 3;
}

export class DocumentModel {
  constructor(root) {
    this.html = new TextIndex(root);
  }

  clear() {
    CSS.highlights.delete("counterpart");
    this.pending = this.target = this.selection = null;
  }

  async bindPdf(pdf, viewer, first, end) {
    this.pages = this.source = this.targetIndex = null;
    if (!pdf) return this.clear();
    this.viewer = viewer;
    const pages = this.pages = [];
    let pdfText = "";
    for (let i = first; i < end; i++) {
      const page = { number: i + 1, start: pdfText.length };
      try {
        const source = await pdf.getPage(page.number);
        const content = await source.getTextContent({ disableNormalization: true });
        let raw = "";
        for (const item of content.items) raw += (item.str ?? "") + (item.hasEOL ? "\n" : "");
        pdfText += normalized(raw).text.replaceAll(" ", "");
      } catch (error) {
        if (this.pages === pages) console.warn("PDF 文本读取失败", page.number, error);
      }
      if (this.pages !== pages) return;
      page.end = pdfText.length;
      pages.push(page);
    }
    if (!this.html.starts) this.html.normalize();
    this.source = new PdfConnections({}, { raw: this.html.text });
    this.targetIndex = new PdfConnections({}, { raw: pdfText, sourcePages: pages });
    this.source.connect(this.targetIndex);
    if (this.pending) return this.match(this.pending);
    const selection = getSelection();
    if (this.selection && (CSS.highlights.get("touch-selection")?.has(this.selection) ||
        selection.rangeCount && selection.getRangeAt(0) === this.selection))
      this.selectPdf(this.selection);
  }

  match(anchor) {
    this.clear();
    this.pending = anchor;
    if (!this.source) return;
    const start = lowerBound(this.html.stops, anchor.start + 1);
    const end = lowerBound(this.html.starts, anchor.start + anchor.quote.length);
    if (start >= end) return;
    const target = this.source.locate(this.targetIndex, this.source.entry(start, end));
    if (!target || target.start >= target.end) return;
    target.pages = this.pages.filter(p => p.end > target.start && p.start < target.end && p.start < p.end);
    this.target = target;
    this.highlight();
  }

  layer(page) {
    if (page.index?.nodes[0]?.isConnected) return page.index;
    const root = this.viewer.getPageView(page.number - 1)?.div.querySelector(".textLayer");
    if (!root?.firstChild) return;
    const index = new TextIndex(root, true);
    const text = this.targetIndex.raw.slice(page.start, page.end);
    if (text !== index.text) {
      // Keep page offsets in extracted text and point each character at its DOM span.
      const { parts } = localTextDiff(text.split(""), index.text.split(""), true, 512);
      if (!parts.some(part => !part.changed)) return;
      const { starts, stops } = index;
      index.starts = [];
      index.stops = [];
      for (const part of parts) {
        for (let i = 0; i < part.html.length; i++) {
          const left = part.targetStart + Math.floor(i * part.pdf.length / part.html.length);
          const right = part.targetStart + Math.ceil((i + 1) * part.pdf.length / part.html.length);
          index.starts.push(starts[left] ?? index.raw.length);
          index.stops.push(stops[right - 1] ?? 0);
        }
      }
      index.text = text;
    }
    page.index = index;
    return index;
  }

  highlight(rendered) {
    if (!this.target) return;
    const { start, end, pages } = this.target;
    const first = pages[0];
    if (rendered && !pages.some(page => page.number === rendered)) return;
    const ranges = [];
    for (const page of pages) {
      const index = this.layer(page);
      if (!index) {
        if (!rendered && page === first) this.viewer.currentPageNumber = page.number;
        continue;
      }
      const a = Math.max(start, page.start) - page.start;
      const b = Math.min(end, page.end) - page.start;
      const range = index.range(index.starts[a], index.stops[b - 1]);
      if (range) ranges.push(range);
    }
    CSS.highlights.set("counterpart", new Highlight(...ranges));
    if (ranges.length && first.index && (!rendered || rendered === first.number))
      reveal(ranges[0], document.querySelector(".pdf-stage"));
  }

  select(range) {
    const start = this.html.offset(range.startContainer, range.startOffset);
    const end = this.html.offset(range.endContainer, range.endOffset);
    if (start == null || end == null || start >= end) return null;
    const anchor = this.html.anchor(start, end);
    if (anchor) this.match(anchor);
    return anchor;
  }

  selectPdf(range) {
    this.clear();
    if (!this.source) {
      this.selection = range;
      return;
    }
    const boundary = (node, offset, first) => {
      const root = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
      const number = Number(root.closest(".page")?.dataset.pageNumber);
      const page = this.pages[number - this.pages[0].number];
      const index = page && this.layer(page);
      const pos = index?.offset(node, offset);
      if (pos == null) return;
      return page.start + (first ? lowerBound(index.stops, pos + 1) : lowerBound(index.starts, pos));
    };
    const start = boundary(range.startContainer, range.startOffset, true);
    const end = boundary(range.endContainer, range.endOffset, false);
    if (start == null || end == null || start >= end) return;
    const mapped = this.source.locate(this.targetIndex, this.targetIndex.entry(start, end), true);
    if (!mapped) return;
    const a = this.html.starts[mapped.start], b = this.html.stops[mapped.end - 1];
    const match = this.html.range(a, b);
    if (!match) return;
    CSS.highlights.set("counterpart", new Highlight(match));
    reveal(match, document.querySelector(".text-pane"));
    return this.html.anchor(a, b);
  }
}
