use crate::AppState;
use crate::auth::{
    SESSION_TTL_SECS, build_clear_session_cookie, build_session_cookie, client_rate_key,
    constant_time_eq, extract_session_cookie, generate_salt, generate_token, generate_user_id,
    hash_pin, hash_token, validate_name, validate_pin,
};
use crate::db::{
    DailyLeaderboardResponse, UserRecord, create_session, create_user, delete_session,
    find_user_by_id, find_user_by_name, get_daily_leaderboard, get_progress, is_valid_date_key,
    lookup_session_user, put_progress, record_level_completion, update_user_pin,
};
use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;

type ApiResult<T = Response> = Result<T, (StatusCode, Json<Value>)>;

fn err(status: StatusCode, message: impl Into<String>) -> (StatusCode, Json<Value>) {
    (status, Json(json!({ "error": message.into() })))
}

async fn require_user(state: &Arc<AppState>, headers: &HeaderMap) -> ApiResult<UserRecord> {
    let Some(token) = extract_session_cookie(headers) else {
        return Err(err(StatusCode::UNAUTHORIZED, "Not signed in"));
    };
    let token_hash = hash_token(&token);
    let db = state.db.clone();
    let user = tokio::task::spawn_blocking(move || {
        let conn = db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        lookup_session_user(&conn, &token_hash)
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Database error"))?;

    user.ok_or_else(|| err(StatusCode::UNAUTHORIZED, "Session expired or invalid"))
}

fn check_auth_rate_limit(state: &AppState, headers: &HeaderMap) -> ApiResult<()> {
    let key = client_rate_key(headers, None);
    if !state.auth_limiter.check(&key) {
        return Err(err(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many attempts; please wait a minute",
        ));
    }
    Ok(())
}

fn with_cookie(status: StatusCode, cookie: String, body: Value) -> Response {
    let mut res = (status, Json(body)).into_response();
    if let Ok(val) = HeaderValue::from_str(&cookie) {
        res.headers_mut().append(header::SET_COOKIE, val);
    }
    res
}

pub async fn health() -> Json<Value> {
    Json(json!({
        "status": "ok",
        "service": "bus-server",
        "version": env!("CARGO_PKG_VERSION"),
    }))
}

#[derive(Debug, Deserialize)]
pub struct CredentialsRequest {
    pub name: String,
    pub pin: String,
}

pub async fn auth_register(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<CredentialsRequest>,
) -> ApiResult {
    check_auth_rate_limit(&state, &headers)?;
    let (display_name, username_lower) =
        validate_name(&payload.name).map_err(|m| err(StatusCode::BAD_REQUEST, m))?;
    let pin = validate_pin(&payload.pin).map_err(|m| err(StatusCode::BAD_REQUEST, m))?;

    let user_id = generate_user_id();
    let salt = generate_salt();
    let session_token = generate_token();
    let session_hash = hash_token(&session_token);
    let secure = state.config.cookie_secure.should_set_secure(&headers);
    let db = state.db.clone();
    let display_for_err = display_name.clone();

    let created = tokio::task::spawn_blocking(move || -> Result<UserRecord, &'static str> {
        let conn = db.lock().map_err(|_| "db")?;
        if find_user_by_name(&conn, &username_lower)
            .map_err(|_| "db")?
            .is_some()
        {
            return Err("taken");
        }
        let pin_hash = hash_pin(&pin, &salt);
        let user = create_user(
            &conn,
            &user_id,
            &username_lower,
            &display_name,
            &salt,
            &pin_hash,
        )
        .map_err(|_| "db")?;
        create_session(&conn, &session_hash, &user.id, SESSION_TTL_SECS).map_err(|_| "db")?;
        Ok(user)
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?;

    let user = match created {
        Ok(u) => u,
        Err("taken") => {
            return Err(err(
                StatusCode::CONFLICT,
                format!("'{display_for_err}' is already taken — tap Sign In instead"),
            ));
        }
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "Database error")),
    };

    let cookie = build_session_cookie(&session_token, SESSION_TTL_SECS, secure);
    Ok(with_cookie(
        StatusCode::CREATED,
        cookie,
        json!({
            "authenticated": true,
            "userId": user.id,
            "displayName": user.display_name,
        }),
    ))
}

pub async fn auth_login(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<CredentialsRequest>,
) -> ApiResult {
    check_auth_rate_limit(&state, &headers)?;
    let (display_name, username_lower) =
        validate_name(&payload.name).map_err(|m| err(StatusCode::BAD_REQUEST, m))?;
    let pin = validate_pin(&payload.pin).map_err(|m| err(StatusCode::BAD_REQUEST, m))?;

    let session_token = generate_token();
    let session_hash = hash_token(&session_token);
    let secure = state.config.cookie_secure.should_set_secure(&headers);
    let db = state.db.clone();
    let display_for_err = display_name.clone();

    let result = tokio::task::spawn_blocking(move || -> Result<UserRecord, &'static str> {
        let conn = db.lock().map_err(|_| "db")?;
        let Some(record) = find_user_by_name(&conn, &username_lower).map_err(|_| "db")? else {
            return Err("not_found");
        };
        let candidate = hash_pin(&pin, &record.pin_salt);
        if !constant_time_eq(&candidate, &record.pin_hash) {
            return Err("bad_pin");
        }
        create_session(&conn, &session_hash, &record.id, SESSION_TTL_SECS).map_err(|_| "db")?;
        Ok(UserRecord {
            id: record.id,
            display_name: record.display_name,
        })
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?;

    let user = match result {
        Ok(u) => u,
        Err("not_found") => {
            return Err(err(
                StatusCode::UNAUTHORIZED,
                format!("No account named '{display_for_err}' — tap Create instead"),
            ));
        }
        Err("bad_pin") => {
            return Err(err(StatusCode::UNAUTHORIZED, "Wrong PIN — try again"));
        }
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "Database error")),
    };

    let cookie = build_session_cookie(&session_token, SESSION_TTL_SECS, secure);
    Ok(with_cookie(
        StatusCode::OK,
        cookie,
        json!({
            "authenticated": true,
            "userId": user.id,
            "displayName": user.display_name,
        }),
    ))
}

