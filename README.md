# KO Loader

A Mac app for loading and removing samples on the teenage engineering EP-133 K.O. II.
You build the whole load first, then send it. Backups stay in PatchStudio.

## Using it

| Key | Does |
| --- | --- |
| `↑` `↓` | Move and listen. Hold shift to select more |
| `→` `←` | Into a folder, back out |
| `/` | Search |
| `0`–`9` | Add to that bank, or move a staged sound there |
| `enter` | Add to the suggested bank |
| `space` | Play or stop |
| `x` | Switch between the original and how it'll sound on the KO II |
| `[` `]` | Lower or higher quality |
| `m` `t` `l` | Mono/stereo, trim, level |
| `⌫` | Take out of the load, or mark for removal |
| `⌘Z` | Undo |

Suggested banks follow bank names, so rename a bank and suggestions follow.

## What keeps the device safe

- It can only list, read, add and delete sounds in slots 1–999. There is no code for firmware, formatting or writing projects.
- One message at a time, waiting for each reply. Every upload is checked against the device's own checksum.
- It won't connect while PatchStudio or EP Toolkit is open.
- It needs a PatchStudio backup from the last 7 days before sending.
- Anything removed or replaced is in that backup, or gets copied to the Mac first.
- It stops at the first problem, and sends nothing more after a device fault until a restart.

## Development

```sh
pnpm install
pnpm tauri dev                                  # real device
KO_SIM=path/to/backup.pak pnpm tauri dev        # simulated device
pnpm test && (cd src-tauri && cargo test)
pnpm tauri build                                # the .app
```

To test the interface in a browser, run `pnpm dev` and
`KO_SIM=path/to/backup.pak cargo run --example bridge` in `src-tauri`, with
`VITE_HOME` set to your home folder in `.env.development.local`.

## Credits

Not affiliated with teenage engineering. The USB protocol comes from community research,
mainly `ep-series-sysex` and [ep133-krate](https://github.com/icherniukh/ep133-krate).
`src-tauri/tests/fixtures/sniffer-upload-kick-official.jsonl` is from ep133-krate (MIT).
