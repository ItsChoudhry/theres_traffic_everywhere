use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use bus_server::{AppState, Config, build_router, db};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

fn test_app() -> axum::Router {
    let conn = db::open_in_memory_db().expect("in-memory sqlite");
    let state = AppState::new(conn, Config::default());
    build_router(state)
}

async fn read_json(res: axum::response::Response) -> Value {
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&bytes).unwrap()
}

fn extract_cookie_pair(res: &axum::response::Response) -> String {
    let raw = res
        .headers()
        .get(header::SET_COOKIE)
        .expect("expected Set-Cookie header")
        .to_str()
        .unwrap();
    raw.split(';').next().unwrap().to_string()
}

#[tokio::test]
async fn health_and_unauthenticated_guards() {
    let app = test_app();

    let res = app
        .clone()
        .oneshot(Request::get("/api/v1/health").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(read_json(res).await["status"], "ok");

    let res = app
        .clone()
        .oneshot(Request::get("/api/v1/auth/me").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);

    let res = app
        .oneshot(Request::get("/api/v1/progress").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn register_login_case_insensitive_and_cookie_recovery() {
    let app = test_app();

    // Register "Sarah" with PIN "2468" over HTTPS proxy -> Secure flag set
    let res = app
        .clone()
        .oneshot(
            Request::post("/api/v1/auth/register")
                .header(header::CONTENT_TYPE, "application/json")
                .header("x-forwarded-proto", "https")
                .body(Body::from(json!({ "name": "Sarah", "pin": "2468" }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::CREATED);
    let set_cookie = res.headers().get(header::SET_COOKIE).unwrap().to_str().unwrap().to_string();
    assert!(set_cookie.contains("HttpOnly"));
    assert!(set_cookie.contains("Secure"));
    let cookie1 = extract_cookie_pair(&res);
    assert_eq!(read_json(res).await["displayName"], "Sarah");

    // Duplicate registration (different casing) -> 409 Conflict
    let res = app
        .clone()
        .oneshot(
            Request::post("/api/v1/auth/register")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(json!({ "name": "sarah", "pin": "9999" }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::CONFLICT);

    // Save Lv 1 completion
    let res = app
        .clone()
        .oneshot(
            Request::post("/api/v1/levels/level-01/complete")
                .header(header::COOKIE, &cookie1)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(json!({ "moves": 12, "pureClear": true, "grade": "A+" }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);

    // Wrong PIN -> 401
    let res = app
        .clone()
        .oneshot(
            Request::post("/api/v1/auth/login")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(json!({ "name": "sarah", "pin": "0000" }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);

    // Fresh device / cleared cookies: log back in as "sarah" + "2468"
    let res = app
        .clone()
        .oneshot(
            Request::post("/api/v1/auth/login")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(json!({ "name": "sarah", "pin": "2468" }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let cookie2 = extract_cookie_pair(&res);
    assert_eq!(read_json(res).await["displayName"], "Sarah");

    // Progress is still right there in SQLite!
    let res = app
        .clone()
        .oneshot(
            Request::get("/api/v1/progress")
                .header(header::COOKIE, &cookie2)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let prog = read_json(res).await;
    assert_eq!(prog["levels"]["level-01"]["bestGrade"], "A+");
    assert_eq!(prog["levels"]["level-01"]["bestMoves"], 12);

    // Logout clears cookie1 without affecting cookie2
    let res = app
        .clone()
        .oneshot(
            Request::post("/api/v1/auth/logout")
                .header(header::COOKIE, &cookie1)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);

    let res = app
        .clone()
        .oneshot(
            Request::get("/api/v1/auth/me")
                .header(header::COOKIE, &cookie1)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);

    let res = app
        .oneshot(
            Request::get("/api/v1/auth/me")
                .header(header::COOKIE, &cookie2)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
}

#[tokio::test]
async fn progress_monotonic_merge_and_replace() {
    let app = test_app();

    let res = app
        .clone()
        .oneshot(
            Request::post("/api/v1/auth/register")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(json!({ "name": "Emma", "pin": "1234" }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let cookie = extract_cookie_pair(&res);

    let p1 = json!({
        "schemaVersion": 1,
        "currentLevelId": "level-02",
        "levels": {
            "level-01": { "completed": true, "bestMoves": 10, "pureClear": true, "bestGrade": "A+", "updatedAt": "2026-12-17T10:00:00Z" }
        },
        "dailyChallenges": {
            "2026-12-17": { "dateKey": "2026-12-17", "status": "won", "moves": 16, "grade": "A", "startedAt": "2026-12-17T09:00:00Z", "completedAt": "2026-12-17T09:05:00Z" }
        },
        "settings": { "speedMultiplier": 1, "soundEnabled": true, "graphicsQuality": "normal" },
        "activeSession": null,
        "activeDailySession": null,
        "updatedAt": "2026-12-17T10:00:00Z"
    });
    app.clone()
        .oneshot(
            Request::put("/api/v1/progress")
                .header(header::COOKIE, &cookie)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(p1.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();

    let p2 = json!({
        "schemaVersion": 1,
        "currentLevelId": "level-03",
        "levels": {
            "level-01": { "completed": true, "bestMoves": 22, "pureClear": false, "bestGrade": "C", "updatedAt": "2026-12-17T11:00:00Z" },
            "level-02": { "completed": true, "bestMoves": 14, "pureClear": true, "bestGrade": "A", "updatedAt": "2026-12-17T11:00:00Z" }
        },
        "dailyChallenges": {
            "2026-12-17": { "dateKey": "2026-12-17", "status": "in_progress", "moves": null, "startedAt": "2026-12-17T09:00:00Z" }
        },
        "settings": { "speedMultiplier": 2, "soundEnabled": false, "graphicsQuality": "low" },
        "activeSession": null,
        "activeDailySession": null,
        "updatedAt": "2026-12-17T11:00:00Z"
    });
    let res = app
        .clone()
        .oneshot(
            Request::put("/api/v1/progress")
                .header(header::COOKIE, &cookie)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(p2.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let merged = read_json(res).await;
    assert_eq!(merged["levels"]["level-01"]["bestGrade"], "A+");
    assert_eq!(merged["levels"]["level-01"]["bestMoves"], 10);
    assert_eq!(merged["levels"]["level-02"]["bestGrade"], "A");
    assert_eq!(merged["dailyChallenges"]["2026-12-17"]["status"], "won");

    // Explicit replace (Reset Cleared Levels)
    let reset = json!({
        "schemaVersion": 1,
        "currentLevelId": "level-01",
        "levels": {},
        "dailyChallenges": {},
        "settings": { "speedMultiplier": 1, "soundEnabled": true, "graphicsQuality": "normal" },
        "activeSession": null,
        "activeDailySession": null,
        "updatedAt": "2026-12-17T12:00:00Z"
    });
    let res = app
        .oneshot(
            Request::put("/api/v1/progress?replace=1")
                .header(header::COOKIE, &cookie)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(reset.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(read_json(res).await["levels"].as_object().unwrap().len(), 0);
}

#[tokio::test]
async fn change_pin_verifies_current_and_updates_login() {
    let app = test_app();

    let res = app
        .clone()
        .oneshot(
            Request::post("/api/v1/auth/register")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(json!({ "name": "Chloe", "pin": "1111" }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let cookie = extract_cookie_pair(&res);

    // Wrong current PIN -> 401
    let res = app
        .clone()
        .oneshot(
            Request::post("/api/v1/auth/pin")
                .header(header::COOKIE, &cookie)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(json!({ "currentPin": "9999", "newPin": "5678" }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);

    // Valid current PIN -> 200
    let res = app
        .clone()
        .oneshot(
            Request::post("/api/v1/auth/pin")
                .header(header::COOKIE, &cookie)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(json!({ "currentPin": "1111", "newPin": "5678" }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);

    // Old PIN rejected, new PIN accepted
    let res = app
        .clone()
        .oneshot(
            Request::post("/api/v1/auth/login")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(json!({ "name": "Chloe", "pin": "1111" }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);

    let res = app
        .oneshot(
            Request::post("/api/v1/auth/login")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(json!({ "name": "Chloe", "pin": "5678" }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
}
