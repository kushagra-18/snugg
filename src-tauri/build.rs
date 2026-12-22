fn main() {
    // Bakes in the project's own Google client, if the builder has one.
    println!("cargo:rerun-if-env-changed=SNUGG_GOOGLE_CLIENT_ID");
    println!("cargo:rerun-if-env-changed=SNUGG_GOOGLE_CLIENT_SECRET");
    tauri_build::build()
}
