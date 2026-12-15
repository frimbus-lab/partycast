use proptest::prelude::*;

use super::*;

fn size(width: u32, height: u32) -> Size {
    Size { width, height }
}

#[test]
fn fits_the_shapes_the_media_policy_names() {
    // docs/architecture.md: an ultrawide screen sends 1920×804, a portrait one
    // 608×1080, and a Full HD one is sent as it is.
    assert_eq!(fit_within(size(3440, 1440), SHARE_BOX), size(1920, 804));
    assert_eq!(fit_within(size(1080, 1920), SHARE_BOX), size(608, 1080));
    assert_eq!(fit_within(size(1920, 1080), SHARE_BOX), size(1920, 1080));
    assert_eq!(fit_within(size(3840, 2160), SHARE_BOX), size(1920, 1080));
}

#[test]
fn the_presets_are_those_of_the_policy() {
    for bitrate in SHARE_PRESETS_BPS {
        let settings = ShareSettings::partycast(bitrate);
        assert_eq!(settings.validate(), Ok(settings));
    }
}

#[test]
fn refuses_each_setting_out_of_range() {
    let good = ShareSettings::partycast(SHARE_PRESETS_BPS[1]);
    let odd = ShareSettings {
        size: size(1921, 1080),
        ..good
    };
    assert_eq!(odd.validate(), Err(SettingsError::Width(1921)));
    let flat = ShareSettings {
        size: size(1920, 8),
        ..good
    };
    assert_eq!(flat.validate(), Err(SettingsError::Height(8)));
    let still = ShareSettings { fps: 0, ..good };
    assert_eq!(still.validate(), Err(SettingsError::Fps(0)));
    let slow = ShareSettings {
        max_bitrate: 99_999,
        ..good
    };
    assert_eq!(slow.validate(), Err(SettingsError::Bitrate(99_999)));
}

fn codec() -> impl Strategy<Value = VideoCodec> {
    prop_oneof![
        Just(VideoCodec::H264),
        Just(VideoCodec::Vp8),
        Just(VideoCodec::Vp9),
        Just(VideoCodec::Av1),
    ]
}

fn encoder() -> impl Strategy<Value = EncoderPreference> {
    prop_oneof![
        Just(EncoderPreference::Auto),
        Just(EncoderPreference::Software),
        Just(EncoderPreference::Hardware),
    ]
}

proptest! {
    #[test]
    fn a_fitted_size_is_even_inside_the_box_and_never_larger(
        sw in 2..20_000u32, sh in 2..20_000u32, bw in 2..8_000u32, bh in 2..8_000u32,
    ) {
        let fitted = fit_within(size(sw, sh), size(bw, bh));
        prop_assert_eq!(fitted.width % 2, 0);
        prop_assert_eq!(fitted.height % 2, 0);
        prop_assert!(fitted.width <= bw.max(2) && fitted.height <= bh.max(2));
        prop_assert!(fitted.width <= sw.max(2) && fitted.height <= sh.max(2));
    }

    #[test]
    fn a_fitted_size_keeps_the_shape(
        sw in 64..20_000u32, sh in 64..20_000u32, bw in 64..8_000u32, bh in 64..8_000u32,
    ) {
        let fitted = fit_within(size(sw, sh), size(bw, bh));
        // Rounding to whole, even pixels moves each side by under two pixels.
        let drift = (i128::from(fitted.width) * i128::from(sh)
            - i128::from(fitted.height) * i128::from(sw)).abs();
        prop_assert!(drift <= 2 * (i128::from(sw) + i128::from(sh)), "{fitted:?}");
    }

    #[test]
    fn a_fitted_size_touches_the_box_or_is_the_source(
        sw in 2..20_000u32, sh in 2..20_000u32, bw in 2..8_000u32, bh in 2..8_000u32,
    ) {
        let fitted = fit_within(size(sw, sh), size(bw, bh));
        let touches = fitted.width + 1 >= bw || fitted.height + 1 >= bh;
        let source = fitted.width + 1 >= sw && fitted.height + 1 >= sh;
        prop_assert!(touches || source, "{fitted:?}");
    }

    #[test]
    fn valid_settings_are_exactly_the_documented_ranges(
        width in 0..9_000u32, height in 0..5_000u32, fps in 0..300u32,
        bitrate in 0..200_000_000u64, codec in codec(), encoder in encoder(),
    ) {
        let settings = ShareSettings {
            size: size(width, height), fps, max_bitrate: bitrate, codec, encoder,
        };
        let expected = (16..=7680).contains(&width) && width % 2 == 0
            && (16..=4320).contains(&height) && height % 2 == 0
            && (1..=240).contains(&fps)
            && (100_000..=100_000_000).contains(&bitrate);
        prop_assert_eq!(settings.validate().is_ok(), expected);
    }

    #[test]
    fn codec_and_encoder_names_read_back(codec in codec(), encoder in encoder()) {
        prop_assert_eq!(codec.to_string().parse::<VideoCodec>(), Ok(codec));
        prop_assert_eq!(codec.to_string().to_uppercase().parse::<VideoCodec>(), Ok(codec));
        prop_assert_eq!(encoder.to_string().parse::<EncoderPreference>(), Ok(encoder));
    }

    #[test]
    fn other_names_are_refused(name in "[a-z0-9]{0,8}") {
        let known = ["h264", "vp8", "vp9", "av1"].contains(&name.as_str());
        prop_assert_eq!(name.parse::<VideoCodec>().is_ok(), known);
    }
}
