//go:build windows

// Blubbo command sandbox for Windows.
// standard: write-restricted token; strict: AppContainer.
// Both run inside a Job Object. The helper never falls back to an unrestricted process.
package main

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

var (
	kernel  = syscall.NewLazyDLL("kernel32.dll")
	advapi  = syscall.NewLazyDLL("advapi32.dll")
	userenv = syscall.NewLazyDLL("userenv.dll")
)

var probeWarnings []string

type config struct {
	Mode         string            `json:"mode"`
	Root         string            `json:"root"`
	Cwd          string            `json:"cwd"`
	Exe          string            `json:"exe"`
	Args         []string          `json:"args"`
	CommandLine  string            `json:"commandLine"`
	Input        string            `json:"input"`
	Env          map[string]string `json:"env"`
	ReadDirs     []string          `json:"readDirs"`
	Network      bool              `json:"network"`
	MemoryMB     int               `json:"memoryMB"`
	CPUPercent   int               `json:"cpuPercent"`
	TimeoutSec   int               `json:"timeoutSec"`
	MaxProcesses int               `json:"maxProcesses"`
}

type sidAttr struct {
	Sid        unsafe.Pointer
	Attributes uint32
}
type trustee struct {
	Multiple   unsafe.Pointer
	MultipleOp uint32
	Form       uint32
	Type       uint32
	Name       unsafe.Pointer
}
type explicitAccess struct {
	Permissions uint32
	Mode        uint32
	Inheritance uint32
	Trustee     trustee
}
type startupInfoEx struct {
	syscall.StartupInfo
	AttributeList unsafe.Pointer
}
type securityCapabilities struct {
	AppContainerSid unsafe.Pointer
	Capabilities    unsafe.Pointer
	CapabilityCount uint32
	Reserved        uint32
}
type basicLimits struct {
	PerProcessUserTime int64
	PerJobUserTime     int64
	LimitFlags         uint32
	MinimumWorkingSet  uintptr
	MaximumWorkingSet  uintptr
	ActiveProcessLimit uint32
	Affinity           uintptr
	PriorityClass      uint32
	SchedulingClass    uint32
}
type extendedLimits struct {
	Basic                 basicLimits
	IoInfo                [6]uint64
	ProcessMemoryLimit    uintptr
	JobMemoryLimit        uintptr
	PeakProcessMemoryUsed uintptr
	PeakJobMemoryUsed     uintptr
}

func w(s string) *uint16 {
	p, err := syscall.UTF16PtrFromString(s)
	if err != nil {
		panic(err)
	}
	return p
}
func ptr[T any](p *T) uintptr { return uintptr(unsafe.Pointer(p)) }

func check(ok uintptr, err error, what string) error {
	if ok != 0 {
		return nil
	}
	return fmt.Errorf("%s: %v", what, err)
}

type cleanup struct{ fns []func() }

func (c *cleanup) add(f func()) { c.fns = append(c.fns, f) }
func (c *cleanup) run() {
	for i := len(c.fns) - 1; i >= 0; i-- {
		c.fns[i]()
	}
	c.fns = nil
}

func stringSid(c *cleanup, s string) (unsafe.Pointer, error) {
	var sid unsafe.Pointer
	r, _, e := advapi.NewProc("ConvertStringSidToSidW").Call(uintptr(unsafe.Pointer(w(s))), ptr(&sid))
	if err := check(r, e, "ConvertStringSidToSidW"); err != nil {
		return nil, err
	}
	c.add(func() { kernel.NewProc("LocalFree").Call(uintptr(sid)) })
	return sid, nil
}

// Windows mutexes must be released by the same OS thread that acquired them.
func lockPermissions() func() {
	runtime.LockOSThread()
	h, _, _ := kernel.NewProc("CreateMutexW").Call(0, 0, uintptr(unsafe.Pointer(w("Local\\BlubboSandboxPermissions"))))
	if h == 0 {
		runtime.UnlockOSThread()
		return func() {}
	}
	kernel.NewProc("WaitForSingleObject").Call(h, 15000)
	return func() {
		kernel.NewProc("ReleaseMutex").Call(h)
		kernel.NewProc("CloseHandle").Call(h)
		runtime.UnlockOSThread()
	}
}

