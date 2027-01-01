# Testing

Manual test checklist and recorded measurement baselines for Hashpad, per checkpoint. Run `scripts/measure.ps1` against a fresh `wails build` output to reproduce the budget figures below.

## What this file is, and what it is not

**This is the list of things a test cannot reach.** It is not the project's test coverage, and a reader who takes the ratio of ticked to unticked boxes as a measure of how well Hashpad has been tested will get the wrong answer in both directions.

What is verified, as of 2026-08-31:

- **1,443 automated tests, all passing** -- 116 in Go (`go test ./...`), 1,327 across 50 files in the frontend suite. They cover the logic: the document model, the file operations, encoding detection and writing, every formatting command, the markdown render pipeline, path containment for images, scroll-sync arithmetic, settings load and migration.
- **Months of daily use by the owner**, which is where the defects actually came from. Fourteen sections below exist *because* of a bug found that way and fixed: shortcuts not working outside the editor, the View menu not showing which toggles were on, F11 greyed out, the preview not sticking between documents, the same file opening twice, four window edges that would not resize, the text column capped when it should not have been, scroll sync stopping short of a document's end, the caret and the wheel disagreeing, the formatting row appearing below the editor, and four separate defects in the installer. Each one left a check behind so it cannot come back unnoticed.

What is **not** verified is everything below that is still unticked: appearance, layout, real keyboard chords, real drag gestures, and what Windows does with the installed program. jsdom has no layout engine, resolves every CSS variable to an empty string, never issues an image request, and has no focus model. A green suite says nothing about whether a colour reads or a window resizes. That gap is the entire reason this file is written down rather than assumed away.

## How to read a box

**A ticked box means a person ran that check against a build and it passed.** It does not mean a test covers it. Every tick carries a date and a source, because a bare tick some months from now is indistinguishable from a hopeful one:

- *owner* -- run and reported by the project owner.
- *measured* -- observed directly from a build artifact or a measurement script, with the reader named where the choice of reader matters.

A box with only part of its claim confirmed stays **unticked**. Half a check is not a check.

## Checkpoint A baseline

Recorded 2026-07-29 on a VMware VM (virtual GPU, 8 GB RAM) via `pwsh -File scripts/measure.ps1` against `build/bin/Hashpad.exe`.

**Correction:** the figures originally recorded here (705.7 MB / 404.5 MB whole-tree memory over 13 processes, 2532.3 ms average cold start) were wrong and have been replaced below. The memory figures counted every `msedgewebview2.exe` on the machine by name, which on this VM also swept in ~6 processes belonging to Windows' own Widgets Board shell feature (~390 MB of unrelated working set). The cold-start figure was an unweighted mean over a run where `WaitForInputIdle` returned wildly inconsistently, which a single average hid rather than exposed. `scripts/measure.ps1` was fixed to scope memory to Hashpad's actual descendant process tree and to report the cold-start distribution with a median-based verdict; see that script's header comment for the mechanism. **Do not compare future checkpoints against the old numbers named in this correction (705.7 MB / 404.5 MB, 2532.3 ms) — they were never real.**

```
Hashpad budget report
---------------------
Binary size      : 11 MB  (budget 25 MB) [PASS]
Cold start        : median 59.6 ms  (avg 89.6, min 50.9, max 211.4 ms, n=5) [PASS, provisional]
  per-run (ms)    : 211.4, 74, 59.6, 52.1, 50.9

Note: WaitForInputIdle measures "message loop pumping", not first paint --
it can return well before WebView2 has rendered anything, or hit its own
timeout. A trustworthy first-paint number needs the frontend to report a
performance.now() mark back to Go over the Wails runtime bridge -- a
follow-up, not implemented by this script. Treat the verdict above as provisional.

Memory, one empty document (budget 100 MB with five tabs):
  Hashpad.exe working set    : 25.4 MB
  whole tree working set     : 310.9 MB  (6 descendant processes, 7 total incl. Hashpad.exe)
  whole tree private commit  : 169.7 MB
  process breakdown          : hashpad x1, msedgewebview2 x6
  resolved PIDs              : 6772, 4116, 9596, 12700, 8972, 5524, 8768

Note: this is one empty document, not the five-tab budget case.
Five-tab measurement lands with tabs at Checkpoint C.

Virtual GPU detected (VMware SVGA 3D).
Startup figures will be pessimistic versus physical hardware.
```

**Reading this baseline:**

- Binary size and `Hashpad.exe`'s own working set are clean measurements, unaffected by either defect. Both pass their budgets by a wide margin.
- Memory is now scoped to the actual process tree launched by this script: starting from the launched `Hashpad.exe` PID, the script walks `Win32_Process` parent/child links transitively (any depth, not just direct children) to find the WebView2 browser, renderer, GPU, and utility processes that are really Hashpad's. That resolved to 6 descendant `msedgewebview2.exe` processes (7 total including `Hashpad.exe`), listed above by PID for auditability. Net Hashpad-attributable usage is 310.9 MB working set / 169.7 MB private commit — materially lower than the old contaminated 705.7 MB / 404.5 MB, and close to the ~300 MB / ~170 MB estimate manually derived from the earlier run, which is a good sanity check that the fix is measuring the right thing. Both figures remain over the 100 MB budget. Which of the three memory figures the budget refers to is still an open question, per `scripts/measure.ps1`'s own doc comment — this baseline reports all three rather than picking one.
- Cold start is now reported as a full distribution rather than a single mean, because the mean hides the exact thing that matters here: `WaitForInputIdle` is a weak proxy for "window painted" (it returns once the process has a message loop pumping, which can precede first paint, or in rarer cases can hit its own timeout), and its per-run noise is the signal that it's unreliable, not something to average away. This run's median is 59.6 ms against per-run timings of 211.4, 74, 59.6, 52.1, 50.9 ms — a real spread, though nowhere near as extreme as the 47x (53.5 ms to 2532.3 ms average) seen on the run that produced the old, discarded numbers. The PASS verdict above is based on the median and is explicitly labeled provisional: a trustworthy first-paint number requires the frontend to report a `performance.now()` mark back to Go over the Wails runtime bridge, which is a follow-up and not implemented here. Cold start is measured on a VM with a virtual GPU (VMware SVGA 3D), which the script detects and flags; figures here should not be taken as a verdict on real hardware without re-measuring there.

The app closed cleanly on every run via `CloseMainWindow()`; the `Kill()` fallback did not fire (verified separately in the prior run: `CloseMainWindow()` returned `True` and `WaitForExit(5000)` succeeded in ~82 ms on the frameless window).

## Checkpoint B manual checks

Automation cannot drive real file dialogs, real files on disk, or a real OS
close request, so the following need a human running `build/bin/Hashpad.exe`.

- [ ] Open a CRLF file, make no edits, save it, and confirm the bytes on disk are unchanged (byte-identical round trip).
- [ ] Open a UTF-8-BOM file, make an edit, save, and confirm the BOM is still present in the saved file.
- [ ] Open a UTF-16LE file and confirm its text is readable (not garbled) in the editor.
- [ ] Press Ctrl+S on an untitled (never-saved) document and confirm it opens the Save As dialog rather than silently failing.
- [ ] Start a Save As, then cancel the dialog, and confirm the document is still marked dirty and still unsaved.
- [ ] With unsaved changes, close the window and confirm the Save / Don't Save / Cancel prompt appears with all three buttons, and that Cancel aborts the close (the window stays open).

## Checkpoint C manual checks

Automation cannot drive a real OS-level drag gesture, real horizontal scroll physics, or real hover/pointer timing, so the following need a human running `build/bin/Hashpad.exe`.

- [ ] Drag a tab past several others and confirm the order sticks (survives switching away and back, and survives closing an unrelated tab).
- [ ] Open enough tabs to trigger horizontal scrolling in the strip.
- [ ] Middle-click a tab and confirm it closes.
- [ ] Hover a tab and confirm the dirty dot becomes an × (and back, on mouse-out).
- [ ] Hover a saved tab and confirm the tooltip shows the full path.
- [ ] Ctrl+W on the last remaining tab leaves a fresh untitled document, not a window with zero tabs.
- [ ] Ctrl+Shift+T after closing a saved tab reopens it.
- [ ] Ctrl+Shift+T after closing an untitled tab does nothing (there is no path to reopen).

**Known gap:** drag-to-reorder has no keyboard equivalent. Every other tab-strip action (activate, close, cycle, jump to position) has a keyboard path; reordering does not. This is a real accessibility gap, not an oversight to wave away -- SPEC §6.2 only asks for drag, but a keyboard-only user cannot reorder tabs at all in this checkpoint.

## Checkpoint D manual checks

Automation cannot drive a real Windows theme change, a real cold-start paint, or fully exercise CodeMirror's async grammar-loading path under jsdom, so the following need a human running `build/bin/Hashpad.exe`.

