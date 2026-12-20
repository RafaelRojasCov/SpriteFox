/**
 * Cómo habla la ventana con Rust para la IA. La ventana NUNCA recibe una clave:
 * puede guardarla, borrarla y preguntar si existe. Las peticiones salen de Rust.
 *
 * En el navegador no hay claves ni red de IA. Los tests inyectan un transporte
 * de mentira por `window.__spritefox.ai.setTransport` (solo en desarrollo).
 */
import { isTauri } from "../platform";

export interface ProviderInfo {
  id: string;
  name: string;
  host: string;
  chat: boolean;
  vision: boolean;
  image: boolean;
  needs_key: boolean;
  has_key: boolean;
  /** La persona ya aceptó el aviso de qué se envía a este proveedor. */
  consent: boolean;
  error: string | null;
}

export interface ChatArgs {
  system?: string;
  prompt: string;
  /** PNG en base64. */
  images?: string[];
  schema?: unknown;
  max_tokens?: number;
}

export interface ImageArgs {
  prompt: string;
  /** PNG en base64. */
  reference?: string;
  width: number;
  height: number;
}

export interface AiTransport {
  /** Ninguno: el navegador, sin la app. */
  available: boolean;
  status(customUrl?: string): Promise<ProviderInfo[]>;
  setKey(provider: string, key: string, customUrl?: string): Promise<void>;
  deleteKey(provider: string, customUrl?: string): Promise<void>;
  consent(provider: string, customUrl?: string): Promise<void>;
  models(job: number, provider: string, customUrl?: string): Promise<string[]>;
  chat(job: number, provider: string, model: string, customUrl: string | undefined, args: ChatArgs): Promise<string>;
  image(job: number, provider: string, model: string, customUrl: string | undefined, args: ImageArgs): Promise<{ png: string; mime: string }>;
  cancel(job: number): Promise<void>;
}

export const NEEDS_APP = "La IA necesita la app de SpriteFox para el Mac: en el navegador no se pueden guardar claves de forma segura.";

const none: AiTransport = {
  available: false,
  status: async () => [],
  setKey: async () => { throw new Error(NEEDS_APP); },
  deleteKey: async () => { throw new Error(NEEDS_APP); },
  consent: async () => { throw new Error(NEEDS_APP); },
  models: async () => { throw new Error(NEEDS_APP); },
  chat: async () => { throw new Error(NEEDS_APP); },
  image: async () => { throw new Error(NEEDS_APP); },
  cancel: async () => {},
};

const msg = (e: unknown) => new Error(typeof e === "string" ? e : String((e as Error)?.message ?? e));

const tauri: AiTransport = {
  available: true,
  async status(customUrl) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<ProviderInfo[]>("ai_status", { customUrl: customUrl || null });
  },
  async setKey(provider, key, customUrl) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("ai_key_set", { provider, key, customUrl: customUrl || null }).catch((e) => { throw msg(e); });
  },
  async deleteKey(provider, customUrl) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("ai_key_delete", { provider, customUrl: customUrl || null }).catch((e) => { throw msg(e); });
  },
  async consent(provider, customUrl) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("ai_consent_set", { provider, customUrl: customUrl || null }).catch((e) => { throw msg(e); });
  },
  async models(job, provider, customUrl) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string[]>("ai_models", { job, provider, customUrl: customUrl || null }).catch((e) => { throw msg(e); });
  },
  async chat(job, provider, model, customUrl, args) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string>("ai_chat", { job, provider, model, customUrl: customUrl || null, args }).catch((e) => { throw msg(e); });
  },
  async image(job, provider, model, customUrl, args) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<{ png: string; mime: string }>("ai_image", { job, provider, model, customUrl: customUrl || null, args }).catch((e) => { throw msg(e); });
  },
  async cancel(job) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("ai_cancel", { job });
  },
};

let current: AiTransport = isTauri ? tauri : none;
export const transport = () => current;
/** Solo para tests y depuración (ver `devHook`). */
export function setTransport(t: AiTransport | null) {
  current = t ?? (isTauri ? tauri : none);
}