func changeACL(path string, sid unsafe.Pointer, permissions uint32, mode uint32, inherit uint32) error {
	unlock := lockPermissions()
	defer unlock()

	var dacl, sd unsafe.Pointer
	r, _, _ := advapi.NewProc("GetNamedSecurityInfoW").Call(uintptr(unsafe.Pointer(w(path))), 1, 4, 0, 0, ptr(&dacl), 0, ptr(&sd))
	if r != 0 {
		return fmt.Errorf("读取权限 %s: %v", path, syscall.Errno(r))
	}
	defer kernel.NewProc("LocalFree").Call(uintptr(sd))
	if dacl == nil {
		return fmt.Errorf("目录 %s 没有访问控制列表，无法安全地设置沙箱权限", path)
	}
	entry := explicitAccess{Permissions: permissions, Mode: mode, Inheritance: inherit, Trustee: trustee{Form: 0, Type: 0, Name: sid}}
	var next unsafe.Pointer
	r, _, _ = advapi.NewProc("SetEntriesInAclW").Call(1, ptr(&entry), uintptr(dacl), ptr(&next))
	if r != 0 {
		return fmt.Errorf("设置权限 %s: %v", path, syscall.Errno(r))
	}
	defer kernel.NewProc("LocalFree").Call(uintptr(next))
	r, _, _ = advapi.NewProc("SetNamedSecurityInfoW").Call(uintptr(unsafe.Pointer(w(path))), 1, 4, 0, 0, uintptr(next), 0)
	if r != 0 {
		return fmt.Errorf("应用权限 %s: %v", path, syscall.Errno(r))
	}
	return nil
}

func grant(c *cleanup, path string, sid unsafe.Pointer, permissions, mode uint32) error {
	st, err := os.Stat(path)
	if err != nil {
		return err
	}
	var inherit uint32
	if st.IsDir() {
		inherit = 3
	}
	if err := changeACL(path, sid, permissions, mode, inherit); err != nil {
		return err
	}
	c.add(func() {
		if err := changeACL(path, sid, 0, 4, inherit); err != nil {
			fmt.Fprintln(os.Stderr, "[Blubbo 沙箱] 清理权限失败:", err)
		}
	})
	return nil
}

func labelSD(sddl string) (unsafe.Pointer, unsafe.Pointer, error) {
	var sd, sacl unsafe.Pointer
	var present, defaulted int32
	r, _, e := advapi.NewProc("ConvertStringSecurityDescriptorToSecurityDescriptorW").Call(uintptr(unsafe.Pointer(w(sddl))), 1, ptr(&sd), 0)
	if err := check(r, e, "ConvertStringSecurityDescriptorToSecurityDescriptorW"); err != nil {
		return nil, nil, err
	}
	r, _, e = advapi.NewProc("GetSecurityDescriptorSacl").Call(uintptr(sd), ptr(&present), ptr(&sacl), ptr(&defaulted))
	if err := check(r, e, "GetSecurityDescriptorSacl"); err != nil {
		kernel.NewProc("LocalFree").Call(uintptr(sd))
		return nil, nil, err
	}
	return sd, sacl, nil
}

// AppContainers run at low integrity, so writable directories need a low
// mandatory label while the command is running.
func lowLabel(c *cleanup, path string) error {
	var oldLabel, oldSD unsafe.Pointer
	r, _, _ := advapi.NewProc("GetNamedSecurityInfoW").Call(uintptr(unsafe.Pointer(w(path))), 1, 0x10, 0, 0, 0, ptr(&oldLabel), ptr(&oldSD))
	if r != 0 {
		return fmt.Errorf("读取完整性标签 %s: %v", path, syscall.Errno(r))
	}
	newSD, newLabel, err := labelSD("S:(ML;OICI;NW;;;LW)")
	if err != nil {
		kernel.NewProc("LocalFree").Call(uintptr(oldSD))
		return err
	}
	r, _, _ = advapi.NewProc("SetNamedSecurityInfoW").Call(uintptr(unsafe.Pointer(w(path))), 1, 0x10, 0, 0, 0, uintptr(newLabel))
	kernel.NewProc("LocalFree").Call(uintptr(newSD))
	if r != 0 {
		kernel.NewProc("LocalFree").Call(uintptr(oldSD))
		return fmt.Errorf("设置完整性标签 %s: %v", path, syscall.Errno(r))
	}
	c.add(func() {
		restore := oldLabel
		// Use an explicit medium label if the directory previously used the default.
		var medium unsafe.Pointer
		if restore == nil {
			var e error
			medium, restore, e = labelSD("S:(ML;;NW;;;ME)")
			if e != nil {
				fmt.Fprintln(os.Stderr, "[Blubbo 沙箱]", e)
			}
		}
		rc, _, _ := advapi.NewProc("SetNamedSecurityInfoW").Call(uintptr(unsafe.Pointer(w(path))), 1, 0x10, 0, 0, 0, uintptr(restore))
		if rc != 0 {
			fmt.Fprintln(os.Stderr, "[Blubbo 沙箱] 恢复完整性标签失败:", path, syscall.Errno(rc))
		}
		if medium != nil {
			kernel.NewProc("LocalFree").Call(uintptr(medium))
		}
		kernel.NewProc("LocalFree").Call(uintptr(oldSD))
	})
	return nil
}

