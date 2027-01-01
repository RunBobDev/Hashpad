package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// settingsVersion is the schema version written to disk. Bump it only alongside
// a migration in `migrateSettings`; a version from the *future* still falls back
// to defaults, because we cannot guess at a format we do not know.
const settingsVersion = 3

// migrateSettings brings an older file forward, keeping everything it does not
// have a reason to change.
//
// **Why this is needed at all, and not only for the one value below.**
// `SaveSettings` writes the whole struct, so the first time a user changes any
// single setting -- the theme, the window size, a pinned toolbar button --
// every default in force at that moment is frozen into their file. A later
// change to `DefaultSettings` then never reaches them: the file has an explicit
// value, and an explicit value wins. Without a migration step, "change the
// default" is only ever true for a fresh install.
//
// That is exactly how this was found: design §4.19 turned the content-width cap
// off by default, and the owner reported the editor still capped, because their
// settings.json said `"maxContentWidth": 900` -- written there by a theme change
// made weeks earlier.
func migrateSettings(settings Settings) Settings {
	if settings.Version < 2 {
		// v1 shipped `maxContentWidth: 900`. Only the old default is rewritten,
		// so someone who deliberately chose 900 does lose it -- accepted,
		// because the alternative is leaving every v1 install with a cap they
		// never asked for, and there is no record of which of the two it was.
		// Any other value is a choice and is kept.
		if settings.Editor.MaxContentWidth == 900 {
			settings.Editor.MaxContentWidth = 0
		}
	}

	if settings.Version < 3 {
		// **A field whose meaning changed, not a default that moved.**
		//
		// Through v2, `defaultViewMode` was *memory*: the preview toggle wrote
		// to it on every use, so its value recorded where the user happened to
		// be, not anything they chose. v3 makes it a preference -- what a new
		// document opens in -- and moves the memory to `recentViewModes`.
		//
		// Left alone, every existing file would have its last-used mode
		// silently promoted to a deliberate choice: someone who last had the
		// preview open would find every new document forced into split forever,
		// having never asked for it. Translating it is what preserves the
		// behaviour they actually have, which "last" reproduces exactly.
		//
		// The cost is that a user who *did* set this from the settings dialog
		// loses that choice. Accepted, and the same trade the v2 migration
		// above makes: there is no record distinguishing the two, and the
		// setting is one dropdown away.
		if settings.Editor.DefaultViewMode != "" {
			settings.Editor.RecentViewModes = []string{settings.Editor.DefaultViewMode}
		}
		settings.Editor.DefaultViewMode = "last"
	}

	settings.Version = settingsVersion
	return settings
}

type AppearanceSettings struct {
	Theme       string `json:"theme"`
	AccentColor string `json:"accentColor"`
	UIFontSize  int    `json:"uiFontSize"`
	// "dark" or "oled": which palette dark uses, whenever the theme resolves
	// to dark (design §4.36). Validated by the frontend, like Theme.
	DarkStyle string `json:"darkStyle"`
}

type EditorSettings struct {
	FontFamily      string  `json:"fontFamily"`
	FontSize        int     `json:"fontSize"`
	LineHeight      float64 `json:"lineHeight"`
	WordWrap        bool    `json:"wordWrap"`
	MaxContentWidth int     `json:"maxContentWidth"`
	ShowLineNumbers bool    `json:"showLineNumbers"`
	TabSize         int     `json:"tabSize"`
	InsertSpaces    bool    `json:"insertSpaces"`
	// What a *new* document opens in: "source", "split" or "last". Never
	// "preview" -- reading mode has no editor, so a new document opening in it
	// would be a blank page nobody can type into (design §4.27).
	DefaultViewMode string `json:"defaultViewMode"`
	// What an *existing* document opens in, by every route there is: a
	// double-click or "Open with", a path on the command line, Ctrl+O, File >
	// Open, dropping a file on the window, and Ctrl+Shift+T.
	//
	// "preview" is allowed here where DefaultViewMode refuses it, and is the
	// default -- a file you open has something to read, where a new empty one
	// does not. That single distinction is the whole reason these are two
	// settings rather than one.
	OpenedViewMode string `json:"openedViewMode"`
	// The last two *distinct* modes used, most recent first, which is what
	// "last" above resolves against.
	//
	// Two rather than one, and distinct rather than raw history, is what lets
	// "last" be safe for new documents: deduplicating means both entries can
	// never be the same, so at most one can be "preview" and there is always a
	// non-reading mode to fall back to. That is the whole reason the list is
	// this length -- one entry would make "last" unusable the moment the reader
	// closed a document in reading mode.
	RecentViewModes []string `json:"recentViewModes"`
}

