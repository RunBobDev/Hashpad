# Hashpad Phase 1 — Design

**Date:** 2026-07-27
**Status:** Approved
**Scope:** Phase 1 (SPEC.md §6). Phase 2 is out of scope except where noted as a seam.

This document records the decisions made while planning against
[`SPEC.md`](../SPEC.md). The specification remains the authority on *what* Hashpad
does; this document covers *how*, and records every place the implementation
deviates from the specification, and why. §4 is that list — twenty-six entries,
including several where the specification turned out to be wrong, and several
recording ideas that were investigated and rejected so they are not proposed again.

The preview pane has its own companion document,
[`design-preview.md`](design-preview.md); this one stays the master.

---

## 1. Stack verification (SPEC §3.2)

Checked before planning, because §3.2 warns that training data may be stale:

| Item | Finding |
|---|---|
| Wails v2 | Current and actively maintained — v2.13.0 (2026-07-06). Correct choice. |
| Wails v3 | Still alpha (v3.0.0-alpha.73, Feb 2026). Not suitable. Staying on v2. |
| CodeMirror 6 | API confirmed: `new EditorView({doc, extensions, parent})`, `StateField.define`, immutable state, `Prec` for extension ordering. Writing v6, not v5. |
| `SingleInstanceLock` | Exists in Wails v2 with `UniqueId` + `OnSecondInstanceLaunch(SecondInstanceData{Args, WorkingDir})`. Supports SPEC §6.4. Does **not** raise the window — needs explicit `WindowUnminimise` + `Show`. |
| `AssetServer.Handler` | Exists. Catches GET requests the bundled assets cannot serve. This is how local document images are served (see §5.7). |

---

## 2. Resolved open questions (SPEC §13)

### 2.1 Ctrl+1…9 collision

**Ctrl+1–6 applies heading levels. Ctrl+Alt+1–9 switches tabs.**

Hashpad is a writing app: headings are applied constantly, jumping to tab 7 almost never.
Matches Typora and Obsidian. `Ctrl+Tab` / `Ctrl+Shift+Tab` and the mouse already cover tab
switching well. `Ctrl+7/8/9` stay unbound; `Ctrl+Shift+7/8/9` remain the list commands per
SPEC §6.5. Both bindings appear in the menus with their shortcuts displayed, per SPEC §6.14.

### 2.2 Front matter in preview

**Rendered as a muted metadata card**, not hidden.

Silently dropping visible editor content breaks the preview's honesty and makes scroll sync
lie about position. The card is styled distinctly (muted, bordered, smaller than body text)
so it reads as metadata rather than content. Parsed with a naive split on the first colon —
see §6.3 for why not `js-yaml`.

### 2.3 Live preview in Phase 1

**No. Phase 2, but Phase 1 builds the seams.**

Two structural choices in Phase 1 so Phase 2 fills in logic rather than restructuring:

1. SPEC §6.6 syntax highlighting is implemented as **viewport-limited decorations derived
   from the Lezer tree** — the same machinery live preview needs.
2. `viewMode: 'source' | 'live' | 'split'` is a real field in the document model from day
   one. `'live'` is selectable and renders identically to `'source'` until Phase 2.

Live preview is where the project's risk concentrates. Phase 1's definition of done
(SPEC §12) is a Notepad replacement and is independently shippable. Mixing them risks
neither landing.

### 2.4 Vite bundle strategy

**Single core bundle**, with dynamic `import()` reserved for genuinely optional weight.

Assets load from Wails' embedded handler, so there is no HTTP waterfall to amortise and
parse/execute cost dominates. A single bundle avoids per-chunk overhead entirely.

Lazy-loaded: the preview module (the pane is off by default), CodeMirror language modes
(`@codemirror/language-data` is a table of dynamic imports by design), and in Phase 2
KaTeX and Mermaid.

---

## 3. Resolved spec conflict: zero network vs. remote images

SPEC §2.1 (zero network activity, CSP-enforced, functions identically with the cable
unplugged) and SPEC §6.7 (opt-in remote image loading, per-document button plus global
setting) cannot both hold. SPEC §2 states the constraint wins.

**Decision: the constraint wins. Remote images are never fetched.**

- The CSP omits `https:` from `img-src` permanently, so remote images *cannot* load even
  if a bug tried to make them. §2.1 is enforced structurally, not by convention.
- A remote `![](https://…)` renders as a muted placeholder showing the URL, with a
  click-to-open-in-system-browser affordance.
- **No HTTP client is compiled into the binary.** The zero-network claim is provable
  rather than promised.
- SPEC §6.7's per-document "Load remote images" button and the
  `preview.loadRemoteImages` setting are **removed**.

Local images are unaffected — see §5.7.

### 3.1 Note on local images

Local images are **path references, not embedded data**. `![](assets/pic.png)` points at a
separate file resolved relative to the `.md`. Moving the `.md` without its `assets/` folder
breaks the reference. This is standard markdown behaviour and is what SPEC §2.6 requires.

Inline base64 embedding (`![](data:image/png;base64,…)`) was considered and rejected: one
pasted screenshot becomes 150–400 KB of base64 on a single line, wrecking editing
performance, diffs, and file size.

SPEC §7.3's HTML export already covers the share-a-single-file case by base64-embedding
local images at export time. That is the right place for it.

---

## 4. Deviations from SPEC

Every deviation, with rationale. Nothing here is a silent change (SPEC §11.4).

### 4.1 The `Platform` interface is slimmed from seven methods to three

SPEC §5.2 specifies seven methods. Three of them are not platform-divergent:

| Dropped | Why |
|---|---|
| `OpenFileDialog` / `SaveFileDialog` | Wails v2 already abstracts these cross-platform (native on Windows, GTK on Linux). Wrapping them adds a maintained layer that returns nothing. |
| `ReadClipboardImage` | The DOM `paste` event exposes `e.clipboardData.files` in both WebView2 and WebKitGTK. The frontend already holds the bytes; Go's job is `os.WriteFile`. Routing clipboard access through Go means solving the hard WebKitGTK clipboard problem for no reason. |
| `PrintToPDF` | `window.print()` works in WebView2, and export is Phase 2 regardless. Revisit when Phase 2 proves WebKitGTK needs a different strategy. |

The interface ships as:

```go
type Platform interface {
    SystemThemeIsDark() (bool, error)
    OnSystemThemeChange(fn func(isDark bool)) (stop func(), err error)
    ShowInFileManager(path string) error
}
```

`OnSystemThemeChange` is an **addition** — SPEC §6.12 requires live system theme change
detection, which §5.2's interface has no method for.

`platform_linux.go` still ships as compiling stubs returning `ErrNotImplemented`, per
SPEC §5.2. The interface grows when Phase 2 proves a need.

### 4.2 The store does not hold document text

SPEC §5.1 defines `Document.content: string`. Holding the text in the store *and* in
CodeMirror's `EditorState` is two sources of truth that will drift, and keeping them in
sync requires an `O(n)` `doc.toString()` on every keystroke.

**CodeMirror owns the text.** Each `Document` carries its own `EditorState`, swapped into
a single `EditorView` on tab switch. This is exactly what CM6's serializable state is for,
and it carries selection and undo history for free.

### 4.3 `savedContent: string` becomes `savedDoc: Text`

SPEC §5.1's principle — dirty state is derived, never stored as a flag — is preserved and
is the reason for the change. Dirty becomes `!editorState.doc.eq(savedDoc)` rather than a
string comparison. When nothing has changed the rope is reference-equal, so the check is
O(1) instead of O(n), which makes it affordable to call on every render.

After a successful save, `savedDoc = editorState.doc`.

### 4.4 `cursorPos` and `scrollTop` are dropped from `Document`

`EditorState` already tracks selection, and CodeMirror 6 provides `scrollSnapshot()` for
scroll restoration. Duplicating them invites the same drift §5.1 warns about.

### 4.5 The resulting document model

```typescript
interface Document {
  id: string;                 // crypto.randomUUID() — no uuid dependency
  filePath: string | null;    // null = never saved
  editorState: EditorState;   // text, selection, undo history
  savedDoc: Text;             // dirty = !editorState.doc.eq(savedDoc)
  viewMode: 'source' | 'live' | 'split';
  encoding: 'utf-8' | 'utf-8-bom' | 'utf-16le';
  lineEnding: 'lf' | 'crlf';
}
```

### 4.6 The editor buffer is always LF

Go normalizes CRLF to LF when reading and restores the file's original ending on write.
SPEC §6.4's "never silently convert" is honoured at the file level — the file round-trips
unchanged — but the in-memory buffer is uniformly LF.

Rationale: mixing CRLF into a CodeMirror buffer makes column counts and every formatting
command's offset arithmetic subtly wrong.

### 4.7 Settings persistence moves earlier than Checkpoint H

SPEC §11.2 places settings at Checkpoint H, but Checkpoints D (theme, accent), E (toolbar
pinning), and G (zoom, word wrap, outline width) all need to persist. The settings
**model** — defaults, load, save, migration, portable-mode lookup, malformed-file backup —
moves to Checkpoint B, beside the file I/O it shares machinery with. The settings
**dialog** stays at Checkpoint H.

Similarly, `variables.css` is established in Checkpoint A rather than D. SPEC §5.3's
"the ONLY place colours are defined" is cheap to establish from the first line of CSS and
expensive to retrofit.

### 4.8 Mixed line endings

SPEC §6.4 does not cover files containing both CRLF and LF. **Decision:** detect the first
ending found, preserve it uniformly on save, and surface "mixed" in the status bar tooltip
so the flattening is visible rather than silent.

### 4.9 GitHub Actions workflow deferred

SPEC §9 asks for a release workflow. There is no repository yet, so this is deferred by
agreement. Checkpoint I still produces the portable exe and the NSIS installer.

### 4.10 The save prompt is an in-app modal, not a native dialog

**Added during Checkpoint B planning. Supersedes the note in §5.1.**

SPEC §6.3 requires a three-button **Save / Don't Save / Cancel** prompt, with Cancel
aborting an entire quit. §5.1 originally planned to get this from Wails'
`runtime.MessageDialog`. Reading the Wails v2.13.0 Windows implementation shows that is
impossible:

```go
case frontend.QuestionDialog:
    flags = windows.MB_YESNO      // two buttons; no Cancel
```

Wails ignores the `Buttons` field entirely on Windows, mapping `DialogType` to fixed Win32
button sets. `MB_YESNOCANCEL` is never used, so no three-button dialog is reachable — and
Cancel is the button §6.3 depends on most.

**Decision: build the prompt in the frontend using the native `<dialog>` element.**

- It is the only route to the exact Save / Don't Save / Cancel wording §6.3 names.
- `<dialog>` supplies real modal semantics, focus trapping, and Escape handling.
- It styles from `variables.css`, so it matches the theme instead of ignoring it.
- It is cross-platform by construction and needs **no platform-seam method at all**.
- The window is already frameless with fully custom chrome, so a system dialog would look
  more foreign here than a themed one.

Cost: it is not an OS dialog and will not inherit future OS styling changes. Accepted.

The rejected alternative was calling Win32 `MB_YESNOCANCEL` by syscall, which yields
Yes / No / Cancel — precisely the wording §6.3 avoids — and adds Windows-only code plus a
Linux equivalent for a dialog the app can render itself.

### 4.11 Tab tear-off to a second window: considered and declined

Raised in review after Checkpoint C: drag a tab out of the window to open it in a
second instance, and drag it back to close that instance. Investigated and declined —
recorded here so it does not resurface as an open question.

**Wails v2 supports exactly one window per application.** Multi-window is a Wails v3
feature, and v3 is still alpha (§1). So "another window" necessarily means another
*process*.

The two halves differ sharply:

- **Dragging out** is possible but conflicts with two spec decisions. SPEC §6.4 requires a
  single-instance lock so an Explorer double-click reuses the running app; that cannot
  coexist with spawning processes on demand. And transferring a tab with unsaved changes
  requires writing that content somewhere for the new process to read, which SPEC §6.3
  forbids outright.
- **Dragging back in cannot be done.** HTML5 drag-and-drop does not cross process
  boundaries — a webview cannot detect a drag that originated in another application.
  Chrome and VS Code implement tear-off with native OS window handling and mouse capture,
  owning the windowing layer. Here it would mean bespoke Win32 code, then a second
  implementation for WebKitGTK, against SPEC §2.4 — for a feature SPEC §8 lists as
  explicitly out of scope ("Multi-window — tabs are sufficient").

**The achievable subset, if it is ever wanted:** a tab context-menu "Open in New Window"
for **saved** files only, launching a second instance with that path. No unsaved-content
transfer, no cross-process dragging. The single-instance lock would need a launch flag so
a deliberate second window bypasses it while Explorer double-clicks still route to the
primary. Deferred by agreement; it would overturn SPEC §8's multi-window decision, which
is a product decision rather than a technical one.

### 4.12 Table is Ctrl+Alt+T, not Ctrl+Shift+T

**Added during Checkpoint E planning. SPEC collides with itself here.**

SPEC §6.5's command table gives Table the shortcut **Ctrl+Shift+T**. SPEC §6.2 and
§6.14 give that same chord to **Reopen Closed Tab**, which shipped in Checkpoint C and
is bound in `editor/extensions.ts` today.

**Decision: Reopen Closed Tab keeps Ctrl+Shift+T. Table moves to Ctrl+Alt+T.**

Reopen-tab wins because it is universal muscle memory — every browser and every editor
binds it — and because reassigning a working, shipped binding to a command a user
invokes far less often is the worse trade. `Ctrl+Alt` is already this project's
secondary namespace: §2.1 put tab positions on `Ctrl+Alt+1`…`Ctrl+Alt+9` for exactly
this kind of reason, and `Alt+T` was free, so Table keeps its `T` mnemonic.

Rejected: giving Table no shortcut at all. SPEC §6.5 lists a chord for every one of the
sixteen commands, and silently dropping one is the kind of quiet deviation §11.4 exists
to prevent.

**Known limitation, recorded rather than fixed:** `@codemirror/view` deliberately skips
its base-layout fallback when `windows && ctrlKey && altKey` (an AltGr guard), so this
chord matches only via `event.key === 't'`. On a layout where AltGr+T produces a
different character it will not fire. This is the same exposure the pre-existing
`Ctrl+Alt+1`…`9` bindings already carry, and it is on the manual-check list.

### 4.13 The code block command does not prompt for a language

SPEC §6.5 says the Code block command inserts a "fenced block, language prompt".

