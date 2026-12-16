// Todo: the desktop companion. Scene, behaviour, voice + lip sync, bubble, chat.
import * as THREE from 'three';
import { Avatar } from './avatar.js';
import { handleCommand } from './chat.js';

const T = window.TTTime;
const P = window.TTParse;
const G = window.TTGame;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pick = (a) => a[Math.floor(Math.random() * a.length)];

let S = await tt.getState();

// ---------------- three.js scene ----------------
const canvas = $('#stage');
const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
scene.add(new THREE.AmbientLight(0xffffff, 1.6));
const key = new THREE.DirectionalLight(0xffffff, 1.6);
key.position.set(1.5, 3, 4);
scene.add(key);
const rim = new THREE.DirectionalLight(0xc9b8ff, 0.8);
rim.position.set(-2, 2, -2);
scene.add(rim);

// soft shadow under Todo
const shadowTex = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grd.addColorStop(0, 'rgba(40,20,80,0.45)');
  grd.addColorStop(1, 'rgba(40,20,80,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
})();
const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.5), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
shadow.rotation.x = -Math.PI / 2;
shadow.position.y = 0.005;
scene.add(shadow);

const avatar = new Avatar(scene);

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // fit Todo (1.6 tall) into the lower ~68% of the window, leaving room for the bubble
  const visibleH = 1.6 / 0.66;
  const dist = visibleH / (2 * Math.tan((camera.fov * Math.PI) / 360));
  camera.position.set(0, visibleH / 2 - 0.04, dist);
  camera.lookAt(0, visibleH / 2 - 0.04, 0);
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// Todo looks like the signed-in person (Settings → About you), unless they chose a look
function lookGender() {
  const c = S.settings.companion || {};
  if (c.look === 'male' || c.look === 'female') return c.look;
  const g = (S.settings.profile || {}).gender;
  return g === 'male' ? 'male' : 'female';
}
// which built-in character: the bear (default), the anime person, or the office or casual person
// built-in VRM avatars (CC0, 100 Avatars by Polygonal Mind; see assets/avatars/CREDITS.md)
const BUILTIN_VRM = { teddy: 'teddy.vrm', polybot: 'polybot.vrm', astronaut: 'astronaut.vrm', olivia: 'olivia.vrm', penguin: 'penguin.vrm' };
const lookStyle = () => {
  const c = (S.settings.companion || {}).character;
  return ['anime', 'office', 'casual'].includes(c) || BUILTIN_VRM[c] ? c : 'bear';
};
const lookKey = () => {
  const c = S.settings.companion || {};
  return c.vrmFile ? `custom|${c.vrmFile}|${c.vrmVersion || 0}` : lookGender() + '|' + lookStyle();
};
let loadedGender = null;
async function loadAvatar() {
  let url = await tt.companion.avatarUrl(); // your own uploaded avatar comes first
  if (!url && BUILTIN_VRM[lookStyle()]) url = new URL('../../assets/avatars/' + BUILTIN_VRM[lookStyle()], location.href).href;
  loadedGender = lookKey();
  await avatar.load(url, lookGender(), lookStyle());
  avatar.setProp(propForLevel());
  syncAppearance();
}

function syncAppearance() {
  const c = S.settings.companion || {};
  avatar.setHoodieColor(c.hoodieColor || '');
  const focusing = st.focusUntil > Date.now();
  avatar.setDesk(focusing || !!c.deskMode, (S.game && S.game.equippedDesk) || []);
}

// what Todo wears: chosen in the wardrobe, a seasonal outfit, or the best one unlocked
function propForLevel() {
  return window.TTInsights.outfitFor(S);
}

// ---------------- behaviour state ----------------
const st = {
  mood: 'happy', // happy | calm | worried | surprised | sleepy
  moodUntil: 0,
  gesture: null, // {name, start, dur}
  speaking: false,
  lastActivity: performance.now(),
  sleeping: false,
  nextIdle: performance.now() + 6000,
  blinkAt: performance.now() + 2500,
  blinkEnd: 0,
  look: { x: 0, y: 0 },
  focusUntil: 0,
  rootY: 0,
};
const lip = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0, queue: [], lastBoundary: 0, startedAt: 0 };

const GESTURE_LEN = { wave: 2.2, point: 1.8, thumbs: 1.8, clap: 2.0, clipboard: 3.2, nod: 1.2, shrug: 1.6, dance: 4.0, stretch: 2.8, watch: 2.4, hop: 0.6, look: 3.0, highfive: 1.8, focus: 2.5, talk: 0 };

function gesture(name) {
  if (!name || !GESTURE_LEN[name]) return;
  st.gesture = { name, start: performance.now() / 1000, dur: GESTURE_LEN[name] };
  avatar.showClipboard(name === 'clipboard');
}

function setMood(mood, seconds = 8) {
  st.mood = mood;
  st.moodUntil = performance.now() + seconds * 1000;
}

