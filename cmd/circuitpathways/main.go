// Command circuitpathways is Circuit Pathways on a student's own Raspberry Pi: PiPath (Python) and ArduinoPath
// (Arduino and ESP boards) in the Pi's browser, with courses a student can add. It needs no school server, no
// internet and no accounts. See docs/pi.md.
//
//	circuitpathways -dev                          try it on this computer: http://localhost:8080
//	circuitpathways -data DIR -tools DIR          what the Pi's service runs
//	circuitpathways course check FILE...          check a course file before giving it to students
//	circuitpathways version | doctor              which version this is; is this Pi healthy? (exit 0 = yes)
//	circuitpathways tools install|status          the board tools for uploading, by family (avr, esp8266, esp32)
//	circuitpathways pi-key | pi-installer | pi-app   used by the Pi installer
//	circuitpathways -setup [-warm] -tools DIR     install the board tools for uploading (needs the internet once)
//	circuitpathways desktop [-windowed]           the Smart Bin showcase as an app on a laptop (the Windows EXE does this)
//	circuitpathways arduino-app                   Circuit Pathways for Arduino only, in a window (a Pi or Linux computer)
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"circuitpathways"
	"circuitpathways/internal/arduino"
	"circuitpathways/internal/content"
	"circuitpathways/internal/courses"
	"circuitpathways/internal/pilight"
	"circuitpathways/internal/pilink"
	"circuitpathways/internal/server"
	"circuitpathways/internal/showcase"
)

// Version and Commit are set at build time: -ldflags "-X main.Version=1.2.3 -X main.Commit=abc1234".
var (
	Version = "dev"
	Commit  = ""
)

const defaultData = "/var/lib/circuitpathways"

func main() {
	useParentConsole() // Windows: words from a command go to the Command Prompt it was run from
	// Windows: double-clicking the EXE (or a shortcut to it, perhaps with -windowed) opens the Smart Bin showcase
	if desktopByDefault() && (len(os.Args) == 1 || strings.HasPrefix(os.Args[1], "-")) {
		if err := desktopCommand(os.Args[1:]); err != nil && !errors.Is(err, flag.ErrHelp) {
			showMessage("Smart Bin showcase", "Sorry, the Smart Bin showcase couldn't start.\n\n"+err.Error())
			os.Exit(1)
		}
		return
	}
	if len(os.Args) > 1 && !strings.HasPrefix(os.Args[1], "-") {
		if err := command(os.Args[1], os.Args[2:]); err != nil {
			fmt.Fprintln(os.Stderr, "Sorry:", err)
			os.Exit(1)
		}
		return
	}
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	addr := flag.String("addr", env("CP_ADDR", "127.0.0.1:"+env("PORT", "8080")), "address to listen on (this Pi only, unless you change it)")
	dataDir := flag.String("data", env("CIRCUITPATHWAYS_DATA", defaultData), "where the Pi's key and the courses students added are kept")
	toolsDir := flag.String("tools", env("TOOLS_DIR", "/opt/circuitpathways"), "folder with the Arduino tools installed by -setup")
	systemCourses := flag.String("system-courses", env("CP_SYSTEM_COURSES", ""), "courses for every student on this Pi, copied in by whoever looks after it (default: DATA/system-courses)")
	edition := flag.String("edition", env("CP_EDITION", ""), `"smartbin" runs the Smart Bin showcase (a guided tour of Circuit Pathways with a real smart bin), "pilight" the Light Monitor showcase (a Pi with a Grove light sensor and OLED screen), "arduino" Circuit Pathways for Arduino only; default is the full Circuit Pathways`)
	oled := flag.String("oled", env("CP_OLED", ""), "Light Monitor showcase: the OLED screen's chip: sh1107 (the 1.12 inch screen, the default) or ssd1306 (the 0.96 inch one)")
	lightPort := flag.String("light-port", env("CP_LIGHT_PORT", "A0"), "Light Monitor showcase: the Base Hat's analog port the light sensor is in: A0, A2, A4 or A6")
	binPort := flag.String("bin", env("CP_BIN_PORT", ""), "Smart Bin showcase: the bin's USB serial port (default: look for one), or \"fake\" for a pretend bin")
	version := flag.Bool("version", false, "print the version and stop")
	setup := flag.Bool("setup", false, "install arduino-cli, the board cores and libraries into -tools, then stop")
	warm := flag.Bool("warm", false, "after -setup, compile once for every board so the first upload isn't slow")
	families := flag.String("families", "", "with -setup: which boards to install tools for: avr, esp8266, esp32 (comma list; default all)")
	dev := flag.Bool("dev", false, "try it on this computer: a fresh data folder, pretend Pi keys, no board tools needed")
	flag.Parse()

	if *version {
		fmt.Println(versionLine())
		return
	}
	if *setup {
		fams, err := arduino.ParseFamilies(*families)
		if err == nil {
			err = runSetup(*toolsDir, fams, *warm, log)
		}
		if err != nil {
			log.Error("setup", "err", err)
			os.Exit(1)
		}
		return
	}
	if err := serve(log, options{addr: *addr, data: *dataDir, tools: *toolsDir, dev: *dev, systemCourses: *systemCourses, shared: truthy(os.Getenv("CP_SHARED")), edition: *edition, binPort: *binPort, oled: *oled, lightPort: *lightPort}); err != nil {
		log.Error("Circuit Pathways couldn't start", "err", err)
		os.Exit(1)
	}
}

