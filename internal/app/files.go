package app

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// FileContents is what the frontend receives for an opened file. It never sees
// bytes — Go owns the encoding round trip entirely (SPEC §3.1).
type FileContents struct {
	Path       string     `json:"path"`
	Content    string     `json:"content"`
	Encoding   Encoding   `json:"encoding"`
	LineEnding LineEnding `json:"lineEnding"`
	// Mixed reports that the file used both CRLF and LF. The whole file is
	// saved with the first convention found, so the status bar must be able to
	// tell the user that flattening will happen.
	Mixed bool `json:"mixed"`
	// ConvertedFrom names the old encoding the text was read from, when that is
	// one Hashpad does not write; it is saved in Encoding from then on. Empty for
	// every other file. The frontend tells the user.
	ConvertedFrom string `json:"convertedFrom"`
}

// markdownFilters is shared by both dialogs so the open and save file-type lists
// cannot drift apart. Extensions match SPEC §6.4.
var markdownFilters = []runtime.FileFilter{
	{
		DisplayName: "Markdown (*.md, *.markdown, *.mdown, *.mkd, *.mdx, *.qmd, *.rmd)",
		Pattern:     "*.md;*.markdown;*.mdown;*.mkd;*.mdx;*.qmd;*.rmd",
	},
	{DisplayName: "Text (*.txt)", Pattern: "*.txt"},
	{DisplayName: "All files (*.*)", Pattern: "*.*"},
}

func (a *App) ReadFile(path string) (FileContents, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return FileContents{}, fmt.Errorf("read %s: %w", path, err)
	}

	contents, err := Decode(raw)
	if err != nil {
		return FileContents{}, fmt.Errorf("read %s: %w", path, err)
	}
	contents.Path = path
	return contents, nil
}

// WriteFile replaces path's contents atomically. os.WriteFile opens with
// O_TRUNC, which empties the target before writing the new bytes; if the
// process dies between that truncate and the close — a crash, power loss, or
// a forced kill — the old contents are already gone and the new ones are
// incomplete. That is silent data loss in an editor whose whole promise is
// that files on disk are safe.
//
// Instead we write the new content to a temp file created in the *same*
// directory as the target (same directory means same volume, which is what
// makes the rename below atomic — a rename across volumes is not atomic and
// can fail outright) and then rename it over the target. The rename is a
// single filesystem operation: the target either still holds the old,
// complete file or the new, complete one, never a partial write. Do not
// simplify this back to os.WriteFile.
//
// Trade-off, and an acceptable one: replacing by rename swaps the file's
// inode, so hard links to the old file break. For a markdown editor that
// matches the behaviour of most other editors.
func (a *App) WriteFile(path, content string, enc Encoding, ending LineEnding) error {
	return a.writeAtomic(path, Encode(content, enc, ending))
}

var errReadOnly = errors.New("the file is read-only")

// writeAtomic is WriteFile's write, for any bytes; the comment above WriteFile
// is why it goes through a temp file and a rename.
func (a *App) writeAtomic(path string, data []byte) error {
	// Before the rename, so the watcher never sees our own save as someone
	// else's (watch.go).
	return replaceFile(path, data, func() { a.watch.wrote(path, data) })
}

// replaceFile writes data beside path and renames it over path, so path holds
// either the old complete file or the new complete one (see WriteFile).
// beforeRename, when given, runs once the data is on disk and before the
// rename. Shared with SaveSettingsTo.
func replaceFile(path string, data []byte, beforeRename func()) error {
	// Write the file a link points to, not over the link.
	if target, err := filepath.EvalSymlinks(path); err == nil {
		path = target
	}
	mode := fs.FileMode(0o644)
	if info, err := os.Stat(path); err == nil {
		mode = info.Mode().Perm()
	}
	if mode&0o200 == 0 {
		// Renaming over a read-only file works on Linux, which is not what
		// read-only means. Windows refuses it anyway, less clearly.
		return fmt.Errorf("write %s: %w", path, errReadOnly)
	}

	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, filepath.Base(path)+".tmp-*")
	if err != nil {
		return fmt.Errorf("write %s: %w", path, err)
	}
	tmpPath := tmp.Name()

	// CreateTemp's own default is a much more restrictive 0600.
	if err := tmp.Chmod(mode); err != nil {
		tmp.Close()
		os.Remove(tmpPath)
		return fmt.Errorf("write %s: %w", path, err)
	}

	renamed := false
	defer func() {
		if !renamed {
			os.Remove(tmpPath)
		}
	}()

	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return fmt.Errorf("write %s: %w", path, err)
	}

	// Without this the rename can reach the disk before the bytes do, and a power
	// cut between the two leaves an empty file under the real name.
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return fmt.Errorf("write %s: %w", path, err)
	}

	// Close before renaming: Windows refuses to rename a file that is still open.
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("write %s: %w", path, err)
	}

	if beforeRename != nil {
		beforeRename()
	}

	if err := os.Rename(tmpPath, path); err != nil {
		return fmt.Errorf("write %s: %w", path, err)
	}
	renamed = true

	return nil
}

// ShowOpenDialog returns the chosen paths, or an empty slice if the user
// cancelled — cancelling is a normal outcome, not an error.
func (a *App) ShowOpenDialog() ([]string, error) {
	paths, err := runtime.OpenMultipleFilesDialog(a.ctx, runtime.OpenDialogOptions{
		Title:   "Open",
		Filters: markdownFilters,
	})
	if err != nil {
		return nil, fmt.Errorf("open dialog: %w", err)
	}
	// Wails returns a nil slice (not an empty one) when the user cancels, and a
	// nil []string marshals to JSON null. The generated TypeScript binding
	// declares Promise<Array<string>>, so a caller doing paths.length on a
	// cancel — the most common outcome — would hit a runtime TypeError. Keep
	// the doc comment's promise of "an empty slice" true instead of weakening
	// it to match the bug.
	if paths == nil {
		paths = []string{}
	}
	return paths, nil
}

// ShowSaveDialog returns "" if the user cancelled. It opens in dir, or where the
// system last left it when dir is empty or gone.
func (a *App) ShowSaveDialog(suggestedName, dir string) (string, error) {
	if suggestedName == "" {
		suggestedName = "Untitled.md"
	}

	path, err := runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
		Title:            "Save As",
		DefaultDirectory: existingDir(dir),
		DefaultFilename:  suggestedName,
		Filters:          markdownFilters,
	})
	if err != nil {
		return "", fmt.Errorf("save dialog: %w", err)
	}

	// Windows' dialog does not always append the filter's extension, and a
	// markdown file with no extension is a worse default than guessing .md.
	if path != "" && filepath.Ext(path) == "" {
		path += ".md"
	}
	return path, nil
}

// existingDir is dir, or "" when it is not there: Wails fails the whole dialog
// over a folder that does not exist.
func existingDir(dir string) string {
	if info, err := os.Stat(dir); err != nil || !info.IsDir() {
		return ""
	}
	return dir
}
