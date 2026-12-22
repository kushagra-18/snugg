# Sync protocol

Snugg syncs by copying immutable, encrypted files to storage you choose. The
storage needs no logic of its own: it lists, stores, returns and deletes files.
Google Drive is the only provider today, and backup folders use the same layout.
The files themselves are described in [VAULT_FORMAT.md](VAULT_FORMAT.md).

## When it runs

While Snugg is open and the vault is unlocked: on unlocking, after changes, when
the connection returns, at the interval in Settings, and when you ask. Nothing
runs when Snugg is closed or locked.

## One round

1. List the remote.
2. Reconcile `vault.header`: verify its MAC, then the higher `revision` wins, and
   ties go to the larger `mac`, compared as bytes.
3. Merge unseen snapshots, then unseen operations.
4. Upload objects, then the operations that mention them, so a reference never
   appears before its data.
5. When 64 or more operations are present, upload a snapshot, then delete the
   operations and older snapshots it covers.
6. Delete the objects of permanently deleted items.
7. Download missing objects, unless files are set to stay in the cloud. Pinned
   items and collections are always downloaded.

A vault's first header is uploaded last, so a half-uploaded vault is never
offered to another device. Stopping anywhere is safe: every step can be repeated.

## Merging

Every register is last-writer-wins, by Lamport clock and then device id. The
result doesn't depend on the order files arrive in, or on seeing one twice.
Property tests check this, and a simulated remote that fails at random checks
that devices still end up equal.

## Conflicts

Last-writer-wins is fine for a star or a tag. It isn't for something you wrote.
So content is stored as versions, each naming the one it was written on top of.

- Two versions that don't descend from each other are a **conflict**. Both are
  kept, one is shown, and Snugg asks which you want. You can keep either or both.
- Identical edits aren't a conflict.
- Names, tags, collections, notes on files and favorites are single values: the
  later change wins and the earlier one is not kept.
- **Deleting forever wins over an edit.** If one device permanently deletes an
  item while another edits it offline, it stays deleted. Moving to the trash
  isn't like that: the edit survives and the item can be put back.

## Google Drive

- Drive allows several files with one name. Snugg finds its files by private
  properties and treats duplicates as one: they hold the same encrypted record.
- After a full listing, later rounds ask Drive's change feed what's new. The
  place in the feed and the known files are kept in the encrypted database. If
  Drive rejects the place, or a day has passed, Snugg lists everything again.
- Files over 4 MiB use resumable uploads.
- Rate limits and server errors are retried with exponential backoff and jitter.
  If a round still fails, the next one waits 15 seconds, then doubles, up to the
  normal interval.

## What storage can do to you

It can lose files, withhold them or serve old ones. Changed or swapped files fail
authentication and are reported. A device that has synced before ignores older
state. A new device can't tell that it was given an old vault. Snugg doesn't
claim to prevent rollback.

Sync isn't a backup: a deletion on one device reaches all of them.
