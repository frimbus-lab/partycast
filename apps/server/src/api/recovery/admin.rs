//! An admin removes a member's phrase at once (ADR 0033), under the rank
//! rules of recovery links: admins for members ranked below them, owners for
//! anyone but themselves.

use axum::extract::State;
use axum::http::StatusCode;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use super::super::recovery_links::may_recover;
use super::super::{ApiError, ApiPath, Authenticated, Id};
use super::shared_view;
use crate::http::AppState;
use crate::limits::{Client, Limit};
use crate::openapi::{Forbidden, NotFound, RateLimited};
use crate::recovery;

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().routes(routes!(remove))
}

/// Removes a member's recovery phrase, any change waiting and their
/// snapshot, at once.
///
/// Needs admin, and a role above the member's, or owner, as recovery links
/// do. The member's devices learn of it with `recoveryUpdated`.
#[utoipa::path(
    delete, path = "/members/{id}/recovery",
    operation_id = "removeMemberRecovery", tag = "recovery",
    security(("session" = [])),
    params(Id),
    responses(
        (status = 204, description = "The member has no phrase now"),
        (status = 403, response = Forbidden),
        (status = 404, response = NotFound),
        (status = 429, response = RateLimited),
    ),
)]
async fn remove(
    State(state): State<AppState>,
    session: Authenticated,
    ApiPath(Id { id }): ApiPath<Id>,
) -> Result<StatusCode, ApiError> {
    let actor = session.member.id;
    state.limit(Limit::Change, Client::Member(actor))?;
    let now = state.now();
    state
        .transact(
            move |transaction| {
                may_recover(transaction, actor, id)?;
                // A member without a phrase stays as they were, and hears nothing.
                let removed = recovery::remove_now(transaction, (Some(actor), id), now)?;
                Ok((removed.then(|| shared_view(transaction, id, now))).transpose()?)
            },
            move |hub, removed| {
                if let Some((shared, approvers)) = removed {
                    hub.recovery_updated(id, shared, approvers);
                }
                StatusCode::NO_CONTENT
            },
        )
        .await
}
