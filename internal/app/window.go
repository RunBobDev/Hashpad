package app

import (
	"log"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// The smallest the window can be made, in the same units as WindowSettings.
const (
	MinWindowWidth  = 480
	MinWindowHeight = 320
)

// SavedWindow is the size Hashpad last closed at, for main to open the window
// with. A package-level function for AssetHandler's reason: a method would be
// bound to the frontend.
func SavedWindow() WindowSettings {
	path, err := SettingsPath()
	if err != nil {
		return DefaultSettings().Window
	}
	// The defaults come back with an error, which the frontend's own load logs.
	s, _ := LoadSettingsFrom(path)
	return usableWindow(s.Window)
}

// usableWindow replaces a hand-edited size too small to use.
func usableWindow(w WindowSettings) WindowSettings {
	if w.Width < MinWindowWidth || w.Height < MinWindowHeight {
		defaults := DefaultSettings().Window
		w.Width, w.Height = defaults.Width, defaults.Height
	}
	return w
}

// fitWindow puts the window back to its default size when the remembered one is
// larger than the screen it is about to appear on: a laptop away from its
// monitor would open with the title bar out of reach.
func (a *App) fitWindow() {
	screens, err := runtime.ScreenGetAll(a.ctx)
	if err != nil {
		return
	}
	width, height := runtime.WindowGetSize(a.ctx)
	for _, screen := range screens {
		if screen.IsCurrent && (width > screen.Size.Width || height > screen.Size.Height) {
			defaults := DefaultSettings().Window
			runtime.WindowSetSize(a.ctx, defaults.Width, defaults.Height)
			runtime.WindowCenter(a.ctx)
		}
	}
}

// rememberWindow records the window's size as Hashpad closes. A maximised
// window keeps the size it was last closed at otherwise, and a minimised or
// full-screen one changes nothing: neither is a size anyone chose to open at.
func (a *App) rememberWindow() {
	if runtime.WindowIsMinimised(a.ctx) || runtime.WindowIsFullscreen(a.ctx) {
		return
	}
	maximised := runtime.WindowIsMaximised(a.ctx)
	width, height := runtime.WindowGetSize(a.ctx)
	_, err := updateSettings(func(s *Settings) {
		s.Window.Maximized = maximised
		if !maximised {
			s.Window.Width, s.Window.Height = width, height
		}
	})
	if err != nil {
		log.Printf("hashpad: could not remember the window size: %v", err)
	}
}
