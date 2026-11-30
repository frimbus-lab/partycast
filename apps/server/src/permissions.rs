//! What each built-in role may do. Per-channel overrides come after 1.0.

use partycast_protocol::Role;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Permission {
    /// Create invitations for `member`, and for roles below one's own.
    CreateInvitations,
    /// Delete anyone's messages.
    ManageMessages,
    /// Create, rename, reorder and delete channels.
    ManageChannels,
    /// List and revoke invitations.
    ManageInvitations,
    /// Change the roles of members ranked below oneself.
    ManageMembers,
    /// Kick and ban members ranked below oneself, list bans and lift them.
    RemoveMembers,
    /// Change the server's profile, such as its icon.
    ManageServer,
    /// Read the audit log.
    ViewAuditLog,
    /// See the server's version and whether a newer release exists.
    ViewUpdates,
    /// Publish a microphone in voice channels.
    Speak,
    /// Publish a camera in voice channels.
    Video,
    /// Share a screen, with its audio, in voice channels.
    ShareScreen,
    /// Watch screen shares and cameras in voice channels, telling the sharers
    /// watched through LiveKit data messages (ADR 0020).
    Watch,
}

/// Owner 3, admin 2, moderator 1, member 0. Unknown roles rank as members.
pub const fn rank(role: Role) -> u8 {
    match role {
        Role::Owner => 3,
        Role::Admin => 2,
        Role::Moderator => 1,
        Role::Member | Role::Unknown => 0,
    }
}

pub const fn allows(role: Role, permission: Permission) -> bool {
    let needed = match permission {
        Permission::CreateInvitations
        | Permission::Speak
        | Permission::Video
        | Permission::ShareScreen
        | Permission::Watch => Role::Member,
        Permission::ManageMessages | Permission::RemoveMembers => Role::Moderator,
        Permission::ManageChannels
        | Permission::ManageInvitations
        | Permission::ManageMembers
        | Permission::ManageServer
        | Permission::ViewAuditLog
        | Permission::ViewUpdates => Role::Admin,
    };
    rank(role) >= rank(needed)
}

/// Whether `actor` may give `role` to a new member through an invitation.
pub const fn can_invite_as(actor: Role, role: Role) -> bool {
    allows(actor, Permission::CreateInvitations)
        && (matches!(role, Role::Member) || rank(actor) > rank(role))
}

/// Whether `actor` may change a member from `current` to `new`. Both roles
/// must rank below the actor's, so nobody promotes to or demotes from their
/// own level; another owner is made only from the host's command line.
pub const fn can_change_role(actor: Role, current: Role, new: Role) -> bool {
    allows(actor, Permission::ManageMembers)
        && rank(actor) > rank(current)
        && rank(actor) > rank(new)
}

/// Whether `actor` may kick or ban a member of role `target`, or lift a ban
/// on one: moderators and above, on a member ranked below them, and owners on
/// anyone, other owners included, so a lost device's owner can be removed.
/// Nobody removes themselves this way; they leave.
pub const fn can_remove(actor: Role, target: Role) -> bool {
    allows(actor, Permission::RemoveMembers)
        && (rank(actor) > rank(target) || matches!(actor, Role::Owner))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roles_grant_increasing_permissions() {
        assert!(allows(Role::Member, Permission::CreateInvitations));
        assert!(!allows(Role::Member, Permission::ManageMessages));
        assert!(allows(Role::Moderator, Permission::ManageMessages));
        assert!(!allows(Role::Moderator, Permission::ManageChannels));
        assert!(allows(Role::Admin, Permission::ManageMembers));
        assert!(allows(Role::Unknown, Permission::Watch));
        assert!(!allows(Role::Unknown, Permission::ManageMessages));
        assert!(allows(Role::Admin, Permission::ViewUpdates));
        assert!(!allows(Role::Moderator, Permission::ViewUpdates));
    }

    #[test]
    fn invitations_grant_member_or_a_role_below_ones_own() {
        assert!(can_invite_as(Role::Member, Role::Member));
        assert!(!can_invite_as(Role::Moderator, Role::Moderator));
        assert!(can_invite_as(Role::Admin, Role::Moderator));
        assert!(!can_invite_as(Role::Owner, Role::Owner));
    }

    #[test]
    fn moderators_and_above_remove_only_members_below_them() {
        assert!(can_remove(Role::Moderator, Role::Member));
        assert!(!can_remove(Role::Moderator, Role::Moderator));
        assert!(can_remove(Role::Admin, Role::Moderator));
        assert!(!can_remove(Role::Admin, Role::Admin));
        assert!(can_remove(Role::Owner, Role::Admin));
        assert!(can_remove(Role::Owner, Role::Owner));
        assert!(!can_remove(Role::Admin, Role::Owner));
        assert!(!can_remove(Role::Member, Role::Member));
        assert!(!can_remove(Role::Unknown, Role::Member));
    }

    #[test]
    fn role_changes_stay_below_the_actor() {
        assert!(can_change_role(Role::Admin, Role::Member, Role::Moderator));
        assert!(!can_change_role(Role::Admin, Role::Member, Role::Admin));
        assert!(!can_change_role(Role::Admin, Role::Admin, Role::Member));
        assert!(can_change_role(Role::Owner, Role::Admin, Role::Member));
        assert!(!can_change_role(Role::Owner, Role::Owner, Role::Admin));
        assert!(!can_change_role(
            Role::Moderator,
            Role::Member,
            Role::Member
        ));
    }
}
