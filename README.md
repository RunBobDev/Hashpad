# Hashpad

**Notepad, but for markdown.**

A lightweight markdown editor for Windows. It opens instantly, keeps to itself,
and does not ask you to sign in to anything.

![Hashpad in dark theme, showing the editor, the live preview pane, and the toolbar's overflow menu](docs/images/hashpad-dark.png)

---

## Why

Most markdown editors fail in at least one of the same few ways: they ship a
browser to render a text file, they put the features behind a subscription, they
sync to a cloud nobody asked for, they phone home, or the interface is involved
enough to be a second thing to learn.

Hashpad is the boring alternative. The design rule throughout: *if a feature
would make a first-time user stop and wonder what it does, it belongs in a menu,
not on the screen.*

**It makes no network requests of any kind.** Not for updates, not for
telemetry, not for fonts. The Content Security Policy that enforces this omits
remote origins entirely, so a remote image in a document renders as a muted
placeholder showing its URL rather than being fetched. This is a structural
property of the build, not a setting that can be toggled on by accident.

---

## Features

**Editing** — CodeMirror 6 with markdown syntax highlighting, sixteen formatting
commands, keyboard shortcuts you can change for every command, find and
replace, a document outline, word wrap, and zoom.

**Preview** — a live pane rendered by markdown-it and sanitised by DOMPurify,
with scroll synchronisation, GitHub-flavoured styling that follows the active
theme, and fenced code highlighted by the same parsers the editor uses.

**Math and diagrams** — `$inline$` and `$$display$$` math typeset by KaTeX, and
` ```mermaid ` blocks drawn as diagrams: flowcharts, sequence diagrams, and the
rest of what Mermaid draws. Both render in the preview and in live preview,
follow the theme, and work entirely offline: both libraries are bundled, nothing
is fetched, and each loads only when a document first uses it. An expression or diagram that does not
parse shows its source with the error, not a blank. A price like "$5 and $10"
stays a price.

**Live preview** — markdown markers hide themselves unless the cursor is on the
line they sit on. Type `**bold**`, move away, and the asterisks vanish while the
word stays bold; move back and they return, so the formatting stays editable.
Headings keep their size and lose their hashes, links show their text, bullets
become glyphs, images become inline thumbnails, equations and diagrams are drawn,
and table columns line up. It is still one editor and still plain markdown — the
file on disk never changes. Fenced code keeps its fences, deliberately.

**Four view modes** — source, live, split and reading — switchable per document
from the View menu, with defaults for new and opened files in Settings. With
line numbers on, reading view numbers each block by the source line it starts
on.

**Tabs** — open, close, reopen a closed tab, reorder by dragging, middle-click
to close. One tab per file: opening a file that is already open switches to it.
Hashpad reopens the files you had open when it last closed (switchable in
Settings), and File → Open Recent lists the last ten.

**Files** — UTF-8, UTF-8 with BOM and UTF-16LE are detected on open and
preserved on save. Files from older programs (UTF-16BE, or a Windows code page
such as Windows-1250) open with the right letters, and Hashpad says that saving
makes them UTF-8. CRLF and LF are detected, preserved, and never silently
converted. Both are shown in the status bar. Drag files onto the window to open
them; drag or paste images to add them to the document. A file changed by
another program reloads by itself; if you have unsaved edits, a bar asks whether
to reload it or keep yours, with a side-by-side comparison of the two, and saving
over the other version asks first.

**Export** — a standalone HTML file with its styles, fonts and local images
inside it; printing and PDF through Hashpad's own print view, with the title,
date and page numbers each on or off, numbering that starts on any page, A4 or
Letter, and every change shown at once even at a thousand pages; plain text
with the markup stripped and the structure kept; and Copy as Rich Text, which
puts the selection on the clipboard formatted for Word, Docs or an email,
equations and diagrams included. Exports are always light. Images from the internet are never fetched:
an exported page lets its reader's browser load them, and printing offers to
hand the document to your browser to do the same.

**Appearance** — light and dark themes that follow the Windows setting, dark
in its own style or OLED black, an accent colour picker, the editor's and the
preview's fonts chosen from those installed, and sizes for the interface, the
editor and the preview independently.

**Saving** — the classic model. Closing a modified tab prompts Save / Don't Save
/ Cancel; quitting prompts once per modified tab. Nothing is cached to disk
behind your back. Autosave exists, is off by default, and never creates a file
that does not already exist.

<table>
<tr>
<td width="50%"><img src="docs/images/hashpad-light.png" alt="Hashpad in its light theme"></td>
<td width="50%"><img src="docs/images/hashpad-dark.png" alt="Hashpad in its dark theme"></td>
</tr>
<tr>
<td align="center"><em>Light</em></td>
<td align="center"><em>Dark</em></td>
</tr>
</table>

---

## Installing

Two downloads on the [Releases](https://github.com/RunBobDev/Hashpad/releases)
page. Both are the same application.

| | What it does |
|---|---|
| **`Hashpad-<version>-installer.exe`** | Installs to Program Files or to your user profile — it asks which. Adds a Start Menu entry, and *offers* to associate `.md`, `.markdown`, `.mdown` and `.mkd`. The association is a checkbox, never forced, and the uninstaller asks before removing your settings. |
| **`Hashpad-<version>-portable.exe`** | Runs from anywhere. Creates its `settings.json` beside itself on first launch and writes nothing else outside its own folder. Give it its own directory and it leaves no trace on the machine. |

Windows 10 or 11. The WebView2 runtime is required and is already present on
current Windows installations; the installer will fetch it if it is missing.

### On the SmartScreen warning

The first time you run either download, Windows will show a blue
**"Windows protected your PC"** dialog, and you will have to click *More info →
Run anyway*.

This is not a virus warning. SmartScreen keeps a reputation score for every
executable, keyed on its exact contents, and an application that has not been
downloaded by many people yet has no reputation to check. The way to remove the
warning is a code-signing certificate, which costs a few hundred dollars a year
and which this project does not have. Every new release resets the score, so a
signed build is the only real fix, not patience.

---

## Building from source

Requires [Go](https://go.dev/) 1.24+, [Node.js](https://nodejs.org/) 20+, and
the [Wails v2 CLI](https://wails.io/docs/gettingstarted/installation).

```bash
git clone https://github.com/RunBobDev/Hashpad.git
cd Hashpad
wails build
```

The result lands in `build/bin/`. To build the portable variant, which differs
only in that it seeds its own settings file:

```bash
wails build -ldflags "-X hashpad/internal/app.portableBuild=true"
```

Running the test suites:

```bash
go test ./...
cd frontend && npm install && npm test
```

---

## How it is put together

Go owns the filesystem and the operating system. The frontend owns everything to
do with markdown. There is exactly one markdown parser in the project, in the
frontend, so the editor and the preview cannot disagree about what a document
means.

```
main.go              Window, single-instance lock, command-line files
internal/app/        Files, encodings, settings, image handling, asset serving
internal/platform/   The Windows-specific surface, isolated behind an interface
frontend/src/        Editor, preview, commands, UI, state
docs/design.md       Every design decision, and every deviation from the spec
docs/testing.md      The manual checks automated tests cannot reach
SPEC.md              The requirements this was built against
```

Built with [Wails v2](https://wails.io/), [CodeMirror 6](https://codemirror.net/),
[markdown-it](https://github.com/markdown-it/markdown-it),
[DOMPurify](https://github.com/cure53/DOMPurify), [KaTeX](https://katex.org/) and
[Mermaid](https://mermaid.js.org/); the print view's pages are drawn by
[pdf.js](https://mozilla.github.io/pdf.js/).

**Current state:** 20.1 MB executable, 2,104 automated tests (1,932 frontend,
172 Go), no known serious defects.

---

## On how this was built

**Hashpad was written entirely by an AI. Every line of it.** I am saying so
plainly rather than burying it, because this project had two purposes and the
second one is the reason it gets said at all.

**The first purpose was the editor.** I wanted a markdown editor and viewer that
was genuinely good — fast, private, and finished, rather than perpetually almost
ready.

**The second was to find out how good, how methodical and how efficient current
AI models actually are** when they are held to a real process instead of being
asked for a result and taken at their word.

"Vibe coding" normally means describing what you want, accepting whatever comes
back, and finding out later what it actually does. That is not what happened
here. My own contribution was the specification, the direction, and checking
every phase by hand — the difference between this and the usual thing is the
process, not the prompting:

- **A specification came first.** [`SPEC.md`](SPEC.md) was written before any
  code and fixed what the application had to do, what it must never do, and the
  budgets it had to fit inside. It was the reference for every decision that
  followed, not a description written afterwards.

- **Work went in phases, and every phase was manually checked** before the next
  one started. Eighteen of them. Several defects that no test could have caught — a
  preview pane that forgot it was open, clipped icons, a caret landing in the
  wrong place — were found exactly that way, by running the thing and looking at
  it.

- **Every new test was verified by breaking the thing it tested.** A test that
  cannot fail is worse than no test, because it reports safety that is not
  there. Each one was checked by deliberately corrupting the behaviour it covers
  and confirming it went red. This routinely found tests that passed against
  both the correct implementation and a broken one, and it found several
  *guards* that could not fail either — code that read as protection while
  something upstream already guaranteed the condition. Those were deleted rather
  than kept for comfort.

- **Claims were measured, not asserted.** Contrast ratios were sampled from
  rendered pixels rather than computed from the stylesheet. Memory was measured
  across the whole process tree, and when the result missed the target, the miss
  was written down — see [`docs/design.md`](docs/design.md) §4.21 — rather than
  quietly restated as a different target.

- **Every departure from the specification is recorded with its reasoning.**
  Forty-two of them, in [`docs/design.md`](docs/design.md) §4, including the
  ones where the specification turned out to be wrong and the ones where an idea
  was investigated and rejected.

The honest summary: the AI wrote the code, and the discipline around it — a
written specification, adversarial review of every change, tests proven capable
of failing, and numbers instead of adjectives — is what makes the result worth
trusting.

As for the second purpose — how good, how methodical, how efficient — held to
that standard, current models are genuinely good, and considerably more
methodical than I expected going in. Left to produce a result without it, I do
not believe this would have been the same program. The process is the
interesting part. The code is just markdown editor code.

---

## Licence

**GNU General Public License v3.0.** See [`LICENSE`](LICENSE).

Copyright (C) 2026 RunBobDev.

Hashpad is free software: use it, study it, change it, and share it. The one
condition is that if you distribute a modified version, you pass those same
freedoms on — your changes have to be published under the GPL too.

This is deliberate rather than incidental. Hashpad exists because so many
editors in this space end up behind a subscription, a login, or a closed fork of
someone else's work. The GPL is what stops that happening to this one. You are
free to charge for it; you are not free to close it.
