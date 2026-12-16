// Todo's 3D body: a built-in character, the user's own VRM model, or any other glTF (.glb) model.
// Both use the same bone names and pose conventions as VRM "normalized" bones
// (T-pose at rest, facing +Z), so one animation system drives either.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';

const BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'leftUpperArm', 'leftLowerArm', 'rightUpperArm', 'rightLowerArm', 'leftUpperLeg', 'rightUpperLeg'];
const TARGET_HEIGHT = 1.6;

// ---------------- toon helpers ----------------
function gradientMap() {
  const data = new Uint8Array([90, 90, 90, 255, 190, 190, 190, 255, 255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}
const GRAD = gradientMap();
const toon = (color) => new THREE.MeshToonMaterial({ color, gradientMap: GRAD });
const flat = (color, extra = {}) => new THREE.MeshBasicMaterial({ color, ...extra });
const OUTLINE = new THREE.MeshBasicMaterial({ color: 0x2a2140, side: THREE.BackSide });

function withOutline(mesh, k = 1.045, mat = OUTLINE) {
  const o = new THREE.Mesh(mesh.geometry, mat);
  o.scale.setScalar(k);
  o.raycast = () => {};
  mesh.add(o);
  return mesh;
}

// ---------------- built-in anime character ----------------
function buildDefaultCharacter(gender = 'female') {
  const male = gender === 'male';
  const C = male
    ? { skin: 0xf6d5bf, hair: 0x2b2f45, hairHi: 0x45507a, hoodie: 0x3f8cff, hoodieDark: 0x2f6fd6,
        pants: 0x2a2d40, shoe: 0xffffff, iris: 0x3c7bd9, mouth: 0x7a2e3a, blush: 0xff9f8f }
    : { skin: 0xffe0cf, hair: 0x4a3a6b, hairHi: 0x6a54a0, hoodie: 0x8b6cff, hoodieDark: 0x6f52e0,
        pants: 0x2f3152, shoe: 0xffffff, iris: 0x2bb3c9, mouth: 0x9e2d4a, blush: 0xff8fab };
  const root = new THREE.Group();
  const bones = {};
  const mk = (name, parent, x, y, z) => {
    const g = new THREE.Group();
    g.name = name;
    g.position.set(x, y, z);
    parent.add(g);
    bones[name] = g;
    return g;
  };

  const hips = mk('hips', root, 0, 0.74, 0);
  const spine = mk('spine', hips, 0, 0.02, 0);
  const chest = mk('chest', spine, 0, 0.2, 0);
  const neck = mk('neck', chest, 0, 0.29, 0);
  const head = mk('head', neck, 0, 0.05, 0);

  // body
  const hoodieMat = toon(C.hoodie);
  const hoodieDarkMat = toon(C.hoodieDark);
  const torso = withOutline(new THREE.Mesh(male ? new THREE.CylinderGeometry(0.21, 0.2, 0.5, 24) : new THREE.CylinderGeometry(0.17, 0.22, 0.48, 24), hoodieMat));
  torso.position.y = 0.06;
  chest.add(torso);
  const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.08, 0.02), hoodieDarkMat);
  pocket.position.set(0, -0.08, 0.2);
  pocket.rotation.x = -0.15;
  chest.add(pocket);
  const hood = withOutline(new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.05, 10, 24), hoodieDarkMat));
  hood.position.set(0, 0.27, -0.06);
  hood.rotation.x = Math.PI / 2.3;
  chest.add(hood);
  // drawstrings
  [-0.05, 0.05].forEach((x) => {
    const s = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.12), flat(0xffffff));
    s.position.set(x, 0.17, 0.17);
    chest.add(s);
  });
  const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.1, 12), toon(C.skin));
  neckMesh.position.y = 0;
  neck.add(neckMesh);

  // head
  const headMesh = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.3, 40, 32), toon(C.skin)), 1.03);
  headMesh.scale.set(1, 0.97, 0.95);
  headMesh.position.y = 0.27;
  head.add(headMesh);

  // hair: top cap + back + bangs + side locks + ahoge
  const hairMat = toon(C.hair);
  const top = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.325, 40, 20, 0, Math.PI * 2, 0, Math.PI * 0.43), hairMat), 1.025);
  top.position.set(0, 0.285, -0.01);
  head.add(top);
  const back = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.33, 40, 24, Math.PI, Math.PI, 0, Math.PI * 0.82), hairMat), 1.02);
  back.position.set(0, 0.28, -0.015);
  head.add(back);
  const bang = (x, len, rz, ry = 0) => {
    const b = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.075, len, 10), hairMat), 1.06);
    b.position.set(x, 0.47 - len / 2 + 0.06, 0.235 - Math.abs(x) * 0.35);
    b.rotation.set(Math.PI + 0.32, ry, rz);
    head.add(b);
  };
  if (male) {
    // short spiky fringe, no long locks
    bang(-0.15, 0.13, -0.35, 0.3);
    bang(-0.05, 0.15, -0.15, 0.1);
    bang(0.05, 0.14, 0.12, -0.05);
    bang(0.15, 0.12, 0.35, -0.3);
    [-1, 1].forEach((s) => {
      const side = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.16, 10), hairMat), 1.05);
      side.position.set(0.28 * s, 0.33, 0.02);
      side.rotation.set(Math.PI, 0, -0.1 * s);
      head.add(side);
    });
    for (let i = -2; i <= 2; i++) {
      const spike = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.15, 8), hairMat), 1.05);
      spike.position.set(i * 0.09, 0.56 - Math.abs(i) * 0.03, -0.08);
      spike.rotation.set(-0.5, 0, -i * 0.3);
      head.add(spike);
    }
  } else {
    bang(-0.17, 0.2, -0.25, 0.3);
    bang(-0.08, 0.24, -0.1, 0.1);
    bang(0.01, 0.2, 0.05, 0);
    bang(0.1, 0.25, 0.12, -0.1);
    bang(0.18, 0.19, 0.28, -0.3);
    [-1, 1].forEach((s) => {
      const lock = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.42, 10), hairMat), 1.05);
      lock.position.set(0.27 * s, 0.13, 0.05);
      lock.rotation.set(Math.PI, 0, -0.12 * s);
      head.add(lock);
    });
    // ponytail with a bow
    const tail = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.42, 12), hairMat), 1.04);
    tail.position.set(0, 0.2, -0.33);
    tail.rotation.set(Math.PI - 0.35, 0, 0);
    head.add(tail);
    const bow = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.018, 8, 16), toon(0xff6fa5));
    bow.position.set(0, 0.42, -0.3);
    head.add(bow);
  }
  const ahoge = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.016, 8, 20, Math.PI * 1.1), toon(C.hairHi));
  ahoge.position.set(0.03, 0.62, 0);
  ahoge.rotation.set(0, Math.PI / 2, 0.4);
  head.add(ahoge);
  bones.ahoge = ahoge;

  // face (flat-shaded anime parts placed on the face surface)
  const face = new THREE.Group();
  face.position.y = 0.27;
  head.add(face);
  const onFace = (obj, x, y, lift = 0.0) => {
    const r = 0.3;
    const z = Math.sqrt(Math.max(0, r * r - x * x - y * y)) * 0.95 + 0.006 + lift;
    obj.position.set(x, y, z);
    obj.rotation.y = Math.atan2(x, z) * 0.9;
    obj.rotation.x = -Math.atan2(y, z) * 0.9;
    face.add(obj);
    return obj;
  };
  const eyes = [];
  [-1, 1].forEach((s) => {
    const eye = new THREE.Group();
    const white = new THREE.Mesh(new THREE.CircleGeometry(0.062, 32), flat(0xffffff));
    white.scale.set(0.95, 1.25, 1);
    const iris = new THREE.Mesh(new THREE.CircleGeometry(0.05, 32), flat(C.iris));
    iris.scale.set(0.95, 1.22, 1);
    iris.position.z = 0.002;
    const irisDark = new THREE.Mesh(new THREE.CircleGeometry(0.05, 32, 0, Math.PI), flat(0x16627a));
    irisDark.scale.set(0.95, 0.7, 1);
    irisDark.position.set(0, 0.012, 0.003);
    const pupil = new THREE.Mesh(new THREE.CircleGeometry(0.022, 24), flat(0x101028));
    pupil.position.z = 0.004;
    const hi1 = new THREE.Mesh(new THREE.CircleGeometry(0.016, 16), flat(0xffffff));
    hi1.position.set(0.018 * s, 0.03, 0.006);
    const hi2 = new THREE.Mesh(new THREE.CircleGeometry(0.008, 12), flat(0xffffff));
    hi2.position.set(-0.02 * s, -0.025, 0.006);
    const irisGroup = new THREE.Group();
    irisGroup.add(iris, irisDark, pupil, hi1, hi2);
    const lash = new THREE.Mesh(new THREE.TorusGeometry(0.066, male ? 0.007 : 0.011, 6, 24, Math.PI * 0.95), flat(0x221a33));
    lash.scale.set(1, 1.2, 1);
    lash.rotation.z = Math.PI * 0.025;
    lash.position.z = 0.007;
    // closed eye (happy ^ or sleeping line)
    const closed = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.01, 6, 20, Math.PI), flat(0x221a33));
    closed.position.z = 0.008;
    closed.visible = false;
    eye.add(white, irisGroup, lash, closed);
    onFace(eye, 0.115 * s, -0.03);
    eyes.push({ group: eye, iris: irisGroup, lash, closed, white, side: s });
  });
  const brows = [-1, 1].map((s) => {
    const b = new THREE.Mesh(new THREE.CapsuleGeometry(male ? 0.013 : 0.008, male ? 0.075 : 0.06, 4, 8), flat(male ? 0x22263a : 0x3b2d55));
    b.rotation.z = Math.PI / 2;
    const g = new THREE.Group();
    g.add(b);
    onFace(g, 0.115 * s, 0.085, 0.004);
    g.userData.side = s;
    return g;
  });
  const mouthOpen = new THREE.Mesh(new THREE.CircleGeometry(0.03, 24), flat(C.mouth));
  const tongue = new THREE.Mesh(new THREE.CircleGeometry(0.018, 16, 0, Math.PI), flat(0xff7a95));
  tongue.rotation.z = Math.PI;
  tongue.position.set(0, -0.008, 0.001);
  mouthOpen.add(tongue);
  const smile = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.0065, 6, 20, Math.PI), flat(0x5a2238));
  smile.rotation.z = Math.PI;
  const mouth = new THREE.Group();
  mouth.add(mouthOpen, smile);
  onFace(mouth, 0, -0.16, 0.002);
  const blush = [-1, 1].map((s) => onFace(new THREE.Mesh(new THREE.CircleGeometry(0.04, 20), flat(C.blush, { transparent: true, opacity: 0.35 })), 0.19 * s, -0.1, 0.002));
  blush.forEach((b) => { b.scale.y = 0.55; if (male) b.material.opacity = 0.15; });

  // arms (T-pose along ±X)
  const arm = (side) => {
    const s = side === 'left' ? 1 : -1;
    const upper = mk(side + 'UpperArm', chest, 0.19 * s, 0.22, 0);
    const u = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.18, 6, 12), hoodieMat));
    u.rotation.z = Math.PI / 2;
    u.position.x = 0.12 * s;
    upper.add(u);
    const lower = mk(side + 'LowerArm', upper, 0.27 * s, 0, 0);
    const l = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.16, 6, 12), hoodieMat));
    l.rotation.z = Math.PI / 2;
    l.position.x = 0.11 * s;
    lower.add(l);
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.03, 16), hoodieDarkMat);
    cuff.rotation.z = Math.PI / 2;
    cuff.position.x = 0.21 * s;
    lower.add(cuff);
    const hand = mk(side + 'Hand', lower, 0.27 * s, 0, 0);
    hand.add(withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.055, 16, 12), toon(C.skin))));
  };
  arm('left');
  arm('right');

  // legs
  ['left', 'right'].forEach((side) => {
    const s = side === 'left' ? 1 : -1;
    const leg = mk(side + 'UpperLeg', hips, 0.09 * s, 0, 0);
    const m = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.5, 6, 12), toon(C.pants)));
    m.position.y = -0.33;
    leg.add(m);
    const shoe = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12), toon(C.shoe)));
    shoe.scale.set(0.95, 0.6, 1.35);
    shoe.position.set(0, -0.69, 0.04);
    leg.add(shoe);
  });
  if (male) eyes.forEach((e) => { e.group.scale.y = 0.85; });
  const shorts = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.2, 0.14, 20), toon(C.pants)));
  shorts.position.y = -0.02;
  hips.add(shorts);

  return {
    kind: 'default',
    gender: male ? 'male' : 'female',
    root,
    bones,
    headTop: 0.6,
    headRadius: 0.32,
    face: { eyes, brows, mouthOpen, smile, blush, mouth },
    hoodie: { main: hoodieMat, dark: hoodieDarkMat, baseMain: C.hoodie, baseDark: C.hoodieDark },
  };
}

