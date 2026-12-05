---
name: linear-board
description: >-
  Open and interact with the Linear Kanban issue board inside Antigravity's
  side panel or full-page view. Use when the user asks to open the Linear board,
  show issues on a Kanban board, or invokes /linear-board.
---

# Linear Board

Call the `open_board` tool on the `linear-board_board` MCP server to open the
interactive Linear Kanban board in the Antigravity side panel.

## Arguments to pass when relevant

- `team`: Optional team key or name if the user asks for a specific team (e.g. `"ENG"`).
- `assignee`: Pass `"me"` if the user asks for their own assigned issues, or `"all"` otherwise.
- `query`: Optional search text if the user asks to filter issues by keyword.
- `priority`: Optional priority number (`1` urgent, `2` high, `3` medium, `4` low).

If the user gives no filter, call `open_board` with `{}`. Keep any text reply
brief, since the interactive Kanban board opens directly in the side panel.
