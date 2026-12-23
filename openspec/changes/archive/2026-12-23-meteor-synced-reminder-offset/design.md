# Design

`ReminderOffsetSync.tsx` derives the signed minute offset from `dueToInstant(due, zone) - parseAbsoluteReminderAt(civil, zone)` and presents a compact single-row dropdown (`准时提醒`, `提前 10 分钟`, `提前 30 分钟`, `提前 1 小时`, `提前 5 小时`, `提前 1 天`, `自定义时长…`) with an on-demand inline duration editor (`数值 + 分钟/小时/天`).

- Selecting a preset or entering a valid custom duration (`0` to `525600` minutes) immediately computes `formatAbsoluteReminderAt(dueMs - offsetMin * 60_000, zone)` and writes the absolute civil string via `onChangeCivil`.
- Editing the absolute date or time recomputes the offset: exact preset matches select that dropdown option and hide the custom input; other positive offsets select `自定义（提前 X）` and populate the best unit (`天` / `小时` / `分钟`); negative offsets show a clear late-relative option without clamping.
