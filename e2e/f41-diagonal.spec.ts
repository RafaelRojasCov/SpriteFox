import { test, expect, type App } from "./fixtures";

/** F41: simetría diagonal (S13). */

/** Los píxeles pintados, como "x,y", de arriba abajo. */
const painted = (app: App, w = 8, h = 8) =>
  app.page.evaluate(([w, h]) => {
    const s = (window as any).__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    const out: string[] = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!d.engine.pick(d.frame, x, y).endsWith("00")) out.push(`${x},${y}`);
    return out.join(" ");
  }, [w, h]);
const symmetry = (app: App, p: Record<string, boolean | number | null>) =>
  app.page.evaluate((p) => (window as any).__spritefox.useApp.setState((s: any) => ({ symmetry: { ...s.symmetry, ...p } })), p);

test.describe("F41 Simetría diagonal", () => {
  test("F41-H1 se enciende en el panel y cada trazo se refleja, en un paso de deshacer", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const button = page.getByRole("toolbar", { name: /Opciones de/ }).getByRole("button", { name: /^Simetría/ });
    await button.click();
    await page.getByRole("switch", { name: "En diagonal ↘" }).click();
    expect(await app.axe("S13 diagonal")).toEqual([]);
    await app.key("Escape");
    await expect(button).toHaveAccessibleName("Simetría: diagonal ↘");
    await app.drag([4, 1], [6, 1]);
    expect(await painted(app)).toBe("4,1 5,1 6,1 1,4 1,5 1,6");
    await app.key("Meta+z");
    expect(await painted(app)).toBe("");
    await symmetry(app, { down: false, up: true });
    await app.click(1, 3);
    expect(await painted(app)).toBe("1,3 4,6");
  });

  test("F41-H2 las dos diagonales, y las cuatro a la vez: ocho reflejos", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await symmetry(app, { down: true, up: true });
    await app.click(1, 3);
    expect(await painted(app)).toBe("3,1 1,3 6,4 4,6");
    await app.key("Meta+z");
    await app.key("Shift+Meta+h");
    await app.click(1, 3);
    expect(await painted(app)).toBe("3,1 4,1 1,3 6,3 1,4 6,4 3,6 4,6");
    await page.getByRole("button", { name: /^Simetría/ }).click();
    await expect(page.getByRole("button", { name: "Simetría: izquierda-derecha, diagonal ↘ y diagonal ↗" })).toBeVisible();
    await expect(page.getByText("Con una diagonal y otro eje, cada trazo se repite ocho veces.")).toBeVisible();
  });

  test("F41-H3 el eje se ve sobre el lienzo", async ({ app }) => {
    await app.newSprite(8, 8);
    const look = () => app.page.evaluate(async () => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return (document.querySelector("canvas[role=img]") as HTMLCanvasElement).toDataURL();
    });
    const off = await look();
    await symmetry(app, { down: true });
    const down = await look();
    await symmetry(app, { down: false, up: true });
    const up = await look();
    expect(new Set([off, down, up]).size).toBe(3);
    await symmetry(app, { up: false });
    expect(await look()).toBe(off);
  });

  test("F41-E1 formas, borrador y selección la respetan", async ({ app }) => {
    await app.newSprite(8, 8);
    await symmetry(app, { down: true });
    await app.key("u");
    await app.drag([4, 0], [5, 2]);
    expect(await painted(app)).toBe("4,0 5,0 4,1 5,1 4,2 5,2 0,4 1,4 2,4 0,5 1,5 2,5");
    await app.key("e");
    await app.click(0, 5);
    expect(await painted(app)).toBe("4,0 4,1 5,1 4,2 5,2 0,4 1,4 2,4 1,5 2,5");
    await app.key("m");
    await app.drag([0, 4], [1, 5]);
    await app.key("e");
    await app.click(4, 0);
    expect(await painted(app)).toBe("4,0 4,1 5,1 4,2 5,2 1,4 2,4 1,5 2,5");
  });

  test("F41-E2 por sub-píxel refleja el detalle; por píxel, bloques", async ({ app }) => {
    await app.newSprite(4, 4, { sub: "2×2" });
    await symmetry(app, { down: true });
    await app.click(2, 0);
    expect(await painted(app)).toBe("4,0 5,0 4,1 5,1 0,4 1,4 0,5 1,5");
    await app.key("Meta+z");
    await app.key("s");
    await app.click(2, 0);
    expect((await painted(app)).split(" ")).toHaveLength(2);
    const [a, b] = (await painted(app)).split(" ").map((p) => p.split(",").map(Number));
    expect(b).toEqual([a[1], a[0]]);
  });

  test("F41-E3 pasa por el cruce de los ejes, que se arrastra aunque estén apagados", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await symmetry(app, { down: true });
    const c = await app.screen(4, 0);
    const z = (await app.doc()).zoom;
    await page.mouse.move(c.x - z / 2, c.y - z / 2 - 7);
    await page.mouse.down();
    await page.mouse.move(c.x - z * 2.5, c.y - z / 2 - 7, { steps: 4 });
    await page.mouse.up();
    expect(await app.state("s => s.symmetry.x")).toBe(4); // x = 2 px; y sigue en 4
    await app.click(0, 0);
    expect(await painted(app)).toBe("0,0"); // su reflejo, (−2, 2), cae fuera
    await app.click(3, 1);
    expect(await painted(app)).toBe("0,0 3,1"); // y = x + 2: (−1, 5), fuera también
    await app.click(4, 4);
    expect(await painted(app)).toBe("0,0 3,1 4,4 2,6");
    await page.getByRole("button", { name: /^Simetría/ }).click();
    await page.getByRole("button", { name: "Centrar los ejes" }).click();
    expect(await app.state("s => [s.symmetry.x, s.symmetry.y]")).toEqual([null, null]);
  });

  test("F41-E4 en un lienzo que no es cuadrado, por el centro y sin píxeles a medias", async ({ app }) => {
    await app.newSprite(9, 4);
    await symmetry(app, { down: true, up: true, h: true });
    await app.click(4, 0);
    const p = (await painted(app, 9, 4)).split(" ");
    expect(p).toContain("4,0");
    // El mismo dibujo, se empiece por donde se empiece.
    for (const q of p) {
      await app.key("Meta+z");
      const [x, y] = q.split(",").map(Number);
      await app.click(x, y);
      expect((await painted(app, 9, 4)).split(" "), q).toEqual(p);
    }
  });

  test("F41-N1 está en la búsqueda, y apagada no hace nada", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Meta+k");
    await page.waitForFunction(() => document.activeElement?.tagName === "INPUT");
    await page.keyboard.type("simetría en diagonal");
    await page.getByRole("option", { name: /diagonal ↗/ }).click();
    await expect.poll(() => app.state("s => s.symmetry.up")).toBe(true);
    await page.evaluate(() => (window as any).__spritefox.execute("view.symmetryUp"));
    await app.click(1, 3);
    expect(await painted(app)).toBe("1,3");
  });
});
