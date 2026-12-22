//! The macOS menu bar. Other systems keep everything inside the window.

use tauri::menu::{AboutMetadata, Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Wry};

pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let item = |id: &str, label: &str, keys: &str| {
        let item = MenuItemBuilder::with_id(id, label);
        if keys.is_empty() { item } else { item.accelerator(keys) }.build(app)
    };
    let snugg = SubmenuBuilder::new(app, "Snugg")
        .about(Some(AboutMetadata::default()))
        .separator()
        .item(&item("settings", "Settings…", "Cmd+,")?)
        .item(&item("lock", "Lock Vault", "Cmd+L")?)
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;
    let file = SubmenuBuilder::new(app, "File")
        .item(&item("new-note", "New Note", "Cmd+N")?)
        .item(&item("new-secret", "New Secret…", "Shift+Cmd+N")?)
        .separator()
        .item(&item("add-files", "Add Files…", "Cmd+O")?)
        .item(&item("add-folder", "Add Folder…", "Shift+Cmd+O")?)
        .separator()
        .close_window()
        .build()?;
    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .item(&item("find", "Find", "Cmd+F")?)
        .build()?;
    let view = SubmenuBuilder::new(app, "View")
        .item(&item("grid", "As Grid", "Cmd+1")?)
        .item(&item("list", "As List", "Cmd+2")?)
        .item(&item("sidebar", "Sidebar", "Cmd+\\")?)
        .item(&item("info", "Info", "Cmd+I")?)
        .separator()
        .fullscreen()
        .build()?;
    let window = SubmenuBuilder::new(app, "Window").minimize().maximize().build()?;
    let help =
        SubmenuBuilder::new(app, "Help").item(&item("tour", "Show the Tour", "")?).build()?;
    app.on_menu_event(|app, event| drop(app.emit("menu", event.id().as_ref())));
    MenuBuilder::new(app).items(&[&snugg, &file, &edit, &view, &window, &help]).build()
}
