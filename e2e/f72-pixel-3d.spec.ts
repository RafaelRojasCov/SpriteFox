/**
 * F72 · De píxel a 3D: el espacio de trabajo, la talla por vistas, la luz, las
 * salidas (capa, sprite, giros, GLB) y el archivo del modelo.
 */
import { expect, test, type App } from "./fixtures";
import type { Locator, Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const open3d = async (app: App) => {
  await app.command("De píxel a 3D");
  await expect(app.page.getByRole("dialog", { name: "De píxel a 3D" })).toBeVisible();
};
const cells = async (page: Page) => {
  const t = (await page.getByTestId("p3-cells").textContent())!;
  return Number(t.split(" celdas")[0].replace(/\D/g, ""));
};

/** Dibuja en el sprite activo, por el motor, las celdas que cumplen `inside`. */
const paintDoc = (app: App, size: number, inside: string, color = "#d94a3d") =>
  app.page.evaluate(([n, f, c]) => {
    const s = (window as any).__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    const st = JSON.stringify({ tool: "pencil", color: `${c}ff`, size: 1, shape: "square", angle: 0, unit: "pixel", pixel_perfect: false, filled: false });
    const test = new Function("x", "y", `return ${f}`);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (test(x, y)) { d.engine.stroke_begin(d.layer, 0, st, x, y); d.engine.stroke_end(); }
  }, [size, inside, color] as const);

const circle = (app: App, n = 16) => paintDoc(app, n, `(x + 0.5 - ${n / 2}) ** 2 + (y + 0.5 - ${n / 2}) ** 2 <= ${(n / 2) ** 2}`);

/** Un clic en la celda (x, y) del lienzo de la vista. */
async function cellClick(canvas: Locator, x: number, y: number) {
  const box = (await canvas.boundingBox())!;
  const [w, h] = await canvas.evaluate((c: HTMLCanvasElement) => [c.width, c.height]);
  await canvas.page().mouse.click(box.x + ((x + 0.5) / w) * box.width, box.y + ((y + 0.5) / h) * box.height);
}

/** Los píxeles de la vista 3D (RGBA) con la cámara en (yaw, pitch). */
const shot = (page: Page, yaw: number, pitch: number) =>
  page.evaluate(async ([yaw, pitch]) => {
    const p3 = (window as any).__p3;
    p3.setP3({ yaw, pitch, zoom: 1 });
    await new Promise((r) => setTimeout(r, 120));
    const c = document.querySelector("[data-testid=p3-3d]") as HTMLCanvasElement;
    return Array.from(c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data);
  }, [yaw, pitch] as const);

const alphaCount = (px: number[]) => px.filter((_, i) => i % 4 === 3 && px[i] > 0).length;

/** Colores de un sprite (frame 0 por defecto) como lista de #rrggbbaa. */
const docPixels = (page: Page, w: number, h: number, frame = 0) =>
  page.evaluate(([w, h, f]) => {
    const s = (window as any).__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    const out: string[] = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.push(d.engine.pick(f, x, y));
    return out;
  }, [w, h, frame] as const);

test.describe("F72 · De píxel a 3D", () => {
  test("F72-H1 el comando abre el espacio con el frente recortado y se cierra con Esc sin tocar el sprite (A9)", async ({ app }) => {
    await app.newSprite(16, 16);
    await paintDoc(app, 16, "x >= 4 && x < 12 && y >= 2 && y < 10");
    const before = await app.meta();
    await open3d(app);
    // El frente es lo dibujado, recortado: 8×8.
    await expect(app.page.getByTestId("p3-cells")).toHaveText(/512 celdas · 8×8×8/);
    await expect(app.page.getByTestId("p3-face-front")).toHaveAttribute("data-drawn", "true");
    await expect(app.page.getByTestId("p3-face-back")).toHaveAttribute("data-drawn", "false");
    // Se dibuja algo en el frente y se cierra sin aplicar.
    await app.page.getByTestId("p3-tool-eraser").click();
    await cellClick(app.page.getByTestId("p3-view"), 0, 0);
    await expect(app.page.getByTestId("p3-cells")).toHaveText(/504 celdas/);
    await app.page.keyboard.press("Escape");
    await expect(app.page.getByRole("dialog", { name: "De píxel a 3D" })).toBeHidden();
    const after = await app.meta();
    expect(after.revision).toBe(before.revision);
    expect(after.dirty).toBe(before.dirty);
    expect(after.layers.length).toBe(before.layers.length);
    // Lo hecho se recuerda mientras la app siga abierta.
    await open3d(app);
    await expect(app.page.getByTestId("p3-cells")).toHaveText(/504 celdas/);
  });

  test("F72-N1 sin nada dibujado no se abre y lo dice", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.command("De píxel a 3D");
    await expect(app.page.getByRole("dialog", { name: "De píxel a 3D" })).toBeHidden();
    await expect(app.page.getByText("No hay nada dibujado que convertir en 3D.")).toBeVisible();
  });

  test("F72-A1 un rectángulo con Recto da w·h·d celdas y un círculo de 16 con Redondo, una esfera (±5 %)", async ({ app }) => {
    await app.newSprite(8, 6, { bg: "Blanco" });
    await open3d(app);
    await expect(app.page.getByTestId("p3-cells")).toHaveText(/384 celdas · 8×6×8/);
    await app.page.getByLabel("Profundidad").fill("5");
    await app.page.getByLabel("Profundidad").press("Enter");
    await expect(app.page.getByTestId("p3-cells")).toHaveText(/240 celdas · 8×6×5/);
    await app.page.keyboard.press("Escape");

    await app.newSprite(16, 16);
    await circle(app);
    await open3d(app);
    await app.page.getByRole("radio", { name: "Redondo", exact: true }).click();
    const sphere = (4 / 3) * Math.PI * 8 ** 3;
    expect(Math.abs((await cells(app.page)) - sphere) / sphere).toBeLessThanOrEqual(0.05);
    await app.page.getByRole("radio", { name: "Recto", exact: true }).click();
    expect(await cells(app.page)).toBeGreaterThan(sphere * 1.3);
    await app.page.getByRole("radio", { name: "Auto", exact: true }).click();
    expect(Math.abs((await cells(app.page)) - sphere) / sphere).toBeLessThanOrEqual(0.05);
  });

  test("F72-A2 borrar el centro de la vista de arriba hace un hueco que se ve desde arriba y desde abajo", async ({ app }) => {
    await app.newSprite(8, 8, { bg: "Blanco" });
    await open3d(app);
    await app.page.getByTestId("p3-face-top").click();
    await expect(app.page.getByTestId("p3-view")).toHaveAttribute("data-drawn", "false");
    await app.page.getByTestId("p3-tool-eraser").click();
    for (const [x, y] of [[3, 3], [4, 3], [3, 4], [4, 4]]) await cellClick(app.page.getByTestId("p3-view"), x, y);
    await expect(app.page.getByTestId("p3-face-top")).toHaveAttribute("data-drawn", "true");
    await expect(app.page.getByTestId("p3-cells")).toHaveText(/480 celdas/);
    // Sin luz ni contorno, y a una celda por píxel, cada celda es un píxel: el hueco se cuenta.
    await app.page.evaluate(() => (window as any).__p3.setP3({ lightOn: false, exact: true, size: 8 }));
    for (const pitch of [90, -90]) {
      const px = await shot(app.page, 0, pitch);
      expect(64 - alphaCount(px), `pitch ${pitch}`).toBe(4);
    }
    expect(alphaCount(await shot(app.page, 0, 0))).toBe(64);
  });

  test("F72-A3 el color pintado en una cara solo cambia esa cara", async ({ app }) => {
    await app.newSprite(6, 6, { bg: "Blanco" });
    await open3d(app);
    await app.page.evaluate(() => (window as any).__p3.setP3({ lightOn: false, exact: true, size: 12 }));
    // Izquierda y derecha dibujadas (como están) y un punto rojo en la izquierda.
    for (const f of ["left", "right"]) {
      await app.page.getByTestId(`p3-face-${f}`).click();
      await app.page.getByTestId("p3-fill-auto").click();
      await expect(app.page.getByTestId(`p3-face-${f}`)).toHaveAttribute("data-drawn", "true");
    }
    await app.page.getByTestId("p3-face-left").click();
    await app.page.getByTestId("p3-color").fill("#ff0000");
    await cellClick(app.page.getByTestId("p3-view"), 2, 2);
    // Con el puntero encima de una celda, esa celda se marca en el 3D: se aparta.
    await app.page.mouse.move(2, 2);
    const reds = async (yaw: number) => {
      const px = await shot(app.page, yaw, 0);
      let n = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i] > 200 && px[i + 1] < 40 && px[i + 3] > 0) n++;
      return n;
    };
    expect(await reds(-90)).toBeGreaterThan(0); // lado izquierdo
    expect(await reds(0)).toBe(0);
    expect(await reds(90)).toBe(0);
    expect(await reds(180)).toBe(0);
  });

  test("F72-A4 el render de frente sin luz es idéntico al dibujo frontal", async ({ app }) => {
    await app.newSprite(8, 8);
    await paintDoc(app, 8, "(x + y) % 3 !== 0", "#3a7bd5");
    await paintDoc(app, 8, "x === 4 && y > 1 && y < 7", "#f2c94c");
    const original = await docPixels(app.page, 8, 8);
    await open3d(app);
    await app.page.evaluate(() => (window as any).__p3.setP3({ lightOn: false, exact: true, size: 8 }));
    await app.page.getByRole("button", { name: "Frente", exact: true }).click();
    await app.page.getByTestId("p3-new-sprite").click();
    await expect(app.page.getByRole("dialog", { name: "De píxel a 3D" })).toBeHidden();
    expect(await docPixels(app.page, 8, 8)).toEqual(original);
  });

  test("F72-A5 mismo modelo y misma cámara dan los mismos bytes, y el espacio recuerda el modelo del documento", async ({ app }) => {
    await app.newSprite(16, 16);
    await circle(app);
    const mk = async () => {
      await open3d(app);
      await app.page.getByRole("radio", { name: "Redondo", exact: true }).click();
      await app.page.evaluate(() => (window as any).__p3.setP3({ yaw: 33, pitch: 21, steps: 4, dither: true, outline: "dark", size: 40 }));
      await app.page.getByTestId("p3-new-sprite").click();
      await expect(app.page.getByRole("dialog", { name: "De píxel a 3D" })).toBeHidden();
      return docPixels(app.page, 40, 40);
    };
    const a = await mk();
    expect(a.some((p) => !p.endsWith("00"))).toBe(true);
    await app.page.getByRole("tab", { name: /Sin título 1/ }).click();
    const b = await mk();
    expect(b).toEqual(a);
  });

  test("F72-A6 ocho giros son ocho frames con etiqueta en un paso de deshacer y el primero es la vista", async ({ app }) => {
    await app.newSprite(16, 16);
    await circle(app);
    await open3d(app);
    await app.page.getByRole("radio", { name: "Redondo", exact: true }).click();
    await app.page.evaluate(() => (window as any).__p3.setP3({ yaw: 20, pitch: 15, size: 16, outline: "dark" }));
    await app.page.getByRole("button", { name: "Frente", exact: true }).click();
    await app.page.evaluate(() => (window as any).__p3.setP3({ yaw: 20, pitch: 15 }));
    await app.page.waitForTimeout(100);
    // Lo que se ve ahora, para compararlo con el primer giro.
    const view = await app.page.evaluate(() => {
      const p3 = (window as any).__p3;
      const s = p3.session();
      return Array.from(s.voxel.render(JSON.stringify({ width: 16, height: 16, yaw: 20, pitch: 15, scale: 0, light: { azimuth: -35, elevation: 40, ambient: 0.5, intensity: 0.7, steps: 0, dither: false }, outline: { kind: "dark", amount: 0.45 } })));
    });
    const doc0 = await app.meta();
    await app.page.getByTestId("p3-turns").click();
    await expect(app.page.getByRole("dialog", { name: "De píxel a 3D" })).toBeHidden();
    const m = await app.meta();
    expect(m.frames.length).toBe(doc0.frames.length + 8);
    expect(m.tags.map((t) => [t.name, t.from, t.to])).toEqual([["Giro 8", 1, 8]]);
    const first = await docPixels(app.page, 16, 16, 1);
    const want = Array.from({ length: 256 }, (_, i) => {
      const p = view.slice(i * 4, i * 4 + 4);
      return p[3] === 0 ? "#00000000" : `#${p.map((v: number) => v.toString(16).padStart(2, "0")).join("")}`;
    });
    expect(first.map((p) => (p.endsWith("00") ? "#00000000" : p))).toEqual(want);
    expect(await docPixels(app.page, 16, 16, 3)).not.toEqual(first);
    await app.key("Meta+z");
    const back = await app.meta();
    expect(back.frames.length).toBe(doc0.frames.length);
    expect(back.tags.length).toBe(0);
  });

  test("F72-A7 guardar y abrir el modelo lo deja igual, y el GLB tiene cabecera, longitudes e índices válidos", async ({ app }) => {
    test.slow(); // WebKit baja y sube archivos más despacio.
    await app.newSprite(12, 12);
    await circle(app, 12);
    await open3d(app);
    await app.page.getByRole("radio", { name: "Redondo", exact: true }).click();
    await app.page.getByTestId("p3-face-top").click();
    await app.page.getByTestId("p3-fill-auto").click();
    await app.page.getByTestId("p3-tool-eraser").click();
    await cellClick(app.page.getByTestId("p3-view"), 6, 6);
    const count = await cells(app.page);
    const saved = async () => app.page.evaluate(() => Array.from((window as any).__p3.session().voxel.save()) as number[]);
    const mine = await saved();

    const dl = app.page.waitForEvent("download");
    await app.page.getByRole("button", { name: "Guardar modelo…" }).click();
    const file = await dl;
    expect(file.suggestedFilename()).toBe("modelo.spritefox3d");
    const bytes = readFileSync((await file.path())!);
    expect([...bytes]).toEqual(mine);

    // Se cambia y se vuelve a abrir el archivo: queda como estaba.
    await app.page.getByRole("radio", { name: "Recto", exact: true }).click();
    expect(await cells(app.page)).not.toBe(count);
    const chooser = app.page.waitForEvent("filechooser");
    await app.page.getByRole("button", { name: "Abrir modelo…" }).click();
    await (await chooser).setFiles({ name: "modelo.spritefox3d", mimeType: "application/zip", buffer: bytes });
    await expect(app.page.getByTestId("p3-cells")).toHaveText(new RegExp(`${count.toLocaleString("es")} celdas`));
    expect(await saved()).toEqual(mine);

    // GLB.
    const gl = app.page.waitForEvent("download");
    await app.page.getByTestId("p3-glb").click();
    const glb = readFileSync((await (await gl).path())!);
    expect(glb.toString("latin1", 0, 4)).toBe("glTF");
    expect(glb.readUInt32LE(4)).toBe(2);
    expect(glb.readUInt32LE(8)).toBe(glb.length);
    const jsonLen = glb.readUInt32LE(12);
    expect(glb.readUInt32LE(16)).toBe(0x4e4f534a);
    const json = JSON.parse(glb.toString("utf8", 20, 20 + jsonLen));
    const binAt = 20 + jsonLen;
    expect(glb.readUInt32LE(binAt + 4)).toBe(0x004e4942);
    expect(binAt + 8 + glb.readUInt32LE(binAt)).toBe(glb.length);
    const nv = json.accessors[0].count, ni = json.accessors[3].count;
    expect(ni % 3).toBe(0);
    const at = binAt + 8 + json.bufferViews[3].byteOffset;
    for (let i = 0; i < ni; i++) expect(glb.readUInt32LE(at + i * 4)).toBeLessThan(nv);
    // Tampoco se abre algo que no es un modelo.
    const bad = app.page.waitForEvent("filechooser");
    await app.page.getByRole("button", { name: "Abrir modelo…" }).click();
    await (await bad).setFiles({ name: "x.spritefox3d", mimeType: "application/zip", buffer: Buffer.from("nada") });
    await expect(app.page.getByText(/no es un modelo/).first()).toBeVisible();
    await expect(app.page.getByTestId("p3-cells")).toHaveText(new RegExp(`${count.toLocaleString("es")} celdas`));
  });

  test("F72-A8 un modelo de 128³ se talla y dibuja a 128 px en menos de 120 ms; uno de 32³, en menos de 16 ms", async ({ app }) => {
    await app.newSprite(8, 8);
    await paintDoc(app, 8, "true");
    await open3d(app);
    const t = await app.page.evaluate(() => {
      const { Voxel } = (window as any).__p3;
      const make = (n: number) => {
        const px = new Uint8Array(n * n * 4);
        for (let i = 0; i < n * n; i++) {
          const x = i % n, y = Math.floor(i / n);
          if ((x + 0.5 - n / 2) ** 2 + (y + 0.5 - n / 2) ** 2 <= (n / 2) ** 2) px.set([200, 80, 60, 255], i * 4);
        }
        return Voxel.from_front(px, n, n);
      };
      const best = (n: number, size: number) => {
        let min = Infinity;
        for (let k = 0; k < 7; k++) {
          const v = make(n);
          v.set_thickness("round");
          const a = performance.now();
          v.cells();
          v.render(JSON.stringify({ width: size, height: size, yaw: 30, pitch: 20, scale: 0, light: { azimuth: -35, elevation: 40, ambient: 0.5, intensity: 0.7, steps: 3, dither: true } }));
          min = Math.min(min, performance.now() - a);
        }
        return min;
      };
      return { big: best(128, 128), small: best(32, 32) };
    });
    expect(t.big, `128³: ${t.big} ms`).toBeLessThan(120);
    expect(t.small, `32³: ${t.small} ms`).toBeLessThan(16);
  });

  test("F72-H2 «Añadir como capa» pone el render sobre la capa activa en un paso de deshacer", async ({ app }) => {
    await app.newSprite(16, 16);
    await circle(app);
    const before = await app.meta();
    await open3d(app);
    // Que quepa en el lienzo: si no, pregunta antes (F72b-M1).
    await app.page.evaluate(() => (window as any).__p3.setP3({ size: 16 }));
    await app.page.getByTestId("p3-add-layer").click();
    await expect(app.page.getByRole("dialog", { name: "De píxel a 3D" })).toBeHidden();
    const m = await app.meta();
    expect(m.layers.length).toBe(before.layers.length + 1);
    expect(m.layers.at(-1)!.name).toBe("Modelo 3D");
    await app.key("Meta+z");
    expect((await app.meta()).layers.length).toBe(before.layers.length);
  });

  test("F72-H3 las herramientas dibujan en la vista, «Solo color» no cambia la forma y el deshacer propio las quita", async ({ app }) => {
    test.slow();
    await app.newSprite(8, 8, { bg: "Blanco" });
    await open3d(app);
    const view = app.page.getByTestId("p3-view");
    const px = (face: number, x: number, y: number, w = 8) =>
      app.page.evaluate(([f, x, y, w]) => {
        const v = (window as any).__p3.session().voxel;
        const d = v.view(f) ?? v.auto_view(f);
        return Array.from(d.slice((y * w + x) * 4, (y * w + x) * 4 + 4)) as number[];
      }, [face, x, y, w] as const);
    await app.page.getByTestId("p3-color").fill("#00ff00");
    // Lápiz arrastrando.
    const box = (await view.boundingBox())!;
    const cw = box.width / 8;
    await app.page.mouse.move(box.x + cw * 0.5, box.y + cw * 0.5);
    await app.page.mouse.down();
    await app.page.mouse.move(box.x + cw * 3.5, box.y + cw * 0.5, { steps: 5 });
    await app.page.mouse.up();
    for (const x of [0, 1, 2, 3]) expect(await px(0, x, 0)).toEqual([0, 255, 0, 255]);
    expect(await px(0, 4, 0)).toEqual([255, 255, 255, 255]);
    // Cuentagotas.
    await app.page.getByTestId("p3-color").fill("#112233");
    await app.page.getByTestId("p3-tool-picker").click();
    await cellClick(view, 1, 0);
    await expect(app.page.getByTestId("p3-color")).toHaveValue("#00ff00");
    // Bote sobre lo blanco.
    await app.page.getByTestId("p3-tool-fill").click();
    await app.page.getByTestId("p3-color").fill("#0000ff");
    await cellClick(view, 6, 6);
    expect(await px(0, 7, 7)).toEqual([0, 0, 255, 255]);
    expect(await px(0, 0, 0)).toEqual([0, 255, 0, 255]);
    // Rectángulo (relleno) y línea.
    await app.page.getByTestId("p3-tool-rect").click();
    await app.page.getByTestId("p3-color").fill("#ff00ff");
    await app.page.mouse.move(box.x + cw * 5.5, box.y + cw * 5.5);
    await app.page.mouse.down();
    await app.page.mouse.move(box.x + cw * 6.5, box.y + cw * 6.5, { steps: 3 });
    await app.page.mouse.up();
    expect(await px(0, 6, 6)).toEqual([255, 0, 255, 255]);
    await app.page.getByTestId("p3-tool-line").click();
    await app.page.getByTestId("p3-color").fill("#ffff00");
    await app.page.mouse.move(box.x + cw * 0.5, box.y + cw * 7.5);
    await app.page.mouse.down();
    await app.page.mouse.move(box.x + cw * 3.5, box.y + cw * 4.5, { steps: 3 });
    await app.page.mouse.up();
    expect(await px(0, 0, 7)).toEqual([255, 255, 0, 255]);
    expect(await px(0, 3, 4)).toEqual([255, 255, 0, 255]);
    // Deshacer propio, paso a paso.
    // (El bote había dejado azul todo lo que era blanco.)
    await app.page.getByTestId("p3-undo").click();
    expect(await px(0, 3, 4)).toEqual([0, 0, 255, 255]);
    await app.page.getByTestId("p3-redo").click();
    expect(await px(0, 3, 4)).toEqual([255, 255, 0, 255]);
    await app.page.keyboard.press("Meta+z");
    expect(await px(0, 3, 4)).toEqual([0, 0, 255, 255]);

    // «Solo color» en una vista automática: la pinta pero no cambia la forma.
    const n = await cells(app.page);
    await app.page.getByTestId("p3-face-top").click();
    await app.page.getByTestId("p3-tool-pencil").click();
    await app.page.getByRole("switch", { name: "Solo color" }).click();
    await expect(app.page.getByTestId("p3-tool-eraser")).toBeDisabled();
    await app.page.getByTestId("p3-color").fill("#ff0000");
    await cellClick(view, 2, 2);
    expect(await px(4, 2, 2)).toEqual([255, 0, 0, 255]);
    await expect(app.page.getByTestId("p3-face-top")).toHaveAttribute("data-drawn", "true");
    expect(await cells(app.page)).toBe(n);
    // Vaciar la vista la devuelve a automática.
    await app.page.getByTestId("p3-clear").click();
    await expect(app.page.getByTestId("p3-face-top")).toHaveAttribute("data-drawn", "false");
  });

  test("F72-H4 las formas se arrastran sobre el frente, suman o perforan y se deshacen", async ({ app }) => {
    await app.newSprite(8, 8, { bg: "Blanco" });
    await open3d(app);
    await app.page.getByLabel("Grosor máximo").fill("2");
    await app.page.getByLabel("Grosor máximo").press("Enter");
    await expect(app.page.getByTestId("p3-cells")).toHaveText(/128 celdas/);
    await app.page.getByTestId("p3-tool-shape").click();
    const view = app.page.getByTestId("p3-view");
    const box = (await view.boundingBox())!;
    const cw = box.width / 8;
    const drag = async (a: number, b: number) => {
      await app.page.mouse.move(box.x + cw * (a + 0.5), box.y + cw * (a + 0.5));
      await app.page.mouse.down();
      await app.page.mouse.move(box.x + cw * (b + 0.5), box.y + cw * (b + 0.5), { steps: 4 });
      await app.page.mouse.up();
    };
    await drag(0, 7);
    const grown = await cells(app.page);
    expect(grown).toBeGreaterThan(128);
    // Perforar: una forma borra.
    await app.page.getByRole("switch", { name: "Perforar" }).click();
    await drag(2, 5);
    expect(await cells(app.page)).toBeLessThan(grown);
    await app.page.getByTestId("p3-undo").click();
    expect(await cells(app.page)).toBe(grown);
    await app.page.getByTestId("p3-undo").click();
    expect(await cells(app.page)).toBe(128);
    // Fuera del frente las formas no se dibujan.
    await app.page.getByTestId("p3-face-left").click();
    await expect(app.page.getByTestId("p3-tool-shape")).toBeDisabled();
  });

  test("F72-H5 con el teclado se mueve el cursor, se dibuja y se gira el 3D", async ({ app }) => {
    await app.newSprite(8, 8, { bg: "Blanco" });
    await open3d(app);
    await app.page.getByTestId("p3-color").fill("#ff8800");
    await app.page.getByTestId("p3-view").focus();
    await app.page.keyboard.press("ArrowRight");
    await app.page.keyboard.press("ArrowRight");
    await app.page.keyboard.press("ArrowDown");
    await app.page.keyboard.press("Space");
    const c = await app.page.evaluate(() => Array.from((window as any).__p3.session().voxel.view(0).slice((1 * 8 + 2) * 4, (1 * 8 + 2) * 4 + 4)));
    expect(c).toEqual([255, 136, 0, 255]);
    const yaw = () => app.page.evaluate(() => (window as any).__p3.session().yaw);
    const y0 = await yaw();
    await app.page.getByTestId("p3-3d").focus();
    await app.page.keyboard.press("ArrowRight");
    expect(await yaw()).toBe(y0 + 5);
    // Los botones de puntos de vista.
    await app.page.getByRole("button", { name: "Lado" }).click();
    expect(await yaw()).toBe(90);
    // Arrastrar en el 3D gira.
    const v = (await app.page.getByTestId("p3-3d").boundingBox())!;
    await app.page.mouse.move(v.x + 50, v.y + 50);
    await app.page.mouse.down();
    await app.page.mouse.move(v.x + 100, v.y + 50, { steps: 4 });
    await app.page.mouse.up();
    expect(await yaw()).toBeGreaterThan(100);
    // Girar solo.
    await app.page.getByTestId("p3-spin").click();
    const y1 = await yaw();
    await app.page.waitForTimeout(300);
    expect(await yaw()).not.toBe(y1);
    await app.page.getByTestId("p3-spin").click();
  });

  test("F72-H6 al pasar por una celda del lienzo se marca en el 3D; el sol se arrastra y cambia la luz", async ({ app }) => {
    await app.newSprite(8, 8, { bg: "Blanco" });
    await open3d(app);
    await app.page.evaluate(() => (window as any).__p3.setP3({ yaw: 0, pitch: 0 }));
    const read = () => app.page.evaluate(async () => {
      await new Promise((r) => setTimeout(r, 120));
      const c = document.querySelector("[data-testid=p3-3d]") as HTMLCanvasElement;
      return Array.from(c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data);
    });
    const plain = await read();
    const view = app.page.getByTestId("p3-view");
    const box = (await view.boundingBox())!;
    await app.page.mouse.move(box.x + (box.width / 8) * 3.5, box.y + (box.height / 8) * 3.5);
    const marked = await read();
    expect(marked).not.toEqual(plain);
    expect(marked.filter((v, i) => i % 4 === 0 && v > plain[i]).length).toBeGreaterThan(0);
    await app.page.mouse.move(2, 2);
    expect(await read()).toEqual(plain);
    // El sol.
    const sun = app.page.getByTestId("p3-sun");
    const sb = (await sun.boundingBox())!;
    const before = await app.page.evaluate(() => (window as any).__p3.session().sunAzimuth);
    await app.page.mouse.click(sb.x + sb.width * 0.85, sb.y + sb.height * 0.4);
    const after = await app.page.evaluate(() => (window as any).__p3.session().sunAzimuth);
    expect(after).toBeGreaterThan(before);
    expect(await read()).not.toEqual(plain);
    await sun.focus();
    await app.page.keyboard.press("ArrowLeft");
    expect(await app.page.evaluate(() => (window as any).__p3.session().sunAzimuth)).toBe(after - 5);
  });

  test("F72-E1 a 960×600 todo cabe y se alcanza, y no hay fallos de accesibilidad en claro ni en oscuro", async ({ app }) => {
    await app.page.setViewportSize({ width: 960, height: 600 });
    await app.newSprite(16, 16);
    await circle(app);
    await open3d(app);
    for (const theme of ["dark", "light"]) {
      await app.page.evaluate((t) => (window as any).__spritefox.useApp.setState({ theme: t }), theme);
      await app.page.waitForTimeout(100);
      expect(await app.axe(`pixel3d ${theme}`)).toEqual([]);
    }
    const bad = await app.page.evaluate(() =>
      [...document.querySelectorAll("[data-testid=pixel3d] header button, [data-testid=pixel3d] footer button")].filter((b) => {
        const r = b.getBoundingClientRect();
        return r.left < 0 || r.right > window.innerWidth || r.bottom > window.innerHeight;
      }).map((b) => b.textContent));
    expect(bad).toEqual([]);
    expect(await app.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
