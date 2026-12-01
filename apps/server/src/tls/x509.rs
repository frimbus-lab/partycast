//! Reads a certificate's validity period from its DER encoding (RFC 5280
//! §4.1), which is all the server needs to know about a certificate: when to
//! renew it, and what `doctor` reports. A small reader rather than a full
//! X.509 parser.

/// The certificate's `notBefore` and `notAfter`, as Unix seconds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Validity {
    pub not_before: i64,
    pub not_after: i64,
}

/// Reads the validity of a DER certificate, or `None` if it is not one.
pub fn validity(der: &[u8]) -> Option<Validity> {
    let (certificate, _) = element(der, SEQUENCE)?;
    let (mut tbs, _) = element(certificate, SEQUENCE)?;
    // An explicit `[0]` version comes first in v2 and v3 certificates.
    if tbs.first() == Some(&0xa0) {
        tbs = element(tbs, 0xa0)?.1;
    }
    // serialNumber, signature, issuer, then validity.
    let rest = skip(tbs, 3)?;
    let (validity, _) = element(rest, SEQUENCE)?;
    let (not_before, rest) = time(validity)?;
    let (not_after, _) = time(rest)?;
    Some(Validity {
        not_before,
        not_after,
    })
}

const SEQUENCE: u8 = 0x30;
const UTC_TIME: u8 = 0x17;
const GENERALIZED_TIME: u8 = 0x18;

/// The contents of the element at the start of `input`, which must have
/// tag `tag`, and what follows it.
fn element(input: &[u8], tag: u8) -> Option<(&[u8], &[u8])> {
    let (found, contents, rest) = any_element(input)?;
    (found == tag).then_some((contents, rest))
}

/// Tag, contents and remainder of the element at the start of `input`, in
/// DER's definite-length form.
fn any_element(input: &[u8]) -> Option<(u8, &[u8], &[u8])> {
    let (&tag, input) = input.split_first()?;
    let (&first, input) = input.split_first()?;
    let (length, input) = if first < 0x80 {
        (usize::from(first), input)
    } else {
        let count = usize::from(first & 0x7f);
        if count == 0 || count > 4 || input.len() < count {
            return None;
        }
        let (bytes, input) = input.split_at(count);
        let length = bytes
            .iter()
            .fold(0_usize, |length, &byte| (length << 8) | usize::from(byte));
        (length, input)
    };
    (input.len() >= length).then(|| (tag, &input[..length], &input[length..]))
}

/// `input` after its first `count` elements.
fn skip(mut input: &[u8], count: usize) -> Option<&[u8]> {
    for _ in 0..count {
        input = any_element(input)?.2;
    }
    Some(input)
}

/// A `UTCTime` or `GeneralizedTime` at the start of `input`, as Unix seconds.
fn time(input: &[u8]) -> Option<(i64, &[u8])> {
    let (tag, contents, rest) = any_element(input)?;
    let text = std::str::from_utf8(contents).ok()?.strip_suffix('Z')?;
    let (year, text) = match tag {
        // RFC 5280 §4.1.2.5.1: two-digit years 50–99 are 19xx.
        UTC_TIME if text.len() == 12 => {
            let year: i64 = number(&text[..2])?;
            (
                if year >= 50 { 1900 + year } else { 2000 + year },
                &text[2..],
            )
        }
        GENERALIZED_TIME if text.len() == 14 => (number(&text[..4])?, &text[4..]),
        _ => return None,
    };
    let field = |at: usize| number(&text[at..at + 2]);
    let (month, day) = (field(0)?, field(2)?);
    let (hour, minute, second) = (field(4)?, field(6)?, field(8)?);
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || minute > 59 {
        return None;
    }
    let days = days_from_civil(year, month, day);
    Some((days * 86_400 + hour * 3600 + minute * 60 + second, rest))
}

fn number(digits: &str) -> Option<i64> {
    digits
        .bytes()
        .all(|byte| byte.is_ascii_digit())
        .then(|| digits.parse().ok())
        .flatten()
}

/// Days from 1970-01-01 to a proleptic Gregorian date, by Howard Hinnant's
/// `days_from_civil`.
pub fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let year_of_era = year.rem_euclid(400);
    let shifted_month = (month + 9) % 12;
    let day_of_year = (153 * shifted_month + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;
    use rcgen::{CertificateParams, KeyPair};

    use super::*;

    fn certificate(not_before: i64, not_after: i64) -> Vec<u8> {
        let mut params = CertificateParams::new(vec!["chat.example.com".into()]).unwrap();
        params.not_before = rcgen::date_time_ymd(1970, 1, 1) + time_delta(not_before);
        params.not_after = rcgen::date_time_ymd(1970, 1, 1) + time_delta(not_after);
        let key = KeyPair::generate().unwrap();
        params.self_signed(&key).unwrap().der().to_vec()
    }

    fn time_delta(seconds: i64) -> std::time::Duration {
        std::time::Duration::from_secs(u64::try_from(seconds).unwrap())
    }

    #[test]
    fn known_dates() {
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(days_from_civil(2000, 3, 1), 11_017);
        assert_eq!(days_from_civil(2026, 12, 1), 20_788);
    }

    #[test]
    fn rejects_what_is_not_a_certificate() {
        assert_eq!(validity(b""), None);
        assert_eq!(validity(&[0x30, 0x82, 0xff]), None);
        assert_eq!(validity(b"-----BEGIN CERTIFICATE-----"), None);
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(16))]

        // UTCTime before 2050, GeneralizedTime from 2050 (RFC 5280 §4.1.2.5).
        #[test]
        fn reads_what_rcgen_writes(start in 0_i64..2_500_000_000, length in 1_i64..2_000_000_000) {
            let der = certificate(start, start + length);
            prop_assert_eq!(
                validity(&der),
                Some(Validity { not_before: start, not_after: start + length })
            );
        }
    }
}
