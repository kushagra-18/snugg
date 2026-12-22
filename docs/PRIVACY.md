# Privacy

The policy itself is at <https://snugg.site/privacy>, from `site/privacy.html`. These
are the technical notes behind it, so change both together.

The people who make Snugg receive nothing from it. There is no Snugg server, no
account, no analytics and no crash reporting.

## Connections Snugg makes

| When | To | What is sent |
| --- | --- | --- |
| You connect Google Drive | Google's sign-in, in your browser | What Google asks you for |
| A connected vault syncs | `googleapis.com` | Encrypted files with random names, and your access token |
| You open the Google Drive window | `googleapis.com` | A request for your account's address and storage use |
| You click a link in a note or in About | Your browser | Whatever that site receives |
| You press **Check for updates**, in builds that have it | GitHub | An ordinary download request |

A vault that isn't connected to Drive makes no connections at all.

## What Google can see

That you use Snugg, and when. How many encrypted files you have, their padded
sizes, and when each was added or removed. Your IP address. Google can't see
names, contents, types, notes, tags or thumbnails.

Snugg asks only for `drive.file`, which covers files Snugg made. It can't read the
rest of your Drive, and never asks for more.

## What stays on your computer

The encrypted vault, your settings, and vault names so you can pick one before
unlocking. Google's refresh token and, if you turn on Touch ID, the vault's key are
in the system's credential store. Copied secrets are cleared from the clipboard,
but a clipboard manager may keep its own copy.

Sync history lists counts and problems, never names, and is forgotten on lock.
