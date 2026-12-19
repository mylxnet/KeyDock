// 从 /api/v1/status 读取版本号并显示「v<版本> by Mr lin」（署名链接项目仓库）。
(function () {
  var el = document.getElementById('version');
  if (!el) return;
  fetch('/api/v1/status', { cache: 'no-store' })
    .then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    })
    .then(function (data) {
      el.innerHTML = 'v' + data.version + ' <a class="author-lnk" href="https://github.com/mylxnet/KeyDock" target="_blank" rel="noopener">by Mr lin</a>';
    })
    .catch(function () {
      el.textContent = '无法读取版本';
    });
})();
