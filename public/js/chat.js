import { formatTime, h, HANDOFF_LABELS } from "./dom.js";

const POLL_BOT_MS = 20000;
const POLL_HUMAN_MS = 4000;
const SUGGESTIONS = ["¿A qué hora abrís?", "¿Tenéis opciones sin gluten?", "¿Hay wifi?", "Quiero reservar una mesa"];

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

const seen = new Set();
let lastId = 0;
let status = "bot";
let busy = false;
let lastUserText = "";

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message || "No se pudo completar la acción. Inténtalo de nuevo.");
  return body;
}

function showNotice(text) {
  els.notice.textContent = text ?? "";
  els.notice.hidden = !text;
}

function setStatus(next) {
  status = next;
  els.presence.textContent = next === "human" ? "te atiende una persona" : "en línea";
}

function addMessage(view) {
  if (seen.has(view.id)) return;
  seen.add(view.id);
  lastId = Math.max(lastId, view.id);

  const outgoing = view.role === "user";
  const meta = h("span", { class: "meta" }, formatTime(view.createdAt), outgoing ? h("span", { class: "ticks", text: " ✓✓" }) : null);
  els.messages.append(
    h(
      "li",
      { class: `bubble ${outgoing ? "out" : "in"}` },
      view.role === "agent" ? h("span", { class: "agent-label", text: "Equipo" }) : null,
      h("span", { class: "text", text: view.text }),
      meta,
    ),
  );
  if (view.role === "bot" && view.handoffReason) {
    els.messages.append(h("li", { class: "system-bubble", text: "Conversación pasada a una persona del equipo" }));
  }
  els.messages.scrollTop = els.messages.scrollHeight;
  if (outgoing) lastUserText = view.text;
  else addTrace(view, lastUserText);
}

function truncate(text, max = 70) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function traceBadge(view) {
  if (view.role === "agent") return h("span", { class: "badge neutral", text: "Respondió una persona" });
  if (view.handoffReason) {
    const reason = HANDOFF_LABELS[view.handoffReason] ?? view.handoffReason;
    return h("span", { class: "badge amber", text: `Pasado a una persona: ${reason}` });
  }
  if (view.faqs.length > 0) return h("span", { class: "badge green", text: "Respondido con la FAQ" });
  return h("span", { class: "badge neutral", text: "Respondido sin usar la FAQ" });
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
      view.faqs.length > 0 ? h("ul", { class: "faq-chips" }, view.faqs.map((faq) => h("li", { text: faq.question }))) : null,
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
    const body = await api("/api/chat/messages", { method: "POST", body: JSON.stringify({ text: clean }) });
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

async function start() {
  for (const text of SUGGESTIONS) {
    els.suggestions.append(h("button", { type: "button", class: "chip", onclick: () => sendText(text), text }));
  }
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