// ---------------- built-in bear: grey (male) or white (female) ----------------
// A chubby chibi bear on the same bones as the anime character, so every gesture works.
function buildBearCharacter(gender = 'female') {
  const male = gender === 'male';
  const C = male
    ? { fur: 0xaeb2bd, belly: 0xd8dbe3, ear: 0x7d8290, nose: 0x3a2b2b, blush: 0xffb38a, bow: 0x3f8cff, bowDark: 0x2f6fd6 }
    : { fur: 0xfdfbf8, belly: 0xffffff, ear: 0xffc2cf, nose: 0x3a2b2b, blush: 0xff9fb5, bow: 0xff6fa5, bowDark: 0xe0528a };
  const LINE = new THREE.MeshBasicMaterial({ color: 0x3a2626, side: THREE.BackSide });
  const ol = (mesh, k = 1.05) => withOutline(mesh, k, LINE);
  const fur = toon(C.fur);
  const root = new THREE.Group();
  const bones = {};
  const mk = (name, parent, x, y, z) => {
    const g = new THREE.Group();
    g.name = name;
    g.position.set(x, y, z);
    parent.add(g);
    bones[name] = g;
    return g;
  };

  const hips = mk('hips', root, 0, 0.29, 0);
  const spine = mk('spine', hips, 0, 0.02, 0);
  const chest = mk('chest', spine, 0, 0.12, 0);
  const neck = mk('neck', chest, 0, 0.2, 0);
  const head = mk('head', neck, 0, 0.02, 0);

  // round body with a lighter tummy, and a little tail
  const body = ol(new THREE.Mesh(new THREE.SphereGeometry(0.25, 32, 24), fur), 1.035);
  body.scale.set(1, 1.08, 0.9);
  body.position.y = -0.02;
  chest.add(body);
  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.16, 24, 16), toon(C.belly));
  belly.scale.set(1, 1.1, 0.5);
  belly.position.set(0, -0.05, 0.16);
  chest.add(belly);
  const tail = ol(new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 12), fur));
  tail.position.set(0, 0.02, -0.22);
  hips.add(tail);

  // bow tie (grey bear) or ear bow (white bear): follows the outfit colour setting
  const bowMat = toon(C.bow);
  const bowDarkMat = toon(C.bowDark);
  const makeBow = (size) => {
    const g = new THREE.Group();
    [-1, 1].forEach((s) => {
      const wing = ol(new THREE.Mesh(new THREE.ConeGeometry(size * 0.55, size, 16), bowMat), 1.08);
      wing.rotation.z = (Math.PI / 2) * s;
      wing.position.x = -size * 0.45 * s;
      g.add(wing);
    });
    const knot = ol(new THREE.Mesh(new THREE.SphereGeometry(size * 0.28, 12, 10), bowDarkMat), 1.08);
    g.add(knot);
    return g;
  };

  // head: big, a little wider than tall
  const HR = 0.34, SX = 1.12, SY = 0.95, HY = 0.27;
  const headMesh = ol(new THREE.Mesh(new THREE.SphereGeometry(HR, 40, 32), fur), 1.03);
  headMesh.scale.set(SX, SY, 0.95);
  headMesh.position.y = HY;
  head.add(headMesh);

  // round ears that wiggle
  const ears = [-1, 1].map((s) => {
    const ear = new THREE.Group();
    ear.position.set(0.27 * s, HY + 0.25, -0.03);
    ear.rotation.z = -0.35 * s;
    const outer = ol(new THREE.Mesh(new THREE.SphereGeometry(0.1, 20, 16), fur), 1.06);
    outer.scale.set(1, 1, 0.55);
    const inner = new THREE.Mesh(new THREE.CircleGeometry(0.058, 20), flat(C.ear));
    inner.position.z = 0.056;
    ear.add(outer, inner);
    head.add(ear);
    return ear;
  });
  bones.ears = ears;
  if (male) {
    const tie = makeBow(0.1);
    tie.position.set(0, 0.17, 0.17);
    chest.add(tie);
  } else {
    const bow = makeBow(0.08);
    bow.position.set(0, 0.09, 0.05);
    bow.rotation.z = 0.3;
    ears[1].add(bow); // the bear's right ear
  }

  // face
  const face = new THREE.Group();
  face.position.y = HY;
  head.add(face);
  const onFace = (obj, x, y, lift = 0) => {
    const nx = x / (HR * SX), ny = y / (HR * SY);
    const z = HR * 0.95 * Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)) + 0.006 + lift;
    obj.position.set(x, y, z);
    obj.rotation.y = Math.atan2(x, z) * 0.8;
    obj.rotation.x = -Math.atan2(y, z) * 0.8;
    face.add(obj);
    return obj;
  };
  const dark = 0x2a1b1b;
  const eyes = [-1, 1].map((s) => {
    const eye = new THREE.Group();
    const white = new THREE.Mesh(new THREE.CircleGeometry(0.036, 24), flat(dark)); // the black bead eye
    white.scale.set(0.92, 1.12, 1);
    const shine = new THREE.Mesh(new THREE.CircleGeometry(0.011, 12), flat(0xffffff));
    shine.position.set(0.011 * s, 0.013, 0.002);
    const iris = new THREE.Group();
    iris.add(shine);
    const lash = new THREE.Group();
    const closed = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.008, 6, 18, Math.PI), flat(dark));
    closed.position.z = 0.004;
    closed.visible = false;
    eye.add(white, iris, lash, closed);
    onFace(eye, 0.135 * s, -0.01);
    return { group: eye, iris, lash, closed, white, side: s };
  });
  const brows = [-1, 1].map((s) => {
    const g = new THREE.Group(); // bears keep their feelings in their ears; brows stay hidden
    g.userData.side = s;
    face.add(g);
    return g;
  });
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.026, 14, 10), flat(C.nose));
  nose.scale.set(1.25, 0.85, 0.6);
  onFace(nose, 0, -0.065, 0.004);
  const mouthOpen = new THREE.Mesh(new THREE.CircleGeometry(0.028, 24), flat(0x7a2a3a));
  const tongue = new THREE.Mesh(new THREE.CircleGeometry(0.019, 16, 0, Math.PI), flat(0xff7f98));
  tongue.rotation.z = Math.PI;
  tongue.position.set(0, -0.006, 0.001);
  mouthOpen.add(tongue);
  const smile = new THREE.Group(); // a little "w" mouth
  [-1, 1].forEach((s) => {
    const arc = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.0055, 6, 16, Math.PI), flat(dark));
    arc.position.x = 0.018 * s;
    smile.add(arc);
  });
  const mouth = new THREE.Group();
  mouth.add(mouthOpen, smile);
  onFace(mouth, 0, -0.115, 0.002);
  const blush = [-1, 1].map((s) => onFace(new THREE.Mesh(new THREE.CircleGeometry(0.055, 24), flat(C.blush, { transparent: true, opacity: 0.6 })), 0.235 * s, -0.08, 0.002));
  blush.forEach((b) => { b.scale.y = 0.75; });

  // stubby arms (T-pose along ±X) with round paws
  ['left', 'right'].forEach((side) => {
    const s = side === 'left' ? 1 : -1;
    const upper = mk(side + 'UpperArm', chest, 0.2 * s, 0.08, 0);
    const u = ol(new THREE.Mesh(new THREE.CapsuleGeometry(0.065, 0.07, 6, 12), fur));
    u.rotation.z = Math.PI / 2;
    u.position.x = 0.07 * s;
    upper.add(u);
    const lower = mk(side + 'LowerArm', upper, 0.15 * s, 0, 0);
    const l = ol(new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.04, 6, 12), fur));
    l.rotation.z = Math.PI / 2;
    l.position.x = 0.05 * s;
    lower.add(l);
    const hand = mk(side + 'Hand', lower, 0.12 * s, 0, 0);
    hand.add(ol(new THREE.Mesh(new THREE.SphereGeometry(0.066, 16, 12), fur)));
  });

  // short legs with flat round feet
  ['left', 'right'].forEach((side) => {
    const s = side === 'left' ? 1 : -1;
    const leg = mk(side + 'UpperLeg', hips, 0.11 * s, 0, 0);
    const m = ol(new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.06, 6, 12), fur));
    m.position.y = -0.11;
    leg.add(m);
    const foot = ol(new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12), fur));
    foot.scale.set(1, 0.62, 1.3);
    foot.position.set(0, -0.23, 0.03);
    leg.add(foot);
    const pad = new THREE.Mesh(new THREE.CircleGeometry(0.04, 16), flat(C.ear));
    pad.position.set(0, -0.23, 0.15);
    leg.add(pad);
  });

  return {
    kind: 'default',
    style: 'bear',
    gender: male ? 'male' : 'female',
    root,
    bones,
    headTop: HY + HR * SY,
    headRadius: HR * 1.05,
    face: { eyes, brows, mouthOpen, smile, blush, mouth },
    hoodie: { main: bowMat, dark: bowDarkMat, baseMain: C.bow, baseDark: C.bowDark },
  };
}

