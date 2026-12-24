// Release builds on Windows should not open a console behind the window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{sync::Arc, time::Duration};

use axum::{
    Json, Router,
    extract::State,
    http::{HeaderName, HeaderValue, Method, header},
    routing::post,
};
use tauri::{WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tokio::{sync::Mutex, task::JoinHandle};
use tower_http::cors::CorsLayer;

// Where Tauri serves the bundled page: macOS/Linux, then Windows.
const PAGE_ORIGINS: [&str; 2] = ["tauri://localhost", "http://tauri.localhost"];

const ASK_BEFORE_CLOSE: &str = r#"
    dispatchEvent(new Event("beforeunload", { cancelable: true })) ||
        confirm("Close ExitZero? Unsaved changes will be lost.")
"#;

/// The web API unchanged, plus access for the desktop page's own origin.
fn desktop_router() -> Router {
    exitzero::api::router()
        .route(
            "/api/desktop/confirm",
            post(confirm).with_state(OpenDialog::default()),
        )
        .layer(
            CorsLayer::new()
                .allow_origin(PAGE_ORIGINS.map(HeaderValue::from_static))
                .allow_methods([Method::GET, Method::POST])
                .allow_headers([
                    header::CONTENT_TYPE,
                    HeaderName::from_static("x-computation-id"),
                ]),
        )
}

type OpenDialog = Arc<Mutex<Option<JoinHandle<bool>>>>;

/// Answers `null` while the dialog is still open; the page then asks again.
async fn confirm(
    State(open): State<OpenDialog>,
    Json(message): Json<String>,
) -> Json<Option<bool>> {
    let mut open = open.lock().await;
    let dialog = open.get_or_insert_with(|| tokio::spawn(ask(message)));
    let Ok(answer) = tokio::time::timeout(Duration::from_secs(4), dialog).await else {
        return Json(None);
    };
    *open = None;
    Json(Some(answer.unwrap_or(false)))
}

async fn ask(message: String) -> bool {
    rfd::AsyncMessageDialog::new()
        .set_title("ExitZero")
        .set_description(message)
        .set_buttons(rfd::MessageButtons::OkCancel)
        .show()
        .await
        == rfd::MessageDialogResult::Ok
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            // Loopback only: the API has no login and must not be reachable from the network.
            let listener =
                tauri::async_runtime::block_on(tokio::net::TcpListener::bind(("127.0.0.1", 0)))?;
            let api = format!("http://{}/api", listener.local_addr()?);
            tauri::async_runtime::spawn(async move {
                if let Err(error) = axum::serve(listener, desktop_router()).await {
                    eprintln!("ExitZero API stopped: {error}");
                }
            });

            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("ExitZero")
                .inner_size(1400.0, 900.0)
                .initialization_script(format!(
                    "window.__EXITZERO_API_BASE_URL__ = {api:?};\n{}",
                    include_str!("confirm.js")
                ))
                // Without a handler macOS drops downloads; accepting saves to Downloads.
                .on_download(|_, _| true)
                .build()?;

            // Webviews skip the page's unsaved-changes warning when a window closes.
            let closing = window.clone();
            window.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let window = closing.clone();
                    let asked = closing.eval_with_callback(ASK_BEFORE_CLOSE, move |answer| {
                        if answer == "true" {
                            let _ = window.destroy();
                        }
                    });
                    if asked.is_ok() {
                        api.prevent_close();
                    }
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("could not start ExitZero");
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use tower::ServiceExt;

    #[tokio::test]
    async fn only_the_desktop_page_may_call_the_api() {
        for (origin, allowed) in [
            ("tauri://localhost", true),
            ("http://tauri.localhost", true),
            ("https://example.com", false),
        ] {
            for path in ["/api/simulate/live", "/api/desktop/confirm"] {
                let request = Request::options(path)
                    .header("origin", origin)
                    .header("access-control-request-method", "POST")
                    .header("access-control-request-headers", "content-type")
                    .body(Body::empty())
                    .unwrap();
                let response = desktop_router().oneshot(request).await.unwrap();
                assert_eq!(response.status(), StatusCode::OK);
                assert_eq!(
                    response
                        .headers()
                        .get("access-control-allow-origin")
                        .is_some_and(|value| value == origin),
                    allowed,
                    "{origin} {path}"
                );
            }
        }
    }
}
