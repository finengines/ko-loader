//! In-memory index of the sample folders. 100k+ paths scan in a few milliseconds,
//! so there's no database to keep in sync.

use std::path::Path;

use rayon::prelude::*;
use serde::Serialize;
use walkdir::WalkDir;

const EXTENSIONS: [&str; 7] = ["wav", "aif", "aiff", "mp3", "flac", "m4a", "ogg"];
const MAX_ROWS: usize = 20_000;

/// Words that hint at the kind of sound, most specific first. Banks are matched to these by name.
const KINDS: [(&str, &[&str]); 10] = [
    ("loops", &["loop", "loops", "break", "breaks", "breakbeat", "fill", "fills", "bpm"]),
    ("kicks", &["kick", "kicks", "bd", "kik", "bassdrum"]),
    ("snares", &["snare", "snares", "sd", "clap", "claps", "rim", "rimshot", "snr"]),
    ("hats", &["hat", "hats", "hh", "hihat", "hihats", "cymbal", "cymbals", "ride", "crash", "openhat", "closedhat"]),
    ("percussion", &["perc", "percs", "percussion", "tom", "toms", "conga", "bongo", "shaker", "tambourine", "cowbell", "clave"]),
    ("bass", &["bass", "sub", "808", "reese", "basses"]),
    ("melodic", &["synth", "pad", "pads", "lead", "chord", "chords", "keys", "piano", "pluck", "stab", "stabs", "melodic", "melody", "guitar", "strings", "organ"]),
    ("vocals", &["vox", "vocal", "vocals", "voice", "acapella", "acapellas", "chant"]),
    ("foley", &["foley", "ambience", "texture", "textures", "field"]),
    ("fx", &["fx", "sfx", "riser", "risers", "impact", "impacts", "noise", "zap", "sweep"]),
];

#[derive(Debug, Clone, Serialize)]
pub struct Entry {
    pub path: String,
    pub kind: Option<&'static str>,
    #[serde(rename = "isLoop")]
    pub is_loop: bool,
    #[serde(skip)]
    lower: String,
    #[serde(skip)]
    name_at: usize,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Folder {
    pub path: String,
    pub count: usize,
}

#[derive(Debug, Default, Serialize)]
pub struct Listing {
    pub folders: Vec<Folder>,
    pub files: Vec<Entry>,
    pub total: usize,
}

#[derive(Default)]
pub struct Library {
    entries: Vec<Entry>,
}

fn words(text: &str) -> impl Iterator<Item = &str> {
    text.split(|c: char| !c.is_alphanumeric()).filter(|word| !word.is_empty())
}

/// The file name is the best clue. The nearest folders break ties.
fn guess_kind(lower: &str) -> Option<&'static str> {
    let find = |text: &str| {
        let words: Vec<&str> = words(text).map(|w| w.trim_end_matches(|c: char| c.is_ascii_digit())).collect();
        let raw: Vec<&str> = self::words(text).collect();
        KINDS.iter().find(|(_, list)| list.iter().any(|w| words.contains(w) || raw.contains(w))).map(|(b, _)| *b)
    };
    let mut parts = lower.rsplit('/');
    let name = parts.next()?;
    find(name).or_else(|| parts.take(2).find_map(find))
}

/// Loops need their exact length, so anything that looks like one is never trimmed.
fn looks_like_loop(lower: &str) -> bool {
    let mut parts = lower.rsplit('/');
    let near: Vec<&str> = parts.by_ref().take(2).collect();
    near.iter().any(|part| {
        words(part).any(|w| {
            matches!(w.trim_end_matches('s'), "loop" | "break" | "breakbeat" | "bpm" | "fill")
                || w.strip_suffix("bpm").is_some_and(|n| n.parse::<u16>().is_ok())
        })
    })
}

impl Entry {
    fn new(path: String) -> Self {
        let lower = path.to_lowercase();
        let name_at = lower.rfind('/').map_or(0, |i| i + 1);
        Self { kind: guess_kind(&lower), is_loop: looks_like_loop(&lower), path, lower, name_at }
    }
}

fn is_sample(path: &Path) -> bool {
    let hidden = path.file_name().is_none_or(|name| name.to_string_lossy().starts_with('.'));
    let extension = path.extension().and_then(|e| e.to_str()).map(str::to_lowercase);
    !hidden && extension.is_some_and(|e| EXTENSIONS.contains(&e.as_str()))
}