// ---------------- built-in office and casual characters ----------------
// ---------------- cartoon people ----------------
// Big-headed cartoon people on the same bones as the others, so every gesture, expression and
// lip-sync works. Each look comes as a man and a woman (the "looks" setting picks which).
// The outfit colour setting recolours the tie, or the main top when there is no tie.
const SKIN = 0xf3c6a5;
const PEOPLE = {
  // grey suit, striped green tie, round glasses
  office: { top: 'suit', main: 0x5d6266, dark: 0x464a4e, shirt: 0xbfe6c9, tie: 0x2f9e4a, tieDark: 0x1d3b2a, stripes: true, pocket: true, pants: 0x3f4347, shoe: 0x24211f, glasses: 'round', hair: ['quiff', 'bob'], hairCol: [0x5a3a26, 0x45291b] },
  // open yellow jacket over a white tee
  casual: { top: 'open', main: 0xf6b21b, dark: 0xe0960c, shirt: 0xf4f2ee, pants: 0x5b3b26, shoe: 0xf4a81a, sole: true, iris: 0x4a2c17, hair: ['quiff', 'bob'], hairCol: [0x5a3a26, 0x45291b] },
  // black hoodie with drawstrings, messy black hair
  hoodie: { top: 'hoodie', main: 0x2a2930, dark: 0x1a191f, string: 0xe8e8e8, pants: 0x30343d, shoe: 0xf2f2f2, sole: true, skin: 0xf0b896, iris: 0x2a1a12, hair: ['messy', 'long'], hairCol: [0x1b1716, 0x1b1716] },
  // white ringer tee, blonde hair (a messy bun for her)
  sunny: { top: 'tee', main: 0xf6f3ec, trim: 0x1f2a4d, pants: 0x4d6f9e, shoe: 0xf4f4f4, sole: true, skin: 0xf6caa8, iris: 0x8a5a1c, hair: ['messy', 'bun'], hairCol: [0xc89a55, 0xd6ad68] },
  // white jacket, blue tie and a headset with a microphone
  support: { top: 'suit', main: 0xeef1f4, dark: 0xd3d9e0, shirt: 0xd9e7f6, tie: 0x2f62c0, tieDark: 0x1f4384, pants: 0x4a5568, shoe: 0x2b2522, headset: true, hair: ['side', 'ponytail'], hairCol: [0x8f4524, 0x8f4524] },
  // all-black suit, shirt and tie; long dark hair, beard for him
  executive: { top: 'suit', main: 0x2b2b30, dark: 0x1c1c20, shirt: 0x3a3a42, tie: 0x131316, tieDark: 0x131316, pants: 0x242428, shoe: 0x141414, beard: true, hair: ['long', 'long'], hairCol: [0x18171a, 0x18171a], iris: 0x2a1a12 },
  // tan blazer and belt over a cream shirt, grey trousers
  consultant: { top: 'blazer', main: 0xb27c5c, dark: 0x94603f, shirt: 0xf3eee4, pants: 0x8c8781, shoe: 0x2a2421, belt: 0x4a3426, hair: ['side', 'long'], hairCol: [0x5a3622, 0x5e3a24], iris: 0x3f6b8a },
  // blue zip hoodie, rectangular glasses, spiky hair and a beard for him
  developer: { top: 'hoodie', zip: true, main: 0x2152b0, dark: 0x183d85, string: 0x1a1d29, pants: 0x2f3440, shoe: 0x22252e, sole: true, glasses: 'rect', rim: 0x1b2a5c, beard: true, hair: ['spiky', 'ponytail'], hairCol: [0x2a2a30, 0x2a2a30] },
  // navy jumper with a white collar, thin round glasses, full beard for him
  designer: { top: 'sweater', main: 0x304b7c, dark: 0x233a62, shirt: 0xf6f6f6, pants: 0x3b3f4a, shoe: 0x2b2522, glasses: 'thin', beard: true, skin: 0xf6d2b8, hair: ['side', 'bob'], hairCol: [0x161515, 0x161515], iris: 0x2a1a12 },
  // dark denim jacket over a beige hoodie, silver hair
  creative: { top: 'open', hood: true, main: 0x2c2d33, dark: 0x1f2025, shirt: 0xc4b199, string: 0x3a2f25, snap: 0xc9ccd2, pants: 0x3a3b40, shoe: 0x1f1f22, skin: 0x8b5a3c, iris: 0x2a1a12, hair: ['spiky', 'bob'], hairCol: [0xbfc2c8, 0xbfc2c8] },
  // black suit, white shirt, black tie, round glasses, wavy brown hair
  lawyer: { top: 'suit', main: 0x26272c, dark: 0x1a1b1f, shirt: 0xf8f8f8, tie: 0x1c1c20, tieDark: 0x101012, pocket: 0xf8f8f8, pants: 0x232428, shoe: 0x141414, glasses: 'round', nose: 1.3, hair: ['wavy', 'bob'], hairCol: [0x5b3622, 0x5b3622] },
};
export const PEOPLE_LOOKS = Object.keys(PEOPLE);
const shade = (hex, k) => new THREE.Color(hex).multiplyScalar(k).getHex();

