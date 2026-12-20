/** Bytes ↔ base64 e imágenes: la respuesta de una IA se trata como dato no fiable. */

export const toB64 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
export const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const isPng = (b: Uint8Array) => b.length > 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v);

/** Tope de la imagen que se acepta (bytes) y de su lado (px). */
export const MAX_BYTES = 24 << 20;
export const MAX_SIDE = 8192;

/** PNG, venga como venga (JPEG o WebP también se aceptan y se pasan a PNG). */
export async function toPng(bytes: Uint8Array, mime: string): Promise<Uint8Array> {
  if (bytes.length > MAX_BYTES) throw new Error("La imagen que devolvió el proveedor es demasiado grande y se descartó.");
  if (isPng(bytes)) return bytes;
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime })).catch(() => null);
  if (!bmp || bmp.width > MAX_SIDE || bmp.height > MAX_SIDE) throw new Error("El proveedor no devolvió una imagen válida. No se cambió nada.");
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  c.getContext("2d")!.drawImage(bmp, 0, 0);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
  if (!blob) throw new Error("No se pudo convertir la imagen. No se cambió nada.");
  return new Uint8Array(await blob.arrayBuffer());
}

/** Amplía una PNG pequeña (vecino más cercano) hasta que su lado menor mida `min`: los modelos la entienden mejor. */
export async function upscalePng(png: Uint8Array, min = 512): Promise<Uint8Array> {
  const bmp = await createImageBitmap(new Blob([png as BlobPart], { type: "image/png" }));
  const k = Math.max(1, Math.ceil(min / Math.min(bmp.width, bmp.height)));
  if (k === 1) return png;
  const c = document.createElement("canvas");
  c.width = bmp.width * k;
  c.height = bmp.height * k;
  const g = c.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  g.drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : png;
}
