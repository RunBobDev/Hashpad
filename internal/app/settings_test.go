package app

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestLoadSettingsFromMissingFileReturnsDefaults(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")

	got, err := LoadSettingsFrom(path)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !reflect.DeepEqual(got, DefaultSettings()) {
		t.Errorf("got %+v, want defaults", got)
	}
}

func TestLoadSettingsFromValidFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	want := DefaultSettings()
	want.Editor.FontSize = 18
	want.Appearance.Theme = "dark"

	if err := SaveSettingsTo(path, want); err != nil {
		t.Fatalf("save: %v", err)
	}

	got, err := LoadSettingsFrom(path)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v, want %+v", got, want)
	}
}

// A corrupt settings file must not brick the app, and must not be destroyed —
// the user may want to recover what was in it (SPEC §6.13).
func TestLoadSettingsFromMalformedFileBacksUpAndFallsBack(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "settings.json")
	if err := os.WriteFile(path, []byte(malformedSettings), 0o644); err != nil {
		t.Fatalf("seed: %v", err)
	}

	got, err := LoadSettingsFrom(path)
	if err != nil {
		t.Fatalf("malformed settings must not return an error, got %v", err)
	}
	if !reflect.DeepEqual(got, DefaultSettings()) {
		t.Errorf("got %+v, want defaults", got)
	}

	backups := backupFiles(t, dir)
	if len(backups) != 1 {
		t.Fatalf("expected exactly 1 backup file, found %d", len(backups))
	}

	// Assert the backup's *content*, not just its existence. Checking only that
	// a .bak- file appeared would pass against an implementation that deleted
	// the bad file and touched an empty marker — losing the user's hand-edited
	// config while reporting success, the worst outcome this code can produce.
	backedUp := readFile(t, filepath.Join(dir, backups[0]))
	if backedUp != malformedSettings {
		t.Errorf("backup content = %q, want the original bad bytes %q", backedUp, malformedSettings)
	}
}

// A directory where settings.json should be is unreadable but is not
// "not found". The defaults come back, so there is something to start with, and
// so does the error, so nobody writes them over the file.
func TestLoadSettingsFromUnreadablePathReturnsDefaultsAndAnError(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	if err := os.Mkdir(path, 0o755); err != nil {
		t.Fatalf("seed: %v", err)
	}

	got, err := LoadSettingsFrom(path)
	if err == nil {
		t.Error("an unreadable settings path returned no error, so a writer would take the defaults for the file")
	}
	if !reflect.DeepEqual(got, DefaultSettings()) {
		t.Errorf("got %+v, want defaults", got)
	}
}

// The timestamp in a backup name has one-second resolution and os.Rename
// overwrites silently on Windows, so a second bad load in the same second used
// to destroy the first backup. Pre-creating the exact name the code is about to
// choose forces the collision deterministically rather than hoping for it.
func TestBackupNeverOverwritesAnExistingBackup(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "settings.json")

	occupied := fmt.Sprintf("%s.bak-%s", path, time.Now().Format("20060102-150405"))
	const existing = "an earlier backup that must survive"
	if err := os.WriteFile(occupied, []byte(existing), 0o644); err != nil {
		t.Fatalf("seed: %v", err)
	}

	if err := os.WriteFile(path, []byte(malformedSettings), 0o644); err != nil {
		t.Fatalf("seed: %v", err)
	}
	if _, err := LoadSettingsFrom(path); err != nil {
		t.Fatalf("load: %v", err)
	}

	if got := readFile(t, occupied); got != existing {
		t.Errorf("the pre-existing backup was clobbered: got %q, want %q", got, existing)
	}
	if backups := backupFiles(t, dir); len(backups) != 2 {
		t.Errorf("expected 2 backups (the seeded one and the new one), found %d", len(backups))
	}
}

