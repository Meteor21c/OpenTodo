# Design

## D1. Layered backend resilience (normalize -> 1 silent repair -> fallback)

1. Strip `<think>` reasoning wrappers, handle case-insensitive code fences, extract the outermost balanced JSON object, and normalize mild date/time formatting drifts (`YYYY/MM/DD`, space separator, single-digit hour, `:ss` seconds) while still rejecting invalid calendar dates (`2026-02-30`) and negative lead times.
2. If round 1 returns HTTP 200 but still fails JSON decoding or yields 0 valid tasks, and the context has sufficient deadline budget (`>= 25s`), run at most 1 internal repair turn feeding the exact schema/parse error back to the model. Never retry on 401/403/422/429, user cancellation, or credential echo.
3. Log only desensitized enum failure categories (`json_invalid`, `empty_tasks`, `validation_failed`, `repaired_ok`, `upstream_failed`), never prompts, responses, or credentials.

## D2. Additive multi-round refinement contract

- `meteorInput` accepts optional `currentDrafts` (up to 60 compact task summaries), `history` (up to 6 concise user/assistant turns), and `instruction` (up to 1000 runes).
- `meteorDrafts` returns optional `followUp` (concise Chinese clarifying prompt, omitted whenever input is unambiguous), `quickReplies` (up to 4 short chips when `followUp` is present), and `summary` (concise change summary for round 2+).
- Photos remain in memory (`useMeteorPhotos` + `meteorPhotoVault`) during review, multi-round refinement, and 「编辑原文」, and are cleared only on save completion or explicit discard.

## D3. Precision duplicate matching & create-by-default

- Two items with explicit `HH:mm` clock times more than 30 minutes apart, or with distinct `weekParity` / `recurrence`, are distinct occurrences rather than duplicates.
- Suspected duplicates default to `action: 'create'` with a visible warning badge, accompanied by a top-level batch switch bar when any duplicate exists.

## D4. Responsive multi-column round review

- Single-round captures render the existing compact single-column layout.
- Multi-round captures (`>= 2` rounds, capped at 8 in memory) show a top round bar (`第 1 轮`, `第 2 轮`, ...), expand the desktop review sheet for side-by-side columns, and use horizontal snap-scroll columns on mobile so every card stays full-width and legible.
- Confirming a multi-round capture displays an explicit confirmation step and toast naming the adopted round (`采用第 X 轮结果`).
