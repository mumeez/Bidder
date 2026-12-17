#[cfg(target_os = "macos")]
#[tauri::command]
fn set_dock_icon(app: tauri::AppHandle, icon: String) -> Result<(), String> {
    use objc2::{AnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::NSData;

    let name = match icon.as_str() {
        "architect" => "Architect",
        "craftsman" => "Craftsman",
        "foreman" => "Foreman",
        "draftsman" => "Draftsman",
        _ => return Err("Unknown mascot".into()),
    };
    let asset = app
        .asset_resolver()
        .get(format!("assets/icons/BidderIcon-Lookout-{name}.png"))
        .ok_or("Missing mascot artwork")?;
    let main = MainThreadMarker::new().ok_or("Dock changes require the main thread")?;
    let image = NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(asset.bytes()))
        .ok_or("Invalid mascot image")?;
    let application = NSApplication::sharedApplication(main);
    // SAFETY: AppKit requires a non-null image on the main thread.
    unsafe { application.setApplicationIconImage(Some(&image)) };
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.invoke_handler(tauri::generate_handler![set_dock_icon]);
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
