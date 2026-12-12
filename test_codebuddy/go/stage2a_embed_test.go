package blackbox

// 阶段 2a 嵌入副本一致性测试（S2a-T07）：
// app/internal/userscript/embed/probe.user.js 首行应为生成注释，其余内容与 userscript/probe.user.js 完全一致。

import (
	"bytes"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"keydock/internal/userscript"
)

const s2aGeneratedComment = "// 由 scripts/gen_userscript.sh 生成，勿手改；源文件 userscript/probe.user.js"

// repoRoot 由当前测试文件位置向上回推项目根目录。
func repoRoot(t *testing.T) string {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatalf("无法定位测试文件路径")
	}
	return filepath.Clean(filepath.Join(filepath.Dir(file), "..", ".."))
}

// S2a-T07 首行注释 + 其余内容与源文件一致；Raw() 与 embed 文件一致。
func TestS2aT07EmbedCopy(t *testing.T) {
	root := repoRoot(t)
	srcPath := filepath.Join(root, "userscript", "probe.user.js")
	embedPath := filepath.Join(root, "app", "internal", "userscript", "embed", "probe.user.js")

	src, err := os.ReadFile(srcPath)
	if err != nil {
		t.Fatalf("读取源文件失败: %v", err)
	}
	embed, err := os.ReadFile(embedPath)
	if err != nil {
		t.Fatalf("读取 embed 副本失败: %v", err)
	}

	firstNL := bytes.IndexByte(embed, '\n')
	if firstNL < 0 {
		t.Fatalf("embed 副本没有换行，首行注释缺失")
	}
	firstLine := string(embed[:firstNL])
	if firstLine != s2aGeneratedComment {
		t.Errorf("embed 首行注释不符:\n  实际: %q\n  期望: %q", firstLine, s2aGeneratedComment)
	}

	body := embed[firstNL+1:]
	if !bytes.Equal(body, src) {
		t.Errorf("embed 副本首行之后的内容与源文件不一致（embed 正文 %d 字节，源 %d 字节）", len(body), len(src))
	}

	raw := userscript.Raw()
	if len(raw) == 0 {
		t.Fatalf("userscript.Raw() 为空")
	}
	if !bytes.Equal(raw, embed) {
		t.Errorf("userscript.Raw() 与 embed 文件内容不一致（raw %d 字节，embed %d 字节）", len(raw), len(embed))
	}

	rawFirst := raw
	if i := bytes.IndexByte(raw, '\n'); i >= 0 {
		rawFirst = raw[:i]
	}
	if strings.TrimSpace(string(rawFirst)) != s2aGeneratedComment {
		t.Errorf("Raw() 首行不是生成注释: %q", rawFirst)
	}
}
