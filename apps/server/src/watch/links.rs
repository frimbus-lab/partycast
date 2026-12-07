//! Creating and ending watch links, and guests asking to watch one
//! (voice.md §8).

use std::sync::Arc;

use partycast_protocol::{CreateWatchToken, Member, VoiceToken, WatchLink, WatchToken};
use tokio::time::Instant;

use super::store::{self, Ending, Link, New};
use super::{Watch, WatchRooms, code, ending, guest, tokens};
use crate::api::{ApiError, current_role};
use crate::http::AppState;
use crate::members;
use crate::permissions::{self, Permission};
use crate::voice::Voice;

/// The server's watch links and voice, or `feature_disabled`.
fn offered(state: &AppState) -> Result<(&Arc<Watch>, &Arc<Voice>), ApiError> {
    let disabled = || ApiError::feature_disabled("watch links");
    let watch = state.watch.as_ref().ok_or_else(disabled)?;
    let voice = state.voice.as_ref().ok_or_else(disabled)?;
    Ok((watch, voice))
}

/// The one answer for a code that is malformed, unknown or ended.
fn no_link() -> ApiError {
    ApiError::missing("watch link")
}

/// Unix seconds, as the clock links expire by reads them.
fn unix_now(state: &AppState) -> u64 {
    state.now().max(0).cast_unsigned()
}

/// Creates `member`'s watch link, signed in with key `key_id`, ending their
/// earlier one. They must be allowed to share a screen, and show one in a
/// voice channel now.
///
/// # Errors
/// `feature_disabled`, `forbidden`, `not_sharing`, or a database error.
pub async fn create(state: &AppState, member: &Member, key_id: u64) -> Result<WatchLink, ApiError> {
    let (watch, voice) = offered(state)?;
    if !permissions::allows(member.role, Permission::ShareScreen) {
        return Err(ApiError::forbidden());
    }
    let shown = state.hub.with_voice(|voice| voice.state(member.id));
    if !shown.is_some_and(|voice_state| voice_state.screen) {
        return Err(ApiError::not_sharing());
    }
    let code = code::new_code()?;
    let (link, replaced) = insert(state, (member.id, key_id), code.clone()).await?;
    // Followed before the old room closes, so the count never drops out.
    watch.rosters().open(&link, Instant::now());
    if let Some(old) = replaced {
        ending::close_rooms(state, &[old]);
    }
    ending::announce(state, member.id);
    let publish = open_room(state, (watch, voice), (member, key_id), link.id)?;
    Ok(WatchLink {
        id: link.id,
        code,
        ends_at: link.expires_at.max(0).cast_unsigned(),
        max_guests: watch.cap(),
        publish,
    })
}

/// Asks LiveKit to create the room of link `link_id` with its participant
/// limit, before the member can join it, and returns the member's token.
fn open_room(
    state: &AppState,
    (watch, voice): (&Watch, &Voice),
    (member, key_id): (&Member, u64),
    link_id: u64,
) -> anyhow::Result<VoiceToken> {
    let name = WatchRooms::new(state.fingerprint()).room(link_id);
    let room = tokens::Room {
        name: &name,
        limit: watch.room_limit(),
    };
    voice.create_room(name.clone(), room.limit);
    tokens::publish(voice, (member, key_id), room, unix_now(state))
}

/// Stores the new link, checking the member's role in the same transaction.
async fn insert(
    state: &AppState,
    (member_id, key_id): (u64, u64),
    code: String,
) -> Result<(Link, Option<u64>), ApiError> {
    let now = state.now();
    state
        .db
        .call(move |connection| {
            let transaction = connection.transaction()?;
            let role = current_role(&transaction, member_id)?;
            if !permissions::allows(role, Permission::ShareScreen) {
                return Err(ApiError::forbidden());
            }
            let new = New {
                member_id,
                key_id,
                code: &code,
            };
            let created = store::create(&transaction, new, now)?;
            transaction.commit()?;
            Ok(created)
        })
        .await
}

/// Ends the member's own link `link_id`. Another member's link, or one that
/// ended, is `not_found`.
///
/// # Errors
/// `not_found`, or a database error.
pub async fn end_own(state: &AppState, member_id: u64, link_id: u64) -> Result<(), ApiError> {
    let now = state.now();
    state
        .db
        .call(move |connection| {
            let transaction = connection.transaction()?;
            let link =
                store::get(&transaction, link_id)?.filter(|link| link.member_id == member_id);
            store::end(&transaction, link.ok_or_else(no_link)?, Ending::Ended, now)?;
            transaction.commit()?;
            Ok::<_, ApiError>(())
        })
        .await?;
    ending::close_rooms(state, &[link_id]);
    Ok(())
}

/// A guest's token for the live link with `request.code`. The code is looked
/// up by its hash; a malformed, unknown or ended one gets the same answer.
///
/// # Errors
/// `feature_disabled`, `bad_request` for a refused name, `not_found`,
/// `watch_full`, or a database error.
pub async fn guest_token(
    state: &AppState,
    request: CreateWatchToken,
) -> Result<WatchToken, ApiError> {
    let (watch, voice) = offered(state)?;
    let name = guest::name(&request.name)
        .ok_or_else(|| ApiError::bad_request("a guest's name is 1 to 32 visible characters"))?;
    if !code::is_code(&request.code) {
        return Err(no_link());
    }
    let (link, nickname) = find(state, request.code).await?.ok_or_else(no_link)?;
    let guests = watch.rosters().guests(link.id).ok_or_else(no_link)?;
    if guests >= watch.cap_usize() {
        return Err(ApiError::watch_full());
    }
    let identity = code::new_guest()?;
    let room = WatchRooms::new(state.fingerprint()).room(link.id);
    let room = tokens::Room {
        name: &room,
        limit: watch.room_limit(),
    };
    let (token, expires_at) = tokens::guest(voice, (&identity, &name), room, unix_now(state));
    Ok(WatchToken {
        token,
        expires_at,
        identity,
        // The page reaches LiveKit through this server's own origin, as the
        // page's policy allows (`watch_page::policy`).
        livekit_url: None,
        nickname,
        server_name: state.server_name().to_owned(),
    })
}

/// The live link with `code`, and its member's nickname.
async fn find(state: &AppState, code: String) -> Result<Option<(Link, String)>, ApiError> {
    let now = state.now();
    state
        .db
        .call(move |connection| {
            let link = store::by_code(connection, &code)?.filter(|link| link.expires_at > now);
            let Some(link) = link else {
                return Ok(None);
            };
            let member = members::get(connection, link.member_id)?;
            Ok::<_, ApiError>(member.map(|member| (link, member.nickname)))
        })
        .await
}
