# Movimiento con curvas

Un movimiento dice cómo se mueve el sprite en el tiempo: posición, giro, escala y opacidad, cada una con su curva. Se guardan en el `.spritefox` (varios por documento), se editan en el panel **Movimiento** (Frame ▸ Movimiento…) y se llevan a Godot 4, a Unity, a JSON o se cuecen en frames.

## Unidades

| Propiedad | Unidad |
|---|---|
| Tiempo | segundos |
| `x`, `y` | píxeles del sprite; **Y hacia arriba** |
| `rotation` | grados, **en sentido horario** |
| `scale_x`, `scale_y` | factor (1 = tamaño normal) |
| `opacity` | de 0 a 1 |
| Tangentes | pendiente, unidades por segundo |

Los valores son relativos al sprite en reposo: `y = 20` es 20 píxeles más arriba de donde está.

## Curvas

Cada clave tiene tiempo `t`, valor `v`, tangente de entrada `in` y de salida `out`. Entre dos claves la curva es una Hermite cúbica, la misma que usan Unity y Godot:

```
s = (t - t0) / h          h = t1 - t0
v = (2s³ - 3s² + 1)·v0 + (s³ - 2s² + s)·h·out0 + (-2s³ + 3s²)·v1 + (s³ - s²)·h·in1
```

El modo de la clave dice cómo sale hacia la siguiente: `free` (con las tangentes), `linear` (en recta) o `constant` (se queda quieta y salta). Antes de la primera clave y después de la última, el valor se mantiene.

## JSON

El archivo exportado tiene `format`, `units` y `motion`. `motion` es lo mismo que se guarda en el proyecto:

```json
{
  "format": "spritefox-motion/1",
  "motion": {
    "id": "…", "name": "Saltar", "duration": 0.8, "loop": false, "pivot": [0.5, 1.0],
    "tracks": [
      { "prop": "y", "keys": [
        { "t": 0.0,  "v": 0.0,  "in": 0.0,   "out": 0.0 },
        { "t": 0.08, "v": 0.0,  "in": 0.0,   "out": 312.5 },
        { "t": 0.4,  "v": 50.0, "in": 0.0,   "out": 0.0 }
      ] }
    ]
  }
}
```

`pivot` es el punto de giro y escala como fracción del sprite (0,0 arriba a la izquierda; 0.5,1 los pies; 0.5,0.5 el centro). `mode` solo aparece si no es `free`.

## Godot 4

`Movimiento.tres` es un recurso `Animation` con una pista Bézier por propiedad: `position:x`, `position:y`, `rotation` (radianes), `scale:x`, `scale:y` y `modulate:a`. Las asas están a un tercio del tramo, así que la curva sale idéntica a la del editor. Y se invierte (Godot tiene Y hacia abajo).

Para usarlo: crea un `AnimationPlayer`, añade una `AnimationLibrary` y arrastra el `.tres`. Las rutas son relativas al nodo raíz del reproductor (`.`); si el sprite es hijo de él, escribe su nombre en el campo **Nodo** al exportar (por ejemplo `Sprite2D`). **Origen** es la posición del nodo en reposo y se suma a X e Y. El pivote de giro y escala es el origen del nodo: coloca el `Sprite2D` con su `offset` para que ese punto sea el pivote elegido. Si ya había un `.tres` con ese nombre, se conserva su `uid`.

Un tramo constante se hace con una clave extra una milésima de segundo antes del salto.

## Unity

`Movimiento.anim` es un `AnimationClip` en YAML con `m_PositionCurves`, `m_EulerCurves` (giro en Z, antihorario: el signo se invierte), `m_ScaleCurves` y, para la opacidad, `m_FloatCurves` sobre `m_Color.a` de un `SpriteRenderer`. Y hacia arriba. Las posiciones se dividen entre los **píxeles por unidad** del sprite (100 por defecto; 16 o 32 son habituales en pixel art; usa el mismo valor que la importación de la imagen). Las tangentes van como `inSlope`/`outSlope`; un tramo constante usa pendiente infinita.

Junto al `.anim` se guarda su `.meta` con un `guid` que sale del identificador del movimiento: no cambia entre exportaciones, así que Unity sigue reconociendo el archivo y no rompe las referencias del Animator. Si ya había un `.meta`, se conserva el suyo.

Pon el `.anim` en una carpeta de `Assets`, arrástralo al objeto con el `Animator` y el `SpriteRenderer`.

## Convertir en frames

Cuece el movimiento en frames nuevos del sprite: frames por segundo × duración, en una capa nueva «Movimiento: …» con una etiqueta con su nombre. Parte del frame que elijas, redondea la posición a píxel entero, amplía el lienzo lo que haga falta y, al girar, usa el giro suavizado que no deja dientes. Es un solo paso de deshacer.

## Ajustes

Saltar, Rebotar, Flotar, Temblar, Golpe y retroceso, Embestida, Caída, Aparecer con rebote, Desvanecer, Girar, Latido y Péndulo. Son puntos de partida: se convierten en claves normales, que se editan igual que las demás. El salto sigue una parábola exacta y cada rebote pierde la mitad de su altura.