// PreviewSettings has no loadRemoteImages field: remote images are never
// fetched (design §3), so the setting would be a switch wired to nothing.
type PreviewSettings struct {
	FontFamily string `json:"fontFamily"`
	FontSize   int    `json:"fontSize"`
	SyncScroll bool   `json:"syncScroll"`
}

type FilesSettings struct {
	Autosave        bool   `json:"autosave"`
	AutosaveDelayMs int    `json:"autosaveDelayMs"`
	AssetFolder     string `json:"assetFolder"`
	DefaultEncoding string `json:"defaultEncoding"`
	// ReopenTabs: on start, reopen the files that were open when Hashpad last
	// closed (design §4.35). On by default -- owner's call.
	ReopenTabs bool `json:"reopenTabs"`
}

type WindowSettings struct {
	Width          int  `json:"width"`
	Height         int  `json:"height"`
	Maximized      bool `json:"maximized"`
	OutlineVisible bool `json:"outlineVisible"`
	// OutlineWidth is in CSS pixels. SPEC §6.9 asks for the outline's width to
	// be persisted; it is a width rather than a ratio because the sidebar holds
	// text at a fixed size, so what the user is choosing is how many characters
	// of a heading they can read — not a share of the window.
	OutlineWidth      float64 `json:"outlineWidth"`
	StatusBarVisible  bool    `json:"statusBarVisible"`
	PreviewSplitRatio float64 `json:"previewSplitRatio"`
}

// ToolbarSettings carries SPEC §6.13's toolbar block. Pinned is a slice, which
// is what stops Settings being comparable with == — see settings_test.go, where
// the comparisons use reflect.DeepEqual for exactly this reason.
type ToolbarSettings struct {
	Visible bool     `json:"visible"`
	Pinned  []string `json:"pinned"`
}

// PrintSettings are the print view's remembered choices (design §4.34). The
// two page-number fields are not here: they belong to one document, and a
// remembered "start on page 3" would surprise the next one.
type PrintSettings struct {
	Title       bool   `json:"title"`
	Date        bool   `json:"date"`
	PageNumbers bool   `json:"pageNumbers"`
	Paper       string `json:"paper"`
	Orientation string `json:"orientation"`
}

// SessionState is Hashpad's own memory of what was open (design §4.35): paths
// only, never a document's contents. It is the last section of settings.json
// and belongs to session.go alone -- SaveSettings and ResetSettings keep what
// is on disk, so a settings change can never put back an older list (the
// owner's "gitignore for settings").
type SessionState struct {
	// Newest first, at most maxRecentFiles, for File > Open Recent.
	RecentFiles []string `json:"recentFiles"`
	// The open files in tab order; unsaved documents are left out.
	OpenTabs []string `json:"openTabs"`
	// Index into OpenTabs of the active tab; -1 when an unsaved document was.
	ActiveTab int `json:"activeTab"`
}

// Settings is no longer comparable with == — ToolbarSettings.Pinned is a
// slice, and a struct containing one is not comparable. Tests must use
// reflect.DeepEqual instead of == or !=.
type Settings struct {
	Version    int                `json:"version"`
	Appearance AppearanceSettings `json:"appearance"`
	Editor     EditorSettings     `json:"editor"`
	Preview    PreviewSettings    `json:"preview"`
	Files      FilesSettings      `json:"files"`
	Window     WindowSettings     `json:"window"`
	Toolbar    ToolbarSettings    `json:"toolbar"`
	Print      PrintSettings      `json:"print"`
	// Only the keyboard shortcuts the user changed, by command id; "" means
	// cleared. The defaults live in the frontend's table (settings/shortcuts.ts).
	Shortcuts map[string]string `json:"shortcuts"`
	// Last, so it is written last: Go encodes fields in declaration order.
	Session SessionState `json:"session"`
}