function buildPersonCharacter(gender = 'female', look = 'office') {
  const male = gender === 'male';
  const P = PEOPLE[look] || PEOPLE.office;
  const skin = P.skin || SKIN;
  const hairCol = P.hairCol[male ? 0 : 1];
  const C = {
    skin, skinDark: shade(skin, 0.86), hair: hairCol, hairHi: shade(hairCol, 1.5),
    main: P.main, dark: P.dark || shade(P.main, 0.8), shirt: P.shirt || 0xffffff,
    pants: P.pants, shoe: P.shoe, iris: P.iris || 0x6b3f1f, rim: P.rim || 0x1c1714, mouth: 0x8a2e3a, blush: 0xff9f8f,
  };
  const root = new THREE.Group();
  const bones = {};
  const mk = (name, parent, x, y, z) => {
    const g = new THREE.Group();
    g.name = name;
    g.position.set(x, y, z);
    parent.add(g);
    bones[name] = g;
    return g;
  };

  const hips = mk('hips', root, 0, 0.7, 0);
  const spine = mk('spine', hips, 0, 0.02, 0);
  const chest = mk('chest', spine, 0, 0.2, 0);
  const neck = mk('neck', chest, 0, 0.29, 0);
  const head = mk('head', neck, 0, 0.05, 0);

  // ---- top ----
  const T = P.top;
  const mainMat = toon(C.main);
  const darkMat = toon(C.dark);
  const shirtMat = toon(C.shirt);
  const skinMat = toon(C.skin);
  const rt = male ? 0.22 : 0.19, rb = male ? 0.2 : 0.21; // torso radius at the top and the bottom
  const torso = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, 0.5, 28), mainMat));
  torso.position.y = 0.06;
  chest.add(torso);
  const surfZ = (y) => rb + (rt - rb) * ((y + 0.19) / 0.5); // the torso's front at height y
  const front = (w, h, mat, x, y, z, rz = 0, depth = 0.01) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, depth), mat);
    m.position.set(x, y, z);
    m.rotation.z = rz;
    chest.add(m);
    return m;
  };
  const fz = male ? 0.222 : 0.2; // front of the jacket at the chest
  const drawstrings = (mat, z) => [-1, 1].forEach((s) => {
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.14, 6), mat);
    cord.position.set(0.04 * s, 0.2, z);
    chest.add(cord);
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.025, 8), mat);
    tip.position.set(0.04 * s, 0.125, z);
    chest.add(tip);
  });
  const hood = (mat) => {
    // the hood lies in a soft roll around the back of the neck
    const g = new THREE.Group();
    const roll = withOutline(new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.05, 10, 24, Math.PI * 1.35), mat), 1.04);
    roll.rotation.z = -Math.PI / 2 - Math.PI * 0.675;
    g.add(roll);
    g.rotation.x = Math.PI / 2;
    g.position.set(0, 0.31, -0.03);
    chest.add(g);
  };
  let recolor = { main: mainMat, dark: darkMat, baseMain: C.main, baseDark: C.dark };
  let neckCollar = shirtMat;
  if (T === 'suit' || T === 'blazer') {
    // the shirt shows in a V between the lapels
    const vShape = new THREE.Shape();
    const vw = T === 'blazer' ? 0.1 : 0.085;
    vShape.moveTo(-vw, 0.3);
    vShape.lineTo(vw, 0.3);
    vShape.lineTo(0, T === 'blazer' ? -0.06 : -0.02);
    vShape.closePath();
    const vee = new THREE.Mesh(new THREE.ShapeGeometry(vShape), shirtMat);
    vee.position.z = fz - 0.004;
    chest.add(vee);
    [-1, 1].forEach((s) => {
      // each lapel lies along one edge of the V, leaning outwards at the top
      const lapel = withOutline(front(0.055, 0.31, darkMat, (T === 'blazer' ? 0.08 : 0.07) * s, 0.14, fz + 0.003, -0.27 * s, 0.012), 1.05);
      lapel.rotation.y = 0.25 * s;
      const collar = front(0.07, 0.045, shirtMat, 0.04 * s, 0.29, fz + 0.004, 0.55 * s, 0.012); // shirt collar points
      collar.rotation.x = -0.3;
    });
    if (T === 'suit') {
      // tie: knot, blade, pointed tip, and diagonal stripes on some
      const tieMat = toon(P.tie);
      const tieDarkMat = toon(P.tieDark);
      front(0.045, 0.04, tieMat, 0, 0.27, fz + 0.01, 0, 0.02);
      const blade = front(0.05, 0.22, tieMat, 0, 0.13, fz + 0.008, 0, 0.012);
      const tip = front(0.036, 0.036, tieMat, 0, 0.02, fz + 0.008, Math.PI / 4, 0.012);
      if (P.stripes) [0.2, 0.13, 0.06].forEach((y) => {
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.009, 0.004), tieDarkMat);
        stripe.position.set(0, y - 0.13, 0.008);
        stripe.rotation.z = 0.55;
        blade.add(stripe);
      });
      tip.raycast = blade.raycast = () => {};
      recolor = { main: tieMat, dark: tieMat, baseMain: P.tie, baseDark: P.tie };
      if (P.pocket) {
        // pocket square on the left breast, in the tie colour unless set
        const pocketMat = typeof P.pocket === 'number' ? toon(P.pocket) : tieMat;
        front(0.075, 0.022, pocketMat, 0.115, 0.1, fz - 0.02, 0, 0.012).rotation.y = 0.5;
        front(0.08, 0.008, darkMat, 0.115, 0.085, fz - 0.02, 0, 0.014).rotation.y = 0.5;
        if (pocketMat !== tieMat) recolor.dark = tieMat;
      }
    }
    [-0.05, -0.13].forEach((y) => {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 8), toon(shade(C.dark, 0.6)));
      b.position.set(0.03, y, fz - 0.004);
      chest.add(b);
    });
  } else if (T === 'open') {
    // open jacket over a tee or a hoodie: the inner front, the jacket's front edges, pockets and snaps
    const inner = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.46), shirtMat);
    inner.position.set(0, 0.06, fz - 0.002);
    chest.add(inner);
    const snapMat = flat(P.snap || 0xffffff);
    [-1, 1].forEach((s) => {
      withOutline(front(0.05, 0.48, mainMat, 0.095 * s, 0.06, fz + 0.004, 0, 0.016), 1.05).rotation.y = 0.35 * s;
      front(0.07, 0.07, darkMat, 0.13 * s, -0.13, fz - 0.03, 0, 0.01).rotation.y = 0.55 * s; // pocket
      [-0.16, P.hood ? 0.05 : null].forEach((y) => {
        if (y === null) return;
        const snap = new THREE.Mesh(new THREE.SphereGeometry(0.01, 8, 6), snapMat);
        snap.position.set(0.095 * s, y, fz + 0.014);
        chest.add(snap);
      });
    });
    if (P.hood) {
      hood(shirtMat);
      drawstrings(toon(P.string || 0x3a2f25), fz + 0.004);
    } else {
      // stand-up collar around the neck
      const jacketCollar = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.08, 20, 1, true, Math.PI * 0.62, Math.PI * 1.76), mainMat), 1.04);
      jacketCollar.position.y = 0.31;
      chest.add(jacketCollar);
    }
  } else if (T === 'hoodie') {
    hood(mainMat);
    neckCollar = mainMat;
    drawstrings(toon(P.string || 0xe8e8e8), surfZ(0.2) + 0.008);
    // kangaroo pocket
    const pocket = withOutline(new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.1, 0.014), darkMat), 1.03);
    pocket.position.set(0, -0.12, surfZ(-0.12) + 0.003);
    chest.add(pocket);
    if (P.zip) {
      front(0.009, 0.44, toon(shade(C.dark, 0.55)), 0, 0.07, surfZ(0.07) + 0.006, 0, 0.006);
      front(0.016, 0.03, flat(0xc9ccd2), 0, 0.23, surfZ(0.23) + 0.01, 0, 0.008);
    }
  } else if (T === 'tee') {
    const trimMat = toon(P.trim);
    neckCollar = trimMat;
    // a little print across the chest
    [[0.15, 0.03], [0.1, 0.01]].forEach(([w, h], i) => front(w, h, trimMat, 0, 0.12 - i * 0.04, surfZ(0.12) + 0.002, 0, 0.004));
    const flag = front(0.035, 0.022, flat(0xc8323c), 0, 0.055, surfZ(0.05) + 0.002, 0, 0.004);
    flag.raycast = () => {};
  } else if (T === 'sweater') {
    // shirt collar points over the round neck, and a ribbed hem
    [-1, 1].forEach((s) => {
      const collar = front(0.075, 0.05, shirtMat, 0.045 * s, 0.29, surfZ(0.29) + 0.006, 0.55 * s, 0.012);
      collar.rotation.x = -0.3;
    });
    const rib = new THREE.Mesh(new THREE.CylinderGeometry(rb + 0.006, rb + 0.006, 0.05, 28, 1, true), darkMat);
    rib.position.y = -0.17;
    chest.add(rib);
  }
  if (P.belt) {
    const belt = new THREE.Mesh(new THREE.TorusGeometry(surfZ(-0.13) + 0.004, 0.014, 6, 32), toon(P.belt));
    belt.rotation.x = Math.PI / 2;
    belt.position.y = -0.13;
    chest.add(belt);
    front(0.035, 0.03, flat(0xc9a45a), 0, -0.13, surfZ(-0.13) + 0.02, 0, 0.008);
  }
  const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.1, 14), skinMat);
  neck.add(neckMesh);
  const collarRing = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.09, 0.05, 18, 1, true), neckCollar);
  collarRing.position.y = -0.03;
  neck.add(collarRing);

  // ---- head: big and a little long, with ears and a round nose ----
  const HY = 0.29;
  const headMesh = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.3, 40, 32), skinMat), 1.03);
  headMesh.scale.set(0.95, 1.05, 0.95);
  headMesh.position.y = HY;
  head.add(headMesh);
  [-1, 1].forEach((s) => {
    const ear = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 12), skinMat), 1.06);
    ear.scale.set(0.5, 1, 0.8);
    ear.position.set(0.285 * s, HY - 0.02, 0);
    head.add(ear);
  });

  // ---- hair ----
  const hairMat = toon(C.hair);
  const hairHiMat = toon(C.hairHi);
  const style = P.hair[male ? 0 : 1];
  const blob = (r, mat, [sx, sy, sz], [x, y, z], [rx, ry, rz] = [0, 0, 0], k = 1.05) => {
    const m = withOutline(new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), mat), k);
    m.scale.set(sx, sy, sz);
    m.position.set(x, HY + y, z);
    m.rotation.set(rx, ry, rz);
    head.add(m);
    return m;
  };
  const cap = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.31, 40, 20, 0, Math.PI * 2, 0, Math.PI * 0.42), hairMat), 1.025);
  cap.scale.set(0.98, 1.06, 0.98);
  cap.position.set(0, HY + 0.02, -0.012);
  head.add(cap);
  const backLen = { quiff: 0.62, messy: 0.66, side: 0.62, spiky: 0.58, wavy: 0.64, ponytail: 0.62 }[style] || 0.8;
  const back = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.315, 40, 24, Math.PI, Math.PI, 0, Math.PI * backLen), hairMat), 1.02);
  back.scale.set(0.98, 1.05, 0.98);
  back.position.set(0, HY + 0.01, -0.015);
  head.add(back);
  const shortSides = () => [-1, 1].forEach((s) => blob(0.09, hairMat, [0.45, 1.1, 1], [0.27 * s, 0.08, -0.02]));
  const sweptFringe = (dir = 1) => {
    blob(0.15, hairMat, [1.5, 0.55, 0.9], [-0.05 * dir, 0.22, 0.14], [-0.45, 0, 0.35 * dir]);
    const shine = new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 10), hairHiMat);
    shine.scale.set(2, 0.3, 1);
    shine.position.set(-0.08 * dir, HY + 0.27, 0.16);
    shine.rotation.set(-0.45, 0, 0.35 * dir);
    head.add(shine);
  };
  if (style === 'quiff') {
    // swept-up tufts brushed up and back from the forehead
    [[-0.1, 0.25, -0.25], [0, 0.29, -0.05], [0.1, 0.27, 0.2], [0.04, 0.22, 0.05]].forEach(([x, y, rz], i) => {
      blob(0.1, i === 3 ? hairHiMat : hairMat, [0.75, 0.5, 1.5], [x, y, 0.08 + (i === 3 ? 0.08 : 0)], [-0.75, 0, rz]);
    });
    shortSides();
  } else if (style === 'messy') {
    // a mop of rounded tufts falling forward over the forehead
    [[-0.17, 0.19, 0.4], [-0.07, 0.22, 0.15], [0.05, 0.22, -0.15], [0.16, 0.19, -0.4], [-0.01, 0.29, 0]].forEach(([x, y, rz], i) => {
      blob(0.1, i === 4 ? hairHiMat : hairMat, [0.8, 0.55, 1.25], [x, y, 0.15 - (i === 4 ? 0.06 : 0)], [0.55, 0, rz]);
    });
    [[-0.12, 0.32], [0.1, 0.33]].forEach(([x, y]) => blob(0.11, hairMat, [1, 0.6, 1.1], [x, y - 0.02, -0.02], [0.3, 0, 0]));
    shortSides();
  } else if (style === 'side') {
    // side parting with a big fringe swept across
    blob(0.17, hairMat, [1.45, 0.6, 1], [0.04, 0.25, 0.1], [-0.55, 0, -0.32]);
    blob(0.12, hairHiMat, [1.5, 0.45, 0.9], [0.02, 0.29, 0.13], [-0.55, 0, -0.32], 1.02);
    blob(0.13, hairMat, [1, 0.6, 1.1], [-0.14, 0.27, 0.02], [-0.3, 0, 0.3]);
    shortSides();
  } else if (style === 'spiky') {
    // short sides with spikes pointing up and back
    [[-0.12, 0.33, 0.14], [0, 0.36, 0.15], [0.12, 0.33, 0.14], [-0.07, 0.38, 0.02], [0.07, 0.38, 0.02], [-0.17, 0.3, 0.02], [0.17, 0.3, 0.02], [-0.1, 0.35, -0.1], [0.1, 0.35, -0.1], [0, 0.39, -0.06]].forEach(([x, y, z], i) => {
      const spike = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.2, 8), i % 3 ? hairMat : hairHiMat), 1.06);
      spike.position.set(x, HY + y, z);
      spike.rotation.set(-0.35 - z * 2, 0, -x * 2.4);
      head.add(spike);
    });
  } else if (style === 'wavy') {
    // thick waves rolling back from the forehead
    [[-0.17, 0.2, 0.12, 0.5], [-0.06, 0.25, 0.15, 0.2], [0.06, 0.26, 0.14, -0.15], [0.17, 0.21, 0.1, -0.5], [-0.1, 0.32, 0, 0.3], [0.08, 0.33, -0.02, -0.3]].forEach(([x, y, z, rz], i) => {
      blob(0.1, i % 2 ? hairHiMat : hairMat, [0.85, 0.6, 1.2], [x, y, z], [-0.5, 0, rz]);
    });
    shortSides();
  } else if (style === 'long') {
    // centre parting; curtains fall to the jaw (him) or past the shoulders (her)
    [-1, 1].forEach((s) => {
      blob(0.13, hairMat, [1.15, 0.45, 0.9], [0.1 * s, 0.24, 0.12], [-0.5, 0, 0.45 * s]);
      blob(0.14, hairMat, [0.5, male ? 1.5 : 2.3, 0.95], [0.255 * s, male ? -0.07 : -0.17, 0.02]);
    });
    const shine = new THREE.Mesh(new THREE.SphereGeometry(0.06, 14, 10), hairHiMat);
    shine.scale.set(1.6, 0.35, 1);
    shine.position.set(0.1, HY + 0.28, 0.15);
    shine.rotation.set(-0.5, 0, 0.45);
    head.add(shine);
    if (!male) {
      const fall = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.3, 6, 16), hairMat), 1.03);
      fall.scale.set(1.25, 1, 0.55);
      fall.position.set(0, HY - 0.22, -0.13);
      head.add(fall);
    }
  } else if (style === 'bun') {
    // a messy bun on top, a soft fringe and loose strands by the ears
    blob(0.12, hairMat, [1, 0.85, 1], [0, 0.33, -0.1]);
    blob(0.07, hairHiMat, [1.2, 0.6, 1], [0.04, 0.4, -0.06], [0.3, 0, 0.4], 1.03);
    [-1, 1].forEach((s) => {
      blob(0.13, hairMat, [1.2, 0.45, 0.9], [0.1 * s, 0.23, 0.13], [-0.5, 0, 0.5 * s]);
      const strand = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.016, 0.2, 4, 8), hairHiMat), 1.1);
      strand.position.set(0.24 * s, HY - 0.08, 0.1);
      strand.rotation.z = 0.12 * s;
      head.add(strand);
    });
    shortSides();
  } else if (style === 'ponytail') {
    sweptFringe(1);
    shortSides();
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.014, 6, 14), toon(0x2f62c0));
    band.position.set(0, HY + 0.12, -0.3);
    head.add(band);
    const tail = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.065, 0.28, 6, 12), hairMat), 1.05);
    tail.position.set(0, HY - 0.04, -0.37);
    tail.rotation.x = 0.35;
    head.add(tail);
  } else {
    // 'bob': a neat bob that frames the face, with a side-swept fringe
    [-1, 1].forEach((s) => blob(0.14, hairMat, [0.55, 1.25, 0.95], [0.255 * s, -0.04, 0.03], [0, 0, 0], 1.04));
    sweptFringe(1);
  }

  // ---- face ----
  const face = new THREE.Group();
  face.position.y = HY;
  head.add(face);
  const RX = 0.285, RY = 0.315;
  const onFace = (obj, x, y, lift = 0) => {
    const nx = x / RX, ny = y / RY;
    const z = 0.285 * Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)) + 0.006 + lift;
    obj.position.set(x, y, z);
    obj.rotation.y = Math.atan2(x, z) * 0.85;
    obj.rotation.x = -Math.atan2(y, z) * 0.85;
    face.add(obj);
    return obj;
  };
  const eyes = [-1, 1].map((s) => {
    const eye = new THREE.Group();
    const white = new THREE.Mesh(new THREE.CircleGeometry(0.045, 28), flat(0xffffff));
    white.scale.set(1, 1.1, 1);
    const iris = new THREE.Group();
    const irisDisc = new THREE.Mesh(new THREE.CircleGeometry(0.03, 24), flat(C.iris));
    irisDisc.position.z = 0.002;
    const pupil = new THREE.Mesh(new THREE.CircleGeometry(0.015, 18), flat(0x1a0f0a));
    pupil.position.z = 0.003;
    const hi = new THREE.Mesh(new THREE.CircleGeometry(0.009, 12), flat(0xffffff));
    hi.position.set(0.01 * s, 0.011, 0.004);
    iris.add(irisDisc, pupil, hi);
    const lash = new THREE.Mesh(new THREE.TorusGeometry(0.047, male ? 0.005 : 0.008, 6, 22, Math.PI * 0.9), flat(0x2b1d14));
    lash.rotation.z = Math.PI * 0.05;
    lash.position.z = 0.005;
    const closed = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.008, 6, 18, Math.PI), flat(0x2b1d14));
    closed.position.z = 0.006;
    closed.visible = false;
    eye.add(white, iris, lash, closed);
    onFace(eye, 0.105 * s, -0.01);
    return { group: eye, iris, lash, closed, white, side: s };
  });
  // glasses sit just in front of the eyes: round, thin round or rectangular
  const glasses = P.glasses;
  if (glasses) {
    const rimMat = flat(glasses === 'thin' ? 0x3b3633 : C.rim);
    const lensMat = new THREE.MeshBasicMaterial({ color: 0xdff3ff, transparent: true, opacity: 0.12 });
    [-1, 1].forEach((s) => {
      let rim;
      if (glasses === 'rect') {
        const outer = new THREE.Shape();
        const w = 0.078, h = 0.058, r = 0.022, t = 0.014;
        const rr = (sh, w2, h2, r2) => {
          sh.moveTo(-w2 + r2, -h2);
          sh.lineTo(w2 - r2, -h2);
          sh.quadraticCurveTo(w2, -h2, w2, -h2 + r2);
          sh.lineTo(w2, h2 - r2);
          sh.quadraticCurveTo(w2, h2, w2 - r2, h2);
          sh.lineTo(-w2 + r2, h2);
          sh.quadraticCurveTo(-w2, h2, -w2, h2 - r2);
          sh.lineTo(-w2, -h2 + r2);
          sh.quadraticCurveTo(-w2, -h2, -w2 + r2, -h2);
          return sh;
        };
        rr(outer, w, h, r);
        outer.holes.push(rr(new THREE.Path(), w - t, h - t, r * 0.6));
        rim = new THREE.Mesh(new THREE.ExtrudeGeometry(outer, { depth: 0.012, bevelEnabled: false }), rimMat);
        const lens = new THREE.Mesh(new THREE.PlaneGeometry(w * 2 - t, h * 2 - t), lensMat);
        rim.add(lens);
      } else {
        rim = new THREE.Mesh(new THREE.TorusGeometry(0.068, glasses === 'thin' ? 0.005 : 0.0095, 8, 32), rimMat);
        const lens = new THREE.Mesh(new THREE.CircleGeometry(0.066, 28), lensMat);
        lens.position.z = -0.002;
        rim.add(lens);
      }
      onFace(rim, 0.105 * s, -0.01, 0.028);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.25), rimMat);
      arm.position.set(0.245 * s, -0.01, -0.02);
      arm.rotation.y = -0.18 * s;
      face.add(arm);
    });
    const bridge = new THREE.Mesh(new THREE.TorusGeometry(0.022, glasses === 'thin' ? 0.004 : 0.007, 6, 14, Math.PI), rimMat);
    onFace(bridge, 0, 0.0, 0.05);
  }
  const beard = P.beard && male;
  const brows = [-1, 1].map((s) => {
    const b = new THREE.Mesh(new THREE.CapsuleGeometry(male ? 0.017 : 0.011, male ? 0.07 : 0.06, 4, 8), flat(male && C.hair !== 0xbfc2c8 ? shade(C.hair, 0.7) : 0x2b1d14));
    b.rotation.z = Math.PI / 2 + 0.12 * s;
    const g = new THREE.Group();
    g.add(b);
    onFace(g, 0.108 * s, 0.085, glasses ? 0.03 : 0.006);
    g.userData.side = s;
    return g;
  });
  if (beard) {
    // a trimmed beard along the jaw and chin, sideburns and a moustache, leaving the mouth free
    const beardMat = toon(shade(C.hair, 0.95));
    const shell = (phi0, phiLen, th0, thLen) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.31, 36, 18, phi0, phiLen, th0, thLen), beardMat);
      m.scale.set(0.95, 1.05, 0.95);
      m.position.y = HY;
      head.add(m);
      return m;
    };
    shell(-Math.PI * 0.12, Math.PI * 1.24, Math.PI * 0.7, Math.PI * 0.27);
    shell(Math.PI * 0.06, Math.PI * 0.16, Math.PI * 0.45, Math.PI * 0.27);
    shell(Math.PI * 0.78, Math.PI * 0.16, Math.PI * 0.45, Math.PI * 0.27);
    [-1, 1].forEach((s) => {
      const tash = new THREE.Mesh(new THREE.CapsuleGeometry(0.018, 0.05, 4, 8), beardMat);
      tash.rotation.z = Math.PI / 2 - 0.3 * s;
      const g = new THREE.Group();
      g.add(tash);
      onFace(g, 0.035 * s, -0.128, 0.012);
    });
  }
  const nose = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.042, 16, 12), toon(C.skinDark)), 1.05);
  nose.scale.set(1, 0.85, 0.9).multiplyScalar(P.nose || 1);
  onFace(nose, 0, -0.085, 0.012 * (P.nose || 1));
  const mouthOpen = new THREE.Mesh(new THREE.CircleGeometry(0.032, 24), flat(C.mouth));
  const teeth = new THREE.Mesh(new THREE.CircleGeometry(0.028, 18, 0, Math.PI), flat(0xffffff));
  teeth.scale.y = 0.45;
  teeth.position.set(0, 0.004, 0.001);
  mouthOpen.add(teeth);
  const smile = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.0075, 6, 22, Math.PI), flat(0x5a2a2a));
  smile.rotation.z = Math.PI;
  const mouth = new THREE.Group();
  mouth.add(mouthOpen, smile);
  onFace(mouth, 0, -0.165, beard ? 0.016 : 0.002);
  const blush = [-1, 1].map((s) => onFace(new THREE.Mesh(new THREE.CircleGeometry(0.04, 20), flat(C.blush, { transparent: true, opacity: C.skin === 0x8b5a3c ? 0.12 : 0.25 })), 0.19 * s, -0.11, 0.002));
  blush.forEach((b) => { b.scale.y = 0.55; });

  // ---- headset: band over the head, ear cups and a microphone at the mouth ----
  if (P.headset) {
    const bandMat = toon(0xd88a2e), cupMat = toon(0x2f6fd8), padMat = toon(0x2a2a30);
    const band = withOutline(new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.02, 8, 36, Math.PI), bandMat), 1.08);
    band.scale.set(1.02, 1.2, 1);
    band.position.set(0, HY - 0.01, 0);
    head.add(band);
    [-1, 1].forEach((s) => {
      const cup = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.06, 24), cupMat), 1.05);
      cup.rotation.z = Math.PI / 2;
      cup.position.set(0.31 * s, HY - 0.02, 0);
      head.add(cup);
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.04, 20), padMat);
      pad.rotation.z = Math.PI / 2;
      pad.position.set(0.285 * s, HY - 0.02, 0);
      head.add(pad);
    });
    const from = new THREE.Vector3(0.31, HY - 0.06, 0.04);
    const to = new THREE.Vector3(0.09, HY - 0.17, 0.27);
    const dir = to.clone().sub(from);
    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, dir.length(), 8), bandMat);
    boom.position.copy(from).addScaledVector(dir, 0.5);
    boom.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    head.add(boom);
    const mic = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.025, 12, 10), padMat), 1.08);
    mic.position.copy(to);
    head.add(mic);
  }

  // ---- arms: sleeves (short ones for a tee), cuffs and hands ----
  const tailored = T === 'suit' || T === 'blazer';
  ['left', 'right'].forEach((side) => {
    const s = side === 'left' ? 1 : -1;
    const upper = mk(side + 'UpperArm', chest, 0.2 * s, 0.22, 0);
    if (T === 'tee') {
      const u = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.18, 6, 12), skinMat));
      u.rotation.z = Math.PI / 2;
      u.position.x = 0.12 * s;
      upper.add(u);
      const sleeve = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.07, 6, 12), mainMat));
      sleeve.rotation.z = Math.PI / 2;
      sleeve.position.x = 0.06 * s;
      upper.add(sleeve);
      const trim = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.022, 16, 1, true), toon(P.trim));
      trim.rotation.z = Math.PI / 2;
      trim.position.x = 0.13 * s;
      upper.add(trim);
    } else {
      const u = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.062, 0.18, 6, 12), mainMat));
      u.rotation.z = Math.PI / 2;
      u.position.x = 0.12 * s;
      upper.add(u);
    }
    const lower = mk(side + 'LowerArm', upper, 0.27 * s, 0, 0);
    const l = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(T === 'tee' ? 0.047 : 0.057, 0.15, 6, 12), T === 'tee' ? skinMat : mainMat));
    l.rotation.z = Math.PI / 2;
    l.position.x = 0.1 * s;
    lower.add(l);
    if (T !== 'tee') {
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(tailored ? 0.05 : 0.06, tailored ? 0.05 : 0.06, 0.04, 16), tailored ? shirtMat : darkMat);
      cuff.rotation.z = Math.PI / 2;
      cuff.position.x = 0.215 * s;
      lower.add(cuff);
    }
    if (tailored) [0.13, 0.155, 0.18].forEach((x) => {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.009, 8, 6), toon(shade(C.dark, 0.6)));
      b.position.set(x * s, -0.03, 0.045);
      lower.add(b);
    });
    const hand = mk(side + 'Hand', lower, 0.27 * s, 0, 0);
    hand.add(withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.056, 16, 12), skinMat)));
  });

  // ---- trousers and shoes ----
  ['left', 'right'].forEach((side) => {
    const s = side === 'left' ? 1 : -1;
    const leg = mk(side + 'UpperLeg', hips, 0.09 * s, 0, 0);
    const m = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.078, 0.46, 6, 12), toon(C.pants)));
    m.position.y = -0.31;
    leg.add(m);
    const shoe = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.085, 16, 12), toon(C.shoe)));
    shoe.scale.set(0.95, 0.55, 1.45);
    shoe.position.set(0, -0.64, 0.05);
    leg.add(shoe);
    if (P.sole) {
      const sole = new THREE.Mesh(new THREE.SphereGeometry(0.088, 16, 8, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5), flat(0xffffff));
      sole.scale.set(0.98, 0.3, 1.48);
      sole.position.set(0, -0.655, 0.05);
      leg.add(sole);
    }
  });
  const waist = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.14, 22), toon(C.pants)));
  waist.position.y = -0.02;
  hips.add(waist);
  const hem = new THREE.Mesh(new THREE.CylinderGeometry(male ? 0.203 : 0.213, 0.205, 0.08, 24), mainMat);
  hem.position.y = 0.05;
  hips.add(hem);

  return {
    kind: 'default',
    style: look,
    gender: male ? 'male' : 'female',
    root,
    bones,
    headTop: HY + 0.36,
    headRadius: 0.32,
    face: { eyes, brows, mouthOpen, smile, blush, mouth },
    hoodie: recolor,
  };
}

