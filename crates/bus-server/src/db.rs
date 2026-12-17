use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};
use std::path::Path;
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

#[derive(Debug, Clone)]
pub struct UserRecord {
    pub id: String,
    pub display_name: String,
}

#[derive(Debug, Clone)]
pub struct UserAuthRecord {
    pub id: String,
    pub display_name: String,
    pub pin_salt: String,
    pub pin_hash: String,
}

pub fn now_rfc3339() -> String {
    OffsetDateTime::now_utc()
        .format(&Rfc3339)
        .unwrap_or_else(|_| "2026-01-01T00:00:00Z".to_string())
}

pub fn future_rfc3339(offset_secs: i64) -> String {
    (OffsetDateTime::now_utc() + time::Duration::seconds(offset_secs))
        .format(&Rfc3339)
        .unwrap_or_else(|_| "2027-01-01T00:00:00Z".to_string())
}

pub fn open_db(path: &Path) -> rusqlite::Result<Connection> {
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        let _ = std::fs::create_dir_all(parent);
    }
    let conn = Connection::open(path)?;
    init_schema(&conn)?;
    Ok(conn)
}

pub fn open_in_memory_db() -> rusqlite::Result<Connection> {
    let conn = Connection::open_in_memory()?;
    init_schema(&conn)?;
    Ok(conn)
}

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 5000;

        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            username_lower TEXT NOT NULL UNIQUE,
            display_name TEXT NOT NULL,
            pin_salt TEXT NOT NULL,
            pin_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

        CREATE TABLE IF NOT EXISTS progress (
            user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            data_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        ",
    )
}

pub fn create_user(
    conn: &Connection,
    id: &str,
    username_lower: &str,
    display_name: &str,
    pin_salt: &str,
    pin_hash: &str,
) -> rusqlite::Result<UserRecord> {
    let now = now_rfc3339();
    conn.execute(
        "INSERT INTO users (id, username_lower, display_name, pin_salt, pin_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, username_lower, display_name, pin_salt, pin_hash, now],
    )?;
    Ok(UserRecord {
        id: id.to_string(),
        display_name: display_name.to_string(),
    })
}

pub fn find_user_by_name(
    conn: &Connection,
    username_lower: &str,
) -> rusqlite::Result<Option<UserAuthRecord>> {
    conn.query_row(
        "SELECT id, display_name, pin_salt, pin_hash FROM users WHERE username_lower = ?1",
        params![username_lower],
        |row| {
            Ok(UserAuthRecord {
                id: row.get(0)?,
                display_name: row.get(1)?,
                pin_salt: row.get(2)?,
                pin_hash: row.get(3)?,
            })
        },
    )
    .optional()
}

pub fn find_user_by_id(
    conn: &Connection,
    user_id: &str,
) -> rusqlite::Result<Option<UserAuthRecord>> {
    conn.query_row(
        "SELECT id, display_name, pin_salt, pin_hash FROM users WHERE id = ?1",
        params![user_id],
        |row| {
            Ok(UserAuthRecord {
                id: row.get(0)?,
                display_name: row.get(1)?,
                pin_salt: row.get(2)?,
                pin_hash: row.get(3)?,
            })
        },
    )
    .optional()
}

pub fn update_user_pin(
    conn: &Connection,
    user_id: &str,
    pin_salt: &str,
    pin_hash: &str,
) -> rusqlite::Result<bool> {
    let changed = conn.execute(
        "UPDATE users SET pin_salt = ?1, pin_hash = ?2 WHERE id = ?3",
        params![pin_salt, pin_hash, user_id],
    )?;
    Ok(changed > 0)
}

pub fn create_session(
    conn: &Connection,
    token_hash: &str,
    user_id: &str,
    ttl_secs: i64,
) -> rusqlite::Result<String> {
    let now = now_rfc3339();
    let expires_at = future_rfc3339(ttl_secs);
    conn.execute(
        "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)",
        params![token_hash, user_id, now, expires_at],
    )?;
    Ok(expires_at)
}

