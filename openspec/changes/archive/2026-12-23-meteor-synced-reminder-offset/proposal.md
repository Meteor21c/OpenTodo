# Sync relative and absolute reminder time controls

## Why

When reviewing a scheduled item such as a train ticket (`10:23`), the reminder editor shows only the absolute date and time (`10:13`). Users have to calculate lead times mentally instead of tapping a preset or typing a duration.

## What changes

- Show a synced relative lead-time control alongside the existing absolute date/time inputs for non-recurring tasks that have a scheduled clock time.
- Provide presets (`准时`, `10分钟前`, `30分钟前`, `1小时前`, `5小时前`, `1天前`) and a custom duration input (`分钟` / `小时` / `天`).
- Keep absolute date/time and relative lead time bidirectionally synchronized in both the capture review card and the task detail reminder card, and show the concise relative lead time in capture review summaries.

Tasks without a clock time (all-day or undated) and recurring tasks keep their existing behavior unchanged.
