package server

import "mime"

// Go looks up a file's type in the operating system too, and Windows' registry can say anything (.mjs as
// text/plain, .js as application/javascript, .zip as application/x-zip-compressed): a browser won't run a module
// served as text/plain. These types are fixed, so the apps are served the same on a Pi and on a Windows laptop.
func init() {
	for ext, typ := range map[string]string{
		".html": "text/html; charset=utf-8",
		".css":  "text/css; charset=utf-8",
		".js":   "text/javascript; charset=utf-8",
		".mjs":  "text/javascript; charset=utf-8",
		".json": "application/json",
		".wasm": "application/wasm",
		".zip":  "application/zip",
		".svg":  "image/svg+xml",
		".png":  "image/png",
		".ico":  "image/x-icon",
		".txt":  "text/plain; charset=utf-8",
	} {
		mime.AddExtensionType(ext, typ)
	}
}