func tokenInfo(token syscall.Handle, class uint32) ([]byte, error) {
	var n uint32
	advapi.NewProc("GetTokenInformation").Call(uintptr(token), uintptr(class), 0, 0, ptr(&n))
	if n == 0 {
		return nil, fmt.Errorf("GetTokenInformation 返回空数据")
	}
	b := make([]byte, n)
	r, _, e := advapi.NewProc("GetTokenInformation").Call(uintptr(token), uintptr(class), uintptr(unsafe.Pointer(&b[0])), uintptr(n), ptr(&n))
	return b, check(r, e, "GetTokenInformation")
}

type defaultDacl struct{ Dacl unsafe.Pointer }

func restrictedToken(c *cleanup, sandbox unsafe.Pointer) (syscall.Handle, error) {
	var current syscall.Handle
	p, _ := syscall.GetCurrentProcess()
	r, _, e := advapi.NewProc("OpenProcessToken").Call(uintptr(p), 0x0001|0x0002|0x0008|0x0020|0x0040|0x0080, ptr(&current))
	if err := check(r, e, "OpenProcessToken"); err != nil {
		return 0, err
	}
	defer syscall.CloseHandle(current)
	groups, err := tokenInfo(current, 2)
	if err != nil {
		return 0, err
	}
	count := *(*uint32)(unsafe.Pointer(&groups[0]))
	offset := unsafe.Offsetof(struct {
		Count uint32
		Group sidAttr
	}{}.Group)
	list := []sidAttr{{Sid: sandbox, Attributes: 4}}
	for i := uint32(0); i < count; i++ {
		at := int(offset) + int(i)*int(unsafe.Sizeof(sidAttr{}))
		if at+int(unsafe.Sizeof(sidAttr{})) > len(groups) {
			break
		}
		g := (*sidAttr)(unsafe.Pointer(&groups[at]))
		if g.Attributes&0xC0000000 == 0xC0000000 {
			list = append(list, sidAttr{Sid: g.Sid, Attributes: 4})
		}
	}
	var restricted syscall.Handle
	// DISABLE_MAX_PRIVILEGE | LUA_TOKEN | WRITE_RESTRICTED.
	r, _, e = advapi.NewProc("CreateRestrictedToken").Call(uintptr(current), 1|4|8, 0, 0, 0, 0, uintptr(len(list)), ptr(&list[0]), ptr(&restricted))
	if err := check(r, e, "CreateRestrictedToken"); err != nil {
		return 0, err
	}
	c.add(func() { syscall.CloseHandle(restricted) })

	// Allow the restricted process to access objects it creates itself.
	def, err := tokenInfo(current, 6)
	if err == nil {
		old := (*defaultDacl)(unsafe.Pointer(&def[0])).Dacl
		user, e1 := tokenInfo(current, 1)
		if e1 == nil && old != nil {
			entries := []explicitAccess{
				{Permissions: 0x10000000, Mode: 1, Trustee: trustee{Name: sandbox}},
				{Permissions: 0x10000000, Mode: 1, Trustee: trustee{Name: (*sidAttr)(unsafe.Pointer(&user[0])).Sid}},
			}
			var next unsafe.Pointer
			rc, _, _ := advapi.NewProc("SetEntriesInAclW").Call(uintptr(len(entries)), ptr(&entries[0]), uintptr(old), ptr(&next))
			if rc == 0 {
				d := struct{ Dacl unsafe.Pointer }{next}
				advapi.NewProc("SetTokenInformation").Call(uintptr(restricted), 6, ptr(&d), unsafe.Sizeof(d))
				kernel.NewProc("LocalFree").Call(uintptr(next))
			}
		}
	}
	return restricted, nil
}

