//go:build !windows && !darwin

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
)

// openBrowser opens url as an app window in Chromium or Chrome (Raspberry Pi
// OS and other Linux desktops), or in the default browser if there's neither.
func openBrowser(url string) error {
	for _, b := range []string{"chromium", "chromium-browser", "google-chrome", "microsoft-edge"} {
		path, err := exec.LookPath(b)
		if err != nil {
			continue
		}
		args := []string{"--app=" + url, "--class=CircuitPath", "--no-first-run", "--no-default-browser-check"}
		// Its own browser profile, so the app window has no tabs or bookmarks bar.
		if dir, err := os.UserConfigDir(); err == nil {
			args = append(args, "--user-data-dir="+filepath.Join(dir, "CircuitPath", "browser"))
		}
		cmd := exec.Command(path, args...)
		if err := cmd.Start(); err == nil {
			go cmd.Wait()
			return nil
		}
	}
	cmd := exec.Command("xdg-open", url)
	if err := cmd.Start(); err != nil {
		return err
	}
	go cmd.Wait()
	return nil
}

func showError(title, text string) {
	fmt.Fprintf(os.Stderr, "%s: %s\n", title, text)
	if _, err := exec.LookPath("zenity"); err == nil {
		exec.Command("zenity", "--error", "--title="+title, "--text="+text).Run()
	}
}