// ---------------- props unlocked by level ----------------
function buildProp(id, r) {
  const g = new THREE.Group();
  if (id === 'headphones') {
    const band = withOutline(new THREE.Mesh(new THREE.TorusGeometry(r * 1.02, r * 0.07, 8, 30, Math.PI), toon(0x2b2b3a)));
    band.position.y = -r * 0.55;
    g.add(band);
    [-1, 1].forEach((s) => {
      const cup = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(r * 0.28, r * 0.28, r * 0.18, 20), toon(0xff5fa2)));
      cup.rotation.z = Math.PI / 2;
      cup.position.set(r * 1.0 * s, -r * 0.6, 0);
      g.add(cup);
    });
  } else if (id === 'party_hat') {
    const cone = withOutline(new THREE.Mesh(new THREE.ConeGeometry(r * 0.38, r * 0.9, 20), toon(0xffc93c)));
    cone.position.y = r * 0.35;
    cone.rotation.z = -0.25;
    const pom = new THREE.Mesh(new THREE.SphereGeometry(r * 0.1, 10, 8), toon(0xff5fa2));
    pom.position.set(r * 0.2, r * 0.8, 0);
    g.add(cone, pom);
  } else if (id === 'crown') {
    const base = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(r * 0.42, r * 0.42, r * 0.22, 20, 1, true), toon(0xffd34d)));
    base.material.side = THREE.DoubleSide;
    g.add(base);
    for (let i = 0; i < 5; i++) {
      const sp = new THREE.Mesh(new THREE.ConeGeometry(r * 0.08, r * 0.22, 6), toon(0xffd34d));
      const a = (i / 5) * Math.PI * 2;
      sp.position.set(Math.sin(a) * r * 0.4, r * 0.2, Math.cos(a) * r * 0.4);
      g.add(sp);
    }
  } else if (id === 'cap') {
    const dome = withOutline(new THREE.Mesh(new THREE.SphereGeometry(r * 0.62, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), toon(0x3b82f6)));
    dome.position.y = -r * 0.05;
    const brim = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(r * 0.5, r * 0.5, r * 0.05, 24, 1, false, -Math.PI / 2, Math.PI), toon(0x1e3a8a)));
    brim.position.set(0, -r * 0.03, r * 0.38);
    brim.scale.z = 1.1;
    const button = new THREE.Mesh(new THREE.SphereGeometry(r * 0.07, 10, 8), toon(0xffffff));
    button.position.y = r * 0.57;
    g.add(dome, brim, button);
  } else if (id === 'wizard_hat') {
    const cone = withOutline(new THREE.Mesh(new THREE.ConeGeometry(r * 0.5, r * 1.3, 24), toon(0x4c1d95)));
    cone.position.y = r * 0.55;
    cone.rotation.z = 0.18;
    const rim = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(r * 0.85, r * 0.85, r * 0.06, 28), toon(0x4c1d95)));
    const band = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.51, r * 0.51, r * 0.1, 24), toon(0xfacc15));
    band.position.y = r * 0.03;
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(r * 0.12), toon(0xfacc15));
    star.position.set(r * 0.16, r * 0.6, r * 0.38);
    g.add(cone, rim, band, star);
  } else if (id === 'flower') {
    const center = new THREE.Mesh(new THREE.SphereGeometry(r * 0.08, 10, 8), toon(0xfacc15));
    g.add(center);
    for (let i = 0; i < 6; i++) {
      const petal = withOutline(new THREE.Mesh(new THREE.SphereGeometry(r * 0.09, 10, 8), toon(0xff8fc7)));
      const a = (i / 6) * Math.PI * 2;
      petal.position.set(Math.cos(a) * r * 0.13, Math.sin(a) * r * 0.13, 0);
      petal.scale.set(1, 1, 0.5);
      g.add(petal);
    }
    g.position.set(r * 0.55, -r * 0.05, r * 0.45);
    g.rotation.y = 0.6;
  } else if (id === 'santa_hat') {
    const cone = withOutline(new THREE.Mesh(new THREE.ConeGeometry(r * 0.55, r * 1.0, 24), toon(0xdc2626)));
    cone.position.set(0, r * 0.42, -r * 0.05);
    cone.rotation.z = -0.5;
    const trim = withOutline(new THREE.Mesh(new THREE.TorusGeometry(r * 0.55, r * 0.12, 10, 28), toon(0xffffff)));
    trim.rotation.x = Math.PI / 2;
    const pom = new THREE.Mesh(new THREE.SphereGeometry(r * 0.14, 12, 10), toon(0xffffff));
    pom.position.set(r * 0.45, r * 0.78, -r * 0.05);
    g.add(cone, trim, pom);
  } else if (id === 'marigold') {
    // a garland of marigolds around the neck
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const f = new THREE.Mesh(new THREE.SphereGeometry(r * 0.11, 10, 8), toon(i % 2 ? 0xf59e0b : 0xf97316));
      f.position.set(Math.sin(a) * r * 0.55, -r * 1.25 - Math.max(0, Math.cos(a)) * r * 0.25, Math.cos(a) * r * 0.45);
      g.add(f);
    }
  } else if (id === 'glasses') {
    const frame = toon(0x2a2640);
    [-1, 1].forEach((s) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r * 0.24, r * 0.03, 8, 24), frame);
      ring.position.set(s * r * 0.36, -r * 0.72, r * 0.98);
      g.add(ring);
    });
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(r * 0.24, r * 0.035, r * 0.03), frame);
    bridge.position.set(0, -r * 0.72, r * 0.98);
    g.add(bridge);
  } else if (id === 'halo') {
    const halo = new THREE.Mesh(new THREE.TorusGeometry(r * 0.56, r * 0.06, 10, 32), flat(0xfde047));
    halo.rotation.x = Math.PI / 2;
    halo.position.y = r * 0.58;
    g.add(halo);
  } else if (id === 'clipboard') {
    const board = withOutline(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.26, 0.015), toon(0xc58b4a)));
    const paper = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.21), flat(0xffffff));
    paper.position.z = 0.009;
    for (let i = 0; i < 5; i++) {
      const line = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.008), flat(i === 0 ? 0x8b6cff : 0xb8b8cc));
      line.position.set(0, 0.07 - i * 0.035, 0.01);
      paper.add(line);
    }
    const clip = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.025, 0.02), toon(0x9aa0b5));
    clip.position.set(0, 0.13, 0.01);
    g.add(board, paper, clip);
  }
  return g;
}