function wake() {
  st.lastActivity = performance.now();
  if (st.sleeping) {
    st.sleeping = false;
    $('#zzz').classList.add('hidden');
    setMood('surprised', 1.5);
    gesture('hop');
  }
}

// ---------------- pose ----------------
const sin = Math.sin;
function idlePose(t) {
  return {
    hips: [0, 0, 0],
    spine: [0.02 * sin(t * 1.6), 0, 0.015 * sin(t * 0.5)],
    chest: [0.015 * sin(t * 1.6 + 0.5), 0, 0],
    neck: [0, 0, 0],
    head: [0.02 * sin(t * 0.9), 0, 0.04 * sin(t * 0.6)],
    leftUpperArm: [0, -0.08, -1.2 - 0.03 * sin(t * 1.6)],
    rightUpperArm: [0, 0.08, 1.2 + 0.03 * sin(t * 1.6)],
    leftLowerArm: [0, -0.3, 0],
    rightLowerArm: [0, 0.3, 0],
    leftUpperLeg: [0, 0, 0.02],
    rightUpperLeg: [0, 0, -0.02],
  };
}

function moodPose(base, t) {
  if (st.sleeping) {
    base.head = [0.38, 0.1, 0.25];
    base.neck = [0.1, 0, 0];
    base.spine = [0.1 + 0.02 * sin(t * 0.8), 0, 0.05];
    base.leftUpperArm = [0, -0.2, -1.3];
    base.rightUpperArm = [0, 0.2, 1.3];
  } else if (st.mood === 'worried') {
    base.leftUpperArm = [0, -0.5, -1.15];
    base.rightUpperArm = [0, 0.5, 1.15];
    base.leftLowerArm = [0, -1.35, 0];
    base.rightLowerArm = [0, 1.35, 0];
    base.head[2] -= 0.1;
  }
  if (st.speaking && !st.gesture) {
    base.rightUpperArm = [0, 0.45, 1.05];
    base.rightLowerArm = [0, 0.7 + 0.35 * sin(t * 3), 0];
    base.head[0] += 0.035 * sin(t * 7.5);
    base.head[2] += 0.03 * sin(t * 2.1);
  }
  return base;
}

function gesturePose(name, p, t) {
  const s = Math.abs(sin(t * 10));
  switch (name) {
    case 'wave': return { rightUpperArm: [0, 0.25, -1.15], rightLowerArm: [0, 0.2, -0.3 + 0.5 * sin(t * 13)], head: [0, 0.1, 0.14] };
    case 'point': return { rightUpperArm: [0, 1.0, 0.2], rightLowerArm: [0, 0.1, 0], spine: [0.06, 0.15, 0], head: [0.05, 0.05, 0] };
    case 'thumbs': return { rightUpperArm: [0, 0.6, 1.0], rightLowerArm: [0, 1.75, 0], head: [0, 0, 0.12] };
    case 'clap': return { leftUpperArm: [0, -0.85, -0.95], rightUpperArm: [0, 0.85, 0.95], leftLowerArm: [0, -(0.8 + 0.35 * s), 0], rightLowerArm: [0, 0.8 + 0.35 * s, 0], root: 0.02 * s };
    case 'clipboard': return { leftUpperArm: [0, -0.75, -1.05], leftLowerArm: [0, -1.55, 0], rightUpperArm: [0, 0.6, 1.0], rightLowerArm: [0, 1.25, 0], head: p < 0.55 ? [0.28, -0.25, 0] : [0, 0, 0.08] };
    case 'nod': return { head: [0.22 * Math.max(0, sin(p * Math.PI * 4)), 0, 0] };
    case 'shrug': return { leftUpperArm: [0, -0.3, -0.95], rightUpperArm: [0, 0.3, 0.95], leftLowerArm: [0, -1.1, 0], rightLowerArm: [0, 1.1, 0], head: [0, 0, 0.2] };
    case 'dance': return {
      spine: [0, 0.2 * sin(t * 3), 0.12 * sin(t * 6)], head: [0, -0.2 * sin(t * 3), -0.15 * sin(t * 6)],
      leftUpperArm: [0, 0, 0.6 + 0.4 * sin(t * 6)], rightUpperArm: [0, 0, -0.6 - 0.4 * sin(t * 6)],
      leftLowerArm: [0, -0.6, 0], rightLowerArm: [0, 0.6, 0], root: 0.05 * Math.abs(sin(t * 6)),
    };
    case 'stretch': return { leftUpperArm: [0, 0, 1.35], rightUpperArm: [0, 0, -1.35], leftLowerArm: [0, 0, 0.2], rightLowerArm: [0, 0, -0.2], spine: [-0.12, 0, 0], head: [-0.2, 0, 0] };
    case 'watch': return { leftUpperArm: [0, -0.8, -1.0], leftLowerArm: [0, -1.5, 0], head: [0.3, -0.35, 0] };
    case 'hop': return { root: 0.12 * sin(p * Math.PI) };
    case 'look': return { head: [0, 0.55 * sin(p * Math.PI * 2), 0] };
    case 'highfive': return { rightUpperArm: [0, 0.35, -1.35], rightLowerArm: [0, 0.15, 0.1], head: [0, 0.08, 0.12], root: 0.09 * sin(p * Math.PI) };
    case 'focus': return { leftUpperArm: [0.45, -0.5, -1.05], rightUpperArm: [0.45, 0.5, 1.05], leftLowerArm: [0, -0.9 + 0.15 * sin(t * 11), 0], rightLowerArm: [0, 0.9 - 0.15 * sin(t * 11 + 1), 0], head: [0.18, 0, 0] };
  }
  return {};
}

