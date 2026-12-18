/**
 * 密钥坞 KeyDock · 浏览器密码 CSV 导入逻辑 shared/csv.js
 *
 * 同一份文件供管理后台（<script>，得到 window.KDCsv）与 Node 测试（require）使用。
 * 纯逻辑模块：不访问 document / window.localStorage。
 *
 * 兼容的导出格式（按表头列名取字段，不依赖列顺序与大小写）：
 *   - Chromium 系（Chrome / Edge / Brave / Vivaldi / Opera）：name,url,username,password[,note]
 *   - Firefox：url,username,password,httpRealm,formActionOrigin,guid,timeCreated,...
 *   - 密码管理器：Bitwarden（login_uri,login_username,login_password,name,notes,folder,type）、
 *     LastPass（url,username,password,totp,extra,name,grouping）、
 *     KeePassXC（Group,Title,Username,Password,URL,Notes,TOTP）、
 *     1Password / Apple 密码（Title,Url,Username,Password,OTPAuth,Notes）、
 *     Dashlane（username,title,password,note,url,otpSecret）、
 *     NordPass（name,url,username,password,note,folder）、
 *     RoboForm（Url,Name,Login,Password,Note,Folder）。
 *   必需列只有网址、用户名、密码；标题列可缺省（界面用主机名兜底）。
 *   备注、TOTP、分组在当前条目模型里没有落点：识别但不入库，只统计条数供界面提示。
 *   源文件里已损坏的数据（字段含替换字符 U+FFFD，或用户名是科学计数法）单独标 broken：
 *   原始值在更早的环节就已丢失，导入侧无法恢复。
 *
 * 解析规则与 prototype/index.html 的 csvRows / parseCSV 一致：
 *   - 逗号分列；双引号包裹的字段可含逗号、换行；"" 转义为 "；
 *   - 行分隔支持 \r\n、\n、\r；末行无换行符也算一行；
 *   - 所有单元格都为空的行丢弃。
 * 文件内重复键采用 KDPsl.baseDomain(主机名) + 用户名，只保留文件中靠后的一行。
 */