**Decision: no prompt. The fence is inserted with the cursor on the info string.**

Typing the language is then the natural next keystroke, and Enter or Down moves into the
block. A modal interrupting a formatting keystroke is worse than the friction it removes:
Bold does not stop to ask anything, and Code block is reached the same way, from the same
row, in the middle of the same sentence.

An earlier draft of this section justified the decision partly on jsdom being unable to
test a `<dialog>` at all. That was wrong and is corrected here rather than left standing:
jsdom implements `<dialog>` as a bare element without `close()`, which is partial rather
than absent, and Checkpoint B ships a real `<dialog>` save prompt whose builder was split
out from `confirmSave` precisely so it *is* testable under jsdom (see
`frontend/src/ui/confirmdialog.ts`). Testability is a mild argument here, not the reason.

Rejected: a dropdown of the languages `@codemirror/language-data` can highlight. That is
roughly 140 entries and would need filtering and search — a lot of UI for one command,
and it would still interrupt the keystroke.

### 4.14 SPEC §6.14's menu-reachability is satisfied by the overflow menu

SPEC §6.14 requires every keyboard shortcut to be reachable through a menu with the
shortcut displayed beside it. The sixteen formatting commands all have shortcuts.

**Decision: the `···` overflow menu is that menu.**

It is a menu, SPEC §6.5 already requires it to contain the full set of sixteen, it
displays each command's shortcut, and it is where a user looks for formatting. The
alternative — sixteen more entries in the Edit menu — would take that menu from four
flat items to twenty, in a bar SPEC §6.1 fixes at exactly four menus and which
`ui/menubar.ts` gives no submenu support.

Rejected: putting them in both places. Two surfaces to keep in sync, and the Edit menu
still ends up with twenty flat items.

### 4.15 An inline mark with nothing to wrap inserts a named placeholder

SPEC §6.5's Inserts column spells all five inline marks with the same filler word:
`**text**`, `*text*`, `~~text~~`, `==text==`, `` `text` ``.

**Decision: the placeholder names the construct, not the slot — `**bold**`,
`*italic*`, `~~strikethrough~~`, `==highlight==`, `` `code` `` — and comes out
selected.**

This started as a bug fix, not a preference. The command used to insert the two
delimiters back to back with the caret between them, which is what most editors do,
and it is wrong for markdown: block parsing runs before inline parsing, so a run of
delimiters alone on a line is claimed by the block grammar. `****` became a
`HorizontalRule`, `====` a `SetextHeading1` that promoted the line above it, and
`~~~~` an **unclosed fenced code block** that swallowed the rest of the document —
after which `inFencedCode` was true below it and every command but `codeBlock`
silently declined. Reported from the running app; see commit `587ad7f`.

A placeholder cannot be read as a block construct at any position, which is the
property being bought. Naming the construct rather than the slot is the smaller,
separate call: five identical `text`s in one paragraph would be unreadable, and the
word doubles as a label for what the button just did. The mechanism — insert a
placeholder, select it, let the first keystroke replace it — is already what `link`,
`image` and `table` do, so "press the button, then type" still costs one keystroke.

Rejected: declining when there is nothing to wrap. That removes the "turn bold on,
then type" workflow every editor supports, to fix a problem the placeholder fixes
without cost.

Rejected: keeping bare delimiters everywhere they are provably harmless and falling
back to a placeholder only on a line of their own. It preserves current feel exactly,
but at the price of a per-mark rule that has to stay correct as marks are added — and
the marks whose delimiters spell a block construct are not a fixed set.

### 4.16 Our highlight style is scoped to markdown; CodeMirror's styles embedded code

`markdownSupport` registers two highlight styles: ours, and CodeMirror's
`defaultHighlightStyle`, which exists to colour the contents of fenced code blocks
(§6.3). They share one stylesheet, and ours is registered so as to win any tie.

**Decision: `markdownHighlightStyle` carries `scope: markdownLanguage`.**

Without it the division of labour is only a convention, and it breaks in both
directions. Markdown tags our style had no rule for — `labelName`, `atom`, `escape`,
`character`, `comment`, `string`, `contentSeparator` — silently fell through to
`defaultHighlightStyle`'s built-in palette, which is tuned for a white page. Measured
against `--bg-editor`: five of the seven land between 1.33:1 and 2.64:1 on the dark
theme, and `escape`'s `#e40` inverts the problem, clearing dark at 4.54:1 while
failing *light* at 3.84:1. And the rules that close that gap name *generic* tags
every nested code grammar emits too, so unscoped they would repaint the string
literals inside every fenced block.

`@lezer/highlight` applies the scope filter at `type.isTop` and again at each mounted
sub-language (`highlightRange`), so it reaches every node of the markdown tree and
stops at any embedded grammar. Both directions are pinned by tests.

Three consequences, all measured rather than assumed:

- `parseCode` mounts only `HTMLBlock`, `HTMLTag` and `CommentBlock`. Those keep
  `defaultHighlightStyle`'s colours. An *inline* `<!-- comment -->` is a plain
  `Comment` node with no mount, so a scoped `tags.comment` rule does reach it — which
  is the only reason that rule can exist without also recolouring the comments inside
  every fenced code block. An earlier draft of this section said inline comments were
  mounted and used that to justify having no rule at all; that was wrong, and the
  inline comment was leaking `#940` at 2.64:1 as a result.
- Every language `@codemirror/lang-markdown`'s `mkLang` builds shares one
  module-level `data` facet, and the filter is `h.scope(mounted.tree.type)`. So a
  mounted *markdown* sub-tree — a ```` ```markdown ```` fence — passes the filter and
  is still fully styled by us, headings sized and all. Unchanged from before the
  scope, and arguably right, but this does not "stop at every embedded grammar".
- Two things lose our styling and gain CodeMirror's, both inside fenced code:
  `<?xml …?>` and `<?php` / `?>` carry `tags.meta`, so they go from `--syn-marker` to
  `#404740` (1.82:1 dark). Booked under the open problem below rather than fixed.

