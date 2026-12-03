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
    /// List and revoke recovery links, and create them for members ranked
    /// below oneself (ADR 0034).
    RecoverMembers,
    /// See the server's version and whether a newer release exists.
    ViewUpdates,
    /// Join voice channels: get a voice token and be admitted to the room.
    /// New members never do (ADR 0024).
    JoinVoice,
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

/// Owner 4, admin 3, moderator 2, member 1, new member 0. A role this server
/// does not know is refused before it gets here; it ranks lowest.
pub const fn rank(role: Role) -> u8 {
    match role {
        Role::Owner => 4,
        Role::Admin => 3,
        Role::Moderator => 2,
        Role::Member => 1,
        Role::NewMember | Role::Unknown => 0,
    }
}

pub const fn allows(role: Role, permission: Permission) -> bool {
    let needed = match permission {
        Permission::CreateInvitations
        | Permission::JoinVoice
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
        | Permission::RecoverMembers
        | Permission::ViewUpdates => Role::Admin,
    };
    rank(role) >= rank(needed)
}

/// Whether `actor` may give `role` to a new member through an invitation: a
/// role below their own. So members invite new members, who need approval,
/// and moderators and above may also invite members, who do not.
pub const fn can_invite_as(actor: Role, role: Role) -> bool {
    allows(actor, Permission::CreateInvitations) && rank(actor) > rank(role)
}

/// The role an invitation `actor` asks for with `requested` grants: a member
/// who asks for `member`, as clients that predate approval do, gets an
/// invitation that needs approval instead (ADR 0024).
pub const fn invitation_role(actor: Role, requested: Role) -> Role {
    if matches!(requested, Role::Member) && !can_invite_as(actor, Role::Member) {
        Role::NewMember
    } else {
        requested
    }
}

/// Whether `actor` may change a member from `current` to `new`. Both roles
/// must rank below the actor's, so nobody promotes to or demotes from their
/// own level; another owner is made only from the host's command line.
/// Moderators may also approve a new member, making them a member.
pub const fn can_change_role(actor: Role, current: Role, new: Role) -> bool {
    let manages = allows(actor, Permission::ManageMembers)
        && rank(actor) > rank(current)
        && rank(actor) > rank(new);
    manages || can_approve(actor, current, new)
}

/// Whether `actor` may approve a new member: make them a member.
pub const fn can_approve(actor: Role, current: Role, new: Role) -> bool {
    allows(actor, Permission::RemoveMembers)
        && matches!(current, Role::NewMember)
        && matches!(new, Role::Member)
}

/// Whether `actor` approving a member of role `current` is a repeat: they are
/// already a member, as when two moderators approve them at once. The
/// approval succeeds and changes nothing.
pub const fn is_repeat_approval(actor: Role, current: Role, new: Role) -> bool {
    allows(actor, Permission::RemoveMembers)
        && matches!(current, Role::Member)
        && matches!(new, Role::Member)
}

/// Whether a member of `role` sees channel `channel_id`, when `welcome` is the
/// welcome channel: everyone but new members sees every channel, and new
/// members see only the welcome channel.
pub fn sees_channel(role: Role, welcome: Option<u64>, channel_id: u64) -> bool {
    role != Role::NewMember || welcome == Some(channel_id)
}

/// Whether `actor` may kick or ban a member of role `target`, or lift a ban
/// on one: moderators and above, on a member ranked below them, and owners on
/// anyone, other owners included, so a lost device's owner can be removed.
/// Nobody removes themselves this way; they leave.
pub const fn can_remove(actor: Role, target: Role) -> bool {
    allows(actor, Permission::RemoveMembers)
        && (rank(actor) > rank(target) || matches!(actor, Role::Owner))
}

/// Whether `actor` may create or revoke a recovery link for a member of role
/// `target` (ADR 0034): admins for members ranked below them, owners for
/// anyone, other owners included. Nobody does it for themselves.
pub const fn can_recover(actor: Role, target: Role) -> bool {
    allows(actor, Permission::RecoverMembers)
        && (rank(actor) > rank(target) || matches!(actor, Role::Owner))
}

#[cfg(test)]
mod tests {
    use super::*;