func createJob(c *cleanup, cfg config) (syscall.Handle, error) {
	h, _, e := kernel.NewProc("CreateJobObjectW").Call(0, 0)
	if h == 0 {
		return 0, fmt.Errorf("CreateJobObjectW: %v", e)
	}
	job := syscall.Handle(h)
	c.add(func() { syscall.CloseHandle(job) })
	mem := uintptr(cfg.MemoryMB) * 1024 * 1024
	lim := extendedLimits{}
	lim.Basic.LimitFlags = 0x0004 | 0x0008 | 0x0100 | 0x0200 | 0x0400 | 0x2000
	lim.Basic.PerJobUserTime = int64(cfg.TimeoutSec) * 10000000
	lim.Basic.ActiveProcessLimit = uint32(cfg.MaxProcesses)
	lim.ProcessMemoryLimit = mem
	lim.JobMemoryLimit = mem
	set := kernel.NewProc("SetInformationJobObject")
	r, _, e := set.Call(h, 9, ptr(&lim), unsafe.Sizeof(lim))
	if err := check(r, e, "SetInformationJobObject"); err != nil {
		return 0, err
	}
	cpu := struct{ Flags, Rate uint32 }{1 | 4, uint32(cfg.CPUPercent * 100)}
	r, _, e = set.Call(h, 15, ptr(&cpu), unsafe.Sizeof(cpu))
	if err := check(r, e, "设置 CPU 限制"); err != nil {
		if cfg.Exe != "" {
			fmt.Fprintln(os.Stderr, "[Blubbo 沙箱] 警告：当前系统不支持 CPU 使用率限制，其他资源限制仍然有效:", err)
		} else {
			probeWarnings = append(probeWarnings, err.Error())
		}
	}
	ui := uint32(0xFF)
	r, _, e = set.Call(h, 4, ptr(&ui), 4)
	if err := check(r, e, "设置桌面限制"); err != nil {
		if cfg.Exe != "" {
			fmt.Fprintln(os.Stderr, "[Blubbo 沙箱] 警告:", err)
		} else {
			probeWarnings = append(probeWarnings, err.Error())
		}
	}
	return job, nil
}

func inside(root, target string) bool {
	rel, err := filepath.Rel(root, target)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(os.PathSeparator)) && !filepath.IsAbs(rel)
}

func validate(cfg *config) error {
	if cfg.Mode != "standard" && cfg.Mode != "strict" {
		return fmt.Errorf("未知沙箱模式")
	}
	if cfg.MemoryMB < 64 || cfg.MemoryMB > 32768 || cfg.CPUPercent < 5 || cfg.CPUPercent > 100 || cfg.TimeoutSec < 1 || cfg.TimeoutSec > 3600 || cfg.MaxProcesses < 1 || cfg.MaxProcesses > 128 {
		return fmt.Errorf("沙箱资源限制无效")
	}
	root, err := filepath.EvalSymlinks(cfg.Root)
	if err != nil {
		return fmt.Errorf("项目文件夹不可用: %w", err)
	}
	root, err = filepath.Abs(root)
	if err != nil {
		return err
	}
	if filepath.Dir(root) == root {
		return fmt.Errorf("不能将磁盘根目录用作沙箱项目")
	}
	for _, p := range []string{os.Getenv("USERPROFILE"), os.Getenv("SystemRoot"), os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)")} {
		if p != "" {
			abs, _ := filepath.Abs(p)
			if strings.EqualFold(abs, root) {
				return fmt.Errorf("项目文件夹范围过大，不能启用沙箱: %s", root)
			}
		}
	}
	cwd, err := filepath.EvalSymlinks(cfg.Cwd)
	if err != nil {
		return err
	}
	if !inside(root, cwd) {
		return fmt.Errorf("工作目录不在项目文件夹中")
	}
	cfg.Root = root
	cfg.Cwd = cwd
	if !filepath.IsAbs(cfg.Exe) {
		return fmt.Errorf("必须指定命令解释器的完整路径")
	}
	return nil
}

func inheritable(c *cleanup, h syscall.Handle) (syscall.Handle, error) {
	var out syscall.Handle
	p, _ := syscall.GetCurrentProcess()
	r, _, e := kernel.NewProc("DuplicateHandle").Call(uintptr(p), uintptr(h), uintptr(p), ptr(&out), 0, 1, 2)
	if err := check(r, e, "DuplicateHandle"); err != nil {
		return 0, err
	}
	c.add(func() { syscall.CloseHandle(out) })
	return out, nil
}