The same property-union hazard as the heading underline (§4.16's sibling case) also
applied to **links**: `defaultHighlightStyle`'s `tags.link` rule sets
`text-decoration: underline`, and ours set only a colour, so every inline `[t](u)`
and `![alt](u)` was underlined — brackets, parens and title included — while
`<autolink>` and `[label]: url` were not, since those carry `url` without `link`.
Ours now sets `textDecoration: 'none'` explicitly. Links remain distinguished by
`--syn-link`, and source mode shows the bracket syntax regardless.

**Closed by §4.18, and it was larger than this decision:** `defaultHighlightStyle` is
CodeMirror's *light* palette, and it used to colour all fenced code in both themes. On
`#1a1a1a` its values run from about 1.33:1 to 2.6:1 — dark-mode fenced code was largely
illegible, and fixing it meant a dark code palette, not another rule. Checkpoint F built
one; §4.18 records it. Everything above still describes the division of labour
correctly, but the style our rules now share the stylesheet with is
`codeHighlightStyle`, not `defaultHighlightStyle`, and the `#404740` and `#940` leaks
named above are gone with it.

### 4.17 Preview scroll sync is line-anchored, not proportional by pixel

SPEC §6.7 says the two panes scroll "proportional by position". The literal reading is
a pixel fraction: `preview.scrollTop = editor.scrollTop / editorMax * previewMax`. Five
lines, no state, and wrong the moment rendered height diverges from source height —
which is the normal case, not the edge one. A tall image is *one* source line and
several hundred rendered pixels. A twenty-line fenced block often renders *shorter*
than its source. Front matter is a dozen source lines and one small card. In a document
with any of those, a pixel fraction puts the panes visibly out of step in the middle
while agreeing perfectly at both ends, which reads as a bug that comes and goes.

**Decision: every block element carries `data-source-line`, and sync interpolates
between the two anchors bracketing the top visible line.** Owner's call, taken
2026-08-11.

Rejected alternatives:

- **Pixel fraction** (above). Cheapest, and the plain reading of the spec. Rejected on
  the divergence cases, which are the cases the preview exists for.
- **Sync only editor → preview.** Needs no re-entrancy guard at all, which is the whole
  cost of bidirectional sync. Rejected because scrolling the preview and having it snap
  back on the next keystroke is a worse experience than the guard is a maintenance
  burden. The guard is an `applying` flag cleared on the next animation frame; the
  browser fires `scroll` asynchronously after `scrollTop` is assigned, so it cannot be
  cleared synchronously.
- **Sync by caret rather than by scroll position.** Simpler mapping (one line number,
  no interpolation), but it only updates when the caret moves, so scrolling with the
  wheel or the scrollbar — the common case — would not move the other pane.

Two things make the price lower than it looks. The anchor map is exactly the structure
Checkpoint G's document outline needs, so it is built once rather than twice. And
`data-source-line` is emitted by one small markdown-it rule
(`preview/rules/sourceline.ts`), not threaded through the renderer.

**The residual inaccuracy is known and recorded rather than fixed:** a fenced block's
`data-source-line` lands on the inner `<code>`, not the `<pre>`, so its measured top is
the top of the first line box — one padding below the block's real top. Small, and
`docs/testing.md`'s scroll-sync checks ask a human whether it is visible.

### 4.18 Fenced code takes its own `--syn-code-*` palette, shared by both panes

Until Checkpoint F, fenced code in both the editor and (about to be) the preview was
coloured by CodeMirror's `defaultHighlightStyle`. That is a *light* palette with
hard-coded values; against the dark `--bg-editor` its colours measured 1.33:1 to 2.6:1
(§4.16). It also violates SPEC §5.3 by construction — those colours are defined in a
node module, not in `variables.css` — which is not a technicality here, because it is
why they could not follow the theme.

**Decision: ten `--syn-code-*` tokens per theme in `variables.css`, driving one
`HighlightStyle` (`editor/codetheme.ts`) registered by both the editor and the
preview's markdown-it `highlight` hook.** Owner's call, taken 2026-08-11. Starting
values are adapted from GitHub's Primer palettes, which are themselves contrast-tuned;
every one is asserted at 4.5:1 or better in both themes by `editor/codetheme.test.ts`,
which reads the token list out of the emitted CSS rather than from a hand-written list,
so a renamed or added token cannot slip past it.

**The assertion is against every surface the tokens are composited over, not just
`--bg-editor`, and that distinction caught a shipped failure.** Code tokens are never
painted on the plain editor background: `editor/highlight.ts` gives `tags.monospace` a
`--syn-code-bg` background and `styles/preview.css` gives `pre` and inline `code` the
same tint. An earlier version of this section — and of the test — named `--bg-editor`
alone, under which `--syn-code-keyword` `#8250df` measured 5.05:1 and passed, while
rendering at **4.43:1** on the tint. That is every keyword in every light-theme fence,
below AA. Retuned to `#6f42c1` (5.71:1 on the tint), and the test now iterates both
surfaces. `variables.css`'s own header had already stated the rule the test was
breaking: check every surface a token lands on, not the one the file happens to name.

Rejected alternatives:

- **Keep `defaultHighlightStyle` and override only the worst tokens.** Smaller diff.
  Rejected because the overrides would live wherever we put them while the base
  palette stayed in a dependency: the next CodeMirror release could reintroduce the
  problem silently, and SPEC §5.3's "one place colours are defined" would be false in a
  way no test could state.
- **A separate palette for the preview.** The preview is HTML and could have taken plain
  CSS classes. Rejected on §6.3's own argument for bridging to Lezer in the first place:
  the point of reusing the editor's parsers is that the two panes agree by construction.
  Two palettes would let them disagree, and the same fence would be two different
  colours a pane apart.
- **A third-party highlighter for the preview** (highlight.js, Shiki). Already declined
  in §6.3 on dependency weight; a second palette to maintain is a further reason.

Two consequences worth naming. `codeHighlightStyle` had to take over every tag
`defaultHighlightStyle` used to cover, and the first draft dropped `inserted`, `deleted`
and `meta` — a ```` ```diff ```` fence rendered with zero spans, which reads as
deliberate rather than broken; `codetheme.test.ts` now asserts coverage positively, on
real fences. And in the dark theme `inserted` deliberately repeats `type` and `deleted`
repeats `invalid`: neither pair co-occurs in a way a reader would need to tell apart,
and separate token names keep them independently retunable. Both are noted in
`variables.css` so they do not read as oversights.

### 4.19 The max content width ships off, not at 900

SPEC §6.13's settings block shows `"maxContentWidth": 900`. SPEC §6.1's prose, in the
same document, describes "an **optional** max content width so long lines stay
readable on wide monitors".

**Decision: the setting exists and works; its default is `0`, meaning no limit.**

Checkpoint H.1 shipped it at 900 and the result was reported twice, from two
angles. First the column was centred, so the editor's text began about a third of the
way across a maximised window -- fixed by left-aligning it. Then, left-aligned, the
complaint was the other half of the same thing: the text "scales great until some
point, from which it just stops scaling and it has a big gap on the right".

Both reports are the cap being visible by default. A measure is a reading preference,
and on a 1080p-or-wider display a 900px cap is off by enough to look like a layout
bug rather than a choice. Nothing else about Hashpad's default look asks the window
to be partly empty: SPEC §6.1's own layout sketch shows the editor filling its area,
and its "roughly 24px horizontal" padding describes a full-width column.

Kept, not removed: the setting is real, it is honoured in both panes, and Checkpoint
H.4's dialog will expose it. `0` is the only way settings.json can spell "no limit" --
there is no null and every positive number is a width -- and it maps to the CSS
keyword `none`, so no stylesheet needs a special case.

Rejected: keeping 900 and letting the user turn it off. That makes the first launch
the worst one, for a feature most users will not know exists or think to look for.

Pinned by `TestDefaultContentWidthIsUnlimited` (Go) and "leaves the width uncapped on
the shipped defaults" (`settings/typography.test.ts`), because a default is exactly
the kind of value that a round-trip test will happily carry whatever it is set to.

---

## 5. Architecture

### 5.1 The Go↔TS boundary

Narrow and markdown-ignorant. Go handles the filesystem and the OS and never parses
markdown, per SPEC §3.1.

Bound methods on `App`:

```
ReadFile(path)                          -> {content, encoding, lineEnding, path}
WriteFile(path, content, enc, ending)   -> error
OpenFileDialog()                        -> []path      (multi-select)
SaveFileDialog(suggestedName)           -> path
WriteAsset(docPath, data, ext)          -> relPath     (pasted images)
ShowInFileManager(path)                 -> error
LoadSettings()                          -> Settings
SaveSettings(settings)                  -> error
ConfirmClose(filename)                  -> "save" | "dontsave" | "cancel"
SystemThemeIsDark()                     -> bool
```

Events Go→TS:

```
file:open-requested     // single-instance launch args, CLI args
theme:system-changed
app:close-requested     // from OnBeforeClose
```

**Superseded during Checkpoint B — see §4.10.** This section originally specified a
`ConfirmClose` bound method using Wails' native message dialog. That is not achievable on
Wails v2, and the prompt is now built in the frontend instead. `ConfirmClose` is therefore
**not** part of the bound-method surface.

### 5.2 Encoding and line endings

Go owns the bytes↔string conversion entirely. It detects UTF-8, UTF-8 with BOM, and
UTF-16LE, returns a normalized UTF-8 string plus `{encoding, lineEnding}` metadata, and
re-encodes on write. The frontend never sees bytes. Older encodings are read and become
UTF-8 (§4.42).

This makes SPEC §10's required tests pure Go table tests with no webview involved.

### 5.3 State store

`state/store.ts` — plain TypeScript, no framework, per SPEC §3.

```typescript
createStore<AppState>(initial) -> { getState, setState, subscribe }
```

Subscription takes a selector plus a shallow-equality check, so the status bar does not
re-render on a theme change. Components subscribe on mount and return their unsubscribe.
Components never hold authoritative state (SPEC §5.1).

### 5.4 Formatting commands

`editor/commands.ts` exports pure functions:

```typescript
(state: EditorState) => TransactionSpec | null
```

A thin adapter wraps each into a CodeMirror `Command` for keymap and toolbar binding — one
implementation, two triggers, per SPEC §6.5.

The purity is deliberate: SPEC §10 requires Vitest coverage of every command's selection
and toggle edge cases, and pure functions make those fast and DOM-free rather than
requiring jsdom plus a real `EditorView`.

Toolbar active state is computed by reading the Lezer syntax tree at the cursor and
publishing the result to the store on selection change.

### 5.5 Theming

`styles/variables.css` holds every colour token. The CodeMirror theme and `HighlightStyle`
are built with `var(--…)` references.

Consequence: switching themes is one `data-theme` attribute on `<html>`, and the accent
picker is one inline `--accent` on `:root`. **No CodeMirror reconfiguration, no
re-instantiation, no flash of unstyled content** — which is what makes SPEC §5.3's
"five-line feature" claim literally true.

### 5.6 Content Security Policy

```
default-src 'none';
script-src 'self';
style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:;
font-src 'self';
connect-src 'self';
base-uri 'none';
form-action 'none';
```

`img-src` omits `https:`, enforcing SPEC §2.1 structurally.

**Known relaxation:** `style-src` requires `'unsafe-inline'` because CodeMirror's
`style-mod` injects `<style>` elements at runtime and nonces do not apply reliably to
dynamically created ones. This permits no network access and no script execution;
combined with DOMPurify stripping `style` attributes the residual risk is narrow, but it
is not zero and is recorded here rather than buried.

### 5.7 Serving local document images

`<img src="assets/pic.png">` in the preview resolves against the webview origin
(`http://wails.localhost`), not the document's directory. Local images therefore do not
load without help.

Preview rendering rewrites relative image paths to a dedicated route. Wails'
`AssetServer.Handler` catches those GETs (the bundled assets cannot serve them) and a Go
handler reads the file from the **active document's directory**.

Two properties this buys: requests stay same-origin so `img-src 'self'` covers them with
no CSP relaxation, and there is exactly one place to reject path traversal outside the
document's folder.

---

## 6. Dependency budget (SPEC §2.5)

**No dependency outside those SPEC §3 and §6.8 already name is being added.**

### 6.1 Go — Phase 1

`github.com/wailsapp/wails/v2`. That is the entire list.

Deliberately avoided:

- `golang.org/x/text` for UTF-16LE — stdlib `unicode/utf16` + `encoding/binary` does it in
  roughly 30 lines, and SPEC §10 requires those tests regardless.
- `github.com/google/uuid` — `crypto.randomUUID()` exists in both target webviews.

Phase 2 adds `github.com/fsnotify/fsnotify` (v1.10.1) for SPEC §7.4, as
specified — see §4.30. Its one dependency, `golang.org/x/sys`, was already
required.

Checkpoint M.2 promotes `github.com/wailsapp/go-webview2` from transitive to
direct: the print view's bridge (§4.34) names its types. Wails already bundled
it, so it costs nothing.

### 6.2 Frontend — shipped in the binary

CodeMirror 6: `@codemirror/state`, `/view`, `/commands`, `/language`, `/search`,
`/lang-markdown`, `/language-data`, plus the `@lezer/*`, `style-mod` and `w3c-keyname`
packages they pull in transitively (`w3c-keyname` is also imported directly, §4.39).

Markdown: `markdown-it`, `markdown-it-mark`, `markdown-it-footnote`, `dompurify`.

Sizes are to be measured, not estimated — a per-package bundle report is produced at
Checkpoint A.

Checkpoint M.2 adds `pdfjs-dist` (6.3.289, pinned exactly) for the print view's
pages (§4.34): 448 KB plus a 1.2 MB worker, 1.7 MB of exe. The engine has a PDF
viewer, but not one Hashpad can put in its own window and draw over. It loads the
first time the view opens, never at start-up; it runs from Hashpad's own files
under the unchanged content security policy, with WebAssembly off.

Compare (§4.40) adds `@codemirror/merge` (6.13.0, pinned exactly): CodeMirror's
own side-by-side view, MIT, and built only from packages already here. 26 KB, in
a chunk of its own that loads on the first Compare. Aligning two wrapped texts
line by line, and finding what changed between them, is what it saves writing.

### 6.2.1 `==highlight==` in the editor: an addition, at no dependency cost

Added during Checkpoint E. SPEC §6.8 lists `==highlight==` as supported markdown and
§6.5 gives it a toolbar button and a shortcut, but `@lezer/markdown` has no node for it —
CommonMark and GFM both stop at `~~`. Without one, the editor could not style it and the
Highlight button could not show active state the way the other four inline marks do.

**Roughly 25 lines of our own code** against `@lezer/markdown`'s public `MarkdownConfig`
API, modelled on that package's own `Strikethrough` extension. **No package added** —
which is precisely why no `markdown-it-mark` equivalent appears on the editor side; the
preview will use the real plugin at Checkpoint F, but the editor's grammar is ours.

Three packages were promoted from transitive to direct dependencies at the same time
(`@codemirror/language`, `@lezer/markdown`, `@lezer/highlight`). All three were already
bundled — the promotion makes an existing dependency explicit and costs zero bytes,
the same situation as `golang.org/x/sys` in Checkpoint D.

### 6.3 Dependencies declined

| Need | Off-the-shelf option | Decision |
|---|---|---|
| GFM task list checkboxes (SPEC §6.8) — markdown-it does not render these natively | `markdown-it-task-lists`, small but effectively unmaintained | ~25 lines of custom markdown-it rule |
| YAML front matter for the metadata card (SPEC §6.8) | `js-yaml`, ~60 KB | Naive split on the first colon; covers title/date/tags/author, i.e. essentially all real front matter. Shows the raw line if it does not split. |
| Syntax highlighting inside preview code blocks (SPEC §6.7 is silent) | highlight.js, Shiki — both heavy | Bridge to CodeMirror's own Lezer parsers and `HighlightStyle`. Zero new dependencies, and editor and preview agree by construction, per SPEC §3.1's one-source-of-truth reasoning. |

### 6.4 Language mode curation — measured, and abandoned

**This section described a decision that does not work. It is corrected rather than
deleted, because the assumption behind it is an easy one to make again.**

The original decision was: `@codemirror/language-data` references roughly 130 language
packages, they are lazy at runtime but Vite embeds all of them in the binary, so curate
about 20 common languages in a single exported array — trivial to extend, meaningfully
smaller binary.

**Checkpoint D task 5 implemented it, measured it, and removed it.** A build with the
21-name filter and a build passing `languages` through unfiltered came out **within 4
bytes of each other**, in the main entry chunk and in the total `dist/` output alike.
Rollup's code splitting follows the *static* `import()` call sites in language-data's own
module — one per language, all ~140 always present in that one file — not which array
elements survive a `.filter()` at runtime. Every grammar chunk is emitted regardless of
whether our code ever references that particular `LanguageDescription`; filtering the
array we hold a reference to cannot un-emit a chunk Rollup already decided to build from
the dependency's source. The full comparison is in that task's report.

With the size rationale gone, the filter cost complexity — a hand-maintained list that
has to track upstream renames — for a strictly worse result: fewer fenced-code languages
highlight, for a build that is the same size either way.

**Decision, as shipped:** `frontend/src/editor/languages.ts` exports
`@codemirror/language-data`'s `languages` unmodified. Its header comment carries the same
reasoning at the call site, since that is where someone would next think of trimming it.
A smaller binary from this direction needs a build-time change — a Rollup plugin, or
vendoring a trimmed `language-data` — not a runtime filter.

### 6.5 Dev dependencies — never shipped

`vite`, `typescript`, `vitest`, `eslint` + `@typescript-eslint`, `prettier`. On the Go
side, `golangci-lint`.

---

## 7. Making SPEC §2.3's budgets enforceable

The three budgets are binary under 25 MB, cold start under 500 ms, and under 100 MB RAM
with five tabs open.

Honest assessment: **binary size is very controllable, cold start is tight, and the 100 MB
RAM figure may not survive contact with WebView2.** WebView2 runs a multi-process browser.
Whether Hashpad lands under 100 MB depends substantially on whether the figure counts our
executable's private working set, the private total across the WebView2 process tree, or
total commit.

Rather than promise a number now or discover the answer at Checkpoint I, Checkpoint A
delivers a standalone `scripts/measure.ps1` (Checkpoint I wraps it as a `Taskfile.yml`
target, once a task runner is installed) that reports:

- release binary size
- time to first paint, averaged over N runs (a `performance.now()` mark the frontend
  reports to Go)
- working-set samples across the whole process tree with five files open, reported as
  **all three memory figures**

The numbers are then reproducible and comparable across every subsequent checkpoint. If
the honest total exceeds the budget, that is a conversation at the first checkpoint rather
than a surprise at the last.

Levers if we are over: `-ldflags "-s -w"`, the curated language set, deferring the preview
module, and UPX (tested against antivirus heuristics per SPEC §9).

---

## 8. Testing

**Go table tests** for the areas SPEC §10 names, including edge cases decided here: empty
files, BOM-only files, byte sequences that resemble UTF-16 but are not, mixed line endings
(§4.8), settings load/migrate/malformed/backup, and asset path resolution including
traversal rejection.

**Vitest on `commands.ts`**, written test-first at Checkpoint E. The toggle-and-selection
edge cases SPEC §10 calls out are where test-first pays for itself, and the pure-function
command design (§5.4) makes the tests fast and DOM-free.

**`docs/testing.md`** manual checklist for the flows automation will not reach —
dirty-close prompts, drag-and-drop, encoding round-trips, external file changes.

---

## 9. Platform-specific surface (SPEC §11.5)

Seven locations, each flagged in code with a `// PLATFORM:` comment:

1. `internal/platform/platform_windows.go` — registry theme read, `WM_SETTINGCHANGE` live
   detection, `explorer.exe /select,` for reveal-in-file-manager
2. `internal/platform/confine_windows.go` — the kill-on-close job that keeps WebView2's
   processes from outliving the app, and `OpenExternal`, which opens links and pages from
   outside that job (§4.33); `xdg-open` on Linux
3. `main.go` — `SingleInstanceLock` unique ID, plus the `WindowUnminimise` + `Show`
   follow-up the Wails documentation warns is required
4. `wails.json` and `build/windows/` — NSIS configuration, icons, file associations
5. `styles/variables.css` — the UI font stack (Segoe UI Variable → Segoe UI → system sans),
   and `--window-border`, the width Windows 11's border covers at the window's edge (§4.36)
6. `internal/app/print_windows.go` — the print view's engine calls (§4.34);
   `print_other.go` reports them unsupported, so File > Print falls back
7. `internal/platform/fonts_windows.go` — the installed font families, from GDI's
   `EnumFontFamiliesExW` (§4.37); Linux returns none yet, and Settings keeps text fields

---

## 10. Checkpoint sequence

Per SPEC §11.2, with the amendments in §4.7. Each checkpoint stops for the user to run it
and give feedback.

| # | Checkpoint | Contents |
|---|---|---|
| **0** | Toolchain | Install Go, Node, Wails CLI. `LICENSE` (MIT), `README.md`, directory skeleton. |
| **A** | Scaffold | Wails window, menu bar, CodeMirror mounted, type-and-see-text. Plus: `variables.css` token set, the store, the CSP, and `scripts/measure.ps1` (§7). |
| **B** | Files | Open / save / save-as, encoding and line-ending detection, dirty tracking, Save/Don't Save/Cancel prompts. Plus the settings model (§4.7). |
| **C** | Tabs | New, close, reopen, switch, reorder, middle-click, overflow scroll, path tooltips. |
| **D** | Highlighting & theme | Viewport-limited Lezer decorations (§2.3), light/dark themes, accent picker, system theme following. |
| **E** | Toolbar | All sixteen commands, test-first. Pinning, overflow menu, active state. |
| **F** | Preview | markdown-it, DOMPurify, front matter card, remote-image placeholders, local image serving, sync scroll. |
| **G** | Editing features | Find/replace, zoom, word wrap, status bar, outline, drag-and-drop, pasted images. |
| **H** | Settings dialog | The modal. Model already exists from B. |
| **I** | Build | Portable exe, NSIS installer, `Taskfile.yml`. GitHub Actions deferred (§4.9). |

Phase 2 is planned separately after Phase 1 ships.

### 4.20 The menu bar has five menus, not four

SPEC §6.1 draws the bar as `File  Edit  View  Help`. Hashpad ships a fifth,
**Tabs**, between View and Help.

**Why.** Every tab command lived in View: Next Tab, Previous Tab, Move Tab Left,
Move Tab Right, and Go to Tab 1 through 9 — thirteen entries, more than half the
menu, sitting above the theme radios. SPEC §6.14 is what put nine of them there
("every shortcut must also be reachable through a menu, with the shortcut
displayed beside it"), and that requirement is not negotiable: a single summary
line would show the chord without being invocable. So the choice was never
"thirteen items or fewer", it was "thirteen items in View, or thirteen items
somewhere sensible".

`menubar.ts` used to carry a comment justifying the first: *"SPEC §6.1 fixes the
bar at exactly four menus, so tab management has to live inside one of those."*
That is reasoning from the constraint rather than from the result, and the
result was a View menu you had to scroll past to reach the theme.

**Scope of the deviation.** One extra top-level menu. No command ids changed, so
every keybinding and every route in `main.ts` is untouched — this is purely
which menu the items render in. §6.14 is still satisfied: all thirteen are still
menu-reachable with their shortcuts displayed.

**What did not move.** Close Tab (Ctrl+W) and Reopen Closed Tab stay in File.
They are tab commands, so consistency argues for moving them, but Ctrl+W under
File is a strong enough Windows convention that the tidiness is not worth it.

**Named Tabs, not Macros.** "Macros" was the alternative proposed. Tabs describes what the
items are, and leaves that word free for recorded or scripted macros, which is
what it means in every other editor.

Menu separators were added alongside, which is the other half of why thirteen
items in one list had been uncomfortable — `menubar.ts` had carried a comment
apologising for their absence since Checkpoint A.

### 4.21 The 100 MB RAM budget is missed, at 135 MB

SPEC §2.3 sets three budgets: binary under 25 MB, cold start under 500 ms, and
**under 100 MB RAM with five tabs open**. The first is met, though with less
room than it once had -- 12.7 MB when this was written, 18.14 MB since
Checkpoint L added Mermaid (see 4.29d). The third is not, and this records the
measurement rather than the estimate that stood in for it.

**Measured 2026-08-27**, release build, five tabs open, on the development machine.
Seven processes, all rooted at `hashpad.exe`:

| Process | Working set | Private |
|---|---|---|
| `hashpad.exe` (Go) | 99.3 MB | 63.3 MB |
| webview2 main | 119.1 MB | 38.3 MB |
| renderer | 106.0 MB | 48.9 MB |
| gpu-process | 58.0 MB | 18.9 MB |
| utility ×2 | 56.9 MB | 20.9 MB |
| crashpad-handler | 11.5 MB | 2.9 MB |

**"RAM used" is not one number**, which is half of why this was deferred rather
than answered:

- **450.8 MB** — sum of working sets. Overstates badly: Chromium shares pages
  between its processes and this counts them once per process.
- **193.2 MB** — sum of private bytes (commit).
- **135.4 MB** — sum of *active private working set*. This is the figure Task
  Manager reports, it is the fairest of the three, and it is the one this
  deviation is written against.

**Why it is a floor rather than a defect.** The overshoot is fixed cost, not
per-tab. Five tabs of markdown is a few kilobytes of text; the renderer's
48.9 MB private is approximately what an *empty* Chromium renderer costs, and
the GPU process, the two utility processes and the crashpad handler exist
identically with one tab open. There is no per-tab growth to optimise away.

**One lever exists and was declined.** Wails can start WebView2 with the GPU
process disabled, which is the 58 MB / 18.9 MB row. It costs scrolling
smoothness in an editor — the one interaction the app is for — and even taking
it would land around 116 MB, still over. Rejected on both counts.

**What the budget was really arguing against.** §2.3's own table justifies Wails
as "~10–20 MB instead of Electron's 150 MB+". That is the *binary*, and it holds:
12.7 MB against a 25 MB budget. The RAM figure was written in the same breath,
but Electron and WebView2 are both Chromium underneath, so the runtime saving
was never going to be proportional to the download saving. Hashpad genuinely is
lighter than an Electron equivalent — by roughly the binary difference, not by
the runtime one.

**What stays a gate.** Binary size and cold start remain real, checkable
budgets. This deviation is scoped to the RAM figure alone, and the number is
recorded so a future regression is visible against 135 MB rather than against a
budget nothing has ever met.

**How to re-measure.** Walk the process tree down from `hashpad.exe` by
`ParentProcessId` — not by image name, because Windows runs its own
`msedgewebview2` processes under `SharedWebView\EBWebView` and those are not
ours — then sum `WorkingSetPrivate` from
`Win32_PerfRawData_PerfProc_Process` across the tree. docs/testing.md carries
the procedure as a checklist item.

### 4.22 UPX compression is skipped

SPEC §9 says to build with UPX "if it doesn't trip antivirus heuristics — test
this". The decision, 2026-08-27, is to skip it. It was not measured;
the argument below did not depend on the measurement.

**What UPX would buy.** Go binaries typically compress 55–65%, so 12.7 MB would
land somewhere near 5 MB. Estimated, not measured.

**Why that is worth nothing here.** SPEC §2.3's binary budget is 25 MB and the
build sits at 18.14 MB, winning by nearly 7 MB. (It won by 12 MB when this was
written; Checkpoint L spent 5.43 MB of that on Mermaid. The argument is
unchanged -- the margin is smaller but still not the binding constraint.) The
other two budgets are the ones under pressure, and UPX works against both:

- **Cold start.** UPX prepends a stub that decompresses the entire image into
  memory before `main` runs, on every launch. §7 called cold start the tight
  budget of the three.
- **RAM.** The decompressed image is private dirty memory rather than a
  file-backed mapping Windows can drop under pressure. §4.21 already records
  that budget missed at 135 MB.

So the trade is to spend the two budgets being lost to improve the one being
won comfortably.

**On the antivirus question**, which is what SPEC asked to test. UPX is a
runtime unpacker, which is structurally what packed malware uses to hide a
payload from a static scanner, and it is the commonest packer in commodity
malware — so heuristics weight it heavily. The tells are concrete: `UPX0`/`UPX1`
section names, an import table holding little more than `LoadLibraryA` and
`GetProcAddress`, an entry point in a section with no raw data, near-maximum
entropy. There is no way to have those and not look like a packer.

**SmartScreen is a separate thing and is not about packing at all.** It is
reputation, keyed on the exact binary hash, and an unsigned build starts at zero
every time it is rebuilt. That is what was observed as a slow first launch
during Checkpoint H. The fix for it is a code-signing certificate, which SPEC §9
already rules out for now; a certificate would also soften the heuristic
question, but a signed packed binary is still a packed binary.

Testing this honestly would mean testing against real antivirus engines rather
than one, which is not something this project can do. Skipping is recorded here
rather than left as an untested build flag.

### 4.23 Four file associations, not two

SPEC §9 says the installer registers `.md` and `.markdown`. It registers four:
`.md`, `.markdown`, `.mdown`, `.mkd`. Decided 2026-08-27.

SPEC §6.4 lists eight extensions Hashpad *opens*. That list and the list it
*claims from Explorer* are different questions, and the eight split cleanly:

| | Extensions | Claimed? |
|---|---|---|
| The same format under different names | `.md`, `.markdown`, `.mdown`, `.mkd` | **Yes** |
| Markdown plus something Hashpad cannot run | `.mdx` (JSX), `.qmd` (Quarto), `.rmd` (R Markdown) | No |
| Not markdown at all | `.txt` | No |

The first four are interchangeable — rename a file between them and nothing
about its content changes — and **nothing else on Windows claims any of them**,
so registering all four takes no file type away from another program and means
an old `.mkd` from some 2012 project opens on a double-click like any other.

The last four all have real owners. `.txt` is Notepad's. `.mdx` is normally a
code editor's. `.qmd` and `.rmd` belong to Quarto and RStudio, and Hashpad
cannot execute the code chunks that are the entire point of those formats —
claiming them would be actively wrong, not merely presumptuous.

Registration stays **opt-in at install time** either way, as SPEC §9 requires.

The gap this opens is that `wails.json` and `ui/filedrop.ts` now hold two
different lists that must stay compatible: an extension registered but not
opened would launch Hashpad on a double-click and then silently do nothing.
`files/openwith.test.ts` reads `wails.json` and asserts every associated
extension is one the frontend accepts.

### 4.24 Two executables from one codebase, differing by one link-time marker

SPEC §9's portable artifact "writes nothing outside its own folder **when a
local settings.json is present**", and SPEC §6.13 makes that file's presence the
switch. Neither says who creates it. Shipping a zip with a seed file would
satisfy both, and was the plan until a better one was asked for,
2026-08-27: **one bare exe that is portable from its first launch**, with the
installer as a separate download.

So the portable build creates the file. The installed build does not. That is
the entire difference between the two binaries:

```
-ldflags "-X hashpad/internal/app.portableBuild=true"
```

**Why not make it runtime behaviour.** Deciding portability by asking whether
the executable's folder is writable would need no build flag, and it is wrong
in the case that matters: a per-user install lands in
`%LOCALAPPDATA%\Programs\Hashpad`, which *is* writable, so an installed copy
would quietly go portable. Under a machine-wide install the same rule would put
one shared settings file where a second user cannot write it. The build knows
which artifact it is; the runtime can only guess.

**Why the marker is a string.** `-X` sets nothing else. `portableBuild == "true"`
reads oddly next to a real bool, and the alternative — a build tag — would mean
two compilation paths and a whole file that ordinary `go test` never sees.

**The failure mode this creates, and the guard for it.** `-X` against a symbol
path that does not exist is **not an error**. The linker ignores it, the build
succeeds, and the result is an executable that is simply not portable, with no
diagnostic anywhere. Measured, not assumed: a deliberately misspelled package
path produced `"false"` and printed nothing. `TestPortableMarkerMatchesTheBuild`
runs under the portable build's own ldflags with `HASHPAD_EXPECT_PORTABLE=true`
and fails loudly when the path is wrong; an ordinary `go test` skips it. The
portable build task runs it before building.

**What remains shared.** Which settings file wins once one exists is identical
in both builds, so SPEC §6.13's escape hatch — drop a `settings.json` beside any
Hashpad.exe to make that copy portable — still works on the installed binary.

**The cost, stated.** Run the portable exe straight out of `Downloads\` and a
`settings.json` lands in `Downloads\`. That is what portable means; it is also
why the installed build does not do it.

### 4.25 The installer asks for the install scope, and pays a UAC prompt for it

SPEC §9 asks for an NSIS installer with an opt-in association checkbox, a Start
Menu entry and a clean uninstaller. It does not say where the application is
installed. Decided 2026-08-28: **the user chooses, on a page in the installer.**

Windows makes that harder than it sounds. **A process's elevation is fixed
before it starts**, from a manifest inside the executable — so an installer
cannot show a page, learn that per-user was chosen, and then decline the
elevation it already has. Three options existed:

| | Asks the user | UAC prompt | Cost |
|---|---|---|---|
| **A. One installer, always elevated** | yes | always | a needless prompt for per-user installs |
| B. One installer, elevates on demand | yes | only for all-users | a third-party NSIS plugin, committed as a binary blob |
| C. Two installers | no — chosen at download | only the machine-wide one | the choice moves off the installer |

**A was chosen.** B is what VS Code-class installers do, and it is the better
experience, but it costs a third-party DLL in the repository that cannot be
verified and that everyone building from source then compiles with — for one
saved click on an application that already trips SmartScreen for want of a
signing certificate. C is free but answers a different question than the one
asked.

The consequence, recorded rather than hidden: **installing "just for me" still
raises a UAC prompt reading "Publisher: Unknown".**

**What this cost in the script.** Two Wails template macros had to be replaced,
both for the same reason — they resolve the scope at *compile* time and so
cannot follow a run-time choice:

- `wails.setShellContext` branches on the `REQUEST_EXECUTION_LEVEL` define.
  Replaced with a direct `SetShellVarContext` from the page's answer. Everything
  downstream that writes to `SHELL_CONTEXT` — the file associations, the
  uninstall entry — then lands in the right hive without further work, because
  `SHELL_CONTEXT` is an NSIS *run-time* keyword rather than a define.
- `wails.writeUninstaller` picks HKCU or HKLM from `WAILS_INSTALL_SCOPE`.
  Replaced with the same keys written to `SHELL_CONTEXT`.

**The uninstaller rediscovers its own scope** rather than being told: it is a
separate process with no memory of the page, so it reads the uninstall key from
HKLM and falls back to HKCU. Only one of the two can hold it, which makes the
answer unambiguous.

**Settings are asked about, and the default is No.** SPEC §9 says the uninstaller
should offer to remove settings "but doesn't do so silently". Defaulting to
*keep* is the stronger reading: someone reinstalling later should not lose their
theme, fonts and toolbar layout because they clicked through a dialog. The
question is only asked when a settings file actually exists.

For that question the shell context is switched to `current` regardless of
install scope, because settings belong to the person rather than the machine —
under `all`, `$APPDATA` resolves to `ProgramData`, where nothing lives. The
consequence: **a machine-wide uninstall removes only the settings of the account
running it.** Enumerating other users' profiles would be overreach, not
thoroughness.

**The desktop shortcut became opt-in too.** The template created one unasked.
SPEC §9 asks for a Start Menu entry and says nothing about the desktop, and an
installer that puts an icon there without asking is the behaviour this project
exists in opposition to.

#### 4.25a Amended after running it: finish pages, and maintenance mode

Two things the design above got wrong, both found by installing and uninstalling
rather than by reading the script.

**The install did not look finished when it was.** `MUI_FINISHPAGE_NOAUTOCLOSE`
held the progress page open at 100% with a "Next" button — intended as "let the
user read the log", received as "there is another step and it has not happened".
The define is gone; the progress page now hands over to the finish page by
itself, which says in a sentence that Hashpad is installed. The log is still one
click away on that page. The button is relabelled "Finish" via
`MUI_FINISHPAGE_BUTTON`, because NSIS labels the last page's button from
`$(^CloseBtn)` — "Close" — while MUI's own text tells the reader to click
Finish. The two disagreed out of the box.

**The uninstaller had no finish page at all.** It ended on its progress page.
Verified by compiling with `makensis -V4`, which reports the page count
directly: 5 install pages and **2** uninstall pages before, 6 and 3 after. That
count is the only cheap way to check a page exists without running the thing.

**Re-running the installer started a fresh install.** It now reads the uninstall
key in `.onInit` and, when one exists, offers Repair, Change options, or
Uninstall. Three consequences worth stating:

- **The options chosen last time are recorded** in the uninstall key at install
  time (`Associations`, `DesktopShortcut`). Without them "repair" would silently
  mean "reinstall with the defaults", quietly dropping associations the user had
  asked for.
- **The directory page is skipped for an existing install**, and the scope radios
  are disabled. Changing either would install a second copy elsewhere, or move
  the registry entries to the other hive while the files stayed — an install
  that no longer knows where it is. Uninstalling first is the way to change it.
- **`NoModify` and `NoRepair` stay set**, which now looks like a contradiction
  and is not. They describe what *Add/Remove Programs* can do, and its Modify
  button runs whatever `ModifyPath` names. That would have to be the installer,
  which is not on disk after installing; naming `uninstall.exe` instead would
  uninstall Hashpad when the user asked to modify it. The entry claims only what
  it can deliver.

### 4.26 The licence is GPL-3.0, not MIT

SPEC §4's repository layout annotates `LICENSE` as MIT, and §3.3 says so again
in passing. **Both are superseded.** Changed 2026-08-28, before the first public
release and while the repository was still private — which is the only cheap
moment to do it, since a licence applies to whatever anyone has already taken
under it.

**Why.** MIT permits anyone to take Hashpad, extend it, and ship the result as
closed source, including commercially. Asked directly whether that scenario was
acceptable, the answer was that it was not, and that it had been seen happen to
other projects.

That is not a preference floating free of the rest of the project. SPEC §1
defines Hashpad against "subscription paywalls, cloud sync nobody asked for,
telemetry" — an editor built in opposition to enclosure. **MIT permits exactly
the enclosure the mission objects to; GPL-3.0 forbids it.** The licence now
enforces the ethos on derivatives rather than merely stating it in prose.

**What it does and does not do**, since this is routinely misunderstood:

- It does **not** prevent selling Hashpad. Anyone may charge for it.
- It requires that anyone *distributing a modified version* publish their source
  under the GPL as well. The practical deterrent to selling a closed fork is not
  a prohibition on payment — it is that recipients may then pass it on freely.
- It does not apply retroactively. Anything taken under MIT before this change
  stays under MIT. Nothing had been published, so nothing was.

**Compatibility was checked, not assumed.** Every dependency is permissive and
GPL-compatible: CodeMirror 6, markdown-it and Wails are MIT; DOMPurify is
`MPL-2.0 OR Apache-2.0`, and both of those are one-way compatible with GPLv3;
the Go standard library is BSD-3. No dependency constrained the choice in either
direction.

**GPL-3.0 rather than AGPL-3.0.** AGPL's additional clause covers software
offered over a network. Hashpad is a desktop application that makes no network
requests at all (§3), so the clause would add an obligation with nothing to
attach to.

**`LICENSE` holds the GPL text verbatim**, including its "how to apply these
terms" appendix, which is a template addressed to other authors and is not
filled in. The copyright notice lives in the README, which is the conventional
split.

**Not done, and worth knowing:** the GPL FAQ recommends a per-file header notice
in every source file. Around 130 files here carry none. The licence still
applies — the `LICENSE` file and the README statement are sufficient to
establish it — but headers make the terms travel with an individual file that
someone copies out. Left as a deliberate omission rather than an oversight.

### 4.27 A fourth view mode: preview-only

SPEC §6.6 names three view modes — source, live and split. **There are now
four.** `'preview'` shows the rendered pane at the full width of the workspace
with no editor beside it: a reading view.

**Why it exists.** It was asked for directly, in these words: "the current
preview window, but on the whole screen". Everything it needs was already built
— the render pipeline, the pane, the source-line anchors — so it is the smallest
useful thing that can be assembled out of Checkpoint F, and it is worth having
on its own terms before Phase 2's live preview arrives.

**It is not live preview and does not stand in for it.** §7.1's live preview
hides markdown markers inside the editor so the text reads as formatted while
staying editable. This is the opposite arrangement: a rendered document you
cannot type into. The `'live'` value stays in the union, still rendering
identically to source, still reserved. Filling that slot with this feature would
have been the cheap move and the wrong one — it would leave the headline feature
of Phase 2 with nowhere to land.

**Three choices inside it, each with a rejected alternative.**

**The editor stays laid out and is marked `inert`; it is not `display: none`.**
A hidden element reports zero for every dimension, and two things measure the
editor's real geometry: `preview/pane.ts` for scroll sync, and
`ui/outline.ts`'s `topSourceLine` for the current-section highlight. Hiding it
outright would mean disabling both rather than simply leaving them accurate.
`inert` is the native attribute for the actual requirement — out of the tab
order, no pointer events, absent from the accessibility tree, layout untouched.
Without it, a Narrator user in this mode would be read an entire document they
can neither see nor reach, which is a defect SPEC §10 would count.

**One `viewMode` decides everything; there are no independent flags.** The
alternative considered was a pair of booleans — scroll sync off, editor off —
which is appealing because `syncScroll` is already a store field gated in three
places, so half of it exists. It was rejected because two independent booleans
can express states that are not modes: sync enabled with no pane to sync to,
and editor hidden with sync still driving it. The legal combinations are fewer
than the expressible ones, and every reader would have to know which pairs are
real. Effective sync is derived: `setting && viewMode === 'split'`. This project
has already shipped one enum whose three values rendered as two, and the check
in H.4b exists to stop a dropdown offering a mode wired to nothing; the same
mistake in a different shape is not worth making twice.

**The outline is handed its line number rather than fetching it.** In this mode
the current-section highlight should follow the *preview's* scroll position, and
the mapping for that already exists — `preview/scrollsync.ts`'s `lineForOffset`,
which the preview→editor sync direction has used since Checkpoint F. The obvious
implementation is for the outline to call it. That is forbidden by a constraint
recorded in `ui/outline.ts` itself: the preview is lazily loaded and the outline
is in the entry bundle, and Checkpoint F's measured result is that the whole
preview feature costs startup 1.03 kB. An import in that direction would pull
markdown-it and DOMPurify into the entry chunk and spend that win on a mode most
launches never enter. So the dependency runs the other way — the pane registers
a provider while it is mounted in this mode and withdraws it on `hide()`, and
the outline keeps its editor-based implementation as the default.

**No keyboard chord, deliberately.** Ctrl+Shift+P keeps meaning source↔split.
A three-way cycle on one chord makes the common toggle worse to serve a mode
whose use is occasional, and the spec asks for no chord here at all. The View
menu is the way in. Adding a chord later costs one line; taking one back costs
muscle memory.

#### 4.27a Two view-mode settings, and a two-slot memory

§4.27 shipped reading mode reachable only from the View menu, and deliberately
refused to let `editor.defaultViewMode` hold `"preview"` — a new document
opening in a view with no editor is a blank page nobody can type into.

**That refusal was the right guard on the wrong field.** The owner's objection
was that one setting was being asked two different questions: what a *new*
document opens in, and what a *file you double-clicked* opens in. They have
different right answers, and reading mode is only dangerous for the first.

Three fields now, settings version 3:

| | accepts | default |
|---|---|---|
| `editor.defaultViewMode` | `source`, `split`, `last` | `last` |
| `editor.openedViewMode` | those plus `preview` | `preview` |
| `editor.recentViewModes` | the last two *distinct* modes | `[]` |

**`"last"` is safe for new documents because the history is two long and
deduplicated.** Deduplicating means the two entries can never be equal, so at
most one can be `preview`, so there is always a non-reading mode behind it to
fall back to. One remembered mode would have made `"last"` unusable the moment
the reader closed a document in reading mode. The length is a correctness
requirement, not a nicety, and `resolveViewMode` is where the rule lives.

**Every route to an existing document consults `openedViewMode`** — a
double-click, "Open with", a path on the command line, Ctrl+O, File > Open,
dropping a file on the window, and Ctrl+Shift+T.

The first design applied it to the launch case only, on the reasoning that
Ctrl+O happens while you are already working and landing in a view you cannot
type into would be a surprise there. **The owner asked for it to cover Ctrl+O
too, and that is the better answer** — not only because it is what they want, but
because "what an existing document opens in" is one question with one answer, and
the route it arrived by is not part of it. The narrower version needed a
launch-specific code path that matched opened documents by path; widening it
deleted that path and left a single line in `openDocumentInNewTab`, which every
route already goes through.

That widening exposed a real gap. `documentops.ts` is in the entry bundle and
**cannot import the preview**, which is the lazy chunk — so a mode with a pane
arriving from there had nothing to mount it, and the store subscription returned
early on a null handle. The document carried the right mode and showed nothing.
The subscription now mounts on demand, caching the *promise* rather than the
handle so two callers racing the first import cannot mount two panes. It stays
synchronous when the handle already exists: going through the promise
unconditionally made every tab switch into split show the pane a microtask late,
which an existing test caught.

**The migration is a meaning change, not a moved default.** Through v2,
`defaultViewMode` was *memory* — the preview toggle overwrote it on every use, so
its value recorded where the user last happened to be. Left alone, every existing
file would have had that accident promoted to a deliberate choice: someone who
last had the preview open would find every new document forced into split
forever. So v3 moves the old value into `recentViewModes` and sets the preference
to `"last"`, which reproduces exactly the behaviour they already had. The cost is
that a user who *did* choose it from the dialog loses that choice — accepted, the
same trade the v2 migration made, and the setting is one dropdown away.

The toggles now write `recentViewModes` rather than `defaultViewMode`. They had
to: once a person can choose the preference, a toggle writing to it is a setting
that refuses to stay set.

#### 4.27b The outline's current-section offset is one line, not a share of the viewport

Reported twice, and the second report is why the unit matters.

First: a section only highlighted once its heading was scrolled to the very top,
so following along while reading meant landing pixel-perfect on each one.
Measuring at the top edge is what a *mapping* does; it is not what a reader means
by "the section I am in".

That was fixed with a quarter of the viewport height, and **the fix was worse
than the bug**. A fraction of the viewport scales with the window rather than the
text, so on a maximised window it spanned hundreds of pixels and skipped every
section shorter than that — the heading plainly on screen while the outline had
already moved past it. Reverted.

The offset is now one line, taken from `EditorView.defaultLineHeight` in the
editor and the pane's computed `line-height` in the preview, so it follows the
font settings rather than being a magic pixel count. A line is enough to end the
pixel-perfect hunt and **cannot swallow a section, because no section is shorter
than one line.**

A side effect worth recording: the viewport-fraction version was invisible to the
test suite, because jsdom reports `clientHeight` as `0`. `defaultLineHeight` is
not zero there, so the one-line version has a real test that fails when the
offset is removed. The better-behaved design was also the testable one.

`goTo` now pins the highlight for one frame after a click. At any non-zero offset
the derived answer for a section with no body — a `###` directly under a `##` —
is the *next* heading, which is Checkpoint G.3b's old defect arriving by a new
route.

### 4.28 Live preview's thumbnails and table alignment stop short of SPEC §7.1

§7.1 lists seven cases to "handle explicitly". Six are handled as written.
Three details of the last two are not, each on purpose.

**A remote image stays as markdown; it does not become a thumbnail or a
placeholder.** §7.1 says images render as inline thumbnails, and design §3
says remote images are never fetched — SPEC §2.1's zero-network constraint
beating SPEC §6.7's opt-in loading. The two cannot both be satisfied, and the
network rule is the older and the stronger. That leaves the choice of what to
draw instead, and the answer differs from the reading view's: the pane replaces
the markdown, so it owes the reader a dashed card in its place; the editor has
not replaced anything, and `![alt](https://example.com/p.png)` shown as itself
is both more honest and more useful — the URL is the thing worth seeing, and it
stays selectable. The same applies to a local image in a document that has never
been saved, which has no folder to resolve against.

A local path that *is* resolvable but missing does get the dashed card, because
by then the markdown has already been replaced and there is nothing else to show.
It reuses `preview.css`'s `.preview-image-placeholder`, so the two views cannot
drift.

**Thumbnails are capped at 320px tall. Reading view caps only width.** A picture
taller than the editor pushes the rest of the document off screen while you are
trying to write it. Reading view has no cursor to keep in sight and so needs no
cap; the editor does, and "thumbnail" is §7.1's own word for it.

**Table columns are aligned; cell text is not.** §7.1 asks for tables to "align
columns visually", and that is what padding to a common width achieves. Honouring
`:--:` and `--:` to centre or right-align the text inside a cell is a second
feature, and one the reading view cannot do either: `render.ts:90` forbids the
`style` attribute markdown-it emits for it. Recorded here rather than left as a
silent omission, because it is the first thing anyone will look for.

**Anything whose markers straddle a line break stays as markdown.** Not a
preference: CodeMirror forbids a `ViewPlugin` from producing a replacement that
crosses a line break, and throws rather than ignoring one. Two things in
markdown can ask for it — an image whose alt text wraps, and a link whose title
CommonMark allows onto the next line — so both decline. The alternative for the
link, hiding its brackets but not its destination, would render
`t/url "Title"`: worse than the markdown it replaced.

Alignment is **padding, never hiding**, which is why it has no reveal rule. The
text on screen is the text in the document plus space before each `|`, so typing
in a cell widens its column and every row follows. A table that jumped out of
alignment the moment the caret entered it would be worse than one that never
aligned.

#### 4.28a The 5,000-line performance target, measured

§7.1 asks for "no perceptible input lag in a 5,000-line document". Measured in
`harness/livepreview.html`, which has both an editor with live preview on and the
same editor with it off — the second is what makes the first mean anything.

A keystroke in the middle of a 5,000-line markdown document, forty samples,
median, one panel loaded at a time and the order alternated so the JIT warm-up
does not land on the same side twice:

| | median per keystroke |
|---|---|
| live preview off | ~10 ms |
| live preview on | ~12.5 ms |

**Live preview costs about 2.5 ms**, inside a 16 ms frame with the base editor's
own cost included. No work was needed, which is what K.1's viewport limit was for;
this is the checkpoint where "probably nothing to do" stopped being a claim. The
numbers are from a Vite dev build in a VM, so the shipped build is faster, and
the harness forces a synchronous `view.measure()` that the real editor defers.

**One case is slow, and it is slow without live preview too.** A single table of
5,000 rows costs 70–105 ms per keystroke with the feature off and 110–130 ms with
it on. The base editor is already past the point of usability there, so a guard
inside live preview would be treating 20 ms of a 105 ms problem — and the only
guard available (stop aligning above some row count) trades a measurable delay for
a silent behaviour change. Recorded, not fixed.

### 4.29 Math is rendered past the sanitiser, not through it

SPEC §7.2 asks for KaTeX. `render.ts:92` forbids the `style` attribute. KaTeX's
HTML output carries its geometry — struts, vlists, vertical-align — in exactly
that attribute, so math routed through the sanitiser does not fail: it renders,
wrongly, and looks like a KaTeX bug.

**So it is not routed through it.** `rules/math.ts` emits a placeholder that
survives sanitisation untouched, holding the expression as its own *text*:

    <span class="preview-math">E = mc^2</span>

and `preview/math.ts` fills that in once the pane's HTML is already in the DOM —
`pane.ts` calls `renderMathIn(pane)` on the line after `pane.innerHTML = html`.

**Three alternatives, each rejected for a reason worth keeping.**

*Relax `FORBID_ATTR` globally.* Then a document's own raw
`<div style="position:fixed;inset:0">` applies too. That is defacement inside the
pane rather than code execution, but it is a real reduction for every document
that never asked for it — and `render.ts:119` warns that any config change here
also disturbs the default that drops HTML comments, which SPEC §6.8 depends on.

*Allow `style` only under `.katex`.* Forgeable: a document can write
`<span class="katex">` in its own raw HTML and inherit the exemption.

*Use KaTeX's `output: 'mathml'`, which emits no inline styles at all.* This
works and is far smaller, and it remains the fallback if bundle size ever
becomes the binding constraint. It was not chosen because it hands typesetting
to the browser's MathML implementation, which is the thing KaTeX exists to do
better.

**What the placeholder buys beyond the sanitiser.** The fallback is free: until
the KaTeX chunk arrives — or if it never does — what is on screen is the LaTeX
source rather than a blank. And Mermaid (L.2) needs this shape regardless, being
asynchronous even once loaded, so the two features share one mechanism instead
of one needing a config relaxation and the other a post-pass anyway.

**Where the trust boundary actually moved.** DOMPurify is there to distrust the
*document's HTML*. What is inserted here is not that: it is KaTeX's rendering of
the document's *text*, and KaTeX escapes its own input. That argument is only as
good as two options staying true, so both are passed explicitly and asserted in
`math.test.ts` rather than assumed — `trust: false` (no `\href`, no live links)
and strict mode left at its default (no `\htmlClass`). Both happen to be KaTeX
0.18's defaults; a default is not a promise, and a version bump is exactly how
one stops being true.

`math.test.ts` also pins the general case structurally — no anchors, images,
scripts, `on*` handlers or URL-bearing attributes out of hostile input — rather
than by string matching. The first version matched strings and failed for the
wrong reason: KaTeX echoes the LaTeX source into its `<annotation>` element, so
`javascript:` and ` onerror=` are genuinely present in the output, as escaped
text, inert. A string match cannot tell that from a live attribute.

#### 4.29a Three things KaTeX does that needed working around

**`throwOnError` defaults to `true`.** `pane.ts` catches a renderer exception by
replacing the whole pane with an error card, so a half-typed `\frac{1}{` would
blank the document around it on every keystroke. It is passed as `false`, and
KaTeX then renders the offending source in place instead.

**The error colour is written inline, from JavaScript.** There is no
`.katex-error` rule in `katex.min.css` at all — KaTeX sets
`style="color:#cc0000"` on the element, which beats every selector in the
cascade. That red is fixed in both themes and measures about 3.4:1 on the dark
pane, below AA for text, in the one place the reader most needs to read it. So
`preview.css` overrides it with `!important` and `--syn-code-invalid`, the token
`.preview-error` already uses.

**Twenty faces ship three times.** KaTeX's stylesheet lists woff2, woff and ttf
for each face, and Vite emits every file the CSS references: 256 kB of woff2
against **817 kB of woff and ttf that WebView2 will never request**, Chromium
having read woff2 since version 36 and WebKitGTK since 2015. A ten-line Vite
plugin (`katexWoff2Only`, `enforce: 'pre'`) drops the fallback entries from the
`src` lists, which is what stops the files being emitted. Measured: `dist` fell
from 3.22 MB to 2.40 MB.

`enforce: 'pre'` is load-bearing rather than tidy — Vite's own `vite:css` plugin
resolves `url()` references and registers the assets to emit, so a transform
running after it is editing a string whose side effects have already happened.
Without it the files were still emitted.

**One cost accepted.** `vite.config.ts` sets `cssCodeSplit: false`, so every
stylesheet lands in one file regardless of where it is imported — KaTeX's 24 kB
of CSS is in the entry stylesheet for every document, math or not. The *fonts*
stay lazy on their own, because a browser fetches a `@font-face` file only when
a rule using it matches something. The JavaScript is genuinely lazy: `katex` is
its own 262 kB chunk and the entry bundle did not move.

#### 4.29b Mermaid is asynchronous, which changes the shape of everything

KaTeX hands back a string. **Mermaid does not, and cannot**: it measures
laid-out text to size its nodes, so `mermaid.render` returns a promise by
design. The placeholder mechanism §4.29 established is shared, but three things
fall out of the asynchrony that math needed none of.

**A cache keyed on theme and source.** `pane.ts` replaces the whole pane's HTML
on a 150 ms debounce, so without one, every keystroke anywhere in a document
re-runs Mermaid on every diagram in it. The cache is read *synchronously* before
the pass yields, so everything already drawn is back on screen in the same turn
the pane rebuilt — no flicker, no call. Theme is part of the key rather than a
reason to clear it: Mermaid bakes its colours into the SVG, so the same diagram
in the other theme is a different rendering rather than a stale one, and
flipping back is free. Measured in the harness: three redraws of an unchanged
document hold the cache at three entries; a flip to dark takes it to six; a flip
back adds nothing.

**`isConnected` before writing.** A render that started two keystrokes ago
finishes against a pane that has since been rebuilt. Checking the element is
still attached is both simpler and stricter than the generation counter the
brief planned for.

**Errors caught per diagram.** `pane.ts` answers a thrown renderer by replacing
the whole pane with an error card, and a diagram is mistyped for most of the
time it is being written. A failure renders in place — message, and the source
that produced it — and is deliberately *not* cached, because the next keystroke
is usually the one that fixes it.

**A theme subscription, which is new.** Diagrams are the first thing in the pane
that does not follow the theme on its own: everything else is CSS variables that
restyle in place. Mermaid's colours are in the generated SVG, so a light/dark
flip is a re-render rather than a restyle. `pane.test.ts` pins the count of
released subscriptions, so it went from two to three deliberately.

#### 4.29c Three things Mermaid does that needed working around

**`securityLevel: 'strict'` was not enough.** Measured in the harness: a node
label of `<img src=x onerror=alert(1)>` came through as a **live `<img>`** with
the handler stripped but the tag and `src` intact, rendered into a
`<foreignObject>`. Not an execution hole — the handler was gone, and the CSP's
`img-src 'self'` would refuse a remote source — but a document should not be
able to put an image into the pane through a diagram label at all.

`htmlLabels: false` renders labels as SVG `<text>` instead, which removes the
surface rather than trusting a sanitiser to keep emptying it. After it:
`<foreignObject>` count 0, `<img>` count 0, and the hostile markup renders as
visible inert text — which is right, because the document did say that.

**It leaks DOM on a failed render.** Mermaid appends scratch elements to
`document.body` while measuring and does not remove them when the render throws.
Measured: three renders of a document with one broken diagram left six nodes
behind, a `<div id="d…">` and an `<svg>` per failure. At one failure per
keystroke while a diagram is being written, that is a leak worth a three-line
sweep.

**It cannot be tested in jsdom at all.** `mermaid.render` calls `getBBox`, which
jsdom does not implement, so it throws before producing anything.
`diagrams.test.ts` stubs the module and covers the machinery — placeholder,
cache, connected check, failure path — and `harness/diagrams.html` is the only
place a real diagram is ever drawn. The gap is larger than anywhere else in this
codebase and is stated at the top of both files.

#### 4.29d What Mermaid costs

| | before L | after L.2 |
|---|---|---|
| Binary | 12.71 MB | **18.14 MB** (budget 25 MB, 73%) |
| Cold start, median | 46 ms | **45.7 ms** (budget 500 ms) |
| `dist` | 2.40 MB | 7.54 MB |
| JS chunks | ~20 | 178 |

**+5.43 MB of binary for zero cold-start cost**, which is the whole point of the
lazy split and is what SPEC §7.2 asks to be verified rather than assumed.
Mermaid 12 code-splits every diagram type, so a document with a flowchart never
loads the 1.47 MB ELK layout engine, the 687 kB Cynefin renderer or the 443 kB
of cytoscape — but all 178 chunks are embedded in the executable, so the binary
pays for the ones nobody uses.

`import('mermaid')` already resolves to `mermaid.core.mjs`; there is no cheaper
entry point to switch to. The lever, if the binary ever needs it back, is
stubbing the exotic diagram types out of the module graph — not a different
build of Mermaid.

#### 4.29e Two gaps in the scroll-sync map, found by being asked

Both rules write their own HTML string, and **markdown-it renders a token's
attributes only for tokens it renders itself**. `rules/sourceline.ts` stamps
`data-source-line` on every block token with a `map`; a renderer that builds its
own markup drops it unless it copies it across.

`rules/mermaid.ts` copied it. `rules/math.ts` did not, and **shipped every `$$`
block as a hole in the scroll-sync map** -- a tall hole, in exactly the place the
tallest blocks are. Both now share `sourceLineAttr`, exported from the file that
owns the attribute so the next such rule has something to reach for rather than
a precedent to miss.

**And a diagram changes height after it is measured.** The pane measures anchors
lazily, on the first scroll that needs them, and invalidates them on a render, a
divider drag, a window resize, an editor reflow, and an `<img>` firing `load`.
Inserting an `<svg>` fires nothing at all, so a diagram drawn for the first time
-- hundreds of milliseconds after the render that created it, turning two lines
of placeholder text into a picture -- left the mapping describing content that
had moved. Opening a document with a diagram and scrolling straight away kept
that mapping until the next keystroke. `renderDiagramsIn`'s promise settling is
the only signal available, so `pane.ts` invalidates on it.

Neither was caught by anything. Both were found by the owner asking whether the
checkpoint was actually finished, which is the honest record of how: the tests
that cover them now were written after the question, not before it.

#### 4.29f An unterminated `$$` stops at a blank line

The block rule refuses an unclosed `$$`, handing the delimiter back to the
paragraph rule — which is the state a display equation is in for the whole time
it is being typed. But "unclosed" was being decided by scanning for the next
`$$` **anywhere in the document**, and a document that already contains
equations always has one.

Measured on a nine-section demonstration file: one stray `$$` in section 2 ran
all the way to section 8, swallowing seven diagrams, eight code fences and six
headings into a single display block. The tests missed it because their
documents were short enough to contain no second `$$` — true of a fixture,
never true of a document someone is actually writing.

The search now stops at a blank line. Display math has no use for one inside it
(`\begin{aligned}` and friends are newline-separated, not
paragraph-separated), so this costs nothing and bounds the damage of a
half-written equation to the paragraph being written.

**Found by building the file meant to demonstrate the checkpoint**, which is
worth recording as a technique: the fixture parsed to one diagram where it
should have had seven, and that count was the whole diagnosis.

### 4.30 Changes on disk: what SPEC §7.4 leaves unsaid

§7.4 says to watch open files, reload a clean buffer silently, and show a
non-blocking "Reload / Keep mine / Compare" bar over a dirty one. Five things it
does not say had to be decided.

**Saving over a change asks first.** Ctrl+S on a document whose file changed on
disk prompts *Overwrite / Cancel*, with Cancel the default. The bar does not
block, which makes it easy never to look at, and saving out of habit after a
`git pull` is exactly the loss §7.4 exists to prevent. Every save route —
Ctrl+S, the close prompt, the quit prompt — goes through the one function that
asks (`saveDocument`). **Autosave skips** such a document instead, because a
dialog on a timer is worse than the problem.

**A deleted file is a state, not an event.** The tab counts as unsaved, the bar
says the file is gone, and saving recreates it without asking. Autosave does
not, since SPEC §3.2 forbids it creating files. Ignoring deletion would leave a
clean-looking tab over text that exists nowhere else.

**Keep mine adopts the disk version as the saved state**, so "unsaved" keeps
meaning "differs from the file", and the next save overwrites deliberately.
**Reload is undoable**, silent or not, and always its own undo step: CodeMirror
folds edits less than half a second apart into one, which made a Reload clicked
just after typing undo together with the typing it had discarded.

**Directories are watched, not files**, because a watch on a file is lost the
first time anything replaces it by rename — which is how Hashpad itself saves.
**Content decides what counts as a change**, not timestamps or a time window
after our own writes: Go remembers a hash of what it last wrote or reported, so
its own saves and touches that change nothing are silent by construction. The
frontend makes the final comparison against what it believes is on disk, so Go
reporting too much is harmless and reporting too little is the bug; `ReadFile`
deliberately records nothing for that reason.

**Compare** came later: §4.40.

*Rejected:* checking open files when the window regains focus instead of using
fsnotify. No dependency, and it covers a `git pull` in a terminal, but it misses
every change made while Hashpad keeps focus — a sync client, a build step, a
tool editing the file being read in reading view.

**Known limits.** A change in the few milliseconds between reading a file and
watching it is missed. A *folder* moved or recycled out from under an open file
stops reporting, and the file is not flagged deleted. Matching paths on Windows
lower-cases them, which is close to NTFS's case folding but not identical. An
external write landing while a save is in flight ends with whichever rename was
last — inherent to two programs writing one file.

### 4.31 Reading view has line numbers

SPEC §6.13's `showLineNumbers` is an editor setting, and reading view (§4.27)
has no editor, so it showed none. Asked for by the owner. The same setting now
drives both: on, reading view gets a column of numbers down its left edge.

**Each number is the source line a block starts on**, not every line. A
paragraph written over lines 12–15 shows 12; a table shows its header row's
line and each body row's. Numbering every source line would need a map from
rendered text back to individual lines, which a rendered page does not have —
reflowed prose has no line breaks where the source had them.

**Drawn in CSS from an attribute the renderer stamps**, not by a script
measuring the page. `rules/sourceline.ts` already stamps every block with
`data-source-line` for scroll sync; it now adds `data-line-number` to the
*first* block on each line only, because a list, its first item and that
item's paragraph all start on the same line and would print one number three
times over itself. A `::before` positioned against the pane draws it, so the
column follows reflow, images loading and diagrams arriving without any code
having to notice.

**Tables number through their first cell.** Drawn from a row, the number
became a table cell of its own and pushed the row sideways; drawn from the
table, it landed on top of the first body row's number. Both were seen in a
browser before the rule existed.

**A copy of the editor's gutter, value for value.** The first version chose its
own colour, size and position, and the owner reported it looking nothing like
the line numbers in every other mode. The gutter's colours were CodeMirror's
base-theme constants, which nothing outside the editor could use; they are now
tokens in variables.css (`--gutter-bg`, `--gutter-fg`, `--gutter-border`, at
CodeMirror's own values, so the editor looks as it did), read by both. The width
is the editor's gutter, measured after each CodeMirror layout pass and published
as `--editor-gutter-width` — CodeMirror sizes it to the document's line count in
the editor's font, which CSS cannot work out. The number box is CodeMirror's:
the same padding, font, size and line height. Measured on the built exe, the
two columns match pixel for pixel: strip colour and width, digit colour, where
the digits end, and where the text starts.

**Reading view only.** Split already has the editor's own numbers beside the
preview.

### 4.32 View > Editor

SPEC §6.6's view modes were reachable as toggles: Preview, Reading View and
Live Preview each switched themselves on and off. From reading view, the only
way back to the editor was Preview — which goes to split — and then Preview
again. Reported by the owner.

**Editor** now sits directly above Preview and goes straight to the editor in
whichever mode the document was last in, source or live. It is ticked whenever
no preview is showing, so exactly one of Editor, Preview and Reading View is
always ticked. They stay checkmarks rather than becoming a radio group, because
Preview and Reading View still toggle — choosing the ticked one goes back to the
editor — and a radio item does not behave that way. Choosing Editor while it is
showing does nothing.

It is also what Preview and Reading View do when toggled off, so "back to the
editor" has one implementation.

**Changed after 0.7.0, at the owner's request:** Editor means the plain editor.
It was ticked in live preview too, since live preview has no pane, and choosing
it there did nothing for the same reason. It is now ticked only in source mode,
and choosing it switches any mode — live preview included — to source. Turning
Preview or Reading View off still returns to the editor mode the document was
last in.

### 4.33 Export: what SPEC §7.3 leaves unsaid

§7.3 asks for HTML, PDF through the print dialog, plain text, and rich text on
the clipboard. What it leaves open, and the one place this departs from it:

**One renderer.** Every export is built by `export/build.ts` through the
preview's own pipeline — `renderMarkdown`, then KaTeX, then Mermaid — into an
off-screen copy of the pane, so an export cannot disagree with the preview. It
resolves only once **code grammars, math and diagrams have all finished**: the
pane can show a plain fence or LaTeX source for a moment, but a file written at
that moment keeps it. The copy is laid out rather than `display: none`, because
Mermaid measures text.

**Always light** (owner's call), whatever the app's theme. The light token block
also answers to `.theme-light`, which the export copy carries; diagrams are drawn
in Mermaid's light theme. Mermaid's theme is global, so diagram drawing is now
serialised — a dark pane and a light export drawing at once would otherwise swap
colours.

**Internet images are not embedded — the deviation.** §7.3 says images are
base64-embedded; embedding an internet image means fetching it, which §2.1 and
design §3 rule out. Fetching after a prompt was offered and declined by the
owner. Instead: HTML export keeps them as `<img src="https://…">` for the
reader's browser to load, and printing a document that has any asks whether to
print here (placeholders) or open it in the browser, which loads them and prints
from there. Local images are embedded as data URIs; one that cannot be read loses
its address rather than carry the document's folder into the file.

**The browser route writes a temporary page** — the one file Hashpad writes
without a save dialog — and deletes it when Hashpad closes. A crash leaves it in
`%TEMP%`.

**Links now open outside the app's job.** `platform.ConfineChildProcesses` puts
Hashpad in a kill-on-close job, and Wails' `BrowserOpenURL` starts the browser
from inside it: a browser Hashpad started closed when Hashpad did. The job now
allows breakaway, and `OpenExternal` starts the shell's handler (rundll32's
`FileProtocolHandler`) with `CREATE_BREAKAWAY_FROM_JOB`; WebView2 does not ask
for breakaway, so its tree stays confined. Measured: a child started this way is
outside the job, one started without the flag is inside it, and the WebView2
process count after closing is unchanged. Preview links and the About link use
the same route, through `OpenURL`, which accepts only web and mail addresses —
the handler would open a local program as readily.

**"Print or Save as PDF…", not "Export as PDF".** What opened was the system print
dialog, its PDF printer the PDF; since Checkpoint M.2 it is Hashpad's print view
(§4.34), with that dialog as the fallback. Print shows only the document: everything
else on the page is hidden with `!important`, because `#app`'s ID selector
otherwise wins and the whole app printed. Backgrounds are kept
(`print-color-adjust: exact`) — a highlight is nothing but its background — and
the page title becomes the document's name while printing, which is what
Chromium's own Save as PDF suggests as the file name.

**The exported HTML carries its own CSP** (no scripts, images from anywhere,
styles and fonts inline): nothing in it can run, and the policy makes that true
for anyone who opens it. The syntax colours have to be asked for — CodeMirror
generates them at runtime and they live in no stylesheet file.

**Plain text** is walked from the untypeset render, so math and diagrams are
their source. Headings and paragraphs are plain lines; lists are indented two
spaces per level; quotes, code, display math and diagrams four; tables are padded
into columns; links become `text (address)` and images `[image: alt]`. UTF-8, in
the document's own line ending.

**Copy as Rich Text** copies the editor's selection, or the whole document when
there is none (owner's call); reading view always copies the whole document,
since a plain Ctrl+C on the preview already copies formatted. A paste keeps
inline styles and drops stylesheets, so table borders, the code font and the
quote's rule are written onto the elements from the light copy's computed style
— which also keeps every colour in variables.css. Math goes as MathML, which
Word turns into equations; diagrams as PNG on the light background, because word
processors do not take inline SVG and a transparent picture loses its lines on a
dark page. The copy event is caught before CodeMirror's own handler, and a copy
the clipboard refuses is reported.

**Known limits.** Pasting into Word, LibreOffice or Docs cannot be tried in this
VM; what reaches the clipboard was verified, the paste is the owner's check. The
print dialog's headers and footers (date, title, the app's own address) are its
setting — superseded by the print view (§4.34), which leaves that dialog as the
fallback. Table columns in plain text are padded by character count, so wide
characters misalign. A pasted diagram is a picture at twice its on-screen size.

### 4.34 The print view

Checkpoint M.2. File > Print opened the engine's own print preview, which clipped
Hashpad's title bar, offered the date, title, address and page numbers as one
switch, and printed "wails.localhost" on every page. The owner asked for a preview
that belongs to Hashpad, the three marks switched separately, numbering that
starts on any page and first shows on any page, no address ever, and changes
that show at once at any length.

**What it is.** Ctrl+P opens a view over the whole window: Title, Date and time,
Page numbers; Start counting on page and Show numbers from page ("start counting
on page 2" makes page 2 number 1 — owner's reading); A4 or Letter, portrait or
landscape; Close, Print…, Save PDF…. The pages are on the right, drawn by
pdf.js, with "Page N of M". A saved PDF closes the view, back to the document,
as the other exports do (owner's call); a cancelled save stays. Print… goes back
too once Windows' dialog closes — Print or Cancel alike, because the engine's
call returns when the dialog closes (after the page has printed) and says
nothing about which button was pressed. Margins and scale are gone (fixed 20 mm top and
bottom, 16 mm sides, 100%); Windows' print dialog keeps its own for paper. The
switches, paper and orientation are remembered in a `print` settings group; the
two numbering fields reset to 1, since they belong to one document. Documents
with internet images still get §4.33's question first.

**Why the marks are drawn, not printed.** The engine (`PrintToPdf`) takes about
0.6 s plus 7–8 ms a page, nearly all of it laying out the whole document; a
spike that re-made the PDF on every change took 1.0 s at 5 pages, 3.0 s at 344
and 8.7 s at 1,032. Asking for the first ten pages only still took 4.9 s at
1,032, because the page breaks need the whole layout. So the engine makes a
**preview PDF** without title, date or numbers — once on opening, again only
when paper or orientation moves the page breaks — and Hashpad draws the three
marks over the pages in view. A switch or a number rewrites the marks of the few
drawn pages: under 0.1 s at every length.

**The final PDF** is the same layout plus CSS page-margin boxes (date top left,
title top right, number bottom right, 9 pt Segoe UI, grey). The margins are the
same in both, so the page breaks are identical. Numbers that start anywhere come
from a generated `@counter-style` with exactly one label per page, mapping each
page's position to its label or to an invisible one; at 1,032 pages, counting
from page 2 and showing from page 3, page 501 reads 500 and the last 1031.
**It is made only for Save, while Save's dialog is up.** The brief had it made
in the background a second after each change; on the real exe that froze the
view about 5 ms a page (4–6 s at 1,032), because the engine lays a PDF out on
the page's own thread. Made beside the dialog, which opens in 0.5 s, the freeze
falls where nobody is looking. **Print…** needs no PDF: it writes the final page
CSS and opens Windows' dialog, which prints from it — Hashpad's marks, no
address (checked through Microsoft Print to PDF).

**The drawn layer cannot drift from the PDF in Hashpad's code:** both read one
set of values (`printpage.ts`: margins, font, size, colour, which box holds
what). Against the engine, measured with the page-list harness drawing the
view's own marks over a real final PDF: every mark within 0.7 pt of the PDF's
text on A4 portrait, A4 landscape and Letter.

**Facts the engine taught.** It ignores CSS `size`: paper is set on its print
settings (page width and height in inches; landscape swaps them). It keeps CSS
`@page` margins. Without `@page { background: #fff }` the margins print in the
dark theme's colour. go-webview2 passes the page width by pointer where the COM
method takes a double by value, so Hashpad's bridge passes the bits in the
argument slot the callee reads.

**The hidden copy leaves the screen's layout while the view is open.** It is the
same `buildExport` copy as §4.33, laid out off-screen; with it laid out, every
frame of the view cost 60–68 ms at 1,032 pages, even idle. The engine prints in
print media, so a screen-only `display: none` hides it from nobody but the
screen: frames are 17 ms. It is laid out again for the moment wide math is
fitted, and on closing.

**Wide content prints whole** — for the view and the fallback alike, and a bug
in §4.33's print too: what passed a scrollbar was missing from the PDF. Code
wraps; a display equation wider than the paper's printable width shrinks by
font size to fit. And every export now waits for the fonts its text needs: math
printed blank when no equation had been shown on screen first.

**The bridge reaches past Wails.** The engine object sits in two private Wails
fields, read by reflection; four COM calls on it are Hashpad's own (about 250
lines), because go-webview2's ready-made ones crash at start. Wails' `Invoke`
reports when it could not reach the UI thread, and the bridge fails instead of
waiting forever. The fields live in a Wails `internal` package Go will not let
Hashpad import, so a test reads that file from the pinned Wails source and stops
the build if the fields or `Invoke` change. At run time a missing field, an
engine too old for the calls, or any platform but Windows sends File > Print to
the engine's own preview as before; a failure inside the view offers it too.

**Temp files.** The two PDFs live in a folder named per process under `%TEMP%`,
served only at `/__hashpad/print/…` and only those two names. The folder goes
when the view closes and at shutdown; one left by a crash is swept at the next
start. A second Hashpad exits before its start-up runs, so the sweep cannot
reach a live session's folder.

**Measured on the real exe:** opening takes about 1 s at 5 pages and 6–12 s at
1,032; a click shows in under 0.1 s at every length. pdf.js costs 1.7 MB of exe
(20.0 MB in all, against the 25 MB budget).

**Known limits.** Changing paper or orientation re-makes the preview: seconds at
1,000 pages, with "Updating…" over the old pages. A Save finished faster than the
engine makes the PDF waits with "Making the PDF…". WebView2's developer tools
cannot be reached in a built Hashpad: go-webview2's own loader ignores
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`, so the frame costs above were measured
by the page itself (long-animation-frame entries and frame gaps) in a throwaway
build.

### 4.35 Reopening the last tabs, and Open Recent

Checkpoint O, at the owner's request; SPEC has neither. Every start used to be
one Untitled tab or the double-clicked file, and the only history was Reopen
Closed Tab, lost when Hashpad closed.

**What the owner decided.** Hashpad reopens the files that were open when it
last closed, in order, with the same tab active. On by default; Settings →
Files → "Reopen last tabs on start" turns it off. A file double-clicked while
Hashpad is closed joins the reopened tabs as the active one when the switch is
on, and opens alone when it is off. File → Open Recent ▸ is a submenu (owner's
choice over a list in the File menu) with the last ten files, newest first,
and Clear Recently Opened. A recent file that has gone is reported and dropped
from the list; a missing file is skipped quietly when the tabs are reopened.

**Paths only — the owner's condition.** Nothing here writes a document. The
open tabs are written as a list of paths whenever they change, a short moment
after the last change, so a crash or power cut still leaves the right list; a
document itself is written only by Save or autosave, as before. Unsaved
documents, the caret, the scroll position and each tab's view mode are not
restored.

**Stored in settings.json, with a rule (the owner's "gitignore for
settings").** A separate file was offered and declined. The list lives in a
`session` section, written last. It belongs to Hashpad's own tracking
(`internal/app/session.go`): `SaveSettings` — every settings change — and
`ResetSettings` keep the section that is on disk and ignore the frontend's
copy, so a settings change can never put back an older list, and Reset to
default leaves what was open alone.

**One lock, and an atomic write.** `SaveSettings` used to write the whole
struct with no lock. With tab changes writing too, a settings change and a tab
switch could each undo the other, so every writer now holds one mutex and does
read-modify-write under it (a test with forty concurrent writers fails without
it, five runs in five). And settings.json is now written through a temp file
and a rename, as documents are: written this often, a torn file — which loads
as all defaults — became likelier.

**The menu bar gained submenus.** An item can open a side list built as it
opens; it opens on hover, a click, Right, Enter or Space, and Left or Escape go
back to the parent item. A long folder beside an entry keeps its start and its
last two folders (`C:\…\Notes\2026`) — cut at the end, every entry read
`C:\Users\…` on the real exe — and hovering shows the whole path.

### 4.36 OLED black

Checkpoint P, at the owner's request; SPEC §6.12 has light and dark only. The
owner sees no problem with the existing contrast — this is a look, not a fix.

**A dark style, not a fourth theme (owner's choice).** Settings → Appearance →
"Dark style", under Theme: **Dark** (the default, unchanged) or **OLED black**.
It applies whenever Hashpad resolves to dark — Theme: Dark, or Follow system on
a dark Windows — which a fourth Theme entry could not have done for Follow
system. Light is untouched. The owner named the options; "Grey" is not one of
them. No View-menu entry: offered, not taken up.

**What turns black.** Every resting surface: the editor, the preview, the menu
bar, tab bar, toolbar, status bar and line-number gutter, and menus and dialogs
too, which keep their 1px border as their edge (a shadow does not show on
black). Hover `#1a1a1a` and pressed `#262626` stay grey, since a state that
changes nothing on screen is not a state; code blocks `#141414` still read as
blocks; a faint `#262626` line replaces the gutter's grey band. Every foreground
is Dark's, and only gains contrast on black — `codetheme.test.ts` measures the
code palette and the preview's dim text on the OLED surfaces as well.

**How.** `appearance.darkStyle` (`"dark"` | `"oled"`, default `"dark"`, so an
older file keeps its look). `applyDarkStyle` sets `<html data-dark-style>`, and
one block in variables.css, keyed on that *and* `data-theme='dark'`, overrides
eight surface tokens — no editor reconfigure, no re-render, the same as a theme
switch. It is applied at start before the theme, so the window background
handed to Wails (what Windows paints while resizing) is already black, and
re-synced on every change. Exports keep `.theme-light`, which redefines every
overridden token. A value that is neither name applies and shows as Dark.

**Found on the way: Reset never reopened Settings.** Reset to default closes the
dialog and builds a fresh one. A real `<dialog>`'s `close()` fires its `close`
event a task later, so the rebuild found the old dialog still in the DOM and
returned — Settings simply closed, on every reset since H.4. jsdom has no
`close()` and took a synchronous fallback, so every test passed. `closeSettings`
now runs its (idempotent) close handler at once in every environment.

**Touch-ups after the owner's first look.**

- *Pie charts.* Mermaid's dark theme outlines a pie in `#000` and colours
  slices 1 and 9 `#0b0000` and `#161722` (measured in the harness); on black
  the outline vanished and the first slice — usually the largest — read as a
  hole. OLED black now hands Mermaid four theme variables read from tokens in
  its own block (`--diagram-pie-stroke` `#cccccc`, Mermaid's dark text colour;
  `--diagram-pie-1` teal, `--diagram-pie-9` olive, hues the other ten lack).
  Dark has none of those tokens and keeps Mermaid's own pie; exports draw light
  and never read them. Mermaid bakes colours into its SVG, so the diagram cache
  is keyed on the variables too, and the preview re-renders when
  `data-dark-style` changes, as it does on a theme flip.
- *Scrollbar colour.* The native dark scrollbar is a `#2c2c2c` track and
  `#9f9f9f` thumb whatever is behind it — right on Dark's `#1a1a1a`, too light
  on black. OLED black sets `scrollbar-color` to the same steps up from its
  background: `#121212` and `#858585`. The native shape is kept.
- *The scrollbar's right edge (Dark too).* Windows 11 draws its border *over* a
  frameless window's outer device pixels — one at 100%, two at 150% — and at the
  right edge they were the scrollbar's: 5px of track left of the thumb, 3px
  right. `.workspace` and the print view are inset by `--window-border`, 1px,
  or 1.34px from 150% to 199% where 1px rounded down to one device pixel.
  Measured 5 and 5 afterwards at 150%.

### 4.37 Font dropdowns

Checkpoint P.2, at the owner's request: Settings → Editor → Font and Settings →
Appearance → Preview font were text fields, and the owner does not know font
names. Both are now dropdowns of the installed fonts.

**What is listed.** Go asks Windows (GDI's `EnumFontFamiliesExW`, through the
`golang.org/x/sys` already depended on) and keeps what text can use, all of it
answered by GDI (`platform/fonts_windows.go`): outline fonts only, since raster
and vector ones are flagged and WebView2 draws neither; fonts listed under a text
character set, since Wingdings, Webdings, Symbol and Marlett are listed only
under the symbol one; names shorter than the 31 characters GDI cuts them at; and
fonts with glyphs for "a" and "W", because icon fonts (Segoe MDL2 Assets, Segoe
Fluent Icons) look like text fonts in every other flag. Fixed pitch is GDI's
flag too. The frontend (`settings/fonts.ts`) folds each weight into its family
("Segoe UI Light" is Segoe UI) and drops names the setting cannot carry. On the
VM: 164 names from GDI, 134 usable, 86 listed — 12 monospaced, 74 other.

**The two lists.** The editor's puts monospaced fonts first, then the rest under "Other fonts" — the owner's choice of the two
offered, "for now". The preview's is one alphabetical list. A font that is not
installed stays selected, at the top, as "Name (not installed)" (an empty
setting shows "Default"), so opening Settings never changes anything by itself.
A pick applies at once, as typing did.

**Type-ahead, asked for by the owner, is the native control's.** With a dropdown
focused, open or closed, typing jumps to the matching font; verified on the exe.

**Nothing is measured in the page — the first version did, and it was a
regression.** It kept the fonts a canvas could draw, which meant loading every
installed font into the renderer: 1.35 s cold, spread over idle slices after
start, and about 35 MB of private memory for the rest of the session. The
release measurement for 0.7.0 caught it before the release: one empty document,
whole process tree, 153 MB for 0.6.0, 191 MB with the canvas, 157 MB without
the list at all. Asked of GDI instead: 155 MB, and about 0.3 s in Go, which
main.ts still starts after start so Settings finds the list ready. With no list
— Linux until its checkpoint, or any failure — both settings stay text fields.

### 4.38 Front matter in the editor, and what "Last used" means

Two owner reports after 0.7.0.

**Front matter.** The editor's markdown parser had no idea of it: the opening
`---` was a horizontal rule, and the lines up to the closing `---` a Setext
heading underlined by it. Live preview drew `title:`/`author:` as a heading,
showed the top `---` and hid the bottom one as the heading's underline; source
mode drew them as a heading too. The editor now parses a `FrontMatter` block
(`editor/frontmatter.ts`) by the reading view's rule, which became one shared
function, `frontMatterClose`, used by the reading view, the editor and the
outline — the outline had its own copy, under which an unclosed `---` on line 1
hid every heading. Live preview draws the reading view's card while the cursor
is elsewhere and the text while it is on any of its lines, the reveal rule
every mark follows; a click on the card puts the cursor in it. A file opens
with the cursor on line 1, so front matter starts out as text.

A block parser can see one line ahead, and the rule needs the closing fence
before it claims the opening one. The parser reads the document through
`BlockContext.input`, which `@lezer/markdown` has but does not type; the
front-matter tests fail if a release drops it.

**"Last used".** It resolved against the last view mode *switched to*, and
switching tabs did not count: with A in split and B switched to live last,
File > New from A opened in live, which read as the old default coming back. It
now starts from the document on screen and falls back through the history, past
reading view for a new document; opened files follow the same rule, so the two
dropdowns mean one thing. The blank start-up tab is passed over, so a
double-clicked file does not take its mode.

**Settings.** Word wrap and Line numbers left the settings dialog; both stay in
the View menu, which was already their main home.

### 4.39 Customizable keyboard shortcuts

Checkpoint Q, at the owner's request ("option to change macros for every
button", meaning keyboard shortcuts). Settings → Keyboard → Change… opens a
window listing every menu item and toolbar button — Heading as its six levels,
plus Replace, Find Next and Find Previous, which no menu shows — grouped like
the menus, with a search box. Open Recent is left out (it opens a list), and so
is the heading list's "Normal text" (a choice in a list, not a command).

**One notation, one function.** A shortcut is stored as the string the menus
show (`Ctrl+Shift+S`), and `shortcutFromEvent` (`settings/shortcuts.ts`) makes
that string from a key press. The window records with it and the editor runs
with it, so the two cannot disagree. Keys are named by position through
CodeMirror's own table (`w3c-keyname`, now declared rather than only pulled in):
Ctrl+Shift+8 is Ctrl+Shift+8 whether the layout puts `*` or `(` on it, and Š on
a Croatian keyboard shows as `[`. `=`, Shift+= and the numpad's `+` are all
Plus. Ctrl+Alt that types a character is AltGr typing, not a shortcut — the line
CodeMirror already drew, kept so Croatian AltGr+1 still types `~`.

**Only changes are stored**: `settings.json`'s `shortcuts` maps a command id to
its keys, `""` for none. An entry back at its default is dropped, so a default
changed in a later version reaches everyone who never touched it. Reset to
default empties it with the rest.

**The editor reads the table on every press.** The ~45 bindings became one
CodeMirror `any` binding at high precedence, so a change reaches every tab
without rebuilding any editor state. A bound key is always claimed, even when
its command declines (Ctrl+I in a code block does nothing rather than
`selectParentSyntax`), and so is a default key the user freed — cleared Bold
leaves Ctrl+B doing nothing instead of Chromium's own bold, and a freed Ctrl+P
never reaches WebView2's print-the-window. Undo and redo moved into the table;
zoom keeps its window listener so it still works in inputs and dialogs, and
reads the table too. F keys are now forwarded from outside the editor, since a
shortcut can be one.

**Rules the owner chose.** One shortcut per command: Find Next is F3 and Find
Previous Shift+F3, which freed Ctrl+G and Ctrl+Shift+G. A shortcut needs Ctrl
or Alt, or is an F key; Ctrl+A, C, X, V and Alt+F4 are refused with the reason.
A key another command has is offered with Replace (that command is left
without one) or Cancel; ↺ on a changed row goes through the same check, and
Reset all asks first. The arrows, Enter, Backspace, Delete, Tab indenting and
Esc stay fixed.

**Display.** Menus and toolbar tooltips look the keys up instead of carrying
text. The heading button shows Ctrl+1…6 only while all six are defaults, and the
horizontal rule's tooltip now reads Ctrl+Shift+Minus, like the menu's
Ctrl+Minus.

### 4.40 Compare

The third button SPEC §7.4 gives the bar over a file changed on disk. It opens a
window with the file as it is on disk on the left and the editor's text on the
right, what differs marked down to the word, both halves in one scroller, and
long unchanged stretches folded.

**Look only**, the owner's choice: no taking changes one by one and no typing.
The case is rare and Hashpad is not a code editor, so the answer stays Reload or
Keep mine for the whole file, both of which the window repeats. Close and Escape
answer nothing and leave the bar up.

**One colour on both sides**, the accent's own wash, not red and green: neither
version is the old one.

**The search for differences is bounded by time, not by size.** The library stops
looking past 500 changed characters and marks everything instead; 20 words
changed in a 120 kB document were enough to trip it. Given a second, it finds
them in 24 ms, and 400 changed lines among 20,000 in about 0.6 s. Two documents
with nothing in common take the second and are then marked whole, which is true.

**The window follows the file.** Changed again while it is open, it redraws;
deleted, or back to what it was, it closes, and the bar says which. When only the
encoding or the line endings differ it says so, since the two texts look the same.

The save prompt's Overwrite / Cancel has no Compare of its own: for the document
in view, the bar with its Compare is on screen whenever that prompt can appear.

### 4.41 Equations and diagrams in live preview

An equation or a mermaid diagram is the finished thing while the cursor is
elsewhere, and only its text while the cursor is on any line of it: the rule
every mark in live preview follows (owner's choice, over drawing it below the
text while you type). Mistakes show as they do in the reading view.

**One set of rules for what is math.** The editor's grammar had none, so
`$a_i + b_i$` was italics. `editor/math.ts` adds it, and asks the two functions
the preview's own parser uses (`inlineMathEnd`, `mathBlockOpening`) rather than
having an opinion. 25,000 random documents without tables (which the two parsers
already recognise slightly differently) were put through both; they differed
only where the next paragraph says they should.

**An unclosed `$$` is the exception.** The editor treats the lines under it as
unfinished math, unstyled, up to the next blank line; the reading view treats
them as text. The editor's parser keeps finished blocks when the text after them
changes, so it has to have read those lines as math already for the closing `$$`
to complete them. A mermaid fence left open is not drawn either, though the
reading view draws it: it runs to the end of the document, and would hide it.

**Drawn inside its first line, with its other lines hidden**, not as a block
widget. CodeMirror's up and down arrows step over block widgets, which would
leave no way in from the keyboard. It also keeps a bullet or a `>` the block
starts after. In a table an equation takes exactly the width of its source,
because columns are aligned by counting characters.

**The reading view's renderers, loaded on first use.** Start-up grew by 7 kB
(2 kB compressed); KaTeX and Mermaid stay in their own chunks. Diagrams carry
their colours in the picture, so a theme change draws them again.

**A picture arrives after the page is laid out**, so Ctrl+End could leave the
last line pushed off the screen by the diagrams above it. Each drawing checks
whether it alone moved the cursor out of view, and if so scrolls it back; a
scroll of the user's own is never undone.

**Not drawn:** an equation in a sentence that runs over a line break.

**A fix to both views.** A dollar that could not close an equation used to be
stepped over, so `$5 and $10, so $x$` became one long broken equation. It now
ends the search, and the prices stay prices.

### 4.42 What the audit before 0.8.0 changed

The whole code base was read once more before this release. The decisions worth
knowing later:

**Old text files become UTF-8** (owner's choice, over refusing them or keeping
the old encoding). A file that is not valid UTF-8 and has no byte order mark is
read with the system's Windows code page, and big-endian UTF-16 is read too. The
text then belongs to a UTF-8 document, and a message says so when the file is
opened. Keeping the old encoding would mean refusing every character it cannot
hold, in the middle of somebody's typing. On a Western system, bytes that mean
š, ž, Š or Ž are read as Windows-1250 instead of 1252: 1252 has those letters in
the same places, but a file that uses them is far more often Central European.
Anything else -- a zero byte, half a UTF-16 pair -- is refused as not text.

**Image addresses carry a key**, new at every launch. Raw HTML in a document
could otherwise write the app's own image address with any folder in it, and
`\\server\share` makes Windows introduce itself to that server. The
sanitiser cannot tell the two apart and the content policy has to allow the
address, so the address itself has to prove who wrote it.

**Reading view is read-only** (owner's choice, over switching to the editor).
CodeMirror's own `readOnly` rather than a list of blocked commands: every command
that edits already asks for it, including ones added later. A reload from disk is
not a command and still goes in.

**The window's size is memory, not a setting**: written at every close, so
Reset leaves it alone. Maximised is remembered beside the size it had before; a
minimised or full-screen window changes nothing, and a size larger than the
current screen falls back to the default.

**One path, one tab**, with letter case ignored in Windows paths. Two tabs over
one file are two texts, and whichever is saved last wins -- so Save As refuses a
file another tab has open.

**Settings are written one at a time**, through `persistSettings`. Each write
reads the file first, and two that overlapped would both have read the old one.
A file that exists but cannot be read is tried again for a quarter of a second
and then reported; it is never replaced by the defaults.
