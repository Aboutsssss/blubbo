// Blubbo Windows launcher.
// Starts the bundled Node.js server without a console window, waits for /api/health,
// opens the default browser and shows a tray icon (打开 Blubbo / 重启 / 退出).
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"github.com/getlantern/systray"
	"golang.org/x/sys/windows"
)

//go:embed blubbo.ico
var iconData []byte

const (
	appName     = "Blubbo"
	defaultPort = 8795
	version     = "1.0.5"
)

var (
	exeDir   string
	portable bool
	dataDir  string
	logDir   string
	stateDir string
	logFile  *os.File
	logMu    sync.Mutex
	procMu   sync.Mutex
	nodeCmd  *exec.Cmd
	nodeJob  windows.Handle
	curPort  int
	mutexH   windows.Handle
	quitting bool
)

func logf(format string, a ...any) {
	logMu.Lock()
	defer logMu.Unlock()
	if logFile == nil {
		return
	}
	fmt.Fprintf(logFile, time.Now().Format("2006-01-02 15:04:05 ")+format+"\n", a...)
}

func messageBox(text, title string, flags uintptr) int {
	t, _ := syscall.UTF16PtrFromString(text)
	c, _ := syscall.UTF16PtrFromString(title)
	r, _, _ := windows.NewLazySystemDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), flags)
	return int(r)
}

func exists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

func setupPaths() error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	exe, _ = filepath.EvalSymlinks(exe)
	exeDir = filepath.Dir(exe)
	portable = exists(filepath.Join(exeDir, "portable.txt"))
	appdata := os.Getenv("APPDATA")
	if appdata == "" {
		appdata = exeDir
	}
	base := filepath.Join(appdata, appName)
	if portable {
		dataDir = filepath.Join(exeDir, "data")
		stateDir = filepath.Join(exeDir, "data")
	} else {
		dataDir = filepath.Join(base, "data")
		stateDir = base
	}
	logDir = filepath.Join(base, "logs")
	if portable {
		logDir = filepath.Join(exeDir, "logs")
	}
	for _, d := range []string{dataDir, logDir, stateDir} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			return err
		}
	}
	logFile, _ = os.OpenFile(filepath.Join(logDir, "launcher.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	return nil
}

func statePath() string { return filepath.Join(stateDir, "launcher-state.json") }

type state struct {
	Port int `json:"port"`
	PID  int `json:"pid"`
}

func healthOK(port int) bool {
	c := http.Client{Timeout: 1500 * time.Millisecond}
	resp, err := c.Get(fmt.Sprintf("http://127.0.0.1:%d/api/health", port))
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	return resp.StatusCode == 200 && strings.Contains(string(b), "Blubbo")
}

func openBrowser(port int) {
	url := fmt.Sprintf("http://127.0.0.1:%d", port)
	cmd := exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := cmd.Start(); err != nil {
		logf("open browser failed: %v", err)
	}
}

// anotherInstance returns true if another launcher is already running.
func acquireMutex() bool {
	name, _ := windows.UTF16PtrFromString("Local\\BlubboLauncherSingleton")
	h, err := windows.CreateMutex(nil, false, name)
	mutexH = h
	return err == windows.ERROR_ALREADY_EXISTS
}

func portFree(port int) bool {
	ln, err := net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(port))
	if err != nil {
		return false
	}
	ln.Close()
	return true
}

func pickPort() int {
	for p := defaultPort; p < defaultPort+100; p++ {
		if portFree(p) {
			return p
		}
	}
	return defaultPort
}

func copyDirIfMissing(src, dst string) {
	if !exists(src) {
		return
	}
	entries, err := os.ReadDir(src)
	if err != nil {
		return
	}
	os.MkdirAll(dst, 0o755)
	for _, e := range entries {
		target := filepath.Join(dst, e.Name())
		if exists(target) {
			continue
		}
		if e.IsDir() {
			copyTree(filepath.Join(src, e.Name()), target)
		} else if b, err := os.ReadFile(filepath.Join(src, e.Name())); err == nil {
			os.WriteFile(target, b, 0o644)
		}
	}
}