func TestSaveThenLoadRoundTripsNonDefaultValues(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")

	want := DefaultSettings()
	want.Appearance.Theme = "dark"
	want.Appearance.AccentColor = "#c50f1f"
	want.Editor.FontFamily = "JetBrains Mono"
	want.Editor.WordWrap = false
	want.Editor.LineHeight = 1.85
	want.Preview.SyncScroll = false
	want.Files.Autosave = true
	want.Window.PreviewSplitRatio = 0.35
	want.Window.Maximized = true
	// The Toolbar block is the one this checkpoint added, and an empty Pinned
	// is its most dangerous value: unpinning everything is a legitimate choice
	// (the overflow menu still reaches all sixteen commands), so a round trip
	// that quietly restored the ten defaults would undo the user's setting on
	// every restart. json.Unmarshal of `[]` over the default ten-element slice
	// yields a non-nil empty slice, so this compares meaningfully rather than
	// passing on a nil/empty technicality.
	want.Toolbar.Visible = false
	want.Toolbar.Pinned = []string{}
	// A moved shortcut and a cleared one: "" must survive as "no shortcut",
	// not vanish and bring the default back.
	want.Shortcuts = map[string]string{"file.save": "Ctrl+Alt+S", "format.bold": ""}

	if err := SaveSettingsTo(path, want); err != nil {
		t.Fatalf("save: %v", err)
	}
	got, err := LoadSettingsFrom(path)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("round trip changed settings:\n got %+v\nwant %+v", got, want)
	}
}

const malformedSettings = "{not valid json"

func backupFiles(t *testing.T, dir string) []string {
	t.Helper()

	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("readdir: %v", err)
	}

	var names []string
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), "settings.json.bak-") {
			names = append(names, e.Name())
		}
	}
	return names
}

func readFile(t *testing.T, path string) string {
	t.Helper()

	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	return string(data)
}

func TestLoadSettingsFromUnknownVersionFallsBackToDefaults(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "settings.json")
	raw := `{"version": 999, "editor": {"fontSize": 42}}`
	if err := os.WriteFile(path, []byte(raw), 0o644); err != nil {
		t.Fatalf("seed: %v", err)
	}

	got, err := LoadSettingsFrom(path)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got.Editor.FontSize != DefaultSettings().Editor.FontSize {
		t.Errorf("fontSize = %d, want default %d", got.Editor.FontSize, DefaultSettings().Editor.FontSize)
	}
}

// Partial files are normal — a user hand-editing settings.json will omit keys.
// Missing keys must take their default, not Go's zero value.
func TestLoadSettingsFromPartialFileFillsDefaults(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "settings.json")
	// The *current* version, so this stays a test about partial files. Written
	// with `settingsVersion` rather than a literal: as a literal 1 it silently
	// became a test of the v1 migration path the moment that existed.
	raw := fmt.Sprintf(`{"version": %d, "editor": {"fontSize": 20}}`, settingsVersion)
	if err := os.WriteFile(path, []byte(raw), 0o644); err != nil {
		t.Fatalf("seed: %v", err)
	}

	got, err := LoadSettingsFrom(path)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got.Editor.FontSize != 20 {
		t.Errorf("fontSize = %d, want 20", got.Editor.FontSize)
	}
	if got.Editor.TabSize != DefaultSettings().Editor.TabSize {
		t.Errorf("tabSize = %d, want default %d", got.Editor.TabSize, DefaultSettings().Editor.TabSize)
	}
	if got.Appearance.AccentColor != DefaultSettings().Appearance.AccentColor {
		t.Errorf("accentColor = %q, want default", got.Appearance.AccentColor)
	}
	// A file from before the section existed: no overrides, and a map rather
	// than null, so the frontend reads every default.
	if got.Shortcuts == nil || len(got.Shortcuts) != 0 {
		t.Errorf("shortcuts = %#v, want an empty map", got.Shortcuts)
	}
}