    proptest::proptest! {
        /// ADR 0034, chat.md §12: admins recover members ranked below them,
        /// owners anyone, and nobody below admin anyone.
        #[test]
        fn recovery_links_follow_the_rank_rules(
            actor in proptest::prelude::any::<Role>(),
            target in proptest::prelude::any::<Role>(),
        ) {
            let expected = match actor {
                Role::Owner => true,
                Role::Admin => rank(target) < rank(Role::Admin),
                _ => false,
            };
            proptest::prop_assert_eq!(can_recover(actor, target), expected);
        }
    }

    #[test]
    fn roles_grant_increasing_permissions() {
        assert!(allows(Role::Member, Permission::CreateInvitations));
        assert!(!allows(Role::Member, Permission::ManageMessages));
        assert!(allows(Role::Moderator, Permission::ManageMessages));
        assert!(!allows(Role::Moderator, Permission::ManageChannels));
        assert!(allows(Role::Admin, Permission::ManageMembers));
        assert!(!allows(Role::Unknown, Permission::ManageMessages));
        assert!(allows(Role::Admin, Permission::ViewUpdates));
        assert!(!allows(Role::Moderator, Permission::ViewUpdates));
    }

    #[test]
    fn new_members_see_only_the_welcome_channel_and_moderators_approve_them() {
        assert!(sees_channel(Role::Member, Some(1), 2));
        assert!(sees_channel(Role::NewMember, Some(1), 1));
        assert!(!sees_channel(Role::NewMember, Some(1), 2));
        assert!(!sees_channel(Role::NewMember, None, 1));
        assert!(can_change_role(
            Role::Moderator,
            Role::NewMember,
            Role::Member
        ));
        assert!(!can_change_role(
            Role::Moderator,
            Role::NewMember,
            Role::Moderator
        ));
        assert!(!can_change_role(
            Role::Moderator,
            Role::Member,
            Role::NewMember
        ));
        assert!(can_change_role(Role::Admin, Role::Member, Role::NewMember));
        assert!(!can_change_role(
            Role::Member,
            Role::NewMember,
            Role::Member
        ));
        assert!(!allows(Role::NewMember, Permission::CreateInvitations));
        assert!(!allows(Role::NewMember, Permission::Speak));
        assert!(can_remove(Role::Moderator, Role::NewMember));
    }

    /// Every permission, so the matrix below cannot miss one.
    const ALL: [Permission; 15] = [
        Permission::CreateInvitations,
        Permission::ManageMessages,
        Permission::ManageChannels,
        Permission::ManageInvitations,
        Permission::ManageMembers,
        Permission::RemoveMembers,
        Permission::ManageServer,
        Permission::ViewAuditLog,
        Permission::RecoverMembers,
        Permission::ViewUpdates,
        Permission::JoinVoice,
        Permission::Speak,
        Permission::Video,
        Permission::ShareScreen,
        Permission::Watch,
    ];

    /// A new member may do nothing a permission guards: no voice at all, no
    /// media, no invitations, no administration.
    #[test]
    fn a_new_member_has_no_permission() {
        for permission in ALL {
            assert!(!allows(Role::NewMember, permission), "{permission:?}");
            assert!(!allows(Role::Unknown, permission), "{permission:?}");
        }
        for permission in [
            Permission::JoinVoice,
            Permission::Speak,
            Permission::Video,
            Permission::ShareScreen,
            Permission::Watch,
        ] {
            assert!(allows(Role::Member, permission), "{permission:?}");
        }
    }

    #[test]
    fn approving_a_member_again_is_a_repeat_for_moderators_only() {
        use Role::{Admin, Member, Moderator};
        assert!(is_repeat_approval(Moderator, Member, Member));
        assert!(!is_repeat_approval(Member, Member, Member));
        assert!(!is_repeat_approval(Moderator, Admin, Member));
    }

    #[test]
    fn invitations_grant_a_role_below_ones_own() {
        assert!(can_invite_as(Role::Member, Role::NewMember));
        assert!(!can_invite_as(Role::Member, Role::Member));
        assert!(can_invite_as(Role::Moderator, Role::Member));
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
