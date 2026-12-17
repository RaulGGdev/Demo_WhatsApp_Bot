import { DICT } from "./dictionary.js";
import { h } from "./dom.js";

export const LANGS = ["es", "en"];
const STORAGE_KEY = "lang";
const LOCALES = { es: "es-ES", en: "en-GB" };

let current = "es";

const isLang = (value) => LANGS.includes(value);

/**
 * Language precedence: `?lang=` in the URL, then the choice saved by the toggle, then the browser language.
 * Spanish and Catalan browsers get Spanish (there is no Catalan UI); everything else gets English.
 * @param {{ search?: string, stored?: string | null, navigatorLanguage?: string }} [options]
 */
export function pickLang({ search = "", stored = null, navigatorLanguage = "" } = {}) {
  const fromUrl = new URLSearchParams(search).get("lang");
  if (isLang(fromUrl)) return fromUrl;
  if (isLang(stored)) return stored;
  return /^(es|ca)\b/i.test(navigatorLanguage) ? "es" : "en";
}

function readStored() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export const getLang = () => current;
export const locale = () => LOCALES[current];

/** Translates `key` in the current language, filling `{name}` placeholders from `vars`. */
export function t(key, vars = {}) {
  const text = DICT[current][key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? ""));
}

/** Question to show for a FAQ entry: the English one when the UI is English and one exists. */
export function faqQuestion(faq) {
  return current === "en" && faq.questionEn ? faq.questionEn : faq.question;
}

/** Fills every element marked with data-i18n* attributes and the document language. */
function applyStatic() {
  document.documentElement.lang = current;
  for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
  const attributes = [
    ["data-i18n-placeholder", "placeholder"],
    ["data-i18n-aria-label", "aria-label"],
    ["data-i18n-title", "title"],
    ["data-i18n-content", "content"],
  ];
  for (const [marker, attribute] of attributes) {
    for (const el of document.querySelectorAll(`[${marker}]`)) el.setAttribute(attribute, t(el.getAttribute(marker)));
  }
  for (const button of document.querySelectorAll("[data-lang-option]")) {
    button.setAttribute("aria-pressed", String(button.dataset.langOption === current));
  }
}

export function initLang() {
  current = pickLang({ search: location.search, stored: readStored(), navigatorLanguage: navigator.language });
  applyStatic();
}

/** Switches language, remembers it and keeps an explicit ?lang= in the URL in sync. Returns false if unchanged. */
export function setLang(lang) {
  if (!isLang(lang) || lang === current) return false;
  current = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Private mode: the choice just lasts until reload.
  }
  const url = new URL(location.href);
  if (url.searchParams.has("lang")) {
    url.searchParams.set("lang", lang);
    history.replaceState(null, "", url);
  }
  applyStatic();
  return true;
}

/** The ES | EN switch. `onChange` runs after the language changed so the page can redraw dynamic content. */
export function createLangToggle(onChange) {
  return h(
    "div",
    { class: "lang-toggle", role: "group", "aria-label": t("langLabel"), "data-i18n-aria-label": "langLabel" },
    LANGS.map((lang) =>
      h("button", {
        type: "button",
        "data-lang-option": lang,
        "aria-pressed": String(lang === current),
        text: lang.toUpperCase(),
        onclick: () => {
          if (setLang(lang)) onChange();
        },
      }),
    ),
  );
}

/** Readable label of a handoff reason; unknown reasons are shown as they are. */
export function handoffLabel(reason) {
  return DICT[current][`handoff_${reason}`] ?? reason;
}
