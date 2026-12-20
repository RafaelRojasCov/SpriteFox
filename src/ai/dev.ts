/** Solo desarrollo (`window.__spritefox.ai`): los tests cambian el transporte y miran el estado. Sin esto no hay forma de leer una clave: la ventana nunca las tiene. */
import { setTransport } from "./transport";
import { useAi, refreshProviders } from "./store";
import { useChat } from "./assistant";

export const devHook = { setTransport, useAi, useChat, refreshProviders };