function computePose(t) {
  const pose = moodPose(idlePose(t), t);
  let rootY = 0;
  if (st.gesture) {
    const p = (t - st.gesture.start) / st.gesture.dur;
    if (p >= 1) {
      if (st.gesture.name === 'clipboard') avatar.showClipboard(false);
      st.gesture = null;
    } else {
      const w = Math.min(1, p * 5, (1 - p) * 5);
      const gp = gesturePose(st.gesture.name, p, t);
      for (const [b, v] of Object.entries(gp)) {
        if (b === 'root') { rootY = v; continue; }
        const base = pose[b] || [0, 0, 0];
        pose[b] = base.map((x, i) => x + (v[i] - x) * w);
      }
    }
  }
  // look at cursor (head + eyes)
  if (!st.sleeping) {
    pose.head = pose.head.slice();
    pose.head[1] += st.look.x * 0.45;
    pose.head[0] -= st.look.y * 0.25;
    pose.neck = [pose.neck[0] - st.look.y * 0.1, st.look.x * 0.15, pose.neck[2]];
  }
  return { pose, rootY };
}

function computeExpressions(now) {
  const e = {};
  const mood = st.sleeping ? 'sleepy' : st.mood;
  if (mood === 'happy') e.happy = 0.35;
  if (mood === 'calm') e.relaxed = 0.5;
  if (mood === 'worried') e.sad = 0.65;
  if (mood === 'surprised') e.surprised = 0.8;
  if (mood === 'sleepy') e.blink = 1;
  if (st.gesture && ['wave', 'thumbs', 'clap', 'dance'].includes(st.gesture.name)) e.happy = 0.9;
  // blinking
  if (!st.sleeping) {
    if (now > st.blinkAt) {
      st.blinkEnd = now + 140;
      st.blinkAt = now + 2000 + Math.random() * 4000;
    }
    if (now < st.blinkEnd) e.blink = 1;
  }
  // lip sync
  for (const v of ['aa', 'ih', 'ou', 'ee', 'oh']) e[v] = lip[v];
  if (e.aa + e.ih + e.ou + e.ee + e.oh > 0.2) e.happy = Math.min(e.happy || 0, 0.3);
  return e;
}

// ---------------- lip sync ----------------
const VOWEL = { a: 'aa', e: 'ee', i: 'ih', o: 'oh', u: 'ou', y: 'ih' };
function scheduleWord(word, rate) {
  const now = performance.now();
  const per = 70 / (rate || 1);
  let tt0 = now;
  for (const ch of word.toLowerCase()) {
    const v = VOWEL[ch];
    if (v) lip.queue.push({ at: tt0, v, w: 0.8 + Math.random() * 0.2 });
    else if (/[a-z]/.test(ch)) lip.queue.push({ at: tt0, v: 'aa', w: 0.12 });
    tt0 += per;
  }
  lip.queue.push({ at: tt0, v: null, w: 0 });
}

function updateLip(now, dt) {
  const k = 1 - Math.exp(-dt * 22);
  let target = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
  while (lip.queue.length && lip.queue[0].at <= now) {
    const q = lip.queue.shift();
    lip.current = q.v ? { [q.v]: q.w } : null;
  }
  if (lip.current) target = { ...target, ...lip.current };
  // fallback when the voice gives no word timing
  if (st.speaking && now - lip.lastBoundary > 450 && now - lip.startedAt > 300 && !lip.queue.length) {
    const ph = now / 1000;
    target.aa = 0.35 + 0.35 * Math.max(0, sin(ph * 17) * sin(ph * 5.3));
    target.oh = 0.2 * Math.max(0, sin(ph * 9.1));
  }
  if (!st.speaking && !lip.queue.length) lip.current = null;
  for (const v of ['aa', 'ih', 'ou', 'ee', 'oh']) lip[v] += ((target[v] || 0) - lip[v]) * k;
}

// ---------------- speech + bubble ----------------
const speechQueue = [];
let bubbleTimer = null;
let currentButtons = [];

function pickVoice() {
  const voices = speechSynthesis.getVoices();
  const want = S.settings.companion.voice;
  return (
    voices.find((v) => v.name === want) ||
    (lookGender() === 'male'
      ? voices.find((v) => /david|guy|mark|ryan|male|daniel|alex/i.test(v.name) && !/female/i.test(v.name) && /^en/i.test(v.lang))
      : voices.find((v) => /zira|aria|jenny|female|samantha|susan|hazel/i.test(v.name) && /^en/i.test(v.lang))) ||
    voices.find((v) => /^en/i.test(v.lang)) ||
    voices[0]
  );
}