pub fn lookup_session_user(
    conn: &Connection,
    token_hash: &str,
) -> rusqlite::Result<Option<UserRecord>> {
    let now = now_rfc3339();
    conn.query_row(
        "
        SELECT u.id, u.display_name
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?1 AND s.expires_at > ?2
        ",
        params![token_hash, now],
        |row| {
            Ok(UserRecord {
                id: row.get(0)?,
                display_name: row.get(1)?,
            })
        },
    )
    .optional()
}

pub fn delete_session(conn: &Connection, token_hash: &str) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM sessions WHERE token_hash = ?1", params![token_hash])?;
    Ok(())
}

pub fn get_progress(conn: &Connection, user_id: &str) -> rusqlite::Result<Option<Value>> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT data_json FROM progress WHERE user_id = ?1",
            params![user_id],
            |row| row.get(0),
        )
        .optional()?;
    match raw {
        Some(s) => Ok(serde_json::from_str(&s).ok()),
        None => Ok(None),
    }
}

pub fn put_progress(
    conn: &Connection,
    user_id: &str,
    incoming: Value,
    replace: bool,
) -> rusqlite::Result<Value> {
    let final_val = if replace {
        incoming
    } else {
        match get_progress(conn, user_id)? {
            Some(existing) => merge_player_progress(&existing, &incoming),
            None => incoming,
        }
    };
    let updated_at = final_val
        .get("updatedAt")
        .and_then(Value::as_str)
        .map(ToString::to_string)
        .unwrap_or_else(now_rfc3339);
    let serialized = serde_json::to_string(&final_val).unwrap_or_else(|_| "{}".to_string());
    conn.execute(
        "
        INSERT INTO progress (user_id, data_json, updated_at)
        VALUES (?1, ?2, ?3)
        ON CONFLICT(user_id) DO UPDATE SET
            data_json = excluded.data_json,
            updated_at = excluded.updated_at
        ",
        params![user_id, serialized, updated_at],
    )?;
    Ok(final_val)
}

pub fn default_progress_json() -> Value {
    let now = now_rfc3339();
    json!({
        "schemaVersion": 1,
        "currentLevelId": "level-01",
        "levels": {},
        "dailyChallenges": {},
        "settings": {
            "speedMultiplier": 1,
            "soundEnabled": true,
            "graphicsQuality": "normal"
        },
        "activeSession": null,
        "activeDailySession": null,
        "updatedAt": now
    })
}

pub fn record_level_completion(
    conn: &Connection,
    user_id: &str,
    level_id: &str,
    moves: u64,
    pure_clear: bool,
    grade: Option<&str>,
) -> rusqlite::Result<Value> {
    let now = now_rfc3339();
    let mut base = get_progress(conn, user_id)?.unwrap_or_else(default_progress_json);
    let incoming_rec = json!({
        "completed": true,
        "bestMoves": moves,
        "pureClear": pure_clear,
        "bestGrade": normalize_grade(grade),
        "updatedAt": now
    });

    if let Some(obj) = base.as_object_mut() {
        let levels = obj
            .entry("levels")
            .or_insert_with(|| Value::Object(Map::new()));
        if let Some(levels_map) = levels.as_object_mut() {
            let merged = match levels_map.get(level_id) {
                Some(existing) => merge_level_record(existing, &incoming_rec),
                None => incoming_rec,
            };
            levels_map.insert(level_id.to_string(), merged);
        }
        let clears_active = obj
            .get("activeSession")
            .and_then(|s| s.get("levelId"))
            .and_then(Value::as_str)
            == Some(level_id);
        if clears_active {
            obj.insert("activeSession".to_string(), Value::Null);
        }
        obj.insert("updatedAt".to_string(), Value::String(now.clone()));
    }

    put_progress(conn, user_id, base, true)
}

fn normalize_grade(raw: Option<&str>) -> Option<&'static str> {
    match raw {
        Some("S+" | "A+") => Some("A+"),
        Some("A") => Some("A"),
        Some("B") => Some("B"),
        Some("C") => Some("C"),
        _ => None,
    }
}

fn grade_rank(grade: Option<&str>) -> u8 {
    match normalize_grade(grade) {
        Some("A+") => 4,
        Some("A") => 3,
        Some("B") => 2,
        Some("C") => 1,
        _ => 0,
    }
}

