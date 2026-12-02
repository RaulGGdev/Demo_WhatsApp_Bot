import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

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
    expect(html).toMatch(/<button id="close-panel"[^>]*aria-label="Cerrar"/);
    expect(html).toContain("Prueba también: una queja, una alergia o pedir hablar con alguien.");
    expect(read("js/chat.js")).toContain("Escape");
  });
});
