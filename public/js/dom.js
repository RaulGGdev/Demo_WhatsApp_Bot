// Tiny DOM helper. Text is always set through textContent, never as HTML.
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === false || value === null || value === undefined) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) {
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
  }
  return node;
}

export function formatTime(iso) {
  return new Date(iso).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
}

export const HANDOFF_LABELS = {
  no_answer: "la pregunta no estaba en la FAQ",
  complaint: "queja del cliente",
  reservation: "solicitud de reserva",
  user_request: "el cliente pidió hablar con una persona",
  sensitive: "tema sensible (alergias, urgencia)",
};
