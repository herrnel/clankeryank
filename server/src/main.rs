//! Run with
//!
//! ```not_rust
//! cargo run -p example-readme
//! ```

use axum::{
    extract::{State, Query},
    http::StatusCode,
    response::IntoResponse,
    routing::{get, post, delete},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tokio::sync::RwLock;

type AppState = Arc<RwLock<Vec<Block>>>;

#[derive(Clone, Debug, Serialize, Deserialize)]
struct InputBlock {
    file_path: String,
    line_start: u32, 
    line_end: u32,
    text: String,
}


#[derive(Clone, Debug, Serialize, Deserialize)]
struct Block {
    id: u64, // Unique identifier for the block
    file_path: String,
    line_start: u32, 
    line_end: u32,
    text: String,
}

#[derive(Deserialize)]
struct GetParams {
    since: Option<u64>,
}

#[tokio::main]
async fn main() {
    // initialize tracing
    use tracing_subscriber::{fmt, EnvFilter};

    // Use "RUST_LOG" if set, otherwise default everything to info.
   fmt()
       .with_env_filter(
           EnvFilter::try_from_default_env()
               .unwrap_or_else(|_| EnvFilter::new("info")),
       )
       .init();

    let state: AppState = Arc::new(RwLock::new(Vec::new()));

    // build our application with a route
    let app = Router::new()
        .route("/ping", get(ping))
        // Nvim pushes the next block here
        .route("/append-block", post(append_block))
        // Pi pulls the most recent context from here
        .route("/get-context", get(get_context))
        .route("/clear-context", delete(clear_context))
        .with_state(state);

    // run our app with hyper
    let listener = tokio::net::TcpListener::bind("127.0.0.1:3000")
        .await
        .unwrap();
    tracing::debug!("listening on {}", listener.local_addr().unwrap());
    axum::serve(listener, app).await.unwrap();
}

async fn ping() -> &'static str {
    "ok"
}

async fn append_block(
    State(state): State<AppState>,
    Json(input): Json<InputBlock>,
) -> impl IntoResponse {
    tracing::info!("append_block hit");
    tracing::info!(?input, "got request");

    let mut blocks = state.write().await;
    let id = blocks.last().map(|b| b.id + 1).unwrap_or(1);
    blocks.push(Block { id, ..input_to_block(input)});
    StatusCode::CREATED
}

fn input_to_block(input: InputBlock) -> Block {
    Block {
        id: 0,
        file_path: input.file_path,
        line_start: input.line_start,
        line_end: input.line_end,
        text: input.text
    }
}

async fn get_context(
    State(state): State<AppState>,
    Query(params): Query<GetParams>,
) -> impl IntoResponse {
    let blocks = state.read().await;
    let filtered: Vec<Block> = match params.since {
        Some(id) => blocks.iter().filter(|b| b.id > id).cloned().collect(),
        None => blocks.clone(),
    };
    (StatusCode::OK, Json(filtered))
}

async fn clear_context(
   State(state): State<AppState>, 
) -> impl IntoResponse {
    tracing::info!("Cleared Context");
    state.write().await.clear();
    StatusCode::NO_CONTENT
}