pub async fn auth_me(State(state): State<Arc<AppState>>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    let user = require_user(&state, &headers).await?;
    Ok(Json(json!({
        "authenticated": true,
        "userId": user.id,
        "displayName": user.display_name,
    })))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangePinRequest {
    pub current_pin: String,
    pub new_pin: String,
}

pub async fn auth_change_pin(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<ChangePinRequest>,
) -> ApiResult<Json<Value>> {
    check_auth_rate_limit(&state, &headers)?;
    let user = require_user(&state, &headers).await?;
    let current_pin = payload.current_pin.trim().to_string();
    if current_pin.is_empty() {
        return Err(err(StatusCode::BAD_REQUEST, "Enter your current PIN"));
    }
    let new_pin = validate_pin(&payload.new_pin).map_err(|m| err(StatusCode::BAD_REQUEST, m))?;
    let new_salt = generate_salt();
    let db = state.db.clone();
    let user_id = user.id.clone();

    let result = tokio::task::spawn_blocking(move || -> Result<(), &'static str> {
        let conn = db.lock().map_err(|_| "db")?;
        let Some(record) = find_user_by_id(&conn, &user_id).map_err(|_| "db")? else {
            return Err("missing");
        };
        let candidate = hash_pin(&current_pin, &record.pin_salt);
        if !constant_time_eq(&candidate, &record.pin_hash) {
            return Err("bad_pin");
        }
        let new_hash = hash_pin(&new_pin, &new_salt);
        update_user_pin(&conn, &user_id, &new_salt, &new_hash).map_err(|_| "db")?;
        Ok(())
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?;

    match result {
        Ok(()) => Ok(Json(json!({ "ok": true }))),
        Err("bad_pin") => Err(err(StatusCode::UNAUTHORIZED, "Current PIN is wrong")),
        Err("missing") => Err(err(StatusCode::NOT_FOUND, "Account not found")),
        Err(_) => Err(err(StatusCode::INTERNAL_SERVER_ERROR, "Database error")),
    }
}

pub async fn auth_logout(State(state): State<Arc<AppState>>, headers: HeaderMap) -> ApiResult {
    if let Some(token) = extract_session_cookie(&headers) {
        let token_hash = hash_token(&token);
        let db = state.db.clone();
        let _ = tokio::task::spawn_blocking(move || {
            if let Ok(conn) = db.lock() {
                let _ = delete_session(&conn, &token_hash);
            }
        })
        .await;
    }
    let secure = state.config.cookie_secure.should_set_secure(&headers);
    Ok(with_cookie(
        StatusCode::OK,
        build_clear_session_cookie(secure),
        json!({ "ok": true }),
    ))
}

pub async fn progress_get(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let user = require_user(&state, &headers).await?;
    let db = state.db.clone();
    let data = tokio::task::spawn_blocking(move || {
        let conn = db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        get_progress(&conn, &user.id)
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Database error"))?;

    match data {
        Some(val) => Ok(Json(val)),
        None => Err(err(StatusCode::NOT_FOUND, "No saved progress yet")),
    }
}

#[derive(Debug, Deserialize, Default)]
pub struct ProgressPutQuery {
    pub replace: Option<String>,
}

pub async fn progress_put(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(query): Query<ProgressPutQuery>,
    Json(payload): Json<Value>,
) -> ApiResult<Json<Value>> {
    let user = require_user(&state, &headers).await?;
    let valid = payload.get("schemaVersion").and_then(Value::as_u64) == Some(1)
        && payload.get("levels").is_some_and(Value::is_object);
    if !valid {
        return Err(err(
            StatusCode::BAD_REQUEST,
            "Invalid PlayerProgress payload (expected schemaVersion: 1 and levels object)",
        ));
    }

    let replace = matches!(query.replace.as_deref(), Some("1" | "true" | "yes"));
    let db = state.db.clone();
    let saved = tokio::task::spawn_blocking(move || {
        let conn = db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        put_progress(&conn, &user.id, payload, replace)
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Database error"))?;

    Ok(Json(saved))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompleteLevelRequest {
    pub moves: u64,
    #[serde(default)]
    pub pure_clear: bool,
    pub grade: Option<String>,
}

pub async fn level_complete(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(level_id): Path<String>,
    Json(payload): Json<CompleteLevelRequest>,
) -> ApiResult<Json<Value>> {
    let user = require_user(&state, &headers).await?;
    if level_id.is_empty()
        || level_id.len() > 64
        || !level_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(err(StatusCode::BAD_REQUEST, "Invalid levelId"));
    }

    let db = state.db.clone();
    let saved = tokio::task::spawn_blocking(move || {
        let conn = db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        record_level_completion(
            &conn,
            &user.id,
            &level_id,
            payload.moves,
            payload.pure_clear,
            payload.grade.as_deref(),
        )
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Database error"))?;

    Ok(Json(saved))
}

pub async fn daily_leaderboard(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(date_key): Path<String>,
) -> ApiResult<Json<DailyLeaderboardResponse>> {
    let user = require_user(&state, &headers).await?;
    if !is_valid_date_key(&date_key) {
        return Err(err(
            StatusCode::BAD_REQUEST,
            "Invalid dateKey (expected YYYY-MM-DD)",
        ));
    }

    let db = state.db.clone();
    let board = tokio::task::spawn_blocking(move || {
        let conn = db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        get_daily_leaderboard(&conn, &date_key, &user.id)
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Database error"))?;

    Ok(Json(board))
}