- [ ] With Hashpad running, switch the Windows theme (Settings > Personalization > Colors > Choose your mode) and confirm the app's own theme follows within about a second -- Hashpad re-reads the system theme on window focus (SPEC §6.12's deviation, recorded in the plan's self-review: this is focus-triggered, not a live OS event subscription, so switching the theme while Hashpad is the focused window and waiting won't update it until you focus away and back).
- [ ] Set the Windows theme to Dark, fully close Hashpad, then relaunch it, and confirm there is no flash of a light-themed window before the dark theme applies (a flash means the theme is being applied after first paint rather than before it).
- [ ] Open the View menu and confirm all three entries are present and each one applies immediately: Theme: Follow System, Theme: Light, Theme: Dark.
- [ ] Set `appearance.accentColor` in `settings.json` (see `internal/app/settings.go`'s `SettingsPath` for its location) to a saturated, easily-recognized colour, restart Hashpad, and confirm the new colour shows up in all four places SPEC §6.12 names: links, text selection, focus rings, and the active tab's indicator.
- [ ] Open or paste a document containing a fenced block with a recognized language, e.g.:
  ```` ```python
  def greet(name):
      return f"hello {name}"
  ``` ````
  and confirm the code inside is coloured (keywords, strings, etc. rendered distinctly from plain text), not shown as one undifferentiated colour. If it briefly renders unhighlighted right after opening, click into the document or type a character -- this task's own investigation found CodeMirror's lazy-grammar-loading path needs some follow-up document activity to redraw the block once the language finishes loading; it is not expected to require repeated edits or a long wait once you interact with the document at all.
- [ ] In that same document, confirm the fence markers (` ``` `) are still visible on their own lines, and that elsewhere in the document `#` (headings), `**` (bold), and `>` (blockquote) markers remain visible as dim-but-readable text rather than disappearing -- source mode (SPEC §6.6) keeps every marker on screen; only their colour changes.

## Checkpoint E manual checks

Automation cannot press a real key on a real keyboard layout, judge whether a
16×16 icon reads at a glance, or drive a real right-click, so the following
need a human running `build/bin/Hashpad.exe`.

**Layout.**

- [ ] The formatting row sits **between the tab strip and the editor**, per
      SPEC §6.1 — not below the editor at the bottom of the window. The row
      mounts from an async bootstrap once settings are known, so its position
      depends on being inserted rather than appended; that shipped wrong once
      and every test was silent on it.

**Icons.** Sixteen were hand-drawn and never rendered by the agent that drew
them. Four pairs were flagged as most at risk of looking alike at this size —
check these first:

- [ ] Inline code vs Code block are distinguishable at a glance.
- [ ] Horizontal rule vs Strikethrough are distinguishable at a glance.
- [ ] Bullet list vs Task list are distinguishable at a glance.
- [ ] Numbered list vs Footnote are distinguishable at a glance.
- [ ] Every icon is legible at 100% zoom in **both** light and dark themes.
- [ ] The `···` overflow button sits comfortably beside the icon set. It is a
      text glyph at the UI font size, not a 16px SVG, so it may read as
      optically lighter or smaller than its neighbours.

**Keyboard.** The shifted-punctuation chords are matched through CodeMirror's
base-layout fallback, which the tests exercise with synthetic keycodes. Only a
real keyboard proves the real path.

- [ ] Ctrl+Shift+8 inserts a bullet list; Ctrl+Shift+7 a numbered list;
      Ctrl+Shift+9 a task list.
- [ ] Ctrl+Shift+. inserts a blockquote; Ctrl+Shift+- a horizontal rule;
      Ctrl+` wraps in inline code.
- [ ] Ctrl+Alt+T inserts a 3×3 table. This is the deviation recorded in design
      §4.12, and it is the one chord `@codemirror/view` deliberately refuses to
      resolve through the base layout (its AltGr guard), so a non-US layout is
      where it would fail.
- [ ] Ctrl+Shift+T still reopens a closed tab rather than inserting a table.
- [ ] Ctrl+Shift+I inserts an image reference rather than opening DevTools. (A
      release build strips the inspector; on a `wails build -debug` binary
      expect DevTools to win, and do not treat that as a bug.)
- [ ] Ctrl+B and Ctrl+I inside a fenced code block do nothing at all — no
      asterisks inserted, and no selection jump. The selection-jump half was a
      real bug: the chord used to fall through to CodeMirror's
      `selectParentSyntax`.
- [ ] Tab moves into the toolbar as a **single** stop, then Left/Right/Home/End
      move between buttons. Press Enter on one: the format applies and focus
      lands **in the editor**, ready to keep typing — not back at the top of
      the document's tab order. (Every formatting command ends with
      `view.focus()`, so the editor is the intended destination here.)
- [ ] Open the pin/unpin menu with Shift+F10 and choose an item. **No command
      runs on this path**, so nothing pulls focus into the editor — focus must
      come back to a toolbar button. This is the path where the Tab stop is
      genuinely at risk.

**Pinning.**

- [ ] Right-click the toolbar, untick two commands, and confirm they vanish
      from the row and are still listed in the `···` menu.
- [ ] Restart and confirm the layout persisted.
- [ ] Untick every command. The `···` button must remain, and every command
      must still be reachable through it. **Then restart.** The empty list is a
      legitimate choice and must survive: coming back with all ten defaults
      restored is the failure mode, and no automated test crosses the Go↔TS
      boundary to catch it.
- [ ] Right-click near the right-hand end of the row: the menu should appear at
      the button you clicked, not at the row's far left.
- [ ] Right-click the row's *empty space* rather than a button, then press
      Escape. Known gap: the menu falls back to anchoring on the row itself,
      which is a div with no tabindex, so focus lands on the page rather than
      on a toolbar button. Confirm it is only mildly annoying rather than
      trapping you.
- [ ] Open the pin menu with Shift+F10 and choose an item with Enter — focus
      should land back on a toolbar button, not vanish to the page.
- [ ] Set `toolbar.pinned` in `settings.json` (see `internal/app/settings.go`'s
      `SettingsPath` for its location) to a list containing a nonsense id,
      restart, and confirm the app starts with that id ignored rather than
      failing.
- [ ] Set `toolbar.visible` to `false`, restart, and confirm the row is absent
      entirely — not present-but-empty.

**Active state and formatting.**

- [ ] Put the cursor inside bold text: the B button fills. Move out: it clears.
- [ ] Switch tabs between a document whose caret is inside `**bold**` and one
      in plain text — the active buttons must update on the switch, without
      typing anything.
- [ ] Type `==marked==` and confirm the wash renders and the `==` characters
      stay visible but dimmer than the text they wrap.
- [ ] Select two lines, one already a bullet and one not, and press Ctrl+Shift+8 —
      both end up bulleted, rather than the marker alternating.
- [ ] With `- [x] done` selected alongside a plain line, apply Bullet list and
      confirm the checkbox survives.

## Checkpoint F measurements

Recorded 2026-08-17 on the same VMware VM as the Checkpoint A baseline, via
`powershell.exe -ExecutionPolicy Bypass -File scripts/measure.ps1` against a
fresh `wails build`, plus `npm run build` for the bundle figures.

```
Binary size      : 12.53 MB  (budget 25 MB) [PASS]
Cold start        : median 53.8 ms  (avg 262.8, min 46.1, max 1103.8 ms, n=5)
  per-run (ms)    : 1103.8, 52.7, 46.1, 53.8, 57.5
Memory, one empty document:
  Hashpad.exe working set    : 26.8 MB
  whole tree working set     : 327 MB  (6 descendant processes, 7 total)
  whole tree private commit  : 173.2 MB
```

| Figure | This checkpoint | Reference | Verdict |
|---|---|---|---|
| Binary | 12.53 MB | 25 MB budget | PASS, half the budget |
| Entry chunk | 578.54 kB (198.66 kB gzip) | 577.51 kB pre-Checkpoint-F | +1.03 kB, +0.18% |
| Preview chunk | 156.81 kB (63.63 kB gzip) | — | separate, lazy |
| Stylesheet | 12.02 kB (2.89 kB gzip) | ~9.47 kB before Task 8 | +2.55 kB, all of it `preview.css` |
| Cold start | median 53.8 ms | 53.9 ms at Checkpoint E | unchanged |

The whole preview feature costs the entry bundle **1.03 kB**. markdown-it,
DOMPurify and the render pipeline are all in `pane-*.js`, which is reached only
through a dynamic `import()` — the lazy split is real and was verified by grep in
Task 6. The stylesheet grew by the whole of `preview.css`, which is expected:
`vite.config.ts` sets `cssCodeSplit: false`, so there is exactly one CSS file and
it is always loaded.

**Two caveats on these numbers, both real:**

- **Cold start's mean is meaningless here and the median is what to read.** One
  run of five came back at 1103.8 ms against four in the 46–58 ms band. That is
  the same `WaitForInputIdle` unreliability the Checkpoint A baseline documents
  at length, not a regression: the median moved 0.1 ms. Cold start remains
  **provisional** until the frontend reports a `performance.now()` mark back to
  Go, and it is measured on a virtual GPU, which the script detects and flags.
- **The memory figure is not trustworthy and no conclusion is drawn from it.**
  Both tree figures remain over the nominal 100 MB budget, as they have since
  Checkpoint A, and which of the three numbers the budget refers to is still
  open. This run resolved 7 processes (1 `Hashpad.exe` + 6 `msedgewebview2.exe`),
  matching Checkpoints A and D — the process-count defect seen elsewhere in this
  checkpoint, where the script reported 1, did **not** reproduce here.
  Deliberately not investigated in this task.

## Checkpoint F — local image serving (Task 4)

Automation covers the traversal rejections; these are the ones it cannot reach.

- [ ] **Symlink escape is accepted, by design.** Put a symlink inside a
      document's folder pointing at an image outside it, reference it from the
      document, and confirm the preview shows it. Containment is decided
      lexically — `filepath.EvalSymlinks` on every request costs a syscall per
      image and fails for paths that do not exist yet. The residual exposure is
      "displays a local image you did not expect": there is no network to send
      it anywhere (SPEC §2.1), and the extension allow-list keeps it to images.
      **If that trade ever stops being acceptable, `internal/app/assets.go` is
      the one place to change.**
- [ ] **A document saved at a drive root** (`C:\notes.md`) still shows its
      images. `C:` alone is drive-relative on Windows and resolves against the
      process working directory; the separator is what makes it absolute.
- [ ] **Save As into a different folder**, then confirm relative images still
      resolve. This is the one path that changes the document's folder without
      changing which document is active.
- [ ] **Two folders, same filename.** Put a *different* `pic.png` in each of two
      folders, open a document from each referencing `pic.png`, and switch tabs
      back and forth several times. Each tab must keep showing its own image.
      jsdom never issues the `<img>` GET, so no automated test in this repo can
      reach this: the whole failure lives in when the webview fetches and what
      it caches. It used to fail both ways — the directory was server-side state
      set by an async IPC call the render did not wait for, and the two URLs were
      byte-identical so the cache could pin the wrong answer for the session.
      The directory now rides in the URL, which is also what makes the two URLs
      differ. **Also confirm the reverse**: a name that exists in only one of the
      two folders shows there and shows a broken image in the other, rather than
      silently showing the other folder's file.
- [ ] **An image with a non-ASCII or spaced filename** (`café.png`,
      `my pic.png`) loads. Percent-encoding is applied exactly once; encoding
      twice makes every such file 404.
- [ ] **An `.svg` referenced as a link rather than an image** does not run
      script. The handler sends `Content-Security-Policy: default-src 'none';
      sandbox` and `X-Content-Type-Options: nosniff` for exactly this — an SVG
      is a document, and `index.html`'s CSP is a `<meta>` tag that does not
      apply to a page the webview navigates to.

## Checkpoint F — scroll sync (Task 7)

Everything here is geometry, and jsdom has no layout engine: every rect it
reports is zero and `documentTop` is zero at any scroll position. The automated
tests state a geometry and check the arithmetic and the wiring on top of it
(`preview/scrollsync.test.ts` for the mapping, the `scroll sync` block of
`preview/pane.test.ts` for the two directions). **That the numbers a real
browser reports are the ones those tests assume is unverified, and only these
checks can settle it.** Use a document with a tall image and a long fenced block
so the rendered height diverges from the source height — a proportional mapping
looks right without one.

- [ ] **Scrolled by content, not by fraction.** Put the caret on a known heading
      near the tall image, scroll the editor so that heading is at the top, and
      confirm the *same* heading is at the top of the preview. Then the reverse.
      A sync that is a constant fraction off is what a wrong coordinate
      conversion looks like, and the pane's own two conversions
      (`preview/pane.ts`'s `syncFromEditor`/`syncFromPreview`) both go through
      the scroller's screen rect, which jsdom reports as zero.
- [ ] **No oscillation at either extreme.** Scroll each pane hard to the top and
      to the bottom and let go. Any judder or creep is the loop guard failing:
      the browser fires `scroll` asynchronously after `scrollTop` is assigned,
      and the flag that suppresses that echo is cleared on the next animation
      frame.
- [ ] **A fenced code block lands right.** Its `data-source-line` sits on the
      inline `<code>`, not the `<pre>`, so its measured top is the top of the
      first line box — a padding below the block. Confirm the drift is not
      visible; if it is, `anchorOffsets` should resolve to the nearest block
      ancestor instead.
- [ ] **`preview.syncScroll: false` in settings.json really stops it**, in both
      directions, with the panes then scrolling independently. There is no UI for
      this until Checkpoint H, so hand-editing the file is the only way in.
- [ ] **Minimise with the preview open, restore, and scroll again.** The loop
      guard is cleared on an animation frame, and Chromium defers frame callbacks
      for a window that is not painting rather than dropping them — that is the
      reasoning, not a measurement against WebView2.

## Checkpoint F — the pane, the divider, and the styling (Tasks 2, 5, 8)

The rest of Checkpoint F. jsdom has no layout engine, never issues an `<img>`
GET, and cannot judge whether a colour reads — so everything below needs a human
running `build/bin/Hashpad.exe`. **Nothing in this section has been ticked by an
agent; every box is genuinely open.**

**Use `docs/fixtures/preview-checks.md`**, which exercises every construct these
checks name — front matter including a malformed line, headings down to `h4`, a
blockquote, a five-row table, a task list, `==highlight==`, a footnote, inline
code, four fenced blocks, a horizontal rule, a local image, a remote one, and
enough filler to scroll. Copy it out of the repo first and drop any image beside
it named `pic.png`; nothing in this repo can ship a binary, so that one reference
is broken until you do.

**The toggle and the divider.**

- [ ] **Ctrl+Shift+P toggles the pane**, and **View > Preview** does the same
      thing. Both are new in this checkpoint; the chord is matched through
      CodeMirror's base-layout fallback like the Checkpoint E chords, so a
      non-US keyboard layout is where it would fail.
- [ ] **Toggle it off and on again on the same tab**: the pane comes back at the
      width you left it, not at the default ratio.
- [ ] **Switch to a tab that has never had the preview open**, and confirm it
      opens in source mode — the mode is per document, the divider ratio is per
      window.
- [ ] **Dragging the divider feels right.** No lag behind the pointer, no jump
      when the drag starts, and it stops rather than inverting when you drag it
      past either end. Drag is a real OS pointer gesture; the tests drive
      synthetic events.
- [ ] **The divider moves with the keyboard too** — focus it with Tab and use
      Left/Right. This is the only keyboard path to a width, so if it is
      unusable the pane is mouse-only.
- [ ] **The position survives a restart.** Drag it well off centre, close
      Hashpad completely, relaunch, and open the preview: it must come back at
      the width you left. `window.previewSplitRatio` crosses the Go↔TS boundary
      and no automated test crosses it.
- [ ] **Drag it to each extreme and restart from there.** The clamp is applied
      on the way in as well as on the way out, so a ratio saved at the limit
      must not come back as a pane you cannot see or cannot get rid of.
- [ ] **Typing feels like it re-renders about 150 ms after you stop**, not on
      every keystroke and not seconds later. Then switch tabs: that one must
      re-render immediately, with no visible pause showing the previous
      document's render.

**Images.** The local-image paths are in the Task 4 section above; these two are
the placeholders, which that section does not cover.

- [ ] **A local image loads** (`![x](pic.png)` beside a saved document) — the
      short version of the Task 4 checks, worth doing first because everything
      there assumes it.
- [ ] **A remote image shows the placeholder with its URL**, not a broken-image
      icon and not a network request. SPEC §2.1 is zero-network; the placeholder
      is the whole feature. Confirm the URL is readable inside the dashed box and
      wraps rather than overflowing the pane — it is set to `break-all` for long
      URLs, which is untested against a real one.
- [ ] **An unsaved document shows "save the document to load local images"**
      rather than a broken image. Then save it and confirm the image appears
      without needing a restart.

**Legibility, both themes, real hardware.** The ratios are asserted as numbers by
`editor/codetheme.test.ts`, so what is left is everything a number does not say.
Do each of these in **light and dark**, switching with View > Theme.

- [ ] **The front-matter card reads as a card**, set apart from the document
      rather than looking like the first paragraph. It is the tightest contrast
      pairing in `styles/preview.css` — `--fg-muted` on `--bg-hover`, 4.73:1
      light and 4.54:1 dark — so it is dim on purpose and the question is
      whether it is dim *and comfortable*, not whether it clears a threshold.
- [ ] **A front-matter line with no colon** (type a bare `notes` line inside the
      `---` fences) spans the full width of the card instead of being squeezed
      into the narrow key column. This is also the shape malformed YAML takes.
- [ ] **The image placeholder is legible and obviously a placeholder.** Dashed
      border, muted text, 5.74:1 in both themes.
- [ ] **The table's banded rows are visible but not stripey.** `--bg-hover` is
      the same tint the header row uses, which is deliberate; confirm the header
      still reads as a header.
- [ ] **The fenced block's tint separates it from the prose** without looking
      like a hole in the page, and its colours match what the editor shows for
      the same code — one `HighlightStyle` feeds both panes.
- [ ] **`h1` and `h2` rules read as section breaks**, and no heading below `h2`
      has one.
- [ ] **The light-theme fence's keywords are comfortable to read.** This is the
      one pairing in the checkpoint that shipped below AA and was caught by
      measurement rather than by looking: `--syn-code-keyword` was 5.05:1 against
      the editor background but **4.43:1** on `--syn-code-bg`, the tint a fence
      actually has. Retuned to 5.71:1. Worth a specific look because it is the
      case a human eye would most plausibly have caught first, and did not.
- [ ] **The footnote block reads as apparatus, not prose.** Dimmer and smaller
      than the body, behind its rule, with the `↩` backrefs visible as links but
      not underlined. It had no styling at all until the Task 8 review noticed
      that a whole rendered construct had been given no styling decision, so this
      is the least-looked-at part of the pane.
- [ ] **A long line inside a fence scrolls the fence, not the pane.** The
      horizontal scrollbar should appear on the code block.
- [ ] **Task list items have no bullet beside the checkbox**, and the checkboxes
      do not respond to a click — the preview renders the document, it does not
      edit it.
- [ ] **`==highlight==` renders as a wash** in the preview, matching what the
      editor shows.
- [ ] **Break the renderer on purpose if you can** and check the error card:
      red rule down its left, the message readable, and it replaces the render
      rather than sitting under a stale one. Its colour changed in Task 8 from
      `--bg-danger` to `--syn-code-invalid` precisely because `--bg-danger`
      measured **3.07:1** as text on the dark editor background; if the card
      still looks washed out in dark mode, that swap did not take.

**Known and accepted.**

- [ ] **A fenced code block may render unhighlighted for one frame**, then
      recolour. CodeMirror loads grammars lazily and the preview renders from the
      same parsers, so a fence whose language has not loaded yet renders as plain
      escaped code and is coloured on the next render. Confirm it is a flash and
      not a stuck state: the block must end up coloured without further edits.
      **This is acceptable, not a bug to file** — the alternative is bundling
      every grammar eagerly, which §6.4 of the design document rules out.
- [ ] **The symlink limitation from Task 4 is understood**, not just observed:
      containment is decided lexically, so a symlink inside a document's folder
      pointing outside it will be served. See the Task 4 section for the full
      reasoning and the one file to change if that trade stops being acceptable.

## Checkpoint G.2 — the status bar

The automated tests cover what the row *says* (`ui/statusbar.test.ts`), the
counting rules behind it (`statusOf` in `state/document.test.ts`), the two
publish seams (`editor/extensions.test.ts`, `files/documentops.test.ts`) and the
View toggle (`main.test.ts`). None of them can see the row, because jsdom has no
layout engine and resolves `var(--…)` to the empty string — so its height, its
contrast and whether it clips gracefully are only checkable here.

- [ ] **It is 24px and it is at the bottom**, below the editor *and* below the
      preview when the split is open — one full-width row, not one per pane.
      `--h-statusbar` is 24px and `--size-ui` is 14px, which is tight; if the
      text looks cramped or is clipped vertically, the row needs its own size
      token rather than a taller bar (SPEC §6.1 fixes the height).
- [ ] **The text reads in both themes.** `--fg-secondary` on `--bg-app`, which
      is a pairing no existing row uses — every other use of that token is on
      `--bg-editor` or `--bg-elevated`. Check light and dark.
- [ ] **A narrow window clips rather than wraps.** Drag the window as narrow as
      it goes. The row must lose its right-hand segments off the edge; if it
      wraps to a second line it will push the editor up, and `white-space:
      nowrap` plus `overflow: hidden` is what is supposed to prevent that.
- [ ] **Ln/Col tracks the caret with no lag**, including held arrow keys and
      click-to-place. This is the one number that updates on every cursor move,
      and `countWords` runs on the same path — measured at 2.05 ms on a
      5,000-line document, which should be invisible. Try it on something long;
      if typing feels heavier with the bar on than off, the count needs the
      150 ms debounce that `state/document.ts`'s `countWords` comment names.
- [ ] **Select some text and the counts change subject**, with " selected" on
      both. Deselect and they go back to the whole document.
- [ ] **Encoding and line ending match the file.** Open a CRLF file and a UTF-8
      BOM file and confirm the row names them — this is the first UI anywhere
      that surfaces Checkpoint B's detection, so it is also the first chance to
      notice the detector being wrong.
- [ ] **The view-mode segment follows Ctrl+Shift+P**, Source ↔ Split.
- [ ] **View > Status Bar removes the row and the editor grows into the space**,
      and the choice survives a restart. The row is unmounted, not hidden, so a
      leftover 24px gap means the flex row is still reserving it.
- [ ] **Ctrl+scroll does not scale it.** The status bar is chrome, and SPEC §6.6
      says zoom never touches chrome — the same check as G.1's, now with one
      more row to watch.

## Checkpoint G.2 — shortcuts without editor focus

Reported in testing: "when I open Hashpad and press Ctrl+Shift+P nothing
happens -- the only time I can use macros is when I press inside the editor".
Every shortcut except zoom is declared in the editor's keymap, which CodeMirror
installs on `view.contentDOM`, so a key pressed anywhere else never reached it.
`ui/shortcuts.ts` forwards those through CodeMirror's own `runScopeHandlers`;
bootstrap now also focuses the editor so the first keystroke lands.

jsdom can dispatch keys but has no real focus model and no browser defaults, so
what it cannot check is whether WebView2 agrees.

- [ ] **Type immediately after launch, without clicking.** The caret should
      already be in the document.
- [ ] **Ctrl+Shift+P straight after launch**, again without clicking anywhere.
- [ ] **Click the preview pane, then use shortcuts.** Ctrl+S, Ctrl+B, Ctrl+Tab.
      Then the same with focus on the divider and on a tab.
- [ ] **Ctrl+O does not open Chromium's file picker as well as ours.** The
      forwarder calls `preventDefault` itself, because outside the editor there
      is nothing else doing it; if both dialogs appear, that call is missing.
- [ ] **Enter on a focused menu-bar button does not also insert a newline**, and
      Left/Right on the preview divider moves only the divider. Unmodified keys
      are deliberately not forwarded, and this is what that protects.
- [ ] **Shift+Enter with focus outside the editor inserts nothing.** Shift alone
      is not treated as a chord; `defaultKeymap` binds Shift+Enter, so if it were
      this would put a newline in the document from anywhere in the app.
- [ ] **Ctrl+S while the Save / Don't Save prompt is open does nothing.** The
      forwarder stands aside for an open `<dialog>`, or a save would start behind
      the prompt that is asking about it.

## Checkpoint G.2b — the encoding and line-ending menus

SPEC §6.11's clickable segments. The file model changed to make them possible:
`Document` now carries `savedEncoding`/`savedLineEnding` beside `savedDoc`, so
`isDirty` sees a metadata change and a switched line ending is something Ctrl+S
can actually write. jsdom can click the buttons but cannot check what lands on
disk, which is the whole point of the feature.

- [ ] **Switch a CRLF file to LF, save, and check the bytes.** The tab must show
      a dirty dot the moment the menu closes, and the saved file must actually
      use LF. This is the end-to-end claim; everything else here is detail.
- [ ] **Switch the encoding to UTF-8 BOM and save.** The file should gain a BOM.
      Then reopen it and confirm the segment still says UTF-8 BOM -- that is the
      detector and the writer agreeing, which no frontend test can check.
- [ ] **UTF-16 LE round trip**, the same way. Non-ASCII text is worth using here.

`docs/fixtures/encoding-*.md` are the same document saved four ways, produced by
exactly these checks being run against the G.2b build, and kept because
they are the inputs the *next* round needs. `preview-checks.md` is the UTF-8 / LF
original; the other four are UTF-8 CRLF, UTF-8 BOM CRLF, UTF-16 LE LF and
UTF-16 LE CRLF. Opening each should show its own encoding and line ending in the
status bar with no conversion prompt and no dirty dot -- which is the detector
and the writer agreeing, end to end, on files this project actually produced.
Note the sizes differ (5,205 / 5,365 / 5,208 / 10,380 / 10,700 bytes); that
spread is itself the evidence the encodings are real rather than nominal.
- [ ] **Change a setting and close the tab without saving.** The Save / Don't
      Save prompt must appear -- if it does not, `isDirty` is not seeing
      metadata and the choice is being silently discarded.
- [ ] **Open a file with mixed line endings** and hover the line-ending segment.
      The tooltip should warn that saving flattens the file. Then save and
      confirm it did, and that the warning is gone after reopening.
- [ ] **The two segments look like readouts, not buttons**, until hovered. They
      are real `<button>`s with their chrome stripped; check the hover
      background reads in both themes and that Tab reaches them with a visible
      focus ring.
- [ ] **Keyboard only:** Tab to the encoding segment, Enter to open, arrows to
      move, Enter to choose, Escape to dismiss. Focus should come back to the
      segment.
- [ ] **Clicking the segment a second time closes its menu** rather than
      reopening it.
- [ ] **An untitled document lets you pick both**, and Save As then writes what
      was picked.

## Checkpoint G.3a — the outline sidebar

SPEC §6.9, minus the "current section highlighted as you scroll" half, which is
G.3b. The layout changed to make room: `.workspace` is a new row holding the
sidebar beside `.editor-split`, so the preview's split ratio stays a share of
the editor and preview alone.

jsdom has no layout engine, so nothing below about width, wrapping or scrolling
is covered by a test.

- [ ] **Ctrl+Shift+O, and View > Outline.** Hidden on first launch; the choice
      survives a restart.
- [ ] **The sidebar is on the left of the editor, not above it**, and the status
      bar still spans the full window *under* it. That is the nesting the new
      `.workspace` row exists for.
- [ ] **Open the preview with the outline already open.** The preview must keep
      the width it had -- if it shrinks when the sidebar opens, the two rows have
      been flattened and `previewSplitRatio` is being measured against the wrong
      thing.
- [ ] **Drag the resizer.** The width should follow the pointer exactly, clamp
      at both ends, and survive a restart. Then the same with Left/Right after
      tabbing to it.
- [ ] **Click a heading near the bottom of a long document.** It should land at
      the *top* of the viewport, not merely be scrolled barely into view, and the
      caret should be on it so typing continues there.
- [ ] **A document with no headings** shows "No headings" rather than a blank
      column.
- [ ] **A long heading is clipped with an ellipsis**, not wrapped -- and narrow
      the sidebar to check.
- [ ] **Type in a paragraph with the outline open.** The list must not flicker;
      it is only rebuilt when the headings actually change.
- [ ] **Headings inside a fenced code block do not appear.** Paste a shell
      script with `# comments` in a fence -- this is the case the line scan
      exists for.
- [ ] **Colours read in both themes**, including the hover state and the focus
      ring on the resizer.

### G.3b — the current section

jsdom has no layout, so every test of this states a scroll position rather than
producing one. That the numbers a real editor reports are the ones those tests
assume is only checkable here.

- [ ] **Scroll the editor and watch the sidebar keep up.** The highlighted item
      should change as each heading passes the top of the viewport -- not late,
      not a section behind.
- [ ] **Exactly one item is ever marked.**
- [ ] **Scroll above the first heading** (a document with an intro paragraph, or
      front matter). Nothing should be marked: there is no section there.
- [ ] **A long outline scrolls itself to follow**, but only when the current item
      would otherwise be off-screen -- it must not yank while you are reading.
- [ ] **Click a heading, then check the mark moved to *that* heading.** This is
      the case that was wrong: a click scrolls the heading's line exactly to the
      top of the viewport, which lands on a block boundary, and CodeMirror
      resolves a boundary to the block above -- so the sidebar marked the section
      before the one clicked. Ordinary scrolling almost never lands on a boundary,
      so only a click shows it. Try several headings, including the first.
- [ ] **Type above a heading with the outline open.** Lines shift down; the mark
      must stay on the section you are in rather than jumping or vanishing.
- [ ] **The mark is legible in both themes**, and distinguishable from hover
      while hovering a *different* item.
- [ ] **Un-maximise the window and put something wide in the preview** -- a long
      fenced code line, or a 400-character unbroken token. The pane must gain a
      horizontal scrollbar and the text must be reachable. This was broken by
      G.3a and fixed in the same checkpoint; `frontend/harness/layout.html` is
      the fastest way to re-check it, via `window.layout.overflow()`.

## Window resizing at the right edge

The window is frameless, so there is no OS resize border: Wails' injected
runtime watches `mousemove` on `window` and arms a resize when the pointer comes
within 6px of an edge. Chromium dispatches no mouse events over a native
scrollbar, and a scrollbar is 15px sitting flush at the right edge -- so beside
the editor or the preview, Wails never saw the pointer and the window would not
resize. `.resize-gutter` is a transparent strip in that band so there is
something to be over.

None of this is visible to jsdom, and `frontend/harness/layout.html` can only
show what the pointer would *land on* (`window.layout.rightEdge()`), not whether
Windows then resizes. Only these checks can.

- [ ] **Drag the right edge beside the editor**, with a document long enough to
      show a scrollbar. Then the same beside the preview with the split open.
      Both were broken before this fix.
- [ ] **Drag the right edge over the tab strip and over the status bar.** These
      always worked; they must keep working.
- [ ] **The top-right corner still closes the window.** The gutter deliberately
      stops below the menu bar so it cannot put a dead strip across the close
      button -- if the button feels 6px narrow, it is spanning too far.
- [ ] **The preview's scrollbar is still grabbable.** The gutter takes the outer
      6px of its 15px, leaving 9px.
- [ ] **The cursor turns into a resize arrow** on that edge.
- [ ] **Left, top and bottom edges still resize.** They have no scrollbar
      against them and so were never affected.

**Superseded.** The single right-edge gutter above was replaced by a full set of
eight strips (`ui/windowedges.ts`) after three more places were found where the
edge did not work. The checks below replace the ones above, and the
status-bar-hidden gap is closed by the `s` strip being fixed to the viewport
rather than living in a row.

- [ ] **Every edge and every corner resizes**: all four sides, all four corners.
- [ ] **Over the chrome buttons.** The top edge above File / Edit / View / Help
      and above minimise / maximise / close; the bottom edge over the status
      bar's encoding and line-ending buttons. These were the reported failures.
- [ ] **The buttons still work below the strip.** Clicking the middle of File
      opens the menu; clicking close still closes. Only the outer 6px resizes --
      which is what a real Windows title bar does too.
- [ ] **The corners are comfortable**, not pixel-perfect. They are 14px.
- [ ] **No white flash while dragging an edge in dark mode.** `applyTheme` now
      hands the theme's `--bg-app` to `WindowSetBackgroundColour`, so the strip
      Windows paints before WebView2 catches up is the right colour. Check the
      right and bottom edges especially -- that is where it was seen.
- [ ] **Switch theme with the window open**, then resize again: the flash must
      not come back in the theme you switched *to*.
- [ ] **A menu taller than the window scrolls.** Un-maximise until the window is
      shorter than the View menu, open it, and confirm it is bounded and
      scrollable rather than clipped. Same for the toolbar's `···` overflow menu.
- [ ] **Maximise and restore.** The strips are fixed to the viewport, so they
      should follow without leaving a dead band.

## Checkpoint G.4 — find and replace

SPEC §6.7, both halves. G.4a was find; G.4b added the replace row.

Built on `@codemirror/search`, which SPEC names, with our own panel through
`createPanel` -- both because the spec asks for it styled to match the app and
because match highlighting is gated on CodeMirror's panel being open.

jsdom has no layout and cannot paint, so nothing below about appearance,
highlighting or scrolling is covered by a test.

- [ ] **Ctrl+F opens it with the cursor already in the box** on the *first*
      press, and Edit > Find does the same. Then Escape closes it and the caret
      returns to the text. `openSearchPanel` does not focus a panel it is
      opening -- only one already open -- so the panel focuses itself on mount;
      needing a second Ctrl+F is the symptom of that regressing.
- [ ] **Reopen find after a search.** The previous query should still be there
      and selected, so typing replaces it rather than appending.
- [ ] **Every match is highlighted in the document**, and the current one
      differently from the rest. This is the part that would have been silently
      lost by rendering the panel outside CodeMirror's panel slot.
- [ ] **Enter walks forward, Shift+Enter back, and both wrap** at the ends. F3
      and Ctrl+G do the same from inside the editor.
- [ ] **The count reads sensibly** -- "3 of 12" once you are on a match, "12
      matches" before you have moved to one, "1 match", "No results", and
      "999+ matches" in a document with more than that (try searching for `e`).
- [ ] **A half-typed regex says "Bad pattern"** rather than "No results": turn
      the `.*` toggle on and type `(`.
- [ ] **The three toggles change what matches** and look engaged when on, in
      both themes. Check `Aa` against a mixed-case word, `ab` against a word
      that is also a prefix of another, and `.*` with something like `c.t`.
- [ ] **Ctrl+A inside the find box selects the box's text**, not the whole
      document. The box is the app's first text field, and the shortcut
      forwarder had to learn to leave text fields alone.
- [ ] **The panel does not scale with Ctrl+scroll** -- it is chrome, even though
      it lives inside the editor's DOM.
- [ ] **Scroll to a match far down a long document.** The editor should bring it
      into view.
- [ ] **Open find, switch tabs, come back.** The search state belongs to the
      editor, so behaviour here is worth a look either way.

### G.4b — replace

- [ ] **One line, in this order**: find field, count, ‹ ›, the three toggles,
      replace field, Replace, Replace All, ×. Both fields the same width.
- [ ] **Ctrl+H opens the bar with the cursor in the *replace* field**, from
      closed and from an already-open bar. Ctrl+F puts it in the find field.
      That is now the only difference between them.
- [ ] **The Edit menu has one entry, "Find and Replace…" (Ctrl+F)**, not two.
- [ ] **Narrow the window right down.** The bar must stay on one line -- the two
      fields shrink, the buttons keep their labels, and × stays reachable. If it
      wraps to a second row the editor shifts down under the cursor mid-type.
- [ ] **Open it with the outline showing**, which is the narrowest the editor
      gets.
- [ ] **Open a menu with the find bar showing.** File, Edit and View must draw
      *over* the bar, not under it -- CodeMirror puts its editor panels at
      z-index 300 and the menus were at 100, so the overlapping rows of the
      dropdown disappeared. Check with the replace row open too, which is taller.
- [ ] **Drag the top window edge with the find bar open.** Same cause, one layer
      up: the resize border was below the bar, so the top edge could not be
      grabbed while find was showing.
- [ ] **Ctrl+F alone never shows the replace row.** It is the commoner case and
      should stay one line.
- [ ] **Replace works on the first click.** Type a query, type a replacement,
      click Replace once -- one match should change. CodeMirror's own
      `replaceNext` only replaces when the caret is already exactly on a match,
      so a first click that does nothing visible is that guard regressing.
- [ ] **Replace All changes every match and nothing else.**
- [ ] **Enter in the replace field replaces**; Enter in the find field still
      searches on.
- [ ] **One Ctrl+Z undoes a Replace All** -- the whole thing, not one match at a
      time.
- [ ] **The toggles apply to replacing too.** Turn on `Aa` and Replace All
      against mixed case; only the exact-case matches should change.
- [ ] **Regex replace with a capture group.** With `.*` on, replace `(\w+)@(\w+)`
      by `$2:$1` and check the groups land the right way round -- this is
      CodeMirror's substitution syntax, not ours, and nothing in `src/` tests it.
- [ ] **Replace All on a large file** stays responsive, and Escape still closes.
- [ ] **Both rows read correctly in dark mode**, and the buttons' hover states.

## Checkpoint G.5a — dropping files on the window

SPEC §6.4's last unbuilt bullet. The paths come from Wails' `OnFileDrop`
(`EnableFileDrop` in `main.go`), not from a DOM `drop` listener -- a webview
hands JavaScript `File` objects with no filesystem path, so there is nothing to
open without the native side.

None of this is reachable from Vitest: the whole mechanism is the Wails runtime
plus WebView2's `postMessageWithAdditionalObjects`, neither of which exists
there. The tests cover which paths get opened and that the editor keeps its
hands off; whether a drop is *received at all* is only observable here.

- [ ] **Drop a `.md` file anywhere on the window** -- editor, preview, outline,
      tab strip, the status bar, the gap beside the menus. It opens in a new tab
      in every one of them. `useDropTarget` is false precisely so no region has
      to opt in; a region that does nothing is the symptom of that regressing.
- [ ] **The file's text is *not* also pasted into the document you were
      editing.** CodeMirror's own drop handler reads a dropped file and inserts
      it at the cursor, so this is a real thing that happens when
      `suppressEditorFileDrop` is missing -- and the tab opening at the same
      time makes it easy to miss.
- [ ] **Drop several files at once.** Each becomes its own tab, in the order
      Explorer lists them.
- [ ] **Drop a `.png`, a `.zip`, or a file with no extension.** Nothing happens
      -- no tab, no error. Every file this app opens is decoded as markdown, so
      opening one would be a tab of mojibake.
- [ ] **Drop a mix of markdown and non-markdown.** The markdown opens; the rest
      is ignored.
- [ ] **Dragging a selection *within* a document still moves the text.**
      Internal drags are not file drops and must be left alone.
- [ ] **Drop a file on the untitled scratch tab.** It replaces it, the same way
      File > Open does, rather than leaving an empty tab behind.
- [ ] **Drop a file that is open in another program** (a locked file) -- it is
      skipped, and any other files in the same drop still open.

## Checkpoint G.5b — pasted and dropped images

SPEC §6.10 is the paste. Dropping an image into the document is an addition on
top of it, by request -- the spec's drop bullet (§6.4) only opens
tabs.

Go does the filesystem work (`internal/app/images.go`) and its tests cover the
naming, the collisions, the containment and the re-encode. What no test reaches
is the clipboard itself: WebView2's clipboard, the Save As dialog, and whether
the preview then renders what was written.

- [ ] **Copy a screenshot (PrtScn or Win+Shift+S) and press Ctrl+V** in a saved
      document. An `assets/` folder appears beside the file, the image lands in
      it as `image-YYYYMMDD-HHMMSS.png`, and `![](assets/image-….png)` is
      inserted at the cursor.
- [ ] **Turn the preview on and check the image actually renders**, which is the
      end-to-end proof: the markdown, the asset route and the file on disk all
      have to agree.
- [ ] **Paste twice inside the same second.** Two files, the second suffixed
      `-2`. The names come from a whole-second timestamp, so this is easy to hit.
- [ ] **Paste into an untitled document.** A prompt explains why it needs saving,
      then Save As. Cancelling either one leaves the document untouched, and the
      image is still on the clipboard to try again.
- [ ] **Copy an image from a browser and paste it.** Browsers often put a JPEG on
      the clipboard; the file written must still be a real PNG (open it and
      check it is not a renamed JPEG).
- [ ] **Paste ordinary text.** Unchanged -- the image path must not have taken
      over Ctrl+V.
- [ ] **Drag an image file onto the editor.** It is copied into `assets/` under
      its own name and inserted **where the pointer was**, not at the caret.
- [ ] **Drag an image whose filename has a space in it** -- the Snipping Tool's
      own default (`Screenshot 2026-08-21 120000.png`) will do. It must render,
      not appear as literal text. A bare space ends a CommonMark destination, so
      before the fix this was every screenshot dragged in by its own name; the
      generated markdown wraps such paths in `<>` now. Same for a name with
      parentheses, which `Copy` gives you as ` (1)`.
- [ ] **Drag the same image twice.** The second becomes `name-2.png` rather than
      overwriting the first.
- [ ] **Drag an image that already sits beside the document** (from the folder
      the document was opened from). It is referenced where it is, not copied --
      check no duplicate appears.
- [ ] **Drag several images at once.** All of them, in order, left to right.
- [ ] **Drag a mix of markdown and images.** The markdown opens as tabs and the
      images go into the current document, in one gesture.
- [ ] **Drop an image onto the preview pane rather than the editor.** It goes in
      at the caret, since there is no text position under the pointer there.
- [ ] **Hand-edit `files.assetFolder` in settings.json to `../evil`** and paste.
      Nothing is written outside the document's folder. Go refuses it
      (`filepath.IsLocal`); the paste reports a failure rather than escaping.

## Checkpoint H.1 — typography and content width from settings

SPEC §6.13's Appearance/Editor/Preview typography, wired to CSS custom
properties (`settings/typography.ts`). There is no dialog yet -- that is H.4 --
so these are checked by editing `settings.json` by hand and relaunching.

Two places the file can live, and **the one beside the executable wins**
(SPEC §6.13 portable mode), which is the easier one to test with:

- portable: `settings.json` in the same folder as `Hashpad.exe`
- installed: `%APPDATA%\Hashpad\settings.json`

A partial file is fine -- `LoadSettingsFrom` starts from the defaults and
unmarshals over them, so only the keys you want to change need to be present.
`version` does have to be there, or the file is treated as a bad version,
backed up, and ignored.

jsdom stores custom properties but resolves and renders nothing, so every item
below is invisible to the test suite.

- [ ] **`appearance.uiFontSize`** changes the menu bar, tabs, toolbar and status
      bar, and **not** the editor or preview text.
- [ ] **`editor.fontFamily` and `editor.fontSize`** change the editor only. Try a
      face that is obviously not monospace so a silent fallback is visible.
- [ ] **A font name that is not installed** still gives a monospace editor
      (`Consolas`, then the generic), not a proportional one.
- [ ] **`editor.lineHeight`** changes the editor's leading. The preview
      deliberately shares this token, so it should move too -- scroll sync
      interpolates between the two panes' heights and matched leading is one
      fewer source of drift.
- [ ] **`preview.fontFamily` and `preview.fontSize`** change the preview only.
- [ ] **An existing settings.json is migrated, not discarded.** Take a v1 file
      with `"version": 1`, `"maxContentWidth": 900` and a non-default theme;
      launch. The cap is gone, the theme survives, and the log says "migrating
      settings ... from version 1 to 2". This is the one that bit: `SaveSettings`
      writes the whole struct, so the first time any setting is changed, every
      default in force is frozen into the file and later default changes never
      reach it.
- [ ] **A settings.json from a *newer* build is replaced and backed up**, not
      migrated -- set `"version": 99`.
- [ ] **Migration does not write to disk.** After launching on a v1 file, the
      file itself is still v1 until something saves. That is deliberate: portable
      mode may sit on read-only media, and loading settings must not need to
      write. Confirm the app runs from a read-only folder.
- [ ] **The shipped default is uncapped** (design §4.19): with no
      `maxContentWidth` in settings.json, text fills the whole editor width at
      any window size. SPEC §6.13's example block shows 900, but §6.1 calls the
      cap optional, and it was reported twice as a defect.
- [ ] **`editor.maxContentWidth`** caps the text column in **both** panes.
      Maximise the window to see it. The text still **starts at the left**, one
      `--pad-editor` in -- the cap bounds how far a line runs, it does not move
      where it begins. An earlier version centred the column, and the editor's
      text was then reported as starting a third of the way across the window.
      The scrollbars must stay at the pane edges, not move inward with the text.
- [ ] **`"maxContentWidth": 0`** means no cap -- text runs the full width again.
- [ ] **Ctrl+scroll and Ctrl+Plus/Minus still zoom** after changing the font
      sizes, and still leave the chrome alone. This is the one most likely to
      break: the size tokens carry a `* var(--zoom)` factor and an override that
      dropped it would disable zoom only for users who had set a font size.
- [ ] **Nonsense values do not brick it.** `"fontSize": 0`, `-5`, `99999`, and
      `"fontFamily": ""` each give a readable window.
- [ ] **Delete `settings.json` entirely** -- the app opens on the compiled-in
      defaults, with text running the full width rather than capped.

## Checkpoint H.2a — View menu shows which toggles are on

Owner report: with word wrap enabled there was no way to tell without resizing
the window to see whether lines wrapped. Same for Preview, Outline, Status Bar
and which theme was active.

Three carriers, deliberately: a glyph (the Windows convention, and the only one
that survives greyscale), a bolder label (findable while scanning), and the
accent colour. Colour is not carrying it alone -- SPEC §10.

jsdom has no layout, so alignment and colour are invisible to the suite.

- [ ] **Open View with word wrap on.** A tick sits left of "Word Wrap". Toggle
      it off, reopen: the tick is gone. Repeat for Preview, Outline, Status Bar.
- [ ] **The three Theme rows show a bullet, not a tick**, on exactly one of
      them -- they are a one-of-three choice, not three switches.
- [ ] **Switch tabs with the preview open in one and not the other.** The
      Preview tick follows the *active document*, because that is where the view
      mode lives. This is the one that would break if the state were cached.
- [ ] **Labels line up.** Every row in View reserves the indicator column, so
      the text does not step sideways between ticked and unticked rows.
- [ ] **File and Edit have no empty gutter** -- neither menu has anything
      stateful, so neither reserves the column.
- [ ] **Both themes.** The tick uses the accent colour; check it is legible on
      the popup background in light and dark, and against a hovered row.
- [ ] **Narrator (Win+Ctrl+Enter) announces the state**: "Word Wrap, checked"
      for a toggle and "Theme: Dark, selected" for the radio group. The roles
      are what make this work; `aria-checked` on a plain menuitem is ignored.

## Checkpoint H.2 — line numbers, tab width, tabs vs spaces (and F11)

SPEC §6.13's three editor behaviours, plus the Full Screen entry that was
reported as greyed out with a dead shortcut.

**`tabSize` and `insertSpaces` needed a Tab binding to mean anything.**
CodeMirror binds no Tab by default and `defaultKeymap` has no Tab entry, so
before this both settings were fields in a JSON file that nothing read. Binding
Tab takes away the keyboard's way out of the editor, which is why the two escape
routes below are part of the feature rather than a nicety.

- [ ] **F11 enters and leaves full screen**, and so does View > Full Screen. The
      entry is no longer greyed out, and carries a tick while full screen.
- [ ] **The chrome behaves in full screen** -- menus open, the window edges still
      resize after leaving, and the tab bar is where it should be.
- [ ] **View > Line Numbers** turns the gutter on and off, and carries a tick
      while on. Setting `showLineNumbers` in settings.json prompted the question "what
      line numbers?" -- the feature worked, but nothing in the app switched it
      on, so the only route was hand-editing a file.
- [ ] **`showLineNumbers: true`** in settings.json has the same effect at
      startup, and the menu tick agrees with it.
- [ ] **The gutter's colours are CodeMirror's, not ours** -- `#f5f5f5`/`#6c6c6c`
      light, `#333338`/`#ccc` dark, hard-coded in its base theme and not derived
      from `variables.css`. Measured in `frontend/harness/gutter.html`. Judge
      whether they sit right against the editor in both themes; if not, they need
      the same treatment `editor/theme.ts` already gives the active-line
      highlight for exactly this reason.
- [ ] **`insertSpaces: true` with `tabSize: 4`** -- Tab inserts four spaces.
      Arrow back over them: four presses, not one.
- [ ] **`insertSpaces: false`** -- Tab inserts one tab character, and `tabSize`
      changes how wide it looks without changing the file's bytes. Save and
      reopen in another editor to confirm what is actually on disk.
- [ ] **Select several lines and press Tab** -- all of them indent, rather than
      the selection being replaced by an indent. Shift+Tab outdents.
- [ ] **Tab still escapes the editor after Escape.** Press Escape, then Tab:
      focus leaves the editor instead of indenting. CodeMirror enables this for
      two seconds after Escape, by itself.
- [ ] **Ctrl+M is the sticky version** -- press it and Tab moves focus until it
      is pressed again. This comes from `defaultKeymap`, not from us.
- [ ] **A hand-edited `"tabSize": 0`** does not make Tab insert nothing; the
      value is clamped to 1. `999` clamps to 16.
- [ ] **Open a new tab after changing the settings** -- it picks up the same
      line numbers, width and indent behaviour as the first one. New tabs build
      their own `EditorState`, so this is a separate path from the live view.

## Scroll sync — the editor's end is the preview's end

Owner report: with a very tall image at the end of a document, scrolling the
editor all the way down left the preview short of its own bottom -- **and only
when scrolling gradually**. A single jump to the end worked, which is what made
it look intermittent.

Cause: `endpoints()` derived the saturation line from `view.contentHeight`,
CodeMirror's *estimate* for lines outside the rendered viewport, while the live
mapping uses the scroller's real geometry. An overestimate put the anchor on a
line the editor could never reach, and every measured anchor past it is
discarded -- so whatever sat in the gap was unreachable. Measured at 2311px of
a 2400px image. The jump case rebuilt the anchors at a moment the estimate
happened to agree.

`frontend/harness/scrollsync.html` reproduces it: jsdom reports every scroll
dimension as 0, so `endpoints` returns nothing there and none of this is
reachable in the unit tests without stubbing the geometry.

- [ ] **Put a tall image at the end of a document** and scroll the editor to the
      bottom **with the wheel, gradually**. The preview ends at its own bottom.
      Then do it again with Ctrl+End, and by dragging the scrollbar.
- [ ] **The same with the image in the middle** -- both panes still line up on
      the text after it.
- [ ] **Scroll the preview to its bottom instead.** The editor follows to its
      own end. The reverse direction saturates earlier by nature: the image is
      one editor line and half the preview, so the last stretch of preview maps
      to no editor movement at all.
- [ ] **Jumpiness through a tall image is expected**, not a defect: one source
      line is hundreds of rendered pixels, so the editor has only one line of
      scroll to spend there. This is accepted; what must not happen is
      content that cannot be reached at all.
- [ ] **A document with no images** still tracks smoothly end to end, in both
      directions -- the fix must not have cost the middle its interpolation.

## Scroll sync — the caret hybrid

Agreed after the end-clamp fix: **an addition to scroll sync, not
a replacement.** Design §4.17 still rejects driving the whole mapping from the
caret, because the caret does not move when you use the wheel, so the other pane
would freeze during ordinary scrolling. The two gestures keep separate mappings
and the last one wins.

Measured in `frontend/harness/scrollsync.html`: alignment was exact (699/699,
133/133, 312/312 pixels from each pane's top).

- [ ] **Click a line in the editor.** That line moves to the same height in the
      preview. It works for a line already on screen -- the point is that the two
      panes line up, not merely that the line becomes visible.
- [ ] **Arrow or Ctrl+End to a distant line.** Same thing, after the editor
      scrolls to it.
- [ ] **Now scroll with the wheel without touching the caret.** The preview
      follows the *top line* as before. The caret must not be holding it in
      place.
- [ ] **Near the top of a document**, the preview may not be able to match --
      matching would mean scrolling above its own top, so it stops at 0. Expected.
- [ ] **Type at the end of a long document.** The preview keeps up rather than
      lagging behind the caret.
- [ ] **Turn sync scroll off** (settings `preview.syncScroll`). Neither gesture
      moves the other pane.
- [ ] **Switch to a tab that is not in split view and move the caret there.**
      Nothing moves in the pane belonging to the other document.
- [ ] **At the very bottom, with the image filling the preview, click a line in
      the editor.** The preview jumps to put that line at the same height --
      leaving the image behind if the line is near the top of the editor's
      viewport. It must not nudge slightly *upward* from the end and land on the
      wrong text: that was the report, and it happened because the caret
      was reading the *scroll* mapping, which answers "the bottom" for any line
      in the last screenful by design.
- [ ] **Click the last few lines before the image.** Each lands at its own
      height, not at the pane's end.
- [ ] **The end still clamps.** Scroll to the bottom after clicking around --
      this is the sequence that reintroduced the bug in the harness, because the
      caret path gives the anchor cache another chance to be built at an awkward
      moment.

## The preview sticks (H.3, `editor.defaultViewMode`)

Reported in testing: *"if I open the preview and I close the app or open
another document the preview disappears and I need to enable it again."*

`viewMode` is per document by design (Checkpoint F), and all three places that
mint a `Document` wrote a literal `'source'` into it — so nothing could carry
the mode from one document to the next, and `editor.defaultViewMode` was read
by nobody. View > Preview now writes the setting, the same way word wrap, line
numbers, the status bar and the outline always have.

**A note on what to expect from the first launch after this build.** Your
settings.json already says `"defaultViewMode": "source"`, so Hashpad opens in
source mode exactly as before. It becomes sticky from the first time you open
the preview, not before.

- [ ] **Open the preview, then File > New.** The new tab has the preview too.
- [ ] **Open the preview, then open a file** (Ctrl+O, or drop one on the
      window). Same — the pane stays, showing the file you just opened.
- [ ] **Close the preview, then open a document.** It stays closed. Sticky runs
      in both directions; it is not "preview always on".
- [ ] **Open the preview, close Hashpad, start it again.** It comes back with
      the preview already showing, and no visible flicker of a source-only
      window first — the pane is mounted before the window appears, the same as
      the theme and the fonts.
- [ ] **Check settings.json** (`%APPDATA%\Hashpad\settings.json`) after each
      toggle: `editor.defaultViewMode` reads `"split"` or `"source"` to match.
- [ ] **Tabs still keep their own modes.** With the preview open on one tab,
      switch to another and turn it off there; switch back and the first tab
      still has it. The setting is the mode a *new* document opens in, not a
      window-wide override.
- [ ] **Hand-edit `defaultViewMode` to nonsense** (`"preview"`, `""`) and
      launch. Hashpad opens in source mode rather than in a mode that renders
      nothing. It is a hand-editable file, so this is a trust boundary.

## Checkpoint H.3 — the encoding a new document is written as

`files.defaultEncoding` reaches **untitled** documents only. An opened file
keeps the encoding Go detected on read (SPEC §3.1) and is written back the same
way — a default that overrode detection would transcode your file the first
time you saved it.

There is no UI for this until H.4's settings dialog, so these checks need
`%APPDATA%\Hashpad\settings.json` edited by hand and the app restarted.

- [ ] **Default (`"utf-8"`).** The status bar reads UTF-8 on the startup tab and
      on File > New. Nothing has changed from before.
- [ ] **Set `files.defaultEncoding` to `"utf-16le"` and relaunch.** The startup
      tab's status bar reads UTF-16 LE, and so does a File > New tab.
- [ ] **The startup tab is not dirty.** No dot on the tab, and closing the app
      asks nothing. This is the one worth looking at twice: the encoding is
      compared against the *saved* encoding to decide dirtiness, so a half-
      applied default shows up as a document you never touched refusing to
      close quietly.
- [ ] **Save that new tab** (Ctrl+S → pick a name). Reopen it: still UTF-16 LE,
      and the bytes on disk are UTF-16 (the file is roughly twice the size of
      the equivalent ASCII, and starts with `FF FE`).
- [ ] **Open an existing UTF-8 file while the default says `"utf-16le"`.** The
      status bar reads UTF-8, not UTF-16 LE. Edit and save it — still UTF-8 on
      disk. The default must not touch a file that was read from disk.
- [ ] **Change one document's encoding from the status bar.** It affects that
      document only: the tab goes dirty (the change reaches disk on the next
      Ctrl+S, like any edit), and a new tab still opens on the settings value.
      Picking an encoding for one file is not a preference change.
- [ ] **Hand-edit it to nonsense** (`"utf8"`, `"UTF-8"`, `"utf-16be"`, `""`) and
      relaunch. Everything opens UTF-8. Near-misses matter more than obvious
      garbage here — `"utf8"` is what a person actually types.

## Checkpoint H.4a — the settings dialog (shell + Appearance)

Ctrl+, or File > Settings. This is the **first slice**: the dialog itself and
the Appearance group. Editor, Files and Advanced arrive in H.4b/H.4c — an empty
group is worse than an absent one, so their legends are not there yet.

Measured in `harness/settings.html` (jsdom has no `showModal()`, no top layer
and no layout, so none of the below is visible to the test suite): the label
column and the control column each line up across all three rows, the dialog is
560×325 and inside the viewport, and the body is the thing that scrolls.
Contrast, resolved through a canvas rather than parsed from the computed string
— `--accent` is an `oklab()` and a regex silently drops its minus signs:

| | light | dark |
|---|---|---|
| Title / labels | 17.4 | 12.2 |
| Legend / hints | 8.9 | 6.9 |
| Control text | 15.7 | 13.5 |
| Close button | 4.5 | 8.2 |

- [ ] **Ctrl+, opens it**, with the caret in the editor and again with focus
      somewhere else (a tab, the toolbar, the preview).
- [ ] **File > Settings… opens the same dialog**, and shows `Ctrl+,` beside it.
- [ ] **Escape closes it. The Close button closes it.** There is no OK and no
      Apply, deliberately (SPEC §6.13).
- [ ] **The background is inert while it is up** — clicking the editor behind it
      does nothing, and Ctrl+S does not start a save behind the prompt.
- [ ] **Theme.** Change it in the dialog; the app retints at once, and View >
      Theme shows the same choice when you reopen the menu. Both directions:
      change it from the View menu, reopen the dialog, the dropdown agrees.
- [ ] **Accent colour.** Drag around the picker — the app retints live, and the
      file is written once you settle rather than on every movement.
- [ ] **Interface font size.** The chrome resizes as you type. Clear the field
      to retype it: the app must not jump to 14 and write it.
- [ ] **Close inside the first moment after a change** (pick a colour, press
      Escape immediately). Relaunch: the colour survived.
- [ ] **Look at it in dark mode.** Numbers above say it is legible; whether it
      looks right is yours to judge.

### For your judgement, not fixed

- **Input borders are below WCAG's 3:1 for non-text UI** — 2.17 light, 1.69
  dark. It is `--border-strong` against `--bg-elevated`, the same pair the
  confirm dialog's buttons already use, so it is an app-wide token question
  rather than something this one dialog should answer on its own.

## Checkpoint H.4b — the Editor group

Eight controls, in three kinds by who owns the value. That split is the thing
to poke at, because getting it wrong makes a control that looks like it works
and writes to the wrong place.

- **Typography** (font, size, line height) — CSS custom properties only.
- **Word wrap, line numbers, tab width, insert spaces** — a store field *and* a
  compartment on the running editor, so the open tab changes and the next tab
  is built the new way. Shared with the View menu through `settings/live.ts`.
- **New documents open in** — a store field, also written by the preview toggle.

Measured in `harness/settings.html`: 11 rows across two groups, every label at
one left edge and every control at one right edge, the dialog capped at 640px
with 113px scrolling inside the body.

- [ ] **Font, size, line height.** The editor retypesets as you type in each.
      Zoom (Ctrl+Plus) still works afterwards — the size tokens are
      `calc(Npx * var(--zoom))`, and overwriting them with a plain value
      disables zoom silently.
- [ ] **Change the font size, then the line height straight after.** Close and
      relaunch: *both* survived. Only the second used to — one pending write
      replaced the other inside the debounce window.
- [ ] **Word wrap and Line numbers.** The open tab changes immediately, and
      View > Word Wrap / Line Numbers show the same state. Toggle from the
      View menu instead, reopen the dialog: the checkboxes agree.
- [ ] **Tab width and Insert spaces.** Press Tab in the editor after each — the
      indent matches. Change the tab width and confirm line numbers did *not*
      turn off with it: the three share one object, and a partial change that
      rebuilt it instead of merging would reset its siblings.
- [ ] **New documents open in → Editor and preview.** Ctrl+N: the new tab has
      the preview. The tabs already open are unchanged — the mode is per
      document, so this only decides what the *next* one opens as.
- [ ] **Only two options in that dropdown.** There is no Live: the mode exists
      in the type and renders exactly like Source, so offering it would be a
      control wired to nothing.
- [ ] **The dialog scrolls** rather than growing past the window, and the
      Close button stays visible at the bottom while it does.
- [ ] **Clear any number field to retype it.** Nothing jumps to a default and
      nothing is written until you type a real value.

## Checkpoint H.4c — Files, Advanced, and Reset to default

The dialog is complete: four groups, 17 rows. Measured in
`harness/settings.html` — one label column, one control column, 527px of scroll
inside a body capped at 640px, and the actions row pinned below it so Close
never walks off the bottom. Reset and Close sit 296px apart.

Preview typography joined **Appearance** rather than getting a group of its own:
SPEC §6.13 names four groups and Preview is not one of them, and these are fonts
and sizes exactly like the three already there.

- [ ] **Preview font and size.** With the preview open, both change it live.
- [ ] **Image folder.** Change it, then paste an image into a saved document —
      it lands in the new folder. Go re-reads the setting on every image save,
      so this needs no restart.
- [ ] **Encoding for new documents.** Ctrl+N picks it up; a file you *open*
      keeps its own encoding, which is the whole point.
- [ ] **Maximum text width.** Type a number and the column narrows live; set it
      to **0** and the limit is gone. Zero has to be reachable from the spinner
      — it is the only way to say "no limit", and the capped column was reported
      as a defect twice.
- [ ] **Scroll the preview with the editor.** Turn it off, scroll the editor:
      the preview stays put. Turn it back on: it follows again.

### Reset to default

- [ ] **It asks first**, and **Cancel is the highlighted button** — the opposite
      of the other prompts in this app, because this one asks whether to throw
      work away rather than whether to keep it.
- [ ] **Cancel changes nothing.** Check `settings.json` is untouched.
- [ ] **Reset puts the running app back**: theme, accent, all four fonts, word
      wrap, line numbers, tab width, the content width, sync scroll, the status
      bar and the outline sidebar — without a restart. The dialog itself
      rebuilds, showing the defaults rather than what you just discarded.
- [ ] **Two things wait for the next launch**: the pinned toolbar buttons and
      the toolbar's visibility. Both are written to disk immediately; the
      toolbar seeds its list once at startup and nothing can re-seed it. The
      prompt says so.
- [ ] **The window keeps its size**: it is written again at every close.

### For your judgement, still not fixed

- Input borders remain below WCAG's 3:1 for non-text UI (2.17 light, 1.69 dark),
  and the Reset button's border is the same token pair. Unchanged from H.4a: it
  is `--border-strong` on `--bg-elevated`, which the confirm dialog's buttons
  already use, so it is an app-wide token question.

## Checkpoint H.5 — autosave

SPEC §3.2: "off by default. Offer it in settings as an opt-in **for saved files
only** (never silently creates files)." That parenthesis is the whole design —
`saveDocument` falls back to Save As for a document with no path, so autosave
filters untitled documents out itself rather than trusting the save path to be
polite. A file picker on a timer is the worst thing this feature could do.

Debounced from the last edit, not run on an interval: `autosaveDelayMs` is named
for a delay. The trade is that continuous typing with no pause never saves.

Both controls are in the Files group, added now rather than with H.4c so they
never shipped wired to nothing.

- [ ] **Off by default.** A fresh install writes nothing on a timer.
- [ ] **Turn it on with a saved file open, type, and stop.** Two seconds later
      the dirty dot clears with no keypress. Check the file on disk.
- [ ] **Turn it on with an *untitled* tab.** Type and wait. **No save dialog
      appears**, ever, and the tab stays dirty. This is the one to be sure of.
- [ ] **Keep typing without pausing** for longer than the delay: nothing is
      written until you stop. Each keystroke pushes the write back.
- [ ] **Turn it on while a file is already dirty and you have stopped typing.**
      It saves within the delay — it must not wait for another keystroke.
- [ ] **Turn it off mid-countdown** (type, then untick within the delay).
      Nothing is written.
- [ ] **Edit a file, switch to another tab inside the delay.** The tab you left
      still gets saved — autosave covers every dirty saved document, not only
      the one in front.
- [ ] **Change the delay** and confirm the new one takes effect immediately,
      including shortening one that is already counting down.
- [ ] **Type below the floor** in the delay field (say `5`). It is corrected to
      200, and the field shows 200 rather than the number you typed.
- [ ] **Make a file read-only, edit it with autosave on.** The tab stays dirty
      and no dialog appears; the error goes to the log. Other tabs still save.
- [ ] **Autosave plus Reset to default** turns it back off, immediately.
- [ ] **Quit with autosave on and an untitled dirty tab.** You are still
      prompted — the prompt is what stands in for the save that cannot happen.

## Checkpoint H.6 — Autosave in the File menu

In File rather than View, where the app's other checkable toggles live: this one
changes what *saving* does, not what is on screen, and VS Code — the closest
analogue with the same four menus — puts it at File > Auto Save. Labelled
"Autosave" to match the settings dialog exactly; two names for one setting is
two things to look for.

- [ ] **File > Autosave ticks and unticks**, and the editor starts and stops
      saving on the timer to match.
- [ ] **It agrees with the settings dialog, both ways.** Toggle it in the menu,
      open Settings — the Files group's checkbox matches. Toggle it there,
      reopen the File menu — the tick matches.
- [ ] **It sits directly under Save As**, not at the bottom under Exit.
- [ ] **Reset to default unticks it**, immediately.

## Checkpoint H.7 — the Tabs menu

Thirteen tab commands out of View into a new **Tabs** menu between View and
Help: Next, Previous, Move Left, Move Right, Go to Tab 1–9. Command ids are
unchanged, so every keybinding and every route is untouched — this is purely
which menu they render in. Recorded as design §4.20, since SPEC §6.1 draws four
menus and there are now five.

Close Tab and Reopen Closed Tab stay in **File**: Ctrl+W there is a strong
enough Windows convention to outweigh the consistency argument.

Menu separators arrived with it. Measured in `harness/menus.html` (jsdom can
prove a `div[role=separator]` is in the right place and nothing about whether it
is visible): 1px, flush to the inside of the popup border, and

| | light | dark |
|---|---|---|
| `--border` (first attempt) | 1.48 | **1.18** |
| `--border-strong` (shipped) | 2.17 | 1.69 |

1.18:1 is not a divider, it is a rendering artefact — that's why the token
changed.

- [ ] **Tabs sits between View and Help**, and everything in it works from
      there: Next/Previous, Move Left/Right, and Go to Tab 1–9.
- [ ] **Every shortcut still works** unchanged — Ctrl+Tab, Ctrl+Shift+Tab,
      Ctrl+Shift+Left/Right, Ctrl+Alt+1…9. Moving the menu entry did not touch
      the keymap.
- [ ] **View is short again**: themes, then the display toggles, then zoom and
      full screen, in three groups with a line between each.
- [ ] **Close Tab and Reopen Closed Tab are still in File.**
- [ ] **Arrow keys skip the dividers.** Open Tabs, hold Down — focus never
      stops on a line, and it wraps from Go to Tab 9 back to Next Tab. Up from
      Next Tab goes straight to Go to Tab 9.
- [ ] **Left/Right still walks all five menus**, including in and out of Tabs.
- [ ] **Look at the dividers in dark mode.** They are the faintest thing added
      in this checkpoint; if they read as invisible to you, say so — the number
      says 1.69 and that is a judgement call, not a pass.

### For your judgement, still not fixed

- The divider's 1.69:1 in dark is the same `--border-strong` on `--bg-elevated`
  pair as the settings dialog's input borders, still below WCAG's 3:1 for
  non-text UI. One app-wide token decision, not three local ones.

## Checkpoint H.8 — pinning from the ⋯ overflow

Right-click already pinned from the toolbar *row* and had since Checkpoint G.
It was asked for in the `···` list, which is where the full set of
commands is — and so where you are when you decide you want one on the row.

**Left-click runs the command, right-click pins it**, on the same item. The
first design routed right-click to a *second* popup, on the grounds that
`PopupItem.checked` renders `role="menuitemcheckbox"` and announcing a checkbox
while the click runs a command lies to a screen reader. This was pushed back on —
two popups for one simple task is not intuitive — and was right: `popupmenu.ts`
already separates the visual tick from the semantics, they were only coupled in
one branch. A `marker` draws the tick, keeps `role="menuitem"`, and puts
"pinned to toolbar" in the accessible name instead.

- [ ] **Open ⋯.** The commands already on the toolbar are ticked and bold; the
      rest are plain.
- [ ] **Left-click one.** It runs, exactly as before. Nothing gets pinned.
- [ ] **Right-click one.** It appears on the toolbar, its tick fills in, **and
      the list stays open.** Right-click two more without reopening ⋯.
- [ ] **Right-click a ticked one.** It leaves the toolbar and unticks.
- [ ] **Right-click on the toolbar row still works** — that menu is unchanged.
      Right-click now means the same thing in both places.
- [ ] **Escape after pinning** closes the list and puts focus back on the ⋯
      button — not nowhere. The row is rebuilt under the popup each time you
      pin, so the button you started from no longer exists; the popup re-points
      itself at the new one.
- [ ] **Reopen the app.** The pins survived.
- [ ] **Shift+F10 or the Menu key** on a focused item does the same as
      right-click. That is how Windows context menus are reachable without a
      mouse, and the toolbar row already relied on it.

## Checkpoint H.9 — the asset handler's path checks

Nothing user-visible changed. The route that serves images to the preview swapped
a hand-rolled anchoring check for `filepath.IsLocal`, matching what `images.go`
already used, and gained the device-name tests it had none of.

Worth knowing rather than checking: the swap adds **no** protection. Measured
input by input, every path `IsLocal` rejects was already refused by another
layer — and a bare `NUL` was being refused by the *extension allow-list*, which
is why that list is load-bearing security rather than a content-type nicety.

- [ ] **Images still render in the preview** from a document's own folder and
      from a subfolder of it. That is the whole behavioural surface here.
- [ ] **A document saved at a drive root** (`C:\notes.md`) still shows its
      images — that path shape is what the anchoring check exists for.

## The three budgets (SPEC §2.3)

Binary under 25 MB, cold start under 500 ms, under 100 MB RAM with five tabs.
The RAM one is a **recorded miss** — see design §4.21. It is a Chromium floor,
not something this code can reduce; measured at 135.4 MB.

- [x] **Binary.** `build/bin/Hashpad.exe` under 25 MB. Was 12.7 MB at H.9.
      *Confirmed 2026-08-31, measured: 12.71 MB, half the budget. The portable
      exe is byte-for-byte the same size; the installer is 6.70 MB.*
- [ ] **RAM.** Open five tabs, then walk the process tree *down from
      `Hashpad.exe` by parent PID* — not by image name, because Windows runs its
      own `msedgewebview2` processes under `SharedWebView\EBWebView` and those
      are not ours. Sum `WorkingSetPrivate` from
      `Win32_PerfRawData_PerfProc_Process` across the tree. Compare against
      **135 MB, not 100**: the budget is a documented miss, and what matters now
      is that it has not grown.
- [ ] **Cold start.** Still unmeasured on the native side. The JS half is
      ~90–142 ms with IPC stubbed (+21 ms when the preview restores); process
      start and WebView2 init are not. Measure a **second** launch — a freshly
      downloaded unsigned exe pays a one-off Defender and SmartScreen cost of
      seconds that has nothing to do with the app.

## Checkpoint H.10 — one tab per file

Reported in testing: the same file could be opened repeatedly, each time
getting its own tab. Two tabs over one path are two buffers that drift apart,
and then whichever is saved second silently wins — so this was a data-loss
shape, not a tidiness one.

The existing tab is **focused** rather than the request being ignored. "Nothing
happens" is right only when that tab is already in front; when it is a
background tab, Open would otherwise appear to have done nothing at all.

- [ ] **Open a file, then open the same file again.** No second tab, and the
      first one comes to the front.
- [ ] **With that file in a background tab**, open it again from the dialog.
      It comes forward. This is the case where doing literally nothing would
      have looked broken.
- [ ] **Type into a file without saving, then open the same file again.** Your
      unsaved text is still there — the tab is left completely alone rather than
      re-read from disk. This is the one worth being sure of.
- [ ] **Re-open the file that is already in front.** Nothing moves, including
      the caret and the scroll position.
- [ ] **Drop the same file on the window twice.** Same behaviour as the dialog —
      both routes go through one guard.
- [ ] **Close a file, open it again from the dialog, then Ctrl+Shift+T.** No
      duplicate. Reopen-closed reaches the same guard.
- [ ] **Two different files still get two tabs.**

### Known ceiling, deliberate

The comparison is an exact string match on the path. The same file spelled
differently — `C:\A.md` against `C:\a.md`, or a path carrying `..` — would still
open twice. Every route in arrives with a path the OS produced (the file dialog,
a native drop, or a stored path that came from one of those), so a non-canonical
spelling cannot arise from the UI. If it ever can, the fix is Go's
`os.SameFile`, which compares file identity rather than text.

## Checkpoint I.1 — open-with and single instance

SPEC §6.4 asks that double-clicking a `.md` in Explorer open it in the running
Hashpad rather than launch a second one. Nothing implemented it: `main.go` never
read `os.Args`, so registering file associations in I.3 would have produced an
app that launched on a double-click and showed an empty untitled tab.

The file associations are not registered yet — that is I.2 and I.3 — so these
checks drive the same code from a terminal instead. Every route the association
will use goes through the same two calls.

Run these from the folder holding `Hashpad.exe`, with a `notes.md` and an
`other.md` somewhere handy.

### One launch

- [x] **`.\Hashpad.exe notes.md`** opens that file in a tab, not an untitled one.
      *Confirmed 2026-08-30, owner.*
- [ ] **`.\Hashpad.exe notes.md other.md`** opens both, in that order.
- [ ] **`.\Hashpad.exe C:\full\path\to\notes.md`** works the same as the relative
      form.
- [ ] **`.\Hashpad.exe`** with no argument still opens an untitled tab, as before.
- [ ] **`.\Hashpad.exe missing.md`** opens an untitled tab and does not hang or
      error — the path is dropped because there is no file there.
- [ ] **`.\Hashpad.exe some-folder`** does the same. Only regular files open.

### A second launch, while it is already running

This is the part SPEC §6.4 is actually about.

- [x] **With Hashpad open, run `.\Hashpad.exe other.md`.** No second window
      appears. `other.md` opens in the window already running, and that window
      comes to the front.
      *Confirmed 2026-08-30, owner: two launches with different files landed as
      two tabs in one window.*
- [ ] **Minimise Hashpad, then run `.\Hashpad.exe other.md`.** It restores rather
      than blinking on the taskbar. Both the unminimise and the show are needed —
      a minimised window is already "shown" as far as the show call is concerned.
- [ ] **With Hashpad open, run `.\Hashpad.exe` with no argument.** The window
      still comes forward. Launching Hashpad is a request to see Hashpad, even
      without a file.
- [ ] **Run `.\Hashpad.exe notes.md` twice while it is running.** The second one
      switches to the existing tab rather than opening a duplicate — H.10's rule,
      reached through this route too.
- [ ] **Type into a tab without saving, then launch again with that same file.**
      Your unsaved text is still there.
- [ ] **You can no longer open two Hashpad windows.** That is the point of the
      lock and what SPEC §6.4 asks for, but it is a change from every build
      before this one.

### The race worth trying

- [ ] **Double-click `Hashpad.exe`, and while it is still starting, launch it
      again with a file.** The file opens. This is the case the code goes out of
      its way to handle: Wails creates the window that receives a second launch's
      message at the *top* of its startup and tells our code the app has started
      at the *bottom*, with the whole of WebView2's initialisation in between. A
      launch landing in that gap has nowhere to send an event, so Go queues the
      paths and the frontend collects them when it comes up. Getting this wrong
      is not a lost file but a crash — the running app would panic on a context
      that does not exist yet.

### Known ceiling, deliberate

`Hashpad.exe --anything` treats the argument as a path, finds no file there, and
drops it. There are no command-line options, so there is nothing to confuse it
with; if options are ever added, they have to be parsed before this runs.

## Checkpoint I.2 — packaging metadata and file associations

Until now the executable shipped with no identity at all: `wails.json` had an
empty `author` block and no `info` section, so Explorer's Properties dialog was
blank in every field. It also built as `hashpad.exe`, where SPEC §9 asks for
`Hashpad.exe`.

The file associations are *declared* here and *registered* in I.3, so nothing in
Explorer changes yet — the installer does that.

- [ ] **Right-click `Hashpad.exe` → Properties → Details.** It should read:
      Product name **Hashpad**, Product version **whatever `wails.json`'s
      `info.productVersion` says**, File version the same with `.0` appended,
      Company **Hashpad**, Copyright **© 2026 Hashpad**, and File description
      **Hashpad**. Blank fields here mean the version resource did not link.
      *Written against the file rather than a literal, because a number spelled
      out here goes stale on every release and the check then passes by
      agreeing with an old expectation.*
      *Confirmed 2026-08-31, measured: all six strings read back through
      `Shell.Application`'s `GetDetailsOf`, which is the reader the section
      below names as the one that agrees with Explorer. Still worth a human
      glance at the real dialog, since that is where a user meets it.*
- [x] **The file is named `Hashpad.exe`, capital H.** Windows does not care
      about the case when you type it, so the old `.\hashpad.exe` still runs it.
      *Confirmed 2026-08-31, measured: `build/bin/Hashpad.exe`, 12.71 MB.*
- [ ] **The icon still looks right** at the sizes Explorer uses — the icon
      resource is rebuilt by the same step that adds the version information, so
      a mistake there would show up here first.

### Worth knowing: what does *not* read this

Do not check this with PowerShell's `(Get-Item x).VersionInfo`, or with
`[System.Diagnostics.FileVersionInfo]`. Both report every string field as empty
for this binary even when the resource is correct and Explorer displays it
perfectly — verified by dumping the resource out of the executable, where all
six strings are present and well-formed under a valid `040904b0` block. The
reader that agrees with Explorer is the shell itself, via
`Shell.Application`'s `GetDetailsOf`.

That is a measurement trap, not a defect, and it cost a rebuild to find. The
same trap would make a future "the version info is broken" report a false alarm.

### Resolved in J.1: markdown files have their own icon

This section used to record a deliberate ceiling -- that associated files got the
*application* icon, because Hashpad had no document icon to give them. Reported
as unintuitive, which it was: every markdown file on the machine showed Hashpad's
"H", so the icon said "this is Hashpad" where it needed to say "this is a
markdown file".

`build/windows/mdicon.ico` now carries ".MD" on the same white rounded tile as
the application icon -- a family, told apart by the glyph. It is generated by
`scripts/make-icons.ps1` rather than hand-drawn, so it can be reviewed and
adjusted, and it renders **each size separately** rather than downscaling one
image: text hinted at 16px is legible in a way a shrunk 1024px tile is not.

Two things learned the hard way and worth knowing before touching it:

- **Wails needs `build/mdicon.png` as well**, and fails the build outright
  without it -- `iconName` in wails.json drives asset generation from a PNG. The
  installer nonetheless ships the hand-built `.ico`; `wails_tools.nsh` copies
  `..\mdicon.ico` into the install folder and registers *that*.
- **PowerShell unrolls a returned array.** `return $bytes` from the frame
  function emitted several hundred individual bytes, and the script wrote a
  structurally valid 142-byte icon -- correct header, no image data -- rather
  than failing. `return , $bytes` is the fix and the comment says so.

## Checkpoint I.3 — the portable build keeps to its own folder

Two executables now come out of one codebase, differing in a single link-time
marker: the portable one **creates** `settings.json` beside itself on first
launch, the installed one never does. Which file wins once one exists is the
same in both (SPEC §6.13), so dropping the file next to any copy by hand still
makes that copy portable.

**Put the two exes in separate folders for these checks.** In one folder they
would share the same `settings.json`, which is correct behaviour and a
confusing thing to test against.

### The portable build

- [ ] **Put `Hashpad-portable.exe` alone in an empty folder and run it.** A
      `settings.json` appears beside it, holding the full defaults — readable
      and hand-editable, not an empty stub.
- [ ] **Change a setting, close, reopen.** It persisted, and
      `%APPDATA%\Hashpad\` was never created.
      *Half confirmed 2026-08-30, owner: the persistence holds. Whether
      `%APPDATA%\Hashpad\` stayed absent was not looked at, and that is the
      half that says the portable build is really keeping to its own folder.*
- [ ] **Edit `settings.json` by hand — say set the theme to `"dark"` — then
      relaunch.** Your edit survives. This is the one worth being sure of:
      seeding runs on *every* launch, not just the first, so a version that
      wrote unconditionally would silently reset everything you had changed,
      every time you started the app.
- [ ] **Move the exe and its `settings.json` to another folder together.** Your
      settings come with it. That is the whole point.
- [ ] **Move only the exe, leaving `settings.json` behind.** It seeds a fresh
      one — the settings did not follow, which is the honest consequence of
      leaving them.

### The installed-style build

- [ ] **Put `Hashpad.exe` alone in a different empty folder and run it.** No
      `settings.json` appears beside it. Settings go to
      `%APPDATA%\Hashpad\settings.json` as before.
- [ ] **Copy a `settings.json` next to `Hashpad.exe` by hand and relaunch.** It
      uses that file instead. SPEC §6.13's escape hatch, and it is deliberately
      not conditional on which build you have.

### Awkward places

- [ ] **Run the portable exe from a read-only location** — a locked folder, or a
      CD/read-only share if you have one. It still starts. It stops being
      portable and falls back to `%APPDATA%`, which is the honest outcome rather
      than refusing to launch.

### Known ceiling, deliberate

Running the portable exe straight out of `Downloads\` drops a `settings.json`
into `Downloads\`. That is what portable means, and it is why the installed
build does not do it — but it will surprise someone who expected a program to
keep to itself. Giving it its own folder is the intended use.

## Checkpoint I.5 — the installer

`Hashpad-amd64-installer.exe`, 6.7 MB. **None of this is covered by any
automated test** — an installer is registry writes, shortcuts and shell state,
and the only way to know it works is to run it and then look at Windows.

Four deliberate departures from the Wails template, each required by SPEC §9:
the install scope is chosen at run time rather than fixed at build time, file
associations are opt-in, the uninstaller *offers* to remove settings instead of
deleting them silently, and the desktop shortcut is opt-in too.

**Do these on a machine you are willing to install on, and do the uninstall
checks as well** — a half-tested uninstaller is how a machine collects debris.

### Installing, per-user (the default)

- [x] **Run the installer.** UAC prompts immediately, before any page appears,
      and says "Publisher: Unknown". Both are expected: Windows fixes elevation
      before the program starts, so an installer that asked first and elevated
      afterwards is not possible without a third-party plugin.
      *Confirmed 2026-08-31, owner.*
- [x] **The options page appears after Welcome.** "Just me" is preselected, and
      both checkboxes are **unticked**. The associations checkbox being unticked
      by default is what makes SPEC §9's "never forced" true rather than merely
      available.
      *Confirmed 2026-08-31, owner: the page was reached and used. Whether the
      three defaults were exactly as described was not read back item by item.*
- [ ] **The directory page shows `%LOCALAPPDATA%\Programs\Hashpad`** — it should
      have followed the scope choice, not shown Program Files.
- [x] **Finish, with "Run Hashpad" ticked.** It launches.
      *Confirmed 2026-08-31, owner: the installed Hashpad ran.*
- [x] **Start menu has a Hashpad entry.** No desktop shortcut, because you left
      that unticked.
      *Confirmed 2026-08-31, owner.*
- [ ] **Settings → Apps → Installed apps lists Hashpad**, with the version
      `wails.json` declares and a publisher of Hashpad.
      *The entry exists -- the uninstall below was reached through it. The
      version and publisher strings shown there were not read.*

### Installing, all users

- [ ] **Run it again and choose "All users on this computer".** The directory
      page now offers `C:\Program Files\Hashpad`.
- [x] **Tick the associations checkbox this time.**
      *Confirmed 2026-08-31, owner. Which install scope it was ticked under was
      not recorded.*
- [x] **After installing, a `.md` file in Explorer shows the Hashpad icon**, and
      double-clicking it opens that file in Hashpad — not an empty tab. This is
      the check that I.1 and I.2 were building toward, and the first time the
      whole chain is exercised.
      *Confirmed 2026-08-31, owner: a `.md` double-clicked from Explorer opened
      in Hashpad. The icon half was not separately reported; it is written by the
      same registry step as the association, and a missing one would be visible
      at a glance next time Explorer is open.*
- [ ] **Right-click a `.md` file → Open with.** Hashpad is listed.
- [ ] **`.markdown`, `.mdown` and `.mkd` behave the same.** All four were
      registered, or none were.
- [ ] **Double-click a second `.md` while Hashpad is open.** It opens as a tab
      in the existing window; no second Hashpad appears. This is the whole point
      of I.1, reached the way a real user reaches it.

### Uninstalling — the half that is usually untested

- [x] **Uninstall from Settings → Apps.** It asks whether to remove your
      settings, and **No is the highlighted default.** Choose **No**.
      *Confirmed 2026-08-31, owner: the uninstall ran from there and completed.
      Which button carried the default was not read back.*
- [ ] **`%APPDATA%\Hashpad\settings.json` still exists.** Keeping settings
      through a reinstall is the point; losing your theme and toolbar layout
      because you clicked through a dialog is not.
- [x] **The Start menu entry, the desktop shortcut and the install folder are
      gone.**
      *Confirmed 2026-08-31, owner: "installing and uninstalling works fine" --
      the machine was left clean.*
- [ ] **`.md` files went back to whatever opened them before** — not to nothing.
      The uninstaller restores the previous association rather than assuming
      Hashpad owned the extension.
- [x] **Hashpad no longer appears in Installed apps.**
      *Confirmed 2026-08-31, owner: the installer was run again afterwards and
      offered a fresh install rather than the maintenance page, which is the
      same registry key read back.*
- [ ] **Install and uninstall once more, this time answering Yes** to the
      settings question. `%APPDATA%\Hashpad` is gone.

### Known ceilings, deliberate

**The UAC prompt appears even for "Just me".** Windows decides a process's
elevation before it runs, so a single installer cannot ask first and elevate
only if needed without bundling a third-party plugin. Two separate installers
would avoid it; one installer that asks is the trade that was chosen.

**A machine-wide uninstall removes only the settings of the account running
it.** Settings live per-user under `%APPDATA%`, and reaching into other users'
profiles would be overreach rather than thoroughness.

**Upgrading over an existing install is untested.** Installing again to the same
directory should overwrite the executable, but nothing here has exercised it, and
NSIS does not do it for free.

## Checkpoint I.5a — the installer looks finished, and knows it is installed

Two reports from running the real installer.

**"It doesn't look finished."** The progress page stopped at 100% showing a
"Next" button and waited there, which reads as a step still to come rather than
a completed install. `MUI_FINISHPAGE_NOAUTOCLOSE` was doing that and has been
removed. The uninstaller was worse: it had **no completion page at all** and
ended on its progress page.

**"Running the installer again just installs it again."** It now detects the
existing installation and offers Repair, Change options, or Uninstall.

### The finish pages

- [x] **Install.** When the progress bar reaches 100% it moves to a finish page
      by itself, headed **"Hashpad is installed"** and saying so in a sentence.
      No stopping on the progress bar.
      *Confirmed 2026-08-31, owner: this was the reported defect, and the
      installer was run again after the fix without it being raised.*
- [ ] **That page's button reads "Finish"**, not "Next" or "Close".
- [ ] **"Run Hashpad now" is ticked.** Clicking Finish launches Hashpad and
      closes the installer.
- [ ] **Untick it and click Finish.** The installer closes and nothing launches.
- [ ] **Show details on the finish page still shows the install log** — removing
      the wait did not remove access to it.
- [x] **Uninstall.** It now ends on **"Hashpad has been removed"** with a Finish
      button, instead of stopping on the progress page.
      *Confirmed 2026-08-31, owner: run to completion during the I.5b uninstall
      check below.*

### Running the installer over an existing install

- [x] **With Hashpad installed, run the installer again.** After Welcome there is
      a new page saying Hashpad is already installed, showing the path it is
      installed at, with Repair selected.
      *Confirmed 2026-08-31, owner: "running installer after the program has
      been installed looks good now".*
- [ ] **The directory page does not appear.** Reinstalling somewhere else would
      leave the first copy behind with its own entry in Add/Remove Programs.
- [ ] **Repair.** Goes straight to installing, no options asked. Afterwards the
      file associations and desktop shortcut are **exactly as they were** — not
      reset to the defaults. This is the point of recording them at install time.
- [ ] **Change options.** The options page appears, with your previous choices
      already filled in rather than blank.
- [ ] **On that page the "Install for" radios are greyed out**, with a line
      explaining that uninstalling first is how you change it. Changing scope
      without moving the files would leave the registry in one hive and the
      program in another.
- [ ] **Change the association checkbox and finish.** The change takes effect —
      tick it and `.md` files open in Hashpad; untick it and they stop.
- [ ] **Uninstall from that page.** The existing uninstaller runs to completion,
      and the installer closes afterwards rather than carrying on to install.
- [ ] **With Hashpad *not* installed, run the installer.** The maintenance page
      does not appear at all; it goes Welcome → options → directory as before.

### Known ceiling, deliberate

**Add/Remove Programs still offers only Uninstall**, not Modify or Repair, and
that is deliberate rather than an omission. Its Modify button runs whatever the
`ModifyPath` registry value names — which would have to be the installer, and
the installer is not on disk after installing. Pointing it at `uninstall.exe`
instead would uninstall Hashpad when someone asked to modify it. So the entry
claims only what it can do, and repair lives in the installer, where it works.

## Checkpoint I.5b — the uninstall button, and mojibake in the labels

Two more from running the installer. Both were mine.

- [x] **Run the installer with Hashpad installed, choose Uninstall, click Next.**
      The uninstaller opens and removes Hashpad. Previously the installer just
      closed and nothing happened: the registry's `UninstallString` is stored
      *with its quotes included*, and quoting it again produced
      `""C:\...\uninstall.exe""`, which fails silently.
      *Confirmed 2026-08-31, owner, against the build that fixed it.*
- [ ] **The three options read as plain words** -- `Repair  --  install the same
      files again`, not `Repair  aE"  install...`. NSIS reads a `.nsi` file as
      Windows-1252 unless it has a UTF-8 BOM, so an em dash arrived as mojibake.
      The script is pure ASCII now, and a test enforces it.
      *Half confirmed 2026-08-31, owner: the mojibake is gone. The separator was
      then two dashes rather than one, and the one-dash build has not been run
      by anyone -- so this box is waiting on a look at the labels, nothing more.*
- [ ] **Rename or delete `uninstall.exe` in the install folder, then choose
      Uninstall.** A message says where it expected to find it and what to do
      instead, rather than closing silently. Silence was the original defect;
      this is the same situation handled visibly.

### Why no test covers the first one

`project.nsi` is not executed by anything either suite runs, so nothing could
have caught a bad `ExecWait` short of installing. The encoding half *is* now
covered -- `openwith.test.ts` reads the script and fails on any non-ASCII
character -- because that one is a property of the file rather than of its
behaviour, and a file can be read without being run.

## Checkpoint I.6 -- the Taskfile

SPEC 9's six targets, plus a few that fell out of them. Every one was run except
`dev`, which is a long-running server.

    task                    list every target
    task build              Hashpad.exe into build/bin
    task build:portable     the portable exe into build/bin/portable
    task build:installer    the NSIS installer
    task build:all          all three
    task test               both suites
    task lint               gofmt, go vet, tsc, eslint, prettier
    task measure            the SPEC 2.3 budget report

### The one that needs a person

- [x] **`task dev`.** Hot reload. It never exits on its own, so nothing
      automated can check it -- run it, confirm the window appears, edit
      something in `frontend/src`, confirm the change shows up without a
      rebuild, then Ctrl+C.
      *Confirmed 2026-08-31, owner: a one-word change to a menu label in
      `ui/menubar.ts` appeared in the running window with no rebuild and no
      action taken in the app. The edit was reverted afterwards.*

### Worth knowing

**`task build:installer` prepends NSIS to PATH itself.** NSIS installs to
`C:\Program Files (x86)\NSIS` and adds nothing to PATH, so `wails build -nsis`
otherwise fails with a "makensis not found" that reads like a missing install.
The task does it for that one command rather than changing the machine.

**`task build:portable` runs a test before it builds**, and will refuse to build
if that test fails. It is checking that the `-ldflags -X` symbol path actually
resolves -- the linker ignores one it cannot find, without a word, leaving an
executable that is simply not portable.

### Latest budget report

Measured with `task measure` after L.2, one empty document, on a VMware VM with
a virtual GPU, so the startup figure is pessimistic against real hardware.

| Budget | SPEC 2.3 | Measured | |
|---|---|---|---|
| Binary size | 25 MB | 18.14 MB | pass |
| Cold start | 500 ms | 45.7 ms median | pass, provisional |
| Memory | 100 MB | 170.2 MB private commit, 7 processes | see design 4.21 |

**The binary grew 5.43 MB in Checkpoint L**, from 12.71 MB, essentially all of
it Mermaid — the largest dependency in the project by a wide margin. KaTeX cost
about 0.5 MB after the build was taught to ship woff2 only. 73% of the budget is
now spent, which is worth knowing before the next large dependency is weighed.

**Cold start did not move**: 46 ms before L, 45.7 ms after. That is the number
SPEC §7.2 asks to be verified rather than assumed, and it is unchanged because
both libraries are behind dynamic imports that a document without math or
diagrams never triggers — proven separately by `math.test.ts` and
`diagrams.test.ts`, which assert the module factory is never invoked, and by the
entry bundle containing zero references to either library.

The cold-start verdict is marked provisional by the script itself:
`WaitForInputIdle` measures a message loop pumping, not first paint. The first
of the five runs was 250 ms against a median of 46, which is the disk cache
filling rather than a real spread.

**The five-tab case is still measured by hand.** `scripts/measure.ps1` opens one
empty document; it has never been taught to open five, and the figure in design
4.21 was measured by hand on 2026-08-27. Automating it would not change the
verdict — the budget is already exceeded with one document open, because
WebView2 is six processes of its own.

## Checkpoint J.1 — reading view, and the two view-mode settings

Phase 2's first checkpoint. A fourth `viewMode`, `'preview'`: the rendered pane
at full width with the editor still laid out underneath it but `inert`.

jsdom has no layout engine, so everything about how this *looks* is here rather
than in the suite. Two things it can see, unusually, and both are covered by
tests: the editor being made unreachable (`inert` is an attribute, not a
rendering) and the one-line outline offset (`defaultLineHeight` is non-zero under
jsdom where `clientHeight` is not).

**Reading view.**

- [ ] **View > Reading View** fills the window with the rendered document — no
      editor, no divider. Toggling it off returns to exactly where you were,
      caret and scroll position intact.
- [ ] **Press Tab repeatedly while in reading view.** Focus must never land in
      the hidden editor. This is what `inert` is for, and it is invisible to
      anyone using a mouse.
- [ ] **Narrator (Win+Ctrl+Enter) in reading view** does not read out the
      editor's contents. Same guard, the half a sighted check cannot see.
- [ ] **Ctrl+S, Ctrl+O, Ctrl+W and Ctrl+Tab still work** with no visible editor.
      G.2's shortcut forwarder is what makes this true and this is its hardest
      case.
- [ ] **Open the preview (Ctrl+Shift+P), drag the divider well off centre, then
      switch to reading view and back.** The divider returns where you left it.
- [ ] **Ctrl+Shift+P still means source↔split** and never cycles into reading
      view. Reading view has no chord, deliberately (design §4.27).

**The outline in reading view.**

- [ ] **Scroll the preview with the outline open.** The highlighted heading
      keeps up. Before J.1 it followed the editor, which in this mode is a pane
      you cannot see, so it sat frozen.
- [ ] **The offset feels right.** A heading one line below the top of the pane
      already counts as the current section — you should not have to land on it
      exactly. It must **not** skip a short section: with two headings a few
      lines apart, each should take its turn.
- [ ] **Click a heading in the outline.** *That* heading is marked, not the one
      after it. Worth trying on a heading whose section is empty (a `###`
      directly under a `##`), which is the case the offset gets wrong when the
      answer is derived rather than pinned.
- [ ] **Turn scroll sync off** (Settings > Scroll the preview with the editor).
      The outline must still follow the preview in reading view — they are two
      features sharing one event, not one feature.

**The two settings.** Settings > Editor.

- [ ] **"New documents open in" offers Editor only, Editor and preview, and Last
      used** — and no Reading view. A new document has nothing to read.
- [ ] **"Existing documents open in" offers all four**, Reading view included.
- [ ] **Set it to Reading view, then open a file every way there is**: Ctrl+O,
      File > Open, dropping one on the window, Ctrl+Shift+T, and a double-click
      in Explorer. All five arrive in reading view -- they are one question with
      one answer, and any route behaving differently is the bug.
- [ ] **Ctrl+N is unaffected** and opens in the editor. That is the distinction
      the two settings exist for.
- [ ] **With the preview never opened this session, open a file while
      "Existing documents open in" says Editor and preview.** The pane appears.
      The lazy chunk has to be fetched on demand here, and the document carrying
      the right mode over an editor with nothing beside it is what failure looks
      like.
- [ ] **Set "New documents open in" to Last used**, put a document in split,
      then File > New. The new tab is split. Now put one in reading view and
      File > New again: the new tab is **not** reading view — it falls back to
      the mode behind it in the history.
- [ ] **Double-click two `.md` files at once.** Both open in the launch mode, not
      just the one in front.

**The migration.** Settings version 2 → 3.

- [ ] **Your existing settings.json is translated, not reset.** After the first
      launch on this build, `editor.defaultViewMode` reads `"last"` and
      `editor.recentViewModes` holds what that field used to say. Everything
      else — theme, accent, fonts, window size, pinned toolbar — is untouched.
- [ ] **Opening a preview no longer rewrites `defaultViewMode`.** Choose
      "Editor only", toggle the preview a few times, reopen Settings: it still
      says Editor only. Before v3 the toggle overwrote it, which is why it could
      not be a preference.
- [ ] **A hand-edited `"defaultViewMode": "preview"`** falls back to the editor
      rather than opening a blank page you cannot type into.

**The document icon.** Needs an install with associations ticked.

- [ ] **`.md` files in Explorer show ".MD"**, not Hashpad's "H". Check at Large
      icons *and* at Details, which is the 16px frame and the one that decides
      whether rendering each size separately was worth it.
- [ ] **`.markdown`, `.mdown` and `.mkd` show it too** -- all four registered, or
      none did.
- [ ] **Hashpad.exe shows a leaning "H"**, not ".MD" and not Wails' "W". The two
      icons are meant to be a family, not the same picture; if the executable
      shows the document icon, the wrong file was wired up.

**The application icon.** Replaced in J.1 -- it had been Wails' own "W" since
`wails init`, shipped in every build and every installer, and nobody had noticed
because a stock logo looks like *a* logo.

**Upgrading is the case that matters here, not a first install.** The reported
defect was an installed Hashpad still showing the old icon after a reinstall, on
a machine where the executable on disk demonstrably carried the new one. The file
had been replaced; nothing had told the shell. `SHChangeNotify` sat inside the
file-associations branch, so an install that left associations alone notified
Windows of nothing at all. It is unconditional now, last in the install section.

- [ ] **The window's taskbar button and Alt+Tab entry show the H.** These read
      the executable's icon rather than the shortcut's, so they are the check
      that the resource really linked.
- [ ] **The Start menu entry and the desktop shortcut show it too.**
- [ ] **The installer's own window shows it** -- `project.nsi` points `MUI_ICON`
      at the same `icon.ico`.
- [ ] **Upgrade over an older install and the icon changes.** Install an older
      build, then run this installer and choose "Repair or update". The Start
      menu entry, the **desktop shortcut** and the executable in the install
      folder must all show the new icon **without clearing any cache by hand** --
      that is the whole point of the fix, and running a shell command to make it
      look right is what it exists to avoid.

      **How this is actually made to work, since two attempts did not.** The
      shortcuts point at `$INSTDIR\hashpad-icon-<buildstamp>.ico` rather than
      inheriting the executable's icon. Windows caches a shortcut's icon against
      the path it came from, and NSIS's own "Refresh shell icons" page documents
      that the SHChangeNotify trick "does not work" for this -- the ICO has to be
      *renamed*. An executable cannot be renamed, so the icon moved into a file
      that can be. The stamp is the build time, not the product version, because
      the icon can change without the version doing so.

      **The desktop shortcut is the one to look at hardest.** It is where this
      failed after the first attempt at the fix: Alt+Tab and the taskbar were
      already correct, because those read the icon out of the *running process*,
      while the shortcut drew a cached icon for the target path. Two different
      sources, and only one of them consults the cache -- so "the app icon is
      right" is not evidence that the shortcut is.
- [ ] **Repair with Hashpad still running.** The installer says Hashpad is
      running and offers Retry; closing the app and choosing Retry carries on.
      It must not report a successful install having left the old executable in
      place, which is what NSIS's own Ignore does.
**Associating `.txt`, added in 0.3.0.** A second checkbox directly under the
markdown one. `.txt` was already in `SUPPORTED_EXTENSIONS` and already opened
fine; only the registration was missing.

- [ ] **The options page shows two association checkboxes**, both unticked by
      default, with the `.txt` one directly under the markdown one and the
      explanation naming Notepad. Nothing is clipped -- the page grew by a row
      and the desktop shortcut moved down with it.
**Read the checkbox before testing this one.** It says *offer*, not *open*, and
that is the whole behaviour: **Windows will not let an installer take `.txt` from
Notepad.** The user's default is recorded under
`HKCU\...\Explorer\FileExts\.txt\UserChoice` behind a hash the shell verifies,
precisely so an installer cannot do this. `.md` works because nothing ever
claimed it, so there is no UserChoice to lose to. The first version of this
feature wrote the extension's default the way the markdown ones do, and
double-clicking a `.txt` went on opening Notepad -- correctly.

- [ ] **Tick only the markdown box.** `.md` opens in Hashpad; `.txt` is
      untouched and Hashpad does *not* appear in its Open with list. The two are
      genuinely independent, which is why `.txt` is registered outside
      wails.json.
- [ ] **Tick only the `.txt` box.** Right-click a `.txt` file: **Hashpad is in
      the Open with list**, by name, with the ".TXT" icon. `.md` files are
      untouched. Double-clicking still opens Notepad -- that is correct, not a
      failure.
- [ ] **Choose Hashpad from Open with and tick "Always use this app".** Now a
      double-click opens Hashpad, the content is intact, and the status bar
      reports encoding and line endings like any other file. This is the only
      route to the default and it is the user's to take.
- [ ] **Hashpad appears under Settings > Apps > Default apps** as something that
      can open `.txt` -- that is `SupportedTypes` and `FriendlyAppName` working.
- [ ] **Uninstall removes Hashpad from the Open with list**, and `.txt` opens in
      whatever it did before. Nothing is *restored*, because nothing was taken:
      the install only ever added a handler. If Hashpad had been made the
      default, Windows falls back to its own next choice.
- [ ] **Repair remembers the choice.** Tick `.txt`, finish, run the installer
      again and choose "Change options": the box is still ticked. It is recorded
      as `TextAssociations` beside the other two.
- [ ] **Upgrading from 0.2.0 leaves `.txt` alone.** That install has no
      `TextAssociations` value at all, which must read as "not taken" rather than
      as an empty string doing something surprising.

- [ ] **Only one `hashpad-icon-*.ico` is in the install folder** after
      upgrading. They are stamped per build and the installer deletes the
      previous one; a folder collecting them means the wildcard delete broke.
- [ ] **A desktop shortcut you made yourself** -- dragged from the Start menu, or
      "Send to > Desktop" -- also picks up the new icon. It will not have been
      recreated by the installer, so this is the notification path rather than
      the stamped-icon path, and it is the commoner way a desktop shortcut
      exists.
- [ ] **The maintenance page's first option reads "Repair or update"**, and the
      paragraph under the three options is not clipped -- it grew, and nsDialogs
      silently draws only what fits.
- [ ] **The H leans, and is legible at 16px.** It is drawn as a sheared outline
      rather than as hinted text, which is the right trade for one large glyph
      and the wrong one for three small ones -- if it looks soft in a list view,
      that trade is what to revisit.
- [ ] **Uninstall, then check a `.md` file.** The icon goes back to whatever it
      was before, and `mdicon.ico` is gone from the install folder.

**Code blocks.**

- [ ] **A fenced block's tinted box hugs its widest line** rather than spanning
      the pane, with a comfortable margin of tint around the text. A long line
      still scrolls inside the block, and the pane itself never scrolls
      sideways.

## Checkpoint K.1 — live preview, inline marks

SPEC §7.1's first slice. Bold, italic, strikethrough, highlight and inline code
hide their delimiters unless the caret is on the line they sit on. Headings,
links, images, tables and list markers are **not** part of this slice and are
expected to look exactly as they do in source mode.

Two layers of automated cover already exist, and neither answers the question
below. `livepreview.test.ts` checks which ranges are decorated, which is the
logic; `harness/livepreview.html` compares the document text against the
rendered DOM text in a real browser, which is the rendering. What no automated
check can judge is whether it feels right to *type* in — every item here is
about that.

**The basics.** Turn it on with View > Live Preview.

- [ ] **`**bold**` shows as bold with no asterisks** once the caret leaves its
      line, and the asterisks come back when it returns. The word must not jump
      or change width as they appear.
- [ ] **Arrow across a formatted word, left to right, one key at a time.** The
      text must not shuffle sideways as the caret passes each delimiter. This is
      the reason the reveal rule is per line rather than per mark, and it is the
      symptom if that ever changes.
- [ ] **Select a paragraph containing bold.** The markers reappear for every
      line the selection touches.
- [ ] **All five marks** — `**bold**`, `*italic*`, `~~struck~~`, `==marked==`
      and `` `code` `` — hide their delimiters and keep their styling.
- [ ] **`***bold italic***` and `**_mixed_**`** hide both the outer and inner
      runs, leaving the word with both styles.
- [ ] **A `` `**literal**` `` inside a code span keeps its asterisks.** They are
      not markup there, and the backticks around them still go.

**What must not change yet.**

- [ ] **`# Heading` keeps its hash**, at heading size. K.2 hides it.
- [ ] **A fenced block keeps its ``` fences.** §7.1 is explicit that hiding them
      is confusing, so this stays true after K.2 and K.3 as well.
- [ ] **A `- ` list marker is still a hyphen.** K.2 turns it into a bullet.

**Where it interacts with everything else.**

- [ ] **The document on disk is unchanged.** Save a file written in live mode
      and reopen it in source mode: every asterisk is still there. Hiding is a
      decoration, and a save that had lost them would be the worst possible bug
      this feature could have.
- [ ] **Ctrl+B in live mode** still bolds, and the new asterisks are hidden
      immediately rather than after the next keystroke.
- [ ] **The toolbar's bold button lights up** with the caret inside hidden
      bold, exactly as in source mode — both read the same node table.
- [ ] **Find and Replace (Ctrl+F) matches text that has hidden markers**, and
      the match highlight lands on the visible word.
- [ ] **Switch tabs between a live-mode document and a source-mode one.** Each
      keeps its own mode, and neither loses its undo history or caret — the
      mode is per document and applied by reconfiguring, not rebuilding.
- [ ] **No preview pane appears in live mode.** It is an editor feature; a pane
      would mean the lazy chunk is being loaded for nothing.
- [ ] **Word wrap on, with a long formatted line.** Hiding characters changes
      where the line wraps; it must rewrap cleanly rather than leaving a gap.
- [ ] **A 5,000-line document** stays responsive to typing and to holding an
      arrow key down. §7.1's performance target; K.4 measures it properly, this
      is the smoke test.

**The settings.** Settings > Editor.

- [ ] **"New documents open in" and "Existing documents open in" both offer
      Live preview.** It is offered from this first slice deliberately, while
      incomplete — choosing it and finding headings unchanged is expected, not a
      bug.
- [ ] **Set "New documents open in" to Live preview and restart.** The startup
      document comes up in live mode.

## Checkpoint K.2 — live preview, headings, links and list markers

The second slice. Headings drop their `#` and keep their size, inline links
show their text alone, and `-` becomes a bullet glyph. Everything from K.1 is
unchanged and its checks still apply.

Images and table alignment are **not** in this slice — an image must still look
exactly as it does in source mode.

**Two of the checks below have since been superseded**, each marked where it
sits: K.2b made Setext headings render, and K.3 made images thumbnails. They are
left in place rather than deleted, because a check that was true of a slice is
part of the record of what that slice did.

- [ ] **`# Heading` shows as a heading with no hash**, at the same size and
      weight as before. The text must not sit one space further right than the
      lines around it — the space after the hash goes with it.
- [ ] **All six levels**, `#` through `######`.
- [ ] **`## Title ##`** — a closing sequence, which CommonMark allows — hides
      *both* runs. Seeing `Title ##` means only the opening one was handled.
- [ ] ~~**A Setext heading** (text with `=====` under it) is left alone,
      deliberately: hiding the underline would leave an empty line rather than
      tidy anything.~~ **Superseded by K.2b**, which renders it as a heading
      with the rule the `=====` was drawing. Check the K.2a/b section instead.
- [ ] **`[the docs](https://example.com)` shows as "the docs"**, styled as a
      link, with the brackets, parentheses and URL gone. Put the caret on the
      line and the whole thing comes back, editable.
- [ ] **A link with a title** — `[t](url "Title")` — leaves no trailing gap
      after the text. The space between the URL and the title is inside the
      hidden range; if it is not, you get `t ` with a stray space.
- [ ] **A reference link** `[text][ref]` is left whole. Hiding its brackets
      alone would show `textref`.
- [ ] ~~**An image `![alt](pic.png)` is left whole**, markers and all. K.3 turns
      it into a thumbnail.~~ **Superseded by K.3**, which did exactly that.
      Check the K.3 section instead.
- [ ] **`- item` shows a bullet glyph**, and so do `* item` and `+ item`. The
      text stays aligned where it was — the glyph replaces the marker rather
      than being added beside it.
- [ ] **`1. item` keeps its number.** Replacing an ordered marker would throw
      the number away.
- [ ] **Type in the middle of a long bullet** — one that runs over three or
      four lines. The glyph must stay a glyph; if it flickers back to `-` while
      you type below it, the reveal is testing the whole list item instead of
      the marker's line.
- [ ] **A heading immediately above a paragraph.** Put the caret in the
      paragraph: the heading stays hidden. The same scope question, where the
      answer happens to be easier.
- [ ] **Ctrl+B, Ctrl+K and the list buttons** still insert the right markup in
      live mode, and it hides itself immediately.
- [ ] **Outline still lists every heading** with the hashes hidden. The outline
      reads the document, not the screen, so this is a regression check rather
      than a new feature.

## Checkpoint K.2a — live preview typography, and the preview's h4–h6

Two changes that belong together because the owner found the second while
asking about the first: *why don't reading view and live preview look the
same?*

**Live mode now uses the reading view's typography.** Proportional prose at the
preview's font and size; fenced blocks, tables and inline code stay at the
editor's fixed pitch. That is not a new look — it is `preview.css`'s own rule
(the pane is `--font-preview`, `code` and `pre` are `--font-editor` at 0.9em)
applied to the editor. Source and split modes are untouched.

- [ ] **Turn live preview on and off.** Prose changes typeface and size; source
      mode looks exactly as it always did.
- [ ] **A markdown table in live mode keeps its columns lined up.** This is the
      whole reason code and tables were held back to fixed pitch — a
      proportional font gives every character a different width, and a table
      you are editing by hand stops forming columns.
- [ ] **A fenced code block keeps fixed pitch**, fences included.
- [ ] **Inline `code` keeps fixed pitch** and is slightly smaller than the prose
      around it, matching the reading view.
- [ ] **Headings are the same size in live preview and reading view.** Measured,
      both are base 15px with h1 27px, h2 21.75px, h3 18px and inline code
      13.5px. Matching the *typeface* was not enough and the first attempt
      shipped without this: the editor's own scale steps down 1.6/1.42/1.28
      while the preview's steps 1.8/1.45/1.2, so live mode's h1 came out at
      24px against reading view's 27px. If they diverge again, one of the two
      scales has moved.
- [ ] **Both views draw a rule under h1 and h2, and neither draws one under
      h3.** It is `preview.css`'s section-break styling rather than anything in
      the document, which is why it appears with no `=====` typed anywhere.

**Setext headings in live preview.** `Title` with `=====` under it is markdown's
other heading syntax. Live mode hides the underline and gives the text line the
rule instead -- the `=====` is promoted to the line it was drawing by hand,
rather than deleted.

- [ ] **A Setext h1 (`=====`) and h2 (`-----`)** each render as a heading with
      a rule under it and no underline characters, matching reading view.
- [ ] **The rule starts and ends where the text does**, not at the window edges.
      A `.cm-line` spans the full editor width and carries the horizontal
      padding itself, so a plain border on it runs edge to edge -- which is what
      the first version did.
- [ ] **The gap between a heading and its rule matches reading view.** Measured
      at 6px there; live mode was 11px until every heading line took reading
      view's `line-height: 1.25`.
- [ ] **Arrow down onto the hidden underline line.** The caret must actually
      land there and the `=====` reappear, or it could never be edited or
      deleted. Measured in the harness -- the caret does land on it rather than
      stepping over -- but worth confirming by hand, because it is a line with
      no height and that is unusual enough to deserve a person's eyes.
- [ ] **Arrow back up off it.** The underline hides again, and the caret does
      not get stuck.
- [ ] **Select across the whole heading** and delete it. Nothing is left behind
      on a line you cannot see.
- [ ] **Switch between a live tab and a source tab repeatedly.** Neither loses
      its undo history, caret or scroll — the typography rides on the same
      compartment the markers do.
- [ ] **Zoom in and out (Ctrl+= / Ctrl+-) in live mode.** Both fonts scale
      together; the mono blocks must not stay fixed while the prose grows.

**The preview's h4–h6.** They had no `font-size` rule at all and fell through to
the browser's defaults, which render h5 at 0.83em and h6 at 0.67em — *smaller
than body text*.

- [ ] **A document with all six heading levels, in reading view.** Each level is
      smaller than the one above it, and **h5 and h6 are still larger than or
      equal to the paragraph text**. Before this fix they were visibly smaller,
      which read as a rendering bug rather than as a hierarchy.
- [ ] **The same document in live preview.** The two views step down together.
- [ ] **`####### seven hashes` is not a heading** in either view. Markdown stops
      at six; the seventh renders as literal text, and that is correct.

## Help > About Hashpad

The menu item shipped disabled in Checkpoint A — "there is no About dialog yet"
— and stayed that way through v0.1, v0.2 and v0.3. Its only item greyed out
made Help read as an empty menu. Reported by the owner; nothing in the suite
had an opinion either way, so `menubar.test.ts` now asserts it is enabled.

- [ ] **Help > About Hashpad opens a dialog**, rather than doing nothing.
- [ ] **The version matches the exe.** Compare it with the file's Properties >
      Details tab. Both come from `wails.json`'s `info.productVersion` — the
      dialog reads it at build time — so a mismatch means the build and the
      resource disagree, which is worth knowing.
- [ ] **The repository URL fits inside the box** without widening it or being
      clipped.
- [ ] **View source opens the repository in your browser**, with no
      confirmation prompt in between. A link inside a *document* still gets one;
      this URL is compiled in and you asked for it by name.
- [ ] **Close, and Escape, both dismiss it** and leave nothing behind — open it
      a second time and it still appears.
- [ ] **In dark theme** the dialog is dark, with readable text and a visible
      primary button. Checked in `harness/about.html`, but the app applies the
      theme through a different path.

## Toolbar pinning — toggling the same command twice

The overflow (`···`) list stays open on purpose so several commands can be
pinned in one visit. It was built with a snapshot of the pinned set, so from
the second right-click onwards it acted on a state that no longer existed.

- [ ] **Open the `···` menu, right-click a pinned command to unpin it, then
      right-click it again.** The tick must come back straight away, without
      closing and reopening the menu.
- [ ] **Then close Hashpad and reopen it.** The command must still be on the
      toolbar. This is the half that was invisible: the row updated correctly
      because it owns the live list, while the event sent to settings said
      *unpin* both times, so the pin was lost on the next launch.
- [ ] **Pin and unpin several commands without closing the list.** Every tick
      matches the row behind it.
- [ ] **The right-click menu on the toolbar row itself** still pins and unpins
      correctly. It closes on choice, so it never held a stale snapshot — worth
      one pass to confirm the shared fix did not disturb it.

## Live preview across tab switches and file opens

`view.setState` rebuilds the editor's configuration from the incoming
document's own extension list, and that list seeds live preview *off* — a
document's `EditorState` is minted before anyone knows which mode it will be
shown in. Word wrap and the editor behaviours survive the same call because
they are window-wide and passed in at creation; the view mode is per document,
so it has no equivalent and has to be re-applied after the swap.

Set **both** view-mode settings to Live preview before running these. With them
on different values the bug hides, because the store subscription happens to
fire on the change.

- [ ] **Launch Hashpad.** The startup document is in live preview and *looks*
      like it — markers hidden. A ticked View > Live Preview over an editor
      that renders like source is the fault.
- [ ] **Open a file (Ctrl+O).** Same again, on the newly opened tab.
- [ ] **Double-click a `.md` file in Explorer with Hashpad closed.** This is the
      path that opens a file *and* switches to it during startup.
- [ ] **Switch between two tabs that are both in live preview.** Markers stay
      hidden. This is the case the subscription cannot catch at all: the value
      it watches never changes.
- [ ] **Switch between a live tab and a source tab, repeatedly.** Each shows its
      own mode, and neither loses its caret or scroll position.
- [ ] **Re-open a file that is already the front tab.** Nothing should move —
      no caret jump, no scroll jump. Applying the mode unconditionally here
      would rebuild the view and lose both.

## Checkpoint K.3 — images as thumbnails, and table alignment

The last slice of §7.1's list. Images become inline thumbnails, table columns
line up, and nested emphasis — the third case §7.1 names — has worked since K.1
by construction. Everything from K.1, K.2, K.2a and K.2b is unchanged and its
checks still apply.

**Save the document first.** A relative path has nothing to resolve against
until the file has a folder, so an unsaved document shows every local image as
markdown. That is deliberate (design §4.28), and it is also the most likely
reason for "the thumbnails don't work".

A ready-made fixture already exists: `Desktop\hashpad-preview-check\folder-blue`
and `folder-red`, each with a different `pic.png` under the same name.

### Thumbnails

- [ ] **`![alt](pic.png)` next to a real file shows the picture**, with the
      markdown gone. Move the caret onto the line and the markdown comes back,
      editable, exactly like every other marker.
- [ ] **A picture taller than the editor is capped**, not scrolled past. The
      cap is 320px; reading view shows the same image full height, and that
      difference is intended.
- [ ] **A wide picture shrinks to the editor's width** rather than forcing a
      horizontal scrollbar.
- [ ] **A path that does not exist** shows a dashed "Image not found" card with
      the path under it — the same card the reading view draws, because it is
      the same CSS. A broken-image glyph instead means the error branch did not
      run.
- [ ] **A remote image** (`![a](https://example.com/p.png)`) stays as markdown,
      untouched. Zero-network is the reason: there is nothing to draw, and the
      URL is the useful thing to see. Reading view shows its dashed card here;
      live mode deliberately does not.
- [ ] **In a document that has never been saved**, a local image stays as
      markdown for the same reason. Save the file and it becomes a thumbnail
      without any further action.
- [ ] **Two documents in different folders, both with `pic.png`.** Open both,
      switch between the tabs, and each must show *its own* picture. This is
      the check `folder-blue`/`folder-red` exists for, and the one that catches
      a stale document folder.
- [ ] **Save As into a different folder.** The thumbnails re-resolve against
      the new folder. Nothing switches tabs here, which is why this path needs
      its own check.
- [ ] **A reference image** `![alt][ref]` is left whole, as a reference link is.
- [ ] **An image whose alt text wraps onto a second line** — press Enter in the
      middle of the alt — stays as markdown and, more to the point, **does not
      break the editor**. A replacement may not cross a line break; CodeMirror
      throws rather than ignoring it, and before the guard this crashed live
      mode outright.
- [ ] **A link whose title is on the next line** — `[t](/url` then Enter then
      `"Title")` — likewise stays whole. Same cause, reachable since K.2, and
      it must not render as `t/url "Title"` either: the whole link declines, not
      half of it.
- [ ] **Type a `![](…)` from scratch.** It becomes a thumbnail as soon as the
      caret leaves the line, and the line below it does not overlap the picture
      — the widget has to re-measure once the file loads.
- [ ] **Scroll a document with several tall images**, fast, both directions.
      Nothing should overlap or leave a gap where an image used to be.

### Table alignment

- [ ] **A ragged table lines up.** Type this and move the caret off it:

      |a|bb|ccc|
      |-|-|-|
      |dddd|e|ff|

      Every `|` should sit in the same screen column down the table, and the
      dashes in the second row should lengthen to match rather than staying
      short.
- [ ] **A centred column keeps its colons.** `|:--:|` becomes `|:----:|`, never
      `|:--:--|`. A trailing colon that has drifted left of the end means the
      fill went in the wrong place.
- [ ] **An empty cell keeps its column.** `|a||bbb|` has three columns, and the
      middle one must not vanish.
- [ ] **A table without outer pipes** (`a | b` rows) still has its columns
      sized together. The pipes will not sit in the same screen column as a row
      that *does* have outer pipes — that is not fixable by padding, and is not
      a defect.
- [ ] **Type in a cell.** The column widens as you type and every row follows.
      That is what alignment means; a table that stopped aligning while the
      caret was in it would be worse.
- [ ] **Scroll a long table past the top and bottom of the window.** The
      columns must not shift as rows leave the viewport. The widths are
      measured from the whole table for exactly this reason.
- [ ] **A table with word wrap on**, wide enough to wrap. The padding must
      survive the wrap rather than collapsing at the break.
- [ ] **A table inside a list item or a blockquote** still aligns.
- [ ] **Reading view is unchanged.** Alignment is a live-mode rendering; the
      pane draws real `<table>` columns and always did.

### Checkpoint K.4 — the 5,000-line performance target

The measurement, not a feature. §7.1 asks for "no perceptible input lag in a
5,000-line document"; design §4.28a records what was measured and where.

- [ ] **Open a 5,000-line markdown document in live preview and type a
      paragraph.** No lag you can feel. Compare against the same document in
      source mode — they should feel the same.
- [ ] **Hold an arrow key down through a formatted region.** The markers reveal
      and re-hide line by line without the text stuttering sideways.
- [ ] **Page up and down through it.** Scrolling stays smooth.
- [ ] **Known ceiling, deliberate.** A *single* table of several thousand rows
      is slow to type in — and is slow with live preview off too, by most of
      the same margin. The base editor is the bottleneck there; see design
      §4.28a for the numbers.

## Checkpoint L.1 — math in the preview (SPEC §7.2)

`$inline$` and `$$block$$` render as typeset math in the preview pane. KaTeX is
bundled, never fetched, and loaded only when a document actually contains math.

**Live preview is deliberately not part of this.** §7.2 calls math in the editor
a stretch goal rather than a requirement; `$x$` in live mode shows the source,
exactly as it did before.

**What "one flash" means.** The first document containing math in a session
renders its LaTeX source, then swaps to typeset a moment later — that is the
lazy load arriving, and it is a behaviour, not a defect. It happens once per
session, not once per document.

### It renders

- [ ] **`$E = mc^2$` in a sentence** becomes typeset math, on the same line, at
      roughly the surrounding text's size.
- [ ] **`$$ … $$` on its own lines** becomes a centred display equation with
      space above and below.
- [ ] **`$$ x = 1 $$` written on one line** is also a display equation, not
      inline math.
- [ ] **`$$\alpha$$` inside a sentence** keeps the sentence in one paragraph.
      If the text breaks into two paragraphs around it, the span became a
      `<div>`.
- [ ] **…and sits on the line, in its place in the sentence.** Reported after
      0.6.0: the equation floated above the line, centred, leaving a gap in the
      sentence where it belonged — an inline-block with `overflow` set takes its
      bottom edge as its baseline. Fixed; the paragraph should be no taller
      than a plain one-line paragraph unless the equation itself is.
- [ ] **A very long equation scrolls inside its own box**, left and right. The
      pane must not scroll sideways, and neither must the window. Narrow the
      window until it bites.
- [ ] **Reading mode and split mode both show it.** Same pane, same pipeline.
- [ ] **Dark theme**: the math is the same colour as the body text, not black
      on dark.
- [ ] **Ctrl+= / Ctrl+-** scale the math along with the prose.

### It does not render where it should not

- [ ] **`I paid $5 and $10 for it`** stays as written. So does
      **`it costs$20 more`** — that one is caught by a different guard, so it is
      worth typing both.
- [ ] **`\$5`** shows a dollar sign.
- [ ] **`` `$PATH$` ``** in a code span, and `echo $HOME$` in a fence, stay
      literal.
- [ ] **A half-typed `$$` block** — opening delimiter, no closing one — stops at
      the next blank line. Type one **in a document that already has other
      equations further down** and keep going: nothing below it should disappear.
      Without the blank-line rule it runs to the *next* `$$` anywhere in the
      document, which on the L fixture meant eating seven diagrams, eight code
      fences and six headings.

### Errors and hostile input

- [ ] **`$\frac{1}{$`** renders the broken source in red, in place, and
      **everything else on the page still renders**. A whole-pane error card
      here is the failure.
- [ ] **Hover the red text**: a tooltip gives KaTeX's parse error.
- [ ] **The red follows the theme.** KaTeX hard-codes `#cc0000` inline; the
      override should give a lighter red on dark. If it is the same red in both
      themes, the `!important` has been lost.
- [ ] **`$\href{javascript:alert(1)}{click}$` is not a link.** Nothing to click,
      no anchor. This is the one that matters: math is inserted past the
      sanitiser, so KaTeX's own escaping is the only thing between a document
      and the pane.
- [ ] **`$\text{<img src=x onerror=alert(1)>}$`** shows as text, loads nothing.

### Size and laziness

- [ ] **A document with no math never loads KaTeX.** With the app open on a
      plain document, `dist` should have served no `katex-*.js`.
- [ ] **The build ships woff2 only.** No `.woff` or `.ttf` in `frontend/dist/assets`:

      ls frontend/dist/assets | grep -E "\.(woff|ttf)$"

      Anything listed means the Vite plugin stopped firing, and about 817 kB has
      crept back into the binary.
- [ ] **The math glyphs are KaTeX's**, not a fallback serif. A fraction bar,
      a summation sign and an integral sign should all be properly formed. If
      the fonts failed to load the layout still happens, just wrongly — which is
      why this needs eyes rather than a test.

## Checkpoint L.2 — Mermaid diagrams (SPEC §7.2)

A ` ```mermaid ` fence renders as a diagram in the preview pane. Mermaid is
bundled, never fetched, and its chunks load only when a document actually
contains a diagram.

**The one flash rule applies here too**: the first document with a diagram in a
session shows the diagram source, then draws it a moment later. Once per
session.

**Almost nothing here is covered by the test suite, and that is not laziness.**
`mermaid.render` calls `getBBox`, which jsdom does not implement, so the
automated tests stub Mermaid entirely and cover only the machinery around it.
Every visual claim below needs a person or the harness.

### It draws

- [ ] **A flowchart** (` ```mermaid ` then `graph TD; A-->B;`) draws, centred,
      fitting the pane's width.
- [ ] **A sequence diagram** draws.
- [ ] **A wide diagram shrinks to fit** rather than making the pane scroll
      sideways.
- [ ] **Reading mode and split mode** both show it.
- [ ] **A fence that is not mermaid is untouched** — ` ```js ` still gets syntax
      highlighting, and an infoless fence is still a plain code block. This is
      the one most likely to break silently, because the diagram rule *wraps*
      the fence renderer rather than replacing it.

### It stays fast while you type

- [ ] **Type in a paragraph in a document containing two or three diagrams.**
      The diagrams must not flicker, redraw or jump. They come back from the
      cache on every keystroke; if they visibly re-draw, the cache key is wrong
      and every keystroke is paying for a full Mermaid render.
- [ ] **Type inside a diagram fence.** This one *is* slow — every keystroke is a
      new diagram and Mermaid has to lay it out again. Expect it to lag behind.
      What must not happen is the rest of the document locking up with it.

### Errors

- [ ] **Break a diagram** (`graph TD;` then `A --> ;;;`). It shows a "Diagram
      error" card with the message and the source, **in place**. The rest of the
      document still renders. A whole-pane error card is the failure.
- [ ] **Fix it.** The diagram draws on the next keystroke — failures are not
      cached, precisely so this works.
- [ ] **A half-typed diagram** while you write it shows errors and then resolves.
      Annoying but correct; what matters is that it stays contained.

### Theme

- [ ] **Flip light/dark with a diagram on screen.** The diagram re-colours. It
      is the only thing in the pane that needs a re-render to do so — everything
      else is CSS variables.
- [ ] **Flip back.** Instant, from cache.

### Hostile input

- [ ] **A label containing `<img src=x onerror=alert(1)>`** renders as *visible
      text*, not as an image. Mermaid's SVG is inserted past our sanitiser, so
      this is the check that matters most. If you see a broken-image icon, the
      `htmlLabels: false` setting has been lost.
- [ ] **A label containing `<script>`** likewise renders as text.
- [ ] **No leftover nodes.** With a broken diagram on screen, type a dozen
      characters, then in the webview console:

      document.querySelectorAll('[id^="dhashpad-mermaid-"]').length

      It must be 0. Mermaid does not clean up after a failed render, and the
      sweep that does is easy to lose in a refactor.

### Size

- [ ] **The binary is under 25 MB** (SPEC §2.3). It was 18.14 MB when L.2
      shipped, up from 12.71 — Mermaid is the largest dependency in the project
      by a wide margin.
- [ ] **Cold start has not regressed.** `task measure` — it was 45.7 ms median
      against a 500 ms budget, unchanged by Mermaid because nothing loads until
      a diagram is on screen.
- [ ] **A document with no diagrams loads no Mermaid chunk.** Open a plain
      document and confirm nothing named `mermaid.core-*.js` was fetched.

## Checkpoint L.3 — the budgets, verified

A measurement checkpoint, like K.4 was. No feature; the deliverable is the
numbers and the checks that keep them honest.

**What is now mechanical, and needs no person.** Three claims that were being
asserted in prose have become tests or measurements:

- `math.test.ts` and `diagrams.test.ts` each assert the module factory is
  **never invoked** for a document without math or diagrams. Both were written
  first as "count the renders", which passes whether or not the chunk was
  fetched; the math one was then found to pass even with the guard removed,
  because it waited one microtask and a dynamic import takes longer. Both halves
  now share one wait window, and the positive case proves the window is long
  enough.
- The built entry bundle contains **zero** references to `katex` or `mermaid`.
  The pane chunk's only mentions are inside `import()` calls and our own class
  names.
- `task measure` reports the binary and cold start against SPEC §2.3, and the
  report above is current as of L.2.

### What still needs a person

- [ ] **Open a plain document with the preview showing and confirm no chunk is
      fetched.** The tests prove the import is not *started*; this confirms the
      built app agrees. In the webview console:

      performance.getEntriesByType('resource').filter(r => /katex|mermaid/.test(r.name))

      Empty is the pass. Then type `$x$` and watch it fill.
- [ ] **The build ships woff2 only.** No `.woff` or `.ttf` under
      `frontend/dist/assets`:

      ls frontend/dist/assets | grep -E "\.(woff|ttf)$"

      Anything listed means the Vite plugin stopped firing and about 817 kB has
      crept back into the binary. It is a build-config behaviour with no test
      behind it, so this is the only guard.
- [ ] **`task measure` after any dependency change.** The binary is at 73% of
      its budget; the next large dependency needs the number before it is added,
      not after (SPEC §2.5).

### Known ceilings, deliberate

- **Memory misses its budget and always has.** 170.2 MB private commit against
  100 MB, because WebView2 is six processes of its own. Recorded in design 4.21;
  Checkpoint L did not move it.
- **The five-tab case is measured by hand.** The script opens one document. See
  the budget report above for why automating it would not change the verdict.
- **Cold start is provisional.** `WaitForInputIdle` measures a message loop
  pumping, not first paint. A trustworthy number needs the frontend to report
  its own first render, which nothing does yet.

### Scroll sync with math and diagrams

Both were broken when L first shipped and are fixed; these are the checks that
would have caught them.

- [ ] **A document with a tall display equation part-way down.** Scroll the
      editor so the equation is at the top; the preview should land on it, not
      a screenful away. A `$$` block used to carry no source-line anchor at all,
      so the mapping jumped straight from the paragraph above it to the one
      below.
- [ ] **The same with a diagram.**
- [ ] **Open a document containing a diagram and scroll immediately**, before
      the diagram has drawn. Once it appears, scroll sync must still line up.
      The anchors are measured on that first scroll, when the diagram is still
      two lines of placeholder text; an `<svg>` appearing fires no event, so
      nothing used to tell the pane its measurements had gone stale.
- [ ] **Ctrl+scroll to zoom with a diagram on screen.** Known ceiling: the math
      scales with the text because KaTeX sizes in `em`; a Mermaid SVG has a
      fixed intrinsic size and only shrinks to fit the pane, so it does not
      grow with the font. Not a defect, but worth knowing before it is reported
      as one.

## Fixed — split and reading view scrolled choppily

**Resolved by `381f2c5`.** Scrolling down jumped a little up every few ticks;
scrolling up jumped a little down. The modes affected were **split and reading
view** — the two with a preview pane. Source and live preview were always fine.

**The cause was scroll sync**, twice over, in `preview/pane.ts`:

1. **The echo guard could never work in a browser.** Writing one side armed a
   token naming it, released by the next animation frame. Scroll events fire
   *before* animation-frame callbacks in the same frame, and sync always runs
   inside a scroll event, so the release ran in the same frame as the write and
   the echo — dispatched a frame later — got through. Mapped back as if the user
   had scrolled the other side, it pulled the source backwards, every frame.
   Echoes are now recognised by position: a scroller exactly where sync put it.
2. **A follower moving for its own reasons.** Reading view keeps the editor
   laid out behind the pane, so CodeMirror corrects its height estimates while
   following and writes a `scrollTop` sync never wrote. The side receiving the
   user's input now leads while it keeps scrolling; the other cannot push back.

Filmed in the real app with real wheel input (see below), 40 ticks per run:

| | frames against travel, before | after | distance, before | after |
|---|---|---|---|---|
| split, wheel on editor | 52 | **0** | 3,028 / 6,000 px | **6,000** |
| reading view | 53 | **0** | 3,067 / 6,000 px | **6,000** |
| split, wheel on preview | not measured cleanly* | **0** | — | **6,000** |

\* The early rig parked the pointer before switching to split, and Chromium
aims a wheel at whatever was under the pointer when it last moved — so some
"wheel on preview" runs were really scrolling the editor. `scroll-film.ps1`
now moves the pointer after the layout settles; the *after* numbers use it.

Both directions, starting from the top and from the end. jsdom fires no scroll
events of its own, so every unit test delivered the echo immediately and passed;
`pane.test.ts` now delivers one a frame late, after the source has moved on.

### Why this took five rounds

The report was read as "every mode except live preview *including source*", so
the first four rounds investigated the editor in source mode — which never had
the bug — and shipped three fixes to it: a heading line-height cap (reverted), a
passive `wheel` listener (kept; a real defect, not this one), and KaTeX's
stylesheet moved out of startup (kept; correct, not this one). Every one was
reasoned from code because no browser available to development could show a
scrolling bug at all. What ended it was measuring the real app — and then
filming the modes that were actually reported.

### How to measure scrolling for real

```
task build
./scripts/scroll-film.ps1 -Doc <a long .md> -WheelAt 0.25 -Out split.png
python scripts/scroll-film.py split.png
```

It films the view the file opens in, so pick that in Settings
(Existing documents open in) first. The script
turns the wheel with OS-level input and films a strip of the screen at ~60 fps; the
analysis reports distance travelled and every frame that moved against the
direction of travel. `-WheelAt`/`-FilmAt` pick the side to scroll and to film
(in split, ~0.25 is the editor and ~0.8 the preview). It moves the real mouse.

**What follows is the investigation as it went, kept for the measurements in
it — but read its conclusions against the above.** Its subject is source mode,
which was not the reported problem.

### The original investigation

**It is the editor, not the preview pane.** The obvious suspect was scroll sync,
which L had touched. It is not: a pane-side probe found no pull in either
direction, and the numbers below reproduce in `harness/livepreview.html`, which
has no preview pane on the page at all. `git diff` across the whole of
Checkpoint L shows **no change to `frontend/src/editor/`**, and the only editor
changes since 0.4.0 are live-preview-only. Confirmed by the owner: the editor is
what moves, in source and in split, a few pixels at a time.

**Why it looks new.** Both view-mode settings have been on live preview since
0.4.0, so a long document has rarely been scrolled in any other mode since then.

### The mechanism

CodeMirror estimates the height of every line it has not drawn at exactly one
line height — `HeightOracle.heightForLine` returns `this.lineHeight` when
wrapping is off — and `--line-editor: 1.6` against `--size-editor: 14px` makes
that 22.4 px. A heading line is not 22.4 px: `highlight.ts` gives `heading1`
`font-size: 1.6em`, and the same unitless 1.6 line height then resolves against
*that*, for 35.8 px. **Every un-drawn h1 is therefore under-estimated by
13.4 px**, and scrolling into it corrects the height map.

CodeMirror compensates for its own correction. `EditorView.measure` anchors on
the line 8 px below the top of the viewport, and if that line's `top` has moved
by more than a pixel it writes `scrollDOM.scrollTop += diff` and measures again.
That write is the "drift" — and the arithmetic above is where its size comes
from: observed corrections of **13 px and 16 px**, against a predicted 13.4.

Observed, and **not reproducible on demand**: later runs of the same steps over
the same document corrected nothing at all, and the panel's scroll height came
out 8,800 px apart between two runs of the same load — so the two runs were not
measuring the same layout, and what differed was not established. (Not webfonts:
`--font-editor` and `--font-preview` are system stacks and there is no
`@font-face` outside KaTeX's own.) Treat the two numbers as a sighting that
matches the arithmetic, not as a measurement that can be repeated to order.

### What that does *not* explain

**The compensation is exact.** `window.scrollDrift` now reports two numbers, and
the second is the one that matters: `visualJumps` follows a real document
position's screen coordinates through each step, and measured **zero** — over
50 steps on the heading-dense document that produced the corrections, and over
240 steps across both panels on a realistically-shaped one. Holding the content
still while `scrollTop` moves under it is the entire purpose of that write.

So the arithmetic matches the symptom's size but not its visibility, and the gap
is this: **native smooth wheel scrolling is the one ingredient the report needs,
and it cannot be exercised from here.** The automation browser used for these
runs has it switched off — `scrollBy({ behavior: 'smooth' })` moves nothing at
all — so every step above is an *instant* scroll, which gives the compensation a
still target to land on. WebView2 on Windows animates a wheel tick over dozens
of frames, and a mid-animation `scrollTop +=` is a read-modify-write against a
value the compositor is still changing.

`preview/pane.ts` already records the same hazard from the other side, for
`writeTo` under `scroll-behavior: smooth`. Nothing in `src/` sets that property;
the wheel's own animation is a different mechanism and is on by default.

### The height map was not it

The first fix cut the estimation error by roughly three quarters and **changed
nothing** — reported as still choppy. That kills the theory, and it agrees with
the measurement that never supported it: the visible movement error was zero all
along. Whatever CodeMirror's `scrollTop` writes are doing, a person cannot see
them.

**Reverted.** It changed the editor's heading leading, which nobody asked for,
and bought nothing anyone could feel. `frontend/src/editor/` and
`variables.css` are byte-identical to v0.5.0 again.

### The passive wheel listener was not it either

`ui/zoom.ts` registered its `wheel` listener on `window` as `passive: false`,
because it called `preventDefault()` to stop WebView2 running its own page zoom
on top of Hashpad's (SPEC §6.6: zoom must not scale the chrome).

**That one flag takes the whole application off compositor-thread scrolling.** A
non-passive `wheel` listener tells Chromium that any tick anywhere on the page
might be cancelled, so no tick may be applied until JavaScript has run and
declined to cancel it. Every wheel event then queues behind whatever the main
thread is doing — and in the editor that is CodeMirror measuring a viewport,
recomputing decorations, plus the outline's `refreshActive` reading
`lineBlockAtHeight` out of a scroll handler. The preview pane is static HTML and
has no such work, which is why only the editor was reported as bad.

`main.go` now sets `Windows: &windows.Options{IsZoomControlEnabled: false}`, so
WebView2's built-in zoom is gone and there is nothing left to cancel. The
listener is `passive: true`; Hashpad's own zoom is unaffected, because it only
ever *read* the event.

Reported as **still choppy**; zoom confirmed working, window confirmed fine.
**Kept**, because a non-passive `wheel` listener on `window` is a real defect
whether or not it is this one, and it now has no visible cost.

### Comparing the builds, not the source

Three rounds of reasoning from the source produced three wrong answers, so the
fourth compared what actually ships: v0.5.0 (`ff71771`, reported smooth) built
in a worktree beside the current tree, bundle against bundle.

**The JavaScript that runs in source mode is identical.** The entry chunk,
with Vite's content hashes normalised out of the chunk references, differs from
v0.5.0 in exactly four places: the heading cap and the passive wheel listener
(both landed *after* the report), the preview pane's dynamic-import line, and
the minifier's export names. CodeMirror and Lezer are the same versions to the
patch. At the moment of the report, nothing on the source-mode code path had
changed.

**The stylesheet had.** `vite.config.ts` sets `cssCodeSplit: false`, so every
stylesheet in the build lands in the one file loaded at startup — including the
one imported by the lazily-loaded preview pane. Checkpoint L added
`import 'katex/dist/katex.min.css'` there, and the startup stylesheet went from
19,384 bytes to 48,069: **381 KaTeX selectors and 20 `@font-face` rules, in every
mode, for every document**, some keyed on `*` and `span`. `preview/math.ts`
records this trade-off in its own comment and judged it harmless.

Measured harmless here too, A-B-A, forcing style recalculation and layout of the
source panel's 285 rendered elements: 3.4 ms without, 3.4 ms with, 3.4 ms
without again. Chromium's ancestor filter fast-rejects `.katex *` against
anything not inside `.katex`. **But by elimination it is the only source-mode
difference left**, and this browser has misjudged this bug every time. So it
moves out of the startup stylesheet anyway — see below — and the owner's machine
is the instrument that says whether that mattered.

**Ruled out: the WebView2 update.** The runtime updated to 153 at 18:08 on
2026-09-20, which looked like the answer for about a minute. The report was at
08:55 the same morning, nine hours earlier — v0.5.0 and the build reported on
ran on the same engine.

### KaTeX's stylesheet now loads with the pane, not at startup

`cssCodeSplit: true`. The entry stylesheet is still one file; the preview
pane's chunk gets its own, which Vite's import helper loads before the chunk
resolves — so math is styled the moment it can render, and a session that never
opens the preview never loads it at all.

**Not a complete answer if KaTeX's CSS turns out to be the cause.** Once the
pane has been opened, the stylesheet stays in the document for the rest of the
session, source mode included. That is also what makes it a clean experiment:

- [ ] **v0.5.0, source mode** — smooth? If not, this was never a regression,
      and the comparison is with a mode rather than a version (both view-mode
      settings have defaulted to live preview since 0.4.0).
- [ ] **Current build, source mode, preview never opened this session** —
      smooth? If v0.5.0 is smooth and this is not, the cause is not in the
      bundle at all, because there is nothing left in it that differs.
- [ ] **Current build, open split once, back to source** — does it turn choppy?
      If it does, KaTeX's stylesheet is the cause, and it needs to come out of
      the document whenever the pane is hidden, not just until it is first
      shown.

## Checkpoint N — files changed on disk (SPEC §7.4)

A file open in Hashpad and changed by another program reloads by itself when
there is nothing unsaved; with unsaved edits, a bar asks. Use any markdown file
and a second program that can edit it — Notepad is fine. Open the file in
Hashpad first.

**Already verified on the built exe** (2026-10-07, a script changing, deleting
and restoring an open file and screenshotting each step): clean reload with the
caret kept, the bar over unsaved edits, Ctrl+S asking Overwrite / Cancel and
Escape writing nothing, Reload, Keep mine then a save that does not ask, our own
save not raising the bar, the deleted state, and Ctrl+S recreating the file. The
boxes below are for your own look, on your machine.

### Nothing unsaved

- [ ] **Change and save the file in Notepad.** Hashpad shows the new text within
      a moment, with no bar and no dot on the tab. The caret stays where it was.
- [ ] **Ctrl+Z in Hashpad** brings back the text from before the reload.
- [ ] **A background tab** whose file changes shows the new text when you
      switch to it.

### Unsaved edits

- [ ] **Type in Hashpad, then save a change in Notepad.** A bar appears under
      the toolbar: "This file changed on disk." with Reload and Keep mine. If you
      are still typing when it appears, the typing carries on into the editor.
- [ ] **Reload** shows Notepad's version. **Ctrl+Z** brings yours back.
- [ ] **Keep mine** hides the bar and leaves your text, still marked unsaved.
      Ctrl+S then saves without asking.
- [ ] **Ctrl+S while the bar is showing** asks *Overwrite / Cancel*. Cancel —
      or Escape — writes nothing; Overwrite writes your version.
- [ ] **Autosave on, bar showing:** nothing is written after the delay.

### Deleted

- [ ] **Delete the file in Explorer.** The bar says "This file was deleted on
      disk. Save to keep it.", and the tab gets the unsaved dot. Ctrl+S recreates
      the file without asking, and the bar goes.

### Hashpad's own saves

- [ ] **Ctrl+S in Hashpad** never shows the bar.

### For your judgement, not fixed

- **The bar pushes the document down** by its own height while it shows, rather
  than covering the top of it. A covering bar would hide the first lines
  instead; pushing seemed the lesser cost.

## Reading view line numbers, and View > Editor

**Already verified on the built exe** (2026-10-07): with Line Numbers on,
reading view numbered a fixture's headings, paragraphs, list items, quote,
code block and each table row by the line they start on; View showed Editor
ticked above Preview, and choosing it from reading view went straight back to
live preview.

### Line numbers in reading view

- [ ] **Line Numbers on, Reading View on.** A column of numbers runs down the
      left, one per block, each the line that block starts on in the source.
      Switch to Editor and compare a few: they match the editor's gutter.
- [ ] **A paragraph over several source lines** shows only its first line.
- [ ] **A table** numbers its header row and each body row, and no row is
      pushed sideways.
- [ ] **It looks like the editor's gutter.** Switch between Editor and
      Reading View: the grey strip, the colour and size of the numbers, and
      where the text starts stay put. Measured on the exe after the owner
      reported the first version looking nothing like it: identical to the
      pixel. Try it in both themes, and zoomed in.
- [ ] **Line Numbers off** removes the column, and the text moves back left.
- [ ] **Split view** shows no numbers on the preview side; the editor beside it
      has its own.

### View > Editor

- [ ] **View menu:** Editor sits directly above Preview, and exactly one of
      Editor, Preview and Reading View is ticked.
- [ ] **From Reading View, choose Editor:** straight to the editor, in one
      click, in the mode you were last in (source or live).
- [ ] **From split, choose Editor:** the preview closes.
- [ ] **Already in the editor, choose Editor:** nothing changes.

## Checkpoint M — export (SPEC §7.3)

Use a document with a bit of everything: a heading, lists, a task list, a quote,
a code block, a table, `$inline$` and `$$display$$` math, a ` ```mermaid `
diagram, an image beside the file, an image from the internet, and a footnote.
Put the app in the **dark** theme: exports must come out light anyway.

**Already verified on the built exe** (2026-10-08, a fixture with all of the
above, driven by a script, every output read back):

- *HTML* opened in a browser with no network at all rendered completely — light,
  math in KaTeX's fonts, the diagram, the local image — with only the internet
  image missing. Inside the file: all 20 math fonts and the local image
  embedded, no path from this machine, no script, its own CSP.
- *Plain text* came out exactly in the format of design §4.33, UTF-8 without a
  BOM, in the document's CRLF.
- *Print* showed only the document; saved as PDF it kept the highlight, code and
  table shading, typeset math and the light diagram.
- *Copy as Rich Text* put HTML with MathML, a PNG for the diagram and styled
  table cells on the clipboard, with plain text beside it; with a selection,
  only the selection.
- *Open in Browser* opened the page in the default browser, which survived
  Hashpad closing; the temporary page was deleted on close, and the number of
  WebView2 processes afterwards was unchanged.

What cannot be checked here is the paste itself — there is no Word, LibreOffice
or Docs on this machine. That is the first list below.

### Copy as Rich Text — the paste (only you can do this)

- [ ] **Select a few paragraphs and a table, Ctrl+Shift+C, paste into Word.**
      Bold, italic, links, lists and the table's borders survive.
- [ ] **Copy a document with math and paste into Word.** The math arrives as
      Word equations, editable in Word's equation editor.
- [ ] **A diagram** arrives as a picture, on white.
- [ ] **Paste into Google Docs and into an email.** The same, or close to it;
      Docs drops MathML and shows the equation's text.
- [ ] **Paste into Notepad.** The plain text: no markup, structure kept.
- [ ] **With nothing selected**, the whole document is copied. **In reading
      view**, always the whole document.
- [ ] **Plain Ctrl+C** in the editor still copies markdown, as before.

### Export as HTML

- [ ] **File > Export as HTML…** suggests the document's name with `.html`.
- [ ] **Open the file in a browser:** light, the same as the preview, local
      images showing. Then **copy it to another computer or a USB stick** and
      open it there: still complete, since nothing points back to your folder.
- [ ] **Internet images** load in the browser, which fetches them; Hashpad
      never did.

### Print or Save as PDF

*Since Checkpoint M.2, Ctrl+P opens Hashpad's print view (its own section
below); these boxes now describe the fallback, the engine's own preview.*

- [ ] **Ctrl+P** opens the print dialog showing the document only — no menus,
      no toolbar — light, across as many pages as it needs.
- [ ] **Choose "Save as PDF"** if the dialog offers it: the suggested name is the
      document's. (Microsoft Print to PDF asks for a name of its own.)
- [ ] **A highlight, a code block and the table** keep their shading on paper.
- [ ] **A document with an internet image:** Ctrl+P asks first. *Open in
      Browser* opens it in your browser with the image loaded; *Print Here*
      prints with a placeholder; *Cancel* does nothing.
- [ ] **Close Hashpad with that browser window still open.** The browser stays.
- [ ] **A link in the preview, opened while your browser is closed,** then
      Hashpad closed: the browser stays too. (It used to close with Hashpad.)

### Export as Plain Text

- [ ] **File > Export as Plain Text…** writes a `.txt` that reads sensibly in
      Notepad: headings as lines, lists and quotes indented, the table in
      columns, math and diagrams as their source.

### For your judgement, not fixed

- **The print dialog's header and footer** show the date, the document's name
  and the app's own address (`wails.localhost`). They are the dialog's setting
  ("Headers and footers"); the page cannot remove them without also removing
  its margins. *Resolved in M.2: the print view prints its own, never the
  address.*
- **A very tall image** splits across pages when printed, as in any browser.

## Checkpoint M.2 — the print view

Design §4.34. Use three documents: a short one with a bit of everything (as for
Checkpoint M), one of a few hundred pages, and one of about a thousand — any
long file, pasted into itself until it is. Plus one with a code line and a
display equation far wider than the page.

**Already verified on the built exe** (2026-10-12, *measured*, driven by a
script, PDFs read back with pdf.js):

- *Opening* takes about 1 s at 5 pages and 6–12 s at 1,032; "Page 1 of 1032".
- *A switch or a number* shows in under 0.1 s at 5, 344 and 1,032 pages: a
  click to the screen changing, 36–100 ms in all three. Idle, the view runs at
  60 frames a second at 1,032 pages.
- *Numbering:* counting from page 2 and showing from page 3, at 1,032 pages,
  pages 1–2 have no number, page 3 shows 2, page 501 shows 500, the last 1031.
- *The drawn marks against the saved PDF:* within 0.7 pt on A4 portrait, A4
  landscape and Letter. Page sizes 595 × 842 pt, 842 × 595, 612 × 792.
- *Print… to Microsoft Print to PDF:* Hashpad's date, title and number, no
  `wails.localhost`, the document complete.
- *Save PDF… on 344 pages:* the save dialog opens in 0.5 s and the PDF is made
  behind it; the saved file has all 344 pages and their marks.
- *Clicking the view behind the save dialog* does nothing, and Hashpad keeps
  running.
- *Wide content:* the long code line wraps and the long equation shrinks; the
  end of each is in the PDF's text.
- *Temp files:* gone after Esc, gone after closing Hashpad with the view open;
  after a forced kill the folder stays until the next start, which removes it.
- *The keyboard:* after a click on the pages, Page Down scrolls them.

### The view (only you can judge these)

- [ ] **Ctrl+P** covers the whole window; the title bar is not clipped, and the
      window still drags by the view's heading.
- [ ] **The pages** look like paper: white, with the date top left, the title
      top right, the number bottom right, small and grey.
- [ ] **Untick Title, Date and time, Page numbers** in turn: each mark goes at
      once, and comes back. With Page numbers off, the two number fields grey
      out.
- [ ] **Start counting on page 2, Show numbers from page 3:** pages 1 and 2 have
      no number, page 3 shows 2. Close and reopen: both fields are back to 1.
- [ ] **Paper → Letter, Orientation → Landscape:** "Updating…", then the same
      page in the new shape. Close and reopen: Letter, landscape, as left.
- [ ] **Save PDF…** asks where, with the document's name, then goes back to the
      document; the PDF opens in your PDF reader with the marks exactly where
      the view showed them. Cancelling the save dialog stays in the view.
- [ ] **Print…** opens Windows' print dialog; a page printed on a real printer
      has the same marks and no address. When the dialog closes — Print or
      Cancel — Hashpad is back at the document.
- [ ] **The thousand-page document:** scroll far down, change a switch — at
      once. Scrolling stays smooth.
- [ ] **Esc** (or Close) returns to the document where you were.
- [ ] **In the dark theme** the panel is dark and the pages stay white.

### Not reachable by hand

- **The fallback** — the engine's own preview, wherever the view cannot run
  (another platform, an engine too old, a Wails update that moved what the view
  reads). A test stops the build if Wails changes; the switch to the fallback is
  covered by the automated tests, with the engine stood in for.

### Known ceilings, deliberate

- **Paper and orientation re-make the preview:** seconds at 1,000 pages.
- **No margins, scale, page ranges or copies** in the view; Windows' print
  dialog has them for paper.
- **A Save finished before the PDF is ready** waits with "Making the PDF…" —
  seconds only on very long documents.

## Fixed — table columns lost their alignment in the preview

A column marked `:-:` or `--:` showed left-aligned in the split preview,
reading view and every export: markdown-it writes the alignment as a `style`
attribute, and the sanitiser removes every `style`. It is now carried as
`data-align` and applied by the preview stylesheet; a `style` written in raw
HTML is still removed.

**Verified on the built exe** (2026-10-15, *measured*): a table with left,
centre, right and default columns lines up correctly in the split preview,
reading view and the print view. Not run on the exe: Export as HTML and Copy
as Rich Text, which take the alignment from the same stylesheet (the HTML
embeds it; the rich copy writes each cell's computed alignment onto the cell).

## Checkpoint O — reopening the last tabs, and Open Recent

Design §4.35.

**Verified on the built exe** (2026-10-15, *measured*, driven by a script,
settings.json read back after each step, the owner's settings snapshotted and
restored):

- *Tracking:* three files opened, the second made active — within a second
  settings.json's `session` held them in tab order with `activeTab` 1, the
  recent list newest first, and `session` was the last section of the file.
- *Reopening:* closed normally, started with no file — the same three tabs,
  the same one active, no Untitled tab. Force-killed one second after
  switching tabs, started again — the same, with the newly active tab.
- *The switch off:* started with no file — one Untitled tab; started with a
  file — that file alone. Tracking kept going meanwhile.
- *The switch on, a file launched that was not open last time:* the last tabs
  came back and the launched file joined them, active.
- *Open Recent by mouse and by keyboard* (File, Down to Open Recent, Right,
  Down, Enter): the chosen file opened, or became active when already open,
  and moved to the top. A renamed file showed the notice and left the list.
  Clear Recently Opened left "No recent files", with Clear greyed out.
- *Settings:* changing the theme, and Reset to default, left the `session`
  section exactly as it was. The new switch sits at the top of Settings →
  Files and its change was written at once.
- *Paths only:* the three files' hashes before and after all of the above were
  identical.

### Only you can judge these

- [ ] **The submenu's look**: the arrow beside Open Recent, the folder text
      beside each file, the gap between the two menus.
- [ ] **A real double-click from Explorer** while Hashpad is closed, with the
      switch on: your last tabs, plus that file in front.

### Worth knowing

- **A file whose disk copy was deleted** while its tab is open still asks to
  save on quit (§4.30). Answering Don't Save keeps it in the reopen list; the
  next start skips it quietly.

## Checkpoint P — OLED black

Design §4.36.

**Verified on the built exe** (2026-10-16, *measured*, driven by a script,
pixel colours sampled from screenshots, settings.json read back, the owner's
settings snapshotted and restored byte-identical):

- *Follow system on a dark Windows, Dark style Dark:* menu bar, tab bar,
  toolbar and status bar `#1f1f1f`, editor `#1a1a1a` — as before.
- *Switched to OLED black in Settings:* applied while the dialog was still
  open; menu bar, tab bar, toolbar, editor and status bar all `#000000`, the
  active line `#0d0d0d`. Written to settings.json as `"darkStyle": "oled"`.
- *A menu and the Settings dialog over black:* both outlined by their border
  and readable.
- *Restarted:* black from the first frame. With line numbers on and split
  view: gutter `#000000` with its `#262626` line, a code block `#141414`, the
  table header `#1a1a1a`; math and the Mermaid diagram as in Dark.
- *Reset to default:* back to Dark, `"darkStyle": "dark"` written — and
  Settings reopened showing Dark (it did not before this checkpoint's fix).

**Touch-ups, verified the same day on the built exe** (pixel runs read from
screenshots at 150% scaling):

- *A nine-slice pie:* in OLED black, outline and slice edges `#cccccc`, the
  first slice teal and the ninth olive, every slice visible; switched to Dark,
  Mermaid's own black outline and near-black first slice, unchanged.
- *Scrollbars:* OLED black track `#121212`, thumb `#858585`, the native shape
  kept (5 | 13 | 5 px). Dark still `#2c2c2c` and `#9f9f9f`.
- *The right edge:* 5 px of track either side of the thumb, then Windows' 2 px
  border, in both styles — 5 | 13 | 3 before.
- *Light's scrollbar* (reported next): native was a `#fcfcfc` track on white;
  now `#ededed` track and `#7a7a7a` thumb, Dark's steps taken down from white.
  Dark and OLED black measured unchanged afterwards.

### Only you can judge these

- [ ] **OLED black on your own screen**: whether hover and pressed greys, the
      code-block tint and the gutter line are as faint as you want them.

### Worth knowing

- **Shadows do not show on black**, so a menu or dialog is set apart only by
  its 1px border. Over a black wallpaper the window's own edge is the same.

## Checkpoint P.2 — font dropdowns

Design §4.37.

**Verified on the built exe** (2026-10-16, driven by a script, settings.json
read back, the owner's settings snapshotted and restored):

- *The lists:* Settings opened a few seconds after start showed both fonts as
  dropdowns. The editor's opened on "Monospaced" (Cascadia Code, Cascadia Mono,
  Consolas, Courier New, Lucida Console, …), then "Other fonts"; no icon,
  symbol or raster fonts. 164 names from Windows, 86 listed: 12 monospaced, 74
  other.
- *Memory* (the release measurement, one empty document, whole process tree,
  private): 0.6.0 153 MB; the first, canvas-measured version 191 MB; the list
  asked of Windows instead 155 MB. Re-checked on the exe afterwards: same
  lists, minus the pixel-font Courier, Marlett and a logo font.
- *Type-ahead, open:* "lu" highlighted Lucida Console; Enter chose it.
- *Type-ahead, closed:* "cas" chose Cascadia Code, written to settings.json.
- *Applied:* source view switched from Cascadia Code (its ligatures visible) to
  Lucida Console with the pick.

### Only you can judge these

- [ ] **The lists on your machine**: whether anything you would want is missing,
      or anything there should not be (symbol, icon and pixel fonts are left
      out).

## After 0.7.0 — front matter, View > Editor, "Last used"

Design §4.32 and §4.38.

**Verified on the built exe** (2026-10-21, driven by a script, the owner's
settings snapshotted and restored):

- *Front matter in live preview:* opened with the cursor on line 1, plain text
  with both `---` lines and nothing styled as a heading; a click in the body
  turned it into the reading view's card (title, author); a click on the card
  turned it back into text with the cursor on line 1. Source view no longer
  draws it as a heading either.
- *View > Editor:* in live preview only Live Preview was ticked; choosing
  Editor switched to source.
- *"Last used":* tab 1 switched to split last, then back on a tab in source,
  Ctrl+N opened an Untitled tab in source.
- *Settings:* Line height is followed directly by Tab width; no Word wrap or
  Line numbers rows.

### Only you can judge these

- [ ] **The front-matter card in live preview** next to reading view's, in your
      own documents.

## Checkpoint Q — keyboard shortcuts

Design §4.39.

**Verified on the built exe** (2026-10-22, driven by a script on the VM's
Croatian layout, the owner's settings snapshotted and restored):

- *The window:* Settings → Keyboard → Change… opened it over Settings; rows
  grouped by menu, "None" and a dimmed × for commands without a shortcut.
- *Recording:* clicking Save's keys showed "Press keys…"; Ctrl+Alt+S was
  recorded and ↺ appeared. Escape while recording cancelled and left the window
  open.
- *Conflict:* Ctrl+B on Save showed "Ctrl+B is used by Bold." with Replace
  focused; Cancel left both alone.
- *Running:* after an edit, Ctrl+S left the file and the unsaved dot as they
  were; Ctrl+Alt+S saved. A freed Ctrl+G did nothing — no WebView2 find bar.
- *Menu:* File showed Save as Ctrl+Alt+S.

### Only you can judge these

- [ ] **The window's layout and wording**, and whether a command you use is
      missing from the list.
- [ ] **A few shortcuts of your own**, on your keyboard: Ctrl+Alt ones in
      particular, since AltGr typing is kept and a Ctrl+Alt key that types a
      character on your layout cannot be a shortcut.

## Checkpoint R.1 — Compare

Design §4.40.

**Verified on the built exe** (2027-01-01, driven by a script, the owner's
settings snapshotted and restored), with a document edited in Hashpad and then
changed by another program:

- *The bar:* Reload, Keep mine and Compare.
- *The window,* in Light, Dark and OLED black: disk left, mine right; changed
  lines washed, changed words stronger; a line only one side has leaves a gap on
  the other; "27 unchanged lines" unfolds on both sides when clicked.
- *Close and Escape:* the bar was still up and the text untouched.
- *Keep mine:* the window and the bar went; Ctrl+S saved my version without
  asking.
- *Reload:* the disk's version, and Ctrl+Z brought mine back.
- *The file put back* to what it was while the window was open: the window and
  the bar closed by themselves.

### Only you can judge these

- [ ] **The look of the window**, and whether the marks are strong enough in your
      theme.

## Checkpoint R.2 — equations and diagrams in live preview

Design §4.41.

**Verified on the built exe** (2027-01-01, driven by a script, the owner's
settings snapshotted and restored), line numbers on:

- *Equations* in a sentence, a heading, bold text, a bullet, a quote and a table
  (columns stayed lined up); `$$` blocks centred; `$5 and $10` stayed text beside
  a real equation; mistakes in red.
- *Diagrams* in Light, Dark and OLED black; changing the theme in Settings drew
  them again in the new colours. A broken one showed its error. A `js` fence
  stayed code.
- *Getting in:* Down from above, Up from below and a click each showed the text;
  leaving drew it again, with the edit.
- *Line numbers* skip the hidden lines, and a click on text below a diagram put
  the cursor on the right line.
- *A 4,800-line document* with 300 equations and 300 diagrams: Ctrl+End showed
  the last line; scrolling away while diagrams were still being drawn was not
  pulled back.

### Only you can judge these

- [ ] **The space around a centred equation**, which is the blank lines you left
      plus KaTeX's own.
- [ ] **How the text jumps** when you go into a tall diagram and it becomes a few
      lines of code.

## The audit before 0.8.0

Design §4.42.

**Verified on the built exe** (2027-01-01, driven by a script, the owner's
settings snapshotted and restored):

- *A Windows-1250 file* opened with its č, š, ž and đ, said what it was, and was
  UTF-8 on disk after Ctrl+S. A picture renamed to `.txt` was refused, with the
  reason.
- *A read-only file:* Ctrl+S said "Couldn't save locked.md: the file is
  read-only", and the tab kept its dot.
- *One tab per file:* starting Hashpad again with the same path in capitals
  switched to the open tab.
- *Save As* opened in the document's own folder, and refused a file that was open
  in another tab; that file was unchanged afterwards.
- *Reading view:* Ctrl+B, Ctrl+Shift+K, Ctrl+Z and a click on the toolbar changed
  nothing; the toolbar was dimmed and came back in split view.
- *Window size:* 1260x780 came back after a restart, maximised came back
  maximised, and restoring that window gave 1260x780 again.
- *An image written in raw HTML* with the app's own address and a network folder
  showed as broken at once, with a normal local image working beside it.
- *Live preview:* a table with bold and code cells kept its columns straight; an
  unknown LaTeX command was in the theme's error colour.
- *The outline* skipped a heading inside a fence that holds another fence, and
  found the one after it.

**Measured after the library updates:** a 400,000-character document built to
slow the parser down took 9.3 s before and 47 ms now.

**0.8.0 against 0.7.0**, the portable builds in alternating blocks, 15 runs each:
start-up 52 ms against 54 ms (medians), private memory with one empty document
167 MB against 164 MB, executable 20.1 MB against 20.0 MB.

**Not tested here:** saving through a symbolic link (this account may not create
one, so that test is skipped), and a power cut during a save.

### Only you can judge these

- [ ] **The message for an old text file**, if you open many of them.
