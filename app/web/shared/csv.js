/**
 * 密钥坞 KeyDock · 浏览器密码 CSV 导入逻辑 shared/csv.js
 *
 * 同一份文件供管理后台（<script>，得到 window.KDCsv）与 Node 测试（require）使用。
 * 纯逻辑模块：不访问 document / window.localStorage。
 *
 * 兼容的导出格式（按表头列名取字段，不依赖列顺序）：
 *   - Chromium 系（Chrome / Edge / Brave / Vivaldi / Opera）：name,url,username,password[,note]
 *   - Firefox：url,username,password,httpRealm,formActionOrigin,guid,timeCreated,...
 *   必需列只有 url、username、password；name 可缺省（界面用主机名兜底）。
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

  /**
   * 解析并分类浏览器导出的密码 CSV（Chromium 系与 Firefox）。
   * @param {string} text CSV 全文（调用方已去 BOM；本函数也兼容去除）
   * @param {string} fname 文件名，原样放入返回值
   * @param {Array<{url:string,username:string,password:string}>} existing 现有账号
   * @returns {{fname:string, rows:Array<{k:number,title:string,url:string,user:string,pw:string,st:string,act:string,on:boolean}>}}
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
      n: header.indexOf('name'),
      u: header.indexOf('url'),
      us: header.indexOf('username'),
      p: header.indexOf('password')
    };
    if (ix.u < 0 || ix.us < 0 || ix.p < 0) {
      throw kdError('BAD_HEADER',
        '不是浏览器导出的密码文件：表头需包含 url、username、password（name 可选）。当前表头：' +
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
        url: String(r[ix.u] || ''),
        user: String(r[ix.us] || ''),
        pw: String(r[ix.p] || ''),
        st: '',
        act: '',
        on: false
      };
    });

    var existingList = Array.isArray(existing) ? existing : [];
    var seen = Object.create(null);

    // 从后往前扫描：文件内重复时靠前的行标 fdup，靠后的行参与后续比对。
    for (var i = records.length - 1; i >= 0; i--) {
      var v = records[i];
      // 与 prototype 一致：只有小写 http://、https:// 开头才算有效网址。
      if (!/^https?:\/\//.test(v.url) || !v.pw) {
        v.st = 'bad';
        continue;
      }
      var host = hostOf(v.url);
      var key = baseOf(host) + '\n' + v.user;
      if (seen[key]) {
        v.st = 'fdup';
        continue;
      }
      seen[key] = true;

      var ex = null;
      for (var j = 0; j < existingList.length; j++) {
        var it = existingList[j] || {};
        if (hostOf(it.url) === host && String(it.username === undefined ? '' : it.username) === v.user) {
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

    records.forEach(function (r) {
      r.on = r.st === 'new' || r.st === 'dup';
    });

    return { fname: fname, rows: records };
  }

  var KDCsv = { parse: parse };
  root.KDCsv = KDCsv;
  if (typeof module !== 'undefined' && module.exports) module.exports = KDCsv;
})(typeof globalThis !== 'undefined' ? globalThis : this);
