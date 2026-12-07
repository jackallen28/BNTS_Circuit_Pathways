package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os/exec"
	"strings"
	"time"

	"circuitpathways"
	"circuitpathways/internal/arduino"
	"circuitpathways/internal/showcase"
)

// showcaseCommand: circuitpathways showcase flash | firmware | status
func showcaseCommand(words []string, port, tools, server, board string) error {
	if len(words) == 0 {
		return errors.New("usage: circuitpathways showcase flash [-port /dev/ttyACM0] | showcase firmware | showcase status")
	}
	switch words[0] {
	case "firmware":
		fmt.Print(circuitpathways.ShowcaseFirmware)
		return nil
	case "status":
		if server == "" {
			server = "http://127.0.0.1:8080"
			if desktopByDefault() {
				server = "http://" + desktopAddr
			}
		}
		res, err := (&http.Client{Timeout: 5 * time.Second}).Get(strings.TrimRight(server, "/") + "/api/showcase/status")
		if err != nil {
			return fmt.Errorf("Circuit Pathways isn't answering at %s: %v", server, err)
		}
		defer res.Body.Close()
		if res.StatusCode == http.StatusNotFound {
			return errors.New("this Pi isn't running the Smart Bin showcase (set CP_EDITION=smartbin)")
		}
		var st showcase.Status
		if err := json.NewDecoder(io.LimitReader(res.Body, 1<<16)).Decode(&st); err != nil {
			return err
		}
		switch {
		case st.Connected && st.Firmware:
			fmt.Printf("✓ The bin is connected on %s, running the showcase program (version %s, mode %s).\n", st.Port, st.Version, st.Mode)
			return nil
		default:
			fmt.Println("✗", st.Problem)
			return errors.New("the bin isn't ready")
		}
	case "flash":
		return flashShowcase(port, tools, board)
	}
	return fmt.Errorf("there's no showcase command %q", words[0])
}

// flashShowcase puts the showcase program on the bin's Arduino. The service keeps the port open, so it is stopped
// for the upload and started again after.
func flashShowcase(port, tools, board string) error {
	fqbn := map[string]string{"uno": "arduino:avr:uno", "mega": "arduino:avr:mega"}[board]
	if fqbn == "" {
		return errors.New("-board should be uno or mega")
	}
	env := &arduino.Env{Dir: tools, Log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	// an Uno takes the ready-made program (no Arduino tools needed); a Mega's is compiled
	builtIn := board == "uno"
	if !builtIn && !env.HasFamily("avr") {
		return fmt.Errorf("the board tools for Arduino aren't installed in %s. Install them first:  sudo circuitpathways tools install -families avr (on Windows, use the button on the showcase's first screen instead)", tools)
	}
	if port == "" {
		ports := showcase.FindPorts()
		if len(ports) == 0 {
			return errors.New("no Arduino is plugged in (no USB serial port found). Plug the bin's Arduino into the Pi and try again")
		}
		port = ports[0]
	}
	sketch, cleanup, err := writeShowcaseSketch()
	if err != nil {
		return err
	}
	defer cleanup()
	restart := false
	if sc, err := exec.LookPath("systemctl"); err == nil && exec.Command(sc, "is-active", "--quiet", "circuitpathways").Run() == nil {
		fmt.Println("Pausing Circuit Pathways while the program goes on (it uses the same USB port)...")
		if err := exec.Command(sc, "stop", "circuitpathways").Run(); err != nil {
			return fmt.Errorf("couldn't pause the service (run this with sudo): %v", err)
		}
		restart = true
		defer func() {
			if err := exec.Command(sc, "start", "circuitpathways").Run(); err != nil {
				fmt.Println("Start it again with:  sudo systemctl start circuitpathways")
			}
		}()
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	if builtIn {
		fmt.Printf("Putting the Smart Bin showcase program on the Uno at %s...\n", port)
		if err := showcase.Flash(ctx, port, circuitpathways.ShowcaseHex, nil); err != nil {
			return fmt.Errorf("it didn't go on: %v", err)
		}
	} else {
		fmt.Printf("Putting the Smart Bin showcase program on the %s at %s (compiling and uploading: about a minute)...\n", board, port)
		if out, err := env.Upload(ctx, sketch, fqbn, port); err != nil {
			return fmt.Errorf("it didn't go on: %v\n%s", err, out)
		}
	}
	fmt.Println("Done: the bin is running the showcase program.")
	if restart {
		fmt.Println("Circuit Pathways is starting again.")
	}
	return nil
}
