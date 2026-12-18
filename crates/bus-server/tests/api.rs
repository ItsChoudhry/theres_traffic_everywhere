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

#[tokio::test]
async fn daily_leaderboard_orders_by_first_clear_with_grade_and_time() {
    let app = test_app();

    // Unauthenticated -> 401
    let res = app
        .clone()
        .oneshot(
            Request::get("/api/v1/daily/2026-12-18/leaderboard")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);

    // Register 3 players: Alice, Bob, Carol
    let mut cookies = Vec::new();
    for (name, pin) in [("Alice", "1234"), ("Bob", "2345"), ("Carol", "3456")] {
        let res = app
            .clone()
            .oneshot(
                Request::post("/api/v1/auth/register")
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(json!({ "name": name, "pin": pin }).to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED);
        cookies.push(extract_cookie_pair(&res));
    }
    let (alice_cookie, bob_cookie, carol_cookie) = (&cookies[0], &cookies[1], &cookies[2]);

    // Invalid date_key -> 400
    let res = app
        .clone()
        .oneshot(
            Request::get("/api/v1/daily/not-a-date/leaderboard")
                .header(header::COOKIE, alice_cookie)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);

    // Alice finishes first (grade A, 245s, 48 moves)
    let alice_prog = json!({
        "schemaVersion": 1,
        "currentLevelId": "level-01",
        "levels": {},
        "dailyChallenges": {
            "2026-12-18": {
                "dateKey": "2026-12-18",
                "status": "won",
                "moves": 48,
                "grade": "A",
                "elapsedSeconds": 245,
                "startedAt": "2026-12-18T10:00:00Z",
                "completedAt": "2026-12-18T10:04:05Z"
            }
        },
        "settings": { "speedMultiplier": 1, "soundEnabled": true, "graphicsQuality": "normal" },
        "activeSession": null,
        "updatedAt": "2026-12-18T10:04:05Z"
    });
    let res = app
        .clone()
        .oneshot(
            Request::put("/api/v1/progress")
                .header(header::COOKIE, alice_cookie)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(alice_prog.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);

    // Bob finishes second (grade A+, 180s, 41 moves)
    let bob_prog = json!({
        "schemaVersion": 1,
        "currentLevelId": "level-01",
        "levels": {},
        "dailyChallenges": {
            "2026-12-18": {
                "dateKey": "2026-12-18",
                "status": "won",
                "moves": 41,
                "grade": "A+",
                "elapsedSeconds": 180,
                "startedAt": "2026-12-18T10:10:00Z",
                "completedAt": "2026-12-18T10:13:00Z"
            }
        },
        "settings": { "speedMultiplier": 1, "soundEnabled": true, "graphicsQuality": "normal" },
        "activeSession": null,
        "updatedAt": "2026-12-18T10:13:00Z"
    });
    let res = app
        .clone()
        .oneshot(
            Request::put("/api/v1/progress")
                .header(header::COOKIE, bob_cookie)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(bob_prog.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);

    // Carol loses today's daily -> must NOT appear on finishers leaderboard
    let carol_prog = json!({
        "schemaVersion": 1,
        "currentLevelId": "level-01",
        "levels": {},
        "dailyChallenges": {
            "2026-12-18": {
                "dateKey": "2026-12-18",
                "status": "lost",
                "moves": 19,
                "startedAt": "2026-12-18T10:05:00Z",
                "completedAt": "2026-12-18T10:07:00Z"
            }
        },
        "settings": { "speedMultiplier": 1, "soundEnabled": true, "graphicsQuality": "normal" },
        "activeSession": null,
        "updatedAt": "2026-12-18T10:07:00Z"
    });
    let res = app
        .clone()
        .oneshot(
            Request::put("/api/v1/progress")
                .header(header::COOKIE, carol_cookie)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(carol_prog.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);

    // Re-syncing Alice later must preserve her #1 spot!
    let res = app
        .clone()
        .oneshot(
            Request::put("/api/v1/progress")
                .header(header::COOKIE, alice_cookie)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(alice_prog.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);

    // Fetch leaderboard as Bob -> Alice #1, Bob #2 (isSelf: true)
    let res = app
        .oneshot(
            Request::get("/api/v1/daily/2026-12-18/leaderboard")
                .header(header::COOKIE, bob_cookie)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let board = read_json(res).await;
    assert_eq!(board["dateKey"], "2026-12-18");
    assert_eq!(board["totalFinishers"], 2);
    assert_eq!(board["myRank"], 2);
    let entries = board["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0]["rank"], 1);
    assert_eq!(entries[0]["displayName"], "Alice");
    assert_eq!(entries[0]["grade"], "A");
    assert_eq!(entries[0]["elapsedSeconds"], 245);
    assert_eq!(entries[0]["moves"], 48);
    assert_eq!(entries[0]["isSelf"], false);
    assert_eq!(entries[1]["rank"], 2);
    assert_eq!(entries[1]["displayName"], "Bob");
    assert_eq!(entries[1]["grade"], "A+");
    assert_eq!(entries[1]["elapsedSeconds"], 180);
    assert_eq!(entries[1]["moves"], 41);
    assert_eq!(entries[1]["isSelf"], true);
}
