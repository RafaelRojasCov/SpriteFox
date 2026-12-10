import { readFileSync } from "node:fs";
import type { Download, Page } from "@playwright/test";
import { test, expect, FG, type App } from "./fixtures";

const dialog = (page: Page) => page.getByRole("dialog", { name: /^Guardar/ });
const nameField = (page: Page) => dialog(page).getByLabel("Nombre", { exact: true });
const saveButton = (page: Page) => dialog(page).getByRole("button", { name: "Guardar", exact: true });
const typeField = (page: Page) => dialog(page).getByRole("combobox", { name: "Tipo" });
const projectBox = (page: Page) => dialog(page).getByRole("checkbox", { name: "Guardar también el proyecto (.spritefox)" });

async function pickType(page: Page, name: RegExp) {
  await typeField(page).click();
  await page.getByRole("option", { name }).click();
}

/** Un sprite de 8×8 con un punto, y el diálogo abierto. */
async function askToSave(app: App) {
  await app.newSprite(8, 8);
  await app.click(1, 1);
  await app.key("Meta+s");
  await expect(nameField(app.page)).toBeFocused();
}

function collect(page: Page) {
  const got: Download[] = [];
  page.on("download", (d) => got.push(d));
  return async (n: number) => {
    await expect.poll(() => got.length, { timeout: 5000 }).toBe(n);
    return Object.fromEntries(await Promise.all(got.map(async (d) => [d.suggestedFilename().normalize("NFC"), readFileSync(await d.path())] as const)));
  };
}

const dirty = async (app: App) => (await app.meta()).dirty;

