package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"circuitpathways"
	"circuitpathways/internal/content"
	"circuitpathways/internal/courses"
	"circuitpathways/internal/pilink"
)

const commandHelp = `circuitpathways commands:

  course check FILE...                 check course files before giving them to students
                                       (exit 0: every file is usable; exit 1: something is wrong, and it says what)
  version                              the version of this program ("circuitpathways 3.0.0")
  doctor [-json]                       is this Pi healthy? (exit 0: yes, 1: something needs attention)
  tools status [-tools DIR] [-json]    which families of boards can be uploaded to (avr, esp8266, esp32)
  showcase flash [-port P] [-board uno] put the Smart Bin showcase program on the bin's Arduino (run as root)
  showcase status                      is the showcase bin connected and running its program? (exit 0: yes)
  showcase firmware                    print the showcase program (to read it, or upload it another way)
  pilight status                       are the Light Monitor showcase's light sensor and OLED screen answering? (exit 0: yes)
  tools install [-families avr,esp32]  install the board tools for those families (adds to what is there; needs
        [-tools DIR] [-warm]           the internet; restarts the service afterwards. Run as root)
  pi-key [-data DIR]                   this Pi's own Pi Link key (made the first time)
  pi-installer -server URL -key KEY    the Pi Link installer (the Pi installer uses this)
  pi-app -server URL                   the Pi Link app, for that address

  desktop [-windowed] [-dev]           the Smart Bin showcase as an app on a laptop (what the Windows EXE does)
  arduino-app [-dev] [-no-browser]     Circuit Pathways for Arduino only, in a window of its own (docs/arduino-app.md)

Run with no command to start Circuit Pathways. -dev tries it on this computer.`

func command(name string, args []string) error {
	if name == "desktop" {
		return desktopCommand(args)
	}
	if name == "arduino-app" {
		return arduinoAppCommand(args)
	}
	fs := flag.NewFlagSet(name, flag.ContinueOnError)
	data := fs.String("data", env("CIRCUITPATHWAYS_DATA", defaultData), "the data folder")
	serverURL := fs.String("server", "", "pi-installer: the site the Pi links to; doctor: where Circuit Pathways listens")
	tools := fs.String("tools", env("TOOLS_DIR", defaultToolsDir()), "tools: the board tools folder")
	families := fs.String("families", "", "tools install: avr, esp8266, esp32 (comma list; default all)")
	asJSON := fs.Bool("json", false, "doctor and tools status: machine-readable output")
	warm := fs.Bool("warm", false, "tools install: compile once for each board afterwards")
	noRestart := fs.Bool("no-restart", false, "tools install: don't restart the service afterwards")
	port := fs.String("port", "", "showcase flash: the bin's USB serial port (default: the first one found)")
	boardName := fs.String("board", "uno", "showcase flash: uno or mega")
	key := fs.String("key", "", "pi-installer: the Pi's key")
	// flags may come before or after the words
	var words []string
	for len(args) > 0 {
		if err := fs.Parse(args); err != nil {
			return err
		}
		args = fs.Args()
		if len(args) > 0 {
			words = append(words, args[0])
			args = args[1:]
		}
	}
	switch name {
	case "help", "-h", "--help":
		fmt.Println(commandHelp)
		return nil
	case "course", "courses":
		if len(words) < 2 || words[0] != "check" {
			return errors.New("usage: circuitpathways course check FILE...")
		}
		return checkCourses(words[1:])
	case "version", "-version", "--version":
		fmt.Println(versionLine())
		return nil
	case "doctor":
		return doctor(*serverURL, *data, *tools, *asJSON)
	case "showcase":
		return showcaseCommand(words, *port, *tools, *serverURL, *boardName)
	case "pilight":
		if len(words) == 0 || words[0] != "status" {
			return errors.New("usage: circuitpathways pilight status [-server URL]")
		}
		return pilightStatus(*serverURL)
	case "tools":
		if len(words) == 0 || (words[0] != "install" && words[0] != "status") {
			return errors.New("usage: circuitpathways tools install [-families avr,esp8266,esp32] | tools status [-json]")
		}
		if words[0] == "status" {
			return toolsStatus(*tools, *asJSON)
		}
		return toolsInstall(*tools, *families, *warm, !*noRestart)
	case "pi-key":
		k, err := thisPiKey(*data)
		if err != nil {
			return err
		}
		fmt.Println(k)
		return nil
	case "pi-app":
		if *serverURL == "" {
			return errors.New("usage: circuitpathways pi-app -server http://localhost:8080")
		}
		src, err := piAppSource()
		if err != nil {
			return err
		}
		fmt.Print(strings.ReplaceAll(string(src), pilink.PlaceholderServer, strings.TrimRight(*serverURL, "/")))
		return nil
	case "pi-installer":
		if *serverURL == "" || *key == "" {
			return errors.New("usage: circuitpathways pi-installer -server http://localhost:8080 -key CPK1-...")
		}
		s, err := piInstaller(*serverURL, *key)
		if err != nil {
			return err
		}
		fmt.Print(s)
		return nil
	}
	return fmt.Errorf("there's no command %q.\n\n%s", name, commandHelp)
}

// checkCourses reads each file the way the Pi does when a student adds it, and says what is wrong.
func checkCourses(files []string) error {
	cat, problems := content.Load(circuitpathways.Content())
	if len(problems) > 0 {
		return fmt.Errorf("Circuit Pathways' own content has a problem: %s", problems[0])
	}
	bad := 0
	for _, f := range files {
		raw, err := os.ReadFile(f)
		if err != nil {
			fmt.Printf("✗ %s: %v\n", f, err)
			bad++
			continue
		}
		dir, err := os.MkdirTemp("", "course-check-")
		if err != nil {
			return err
		}
		// the courses that come with the program are there too, so an id that is already taken is caught
		m := courses.New(circuitpathways.Courses(), dir, func(r json.RawMessage) error { return cat.ValidateProject(r) })
		sum, err := m.Add(raw)
		os.RemoveAll(dir)
		if err != nil {
			fmt.Printf("✗ %s: %v\n", f, err)
			bad++
			continue
		}
		fmt.Printf("✓ %s: %q (%s, %d tasks, for %s)\n", f, sum.Title, sum.Level, sum.Tasks, strings.Join(sum.Hardware, ", "))
	}
	if bad > 0 {
		return fmt.Errorf("%d file(s) can't be used as a course", bad)
	}
	return nil
}

// defaultToolsDir: the Pi's board tools, or (Windows) the showcase app's own.
func defaultToolsDir() string {
	if desktopByDefault() {
		return filepath.Join(desktopDataDir(), "tools")
	}
	return "/opt/circuitpathways"
}
