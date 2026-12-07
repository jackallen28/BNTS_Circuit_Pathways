// Package circuitpathways holds the website and the content that are built into the
// server, so the hosted site is one file.
package circuitpathways

import (
	"embed"
	"io/fs"
)

//go:embed all:site
var siteFiles embed.FS

//go:embed content/arduinopath
var contentFiles embed.FS

//go:embed content/courses
var courseFiles embed.FS

// ShowcaseFirmware is the Smart Bin showcase program for the bin's Arduino Uno (firmware/smartbin_showcase).
//
//go:embed firmware/smartbin_showcase/smartbin_showcase.ino
var ShowcaseFirmware string

// ShowcaseHex is the showcase program, built for the Arduino Uno and ready to put on it (made from ShowcaseFirmware
// by tools/build_showcase_hex.sh).
//
//go:embed firmware/smartbin_showcase/smartbin_showcase.hex
var ShowcaseHex []byte

// ShowcaseHexSource is the SHA-256 of the ShowcaseFirmware that ShowcaseHex was built from.
//
//go:embed firmware/smartbin_showcase/smartbin_showcase.hex.source
var ShowcaseHexSource string

// Courses is the courses that come with the program (the content/courses folder).
func Courses() fs.FS { return sub(courseFiles, "content/courses") }

// Site is the website (the site folder).
func Site() fs.FS { return sub(siteFiles, "site") }

// Content is ArduinoPath's projects, boards and other data (the content/arduinopath folder).
func Content() fs.FS { return sub(contentFiles, "content/arduinopath") }

func sub(f embed.FS, dir string) fs.FS {
	s, err := fs.Sub(f, dir)
	if err != nil {
		panic(err)
	}
	return s
}
