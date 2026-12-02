//! The helper's command line: `partycast-capture --window <handle> --app-pid <pid>`.
//! The app passes the handle of the window the person chose in its own picker, never
//! anything the renderer said, and its own process id, so the helper refuses to capture
//! PartyCast's voice.

use crate::failure::Failure;

/// What to capture: the process tree behind `window`, unless it holds `app_pid`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Target {
    /// The window's handle (`HWND`), as Electron's source id carries it, in decimal.
    pub window: u64,
    /// The PartyCast main process.
    pub app_pid: u32,
}

/// Parses the arguments after the program's name; anything else is `BadArguments`.
pub fn parse<I, S>(args: I) -> Result<Target, Failure>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut window = None;
    let mut app_pid = None;
    let mut args = args.into_iter();
    while let Some(flag) = args.next() {
        let value = args.next().ok_or(Failure::BadArguments)?;
        let value = value.as_ref();
        match flag.as_ref() {
            "--window" if window.is_none() => window = Some(number(value)?),
            "--app-pid" if app_pid.is_none() => app_pid = Some(number(value)?),
            _ => return Err(Failure::BadArguments),
        }
    }
    match (window, app_pid) {
        (Some(window), Some(app_pid)) if window != 0 && app_pid != 0 => {
            Ok(Target { window, app_pid })
        }
        _ => Err(Failure::BadArguments),
    }
}

/// A plain decimal number of at most 20 digits, without sign or leading zeros.
fn number<T: std::str::FromStr>(value: &str) -> Result<T, Failure> {
    let plain = !value.is_empty()
        && value.len() <= 20
        && value.bytes().all(|byte| byte.is_ascii_digit())
        && (value == "0" || !value.starts_with('0'));
    if !plain {
        return Err(Failure::BadArguments);
    }
    value.parse().map_err(|_| Failure::BadArguments)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_window_and_the_app() {
        let target = parse(["--window", "656170", "--app-pid", "4242"]);
        assert_eq!(
            target,
            Ok(Target {
                window: 656_170,
                app_pid: 4242
            })
        );
        let swapped = parse(["--app-pid", "4242", "--window", "656170"]);
        assert_eq!(swapped, target);
    }

    #[test]
    fn refuses_anything_else() {
        for args in [
            &[][..],
            &["--window", "1"],
            &["--window", "1", "--app-pid"],
            &["--window", "1", "--app-pid", "2", "--pid", "3"],
            &["--window", "1", "--window", "2", "--app-pid", "3"],
            &["--window", "0", "--app-pid", "3"],
            &["--window", "01", "--app-pid", "3"],
            &["--window", "-1", "--app-pid", "3"],
            &["--window", "+1", "--app-pid", "3"],
            &["--window", "1", "--app-pid", "4294967296"],
            &["--window", "99999999999999999999", "--app-pid", "3"],
        ] {
            assert_eq!(
                parse(args.iter().copied()),
                Err(Failure::BadArguments),
                "{args:?}"
            );
        }
    }
}
