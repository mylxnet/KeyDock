/**
 * 密钥坞 KeyDock · 公共后缀识别 psl.js
 *
 * 提供一个精简版公共后缀表与 baseDomain(host)：
 *   - 浏览器脚本可直接 <script> 加载，得到 window.KDPsl；
 *   - 油猴脚本构建时拼接；
 *   - Node 18+ 通过 require() 使用。
 *
 * 后缀表来源：Mozilla Public Suffix List（https://publicsuffix.org/）精简，
 * 原数据以 MPL-2.0 许可发布（https://mozilla.org/MPL/2.0/）。
 * 仅保留本项目需要用到的通用顶级域、常见国家和地区二级后缀、中国省级后缀与常见托管域名。
 */
(function (root) {
  'use strict';

  // 内置公共后缀（只读）。为此处的“后缀”本身也是可注册域名，
  // 例如 com.cn 的主域名就是 com.cn，而 a.com.cn 的主域名是 a.com.cn。
  var SUFFIXES = [
    // 通用顶级域
    'com', 'net', 'org', 'info', 'biz', 'xyz', 'top', 'io', 'dev', 'app',
    'cn', 'edu', 'gov', 'mil', 'int', 'arpa', 'name', 'pro', 'mobi', 'asia',
    'online', 'site', 'store', 'tech', 'cloud', 'ai', 'me', 'tv', 'cc', 'ws',
    'vip', 'club', 'shop', 'space', 'website', 'live', 'life', 'world', 'today',
    'news', 'blog', 'link', 'click', 'run', 'fun', 'icu', 'lol', 'love', 'work',
    'art', 'design', 'email', 'group', 'team', 'digital', 'media', 'agency',
    'studio', 'network', 'systems', 'solutions', 'services', 'software', 'codes',
    'page', 'wiki', 'host', 'global', 'zone', 'center', 'company', 'finance',
    'bank', 'insurance', 'capital', 'money', 'exchange', 'market', 'trading',
    'properties', 'estate', 'rentals', 'casa', 'land', 'farm', 'garden', 'city',
    'town', 'house', 'homes', 'expert', 'guru', 'ninja', 'rocks', 'cool', 'best',
    'plus', 'one', 'now', 'press', 'review', 'reviews', 'science', 'education',
    'school', 'academy', 'university', 'college', 'institute', 'foundation',
    'charity', 'care', 'health', 'clinic', 'hospital', 'doctor', 'dental',
    'pharmacy', 'fitness', 'gym', 'yoga', 'travel', 'tours', 'hotel', 'hotels',
    'restaurant', 'cafe', 'bar', 'pub', 'beer', 'wine', 'food', 'kitchen',
    'recipes', 'menu', 'catering', 'coffee', 'tea', 'organic', 'green', 'eco',
    'energy', 'solar', 'power', 'engineering', 'construction', 'builders',
    'contractors', 'plumbing', 'electrician', 'cleaning', 'repair', 'glass',
    'furniture', 'lighting', 'paint', 'tools', 'equipment', 'supply', 'supplies',
    'parts', 'auto', 'cars', 'motorcycle', 'bike', 'boats', 'yachts', 'flights',
    'taxi', 'limo', 'rent', 'realtor', 'realty', 'flowers', 'gifts', 'jewelry',
    'watches', 'shoes', 'clothing', 'fashion', 'beauty', 'hair', 'skin',
    'makeup', 'perfume', 'toys', 'games', 'play', 'sports', 'soccer',
    'basketball', 'tennis', 'golf', 'fishing', 'hockey', 'cricket', 'rugby',
    'racing', 'dance', 'music', 'band', 'video', 'photo', 'photography',
    'graphics', 'gallery', 'museum', 'theater', 'theatre', 'cinema', 'movie',
    'film', 'radio', 'book', 'books', 'library', 'courses', 'training',
    'degree', 'math', 'physics', 'chemistry', 'biology', 'medicine', 'credit',
    'loans', 'mortgage', 'tax', 'accounting', 'legal', 'lawyer', 'attorney',
    'law', 'police', 'fire', 'security', 'protection', 'alarm', 'locksmith',
    'moving', 'storage', 'shipping', 'logistics', 'delivery', 'courier',
    'express', 'transport', 'truck', 'freight', 'cargo', 'export', 'import',
    'trade', 'business', 'enterprise', 'industries', 'industrial',
    'manufacturing', 'factory', 'consulting', 'management', 'marketing',
    'advertising', 'productions', 'communications', 'support', 'help', 'guide',
    'tips', 'deals', 'sale', 'market', 'mall', 'outlet', 'discount', 'coupon',
    'free', 'cheap',

    // 中国：类别域与 34 个省级后缀
    'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'ac.cn',
    'bj.cn', 'tj.cn', 'he.cn', 'sx.cn', 'nm.cn', 'ln.cn', 'jl.cn', 'hl.cn',
    'sh.cn', 'js.cn', 'zj.cn', 'ah.cn', 'fj.cn', 'jx.cn', 'sd.cn', 'ha.cn',
    'hb.cn', 'hn.cn', 'gd.cn', 'gx.cn', 'hi.cn', 'cq.cn', 'sc.cn', 'gz.cn',
    'yn.cn', 'xz.cn', 'sn.cn', 'gs.cn', 'qh.cn', 'nx.cn', 'xj.cn',
    'tw.cn', 'hk.cn', 'mo.cn',

    // 常见国家和地区二级后缀
    'com.hk', 'net.hk', 'org.hk', 'edu.hk', 'gov.hk',
    'com.mo', 'com.tw', 'org.tw', 'net.tw', 'edu.tw', 'gov.tw',
    'co.jp', 'or.jp', 'ne.jp', 'ac.jp', 'go.jp',
    'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk',
    'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
    'co.nz', 'net.nz', 'org.nz', 'ac.nz',
    'co.kr', 'or.kr', 'ne.kr', 'go.kr',
    'com.sg', 'net.sg', 'org.sg', 'edu.sg', 'gov.sg',
    'com.my', 'com.ph', 'com.vn', 'co.id', 'co.th', 'com.pk', 'com.bd',
    'com.np', 'com.lk', 'com.sa', 'com.ae', 'com.eg', 'co.za', 'co.il',
    'com.br', 'com.mx', 'com.ar', 'com.tr', 'com.ua', 'com.pl', 'co.in',
    'net.in', 'org.in', 'gen.in', 'firm.in', 'ind.in',

    // 常见托管/云平台域名（按需把整个二级域视作后缀）
    'github.io', 'gitee.io', 'gitlab.io', 'vercel.app', 'netlify.app',
    'pages.dev', 'workers.dev', 'herokuapp.com', 'firebaseapp.com',
    'web.app', 'appspot.com', 'azurewebsites.net', 'blogspot.com'
  ];

  Object.freeze(SUFFIXES);
  var SUFFIX_SET = Object.create(null);
  for (var i = 0; i < SUFFIXES.length; i++) SUFFIX_SET[SUFFIXES[i]] = true;

  // 构造统一错误对象。
  function kdError(code, message) {
    var err = new Error(message || code);
    err.name = 'KDError';
    err.code = code;
    return err;
  }

  // 严格校验 IPv4：四段十进制，每段 0-255。
  function isIPv4(s) {
    var parts = s.split('.');
    if (parts.length !== 4) return false;
    for (var i = 0; i < 4; i++) {
      if (!/^\d{1,3}$/.test(parts[i])) return false;
      var n = Number(parts[i]);
      if (n > 255) return false;
    }
    return true;
  }

  // 校验 IPv6：支持压缩写法 ::，不支持内嵌 IPv4 与 zone id。
  function isIPv6(s) {
    s = s.toLowerCase();
    if (s.indexOf(':') < 0) return false;
    if (s.indexOf('%') >= 0) return false;
    if (s.indexOf(':::') >= 0) return false;

    var parts = s.split('::');
    if (parts.length > 2) return false;
    var left = parts[0] === '' ? [] : parts[0].split(':');
    var right = parts.length === 2 ? (parts[1] === '' ? [] : parts[1].split(':')) : [];
    var total = left.length + right.length;

    var all = left.concat(right);
    for (var i = 0; i < all.length; i++) {
      if (!/^[0-9a-f]{1,4}$/.test(all[i])) return false;
    }
    if (parts.length === 2) {
      // 有 :: 时至少压缩一组，总组数不得超过 7。
      return total <= 7;
    }
    return total === 8;
  }

  function isIP(host) {
    if (typeof host !== 'string') return false;
    var s = host.trim();
    if (s.charAt(0) === '[' && s.charAt(s.length - 1) === ']') s = s.slice(1, -1);
    return isIPv4(s) || isIPv6(s);
  }

  // 去掉端口：支持 host:port 与 [ipv6]:port；裸 IPv6 不当作端口处理。
  function stripPort(host) {
    if (host.charAt(0) === '[') {
      var end = host.indexOf(']');
      if (end < 0) throw kdError('BAD_HOST', 'IPv6 方括号不完整');
      var inner = host.slice(1, end);
      var rest = host.slice(end + 1);
      if (rest !== '' && !/^:\d{1,5}$/.test(rest)) {
        throw kdError('BAD_HOST', '主机名端口非法');
      }
      return inner;
    }
    if (isIPv6(host)) return host;
    var idx = host.lastIndexOf(':');
    if (idx >= 0) {
      var port = host.slice(idx + 1);
      var head = host.slice(0, idx);
      if (/^\d{1,5}$/.test(port) && head.indexOf(':') < 0) return head;
    }
    return host;
  }

  // 取主域名：去端口、转小写、去结尾点；IP/单标签主机名原样返回；其余取「后缀 + 1 级」。
  function baseDomain(host) {
    if (typeof host !== 'string') throw kdError('BAD_HOST', '主机名必须为字符串');
    var s = host.trim().toLowerCase();
    if (s === '') throw kdError('BAD_HOST', '主机名不能为空');

    s = stripPort(s);
    // 去掉一个结尾的点（FQDN 写法）。
    if (s.length > 1 && s.charAt(s.length - 1) === '.') s = s.slice(0, -1);
    if (s === '') throw kdError('BAD_HOST', '主机名不能为空');

    // IP 与单标签主机名（localhost、nas 等）原样返回。
    if (isIP(s)) return s;
    if (s.indexOf('.') < 0) return s;

    // 本身是公共后缀时直接返回（如 com.cn）。
    if (SUFFIX_SET[s]) return s;

    var labels = s.split('.');
    // 从最短后缀开始匹配，得到可注册后缀后返回「后缀 + 1 级」。
    for (var i = 1; i < labels.length; i++) {
      var suffix = labels.slice(i).join('.');
      if (SUFFIX_SET[suffix]) {
        return labels.slice(i - 1).join('.');
      }
    }
    // 未知后缀：保守取最后两段。
    return labels.slice(labels.length - 2).join('.');
  }

  var api = {
    baseDomain: baseDomain,
    isIP: isIP,
    SUFFIXES: SUFFIXES
  };

  root.KDPsl = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