test.describe("F54 Guardar, en el navegador", () => {
  test("F54-H1 nombre, tipo e Intro", async ({ app, page }) => {
    await askToSave(app);
    const dlg = dialog(page);
    await expect(nameField(page)).toHaveValue("Sin título 1");
    expect(await nameField(page).evaluate((i: HTMLInputElement) => i.value.slice(i.selectionStart!, i.selectionEnd!))).toBe("Sin título 1");
    await expect(typeField(page)).toHaveText("Proyecto de SpriteFox (.spritefox)");
    await expect(dlg.getByRole("button", { name: "Nueva carpeta" })).toHaveCount(0);
    expect(await app.axe("Guardar")).toEqual([]);
    const files = collect(page);
    await page.keyboard.type("héroe");
    await page.keyboard.press("Enter");
    const got = await files(1);
    expect(Object.keys(got)).toEqual(["héroe.spritefox"]);
    expect(got["héroe.spritefox"].subarray(0, 2).toString()).toBe("PK");
    await expect(dlg).toBeHidden();
    expect([(await app.doc()).name, await dirty(app)]).toEqual(["héroe.spritefox", false]);
    // Con destino, ⌘S ya no pregunta; ⇧⌘S, sí.
    await app.click(2, 2);
    await app.key("Meta+s");
    await files(2);
    await expect(dlg).toBeHidden();
    await app.key("Shift+Meta+s");
    await expect(nameField(page)).toHaveValue("héroe");
  });

  test("F54-H2 sprite para Godot: .tres, .png y el proyecto", async ({ app, page }) => {
    await app.openSample();
    await app.key("Meta+s");
    await pickType(page, /Godot/);
    const dlg = dialog(page);
    await expect(dlg.getByText(/AnimatedSprite2D/)).toBeVisible();
    await expect(dlg.getByText("4 frames de 32×32 px")).toBeVisible();
    await dlg.getByRole("radio", { name: "Píxel", exact: true }).click();
    await expect(dlg.getByText("4 frames de 16×16 px")).toBeVisible();
    await expect(projectBox(page)).toBeChecked();
    expect(await app.axe("Guardar para Godot")).toEqual([]);
    const files = collect(page);
    await nameField(page).fill("maceta");
    await saveButton(page).click();
    const got = await files(3);
    expect(Object.keys(got).sort()).toEqual(["maceta.png", "maceta.spritefox", "maceta.tres"]);
    const tres = got["maceta.tres"].toString();
    expect(tres).toContain('[ext_resource type="Texture2D" path="maceta.png" id="1"]');
    // La del ejemplo va de ida y vuelta.
    expect(tres).toContain('"name": &"Mecer"');
    expect([...tres.matchAll(/SubResource\("(f\d)"\)/g)].map((m) => m[1])).toEqual(["f0", "f1", "f2", "f3", "f2", "f1"]);
    // En matriz de 2×2.
    expect([got["maceta.png"].readUInt32BE(16), got["maceta.png"].readUInt32BE(20)]).toEqual([32, 32]);
    await expect(page.getByText("Guardados maceta.tres, maceta.png y maceta.spritefox.", { exact: true }).first()).toBeVisible();
    expect([(await app.doc()).name, await dirty(app)]).toEqual(["maceta.spritefox", false]);
  });

  test("F54-H3 sprite sheet, GIF y .ase", async ({ app, page }) => {
    await app.openSample();
    const files = collect(page);
    let n = 0;
    for (const [type, made] of [[/Sprite sheet/, 2], [/GIF/, 1], [/\.ase/, 1]] as const) {
      await app.key("Shift+Meta+s");
      await nameField(page).fill("a");
      await pickType(page, type);
      await projectBox(page).click();
      await saveButton(page).click();
      n += made;
      await files(n);
      await expect(dialog(page)).toBeHidden();
    }
    const got = await files(4);
    expect(Object.keys(got).sort()).toEqual(["a.ase", "a.gif", "a.json", "a.png"]);
    expect(got["a.gif"].subarray(0, 6).toString()).toBe("GIF89a");
    expect(JSON.parse(got["a.json"].toString())).toMatchObject({ image: "a.png", size: [64, 64] });
    expect(got["a.ase"].readUInt16LE(4)).toBe(0xa5e0);
  });

  test("F54-E1 una copia no deja guardado el proyecto", async ({ app, page }) => {
    await askToSave(app);
    await pickType(page, /Imagen PNG/);
    await projectBox(page).click();
    await expect(dialog(page).getByText("Solo sale una copia: las capas y lo demás siguen sin guardar.")).toBeVisible();
    const files = collect(page);
    await saveButton(page).click();
    const got = await files(1);
    expect(got["Sin título 1.png"].readUInt32BE(16)).toBe(32); // 8 × escala 4
    await expect(page.getByText(/El proyecto sigue con cambios sin guardar/).first()).toBeVisible();
    expect([(await app.doc()).name, await dirty(app)]).toEqual(["Sin título 1", true]);
    // El tipo se recuerda en este documento, y en otro no.
    await app.key("Meta+s");
    await expect(typeField(page)).toHaveText(/Imagen PNG/);
    await page.keyboard.press("Escape");
    await app.newSprite(8, 8);
    await app.key("Meta+s");
    await expect(typeField(page)).toHaveText(/Proyecto/);
  });

  test("F54-E2 escribir una extensión cambia el tipo", async ({ app, page }) => {
    await askToSave(app);
    await nameField(page).fill("héroe.PNG");
    await expect(typeField(page)).toHaveText("Imagen PNG del frame actual (.png)");
    await expect(nameField(page)).toHaveValue("héroe");
    await nameField(page).fill("héroe.tres");
    await expect(typeField(page)).toHaveText("Sprite para Godot (.tres + .png)");
    await pickType(page, /Sprite sheet/);
    await nameField(page).fill("héroe.png");
    await expect(typeField(page)).toHaveText(/Sprite sheet/);
    await nameField(page).fill("héroe v1.2");
    await expect(nameField(page)).toHaveValue("héroe v1.2");
    await expect(typeField(page)).toHaveText(/Sprite sheet/);
  });

  test("F54-N1 nombres que no valen", async ({ app, page }) => {
    await askToSave(app);
    const files = collect(page);
    for (const [name, message] of [["", "Escribe un nombre."], ["  ", "Escribe un nombre."], ["a/b", "El nombre no puede llevar «/»."], ["a:b", "El nombre no puede llevar «:»."], [".oculto", "El nombre no puede empezar por un punto."], ["ñ".repeat(150), "El nombre es demasiado largo."]]) {
      await nameField(page).fill(name);
      await nameField(page).press("Enter");
      await expect(dialog(page).getByRole("alert")).toHaveText(message);
      await expect(nameField(page)).toHaveAttribute("aria-invalid", "true");
      await expect(nameField(page)).toBeFocused();
    }
    expect(await app.axe("Nombre no válido")).toEqual([]);
    await pickType(page, /GIF/);
    await nameField(page).fill("a");
    await dialog(page).getByLabel("Escala").fill("999");
    await nameField(page).focus();
    await expect(saveButton(page)).toBeDisabled();
    await files(0);
  });

  test("F54-E3 cancelar no guarda, y no se abre dos veces", async ({ app, page }) => {
    await askToSave(app);
    const files = collect(page);
    const again = await page.evaluate(() => {
      (window as any).__spritefox.execute("file.saveAs");
      return document.querySelectorAll("[role=dialog]").length;
    });
    expect(again).toBe(1);
    await page.keyboard.press("Meta+s");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await app.click(3, 3);
    expect([await app.pick(3, 3), await dirty(app)]).toEqual([FG, true]);
    await files(0);
  });

  test("F54-E4 cerrar con cambios: solo se cierra si el proyecto quedó guardado", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.key("Meta+w");
    const alert = page.getByRole("alertdialog");
    const files = collect(page);
    // Cancelar el de guardar vuelve al de cerrar.
    await alert.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(nameField(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(alert).toBeVisible();
    // Una copia no basta.
    await alert.getByRole("button", { name: "Guardar", exact: true }).click();
    await pickType(page, /Imagen PNG/);
    await projectBox(page).click();
    await saveButton(page).click();
    await files(1);
    await expect(dialog(page)).toBeHidden();
    await expect(alert).toBeVisible();
    expect(await app.state<number>("s => s.docs.length")).toBe(1);
    // Con el proyecto, sí.
    await alert.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(typeField(page)).toHaveText(/Imagen PNG/);
    await saveButton(page).click();
    const got = await files(3);
    expect(Object.keys(got)).toContain("Sin título 1.spritefox");
    await expect(page.getByRole("button", { name: "Abrir el ejemplo" })).toBeVisible();
    expect(await app.state<number>("s => s.docs.length")).toBe(0);
  });

  test("F54-H4 «godot» encuentra Guardar como… y la hoja también lleva su .tres", async ({ app, page }) => {
    await app.openSample();
    await app.key("Meta+k");
    await page.keyboard.type("godot");
    await expect(page.getByRole("option", { name: /Guardar como/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await app.key("Meta+e");
    const sheet = page.getByRole("dialog", { name: "Exportar sprite sheet" });
    await sheet.getByRole("checkbox", { name: /Godot/ }).click();
    const files = collect(page);
    await sheet.getByRole("button", { name: "Exportar…" }).click();
    const got = await files(3);
    expect(got["maceta (ejemplo)-sheet.tres"].toString()).toContain('path="maceta (ejemplo)-sheet.png"');
  });
});

/* ───────────── La app nativa, con un sistema de archivos de mentira ───────────── */

const HOME = "/Users/ana";
/** Lo que hay en cada carpeta; las carpetas acaban en «/». */
const TREE: Record<string, string[]> = {
  "/": ["Users/"],
  "/Users": ["ana/"],
  [HOME]: ["Desktop/", "Documents/", "notas.txt"],
  [`${HOME}/Desktop`]: [],
  [`${HOME}/Documents`]: ["Juego 10/", "Juego 2/", "héroe.png", "viejo.spritefox", "carpeta.spritefox/"],
  [`${HOME}/Documents/Juego 2`]: ["arte/"],
  [`${HOME}/Documents/Juego 2/arte`]: [],
  [`${HOME}/Documents/Juego 10`]: [],
  [`${HOME}/Documents/carpeta.spritefox`]: [],
};

const native = (page: Page) =>
  page.addInitScript(([tree, home]) => {
    const w = window as any;
    const callbacks: Record<number, (e: unknown) => void> = {};
    const listeners: Record<string, number[]> = {};
    let last = 0;
    const n = (w.__native = {
      tree, writes: {} as Record<string, number[]>, texts: {} as Record<string, string>, calls: [] as string[], denied: [] as string[], full: false,
      emit(event: string, payload: unknown) {
        for (const id of listeners[event] ?? []) callbacks[id]({ event, id, payload });
      },
    });
    const split = (p: string) => [p.slice(0, p.lastIndexOf("/")) || "/", p.slice(p.lastIndexOf("/") + 1)];
    const open = (p: string) => {
      if (!n.tree[p]) throw `La carpeta ${split(p)[1]} ya no existe. Elige otra.`;
      if (n.denied.includes(p)) throw `No hay permiso para usar la carpeta ${split(p)[1]}.`;
      return n.tree[p];
    };
    const handlers: Record<string, (a: any, o: any) => unknown> = {
      folder_places: () => [["Inicio", home, "home"], ["Escritorio", `${home}/Desktop`, "desktop"], ["Documentos", `${home}/Documents`, "documents"], ["Macintosh HD", "/", "disk"]].map(([name, path, kind]) => ({ name, path, kind })),
      folder_list: ({ path }) => ({ folders: open(path).filter((x: string) => x.endsWith("/")).map((x: string) => x.slice(0, -1)), files: open(path).filter((x: string) => !x.endsWith("/")) }),
      folder_create: ({ path }) => {
        const [dir, name] = split(path);
        if (open(dir).some((x: string) => x.replace("/", "") === name)) throw "Ya hay algo con ese nombre.";
        n.tree[dir].push(`${name}/`);
        n.tree[path] = [];
      },
      folder_check: ({ path, names }) => names.map((x: string) => (open(path).includes(x) ? "file" : open(path).includes(`${x}/`) ? "folder" : null)),
      file_write_atomic: (bytes, o) => {
        if (n.full) throw "El disco está lleno.";
        const path = decodeURIComponent(o.headers.path);
        n.writes[path] = [...bytes];
        const [dir, name] = split(path);
        if (!open(dir).includes(name)) n.tree[dir].push(name);
      },
      file_read: ({ path }) => {
        if (!(path in n.texts)) throw "No se encuentra.";
        return new TextEncoder().encode(n.texts[path]).buffer;
      },
      "plugin:event|listen": ({ event, handler }) => ((listeners[event] ??= []).push(handler), handler),
      opened_take: () => [],
      recovery_list: () => [],
    };
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      transformCallback: (cb: (e: unknown) => void) => ((callbacks[++last] = cb), last),
      unregisterCallback() {},
      async invoke(cmd: string, args: any, options: any) {
        n.calls.push(cmd);
        return handlers[cmd]?.(args, options) ?? null;
      },
    };
  }, [TREE, HOME] as const);

const menu = (app: App, id: string) => app.page.evaluate((id) => (window as any).__native.emit("menu:command", id), id);
const writes = (app: App) => app.page.evaluate(() => Object.keys((window as any).__native.writes).sort());
const set = (app: App, fields: object) => app.page.evaluate((f) => Object.assign((window as any).__native, f), fields);

test.describe("F54 Guardar, en la app", () => {
  test.beforeEach(({ page }) => native(page));

  const list = (page: Page, folder: string) => dialog(page).getByRole("group", { name: `Contenido de ${folder}` });
  const rows = (page: Page) => dialog(page).getByRole("group", { name: /^Contenido/ }).getByRole("button").allTextContents();

  /** Aquí ⌘N es del menú. */
  async function newSprite(app: App) {
    await menu(app, "file.new");
    const dlg = app.page.getByRole("dialog", { name: "Nuevo sprite" });
    await dlg.getByLabel("Ancho").fill("8");
    await dlg.getByLabel("Alto").fill("8");
    await dlg.getByRole("button", { name: "Crear" }).click();
    await expect(dlg).toBeHidden();
    await app.page.waitForTimeout(100);
  }

  async function openSave(app: App) {
    await newSprite(app);
    await app.click(1, 1);
    await menu(app, "file.save");
    await expect(nameField(app.page)).toBeFocused();
    await expect(list(app.page, "Documentos")).toBeVisible();
  }

  test("F54-H5 navegar por las carpetas y guardar", async ({ app, page }) => {
    await openSave(app);
    const dlg = dialog(page);
    expect(await rows(page)).toEqual(["carpeta.spritefox", "Juego 2", "Juego 10", "héroe.png", "viejo.spritefox"]);
    expect(await app.axe("Guardar, con carpetas")).toEqual([]);
    await dlg.getByRole("button", { name: "Carpeta Juego 2" }).click();
    await dlg.getByRole("button", { name: "Carpeta arte" }).click();
    await expect(list(page, "arte").getByText("La carpeta está vacía.")).toBeVisible();
    const trail = dlg.getByRole("navigation", { name: "Ruta" }).getByRole("button");
    expect(await trail.allTextContents()).toEqual(["Inicio", "Documentos", "Juego 2", "arte"]);
    await trail.filter({ hasText: "Juego 2" }).click();
    await expect(list(page, "Juego 2")).toBeVisible();
    await dlg.getByRole("button", { name: "Carpeta superior" }).click();
    await expect(list(page, "Documentos")).toBeVisible();
    await dlg.getByRole("navigation", { name: "Sitios" }).getByRole("button", { name: "Escritorio" }).click();
    await expect(list(page, "Escritorio")).toBeVisible();
    await nameField(page).fill("punto");
    await nameField(page).press("Enter");
    await expect(dlg).toBeHidden();
    expect(await writes(app)).toEqual([`${HOME}/Desktop/punto.spritefox`]);
    expect([(await app.doc()).name, await dirty(app)]).toEqual(["punto.spritefox", false]);
    // Otro documento empieza en la última carpeta; este, en la suya.
    await newSprite(app);
    await menu(app, "file.save");
    await expect(list(page, "Escritorio")).toBeVisible();
    await dlg.getByRole("navigation", { name: "Sitios" }).getByRole("button", { name: "Documentos" }).click();
    await nameField(page).press("Enter");
    await expect(dlg).toBeHidden();
    await page.getByRole("tab", { name: "punto.spritefox" }).click();
    await menu(app, "file.saveAs");
    await expect(nameField(page)).toHaveValue("punto");
    await expect(list(page, "Escritorio")).toBeVisible();
  });

  test("F54-H6 todo con el teclado", async ({ app, page }) => {
    await openSave(app);
    const dlg = dialog(page);
    await dlg.getByRole("button", { name: "Carpeta carpeta.spritefox" }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(dlg.getByRole("button", { name: "Carpeta Juego 2" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dlg.getByRole("button", { name: "Carpeta arte" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(list(page, "arte")).toBeFocused();
    await page.keyboard.press("Backspace");
    await expect(dlg.getByRole("button", { name: "Carpeta arte" })).toBeFocused();
    await page.keyboard.press("Meta+ArrowUp");
    await expect(dlg.getByRole("button", { name: "Carpeta Juego 2" })).toBeFocused();
    // Un archivo da su nombre, y su tipo.
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(nameField(page)).toHaveValue("héroe");
    await expect(typeField(page)).toHaveText(/Imagen PNG/);
    // Los sitios son una sola parada, con flechas.
    const places = dlg.getByRole("navigation", { name: "Sitios" });
    await places.getByRole("button", { name: "Documentos" }).focus();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(list(page, "Escritorio")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
    expect(await writes(app)).toEqual([]);
  });

  test("F54-H7 carpeta nueva", async ({ app, page }) => {
    await openSave(app);
    const dlg = dialog(page);
    const field = dlg.getByLabel("Nombre de la carpeta");
    await dlg.getByRole("button", { name: "Nueva carpeta" }).click();
    await expect(field).toBeFocused();
    await page.keyboard.type("Juego 2");
    await page.keyboard.press("Enter");
    await expect(dlg.getByRole("alert")).toHaveText("Ya hay algo con ese nombre.");
    await field.fill("a/b");
    await page.keyboard.press("Enter");
    await expect(dlg.getByRole("alert")).toHaveText("El nombre no puede llevar «/».");
    expect(await app.axe("Nueva carpeta")).toEqual([]);
    // Esc solo olvida la carpeta.
    await page.keyboard.press("Escape");
    await expect(field).toBeHidden();
    await expect(dlg).toBeVisible();
    await dlg.getByRole("button", { name: "Nueva carpeta" }).click();
    await expect(field).toBeFocused();
    await page.keyboard.type("sprites");
    await page.keyboard.press("Enter");
    await expect(list(page, "sprites")).toBeVisible();
    await saveButton(page).click();
    await expect(dlg).toBeHidden();
    expect(await writes(app)).toEqual([`${HOME}/Documents/sprites/Sin título 1.spritefox`]);
  });

  test("F54-H8 pide confirmar antes de reemplazar", async ({ app, page }) => {
    await openSave(app);
    const dlg = dialog(page);
    await dlg.getByRole("button", { name: "Archivo viejo.spritefox" }).click();
    await expect(nameField(page)).toHaveValue("viejo");
    await saveButton(page).click();
    const alert = page.getByRole("alertdialog", { name: "¿Reemplazar viejo.spritefox?" });
    await expect(alert).toBeVisible();
    await expect(alert.getByRole("button", { name: "Cancelar" })).toBeFocused();
    expect(await app.axe("Reemplazar")).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(alert).toBeHidden();
    await expect(dlg).toBeVisible();
    expect(await writes(app)).toEqual([]);
    // También por los que van al lado.
    await nameField(page).fill("héroe");
    await pickType(page, /Godot/);
    await saveButton(page).click();
    await page.getByRole("alertdialog", { name: "¿Reemplazar héroe.png?" }).getByRole("button", { name: "Reemplazar" }).click();
    await expect(dlg).toBeHidden();
    expect(await writes(app)).toEqual([`${HOME}/Documents/héroe.png`, `${HOME}/Documents/héroe.spritefox`, `${HOME}/Documents/héroe.tres`]);
    // Con su nombre es una carpeta: no se puede.
    await menu(app, "file.saveAs");
    await pickType(page, /Proyecto/);
    await nameField(page).fill("carpeta");
    await saveButton(page).click();
    await expect(dlg.getByRole("alert")).toHaveText("Ya hay una carpeta que se llama carpeta.spritefox. Elige otro nombre.");
  });

  test("F54-H9 al volver a guardar para Godot, las escenas lo siguen encontrando", async ({ app, page }) => {
    await openSave(app);
    const path = `${HOME}/Documents/héroe.tres`;
    await set(app, { texts: { [path]: '[gd_resource type="SpriteFrames" format=3 uid="uid://abc123"]\n' } });
    await nameField(page).fill("héroe.tres");
    await saveButton(page).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Reemplazar" }).click();
    await expect(dialog(page)).toBeHidden();
    const tres = await page.evaluate((p) => new TextDecoder().decode(new Uint8Array((window as any).__native.writes[p])), path);
    expect(tres.split("\n")[0]).toContain('uid="uid://abc123"');
    expect(tres).toContain('path="héroe.png"');
    await page.getByRole("button", { name: "Mostrar en Finder" }).click();
    expect(await page.evaluate(() => (window as any).__native.calls.at(-1))).toBe("reveal_in_finder");
  });

  test("F54-H10 lo que se exporta, encima del diálogo de exportar", async ({ app, page }) => {
    await newSprite(app);
    await app.click(1, 1);
    await menu(app, "file.export");
    const exporting = page.getByRole("dialog", { name: /^Exportar/ });
    await exporting.getByRole("button", { name: "Exportar…" }).click();
    const dlg = page.getByRole("dialog", { name: "Guardar la imagen" });
    await expect(dlg.getByLabel("Nombre", { exact: true })).toBeFocused();
    await expect(dlg.getByText("Imagen PNG (.png)")).toBeVisible();
    await expect(dlg.getByRole("checkbox")).toHaveCount(0);
    await expect(list(page, "Documentos")).toBeVisible();
    expect(await app.axe("Exportar a un archivo")).toEqual([]);
    // Cancelar vuelve al de exportar, que sigue respondiendo.
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
    await expect(exporting).toBeVisible();
    await exporting.getByRole("button", { name: "Exportar…" }).click();
    await dlg.getByLabel("Nombre", { exact: true }).fill("héroe");
    await page.keyboard.press("Enter");
    await page.getByRole("alertdialog").getByRole("button", { name: "Reemplazar" }).click();
    await expect(exporting).toBeHidden();
    await expect(dlg).toBeHidden();
    expect(await writes(app)).toEqual([`${HOME}/Documents/héroe.png`]);
    expect(await dirty(app)).toBe(true);
  });

  test("F54-H11 la paleta deja elegir entre sus formatos", async ({ app, page }) => {
    await newSprite(app);
    await page.evaluate(() => (window as any).__spritefox.execute("palette.save"));
    const dlg = page.getByRole("dialog", { name: "Guardar la paleta" });
    await dlg.getByLabel("Nombre", { exact: true }).fill("colores.hex");
    await expect(dlg.getByRole("combobox", { name: "Tipo" })).toHaveText("Paleta HEX (.hex)");
    await dlg.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(dlg).toBeHidden();
    expect(await writes(app)).toEqual([`${HOME}/Documents/colores.hex`]);
  });

  test("F54-E5 el menú no toca lo de debajo mientras se guarda", async ({ app, page }) => {
    await openSave(app);
    await menu(app, "file.save");
    await menu(app, "file.close");
    await menu(app, "edit.undo");
    expect(await app.state<number>("s => s.docs.length")).toBe(1);
    expect(await app.pick(1, 1)).toBe(FG);
    await expect(page.getByRole("dialog")).toHaveCount(1);
    // ⌘A elige el nombre, no el dibujo.
    await nameField(page).press("End");
    await menu(app, "select.all");
    expect(await nameField(page).evaluate((i: HTMLInputElement) => i.selectionEnd! - i.selectionStart!)).toBe("Sin título 1".length);
  });

  test("F54-N2 carpetas sin permiso o que ya no están, y disco lleno", async ({ app, page }) => {
    await openSave(app);
    const dlg = dialog(page);
    await set(app, { denied: [`${HOME}/Desktop`] });
    await dlg.getByRole("navigation", { name: "Sitios" }).getByRole("button", { name: "Escritorio" }).click();
    await expect(dlg.getByRole("alert")).toHaveText("No hay permiso para usar la carpeta Desktop.");
    await expect(saveButton(page)).toBeDisabled();
    expect(await app.axe("Carpeta sin permiso")).toEqual([]);
    await dlg.getByRole("navigation", { name: "Sitios" }).getByRole("button", { name: "Documentos" }).click();
    await dlg.getByRole("button", { name: "Carpeta Juego 10" }).click();
    await expect(list(page, "Juego 10")).toBeVisible();
    // La borran mientras se escribe el nombre.
    await page.evaluate((p) => delete (window as any).__native.tree[p], `${HOME}/Documents/Juego 10`);
    await saveButton(page).click();
    await expect(dlg.getByRole("alert")).toHaveText("La carpeta Juego 10 ya no existe. Elige otra.");
    await dlg.getByRole("button", { name: "Carpeta superior" }).click();
    await expect(list(page, "Documentos")).toBeVisible();
    // Si falla al escribir, el diálogo sigue ahí y el sprite, sin guardar.
    await set(app, { full: true });
    await saveButton(page).click();
    await expect(dlg.getByRole("alert")).toHaveText("El disco está lleno.");
    expect(await dirty(app)).toBe(true);
    await set(app, { full: false });
    await saveButton(page).click();
    await expect(dlg).toBeHidden();
    expect([await writes(app), await dirty(app)]).toEqual([[`${HOME}/Documents/Sin título 1.spritefox`], false]);
    // Con destino, el error sale en su diálogo, desde el que se puede elegir otro sitio.
    await app.click(3, 3);
    await set(app, { full: true });
    await menu(app, "file.save");
    const failed = page.getByRole("alertdialog", { name: /^No se pudo guardar/ });
    await expect(failed).toBeVisible();
    expect(await dirty(app)).toBe(true);
    await set(app, { full: false });
    await failed.getByRole("button", { name: "Guardar en otra ubicación…" }).click();
    await expect(nameField(page)).toBeFocused();
    await nameField(page).fill("otro");
    await page.keyboard.press("Enter");
    await expect(dlg).toBeHidden();
    expect(await writes(app)).toContain(`${HOME}/Documents/otro.spritefox`);
    expect(await dirty(app)).toBe(false);
  });

  test("F54-E6 Claude guarda sin preguntar", async ({ app }) => {
    await newSprite(app);
    const said = await app.page.evaluate((path) => (window as any).__spritefox.claude("save_file", { path }).then((r: any) => r.text), `${HOME}/Desktop/c.spritefox`);
    expect(said).toBe(`Guardado en ${HOME}/Desktop/c.spritefox.`);
    expect(await writes(app)).toEqual([`${HOME}/Desktop/c.spritefox`]);
  });
});
