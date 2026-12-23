# Multi-round AI capture refinement, silent repair, dedup precision & UX polish

## Why

Real-world timetable image capture exposed four friction points:
1. Same-day tasks with identical titles but different clock times (e.g. `08:00`, `18:40`, `19:40`) were falsely flagged as duplicates because duplicate matching compared only the date, and every duplicate defaulted to `skip` with no batch toggle.
2. Returning to 「编辑原文」 wiped memory-retained photos immediately after parsing instead of keeping them until confirm-save or discard.
3. Model output formatting quirks or transient parse errors failed on the first try without silent server-side self-repair, and users had no way inside 「确认安排」 to answer clarifying questions or refine results across multiple selectable rounds.
4. Minor polish gaps remained: iOS rendered an unlabeled blank box for empty all-day task times, images could be submitted while still compressing, and the legacy Assistant settings screen displayed a misleading 500,000-token cap alongside an overlapping mobile back arrow.

## What changes

- **Backend (`/api/meteor/parse`)**: Add tolerant JSON/field extraction, increase image `max_tokens` and aligned timeouts, add at most 1 silent server-side self-repair retry on parse/validation failure (invisible to the user, skipped on auth/rate-limit/422/cancel/secret-echo), and extend the request/response contract with additive multi-round refinement fields (`currentDrafts`, `history`, `instruction` -> `followUp`, `quickReplies`, `summary`).
- **Dedup precision & default action**: Require clock times within 30 minutes (or both undated/all-day) and matching recurrence/week-parity to flag duplicates; default suspected duplicates to `create` with a warning badge and add a top-level batch switch (`全部仍新建` / `全部跳过` / `全部更新原项`).
- **Photo retention & preparing lock**: Keep attached photos in memory across review, multi-round refinement, and 「编辑原文」 until save completes or draft is discarded; lock submission while images are compressing.
- **Multi-round refinement UI in 「确认安排」**: Upgrade the top area into a compact refinement & optional zero-nag clarifying question panel, render multi-round results as side-by-side columns on desktop and swipeable multi-column pages with top round tabs on mobile, and confirm round adoption explicitly (`采用第 X 轮结果`).
- **UX polish**: Replace the blank all-day time box with an explicit `+ 添加具体时间` control, hide the misleading 500,000-token server cap for Meteor API connections in Assistant settings, replace `OpenTodo` brand copy with `流星日程`, and fix the mobile sticky header back-arrow overlap.
