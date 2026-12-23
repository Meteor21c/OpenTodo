---
title: Meteor distribution
summary: How the optional Meteor workspace, reviewed capture, desktop client and stable release channel fit together.
audience: admin
specs: [meteor-workspace, meteor-capture, meteor-phone, meteor-desktop, meteor-desktop-client, meteor-email-signup]
screens: []
order: 72
---
# The Meteor distribution

The Meteor build uses the same task store, accounts and sync engine on phones, desktop browsers and the desktop client. The phone opens the review above the bottom input. The desktop page keeps typing in that input while showing the proposed items alongside it. A person can choose a project or member, change the dates and reminders, and confirm the batch. Personal labels do not share a task. The app checks the destination again before writing.

## Accounts and privacy

The calendar account owns the session. Connecting a personal AI provider is optional and requires approval by the account holder. The provider receives a capture only when the person submits it with AI enabled. Model usage may incur charges. When offline or using end-to-end encryption, capture uses local rules. After an offline save, the normal sync engine sends the changes when connectivity returns.

## Email registration

On a self-hosted instance with an owner, set `OPENTODO_METEOR_EMAIL_SIGNUP=true`, keep `OPENTODO_ALLOW_SIGNUP=false`, set your public base URL and configure [outgoing email](outgoing-email.md) over TLS. The [configuration reference](configuration.md) lists the SMTP variables. The optional switch reserves the sender for registration, disables passkey ceremonies without deleting credentials, and keeps the operator's AI credentials private. Existing users should have passwords before you enable it. Keep any separate second factor.

Select Register and enter your email address and a password of at least ten characters. In the same window, enter the six digits sent to your inbox. The code expires in ten minutes. You can request another after a minute. Only the latest works. New accounts start with a private workspace. Existing accounts receive a sign-in reminder and keep their password. You need a connection to register. A failed delivery never creates an account.

## Desktop installation

The Mac and Windows apps use their own sign-in session. Click the menu bar or tray icon for today's tasks. The default capture shortcut is Option + Space on Mac and Control + Shift + Space on Windows. Desktop preferences show the active shortcut and let the user test notifications. Closing the main window leaves the client running. Urgent reminders open a separate window with snooze controls. A sleeping device may deliver a reminder late.

The distributed client trusts a specific calendar origin, authorization provider and update key. If you operate another site, set your own origins, capabilities, application identifier, signing key and update address before building. See the [desktop build guide](https://github.com/Meteor21c/OpenTodo/tree/meteor/main/desktop) and [deployment instructions](https://github.com/Meteor21c/OpenTodo/tree/meteor/main/deploy/meteor).

## Stable updates

Use the same reviewed release metadata for the site, app and downloadable packages. Verify desktop package signatures and the signed web inventory before promoting a version. Users can finish their work before refreshing the site or installing a desktop update.
