## ADDED Requirements

### Requirement: Meteor search starts with content
The Meteor web workspace SHALL open the same search experience from the sidebar, page header and global search shortcut. It SHALL use available local data offline and SHALL keep commands separate from content.

#### Scenario: Opening without a query
- **WHEN** a person opens Search with no query
- **THEN** at most five active items from the current scope are suggested, with no commands or private note excerpts
- **AND** an empty workspace shows an empty state

#### Scenario: Finding existing work
- **WHEN** a person enters a query or narrows it by kind
- **THEN** matching authorized content can be opened with the keyboard or a tap
- **AND** typing, pressing Enter without a match or pressing the add shortcut in Search never creates a task or sends a model request

#### Scenario: Running a command
- **WHEN** a person explicitly opens Commands
- **THEN** available commands keep their permissions and distinct actions have distinct keys
- **AND** Escape returns to Search before closing it

#### Scenario: Finding a personal category
- **WHEN** a person enters a category with the same number sign used in the Meteor composer
- **THEN** matching categories precede their tasks in the current workspace
- **AND** a project-filter shortcut cannot replace the category with an unrelated view
