package main

import (
	"context"
	"encoding/json"
	"errors"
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
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"circuitpathways"
	"circuitpathways/internal/arduino"
	"circuitpathways/internal/courses"
	"circuitpathways/internal/server"
	"circuitpathways/internal/showcase"
)

// The Smart Bin showcase as an app on a laptop (the Windows EXE; double-clicking it runs this): the program, on
// this computer only, and the showcase full screen in Edge (or Chrome), in a browser profile of its own. The bin's
// Arduino is plugged into the laptop by USB. Closing the window (or Close on the screensaver) stops it all.
//
//	circuitpathways desktop [-windowed] [-bin COM3] [-data DIR] [-browser PATH] [-dev]

// desktopAddr is where the app listens (this computer only). A second copy finds the first one here.
const desktopAddr = "127.0.0.1:47823"

const noFirmwareHint = "Press “Connect the Arduino” (top right of the first screen), then “Put the program on”."

func desktopCommand(args []string) error {
	fs := flag.NewFlagSet("desktop", flag.ContinueOnError)
	data := fs.String("data", desktopDataDir(), "where the app keeps its things (the Arduino tools, its browser profile, its log)")
	bin := fs.String("bin", env("CP_BIN_PORT", ""), "the bin's serial port, such as COM3 (default: look for it)")
	browser := fs.String("browser", "", "the browser to open (default: Edge, then Chrome)")
	windowed := fs.Bool("windowed", false, "open in a window, not full screen")
	addr := fs.String("addr", desktopAddr, "where to listen (this computer only)")
	noBrowser := fs.Bool("no-browser", false, "don't open a browser (stop it with Ctrl+C, or Close on the showcase)")
	dev := fs.Bool("dev", false, "a pretend bin and a fresh data folder: try the screens with no Arduino")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *dev {
		given := false
		fs.Visit(func(f *flag.Flag) { given = given || f.Name == "data" })
		if !given {
			d, err := os.MkdirTemp("", "showcase-dev-")
			if err != nil {
				return err
			}
			*data = d
		}
		if *bin == "" {
			*bin = "fake"
		}
	}
	if err := os.MkdirAll(*data, 0o755); err != nil {
		return fmt.Errorf("the app's folder %s: %w", *data, err)
	}
	logFile, err := os.Create(filepath.Join(*data, "showcase.log"))
	if err != nil {
		return fmt.Errorf("the app's log in %s: %w", *data, err)
	}
	defer logFile.Close()
	log := slog.New(slog.NewTextHandler(io.MultiWriter(logFile, os.Stderr), nil))

	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		// another copy is open already: bring it up, and stop
		if url := "http://" + *addr; isShowcase(url) {
			log.Info("the showcase is open already", "at", url)
			if !*noBrowser {
				if _, err := openBrowser(*browser, url+"/smartbin/", filepath.Join(*data, "browser"), *windowed); err != nil {
					openDefaultBrowser(url + "/smartbin/")
				}
			}
			return nil
		}
		if ln, err = net.Listen("tcp", "127.0.0.1:0"); err != nil {
			return err
		}
	}
	url := "http://" + ln.Addr().String() + "/smartbin/"

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	d := &desktop{tools: filepath.Join(*data, "tools"), log: log}
	o := options{
		addr: ln.Addr().String(), data: *data, tools: d.tools, edition: courses.EditionSmartBin, binPort: *bin,
		desktop:        &server.Desktop{Quit: func() { d.quit(cancel) }, Flash: d.flash},
		noFirmwareHint: noFirmwareHint,
	}
	if *bin == "fake" {
		// the pretend bin: a pretend Arduino on COM3, and putting the program on it only pretends (to try the screens)
		o.desktop.Flash = d.pretendFlash
		o.desktop.Ports = func() []string { return []string{"COM3"} }
		o.desktop.Devices = func() []showcase.USBDevice {
			return []showcase.USBDevice{{Name: "Arduino Uno (COM3)", Port: "COM3", Chip: "arduino"}, {Name: "USB2.0-Serial", Chip: "ch340", NoDriver: true}}
		}
	}
	a, err := prepare(ctx, log, &o)
	if err != nil {
		ln.Close()
		return err
	}
	d.bin = a.bin
	served := make(chan error, 1)
	go func() { served <- a.run(ctx, ln) }()

	if !*noBrowser {
		started := time.Now()
		cmd, err := openBrowser(*browser, url, filepath.Join(*data, "browser"), *windowed)
		if err == nil {
			log.Info("the showcase is open", "browser", cmd.Path, "url", url)
			d.setBrowser(cmd)
			go func() {
				cmd.Wait()
				if ctx.Err() != nil {
					return
				}
				if time.Since(started) < 5*time.Second {
					// the browser handed the window to a copy that was open already: we can't tell when it closes
					log.Info("the browser handed over the window", "url", url)
					showMessage("Smart Bin showcase", "The Smart Bin showcase is open in your browser.\n\nPress OK here when you have finished, to close it.")
				}
				d.quit(cancel)
			}()
		} else {
			log.Warn("no Edge or Chrome: opening the default browser", "err", err)
			openDefaultBrowser(url)
			go func() {
				showMessage("Smart Bin showcase", "The Smart Bin showcase is open in your browser (it works best in Edge or Chrome).\n\nPress OK here when you have finished, to close it.")
				d.quit(cancel)
			}()
		}
	} else {
		log.Info("the showcase is running", "url", url)
	}
	err = <-served
	d.closeBrowser()
	return err
}

