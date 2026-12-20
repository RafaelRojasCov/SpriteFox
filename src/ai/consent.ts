/** El aviso previo al primer envío a cada proveedor: qué se manda, a quién y que puede costar dinero. */
import { useAi } from "./store";
import { transport, type ProviderInfo } from "./transport";
import { refreshProviders } from "./store";

/** true si ya estaba aceptado o la persona lo acepta ahora; false si cancela. */
export async function ensureConsent(p: ProviderInfo): Promise<boolean> {
  if (p.consent) return true;
  const ok = await new Promise<boolean>((done) => useAi.setState({ consent: { provider: p, done } }));
  useAi.setState({ consent: null });
  if (!ok) return false;
  await transport().consent(p.id, useAi.getState().prefs.customUrl || undefined);
  await refreshProviders();
  return true;
}
