use proptest::prelude::*;

use super::*;

struct Picture {
    y: Vec<u8>,
    u: Vec<u8>,
    v: Vec<u8>,
}

/// Draws a frame into planes with padded strides, as libwebrtc may allocate.
fn picture(width: usize, height: usize, padding: usize, frame: u64) -> (Picture, usize, usize) {
    let (stride_y, stride_c) = (width + padding, width.div_ceil(2) + padding);
    let chroma_rows = height.div_ceil(2);
    let mut picture = Picture {
        y: vec![0; stride_y * height],
        u: vec![0; stride_c * chroma_rows],
        v: vec![0; stride_c * chroma_rows],
    };
    let mut planes = Planes {
        y: &mut picture.y,
        stride_y,
        u: &mut picture.u,
        stride_u: stride_c,
        v: &mut picture.v,
        stride_v: stride_c,
    };
    draw(&mut planes, width, height, frame);
    (picture, stride_y, stride_c)
}

proptest! {
    #[test]
    fn the_same_frame_is_drawn_the_same(width in 2usize..200, height in 2usize..120, frame in any::<u64>()) {
        let (first, ..) = picture(width, height, 0, frame);
        let (second, ..) = picture(width, height, 0, frame);
        prop_assert_eq!((first.y, first.u, first.v), (second.y, second.u, second.v));
    }

    #[test]
    fn consecutive_frames_differ(width in 16usize..200, height in 16usize..120, frame in 0u64..4000) {
        let (first, ..) = picture(width, height, 0, frame);
        let (second, ..) = picture(width, height, 0, frame + 1);
        prop_assert_ne!(first.y, second.y);
    }

    #[test]
    fn padding_is_never_drawn_on(width in 2usize..120, height in 2usize..60, padding in 1usize..16, frame in any::<u64>()) {
        let (picture, stride_y, stride_c) = picture(width, height, padding, frame);
        for row in picture.y.chunks(stride_y) {
            prop_assert!(row[width..].iter().all(|byte| *byte == 0));
        }
        for row in picture.u.chunks(stride_c).chain(picture.v.chunks(stride_c)) {
            prop_assert!(row[width.div_ceil(2)..].iter().all(|byte| *byte == 0));
        }
    }

    #[test]
    fn luma_stays_in_the_video_range(width in 2usize..120, height in 2usize..60, frame in any::<u64>()) {
        let (picture, ..) = picture(width, height, 0, frame);
        prop_assert!(picture.y.iter().all(|luma| (16..=235).contains(luma)));
    }
}
