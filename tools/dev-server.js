// Static server for previewing the windows in a normal browser (uses the in-memory mock).
const http = require('http');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.vrm': 'model/gltf-binary' };
http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') { res.writeHead(302, { Location: '/renderer/tracker/index.html' }); return res.end(); }
  if (p === '/__mock/actions.js') {
    const code = fs.readFileSync(path.join(root, 'main', 'actions.js'), 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    return res.end('window.__ttActionsFactory = function (require, module, exports) {\n' + code + '\n};');
  }
  const file = path.normalize(path.join(root, p));
  if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(Number(process.env.PORT) || 5180, '127.0.0.1', function () { console.log('Preview on http://127.0.0.1:' + this.address().port); });
