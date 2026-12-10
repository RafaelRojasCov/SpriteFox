import { test, expect } from "./fixtures";

/** Escaneo axe de cada pantalla, en tema oscuro y claro. */
for (const theme of ["dark", "light"] as const) {
  test(`A11Y-${theme} pantallas sin violaciones serias`, async ({ app, page }) => {
    await page.evaluate((t) => (window as any).__spritefox.useApp.setState({ theme: t }), theme);
    const bad: string[] = [];
    bad.push(...(await app.axe("S01")));
    await app.openSample();
    bad.push(...(await app.axe("S03")));
    await page.getByRole("button", { name: "Rejillas" }).click();
    bad.push(...(await app.axe("S06")));
    await page.keyboard.press("Escape");
    for (const [id, kind] of [["S02", "new"], ["S19", "spriteInfo"], ["S22", "resolution"], ["S13", "stub"]] as const) {
      const d = kind === "stub" ? { kind, screen: "S13", title: "Simetría", text: "Llega en M6." } : { kind };
      await page.evaluate((d) => (window as any).__spritefox.useApp.setState({ dialog: d }), d);
      await page.waitForTimeout(250);
      bad.push(...(await app.axe(id)));
      await page.evaluate(() => (window as any).__spritefox.useApp.setState({ dialog: null }));
    }
    expect(bad).toEqual([]);
  });
}
