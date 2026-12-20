/** Comandos de los mapas de normales. Van en el registro con los demás; aquí solo se definen. */
import { activeDoc, useApp } from "../state/store";
import { baseLayer, clearNormals, hasMaps, importNormals, invertNormalsY, toggleNormalView } from "../state/normals";
import type { Command } from "./registry";

const drawable = () => {
  const d = activeDoc();
  const l = d?.meta.layers.find((x) => x.id === d.layer);
  return !!l && (l.kind === "image" || l.kind === "tilemap");
};
const withMap = () => {
  const d = activeDoc();
  return !!d && d.meta.layers.some((l) => l.normal_of === baseLayer(d));
};

export const normalCommands: Command[] = [
  { id: "layer.normalsCreate", label: "Crear mapa de normales…", group: "Capa", run: () => useApp.setState({ dialog: { kind: "normals" } }), enabled: drawable, needs: "elige una capa de imagen" },
  { id: "layer.normalsImport", label: "Importar mapa de normales…", group: "Capa", run: () => void importNormals(), enabled: drawable, needs: "elige una capa de imagen" },
  { id: "view.normals", label: "Ver normales (o volver al dibujo)", group: "Capa", run: toggleNormalView, enabled: () => hasMaps(activeDoc()), needs: "crea antes un mapa de normales" },
  { id: "layer.normalsInvertY", label: "Invertir Y del mapa (OpenGL ↔ DirectX)", group: "Capa", run: invertNormalsY, enabled: withMap, needs: "la capa necesita un mapa de normales" },
  { id: "layer.normalsClear", label: "Borrar mapa de normales", group: "Capa", run: clearNormals, enabled: withMap, needs: "la capa necesita un mapa de normales" },
];
