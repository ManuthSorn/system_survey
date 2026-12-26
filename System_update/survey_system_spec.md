# Survey System Update Specification (SurveyToGo-style)

**Purpose:** This document tells the AI / developer what to fix and add in my survey system. It combines Part 1 (logic and scripts), Part 2 (question types, flow, data), and Part 3 (interface redesign), plus extra ideas for safety, quality, and delivery.

**Rule for the AI:** Review the current system first, tell me what already exists, then implement in the order given in Section 14. Keep all existing surveys working (backward compatible).

---

## Table of Contents

11. Interface redesign

---

## 11. Interface redesign (SurveyToGo style)

### 11.1 Layout

```
┌──────────────────────────────────────────────────────────────────────┐
│ Top bar:  Project name | Save | Validate | Preview | Undo/Redo | ...  │
├──────────────────────────────────────────────────────────────────────┤
│ Toolbar: [ + Add Question ▾ (Question Types) ] [ + Add Section ]      │
│          [ Copy ] [ Paste ] [ Delete ] [ Move ↑ ] [ Move ↓ ]          │
├───────────────────────┬──────────────────────────────────────────────┤
│ LEFT: Tree List       │ RIGHT: Properties panel (selected item)      │
│ ▾ Section 1           │  Tabs: General | Answers | Logic | Validation│
│    Q1  Name           │        | Script | Appearance                 │
│    Q2  Gender         │                                              │
│ ▾ Section 2 (loop)    │  Fields: Variable, Question text, Type,      │
│    Q3  Age            │  Required, Photo, Show/Hide rule ...         │
│    Q4  Income         │                                              │
│ ▸ Section 3 (hidden)  │                                              │
└───────────────────────┴──────────────────────────────────────────────┘
```

### 11.2 Left panel: Tree List

- Tree: **Section/Chapter → Questions** (and sub-sections if supported).
- Each node shows a **question type icon**, **Variable name**, and short text.
- **Expand/collapse**, "Expand all / Collapse all", and a **search box**.
- **Multi-select** (Ctrl/Shift) for bulk actions.
- **Drag and drop** to move questions between sections and reorder sections. Also Move Up/Down buttons.
- **Right-click menu:** Add question, Add section, Duplicate, Copy/Paste, Delete, Move, Rename variable.
- **Status icons:** has logic, has validation, has script, **loop chapter**, **hidden section** (grayed, with its questions), **error** (red, for example invalid code).
- Resizable panel width.

### 11.3 Top toolbar: Question Types dropdown

A **"+ Add Question ▾"** button opens a dropdown (with icons and a search box), grouped:

- **Choice:** Single Answer (SA), Multiple Answer (MA), Dropdown, Rating/Scale, Ranking
- **Text and number:** Short text, Long text, Number
- **Date/Time:** Date, Time, Date and Time
- **Media/Location:** Photo, Signature, Audio, GPS (map), Photo heatmap
- **Other:** Label/Instruction (no answer), Barcode, Matrix/Grid

Selecting a type adds the question **below the selected item**, in the same section, and selects it for editing. Next to it: **"+ Add Section"** (validation rule, start/end scripts, loop).

### 11.4 Right panel: Properties

- **Question tabs:** General (variable, text, type, required), Answers (photo, exclusive/None, special answers), Logic (simple/code), Validation (soft/hard + message), Script (full-screen editor, Validate, blocked save on error).
- **Section tabs:** General, Show/Hide logic, Loop settings, Validation rule, Editor script Start/End.

### 11.5 Other interface behavior

- **Preview** button (phone-style view).
- **Unsaved changes** indicator, **Undo/Redo**, auto-save draft.
- Keyboard shortcuts: Ctrl+S, Delete, Ctrl+C/V, arrow keys in the tree.
- Desktop first; on small screens the tree becomes a collapsible drawer.
- Clean light theme, clear icons, enough spacing. Dark mode optional.

---
