import { formatTime, h, HANDOFF_LABELS } from "./dom.js";

const TOKEN_KEY = "admin-token";
const LIST_REFRESH_MS = 5000;
const root = document.getElementById("app");

const state = { view: "conversations", filter: "all", selectedId: null, editingFaq: null };
let timer = null;

class AuthError extends Error {}

async function api(path, options = {}) {
  const token = sessionStorage.getItem(TOKEN_KEY);
  const res = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
  });
  if (res.status === 401 || res.status === 503) throw new AuthError(res.status === 503 ? "El panel está desactivado en este servidor." : "Token no válido.");
  if (res.status === 204) return null;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.issues ? body.issues.join(" | ") : `Error ${res.status}`);
  return body;
}

function renderLogin(error = "") {
  clearTimeout(timer);
  const input = h("input", { type: "password", id: "token", autocomplete: "off", required: true });
  const form = h(
    "form",
    {
      class: "admin-login",
      onsubmit: async (event) => {
        event.preventDefault();
        sessionStorage.setItem(TOKEN_KEY, input.value);
        await renderApp();
      },
    },
    h("h1", { text: "Panel del equipo" }),
    h("label", { for: "token", text: "Token de administración" }),
    input,
    error ? h("p", { class: "error", text: error }) : null,
    h("button", { class: "btn", type: "submit", text: "Entrar" }),
  );
  root.replaceChildren(form);
  input.focus();
}

function logout(message) {
  sessionStorage.removeItem(TOKEN_KEY);
  renderLogin(message);
}

async function renderApp() {
  clearTimeout(timer);
  try {
    const tab = (view, label) =>
      h("button", {
        class: "tab",
        type: "button",
        "aria-pressed": String(state.view === view),
        onclick: () => {
          state.view = view;
          renderApp();
        },
        text: label,
      });
    const main = h("div", { class: "admin-main" });
    root.replaceChildren(
      h(
        "div",
        { class: "admin" },
        h(
          "header",
          { class: "admin-bar" },
          h("h1", { text: "Café La Brújula - Equipo" }),
          tab("conversations", "Conversaciones"),
          tab("faqs", "Preguntas frecuentes"),
          h("button", { class: "tab", type: "button", onclick: () => logout(""), text: "Salir" }),
        ),
        main,
      ),
    );
    await (state.view === "faqs" ? renderFaqs(main) : renderConversations(main));
  } catch (err) {
    if (err instanceof AuthError) logout(err.message);
    else root.replaceChildren(h("p", { class: "error", text: err.message }));
  }
}

// ----- Conversations -----

async function renderConversations(main) {
  const list = h("nav", { class: "conv-list", "aria-label": "Conversaciones" });
  const detail = h("section", { class: "detail" });
  main.append(list, detail);
  await refreshConversations(list, detail);
}

async function refreshConversations(list, detail) {
  clearTimeout(timer);
  try {
    const query = state.filter === "human" ? "?status=human" : "";
    const { conversations } = await api(`/api/admin/conversations${query}`);

    const filterButton = (value, label) =>
      h("button", {
        class: "btn secondary",
        type: "button",
        "aria-pressed": String(state.filter === value),
        onclick: () => {
          state.filter = value;
          refreshConversations(list, detail);
        },
        text: label,
      });
    list.replaceChildren(
      h("div", { class: "filters" }, filterButton("all", "Todas"), filterButton("human", "Esperando persona")),
      conversations.length === 0 ? h("p", { class: "muted", text: "Sin conversaciones." }) : null,
      ...conversations.map((c) =>
        h(
          "button",
          {
            class: "conv-item",
            type: "button",
            "aria-current": String(c.id === state.selectedId),
            onclick: () => {
              state.selectedId = c.id;
              refreshConversations(list, detail);
            },
          },
          h(
            "span",
            { class: "row" },
            h("strong", { text: c.label }),
            c.awaitingAgent
              ? h("span", { class: "pill waiting", text: "Sin responder" })
              : c.status === "human"
                ? h("span", { class: "pill human", text: "Persona" })
                : h("span", { class: "pill", text: "Bot" }),
          ),
          h("span", { class: "preview", text: c.lastText ?? "" }),
        ),
      ),
    );
    // Do not rebuild the detail view while the agent is typing a reply.
    const typing = detail.contains(document.activeElement) && document.activeElement?.tagName === "INPUT";
    if (!typing) await renderDetail(detail);
    timer = setTimeout(() => refreshConversations(list, detail), LIST_REFRESH_MS);
  } catch (err) {
    if (err instanceof AuthError) logout(err.message);
    else list.replaceChildren(h("p", { class: "error", text: err.message }));
  }
}

