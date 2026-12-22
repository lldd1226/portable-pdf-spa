import { t, setupLanguage } from "./i18n.js";
export const root = new URL("./", import.meta.url);
const response = await fetch(new URL("mew-reader.json", root), { cache: "no-store" });
const { title, volumes: entries, user, preferences: shared, settings = {} } = await response.json();
const preferences = location.protocol === "http:" && ["localhost", "127.0.0.1"].includes(location.hostname) && shared;
export { user, settings };
const storageKey = key => "portablePdfReader." + ({ invert: "inverted", splitView: "open" }[key] || key);

export function preference(key, fallback = settings[key]) {
  if (preferences) return preferences[key] ?? fallback;
  const value = localStorage.getItem(storageKey(key));
  if (value == null) return fallback;
  return typeof fallback === "boolean" ? value === "1" : value;
}

let changes = {};
let timer;
async function flushPreferences() {
  clearTimeout(timer);
  if (!Object.keys(changes).length) return;
  const body = JSON.stringify(changes);
  changes = {};
  try {
    const result = await fetch(new URL("default-settings.json", root), {
      method: "PUT", headers: { "Content-Type": "application/json" }, body, keepalive: true
    });
    if (!result.ok) throw Error(result.status);
  } catch (error) {
    console.error(error);
    alert(t("设置保存失败"));
  }
}
if (preferences) window.addEventListener("pagehide", flushPreferences);

export function setPreference(key, value) {
  if (!preferences) {
    if (value == null) localStorage.removeItem(storageKey(key));
    else localStorage.setItem(storageKey(key), typeof value === "boolean" ? Number(value) : value);
    return;
  }
  if (preferences[key] === value) return;
  if (value == null) delete preferences[key];
  else preferences[key] = value;
  changes[key] = value;
  clearTimeout(timer);
  timer = setTimeout(flushPreferences, 150);
}
export const volumes = Object.create(null);
const theme = document.querySelector("[data-theme]");
const systemDark = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const mode = preference("theme");
  const dark = mode === "dark" || (mode !== "light" && systemDark.matches);
  document.documentElement.classList.toggle("dark", dark);
  theme.setAttribute("aria-pressed", String(dark));
  theme.title = dark ? t("切换到浅色模式") : t("切换到深色模式");
  theme.textContent = dark ? "☀" : "☾";
}
theme.onclick = () => {
  setPreference("theme", document.documentElement.classList.contains("dark") ? "light" : "dark");
  applyTheme();
};
systemDark.onchange = applyTheme;
applyTheme();

const natural = new Intl.Collator("en", { numeric: true });
function pageRank(page) {
  if (/^\d+$/.test(page)) return 4000;
  const roman = page.normalize("NFKC").toUpperCase();
  if (!/^M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(roman)) return 4001;
  const values = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  let total = 0;
  for (let i = 0; i < roman.length; i++) {
    const value = values[roman[i]];
    total += value < values[roman[i + 1]] ? -value : value;
  }
  return total;
}

export function comparePages(a, b) {
  return pageRank(a) - pageRank(b) || natural.compare(a, b);
}

const cards = document.querySelector("[data-volume-cards]");
if (cards) {
  document.querySelector(".volume-home h1").textContent = title || t("选择卷册");
  setupLanguage();
} else {
  const brand = document.querySelector(".brand");
  brand.textContent = brand.title = title || t("PDF网页对照阅读器");
}
for (const book of entries) {
  book.id = String(book.id);
  book.pages = Object.keys(book.files).sort(comparePages);
  if (!cards) for (const entry of book.toc || []) entry.page = String(entry.page);
  volumes[book.id] = book;
  if (!cards) continue;
  const card = document.createElement("a");
  card.className = "volume-card";
  card.href = new URL("book/?v=" + encodeURIComponent(book.id) + "&p=" + book.pages[0], root);
  const heading = document.createElement("span");
  heading.textContent = book.shortTitle;
  const title = document.createElement("h2");
  title.textContent = book.subtitle || book.title;
  const info = document.createElement("p");
  info.textContent = [book.toc?.[0]?.title, t("{} 个文本页", book.pages.length)].filter(Boolean).join(" · ");
  card.append(heading, title, info);
  cards.append(card);
}
