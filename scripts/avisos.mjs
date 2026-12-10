// Reúne las licencias de todo lo que SpriteFox lleva dentro (crates y paquetes
// npm) en target/avisos/AVISOS-DE-TERCEROS.txt. Tauri lo ejecuta antes de
// empaquetar y lo mete en la app: casi todas piden que su aviso la acompañe.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "target/avisos/AVISOS-DE-TERCEROS.txt");
const LEGAL = /^(un)?licen[sc]e|^copying|^notice|^copyright/i;

function legalTexts(dir) {
  return readdirSync(dir)
    .filter((f) => LEGAL.test(f) && statSync(join(dir, f)).isFile())
    .sort()
    .map((f) => readFileSync(join(dir, f), "utf8").trim());
}

/** Los crates que acaban en la app o en el wasm: ni los de compilar ni los de probar. */
function crates() {
  const platforms = ["aarch64-apple-darwin", "x86_64-apple-darwin", "wasm32-unknown-unknown"];
  const args = ["metadata", "--format-version", "1", "--locked", ...platforms.flatMap((p) => ["--filter-platform", p])];
  const meta = JSON.parse(execFileSync("cargo", args, { cwd: ROOT, maxBuffer: 1 << 28, encoding: "utf8" }));
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const seen = new Set();
  const queue = [...meta.workspace_members];
  while (queue.length) {
    const id = queue.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null)) queue.push(d.pkg);
  }
  return meta.packages
    .filter((p) => seen.has(p.id) && p.source)
    .map((p) => ({
      name: p.name,
      version: p.version,
      license: p.license ?? "ver su archivo de licencia",
      url: p.repository ?? `https://crates.io/crates/${p.name}`,
      authors: p.authors.join(", "),
      source: `https://crates.io/crates/${p.name}/${p.version}`,
      texts: legalTexts(dirname(p.manifest_path)),
    }));
}

function npmPackages() {
  const lock = JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8")).packages;
  return Object.entries(lock)
    .filter(([path, p]) => path && !p.dev && existsSync(join(ROOT, path)))
    .map(([path, p]) => {
      const name = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
      const pkg = JSON.parse(readFileSync(join(ROOT, path, "package.json"), "utf8"));
      const author = typeof pkg.author === "string" ? pkg.author : (pkg.author?.name ?? "");
      const source = `https://www.npmjs.com/package/${name}/v/${p.version}`;
      return { name, version: p.version, license: p.license ?? pkg.license, url: source, authors: author, source, texts: legalTexts(join(ROOT, path)) };
    });
}

const all = [...crates(), ...npmPackages()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

// Muchos textos son idénticos: cada uno se escribe una vez y se cita por número.
const texts = [];
const entry = (p) => {
  const refs = p.texts.map((t) => {
    let i = texts.indexOf(t);
    if (i < 0) i = texts.push(t) - 1;
    return i + 1;
  });
  return [
    `${p.name} ${p.version}`,
    `  Licencia: ${p.license}`,
    p.authors && `  Autoría: ${p.authors}`,
    `  Código fuente: ${p.source}${p.url !== p.source ? ` (${p.url})` : ""}`,
    refs.length ? `  Texto: ${refs.map((n) => `[${n}]`).join(" ")}` : `  Texto: el paquete no incluye archivo de licencia; rige la indicada arriba.`,
  ]
    .filter(Boolean)
    .join("\n");
};
const list = all.map(entry).join("\n\n");
const rule = "=".repeat(72);
const body = [
  "AVISOS DE TERCEROS",
  "",
  "SpriteFox incluye estos componentes de código abierto. Cada uno conserva",
  "su licencia. El código fuente de todos, incluidos los que usan MPL-2.0,",
  "está sin modificar en la dirección que se indica.",
  "",
  list,
  ...texts.map((t, i) => `\n${rule}\n[${i + 1}]\n${rule}\n\n${t}`),
  "",
].join("\n");

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, body);
console.log(`Avisos de terceros: ${all.length} componentes, ${texts.length} textos, ${all.filter((p) => !p.texts.length).length} sin archivo propio.`);