func copyTree(src, dst string) error {
	return filepath.Walk(src, func(p string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(src, p)
		t := filepath.Join(dst, rel)
		if info.IsDir() {
			return os.MkdirAll(t, 0o755)
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		return os.WriteFile(t, b, 0o644)
	})
}

// seedDefaults copies bundled default plugins and skills into the user data dir (never overwriting).
func seedDefaults() {
	defs := filepath.Join(exeDir, "app", "defaults")
	marker := filepath.Join(dataDir, ".defaults-seeded")
	if exists(marker) {
		return
	}
	copyDirIfMissing(filepath.Join(defs, "plugins"), filepath.Join(dataDir, "plugins"))
	copyDirIfMissing(filepath.Join(defs, "skills"), filepath.Join(dataDir, "skills"))
	os.WriteFile(marker, []byte("1\n"), 0o644)
}

func looksLikeData(d string) bool {
	for _, n := range []string{"settings.json", "bots.json", "conversations.json", "models.json"} {
		if exists(filepath.Join(d, n)) {
			return true
		}
	}
	return false
}

func pickFolder() string {
	script := "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.FolderBrowserDialog; " +
		"$f.Description = '选择旧版 Blubbo / agent-studio 文件夹（里面有 data 文件夹）'; " +
		"if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Write-Output $f.SelectedPath }"
	cmd := exec.Command("powershell", "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-Command", script)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := cmd.Output()
	if err != nil {
		logf("folder picker failed: %v", err)
		return ""
	}
	return strings.TrimSpace(strings.TrimPrefix(string(out), "\ufeff"))
}

// firstRunImport offers to import data from an old .bat / zip installation (installed mode only).
func firstRunImport() {
	marker := filepath.Join(stateDir, ".import-asked")
	if portable || exists(marker) || looksLikeData(dataDir) {
		return
	}
	os.WriteFile(marker, []byte("1\n"), 0o644)
	r := messageBox("欢迎使用 Blubbo！\n\n如果以前用「启动Blubbo.bat」或 ZIP 版运行过 Blubbo（或 agent-studio），可以把旧文件夹里的数据导入过来。\n\n现在选择旧文件夹并导入数据吗？\n（以后也可以在 设置 → 数据导入导出 → 从旧文件夹导入 中操作）",
		"Blubbo", 0x04|0x40) // MB_YESNO | MB_ICONINFORMATION
	if r != 6 { // IDYES
		return
	}
	dir := pickFolder()
	if dir == "" {
		return
	}
	src := dir
	if !looksLikeData(src) && looksLikeData(filepath.Join(src, "data")) {
		src = filepath.Join(src, "data")
	}
	if !looksLikeData(src) {
		messageBox("所选文件夹里没有找到 Blubbo 数据。\n请选择包含 data 文件夹的旧版目录。", "Blubbo", 0x10)
		return
	}
	if err := copyTree(src, dataDir); err != nil {
		logf("import failed: %v", err)
		messageBox("导入失败："+err.Error(), "Blubbo", 0x10)
		return
	}
	logf("imported data from %s", src)
	messageBox("数据导入完成。", "Blubbo", 0x40)
}

func startNode() error {
	procMu.Lock()
	defer procMu.Unlock()
	node := filepath.Join(exeDir, "runtime", "node.exe")
	app := filepath.Join(exeDir, "app")
	if !exists(node) {
		return fmt.Errorf("找不到 %s", node)
	}
	port := pickPort()
	logPath := filepath.Join(logDir, "server.log")
	out, err := os.OpenFile(logPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	cmd := exec.Command(node, filepath.Join(app, "server", "index.js"))
	cmd.Dir = app
	cmd.Stdout = out
	cmd.Stderr = out
	runtimeDir := filepath.Join(exeDir, "runtime")
	pathVal := runtimeDir + string(os.PathListSeparator) + os.Getenv("PATH")
	cmd.Env = append(os.Environ(),
		"PATH="+pathVal,
		"PORT="+strconv.Itoa(port),
		"HOST=127.0.0.1",
		"BLUBBO_DATA_DIR="+dataDir,
		"BLUBBO_LAUNCHER_EXE="+launcherExecutable(),
		"BLUBBO_PORTABLE="+map[bool]string{true: "1", false: "0"}[portable],
		"NODE_ENV=production",
	)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000} // CREATE_NO_WINDOW
	if err := cmd.Start(); err != nil {
		out.Close()
		return err
	}
	out.Close()
	// Put node in a job that dies when the launcher exits.
	if nodeJob == 0 {
		if job, err := windows.CreateJobObject(nil, nil); err == nil {
			info := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{
				BasicLimitInformation: windows.JOBOBJECT_BASIC_LIMIT_INFORMATION{LimitFlags: windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE},
			}
			windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info)))
			nodeJob = job
		}
	}
	if nodeJob != 0 {
		if h, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(cmd.Process.Pid)); err == nil {
			windows.AssignProcessToJobObject(nodeJob, h)
			windows.CloseHandle(h)
		}
	}
	nodeCmd = cmd
	curPort = port
	logf("started node pid=%d port=%d data=%s", cmd.Process.Pid, port, dataDir)
	go func(c *exec.Cmd) {
		started := time.Now()
		err := c.Wait()
		logf("node pid=%d exited: %v", c.Process.Pid, err)
		procMu.Lock()
		unexpected := nodeCmd == c && !quitting
		if unexpected {
			nodeCmd = nil
		}
		procMu.Unlock()
		if unexpected {
			go recoverNode(started)
		}
	}(cmd)
	b, _ := json.Marshal(state{Port: port, PID: os.Getpid()})
	os.WriteFile(statePath(), b, 0o644)
	deadline := time.Now().Add(60 * time.Second)
	for time.Now().Before(deadline) {
		if healthOK(port) {
			logf("health ok on port %d", port)
			return nil
		}
		time.Sleep(300 * time.Millisecond)
	}
	return fmt.Errorf("Blubbo 服务在 60 秒内没有启动成功，请查看日志：%s", logPath)
}

func stopNode() {
	procMu.Lock()
	defer procMu.Unlock()
	if nodeCmd != nil && nodeCmd.Process != nil {
		nodeCmd.Process.Kill()
		nodeCmd = nil
	}
}

