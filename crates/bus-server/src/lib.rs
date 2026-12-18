pub mod auth;
pub mod db;
pub mod routes;

use auth::{CookieSecureMode, RateLimiter};
use axum::Router;
use axum::body::Body;
use axum::extract::DefaultBodyLimit;
use axum::http::{HeaderValue, Method, Request, header};
use axum::middleware::{self, Next};
use axum::response::Response;
use axum::routing::{get, post};
use rusqlite::Connection;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::services::{ServeDir, ServeFile};
use tower_http::set_header::SetResponseHeaderLayer;
use tower_http::trace::TraceLayer;

#[derive(Debug, Clone)]
pub struct Config {
    pub bind_addr: String,
    pub database_path: PathBuf,
    pub static_dir: Option<PathBuf>,
    pub cors_origin: Option<String>,
    pub cookie_secure: CookieSecureMode,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            bind_addr: "0.0.0.0:8080".to_string(),
            database_path: PathBuf::from("./data/traffic.db"),
            static_dir: None,
            cors_origin: None,
            cookie_secure: CookieSecureMode::Auto,
        }
    }
}

impl Config {
    pub fn from_env() -> Self {
        let non_empty = |key: &str| {
            std::env::var(key)
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        };
        Self {
            bind_addr: non_empty("BIND_ADDR").unwrap_or_else(|| "0.0.0.0:8080".to_string()),
            database_path: PathBuf::from(
                non_empty("DATABASE_PATH").unwrap_or_else(|| "./data/traffic.db".to_string()),
            ),
            static_dir: non_empty("STATIC_DIR").map(PathBuf::from),
            cors_origin: non_empty("CORS_ORIGIN"),
            cookie_secure: CookieSecureMode::from_env(non_empty("COOKIE_SECURE").as_deref()),
        }
    }
}

pub struct AppState {
    pub db: Arc<Mutex<Connection>>,
    pub config: Config,
    pub auth_limiter: RateLimiter,
}

impl AppState {
    pub fn new(conn: Connection, config: Config) -> Arc<Self> {
        Arc::new(Self {
            db: Arc::new(Mutex::new(conn)),
            config,
            auth_limiter: RateLimiter::new(Duration::from_secs(60), 25),
        })
    }
}

async fn apply_static_cache_headers(req: Request<Body>, next: Next) -> Response {
    let path = req.uri().path().to_string();
    let mut res = next.run(req).await;
    if path.starts_with("/api/") {
        res.headers_mut()
            .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        return res;
    }
    let cache_val = if path.starts_with("/assets/") {
        "public, max-age=31536000, immutable"
    } else if path.starts_with("/models/") {
        "public, max-age=86400"
    } else if path == "/sw.js" || path == "/manifest.webmanifest" || path == "/" || path.ends_with(".html") {
        "no-cache"
    } else {
        "public, max-age=3600"
    };
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static(cache_val));
    res
}

pub fn build_router(state: Arc<AppState>) -> Router {
    let api = Router::new()
        .route("/health", get(routes::health))
        .route("/auth/register", post(routes::auth_register))
        .route("/auth/login", post(routes::auth_login))
        .route("/auth/me", get(routes::auth_me))
        .route("/auth/pin", post(routes::auth_change_pin))
        .route("/auth/logout", post(routes::auth_logout))
        .route(
            "/progress",
            get(routes::progress_get).put(routes::progress_put),
        )
        .route("/levels/{level_id}/complete", post(routes::level_complete))
        .route(
            "/daily/{date_key}/leaderboard",
            get(routes::daily_leaderboard),
        )
        .with_state(state.clone());

    let mut app = Router::new().nest("/api/v1", api);

    if let Some(ref static_dir) = state.config.static_dir {
        let index_path = static_dir.join("index.html");
        let serve = ServeDir::new(static_dir).fallback(ServeFile::new(index_path));
        app = app.fallback_service(serve);
    }

    if let Some(ref cors_origin) = state.config.cors_origin
        && let Ok(origin_val) = HeaderValue::from_str(cors_origin)
    {
        let cors = CorsLayer::new()
            .allow_origin(AllowOrigin::exact(origin_val))
            .allow_methods([Method::GET, Method::POST, Method::PUT, Method::OPTIONS])
            .allow_headers([header::CONTENT_TYPE, header::ACCEPT])
            .allow_credentials(true);
        app = app.layer(cors);
    }

    app.layer(middleware::from_fn(apply_static_cache_headers))
        .layer(DefaultBodyLimit::max(2 * 1024 * 1024))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::X_FRAME_OPTIONS,
            HeaderValue::from_static("DENY"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::REFERRER_POLICY,
            HeaderValue::from_static("same-origin"),
        ))
        .layer(TraceLayer::new_for_http())
}
