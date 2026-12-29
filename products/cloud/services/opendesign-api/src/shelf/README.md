# External MCP writeback evidence (10-16)

Shelf returns a `CommitResult` with `revision` and `files` for an entry commit
(`amr-shelf` b0e3a001, `services/shelf/pkg/contract/contract.go`). The request URL
identifies the project. The revision must be exactly one above the base.
A legacy receipt may carry an explicit matching project ID and omit the files.
If present, the project ID must always match.

When the project ID is absent, the file list is required. Every supplied list
must contain the entry exactly once with its UTF-8 byte count and SHA-256
digest. Validate every file, including siblings. Paths must be unique and
project-relative, with no empty, dot or parent segments, backslashes or
file/directory collisions. Design also rejects whitespace-only segments,
control characters, invalid Unicode, drive prefixes and URLs. Nested assets
are allowed.

A valid receipt still requires independent readback at that revision before
registration. A malformed receipt leaves the write pending reconciliation,
even when a later read would be clean. The 10-16 cases in
`../../tests/external-mcp.test.ts` exercise that boundary. The wire examples
in `../../tests/shelf-etag.test.ts` cover both receipt shapes.
