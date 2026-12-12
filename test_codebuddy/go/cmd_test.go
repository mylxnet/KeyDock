package blackbox

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// buildEnv 返回构建被测程序所需的环境：缓存与依赖目录都放在项目外。
func buildEnv() []string {
	home, err := os.UserHomeDir()
	if err != nil {
		home = os.TempDir()
	}
	env := append([]string{}, os.Environ()...)
	env = append(env,
		"GOPATH="+filepath.Join(home, "build", "keydock", "gopath"),
		"GOCACHE="+filepath.Join(home, "build", "keydock", "gocache"),
		"GOMODCACHE="+filepath.Join(home, "build", "keydock", "gopath", "pkg", "mod"),
		"GOPROXY=https://goproxy.cn,direct",
		"CGO_ENABLED=0",
		"GOFLAGS=",
	)
	return env
}

// buildKeydock 用注入的版本号编译 cmd/keydock，返回可执行文件路径。
func buildKeydock(t *testing.T, version string) string {
	t.Helper()
	app, err := filepath.Abs(filepath.Join("..", "..", "app"))
	if err != nil {
		t.Fatalf("解析 app 目录失败: %v", err)
	}
	if _, err := os.Stat(filepath.Join(app, "go.mod")); err != nil {
		t.Fatalf("被测模块 %s 不存在（app/go.mod 缺失）: %v", app, err)
	}

	bin := filepath.Join(testTempDir(t), "keydock")
	ctx, cancel := context.WithTimeout(context.Background(), 240*time.Second)
	defer cancel()

	args := []string{"build", "-trimpath", "-o", bin}
	if version != "" {
		args = append(args, "-ldflags", "-X main.version="+version)
	}
	args = append(args, "./cmd/keydock")

	cmd := exec.CommandContext(ctx, "go", args...)
	cmd.Dir = app
	cmd.Env = buildEnv()

	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("编译 cmd/keydock 失败: %v\n%s", err, out)
	}
	return bin
}

// S0-T06 -version 输出注入的版本号并退出码 0。
func TestCmdVersionFlag(t *testing.T) {
	const ver = "9.9.9-test"
	bin := buildKeydock(t, ver)

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	var stdout, stderr bytes.Buffer
	cmd := exec.CommandContext(ctx, bin, "-version")
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()

	if ctx.Err() != nil {
		t.Fatalf("-version 在 20 秒内未退出")
	}
	if err != nil {
		t.Fatalf("-version 退出码非 0: %v，stderr: %s", err, stderr.String())
	}
	if !strings.Contains(stdout.String(), ver) {
		t.Errorf("-version 输出未包含注入版本号 %q，实际 stdout: %q stderr: %q", ver, stdout.String(), stderr.String())
	}
}

// S0-T06 未注入版本号时 -version 输出默认值 dev，退出码 0。
func TestCmdVersionDefault(t *testing.T) {
	bin := buildKeydock(t, "")

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	var stdout, stderr bytes.Buffer
	cmd := exec.CommandContext(ctx, bin, "-version")
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()

	if ctx.Err() != nil {
		t.Fatalf("-version 在 20 秒内未退出")
	}
	if err != nil {
		t.Fatalf("-version 退出码非 0: %v，stderr: %s", err, stderr.String())
	}
	if !strings.Contains(stdout.String(), "dev") {
		t.Errorf("未注入版本号时 -version 应输出 dev，实际 stdout: %q stderr: %q", stdout.String(), stderr.String())
	}
}

// S0-T06 证书路径不存在时退出码非 0，stderr 含证书路径。
func TestCmdMissingCertExitsNonZero(t *testing.T) {
	bin := buildKeydock(t, "9.9.9-test")

	dir := testTempDir(t)
	certPath := filepath.Join(dir, "certs-missing", "fullchain.pem")
	keyPath := filepath.Join(dir, "certs-missing", "privkey.pem")
	root := filepath.Join(dir, "kd")

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	var stdout, stderr bytes.Buffer
	cmd := exec.CommandContext(ctx, bin)
	cmd.Env = append(os.Environ(),
		"KD_ROOT="+root,
		"KD_LISTEN=127.0.0.1:0",
		"KD_CERT="+certPath,
		"KD_KEY="+keyPath,
		"KD_LOG_LEVEL=DEBUG",
	)
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()

	if ctx.Err() != nil {
		t.Fatalf("证书缺失时程序未在 20 秒内退出（疑似未在启动阶段校验证书）")
	}
	if err == nil {
		t.Fatalf("证书不存在时应以非 0 退出码结束，实际退出码 0，stdout: %s", stdout.String())
	}
	if exitErr, ok := err.(*exec.ExitError); ok {
		if exitErr.ExitCode() == 0 {
			t.Errorf("退出码 = 0，期望非 0")
		}
	}
	if !strings.Contains(stderr.String(), certPath) {
		t.Errorf("stderr 应含证书路径 %q，实际 stderr: %q stdout: %q", certPath, stderr.String(), stdout.String())
	}
}
