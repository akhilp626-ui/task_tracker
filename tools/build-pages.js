// Builds the personal version of Task Tracker as plain files for GitHub Pages (or any static host).
// Everything runs in the browser and each person's tasks are saved in their own browser.
//   node tools/build-pages.js            -> ./pages
// The GitHub Actions workflow (.github/workflows/pages.yml) runs this and publishes ./pages.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'pages');
fs.rmSync(OUT, { recursive: true, force: true });
const copy = (from, to = from) => fs.cpSync(path.join(ROOT, from), path.join(OUT, to), { recursive: true });
const write = (to, text) => {
  fs.mkdirSync(path.dirname(path.join(OUT, to)), { recursive: true });
  fs.writeFileSync(path.join(OUT, to), text);
};
const edit = (file, fn) => write(file, fn(fs.readFileSync(path.join(OUT, file), 'utf8')));

copy('renderer');
copy('assets');
copy('node_modules/three/build');
copy('node_modules/three/examples/jsm');
copy('node_modules/@pixiv/three-vrm/lib');
fs.rmSync(path.join(OUT, 'renderer/web'), { recursive: true, force: true }); // sign-in page: not used here

write('renderer/shared/env.js', 'window.TT_LOCAL = true;\n');

// the task logic and reminders the desktop app runs, wrapped so the browser can load them
const wrap = (name, file) =>
  `window.__ttModules[${JSON.stringify(name)}] = function (require, module, exports) {\n${fs.readFileSync(path.join(ROOT, file), 'utf8')}\n};\n`;
write('renderer/shared/local-modules.js', 'window.__ttModules = window.__ttModules || {};\n' + wrap('actions', 'main/actions.js') + wrap('scheduler', 'main/scheduler.js') + wrap('store', 'main/store.js'));
for (const page of ['renderer/tracker/index.html', 'renderer/companion/index.html']) {
  edit(page, (html) => {
    const tag = '<script src="../shared/localclient.js"></script>';
    if (!html.includes(tag)) throw new Error(`${page} has no localclient.js script tag`);
    return html
      .replace(tag, '<script src="../shared/local-modules.js"></script>\n  ' + tag)
      .replace('href="/manifest.webmanifest"', 'href="../../manifest.webmanifest"');
  });
}

// install as an app on phones (Add to Home Screen), and keep working offline
write('manifest.webmanifest', JSON.stringify({
  name: 'Task Tracker',
  short_name: 'Tasks',
  start_url: './renderer/tracker/index.html',
  scope: './',
  display: 'standalone',
  background_color: '#f4f2fb',
  theme_color: '#7c5cff',
  icons: [{ src: 'assets/icon.png', sizes: '256x256', type: 'image/png', purpose: 'any' }],
}, null, 2));
write('sw.js', `// Keeps Task Tracker working offline: everything is served from the network when online,
// and from the last copy when not. The tasks themselves are saved in the browser, not here.
const CACHE = 'tt-pages-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) caches.open(CACHE).then((c) => c.put(e.request, res.clone()));
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || Response.error())),
  );
});
`);
write('index.html', `<!doctype html>
<meta charset="utf-8" />
<title>Task Tracker</title>
<meta http-equiv="refresh" content="0; url=renderer/tracker/index.html" />
<a href="renderer/tracker/index.html">Open Task Tracker</a>
`);
write('.nojekyll', ''); // serve every folder as it is

let files = 0;
const count = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? count(path.join(d, e.name)) : files++));
count(OUT);
console.log(`pages/: ${files} files`);
