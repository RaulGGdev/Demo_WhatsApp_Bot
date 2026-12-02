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
  humanNote: document.getElementById("human-note"),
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
  els.humanNote.hidden = next !== "human";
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
  els.messages.scrollTop = els.messages.scrollHeight;
  if (!outgoing) addTrace(view);
}

function addTrace(view) {
  els.traceEmpty.hidden = true;
  const details = [];
  if (view.role === "agent") {
    details.push(h("p", { text: "Respondió una persona del equipo." }));
  } else {
    details.push(
      view.faqs.length > 0
        ? h("ul", {}, view.faqs.map((faq) => h("li", { text: faq.question })))
        : h("p", { class: "muted", text: "No usó ninguna entrada de la FAQ." }),
    );
    if (view.handoffReason) {
      const reason = HANDOFF_LABELS[view.handoffReason] ?? view.handoffReason;
      details.push(h("p", { class: "badge", text: `Escaló a una persona: ${reason}` }));
    }
  }
  els.trace.append(h("li", {}, h("strong", { text: `Respuesta de las ${formatTime(view.createdAt)}` }), ...details));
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
els.toggle.addEventListener("click", () => {
  const open = els.panel.hidden;
  els.panel.hidden = !open;
  els.toggle.setAttribute("aria-expanded", String(open));
  document.body.classList.toggle("panel-open", open);
});

start();