func DefaultSettings() Settings {
	return Settings{
		Version: settingsVersion,
		Appearance: AppearanceSettings{
			Theme: "system", AccentColor: "#0078d4", UIFontSize: 14, DarkStyle: "dark",
		},
		Editor: EditorSettings{
			FontFamily: "Cascadia Mono", FontSize: 14, LineHeight: 1.6,
			// MaxContentWidth 0 means "no limit", and that is the default
			// despite SPEC §6.13's example block showing 900 (design §4.15).
			// §6.1's prose calls it an "*optional* max content width", and the
			// owner reported the capped column as a defect twice: text stopped
			// growing partway across the window and left a wide empty gap. A
			// measure is a preference, not a default. The setting still works;
			// it is off until asked for.
			WordWrap: true, MaxContentWidth: 0, ShowLineNumbers: false,
			TabSize: 2, InsertSpaces: true,
			// "last" rather than "source": the preview toggle has been sticky
			// since H.3 because the owner reported having to re-enable it on
			// every document, and "last" is that behaviour stated as a
			// preference instead of hidden in a field that looked like one.
			// An empty history resolves to source, so a fresh install still
			// opens in the editor.
			DefaultViewMode: "last", OpenedViewMode: "preview",
			RecentViewModes: []string{},
		},
		Preview: PreviewSettings{
			FontFamily: "Segoe UI", FontSize: 15, SyncScroll: true,
		},
		Files: FilesSettings{
			Autosave: false, AutosaveDelayMs: 2000,
			AssetFolder: "assets", DefaultEncoding: "utf-8",
			ReopenTabs: true,
		},
		Window: WindowSettings{
			Width: 1000, Height: 700, Maximized: false,
			OutlineVisible: false, StatusBarVisible: true, PreviewSplitRatio: 0.5,
			OutlineWidth: 240,
		},
		Toolbar: ToolbarSettings{
			Visible: true,
			Pinned: []string{
				"bold", "italic", "strikethrough", "inlineCode", "heading",
				"bulletList", "numberedList", "taskList", "link", "table",
			},
		},
		Print: PrintSettings{
			Title: true, Date: true, PageNumbers: true, Paper: "a4", Orientation: "portrait",
		},
		Shortcuts: map[string]string{},
		Session:   SessionState{RecentFiles: []string{}, OpenTabs: []string{}, ActiveTab: -1},
	}
}

// settingsFileName is the same in both locations SettingsPath can choose.
const settingsFileName = "settings.json"

// portableBuild marks the portable artifact, and is a string only because
// `-X` can set nothing else. The portable exe is linked with
//
//	-ldflags "-X hashpad/internal/app.portableBuild=true"
//
// and every other build leaves it alone. It changes exactly one thing: whether
// SettingsPath will *create* a settings file beside the executable. Which file
// wins once one exists is the same either way.
var portableBuild = "false"

// executable is os.Executable, indirected so tests can point the
// beside-the-executable branch at a temporary directory instead of at the test
// binary's own — which is real, writable, and would otherwise be seeded.
var executable = os.Executable

