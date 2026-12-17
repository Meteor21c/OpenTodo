## Decisions

Use one lazy frame around the existing route content, independent of the account role. Reuse the shell's scrolling, panel, palette, calendar, permissions, workspace and native hooks. Keep original addresses and startup preferences. A single `main` scroller, responsive navigation and a transient inspector stay within the existing three-scroller and six-destination budgets. No new dependencies or third-party assets.

The local draft belongs to one account and workspace. Retain text, the selected destination and reviewed cards across normal reloads. Clear on successful save or explicit discard, keep encrypted accounts in memory only, never queue an AI submission. The existing owner-only AI integration requires explicit opt-in on this device. Everyone can use local capture. Parse and validate before writing. Recheck sharing on save. Apply existing task, deadline, personal label and reminder operations as one undoable batch. No database migration.

## Interaction and scope

- The composer owns the real text field. Enter submits, Shift+Enter inserts a line break, and an input method can commit text without submitting. A short entry still opens a review. Closing review keeps the draft available. A deliberate discard clears it.
- A local picker matches a trailing `@` against projects and members, and `#` against personal labels. Clicking a suggestion selects it for this draft. Each card can override it. Plain text does not grant a model permission to select a project or recipient. The save step checks membership again, including changes from personal to shared.
- Today separates the current agenda from the next seven days. A near deadline with no scheduled work can be planned for today without moving the deadline. Work already scheduled after its deadline is flagged for review. Other people's assignments stay outside personal counts.
- `/lists` and `/collaboration` are overview routes. In All workspaces, the inbox, completed, assigned and waiting summaries open in place. Existing single-workspace detail routes keep their previous scope. A destination without a project uses the default workspace in combined mode.
- The profile shows capture availability and notification state without making a model call or requesting new permissions. A connected owner can opt in or return to local review. The original assistant has independent configuration. New OAuth, team billing, notifications to assignees and native alarm delivery are outside this change.

## Route coverage

| Destination | Existing views |
| --- | --- |
| Today | today |
| Calendar | upcoming, day, week, month, quarter, plan |
| Lists | inbox, triage, anytime, someday, completed, projects, project, labels, label, views, view, filter, trash |
| Collaboration | assigned, waiting, feed, workspace-activity, shared project links |
| Context and tools | task, ask, notes, focus, goals, habits, places, place, rules, review, stats |
| Account and support | settings, theme-editor, import, help |
| Dedicated entry points | display, public, share, invite, project-invite, workspace-invite, reset, confirm-email, forgot, verify |

The four destinations group navigation. Dedicated entry points retain their own access rules and do not acquire private app chrome. The settings index keeps all fourteen sections, including role-gated administration. Native hosted navigation must never be duplicated.
