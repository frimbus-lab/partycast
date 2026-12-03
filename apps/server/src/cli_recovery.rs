//! `partycast-server recovery-link create` (ADR 0034): a recovery link the
//! host makes, for a member who lost every device, a lone owner included.

use clap::{Args, Subcommand};
use partycast_server::{Config, HostRecoveryLink};

#[derive(Debug, Subcommand)]
pub enum RecoveryLinkCommand {
    /// Create a recovery link for a member and print it. It revokes the
    /// member's earlier unused link.
    Create(RecoveryLinkArgs),
}

#[derive(Debug, Args)]
pub struct RecoveryLinkArgs {
    /// The member's id, as the audit log and `GET /api/v1/members` show it.
    #[arg(long, value_parser = clap::value_parser!(u64).range(1..))]
    member: u64,
    /// How long it stays valid, such as `30m`, `24h` or `7d`; at most 7 days.
    #[arg(long, default_value = "24h", value_parser = parse_lifetime)]
    expires: u64,
    /// Keep the member's other devices signed in when the link is used. By
    /// default they are signed out: the member is taken to have lost them.
    #[arg(long)]
    keep_devices: bool,
}

pub async fn run(config: &Config, command: RecoveryLinkCommand) -> anyhow::Result<()> {
    let RecoveryLinkCommand::Create(args) = command;
    let link = HostRecoveryLink {
        member_id: args.member,
        lifetime: args.expires,
        sign_out_devices: !args.keep_devices,
    };
    println!("{}", partycast_server::recovery_link(config, link).await?);
    Ok(())
}

/// Seconds in `text`, a number followed by `m`, `h` or `d`, from 1 minute
/// to 7 days.
fn parse_lifetime(text: &str) -> Result<u64, String> {
    const MAX: u64 = 7 * 86_400;
    let invalid = || format!("`{text}` is not a lifetime like 30m, 24h or 7d");
    let unit = match text.chars().last() {
        Some('m') => 60,
        Some('h') => 3600,
        Some('d') => 86_400,
        _ => return Err(invalid()),
    };
    let number: u64 = text[..text.len() - 1].parse().map_err(|_| invalid())?;
    let seconds = number.saturating_mul(unit);
    if !(60..=MAX).contains(&seconds) {
        return Err("a recovery link lasts 1 minute to 7 days".into());
    }
    Ok(seconds)
}

#[cfg(test)]
mod tests {
    use super::parse_lifetime;

    #[test]
    fn lifetimes_are_minutes_hours_or_days_up_to_a_week() {
        assert_eq!(parse_lifetime("30m"), Ok(1800));
        assert_eq!(parse_lifetime("24h"), Ok(86_400));
        assert_eq!(parse_lifetime("7d"), Ok(604_800));
        for wrong in ["8d", "0h", "never", "h", "12", "1.5h", "-1d"] {
            assert!(parse_lifetime(wrong).is_err(), "{wrong}");
        }
    }
}
