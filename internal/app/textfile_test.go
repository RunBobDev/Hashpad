package app

import (
	"bytes"
	"runtime"
	"strings"
	"testing"
)

func TestDecode(t *testing.T) {
	tests := []struct {
		name       string
		raw        []byte
		wantText   string
		wantEnc    Encoding
		wantEnding LineEnding
		wantMixed  bool
		wantFrom   string
	}{
		{
			name: "empty file defaults to utf-8 and crlf",
			raw:  []byte{}, wantText: "", wantEnc: EncodingUTF8, wantEnding: LineEndingCRLF,
		},
		{
			name:     "plain utf-8 with lf",
			raw:      []byte("# Title\nbody\n"),
			wantText: "# Title\nbody\n", wantEnc: EncodingUTF8, wantEnding: LineEndingLF,
		},
		{
			name:     "plain utf-8 with crlf normalises to lf",
			raw:      []byte("# Title\r\nbody\r\n"),
			wantText: "# Title\nbody\n", wantEnc: EncodingUTF8, wantEnding: LineEndingCRLF,
		},
		{
			name:     "utf-8 bom is stripped from the text",
			raw:      append([]byte{0xEF, 0xBB, 0xBF}, []byte("hello\n")...),
			wantText: "hello\n", wantEnc: EncodingUTF8BOM, wantEnding: LineEndingLF,
		},
		{
			name:     "bom-only file has no content",
			raw:      []byte{0xEF, 0xBB, 0xBF},
			wantText: "", wantEnc: EncodingUTF8BOM, wantEnding: LineEndingCRLF,
		},
		{
			name:     "utf-16le with bom",
			raw:      []byte{0xFF, 0xFE, 'h', 0x00, 'i', 0x00, '\n', 0x00},
			wantText: "hi\n", wantEnc: EncodingUTF16LE, wantEnding: LineEndingLF,
		},
		{
			name:     "utf-16le bom only",
			raw:      []byte{0xFF, 0xFE},
			wantText: "", wantEnc: EncodingUTF16LE, wantEnding: LineEndingCRLF,
		},
		{
			name:     "utf-16le crlf normalises to lf",
			raw:      []byte{0xFF, 0xFE, 'a', 0x00, '\r', 0x00, '\n', 0x00},
			wantText: "a\n", wantEnc: EncodingUTF16LE, wantEnding: LineEndingCRLF,
		},
		{
			name:     "bom-less utf-16le is not detected and round-trips as raw bytes",
			raw:      []byte{'h', 0x00, 'e', 0x00, 'l', 0x00, 'l', 0x00, 'o', 0x00},
			wantText: string([]byte{'h', 0x00, 'e', 0x00, 'l', 0x00, 'l', 0x00, 'o', 0x00}), wantEnc: EncodingUTF8, wantEnding: LineEndingCRLF,
		},
		{
			name:     "mixed endings report the first and set mixed",
			raw:      []byte("a\r\nb\nc\r\n"),
			wantText: "a\nb\nc\n", wantEnc: EncodingUTF8, wantEnding: LineEndingCRLF, wantMixed: true,
		},
		{
			name:     "mixed endings starting with lf",
			raw:      []byte("a\nb\r\n"),
			wantText: "a\nb\n", wantEnc: EncodingUTF8, wantEnding: LineEndingLF, wantMixed: true,
		},
		{
			name:     "single line with no ending defaults to crlf",
			raw:      []byte("no newline here"),
			wantText: "no newline here", wantEnc: EncodingUTF8, wantEnding: LineEndingCRLF,
		},
		{
			name:     "lone cr is left in the text and does not count as an ending",
			raw:      []byte("a\rb\n"),
			wantText: "a\rb\n", wantEnc: EncodingUTF8, wantEnding: LineEndingLF,
		},
		{
			name:     "utf-16be is converted, and says so",
			raw:      []byte{0xFE, 0xFF, 0x01, 0x0D, 0x00, '\n'},
			wantText: "č\n", wantEnc: EncodingUTF8, wantEnding: LineEndingLF, wantFrom: "UTF-16 BE",
		},
		{
			name:     "utf-8 multibyte survives",
			raw:      []byte("héllo — ünïcode\n"),
			wantText: "héllo — ünïcode\n", wantEnc: EncodingUTF8, wantEnding: LineEndingLF,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := Decode(tt.raw)
			if err != nil {
				t.Fatal(err)
			}
			want := FileContents{
				Content: tt.wantText, Encoding: tt.wantEnc, LineEnding: tt.wantEnding,
				Mixed: tt.wantMixed, ConvertedFrom: tt.wantFrom,
			}
			if got != want {
				t.Errorf("got  %+v\nwant %+v", got, want)
			}
		})
	}
}

