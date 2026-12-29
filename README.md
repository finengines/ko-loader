# KO Loader

A Mac app for loading and removing samples on the teenage engineering EP-133 K.O. II.
You build the whole load first, then send it. You can keep several named loads on this Mac and send only the one you pick. Backups stay in PatchStudio.

Site: [`site/`](site/). Open source, MIT.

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
If that bank is full, Enter puts the sound in the next bank with room.

On first launch, choose the folder that holds your samples, and the folder where PatchStudio saves backups.
Pin folders you load from often. They sit under search. Pin this folder adds the one you're in.

Each named load is saved on this Mac. Switching loads never writes the KO II.

## What keeps the device safe

- It can only list, read, add and delete sounds in slots 1–999. There is no code for firmware, formatting or writing projects.
- One message at a time, waiting for each reply. Every upload is checked against the device's own checksum.
- It won't connect while PatchStudio or EP Toolkit is open.
- It needs a PatchStudio backup from the last 7 days before sending.
- Anything removed or replaced is in that backup, or gets copied to the Mac first.
- It stops at the first problem, and sends nothing more after a device fault until a restart.

Quit PatchStudio before you connect. Make a backup first.

## Install

Download the latest signed Mac build from
[GitHub Releases](https://github.com/finengines/ko-loader/releases).
Open the `.dmg` and drag KO Loader to Applications.

To build it yourself, you need a Mac, Node, pnpm, and Rust.

```sh
git clone https://github.com/finengines/ko-loader.git
cd ko-loader
pnpm install
pnpm tauri build
```

The app is written to `src-tauri/target/release/bundle/`.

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

To preview the site:

```sh
python3 -m http.server 4173 --directory site
```

Hardware examples in `src-tauri/examples` can write to a real KO II. Read them
before you run them. They stop if the device does not match the backup.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## Credits

Not affiliated with teenage engineering. The USB protocol comes from community research,
mainly `ep-series-sysex` and [ep133-krate](https://github.com/icherniukh/ep133-krate).
`src-tauri/tests/fixtures/sniffer-upload-kick-official.jsonl` is from ep133-krate (MIT).
See [NOTICE.md](NOTICE.md).

## License

MIT. See [LICENSE](LICENSE).