// desktopDataDir is the app's own folder: %LOCALAPPDATA%\Circuit Pathways\Smart Bin showcase on Windows.
func desktopDataDir() string {
	base, err := os.UserCacheDir()
	if err != nil {
		base = os.TempDir()
	}
	if runtime.GOOS == "windows" {
		return filepath.Join(base, "Circuit Pathways", "Smart Bin showcase")
	}
	return filepath.Join(base, "circuitpathways-showcase")
}

// isShowcase reports whether the Smart Bin showcase answers at url.
func isShowcase(url string) bool {
	res, err := (&http.Client{Timeout: 2 * time.Second}).Get(url + "/api/info")
	if err != nil {
		return false
	}
	defer res.Body.Close()
	var info struct {
		Smartbin bool `json:"smartbin"`
	}
	return json.NewDecoder(io.LimitReader(res.Body, 1<<16)).Decode(&info) == nil && info.Smartbin
}

// openBrowser opens url full screen (or in an app window) in Edge or Chrome, with a profile of the app's own (so
// it opens its own window, even when the browser is already open for something else, and knows when it closes).
func openBrowser(browser, url, profile string, windowed bool) (*exec.Cmd, error) {
	list := browsers()
	if browser != "" {
		list = []string{browser}
	}
	for _, exe := range list {
		if _, err := os.Stat(exe); err != nil {
			continue
		}
		args := []string{
			"--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check",
			"--disable-pinch",                   // no zooming with two fingers on a touch screen
			"--overscroll-history-navigation=0", // no going Back with a swipe
			"--disable-features=Translate,msEdgeShopping,msImplicitSignin,msEdgeSidebarV2",
			"--autoplay-policy=no-user-gesture-required",
		}
		if windowed {
			args = append(args, "--start-maximized", "--app="+url)
		} else {
			args = append(args, "--kiosk", url)
			if strings.Contains(strings.ToLower(filepath.Base(exe)), "msedge") {
				args = append(args, "--edge-kiosk-type=fullscreen")
			}
		}
		cmd := exec.Command(exe, args...)
		if err := cmd.Start(); err == nil {
			return cmd, nil
		}
	}
	return nil, errors.New("no Edge or Chrome found")
}