// SettingsPath resolves where settings live.
//
// A settings.json beside the executable always wins (SPEC §6.13). That is what
// makes a portable copy portable, and it is deliberately not conditional on the
// build: dropping the file next to any Hashpad.exe by hand makes that copy
// leave no trace on the host machine, which is the documented escape hatch.
//
// The portable build additionally *creates* that file when it is missing, so a
// bare downloaded exe is portable from its first launch rather than only after
// someone knows to make the file. The installed build never does, because its
// executable normally sits somewhere the user cannot write, and where it can
// write — a per-user install — one shared file under Program Files or a
// per-machine install directory is the wrong answer for a second user.
func SettingsPath() (string, error) {
	exe, exeErr := executable()
	if exeErr == nil {
		beside := filepath.Join(filepath.Dir(exe), settingsFileName)
		if _, statErr := os.Stat(beside); statErr == nil {
			return beside, nil
		}

		// Seeding *is* the writability test, and that is the point rather than
		// a shortcut: there is no reliable way to ask Windows whether a
		// directory is writable short of writing to it — ACLs, redirection and
		// read-only media all disagree with the obvious checks — and the file
		// has to be written anyway. Reached only when the Stat above found
		// nothing, so it can never overwrite settings someone already has.
		if portableBuild == "true" {
			writeErr := SaveSettingsTo(beside, DefaultSettings())
			if writeErr == nil {
				return beside, nil
			}
			log.Printf("hashpad: cannot keep settings beside the executable (%v); "+
				"falling back to the user config directory", writeErr)
		}
	}

	dir, err := os.UserConfigDir()
	if err != nil {
		return "", fmt.Errorf("locate user config dir: %w", err)
	}
	return filepath.Join(dir, "Hashpad", settingsFileName), nil
}

// LoadSettingsFrom never fails on bad input. A corrupt or future-versioned file
// is backed up and replaced by defaults, because bricking the editor over its
// own config file is worse than losing the config (SPEC §6.13).
//
// A file that is there but cannot be read does fail, with the defaults beside
// the error. Everyone who changes a setting reads the file first and writes the
// whole of it back, so defaults passed off as its contents would replace it.
func LoadSettingsFrom(path string) (Settings, error) {
	data, err := os.ReadFile(path)
	// Another program -- a virus scanner, a backup -- holds a file for a moment.
	for try := 0; try < 5 && err != nil && !errors.Is(err, fs.ErrNotExist); try++ {
		time.Sleep(50 * time.Millisecond)
		data, err = os.ReadFile(path)
	}
	if errors.Is(err, fs.ErrNotExist) {
		return DefaultSettings(), nil
	}
	if err != nil {
		return DefaultSettings(), fmt.Errorf("read settings %s: %w", path, err)
	}

	// Start from defaults so keys the file omits keep their default rather than
	// decoding to Go's zero value — a hand-edited file is normally partial.
	settings := DefaultSettings()
	if err := json.Unmarshal(data, &settings); err != nil {
		log.Printf("hashpad: settings at %s are malformed (%v); using defaults", path, err)
		backupBadSettings(path)
		return DefaultSettings(), nil
	}

	// A file from an older schema is upgraded, not discarded. Throwing it away
	// would cost the user their theme, window size and pinned toolbar to change
	// one field, which is a worse answer than migrating -- and it would make
	// bumping the version something to avoid rather than the routine step the
	// constant's comment describes.
	//
	// A version from the *future* is still replaced: it was written by a build
	// that knew a format this one does not, and guessing at it is how settings
	// get silently mangled. `0` and anything negative land here too, which is
	// right -- neither is a schema this code has ever written.
	if settings.Version > 0 && settings.Version < settingsVersion {
		log.Printf("hashpad: migrating settings at %s from version %d to %d",
			path, settings.Version, settingsVersion)
		return migrateSettings(settings), nil
	}

	if settings.Version != settingsVersion {
		log.Printf("hashpad: settings at %s have version %d, expected %d; using defaults",
			path, settings.Version, settingsVersion)
		backupBadSettings(path)
		return DefaultSettings(), nil
	}

	return settings, nil
}

// maxBackupAttempts bounds the search for an unused backup name so a
// pathological directory cannot spin here. Reaching it means giving up rather
// than clobbering something.
const maxBackupAttempts = 100

// backupBadSettings moves the offending file aside so the user can recover what
// they had. Best effort: if it fails there is nothing useful to do beyond
// logging, and the caller still gets working defaults.
func backupBadSettings(path string) {
	backup, err := unusedBackupPath(path)
	if err != nil {
		log.Printf("hashpad: could not back up %s: %v", path, err)
		return
	}
	if err := os.Rename(path, backup); err != nil {
		log.Printf("hashpad: could not back up %s: %v", path, err)
		return
	}
	log.Printf("hashpad: previous settings saved to %s", backup)
}

