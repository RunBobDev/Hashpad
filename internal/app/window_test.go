package app

import "testing"

func TestUsableWindow(t *testing.T) {
	kept := WindowSettings{Width: 1400, Height: 900, Maximized: true}
	if got := usableWindow(kept); got != kept {
		t.Errorf("got %+v, want the remembered size", got)
	}
	for _, bad := range []WindowSettings{{}, {Width: 1400, Height: 10}, {Width: -5, Height: 900}} {
		if got := usableWindow(bad); got.Width != 1000 || got.Height != 700 {
			t.Errorf("usableWindow(%+v) = %dx%d, want the default size", bad, got.Width, got.Height)
		}
	}
}
