// Package lan 负责内网通道的来源判定与访问护栏。
//
// 内网通道是一个独立的 HTTP 监听（DESIGN 17.1）：只允许 RFC1918 私网与回环
// 地址访问，其余来源一律 403；来源地址只取 TCP 连接的 RemoteAddr，
// 不信任任何 X-Forwarded-For / X-Real-IP 头，避免被反向代理改写。
package lan

import (
	"net"
	"net/http"
	"strings"
)

// IsPrivateHost 判断 host（可带端口，如 "192.168.1.10:10086"）是否为私网或回环地址。
func IsPrivateHost(host string) bool {
	if host == "" {
		return false
	}
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	host = strings.Trim(host, "[]")
	ip := net.ParseIP(host)
	if ip == nil {
		return false
	}
	return IsPrivateIP(ip)
}

// IsPrivateIP 判断 IP 是否属于 RFC1918 私网段或回环地址。
func IsPrivateIP(ip net.IP) bool {
	if ip == nil {
		return false
	}
	if ip.IsLoopback() {
		return true
	}
	v4 := ip.To4()
	if v4 == nil {
		return false
	}
	switch {
	case v4[0] == 10:
		return true
	case v4[0] == 172 && v4[1] >= 16 && v4[1] <= 31:
		return true
	case v4[0] == 192 && v4[1] == 168:
		return true
	}
	return false
}

// SourceIsPrivate 判断请求来源是否为私网地址（只看 RemoteAddr）。
func SourceIsPrivate(r *http.Request) bool {
	if r == nil {
		return false
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	ip := net.ParseIP(strings.Trim(host, "[]"))
	if ip == nil {
		return false
	}
	return IsPrivateIP(ip)
}

// Guard 包装处理器：非私网来源直接 403，其余交给 next。
func Guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !SourceIsPrivate(r) {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte("403 内网通道只允许局域网地址访问\n"))
			return
		}
		next.ServeHTTP(w, r)
	})
}

// ListenPort 从监听地址（如 ":10086"、"0.0.0.0:10086"）中取出端口，取不到返回空串。
func ListenPort(listen string) string {
	if listen == "" {
		return ""
	}
	if _, port, err := net.SplitHostPort(listen); err == nil {
		return port
	}
	if strings.HasPrefix(listen, ":") {
		return strings.TrimPrefix(listen, ":")
	}
	return ""
}

// DetectBaseURL 猜测内网访问地址：优先取监听地址里写死的私网 IP，
// 否则遍历本机网卡找第一个私网 IPv4，拼成 http://<ip>:<port>。
// 找不到可用地址时返回空串（前端据此提示「请用内网 IP 打开本页」）。
func DetectBaseURL(listen string) string {
	port := ListenPort(listen)
	if port == "" {
		return ""
	}
	if host, _, err := net.SplitHostPort(listen); err == nil && host != "" && host != "0.0.0.0" && host != "::" {
		if IsPrivateHost(host) {
			return "http://" + net.JoinHostPort(host, port)
		}
		return ""
	}

	addrs, err := net.InterfaceAddrs()
	if err != nil {
		return ""
	}
	for _, a := range addrs {
		var ip net.IP
		switch v := a.(type) {
		case *net.IPNet:
			ip = v.IP
		case *net.IPAddr:
			ip = v.IP
		}
		if ip == nil || !IsPrivateIP(ip) || ip.IsLoopback() {
			continue
		}
		if ip.To4() == nil {
			continue
		}
		return "http://" + net.JoinHostPort(ip.String(), port)
	}
	return ""
}
