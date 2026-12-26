---
title: Meteor distribution
summary: How the optional Meteor workspace, reviewed capture, desktop client and stable release channel fit together.
audience: admin
specs: [meteor-workspace, meteor-capture, meteor-phone, meteor-desktop, meteor-desktop-client, meteor-email-signup, meteor-schedule-memory]
screens: []
order: 72
---
# The Meteor distribution

The Meteor build uses the same task store, accounts and sync engine on phones, desktop browsers and the desktop client. The phone opens the review above the bottom input. The desktop page keeps typing in that input while showing the proposed items alongside it. A person can choose a project or member, change the dates and reminders, and confirm the batch. Personal labels do not share a task. The app checks the destination again before writing.

## Accounts and privacy

The calendar account owns the session. Connecting a personal AI provider is optional and requires approval by the account holder. The provider receives a capture only when the person submits it with AI enabled. Model usage may incur charges. Turn AI off for local text capture. Encrypted accounts keep capture on the device. If the AI service is unreachable, the input remains available for retry or manual entry. Stopping a wait does not guarantee the provider has stopped processing. Offline saves sync when connectivity returns.

## Smart capture

Use the bottom input or the calendar assistant. With **AI 整理** on, choose **自动** for automatic selection or pick a mode for this request.

| Mode | What happens |
| --- | --- |
| **快速录入** (Quick) | Extract a new task or timetable from the material supplied. Existing tasks are excluded from the model request. |
| **智能核对** (Check) | Compare drafts locally. When sharing is on, up to five matching task summaries can go to the model. A similar title and a time conflict are separate findings. |
| **综合规划** (Plan) | Start with the target day. Asking for a wider period can include up to seven days and at most twelve existing task summaries per model request. Compare the earliest available slots with a plan that leaves more room. |

With AI on, all modes and desktop quick capture send your submission to the selected model, including text that mentions an absent image. A complete timetable in text can produce drafts directly. **AI 追问** identifies a model question. **本机检查** identifies a device check, such as an unavailable selection. A question alone cannot save anything.

In the main app, add an image, paste times, select a permitted existing task or continue with text alone. A manually selected Quick mode excludes existing tasks. When a question asks for materials and a reminder time, choose a suggested time and submit both together. A refresh may require reattaching the image. If a question affects just one draft, you can save the other ready items first.

Submitting a reply or typing a reminder change with AI on can incur another model charge. Bottom-input refinements include the current drafts. For a uniform reminder change in the calendar assistant, only the count of eligible pending drafts is added to the normal request. Use the manual reminder controls for a local edit. Confirm the preview to save.

The time check treats back-to-back sessions as separate. It labels estimated durations and flags nearby start times when an end is unknown. For planning, the app reserves 30 minutes when a duration is missing. Filling a draft leaves it open for review. Moving an existing task needs a separate preview and confirmation. Undo that move within 90 seconds, before another edit, while the task and permissions are unchanged.

With maps and location sharing enabled, Plan can automatically use relevant saved locations to check daily forecasts and walking or driving times. Configure a personal **高德 Web 服务 Key** in map settings. These checks use Amap through your server. Place lookup uses a name or address, and routing uses the two points and travel mode. The device does not need to share a live GPS reading. You can change the starting point or skip the route. Driving estimates exclude pickup time. If the date is outside the forecast or the service is unavailable, you can still review and save the schedule.

## Schedule memory

In the Meteor profile, open **日程记忆** to add a duration, reminder, work or rest window, preferred time of day, or commute buffer. Set weekdays and optional first and last dates. The planner checks the date being planned. A change to a timetable belongs on the calendar. Pausing or deleting a preference leaves scheduled tasks alone. Deletion syncs a tombstone. It cannot recall earlier requests or erase values in previous backups. Exporting `agent.md` creates a readable copy of confirmed preferences only. The general file importer does not restore these rules or AI permissions.

Confirmed preferences and suppressed suggestions sync with the personal account, including across offline edits. Each preference is one record. Concurrent edits to that record converge to one value. Only the signed-in account should have access to personal exports. Upgrade the server and clients together for this feature. Encrypted accounts can manage preferences when unlocked, but cannot learn from edits or send preferences to a model.

Local learning looks for consistent manual duration or reminder changes on at least three different days within six weeks. It keeps at most 160 observations per account on this device. Confirm a suggestion before using it. You can skip the suggestion, suppress the category across devices, or disable learning and clear this device’s observations. The app does not infer home addresses, routes, or occupations.

Planning uses matching preferences locally. Quick entry and regular checks send no preferences. Advanced planning can send up to three matching typed hints when both the individual rule and related-calendar sharing permit it. Custom keywords stay on the device during inference. Selected-only requests and unverified sync state omit hints. Choose **这次不用** to skip memory for the request. There is no separate model call to select rules. Review any suggested time before saving.

## Email registration

On a self-hosted instance with an owner, set `OPENTODO_METEOR_EMAIL_SIGNUP=true`, keep `OPENTODO_ALLOW_SIGNUP=false`, set your public base URL and configure [outgoing email](outgoing-email.md) over TLS. The [configuration reference](configuration.md) lists the SMTP variables. The optional switch reserves the sender for registration, disables passkey ceremonies without deleting credentials, and keeps the operator's AI credentials private. Existing users should have passwords before you enable it. Keep any separate second factor.

Select Register and enter your email address and a password of at least ten characters. In the same window, enter the six digits sent to your inbox. The code expires in ten minutes. You can request another after a minute. Only the latest works. New accounts start with a private workspace. Existing accounts receive a sign-in reminder and keep their password. You need a connection to register. A failed delivery never creates an account.

## Desktop installation

The Mac and Windows apps use their own sign-in session. Click the menu bar or tray icon for today's tasks. The default capture shortcut is Option + Space on Mac and Control + Shift + Space on Windows. Desktop preferences show the active shortcut and let the user test notifications. Closing the main window leaves the client running. Urgent reminders open a separate window with snooze controls. A sleeping device may deliver a reminder late.

The distributed client trusts a specific calendar origin, authorization provider and update key. If you operate another site, set your own origins, capabilities, application identifier, signing key and update address before building. See the [desktop build guide](https://github.com/Meteor21c/OpenTodo/tree/meteor/main/desktop) and [deployment instructions](https://github.com/Meteor21c/OpenTodo/tree/meteor/main/deploy/meteor).

## Stable updates

Use the same reviewed release metadata for the site, app and downloadable packages. Verify desktop package signatures and the signed web inventory before promoting a version. Users can finish their work before refreshing the site or installing a desktop update.


### Recovering an interrupted capture

Capture and calendar submissions use one operation ID. If an upload acknowledgement is lost, the client checks the existing job using a read-only lookup. Recovery never resends the prompt or photos. A new answer to a clarification is a new submission, and can include the original photos again. An unconfirmed submission, a lost connection while waiting, and a timeout reported by the model service have separate messages. Check usage before starting a new submission when the result is unknown.

Image uploads allow up to two minutes. Detached model calls allow up to four minutes, subject to upstream limits. The client checks for a result for up to ten minutes. Checks slow from about once a second to once every five seconds during long waits. Returning to the foreground or reconnecting triggers an immediate check. Completed results are held in memory for at most ten minutes, with a per-user limit. A restart, eviction, a changed connection or encrypted access can prevent recovery. No background result is saved as a calendar entry without review.
