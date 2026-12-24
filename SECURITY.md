# Security Policy

## Supported Versions

| Branch / Line | Status | Security Support |
| --- | --- | --- |
| `next` (`>= 1.0.0`) | Active Foundation | Full security fixes |
| `main` (`0.27.x`) | Legacy Maintenance | Migration & critical fixes until Sunset |

## Reporting a Vulnerability

Do **not** open public GitHub issues for security vulnerabilities.

1. Use GitHub Private Vulnerability Reporting on `nexu-io/open-design`, or
2. Email `security@open-design.ai` with reproduction steps, affected OS/version, and impact.

We acknowledge reports within 48 hours and coordinate disclosure after a signed update is shipped.

## Desktop Threat Model & Hard Boundaries

- **Privileged Web Bridge**: Dual-key admission (`PolicySnapshot.privilegedDocuments` intersected with edge header `X-OD-Desktop-Privilege: studio-v1`), main-frame only, per-view invoke rate limits, and closed `HostInfo` contracts.
- **No Remote Code Execution in L2**: L2 updates are strictly declarative signed JSON (`L2a`). `node:vm`, `node:wasi`, and disk `require()`/`import()` are forbidden.
- **File & Handle Isolation**: No raw filesystem paths returned to webviews; 128-bit opaque handles pinned to `(dev, ino, size, mtimeMs)` with `O_NOFOLLOW` verification against symlink TOCTOU.
- **Credentials & Storage**: Electron 46 async `safeStorage.*Async()` only (fail-closed, zero plaintext fallback). Per-account `node:sqlite` (`WAL`, `secure_delete=ON`, `trusted_schema=OFF`).
- **Windows Per-User Honesty**: `%LOCALAPPDATA%` installs rely on OS Authenticode signing and Electron Fuses; same-user elevated local malware is outside the desktop fuse boundary.
- **Supply Chain**: Pinned 40-hex GitHub Action SHAs, `permissions: {}` default workflows, `pnpm` supply-chain locks (`minimumReleaseAge: 1440`, `trustPolicy: no-downgrade`, `blockExoticSubdeps: true`), and `afterPack` PE/Mach-O/ELF binary allowlisting.
