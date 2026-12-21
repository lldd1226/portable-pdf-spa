// Use pdfdiff's standalone character matcher without loading Monaco.
window.PdfSelectionOptions = { nativeEditor: true };
const { normalized, localTextDiff, mapDiffRange, lowerBound } =
  await import("./pdfdiff/pdf-selection-diff.js");

export function rectAtPoint(range, { clientX: x, clientY: y }) {
  for (const rect of range.getClientRects()) {
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return rect;
  }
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
    const index = normalized(this.raw, { skipSpaces: true, text: "", starts: [], ends: [] });
    this.text = index.text;
    this.starts = index.starts;
    this.stops = index.ends;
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

  selection(range) {
    const start = this.offset(range.startContainer, range.startOffset);
    const end = this.offset(range.endContainer, range.endOffset);
    if (start == null || end == null || start >= end) return null;
    return this.anchor(start, end);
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
    if (context === quote) return null;
    start = this.raw.indexOf(quote);
    return start >= 0 && this.raw.indexOf(quote, start + 1) < 0 ? start : null;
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
    this.pages = this.diff = null;
    if (!pdf) return this.clear();
    this.viewer = viewer;
    const pages = this.pages = [];
    const result = { skipSpaces: true, text: "", starts: [], ends: [] };
    for (let i = first; i < end; i++) {
      const page = { number: i + 1, start: result.text.length };
      try {
        const source = await pdf.getPage(page.number);
        const content = await source.getTextContent({ disableNormalization: true });
        let raw = "";
        for (const item of content.items) raw += (item.str ?? "") + (item.hasEOL ? "\n" : "");
        normalized(raw, result);
      } catch (error) {
        if (this.pages === pages) console.warn("PDF 文本读取失败", page.number, error);
      }
      if (this.pages !== pages) return;
      page.end = result.text.length;
      pages.push(page);
    }
    if (!this.html.starts) this.html.normalize();
    this.pdfText = result.text;
    this.diff = localTextDiff(this.html.text.split(""), this.pdfText.split(""), true, 512);
    if (this.pending) return this.match(this.pending);
    const selection = getSelection();
    if (this.selection && selection.rangeCount && selection.getRangeAt(0) === this.selection)
      this.selectPdf(this.selection);
  }

  // A moved passage may appear as a deletion and an unrelated insertion.
  map(start, end, reverse) {
    if (start >= end) return;
    const from = reverse ? this.pdfText : this.html.text;
    const to = reverse ? this.html.text : this.pdfText;
    const quote = from.slice(start, end);
    const mapped = mapDiffRange(this.diff, start, end, reverse);
    if (mapped && to.slice(mapped.start, mapped.end) === quote) return mapped;
    let best, score = -1;
    for (let i = to.indexOf(quote); i >= 0; i = to.indexOf(quote, i + 1)) {
      let left = 0, right = 0;
      while (left < 32 && left < start && from[start - left - 1] === to[i - left - 1]) left++;
      while (right < 32 && end + right < from.length && from[end + right] === to[i + quote.length + right]) right++;
      if (left + right < score) continue;
      best = left + right === score ? null : { start: i, end: i + quote.length };
      score = left + right;
    }
    if (score >= 0) return best;
    if (mapped && mapped.start < mapped.end && this.diff.parts.some(part => !part.changed &&
      (reverse ? part.targetStart < end && part.targetEnd > start : part.start < end && part.end > start)))
      return mapped;
  }

  match(anchor) {
    this.clear();
    this.pending = anchor;
    if (!this.diff) return;
    const start = lowerBound(this.html.stops, anchor.start + 1);
    const end = lowerBound(this.html.starts, anchor.start + anchor.quote.length);
    const target = this.map(start, end, false);
    if (!target) return;
    target.pages = this.pages.filter(p => p.end > target.start && p.start < target.end && p.start < p.end);
    this.target = target;
    this.highlight();
  }

  layer(page) {
    if (page.index?.nodes[0]?.isConnected) return page.index;
    const root = this.viewer.getPageView(page.number - 1)?.div.querySelector(".textLayer");
    if (!root?.firstChild) return;
    const index = new TextIndex(root, true);
    const text = this.pdfText.slice(page.start, page.end);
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
    const anchor = this.html.selection(range);
    if (anchor) this.match(anchor);
    return anchor;
  }

  selectPdf(range) {
    this.clear();
    if (!this.diff) {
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
    if (start == null || end == null) return;
    const mapped = this.map(start, end, true);
    if (!mapped) return;
    const a = this.html.starts[mapped.start], b = this.html.stops[mapped.end - 1];
    const match = this.html.range(a, b);
    if (!match) return;
    CSS.highlights.set("counterpart", new Highlight(match));
    reveal(match, document.querySelector(".text-pane"));
    return this.html.anchor(a, b);
  }
}
