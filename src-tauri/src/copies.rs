//! Safety copies of every sound we send or remove, filed by checksum.

use std::fs;
use std::path::PathBuf;

use crate::audio::wav;
use crate::error::Result;

#[derive(Clone)]
pub struct Copies {
    folder: PathBuf,
}

impl Copies {
    pub fn new(folder: PathBuf) -> Result<Self> {
        fs::create_dir_all(&folder)?;
        Ok(Self { folder })
    }

    fn path(&self, crc: u32, bytes: u32) -> PathBuf {
        self.folder.join(format!("{crc:08x}-{bytes}.wav"))
    }

    pub fn has(&self, crc: u32, bytes: u32) -> bool {
        self.path(crc, bytes).exists()
    }

    pub fn load(&self, crc: u32, bytes: u32) -> Result<Vec<u8>> {
        Ok(fs::read(self.path(crc, bytes))?)
    }

    pub fn save(&self, pcm: &[u8], channels: u16, rate: u32) -> Result<()> {
        let path = self.path(crc32fast::hash(pcm), pcm.len() as u32);
        if !path.exists() {
            // Rename last, so a half-written file is never mistaken for a copy.
            let partial = path.with_extension("partial");
            fs::write(&partial, wav::write(pcm, channels, rate))?;
            fs::rename(partial, path)?;
        }
        Ok(())
    }
}