fn pick_best_grade(a: Option<&str>, b: Option<&str>) -> Option<&'static str> {
    let na = normalize_grade(a);
    let nb = normalize_grade(b);
    if grade_rank(na) >= grade_rank(nb) {
        na
    } else {
        nb
    }
}

fn is_newer_iso(candidate: Option<&str>, baseline: Option<&str>) -> bool {
    match (candidate, baseline) {
        (Some(c), Some(b)) => {
            let pc = OffsetDateTime::parse(c, &Rfc3339).ok();
            let pb = OffsetDateTime::parse(b, &Rfc3339).ok();
            match (pc, pb) {
                (Some(tc), Some(tb)) => tc >= tb,
                _ => c >= b,
            }
        }
        (Some(_), None) => true,
        _ => false,
    }
}

pub fn merge_level_record(existing: &Value, incoming: &Value) -> Value {
    let ex_completed = existing
        .get("completed")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let in_completed = incoming
        .get("completed")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    let ex_moves = existing.get("bestMoves").and_then(Value::as_u64);
    let in_moves = incoming.get("bestMoves").and_then(Value::as_u64);
    let best_moves = match (ex_moves, in_moves) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (Some(a), None) => Some(a),
        (None, Some(b)) => Some(b),
        (None, None) => None,
    };

    let pure_clear = existing
        .get("pureClear")
        .and_then(Value::as_bool)
        .unwrap_or(false)
        || incoming
            .get("pureClear")
            .and_then(Value::as_bool)
            .unwrap_or(false);

    let best_grade = pick_best_grade(
        existing.get("bestGrade").and_then(Value::as_str),
        incoming.get("bestGrade").and_then(Value::as_str),
    );

    let ex_ts = existing.get("updatedAt").and_then(Value::as_str);
    let in_ts = incoming.get("updatedAt").and_then(Value::as_str);
    let updated_at = if is_newer_iso(in_ts, ex_ts) {
        in_ts.unwrap_or_default()
    } else {
        ex_ts.unwrap_or_default()
    };

    let mut out = Map::new();
    out.insert("completed".into(), Value::Bool(ex_completed || in_completed));
    out.insert(
        "bestMoves".into(),
        best_moves.map_or(Value::Null, |m| Value::Number(m.into())),
    );
    out.insert("pureClear".into(), Value::Bool(pure_clear));
    if let Some(g) = best_grade {
        out.insert("bestGrade".into(), Value::String(g.to_string()));
    }
    out.insert("updatedAt".into(), Value::String(updated_at.to_string()));
    Value::Object(out)
}

fn daily_status_rank(status: Option<&str>) -> u8 {
    match status {
        Some("won" | "lost") => 2,
        Some("in_progress") => 1,
        _ => 0,
    }
}

fn merge_daily_record(existing: &Value, incoming: &Value) -> Value {
    let ex_status = existing.get("status").and_then(Value::as_str);
    let in_status = incoming.get("status").and_then(Value::as_str);
    let ex_rank = daily_status_rank(ex_status);
    let in_rank = daily_status_rank(in_status);
    // Strict 1-try invariant: once finalized, never downgrade back to in_progress.
    if ex_rank > in_rank {
        return existing.clone();
    }
    if in_rank > ex_rank {
        return incoming.clone();
    }
    // Both finalized: prefer whichever completed earlier (first finalized try wins)
    if ex_rank == 2 {
        let ex_done = existing.get("completedAt").and_then(Value::as_str);
        let in_done = incoming.get("completedAt").and_then(Value::as_str);
        return if is_newer_iso(ex_done, in_done) && in_done.is_some() {
            incoming.clone()
        } else {
            existing.clone()
        };
    }
    let ex_start = existing.get("startedAt").and_then(Value::as_str);
    let in_start = incoming.get("startedAt").and_then(Value::as_str);
    if is_newer_iso(in_start, ex_start) {
        incoming.clone()
    } else {
        existing.clone()
    }
}

