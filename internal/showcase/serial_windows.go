//go:build windows

package showcase

import (
	"errors"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"unsafe"
)

var (
	kernel32             = syscall.NewLazyDLL("kernel32.dll")
	procGetCommState     = kernel32.NewProc("GetCommState")
	procSetCommState     = kernel32.NewProc("SetCommState")
	procSetCommTimeouts  = kernel32.NewProc("SetCommTimeouts")
	procSetupComm        = kernel32.NewProc("SetupComm")
	procPurgeComm        = kernel32.NewProc("PurgeComm")
	procClearCommError   = kernel32.NewProc("ClearCommError")
	procEscapeCommFunc   = kernel32.NewProc("EscapeCommFunction")
	advapi32             = syscall.NewLazyDLL("advapi32.dll")
	procRegEnumValueW    = advapi32.NewProc("RegEnumValueW")
	errNoMoreRegistryEnt = syscall.Errno(259) // ERROR_NO_MORE_ITEMS
)

// dcb is Windows' DCB: how a serial port is set up (28 bytes).
type dcb struct {
	DCBlength  uint32
	BaudRate   uint32
	Flags      uint32 // bit fields: fBinary, fParity, ..., fDtrControl (bits 4-5), ..., fRtsControl (bits 12-13)
	wReserved  uint16
	XonLim     uint16
	XoffLim    uint16
	ByteSize   byte
	Parity     byte
	StopBits   byte
	XonChar    byte
	XoffChar   byte
	ErrorChar  byte
	EofChar    byte
	EvtChar    byte
	wReserved1 uint16
}

type commTimeouts struct {
	ReadIntervalTimeout         uint32
	ReadTotalTimeoutMultiplier  uint32
	ReadTotalTimeoutConstant    uint32
	WriteTotalTimeoutMultiplier uint32
	WriteTotalTimeoutConstant   uint32
}

const (
	dcbBinary     = 1 << 0
	dcbDtrEnable  = 1 << 4  // DTR_CONTROL_ENABLE: DTR on (opening the port restarts an Uno, as on Linux)
	dcbRtsEnable  = 1 << 12 // RTS_CONTROL_ENABLE
	purgeTxClear  = 0x4
	purgeRxClear  = 0x8
	readWaitMilli = 200 // a read waits this long for the first byte, then returns (so Close is noticed)
)

// winPort is an open COM port.
type winPort struct {
	h      syscall.Handle
	closed atomic.Bool
	once   sync.Once
	wmu    sync.Mutex
}

// OpenSerial opens a COM port ("COM3") at 115200 baud, 8 data bits, no parity, one stop bit, as the showcase
// program on the Arduino expects. Opening it restarts an Arduino Uno: the program then takes a moment to say READY.
func OpenSerial(path string) (Port, error) {
	p, err := openCOM(path, 115200)
	if err != nil {
		return nil, err // (not a Port holding nothing)
	}
	return p, nil
}

// OpenBoot opens the port for putting a program on the board (UploadHex): 115200 baud is an Uno's bootloader;
// 57600 is an older one.
func OpenBoot(path string, baud int) (BootPort, error) {
	p, err := openCOM(path, uint32(baud))
	if err != nil {
		return nil, err
	}
	return p, nil
}

// EscapeCommFunction's codes for the DTR and RTS lines.
const (
	escSetRTS = 3
	escClrRTS = 4
	escSetDTR = 5
	escClrDTR = 6
)

// SetDTR turns the DTR (and RTS) line on or off: off then on restarts an Arduino Uno.
func (p *winPort) SetDTR(on bool) error {
	dtr, rts := uintptr(escClrDTR), uintptr(escClrRTS)
	if on {
		dtr, rts = escSetDTR, escSetRTS
	}
	if r, _, e := procEscapeCommFunc.Call(uintptr(p.h), dtr); r == 0 {
		return e
	}
	procEscapeCommFunc.Call(uintptr(p.h), rts)
	return nil
}