func main() {
	if err := setupPaths(); err != nil {
		messageBox("无法创建数据目录："+err.Error(), "Blubbo", 0x10)
		return
	}
	logf("launcher %s starting (portable=%v) dir=%s", version, portable, exeDir)
	if acquireMutex() {
		logf("another instance is running")
		for i := 0; i < 120; i++ {
			var st state
			if b, err := os.ReadFile(statePath()); err == nil && json.Unmarshal(b, &st) == nil && st.Port > 0 && healthOK(st.Port) {
				if !backgroundStart() {
					openBrowser(st.Port)
				}
				return
			}
			time.Sleep(500 * time.Millisecond)
		}
		messageBox("Blubbo 已经在运行，但暂时无法连接。请稍后再试，或在托盘图标中选择「重启」。", "Blubbo", 0x30)
		return
	}
	firstRunImport()
	seedDefaults()
	if err := startNode(); err != nil {
		logf("start failed: %v", err)
		messageBox(err.Error(), "Blubbo 启动失败", 0x10)
		stopNode()
		return
	}
	if !backgroundStart() {
		openBrowser(curPort)
	}
	systray.Run(onReady, onExit)
}

func backgroundStart() bool {
	for _, arg := range os.Args[1:] {
		if arg == "--background" {
			return true
		}
	}
	return false
}

func onReady() {
	systray.SetIcon(iconData)
	systray.SetTitle("Blubbo")
	systray.SetTooltip("Blubbo")
	open := systray.AddMenuItem("打开 Blubbo", "在浏览器中打开 Blubbo")
	update := systray.AddMenuItem("有新版本可用", "打开 Blubbo 查看更新")
	update.Hide()
	trayUpdate = update
	taskStatus := systray.AddMenuItem("定时任务：正在读取…", "Blubbo 在系统托盘运行时会继续执行定时任务")
	taskStatus.Disable()
	trayTasks = taskStatus
	restart := systray.AddMenuItem("重启", "重新启动 Blubbo 服务")
	systray.AddSeparator()
	quit := systray.AddMenuItem("退出", "退出 Blubbo")
	go pollNotifications()
	go func() {
		for {
			select {
			case <-update.ClickedCh:
				openBrowser(curPort)
			case <-open.ClickedCh:
				openBrowser(curPort)
			case <-restart.ClickedCh:
				logf("restart requested")
				lifecycleMu.Lock()
				stopNode()
				time.Sleep(500 * time.Millisecond)
				err := startNode()
				lifecycleMu.Unlock()
				if err != nil {
					messageBox(err.Error(), "Blubbo", 0x10)
					continue
				}
				openBrowser(curPort)
			case <-quit.ClickedCh:
				systray.Quit()
				return
			}
		}
	}()
}

func onExit() {
	procMu.Lock()
	quitting = true
	procMu.Unlock()
	stopNode()
	os.Remove(statePath())
	logf("launcher exit")
	if mutexH != 0 {
		windows.CloseHandle(mutexH)
	}
}

type pollResp struct {
	Cursor   int `json:"cursor"`
	LatestID int `json:"latestId"`
	Items    []struct {
		ID    int    `json:"id"`
		Title string `json:"title"`
		Body  string `json:"body"`
		Kind  string `json:"kind"`
	} `json:"items"`
}

func showBalloon(title, body string) {
	esc := func(s string) string { return strings.ReplaceAll(s, "'", "''") }
	script := "Add-Type -AssemblyName System.Windows.Forms; " +
		"$n = New-Object System.Windows.Forms.NotifyIcon; " +
		"$n.Icon = [System.Drawing.SystemIcons]::Information; " +
		"$n.Visible = $true; " +
		"$n.ShowBalloonTip(5000, '" + esc(title) + "', '" + esc(body) + "', [System.Windows.Forms.ToolTipIcon]::Info); " +
		"Start-Sleep -Seconds 6; $n.Dispose()"
	cmd := exec.Command("powershell", "-NoProfile", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass", "-Command", script)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	_ = cmd.Start()
}

var trayUpdate *systray.MenuItem

func pollNotifications() {
	cursor := 0
	client := http.Client{Timeout: 3 * time.Second}
	for !isQuitting() {
		time.Sleep(4 * time.Second)
		if isQuitting() || currentPort() <= 0 {
			continue
		}
		resp, err := client.Get(fmt.Sprintf("http://127.0.0.1:%d/api/notifications/poll?since=%d", currentPort(), cursor))
		if err != nil {
			continue
		}
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 65536))
		resp.Body.Close()
		var pr pollResp
		if json.Unmarshal(b, &pr) != nil {
			continue
		}
		if pr.Cursor > cursor {
			cursor = pr.Cursor
		}
		cursor = pr.LatestID
		updateTrayTasks(client)
		for _, it := range pr.Items {
			title := it.Title
			if title == "" {
				title = "Blubbo"
			}
			if it.Kind == "update" && trayUpdate != nil {
				trayUpdate.SetTitle(title)
				trayUpdate.Show()
			}
			showBalloon(title, it.Body)
		}
	}
}
