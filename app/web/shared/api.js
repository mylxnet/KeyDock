/**
 * 密钥坞 KeyDock · API 客户端 shared/api.js
 *
 * 同一份文件供管理后台（<script>）与油猴脚本（构建时拼接）使用；
 * Node 18+ 可用 require() 加载，测试时注入假 fetch。
 *
 * 设计约定：
 *   - 不访问 document / window.localStorage；令牌读写、fetch 全部由调用方注入。
 *   - 所有错误统一为 KDApiError（err.name === 'KDApiError'）。
 *   - 网络失败与超时：status=0、code='NETWORK'。
 */
(function (root) {
  'use strict';

  var DAY_MS = 24 * 60 * 60 * 1000;
  var DEFAULT_TIMEOUT = 15000;

  // 把 ArrayBuffer / TypedArray 统一成 ArrayBuffer，供 rawBody 直接作为请求体。
  function toArrayBuffer(value) {
    if (value instanceof ArrayBuffer) return value;
    if (ArrayBuffer.isView(value)) {
      // 部分实现要求 ArrayBuffer 视图，这里复制出独立缓冲区，避免共享底层内存。
      return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
    }
    return value;
  }

  // 构造统一的 API 错误对象。
  function apiError(status, code, message, retryAfter) {
    var err = new Error(message || code || '请求失败');
    err.name = 'KDApiError';
    err.status = status;
    err.code = code || ('HTTP_' + status);
    if (retryAfter !== undefined && retryAfter !== null) {
      err.retryAfter = retryAfter;
    }
    return err;
  }

  /**
   * 创建 API 客户端。
   * @param {Object} opts {baseURL, deviceId, fetch, getToken, setToken, onUnauthorized}
   */
  function create(opts) {
    opts = opts || {};
    var baseURL = typeof opts.baseURL === 'string' ? opts.baseURL : '';
    var deviceId = typeof opts.deviceId === 'string' ? opts.deviceId : '';
    var fetchFn = opts.fetch;
    if (!fetchFn && typeof root.fetch === 'function') {
      fetchFn = root.fetch.bind(root);
    }
    if (typeof fetchFn !== 'function') {
      throw new Error('KDApi: 缺少 fetch 注入');
    }
    var getToken = typeof opts.getToken === 'function' ? opts.getToken : function () { return ''; };
    var setToken = typeof opts.setToken === 'function' ? opts.setToken : function () {};
    var onUnauthorized = typeof opts.onUnauthorized === 'function' ? opts.onUnauthorized : null;
    // 默认超时可由调用方覆盖：油猴脚本用 5 秒判离线（DESIGN 6.5）。
    var defaultTimeout = typeof opts.timeout === 'number' ? opts.timeout : DEFAULT_TIMEOUT;

    // 令牌到期时间（毫秒），从 token 类响应中的 expiresAt 记录。
    var expiresAt = 0;
    // 同一时刻只允许一次静默续签。
    var refreshing = null;

    var AbortCtl = root.AbortController ||
      (typeof AbortController !== 'undefined' ? AbortController : null);

    // 拼接完整 URL；baseURL 为空表示同源；逻辑路径统一挂到 /api/v1 下。
    function fullURL(path) {
      if (/^https?:\/\//i.test(path)) return path;
      var base = baseURL.replace(/\/+$/, '');
      var p = path.charAt(0) === '/' ? path : '/' + path;
      if (p === '/api/v1' || p.indexOf('/api/v1/') === 0) return base + p;
      return base + '/api/v1' + p;
    }

    // 发起一次请求（内部方法）。
    async function request(method, path, body, o) {
      o = o || {};
      var auth = o.auth !== false;
      var raw = !!o.raw;
      var timeout = typeof o.timeout === 'number' ? o.timeout : defaultTimeout;
      // rawBody 与 JSON body 互斥；同时给出时以 rawBody 为准。
      var hasRawBody = o.rawBody !== undefined && o.rawBody !== null;

      var headers = {
        'X-KD-Device': deviceId,
        'Content-Type': hasRawBody ? 'application/octet-stream' : 'application/json'
      };
      var token = getToken();
      if (auth && token) {
        headers.Authorization = 'Bearer ' + token;
      }

      var init = { method: method, headers: headers, cache: 'no-store' };
      if (hasRawBody) {
        // 直接使用原始字节，不做 JSON.stringify。
        init.body = toArrayBuffer(o.rawBody);
      } else if (body !== undefined && body !== null) {
        init.body = typeof body === 'string' ? body : JSON.stringify(body);
      }

      var controller = null;
      var timer = null;
      var timeoutPromise = null;
      if (timeout > 0) {
        if (AbortCtl) {
          controller = new AbortCtl();
          init.signal = controller.signal;
        }
        timeoutPromise = new Promise(function (_, reject) {
          timer = setTimeout(function () {
            if (controller) {
              try { controller.abort(); } catch (e) { /* 忽略 */ }
            }
            reject(apiError(0, 'NETWORK', '请求超时'));
          }, timeout);
        });
      }

      var res;
      try {
        var pending = fetchFn(fullURL(path), init);
        res = timeoutPromise ? await Promise.race([pending, timeoutPromise]) : await pending;
      } catch (e) {
        if (e && e.name === 'KDApiError') throw e;
        throw apiError(0, 'NETWORK', '无法连接服务端');
      } finally {
        if (timer) clearTimeout(timer);
      }

      var status = res.status;

      // 204 无响应体。
      if (status === 204) {
        await maybeRefresh(path, auth);
        return null;
      }

      if (!res.ok) {
        var data = null;
        try {
          var errText = await res.text();
          data = errText ? JSON.parse(errText) : null;
        } catch (e) {
          data = null;
        }
        var errObj = data && data.error ? data.error : null;
        var code = (errObj && errObj.code) ? errObj.code : ('HTTP_' + status);
        var message = (errObj && errObj.message) ? errObj.message : (res.statusText || code);
        var retryAfter = errObj && errObj.retryAfter !== undefined
          ? errObj.retryAfter
          : (data && data.retryAfter !== undefined ? data.retryAfter : undefined);
        if (status === 401 && auth && getToken() && onUnauthorized) {
          try { onUnauthorized(); } catch (e) { /* 回调异常不影响原错误 */ }
        }
        throw apiError(status, code, message, retryAfter);
      }

      if (raw) {
        var buf = await res.arrayBuffer();
        await maybeRefresh(path, auth);
        return buf;
      }

      var text = await res.text();
      var parsed = null;
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch (e) {
          throw apiError(status, 'BAD_JSON', '响应不是合法 JSON');
        }
      }

      // init/login/recover/token refresh 均返回 {token, expiresAt}。
      if (parsed && typeof parsed === 'object' &&
          typeof parsed.token === 'string' && parsed.token) {
        setToken(parsed.token);
        if (typeof parsed.expiresAt === 'number') {
          expiresAt = parsed.expiresAt;
        }
      }

      await maybeRefresh(path, auth);
      return parsed;
    }

    // 令牌剩余有效期不足 24 小时时，静默续签一次。
    async function maybeRefresh(path, auth) {
      if (!auth || path === '/token/refresh') return;
      if (!expiresAt) return;
      if (Date.now() < expiresAt - DAY_MS) return;
      if (!getToken()) return;
      if (!refreshing) {
        refreshing = request('POST', '/token/refresh', undefined, {
          auth: true, timeout: defaultTimeout
        }).catch(function () {
          // 静默续签失败不影响业务请求；401 时由 onUnauthorized 处理。
          return null;
        }).then(function (v) {
          refreshing = null;
          return v;
        });
      }
      await refreshing;
    }

    return {
      call: function (method, path, body, options) {
        return request(method, path, body, options || {});
      },
      // 供逻辑模块清空/读取令牌（vault.lock 使用）；不改变 call 的签名。
      getToken: getToken,
      setToken: setToken
    };
  }

  var api = { create: create, KDApiError: apiError };
  root.KDApi = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
