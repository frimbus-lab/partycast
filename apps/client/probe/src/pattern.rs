//! A moving test picture of any size and rate, made by the probe. It needs no
//! screen, so CI can share it, and it separates the cost of encoding from the
//! cost of capture.

/// The three planes of an I420 picture and their strides, to draw into.
#[derive(Debug)]
pub struct Planes<'a> {
    pub y: &'a mut [u8],
    pub stride_y: usize,
    pub u: &'a mut [u8],
    pub stride_u: usize,
    pub v: &'a mut [u8],
    pub stride_v: usize,
}

/// Draws frame number `frame` of the pattern, `width` by `height`: a textured
/// picture that scrolls by four pixels a frame, so every part of it moves as in
/// a game, with a light bar sweeping across. Rows past the planes are skipped.
pub fn draw(planes: &mut Planes<'_>, width: usize, height: usize, frame: u64) {
    let shift = usize::try_from(frame % 4096).unwrap_or(0);
    draw_luma(planes, width, height, shift);
    let (half_width, half_height) = (width.div_ceil(2), height.div_ceil(2));
    let rows_u = planes
        .u
        .chunks_mut(planes.stride_u.max(1))
        .take(half_height);
    for line in rows_u {
        for (column, pixel) in line.iter_mut().take(half_width).enumerate() {
            *pixel = low_byte(column + shift);
        }
    }
    let rows_v = planes
        .v
        .chunks_mut(planes.stride_v.max(1))
        .take(half_height);
    for (row, line) in rows_v.enumerate() {
        for pixel in line.iter_mut().take(half_width) {
            *pixel = low_byte(row + shift);
        }
    }
}

/// The brightness plane: the scrolling texture and the bar, kept inside the
/// video range of 16 to 235.
fn draw_luma(planes: &mut Planes<'_>, width: usize, height: usize, shift: usize) {
    let bar = shift * 8 % width.max(1);
    // A thirty-second of the picture wide, so it never covers all of it.
    let bar_half_width = (width / 64).max(1);
    let rows = planes.y.chunks_mut(planes.stride_y.max(1)).take(height);
    for (row, line) in rows.enumerate() {
        for (column, pixel) in line.iter_mut().take(width).enumerate() {
            let texture = low_byte((column + shift * 4) ^ row) / 2 + 40;
            *pixel = if column.abs_diff(bar) < bar_half_width {
                235
            } else {
                texture
            };
        }
    }
}

fn low_byte(value: usize) -> u8 {
    u8::try_from(value & 0xff).unwrap_or(0)
}

#[cfg(feature = "sdk")]
pub use running::PatternSource;

#[cfg(feature = "sdk")]
mod running;

#[cfg(test)]
mod tests;
