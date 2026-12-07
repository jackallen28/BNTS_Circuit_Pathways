package circuitpathways

import (
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"testing"
)

// The built showcase program must come from the showcase program as it is now: after changing
// firmware/smartbin_showcase/smartbin_showcase.ino, run tools/build_showcase_hex.sh.
func TestShowcaseHexIsUpToDate(t *testing.T) {
	sum := sha256.Sum256([]byte(ShowcaseFirmware))
	if got := strings.TrimSpace(ShowcaseHexSource); got != hex.EncodeToString(sum[:]) {
		t.Fatal("firmware/smartbin_showcase/smartbin_showcase.hex was built from an older smartbin_showcase.ino: run  CIRCUITPATHWAYS_TOOLS=DIR bash tools/build_showcase_hex.sh")
	}
	if !strings.HasPrefix(string(ShowcaseHex), ":") {
		t.Fatal("smartbin_showcase.hex isn't an Intel HEX file")
	}
}
