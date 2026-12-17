## Decisions

A single remote window owns the session, local database, permissions and sync. A small bundled panel uses a narrow message interface to the existing engine. Separate draft ownership avoids overwriting the open page or loading two sync engines. A second bundled surface handles urgent reminders. Tray actions enter the same flows. The panel uses a single column with a primary action and a cancel action. There is no extra row in the browser shell.

Native permissions belong to the bundled windows. The trusted HTTPS calendar origin may only publish bounded state, answer panel commands and use the reminder contract. The authorization origin can navigate in the main view without invoking those commands. No filesystem, system shell, arbitrary URL launcher or updater permission goes to either origin. Notes and task content are kept out of logs and native preferences. Signing keys stay outside source and packages.

The desktop code is isolated from web dependencies. A lazy module connects the existing parser, user opt-in, editable review, task actions and undoable operations. No op schema or authorization changes. Reject old reviews after an account or workspace change. Notification privacy and encrypted-account rules belong to the shared web publisher. The system can deliver previously scheduled Mac notifications after quit. An urgent floating window and live updates require a running app. A sleeping or disconnected device cannot guarantee last-minute changes. Desktop installer signatures and update signatures are separate.

## Checks

Exercise both local and remote windows, navigation restrictions, first start, logout, closed-window triggers, cancellation, title privacy, conflicting shortcuts, upgrades and failure recovery. Use fixture data and a non-billing provider only. Measure the resulting artifact and web budget.
