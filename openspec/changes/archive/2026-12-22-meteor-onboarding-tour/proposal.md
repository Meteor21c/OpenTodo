# Proposal: Per-Device 5-Step Spotlight Onboarding Tour in Meteor

## Why

Meteor Todo now covers a full Chinese AI-native scheduling workflow across **今天** (daily focus, cross-day tracking & bottom smart capture), **日历** (Year↔Month smooth zoom, multi-select/desktop marquee & Calendar Workflow Agent), **清单** (4-card hub with Eisenhower Waitlist & 30-day multi-select Trash), and **协作** (shared projects, assignment & urgent push). Because the upstream English `FirstRunGuide` is disabled in Meteor builds, new users (and newly installed devices across desktop and mobile) currently receive no interactive orientation to these four core areas or platform-specific interactions (desktop marquee vs mobile multi-select).

## What Changes

- **Per-device 5-step spotlight & coach-mark onboarding tour (`MeteorOnboardingTour.tsx`)**:
  - Automatically triggers once per device (`localStorage` versioned key `ot.meteor.onboarding.v1`, independent of cloud account sync so both a user's desktop client and mobile client present platform-tailored guidance once after install or upgrade) once initial sync settles and no higher-priority modal dialog (`WelcomeDialog`, collaborator urgent push prompt, reminder arrival modal, or active capture sheet) is open; never auto-opens on demo instances.
  - Uses an SVG mask spotlight cutout with glowing accent rings over real UI controls, a non-dismissing scrim (preventing accidental edge taps on mobile), an always-available instant `跳过引导` action (`Escape` on desktop, zero countdown lock), keyboard arrow navigation, and automatic cross-route transitions across 5 concise steps (`<= 6` steps):
    1. **今天 · 焦点总览** (`/today`): daily schedule, cross-day tracking, expandable year-month header, and right-side completion circle.
    2. **今天 · 一句话智能安排** (`/today`): bottom smart capture bar, review-before-save cards, location/reminder modes, and offline local recognition + optional AI toggle.
    3. **日历 · 全局工作台与日程 Agent** (`/month`): dual spotlight on top `全年总览 / 多选` toolbar and bottom `CalendarAgentBar`, with platform-adaptive copy (desktop empty-space marquee box-selection vs phone `多选` tap mode, batch workflows with short-window rollback, and preparation Q&A).
    4. **清单 · 待安排四象限与回收站** (`/projects`): spotlight on the 4 top cards (`近期安排 · 待安排 · 已完成 · 回收站`), explaining Eisenhower undated categories, optional personal projects/pinning, and 30-day recoverable Trash.
    5. **协作 · 轻提收尾** (`/collaboration`): brief overview of shared projects, member assignment, and urgent push when working with a team, ending with **`[开始使用]`** (returning to `/today`) plus an optional **`[填入一句示例试试]`** action (returning to `/today`, pre-filling a sample Chinese sentence into the bottom capture input, and focusing it without auto-submitting or calling paid AI).
- **Manual replay entry points**:
  - Expose **`重新查看新手引导` / `新手引导`** in `MeteorHelpView` (`/help`), `MeteorHelpPanel` (`?` panel), and the Meteor profile sheet (`DesktopNav.tsx`) so users who skipped can replay the tour anytime without altering saved tasks or settings.

## Impact

- Frontend only (lazy-loaded chunk mounted from `Footer.tsx`, adding `< 0.2 KB` to entry chunk and keeping entry gzip well below the `365 KB` budget): `web/src/lib/meteorRequest.ts`, `web/src/app/MeteorCapture.tsx`, `web/src/app/meteor/{Footer.tsx,DesktopNav.tsx,MeteorHelp.tsx,helpContent.ts,meteor.css}`, and new `web/src/app/meteor/{onboardingCopy.ts,MeteorOnboardingTour.tsx,meteorOnboarding.ui.test.tsx}`.
