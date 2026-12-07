package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"circuitpathways/internal/arduino"
)

type check struct {
	Name   string `json:"name"`
	OK     bool   `json:"ok"`
	Detail string `json:"detail"`
	// Warn is a thing worth knowing that isn't a failure (the exit code stays 0).
	Warn bool `json:"warn,omitempty"`
}

// doctor says whether this Pi's Circuit Pathways is healthy, with no Node or browser needed. Exit 0 means every
// check passed (warnings don't count); 1 means something needs attention.
func doctor(server, data, tools string, asJSON bool) error {
	if server == "" {
		server = "http://127.0.0.1:8080"
	}
	server = strings.TrimRight(server, "/")
	var out []check
	add := func(name string, ok bool, detail string) {
		out = append(out, check{Name: name, OK: ok, Detail: detail})
	}
	warn := func(name, detail string) { out = append(out, check{Name: name, OK: true, Warn: true, Detail: detail}) }
	client := &http.Client{Timeout: 5 * time.Second}

	get := func(path string) ([]byte, error) {
		res, err := client.Get(server + path)
		if err != nil {
			return nil, err
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
		if res.StatusCode != 200 {
			return nil, fmt.Errorf("%s answered %d", path, res.StatusCode)
		}
		return b, nil
	}

	if _, err := get("/healthz"); err != nil {
		add("service", false, fmt.Sprintf("Circuit Pathways isn't answering at %s (%v). Try: sudo systemctl status circuitpathways; journalctl -u circuitpathways -n 40", server, err))
	} else {
		add("service", true, "answering at "+server)
		var info struct {
			Version string `json:"version"`
			PiID    string `json:"pi_id"`
			Relay   string `json:"relay"`
			Smart   bool   `json:"smartbin"`
			Light   bool   `json:"pilight"`
		}
		if b, err := get("/api/info"); err == nil && json.Unmarshal(b, &info) == nil {
			switch {
			case info.Version != Version && Version != "dev":
				add("version", false, fmt.Sprintf("the running service is %s but the program on disk is %s: restart it (sudo systemctl restart circuitpathways)", info.Version, Version))
			default:
				add("version", true, info.Version)
			}
			if info.PiID == "" {
				add("this Pi's ID", false, "the service has no Pi ID, so PiPath can't find this Pi (is "+filepath.Join(data, "this-pi-id")+" there?)")
			} else {
				add("this Pi's ID", true, info.PiID)
			}
		}
		want := 5 // the Smart Bin showcase has three courses (one for each microcontroller)
		if info.Smart {
			want = 3
			var st struct {
				Connected, Firmware bool
				Port, Mode, Problem string
			}
			if b, err := get("/api/showcase/status"); err != nil || json.Unmarshal(b, &st) != nil {
				add("showcase bin", false, "the showcase link didn't answer")
			} else if st.Connected && st.Firmware {
				add("showcase bin", true, "connected on "+st.Port+", running the showcase program ("+st.Mode+")")
			} else {
				add("showcase bin", false, st.Problem)
			}
		}
		if info.Light {
			var st struct {
				Ready, Screen, Sensor, Fake bool
				Mode, Problem, Chip         string
			}
			if b, err := get("/api/pilight/status"); err != nil || json.Unmarshal(b, &st) != nil {
				add("light monitor", false, "the showcase link didn't answer")
			} else if st.Ready {
				add("light monitor", true, "the light sensor and the "+st.Chip+" screen answer ("+st.Mode+")")
			} else {
				add("light monitor", false, st.Problem)
			}
			if _, err := os.Stat("/dev/i2c-1"); err != nil && !st.Fake {
				warn("I2C bus", "/dev/i2c-1 isn't there: switch I2C on (sudo raspi-config nonint do_i2c 0) and restart the Pi")
			}
		}
		var list struct {
			Courses []struct {
				ID, Source string
			} `json:"courses"`
		}
		if b, err := get("/api/courses"); err != nil {
			add("courses", false, err.Error())
		} else if json.Unmarshal(b, &list) == nil {
			n := map[string]int{}
			for _, c := range list.Courses {
				n[c.Source]++
			}
			add("courses", n["built-in"] >= want, fmt.Sprintf("%d built in, %d from this Pi's system folder, %d added by students", n["built-in"], n["system"], n["added"]))
		}
	}

	if fi, err := os.Stat(data); err != nil || !fi.IsDir() {
		add("data folder", false, data+" is missing")
	} else {
		add("data folder", true, data)
	}
	if st := (&arduino.Env{Dir: tools}).Status(); !st.Ready {
		warn("board tools", "not installed: PiPath and the simulators work, but Upload in ArduinoPath won't (sudo circuitpathways tools install)")
	} else {
		var have []string
		for _, f := range arduino.Families {
			if _, ok := st.Families[f]; ok {
				have = append(have, f)
			}
		}
		if len(st.Missing) > 0 {
			warn("board tools", "installed for "+strings.Join(have, ", ")+" (not "+strings.Join(st.Missing, ", ")+")")
		} else {
			add("board tools", true, "installed for "+strings.Join(have, ", "))
		}
	}
	if _, err := os.Stat("/etc/circuitpathways-pi.conf"); err == nil {
		if _, err := os.Stat("/run/systemd/system"); err != nil {
			warn("Pi Link", "installed (systemd isn't running here, so its service can't be checked)")
		} else if sc, err := exec.LookPath("systemctl"); err == nil {
			if err := exec.Command(sc, "is-active", "--quiet", "circuitpathways-pi").Run(); err != nil {
				add("Pi Link", false, "the Pi Link service isn't running (pilink log; sudo pilink restart)")
			} else {
				add("Pi Link", true, "running")
			}
		}
	} else if !os.IsNotExist(err) {
		add("Pi Link", false, err.Error())
	} else {
		warn("Pi Link", "not installed on this Pi (PiPath can't run programs on its pins)")
	}

	bad := 0
	for _, c := range out {
		if !c.OK {
			bad++
		}
	}
	if asJSON {
		b, _ := json.MarshalIndent(map[string]any{"ok": bad == 0, "version": Version, "checks": out}, "", "  ")
		fmt.Println(string(b))
	} else {
		for _, c := range out {
			mark := "✓"
			switch {
			case !c.OK:
				mark = "✗"
			case c.Warn:
				mark = "-"
			}
			fmt.Printf("%s %s: %s\n", mark, c.Name, c.Detail)
		}
	}
	if bad > 0 {
		return fmt.Errorf("%d thing(s) need attention", bad)
	}
	return nil
}
