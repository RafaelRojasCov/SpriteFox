//! Modos de fusión, con las fórmulas públicas de «Compositing and Blending»
//! del W3C (más suma, resta y división).

use crate::model::BlendMode;
use crate::render::blend_over;

/// Pone `src` sobre `dst` con un modo y una opacidad extra (0..=255).
#[inline]
pub fn blend(dst: &mut [u8], src: &[u8], opacity: u32, mode: BlendMode) {
    // Donde no hay nada debajo no hay con qué mezclar.
    if mode == BlendMode::Normal || dst[3] == 0 {
        return blend_over(dst, src, opacity);
    }
    if src[3] as u32 * opacity / 255 == 0 {
        return;
    }
    let unit = |p: &[u8]| [p[0] as f32 / 255.0, p[1] as f32 / 255.0, p[2] as f32 / 255.0];
    let (cb, cs, ab) = (unit(dst), unit(src), dst[3] as f32 / 255.0);
    let b = mixed(mode, cb, cs);
    let mut c = [0, 0, 0, src[3]];
    for i in 0..3 {
        c[i] = (((1.0 - ab) * cs[i] + ab * b[i]).clamp(0.0, 1.0) * 255.0).round() as u8;
    }
    blend_over(dst, &c, opacity);
}

type Rgb = [f32; 3];

fn mixed(mode: BlendMode, cb: Rgb, cs: Rgb) -> Rgb {
    use BlendMode::*;
    match mode {
        Hue => set_lum(set_sat(cs, sat(cb)), lum(cb)),
        Saturation => set_lum(set_sat(cb, sat(cs)), lum(cb)),
        Color => set_lum(cs, lum(cb)),
        Luminosity => set_lum(cb, lum(cs)),
        _ => [0, 1, 2].map(|i| channel(mode, cb[i], cs[i])),
    }
}

/// Un canal: `b` es lo de debajo y `s` la capa, de 0 a 1.
fn channel(mode: BlendMode, b: f32, s: f32) -> f32 {
    use BlendMode::*;
    match mode {
        Multiply => b * s,
        Screen => b + s - b * s,
        Overlay => channel(HardLight, s, b),
        Darken => b.min(s),
        Lighten => b.max(s),
        ColorDodge if b <= 0.0 => 0.0,
        ColorDodge if s >= 1.0 => 1.0,
        ColorDodge => (b / (1.0 - s)).min(1.0),
        ColorBurn if b >= 1.0 => 1.0,
        ColorBurn if s <= 0.0 => 0.0,
        ColorBurn => 1.0 - ((1.0 - b) / s).min(1.0),
        HardLight if s <= 0.5 => b * 2.0 * s,
        HardLight => channel(Screen, b, 2.0 * s - 1.0),
        SoftLight if s <= 0.5 => b - (1.0 - 2.0 * s) * b * (1.0 - b),
        SoftLight => {
            let d = if b <= 0.25 { ((16.0 * b - 12.0) * b + 4.0) * b } else { b.sqrt() };
            b + (2.0 * s - 1.0) * (d - b)
        }
        Difference => (b - s).abs(),
        Exclusion => b + s - 2.0 * b * s,
        Addition => (b + s).min(1.0),
        Subtract => (b - s).max(0.0),
        Divide if b <= 0.0 => 0.0,
        Divide if s <= 0.0 => 1.0,
        Divide => (b / s).min(1.0),
        Normal | Hue | Saturation | Color | Luminosity => s,
    }
}

fn lum(c: Rgb) -> f32 {
    0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]
}

fn sat(c: Rgb) -> f32 {
    c[0].max(c[1]).max(c[2]) - c[0].min(c[1]).min(c[2])
}

fn set_lum(c: Rgb, l: f32) -> Rgb {
    let d = l - lum(c);
    let c = c.map(|v| v + d);
    let l = lum(c);
    let (n, x) = (c[0].min(c[1]).min(c[2]), c[0].max(c[1]).max(c[2]));
    if n < 0.0 {
        c.map(|v| l + (v - l) * l / (l - n))
    } else if x > 1.0 {
        c.map(|v| l + (v - l) * (1.0 - l) / (x - l))
    } else {
        c
    }
}

/// El mínimo pasa a 0, el máximo a `s` y el de en medio, en proporción.
fn set_sat(c: Rgb, s: f32) -> Rgb {
    let (n, d) = (c[0].min(c[1]).min(c[2]), sat(c));
    if d <= 0.0 {
        return [0.0; 3];
    }
    c.map(|v| (v - n) * s / d)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn over(dst: [u8; 4], src: [u8; 4], mode: BlendMode) -> [u8; 4] {
        let mut d = dst;
        blend(&mut d, &src, 255, mode);
        d
    }

    #[test]
    fn every_mode_gives_its_known_colour() {
        use BlendMode::*;
        let (b, s) = ([200, 100, 50, 255], [100, 200, 0, 255]);
        for (mode, want) in [
            (Normal, [100, 200, 0]),
            (Multiply, [78, 78, 0]),
            (Screen, [222, 222, 50]),
            (Overlay, [188, 157, 0]),
            (Darken, [100, 100, 0]),
            (Lighten, [200, 200, 50]),
            (ColorDodge, [255, 255, 50]),
            (ColorBurn, [115, 57, 0]),
            (HardLight, [157, 188, 0]),
            (Difference, [100, 100, 50]),
            (Exclusion, [143, 143, 50]),
            (Addition, [255, 255, 50]),
            (Subtract, [100, 0, 50]),
            (Divide, [255, 128, 255]),
        ] {
            let got = over(b, s, mode);
            for i in 0..3 {
                assert!(got[i].abs_diff(want[i]) <= 1, "{mode:?}: {got:?} y se esperaba {want:?}");
            }
            assert_eq!(got[3], 255);
        }
        // Los de tono y luz: la luminosidad de quien toca.
        let l = |c: [u8; 4]| lum([c[0] as f32, c[1] as f32, c[2] as f32]);
        for mode in [Hue, Saturation, Color] {
            assert!((l(over(b, s, mode)) - l(b)).abs() < 2.0, "{mode:?}");
        }
        assert!((l(over(b, s, Luminosity)) - l(s)).abs() < 2.0);
        // Un gris no tiene tono ni saturación que dar.
        let g = over(b, [128, 128, 128, 255], Saturation);
        assert!(g[0] == g[1] && g[1] == g[2]);
        // Blanco y negro, los extremos.
        assert_eq!(over(b, [255; 4], Multiply), b);
        assert_eq!(over(b, [0, 0, 0, 255], Screen), b);
        assert_eq!(over(b, [128, 128, 128, 255], SoftLight)[0].abs_diff(200), 0);
    }

    #[test]
    fn nothing_below_means_normal_and_opacity_counts() {
        assert_eq!(over([0; 4], [9, 8, 7, 200], BlendMode::Multiply), [9, 8, 7, 200]);
        let mut d = [200, 200, 200, 255];
        blend(&mut d, &[0, 0, 0, 255], 128, BlendMode::Multiply);
        assert!(d[0].abs_diff(100) <= 1);
        blend(&mut d, &[0, 0, 0, 255], 0, BlendMode::Multiply);
        assert!(d[0].abs_diff(100) <= 1);
    }
}