// ---------------- Avatar ----------------
export class Avatar {
  constructor(scene) {
    this.scene = scene;
    this.holder = new THREE.Group();
    scene.add(this.holder);
    this.model = null; // {kind, root, bones, vrm?, face?, headTop, headRadius}
    this.expr = {};
    this.pose = {}; // current smoothed rotations
    this.lookTarget = new THREE.Object3D();
    scene.add(this.lookTarget);
    this.collider = null;
    this.prop = null;
    this.clipboard = null;
    this.desk = null;
    this.deskKey = '';
    this.height = TARGET_HEIGHT;
  }

  setHoodieColor(hex) {
    const m = this.model;
    if (!m || !m.hoodie) return;
    if (hex && /^#[0-9a-f]{6}$/i.test(hex)) {
      const c = new THREE.Color(hex);
      m.hoodie.main.color.copy(c);
      m.hoodie.dark.color.copy(c).multiplyScalar(0.76);
    } else {
      m.hoodie.main.color.setHex(m.hoodie.baseMain);
      m.hoodie.dark.color.setHex(m.hoodie.baseDark);
    }
  }

  setDesk(visible, items = []) {
    const key = visible ? (items || []).slice().sort().join(',') : 'off';
    if (this.deskKey === key) return;
    this.deskKey = key;
    if (this.desk) {
      this.holder.remove(this.desk);
      this.desk = null;
    }
    if (!visible) return;
    const g = new THREE.Group();
    g.position.set(0, 0.72, 0.34);
    const top = withOutline(new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.035, 0.32), toon(0xd6b084)));
    g.add(top);
    // Mini laptop
    const lapBase = withOutline(new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.015, 0.16), toon(0x94a3b8)));
    lapBase.position.set(0, 0.025, 0);
    const lapScreen = withOutline(new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.012), toon(0x475569)));
    lapScreen.position.set(0, 0.1, -0.075);
    lapScreen.rotation.x = 0.22;
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(0.21, 0.13), flat(0x7dd3fc));
    glow.position.set(0, 0, 0.008);
    lapScreen.add(glow);
    g.add(lapBase, lapScreen);
    // Optional unlocked desk props
    const set = new Set(items || []);
    if (set.has('desk_coffee')) {
      const mug = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.028, 0.065, 14), toon(0xffffff)));
      mug.position.set(0.23, 0.05, 0.04);
      const coffee = new THREE.Mesh(new THREE.CircleGeometry(0.026, 12), flat(0x5c3a21));
      coffee.rotation.x = -Math.PI / 2;
      coffee.position.y = 0.033;
      mug.add(coffee);
      g.add(mug);
    }
    if (set.has('desk_plant')) {
      const pot = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.03, 0.055, 12), toon(0xc26d48)));
      pot.position.set(-0.26, 0.045, 0.02);
      const leaves = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 10), toon(0x22c55e)));
      leaves.position.y = 0.065;
      pot.add(leaves);
      g.add(pot);
    }
    if (set.has('desk_lamp')) {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.02, 12), toon(0x334155));
      base.position.set(-0.27, 0.028, -0.08);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.14, 8), toon(0x64748b));
      stem.position.y = 0.07;
      const shade = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.06, 14), flat(0xfef08a));
      shade.position.set(0.02, 0.14, 0.02);
      shade.rotation.z = -0.35;
      base.add(stem, shade);
      g.add(base);
    }
    if (set.has('desk_cat')) {
      const cat = new THREE.Group();
      cat.position.set(0.25, 0.045, -0.06);
      const body = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.048, 14, 10), toon(0xfdba74)));
      body.scale.set(1.2, 0.8, 0.9);
      const head = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.036, 14, 10), toon(0xfdba74)));
      head.position.set(-0.045, 0.025, 0.01);
      [-1, 1].forEach((s) => {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.024, 6), toon(0xf97316));
        ear.position.set(s * 0.018, 0.035, 0);
        head.add(ear);
      });
      cat.add(body, head);
      g.add(cat);
    }
    this.desk = g;
    this.holder.add(g);
  }

  async load(url, gender, style = 'bear') {
    const seq = (this.loadSeq = (this.loadSeq || 0) + 1);
    this.dispose();
    let model = null;
    if (url) {
      try {
        model = await this.loadModel(url);
      } catch (err) {
        console.warn('Could not load the 3D avatar, using the built-in one:', err.message);
      }
      // a newer load started while this file was downloading: drop this one
      if (seq !== this.loadSeq) {
        if (model && (model.vrm || model.kind === 'glb')) VRMUtils.deepDispose(model.root);
        return null;
      }
    }
    if (!model) model = style === 'anime' ? buildDefaultCharacter(gender) : PEOPLE[style] ? buildPersonCharacter(gender, style) : buildBearCharacter(gender);
    this.model = model;
    this.holder.add(model.root);
    this.normalize();
    this.buildCollider();
    this.pose = {};
    return model.kind;
  }

  async loadModel(url) {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    const gltf = await loader.loadAsync(url);
    const vrm = gltf.userData.vrm;
    if (!vrm) return this.fromGltf(gltf);
    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    if (VRMUtils.combineSkeletons) VRMUtils.combineSkeletons(gltf.scene);
    VRMUtils.rotateVRM0(vrm);
    vrm.scene.traverse((o) => (o.frustumCulled = false));
    const bones = {};
    for (const b of [...BONES, 'leftHand', 'rightHand']) {
      const n = vrm.humanoid.getNormalizedBoneNode(b);
      if (n) bones[b] = n;
    }
    if (vrm.lookAt) vrm.lookAt.target = this.lookTarget;
    return { kind: 'vrm', root: vrm.scene, bones, vrm, headTop: 0, headRadius: 0 };
  }

  // A plain glTF model (no VRM rig): Todo bobs, leans and hops it as a whole,
  // and plays the model's own animation if it has one (an "idle" one if named so).
  fromGltf(gltf) {
    const root = gltf.scene;
    root.traverse((o) => {
      o.frustumCulled = false;
      if (o.isMesh) o.castShadow = false;
    });
    let head = null;
    root.traverse((o) => {
      if (!head && (o.isBone || o.type === 'Object3D') && /head/i.test(o.name) && !/top|end|_?nub/i.test(o.name)) head = o;
    });
    let mixer = null;
    if (gltf.animations && gltf.animations.length) {
      mixer = new THREE.AnimationMixer(root);
      const clip = gltf.animations.find((a) => /idle|stand|breath/i.test(a.name)) || gltf.animations[0];
      mixer.clipAction(clip).play();
    }
    return { kind: 'glb', root, bones: {}, mixer, headNode: head, headTop: 0, headRadius: 0 };
  }

  normalize() {
    const m = this.model;
    if (m.vrm) m.vrm.update(0);
    m.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(m.root);
    const h = box.max.y - box.min.y || 1;
    const s = TARGET_HEIGHT / h;
    m.root.scale.multiplyScalar(s);
    m.root.position.y -= box.min.y * s;
    m.root.updateMatrixWorld(true);
    this.scale = s;
    if (m.kind === 'vrm') {
      const head = m.vrm.humanoid.getRawBoneNode('head');
      const hp = new THREE.Vector3();
      head.getWorldPosition(hp);
      const top = TARGET_HEIGHT;
      m.headWorldY = hp.y;
      m.headTop = (top - hp.y) / s; // local to the raw head bone (unscaled)
      m.headRadius = ((top - hp.y) * 0.55) / s;
      m.headBone = head;
    } else if (m.kind === 'glb') {
      // the head bone if the model has one, otherwise a marker near the top of the model
      let head = m.headNode;
      if (!head) {
        head = new THREE.Object3D();
        head.position.y = (TARGET_HEIGHT * 0.86 - m.root.position.y) / s;
        m.root.add(head);
        m.root.updateMatrixWorld(true);
      }
      const hp = new THREE.Vector3();
      const ws = new THREE.Vector3();
      head.getWorldPosition(hp);
      head.getWorldScale(ws);
      const k = ws.y || s;
      const top = Math.max(TARGET_HEIGHT, hp.y + 0.12);
      m.headWorldY = hp.y;
      m.headTop = (top - hp.y) / k;
      m.headRadius = (Math.max(0.12, top - hp.y) * 0.55) / k;
      m.headBone = head;
    } else {
      m.headBone = m.bones.head;
      m.headWorldY = 0;
    }
  }

  buildCollider() {
    const box = new THREE.Box3().setFromObject(this.model.root);
    const size = new THREE.Vector3();
    box.getSize(size);
    const geo = new THREE.BoxGeometry(size.x * 0.55, size.y * 0.98, Math.max(0.3, size.z));
    const mat = new THREE.MeshBasicMaterial({ visible: false });
    this.collider = new THREE.Mesh(geo, mat);
    this.collider.position.set(0, size.y / 2, 0);
    this.holder.add(this.collider);
  }

  setProp(id) {
    if (this.propId === id) return;
    this.propId = id;
    if (this.prop) this.prop.parent.remove(this.prop);
    this.prop = null;
    if (!id || !this.model) return;
    const m = this.model;
    const r = m.headRadius;
    const p = buildProp(id, r);
    const custom = m.kind !== 'default';
    p.position.y = custom ? m.headTop - r * 0.3 : m.headTop - r * 0.05;
    if (id === 'headphones') p.position.y = custom ? m.headTop * 0.62 : 0.5;
    m.headBone.add(p);
    this.prop = p;
  }

  showClipboard(v) {
    const m = this.model;
    if (!m || m.kind === 'glb') return; // no hands to hold it
    if (!this.clipboard) {
      this.clipboard = buildProp('clipboard', 1);
      const hand = m.kind === 'vrm' ? m.vrm.humanoid.getRawBoneNode('leftHand') : m.bones.leftHand;
      if (!hand) return;
      if (m.kind === 'vrm') this.clipboard.scale.setScalar(1 / this.scale);
      this.clipboard.position.set(m.kind === 'vrm' ? 0.06 / this.scale : 0.05, 0.08 / (m.kind === 'vrm' ? this.scale : 1), 0.05);
      this.clipboard.rotation.set(-0.3, -0.6, 0);
      hand.add(this.clipboard);
    }
    this.clipboard.visible = v;
  }

  dispose() {
    if (this.model) {
      this.holder.remove(this.model.root);
      if (this.model.vrm || this.model.kind === 'glb') VRMUtils.deepDispose(this.model.root);
      if (this.model.mixer) this.model.mixer.stopAllAction();
    }
    if (this.collider) this.holder.remove(this.collider);
    if (this.desk) this.holder.remove(this.desk);
    this.model = null;
    this.prop = null;
    this.propId = null;
    this.clipboard = null;
    this.desk = null;
    this.deskKey = '';
  }

  // Apply a full pose: {bone: [x,y,z]} plus root offset, smoothed.
  applyPose(target, dt, rootY = 0) {
    const m = this.model;
    if (!m) return;
    const k = 1 - Math.exp(-dt * 12);
    for (const b of BONES) {
      const node = m.bones[b];
      if (!node) continue;
      const tgt = target[b] || [0, 0, 0];
      const cur = (this.pose[b] = this.pose[b] || [0, 0, 0]);
      for (let i = 0; i < 3; i++) cur[i] += (tgt[i] - cur[i]) * k;
      node.rotation.set(cur[0], cur[1], cur[2]);
    }
    this.holder.position.y += (rootY - this.holder.position.y) * Math.min(1, k * 1.5);
  }

  // expression weights: happy, sad, angry, surprised, relaxed, blink, aa, ih, ou, ee, oh
  applyExpressions(e) {
    const m = this.model;
    if (!m) return;
    if (m.vrm && m.vrm.expressionManager) {
      const em = m.vrm.expressionManager;
      for (const name of ['happy', 'sad', 'angry', 'surprised', 'relaxed', 'blink', 'aa', 'ih', 'ou', 'ee', 'oh']) {
        if (em.getExpression(name)) em.setValue(name, Math.max(0, Math.min(1, e[name] || 0)));
      }
      return;
    }
    if (!m.face) return; // a plain model has no face to animate
    // built-in face
    const f = m.face;
    const blink = Math.min(1, (e.blink || 0) + (e.relaxed || 0) * 0.45);
    const eyesClosedHappy = (e.happy || 0) > 0.75 && (e.aa || e.oh || 0) < 0.2;
    f.eyes.forEach((eye) => {
      const open = Math.max(0.05, 1 - blink) * (1 + (e.surprised || 0) * 0.15);
      const closed = open < 0.25 || eyesClosedHappy;
      eye.white.visible = eye.iris.visible = !closed;
      eye.lash.visible = !closed;
      eye.closed.visible = closed;
      eye.closed.rotation.z = eyesClosedHappy ? 0 : Math.PI; // ^ when happy, ‿ when sleeping
      eye.closed.position.y = eyesClosedHappy ? -0.02 : 0.01;
      eye.group.scale.y = closed ? 1 : open;
      eye.iris.position.x = (this.eyeLook?.x || 0) * 0.018;
      eye.iris.position.y = (this.eyeLook?.y || 0) * 0.018;
    });
    f.brows.forEach((b) => {
      const s = b.userData.side;
      const sad = e.sad || 0;
      const angry = e.angry || 0;
      b.rotation.z = (sad * 0.35 - angry * 0.4) * -s;
      b.position.y = 0.085 + (e.surprised || 0) * 0.03 + sad * 0.01 - angry * 0.01;
    });
    // mouth
    const aa = e.aa || 0, ih = e.ih || 0, ou = e.ou || 0, ee = e.ee || 0, oh = e.oh || 0;
    const open = Math.min(1, aa + ih * 0.5 + ou * 0.7 + ee * 0.5 + oh * 0.9 + (e.surprised || 0) * 0.5);
    const width = 1 + ih * 0.35 + ee * 0.45 - ou * 0.4 - oh * 0.15 + (e.happy || 0) * 0.15;
    f.mouthOpen.visible = open > 0.08;
    f.smile.visible = !f.mouthOpen.visible;
    f.mouthOpen.scale.set(width * 0.95, 0.25 + open * 1.0, 1);
    const sadMouth = (e.sad || 0) > 0.3;
    f.smile.rotation.z = sadMouth ? 0 : Math.PI;
    f.smile.position.y = sadMouth ? -0.015 : 0;
    f.smile.scale.set(0.85 + (e.happy || 0) * 0.5, 0.7 + (e.happy || 0) * 0.5, 1);
    const blushBase = m.style === 'bear' ? 0.5 : 0.25;
    f.blush.forEach((b) => (b.material.opacity = blushBase + (e.happy || 0) * 0.35));
  }

  setEyeLook(x, y) {
    this.eyeLook = { x, y };
  }

  update(dt) {
    if (this.model && this.model.vrm) this.model.vrm.update(dt);
    if (this.model && this.model.mixer) this.model.mixer.update(dt);
    if (this.model && this.model.bones.ahoge) {
      this.model.bones.ahoge.rotation.x = Math.sin(performance.now() / 300) * 0.08;
    }
    if (this.model && this.model.bones.ears) {
      // a soft ear wiggle now and then
      const t = performance.now() / 1000;
      const flick = Math.max(0, Math.sin(t * 0.9)) ** 12;
      this.model.bones.ears.forEach((ear, i) => {
        const s = i ? 1 : -1;
        ear.rotation.z = -0.35 * s + Math.sin(t * 2 + i) * 0.04 + flick * 0.35 * s * (i ? 1 : 0.6);
      });
    }
  }

  hit(raycaster) {
    return this.collider ? raycaster.intersectObject(this.collider, false).length > 0 : false;
  }

  headScreenY(camera, h) {
    const v = new THREE.Vector3(0, TARGET_HEIGHT * 1.02 + this.holder.position.y, 0);
    v.project(camera);
    return ((1 - v.y) / 2) * h;
  }
}
