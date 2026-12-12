// 从 /api/v1/status 读取版本号并显示「v<版本> by Mr lin」。
(function () {
  var el = document.getElementById('version');
  if (!el) return;
  fetch('/api/v1/status', { cache: 'no-store' })
    .then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    })
    .then(function (data) {
      el.textContent = 'v' + data.version + ' by Mr lin';
    })
    .catch(function () {
      el.textContent = '无法读取版本';
    });
})();