function say(text, opts = {}) {
  if (!text) return;
  wake();
  if (st.speaking) {
    if (speechQueue.length < 3) speechQueue.push([text, opts]);
    return;
  }
  st.speaking = true;
  if (opts.mood) setMood(opts.mood, 10);
  if (opts.gesture) gesture(opts.gesture);
  showBubble(text, opts.buttons || []);
  const words = [...$('#bubbleText').querySelectorAll('.w')];
  const c = S.settings.companion;
  lip.startedAt = performance.now();
  lip.lastBoundary = 0;

  const done = () => {
    if (!st.speaking) return;
    st.speaking = false;
    words.forEach((w) => w.classList.add('on'));
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(hideBubble, currentButtons.length ? 45000 : 7000);
    const next = speechQueue.shift();
    if (next) setTimeout(() => say(...next), 600);
  };

  // reveal words even when muted
  const spoken = text.replace(/[\u{1F300}-\u{1FAFF}☀-➿]/gu, '');
  let revealTimer = null;
  const startReveal = (perWord) => {
    let i = 0;
    revealTimer = setInterval(() => {
      if (i < words.length) words[i++].classList.add('on');
      else clearInterval(revealTimer);
    }, perWord);
  };

  if (c.mute || !('speechSynthesis' in window)) {
    startReveal(160);
    const ms = Math.max(1500, words.length * 170);
    // move the mouth a little anyway
    words.forEach((w, i) => setTimeout(() => scheduleWord(w.textContent, 1.2), i * 160));
    setTimeout(done, ms);
    return;
  }

  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(spoken);
  const v = pickVoice();
  if (v) u.voice = v;
  u.rate = c.rate || 1;
  u.pitch = lookGender() === 'male' && (!c.pitch || c.pitch === 1.15) ? 0.9 : c.pitch || 1.1;
  u.volume = c.volume ?? 1;
  let wordIdx = 0;
  u.onboundary = (ev) => {
    if (ev.name && ev.name !== 'word') return;
    lip.lastBoundary = performance.now();
    const rest = spoken.slice(ev.charIndex);
    const word = (rest.match(/^[\w'’-]+/) || [''])[0];
    scheduleWord(word, u.rate);
    if (wordIdx < words.length) words[wordIdx++].classList.add('on');
  };
  u.onstart = () => {
    // if no boundary events arrive, reveal on a timer
    setTimeout(() => !lip.lastBoundary && startReveal(300 / (u.rate || 1)), 500);
  };
  u.onend = () => { clearInterval(revealTimer); done(); };
  u.onerror = () => { clearInterval(revealTimer); done(); };
  speechSynthesis.speak(u);
  // safety net in case onend never fires
  setTimeout(done, Math.max(4000, spoken.length * 110));
}

function showBubble(text, buttons) {
  clearTimeout(bubbleTimer);
  $('#chat').classList.add('hidden');
  $('#bubbleName').textContent = S.settings.companion.name;
  $('#bubbleText').innerHTML = text.split(/(\s+)/).map((w) => (w.trim() ? `<span class="w">${esc(w)}</span>` : w)).join('');
  currentButtons = buttons;
  $('#bubbleBtns').innerHTML = buttons.map((b, i) => `<button data-i="${i}">${esc(b.label)}</button>`).join('');
  $('#bubble').classList.remove('hidden');
  syncLayout();
  positionBubble();
}

// the web version hosts Todo in a small frame that grows while talking or chatting
function syncLayout() {
  if (tt.companion.layout) tt.companion.layout({ chat: !$('#chat').classList.contains('hidden'), bubble: !$('#bubble').classList.contains('hidden') });
}

function hideBubble() {
  $('#bubble').classList.add('hidden');
  currentButtons = [];
  syncLayout();
}

function positionBubble() {
  // keep the bubble just above Todo's head
  const headY = avatar.headScreenY(camera, window.innerHeight);
  const b = $('#bubble');
  const top = Math.max(6, headY - b.offsetHeight - 16);
  b.style.top = top + 'px';
}

$('#bubbleBtns').addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const b = currentButtons[Number(btn.dataset.i)];
  if (!b) return;
  hideBubble();
  await tt.alertAction(b.action);
  const a = b.action.type;
  if (a === 'task-snooze') say(`Okay, I'll remind you again in ${b.action.minutes} minutes.`, { gesture: 'nod', mood: 'calm' });
  else if (a === 'timesheet-snooze') say(`Alright, I'll ask again in ${b.action.minutes} minutes.`, { gesture: 'nod', mood: 'calm' });
  else if (a === 'timesheet-open') say('Opening it for you!', { gesture: 'point', mood: 'happy' });
});
$('#bubbleX').addEventListener('click', () => {
  speechSynthesis.cancel();
  hideBubble();
});

// ---------------- chat ----------------
const history = [];
function addMsg(role, text) {
  const div = document.createElement('div');
  div.className = 'msg ' + (role === 'user' ? 'me' : 'bot');
  div.textContent = text;
  $('#chatLog').appendChild(div);
  $('#chatLog').scrollTop = 1e6;
  return div;
}

function openChat() {
  wake();
  hideBubble();
  $('#chatTitle').textContent = `Chat with ${S.settings.companion.name}`;
  $('#chat').classList.remove('hidden');
  syncLayout();
  if (!$('#chatLog').children.length) {
    addMsg('bot', `Hi! I'm ${S.settings.companion.name}. Ask me "what's due today?", "add …", "did I update my timesheet?" or type "help".`);
  }
  tt.companion.setInteractive(true);
  tt.companion.focusInput();
  setTimeout(() => $('#chatInput').focus(), 80);
  gesture('wave');
}

function closeChat() {
  $('#chat').classList.add('hidden');
  $('#chat').classList.remove('expanded');
  $('#chatExpand').textContent = '⤢';
  syncLayout();
}

const chatApi = {
  action: (n, p) => tt.action(n, p),
  startFocus: (id) => { tt.openTracker(); tt.emit({ type: 'start-focus', taskId: id }); },
  openTracker: (view) => tt.openTracker(view),
  openUrl: (u) => tt.openUrl(u),
};

async function sendChat() {
  const input = $('#chatInput');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  input.style.height = 'auto';
  addMsg('user', text);
  history.push({ role: 'user', text });
  let reply = null;
  try {
    reply = await handleCommand(text, S, chatApi);
  } catch (err) {
    reply = { text: 'Oops, something went wrong: ' + err.message, mood: 'worried' };
  }
  if (!reply) {
    if (S.settings.ai.hasKey) {
      const typing = addMsg('bot', '…');
      typing.classList.add('typing');
      gesture('nod');
      try {
        const h = history.slice(-12);
        while (h.length && h[0].role !== 'user') h.shift();
        let txt = await tt.aiChat(h);
        const adds = [...txt.matchAll(/\[\[ADD:\s*(.+?)\]\]/g)].map((m) => m[1]);
        txt = txt.replace(/\[\[ADD:.+?\]\]/g, '').trim();
        for (const a of adds) await tt.action('addTask', P.parseQuickAdd(a));
        if (adds.length) txt += ` (Added ${adds.length} task${adds.length > 1 ? 's' : ''} ✅)`;
        reply = { text: txt || 'Done!', gesture: adds.length ? 'thumbs' : 'talk', mood: 'happy' };
      } catch (err) {
        reply = { text: String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), mood: 'worried', gesture: 'shrug' };
      }
      typing.remove();
    } else {
      reply = {
        text: "I didn't quite catch that. Type \"help\" to see what I understand. Add an API key in Settings and I can chat about anything!",
        gesture: 'shrug',
        mood: 'surprised',
      };
    }
  }
  history.push({ role: 'assistant', text: reply.text });
  addMsg('bot', reply.text);
  if (reply.mood) setMood(reply.mood, 6);
  if (reply.gesture && reply.gesture !== 'talk') gesture(reply.gesture);
  speakOnly(reply.text);
}