// unusedBackupPath finds a backup name nothing occupies yet.
//
// The existence check is load-bearing, not belt-and-braces: the timestamp has
// one-second resolution and os.Rename silently overwrites an existing
// destination on Windows, so two bad loads in the same second would destroy the
// first backup — overwriting the very thing SPEC §6.13 says to preserve.
func unusedBackupPath(path string) (string, error) {
	base := fmt.Sprintf("%s.bak-%s", path, time.Now().Format("20060102-150405"))

	candidate := base
	for attempt := 2; attempt <= maxBackupAttempts; attempt++ {
		if _, err := os.Stat(candidate); errors.Is(err, fs.ErrNotExist) {
			return candidate, nil
		}
		candidate = fmt.Sprintf("%s-%d", base, attempt)
	}
	return "", fmt.Errorf("no unused backup name near %s after %d attempts", base, maxBackupAttempts)
}

// settingsMu serialises every write to settings.json. Each writer reads the
// file, changes its own part and writes it back; without the lock a settings
// change and a tab switch landing together would each undo the other.
var settingsMu sync.Mutex

// updateSettings is that read, change and write. A file it cannot read is left
// alone, and so is change.
func updateSettings(change func(*Settings)) (Settings, error) {
	path, err := SettingsPath()
	if err != nil {
		return Settings{}, err
	}
	settingsMu.Lock()
	defer settingsMu.Unlock()
	s, err := LoadSettingsFrom(path)
	if err != nil {
		return Settings{}, err
	}
	change(&s)
	return s, SaveSettingsTo(path, s)
}

func SaveSettingsTo(path string, s Settings) error {
	s.Version = settingsVersion

	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return fmt.Errorf("create settings dir: %w", err)
	}

	// Indented so the file stays hand-editable, which SPEC §6.13's portable
	// mode assumes people will do.
	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return fmt.Errorf("encode settings: %w", err)
	}

	// Through a temp file and a rename, like a document (files.go): the session
	// section is written on every tab change now, and a power cut mid-write
	// must not leave a broken file -- one that loads as all defaults.
	if err := replaceFile(path, append(data, '\n'), nil); err != nil {
		return fmt.Errorf("write settings %s: %w", path, err)
	}
	return nil
}

func (a *App) LoadSettings() (Settings, error) {
	path, err := SettingsPath()
	if err != nil {
		return DefaultSettings(), err
	}
	return LoadSettingsFrom(path)
}

// SaveSettings writes every setting except the session section, which stays
// as it is on disk (see SessionState).
func (a *App) SaveSettings(s Settings) error {
	_, err := updateSettings(func(onDisk *Settings) {
		s.Session = onDisk.Session
		*onDisk = s
	})
	return err
}

// ResetSettings writes the compiled-in defaults over the user's file and hands
// them back, for the settings dialog's Reset button.
//
// It lives here rather than in the frontend because DefaultSettings is the one
// definition of what "default" means. A TypeScript copy of that table would be
// a second one, and the two would drift the first time a default changed --
// which is not hypothetical: `migrateSettings` above exists precisely because a
// default changed and the owner did not get it.
//
// Returns the settings as well as writing them, so the caller re-applies
// exactly what is now on disk rather than its own idea of the defaults.
//
// The error is what the frontend sees: Wails maps a `(T, error)` method onto a
// promise that *rejects* on a non-nil error and discards the value, so the
// defaults returned alongside one never cross the bridge. That is the right
// behaviour here anyway -- a reset that appeared to work and quietly did not
// persist is worse than one that visibly failed and changed nothing -- and
// frontend/src/main.ts's handler leaves the running app untouched on a
// rejection. The pair is still returned for the Go-side caller and its test.
func (a *App) ResetSettings() (Settings, error) {
	defaults := DefaultSettings()
	_, err := updateSettings(func(onDisk *Settings) {
		// Reset to default is for preferences; what was open is not one.
		defaults.Session = onDisk.Session
		*onDisk = defaults
	})
	return defaults, err
}
