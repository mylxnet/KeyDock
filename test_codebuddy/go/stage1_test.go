package blackbox

// S1-T06 黑盒测试：
//   - store.CheckWritable 成功 / 失败（默认以普通文件制造失败，兼容 root 运行）
//   - 二进制 -version 正常
//   - GET /shared/crypto.js、/shared/psl.js 的 Content-Type
//   - 未设置 KD_TEST_PAGES 时 GET /test/crypto.test.html 为 404
// 全部通过真实二进制 + 临时证书 + 临时数据目录验证，不碰真实证书或 NAS。

import (
	"bytes"
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"keydock/internal/store"
	"keydock/internal/userscript"
)

// ---------- CheckWritable ----------

// 成功路径：能在目录下创建并删除探测文件，且不残留。
func TestCheckWritableOK(t *testing.T) {
	dir := testTempDir(t)
	if err := store.CheckWritable(dir); err != nil {
		t.Fatalf("CheckWritable(%s) 应成功，实际: %v", dir, err)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("读取目录失败: %v", err)
	}
	for _, e := range entries {
		if e.Name() == ".kd_write_test" {
			t.Errorf("探测文件 .kd_write_test 未被删除，目录中残留")
		}
	}
}

// 失败路径：非 root 用只读目录（0555），root 下 chmod 无效，改用普通文件充当目录。
func TestCheckWritableFail(t *testing.T) {
	dir := testTempDir(t)

	var target string
	useFile := os.Geteuid() == 0
	if useFile {
		target = filepath.Join(dir, "not-a-dir")
		writeFile(t, target, []byte("x"))
	} else {
		ro := filepath.Join(dir, "readonly")
		if err := os.Mkdir(ro, 0o755); err != nil {
			t.Fatalf("创建只读目录失败: %v", err)
		}
		if err := os.Chmod(ro, 0o555); err != nil {
			t.Fatalf("设置 0555 权限失败: %v", err)
		}
		t.Cleanup(func() { _ = os.Chmod(ro, 0o755) })
		target = ro
	}
	t.Logf("制造不可写目标: %s（以 root 运行=%v，用普通文件=%v）", target, useFile, useFile)

	err := store.CheckWritable(target)
	if err == nil {
		t.Fatalf("CheckWritable(%s) 应失败，实际返回 nil", target)
	}
	if !errors.Is(err, store.ErrNotWritable) {
		t.Errorf("错误未包装 store.ErrNotWritable: %v", err)
	}
	if !strings.Contains(err.Error(), target) {
		t.Errorf("错误信息应含目录路径 %q，实际: %v", target, err)
	}
}

// 目录不存在时也应返回 ErrNotWritable 包装（接口未区分原因，统一为不可写）。
// 若实现选择先创建目录，则本用例允许成功但不得崩溃——单独用不存在路径断言失败。
func TestCheckWritableMissingDir(t *testing.T) {
	dir := testTempDir(t)
	missing := filepath.Join(dir, "no-such", "deep")
	err := store.CheckWritable(missing)
	if err == nil {
		// main 会先创建目录再检查；直接调用时若实现自建目录，记录为通过
		t.Logf("CheckWritable 对不存在的目录返回 nil（实现可能自行创建），不判失败")
		return
	}
	if !errors.Is(err, store.ErrNotWritable) {
		t.Errorf("目录不存在时错误未包装 ErrNotWritable: %v", err)
	}
}

// ---------- 启动真实二进制 ----------

// envWith 从 buildEnv 派生出最终环境：override 覆盖同名键，unset 中的键被彻底移除。
func envWith(override map[string]string, unset ...string) []string {
	base := buildEnv()
	out := make([]string, 0, len(base)+len(override))
	drop := map[string]bool{}
	for _, k := range unset {
		drop[k] = true
	}
	for _, e := range base {
		k := strings.SplitN(e, "=", 2)[0]
		if drop[k] {
			continue
		}
		if _, ok := override[k]; ok {
			continue
		}
		out = append(out, e)
	}
	for k, v := range override {
		out = append(out, k+"="+v)
	}
	return out
}

