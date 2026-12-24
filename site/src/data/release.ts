/**
 * The latest published release, read at build time: the site is rebuilt when a
 * release is published, so the download link never needs the API in the browser.
 */
export const REPO = "https://github.com/RafaelRojasCov/SpriteFox";

export type Release = { version: string; url: string; sizeMb: number; date: string } | null;

/** Compares dotted version parts numerically: negative, zero or positive. */
export function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return d;
  }
  return 0;
}

let cached: Promise<Release> | undefined;

export function latestRelease(): Promise<Release> {
  cached ??= (async () => {
    try {
      const headers: Record<string, string> = { Accept: "application/vnd.github+json" };
      // Build-time only (Node); in CI the token avoids the anonymous rate limit.
      const token = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.GITHUB_TOKEN;
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch("https://api.github.com/repos/RafaelRojasCov/SpriteFox/releases/latest", { headers });
      if (!res.ok) return null;
      const r = await res.json();
      const dmg = (r.assets ?? []).find((a: { name: string }) => a.name.endsWith(".dmg"));
      if (!dmg) return null;
      return {
        version: String(r.tag_name).replace(/^v/, ""),
        url: dmg.browser_download_url,
        sizeMb: Math.round(dmg.size / 1e5) / 10,
        date: r.published_at,
      };
    } catch {
      return null;
    }
  })();
  return cached;
}
