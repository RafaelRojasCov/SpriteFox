// Evita una ventana de consola extra en Windows en release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `spritefox-app mcp [--files]`: servidor MCP por stdio para Claude, sin ventana.
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("mcp") {
        spritefox_app_lib::mcp::serve(args.iter().any(|a| a == "--files"));
        return;
    }
    spritefox_app_lib::run()
}
