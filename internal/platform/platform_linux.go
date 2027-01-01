//go:build linux

package platform

// PLATFORM: Linux stubs. These compile and return ErrNotImplemented so the
// interface cannot drift while Windows is the only real target (SPEC §5.2).

type linuxPlatform struct{}

// Current returns the platform implementation for this OS.
func Current() Platform { return &linuxPlatform{} }

func (p *linuxPlatform) SystemThemeIsDark() (bool, error) {
	return false, ErrNotImplemented
}

// PLATFORM: until this exists, a file in an old encoding is refused rather than
// opened and damaged.
func (p *linuxPlatform) DecodeLegacy(raw []byte) (string, string, error) {
	return "", "", ErrNotImplemented
}

// PLATFORM: fontconfig's list (fc-list) when Linux support lands.
func (p *linuxPlatform) InstalledFonts() ([]Font, error) {
	return nil, ErrNotImplemented
}
