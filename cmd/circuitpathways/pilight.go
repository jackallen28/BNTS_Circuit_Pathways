package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// pilightStatus: circuitpathways pilight status. Asks the running service whether the Light Monitor showcase's light
// sensor and OLED screen answer, and says what to do when they don't.
func pilightStatus(server string) error {
	if server == "" {
		server = "http://127.0.0.1:8080"
	}
	res, err := (&http.Client{Timeout: 5 * time.Second}).Get(strings.TrimRight(server, "/") + "/api/pilight/status")
	if err != nil {
		return fmt.Errorf("Circuit Pathways isn't answering at %s: %v", server, err)
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound {
		return errors.New("this Pi isn't running the Light Monitor showcase (set CP_EDITION=pilight)")
	}
	var st struct {
		Ready, Screen, Sensor, Fake bool
		Chip, Mode, Problem         string
		Light                       int
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<16)).Decode(&st); err != nil {
		return err
	}
	mark := func(ok bool) string {
		if ok {
			return "✓"
		}
		return "✗"
	}
	fmt.Printf("%s the %s screen\n%s the light sensor", mark(st.Screen), st.Chip, mark(st.Sensor))
	if st.Sensor && st.Light >= 0 {
		fmt.Printf(" (level %d)", st.Light)
	}
	fmt.Println()
	if st.Fake {
		fmt.Println("(this is the pretend kit: -dev has no real hardware)")
	}
	if !st.Ready {
		fmt.Println(st.Problem)
		return errors.New("the kit isn't ready")
	}
	fmt.Println("The kit is ready (the screen is in", st.Mode, "mode).")
	return nil
}
