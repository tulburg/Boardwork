// The Boardwork desktop shell (S-4): one main window showing the web app, signed in through the
// same GitHub sign-in. boardwork:// links open boards and sessions here, artifacts open in their
// own windows, and the web app's notifications show as system notifications.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_notification::NotificationExt;

// Where the web app lives: the dev server in development, BOARDWORK_WEB_URL otherwise.
fn web_url() -> String {
    std::env::var("BOARDWORK_WEB_URL").unwrap_or_else(|_| "http://localhost:3000".into())
}

// boardwork://session/<id>, boardwork://board/<id> and boardwork://share/<token> (a session share
// link, S-18) become /session/<id>, /board/<id> and /share/<token>.
fn web_path(link: &url::Url) -> Option<String> {
    let kind = link.host_str()?;
    let id = link.path().trim_start_matches('/');
    let ok = !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    match kind {
        "session" | "board" | "share" if ok => Some(format!("/{kind}/{id}")),
        _ => None,
    }
}

fn open_link(app: &AppHandle, link: &url::Url) {
    if let Some(path) = web_path(link) {
        open_path(app, &path);
    }
}

// A notification's page: an app path such as /session/<id> or /board/<id>/chat, nothing else.
fn notification_path(url: &str) -> Option<String> {
    let rest = url.strip_prefix('/')?;
    let ok = !rest.is_empty()
        && !rest.starts_with('/')
        && !rest.split('/').any(|p| p.is_empty() || p == "." || p == "..")
        && rest.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '_' | '-'));
    ok.then(|| url.to_string())
}

// Shows a page of the web app in the main window and brings the window forward.
fn open_path(app: &AppHandle, path: &str) {
    eprintln!("boardwork: opening {path}");
    if let Some(win) = app.get_webview_window("main") {
        if let Ok(target) = format!("{}{}", web_url(), path).parse() {
            let _ = win.navigate(target);
        }
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

#[tauri::command]
fn open_artifact(app: AppHandle, url: String, title: Option<String>) -> Result<String, String> {
    let target: url::Url = url.parse().map_err(|_| "not a valid url".to_string())?;
    if !matches!(target.scheme(), "http" | "https") {
        return Err("artifacts open over http or https only".into());
    }
    let label = format!("artifact-{}", app.webview_windows().len());
    WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(target))
        .title(title.unwrap_or_else(|| "Artifact".into()))
        .inner_size(1100.0, 760.0)
        .build()
        .map_err(|e| e.to_string())?;
    eprintln!("boardwork: artifact window {label}");
    Ok(label)
}

#[tauri::command]
fn notify(app: AppHandle, title: String, body: String, url: Option<String>) -> Result<(), String> {
    eprintln!("boardwork: notification {title}");
    let mut n = app.notification().builder().title(title).body(body);
    // A click on the notification opens this page (see the action handler in main).
    if let Some(path) = url.as_deref().and_then(notification_path) {
        n = n.extra("url", path);
    }
    n.show().map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![open_artifact, notify])
        .setup(|app| {
            // The main window shows the web app, so the desktop app is signed in the same way.
            let start: url::Url = web_url().parse().expect("BOARDWORK_WEB_URL is not a valid url");
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(start))
                .title("Boardwork")
                .inner_size(1280.0, 820.0)
                .build()?;
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for link in event.urls() {
                    open_link(&handle, &link);
                }
            });
            // A click on a notification opens its page in the main window.
            let handle = app.handle().clone();
            app.notification().on_action(move |action| {
                if action.action_id() != "tap" { return }
                let path = action.notification().and_then(|n| n.extra().get("url")).and_then(|v| v.as_str()).and_then(notification_path);
                if let Some(path) = path {
                    let h = handle.clone();
                    let _ = handle.run_on_main_thread(move || open_path(&h, &path));
                }
            })?;
            if let Ok(Some(links)) = app.deep_link().get_current() {
                for link in links {
                    open_link(app.handle(), &link);
                }
            }
            // Smoke checks for the desktop features, run only when asked.
            if std::env::var("BOARDWORK_SMOKE").is_ok() {
                let h = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(2));
                    let _ = notify(h.clone(), "Boardwork".into(), "Test notification".into(), Some("/".into()));
                    let h2 = h.clone();
                    let _ = h.run_on_main_thread(move || {
                        let _ = open_artifact(h2, "https://example.com".into(), Some("Test artifact".into()));
                    });
                });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running the Boardwork desktop app");
}

#[cfg(test)]
mod tests {
    use super::{notification_path, web_path};
    fn path(s: &str) -> Option<String> { web_path(&url::Url::parse(s).unwrap()) }
    #[test]
    fn links_become_web_paths() {
        assert_eq!(path("boardwork://session/s_1").as_deref(), Some("/session/s_1"));
        assert_eq!(path("boardwork://board/b-2").as_deref(), Some("/board/b-2"));
        assert_eq!(path("boardwork://share/bws_x-Y_z").as_deref(), Some("/share/bws_x-Y_z"));
        assert_eq!(path("boardwork://share/a%2Fb"), None);
        assert_eq!(path("boardwork://share/a/b"), None);
        assert_eq!(path("boardwork://elsewhere/x"), None);
    }
    #[test]
    fn notification_paths_stay_in_the_app() {
        assert_eq!(notification_path("/session/ses_1").as_deref(), Some("/session/ses_1"));
        assert_eq!(notification_path("/board/b-2/chat").as_deref(), Some("/board/b-2/chat"));
        for bad in ["", "/", "session/x", "//evil.com", "/a//b", "/a/../b", "/a?x=1", "/a#b", "https://evil.com", "/a b", "/a%2Fb"] {
            assert_eq!(notification_path(bad), None, "{bad}");
        }
    }
}