// desktop is what the app does for its screens: close, and put the showcase program on the bin.
type desktop struct {
	tools string
	log   *slog.Logger
	bin   *showcase.Bin

	busy     atomic.Bool
	mu       sync.Mutex
	browser  *exec.Cmd
	quitOnce sync.Once
}

func (d *desktop) setBrowser(cmd *exec.Cmd) {
	d.mu.Lock()
	d.browser = cmd
	d.mu.Unlock()
}

func (d *desktop) closeBrowser() {
	d.mu.Lock()
	cmd := d.browser
	d.mu.Unlock()
	if cmd != nil && cmd.Process != nil && cmd.ProcessState == nil {
		cmd.Process.Kill()
	}
}

// quit puts the bin back on its demo, then stops everything.
func (d *desktop) quit(cancel context.CancelFunc) {
	d.quitOnce.Do(func() {
		if d.bin != nil && !d.busy.Load() {
			d.bin.SetMode("demo")
			time.Sleep(200 * time.Millisecond)
		}
		d.closeBrowser()
		cancel()
	})
}

// flash starts putting the showcase program on the bin, on this port ("": the bin's, or the first one found). It
// puts the ready-made program on itself (no Arduino tools, no internet), unless the program beside the EXE has been
// changed: that one is compiled first (the Arduino tools download the first time). It reports how it's going in the
// bin's status, for the screensaver to show.
func (d *desktop) flash(port string) error {
	if d.bin == nil {
		return errors.New("there's no bin")
	}
	if !d.busy.CompareAndSwap(false, true) {
		return errors.New("The program is already going on the bin.")
	}
	go func() {
		defer d.busy.Store(false)
		d.doFlash(port)
	}()
	return nil
}

// editedFirmware is the showcase program beside the EXE (smartbin_showcase.ino, from the zip), if someone has
// changed it (to fit their bin: the lid's angles, say). "" if it isn't there or is the same as the built-in one.
func editedFirmware() (string, string) {
	exe, err := os.Executable()
	if err != nil {
		return "", ""
	}
	dir := filepath.Dir(exe)
	for _, p := range []string{filepath.Join(dir, "smartbin_showcase.ino"), filepath.Join(dir, "smartbin_showcase", "smartbin_showcase.ino")} {
		b, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		norm := func(s string) string { return strings.TrimSpace(strings.ReplaceAll(s, "\r\n", "\n")) }
		if norm(string(b)) != norm(circuitpathways.ShowcaseFirmware) {
			return string(b), p
		}
		return "", ""
	}
	return "", ""
}