fn pick_fresher_session(existing: Option<&Value>, incoming: Option<&Value>) -> Value {
    match (
        existing.filter(|v| !v.is_null()),
        incoming.filter(|v| !v.is_null()),
    ) {
        (Some(a), Some(b)) => {
            let a_ts = a.get("savedAt").and_then(Value::as_str);
            let b_ts = b.get("savedAt").and_then(Value::as_str);
            if is_newer_iso(b_ts, a_ts) {
                b.clone()
            } else {
                a.clone()
            }
        }
        (Some(a), None) => a.clone(),
        (None, Some(b)) => b.clone(),
        (None, None) => Value::Null,
    }
}

/// Conflict-safe monotonic merge between two `PlayerProgress` JSON documents.
/// Matches `mergePlayerProgress` in `web/src/persistence/types.ts`.
pub fn merge_player_progress(existing: &Value, incoming: &Value) -> Value {
    let incoming_newer = is_newer_iso(
        incoming.get("updatedAt").and_then(Value::as_str),
        existing.get("updatedAt").and_then(Value::as_str),
    );
    let (primary, secondary) = if incoming_newer {
        (incoming, existing)
    } else {
        (existing, incoming)
    };

    // Merge levels monotonically
    let mut merged_levels = Map::new();
    if let Some(map) = existing.get("levels").and_then(Value::as_object) {
        for (k, v) in map {
            merged_levels.insert(k.clone(), v.clone());
        }
    }
    if let Some(map) = incoming.get("levels").and_then(Value::as_object) {
        for (k, v) in map {
            let next = match merged_levels.get(k) {
                Some(prev) => merge_level_record(prev, v),
                None => v.clone(),
            };
            merged_levels.insert(k.clone(), next);
        }
    }

    // Merge dailyChallenges monotonically (strict 1-try lock)
    let mut merged_daily = Map::new();
    if let Some(map) = existing.get("dailyChallenges").and_then(Value::as_object) {
        for (k, v) in map {
            merged_daily.insert(k.clone(), v.clone());
        }
    }
    if let Some(map) = incoming.get("dailyChallenges").and_then(Value::as_object) {
        for (k, v) in map {
            let next = match merged_daily.get(k) {
                Some(prev) => merge_daily_record(prev, v),
                None => v.clone(),
            };
            merged_daily.insert(k.clone(), next);
        }
    }

    let mut active_session =
        pick_fresher_session(existing.get("activeSession"), incoming.get("activeSession"));
    if let Some(lvl_id) = active_session.get("levelId").and_then(Value::as_str)
        && merged_levels
            .get(lvl_id)
            .and_then(|r| r.get("completed"))
            .and_then(Value::as_bool)
            == Some(true)
        && primary.get("activeSession").is_some_and(Value::is_null)
    {
        active_session = Value::Null;
    }

    let mut active_daily_session = pick_fresher_session(
        existing.get("activeDailySession"),
        incoming.get("activeDailySession"),
    );
    if let Some(lvl_id) = active_daily_session.get("levelId").and_then(Value::as_str)
        && let Some(date_key) = lvl_id.strip_prefix("daily-")
        && daily_status_rank(
            merged_daily
                .get(date_key)
                .and_then(|r| r.get("status"))
                .and_then(Value::as_str),
        ) == 2
    {
        active_daily_session = Value::Null;
    }

    let settings = primary
        .get("settings")
        .or_else(|| secondary.get("settings"))
        .cloned()
        .unwrap_or_else(|| json!({ "speedMultiplier": 1, "soundEnabled": true, "graphicsQuality": "normal" }));

    let current_level_id = primary
        .get("currentLevelId")
        .and_then(Value::as_str)
        .or_else(|| secondary.get("currentLevelId").and_then(Value::as_str))
        .unwrap_or("level-01");

    let updated_at = primary
        .get("updatedAt")
        .and_then(Value::as_str)
        .map(ToString::to_string)
        .unwrap_or_else(now_rfc3339);

    json!({
        "schemaVersion": 1,
        "currentLevelId": current_level_id,
        "levels": Value::Object(merged_levels),
        "dailyChallenges": Value::Object(merged_daily),
        "settings": settings,
        "activeSession": active_session,
        "activeDailySession": active_daily_session,
        "updatedAt": updated_at
    })
}