type options struct {
	addr, data, tools string
	systemCourses     string // "" = DATA/system-courses
	edition           string // "", "smartbin" or "pilight"
	binPort           string // the showcase bin's serial port ("" = look; "fake")
	oled, lightPort   string // the Light Monitor showcase: the screen's chip ("" = sh1107) and the light sensor's port ("" = A0)
	shared            bool   // many students (each with their own login) use this Pi
	dev               bool
	desktop           *server.Desktop // the showcase as an app on a laptop (the Windows EXE)
	noFirmwareHint    string          // what to do when the bin's Arduino has no showcase program ("": the Pi's command)
}

// truthy: "yes", "true", "1" or "on" (any case).
func truthy(s string) bool {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "yes", "true", "1", "on":
		return true
	}
	return false
}

// versionLine is "circuitpathways 3.0.0 (build abc1234)".
func versionLine() string {
	if Commit != "" {
		return fmt.Sprintf("circuitpathways %s (build %s)", Version, Commit)
	}
	return "circuitpathways " + Version
}

func serve(log *slog.Logger, o options) error {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	app, err := prepare(ctx, log, &o)
	if err != nil {
		return err
	}
	ln, err := net.Listen("tcp", o.addr)
	if err != nil {
		return fmt.Errorf("%s: %w", o.addr, err)
	}
	return app.run(ctx, ln)
}

// app is the program, ready to serve.
type app struct {
	srv *http.Server
	bin *showcase.Bin // the Smart Bin showcase's link to the bin (nil: not the showcase)
	log *slog.Logger
	o   options
	cfg server.Config
	mgr *courses.Manager
}

// prepare loads the content and courses, starts the bin's link (the showcase), and makes the web server.
func prepare(ctx context.Context, log *slog.Logger, o *options) (*app, error) {
	if o.dev && (o.data == defaultData || o.data == "") {
		d, err := os.MkdirTemp("", "circuitpathways-dev-")
		if err != nil {
			return nil, err
		}
		o.data = d
	}
	cat, problems := content.Load(circuitpathways.Content())
	if len(problems) > 0 {
		for _, p := range problems {
			log.Error("content problem", "problem", p.Error())
		}
		return nil, errors.New("the projects and lessons have problems")
	}
	if err := os.MkdirAll(o.data, 0o755); err != nil {
		return nil, fmt.Errorf("the data folder %s: %w", o.data, err)
	}
	mgr := courses.New(circuitpathways.Courses(), filepath.Join(o.data, "courses"), func(raw json.RawMessage) error { return cat.ValidateProject(raw) })
	mgr.Shared = o.shared
	if o.edition != "" && o.edition != courses.EditionSmartBin && o.edition != courses.EditionPiLight && o.edition != courses.EditionArduino {
		return nil, fmt.Errorf("the edition %q isn't one I know: use smartbin, pilight or arduino, or leave it out", o.edition)
	}
	mgr.Edition = o.edition
	if o.systemCourses == "" {
		o.systemCourses = filepath.Join(o.data, "system-courses")
	}
	mgr.SetSystemDir(o.systemCourses)
	for _, p := range mgr.Problems {
		log.Error("a course couldn't be used", "problem", p.Error())
	}
	cfg := server.Config{Site: circuitpathways.Site(), Catalogue: cat, Courses: mgr, Version: Version, Commit: Commit, Log: log, Edition: o.edition, Desktop: o.desktop}
	if o.edition == courses.EditionSmartBin {
		// the showcase's link to the bin's Arduino (with -dev and no port given: a pretend bin)
		port := o.binPort
		if port == "" && o.dev {
			port = "fake"
		}
		cfg.Bin = showcase.New(showcase.Options{Port: port, Log: log, NoFirmwareHint: o.noFirmwareHint})
		go cfg.Bin.Run(ctx)
	}
	if o.edition == courses.EditionPiLight {
		// the Light Monitor showcase's own hardware (with -dev: pretend hardware, so it runs on any computer)
		channel, err := lightChannel(o.lightPort)
		if err != nil {
			return nil, err
		}
		dev, err := pilight.New(pilight.Options{Chip: o.oled, Port: channel, Fake: o.dev, Log: log, Dark: envInt("CP_LIGHT_DARK"), Bright: envInt("CP_LIGHT_BRIGHT")})
		if err != nil {
			return nil, err
		}
		cfg.Light = dev
		go dev.Run(ctx)
	}
	if host, err := os.Hostname(); err == nil {
		cfg.Name = strings.ToLower(strings.Split(host, ".")[0])
	}

	// Pi Link: this Pi's own key (the installer makes it with `circuitpathways pi-key`)
	piSecret := devPiKeySecret
	if !o.dev {
		var err error
		if piSecret, err = secretIn(o.data, "pi-key-secret"); err != nil {
			return nil, err
		}
	}
	keys, err := pilink.NewKeys(piSecret, nil)
	if err != nil {
		return nil, err
	}
	cfg.PiKeys = keys
	if b, err := os.ReadFile(filepath.Join(o.data, "this-pi-id")); err == nil {
		if id := pilink.NormaliseID(strings.TrimSpace(string(b))); len(id) == 8 {
			cfg.PiID = pilink.DisplayID(id)
		}
	}
	if tools, err := arduino.InstalledTools(o.tools, log); err == nil {
		cfg.Compiler = tools
	} else if !o.dev && o.desktop == nil {
		log.Warn("no board tools: uploading to Arduino and ESP boards won't work until they are installed (circuitpathways tools install)", "err", err)
	}

	handler := server.New(cfg)
	srv := &http.Server{
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 30 * time.Second,
		WriteTimeout: 8 * time.Minute, IdleTimeout: 2 * time.Minute,
	}
	srv.RegisterOnShutdown(handler.StopStreams) // (pages listening to the bin would otherwise hold up stopping)
	return &app{srv: srv, bin: cfg.Bin, log: log, o: *o, cfg: cfg, mgr: mgr}, nil
}

