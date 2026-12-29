# Security

KO Loader talks to an EP-133 K.O. II over USB MIDI SysEx. A bad write can leave
the device needing a power cycle. Treat device bugs as safety issues.

## What this app will not do

- Write firmware
- Format the device
- Write projects
- Talk to slots outside 1–999

## Reporting a vulnerability

Please do not open a public issue for a bug that can brick, wedge, or wipe a
KO II.

Email the maintainer through the GitHub profile for
[finengines](https://github.com/finengines), or use GitHub’s private
vulnerability reporting once the repository is public.

Include:

- What you did
- What the device did
- Firmware version if known
- Whether a power cycle recovered it

## Supported versions

The latest commit on `main` is the supported line until tagged releases exist.
