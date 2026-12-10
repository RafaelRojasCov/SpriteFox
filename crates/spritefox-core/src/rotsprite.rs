//! Girar pixel art sin dientes: se amplía ×8 con Scale2x (que redondea las
//! diagonales sin inventar colores) y el giro toma de ahí cada píxel. Es el
//! método que se conoce como RotSprite.

use crate::model::Image;

/// Píxeles de las imágenes ampliadas de una vez, como mucho (64 MB).
pub const BUDGET: usize = 1 << 24;

/// Una imagen ampliada. Cada píxel es su RGBA; lo transparente es siempre 0.
pub struct Big {
    pub w: u32,
    pub h: u32,
    data: Vec<u32>,
}

impl Big {
    pub fn get(&self, x: u32, y: u32) -> [u8; 4] {
        self.data[(y * self.w + x) as usize].to_le_bytes()
    }
}

/// Amplía ×8, o ×4 o ×2 si no cabe en `budget` píxeles; None si ni así.
pub fn enlarge(src: &Image, budget: usize) -> Option<Big> {
    let area = src.width as usize * src.height as usize;
    let steps = (1..=3).rev().find(|s| area << (2 * s) <= budget)?;
    let data = src.data.chunks_exact(4).map(|p| if p[3] == 0 { 0 } else { u32::from_le_bytes([p[0], p[1], p[2], p[3]]) }).collect();
    let mut b = Big { w: src.width, h: src.height, data };
    for _ in 0..steps {
        b = scale2x(&b);
    }
    Some(b)
}

/// Cada píxel pasa a 2×2; una esquina toma el color de sus dos vecinos si son
/// iguales y ahí pasa un borde (salvo si eso partiera una línea en dos). Fuera de la imagen es transparente.
fn scale2x(b: &Big) -> Big {
    let (w, h) = (b.w as usize, b.h as usize);
    let mut data = vec![0u32; w * h * 4];
    for y in 0..h {
        for x in 0..w {
            let e = b.data[y * w + x];
            let at = |dx: isize, dy: isize| match (x.checked_add_signed(dx), y.checked_add_signed(dy)) {
                (Some(x), Some(y)) if x < w && y < h => b.data[y * w + x],
                _ => 0,
            };
            let (up, down, left, right) = (at(0, -1), at(0, 1), at(-1, 0), at(1, 0));
            let mut q = [e; 4];
            if up != down && left != right {
                for (i, (a, c, dx, dy)) in [(left, up, -1, -1), (right, up, 1, -1), (left, down, -1, 1), (right, down, 1, 1)].into_iter().enumerate() {
                    // Dos trozos que solo se tocan por esta esquina siguen unidos.
                    if a == c && !(a == 0 && at(dx, dy) == e) {
                        q[i] = a;
                    }
                }
            }
            let i = y * 2 * w * 2 + x * 2;
            data[i..i + 2].copy_from_slice(&q[..2]);
            data[i + w * 2..i + w * 2 + 2].copy_from_slice(&q[2..]);
        }
    }
    Big { w: b.w * 2, h: b.h * 2, data }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enlarging_keeps_the_colors_and_rounds_diagonals() {
        // Un escalón: la mitad de abajo a la izquierda, rojo.
        let red = [200, 0, 0, 255];
        let img = Image::from_fn_rgba(4, 4, |x, y| if x <= y { red } else { [9, 9, 9, 0] });
        let b = enlarge(&img, BUDGET).unwrap();
        assert_eq!((b.w, b.h), (32, 32));
        let mut colors: Vec<_> = b.data.iter().map(|p| p.to_le_bytes()).collect();
        colors.sort();
        colors.dedup();
        assert_eq!(colors, vec![[0; 4], red]);
        // El rincón de un escalón queda a medio llenar, no en ángulo recto.
        assert_eq!((b.get(15, 15), b.get(9, 8), b.get(8, 7)), (red, red, red));
        assert_eq!(b.get(31, 0), [0; 4]);
        // Con menos sitio, menos aumento; sin sitio, nada.
        assert_eq!(enlarge(&img, 16 * 16).unwrap().w, 16);
        assert!(enlarge(&img, 63).is_none());
    }
}
