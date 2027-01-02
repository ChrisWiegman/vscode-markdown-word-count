# VS Code Markdown Word Count

A Visual Studio Code extension that shows word and character counts for Markdown files, with per-field breakdowns for YAML and TOML frontmatter.

## Features

### Status bar Word Count

When a Markdown file is active, the current word count appears in the status bar:

```
 123 Words
```

The count updates live as you type and excludes Markdown syntax — heading markers and attributes, bold/italic markers, code blocks (fenced or indented), inline code, images, HTML tags and comments, scripts and styles, Hugo shortcodes, table borders, horizontal rules, link URLs, and list, task, quote, and callout markers are all stripped before counting, so only prose words are counted.

Words are counted using common word processor conventions:

- Standalone punctuation and symbols, such as a dash between spaces, `&` or `&mdash;`, are not counted.
- Chinese and Japanese text counts each character as one word.
- Korean, like English, is counted by the spaces between words.
- Thai, Lao, Khmer, and Burmese text is split into words using a dictionary.
- Words joined by a dash without spaces, such as `word—word`, count as one.
- A bare URL counts as one word. A URL in angle brackets, such as `<https://example.com>`, is not counted.

### Selection Word Count

When you select text, the status bar shows both the full document word count and the selection word count:

```
 123 / 14 Words
```

The selection count updates as you adjust the selection and disappears when the selection is cleared. Multiple non-contiguous selections (multi-cursor) are counted together. The hover tooltip also gains a `Selection: N words, N chars` line when text is selected.

### Markdown Editor and Custom Editor Support

The word count also works when a Markdown file is open in a custom editor rather than the standard text editor, including:

- VS Code's built-in **Markdown Editor** (Reopen Editor With… → Markdown Editor), which also counts `.txt` files opened in it.
- VS Code's built-in **Markdown Preview** editor.
- Third-party Markdown editors that open files with a Markdown extension (`.md`, `.markdown`, etc.).

Counts update live as you type in editors that are backed by a VS Code text document, which includes the built-in Markdown Editor. Editors that keep their own copy of the file update when the file is saved to disk.

Custom editors render inside a webview and don't share their selection with other extensions, so the selection word count is only available in the standard text editor.

### Word Count Targets

You can set a minimum and/or maximum word count target. When a limit is configured, the status bar text changes color to indicate whether you are within your target:

- **Below minimum** — shown in red (default `#f44747`) until the minimum is reached.
- **In range** — shown in green (default `#89d185`) once the minimum is met and the maximum has not been exceeded.
- **Above maximum** — shown in red (default `#f44747`) once the maximum is exceeded.

When **both** a minimum and maximum are set, a directional arrow also appears after the count:

```
 ↓ 87 Words   (below minimum — write more)
 123 Words    (in range — no arrow)
 ↑ 201 Words  (above maximum — trim it down)
```

All three colors are fully configurable to match your theme. See [Extension Settings](#extension-settings) below.

#### Per-Document Limits via Frontmatter

You can also set word count limits on a per-document basis by adding `min-word-count` or `max-word-count` to the file's YAML or TOML frontmatter:

```yaml
---
min-word-count: 500
max-word-count: 1000
---
```

Frontmatter limits take priority over the workspace settings for that file, and a limit of `0` turns the configured limit off for that file. Large numbers can be grouped, as in `1_000` or `1,000`. A value that is not a whole number is ignored. This is useful when different documents in the same workspace have different length targets.

### Hover Tooltip with Details

Hovering over the status bar item shows a detailed breakdown:

```
Content: 123 words, 842 chars

Frontmatter:
  title: 3 words, 18 chars
  description: 12 words, 74 chars
```

### Show Details Command

Run **Markdown Word Count: Show Details** from the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) to see the same breakdown as a notification message. The command is available while a Markdown file or a custom editor is active.

## Frontmatter Support

The extension parses YAML frontmatter delimited by `---` and TOML frontmatter delimited by `+++` at the start of the file. Each scalar field is counted separately, making it easy to track word counts for titles, descriptions, and other metadata fields alongside your content.

Multi-line scalar values and quoted strings are handled correctly. Comments are left out, and list items are counted without their `-` markers. Nested object fields are counted as raw YAML, including their keys. TOML fields in a table are listed with its name in front, such as `params.color`.

You can also limit the body range that contributes to the main word count by defining `begin-word-count` and/or `end-word-count` metadata tags. The values are matched exactly against the Markdown content:

```markdown
---
begin-word-count: <!-- START-COUNT -->
end-word-count: <!-- END-COUNT -->
---

Draft notes that are not counted.

<!-- START-COUNT -->

This section is counted.

<!-- END-COUNT -->

Appendix notes that are not counted.
```

If these metadata tags are not defined, the extension counts the whole Markdown body as usual. If only `begin-word-count` is defined, counting starts after that marker. If only `end-word-count` is defined, counting stops before that marker.

If a marker is defined but its value does not appear in the document body, the marker is silently ignored and counting proceeds as if it were not set (i.e. the whole document, or the range defined by the other marker, is counted).

If `end-word-count` appears in the document before `begin-word-count`, the end marker will not be found within the post-begin slice and is ignored — counting runs from the begin marker to the end of the document. An unquoted heading, such as `## Start`, also works as a marker.

Note: `begin-word-count` and `end-word-count` are treated as regular frontmatter fields and will appear in the per-field word count breakdown with word counts reflecting the marker string itself.

Note: selection word counts are not affected by `begin-word-count` or `end-word-count` — they always cover everything you select, including any frontmatter.

## Requirements

VS Code 1.150.0 or newer.

## Extension Settings

| Setting | Type | Default | Description |
|---|---|---|---|
| `markdownWordCount.minWordCount` | number | `0` | Minimum word count target. Set above `0` to enable. The status bar turns red below this count and green once it is reached. |
| `markdownWordCount.maxWordCount` | number | `0` | Maximum word count limit. Set above `0` to enable. The status bar turns red once this count is exceeded. |
| `markdownWordCount.colorBelowMin` | string | `#f44747` | Status bar text color when the word count is below the minimum. |
| `markdownWordCount.colorInRange` | string | `#89d185` | Status bar text color when the word count is within the configured range. |
| `markdownWordCount.colorAboveMax` | string | `#f44747` | Status bar text color when the word count exceeds the maximum. |

Color settings accept hex color values (e.g. `#f44747`). All settings can be set per user, workspace, or workspace folder. Setting a limit to `0` disables it; when no limits are set the status bar uses the default theme color with no arrows.

## For Other Extensions

Other extensions can count words the same way, so both show the same number:

```ts
const counter = vscode.extensions.getExtension("chriswiegman.cw-markdown-word-count");
const words = (await counter?.activate())?.countWords(document.getText());
```

## Known Issues

- Selection word counts are not available in custom editors such as the built-in Markdown Editor, because those editors do not expose their selection to other extensions.
- Indented code inside a list is counted, because it looks the same as an indented paragraph. Fenced code blocks are not affected.
- A code block, comment or shortcode is counted until you close it, so that the count does not collapse while you type.
- Hugo heading attributes are counted when closing `#` markers follow them, as in `## Title {#my-id} ##`.

## Release Notes

See [CHANGELOG.md](CHANGELOG.md) for the full release history.