// speak without replacing the chat with a bubble
function speakOnly(text) {
  const c = S.settings.companion;
  st.speaking = true;
  lip.startedAt = performance.now();
  lip.lastBoundary = 0;
  const end = () => (st.speaking = false);
  if (c.mute || !('speechSynthesis' in window)) {
    text.split(/\s+/).forEach((w, i) => setTimeout(() => scheduleWord(w, 1.2), i * 160));
    setTimeout(end, Math.max(1200, text.split(/\s+/).length * 170));
    return;
  }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/[\u{1F300}-\u{1FAFF}☀-➿]/gu, ''));
  const v = pickVoice();
  if (v) u.voice = v;
  u.rate = c.rate || 1;
  u.pitch = lookGender() === 'male' && (!c.pitch || c.pitch === 1.15) ? 0.9 : c.pitch || 1.1;
  u.onboundary = (ev) => {
    lip.lastBoundary = performance.now();
    const word = (u.text.slice(ev.charIndex).match(/^[\w'’-]+/) || [''])[0];
    scheduleWord(word, u.rate);
  };
  u.onend = u.onerror = end;
  speechSynthesis.speak(u);
  setTimeout(end, Math.max(4000, text.length * 110));
}

$('#chatSend').addEventListener('click', sendChat);
$('#chatInput').addEventListener('input', () => {
  const el = $('#chatInput');
  el.style.height = 'auto';
  el.style.height = Math.min(110, el.scrollHeight) + 'px';
});
$('#chatInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); }
  if (e.key === 'Escape') closeChat();
});
$('#chatX').addEventListener('click', closeChat);
$('#chatExpand').addEventListener('click', () => {
  const on = $('#chat').classList.toggle('expanded');
  $('#chatExpand').textContent = on ? '⤡' : '⤢';
  tt.companion.expandChat && tt.companion.expandChat(on);
});
let chatResizing = null;
$('#chatResize').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  chatResizing = { x: e.screenX, y: e.screenY };
  $('#chatResize').setPointerCapture(e.pointerId);
  tt.companion.resizeChat && tt.companion.resizeChat({ phase: 'start', dx: 0, dy: 0 });
});
$('#chatResize').addEventListener('pointermove', (e) => {
  if (!chatResizing) return;
  tt.companion.resizeChat && tt.companion.resizeChat({ phase: 'move', dx: e.screenX - chatResizing.x, dy: e.screenY - chatResizing.y });
});
$('#chatResize').addEventListener('pointerup', (e) => {
  if (!chatResizing) return;
  tt.companion.resizeChat && tt.companion.resizeChat({ phase: 'end', dx: e.screenX - chatResizing.x, dy: e.screenY - chatResizing.y });
  chatResizing = null;
});
$('#chatResize').addEventListener('pointercancel', () => { chatResizing = null; });

