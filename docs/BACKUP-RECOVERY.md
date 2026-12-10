# Backup and recovery

CAST keeps everything on the local machine. Nothing is sent anywhere, so a backup is your only copy.

## What to copy

The data directory. It is `CAST_DATA_DIR` if set, otherwise `.cast-data` in the repository root. The server prints it at start ("Data directory: ...").

| Path in the data directory | What it holds | Needed? |
| --- | --- | --- |
| `cast.db` | Deliveries, findings, decisions, requirements, audit trail, release records | Yes |
| `files/` | The uploaded delivery files | Yes (the SHA-256 checks need them) |
| `cast.db-journal` | Half-finished write, exists only while the server runs or after a crash | Copy it next to `cast.db` if present; never copy `cast.db` alone from a running server |

## How to back up

1. Stop the server (Ctrl+C).
2. Copy the whole data directory to another disk or folder, for example `Copy-Item .cast-data D:\backups\cast-2026-12-09 -Recurse`.
3. Start the server again.

Copy before every upgrade of CAST. Opening a database with a newer build can change its schema (see "Schema version").

## How to restore

1. Stop the server.
2. Move the damaged data directory aside (do not delete it): `Rename-Item .cast-data .cast-data.damaged`.
3. Copy the backup to the data directory path: `Copy-Item D:\backups\cast-2026-12-09 .cast-data -Recurse`.
4. Start the server. It runs the integrity check on `cast.db`. If it starts, the restore worked.
5. Check one delivery in the UI: files list, findings and audit trail are present.

Tested: a database was created, backed up, overwritten with garbage, and the server code refused to open it. After the backup was copied back, it opened with the delivery intact.

## What CAST checks at start

- **Integrity check.** `PRAGMA integrity_check` runs on every open. If it does not return `ok`, CAST refuses to start and prints "failed its integrity check". It does not repair or delete anything. Restore a backup.
- **Schema version.** `PRAGMA user_version` is currently 2. A database with version 0 (made before versioning) is upgraded in place, and all its data stays as it was. A database with a higher version than the build knows is refused: use a newer CAST or restore an older backup.
- **Audit trail.** Audit rows cannot be changed or deleted by SQL. The one exception is deleting a whole delivery, which removes that delivery's audit rows (DECISIONS D36). That delete leaves one record in `deletion_records` (delivery id, time, actor, reason; no content), also blocked from UPDATE and DELETE (DECISIONS D37).

## Limits

- Release records (`release_exports`) are immutable and stay when a delivery is deleted.
- The triggers stop mistakes and application bugs. Someone who can open `cast.db` and drop the triggers can still edit it. Keep backups somewhere that person cannot write to if that matters.
- There is no built-in encryption. Protect backups like the originals.
