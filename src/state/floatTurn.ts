/** Método de giro de la transformación libre que no es «Rápido» ni RotSprite. */
export type FloatTurn = "shear" | "dominant" | "edges" | null;

let turn: FloatTurn = null;

export const floatTurn = () => turn;
export const setFloatTurn = (t: FloatTurn) => {
  turn = t;
};
