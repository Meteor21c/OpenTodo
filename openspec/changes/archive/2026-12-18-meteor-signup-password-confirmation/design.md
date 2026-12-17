## Decisions

- Use the same two native new-password fields for Meteor email registration and invited account creation. Keep the second value inside the mounted fields. Use native form validation for the required entries and exact equality, with a focused, accessible message on a mismatch. Keep paste and autofill available.
- Use the existing eye icons in two named, keyboard-operable controls. Returning from email verification or leaving registration remounts masked fields. Hide revealed text when the page becomes hidden.
- Only the existing first password goes to the registration endpoint. The same password can be reused for a resend. The second value has no offline store, sync operation or convergence behavior. Check it offline too. Account creation still requires connectivity.
- Use existing UI tokens and icons without another dependency. No new task properties, list chrome, sidebar destinations, shortcuts, scroll regions, database fields or container services. Check first-load size and verify the form at phone and desktop widths in both themes.