// Text from before UTF-8. Opened as UTF-8 these letters turned into U+FFFD on
// the way to the frontend, and saving wrote that over the file.
func TestDecodeReadsOldWindowsText(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("PLATFORM: DecodeLegacy is Windows-only so far")
	}
	// Žižek, čaša in Windows-1250: š and ž are what mark it as Central European
	// on a Windows set to Western European.
	got, err := Decode([]byte("\x8ei\x9eek, \xe8a\x9aa\r\n"))
	if err != nil {
		t.Fatal(err)
	}
	if got.Content != "Žižek, čaša\n" || got.Encoding != EncodingUTF8 || got.ConvertedFrom != "Windows-1250" {
		t.Errorf("got %+v", got)
	}

	// é is the same byte in both encodings, so this holds on either Windows.
	got, err = Decode([]byte("caf\xe9"))
	if err != nil {
		t.Fatal(err)
	}
	if got.Content != "café" || !strings.HasPrefix(got.ConvertedFrom, "Windows-") {
		t.Errorf("got %+v", got)
	}
}

// Opening these and saving them would destroy them, so they do not open.
func TestDecodeRefusesWhatItWouldDamage(t *testing.T) {
	for name, raw := range map[string][]byte{
		"a picture":                      []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"),
		"utf-16 cut in half a character": {0xFF, 0xFE, 'h', 0x00, 'i'},
		"half a surrogate pair":          {0xFF, 0xFE, 0x00, 0xD8, 'h', 0x00},
		"invalid utf-8 after a bom":      {0xEF, 0xBB, 0xBF, 'a', 0xFF},
	} {
		if got, err := Decode(raw); err == nil {
			t.Errorf("%s opened as %q", name, got.Content)
		}
	}
}

// The property that matters most: a file that is opened and saved without edits
// must come back byte-identical, or "preserve on save" (SPEC §6.4) is a lie.
func TestDecodeEncodeRoundTrip(t *testing.T) {
	inputs := [][]byte{
		[]byte("plain\nlf\n"),
		[]byte("windows\r\nendings\r\n"),
		append([]byte{0xEF, 0xBB, 0xBF}, []byte("bom\r\ntext\r\n")...),
		{0xFF, 0xFE, 'h', 0x00, 'i', 0x00, '\r', 0x00, '\n', 0x00},
		[]byte("no trailing newline"),
		[]byte("héllo — ünïcode\n"),
		{},
		{'h', 0x00, 'e', 0x00, 'l', 0x00, 'l', 0x00, 'o', 0x00},
		{0xFF, 0xFE, 'a', 0x00, '\n', 0x00},
		append([]byte{0xEF, 0xBB, 0xBF}, []byte("a\nb\n")...),
	}

	for _, raw := range inputs {
		t.Run(string(raw), func(t *testing.T) {
			f, err := Decode(raw)
			if err != nil {
				t.Fatal(err)
			}
			got := Encode(f.Content, f.Encoding, f.LineEnding)
			if !bytes.Equal(got, raw) {
				t.Errorf("round trip changed bytes:\n got %v\nwant %v", got, raw)
			}
		})
	}
}
