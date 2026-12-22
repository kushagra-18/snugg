fn main() {
    // Bakes in the project's own Google client, if the builder has one.
    println!("cargo:rerun-if-env-changed=SNUGG_GOOGLE_CLIENT_ID");
    println!("cargo:rerun-if-env-changed=SNUGG_GOOGLE_CLIENT_SECRET");
    println!("cargo:rerun-if-env-changed=SNUGG_REPOSITORY");
    println!("cargo:rerun-if-env-changed=SNUGG_UPDATE_KEY");
    tauri_build::build()
}
