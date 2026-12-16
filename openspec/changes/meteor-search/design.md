## Decisions

The shell passes the active workspace presentation to the lazy palette. A portal cannot rely on being a DOM descendant of the workspace. Reuse the dialog, combobox, local entity index, note snippets and command registry. A separate search engine would duplicate access and keyboard behavior. No new dependencies, API calls, storage or routes.

The initial list contains at most five accessible items from the current scope. Prefer recent search picks and today's unfinished tasks, then active projects. A query retains the existing authorized workspace markers. Narrow results by kind without discarding text. A command switch and the leading greater-than key reach advanced actions. Search never sends the query to a model or saves it as a task.

Use one scrollable list, one field and one row of filters in the existing modal. Preserve the close button, focus return, safe areas, software keyboard viewport and high-contrast selection. Match the active theme and accent on phone and desktop.