// Push-to-talk voice input (Web Speech API)
let activeRec = null;
function startVoiceCommand() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    say('Voice input is not supported in this window. Try typing in chat!', { mood: 'surprised', gesture: 'shrug' });
    return;
  }
  if (activeRec) { try { activeRec.stop(); } catch {} return; }
  const micBtn = $('#chatMic');
  const rec = new SR();
  activeRec = rec;
  rec.lang = navigator.language || 'en-US';
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  micBtn.classList.add('listening');
  rec.onresult = (ev) => {
    const transcript = ev.results && ev.results[0] && ev.results[0][0] ? ev.results[0][0].transcript : '';
    if (transcript) {
      if ($('#chat').classList.contains('hidden')) openChat();
      $('#chatInput').value = transcript;
      sendChat();
    }
  };
  rec.onerror = (ev) => {
    say(ev.error === 'not-allowed' ? 'Please allow microphone access to talk to me.' : 'I didn\'t catch that—try again!', { mood: 'worried', gesture: 'shrug' });
  };
  rec.onend = () => {
    activeRec = null;
    micBtn.classList.remove('listening');
  };
  try { rec.start(); } catch { activeRec = null; micBtn.classList.remove('listening'); }
}
$('#chatMic').addEventListener('click', startVoiceCommand);

// ---------------- context menu ----------------
function openMenu(x, y) {
  const name = S.settings.companion.name;
  const c = S.settings.companion || {};
  const m = $('#menu');
  m.innerHTML = `
    <div data-m="chat">💬 Chat with ${esc(name)}</div>
    <div data-m="voice">🎤 Voice command</div>
    <div data-m="add">➕ Add task</div>
    <div data-m="next">🎲 What's next?</div>
    <div data-m="today">📋 What's due today?</div>
    <div data-m="ts">🕒 Timesheet updated ✅</div>
    <div data-m="focus">▶ Start focus</div>
    <hr />
    <div data-m="highfive">✋ High-five!</div>
    <div data-m="stretch">☕ Stretch break</div>
    <div data-m="desk">${c.deskMode ? '🪑 Hide desk' : '🖥️ Desk mode'}</div>
    <hr />
    <div data-m="mute">${c.mute ? '🔊 Unmute voice' : '🔇 Mute voice'}</div>
    <div data-m="hide">🙈 Hide for 1 hour</div>
    <div data-m="open">📂 Open tracker</div>`;
  m.classList.remove('hidden');
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, window.innerWidth - r.width - 6) + 'px';
  m.style.top = Math.min(y, window.innerHeight - r.height - 6) + 'px';
}
$('#menu').addEventListener('click', async (e) => {
  const it = e.target.closest('[data-m]');
  if (!it) return;
  $('#menu').classList.add('hidden');
  const run = async (txt) => {
    const r = await handleCommand(txt, S, chatApi);
    if (r) say(r.text, r);
  };
  switch (it.dataset.m) {
    case 'chat': return openChat();
    case 'voice': openChat(); return startVoiceCommand();
    case 'add': openChat(); $('#chatInput').value = 'add '; return;
    case 'next': return run("what's next");
    case 'today': return run("what's due today");
    case 'ts': return run('timesheet done');
    case 'focus': return run('start focus');
    case 'highfive': return say(pick(['High five! 🙌', 'Yeah! You got this! ✋', 'Boom! High five! ⚡']), { gesture: 'highfive', mood: 'happy' });
    case 'stretch': return say('Time to roll your shoulders and grab a sip of water! ☕', { gesture: 'stretch', mood: 'calm' });
    case 'desk': return tt.action('setSettings', { companion: { deskMode: !(S.settings.companion && S.settings.companion.deskMode) } });
    case 'mute': return tt.action('setSettings', { companion: { mute: !S.settings.companion.mute } });
    case 'hide': say('See you in an hour! 👋', { gesture: 'wave' }); return setTimeout(() => tt.companion.hideFor(60), 2200);
    case 'open': return tt.openTracker();
  }
});

