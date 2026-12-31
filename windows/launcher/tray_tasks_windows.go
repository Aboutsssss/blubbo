package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"sync"
	"time"

	"github.com/getlantern/systray"
)

var trayTasks *systray.MenuItem
var lifecycleMu sync.Mutex

func launcherExecutable() string {
	exe, _ := os.Executable()
	return exe
}

func isQuitting() bool {
	procMu.Lock()
	defer procMu.Unlock()
	return quitting
}

func currentPort() int {
	procMu.Lock()
	defer procMu.Unlock()
	return curPort
}

func restartStoppedNode() error {
	lifecycleMu.Lock()
	defer lifecycleMu.Unlock()
	procMu.Lock()
	skip := quitting || nodeCmd != nil
	procMu.Unlock()
	if skip {
		return nil
	}
	return startNode()
}

func recoverNode(started time.Time) {
	delay := 2 * time.Second
	if time.Since(started) < 30*time.Second {
		delay = 15 * time.Second
	}
	for attempt := 1; attempt <= 5; attempt++ {
		time.Sleep(delay)
		procMu.Lock()
		skip := quitting || nodeCmd != nil
		procMu.Unlock()
		if skip {
			return
		}
		logf("restarting stopped server, attempt %d", attempt)
		if err := restartStoppedNode(); err == nil {
			return
		} else {
			logf("automatic restart failed: %v", err)
		}
		delay *= 2
	}
	if !isQuitting() {
		showBalloon("Blubbo 服务已停止", "自动重启失败，请从系统托盘重新启动 Blubbo。")
	}
}

func updateTrayTasks(client http.Client) {
	port := currentPort()
	if trayTasks == nil || port <= 0 {
		return
	}
	resp, err := client.Get(fmt.Sprintf("http://127.0.0.1:%d/api/workspace/status", port))
	if err != nil {
		trayTasks.SetTitle("定时任务：服务暂时无法连接")
		return
	}
	defer resp.Body.Close()
	var status struct {
		Running   int `json:"runningTasks"`
		Scheduled int `json:"scheduledTasks"`
	}
	if json.NewDecoder(resp.Body).Decode(&status) != nil {
		return
	}
	label := fmt.Sprintf("定时任务：%d 个已启用", status.Scheduled)
	if status.Running > 0 {
		label += fmt.Sprintf("，%d 个执行中", status.Running)
	}
	trayTasks.SetTitle(label)
	systray.SetTooltip("Blubbo · " + label)
}
