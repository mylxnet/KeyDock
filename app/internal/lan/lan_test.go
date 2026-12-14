package lan

import (
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestIsPrivateHost(t *testing.T) {
	cases := []struct {
		host string
		want bool
	}{
		{"192.168.1.10:10086", true},
		{"192.168.1.10", true},
		{"10.0.0.5", true},
		{"172.16.0.1", true},
		{"172.31.255.254", true},
		{"127.0.0.1", true},
		{"[::1]:10086", true},
		{"172.32.0.1", false},   // 超出 172.16/12
		{"172.15.0.1", false},   // 低于 172.16/12
		{"8.8.8.8", false},
		{"203.0.113.9:443", false},
		{"nas.example.com", false},
		{"", false},
	}
	for _, c := range cases {
		if got := IsPrivateHost(c.host); got != c.want {
			t.Fatalf("IsPrivateHost(%q) = %v, want %v", c.host, got, c.want)
		}
	}
}

func TestIsPrivateIP(t *testing.T) {
	if IsPrivateIP(nil) {
		t.Fatal("nil IP 不应判定为私网")
	}
	if !IsPrivateIP(net.ParseIP("192.168.0.1")) {
		t.Fatal("192.168.0.1 应判定为私网")
	}
	if IsPrivateIP(net.ParseIP("fd00::1")) {
		t.Fatal("IPv6 非回环地址不纳入内网通道")
	}
}

// TestSourceIsPrivate 校验来源判定只看 RemoteAddr，不信任 X-Forwarded-For。
func TestSourceIsPrivate(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "http://nas.example.com/", nil)
	req.RemoteAddr = "192.168.1.50:51234"
	req.Header.Set("X-Forwarded-For", "203.0.113.9")
	if !SourceIsPrivate(req) {
		t.Fatal("私网 RemoteAddr 应判定为私网（XFF 不影响）")
	}

	req = httptest.NewRequest(http.MethodGet, "http://nas.example.com/", nil)
	req.RemoteAddr = "203.0.113.9:51234"
	req.Header.Set("X-Forwarded-For", "192.168.1.50")
	if SourceIsPrivate(req) {
		t.Fatal("公网 RemoteAddr 不应被 XFF 伪造成私网")
	}

	if SourceIsPrivate(nil) {
		t.Fatal("nil 请求应返回 false")
	}
}

// TestGuard 校验内网监听护栏：公网来源 403，私网来源放行。
func TestGuard(t *testing.T) {
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	})
	h := Guard(next)

	req := httptest.NewRequest(http.MethodGet, "http://192.168.1.10:10086/", nil)
	req.RemoteAddr = "203.0.113.9:51234"
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("公网来源 = %d, want 403", rec.Code)
	}

	req = httptest.NewRequest(http.MethodGet, "http://192.168.1.10:10086/", nil)
	req.RemoteAddr = "192.168.1.50:51234"
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || rec.Body.String() != "ok" {
		t.Fatalf("私网来源 = %d %q, want 200 ok", rec.Code, rec.Body.String())
	}
}

func TestListenPort(t *testing.T) {
	cases := map[string]string{
		":10086":        "10086",
		"0.0.0.0:10086": "10086",
		"192.168.1.10":  "",
		"":              "",
	}
	for in, want := range cases {
		if got := ListenPort(in); got != want {
			t.Fatalf("ListenPort(%q) = %q, want %q", in, got, want)
		}
	}
}

// TestDetectBaseURL 校验内网访问地址探测：写死的私网地址优先，其余情况给出 http 地址或空串。
func TestDetectBaseURL(t *testing.T) {
	if got := DetectBaseURL("192.168.1.10:10086"); got != "http://192.168.1.10:10086" {
		t.Fatalf("写死私网地址 = %q", got)
	}
	if got := DetectBaseURL("203.0.113.9:10086"); got != "" {
		t.Fatalf("公网地址不应探测出内网地址，实际 %q", got)
	}
	if got := DetectBaseURL(":10086"); got != "" && !isHTTPURL(got) {
		t.Fatalf("探测结果应为 http 地址，实际 %q", got)
	}
	if got := DetectBaseURL(""); got != "" {
		t.Fatalf("空监听地址应返回空串，实际 %q", got)
	}
}

func isHTTPURL(s string) bool {
	return len(s) > 7 && s[:7] == "http://"
}
