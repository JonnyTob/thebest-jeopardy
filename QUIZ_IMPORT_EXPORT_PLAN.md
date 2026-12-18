# Portable quiz import and export

**Status: proposed, not implemented.** Recorded 2026-12-18. See [outstanding tasks](./TO-DO.md).

## Recommendation

Transfer one saved quiz as one `.kaboot` file, using ZIP internally. Add **Export**
to each Quiz library entry and **Import quiz** beside **Create quiz**. Use the
browser's download and file picker rather than detecting USB drives on the server.
This works with removable drives, local folders and network storage, even when the
host browser and server run on different computers. Once installed, the quiz must
work offline with the drive disconnected.

## Package format, version 1

Example: `Friday-Night-Quiz-100003.kaboot`.

```text
manifest.json
quiz.json
media/
  covers/cover.png
  music-clip.mp3
  video-clip.mp4
```

- **Manifest:** record `format: "kaboot-quiz"`, `formatVersion: 1`, application
  version, UTC export time, quiz ID and title, total and enabled question counts,
  media count, total media bytes and SHA-256 checksums keyed by relative path for
  every payload file. Verify these against the contents. Checksums detect damage,
  not the identity of the sender.
- **Quiz:** use the saved [archive schema](./src/shared/quizArchive.ts), not a
  runtime snapshot. Keep its `schemaVersion` separate from the package version.
  Preserve IDs, question order, disabled questions, answers, timing, scoring and
  per-quiz overrides. Never export live players, scores or game progress.
- **Media:** preserve relative filenames and subdirectories, including covers and
  files referenced by disabled questions. Include unused quiz media by default,
  with an option to omit it. Do not include [shared-media/](./shared-media/),
  global configuration, branding, startup rules, host passcodes or Wi-Fi details.
- **Inherited settings:** default to exporting effective gameplay settings so
  timing and scoring travel with the quiz. Optionally preserve omitted overrides
  to inherit the destination's defaults. Never modify the source quiz on export.

## Host workflow

1. **Export:** prompt to save unsaved edits. Show title, ID, question counts,
   media count, estimated size and export options. Validate the saved quiz and
   media, then stream a download. Save to USB or copy from Downloads. Remind the
   host that the package contains official answers and is not encrypted.
2. **Import:** select a package, upload it to temporary server storage and validate
   before installing anything. Preview metadata, compatibility, media integrity,
   warnings and any ID conflict. Allow cancellation and show transfer progress.
3. **Confirm:** recheck conflicts, install locally, refresh the library and offer
   **Open editor**, **Load quiz** or **Done**. Never auto-load, change the startup
   quiz or interrupt a running session. Explicit loading follows existing lobby
   rules. A valid quiz without enabled questions can be imported as a draft only.

## ID conflicts

| Situation | Initial behavior |
| --- | --- |
| Original ID available | Preserve quiz ID and question UUIDs. |
| Same title, different ID | Allow import; titles are not unique. |
| Existing ID, including active or startup quiz | Offer **Import as new quiz** or **Cancel**. Never overwrite. |
| Identical content already installed | Notify the host before creating a copy. |

For independent copies allocate a fresh numeric quiz ID and new question UUIDs.
Keep media references and settings intact. Defer replacement until automatic
backups and recovery are implemented; protect active and startup quizzes.

## Validation and recovery

- Apply host authorization to export, upload, preview, confirm and cancel. The
  current installation can disable host authentication; require protection before
  exposing answer-bearing packages to untrusted participants.
- Stream uploads and downloads. Proposed limits: 2 GB package, 4 GB extracted,
  1,000 media files, 50 MB per media file and 500 questions. Check available disk
  space and enforce actual byte limits while extracting, not just declared sizes.
- Reject malformed or unsupported packages, duplicate entries, absolute paths,
  traversal, links, unexpected files, unsupported media, duplicate question UUIDs,
  missing references and checksum mismatches. Check all questions, even disabled
  ones. Account for existing SVG covers and warn about codec issues where detectable.
- Stage under a private, non-served directory on the same filesystem as the
  configured quiz library, for example `quizzes/.imports/<token>/`. Exclude it
  from library listings. Bind the short-lived token to the host. Validate the
  final archive after any ID rewrite, then publish only the quiz document and
  media directory using a same-filesystem rename with no overwrite. Serialize
  installation with ID allocation to avoid concurrent conflicts.
- Clean up after cancellation, failures and expired uploads, including after a
  server restart. Interrupted transfers must leave existing quizzes untouched.

## Suggested implementation

Extend [QuizLibrary.tsx](./src/client/components/QuizLibrary.tsx) with import and
export dialogs, [editor.ts](./src/server/editor.ts) with host-only routes and
[storage.ts](./src/server/storage.ts) with ID allocation and installation. Keep
manifest validation in a shared module and streaming import/export in separate
server modules. Consider `archiver`, `yauzl`, `busboy`, `node:crypto` and Zod.
No database or game engine changes should be needed.

| Proposed route | Purpose |
| --- | --- |
| `GET /api/editor/library/:id/export` | Download the package. |
| `POST /api/editor/library/import` | Stage, validate and return a preview and token. |
| `POST /api/editor/library/import/:token/confirm` | Apply the selected ID policy and install. |
| `DELETE /api/editor/library/import/:token` | Cancel and remove staged data. |

## Delivery and acceptance checks

1. Export a single quiz and verify archive contents, both inheritance options,
   checksums and unchanged source files.
2. Implement validated import, preview, conflict handling and import-as-copy.
   Round-trip a quiz between two installations with different defaults, disconnect
   the drive and verify playback, scoring, disabled questions and editor access.
3. Add progress and cancellation. Test corrupt packages, duplicate IDs, concurrent
   confirmations, insufficient space, interruptions, cleanup and access controls.
   Verify that the active session and startup selection remain unchanged.
4. Later: replacement with automatic backup, multi-quiz export, library backups
   and a separate full-installation backup format for global settings and assets.