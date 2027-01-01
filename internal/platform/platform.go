// Package platform isolates every OS-specific behaviour behind one interface.
// When Linux support arrives the work is implementing one file, not auditing
// the codebase (SPEC §5.2).
package platform

import "errors"

// ErrNotImplemented is returned by stubs on platforms that have no
// implementation yet. Callers must degrade gracefully rather than fail.
var ErrNotImplemented = errors.New("platform: not implemented on this OS")

type Platform interface {
	// SystemThemeIsDark reports the OS colour preference. Returns an error when
	// undeterminable rather than guessing — callers fall back to the user's
	// manual setting (SPEC §6.12).
	SystemThemeIsDark() (bool, error)

	// DecodeLegacy converts text from before UTF-8 and names the encoding it
	// assumed. Nothing in such a file says which one it is, so it is a guess. An
	// error means the bytes are not text in it.
	DecodeLegacy(raw []byte) (text, encoding string, err error)

	// InstalledFonts lists the installed font families text can use, sorted,
	// for the settings dialog's font dropdowns. An error means "no list": the
	// dialog falls back to text fields.
	InstalledFonts() ([]Font, error)
}

// Font is an installed font family, as the settings dropdowns list it.
type Font struct {
	Name string `json:"name"`
	// Every glyph the same width: the editor's dropdown lists these first.
	Monospaced bool `json:"monospaced"`
}