// ---------------- mouse: click-through, drag, click ----------------
const raycaster = new THREE.Raycaster();
let interactive = false;
let down = null;

function overTodo(x, y) {
  const ndc = new THREE.Vector2((x / window.innerWidth) * 2 - 1, -(y / window.innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  return avatar.hit(raycaster);
}

function updateInteractive(x, y) {
  let want = false;
  if (down) want = true;
  else if (x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight) {
    const el = document.elementFromPoint(x, y);
    want = !!(el && el.closest('.ui')) || overTodo(x, y);
  }
  if (want !== interactive) {
    interactive = want;
    tt.companion.setInteractive(want);
    document.body.style.cursor = want ? 'pointer' : 'default';
  }
}

tt.companion.onCursor(({ x, y, w, h }) => {
  // eyes/head follow the cursor anywhere on screen
  const headY = avatar.headScreenY(camera, h) + 60;
  st.look.x = Math.max(-1, Math.min(1, (x - w / 2) / (w * 1.6)));
  st.look.y = Math.max(-1, Math.min(1, (headY - y) / (h * 1.6)));
  avatar.setEyeLook(st.look.x * 1.4, st.look.y * 1.4);
  avatar.lookTarget.position.set(st.look.x * 3, 1.45 + st.look.y * 2, 3);
  updateInteractive(x, y);
  if (x >= 0 && y >= 0 && x < w && y < h && overTodo(x, y)) {
    if (st.sleeping) wake();
    st.lastActivity = performance.now();
  }
});

canvas.addEventListener('pointerdown', (e) => {
  if (!overTodo(e.clientX, e.clientY)) return;
  $('#menu').classList.add('hidden');
  if (e.button === 2) return;
  down = { x: e.screenX, y: e.screenY, dragging: false };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!down) return;
  if (!down.dragging && Math.hypot(e.screenX - down.x, e.screenY - down.y) > 5) {
    down.dragging = true;
    tt.companion.dragStart();
    setMood('surprised', 2);
  }
  if (down.dragging && tt.companion.dragMove) tt.companion.dragMove(e.screenX - down.x, e.screenY - down.y);
});
let lastClick = 0;
canvas.addEventListener('pointerup', (e) => {
  if (!down) return;
  const wasDrag = down.dragging;
  down = null;
  if (wasDrag) {
    tt.companion.dragEnd();
    gesture('hop');
    setMood('happy', 3);
    return;
  }
  const now = performance.now();
  if (now - lastClick < 320) {
    tt.openTracker();
    lastClick = 0;
    return;
  }
  lastClick = now;
  setTimeout(() => {
    if (lastClick === now) $('#chat').classList.contains('hidden') ? openChat() : closeChat();
  }, 330);
});
window.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (overTodo(e.clientX, e.clientY) || e.target.closest('.ui')) openMenu(e.clientX, e.clientY);
});
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#menu')) $('#menu').classList.add('hidden');
});

// ---------------- events from the app ----------------
const LINES = {
  done: {
    cheerful: ['Nice work! +{xp} XP 🎉', 'Woohoo, done!', "You're on a roll!", 'Another one done! 💪'],
    calm: ['Well done.', 'Nicely finished.', 'One less thing to worry about.'],
    sassy: ['Look at you, actually doing things! 😏', 'Finally! +{xp} XP', 'Who are you and what did you do with the procrastinator?'],
  },
};
function line(kind, vars = {}) {
  const set = LINES[kind][S.settings.companion.personality] || LINES[kind].cheerful;
  return pick(set).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
}

tt.companion.onAlert((alert) => {
  wake();
  if (!$('#chat').classList.contains('hidden')) closeChat();
  gesture('hop');
  setTimeout(() => say(alert.say || alert.title, { mood: alert.mood, gesture: alert.gesture, buttons: alert.buttons || [] }), 500);
});

