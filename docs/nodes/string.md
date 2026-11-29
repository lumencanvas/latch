# String Category

> Text manipulation and formatting nodes in LATCH.

**Category Color:** Emerald (`#10B981`)
**Icon:** `type`

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## Regex Match

Match string against regex pattern

### Info

Tests a string against a regular expression pattern and outputs whether it matched, the full match text, and any captured groups. Supports standard JavaScript regex flags like g, i, and m.

**Tips:**
- Use capture groups in your pattern to extract specific parts of the input via the groups output.
- Add the "i" flag for case-insensitive matching.

**Works well with:** [String Replace](#string-replace), [String Contains](#string-contains), [String Split](#string-split), [Gate](./logic.md#gate)

| Property | Value |
|----------|-------|
| **ID** | `string-match` |
| **Icon** | `regex` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | regex, pattern, match, extract |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `input` | `string` | Input |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `match` | `boolean` | Match |
| `groups` | `array` | Groups |
| `fullMatch` | `string` | Full Match |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `pattern` | `text` | `.*` |  | Pattern |
| `flags` | `text` | `""` |  | Flags |

---

## Starts/Ends With

Check if string starts or ends with substring

### Info

Tests whether a string starts or ends with a given substring. Outputs separate booleans for each check. Supports case-sensitive and case-insensitive comparison.

**Tips:**
- Use this to detect file extensions by checking if a path ends with ".png" or ".jpg".
- Connect the boolean outputs to a Gate node to route data based on prefix or suffix matches.

**Works well with:** [String Contains](#string-contains), [String Slice](#string-slice), [Gate](./logic.md#gate), [Regex Match](#regex-match)

| Property | Value |
|----------|-------|
| **ID** | `string-starts-ends` |
| **Icon** | `arrow-right-from-line` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | prefix, suffix, starts, ends, begins |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `input` | `string` | Input |
| `search` | `string` | Search |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `startsWith` | `boolean` | Starts With |
| `endsWith` | `boolean` | Ends With |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `search` | `text` | `""` |  | Search (if unwired) |
| `caseSensitive` | `toggle` | `true` |  | Case Sensitive |

---

## String Case

Convert string case

### Info

Converts a string between different casing conventions. Supports uppercase, lowercase, title case, camelCase, snake_case, and kebab-case. Useful for formatting identifiers, labels, or display text.

**Tips:**
- Use snake_case or kebab-case modes to normalize user input into valid identifiers.
- Chain with String Template to format case-converted values into larger strings.

**Works well with:** [String Template](#string-template), [String Concat](#string-concat), [String Replace](#string-replace), [String Trim](#string-trim)

| Property | Value |
|----------|-------|
| **ID** | `string-case` |
| **Icon** | `case-upper` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `input` | `string` | Input |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `string` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `mode` | `select` | `UPPER` | `UPPER`, `lower`, `Title`, `camelCase`, `snake_case`, `kebab-case` | Mode |

<!-- notes: string-case -->
### Implementation
Converts string case:
- **UPPER**: All uppercase
- **lower**: All lowercase
- **Title**: First Letter Of Each Word Capitalized
- **camelCase**: firstWordLowerRestCapitalized
- **snake_case**: words_separated_by_underscores
- **kebab-case**: words-separated-by-hyphens
<!-- /notes -->

---

## String Concat

Concatenate multiple strings

### Info

Joins up to four strings together with an optional separator between them. Empty inputs are skipped. This is the simplest way to combine multiple text values into one output string.

**Tips:**
- Set the separator to a newline character to join lines of text.
- Leave unused inputs disconnected and they will be ignored.

**Works well with:** [String Template](#string-template), [String Split](#string-split), [String Trim](#string-trim), [String Case](#string-case)

| Property | Value |
|----------|-------|
| **ID** | `string-concat` |
| **Icon** | `plus` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `a` | `string` | A |
| `b` | `string` | B |
| `c` | `string` | C |
| `d` | `string` | D |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `string` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `separator` | `text` | `""` |  | Separator |

<!-- notes: string-concat -->
### Implementation
Joins all non-empty input strings with the specified separator. Empty inputs are skipped.
<!-- /notes -->

---

## String Contains

Check if string contains a substring

### Info

Checks whether a string contains a given substring and outputs a boolean result along with the index of the first match. Supports both case-sensitive and case-insensitive searching.

**Tips:**
- Use the index output to find where the match starts, then feed it into String Slice to extract surrounding context.
- Turn off case sensitivity when searching user-provided text.

**Works well with:** [String Slice](#string-slice), [Regex Match](#regex-match), [String Replace](#string-replace), [Gate](./logic.md#gate)

| Property | Value |
|----------|-------|
| **ID** | `string-contains` |
| **Icon** | `search` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | contains, includes, search, find |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `input` | `string` | Input |
| `search` | `string` | Search |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `boolean` | Result |
| `index` | `number` | Index |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `search` | `text` | `""` |  | Search (if unwired) |
| `caseSensitive` | `toggle` | `true` |  | Case Sensitive |

---

## String Length

Get length of a string

### Info

Returns the character count of a string and a boolean indicating whether the string is empty. Useful for validation, truncation decisions, or conditional branching based on input size.

**Tips:**
- Connect the isEmpty output to a Gate node to skip processing when there is no input.
- Pair with String Slice to truncate strings that exceed a maximum length.

**Works well with:** [String Slice](#string-slice), [Gate](./logic.md#gate), [String Contains](#string-contains), [Expression](./code.md#expression)

| Property | Value |
|----------|-------|
| **ID** | `string-length` |
| **Icon** | `ruler` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | length, count, size, characters |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `input` | `string` | Input |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `length` | `number` | Length |
| `isEmpty` | `boolean` | Is Empty |

### Controls

None.

---

## String Pad

Pad string to target length

### Info

Pads a string to a target length by adding characters to the start or end. Commonly used to zero-pad numbers, align columns, or produce fixed-width output strings.

**Tips:**
- Set the char to "0" and mode to "start" to zero-pad numeric strings.
- Use this after converting a number to a string to ensure consistent formatting.

**Works well with:** [String Concat](#string-concat), [String Length](#string-length), [String Template](#string-template), [String Case](#string-case)

| Property | Value |
|----------|-------|
| **ID** | `string-pad` |
| **Icon** | `space` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | pad, fill, align, format |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `input` | `string` | Input |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `string` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `length` | `number` | `10` |  | Length |
| `char` | `text` | ` ` |  | Char |
| `mode` | `select` | `start` | `start`, `end` | Mode |

---

## String Replace

Replace text in a string

### Info

Replaces occurrences of a search string or regex pattern within the input. Can replace the first match or all matches. The search and replace values can come from either the controls or the connected inputs.

**Tips:**
- Enable the Use Regex toggle to use patterns like \d+ for matching numbers.
- Connect dynamic search and replace values from other nodes to do data-driven substitution.

**Works well with:** [Regex Match](#regex-match), [String Contains](#string-contains), [String Template](#string-template), [String Concat](#string-concat)

| Property | Value |
|----------|-------|
| **ID** | `string-replace` |
| **Icon** | `replace` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `input` | `string` | Input |
| `search` | `string` | Search |
| `replace` | `string` | Replace |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `string` | Result |
| `_error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `search` | `text` | `""` |  | Search |
| `replace` | `text` | `""` |  | Replace |
| `useRegex` | `toggle` | `false` |  | Use Regex |
| `replaceAll` | `toggle` | `true` |  | Replace All |

<!-- notes: string-replace -->
### Implementation
Uses `String.replace()` or `String.replaceAll()`. When regex mode enabled, creates RegExp from search pattern with appropriate flags.
<!-- /notes -->

---

## String Slice

Extract a portion of a string

### Info

Extracts a substring from the input using start and end indices. Negative indices count from the end of the string. Also outputs the length of the extracted portion.

**Tips:**
- Set end to -1 to slice from the start index through the rest of the string.
- Combine with String Length to dynamically calculate slice boundaries.

**Works well with:** [String Length](#string-length), [String Contains](#string-contains), [String Split](#string-split), [Expression](./code.md#expression)

| Property | Value |
|----------|-------|
| **ID** | `string-slice` |
| **Icon** | `slice` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `input` | `string` | Input |
| `start` | `number` | Start |
| `end` | `number` | End |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `string` | Result |
| `length` | `number` | Length |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `start` | `number` | `0` |  | Start |
| `end` | `number` | `-1` |  | End |

<!-- notes: string-slice -->
### Implementation
Uses `String.slice()`. Negative indices count from end of string. End index is exclusive.
<!-- /notes -->

---

## String Split

Split string into parts

### Info

Splits a string into an array of parts using a separator. Outputs the array, the first element, and the total count of parts. An optional limit controls the maximum number of splits.

**Tips:**
- Split by newline to break multi-line text into individual lines.
- Use the count output to determine how many tokens were found before processing the array.

**Works well with:** [String Concat](#string-concat), [String Replace](#string-replace), [String Contains](#string-contains), [JSON Parse](./data.md#json-parse)

| Property | Value |
|----------|-------|
| **ID** | `string-split` |
| **Icon** | `scissors` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `input` | `string` | Input |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `parts` | `array` | Parts |
| `first` | `string` | First |
| `count` | `number` | Count |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `separator` | `text` | `,` |  | Separator |
| `trim` | `toggle` | `false` |  | Trim Parts |
| `limit` | `number` | `0` | 0 – … | Limit |

<!-- notes: string-split -->
### Implementation
Uses `String.split()` with optional limit. Useful for parsing CSV data or extracting parts from structured strings.
<!-- /notes -->

---

## String Template

String interpolation with placeholders

### Info

Builds a string by inserting input values into a template with {a}, {b}, {c}, and {d} placeholders. Accepts any input type and converts values to strings automatically. Good for composing messages, prompts, or formatted output.

**Tips:**
- Use this to build prompts for the Text Generate node by inserting dynamic values into a base template.
- Placeholders that have no connected input are replaced with an empty string.

**Works well with:** [Text Generate](./ai.md#text-generate), [String Concat](#string-concat), [String Case](#string-case), [String Replace](#string-replace)

| Property | Value |
|----------|-------|
| **ID** | `string-template` |
| **Icon** | `file-code` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | template, interpolation, format, placeholder |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `a` | `any` | A |
| `b` | `any` | B |
| `c` | `any` | C |
| `d` | `any` | D |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `string` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `template` | `text` | `Hello {a}!` |  | Template |

---

## String Trim

Remove whitespace from string

### Info

Removes leading and trailing whitespace from a string. Can trim from both ends, only the start, or only the end. Helpful for cleaning up user input or text extracted from other sources.

**Tips:**
- Place this after Speech to Text or any text input to strip unwanted whitespace before further processing.
- Use the "start" or "end" mode when you only need to clean one side of the string.

**Works well with:** [String Replace](#string-replace), [String Concat](#string-concat), [String Case](#string-case), [Speech to Text](./ai.md#speech-to-text)

| Property | Value |
|----------|-------|
| **ID** | `string-trim` |
| **Icon** | `scissors` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | trim, whitespace, clean, strip |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `input` | `string` | Input |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `string` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `mode` | `select` | `both` | `both`, `start`, `end` | Mode |

---
<!-- END GENERATED NODES -->
