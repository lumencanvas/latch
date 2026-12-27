# Data Category

> JSON parsing, serialization, and data conversion nodes in LATCH.

**Category Color:** Gray (`#6B7280`)
**Icon:** `database`

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## Array Contains

Check if array contains a value

### Info

Checks whether a given value exists in an array. Returns a boolean result and the index where the value was found, or -1 if it was not found.

**Tips:**
- Index is -1 when the value is not found (and Array Get treats -1 as the LAST element), so gate any Array Get lookup with the Result output.
- Matching is structural: NaN finds NaN and plain objects/arrays match by content; 1 and "1" are different.
- Connect the boolean result to a Gate node to conditionally pass data based on membership.

**Works well with:** [Array Get](#array-get), [Filter Nulls](#filter-nulls), [Gate](./logic.md#gate), [Compare](./logic.md#compare)

| Property | Value |
|----------|-------|
| **ID** | `array-contains` |
| **Icon** | `search` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | array, contains, includes, find, search |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `array` | `array` | Array |
| `value` | `any` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `boolean` | Result |
| `index` | `number` | Index |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `value` | `text` | `""` |  | Value (if unwired) |

---

## Array First/Last

Get first and last elements

### Info

Extracts the first and last elements from an array and outputs them individually. Also provides the array length. This is a quick way to peek at the boundaries of a list without indexing manually.

**Tips:**
- Use this after Array Sort to grab the minimum and maximum values in one step.
- Check the length output to guard against empty arrays before using the element values.

**Works well with:** [Array Sort](#array-sort), [Array Reverse](#array-reverse), [Array Length](#array-length), [Compare](./logic.md#compare)

| Property | Value |
|----------|-------|
| **ID** | `array-first-last` |
| **Icon** | `move-horizontal` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | array, first, last, head, tail |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `array` | `array` | Array |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `first` | `any` | First |
| `last` | `any` | Last |
| `length` | `number` | Length |

### Controls

None.

---

## Array Get

Get element at index

### Info

Retrieves the element at a specific index in an array. Outputs the value and a boolean indicating whether the index was valid. You can set a default value to use when the index is out of bounds.

**Tips:**
- Use negative indices to count from the end of the array.
- Set a meaningful default value to avoid passing undefined downstream.

**Works well with:** [Array Length](#array-length), [Array Contains](#array-contains), [Counter](./code.md#counter), [Expression](./code.md#expression)

| Property | Value |
|----------|-------|
| **ID** | `array-get` |
| **Icon** | `list-ordered` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | array, get, index, element, access |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `array` | `array` | Array |
| `index` | `number` | Index |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |
| `found` | `boolean` | Found |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `index` | `number` | `0` |  | Index |
| `default` | `text` | `""` |  | Default (JSON or text) |

---

## Array Join

Join array elements into string

### Info

Joins all elements of an array into a single string using a configurable separator. This is the inverse of splitting a string into an array. Useful for building comma-separated lists, paths, or display text from array data.

**Tips:**
- Type \n in the separator for a newline (\t for a tab) to produce multi-line output.
- null/undefined elements become empty slots (doubled separators); run Filter Nulls first to drop them.
- Object and array elements are joined as JSON.

**Works well with:** [To Array](#to-array), [Filter Nulls](#filter-nulls), [To String](#to-string), [JSON Stringify](#json-stringify)

| Property | Value |
|----------|-------|
| **ID** | `array-join` |
| **Icon** | `link` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | array, join, concat, string |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `array` | `array` | Array |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `string` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `separator` | `text` | `,` |  | Separator |

---

## Array Length

Get length of array

### Info

Returns the number of elements in an array and a boolean indicating whether the array is empty. This is a lightweight way to check the size of any list before processing it.

**Tips:**
- Use the isEmpty output with a Gate to skip processing on empty arrays.
- Combine with Counter to track how array sizes change over time.

**Works well with:** [Filter Nulls](#filter-nulls), [Gate](./logic.md#gate), [Compare](./logic.md#compare), [Counter](./code.md#counter)

| Property | Value |
|----------|-------|
| **ID** | `array-length` |
| **Icon** | `list` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | array, length, count, size |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `array` | `array` | Array |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `length` | `number` | Length |
| `isEmpty` | `boolean` | Is Empty |

### Controls

None.

---

## Array Push

Add element(s) to array

### Info

Returns a copy of the input array with one value added at the start or end. It is stateless: every frame it rebuilds the result from the current inputs, so it does not accumulate values over time on its own.

**Tips:**
- To accumulate values over time, store the list in a Function node with getState/setState.
- Chain multiple Array Push nodes together to append several values in sequence.

**Works well with:** [Array Length](#array-length), [Array Unique](#array-unique), [Array Contains](#array-contains), [To Array](#to-array)

| Property | Value |
|----------|-------|
| **ID** | `array-push` |
| **Icon** | `plus-circle` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | array, push, add, append, prepend |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `array` | `array` | Array |
| `value` | `any` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `array` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `position` | `select` | `end` | `end`, `start` | Position |

---

## Array Range

Generate an array of sequential numbers

### Info

Generates an array of sequential numbers from Start up to (but not including) End, spaced by Step. Counts down automatically when End is below Start. Capped at 10,000 elements. Useful for creating index lists, iteration sequences, or evenly spaced numeric data.

**Tips:**
- Use a fractional step value like 0.1 to generate fine-grained numeric sequences.
- Pair with Array Get and a Counter to step through a generated sequence one element at a time.

**Works well with:** [Array Get](#array-get), [Expression](./code.md#expression), [Counter](./code.md#counter), [Array Length](#array-length)

| Property | Value |
|----------|-------|
| **ID** | `array-range` |
| **Icon** | `list-tree` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | array, range, sequence, generate |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `start` | `number` | Start |
| `end` | `number` | End |
| `step` | `number` | Step |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `array` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `start` | `number` | `0` |  | Start |
| `end` | `number` | `10` |  | End (exclusive) |
| `step` | `number` | `1` |  | Step |

---

## Array Reverse

Reverse array order

### Info

Reverses the order of elements in an array. The first element becomes the last, and the last becomes the first. This does not modify the original array.

**Tips:**
- Combine with Array Sort to quickly switch between ascending and descending order.
- Use after Array Slice to reverse just a portion of the original array.

**Works well with:** [Array Sort](#array-sort), [Array Slice](#array-slice), [Array First/Last](#array-firstlast), [Array Join](#array-join)

| Property | Value |
|----------|-------|
| **ID** | `array-reverse` |
| **Icon** | `arrow-down-up` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | array, reverse, flip, invert |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `array` | `array` | Array |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `array` | Result |

### Controls

None.

---

## Array Slice

Get subset of array

### Info

Extracts a portion of an array from Start (inclusive) to End (exclusive). A negative Start counts from the end. End -1 means through the last element; other negative values count from the end (-2 drops the last two).

**Tips:**
- Leave End at -1 to slice from Start through the last element.
- Wire Start/End (e.g. page * size and page * size + size) to implement pagination.

**Works well with:** [Array Length](#array-length), [Array Range](#array-range), [Counter](./code.md#counter), [Array Reverse](#array-reverse)

| Property | Value |
|----------|-------|
| **ID** | `array-slice` |
| **Icon** | `scissors` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | array, slice, subset, range |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `array` | `array` | Array |
| `start` | `number` | Start |
| `end` | `number` | End |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `array` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `start` | `number` | `0` |  | Start |
| `end` | `number` | `-1` |  | End |

---

## Array Sort

Sort array values

### Info

Sorts the elements of an array in ascending or descending order. Supports auto-detection of type as well as explicit numeric or alphabetic sorting. Returns a new sorted array.

**Tips:**
- Auto sorts numerically when every element is a number (or numeric string), otherwise alphabetically.
- Use "natural" to order labels like "item2" before "item10".
- Use "numeric" to force number ordering; non-numeric elements sort last.
- Chain with Array First/Last to quickly extract the minimum or maximum value.

**Works well with:** [Array First/Last](#array-firstlast), [Array Reverse](#array-reverse), [Array Unique](#array-unique), [Array Slice](#array-slice)

| Property | Value |
|----------|-------|
| **ID** | `array-sort` |
| **Icon** | `arrow-up-down` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | array, sort, order, ascending, descending |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `array` | `array` | Array |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `array` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `direction` | `select` | `ascending` | `ascending`, `descending` | Direction |
| `type` | `select` | `auto` | `auto`, `numeric`, `alphabetic`, `natural` | Type |

---

## Array Unique

Remove duplicate values

### Info

Removes duplicate values from an array, keeping only the first occurrence of each value. Useful for deduplicating lists of IDs, tags, or any repeated data.

**Tips:**
- Apply this after Array Push when accumulating values that may repeat.
- Combine with Array Length to compare the count before and after deduplication.

**Works well with:** [Array Push](#array-push), [Array Length](#array-length), [Array Sort](#array-sort), [Filter Nulls](#filter-nulls)

| Property | Value |
|----------|-------|
| **ID** | `array-unique` |
| **Icon** | `fingerprint` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | array, unique, distinct, dedupe |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `array` | `array` | Array |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `array` | Result |

### Controls

None.

---

## Batch

Groups a stream of items into lists of N, or whatever arrived every so many milliseconds.

### Info

Collects a stream into lists and sends them as it goes: every Items per batch items, and/or every so many milliseconds (whatever has arrived by then). Overlap repeats the last few items in the next batch, for a sliding window over sensor readings or recent notes. Send now forces a batch out.

**Tips:**
- Sensor readings with Items per batch 30 and Overlap 29 give a 30-reading window every reading, for averages and gestures.
- Every (ms) 1000 sends a second's worth of events at a time, to an HTTP request or MQTT.
- Wire Split's New item into Add to batch a long list into chunks.

**Works well with:** [Split](#split), [Join](#join), [HTTP Request](./connectivity.md#http-request), [MQTT](./connectivity.md#mqtt), [Array Length](#array-length)

| Property | Value |
|----------|-------|
| **ID** | `batch` |
| **Icon** | `layers` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | batch, chunk, group, buffer, window, sliding window, rate, throttle, collect, array |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `item` | `any` | Item |
| `add` | `trigger` | Add: When wired, each trigger adds the current Item; unwired, each change of Item is added |
| `flush` | `trigger` | Send Now: Send what is pending as a batch |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `batch` | `array` | Batch: The latest batch (held until the next) |
| `done` | `trigger` | Sent: Fires with each batch |
| `pending` | `number` | Pending: Items waiting for the next batch |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `size` | `number` | `10` | 0 – …, step 1 | Items per Batch: 0: no size limit (use the time limit or Send now) |
| `interval` | `number` | `0` | 0 – …, step 10 | Every (ms): Also send whatever has arrived this often (0 = off) |
| `overlap` | `number` | `0` | 0 – …, step 1 | Overlap: Items each batch repeats from the one before: a sliding window |

---

## CSV

Reads spreadsheet text (CSV) into rows, or writes rows out as CSV.

### Info

Reads CSV (spreadsheet text) into rows you can index, filter and map, and writes rows back out as CSV. With a header row, each row is an object keyed by column name (row.score); without, an array. Feed it text from HTTP Request, or paste it into the control. Wire an array of objects into Rows to write to get CSV out.

**Tips:**
- Rows into Split steps through a table, one row per frame or per Next trigger.
- Exported from Excel or Sheets as CSV, a table drops straight in.
- A tab-separated file guesses the separator by itself; set it if a file confuses it.

**Works well with:** [HTTP Request](./connectivity.md#http-request), [Split](#split), [Array Get](#array-get), [JSON Stringify](#json-stringify)

| Property | Value |
|----------|-------|
| **ID** | `csv` |
| **Icon** | `table` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | csv, tsv, spreadsheet, table, rows, parse, papaparse, excel, data |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `text` | `string` | CSV Text: Text to read (from HTTP Request, or pasted into the control) |
| `data` | `array` | Rows to Write: An array of objects (or of arrays) to turn into CSV |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `rows` | `array` | Rows: One object per row (keyed by the header), or one array per row without a header |
| `columns` | `array` | Columns: The header's column names |
| `count` | `number` | Row Count |
| `text` | `string` | CSV Out: Rows to write, as CSV text |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `text` | `text` | `""` |  | CSV Text |
| `header` | `toggle` | `true` |  | First Row is a Header |
| `typed` | `toggle` | `true` |  | Numbers as Numbers: Turn 42 and true into values instead of text |
| `delimiter` | `text` | `""` |  | Separator: Empty guesses (comma, tab, semicolon…) |

---

## Debounce

Only output value after it stops changing for a period

### Info

Waits until the input stops changing for the Delay, then outputs it. While the input is still changing the output HOLDS the last settled value (it never goes blank), and Pending is 1. Ideal for handling rapid user input or noisy sensor data.

**Tips:**
- Set the delay to 300ms or more for text input to avoid excessive downstream updates.
- Use Throttle instead if you need regular updates at a fixed interval rather than waiting for silence.

**Works well with:** [Throttle](#throttle), [HTTP Request](./connectivity.md#http-request), [Expression](./code.md#expression), [Gate](./logic.md#gate)

| Property | Value |
|----------|-------|
| **ID** | `debounce` |
| **Icon** | `timer` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | debounce, delay, wait, settle |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |
| `delay` | `number` | Delay (ms) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `any` | Result |
| `pending` | `boolean` | Pending |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `delay` | `number` | `300` | 0 – …, step 10 | Delay (ms) |

---

## Filter Nulls

Remove null/undefined/empty values from array

### Info

Removes null, undefined, and optionally empty string values from an array. Returns the cleaned array along with a count of how many elements were removed. Useful for sanitizing data before further processing.

**Tips:**
- Enable the Remove Empty Strings toggle when working with user input or CSV data.
- Chain this before Array Length to get an accurate count of meaningful values.

**Works well with:** [Array Length](#array-length), [Array Unique](#array-unique), [JSON Parse](#json-parse), [To Array](#to-array)

| Property | Value |
|----------|-------|
| **ID** | `array-filter-nulls` |
| **Icon** | `filter-x` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | array, filter, null, clean, compact |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `array` | `array` | Array |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `array` | Result |
| `removed` | `number` | Removed |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `removeEmpty` | `toggle` | `true` |  | Remove Empty Strings |
| `removeNaN` | `toggle` | `false` |  | Remove NaN |

---

## Format Number

Format number with locale and options

### Info

Formats a number as a locale-aware string with support for decimal, percent, and currency styles. You can control the number of decimal places and the currency code. The output is a display-ready string.

**Tips:**
- Set the style to "currency" and specify a currency code like "EUR" or "JPY" for localized money formatting.
- Use the decimals control to round values for cleaner display output.
- Percent style expects a 0-1 fraction (0.25 → 25%).
- Leave Locale blank to use the system locale, or enter a tag like "de-DE" or "ja-JP".

**Works well with:** [To Number](#to-number), [Parse Float](#parse-float), [Expression](./code.md#expression), [To String](#to-string)

| Property | Value |
|----------|-------|
| **ID** | `format-number` |
| **Icon** | `coins` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | format, number, currency, percent, locale |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `number` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `string` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `style` | `select` | `decimal` | `decimal`, `percent`, `currency` | Style |
| `currency` | `text` | `USD` |  | Currency Shown when `style` is `currency`. |
| `decimals` | `number` | `2` | 0 – 20, step 1 | Decimals |
| `locale` | `text` | `""` |  | Locale |

---

## HTML Select

Picks text or links out of a web page with a CSS selector.

### Info

Finds elements in a web page's HTML with a CSS selector (the same ones stylesheets use) and gives you their text, or an attribute such as a link's href. The page is only read, never run: its scripts don't execute and nothing in it loads.

**Tips:**
- HTTP Request (as text) into HTML; "h2 a" with attribute href lists the headline links.
- Many sites block requests from other origins; a site's RSS feed through XML is often easier.
- All matches into Split steps through them one at a time.

**Works well with:** [HTTP Request](./connectivity.md#http-request), [Split](#split), [XML](#xml), [Monitor](./debug.md#monitor)

| Property | Value |
|----------|-------|
| **ID** | `html-select` |
| **Icon** | `mouse-pointer-square-dashed` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | html, scrape, selector, css, query, dom, web page, links, data |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `html` | `string` | HTML: A page's HTML (from HTTP Request) |
| `selector` | `string` | Selector |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `first` | `string` | First Match |
| `all` | `array` | All Matches |
| `count` | `number` | Count |
| `error` | `string` | Error: Set when the selector is not valid CSS |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `selector` | `text` | `h1` |  | Selector: Any CSS selector: h2, .price, a[href], #news li |
| `attribute` | `text` | `""` |  | Attribute: Take this attribute (href, src) instead of the text |

---

## Join

Collects items into a list: a set number of them, or until Finish fires.

### Info

The other half of Split: gathers items back into a list. It finishes a list after Items per list items, or whenever Finish fires (with Items per list at 0, only then), outputs it, and starts gathering the next. Wire a trigger into Add to say exactly when an item arrives, which also counts the same value twice; unwired, it adds the value each time it changes.

**Tips:**
- Split's New item into Add and Done into Finish rebuilds a list after processing each item.
- Items per list 4 with a sensor in Item and a Metronome in Add samples four readings at a time.
- Reset throws away a half-gathered list.

**Works well with:** [Split](#split), [Batch](#batch), [Array Length](#array-length), [JSON Stringify](#json-stringify)

| Property | Value |
|----------|-------|
| **ID** | `join` |
| **Icon** | `list-end` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | join, collect, gather, accumulate, list, array, pack, sequence |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `item` | `any` | Item |
| `add` | `trigger` | Add: When wired, each trigger adds the current Item (counts repeats); unwired, each change of Item is added |
| `flush` | `trigger` | Finish: Output what has been collected now |
| `reset` | `trigger` | Reset: Throw away what has been collected |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `array` | `array` | List: The last finished list (held until the next) |
| `done` | `trigger` | Done: Fires when a list is finished |
| `collected` | `number` | Collected: Items gathered towards the next list |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `count` | `number` | `0` | 0 – …, step 1 | Items per List: 0 collects until Finish fires |

---

## JSON Parse

Parse JSON string to object

### Info

Parses a JSON string into a structured object. Optionally extracts a nested value using a dot-notation path. If parsing fails, the error output provides the reason.

**Tips:**
- Use the path field to drill into deeply nested responses without needing separate Object Get nodes.
- Connect the error output to a Monitor node to debug malformed JSON from external sources.
- Found is 0 when the Path does not resolve, so a missing key is distinguishable from a null value.

**Works well with:** [JSON Stringify](#json-stringify), [Object Get](#object-get), [HTTP Request](./connectivity.md#http-request), [Monitor](./debug.md#monitor)

| Property | Value |
|----------|-------|
| **ID** | `json-parse` |
| **Icon** | `braces` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `input` | `string` | JSON String |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `output` | `any` | Value |
| `error` | `string` | Error |
| `found` | `boolean` | Found |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `path` | `text` | `""` |  | Path |

<!-- notes: json-parse -->
### Implementation
Uses `JSON.parse()` with optional path extraction using dot notation. Supports array indexing (e.g., `items[0].name`). Invalid JSON produces error output instead of throwing.
<!-- /notes -->

---

## JSON Stringify

Convert object to JSON string

### Info

Converts a JavaScript object into a JSON string. Supports pretty-printed output with indentation for readability. Useful for preparing data to send over HTTP, WebSocket, or MQTT connections.

**Tips:**
- Enable pretty print when sending output to a Monitor or Console for easier debugging.
- Pair with HTTP Request to serialize request bodies as JSON.

**Works well with:** [JSON Parse](#json-parse), [HTTP Request](./connectivity.md#http-request), [WebSocket](./connectivity.md#websocket), [MQTT](./connectivity.md#mqtt)

| Property | Value |
|----------|-------|
| **ID** | `json-stringify` |
| **Icon** | `braces` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `input` | `any` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `output` | `string` | JSON String |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `pretty` | `toggle` | `false` |  | Pretty Print |

<!-- notes: json-stringify -->
### Implementation
Uses `JSON.stringify()`. Pretty print adds 2-space indentation and newlines for readability. Handles circular references gracefully.
<!-- /notes -->

---

## Object Create

Create object from key/value pairs

### Info

Builds a new object from up to three key/value pairs. Type each key in its control (or wire a string into the key input); each value can be any type. Pairs with an empty key or no value are omitted.

**Tips:**
- Leave a key empty to skip that pair and create objects with fewer properties.
- Chain with Object Merge to combine the result with an existing object.

**Works well with:** [Object Merge](#object-merge), [Object Set](#object-set), [JSON Stringify](#json-stringify), [HTTP Request](./connectivity.md#http-request)

| Property | Value |
|----------|-------|
| **ID** | `object-create` |
| **Icon** | `plus-square` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | object, create, build, construct |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `key1` | `string` | Key 1 |
| `value1` | `any` | Value 1 |
| `key2` | `string` | Key 2 |
| `value2` | `any` | Value 2 |
| `key3` | `string` | Key 3 |
| `value3` | `any` | Value 3 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `data` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `key1` | `text` | `""` |  | Key 1 |
| `key2` | `text` | `""` |  | Key 2 |
| `key3` | `text` | `""` |  | Key 3 |

---

## Object Entries

Get array of [key, value] pairs

### Info

Converts an object into an array of [key, value] pairs. Also outputs the total count of entries. This is useful for iterating over object properties or transforming objects into tabular data.

**Tips:**
- Use Array Get on the entries output to access specific key/value pairs by position.
- Combine with Array Length to verify the number of properties before processing.

**Works well with:** [Object Keys](#object-keys), [Object Values](#object-values), [Array Get](#array-get), [Array Length](#array-length)

| Property | Value |
|----------|-------|
| **ID** | `object-entries` |
| **Icon** | `table` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | object, entries, pairs, iterate |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `data` | Object |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `entries` | `array` | Entries |
| `count` | `number` | Count |

### Controls

None.

---

## Object Get

Get property from object by path

### Info

Reads a value from an object using a dot-notation path such as "data.items[0].name". Returns the value and a boolean indicating whether the path resolved successfully. A default value can be specified for missing paths.

**Tips:**
- Use bracket notation in the path to access array indices, like "items[2].id".
- Check the found output before using the value to handle missing data gracefully.
- Default is parsed as JSON when possible (5 → number, true → boolean), otherwise used as text.

**Works well with:** [Object Set](#object-set), [Object Has](#object-has), [JSON Parse](#json-parse), [Gate](./logic.md#gate)

| Property | Value |
|----------|-------|
| **ID** | `object-get` |
| **Icon** | `braces` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | object, get, property, path, access |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `data` | Object |
| `path` | `string` | Path |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |
| `found` | `boolean` | Found |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `defaultPath` | `text` | `""` |  | Path (if unwired) |
| `default` | `text` | `""` |  | Default |

---

## Object Has

Check if object has property

### Info

Checks whether an object contains a property at a given dot-notation path. Returns true if the path exists, false otherwise. Useful for validating data shape before accessing values.

**Tips:**
- Use this before Object Get to avoid passing undefined into downstream nodes.
- Connect the result to a Gate to conditionally route data based on property existence.

**Works well with:** [Object Get](#object-get), [Gate](./logic.md#gate), [Compare](./logic.md#compare), [JSON Parse](#json-parse)

| Property | Value |
|----------|-------|
| **ID** | `object-has` |
| **Icon** | `check-square` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | object, has, property, exists, check |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `data` | Object |
| `path` | `string` | Path |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `boolean` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `defaultPath` | `text` | `""` |  | Path (if unwired) |

---

## Object Keys

Get array of object keys

### Info

Extracts all property names from an object and returns them as an array of strings. Also outputs the total number of keys. Useful for inspecting object structure or iterating over properties.

**Tips:**
- Feed the keys array into Array Contains to check for a specific property by name.
- Use the count output to detect empty objects without inspecting individual keys.

**Works well with:** [Object Values](#object-values), [Object Entries](#object-entries), [Array Contains](#array-contains), [Array Length](#array-length)

| Property | Value |
|----------|-------|
| **ID** | `object-keys` |
| **Icon** | `key` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | object, keys, properties, enumerate |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `data` | Object |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `keys` | `array` | Keys |
| `count` | `number` | Count |

### Controls

None.

---

## Object Merge

Merge two objects (shallow merge)

### Info

Performs a shallow merge of two objects, with properties from object B overriding those in object A when keys collide. Returns a new merged object. This is equivalent to a JavaScript spread operation.

**Tips:**
- Use Object Create to build partial objects, then merge them together.
- Chain multiple Object Merge nodes to combine more than two objects.

**Works well with:** [Object Create](#object-create), [Object Set](#object-set), [Object Keys](#object-keys), [JSON Stringify](#json-stringify)

| Property | Value |
|----------|-------|
| **ID** | `object-merge` |
| **Icon** | `combine` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | object, merge, combine, spread |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `a` | `data` | A |
| `b` | `data` | B |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `data` | Result |

### Controls

None.

---

## Object Set

Set property on object (returns new object)

### Info

Sets a property on an object at a given dot-notation path and returns a new object with the change applied. The original object is not mutated. Intermediate path segments are created automatically if they do not exist.

**Tips:**
- Use dot-notation paths like "user.settings.theme" to set deeply nested values in one step.
- Chain with Object Get to read, modify, and write back a single property.

**Works well with:** [Object Get](#object-get), [Object Merge](#object-merge), [Object Create](#object-create), [JSON Stringify](#json-stringify)

| Property | Value |
|----------|-------|
| **ID** | `object-set` |
| **Icon** | `pen-square` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | object, set, property, path, modify |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `data` | Object |
| `path` | `string` | Path |
| `value` | `any` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `data` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `defaultPath` | `text` | `""` |  | Path (if unwired) |

---

## Object Values

Get array of object values

### Info

Extracts all property values from an object and returns them as an array. Also outputs the total count of values. Useful when you need the data from an object without its keys.

**Tips:**
- Use this with Array Sort to rank the values extracted from an object.
- Combine with Object Keys to create parallel arrays of keys and values for processing.

**Works well with:** [Object Keys](#object-keys), [Object Entries](#object-entries), [Array Sort](#array-sort), [Array Length](#array-length)

| Property | Value |
|----------|-------|
| **ID** | `object-values` |
| **Icon** | `list-collapse` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | object, values, enumerate |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `data` | Object |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `values` | `array` | Values |
| `count` | `number` | Count |

### Controls

None.

---

## Parse Float

Parse string to floating point number

### Info

Parses a string into a floating-point number. Returns the parsed value and a boolean indicating whether the conversion was valid. A configurable default is returned when parsing fails.

**Tips:**
- Use the valid output to filter out non-numeric strings before performing math.
- It is lenient: leading numbers are read and trailing text ignored ("12.5px" → 12.5). Use To Number to reject such strings.

**Works well with:** [Format Number](#format-number), [To Number](#to-number), [Expression](./code.md#expression), [Compare](./logic.md#compare)

| Property | Value |
|----------|-------|
| **ID** | `parse-float` |
| **Icon** | `percent` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | parse, float, decimal, convert |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `string` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Result |
| `valid` | `boolean` | Valid |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `default` | `number` | `0` |  | Default |

---

## Parse Int

Parse string to integer with radix support

### Info

Parses a string into an integer with configurable radix (base). Supports decimal, hexadecimal, binary, and other bases. Returns the parsed integer and a validity flag.

**Tips:**
- Set the radix to 16 to parse hex strings — a leading "#" or "0x" is accepted (e.g. "#ff0000").
- With radix 2 or 8 the "0b" / "0o" prefixes are accepted too.
- Use the valid output to catch and handle non-numeric input before it reaches downstream nodes.

**Works well with:** [Parse Float](#parse-float), [To Number](#to-number), [Format Number](#format-number), [Expression](./code.md#expression)

| Property | Value |
|----------|-------|
| **ID** | `parse-int` |
| **Icon** | `binary` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | parse, integer, hex, binary, convert |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `string` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Result |
| `valid` | `boolean` | Valid |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `radix` | `number` | `10` | 2 – 36, step 1 | Radix |
| `default` | `number` | `0` |  | Default |

---

## Router

Route value to one of multiple outputs based on index

### Info

Routes an input value to one of four outputs based on a numeric route index (the Route input, or the Route control when unwired; clamped to 0-3). Only the selected output receives the value; all others remain inactive. Useful for demultiplexing data streams or directing flow based on state.

**Tips:**
- Connect a Counter node to the route input to cycle through outputs sequentially.
- Use an Expression node to compute the route index dynamically from input data.

**Works well with:** [Counter](./code.md#counter), [Select](./logic.md#select), [Switch](./logic.md#switch), [Gate](./logic.md#gate)

| Property | Value |
|----------|-------|
| **ID** | `router` |
| **Icon** | `git-branch` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | router, demux, switch, route, split |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |
| `route` | `number` | Route |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `out0` | `any` | Out 0 |
| `out1` | `any` | Out 1 |
| `out2` | `any` | Out 2 |
| `out3` | `any` | Out 3 |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `route` | `number` | `0` | 0 – 3, step 1 | Route |

---

## Scene Morph

Glides the Control Panel between two saved scenes, driven by a wire.

### Info

Moves every control in two saved scenes (Control Panel → Save scene) between their values: numbers and colours glide, everything else switches halfway. Amount 0 is scene A, 1 is scene B; wire an LFO, a MIDI fader or a Cue List into it to automate a whole piece. The flow's saved values don't change while it morphs; Recall A writes scene A in. On Stop the controls return to their saved values.

**Tips:**
- An LFO into Amount breathes between two looks.
- A Cue List's Value into Amount scripts the morph over a show.
- Wire scene names into A and B to step through several scenes.

**Works well with:** [LFO](./timing.md#lfo), [Cue List](./timing.md#cue-list), [MIDI Input](./inputs.md#midi-input), [Smooth](./math.md#smooth)

| Property | Value |
|----------|-------|
| **ID** | `scene-morph` |
| **Icon** | `blend` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | scene, morph, preset, crossfade, interpolate, snapshot, pattrstorage, preset morph, blend |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `a` | `any` | Scene A: A scene's name, or its number (0 = the first) |
| `b` | `any` | Scene B |
| `amount` | `number` | Amount: 0 = scene A, 1 = scene B |
| `recall` | `trigger` | Recall A: Writes scene A into the flow (like clicking it in the Control Panel) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `scene` | `string` | Nearest Scene: The name of the scene the morph is closer to |
| `status` | `string` | Status |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `a` | `text` | `0` |  | Scene A: Name or number; a wired Scene A replaces it |
| `b` | `text` | `1` |  | Scene B |
| `amount` | `slider` | `0` | 0 – 1, step 0.001 | Amount |

---

## Split

Hands out a list one item at a time: one per frame, or one per Next trigger.

### Info

Turns a list into a stream of items. Unwired, it hands out one item per frame until the end; wire a Metronome or a button into Next to step through on demand. A new list starts over from the first item. Index and Count say where it is, New item fires with each one and Done with the last. Loop goes round again.

**Tips:**
- CSV rows into List and a Metronome into Next plays through a table, one row per beat.
- New item into Join's Add collects the processed items back into a list.
- Done into another node's trigger starts the next step when the list is finished.

**Works well with:** [CSV](#csv), [Join](#join), [Batch](#batch), [Metronome](./timing.md#metronome), [Object Get](#object-get)

| Property | Value |
|----------|-------|
| **ID** | `split` |
| **Icon** | `list-start` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | split, iterate, each, for each, sequence, step, list, array, queue, unpack |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `array` | `array` | List |
| `next` | `trigger` | Next: When wired, each trigger gives the next item; unwired, it gives one per frame |
| `reset` | `trigger` | Reset: Back to the first item |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `item` | `any` | Item |
| `index` | `number` | Index: 0-based position of Item in the list |
| `count` | `number` | Count: How many items the list has |
| `trigger` | `trigger` | New Item: Fires with each item (wire it into Join or Batch's Add) |
| `done` | `trigger` | Done: Fires with the last item |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `loop` | `toggle` | `false` |  | Loop: Start again from the first item after the last |

---

## Store

Remembers a value under a name, even after the page is reloaded.

### Info

Remembers a value under a name and keeps it when the page is reloaded or the app restarts: a high score, a calibration, the last scene. Store nodes with the same name share one value, in this flow or across all flows. Wire Set to choose when to remember Value; with Set unwired it remembers Value each time it changes. Values stay on this computer, in this browser: they are not saved in the flow file, and a flow played natively or exported starts with none and keeps its own. Wait for Ready before deciding a value is missing. Anything kept under "All flows" can be read by any flow you open, including ones imported from a file, so don't keep secrets there.

**Tips:**
- A high score: Max of the score and this Value, into Value, with Set fired at game over.
- A button into Set remembers a calibration (a sensor's resting value) for next time.
- Two Stores with the same name pass a value between parts of a flow, or between flows with "All flows".
- Clear starts a remembered value over.

**Works well with:** [Counter](./code.md#counter), [Latch](./logic.md#latch), [Object Merge](#object-merge), [JSON Stringify](#json-stringify)

| Property | Value |
|----------|-------|
| **ID** | `store` |
| **Icon** | `database` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | store, save, remember, persist, variable, storage, localstorage, database, global, state, high score |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value: What to remember |
| `set` | `trigger` | Set: Remember Value now; unwired, Value is remembered whenever it changes |
| `get` | `trigger` | Read Again: Read the value from storage again (another window may have changed it) |
| `clear` | `trigger` | Clear: Forget the value |
| `key` | `string` | Name |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value: The remembered value |
| `exists` | `boolean` | Has Value |
| `ready` | `boolean` | Ready: True once the remembered value has been read: before that, Has value is false even if one is saved |
| `changed` | `trigger` | Changed: Fires when the remembered value changes (from any Store with this name) |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `key` | `text` | `my-value` |  | Name: Store nodes with the same name share a value |
| `scope` | `select` | `flow` | `flow`, `all` | Shared by |

---

## Texture to Data

Convert texture to image data for AI processing

### Info

Converts a GPU texture into CPU-accessible image data in one of several formats: raw ImageData, base64, or blob. Supports both single-shot capture via trigger and continuous frame extraction. Also outputs the image dimensions.

**Tips:**
- Enable continuous mode for real-time frame analysis, but be mindful of performance costs.
- Use base64 format when the image data needs to be sent as a string over HTTP or WebSocket.

**Works well with:** [HTTP Request](./connectivity.md#http-request), [JSON Stringify](#json-stringify), [WebSocket](./connectivity.md#websocket), [Expression](./code.md#expression)

| Property | Value |
|----------|-------|
| **ID** | `texture-to-data` |
| **Icon** | `image-down` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture (required) |
| `trigger` | `trigger` | Capture |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `data` | `data` | Image Data |
| `width` | `number` | Width |
| `height` | `number` | Height |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `format` | `select` | `imageData` | `imageData`, `base64`, `blob` | Format |
| `continuous` | `toggle` | `false` |  | Continuous |

<!-- notes: texture-to-data -->
### Implementation
Reads texture pixels from WebGL framebuffer. Output formats:
- **imageData**: Raw ImageData object (for Canvas/AI processing)
- **base64**: Base64-encoded PNG string
- **blob**: Blob object (for file operations)

Useful as bridge between visual pipeline and AI nodes.
<!-- /notes -->

---

## Throttle

Limit how often value is output

### Info

Limits how often the output changes: a new input value passes immediately if the Interval has elapsed since the last update (leading edge); changes inside the window are held and the LATEST one is emitted when the window closes (trailing edge). A return to low (0 / false / nothing) passes immediately, so trigger pulses survive. Good for rate-limiting high-frequency data.

**Tips:**
- Set the interval to match your target frame rate when throttling visual updates.
- Use Debounce instead if you only care about the final settled value after input stops.

**Works well with:** [Debounce](#debounce), [Counter](./code.md#counter), [Expression](./code.md#expression), [Monitor](./debug.md#monitor)

| Property | Value |
|----------|-------|
| **ID** | `throttle` |
| **Icon** | `gauge` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | throttle, limit, rate, frequency |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |
| `interval` | `number` | Interval (ms) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `any` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `interval` | `number` | `100` | 0 – …, step 10 | Interval (ms) |

---

## To Array

Wrap value in array, or split string to array

### Info

Converts a value into an array using one of three modes: wrap places the value inside a single-element array, split divides a string by a separator, and from attempts to convert iterable values. Useful for normalizing input into array form.

**Tips:**
- Use split mode with a comma separator to turn CSV-style strings into arrays (type \n to split lines).
- An unconnected / null value becomes an empty array.
- Use wrap mode to ensure a value is always an array before feeding it to array-processing nodes.

**Works well with:** [Array Join](#array-join), [Filter Nulls](#filter-nulls), [Array Push](#array-push), [JSON Parse](#json-parse)

| Property | Value |
|----------|-------|
| **ID** | `to-array` |
| **Icon** | `brackets` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | convert, array, wrap, split |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `array` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `mode` | `select` | `wrap` | `wrap`, `split`, `from` | Mode |
| `separator` | `text` | `,` |  | Separator Shown when `mode` is `split`. |
| `trim` | `toggle` | `false` |  | Trim Pieces Shown when `mode` is `split`. |

---

## To Boolean

Convert value to boolean (truthy/falsy)

### Info

Converts any value to a boolean. In truthy mode, standard JavaScript truthiness rules apply. In strict mode, only true, 1 and the strings "true", "1", "yes" and "on" (any case, trimmed) produce true; everything else is false. Useful for normalizing toggle states from various data sources.

**Tips:**
- Use strict mode when parsing string-based boolean values from JSON or query parameters.
- Connect the output to a Gate node to open or close data flow based on the converted value.

**Works well with:** [Gate](./logic.md#gate), [Compare](./logic.md#compare), [To Number](#to-number), [Select](./logic.md#select)

| Property | Value |
|----------|-------|
| **ID** | `to-boolean` |
| **Icon** | `toggle-right` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | convert, boolean, truthy, cast |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `boolean` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `mode` | `select` | `truthy` | `truthy`, `strict` | Mode |

---

## To Number

Convert value to number

### Info

Converts any value to a number. Strings are parsed strictly (the whole string must be numeric; empty strings are invalid), booleans become 0 or 1, and invalid or infinite values fall back to the configurable default. The valid output indicates whether the conversion succeeded.

**Tips:**
- Set a sensible default to prevent NaN from propagating through math operations.
- Use Parse Int or Parse Float instead when you need more control over the parsing behavior.

**Works well with:** [Parse Int](#parse-int), [Parse Float](#parse-float), [Format Number](#format-number), [Expression](./code.md#expression)

| Property | Value |
|----------|-------|
| **ID** | `to-number` |
| **Icon** | `hash` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | convert, number, parse, cast |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `number` | Result |
| `valid` | `boolean` | Valid |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `default` | `number` | `0` |  | Default |

---

## To String

Convert any value to string

### Info

Converts any value to a string representation. Supports default conversion, JSON serialization, and fixed-precision numeric formatting. The precision control applies only in fixed mode.

**Tips:**
- Use json format mode for objects and arrays to get a complete string representation.
- Use fixed mode with a precision of 0 to display whole numbers without decimal places.

**Works well with:** [To Number](#to-number), [JSON Stringify](#json-stringify), [Format Number](#format-number), [Array Join](#array-join)

| Property | Value |
|----------|-------|
| **ID** | `to-string` |
| **Icon** | `type` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | convert, string, format, stringify |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `string` | Result |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `format` | `select` | `default` | `default`, `json`, `fixed` | Format |
| `precision` | `number` | `2` | 0 – 20, step 1 | Precision Shown when `format` is `fixed`. |

---

## XML

Reads XML (RSS feeds, SVG, config files) into data, or writes data as XML.

### Info

Turns XML into nested data and back. Each element becomes a key; repeated elements become an array; attributes appear as @name and an element's own text as #text (or the value itself when it has no attributes). Good for RSS and Atom feeds, SVG files and the config formats of other tools.

**Tips:**
- An RSS feed from HTTP Request: data.rss.channel.item is the list of posts.
- Object Get with a path like rss.channel.item.0.title picks one value out.
- Numbers in attributes come out as numbers.

**Works well with:** [HTTP Request](./connectivity.md#http-request), [Object Get](#object-get), [Split](#split)

| Property | Value |
|----------|-------|
| **ID** | `xml` |
| **Icon** | `code-xml` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | xml, rss, atom, feed, svg, parse, markup, data |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `text` | `string` | XML Text |
| `data` | `data` | Data to Write |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `data` | `data` | Data: Elements as nested objects; attributes as @name, text beside them as #text |
| `text` | `string` | XML Out |
| `error` | `string` | Error: What is wrong with the XML, with its line |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `text` | `text` | `""` |  | XML Text |
| `pretty` | `toggle` | `true` |  | Indent Output |

---

## YAML

Reads YAML (the readable config format) into data, or writes data as YAML.

### Info

Turns YAML into data and back. YAML is the indented, human-friendly format used for settings and show files: a handy way to keep a set of cues, colours or parameters as text you can read and edit. Mistakes are reported with their line.

**Tips:**
- Keep a show's settings in a YAML text control and read values out with Object Get.
- Data into Data to write gives YAML text to copy or send.
- Anything JSON can say, YAML can too, more readably.

**Works well with:** [Object Get](#object-get), [JSON Parse](#json-parse), [JSON Stringify](#json-stringify)

| Property | Value |
|----------|-------|
| **ID** | `yaml` |
| **Icon** | `file-text` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | yaml, yml, config, settings, parse, data |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `text` | `string` | YAML Text |
| `data` | `data` | Data to Write |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `data` | `data` | Data |
| `text` | `string` | YAML Out |
| `error` | `string` | Error: What is wrong with the YAML, with its line |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `text` | `text` | `""` |  | YAML Text |

---
<!-- END GENERATED NODES -->