tt.onEvent((ev) => {
  switch (ev.type) {
    case 'task-completed': return say(line('done', { xp: ev.xp }), { gesture: pick(['thumbs', 'clap']), mood: 'happy' });
    case 'goal-reached': return say(`You hit your daily goal of ${ev.count} tasks! Party time! 🎉`, { gesture: 'dance', mood: 'happy' });
    case 'level-up': setTimeout(() => avatar.setProp(propForLevel()), 800); return say(`Level up! You're level ${ev.level} now: ${ev.rank}! ⭐`, { gesture: 'dance', mood: 'happy' });
    case 'badge': return say(`New badge unlocked: ${ev.badge.name}! ${ev.badge.icon}`, { gesture: 'clap', mood: 'happy' });
    case 'timesheet-done': return say(ev.kind === 'weekly' ? 'Weekly timesheet submitted! Have a lovely weekend! 🎉' : 'Timesheet updated. Thank you! 🕒', { gesture: 'thumbs', mood: 'happy' });
    case 'say': return say(ev.text, { gesture: ev.gesture, mood: ev.mood });
    case 'open-chat': return openChat();
    case 'focus-start':
      st.focusUntil = Date.now() + ev.minutes * 60000;
      syncAppearance();
      return say(`Focus mode: "${ev.title}". I'll be quiet. You've got this!`, { gesture: 'nod', mood: 'calm' });
    case 'focus-done':
      st.focusUntil = 0;
      syncAppearance();
      return say(`Great focus session! ${ev.minutes} minutes logged. Take a short break ☕`, { gesture: 'stretch', mood: 'happy' });
    case 'focus-stop':
      st.focusUntil = 0;
      syncAppearance();
      return;
    case 'task-unblocked':
      return say(`"${ev.task.title}" is now unblocked and ready to go! 🔓`, { gesture: 'point', mood: 'happy' });
    case 'streak-frozen':
      return say(`Phew! Your Streak Freeze saved your ${ev.streak}-day streak! 🧊`, { gesture: 'hop', mood: 'happy' });
    case 'bounty-claimed':
      return say(`Bounty complete! +${ev.bounty.xp} XP and +${ev.bounty.coins} coins! 🏹`, { gesture: 'thumbs', mood: 'happy' });
    case 'focus-react':
      return say(`${ev.from.split(' ')[0]} sent you a ${ev.emoji} in Focus Room!`, { gesture: 'wave', mood: 'happy' });
  }
});

tt.onState((s) => {
  S = s;
  if (loadedGender && lookKey() !== loadedGender && avatar.model) {
    const custom = !!(S.settings.companion || {}).vrmFile;
    loadAvatar().then(() => custom && say('How do I look? ✨', { gesture: 'wave', mood: 'happy' }));
  }
  else {
    avatar.setProp(propForLevel());
    syncAppearance();
  }
});
// the desktop app also announces a new avatar; the settings change above has usually loaded it already
tt.companion.onReloadAvatar(() => {
  if (lookKey() === loadedGender) return;
  loadAvatar().then(() => say('How do I look? ✨', { gesture: 'wave', mood: 'happy' }));
});
tt.companion.onOpenChat && tt.companion.onOpenChat(openChat);

// ---------------- main loop ----------------
let last = performance.now();
let acc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dtAll = (now - last) / 1000;
  last = now;
  acc += dtAll;
  if (acc < 1 / 30) return; // ~30 fps is plenty and saves battery
  const dt = Math.min(0.1, acc);
  acc = 0;
  if (document.hidden) return;
  const t = now / 1000;

  // idle behaviour, sleep
  const focusing = st.focusUntil > Date.now();
  if (!st.sleeping && !st.speaking && !focusing && now - st.lastActivity > 6 * 60000 && $('#chat').classList.contains('hidden')) {
    st.sleeping = true;
    hideBubble();
    $('#zzz').classList.remove('hidden');
  }
  if (now > st.moodUntil && !st.speaking) st.mood = focusing ? 'calm' : 'happy';
  if (!st.gesture && !st.speaking && !st.sleeping && now > st.nextIdle) {
    const deskActive = focusing || (S.settings.companion && S.settings.companion.deskMode);
    gesture(pick(deskActive ? ['focus', 'look', 'nod'] : ['look', 'stretch', 'watch', 'nod', 'look', 'hop']));
    st.nextIdle = now + 9000 + Math.random() * 9000;
  }

  // timer chip during focus
  const chip = $('#timerChip');
  if (focusing) {
    const left = Math.max(0, st.focusUntil - Date.now());
    chip.textContent = `🎯 ${Math.floor(left / 60000)}:${T.pad(Math.floor((left % 60000) / 1000))}`;
    chip.classList.remove('hidden');
  } else chip.classList.add('hidden');

  updateLip(now, dt);
  const { pose, rootY } = computePose(t);
  avatar.applyPose(pose, dt, rootY);
  avatar.applyExpressions(computeExpressions(now));
  avatar.update(dt);
  shadow.scale.setScalar(1 - avatar.holder.position.y * 1.5);

  if (st.sleeping) {
    const y = avatar.headScreenY(camera, window.innerHeight);
    const z = $('#zzz');
    z.style.left = window.innerWidth / 2 + 40 + 'px';
    z.style.top = y + 10 + 'px';
  }
  if (!$('#bubble').classList.contains('hidden')) positionBubble();
  renderer.render(scene, camera);
}

await loadAvatar();
requestAnimationFrame(frame);
setTimeout(() => {
  const h = new Date().getHours();
  const greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const open = S.tasks.filter((t) => t.status !== 'done' && (T.isDueToday(t) || T.isOverdue(t))).length;
  say(`${greet}! I'm ${S.settings.companion.name}. You have ${open} task${open === 1 ? '' : 's'} for today.`, { gesture: 'wave', mood: 'happy' });
}, 1200);
