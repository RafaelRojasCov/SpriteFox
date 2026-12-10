/**
 * Paletas incluidas. Son los colores que podían mostrar máquinas antiguas
 * (datos técnicos, no obra de nadie) y un par calculadas.
 */
const hex = (s: string) => s.split(" ").map((c) => `#${c}`);
const two = (n: number) => n.toString(16).padStart(2, "0");

export const PALETTES: { name: string; about: string; colors: string[] }[] = [
  { name: "Blanco y negro", about: "1 bit", colors: hex("000000 ffffff") },
  { name: "Grises", about: "16 pasos", colors: Array.from({ length: 16 }, (_, i) => `#${two(i * 17).repeat(3)}`) },
  { name: "Game Boy", about: "4 verdes", colors: hex("0f380f 306230 8bac0f 9bbc0f") },
  {
    name: "ZX Spectrum", about: "15 colores",
    colors: hex("000000 0000d7 d70000 d700d7 00d700 00d7d7 d7d700 d7d7d7 0000ff ff0000 ff00ff 00ff00 00ffff ffff00 ffffff"),
  },
  {
    name: "Commodore 64", about: "16 colores",
    colors: hex("000000 ffffff 68372b 70a4b2 6f3d86 588d43 352879 b8c76f 6f4f25 433900 9a6759 444444 6c6c6c 9ad284 6c5eb5 959595"),
  },
  {
    name: "MSX", about: "15 colores",
    colors: hex("000000 3eb849 74d07d 5955e0 8076f1 b95e51 65dbef db6559 ff897d ccc35e ded087 3aa241 b766b5 cccccc ffffff"),
  },
  {
    name: "PC (CGA y EGA)", about: "16 colores",
    colors: hex("000000 0000aa 00aa00 00aaaa aa0000 aa00aa aa5500 aaaaaa 555555 5555ff 55ff55 55ffff ff5555 ff55ff ffff55 ffffff"),
  },
  {
    name: "Web", about: "216 colores",
    colors: Array.from({ length: 216 }, (_, i) => `#${[Math.floor(i / 36), Math.floor(i / 6) % 6, i % 6].map((n) => two(n * 51)).join("")}`),
  },
];
