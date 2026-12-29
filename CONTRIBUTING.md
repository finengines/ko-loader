# Contributing

Thanks for looking at KO Loader. This app talks to real hardware. Changes that
write to the EP-133 need extra care.

## Before you start

- Read the safety rules in the README.
- Do not add firmware, format, or project-write commands.
- Keep sample writes inside slots 1–999.
- Keep the 16-character name limit and 4 KB block accounting.

## Setup

```sh
pnpm install
pnpm test
pnpm typecheck
(cd src-tauri && cargo test)
```

For a simulated device:

```sh
KO_SIM=path/to/backup.pak pnpm tauri dev
```

## Pull requests

1. Fork the repo and create a branch.
2. Keep the change focused.
3. Run the tests above.
4. Open a pull request and say whether the change can write to a device.

Hardware tests should use empty unused slots, a matching backup, and a stop
at the first surprise.

## Reporting bugs

Use GitHub Issues. Include macOS version, KO II firmware if you know it, and
whether PatchStudio was open. Do not attach a full sample library.