func (d *desktop) doFlash(port string) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()
	b := d.bin
	fail := func(msg string, err error) {
		if err != nil {
			d.log.Error("putting the showcase program on the bin", "err", err)
			detail := err.Error()
			if len(detail) > 220 {
				detail = detail[:220] + "..."
			}
			msg += " (" + detail + ")"
		}
		b.SetFlash("", msg)
	}
	edited, editedPath := editedFirmware()
	env := &arduino.Env{Dir: d.tools, Log: d.log}
	if edited != "" {
		d.log.Info("the showcase program beside the app has been changed: compiling it", "file", editedPath)
		if !env.HasFamily("avr") {
			b.SetFlash("Your changed program needs the Arduino tools. Downloading them: this happens once, and takes a few minutes.", "")
			if err := env.SetupFamilies(ctx, []string{"avr"}); err != nil {
				fail("The Arduino tools didn't download. Check this laptop is on the internet, then try again.", err)
				return
			}
		}
	}
	b.SetFlash("Getting the Arduino ready...", "")
	was := b.Pause()
	defer b.Resume()
	if port == "" {
		port = was
	}
	if port == "" {
		ports := showcase.FindPorts()
		if len(ports) == 0 {
			fail("No Arduino is plugged in. Plug the bin's USB cable into this laptop, then try again.", nil)
			return
		}
		port = ports[0]
	}
	time.Sleep(time.Second) // let go of the port properly first
	d.log.Info("putting the showcase program on the bin", "port", port, "edited", edited != "")
	if edited != "" {
		sketch, cleanup, err := writeSketch(edited)
		if err != nil {
			fail("The showcase program couldn't be got ready.", err)
			return
		}
		defer cleanup()
		b.SetFlash("Putting your changed program on the Arduino ("+port+"). This takes about a minute: please don't unplug it.", "")
		if out, err := env.Upload(ctx, sketch, "arduino:avr:uno", port); err != nil {
			d.log.Error("upload", "output", out)
			fail("Your changed program didn't go on. Check it in the Arduino IDE, or put the original smartbin_showcase.ino back beside the app.", errors.New(lastLines(out, 3)))
			return
		}
	} else {
		b.SetFlash("Putting the program on the Arduino ("+port+"). Please don't unplug it.", "")
		last := -1
		err := showcase.Flash(ctx, port, circuitpathways.ShowcaseHex, func(done, total int) {
			if pc := done * 100 / total; pc/10 != last/10 {
				last = pc
				b.SetFlash(fmt.Sprintf("Putting the program on the Arduino (%s): %d%%. Please don't unplug it.", port, pc), "")
			}
		})
		if err != nil {
			msg := "It didn't go on. Check the USB cable, and that the Arduino IDE (or anything else using the Arduino) is closed, then try again. (On a virtual machine, the USB link can drop out: a real Windows laptop is more reliable. Or put it on from another computer: see “Upload it yourself.txt” in the smartbin_showcase folder.)"
			if errors.Is(err, showcase.ErrNoBootloader) {
				msg = "The Arduino on " + port + " didn't answer. Is it an Arduino Uno? Try pressing its reset button, or choose another port."
			}
			fail(msg, err)
			return
		}
	}
	d.log.Info("the showcase program is on the bin", "port", port)
	b.SetFlash("", "")
}

// pretendFlash: the pretend bin's Arduino "gets" the program, in a few seconds, with the real messages.
func (d *desktop) pretendFlash(port string) error {
	if !d.busy.CompareAndSwap(false, true) {
		return errors.New("The program is already going on the bin.")
	}
	if port == "" {
		port = "COM3"
	}
	go func() {
		defer d.busy.Store(false)
		for pc := 0; pc <= 100; pc += 25 {
			d.bin.SetFlash(fmt.Sprintf("Putting the program on the Arduino (%s): %d%%. Please don't unplug it.", port, pc), "")
			time.Sleep(400 * time.Millisecond)
		}
		d.bin.SetFlash("", "")
	}()
	return nil
}

// lastLines is the last n non-empty lines of s (the useful end of a compiler's output).
func lastLines(s string, n int) string {
	var keep []string
	for _, l := range strings.Split(strings.TrimSpace(s), "\n") {
		if strings.TrimSpace(l) != "" {
			keep = append(keep, strings.TrimSpace(l))
		}
	}
	if len(keep) > n {
		keep = keep[len(keep)-n:]
	}
	return strings.Join(keep, " / ")
}

// writeShowcaseSketch writes the showcase program as a sketch folder (in a temporary folder; cleanup removes it).
func writeShowcaseSketch() (string, func(), error) {
	return writeSketch(circuitpathways.ShowcaseFirmware)
}

// writeSketch writes a showcase program as a sketch folder.
func writeSketch(code string) (string, func(), error) {
	dir, err := os.MkdirTemp("", "showcase-")
	if err != nil {
		return "", nil, err
	}
	cleanup := func() { os.RemoveAll(dir) }
	sketch := filepath.Join(dir, "smartbin_showcase")
	if err := os.MkdirAll(sketch, 0o755); err == nil {
		err = os.WriteFile(filepath.Join(sketch, "smartbin_showcase.ino"), []byte(code), 0o644)
	}
	if err != nil {
		cleanup()
		return "", nil, err
	}
	return sketch, cleanup, nil
}
