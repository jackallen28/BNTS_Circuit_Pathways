// Command circuitpathways is Circuit Pathways on a student's own Raspberry Pi: PiPath (Python) and ArduinoPath
// (Arduino and ESP boards) in the Pi's browser, with courses a student can add. It needs no school server, no
// internet and no accounts. See docs/pi.md.
//
//	circuitpathways -dev                          try it on this computer: http://localhost:8080
//	circuitpathways -data DIR -tools DIR          what the Pi's service runs
//	circuitpathways course check FILE...          check a course file before giving it to students
//	circuitpathways pi-key | pi-installer | pi-app   used by the Pi installer
//	circuitpathways -setup [-warm] -tools DIR     install the board tools for uploading (needs the internet once)
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"circuitpathways"
	"circuitpathways/internal/arduino"
	"circuitpathways/internal/content"
	"circuitpathways/internal/courses"
	"circuitpathways/internal/pilink"
	"circuitpathways/internal/server"
)

// Version and Commit are set at build time: -ldflags "-X main.Version=1.2.3 -X main.Commit=abc1234".
var (
	Version = "dev"
	Commit  = ""
)

const defaultData = "/var/lib/circuitpathways"

func main() {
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
	setup := flag.Bool("setup", false, "install arduino-cli, the board cores and libraries into -tools, then stop")
	warm := flag.Bool("warm", false, "after -setup, compile once for every board so the first upload isn't slow")
	dev := flag.Bool("dev", false, "try it on this computer: a fresh data folder, pretend Pi keys, no board tools needed")
	flag.Parse()

	if *setup {
		if err := runSetup(*toolsDir, *warm, log); err != nil {
			log.Error("setup", "err", err)
			os.Exit(1)
		}
		return
	}
	if err := serve(log, options{addr: *addr, data: *dataDir, tools: *toolsDir, dev: *dev}); err != nil {
		log.Error("Circuit Pathways couldn't start", "err", err)
		os.Exit(1)
	}
}

type options struct {
	addr, data, tools string
	dev               bool
}

func serve(log *slog.Logger, o options) error {
	if o.dev && (o.data == defaultData || o.data == "") {
		d, err := os.MkdirTemp("", "circuitpathways-dev-")
		if err != nil {
			return err
		}
		o.data = d
	}
	cat, problems := content.Load(circuitpathways.Content())
	if len(problems) > 0 {
		for _, p := range problems {
			log.Error("content problem", "problem", p.Error())
		}
		return errors.New("the projects and lessons have problems")
	}
	if err := os.MkdirAll(o.data, 0o755); err != nil {
		return fmt.Errorf("the data folder %s: %w", o.data, err)
	}
	mgr := courses.New(circuitpathways.Courses(), filepath.Join(o.data, "courses"), func(raw json.RawMessage) error { return cat.ValidateProject(raw) })
	for _, p := range mgr.Problems {
		log.Error("a course couldn't be used", "problem", p.Error())
	}
	cfg := server.Config{Site: circuitpathways.Site(), Catalogue: cat, Courses: mgr, Version: Version, Commit: Commit, Log: log}
	if host, err := os.Hostname(); err == nil {
		cfg.Name = strings.ToLower(strings.Split(host, ".")[0])
	}

	// Pi Link: this Pi's own key (the installer makes it with `circuitpathways pi-key`)
	piSecret := devPiKeySecret
	if !o.dev {
		var err error
		if piSecret, err = secretIn(o.data, "pi-key-secret"); err != nil {
			return err
		}
	}
	keys, err := pilink.NewKeys(piSecret, nil)
	if err != nil {
		return err
	}
	cfg.PiKeys = keys
	if b, err := os.ReadFile(filepath.Join(o.data, "this-pi-id")); err == nil {
		if id := pilink.NormaliseID(strings.TrimSpace(string(b))); len(id) == 8 {
			cfg.PiID = pilink.DisplayID(id)
		}
	}
	if tools, err := arduino.InstalledTools(o.tools, log); err == nil {
		cfg.Compiler = tools
	} else if !o.dev {
		log.Warn("no board tools: uploading to Arduino and ESP boards won't work until they are installed (circuitpathways -setup -warm)", "err", err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	srv := &http.Server{
		Addr: o.addr, Handler: server.New(cfg),
		ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 30 * time.Second,
		WriteTimeout: 8 * time.Minute, IdleTimeout: 2 * time.Minute,
	}
	errs := make(chan error, 1)
	go func() {
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errs <- fmt.Errorf("%s: %w", srv.Addr, err)
		}
	}()
	log.Info("Circuit Pathways is ready", "listening", srv.Addr, "version", Version, "compile", cfg.Compiler != nil,
		"courses", len(mgr.List()), "data", o.data)
	select {
	case <-ctx.Done():
	case err := <-errs:
		return err
	}
	sc, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	return srv.Shutdown(sc)
}

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func runSetup(dir string, warm bool, log *slog.Logger) error {
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Minute)
	defer cancel()
	e := &arduino.Env{Dir: dir, Log: log}
	if err := e.Setup(ctx); err != nil {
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
		start := time.Now()
		res, _, err := tools.Compile(ctx, "void setup() {}\nvoid loop() {}\n", b.FQBN, b.BuildProperties)
		if err != nil || !res.OK {
			return fmt.Errorf("warm-up compile for %s failed: %v %s", b.ID, err, res.Output)
		}
		log.Info("warmed", "board", b.ID, "took", time.Since(start).Round(time.Second))
	}
	return nil
}
