/** Estado de la IA en la ventana: qué proveedores hay, cuál se usa y las ventanas abiertas. Sin claves. */
import { create } from "zustand";
import { transport, type ProviderInfo } from "./transport";

export type Cap = "chat" | "vision" | "image";

/** Lo que se guarda (en localStorage): elecciones, nunca claves. */
export interface Prefs {
  textProvider: string;
  imageProvider: string;
  /** Modelo elegido por proveedor y uso. */
  models: Record<string, { chat?: string; image?: string }>;
  customUrl: string;
}

/** Modelos que se proponen mientras la persona no elige otro (salen de la documentación de cada proveedor). */
export const SUGGESTED: Record<string, { chat?: string; image?: string }> = {
  claude: { chat: "claude-sonnet-5-5" },
  openai: { image: "gpt-image-2.6-flare" },
  gemini: { chat: "gemini-3.8-flash", image: "gemini-3.1-flash-image" },
  grok: { chat: "grok-4.7", image: "grok-imagine-image-2.0" },
  kling: { image: "kling-3.0" },
  custom: {},
};

const KEY = "spritefox.ai";
const empty: Prefs = { textProvider: "", imageProvider: "", models: {}, customUrl: "" };

function load(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { ...empty, ...p, models: { ...(p.models ?? {}) } };
  } catch {
    return { ...empty };
  }
}

export type AiDialog = null | "settings" | "generate";

interface AiState {
  providers: ProviderInfo[];
  prefs: Prefs;
  dialog: AiDialog;
  /** Aviso pendiente de aceptar. */
  consent: null | { provider: ProviderInfo; done: (ok: boolean) => void };
  chatOpen: boolean;
}

export const useAi = create<AiState>(() => ({ providers: [], prefs: load(), dialog: null, consent: null, chatOpen: false }));

export function setPrefs(p: Partial<Prefs>) {
  const next = { ...useAi.getState().prefs, ...p };
  useAi.setState({ prefs: next });
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* sin espacio: se queda en memoria */ }
}

export function setModel(provider: string, use: "chat" | "image", model: string) {
  const { models } = useAi.getState().prefs;
  setPrefs({ models: { ...models, [provider]: { ...models[provider], [use]: model } } });
}

export async function refreshProviders() {
  const customUrl = useAi.getState().prefs.customUrl || undefined;
  try {
    useAi.setState({ providers: await transport().status(customUrl) });
  } catch {
    useAi.setState({ providers: [] });
  }
}

const usable = (p: ProviderInfo) => !p.needs_key || p.has_key;

const modelFor = (id: string, use: "chat" | "image", prefs: Prefs) => prefs.models[id]?.[use] || SUGGESTED[id]?.[use] || "";

/** ¿Está todo puesto (clave, dirección y modelo) para usar este proveedor en esto? */
export const ready = (p: ProviderInfo, use: "chat" | "image", prefs: Prefs) =>
  p[use] && usable(p) && (p.id !== "custom" || !!prefs.customUrl) && !!modelFor(p.id, use, prefs);

/** Qué proveedor y modelo se usarían para esto, o null si falta algo. */
export function resolve(cap: Cap): { provider: ProviderInfo; model: string } | null {
  const { providers, prefs } = useAi.getState();
  if (!transport().available) return null;
  const use = cap === "image" ? "image" : "chat";
  const ok = (p: ProviderInfo) => usable(p) && (cap === "image" ? p.image : cap === "vision" ? p.chat && p.vision : p.chat);
  const chosen = use === "image" ? prefs.imageProvider : prefs.textProvider;
  const provider = providers.find((p) => p.id === chosen && ok(p)) ?? (chosen ? undefined : providers.find((p) => ok(p) && (p.id !== "custom" || !!prefs.customUrl)));
  if (!provider) return null;
  const model = modelFor(provider.id, use, prefs);
  return model ? { provider, model } : null;
}
