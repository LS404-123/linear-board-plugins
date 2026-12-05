---
name: linear-board
description: >-
  Open and interact with the Linear Kanban issue board in Codex. Use when
  the user asks to open the Linear board or show issues on a Kanban board.
---

# Linear Board

Call the `open_board` tool supplied by the Linear Board plugin to open its
interactive Kanban board.

## Arguments to pass when relevant

- `team`: Optional team key or name if the user asks for a specific team (e.g. `"ENG"`).
- `assignee`: Pass `"me"` if the user asks for their own assigned issues, or `"all"` otherwise.
- `query`: Optional search text if the user asks to filter issues by keyword.
- `priority`: Optional priority number (`1` urgent, `2` high, `3` medium, `4` low).

If the user gives no filter, call `open_board` with `{}`. Keep any text reply
brief. The user can also open Linear Board directly from the Codex sidebar.