func environmentBlock(env map[string]string) []uint16 {
	keys := make([]string, 0, len(env))
	for k := range env {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool { return strings.ToUpper(keys[i]) < strings.ToUpper(keys[j]) })
	var out []uint16
	for _, k := range keys {
		out = append(out, syscall.StringToUTF16(k+"="+strings.ReplaceAll(env[k], string(rune(0)), ""))...)
	}
	out = append(out, 0)
	if len(out) == 1 {
		out = append(out, 0)
	}
	return out
}

func run(cfg config) (int, error) {
	c := &cleanup{}
	defer c.run()
	if err := validate(&cfg); err != nil {
		return 125, err
	}
	random := make([]byte, 16)
	if _, err := rand.Read(random); err != nil {
		return 125, err
	}
	suffix := hex.EncodeToString(random)
	temp, err := os.MkdirTemp("", "blubbo-sandbox-")
	if err != nil {
		return 125, err
	}
	c.add(func() { os.RemoveAll(temp) })
	var sid unsafe.Pointer
	profile := ""
	if cfg.Mode == "strict" {
		profile = "Blubbo.Sandbox." + suffix
		r, _, _ := userenv.NewProc("CreateAppContainerProfile").Call(uintptr(unsafe.Pointer(w(profile))), uintptr(unsafe.Pointer(w("Blubbo Sandbox"))), uintptr(unsafe.Pointer(w("Blubbo isolated command"))), 0, 0, ptr(&sid))
		if int32(r) < 0 {
			return 125, fmt.Errorf("CreateAppContainerProfile: HRESULT 0x%08X", uint32(r))
		}
		c.add(func() {
			advapi.NewProc("FreeSid").Call(uintptr(sid))
			userenv.NewProc("DeleteAppContainerProfile").Call(uintptr(unsafe.Pointer(w(profile))))
		})
	} else {
		a, b, d, e := binary.LittleEndian.Uint32(random[0:4]), binary.LittleEndian.Uint32(random[4:8]), binary.LittleEndian.Uint32(random[8:12]), binary.LittleEndian.Uint32(random[12:16])
		sid, err = stringSid(c, fmt.Sprintf("S-1-5-21-%d-%d-%d-%d", a, b, d, e))
		if err != nil {
			return 125, err
		}
	}
	const modify = 0x1301BF // FILE_GENERIC_READ | FILE_GENERIC_WRITE | FILE_GENERIC_EXECUTE | DELETE
	const readExecute = 0x1200A9
	const denyWrite = 0x000D0156
	if err := grant(c, cfg.Root, sid, modify, 1); err != nil {
		return 125, err
	}
	if err := grant(c, temp, sid, modify, 1); err != nil {
		return 125, err
	}
	for _, name := range []string{".git", ".codex", ".agents", ".blubbo"} {
		p := filepath.Join(cfg.Root, name)
		if _, err := os.Lstat(p); err == nil {
			if err := grant(c, p, sid, denyWrite, 3); err != nil {
				return 125, err
			}
		}
	}
	if cfg.Mode == "strict" {
		for _, dir := range cfg.ReadDirs {
			real, err := filepath.EvalSymlinks(dir)
			if err != nil {
				continue
			}
			if inside(cfg.Root, real) {
				continue
			}
			if filepath.Dir(real) == real {
				return 125, fmt.Errorf("运行时目录不能是磁盘根目录")
			}
			if err := grant(c, real, sid, readExecute, 1); err != nil {
				// System directories are normally readable by all AppContainers.
				fmt.Fprintln(os.Stderr, "[Blubbo 沙箱] 未能添加运行时目录权限:", err)
			}
		}
		if err := lowLabel(c, cfg.Root); err != nil {
			return 125, err
		}
		if err := lowLabel(c, temp); err != nil {
			return 125, err
		}
	}
	job, err := createJob(c, cfg)
	if err != nil {
		return 125, err
	}

	sa := syscall.SecurityAttributes{Length: uint32(unsafe.Sizeof(syscall.SecurityAttributes{})), InheritHandle: 1}
	var inRead, inWrite syscall.Handle
	if err := syscall.CreatePipe(&inRead, &inWrite, &sa, 0); err != nil {
		return 125, err
	}
	defer syscall.CloseHandle(inRead)
	out, err := inheritable(c, syscall.Handle(os.Stdout.Fd()))
	if err != nil {
		syscall.CloseHandle(inWrite)
		return 125, err
	}
	er, err := inheritable(c, syscall.Handle(os.Stderr.Fd()))
	if err != nil {
		syscall.CloseHandle(inWrite)
		return 125, err
	}

	var size uintptr
	kernel.NewProc("InitializeProcThreadAttributeList").Call(0, 2, 0, ptr(&size))
	attrs := make([]byte, size)
	attrPtr := unsafe.Pointer(&attrs[0])
	r, _, e := kernel.NewProc("InitializeProcThreadAttributeList").Call(uintptr(attrPtr), 2, 0, ptr(&size))
	if err := check(r, e, "InitializeProcThreadAttributeList"); err != nil {
		syscall.CloseHandle(inWrite)
		return 125, err
	}
	defer kernel.NewProc("DeleteProcThreadAttributeList").Call(uintptr(attrPtr))
	handles := []syscall.Handle{inRead, out}
	if er != out {
		handles = append(handles, er)
	}
	update := kernel.NewProc("UpdateProcThreadAttribute")
	r, _, e = update.Call(uintptr(attrPtr), 0, 0x00020002, ptr(&handles[0]), uintptr(len(handles))*unsafe.Sizeof(handles[0]), 0, 0)
	if err := check(r, e, "UpdateProcThreadAttribute handles"); err != nil {
		syscall.CloseHandle(inWrite)
		return 125, err
	}

	var caps securityCapabilities
	var capList []sidAttr
	if cfg.Mode == "strict" {
		caps.AppContainerSid = sid
		if cfg.Network {
			internet, err := stringSid(c, "S-1-15-3-1")
			if err != nil {
				syscall.CloseHandle(inWrite)
				return 125, err
			}
			private, err := stringSid(c, "S-1-15-3-3")
			if err != nil {
				syscall.CloseHandle(inWrite)
				return 125, err
			}
			capList = []sidAttr{{Sid: internet, Attributes: 4}, {Sid: private, Attributes: 4}}
			caps.Capabilities = unsafe.Pointer(&capList[0])
			caps.CapabilityCount = uint32(len(capList))
		}
		r, _, e = update.Call(uintptr(attrPtr), 0, 0x00020009, ptr(&caps), unsafe.Sizeof(caps), 0, 0)
		if err := check(r, e, "UpdateProcThreadAttribute AppContainer"); err != nil {
			syscall.CloseHandle(inWrite)
			return 125, err
		}
	}
	si := startupInfoEx{AttributeList: attrPtr}
	si.Cb = uint32(unsafe.Sizeof(si))
	si.Flags = syscall.STARTF_USESTDHANDLES | syscall.STARTF_USESHOWWINDOW
	si.StdInput = inRead
	si.StdOutput = out
	si.StdErr = er

	if cfg.Env == nil {
		cfg.Env = map[string]string{}
	}
	for k := range cfg.Env {
		switch strings.ToUpper(k) {
		case "TEMP", "TMP", "TMPDIR":
			delete(cfg.Env, k)
		}
	}
	cfg.Env["TEMP"] = temp
	cfg.Env["TMP"] = temp
	cfg.Env["TMPDIR"] = temp
	if !cfg.Network {
		for _, k := range []string{"HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy", "NO_PROXY", "no_proxy"} {
			delete(cfg.Env, k)
		}
		for _, k := range []string{"HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"} {
			cfg.Env[k] = "http://127.0.0.1:9"
		}
	}
	if cfg.Mode == "strict" {
		// Windows uses LOCALAPPDATA to locate the AppContainer profile.
		delete(cfg.Env, "PSModulePath")
	}
	env := environmentBlock(cfg.Env)
	line := cfg.CommandLine
	if line == "" {
		parts := []string{syscall.EscapeArg(cfg.Exe)}
		for _, a := range cfg.Args {
			parts = append(parts, syscall.EscapeArg(a))
		}
		line = strings.Join(parts, " ")
	}
	var pi syscall.ProcessInformation
	flags := uintptr(0x00000004 | 0x00080000 | 0x00000400 | 0x08000000)
	if cfg.Mode == "standard" {
		token, err := restrictedToken(c, sid)
		if err != nil {
			syscall.CloseHandle(inWrite)
			return 125, err
		}
		r, _, e = advapi.NewProc("CreateProcessAsUserW").Call(uintptr(token), uintptr(unsafe.Pointer(w(cfg.Exe))), uintptr(unsafe.Pointer(w(line))), 0, 0, 1, flags, uintptr(unsafe.Pointer(&env[0])), uintptr(unsafe.Pointer(w(cfg.Cwd))), ptr(&si), ptr(&pi))
	} else {
		r, _, e = kernel.NewProc("CreateProcessW").Call(uintptr(unsafe.Pointer(w(cfg.Exe))), uintptr(unsafe.Pointer(w(line))), 0, 0, 1, flags, uintptr(unsafe.Pointer(&env[0])), uintptr(unsafe.Pointer(w(cfg.Cwd))), ptr(&si), ptr(&pi))
	}
	if err := check(r, e, "启动沙箱进程"); err != nil {
		syscall.CloseHandle(inWrite)
		return 125, err
	}
	defer syscall.CloseHandle(pi.Process)
	defer syscall.CloseHandle(pi.Thread)
	r, _, e = kernel.NewProc("AssignProcessToJobObject").Call(uintptr(job), uintptr(pi.Process))
	if err := check(r, e, "AssignProcessToJobObject"); err != nil {
		syscall.TerminateProcess(pi.Process, 125)
		syscall.CloseHandle(inWrite)
		return 125, err
	}
	terminate := func(code uint32) { kernel.NewProc("TerminateJobObject").Call(uintptr(job), uintptr(code)) }
	r, _, e = kernel.NewProc("ResumeThread").Call(uintptr(pi.Thread))
	if uint32(r) == 0xFFFFFFFF {
		syscall.CloseHandle(inWrite)
		terminate(125)
		return 125, fmt.Errorf("ResumeThread: %v", e)
	}

	input, _ := base64.StdEncoding.DecodeString(cfg.Input)
	go func() {
		f := os.NewFile(uintptr(inWrite), "sandbox-input")
		if len(input) > 0 {
			f.Write(input)
		}
		f.Close()
	}()

	var mu sync.Mutex
	stopped := 0
	done := make(chan struct{})
	go func() {
		io.Copy(io.Discard, os.Stdin)
		select {
		case <-done:
		default:
			mu.Lock()
			if stopped == 0 {
				stopped = 125
			}
			mu.Unlock()
			terminate(125)
		}
	}()
	timer := time.AfterFunc(time.Duration(cfg.TimeoutSec)*time.Second, func() {
		mu.Lock()
		stopped = 124
		mu.Unlock()
		fmt.Fprintln(os.Stderr, "[Blubbo 沙箱] 命令执行超时，已终止。")
		terminate(124)
	})
	syscall.WaitForSingleObject(pi.Process, syscall.INFINITE)
	timer.Stop()
	var code uint32
	kernel.NewProc("GetExitCodeProcess").Call(uintptr(pi.Process), ptr(&code))
	terminate(1)
	close(done)
	mu.Lock()
	defer mu.Unlock()
	if stopped != 0 {
		return stopped, nil
	}
	return int(code), nil
}

func main() {
	if len(os.Args) == 2 && os.Args[1] == "--probe" {
		c := &cleanup{}
		_, err := createJob(c, config{MemoryMB: 128, CPUPercent: 50, TimeoutSec: 10, MaxProcesses: 4})
		c.run()
		result := map[string]any{"ok": err == nil, "platform": "windows", "protocol": 1}
		if err != nil {
			result["error"] = err.Error()
		}
		if len(probeWarnings) > 0 {
			result["warnings"] = probeWarnings
		}
		json.NewEncoder(os.Stdout).Encode(result)
		if err != nil {
			os.Exit(1)
		}
		return
	}
	if len(os.Args) != 2 {
		fmt.Fprintln(os.Stderr, "usage: BlubboSandbox.exe <config.json>")
		os.Exit(125)
	}
	b, err := os.ReadFile(os.Args[1])
	var cfg config
	if err == nil {
		err = json.Unmarshal(b, &cfg)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "[Blubbo 沙箱]", err)
		os.Exit(125)
	}
	code, err := run(cfg)
	if err != nil {
		fmt.Fprintln(os.Stderr, "[Blubbo 沙箱] 无法启动隔离进程，命令未执行:", err)
	}
	os.Exit(code)
}
