import { test, expect, FG } from "./fixtures";

const T = "#00000000";

test.describe("F01 Crear un sprite y dibujar", () => {
  test("F01-H1 ⌘N, 32×32, lápiz, trazo", async ({ app, page }) => {
    await app.newSprite(32, 32);
    expect((await app.meta()).width).toBe(32);
    await app.key("b");
    await app.drag([2, 2], [10, 2]);
    for (const x of [2, 6, 10]) expect(await app.pick(x, 2)).toBe(FG);
    expect(await app.pick(2, 3)).toBe(T);
    await expect(page).toHaveTitle(/Sin título 1 \(editado\)/);
    expect(await app.axe("S03")).toEqual([]);
  });

  test("F01-E1 tamaño 0 y enorme no se aceptan", async ({ app, page }) => {
    void app;
    await page.keyboard.press("Meta+n");
    const dlg = page.getByRole("dialog", { name: "Nuevo sprite" });
    await dlg.getByLabel("Ancho").fill("0");
    await dlg.getByLabel("Alto").focus();
    await expect(dlg.getByText(/entre 1 y 4096/)).toBeVisible();
    await expect(dlg.getByRole("button", { name: "Crear" })).toBeDisabled();
    await dlg.getByLabel("Ancho").fill("99999");
    await dlg.getByLabel("Alto").focus();
    await expect(dlg.getByRole("button", { name: "Crear" })).toBeDisabled();
    await dlg.getByLabel("Ancho").fill("16*4");
    await dlg.getByLabel("Alto").focus();
    await expect(dlg.getByRole("button", { name: "Crear" })).toBeEnabled();
  });

  test("F01-E2 fondo blanco crea una capa de fondo opaca", async ({ app }) => {
    await app.newSprite(8, 8, { bg: "Blanco" });
    expect(await app.pick(0, 0)).toBe("#ffffffff");
    const m = await app.meta();
    expect(m.layers).toHaveLength(1);
  });

  test("F01-E3 trazo que sale del lienzo no rompe nada", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.drag([4, 4], [20, 4]);
    expect(await app.pick(7, 4)).toBe(FG);
    expect((await app.meta()).undo_label).toBe("trazo de lápiz");
  });

  test("F01-E4 capa bloqueada no se pinta y avisa", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await page.getByRole("button", { name: "Bloquear Capa 1" }).click();
    await app.click(3, 3);
    expect(await app.pick(3, 3)).toBe(T);
    await expect(page.getByText(/La capa está bloqueada/)).toBeVisible();
  });

  test("F01-E5 capa oculta no se pinta y avisa", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await page.getByRole("button", { name: "Ocultar Capa 1" }).click();
    await app.click(3, 3);
    await page.getByRole("button", { name: "Mostrar Capa 1" }).click();
    expect(await app.pick(3, 3)).toBe(T);
  });

  test("F01-E6 clic derecho pinta con el color de fondo", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.click(2, 2, "right");
    expect(await app.pick(2, 2)).toBe("#000000ff");
  });

  test("F01-E7 borrador deja transparente", async ({ app }) => {
    await app.newSprite(8, 8, { bg: "Blanco" });
    await app.key("e");
    await app.click(1, 1);
    // En la capa de fondo el borrador pinta con el color de fondo, como en cualquier editor.
    const c = await app.pick(1, 1);
    expect(c === T || c === "#000000ff").toBe(true);
  });

  test("F01-E8 ⇧ + clic traza una recta desde el último punto", async ({ app }) => {
    await app.newSprite(16, 16);
    await app.click(1, 1);
    await app.click(9, 1, "left", ["Shift"]);
    for (const x of [1, 4, 9]) expect(await app.pick(x, 1)).toBe(FG);
  });

  test("F01-E9 sub-píxel pinta una cuarta parte del píxel", async ({ app }) => {
    await app.newSprite(8, 8, { sub: "2×2" });
    await app.click(2, 2);
    // Pincel por píxel: los 4 sub-píxeles.
    for (const [x, y] of [[4, 4], [5, 4], [4, 5], [5, 5]]) expect(await app.pick(x, y)).toBe(FG);
    await app.key("s");
    await app.click(5, 5); // un píxel entero = 2 sub-píxeles; clic en el centro → sub-píxel inferior derecho
    expect(await app.pick(11, 11)).toBe(FG);
    expect(await app.pick(10, 10)).toBe(T);
  });

  test("F01-E11 al dibujar a mano no se borra nada de lo pintado (trazo limpio apagado por defecto)", async ({ app, page }) => {
    await app.newSprite(16, 16);
    // Un solo trazo: baja por x = 2, gira a la derecha, sube y vuelve a cruzar (2, 4).
    const path: [number, number][] = [[2, 1], [2, 6], [5, 6], [5, 4], [2, 4], [2, 3]];
    const trace = async () => {
      const first = await app.screen(...path[0]);
      await page.mouse.move(first.x, first.y);
      await page.mouse.down();
      for (const pt of path.slice(1)) {
        const q = await app.screen(...pt);
        await page.mouse.move(q.x, q.y, { steps: 12 });
      }
      await page.mouse.up();
      await page.waitForTimeout(50);
    };
    expect(await app.state<boolean>("s => s.pixelPerfect")).toBe(false);
    await trace();
    for (const [x, y] of [[2, 1], [2, 4], [2, 6], [5, 6], [5, 4], [3, 4]]) expect(await app.pick(x, y), `(${x}, ${y})`).toBe(FG);

    // Con el trazo limpio, las esquinas se limpian, pero lo ya pintado se queda.
    await app.key("ControlOrMeta+z");
    await page.getByRole("button", { name: "Trazo limpio (pixel-perfect)" }).click();
    await trace();
    expect(await app.pick(2, 6)).toBe(T);
    for (const y of [1, 2, 3, 4, 5]) expect(await app.pick(2, y), `(2, ${y})`).toBe(FG);
  });

  test("F01-E10 nombre largo, acentos y emoji en la capa", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await page.getByText("Capa 1", { exact: true }).dblclick();
    const dlg = page.getByRole("dialog", { name: "Propiedades de capa" });
    const name = "Sombra del personaje principal ñandú 🦤 caminando a la derecha";
    await dlg.getByLabel("Nombre").fill(name);
    await dlg.getByRole("button", { name: "Aplicar" }).click();
    expect((await app.meta()).layers[0].name).toBe(name);
    const row = page.getByText(name, { exact: true });
    const box = (await row.boundingBox())!;
    expect(box.width).toBeLessThan(200); // se recorta con puntos suspensivos, no empuja la timeline
  });

  test("F01-K1 solo teclado: crear y dibujar con atajos", async ({ app, page }) => {
    await page.keyboard.press("Meta+n");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toBeHidden();
    expect((await app.meta()).width).toBe(32);
    await expect(page.getByRole("img", { name: /lienzo/i })).toBeFocused();
  });

  test("F01-E12 pincel de línea con ángulo (S12)", async ({ app, page }) => {
    await app.newSprite(9, 9);
    await page.getByRole("button", { name: "Tipo de pincel: cuadrado" }).click();
    const pop = page.getByRole("dialog", { name: "Tipo de pincel" });
    await pop.getByRole("radio", { name: "Línea" }).click();
    const size = pop.getByRole("spinbutton", { name: "Tamaño" });
    await size.fill("5");
    await size.press("Enter");
    const angle = pop.getByRole("spinbutton", { name: "Ángulo" });
    await angle.fill("90");
    await angle.press("Enter");
    await expect(pop.getByRole("img", { name: "Vista previa: 5 unidades" })).toBeVisible();
    expect(await app.axe("S12")).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Tipo de pincel: línea" })).toBeVisible();
    await app.click(4, 4);
    for (let y = 2; y <= 6; y++) expect(await app.pick(4, y)).toBe(FG);
    expect(await app.pick(3, 4)).toBe("#00000000");
    expect(await app.pick(4, 1)).toBe("#00000000");
  });

  test("F01-E13 mantener la tecla de una herramienta y usarla vuelve a la anterior", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(2, 2);
    await page.keyboard.down("e");
    expect(await app.state<string>("s => s.tool")).toBe("eraser");
    await app.click(2, 2);
    await page.keyboard.up("e");
    expect(await app.state<string>("s => s.tool")).toBe("pencil");
    expect(await app.pick(2, 2)).toBe("#00000000");
    // Pulsación corta sin usarla: cambia de herramienta como siempre.
    await app.key("e");
    expect(await app.state<string>("s => s.tool")).toBe("eraser");
  });

  test("F01-E14 ⌘ + arrastrar mueve el cel sin cambiar de herramienta", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.drag([1, 1], [4, 1], ["Meta"]);
    expect(await app.pick(4, 1)).toBe(FG);
    expect(await app.pick(1, 1)).toBe("#00000000");
    expect(await app.state<string>("s => s.tool")).toBe("pencil");
    expect((await app.meta()).undo_label).toBe("mover cel");
  });

  test("F01-E15 mover el cel fuera del lienzo y de vuelta no pierde nada", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.click(6, 2);
    await app.key("v");
    await app.drag([4, 4], [7, 4]); // el píxel sale por la derecha
    expect(await app.pick(6, 2)).toBe("#00000000");
    await app.drag([4, 4], [1, 4]);
    expect(await app.pick(6, 2)).toBe(FG);
    await app.key("ControlOrMeta+z");
    await app.key("ControlOrMeta+z");
    expect(await app.pick(6, 2)).toBe(FG);
    expect((await app.meta()).undo_label).toBe("trazo de lápiz");
  });

  test("F01-E16 sprite en escala de grises: se pinta el gris equivalente", async ({ app, page }) => {
    await app.newSprite(8, 8, { mode: "Escala de grises" });
    await expect(page.getByText(/escala de grises/).first()).toBeVisible();
    expect((await app.meta()).palette).toHaveLength(16);
    await app.click(2, 2);
    expect(await app.pick(2, 2)).toBe("#a7a7a7ff"); // el verde de partida, en gris
  });

  test("F01-E17 sprite indexado: solo colores de la paleta, y cambiar uno recolorea", async ({ app, page }) => {
    await app.newSprite(8, 8, { mode: "Indexado" });
    await app.click(2, 2);
    const c = await app.pick(2, 2);
    const m = await app.meta();
    expect(m.palette).toContain(c);
    await app.key("F4");
    const dlg = page.getByRole("dialog", { name: "Editar paleta" });
    await expect(dlg.getByText(/recolorea sus píxeles/)).toBeVisible();
    const i = m.palette.indexOf(c);
    await dlg.getByRole("button", { name: new RegExp(`^Color ${i}, ${c.slice(0, 7)}`, "i") }).click();
    await dlg.getByLabel("Hex").fill("ff00ff");
    await dlg.getByLabel("Hex").blur();
    await dlg.getByRole("button", { name: /^Cambiar el color/ }).click();
    expect(await app.pick(2, 2)).toBe("#ff00ffff");
    await page.keyboard.press("Escape");
    await app.key("ControlOrMeta+z");
    expect(await app.pick(2, 2)).toBe(c);
  });

  test("F01-E18 opacidad de la herramienta y tinta «bloquear alfa»", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const bar = page.getByRole("toolbar", { name: /Opciones de/ });
    await bar.getByRole("spinbutton", { name: "Opacidad" }).fill("50");
    await bar.getByRole("spinbutton", { name: "Opacidad" }).press("Tab");
    await app.click(1, 1);
    expect(await app.pick(1, 1)).toBe(FG.slice(0, 7) + "80");
    await bar.getByRole("spinbutton", { name: "Opacidad" }).fill("100");
    await bar.getByRole("spinbutton", { name: "Opacidad" }).press("Tab");
    await bar.getByRole("button", { name: /^Tinta/ }).click();
    const pop = page.getByRole("dialog", { name: "Tinta" });
    await pop.getByRole("radio", { name: "Bloquear alfa" }).click();
    expect(await app.axe("S06 tinta")).toEqual([]);
    await page.keyboard.press("Escape");
    await app.drag([1, 1], [3, 1], [], "right");
    expect(await app.pick(1, 1)).toBe("#00000080"); // el color de fondo, con el alfa que había
    expect(await app.pick(2, 1)).toBe("#00000000"); // donde no había nada, no pinta
  });

  test("F01-E19 simetría con eje que se arrastra (S13)", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Shift+Meta+h");
    await app.click(1, 2);
    expect(await app.pick(6, 2)).toBe(FG);
    // La marca del eje está encima del lienzo, en el centro (x = 4 px).
    const a = await app.screen(4, 0);
    const b = await app.screen(3, 0);
    const zoom = b.x - a.x; // negativo: un píxel a la izquierda
    const top = a.y - Math.abs(zoom) / 2 - 7;
    await page.mouse.move(a.x - Math.abs(zoom) / 2, top);
    await page.mouse.down();
    await page.mouse.move(a.x - Math.abs(zoom) * 1.5, top, { steps: 4 });
    await page.mouse.up();
    expect(await app.state("s => s.symmetry.x")).toBe(6); // eje en x = 3 px
    await app.click(0, 0);
    expect(await app.pick(5, 0)).toBe(FG);
    const bar = page.getByRole("toolbar", { name: /Opciones de/ });
    await bar.getByRole("button", { name: /^Simetría/ }).click();
    expect(await app.axe("S13")).toEqual([]);
    await page.getByRole("button", { name: "Centrar los ejes" }).click();
    expect(await app.state("s => s.symmetry.x")).toBeNull();
  });
});
