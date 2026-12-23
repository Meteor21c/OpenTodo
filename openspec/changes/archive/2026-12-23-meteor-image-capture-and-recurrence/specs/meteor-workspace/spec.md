## ADDED Requirements

### Requirement: Multimodal image capture with graceful unsupported-model handling
Meteor smart capture (`POST /api/meteor/parse`) and the Calendar Management Agent (`POST /api/meteor/calendar-agent`) SHALL accept up to 4 client-prepared images (JPEG, PNG, WebP, or GIF, at most 3.75 MB each, held in memory only and never logged or stored) alongside optional text, forward them as multimodal `image_url` blocks to the user's connected Meteor API model, and return HTTP `422` with error code `images_unsupported` when the selected model refuses image inputs. In the UI, receiving `images_unsupported` SHALL preserve the user's draft text and attached images and present a Chinese notice with a one-click navigation action to switch to a vision-capable model.

#### Scenario: Uploading a timetable screenshot against a text-only model prompts switching models without losing the draft
- **WHEN** a user attaches a timetable image in Meteor capture or Calendar Agent and submits while connected to a model that rejects `image_url` payloads
- **THEN** the server returns HTTP `422` (`images_unsupported`), the client keeps the attached image and typed text intact, and displays a Chinese error notice offering a direct button to open Meteor AI model settings

### Requirement: Recurring schedule extraction, odd/even week batch controls, and relative repeating reminders
Meteor smart capture and Calendar Agent creation SHALL extract canonical OpenTodo `recurrence` rules (supporting daily, weekday, weekly, biweekly/odd-even weeks, end dates `until YYYY-MM-DD`, and `for N times`) for up to 60 items per batch so timetables and fixed routines are saved as one repeating task row per recurring slot rather than expanding into hundreds of duplicate rows. Capture review SHALL offer batch controls to adjust the starting week, switch between open-ended repetition and a fixed number of weeks (`until`), and apply relative offset reminders (`kind: 'relative'`) across repeating drafts; both capture saving and Meteor Task Detail SHALL persist reminders on repeating tasks as `kind: 'relative'` so notifications and urgent alarms carry over to every occurrence.

#### Scenario: Importing odd/even week courses with an 8-week span creates repeating series with relative reminders
- **WHEN** a user reviews extracted weekly and odd/even biweekly courses and sets the batch span to 8 weeks with a 15-minute pre-class reminder
- **THEN** each course is saved as a single task with its canonical `recurrence` rule bounded by the 8-week `until` date and a `kind: 'relative'` reminder (`offset_minutes: -15`) rather than generating separate rows per week or one-shot absolute reminders

### Requirement: Projected recurring occurrences in Meteor Calendar and Today with Agent batch recurrence edits
Meteor Calendar (`MeteorCalendarView`) and Today (`meteorAgenda`) SHALL project future dates of active repeating tasks dynamically via `occurrencesInRange` with a repeat indicator without writing extra task rows. The Calendar Management Agent SHALL expose each series' canonical `recurrence` (for up to 80 contextual tasks), resolve selected days containing projected occurrences to their underlying editable series, and support structured `set_recurrence` and `set_reminder` workflow operations with confirmation preview and single-step short-window rollback.

#### Scenario: Batch-changing open-ended classes to 8 weeks via Calendar Agent and rolling back
- **WHEN** a user selects repeating classes on the calendar and instructs the Calendar Agent to limit them to 8 weeks or change their reminder lead time
- **THEN** the Calendar Agent presents a confirmation card detailing each series' before/after Chinese recurrence or reminder rule, applies the changes upon confirmation, and restores the prior recurrence rules and reminders if the user triggers rollback before any other edit
