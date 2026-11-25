//! Members and the keys they sign in with.

use partycast_protocol::{Member, Role};
use rusqlite::{Connection, OptionalExtension, Row, params};

/// Longest nickname, in Unicode scalar values.
pub const MAX_NICKNAME: usize = 32;

/// The columns [`from_row`] expects, in order.
pub(crate) const COLUMNS: &str = "members.id, members.nickname, members.role, members.joined_at";

/// The member that `public_key` belongs to, if any.
///
/// # Errors
/// Fails on a database error.
pub fn find_by_key(connection: &Connection, public_key: &str) -> rusqlite::Result<Option<Member>> {
    connection
        .query_row(
            &format!(
                "SELECT {COLUMNS} FROM members \
                 JOIN member_keys ON member_keys.member_id = members.id \
                 WHERE member_keys.public_key = ?1"
            ),
            [public_key],
            from_row,
        )
        .optional()
}

/// Creates a member that signs in with `public_key`.
///
/// # Errors
/// Fails on a database error, including when the key already belongs to a member.
pub fn create(
    connection: &Connection,
    nickname: &str,
    role: Role,
    public_key: &str,
    now: i64,
) -> rusqlite::Result<Member> {
    let id: i64 = connection.query_row(
        "INSERT INTO members (nickname, role, joined_at) VALUES (?1, ?2, ?3) RETURNING id",
        params![nickname, role.as_str(), now],
        |row| row.get(0),
    )?;
    connection.execute(
        "INSERT INTO member_keys (public_key, member_id, added_at) VALUES (?1, ?2, ?3)",
        params![public_key, id, now],
    )?;
    Ok(Member {
        id: id.unsigned_abs(),
        nickname: nickname.to_owned(),
        role,
        joined_at: now.unsigned_abs(),
    })
}

/// Maps a row selected with [`COLUMNS`].
pub(crate) fn from_row(row: &Row<'_>) -> rusqlite::Result<Member> {
    let role: String = row.get(2)?;
    Ok(Member {
        id: row.get::<_, i64>(0)?.unsigned_abs(),
        nickname: row.get(1)?,
        role: Role::from_name(&role).unwrap_or(Role::Member),
        joined_at: row.get::<_, i64>(3)?.unsigned_abs(),
    })
}

/// Trims `raw` and returns it if it is a valid nickname: 1 to [`MAX_NICKNAME`]
/// characters, at least one of them visible, and none that render as nothing
/// or change text direction, which could disguise it as someone else's.
pub fn normalize_nickname(raw: &str) -> Option<String> {
    let nickname = raw.trim();
    let length = nickname.chars().count();
    let valid = (1..=MAX_NICKNAME).contains(&length)
        && !nickname.chars().any(is_invisible)
        && nickname.chars().any(|c| !is_joiner(c));
    valid.then(|| nickname.to_owned())
}

/// Controls, format characters and other default-ignorable code points,
/// except the joiners that emoji sequences need.
fn is_invisible(c: char) -> bool {
    c.is_control()
        || matches!(
            c,
            '\u{00AD}'
                | '\u{034F}'
                | '\u{061C}'
                | '\u{115F}'..='\u{1160}'
                | '\u{17B4}'..='\u{17B5}'
                | '\u{180B}'..='\u{180F}'
                | '\u{200B}'..='\u{200C}'
                | '\u{200E}'..='\u{200F}'
                | '\u{2028}'..='\u{202E}'
                | '\u{2060}'..='\u{206F}'
                | '\u{3164}'
                | '\u{FEFF}'
                | '\u{FFA0}'
                | '\u{FFF0}'..='\u{FFFB}'
                | '\u{1BCA0}'..='\u{1BCA3}'
                | '\u{1D173}'..='\u{1D17A}'
                | '\u{E0000}'..='\u{E0FFF}'
        )
}

/// The zero-width joiner and variation selectors: allowed inside emoji, but
/// a name made only of them would look blank.
fn is_joiner(c: char) -> bool {
    matches!(c, '\u{200D}' | '\u{FE00}'..='\u{FE0F}')
}

#[cfg(test)]
mod tests {
    use super::normalize_nickname;

    #[test]
    fn nicknames_are_trimmed_and_bounded() {
        assert_eq!(normalize_nickname("  Ana  ").as_deref(), Some("Ana"));
        assert_eq!(normalize_nickname("Zoë 🎮").as_deref(), Some("Zoë 🎮"));
        let family = "👨\u{200D}👩\u{200D}👧 ❤\u{FE0F}";
        assert_eq!(normalize_nickname(family).as_deref(), Some(family));
        assert_eq!(
            normalize_nickname(&"a".repeat(32)).map(|n| n.len()),
            Some(32)
        );
        for invalid in [
            "",
            "   ",
            &"a".repeat(33),
            "A\nna",
            "Ana\u{202E}",
            "A\u{200B}na",
            "\u{3164}",
            "\u{200D}",
            "A\u{061C}na",
            "A\u{2028}na",
            "A\u{00AD}na",
            "A\u{180E}na",
        ] {
            assert_eq!(normalize_nickname(invalid), None, "{invalid:?}");
        }
    }
}
