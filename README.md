# CAST - Shape the handoff

CAST checks a project delivery before it goes out. You import the files, list what the
agreement says must be there, and CAST inspects the files and the package as a whole. It
shows findings with evidence, and you decide. It then records the result.

It runs on your computer. There is no account, no cloud and no AI. The same files always
give the same findings.

## What it does

Create a delivery, import files (or a folder), inspect them, read the package checks
(for example mismatched client names, conflicting dates, duplicate content), triage
findings, confirm requirements, get a release decision, and export an inspection record.

## Limits (read these)

- **It is not an approval.** The export is an inspection record. It is unsigned and
  detects accidental change only, not tampering.
- **Some files are not fully inspected.** PDF, Office (OOXML) and image files are parsed.
  ZIP is opened only inside Office files. A raw `.zip`, `.txt`, `.csv` and any other type,
  and anything encrypted or over a cap, are listed as coverage gaps. A gap is never shown
  as "clean". Today a delivery that holds such a file cannot reach READY (see
  [docs/HANDOFF.md](docs/HANDOFF.md), owner decision 1).
- **No sign-in.** Anyone who can reach the port has full access. CAST listens on
  `127.0.0.1` only, and it refuses to start on any other address.
- **Big files need memory.** Scanning uses about 25 times the file size in RAM. The
  default upload limit is 64 MB per file (`CAST_MAX_FILE_MB`). See `docs/GAP-ANALYSIS.md`.
- **Data is in the repo folder by default** (`.cast-data/`). Deleting or re-cloning the
  folder deletes it. Set `CAST_DATA_DIR` to keep it elsewhere.
- Developed and verified on Windows 11.

More: [docs/SECURITY.md](docs/SECURITY.md), [docs/RELEASE_POLICY.md](docs/RELEASE_POLICY.md),
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Install

Needs [Bun](https://bun.sh) 1.1 or newer and Node 22 or newer.

```sh
bun install
bun run build
```

## Run

```sh
bun run start
```

Open http://127.0.0.1:4318. Web app and API share that one port. Stop with Ctrl+C.

Change the port or data folder with environment variables, for example in PowerShell:

```powershell
$env:CAST_PORT = "4400"; $env:CAST_DATA_DIR = "D:\cast-data"; bun run start
```

| Variable | Default | Meaning |
|---|---|---|
| `CAST_DATA_DIR` | `<repo>/.cast-data` | Database and stored files |
| `CAST_PORT` | `4318` | Port |
| `CAST_HOST` | `127.0.0.1` | Listen address. Only loopback (`127.0.0.1`, `localhost`, `::1`) is accepted; anything else stops the server at start |
| `CAST_MAX_FILE_MB` | `64` | Largest single upload |
| `CAST_MAX_FILES_PER_DELIVERY` | `500` | Most files per delivery |
| `CAST_MAX_PACKAGE_MB` | `2048` | Most stored bytes per delivery |
| `CAST_WEB_DIR` | unset | Built web folder to serve (set by `bun run start`) |

## Develop and test

```sh
bun run dev          # API on 4318 plus Vite on http://localhost:5183 (watch mode)
bun test             # full suite
bun run typecheck
bun run build
```

Details: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Backup and recovery

Everything lives in the data folder. For how to copy it safely and restore it, read
[docs/BACKUP-RECOVERY.md](docs/BACKUP-RECOVERY.md).

## License

MIT
