package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"circuitpathways/internal/courses"
)

// Circuit Pathways for Arduino only, as an app on a Raspberry Pi or a Linux computer (docs/arduino-app.md):
// ArduinoPath, its simulator and the Arduino courses, in a window of their own. The installer
// (tools/build-arduino-app.sh) puts a shortcut on the desktop that runs this. Closing the window stops it.
//
//	circuitpathways arduino-app [-data DIR] [-browser PATH] [-no-browser] [-dev]

// arduinoAppAddr is where the app listens (this computer only). It never changes, so the browser keeps the
// student's work (it is kept per address), and a second copy finds the first one here.
const arduinoAppAddr = "127.0.0.1:47824"

func arduinoAppCommand(args []string) error {
	fs := flag.NewFlagSet("arduino-app", flag.ContinueOnError)
	data := fs.String("data", arduinoAppDataDir(), "where the app keeps its things (the Arduino tools, its browser profile, its log)")
	tools := fs.String("tools", "", "the Arduino tools folder (default: DATA/tools)")
	browser := fs.String("browser", "", "the browser to open (default: Chromium, then Chrome, then Edge)")
	addr := fs.String("addr", arduinoAppAddr, "where to listen (this computer only)")
	noBrowser := fs.Bool("no-browser", false, "don't open a browser (stop it with Ctrl+C)")
	dev := fs.Bool("dev", false, "a fresh data folder and no Arduino tools: try the screens")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *dev {
		given := false
		fs.Visit(func(f *flag.Flag) { given = given || f.Name == "data" })
		if !given {
			d, err := os.MkdirTemp("", "arduino-app-dev-")
			if err != nil {
				return err
			}
			*data = d
		}
	}
	if *tools == "" {
		*tools = filepath.Join(*data, "tools")
	}
	if err := os.MkdirAll(*data, 0o755); err != nil {
		return fmt.Errorf("the app's folder %s: %w", *data, err)
	}
	logFile, err := os.Create(filepath.Join(*data, "arduino-app.log"))
	if err != nil {
		return fmt.Errorf("the app's log in %s: %w", *data, err)
	}
	defer logFile.Close()
	log := slog.New(slog.NewTextHandler(io.MultiWriter(logFile, os.Stderr), nil))
	profile := browserProfile(*browser, *data)

	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		url := "http://" + *addr + "/"
		if isArduinoApp(url) {
			// open already: bring up another window on it, and stop
			log.Info("Circuit Pathways for Arduino is open already", "at", url)
			if !*noBrowser {
				if _, err := openAppWindow(*browser, url, profile); err != nil {
					openDefaultBrowser(url)
				}
			}
			return nil
		}
		return fmt.Errorf("something else is using %s: %w", *addr, err)
	}
	url := "http://" + ln.Addr().String() + "/"

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	o := options{addr: ln.Addr().String(), data: *data, tools: *tools, edition: courses.EditionArduino, dev: *dev}
	a, err := prepare(ctx, log, &o)
	if err != nil {
		ln.Close()
		return err
	}
	served := make(chan error, 1)
	go func() { served <- a.run(ctx, ln) }()

	var win *exec.Cmd
	if !*noBrowser {
		started := time.Now()
		if win, err = openAppWindow(*browser, url, profile); err == nil {
			log.Info("Circuit Pathways for Arduino is open", "browser", win.Path, "url", url)
			go func() {
				win.Wait()
				if ctx.Err() != nil {
					return
				}
				if time.Since(started) < 5*time.Second {
					// the browser handed the window to a copy that was open already: we can't tell when it closes
					log.Info("the browser handed over the window; running until stopped", "url", url)
					return
				}
				cancel() // the window was closed
			}()
		} else {
			log.Warn("no Chromium or Chrome: opening the default browser (uploading to a board needs Chromium or Chrome)", "err", err)
			openDefaultBrowser(url)
		}
	} else {
		log.Info("Circuit Pathways for Arduino is running", "url", url)
	}
	err = <-served
	if win != nil && win.Process != nil && win.ProcessState == nil {
		win.Process.Kill()
	}
	return err
}

// arduinoAppDataDir is ~/.local/share/circuitpathways-arduino (kept: the Arduino tools are big and slow to get).
func arduinoAppDataDir() string {
	if x := os.Getenv("XDG_DATA_HOME"); x != "" {
		return filepath.Join(x, "circuitpathways-arduino")
	}
	if home, err := os.UserHomeDir(); err == nil {
		return filepath.Join(home, ".local", "share", "circuitpathways-arduino")
	}
	return filepath.Join(os.TempDir(), "circuitpathways-arduino")
}

// browserProfile is the app window's own browser profile. Chromium from a snap (Ubuntu) can only use a folder
// under ~/snap/chromium/common, so it goes there for that one.
func browserProfile(browser, data string) string {
	exe := browser
	if exe == "" {
		if list := appBrowsers(); len(list) > 0 {
			exe = list[0]
		}
	}
	if isSnap(exe) {
		if home, err := os.UserHomeDir(); err == nil {
			return filepath.Join(home, "snap", "chromium", "common", "circuitpathways-arduino")
		}
	}
	return filepath.Join(data, "browser")
}

// isSnap: the browser is a snap (its command is, or points to, something in /snap).
func isSnap(exe string) bool {
	if exe == "" {
		return false
	}
	if real, err := filepath.EvalSymlinks(exe); err == nil {
		exe = real
	}
	return strings.HasPrefix(exe, "/snap/") || filepath.Base(exe) == "snap"
}

// appBrowsers are the browsers that can upload to a board (Web Serial), best first.
func appBrowsers() []string {
	var out []string
	for _, name := range []string{"chromium-browser", "chromium", "google-chrome", "google-chrome-stable", "microsoft-edge"} {
		if p, err := exec.LookPath(name); err == nil {
			out = append(out, p)
		}
	}
	return out
}

// openAppWindow opens url in a window of its own (no tabs or address bar), in a profile of the app's own.
func openAppWindow(browser, url, profile string) (*exec.Cmd, error) {
	list := appBrowsers()
	if browser != "" {
		list = []string{browser}
	}
	for _, exe := range list {
		cmd := exec.Command(exe, "--user-data-dir="+profile, "--no-first-run", "--no-default-browser-check",
			"--disable-features=Translate", "--start-maximized", "--app="+url)
		if err := cmd.Start(); err == nil {
			return cmd, nil
		}
	}
	return nil, fmt.Errorf("no Chromium or Chrome found")
}

// isArduinoApp reports whether Circuit Pathways for Arduino answers at url.
func isArduinoApp(url string) bool {
	res, err := (&http.Client{Timeout: 2 * time.Second}).Get(strings.TrimSuffix(url, "/") + "/api/info")
	if err != nil {
		return false
	}
	defer res.Body.Close()
	var info struct {
		ArduinoOnly bool `json:"arduino_only"`
	}
	return json.NewDecoder(io.LimitReader(res.Body, 1<<16)).Decode(&info) == nil && info.ArduinoOnly
}
