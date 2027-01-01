//go:build windows

package platform

import (
	"fmt"
	"slices"
	"unicode/utf16"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// PLATFORM: Windows implementation.

type windowsPlatform struct{}

// Current returns the platform implementation for this OS.
func Current() Platform { return &windowsPlatform{} }

// PLATFORM: Windows stores the app colour preference here. The value is named
// for light rather than dark, so read it through appsUseLightThemeToDark
// rather than coercing it directly.
const (
	personalizeKey  = `SOFTWARE\Microsoft\Windows\CurrentVersion\Themes\Personalize`
	appsUseLightVal = "AppsUseLightTheme"
)

// appsUseLightThemeToDark maps the registry value to "is dark". Anything other
// than 0 is treated as light, because the app's own default background is
// light and a corrupt value should not darken the whole UI.
func appsUseLightThemeToDark(value uint64) bool { return value == 0 }

// PLATFORM: reads the Windows colour preference from the registry. The Linux
// equivalent is a different mechanism entirely — desktop-environment dependent,
// and often undeterminable, which is why the interface allows an error.
func (p *windowsPlatform) SystemThemeIsDark() (bool, error) {
	key, err := registry.OpenKey(registry.CURRENT_USER, personalizeKey, registry.QUERY_VALUE)
	if err != nil {
		return false, fmt.Errorf("open %s: %w", personalizeKey, err)
	}
	defer key.Close()

	value, _, err := key.GetIntegerValue(appsUseLightVal)
	if err != nil {
		// Missing on some Server SKUs and heavily customised images. That is
		// "undeterminable", not a crash — the caller falls back to the user's
		// manual setting (SPEC §6.12).
		return false, fmt.Errorf("read %s: %w", appsUseLightVal, err)
	}
	return appsUseLightThemeToDark(value), nil
}

// Windows' numbers for the encodings DecodeLegacy names itself.
const (
	centralEuropean = 1250
	westernEuropean = 1252
	utf8CodePage    = 65001
)

// DecodeLegacy reads raw in the encoding Windows itself uses for old programs,
// with one correction. On a Western European Windows, a file holding š or ž is
// taken as Central European: both encodings keep those letters at the same
// bytes, no Western language writes them, and only the Central European one has
// the č and ć that come with them.
func (p *windowsPlatform) DecodeLegacy(raw []byte) (string, string, error) {
	codePage := windows.GetACP()
	if codePage == utf8CodePage {
		// "Use Unicode UTF-8" is on, and raw has already failed as that.
		codePage = westernEuropean
	}
	if codePage == westernEuropean && slices.ContainsFunc(raw, func(b byte) bool {
		return b == 0x8A || b == 0x8E || b == 0x9A || b == 0x9E // Š Ž š ž
	}) {
		codePage = centralEuropean
	}

	const invalidIsError = 0x8 // MB_ERR_INVALID_CHARS
	n, err := windows.MultiByteToWideChar(codePage, invalidIsError, &raw[0], int32(len(raw)), nil, 0)
	if err != nil {
		return "", "", fmt.Errorf("decode as windows-%d: %w", codePage, err)
	}
	units := make([]uint16, n)
	if _, err := windows.MultiByteToWideChar(codePage, invalidIsError, &raw[0], int32(len(raw)), &units[0], n); err != nil {
		return "", "", fmt.Errorf("decode as windows-%d: %w", codePage, err)
	}
	return string(utf16.Decode(units)), fmt.Sprintf("Windows-%d", codePage), nil
}
