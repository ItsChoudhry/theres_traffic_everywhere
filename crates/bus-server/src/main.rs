use bus_server::auth::{generate_salt, hash_pin, validate_name, validate_pin};
use bus_server::{AppState, Config, build_router, db};
use std::net::SocketAddr;
use std::process::ExitCode;
use tokio::net::TcpListener;
use tracing::info;
use tracing_subscriber::EnvFilter;

fn run_reset_pin(args: &[String]) -> ExitCode {
    if args.len() != 2 {
        eprintln!("Usage: bus-server reset-pin <name> <new-pin>");
        return ExitCode::from(2);
    }
    let (_, username_lower) = match validate_name(&args[0]) {
        Ok(v) => v,
        Err(msg) => {
            eprintln!("Error: {msg}");
            return ExitCode::FAILURE;
        }
    };
    let new_pin = match validate_pin(&args[1]) {
        Ok(v) => v,
        Err(msg) => {
            eprintln!("Error: {msg}");
            return ExitCode::FAILURE;
        }
    };

    let config = Config::from_env();
    let conn = match db::open_db(&config.database_path) {
        Ok(c) => c,
        Err(e) => {
            eprintln!(
                "Error opening database at {}: {e}",
                config.database_path.display()
            );
            return ExitCode::FAILURE;
        }
    };
    let Some(user) = (match db::find_user_by_name(&conn, &username_lower) {
        Ok(u) => u,
        Err(e) => {
            eprintln!("Database error: {e}");
            return ExitCode::FAILURE;
        }
    }) else {
        eprintln!("No user found named '{}'.", args[0].trim());
        return ExitCode::FAILURE;
    };

    let salt = generate_salt();
    let hash = hash_pin(&new_pin, &salt);
    if let Err(e) = db::update_user_pin(&conn, &user.id, &salt, &hash) {
        eprintln!("Failed to update PIN: {e}");
        return ExitCode::FAILURE;
    }
    println!("PIN reset for '{}'.", user.display_name);
    ExitCode::SUCCESS
}

#[tokio::main]
async fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(cmd) = args.first()
        && cmd == "reset-pin"
    {
        return run_reset_pin(&args[1..]);
    }

    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("bus_server=info,tower_http=info"));
    tracing_subscriber::fmt().with_env_filter(filter).init();

    let config = Config::from_env();
    let conn = db::open_db(&config.database_path).expect("failed to initialize SQLite database");
    info!(
        db = %config.database_path.display(),
        static_dir = ?config.static_dir,
        "initialized bus-server"
    );

    let addr: SocketAddr = config
        .bind_addr
        .parse()
        .expect("BIND_ADDR must be a valid host:port socket address");
    let state = AppState::new(conn, config);
    let app = build_router(state);

    let listener = TcpListener::bind(addr)
        .await
        .expect("failed to bind TCP listener");
    info!(%addr, "listening");

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .expect("server exited with error");
    ExitCode::SUCCESS
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sig.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    info!("shutdown signal received, draining connections");
}