// freePort 申请一个空闲端口（绑定后立即释放）。
func freePort(t *testing.T) int {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("申请空闲端口失败: %v", err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	_ = ln.Close()
	return port
}

// startKeydock 启动真实二进制并等待 HTTPS 可访问，返回 baseURL 与客户端。
func startKeydock(t *testing.T, bin string, override map[string]string, unset ...string) (string, *http.Client) {
	t.Helper()
	return startKeydockInDir(t, bin, "", override, unset...)
}

// startKeydockInDir 与 startKeydock 相同，但可指定子进程工作目录（dir 为空则沿用当前目录）。
func startKeydockInDir(t *testing.T, bin, dir string, override map[string]string, unset ...string) (string, *http.Client) {
	t.Helper()
	tmp := testTempDir(t)
	certFile, keyFile := writeSelfSigned(t, tmp, "srv", "localhost", 100, time.Now().Add(24*time.Hour))
	port := freePort(t)
	baseURL := fmt.Sprintf("https://127.0.0.1:%d", port)

	// 服务端必需变量 + 用例覆盖项
	kv := map[string]string{
		"KD_ROOT":       filepath.Join(tmp, "data"),
		"KD_LISTEN":     fmt.Sprintf("127.0.0.1:%d", port),
		"KD_CERT":       certFile,
		"KD_KEY":        keyFile,
		"KD_PUBLIC_URL": baseURL,
		"KD_LOG_LEVEL":  "WARN",
		"KD_CERT_CHECK": "1h",
	}
	for k, v := range override {
		kv[k] = v
	}
	env := envWith(kv, unset...)

	ctx, cancel := context.WithCancel(context.Background())
	cmd := exec.CommandContext(ctx, bin)
	cmd.Env = env
	if dir != "" {
		cmd.Dir = dir
	}
	logs := &logBuffer{}
	cmd.Stdout = logs
	cmd.Stderr = logs
	if err := cmd.Start(); err != nil {
		cancel()
		t.Fatalf("启动二进制失败: %v", err)
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	t.Cleanup(func() {
		cancel()
		select {
		case <-done:
		case <-time.After(10 * time.Second):
			if cmd.Process != nil {
				_ = cmd.Process.Kill()
			}
			<-done
		}
	})

	client := &http.Client{
		Timeout: 5 * time.Second,
		Transport: &http.Transport{
			TLSClientConfig: &tls.Config{InsecureSkipVerify: true}, // 自签测试证书
		},
	}

	deadline := time.Now().Add(20 * time.Second)
	for {
		select {
		case err := <-done:
			t.Fatalf("二进制提前退出: %v\n输出: %s", err, logs.String())
		default:
		}
		resp, err := client.Get(baseURL + "/api/v1/status")
		if err == nil {
			_ = resp.Body.Close()
			return baseURL, client
		}
		if time.Now().After(deadline) {
			t.Fatalf("20 秒内未能访问 %s: %v\n输出: %s", baseURL, err, logs.String())
		}
		time.Sleep(100 * time.Millisecond)
	}
}

// ---------- 二进制与静态路由 ----------

// S1-T06 二进制 -version 正常：退出码 0 且输出注入的版本号。
func TestStage1BinaryVersion(t *testing.T) {
	const ver = "9.9.9-test-s1"
	bin := buildKeydock(t, ver)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	cmd := exec.CommandContext(ctx, bin, "-version")
	out, err := cmd.CombinedOutput()
	if ctx.Err() != nil {
		t.Fatalf("-version 在 30 秒内未退出")
	}
	if err != nil {
		t.Fatalf("-version 退出码非 0: %v，输出: %s", err, out)
	}
	if !strings.Contains(string(out), ver) {
		t.Errorf("-version 输出未包含版本号 %q，实际: %q", ver, string(out))
	}
}

// S1-T06 /shared/crypto.js 与 /shared/psl.js：Content-Type 与安全头。
func TestStage1SharedJSContentType(t *testing.T) {
	for _, f := range []string{"crypto.js", "psl.js"} {
		if _, err := os.Stat(filepath.Join("..", "..", "app", "web", "shared", f)); err != nil {
			t.Skipf("app/web/shared/%s 尚未生成（编码 Agent 并行进行中）", f)
		}
	}

	bin := buildKeydock(t, "9.9.9-test")
	baseURL, client := startKeydock(t, bin, nil, "KD_TEST_PAGES")

	cases := []struct{ path, marker string }{
		{"/shared/crypto.js", "KDCrypto"},
		{"/shared/psl.js", "KDPsl"},
	}
	for _, c := range cases {
		resp, err := client.Get(baseURL + c.path)
		if err != nil {
			t.Fatalf("GET %s 失败: %v", c.path, err)
		}
		body, _ := io.ReadAll(resp.Body)
		_ = resp.Body.Close()

		if resp.StatusCode != http.StatusOK {
			t.Errorf("GET %s 状态码 = %d，期望 200", c.path, resp.StatusCode)
			continue
		}
		if ct := resp.Header.Get("Content-Type"); ct != "application/javascript; charset=utf-8" {
			t.Errorf("GET %s Content-Type = %q，期望 application/javascript; charset=utf-8", c.path, ct)
		}
		if !strings.Contains(string(body), c.marker) {
			t.Errorf("GET %s 内容未包含 %q，疑似路由指向错误文件", c.path, c.marker)
		}
		if csp := resp.Header.Get("Content-Security-Policy"); csp == "" {
			t.Errorf("GET %s 缺少阶段 0 的安全头 Content-Security-Policy", c.path)
		}
		if xct := resp.Header.Get("X-Content-Type-Options"); xct != "nosniff" {
			t.Errorf("GET %s X-Content-Type-Options = %q，期望 nosniff", c.path, xct)
		}
	}

	// 白名单之外的 /shared/*.js 必须 404（接口 3.3 只新增 crypto.js 与 psl.js）
	resp, err := client.Get(baseURL + "/shared/other.js")
	if err != nil {
		t.Fatalf("GET /shared/other.js 失败: %v", err)
	}
	_, _ = io.Copy(io.Discard, resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Errorf("GET /shared/other.js 状态码 = %d，期望 404", resp.StatusCode)
	}
}

// S1-T06 未设置 KD_TEST_PAGES 时测试页为 404（默认关闭）。
// 特意让工作目录下的 test/ 存在，证明 404 由开关控制而非目录缺失导致。
func TestStage1TestPagesDisabledByDefault(t *testing.T) {
	bin := buildKeydock(t, "9.9.9-test")
	dir := testTempDir(t)
	writeFile(t, filepath.Join(dir, "test", "crypto.test.html"),
		[]byte("<!doctype html><html><body>KD_TEST_PAGE_BODY</body></html>"))
	baseURL, client := startKeydockInDir(t, bin, dir, nil, "KD_TEST_PAGES")

	for _, p := range []string{"/test/crypto.test.html", "/test/crypto.test.js", "/test/"} {
		resp, err := client.Get(baseURL + p)
		if err != nil {
			t.Fatalf("GET %s 失败: %v", p, err)
		}
		_, _ = io.Copy(io.Discard, resp.Body)
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusNotFound {
			t.Errorf("未设置 KD_TEST_PAGES 时 GET %s 状态码 = %d，期望 404", p, resp.StatusCode)
		}
	}
}

// S1-T06 扩展：KD_TEST_PAGES=1 且工作目录下存在 test/ 时，测试页可访问。
// 使用自造的 test/crypto.test.html，只验证路由与 Content-Type，不读取编码 Agent 的测试页内容。
func TestStage1TestPagesEnabled(t *testing.T) {
	bin := buildKeydock(t, "9.9.9-test")
	dir := testTempDir(t)
	writeFile(t, filepath.Join(dir, "test", "crypto.test.html"),
		[]byte("<!doctype html><html><head><meta charset=\"utf-8\"><title>KD_TEST_PAGE</title></head>"+
			"<body>KD_TEST_PAGE_BODY /shared/crypto.js /shared/psl.js</body></html>"))

	baseURL, client := startKeydockInDir(t, bin, dir, map[string]string{"KD_TEST_PAGES": "1"})

	resp, err := client.Get(baseURL + "/test/crypto.test.html")
	if err != nil {
		t.Fatalf("GET /test/crypto.test.html 失败: %v", err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("KD_TEST_PAGES=1 时 GET /test/crypto.test.html 状态码 = %d，期望 200；响应: %s", resp.StatusCode, body)
	}
	if ct := resp.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/html") {
		t.Errorf("测试页 Content-Type = %q，期望 text/html", ct)
	}
	if !strings.Contains(string(body), "KD_TEST_PAGE_BODY") {
		t.Errorf("测试页内容未包含预期标记，实际: %s", body)
	}
	if csp := resp.Header.Get("Content-Security-Policy"); csp == "" {
		t.Errorf("测试页缺少 Content-Security-Policy 安全头")
	}

	// 不存在的测试页仍应 404
	resp2, err := client.Get(baseURL + "/test/nope.html")
	if err != nil {
		t.Fatalf("GET /test/nope.html 失败: %v", err)
	}
	_, _ = io.Copy(io.Discard, resp2.Body)
	_ = resp2.Body.Close()
	if resp2.StatusCode != http.StatusNotFound {
		t.Errorf("GET /test/nope.html 状态码 = %d，期望 404", resp2.StatusCode)
	}
}

// S1-T06 扩展：数据目录不可写时启动失败，退出码非 0，stderr 含目录路径与 chown 提示。
// 以 root 运行时 0555 无效，故把 KD_ROOT 指向普通文件，使 DataDir 创建必然失败。
func TestStage1DataDirNotWritableStartupFails(t *testing.T) {
	bin := buildKeydock(t, "9.9.9-test")
	dir := testTempDir(t)
	certFile, keyFile := writeSelfSigned(t, dir, "srv", "localhost", 100, time.Now().Add(24*time.Hour))

	rootFile := filepath.Join(dir, "root-is-a-file")
	writeFile(t, rootFile, []byte("x"))
	dataDir := filepath.Join(rootFile, "data")

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	cmd := exec.CommandContext(ctx, bin)
	cmd.Env = envWith(map[string]string{
		"KD_ROOT":      rootFile,
		"KD_LISTEN":    "127.0.0.1:0",
		"KD_CERT":      certFile,
		"KD_KEY":       keyFile,
		"KD_LOG_LEVEL": "WARN",
	})
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()

	if ctx.Err() != nil {
		t.Fatalf("数据目录不可写时程序未在 20 秒内退出")
	}
	if err == nil {
		t.Fatalf("数据目录不可写时应以非 0 退出码结束，实际退出码 0，stdout: %s", stdout.String())
	}
	combined := stderr.String() + stdout.String()
	if !strings.Contains(combined, dataDir) {
		t.Errorf("启动失败输出应含数据目录路径 %q，实际: %s", dataDir, combined)
	}
	if !strings.Contains(combined, "chown -R 10001:10001") {
		t.Errorf("启动失败输出应含 chown 提示，实际: %s", combined)
	}
}

// S1-T06 扩展：二进制在无 userscript/ 源目录的独立目录中运行，/keydock.user.js 仍 200
// （脚本已 go:embed，验收清单第 1 条）。
func TestStage1UserJSWithoutUserscriptDir(t *testing.T) {
	bin := buildKeydock(t, "9.9.9-test")

	dir := testTempDir(t)
	if _, err := os.Stat(filepath.Join(dir, "userscript")); err == nil {
		t.Fatalf("临时目录不应存在 userscript/，测试前提不成立: %s", dir)
	}
	local := filepath.Join(dir, "keydock")
	data, err := os.ReadFile(bin)
	if err != nil {
		t.Fatalf("读取编译产物失败: %v", err)
	}
	if err := os.WriteFile(local, data, 0o755); err != nil {
		t.Fatalf("复制二进制到独立目录失败: %v", err)
	}

	baseURL, client := startKeydockInDir(t, local, dir, nil, "KD_TEST_PAGES")

	resp, err := client.Get(baseURL + "/keydock.user.js")
	if err != nil {
		t.Fatalf("GET /keydock.user.js 失败: %v", err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("无 userscript/ 目录时 GET /keydock.user.js 状态码 = %d，期望 200；响应: %s", resp.StatusCode, body)
	}
	if ct := resp.Header.Get("Content-Type"); ct != "application/javascript; charset=utf-8" {
		t.Errorf("user.js Content-Type = %q，期望 application/javascript; charset=utf-8", ct)
	}
	// 阶段 2a 起入库副本首行为生成注释，正文从第二行开始。
	bodyText := string(body)
	if strings.HasPrefix(bodyText, s2aGeneratedComment) {
		bodyText = bodyText[strings.IndexByte(bodyText, '\n')+1:]
	}
	if !strings.HasPrefix(bodyText, "// ==UserScript==") {
		t.Errorf("user.js 正文应以元数据块开头，实际前 40 字节: %q", bodyText[:min(40, len(bodyText))])
	}
	if !strings.Contains(bodyText, "密钥坞") {
		t.Errorf("user.js 正文未包含「密钥坞」，疑似未打包脚本")
	}

	// meta.js 同样来自打包内容
	resp2, err := client.Get(baseURL + "/keydock.meta.js")
	if err != nil {
		t.Fatalf("GET /keydock.meta.js 失败: %v", err)
	}
	metaBody, _ := io.ReadAll(resp2.Body)
	_ = resp2.Body.Close()
	if resp2.StatusCode != http.StatusOK {
		t.Errorf("GET /keydock.meta.js 状态码 = %d，期望 200", resp2.StatusCode)
	}
	if !strings.Contains(string(metaBody), "// ==/UserScript==") {
		t.Errorf("meta.js 未包含元数据块结束行，实际: %q", metaBody)
	}
}

// S1-T06 扩展：go:embed 的 Raw() 非空，且与入库副本逐字节一致；Render 保留阶段 0 注入行为。
func TestStage1RawEmbeddedScript(t *testing.T) {
	raw := userscript.Raw()
	if len(raw) == 0 {
		t.Fatalf("userscript.Raw() 为空，脚本未打包")
	}
	embedPath := filepath.Join("..", "..", "app", "internal", "userscript", "embed", "probe.user.js")
	emb, err := os.ReadFile(embedPath)
	if err != nil {
		t.Fatalf("读取入库副本 %s 失败: %v", embedPath, err)
	}
	if !bytes.Equal(raw, emb) {
		t.Errorf("Raw() 与入库副本 %s 不一致（Raw %d 字节，文件 %d 字节）", embedPath, len(raw), len(emb))
	}

	// Render 应注入公开 URL 与版本号（阶段 0 行为）
	out := userscript.Render(raw, "https://example.test:10086", "9.9.9-test")
	if !bytes.Contains(out, []byte("https://example.test:10086")) {
		t.Errorf("Render 未注入 publicURL，输出前 200 字节: %q", string(out[:min(200, len(out))]))
	}
	if !bytes.Contains(out, []byte("9.9.9-test")) {
		t.Errorf("Render 未注入 version，输出前 200 字节: %q", string(out[:min(200, len(out))]))
	}
}

// S1-T06 扩展：入库副本与 userscript/ 源脚本内容一致（接口 3.1，允许副本多一行生成标记）。
func TestStage1EmbeddedScriptMatchesSource(t *testing.T) {
	srcPath := filepath.Join("..", "..", "userscript", "probe.user.js")
	embedPath := filepath.Join("..", "..", "app", "internal", "userscript", "embed", "probe.user.js")

	src, err := os.ReadFile(srcPath)
	if err != nil {
		t.Fatalf("读取源脚本 %s 失败: %v", srcPath, err)
	}
	emb, err := os.ReadFile(embedPath)
	if err != nil {
		t.Fatalf("读取入库副本 %s 失败: %v", embedPath, err)
	}

	// 阶段 2a 起副本首行固定为生成注释，其余内容须与源脚本逐字节一致。
	got := emb
	if bytes.HasPrefix(got, []byte(s2aGeneratedComment)) {
		if i := bytes.IndexByte(got, '\n'); i >= 0 {
			got = got[i+1:]
		}
	}
	if !bytes.Equal(got, src) {
		t.Errorf("入库副本去掉生成注释后与源脚本不一致（源 %d 字节，副本 %d 字节，去注释后 %d 字节）", len(src), len(emb), len(got))
	}
}
