import { formatTime, h } from "./dom.js";
import { createLangToggle, faqQuestion, getLang, handoffLabel, initLang, locale, t } from "./i18n.js";

const POLL_BOT_MS = 20000;
const POLL_HUMAN_MS = 4000;
const SUGGESTION_KEYS = ["suggestion1", "suggestion2", "suggestion3", "suggestion4"];

const els = {
  messages: document.getElementById("messages"),
  composer: document.getElementById("composer"),
  input: document.getElementById("input"),
  send: document.getElementById("send"),
  typing: document.getElementById("typing"),
  notice: document.getElementById("notice"),
  presence: document.getElementById("presence"),
  backdrop: document.getElementById("backdrop"),
  closePanel: document.getElementById("close-panel"),
  suggestions: document.getElementById("suggestions"),
  panel: document.getElementById("panel"),
  toggle: document.getElementById("toggle-panel"),
  trace: document.getElementById("trace"),
  traceEmpty: document.getElementById("trace-empty"),
};

initLang();

// Every message received so far, kept so the page can be redrawn when the language changes.
const views = [];
const seen = new Set();
let lastId = 0;
let status = "bot";
let busy = false;
let lastUserText = "";

async function api(path, options = {}) {
  const res = await fetch(withLang(path), {
    ...options,
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message || t("errGeneric"));
  return body;
}

// The server localizes its error messages from this query parameter (POSTs also send it in the body).
function withLang(path) {
  return `${path}${path.includes("?") ? "&" : "?"}lang=${getLang()}`;
}

function showNotice(text) {
  els.notice.textContent = text ?? "";
  els.notice.hidden = !text;
}

function setStatus(next) {
  status = next;
  els.presence.textContent = t(next === "human" ? "presenceHuman" : "presenceBot");
}

function addMessage(view) {
  if (seen.has(view.id)) return;
  seen.add(view.id);
  lastId = Math.max(lastId, view.id);
  views.push(view);
  renderMessage(view);
}

function renderMessage(view) {
  const outgoing = view.role === "user";
  const meta = h("span", { class: "meta" }, formatTime(view.createdAt, locale()), outgoing ? h("span", { class: "ticks", text: " ✓✓" }) : null);
  els.messages.append(
    h(
      "li",
      { class: `bubble ${outgoing ? "out" : "in"}` },
      view.role === "agent" ? h("span", { class: "agent-label", text: t("staff") }) : null,
      h("span", { class: "text", text: view.text }),
      meta,
    ),
  );
  if (view.role === "bot" && view.handoffReason) {
    els.messages.append(h("li", { class: "system-bubble", text: t("systemHandoff") }));
  }
  els.messages.scrollTop = els.messages.scrollHeight;
  if (outgoing) lastUserText = view.text;
  else addTrace(view, lastUserText);
}

function truncate(text, max = 70) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function traceBadge(view) {
  if (view.role === "agent") return h("span", { class: "badge neutral", text: t("badgeAgent") });
  if (view.handoffReason) {
    return h("span", { class: "badge amber", text: t("badgeHandoff", { reason: handoffLabel(view.handoffReason) }) });
  }
  if (view.faqs.length > 0) return h("span", { class: "badge green", text: t("badgeFaq") });
  return h("span", { class: "badge neutral", text: t("badgeNoFaq") });
}

// One card per reply, newest first.
function addTrace(view, question) {
  els.traceEmpty.hidden = true;
  els.trace.prepend(
    h(
      "li",
      { class: "trace-card" },
      question ? h("p", { class: "trace-question", text: `«${truncate(question)}»` }) : null,
      traceBadge(view),
      view.faqs.length > 0 ? h("ul", { class: "faq-chips" }, view.faqs.map((faq) => h("li", { text: faqQuestion(faq) }))) : null,
    ),
  );
}

function setBusy(value) {
  busy = value;
  els.send.disabled = value;
  els.typing.hidden = !value;
}

async function sendText(text) {
  const clean = text.trim();
  if (!clean || busy) return;
  showNotice("");
  setBusy(true);
  els.suggestions.hidden = true;
  try {
    const body = await api("/api/chat/messages", { method: "POST", body: JSON.stringify({ text: clean, lang: getLang() }) });
    els.input.value = "";
    addMessage(body.userMessage);
    if (body.botMessage) addMessage(body.botMessage);
    setStatus(body.status);
  } catch (err) {
    showNotice(err.message);
  } finally {
    setBusy(false);
    els.input.focus();
  }
}

async function poll() {
  if (!document.hidden && !busy) {
    try {
      const body = await api(`/api/chat/messages?after=${lastId}`);
      body.messages.forEach(addMessage);
      setStatus(body.status);
    } catch {
      // Transient polling errors are ignored; the next tick retries.
    }
  }
  setTimeout(poll, status === "human" ? POLL_HUMAN_MS : POLL_BOT_MS);
}

function renderSuggestions() {
  els.suggestions.replaceChildren(
    ...SUGGESTION_KEYS.map((key) => h("button", { type: "button", class: "chip", onclick: () => sendText(t(key)), text: t(key) })),
  );
}

// Redraws everything that was built from translated text after a language switch.
function onLanguageChange() {
  renderSuggestions();
  setStatus(status);
  els.messages.replaceChildren();
  els.trace.replaceChildren();
  els.traceEmpty.hidden = false;
  lastUserText = "";
  views.forEach(renderMessage);
  showNotice("");
}

async function start() {
  renderSuggestions();
  document.getElementById("lang-slot").replaceWith(createLangToggle(onLanguageChange));
  try {
    const session = await api("/api/chat/session", { method: "POST" });
    session.messages.forEach(addMessage);
    setStatus(session.status);
    els.suggestions.hidden = session.messages.length > 0;
    setTimeout(poll, status === "human" ? POLL_HUMAN_MS : POLL_BOT_MS);
  } catch (err) {
    showNotice(err.message);
  }
}

els.composer.addEventListener("submit", (event) => {
  event.preventDefault();
  sendText(els.input.value);
});
// Below 1024px the panel is a bottom sheet; from 1024px it is a permanent side column (see CSS).
function setPanel(open) {
  els.panel.classList.toggle("open", open);
  els.backdrop.hidden = !open;
  els.toggle.setAttribute("aria-expanded", String(open));
  if (open) els.closePanel.focus();
  else els.toggle.focus();
}

els.toggle.addEventListener("click", () => setPanel(!els.panel.classList.contains("open")));
els.closePanel.addEventListener("click", () => setPanel(false));
els.backdrop.addEventListener("click", () => setPanel(false));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && els.panel.classList.contains("open")) setPanel(false);
});

start();
