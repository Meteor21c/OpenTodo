---
title: Meteor distribution
summary: How the optional Meteor workspace, reviewed capture, desktop client and stable release channel fit together.
audience: admin
specs: [meteor-workspace, meteor-phone, meteor-desktop]
screens: []
order: 72
---
# The Meteor distribution

The Meteor build uses the same task store, accounts and sync engine on phones, desktop browsers and the desktop client. The phone opens the review above the bottom input. The desktop page keeps typing in that input while showing the proposed items alongside it. A person can choose a project or member, change the dates and reminders, and confirm the batch. Personal labels do not share a task. The app checks the destination again before writing.

## Accounts and privacy

The calendar account owns the session. Connecting a personal AI provider is optional and requires approval by the account holder. The provider receives a capture only when the person submits it with AI enabled. Model usage may incur charges. When offline or using end-to-end encryption, capture uses local rules. After an offline save, the normal sync engine sends the changes when connectivity returns.

## Desktop installation

The Mac and Windows apps use their own sign-in session. Click the menu bar or tray icon for today's tasks. The default capture shortcut is Option + Space on Mac and Control + Shift + Space on Windows. Desktop preferences show the active shortcut and let the user test notifications. Closing the main window leaves the client running. Urgent reminders open a separate window with snooze controls. A sleeping device may deliver a reminder late.

The distributed client trusts a specific calendar origin, authorization provider and update key. If you operate another site, set your own origins, capabilities, application identifier, signing key and update address before building. See the [desktop build guide](https://github.com/Meteor21c/OpenTodo/tree/meteor/main/desktop) and [deployment instructions](https://github.com/Meteor21c/OpenTodo/tree/meteor/main/deploy/meteor).

## Stable updates

Use the same reviewed release metadata for the site, app and downloadable packages. Verify desktop package signatures and the signed web inventory before promoting a version. Users can finish their work before refreshing the site or installing a desktop update.