func TestSaveSettingsToCreatesParentDirectory(t *testing.T) {
	path := filepath.Join(t.TempDir(), "nested", "dir", "settings.json")

	if err := SaveSettingsTo(path, DefaultSettings()); err != nil {
		t.Fatalf("save: %v", err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Errorf("file not created: %v", err)
	}
}

func TestSavedSettingsAreReadableJSON(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	if err := SaveSettingsTo(path, DefaultSettings()); err != nil {
		t.Fatalf("save: %v", err)
	}

	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	var generic map[string]any
	if err := json.Unmarshal(data, &generic); err != nil {
		t.Fatalf("saved settings are not valid JSON: %v", err)
	}
	if _, ok := generic["version"]; !ok {
		t.Error("saved settings have no version field")
	}
	// Remote image loading was removed by design; the key must not reappear.
	if preview, ok := generic["preview"].(map[string]any); ok {
		if _, found := preview["loadRemoteImages"]; found {
			t.Error("loadRemoteImages must not be in the settings schema")
		}
	}
}

// Pins SPEC §6.13's default pinned list so a later edit to DefaultSettings
// cannot quietly change what a fresh install starts with.
func TestDefaultPinnedToolbarCommands(t *testing.T) {
	want := []string{
		"bold", "italic", "strikethrough", "inlineCode", "heading",
		"bulletList", "numberedList", "taskList", "link", "table",
	}
	if got := DefaultSettings().Toolbar.Pinned; !reflect.DeepEqual(got, want) {
		t.Errorf("default pinned = %v, want %v", got, want)
	}
}

// The content width is off by default, which is a deliberate departure from
// SPEC §6.13's example block (design §4.15). SPEC §6.1 calls it an "optional
// max content width"; the owner reported the capped column as a defect twice --
// text that stops growing partway across the window and leaves a wide gap.
//
// Pinned as its own test rather than left to the round-trip comparisons, which
// only check that a value survives being written and read and would be just as
// green with any default at all.
func TestDefaultContentWidthIsUnlimited(t *testing.T) {
	if got := DefaultSettings().Editor.MaxContentWidth; got != 0 {
		t.Errorf("default maxContentWidth = %d, want 0 (no limit)", got)
	}
}

// OLED black is opt-in (design §4.36): a fresh install, and a file written
// before the setting existed, both get today's Dark.
func TestDarkStyleDefaultsToDark(t *testing.T) {
	if got := DefaultSettings().Appearance.DarkStyle; got != "dark" {
		t.Errorf("default darkStyle = %q, want dark", got)
	}

	path := filepath.Join(t.TempDir(), "settings.json")
	write(t, path, fmt.Sprintf(`{"version": %d, "appearance": {"theme": "light"}}`, settingsVersion))
	got, err := LoadSettingsFrom(path)
	if err != nil {
		t.Fatal(err)
	}
	if got.Appearance.DarkStyle != "dark" || got.Appearance.Theme != "light" {
		t.Errorf("appearance = %+v, want the file's theme and the default dark style", got.Appearance)
	}
}

// write seeds a settings file. The existing tests inline os.WriteFile; the
// migration tests below each need one, so it is worth a name.
func write(t *testing.T, path, contents string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(contents), 0o644); err != nil {
		t.Fatalf("seed: %v", err)
	}
}

// A version-1 file is upgraded rather than discarded.
//
// The bug this exists for: SaveSettings writes the whole struct, so the first
// time a user changes any single setting, every default in force at that moment
// is frozen into their file. Design §4.19 turned the content-width cap off by
// default and the owner reported the editor still capped, because their
// settings.json said 900 -- put there by a theme change made much earlier.
// Changing a default is only ever true for a fresh install without this step.
func TestLoadMigratesAVersionOneFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	write(t, path, `{
	  "version": 1,
	  "appearance": {"theme": "dark", "accentColor": "#ff0000", "uiFontSize": 16},
	  "editor": {"maxContentWidth": 900, "fontSize": 18},
	  "window": {"previewSplitRatio": 0.42}
	}`)

	got, err := LoadSettingsFrom(path)
	if err != nil {
		t.Fatalf("load: %v", err)
	}

	if got.Editor.MaxContentWidth != 0 {
		t.Errorf("maxContentWidth = %d, want 0 -- the v1 default should be lifted",
			got.Editor.MaxContentWidth)
	}
	if got.Version != settingsVersion {
		t.Errorf("version = %d, want %d", got.Version, settingsVersion)
	}

	// Everything else survives. Discarding the file would have been the easy
	// answer and it costs the user their theme to change one field.
	if got.Appearance.Theme != "dark" {
		t.Errorf("theme = %q, want dark", got.Appearance.Theme)
	}
	if got.Appearance.AccentColor != "#ff0000" {
		t.Errorf("accentColor = %q, want #ff0000", got.Appearance.AccentColor)
	}
	if got.Appearance.UIFontSize != 16 {
		t.Errorf("uiFontSize = %d, want 16", got.Appearance.UIFontSize)
	}
	if got.Editor.FontSize != 18 {
		t.Errorf("fontSize = %d, want 18", got.Editor.FontSize)
	}
	if got.Window.PreviewSplitRatio != 0.42 {
		t.Errorf("previewSplitRatio = %v, want 0.42", got.Window.PreviewSplitRatio)
	}
}

