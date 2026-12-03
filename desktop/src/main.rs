// The Boardwork desktop shell: one window showing the web app. In development it loads the
// web dev server (bun run dev:web, http://localhost:3000).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running the Boardwork desktop app");
}
