# Proposal: Meteor Task Detail Drawer Redesign, Single-Level Sub-Page Back Navigation, Phone Calendar De-crowding, and Subpage Visual Unification

## Why

Following the 2.3.1 release, four interconnected UX gaps remained in real-world usage across desktop and mobile:
1. **Legacy Task Detail UI & Broken Controls**: Opening a task still fell back to the upstream two-column `TaskPageView` / `TaskFacts` / `PhoneTaskPage`, presenting a 5-tab relative `时间 → 提醒` popover (`在截止时间 / 无截止时间：相对提醒将从 09:00 起算`) instead of the direct absolute-time & cross-device controls used on Meteor's `确认安排` card, exposing English timezone suffixes (`Shanghai`), an awkward `"去做"` label, a broken desktop `"使用我的位置"` geolocation error (`浏览器未共享位置信息`), obscure/unwired legacy cabinet options, and a large 400px blank gap above the sticky comment input.
2. **Broken Multi-Level `视图 ›` Breadcrumbs & Draft Leaking on Sub-Pages**: Navigating from `协作` into `分给我的` (`/assigned`) or `待跟进` (`/waiting`) rendered `<ViewsCrumb>` (`视图 › 指派给我` / `视图 › 等待中`), where clicking `视图` jumped to `/views` (`【待安排】`), empty states showed legacy `打开收件箱` / `打开随时可做` actions, and unconfirmed personal inline capture drafts typed on `今天` leaked onto the bottom bar of `协作 -> 分给我的`.
3. **Crowded Phone Calendar & Wide Bottom AI Bar**: On mobile viewports (`< 768px`), month grid cells drew heavy rectangular borders and squeezed 1-character truncated task chips (`14:00`, `g...`), the selected-day agenda card dedicated ~25% of each row to a grey `选入` button without a completion circle, and the bottom AI / Calendar Agent bar spanned nearly edge-to-edge at 56px height with desktop `"框选"` copy and verbose hint text.
4. **Legacy Boxy Sub-Page Visuals**: `【待安排】` (`WaitlistView`), `【回收站】` (`MeteorTrashView`), and Lists/Collaboration sub-pages still used flat grey headers, boxed description banners, and square native filter bars rather than Meteor's soft dawn header and rounded floating card aesthetic.

## What Changes

- **Part 1 — Unified Meteor Task Detail (`MeteorTaskDetail.tsx` + Schedule, Reminder, and Location Cards)**:
  - On desktop (`>= 900px` split), clicking a task opens a **right-side floating rounded Meteor detail drawer** keeping the left `今天 / 日历 / 清单 / 待安排 / 协作` list visible, with a one-click `⤢ 宽屏展开` action to `/task/<id>`, `↑`/`↓` stepping, and `✕`/`Esc` close. Direct `/task/<id>` navigation and mobile (`< 768px`) render the same Meteor card detail layout.
  - **Core Card**: Left category/project color accent bar, multiline editable title + **right-side completion circle**, inline color category tags (`+ 标签`), project selector (plus shared-project **assignee selector**), and inline Markdown notes (`TaskNotes`).
  - **Schedule & Waitlist Card (`MeteorTaskScheduleCard.tsx`)**: Chinese planned date (`今天 / 明天 / 下周` quick chips + fast date/year-month picker), wall-clock time (`全天` / `HH:mm`, no English `Shanghai`), optional deadline (`截止日期`), Chinese repeat presets (`不重复 / 每天 / 工作日 / 每周 / 每月 / 每年`), **`[移回待安排]`** when dated, and inline **Eisenhower 4-quadrant + custom Waitlist pills** when undated.
  - **Internal Reminder & Alarm Card (`MeteorTaskReminderCard.tsx`)**: 1:1 parity with `确认安排` (`[不提醒 | 🔔 普通通知 | ⏰ 紧急闹钟]`, `[仅本客户端 | 同步可接收端]`, absolute `YYYY-MM-DD` + `HH:mm` pickers, target-device preview / `[在本机开启接收]`, `[? 说明与权限]`, snooze + extra reminders, and embedded shared-project `[普通通知（默认） | 紧急推送]`).
  - **Location Card (`MeteorTaskLocationCard.tsx`)**: Context-ranked saved places & Amap/built-in POI search (`/api/meteor/places/search`), interactive `地图选点` (`LocationMap`), text-only venue save, mini map preview + external domestic map link, and zero desktop geolocation error.
  - **Refined Cabinet & Compact Bottom Comments/Activity**: Subtasks (with right-side completion circle and Enter-to-add), Attachments & Links, collapsible More Options (`优先级`、`预计耗时`、`前置依赖`), clean `⋯` actions menu (`开始专注`、`复制事项`、`版本历史`、`移回待安排`、`删除至回收站`), and a compact normal-flow Comment & Activity card directly below without artificial blank spacing.
- **Part 2 — Single-Level Parent Back Navigation & Scoped Draft Isolation**:
  - Suppress `<ViewsCrumb>` (`视图 ›`) in Meteor builds across `ListHeader`, `WaitingView`, `FilterView`, and `SavedViewView`; keep consistent Chinese titles (`分给我的`, `待跟进`) and remove legacy `打开收件箱` / `打开随时可做` empty-state buttons.
  - Upgrade `useMeteorBack` / `meteorHubFallback` so secondary pages display explicit single-level parent labels (`返回协作`, `返回清单`, `返回更多工具`, `返回今天`) and deterministically return to their parent hub.
  - Scope inline capture draft storage in `Footer.tsx` separately for collaboration (`:collab`) vs personal (`today`) so personal drafts never leak onto `协作`.
- **Part 3 — Phone Calendar De-crowding & Slimmer Bottom AI Bar**:
  - On `< 768px`, render borderless/light Apple-Calendar-style month cells with centered day numbers and up to 3 category-colored dots (`+` indicator when more) while preserving two-tier whole-day fill vs partial-task ring selection; keep full text chips on desktop.
  - Replace the wide `[选入]` button in `DayAgendaCard` on phone with a right-side completion circle (and left-side selection checkbox when multi-select is active).
  - Inset and slim the phone bottom compose / Calendar Agent bar (`46px` height, `14px` horizontal inset, phone-specific placeholder without `"框选"`, compact footer row).
- **Part 4 — Unified Meteor Subpage Shell**:
  - Apply a cohesive dawn-tinted header, pill back/action buttons, rounded pill search/select filter bar, and floating `20px` card elevation across `WaitlistView` (`待安排`), `MeteorTrashView` (`回收站`), and Lists/Collaboration sub-pages.

## Impact

- Frontend only (lazy-loaded `MeteorTaskDetail` chunk preserves entry gzip well under the `365 KB` budget; zero backend or schema changes): `web/src/app/{Shell.tsx,PanelHost.tsx,TaskPage.tsx,FilterView.tsx,SavedViewView.tsx}`, `web/src/app/task-list/{ListHeader.tsx,ListChrome.tsx}`, `web/src/app/method/MethodListView.tsx`, `web/src/app/meteor/{Footer.tsx,WaitlistView.tsx,MeteorTrashView.tsx,MeteorCalendarView.tsx,CalendarAgentBar.tsx,r25Copy.ts,meteor.css,desktop.css}`, and new `web/src/app/meteor/{meteorTaskDetailCopy.ts,MeteorTaskDetail.tsx,MeteorTaskScheduleCard.tsx,MeteorTaskReminderCard.tsx,MeteorTaskLocationCard.tsx,meteorTaskDetail.ui.test.tsx}`.