func openCOM(path string, baud uint32) (*winPort, error) {
	name := path
	if !strings.HasPrefix(name, `\\.\`) {
		name = `\\.\` + name // COM10 and up only open this way; it works for COM1-9 too
	}
	p16, err := syscall.UTF16PtrFromString(name)
	if err != nil {
		return nil, err
	}
	h, err := syscall.CreateFile(p16, syscall.GENERIC_READ|syscall.GENERIC_WRITE, 0, nil, syscall.OPEN_EXISTING, 0, 0)
	if err != nil {
		if errors.Is(err, syscall.ERROR_ACCESS_DENIED) {
			return nil, errors.New("another program is using it (close the Arduino IDE's Serial Monitor, or another copy of the showcase)")
		}
		return nil, err
	}
	fail := func(what string, e error) (*winPort, error) {
		syscall.CloseHandle(h)
		return nil, errors.New(what + ": " + e.Error())
	}
	procSetupComm.Call(uintptr(h), 4096, 4096)
	var d dcb
	d.DCBlength = uint32(unsafe.Sizeof(d))
	if r, _, e := procGetCommState.Call(uintptr(h), uintptr(unsafe.Pointer(&d))); r == 0 {
		return fail("reading the port's settings", e)
	}
	d.BaudRate = baud
	d.Flags = dcbBinary | dcbDtrEnable | dcbRtsEnable // no parity, no flow control
	d.ByteSize, d.Parity, d.StopBits = 8, 0, 0        // 8N1
	if r, _, e := procSetCommState.Call(uintptr(h), uintptr(unsafe.Pointer(&d))); r == 0 {
		return fail("setting the port's speed", e)
	}
	// a read returns as soon as a byte is there, or after readWaitMilli with nothing; a write gives up after 2 s
	t := commTimeouts{ReadIntervalTimeout: ^uint32(0), ReadTotalTimeoutMultiplier: ^uint32(0), ReadTotalTimeoutConstant: readWaitMilli, WriteTotalTimeoutConstant: 2000}
	if r, _, e := procSetCommTimeouts.Call(uintptr(h), uintptr(unsafe.Pointer(&t))); r == 0 {
		return fail("setting the port's timeouts", e)
	}
	procPurgeComm.Call(uintptr(h), purgeRxClear|purgeTxClear)
	return &winPort{h: h}, nil
}

// Read waits for at least one byte. Every few seconds with nothing, it checks the board is still plugged in.
func (p *winPort) Read(b []byte) (int, error) {
	quiet := 0
	for {
		if p.closed.Load() {
			return 0, os.ErrClosed
		}
		var n uint32
		if err := syscall.ReadFile(p.h, b, &n, nil); err != nil {
			if p.closed.Load() {
				return 0, os.ErrClosed
			}
			return 0, err
		}
		if n > 0 {
			return int(n), nil
		}
		if quiet++; quiet%10 == 0 { // about 2 s of nothing: is it still there?
			var errs uint32
			var stat [12]byte // COMSTAT
			if r, _, e := procClearCommError.Call(uintptr(p.h), uintptr(unsafe.Pointer(&errs)), uintptr(unsafe.Pointer(&stat))); r == 0 {
				return 0, errors.New("the port went away: " + e.Error())
			}
		}
	}
}

func (p *winPort) Write(b []byte) (int, error) {
	p.wmu.Lock()
	defer p.wmu.Unlock()
	if p.closed.Load() {
		return 0, os.ErrClosed
	}
	var n uint32
	err := syscall.WriteFile(p.h, b, &n, nil)
	return int(n), err
}

func (p *winPort) Close() error {
	p.once.Do(func() {
		p.closed.Store(true)
		p.wmu.Lock()
		syscall.CloseHandle(p.h)
		p.wmu.Unlock()
	})
	return nil
}

// findPorts lists the COM ports Windows knows (HKLM\HARDWARE\DEVICEMAP\SERIALCOMM), USB ones first.
func findPorts() []string {
	key, _ := syscall.UTF16PtrFromString(`HARDWARE\DEVICEMAP\SERIALCOMM`)
	var k syscall.Handle
	if syscall.RegOpenKeyEx(syscall.HKEY_LOCAL_MACHINE, key, 0, syscall.KEY_READ, &k) != nil {
		return nil // no serial ports at all
	}
	defer syscall.RegCloseKey(k)
	var ports []comPort
	for i := uint32(0); i < 256; i++ {
		name := make([]uint16, 256)
		data := make([]uint16, 64)
		nameLen, dataLen := uint32(len(name)), uint32(len(data)*2)
		var typ uint32
		r, _, _ := procRegEnumValueW.Call(uintptr(k), uintptr(i), uintptr(unsafe.Pointer(&name[0])), uintptr(unsafe.Pointer(&nameLen)),
			0, uintptr(unsafe.Pointer(&typ)), uintptr(unsafe.Pointer(&data[0])), uintptr(unsafe.Pointer(&dataLen)))
		if syscall.Errno(r) == errNoMoreRegistryEnt {
			break
		}
		if r != 0 || typ != syscall.REG_SZ {
			continue
		}
		ports = append(ports, comPort{device: syscall.UTF16ToString(name[:nameLen]), name: syscall.UTF16ToString(data)})
	}
	return mergePorts(rankCOMPorts(ports), usbDevices())
}

var (
	setupapi                     = syscall.NewLazyDLL("setupapi.dll")
	procSetupDiGetClassDevsW     = setupapi.NewProc("SetupDiGetClassDevsW")
	procSetupDiEnumDeviceInfo    = setupapi.NewProc("SetupDiEnumDeviceInfo")
	procSetupDiGetDeviceRegProp  = setupapi.NewProc("SetupDiGetDeviceRegistryPropertyW")
	procSetupDiDestroyDeviceInfo = setupapi.NewProc("SetupDiDestroyDeviceInfoList")
	cfgmgr32                     = syscall.NewLazyDLL("cfgmgr32.dll")
	procCMGetDevNodeStatus       = cfgmgr32.NewProc("CM_Get_DevNode_Status")
)

// spDevinfoData is Windows' SP_DEVINFO_DATA.
type spDevinfoData struct {
	cbSize    uint32
	classGUID [16]byte
	devInst   uint32
	reserved  uintptr
}

const (
	digcfPresent     = 0x2
	digcfAllClasses  = 0x4
	spdrpDeviceDesc  = 0x0
	spdrpHardwareID  = 0x1
	spdrpFriendly    = 0xC
	dnHasProblem     = 0x400
	invalidHandleVal = ^uintptr(0)
)

// usbDevices asks Windows (SetupAPI) for the USB devices plugged in now, and keeps the ones that could be the bin's
// Arduino, with their COM port, or a note that Windows has no driver for them.
func usbDevices() (out []USBDevice) {
	defer func() {
		if recover() != nil { // (setupapi.dll missing, say: just no list)
			out = nil
		}
	}()
	enum, _ := syscall.UTF16PtrFromString("USB")
	set, _, _ := procSetupDiGetClassDevsW.Call(0, uintptr(unsafe.Pointer(enum)), 0, digcfPresent|digcfAllClasses)
	if set == invalidHandleVal || set == 0 {
		return nil
	}
	defer procSetupDiDestroyDeviceInfo.Call(set)
	for i := uintptr(0); i < 512; i++ {
		var d spDevinfoData
		d.cbSize = uint32(unsafe.Sizeof(d))
		if ok, _, _ := procSetupDiEnumDeviceInfo.Call(set, i, uintptr(unsafe.Pointer(&d))); ok == 0 {
			break
		}
		chip := chipOf(regStrings(set, &d, spdrpHardwareID))
		if chip == "" {
			continue
		}
		name := firstOf(regStrings(set, &d, spdrpFriendly))
		if name == "" {
			name = firstOf(regStrings(set, &d, spdrpDeviceDesc))
		}
		var status, problem uint32
		r, _, _ := procCMGetDevNodeStatus.Call(uintptr(unsafe.Pointer(&status)), uintptr(unsafe.Pointer(&problem)), uintptr(d.devInst), 0)
		port := portIn(name)
		out = append(out, USBDevice{Name: name, Port: port, Chip: chip, NoDriver: port == "" && r == 0 && status&dnHasProblem != 0})
	}
	return out
}

// regStrings reads one of a device's text properties (a list, for hardware IDs).
func regStrings(set uintptr, d *spDevinfoData, prop uint32) []string {
	buf := make([]uint16, 1024)
	var typ, need uint32
	ok, _, _ := procSetupDiGetDeviceRegProp.Call(set, uintptr(unsafe.Pointer(d)), uintptr(prop), uintptr(unsafe.Pointer(&typ)),
		uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)*2), uintptr(unsafe.Pointer(&need)))
	if ok == 0 {
		return nil
	}
	var out []string
	start := 0
	for i, c := range buf {
		if c == 0 {
			if i == start {
				break
			}
			out = append(out, syscall.UTF16ToString(buf[start:i]))
			start = i + 1
		}
	}
	return out
}

func firstOf(s []string) string {
	if len(s) == 0 {
		return ""
	}
	return s[0]
}
