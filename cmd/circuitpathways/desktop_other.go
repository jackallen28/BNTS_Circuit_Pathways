//go:build !windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"runtime"
)

// On a Pi (or a computer trying it out), the program runs as a server unless asked: `circuitpathways desktop`.
func desktopByDefault() bool { return false }

func browsers() []string {
	var out []string
	if runtime.GOOS == "darwin" {
		out = append(out, "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
	}
	for _, name := range []string{"microsoft-edge", "google-chrome", "chromium", "chromium-browser"} {
		if p, err := exec.LookPath(name); err == nil {
			out = append(out, p)
		}
	}
	return out
}

func openDefaultBrowser(url string) {
	opener := "xdg-open"
	if runtime.GOOS == "darwin" {
		opener = "open"
	}
	if cmd := exec.Command(opener, url); cmd.Start() == nil {
		go cmd.Wait()
	}
}

// showMessage: there's a terminal here; say it there and wait for Enter.
func showMessage(title, text string) {
	fmt.Fprintf(os.Stderr, "%s: %s\n(press Enter)\n", title, text)
	fmt.Scanln()
}

func useParentConsole() {}
