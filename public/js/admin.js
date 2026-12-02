import { formatTime, h } from "./dom.js";
import { createLangToggle, faqQuestion, handoffLabel, initLang, locale, t } from "./i18n.js";

const TOKEN_KEY = "admin-token";
const LIST_REFRESH_MS = 5000;
const root = document.getElementById("app");

initLang();

const state = { view: "conversations", filter: "all", selectedId: null, editingFaq: null };
let timer = null;
// Dictionary key of the message shown on the login screen, kept so it can be translated again.
let loginErrorKey = "";

/** `message` is a dictionary key, translated when it is shown. */
class AuthError extends Error {}

// Redraws the whole panel in the new language (the token stays in sessionStorage).
function rerender() {
  if (sessionStorage.getItem(TOKEN_KEY)) renderApp();
  else renderLogin(loginErrorKey);
}

async function api(path, options = {}) {
  const token = sessionStorage.getItem(TOKEN_KEY);
  const res = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
  });
  if (res.status === 401 || res.status === 503) throw new AuthError(res.status === 503 ? "errDisabled" : "errInvalidToken");
  if (res.status === 204) return null;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.issues ? body.issues.join(" | ") : t("errStatus", { status: res.status }));
  return body;
}

function renderLogin(errorKey = "") {
  clearTimeout(timer);
  loginErrorKey = errorKey;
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
    h("h1", { text: t("loginHeading") }),
    h("label", { for: "token", text: t("tokenLabel") }),
    input,
    errorKey ? h("p", { class: "error", text: t(errorKey) }) : null,
    h("button", { class: "btn", type: "submit", text: t("enter") }),
    createLangToggle(rerender),
  );
  root.replaceChildren(form);
  input.focus();
}

function logout(errorKey) {
  sessionStorage.removeItem(TOKEN_KEY);
  renderLogin(errorKey);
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
          h("h1", { text: t("adminHeading") }),
          tab("conversations", t("tabConversations")),
          tab("faqs", t("tabFaqs")),
          createLangToggle(rerender),
          h("button", { class: "tab", type: "button", onclick: () => logout(""), text: t("logout") }),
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
  const list = h("nav", { class: "conv-list", "aria-label": t("tabConversations") });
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
      h("div", { class: "filters" }, filterButton("all", t("filterAll")), filterButton("human", t("filterWaiting"))),
      conversations.length === 0 ? h("p", { class: "muted", text: t("noConversations") }) : null,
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
              ? h("span", { class: "pill waiting", text: t("pillWaiting") })
              : c.status === "human"
                ? h("span", { class: "pill human", text: t("pillHuman") })
                : h("span", { class: "pill", text: t("pillBot") }),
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
    detail.replaceChildren(h("p", { class: "muted", text: t("selectConversation") }));
    return;
  }
  const { conversation, messages } = await api(`/api/admin/conversations/${state.selectedId}`);
  const keepDraft = detail.querySelector("input")?.value ?? "";

  const log = h("ol", { class: "messages" }, messages.map(messageBubble));
  const input = h("input", { type: "text", maxlength: "1000", "aria-label": t("replyLabel"), placeholder: t("replyPlaceholder"), value: keepDraft });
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
          error.textContent = t("replyFailed");
          error.hidden = false;
        }
      },
    },
    input,
    h("button", { class: "btn", type: "submit", text: t("send") }),
  );

  detail.replaceChildren(
    h(
      "div",
      { class: "detail-head" },
      h("strong", { text: conversation.label }),
      conversation.handoffReason ? h("span", { class: "pill human", text: handoffLabel(conversation.handoffReason) }) : null,
      h("button", {
        class: "btn secondary",
        type: "button",
        text: t(toggleStatus === "bot" ? "returnToBot" : "takeOver"),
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
  const label = m.role === "bot" ? t("roleBot") : m.role === "agent" ? t("staff") : null;
  return h(
    "li",
    { class: `bubble ${incoming ? "in" : "out"}` },
    label ? h("span", { class: "agent-label", text: label }) : null,
    h("span", { class: "text", text: m.text }),
    m.faqs.length > 0 ? h("span", { class: "meta", text: t("faqPrefix", { questions: m.faqs.map(faqQuestion).join(" · ") }) }) : null,
    h("span", { class: "meta", text: formatTime(m.createdAt, locale()) }),
  );
}

// ----- FAQ -----

async function renderFaqs(main) {
  const { faqs } = await api("/api/admin/faqs");
  const view = h("div", { class: "faq-view" });

  const table = h(
    "table",
    { class: "faq-table" },
    h("thead", {}, h("tr", {}, h("th", { text: t("colQuestion") }), h("th", { text: t("colQuestionEn") }), h("th", { text: t("colAnswer") }), h("th", { text: "" }))),
    h(
      "tbody",
      {},
      faqs.map((faq) =>
        h(
          "tr",
          {},
          h("td", { text: faq.question }),
          h("td", { text: faq.questionEn ?? "" }),
          h("td", { text: faq.answer }),
          h(
            "td",
            {},
            h("button", {
              class: "btn secondary",
              type: "button",
              text: t("edit"),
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
  const questionEn = h("input", { id: "faq-qen", maxlength: "200", value: editing?.questionEn ?? "" });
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
        const body = JSON.stringify({ question: question.value, questionEn: questionEn.value, answer: answer.value, tags: tags.value });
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
    h("h2", { text: t(editing ? "editEntry" : "newEntry") }),
    h("label", { for: "faq-q", text: t("colQuestion") }),
    question,
    h("label", { for: "faq-qen", text: t("labelQuestionEn") }),
    questionEn,
    h("label", { for: "faq-a", text: t("colAnswer") }),
    answer,
    h("label", { for: "faq-t", text: t("labelTags") }),
    tags,
    error,
    h(
      "div",
      { class: "actions" },
      h("button", { class: "btn", type: "submit", text: t("save") }),
      editing ? h("button", { class: "btn secondary", type: "button", text: t("cancel"), onclick: done }) : null,
      editing
        ? h("button", {
            class: "btn danger",
            type: "button",
            text: t("remove"),
            onclick: async () => {
              if (!confirm(t("confirmDelete"))) return;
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
