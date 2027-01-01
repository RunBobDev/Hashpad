package app

import (
	"bytes"
	"encoding/binary"
	"errors"
	"slices"
	"strings"
	"unicode/utf16"
	"unicode/utf8"

	"hashpad/internal/platform"
)

// Encoding is a text encoding Hashpad can write. SPEC §6.4 limits the set to
// these three deliberately; text in any other encoding is converted to UTF-8
// (see FileContents.ConvertedFrom).
type Encoding string

const (
	EncodingUTF8    Encoding = "utf-8"
	EncodingUTF8BOM Encoding = "utf-8-bom"
	// EncodingUTF16LE means UTF-16LE *with* a BOM — the Windows/Notepad
	// convention. BOM-less UTF-16LE is deliberately never detected: the
	// encoding model above has only these three values, so there is nowhere
	// to record "UTF-16LE but no BOM". Detecting it on open would force
	// Encode to invent a BOM on save, silently altering a file that was
	// never edited. If you're tempted to reinstate a sniffing heuristic
	// here, don't — see the round-trip test that guards this.
	EncodingUTF16LE Encoding = "utf-16le"
)

// LineEnding is the convention a file uses. Detected on open, restored on save,
// never silently converted (SPEC §6.4).
type LineEnding string

const (
	LineEndingLF   LineEnding = "lf"
	LineEndingCRLF LineEnding = "crlf"
)

var (
	bomUTF8    = []byte{0xEF, 0xBB, 0xBF}
	bomUTF16LE = []byte{0xFF, 0xFE}
	bomUTF16BE = []byte{0xFE, 0xFF}
)

// errNotText refuses bytes the editor could not hold without losing some: a
// picture, a program, or a text file cut short. Opening one anyway and saving
// it is how the file is destroyed.
var errNotText = errors.New("it is not a text file, or it is damaged")

// PLATFORM: when a file has no line ending to detect, we have to pick one.
// CRLF matches the untitled-document default so a one-line file doesn't change
// flavour the moment a second line is added. A Linux build should prefer LF.
const defaultLineEnding = LineEndingCRLF

// Decode converts raw file bytes into the LF-normalised UTF-8 string the editor
// holds, and reports what it found so Encode can put it back. Path is the
// caller's to fill in.
//
// The buffer is always LF because mixing CRLF into a CodeMirror document makes
// column counts and every formatting command's offset arithmetic wrong.
func Decode(raw []byte) (FileContents, error) {
	text, enc, from, err := decodeText(raw)
	if err != nil {
		return FileContents{}, err
	}
	ending, mixed := detectLineEnding(text)
	return FileContents{
		Content:       strings.ReplaceAll(text, "\r\n", "\n"),
		Encoding:      enc,
		LineEnding:    ending,
		Mixed:         mixed,
		ConvertedFrom: from,
	}, nil
}

// Encode is the exact inverse of Decode: same encoding, same line ending, so an
// untouched file saves back byte-identical -- unless it was converted.
func Encode(text string, enc Encoding, ending LineEnding) []byte {
	if ending == LineEndingCRLF {
		text = strings.ReplaceAll(text, "\n", "\r\n")
	}

	switch enc {
	case EncodingUTF8BOM:
		return append(append([]byte{}, bomUTF8...), []byte(text)...)
	case EncodingUTF16LE:
		return encodeUTF16LE(text)
	default:
		return []byte(text)
	}
}

// decodeText returns raw's text, the encoding it will be saved in, and -- when
// that is not the one it was read from -- the name of the one it was.
//
// Text has to be valid UTF-8 to reach the editor whole: it crosses to the
// frontend as JSON, which replaces every invalid byte.
func decodeText(raw []byte) (text string, enc Encoding, from string, err error) {
	switch {
	case bytes.HasPrefix(raw, bomUTF8):
		body := raw[len(bomUTF8):]
		if !utf8.Valid(body) {
			return "", "", "", errNotText
		}
		return string(body), EncodingUTF8BOM, "", nil
	case bytes.HasPrefix(raw, bomUTF16LE):
		text, err = decodeUTF16(raw[len(bomUTF16LE):], binary.LittleEndian)
		return text, EncodingUTF16LE, "", err
	case bytes.HasPrefix(raw, bomUTF16BE):
		text, err = decodeUTF16(raw[len(bomUTF16BE):], binary.BigEndian)
		return text, EncodingUTF8, "UTF-16 BE", err
	case utf8.Valid(raw):
		return string(raw), EncodingUTF8, "", nil
	case bytes.IndexByte(raw, 0) >= 0:
		// No old text encoding uses a zero byte, and nearly every other kind of
		// file does.
		return "", "", "", errNotText
	}
	text, from, err = platform.Current().DecodeLegacy(raw)
	if err != nil {
		return "", "", "", errNotText
	}
	return text, EncodingUTF8, from, nil
}

func decodeUTF16(body []byte, order binary.ByteOrder) (string, error) {
	if len(body)%2 != 0 {
		return "", errNotText
	}
	units := make([]uint16, len(body)/2)
	for i := range units {
		units[i] = order.Uint16(body[2*i:])
	}
	runes := utf16.Decode(units)
	// Half a surrogate pair decodes to a replacement character, which is the one
	// thing that does not encode back to what it was.
	if !slices.Equal(utf16.Encode(runes), units) {
		return "", errNotText
	}
	return string(runes), nil
}

func encodeUTF16LE(text string) []byte {
	units := utf16.Encode([]rune(text))
	out := make([]byte, 0, len(bomUTF16LE)+len(units)*2)
	out = append(out, bomUTF16LE...)
	for _, u := range units {
		out = append(out, byte(u), byte(u>>8))
	}
	return out
}

// detectLineEnding reports the first ending found and whether the file mixes
// both. SPEC §6.4 does not cover mixed files; we preserve the first convention
// and surface "mixed" so the flattening is visible rather than silent.
func detectLineEnding(text string) (LineEnding, bool) {
	firstCRLF := strings.Index(text, "\r\n")
	lfOnly := indexLoneLF(text)

	switch {
	case firstCRLF < 0 && lfOnly < 0:
		return defaultLineEnding, false
	case firstCRLF < 0:
		return LineEndingLF, false
	case lfOnly < 0:
		return LineEndingCRLF, false
	case firstCRLF < lfOnly:
		return LineEndingCRLF, true
	default:
		return LineEndingLF, true
	}
}

// indexLoneLF finds the first LF that is not part of a CRLF pair, so a pure
// CRLF file is not misreported as mixed.
func indexLoneLF(text string) int {
	for i := 0; i < len(text); i++ {
		if text[i] != '\n' {
			continue
		}
		if i == 0 || text[i-1] != '\r' {
			return i
		}
	}
	return -1
}
