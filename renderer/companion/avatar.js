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
// A big-headed cartoon person on the same bones as the others, so every gesture works.
// Office: grey suit, green striped tie and round glasses; the outfit colour recolours the tie.
// Casual: open yellow jacket over a white tee, brown trousers and sneakers; the outfit colour recolours the jacket.
// Male: swept-up quiff. Female: a neat bob.
function buildOfficeCharacter(gender = 'female', outfit = 'office') {
  const male = gender === 'male';
  const casual = outfit === 'casual';
  const C = {
    skin: 0xf3c6a5, skinDark: 0xe8a98a, hair: male ? 0x5a3a26 : 0x45291b, hairHi: male ? 0x80593d : 0x6a4330,
    suit: 0x5d6266, suitDark: 0x464a4e, shirt: 0xbfe6c9, tie: 0x2f9e4a, tieDark: 0x1d3b2a,
    pants: 0x3f4347, shoe: 0x24211f, iris: 0x6b3f1f, rim: 0x1c1714, mouth: 0x8a2e3a, blush: 0xff9f8f,
  };
  if (casual) Object.assign(C, { suit: 0xf6b21b, suitDark: 0xe0960c, shirt: 0xf4f2ee, pants: 0x5b3b26, shoe: 0xf4a81a, iris: 0x4a2c17 });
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

  // suit jacket with lapels over a light-green shirt and a striped tie
  const suitMat = toon(C.suit);
  const suitDarkMat = toon(C.suitDark);
  const shirtMat = toon(C.shirt);
  const torso = withOutline(new THREE.Mesh(male ? new THREE.CylinderGeometry(0.22, 0.2, 0.5, 28) : new THREE.CylinderGeometry(0.19, 0.21, 0.48, 28), suitMat));
  torso.position.y = 0.06;
  chest.add(torso);
  const front = (w, h, mat, x, y, z, rz = 0, depth = 0.01) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, depth), mat);
    m.position.set(x, y, z);
    m.rotation.z = rz;
    chest.add(m);
    return m;
  };
  const fz = male ? 0.222 : 0.2; // front of the jacket at the chest
  let tieMat, tieDarkMat, pocketMat;
  if (casual) {
    // open jacket over a white tee: the tee front, the jacket's front edges, pockets and snaps
    const tee = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.46), shirtMat);
    tee.position.set(0, 0.06, fz - 0.002);
    chest.add(tee);
    [-1, 1].forEach((s) => {
      withOutline(front(0.05, 0.48, suitMat, 0.095 * s, 0.06, fz + 0.004, 0, 0.016), 1.05).rotation.y = 0.35 * s;
      front(0.07, 0.07, suitDarkMat, 0.13 * s, -0.13, fz - 0.03, 0, 0.01).rotation.y = 0.55 * s; // pocket
      const snap = new THREE.Mesh(new THREE.SphereGeometry(0.01, 8, 6), flat(0xffffff));
      snap.position.set(0.095 * s, -0.16, fz + 0.014);
      chest.add(snap);
    });
    // stand-up collar around the neck
    const jacketCollar = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.08, 20, 1, true, Math.PI * 0.62, Math.PI * 1.76), suitMat), 1.04);
    jacketCollar.position.y = 0.31;
    chest.add(jacketCollar);
    tieMat = suitMat;
    tieDarkMat = suitDarkMat;
    pocketMat = suitDarkMat;
  } else {
    // the shirt shows in a V between the lapels
    const vShape = new THREE.Shape();
    vShape.moveTo(-0.085, 0.3);
    vShape.lineTo(0.085, 0.3);
    vShape.lineTo(0, -0.02);
    vShape.closePath();
    const vee = new THREE.Mesh(new THREE.ShapeGeometry(vShape), shirtMat);
    vee.position.z = fz - 0.004;
    chest.add(vee);
    [-1, 1].forEach((s) => {
      // each lapel lies along one edge of the V, leaning outwards at the top
      const lapel = withOutline(front(0.055, 0.31, suitDarkMat, 0.07 * s, 0.14, fz + 0.003, -0.27 * s, 0.012), 1.05);
      lapel.rotation.y = 0.25 * s;
      const collar = front(0.07, 0.045, shirtMat, 0.04 * s, 0.29, fz + 0.004, 0.55 * s, 0.012); // shirt collar points
      collar.rotation.x = -0.3;
    });
    // tie: knot, blade, pointed tip and diagonal stripes
    tieMat = toon(C.tie);
    tieDarkMat = toon(C.tieDark);
    front(0.045, 0.04, tieMat, 0, 0.27, fz + 0.01, 0, 0.02);
    const blade = front(0.05, 0.22, tieMat, 0, 0.13, fz + 0.008, 0, 0.012);
    const tip = front(0.036, 0.036, tieMat, 0, 0.02, fz + 0.008, Math.PI / 4, 0.012);
    [0.2, 0.13, 0.06].forEach((y) => {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.009, 0.004), tieDarkMat);
      stripe.position.set(0, y - 0.13, 0.008);
      stripe.rotation.z = 0.55;
      blade.add(stripe);
    });
    tip.raycast = blade.raycast = () => {};
    // pocket square on the left breast, and jacket buttons
    pocketMat = toon(C.tie);
    front(0.075, 0.022, pocketMat, 0.115, 0.1, fz - 0.02, 0, 0.012).rotation.y = 0.5;
    front(0.08, 0.008, suitDarkMat, 0.115, 0.085, fz - 0.02, 0, 0.014).rotation.y = 0.5;
    [-0.05, -0.13].forEach((y) => {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 8), toon(C.tieDark));
      b.position.set(0.03, y, fz - 0.004);
      chest.add(b);
    });
  }
  const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.1, 14), toon(C.skin));
  neck.add(neckMesh);
  const shirtCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.09, 0.05, 18, 1, true), shirtMat);
  shirtCollar.position.y = -0.03;
  neck.add(shirtCollar);

  // head: big and a little long, with ears and a round nose
  const HY = 0.29;
  const headMesh = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.3, 40, 32), toon(C.skin)), 1.03);
  headMesh.scale.set(0.95, 1.05, 0.95);
  headMesh.position.y = HY;
  head.add(headMesh);
  [-1, 1].forEach((s) => {
    const ear = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 12), toon(C.skin)), 1.06);
    ear.scale.set(0.5, 1, 0.8);
    ear.position.set(0.285 * s, HY - 0.02, 0);
    head.add(ear);
  });

  // hair
  const hairMat = toon(C.hair);
  const hairHiMat = toon(C.hairHi);
  const cap = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.31, 40, 20, 0, Math.PI * 2, 0, Math.PI * 0.42), hairMat), 1.025);
  cap.scale.set(0.98, 1.06, 0.98);
  cap.position.set(0, HY + 0.02, -0.012);
  head.add(cap);
  const back = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.315, 40, 24, Math.PI, Math.PI, 0, Math.PI * (male ? 0.62 : 0.8)), hairMat), 1.02);
  back.scale.set(0.98, 1.05, 0.98);
  back.position.set(0, HY + 0.01, -0.015);
  head.add(back);
  if (male) {
    // swept-up quiff: a few rounded tufts brushed up and back from the forehead
    [[-0.1, 0.25, -0.25], [0, 0.29, -0.05], [0.1, 0.27, 0.2], [0.04, 0.22, 0.05]].forEach(([x, y, rz], i) => {
      const tuft = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.1, 20, 14), i === 3 ? hairHiMat : hairMat), 1.05);
      tuft.scale.set(0.75, 0.5, 1.5);
      tuft.position.set(x, HY + y, 0.08 + (i === 3 ? 0.08 : 0));
      tuft.rotation.set(-0.75, 0, rz);
      head.add(tuft);
    });
    [-1, 1].forEach((s) => {
      const side = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.09, 14, 10), hairMat), 1.05);
      side.scale.set(0.45, 1.1, 1);
      side.position.set(0.27 * s, HY + 0.08, -0.02);
      head.add(side);
    });
  } else {
    // neat bob that frames the face, with a side-swept fringe
    [-1, 1].forEach((s) => {
      const side = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.14, 18, 14), hairMat), 1.04);
      side.scale.set(0.55, 1.25, 0.95);
      side.position.set(0.255 * s, HY - 0.04, 0.03);
      head.add(side);
    });
    const fringe = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.15, 24, 16), hairMat), 1.05);
    fringe.scale.set(1.5, 0.55, 0.9);
    fringe.position.set(-0.05, HY + 0.22, 0.14);
    fringe.rotation.set(-0.45, 0, 0.35);
    head.add(fringe);
    const shine = new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 10), hairHiMat);
    shine.scale.set(2, 0.3, 1);
    shine.position.set(-0.08, HY + 0.27, 0.16);
    shine.rotation.set(-0.45, 0, 0.35);
    head.add(shine);
  }

  // face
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
  // round black glasses sit just in front of the eyes (office look only)
  const rimMat = flat(C.rim);
  (casual ? [] : [-1, 1]).forEach((s) => {
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.0095, 8, 32), rimMat);
    onFace(rim, 0.105 * s, -0.01, 0.028);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.066, 28), new THREE.MeshBasicMaterial({ color: 0xdff3ff, transparent: true, opacity: 0.12 }));
    lens.position.z = -0.002;
    rim.add(lens);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.25), rimMat);
    arm.position.set(0.245 * s, -0.01, -0.02);
    arm.rotation.y = -0.18 * s;
    face.add(arm);
  });
  if (!casual) {
    const bridge = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.007, 6, 14, Math.PI), rimMat);
    onFace(bridge, 0, 0.0, 0.05);
  }
  const brows = [-1, 1].map((s) => {
    const b = new THREE.Mesh(new THREE.CapsuleGeometry(male ? 0.017 : 0.011, male ? 0.07 : 0.06, 4, 8), flat(0x2b1d14));
    b.rotation.z = Math.PI / 2 + 0.12 * s;
    const g = new THREE.Group();
    g.add(b);
    onFace(g, 0.108 * s, 0.085, casual ? 0.006 : 0.03);
    g.userData.side = s;
    return g;
  });
  const nose = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.042, 16, 12), toon(C.skinDark)), 1.05);
  nose.scale.set(1, 0.85, 0.9);
  onFace(nose, 0, -0.085, 0.012);
  const mouthOpen = new THREE.Mesh(new THREE.CircleGeometry(0.032, 24), flat(C.mouth));
  const teeth = new THREE.Mesh(new THREE.CircleGeometry(0.028, 18, 0, Math.PI), flat(0xffffff));
  teeth.scale.y = 0.45;
  teeth.position.set(0, 0.004, 0.001);
  mouthOpen.add(teeth);
  const smile = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.0075, 6, 22, Math.PI), flat(0x5a2a2a));
  smile.rotation.z = Math.PI;
  const mouth = new THREE.Group();
  mouth.add(mouthOpen, smile);
  onFace(mouth, 0, -0.165, 0.002);
  const blush = [-1, 1].map((s) => onFace(new THREE.Mesh(new THREE.CircleGeometry(0.04, 20), flat(C.blush, { transparent: true, opacity: 0.25 })), 0.19 * s, -0.11, 0.002));
  blush.forEach((b) => { b.scale.y = 0.55; });

  // arms in suit sleeves with shirt cuffs and three cuff buttons
  ['left', 'right'].forEach((side) => {
    const s = side === 'left' ? 1 : -1;
    const upper = mk(side + 'UpperArm', chest, 0.2 * s, 0.22, 0);
    const u = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.062, 0.18, 6, 12), suitMat));
    u.rotation.z = Math.PI / 2;
    u.position.x = 0.12 * s;
    upper.add(u);
    const lower = mk(side + 'LowerArm', upper, 0.27 * s, 0, 0);
    const l = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.057, 0.15, 6, 12), suitMat));
    l.rotation.z = Math.PI / 2;
    l.position.x = 0.1 * s;
    lower.add(l);
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(casual ? 0.06 : 0.05, casual ? 0.06 : 0.05, 0.04, 16), casual ? suitDarkMat : shirtMat);
    cuff.rotation.z = Math.PI / 2;
    cuff.position.x = 0.215 * s;
    lower.add(cuff);
    (casual ? [] : [0.13, 0.155, 0.18]).forEach((x) => {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.009, 8, 6), tieMat);
      b.position.set(x * s, -0.03, 0.045);
      lower.add(b);
    });
    const hand = mk(side + 'Hand', lower, 0.27 * s, 0, 0);
    hand.add(withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.056, 16, 12), toon(C.skin))));
  });

  // trousers and polished shoes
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
    if (casual) {
      const sole = new THREE.Mesh(new THREE.SphereGeometry(0.088, 16, 8, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5), flat(0xffffff));
      sole.scale.set(0.98, 0.3, 1.48);
      sole.position.set(0, -0.655, 0.05);
      leg.add(sole);
    }
  });
  const waist = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.14, 22), toon(C.pants)));
  waist.position.y = -0.02;
  hips.add(waist);
  const hem = new THREE.Mesh(new THREE.CylinderGeometry(male ? 0.203 : 0.213, 0.205, 0.08, 24), suitMat);
  hem.position.y = 0.05;
  hips.add(hem);

  return {
    kind: 'default',
    style: outfit,
    gender: male ? 'male' : 'female',
    root,
    bones,
    headTop: HY + 0.36,
    headRadius: 0.32,
    face: { eyes, brows, mouthOpen, smile, blush, mouth },
    hoodie: casual
      ? { main: suitMat, dark: suitDarkMat, baseMain: C.suit, baseDark: C.suitDark }
      : { main: tieMat, dark: pocketMat, baseMain: C.tie, baseDark: C.tie },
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
    if (!model) model = style === 'anime' ? buildDefaultCharacter(gender) : style === 'office' || style === 'casual' ? buildOfficeCharacter(gender, style) : buildBearCharacter(gender);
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