// run serves on ln until ctx ends.
func (a *app) run(ctx context.Context, ln net.Listener) error {
	errs := make(chan error, 1)
	go func() {
		if err := a.srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errs <- fmt.Errorf("%s: %w", ln.Addr(), err)
		}
	}()
	a.log.Info("Circuit Pathways is ready", "listening", ln.Addr().String(), "version", Version, "compile", a.cfg.Compiler != nil,
		"courses", len(a.mgr.List()), "data", a.o.data, "system_courses", a.o.systemCourses, "shared_pi", a.o.shared, "edition", a.o.edition)
	select {
	case <-ctx.Done():
	case err := <-errs:
		return err
	}
	sc, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := a.srv.Shutdown(sc); err != nil {
		// something still hadn't finished after 15 s: stop anyway (stopping isn't a problem to report)
		a.log.Warn("stopping: some requests hadn't finished", "err", err)
		a.srv.Close()
	}
	return nil
}

// lightChannel is the Base Hat channel for a port name: A0 is 0, A2 is 2, A4 is 4 and A6 is 6 (the others, A1, A3...,
// share a channel pair with these and aren't ports on the Hat).
func lightChannel(port string) (int, error) {
	switch strings.ToUpper(strings.TrimSpace(port)) {
	case "", "A0", "0":
		return 0, nil
	case "A2", "2":
		return 2, nil
	case "A4", "4":
		return 4, nil
	case "A6", "6":
		return 6, nil
	}
	return 0, fmt.Errorf("the light sensor's port %q isn't one on the Base Hat: use A0, A2, A4 or A6", port)
}

// envInt is a whole number from an environment variable (0 if it isn't set or isn't a number).
func envInt(k string) int {
	n, _ := strconv.Atoi(strings.TrimSpace(os.Getenv(k)))
	return n
}

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func runSetup(dir string, families []string, warm bool, log *slog.Logger) error {
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Minute)
	defer cancel()
	e := &arduino.Env{Dir: dir, Log: log}
	if err := e.SetupFamilies(ctx, families); err != nil {
		return err
	}
	if !warm {
		return nil
	}
	cat, problems := content.Load(circuitpathways.Content())
	if len(problems) > 0 {
		return fmt.Errorf("content: %s", problems[0].Error())
	}
	tools, err := arduino.InstalledTools(dir, log)
	if err != nil {
		return err
	}
	for _, b := range cat.Boards {
		if !e.HasFamily(arduino.FamilyOf(b.FQBN)) {
			continue
		}
		start := time.Now()
		res, _, err := tools.Compile(ctx, "void setup() {}\nvoid loop() {}\n", b.FQBN, b.BuildProperties)
		if err != nil || !res.OK {
			return fmt.Errorf("warm-up compile for %s failed: %v %s", b.ID, err, res.Output)
		}
		log.Info("warmed", "board", b.ID, "took", time.Since(start).Round(time.Second))
	}
	return nil
}