// Only the old *default* is lifted. A width that is not 900 was a choice, and
// the migration has no business overriding a choice.
func TestMigrationKeepsAChosenContentWidth(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	write(t, path, `{"version": 1, "editor": {"maxContentWidth": 700}}`)

	got, err := LoadSettingsFrom(path)
	if err != nil {
		t.Fatalf("load: %v", err)
	}

	if got.Editor.MaxContentWidth != 700 {
		t.Errorf("maxContentWidth = %d, want 700 left alone", got.Editor.MaxContentWidth)
	}
}

// A file from a newer build is still replaced: it was written by something that
// knew a format this code does not, and guessing at it is how settings get
// silently mangled. Version 0 lands here too -- no build ever wrote it.
func TestLoadReplacesAnUnknownVersion(t *testing.T) {
	for _, version := range []int{0, -1, settingsVersion + 1} {
		directory := t.TempDir()
		path := filepath.Join(directory, "settings.json")
		write(t, path, fmt.Sprintf(`{"version": %d, "appearance": {"theme": "dark"}}`, version))

		got, err := LoadSettingsFrom(path)
		if err != nil {
			t.Fatalf("load: %v", err)
		}
		if !reflect.DeepEqual(got, DefaultSettings()) {
			t.Errorf("version %d: got %+v, want defaults", version, got)
		}

		// And the original is kept rather than overwritten (SPEC §6.13).
		// `backupBadSettings` *renames* the file, so the directory holds one
		// entry afterwards, not two -- an earlier version of this counted the
		// entries and failed against a backup that had in fact been made.
		if backups := backupFiles(t, directory); len(backups) != 1 {
			t.Errorf("version %d: found %d backups, want 1", version, len(backups))
		}
	}
}

// The round trip has to stay at the current version, or every save would
// re-trigger a migration on the next load.
func TestSavedSettingsCarryTheCurrentVersion(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	if err := SaveSettingsTo(path, DefaultSettings()); err != nil {
		t.Fatalf("save: %v", err)
	}

	got, err := LoadSettingsFrom(path)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if got.Version != settingsVersion {
		t.Errorf("version = %d, want %d", got.Version, settingsVersion)
	}
}

// ResetSettings is the settings dialog's Reset button. Two claims worth
// pinning: what it returns is the compiled-in defaults, and it actually
// overwrites the file rather than only reporting what the defaults would be --
// a version that forgot the write would look identical to the caller, which
// re-applies what it is handed, and would only show up on the next launch.
func TestResetSettingsOverwritesTheFileWithDefaults(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("APPDATA", dir)
	path, err := SettingsPath()
	if err != nil {
		t.Fatalf("settings path: %v", err)
	}

	// A file that disagrees with the defaults in more than one block, so a
	// partial reset cannot pass.
	edited := DefaultSettings()
	edited.Appearance.Theme = "dark"
	edited.Editor.TabSize = 8
	edited.Files.DefaultEncoding = "utf-16le"
	edited.Shortcuts = map[string]string{"file.save": "Ctrl+Alt+S"}
	if err := SaveSettingsTo(path, edited); err != nil {
		t.Fatalf("seed: %v", err)
	}

	app := &App{}
	got, err := app.ResetSettings()
	if err != nil {
		t.Fatalf("reset: %v", err)
	}
	if !reflect.DeepEqual(got, DefaultSettings()) {
		t.Errorf("returned %+v, want the defaults", got)
	}

	onDisk, err := LoadSettingsFrom(path)
	if err != nil {
		t.Fatalf("reload: %v", err)
	}
	if !reflect.DeepEqual(onDisk, DefaultSettings()) {
		t.Errorf("on disk %+v, want the defaults", onDisk)
	}
}

