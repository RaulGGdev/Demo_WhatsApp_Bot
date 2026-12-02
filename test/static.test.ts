import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DICT } from "../public/js/dictionary.js";
import { pickLang } from "../public/js/i18n.js";

const publicDir = join(import.meta.dirname, "..", "public");
const read = (name: string) => readFileSync(join(publicDir, name), "utf8");

describe("static front-end", () => {
  it("ships a CSP without inline scripts or styles and forbids framing", () => {
    const headers = read("_headers");
    expect(headers).toContain("Content-Security-Policy:");
    expect(headers).toContain("script-src 'self'");
    expect(headers).toContain("frame-ancestors 'none'");
    expect(headers).not.toContain("unsafe-inline");
    expect(headers).not.toContain("unsafe-eval");
    expect(headers).toContain("X-Content-Type-Options: nosniff");
    expect(headers).toContain("Referrer-Policy:");
  });

  it("never renders data through innerHTML-style sinks", () => {
    const files = readdirSync(join(publicDir, "js")).map((f) => `js/${f}`);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(read(file), file).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
    }
  });

  it("has no inline scripts, inline handlers or style attributes in the pages", () => {
    for (const page of ["index.html", "admin.html"]) {
      const html = read(page);
      expect(html, page).not.toMatch(/<script(?![^>]*\bsrc=)/);
      expect(html, page).not.toMatch(/\son[a-z]+=/);
      expect(html, page).not.toMatch(/\sstyle=/);
    }
  });

  it("links an SVG favicon from both pages and ships it", () => {
    expect(read("favicon.svg")).toContain("<svg");
    for (const page of ["index.html", "admin.html"]) {
      expect(read(page), page).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg" />');
    }
  });

  it("gives the how-it-works panel an accessible close button and the handoff hint", () => {
    const html = read("index.html");
    expect(html).toMatch(/<button id="close-panel"[^>]*data-i18n-aria-label="close"/);
    expect(html).toContain('data-i18n="hint"');
    expect(read("js/chat.js")).toContain("Escape");
  });

  it("references only dictionary keys that exist", () => {
    const keys = new Set(Object.keys(DICT.es));
    for (const page of ["index.html", "admin.html"]) {
      for (const [, key] of read(page).matchAll(/data-i18n(?:-[a-z-]+)?="([^"]+)"/g)) {
        expect(keys.has(key ?? ""), `${page}: ${key}`).toBe(true);
      }
    }
    for (const file of ["js/chat.js", "js/admin.js"]) {
      for (const [, key] of read(file).matchAll(/\bt\("([A-Za-z_]+)"/g)) {
        expect(keys.has(key ?? ""), `${file}: ${key}`).toBe(true);
      }
    }
  });
});

describe("dictionary", () => {
  it("has the same keys in Spanish and English and no empty values", () => {
    expect(Object.keys(DICT.en).sort()).toEqual(Object.keys(DICT.es).sort());
    for (const lang of ["es", "en"] as const) {
      for (const [key, value] of Object.entries(DICT[lang])) expect(value.trim(), `${lang}.${key}`).not.toBe("");
    }
  });

  it("uses the same placeholders in both languages", () => {
    const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const [key, value] of Object.entries(DICT.es)) {
      expect(placeholders(DICT.en[key as keyof typeof DICT.en]), key).toEqual(placeholders(value));
    }
  });

  it("asks the English suggestion chips in English", () => {
    expect(DICT.en.suggestion1).toBe("What are your opening hours?");
    expect(DICT.es.suggestion1).toBe("¿A qué hora abrís?");
  });
});

describe("language resolution", () => {
  it("lets ?lang win over the stored choice and the browser language", () => {
    expect(pickLang({ search: "?lang=en", stored: "es", navigatorLanguage: "es-ES" })).toBe("en");
    expect(pickLang({ search: "?lang=es", stored: "en", navigatorLanguage: "en-US" })).toBe("es");
  });

  it("falls back to the stored choice, then to the browser language", () => {
    expect(pickLang({ search: "", stored: "en", navigatorLanguage: "es-ES" })).toBe("en");
    expect(pickLang({ search: "?lang=fr", stored: null, navigatorLanguage: "es-MX" })).toBe("es");
    expect(pickLang({ search: "", stored: "xx", navigatorLanguage: "ca-ES" })).toBe("es");
    expect(pickLang({ search: "", stored: null, navigatorLanguage: "de" })).toBe("en");
    expect(pickLang({})).toBe("en");
  });
});
