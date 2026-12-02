import { z } from "zod";

export const LANGS = ["es", "en"] as const;
export type Lang = (typeof LANGS)[number];
export const DEFAULT_LANG: Lang = "es";

export const langSchema = z.enum(LANGS);

/** Lenient parse for values that must never cause an error (query strings): anything unknown is the default. */
export function parseLang(value: unknown): Lang {
  const parsed = langSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_LANG;
}

interface ServerTexts {
  /** Appended to every reply that hands the conversation to a person, so the wording never depends on the model. */
  handoffNotice: string;
  /** Used on provider errors and on output that does not match the contract. */
  fallbackReply: string;
  unsupportedMedia: string;
  noSession: string;
  invalidText: (max: number) => string;
  invalidLang: string;
  invalidAfter: string;
  rateLimited: string;
  conversationLimit: string;
}

const TEXTS: Record<Lang, ServerTexts> = {
  es: {
    handoffNotice: "Te paso con una persona del equipo: te contestará por aquí en cuanto pueda.",
    fallbackReply: "Ahora mismo no puedo responderte con seguridad.",
    unsupportedMedia: "Por ahora solo puedo leer mensajes de texto. ¿Puedes escribirme tu consulta?",
    noSession: "Sesión no iniciada. Recarga la página.",
    invalidText: (max) => `Escribe un mensaje de 1 a ${max} caracteres.`,
    invalidLang: "Idioma no válido.",
    invalidAfter: "Parámetro after no válido.",
    rateLimited: "Demasiados mensajes seguidos. Espera un momento.",
    conversationLimit: "Has alcanzado el límite de mensajes de esta demo.",
  },
  en: {
    handoffNotice: "I'm passing you to a member of the team: they will reply here as soon as they can.",
    fallbackReply: "I can't answer that reliably right now.",
    unsupportedMedia: "For now I can only read text messages. Could you type your question?",
    noSession: "Session not started. Please reload the page.",
    invalidText: (max) => `Write a message of 1 to ${max} characters.`,
    invalidLang: "Invalid language.",
    invalidAfter: "Invalid after parameter.",
    rateLimited: "Too many messages in a row. Please wait a moment.",
    conversationLimit: "You have reached the message limit of this demo.",
  },
};

export const texts = (lang: Lang): ServerTexts => TEXTS[lang];
