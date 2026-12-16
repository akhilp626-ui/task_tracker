// Gathers the files the browser loads (screens, Todo, icons, three.js) into cloudflare/public, laid out
// at the same addresses the Node server uses. Cloudflare serves them directly; everything else (/api, /)
// goes to the server in the Durable Object. Run automatically by `wrangler deploy` / `wrangler dev`.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'public');

fs.rmSync(OUT, { recursive: true, force: true });
const copy = (from, to = from) => fs.cpSync(path.join(ROOT, from), path.join(OUT, to), { recursive: true });

copy('renderer');
copy('assets');
copy('node_modules/three/build');
copy('node_modules/three/examples/jsm');
copy('node_modules/@pixiv/three-vrm/lib');
// pages the Node server sends from other places
copy('renderer/web/login.html', 'login.html');
copy('renderer/web/sw.js', 'sw.js');
copy('renderer/web/manifest.webmanifest', 'manifest.webmanifest');
fs.writeFileSync(path.join(OUT, 'renderer/shared/env.js'), 'window.TT_SERVER = true;\n');

// headers the Node server sets: security headers everywhere, and no caching for the app's own files
fs.writeFileSync(path.join(OUT, '_headers'), `/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: SAMEORIGIN
  Referrer-Policy: same-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()

/renderer/*
  Cache-Control: no-cache

/login
  Cache-Control: no-cache

/sw.js
  Cache-Control: no-cache
`);

let files = 0;
const count = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? count(path.join(d, e.name)) : files++));
count(OUT);
console.log(`cloudflare/public: ${files} files`);