async function renderDetail(detail) {
  if (state.selectedId === null) {
    detail.replaceChildren(h("p", { class: "muted", text: "Selecciona una conversación." }));
    return;
  }
  const { conversation, messages } = await api(`/api/admin/conversations/${state.selectedId}`);
  const keepDraft = detail.querySelector("input")?.value ?? "";

  const log = h("ol", { class: "messages" }, messages.map(messageBubble));
  const input = h("input", { type: "text", maxlength: "1000", "aria-label": "Respuesta", placeholder: "Escribe una respuesta", value: keepDraft });
  const error = h("p", { class: "error", hidden: true });
  const toggleStatus = conversation.status === "human" ? "bot" : "human";

  const reply = h(
    "form",
    {
      class: "reply-form",
      onsubmit: async (event) => {
        event.preventDefault();
        if (!input.value.trim()) return;
        try {
          await api(`/api/admin/conversations/${conversation.id}/messages`, { method: "POST", body: JSON.stringify({ text: input.value }) });
          input.value = "";
          await renderDetail(detail);
        } catch (err) {
          if (err instanceof AuthError) return logout(err.message);
          error.textContent = "No se pudo enviar la respuesta.";
          error.hidden = false;
        }
      },
    },
    input,
    h("button", { class: "btn", type: "submit", text: "Enviar" }),
  );

  detail.replaceChildren(
    h(
      "div",
      { class: "detail-head" },
      h("strong", { text: conversation.label }),
      conversation.handoffReason ? h("span", { class: "pill human", text: HANDOFF_LABELS[conversation.handoffReason] ?? conversation.handoffReason }) : null,
      h("button", {
        class: "btn secondary",
        type: "button",
        text: toggleStatus === "bot" ? "Devolver al bot" : "Tomar la conversación",
        onclick: async () => {
          await api(`/api/admin/conversations/${conversation.id}/status`, { method: "POST", body: JSON.stringify({ status: toggleStatus }) });
          await renderDetail(detail);
        },
      }),
    ),
    log,
    error,
    reply,
  );
  log.scrollTop = log.scrollHeight;
}

function messageBubble(m) {
  const incoming = m.role === "user";
  const label = m.role === "bot" ? "Bot" : m.role === "agent" ? "Equipo" : null;
  return h(
    "li",
    { class: `bubble ${incoming ? "in" : "out"}` },
    label ? h("span", { class: "agent-label", text: label }) : null,
    h("span", { class: "text", text: m.text }),
    m.faqs.length > 0 ? h("span", { class: "meta", text: `FAQ: ${m.faqs.map((f) => f.question).join(" · ")}` }) : null,
    h("span", { class: "meta", text: formatTime(m.createdAt) }),
  );
}

// ----- FAQ -----

async function renderFaqs(main) {
  const { faqs } = await api("/api/admin/faqs");
  const view = h("div", { class: "faq-view" });

  const table = h(
    "table",
    { class: "faq-table" },
    h("thead", {}, h("tr", {}, h("th", { text: "Pregunta" }), h("th", { text: "Respuesta" }), h("th", { text: "" }))),
    h(
      "tbody",
      {},
      faqs.map((faq) =>
        h(
          "tr",
          {},
          h("td", { text: faq.question }),
          h("td", { text: faq.answer }),
          h(
            "td",
            {},
            h("button", {
              class: "btn secondary",
              type: "button",
              text: "Editar",
              onclick: () => {
                state.editingFaq = faq;
                renderApp();
              },
            }),
          ),
        ),
      ),
    ),
  );
  view.append(table, faqForm(state.editingFaq));
  main.append(view);
}

function faqForm(editing) {
  const question = h("input", { id: "faq-q", maxlength: "200", required: true, value: editing?.question ?? "" });
  const answer = h("textarea", { id: "faq-a", maxlength: "1000", rows: "6", required: true }, editing?.answer ?? "");
  const tags = h("input", { id: "faq-t", maxlength: "200", value: editing?.tags ?? "" });
  const error = h("p", { class: "error", hidden: true });
  const done = () => {
    state.editingFaq = null;
    renderApp();
  };

  return h(
    "form",
    {
      class: "admin-form",
      onsubmit: async (event) => {
        event.preventDefault();
        const body = JSON.stringify({ question: question.value, answer: answer.value, tags: tags.value });
        try {
          await api(editing ? `/api/admin/faqs/${editing.id}` : "/api/admin/faqs", { method: editing ? "PUT" : "POST", body });
          done();
        } catch (err) {
          if (err instanceof AuthError) return logout(err.message);
          error.textContent = err.message;
          error.hidden = false;
        }
      },
    },
    h("h2", { text: editing ? "Editar entrada" : "Nueva entrada" }),
    h("label", { for: "faq-q", text: "Pregunta" }),
    question,
    h("label", { for: "faq-a", text: "Respuesta" }),
    answer,
    h("label", { for: "faq-t", text: "Etiquetas (separadas por comas)" }),
    tags,
    error,
    h(
      "div",
      { class: "actions" },
      h("button", { class: "btn", type: "submit", text: "Guardar" }),
      editing ? h("button", { class: "btn secondary", type: "button", text: "Cancelar", onclick: done }) : null,
      editing
        ? h("button", {
            class: "btn danger",
            type: "button",
            text: "Eliminar",
            onclick: async () => {
              if (!confirm("¿Eliminar esta entrada?")) return;
              await api(`/api/admin/faqs/${editing.id}`, { method: "DELETE" });
              done();
            },
          })
        : null,
    ),
  );
}

if (sessionStorage.getItem(TOKEN_KEY)) renderApp();
else renderLogin();