// The defaults still come back when the write fails, so the caller can apply
// them to the running app and say only that they will not survive a restart --
// the same bargain every other setting makes.
func TestResetSettingsReturnsDefaultsEvenWhenTheWriteFails(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("APPDATA", dir)
	path, err := SettingsPath()
	if err != nil {
		t.Fatalf("settings path: %v", err)
	}
	// A directory where the file belongs: the write cannot succeed, and no
	// permission juggling is needed to arrange it.
	if err := os.MkdirAll(path, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}

	app := &App{}
	got, err := app.ResetSettings()
	if err == nil {
		t.Error("expected an error when the settings path is a directory")
	}
	if !reflect.DeepEqual(got, DefaultSettings()) {
		t.Errorf("returned %+v, want the defaults", got)
	}
}

// The v3 migration, which is a *meaning* change rather than a default that
// moved -- and so the one most likely to be got wrong by leaving the value
// alone, which reads as harmless and is not.
//
// Through v2 `defaultViewMode` was memory: the preview toggle overwrote it on
// every use, so its value recorded where the user last happened to be. v3 makes
// it a preference and moves the memory to `recentViewModes`. Leaving it would
// promote an accident into a deliberate choice -- someone who last had the
// preview open would find every new document forced into split forever.
//
// The owner's real file was exactly this case: `"defaultViewMode": "split"`,
// written there by toggling the preview, never chosen.
func TestLoadMigratesTheViewModeMemoryIntoItsOwnField(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	write(t, path, `{
	  "version": 2,
	  "appearance": {"theme": "dark"},
	  "editor": {"defaultViewMode": "split", "fontSize": 18}
	}`)

	got, err := LoadSettingsFrom(path)
	if err != nil {
		t.Fatalf("load: %v", err)
	}

	if got.Editor.DefaultViewMode != "last" {
		t.Errorf("defaultViewMode = %q, want last -- the old value was memory, not a choice",
			got.Editor.DefaultViewMode)
	}
	if len(got.Editor.RecentViewModes) != 1 || got.Editor.RecentViewModes[0] != "split" {
		t.Errorf("recentViewModes = %v, want [split] -- the memory must survive the move",
			got.Editor.RecentViewModes)
	}
	// Not in a v2 file at all, so it comes from the defaults rather than the
	// migration. Asserted here because the two arrive by different routes and
	// only one of them is this function's doing.
	if got.Editor.OpenedViewMode != "preview" {
		t.Errorf("openedViewMode = %q, want preview", got.Editor.OpenedViewMode)
	}
	if got.Appearance.Theme != "dark" || got.Editor.FontSize != 18 {
		t.Errorf("unrelated settings lost: theme=%q fontSize=%d",
			got.Appearance.Theme, got.Editor.FontSize)
	}
}

// A fresh install has no history, and "last" has to mean something on the very
// first launch. Empty rather than seeded with a mode: seeding would be
// indistinguishable from a real choice the moment anything read it back.
func TestDefaultSettingsStartWithNoViewModeHistory(t *testing.T) {
	got := DefaultSettings()

	if got.Editor.DefaultViewMode != "last" {
		t.Errorf("defaultViewMode = %q, want last", got.Editor.DefaultViewMode)
	}
	if len(got.Editor.RecentViewModes) != 0 {
		t.Errorf("recentViewModes = %v, want empty on a fresh install",
			got.Editor.RecentViewModes)
	}
}

// A settings file written before the print view has no "print" key. The new
// group must come up at its defaults, not at Go's zero values -- every switch
// off would be a change nobody chose (defaults are decoded over, not copied).
func TestOlderSettingsGetThePrintDefaults(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	if err := os.WriteFile(path, []byte(`{"version": 3, "appearance": {"theme": "dark"}}`), 0o644); err != nil {
		t.Fatal(err)
	}

	s, err := LoadSettingsFrom(path)
	if err != nil {
		t.Fatal(err)
	}
	want := PrintSettings{Title: true, Date: true, PageNumbers: true, Paper: "a4", Orientation: "portrait"}
	if s.Print != want {
		t.Fatalf("print = %+v, want %+v", s.Print, want)
	}
}