impl Library {
    pub fn scan(roots: &[String]) -> Self {
        let paths = roots.par_iter().flat_map_iter(|root| {
            WalkDir::new(root)
                .into_iter()
                .filter_map(|item| item.ok())
                .filter(|item| item.file_type().is_file() && is_sample(item.path()))
                .filter_map(|item| item.into_path().into_os_string().into_string().ok())
        });
        Self::from_paths(paths.collect())
    }

    pub fn from_paths(paths: Vec<String>) -> Self {
        let mut entries: Vec<Entry> = paths.into_par_iter().map(Entry::new).collect();
        entries.par_sort_unstable_by(|a, b| a.path.cmp(&b.path));
        entries.dedup_by(|a, b| a.path == b.path);
        Self { entries }
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    fn inside(&self, folder: &str) -> &[Entry] {
        let prefix = format!("{folder}/");
        let start = self.entries.partition_point(|e| e.path.as_str() < prefix.as_str());
        let length = self.entries[start..].partition_point(|e| e.path.starts_with(&prefix));
        &self.entries[start..start + length]
    }

    /// With no search it behaves like Finder. With one it looks through every subfolder.
    pub fn browse(&self, folder: &str, query: &str, kind: Option<&str>) -> Listing {
        let scope = self.inside(folder);
        if query.trim().is_empty() && kind.is_none() {
            return self.list_folder(folder, scope);
        }
        let query = query.to_lowercase();
        let terms: Vec<&str> = query.split_whitespace().collect();
        let skip = folder.len();
        let mut hits: Vec<(bool, &Entry)> = scope
            .par_iter()
            .filter(|e| kind.is_none_or(|k| e.kind == Some(k)))
            .filter(|e| terms.iter().all(|t| e.lower.get(skip..).unwrap_or(&e.lower).contains(t)))
            .map(|e| (!terms.iter().all(|t| e.lower[e.name_at..].contains(t)), e))
            .collect();
        // Matches in the file name come before matches in a folder name.
        hits.sort_by_key(|(in_folder_only, _)| *in_folder_only);
        Listing {
            folders: vec![],
            total: hits.len(),
            files: hits.into_iter().take(MAX_ROWS).map(|(_, e)| e.clone()).collect(),
        }
    }

    fn list_folder(&self, folder: &str, scope: &[Entry]) -> Listing {
        let mut listing = Listing { total: scope.len(), ..Default::default() };
        for entry in scope {
            match entry.path[folder.len() + 1..].split_once('/') {
                Some((child, _)) => {
                    let path = format!("{folder}/{child}");
                    match listing.folders.last_mut() {
                        Some(last) if last.path == path => last.count += 1,
                        _ => listing.folders.push(Folder { path, count: 1 }),
                    }
                }
                None if listing.files.len() < MAX_ROWS => listing.files.push(entry.clone()),
                None => {}
            }
        }
        listing
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn library() -> Library {
        Library::from_paths(
            [
                "/s/Pack A/Kicks/Hard 01.wav",
                "/s/Pack A/Hats/Open Hat 3.wav",
                "/s/Pack A/readme kick.wav",
                "/s/Pack B/Loops/174bpm Amen.wav",
                "/s/Pack B/Snare12.wav",
                "/s/top.wav",
            ]
            .map(String::from)
            .to_vec(),
        )
    }

    #[test]
    fn browses_like_finder() {
        let listing = library().browse("/s", "", None);
        assert_eq!(listing.folders, [Folder { path: "/s/Pack A".into(), count: 3 }, Folder { path: "/s/Pack B".into(), count: 2 }]);
        assert_eq!(listing.files.len(), 1);
        assert_eq!(listing.total, 6);
    }

    #[test]
    fn searches_every_word_with_name_matches_first() {
        let hits = library().browse("/s", "kick PACK", None);
        assert_eq!(hits.total, 2);
        let hits = library().browse("/s", "kick", None);
        assert_eq!(hits.files[0].path, "/s/Pack A/readme kick.wav");
        assert_eq!(library().browse("/s/Pack B", "kick", None).total, 0);
    }

    #[test]
    fn guesses_kinds_and_loops() {
        let kind = |path: &str| guess_kind(&path.to_lowercase());
        assert_eq!(kind("/s/Pack A/Kicks/Hard 01.wav"), Some("kicks"));
        assert_eq!(kind("/s/Pack B/Snare12.wav"), Some("snares"));
        assert_eq!(kind("/s/Hats/Open Hat 3.wav"), Some("hats"));
        assert_eq!(kind("/s/808 long.wav"), Some("bass"));
        assert_eq!(kind("/s/that thing.wav"), None);
        assert!(looks_like_loop("/s/loops/174bpm amen.wav"));
        assert!(!looks_like_loop("/s/kicks/hard 01.wav"));
    }
}
