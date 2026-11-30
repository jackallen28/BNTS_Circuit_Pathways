package main

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"strings"

	"circuitpathways/internal/arduino"
)

// toolsStatus says which families of boards this Pi can upload to.
func toolsStatus(dir string, asJSON bool) error {
	st := (&arduino.Env{Dir: dir}).Status()
	if asJSON {
		b, _ := json.MarshalIndent(st, "", "  ")
		fmt.Println(string(b))
		return nil
	}
	if !st.Ready {
		fmt.Printf("No board tools in %s. Install them with:  sudo circuitpathways tools install\n", dir)
		return nil
	}
	fmt.Printf("Board tools in %s (arduino-cli %s, installed %s)\n", st.Dir, st.CLI, st.InstalledAt)
	for _, f := range arduino.Families {
		if v, ok := st.Families[f]; ok {
			fmt.Printf("  ✓ %-8s core %s\n", f, v)
		} else {
			fmt.Printf("  - %-8s not installed\n", f)
		}
	}
	if st.OutOfDate {
		fmt.Println("These were installed by another version of Circuit Pathways: run  sudo circuitpathways tools install  to bring them up to date.")
	}
	return nil
}

// toolsInstall installs the board tools for some families (adding to any already there), then restarts the service
// so it notices. It needs the internet.
func toolsInstall(dir, families string, warm, restart bool) error {
	fams, err := arduino.ParseFamilies(families)
	if err != nil {
		return err
	}
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	fmt.Printf("Installing board tools for %s into %s (this needs the internet, and the ESP32 ones are about 1 GB)\n", strings.Join(fams, ", "), dir)
	if err := runSetup(dir, fams, warm, log); err != nil {
		return err
	}
	// the service looks for its tools when it starts
	if restart {
		if path, err := exec.LookPath("systemctl"); err == nil {
			if err := exec.Command(path, "try-restart", "circuitpathways").Run(); err != nil {
				fmt.Println("Installed, but the service couldn't be restarted here. Run:  sudo systemctl restart circuitpathways")
			} else {
				fmt.Println("Installed. The service was restarted (if it was running).")
			}
			return nil
		}
	}
	fmt.Println("Installed. Restart the service so it uses them:  sudo systemctl restart circuitpathways")
	return nil
}
