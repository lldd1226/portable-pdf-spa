import { volumes } from "./contents.js";

const bookBase = new URL("./book/", import.meta.url).pathname;
const escapeHtml = (value) => String(value ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const plainText = (html) => {
  const template = document.createElement("template");
  template.innerHTML = html;
  return (template.content.textContent || "").replace(/\s+/g, " ").trim();
};

document.querySelector("[data-volume-cards]").innerHTML = Object.entries(volumes).map(([id, volume]) => {
  const page = volume.pages[0];
  const firstTitle = plainText(volume.toc?.[0]?.[0] || "");
  return `<a class="volume-card" href="${bookBase}?v=${id}&p=${page}">
    <span>${escapeHtml(volume.shortTitle)}</span>
    <h2>${escapeHtml(volume.subtitle || volume.title)}</h2>
    <p>${escapeHtml(firstTitle)} · ${volume.pages.length} 个文本页</p>
  </a>`;
}).join("");
