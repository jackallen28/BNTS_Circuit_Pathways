//go:build windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

// The EXE is built as a Windows app (no console window): double-clicking it opens the showcase.
func desktopByDefault() bool { return true }

// browsers are where Edge and Chrome live (Edge first: every Windows 10 and 11 laptop has it).
func browsers() []string {
	var out []string
	for _, env := range []string{"ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"} {
		if base := os.Getenv(env); base != "" {
			out = append(out, filepath.Join(base, `Microsoft\Edge\Application\msedge.exe`))
		}
	}
	for _, env := range []string{"ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"} {
		if base := os.Getenv(env); base != "" {
			out = append(out, filepath.Join(base, `Google\Chrome\Application\chrome.exe`))
		}
	}
	return out
}

func openDefaultBrowser(url string) {
	cmd := exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	if cmd.Start() == nil {
		go cmd.Wait()
	}
}

var user32 = syscall.NewLazyDLL("user32.dll")

// showMessage shows a message box (the app has no console window), and waits for OK.
func showMessage(title, text string) {
	t, _ := syscall.UTF16PtrFromString(title)
	m, _ := syscall.UTF16PtrFromString(text)
	const mbOK, mbIconInformation, mbSetForeground, mbTopmost = 0x0, 0x40, 0x10000, 0x40000
	user32.NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(m)), uintptr(unsafe.Pointer(t)), mbOK|mbIconInformation|mbSetForeground|mbTopmost)
}

// useParentConsole: when the EXE is run from a Command Prompt or PowerShell (circuitpathways.exe showcase status),
// its words go there.
func useParentConsole() {
	const attachParentProcess = ^uint32(0) // ATTACH_PARENT_PROCESS (-1)
	if r, _, _ := syscall.NewLazyDLL("kernel32.dll").NewProc("AttachConsole").Call(uintptr(attachParentProcess)); r == 0 {
		return
	}
	if f, err := os.OpenFile("CONOUT$", os.O_WRONLY, 0); err == nil {
		os.Stdout, os.Stderr = f, f
	}
	if f, err := os.OpenFile("CONIN$", os.O_RDONLY, 0); err == nil {
		os.Stdin = f
	}
}
