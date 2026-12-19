# FIRST STEPS 1.0 (Pre-A1) — canonical content, SERVER-ONLY

Copied unchanged from OMALINGO Master Integration Package 1.0 (`02_content_server/`, 19.12.2026, status **draft**).

- Contains answer keys and grading criteria. **Never import these files from apps/mobile** (a test enforces this)
  and never upload them to public storage. They reach the database only through `import_canonical_lesson`.
- Source of truth for fixes: edit the lesson JSON here, bump `content_version`, re-validate, re-import.
- Language and pedagogy review: pending (see v1/README_RU.md).
- `v1/media/audio/*.mp3` + `audio_manifest.json`: **synthetic draft** audio (CMU Flite, not Omar's voice; see FLITE_LICENSE_NOTICE.txt),
  copied unchanged from package `05_media/audio` (checksums verified by `pnpm content:media`). The manifest contains transcripts =
  answers to listening tasks: server-only. Files go to the PRIVATE bucket `lesson-media` via `pnpm content:media -- --apply`.
  Cinema video (51 MB), images and WAV masters are not in git (media stage).
