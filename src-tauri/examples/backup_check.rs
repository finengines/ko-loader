//! Prints how many sounds a backup holds and which slots each project uses:
//! `cargo run --example backup_check -- <backup.pak>`
fn main() {
    let path = std::env::args().nth(1).expect("path to a .pak");
    let backup = ko_loader_lib::backup::read(path.as_ref()).expect("readable backup");
    println!("{} sounds", backup.sounds.len());
    for (slot, projects) in &backup.used_by {
        println!("{slot} {projects:?}");
    }
}
