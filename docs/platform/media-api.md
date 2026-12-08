# Platform dependency G7: hosting pictures without Documentation.AI's own storage keys

The migrator never signs in to Documentation.AI. Pictures go into the project's media library through the AI assistant's own Documentation.AI connection (the Authoring MCP server), and the command line checks every result by its bytes. The contract version is still not exposed by the platform, so `verify --preview` keeps assuming it.

## What the migrator uses

| Provider | Who hosts | Platform surface | Carries |
|---|---|---|---|
| `media-library` (default) | The AI assistant, through its own connection | Authoring MCP tools `list_projects`, `import_media` (1 to 10 files per call), `request_upload` and `list_media` | Files at a public https address by import; the captured copy of any other file through the project's upload page |
| `s3` | The command line, with the platform's storage keys | R2 buckets, laid out as the media library stores them | The captured bytes, for anything |

`dai-mcp` and `dai-api`, the names earlier versions recorded in `session.json` and `plan/assets.yaml`, are read as `media-library`, so a pinned plan keeps its hash. On the command line they are refused with a message naming `media-library`.

## How `media-library` runs

1. `assets --organization-id <id> --documentation-id <id> --project-name "<name>"` records the project in `session.json` (`target.organizationId`, `documentationId`, `projectName`), as `list_projects` names it. Without it `media-library` stops and says so.
2. `assets` writes `plan/media-import.json`: `{ schemaVersion, migrationId, project { organizationId, documentationId, name }, batches [{ batch, files [{ url, name }] }], total, notImportable [{ source, why }], upload { folder, note, files [{ name, path, source }] } }`. `batches` are `import_media`'s own input, ten files each. `notImportable` lists every outstanding picture no batch carries, with why; `upload` lists those of them whose captured copy waits in `<workspace>/upload` for the person to drop on the page `request_upload` links to. The file is rewritten every run with only what is outstanding, and deleted when nothing is left to import or upload (a file of a type the platform does not take is named by the stage's own message instead). The stage then stops (`UnhostedAssetsError`) and prints the steps last.
3. `assets --hosted <url> …` records only. Each address must be https, filed under `org-<recorded org>/doc-<recorded doc>/`, and store the sha256 of a picture still waiting (read from the address without the image service's options, then as given). A match is recorded as `ingested` with its `finalUrl` and `storagePath`. Other bytes under a requested name are the source serving a newer copy: exact mode refuses them, permissive records them with a note. Anything else is refused with its reason, nothing is recorded for it, and the command exits 1.
4. `assets` again lists what is still outstanding, and passes when nothing is.

An SVG is imported by its address when the migration's cleaning changed nothing (`hash === sourceHash`); one the cleaning changed goes through the upload page, since the source serves the unsafe original.

## What the platform guarantees

- Every path runs the same checks as a dashboard upload: type read from the bytes, SVG screening, the plan's per-file size, the storage quota, and deduplication by content (a re-run gets `reused` and the existing address, not a second copy). Stored bytes are the fetched bytes, which is what lets `--hosted` match by content.
- A taken name gets a suffix (`diagram-2.png`) instead of a refusal. A stored file is named `<time>-<random>-<name>.<ext>` under `org-<id>/doc-<id>/`.
- One result per file: `imported[] { id, name, url, kind, sizeBytes, snippet, source, reused }` and `failed[] { source, error }`. The text form of the answer omits `source` and `sizeBytes`, so results are matched by content, never by position.
- 120 files a minute per organisation. A file past that fails with `Retry in N seconds`; the AI assistant waits that long and sends the batch again.
- `select_project` is remembered for seven days across sessions, so every call passes `organizationId` and `documentationId`.

## How to check a deployment

1. On a workspace with downloaded assets, with the Authoring MCP server connected in the AI assistant: record the project, run `assets`, send each batch with `import_media`, and run `assets --hosted` with the addresses: each is recorded, and `plan/assets.json` holds `org-<id>/doc-<id>/…` storage paths.
2. The dashboard's media library for that project lists them, and its Activity panel names the person whose connection imported them.
3. Running `assets` again lists nothing and deletes `plan/media-import.json`.