(function (root) {
  'use strict';

  function kdError(code, message) {
    var err = new Error(message || code);
    err.name = 'KDError';
    err.code = code;
    return err;
  }

  // 取主机名；与 js/ui.js 的 hostOf 同一定义（URL 优先，失败退回正则）。
  function hostOf(url) {
    try {
      if (typeof root.URL === 'function') return new root.URL(url).host;
    } catch (e) { /* 继续用正则 */ }
    var m = /^https?:\/\/([^\s/?#]+)/i.exec(String(url || ''));
    return m ? m[1].replace(/^.*@/, '') : String(url || '');
  }

  // 浏览器中 psl.js 先于本文件加载；Node 测试时退回 require。
  function pslModule() {
    if (root.KDPsl) return root.KDPsl;
    if (typeof module !== 'undefined' && module.exports) {
      try { return require('./psl.js'); } catch (e) { return null; }
    }
    return null;
  }

  // 主域名；无法识别时退回原主机名。
  function baseOf(host) {
    var psl = pslModule();
    if (psl && typeof psl.baseDomain === 'function') {
      try { return psl.baseDomain(host); } catch (e) { return host; }
    }
    return host;
  }

  // 端口：默认端口（http 的 80、https 的 443）已被 URL 归一为空串。
  // 与油猴脚本的站点匹配一致——同一主机的不同端口是不同站点。
  function portOf(url) {
    try {
      if (typeof root.URL === 'function') return new root.URL(String(url)).port || '';
    } catch (e) { /* 无效网址按无端口处理 */ }
    return '';
  }

  /**
   * 按 RFC 4180 风格切分 CSV。
   * @param {string} text CSV 全文
   * @returns {Array<Array<string>>} 行数组（已丢弃全空行）
   */
  function csvRows(text) {
    var out = [];
    var row = [];
    var cell = '';
    var quoted = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (quoted) {
        if (ch === '"') {
          if (text.charAt(i + 1) === '"') { cell += '"'; i++; }
          else quoted = false;
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        quoted = true;
      } else if (ch === ',') {
        row.push(cell);
        cell = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text.charAt(i + 1) === '\n') i++;
        row.push(cell);
        out.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
    if (cell || row.length) {
      row.push(cell);
      out.push(row);
    }
    return out.filter(function (r) {
      return r.some(function (x) { return x !== ''; });
    });
  }

  // 各导出格式的列名差异：每个目标字段按顺序取第一个命中的列，全部小写比较。
  var ALIAS = {
    url: ['url', 'login_uri', 'uri', 'website'],
    user: ['username', 'login_username', 'login', 'user'],
    pw: ['password', 'login_password', 'pass'],
    title: ['name', 'title'],
    note: ['notes', 'note', 'extra'],
    totp: ['login_totp', 'totp', 'otpauth', 'otpsecret'],
    folder: ['grouping', 'folder', 'group'],
    type: ['type']
  };

  // 返回第一个命中的列下标；都没命中返回 -1。
  function pickCol(header, names) {
    for (var i = 0; i < names.length; i++) {
      var at = header.indexOf(names[i]);
      if (at >= 0) return at;
    }
    return -1;
  }

  // Bitwarden 的 login_uri 可能是逗号分隔的多个网址，取第一个 http(s) 网址；
  // 单个网址原样返回（网址本身可能含逗号，不能盲目切分）。
  function firstUrl(raw) {
    var s = String(raw === undefined || raw === null ? '' : raw).trim();
    var parts = s.split(/[\s,;]+/);
    if (parts.length > 1) {
      for (var i = 0; i < parts.length; i++) {
        if (/^https?:\/\//i.test(parts[i])) return parts[i];
      }
    }
    return s;
  }

  // 源文件里已经损坏的数据，导入侧无法恢复原值：
  //   - 替换字符 U+FFFD：原始字节在更早的环节被按错误编码解码后，又被存成了 UTF-8；
  //   - 科学计数法的用户名：曾被表格软件按数值保存，15 位以后的精度永久丢失。
  var SCI_USER = /^\d+(\.\d+)?[eE][+-]?\d+$/;

  function isBrokenRecord(v) {
    if (String(v.title).indexOf('\uFFFD') >= 0) return true;
    if (String(v.user).indexOf('\uFFFD') >= 0) return true;
    if (String(v.pw).indexOf('\uFFFD') >= 0) return true;
    return SCI_USER.test(String(v.user).trim());
  }

  /**
   * 解析并分类各浏览器 / 密码管理器导出的密码 CSV。
   * @param {string} text CSV 全文（调用方已去 BOM；本函数也兼容去除）
   * @param {string} fname 文件名，原样放入返回值
   * @param {Array<{url:string,username:string,password:string}>} existing 现有账号
   * @returns {{fname:string, rows:Array<{k:number,title:string,url:string,user:string,pw:string,st:string,act:string,on:boolean}>, dropped:{note:number,totp:number,folder:number}}}
   */
  function parse(text, fname, existing) {
    text = String(text === undefined || text === null ? '' : text);
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);

    var rows = csvRows(text);
    if (!rows.length) {
      // 接口未限定 BAD_FORMAT 的触发场景，这里用于「空文件 / 非 CSV」。
      throw kdError('BAD_FORMAT', '文件为空或不是有效的 CSV 文件');
    }

    var rawHeader = rows.shift();
    var header = rawHeader.map(function (s) {
      return String(s).trim().toLowerCase();
    });
    var ix = {
      n: pickCol(header, ALIAS.title),
      u: pickCol(header, ALIAS.url),
      us: pickCol(header, ALIAS.user),
      p: pickCol(header, ALIAS.pw),
      note: pickCol(header, ALIAS.note),
      totp: pickCol(header, ALIAS.totp),
      folder: pickCol(header, ALIAS.folder),
      t: pickCol(header, ALIAS.type)
    };
    if (ix.u < 0 || ix.us < 0 || ix.p < 0) {
      throw kdError('BAD_HEADER',
        '不是浏览器或密码管理器导出的密码文件：表头需包含网址、用户名、密码三列（列名可为 ' +
        'url / login_uri / Username / login_username / password 等）。当前表头：' +
        rawHeader.map(function (s) { return String(s).trim(); }).join(', '));
    }
    if (rows.length > 10000) {
      throw kdError('TOO_MANY', '超过 10,000 条上限，请分批导入');
    }

    // k 为数据行序号（0 起，表头已移除），供界面 data-k 关联。
    var records = rows.map(function (r, k) {
      return {
        k: k,
        title: ix.n >= 0 ? String(r[ix.n] || '') : '',
        url: ix.u >= 0 ? firstUrl(r[ix.u]) : '',
        user: String(r[ix.us] || ''),
        pw: String(r[ix.p] || ''),
        st: '',
        act: '',
        on: false
      };
    });
    // 条目类型列（Bitwarden：1 登录、2 安全笔记、3 信用卡、4 身份），只用于跳过非登录项。
    var types = rows.map(function (r) {
      return ix.t >= 0 ? String(r[ix.t] || '').trim() : '';
    });

    var existingList = Array.isArray(existing) ? existing : [];
    var seen = Object.create(null);

    // 从后往前扫描：文件内重复时靠前的行标 fdup，靠后的行参与后续比对。
    for (var i = records.length - 1; i >= 0; i--) {
      var v = records[i];
      // 非登录项直接跳过；type 列非数字时按登录项处理，避免误杀其他格式。
      if (/^\d+$/.test(types[i]) && types[i] !== '1') {
        v.st = 'skip';
        continue;
      }
      // 与 prototype 一致：只有小写 http://、https:// 开头才算有效网址。
      if (!/^https?:\/\//.test(v.url) || !v.pw) {
        v.st = 'bad';
        continue;
      }
      // 源文件已损坏的行直接标出，不参与去重与新旧比对。
      if (isBrokenRecord(v)) {
        v.st = 'broken';
        continue;
      }
      var host = hostOf(v.url);
      var port = portOf(v.url);
      var key = baseOf(host) + (port ? ':' + port : '') + '\n' + v.user;
      if (seen[key]) {
        v.st = 'fdup';
        continue;
      }
      seen[key] = true;

      var ex = null;
      for (var j = 0; j < existingList.length; j++) {
        var it = existingList[j] || {};
        if (hostOf(it.url) === host && portOf(it.url) === port &&
            String(it.username === undefined ? '' : it.username) === v.user) {
          ex = it;
          break;
        }
      }
      if (!ex) {
        v.st = 'new';
      } else if (String(ex.password === undefined ? '' : ex.password) === v.pw) {
        v.st = 'same';
      } else {
        v.st = 'dup';
      }
      v.act = 'keep';
    }

    // 备注、TOTP、分组没有对应字段：只统计有多少行带这些数据，供界面提示。
    var dropped = { note: 0, totp: 0, folder: 0 };
    records.forEach(function (r, k) {
      var raw = rows[k] || [];
      if (ix.note >= 0 && String(raw[ix.note] || '').trim()) dropped.note++;
      if (ix.totp >= 0 && String(raw[ix.totp] || '').trim()) dropped.totp++;
      if (ix.folder >= 0 && String(raw[ix.folder] || '').trim()) dropped.folder++;
      r.on = r.st === 'new' || r.st === 'dup';
    });

    return { fname: fname, rows: records, dropped: dropped };
  }

  var KDCsv = { parse: parse };
  root.KDCsv = KDCsv;
  if (typeof module !== 'undefined' && module.exports) module.exports = KDCsv;
})(typeof globalThis !== 'undefined' ? globalThis : this);
