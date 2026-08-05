# Changelog

All notable changes to this project are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- **Prompt version history + rollback (SQEM-192)**. Every content-changing save of a
  workspace template is now snapshotted server-side by a `BEFORE UPDATE` trigger on
  `prompts`, with no client involvement, so nothing can bypass it. Admins and editors can
  open a template's new "Version History" panel to browse prior versions and restore one.
  Restoring is itself undoable, since it goes through the same trigger and produces a fresh
  version. Read-only for anyone who can view the template but isn't an admin/editor.
  - `prompt_versions` table plus `prompts_snapshot_version()` trigger, gated by
    `advisory_xact_lock` against a concurrent-edit version-number race.
  - `restore_prompt_version()` RPC (`SECURITY DEFINER`, admin/editor-gated, `SELECT ... FOR
    UPDATE`-locked against a concurrent permission-check race) returns the full restored row,
    so the editor never needs a second round trip that could fail after a restore already
    succeeded.
  - RLS on `prompt_versions` mirrors the existing `prompts_select` policy exactly.
  - The editor blocks restoring while there are unsaved local changes, and guards against
    stale responses if the panel is closed and reopened mid-fetch or mid-restore.
