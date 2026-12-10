import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Builds the static scene for a map layout: few draw calls via merged geometry + instancing.
function windowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#6f8297';
  g.fillRect(10, 12, 44, 34);
  g.fillStyle = '#93a7bb';
  g.fillRect(10, 12, 44, 8);
  g.fillStyle = '#e6e6e6';
  g.fillRect(0, 56, 64, 8);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function colorize(geo, color) {
  const c = new THREE.Color(color);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

// Box with UVs in world units so the window texture tiles per floor (4 m x 3.6 m).
function facadeBox(w, h, d) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv;
  for (let face = 0; face < 6; face++) {
    for (let k = 0; k < 4; k++) {
      const i = face * 4 + k;
      if (face === 2 || face === 3) { uv.setXY(i, 0.02, 0.02); continue; }
      const span = face < 2 ? d : w;
      uv.setXY(i, uv.getX(i) * Math.max(1, Math.round(span / 4)), uv.getY(i) * Math.max(1, Math.round(h / 3.6)));
    }
  }
  return geo;
}

export function buildMapVisual(map) {
  const group = new THREE.Group();
  const facades = [], props = [], plinths = [], trees = [];

  for (const o of map.objects) {
    switch (o.kind) {
      case 'building': {
        const g = colorize(facadeBox(o.w, o.h, o.d), o.color);
        g.translate(o.x, o.h / 2, o.z);
        facades.push(g);
        // Roof rim + rooftop unit
        const rim = colorize(new THREE.BoxGeometry(o.w + 0.4, 0.6, o.d + 0.4), 0x77736d);
        rim.translate(o.x, o.h + 0.1, o.z);
        props.push(rim);
        if (o.h > 15) {
          const unit = colorize(new THREE.BoxGeometry(o.w * 0.3, 2, o.d * 0.25), 0x9a9da1);
          unit.translate(o.x + o.w * 0.15, o.h + 1.2, o.z - o.d * 0.15);
          props.push(unit);
        }
        break;
      }
      case 'box':
      case 'deck': {
        const g = colorize(new THREE.BoxGeometry(o.w, o.h, o.d), o.color);
        g.translate(o.x, o.y + o.h / 2, o.z);
        props.push(g);
        break;
      }
      case 'tank': {
        const g = colorize(new THREE.CylinderGeometry(o.r, o.r, o.h, 20), o.color);
        g.translate(o.x, o.h / 2, o.z);
        props.push(g);
        const cap = colorize(new THREE.CylinderGeometry(o.r * 0.6, o.r, 1.4, 20), 0xb0b3b6);
        cap.translate(o.x, o.h + 0.7, o.z);
        props.push(cap);
        break;
      }
      case 'plinth': {
        const color = o.style === 'plaza' ? 0xc9c2b3 : 0xa9a9a6;
        const g = colorize(new THREE.BoxGeometry(o.w, 0.3, o.d), color);
        g.translate(o.x, 0.15, o.z);
        plinths.push(g);
        if (o.style !== 'plaza') {
          const lawn = colorize(new THREE.BoxGeometry(o.w - 8, 0.1, o.d - 8), 0x7d9a5c);
          lawn.translate(o.x, 0.33, o.z);
          plinths.push(lawn);
        }
        break;
      }
      case 'tree':
        trees.push(o);
        break;
    }
  }

  const facadeMat = new THREE.MeshLambertMaterial({ map: windowTexture(), vertexColors: true });
  const buildings = new THREE.Mesh(mergeGeometries(facades), facadeMat);
  buildings.castShadow = buildings.receiveShadow = true;
  group.add(buildings);

  const propMesh = new THREE.Mesh(mergeGeometries(props), new THREE.MeshLambertMaterial({ vertexColors: true }));
  propMesh.castShadow = propMesh.receiveShadow = true;
  group.add(propMesh);

  const plinthMesh = new THREE.Mesh(mergeGeometries(plinths), new THREE.MeshLambertMaterial({ vertexColors: true }));
  plinthMesh.receiveShadow = true;
  group.add(plinthMesh);

  // Ground (asphalt) + lane markings
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400), new THREE.MeshLambertMaterial({ color: 0x5f6268 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);

  const dashes = [];
  const lines = [-200, -120, -40, 40, 120, 200];
  for (const l of lines) {
    for (let t = -236; t <= 236; t += 10) {
      const nearCross = lines.some((c) => Math.abs(t - c) < 12);
      if (nearCross) continue;
      dashes.push([l, t, true]);
      if (Math.abs(l) <= 200) dashes.push([t, l, false]);
    }
  }
  const dashMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.35, 0.05, 4), new THREE.MeshLambertMaterial({ color: 0xe8e4d6 }), dashes.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
  dashes.forEach(([x, z, alongZ], i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), alongZ ? 0 : Math.PI / 2);
    m4.compose(p.set(x, 0.03, z), q, s);
    dashMesh.setMatrixAt(i, m4);
  });
  dashMesh.receiveShadow = true;
  group.add(dashMesh);

  // Trees
  const trunkGeo = new THREE.CylinderGeometry(0.35, 0.5, 4, 6).translate(0, 2, 0);
  const crownGeo = new THREE.IcosahedronGeometry(3.2, 0).translate(0, 6.2, 0);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: 0x6b4f37 }), trees.length);
  const crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshLambertMaterial({ color: 0x4f7f3a, flatShading: true }), trees.length);
  const crownColor = new THREE.Color();
  trees.forEach((t, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (t.x * 13.1 + t.z * 7.7) % 6.28);
    m4.compose(p.set(t.x, 0, t.z), q, s.set(t.s, t.s, t.s));
    trunks.setMatrixAt(i, m4);
    crowns.setMatrixAt(i, m4);
    crowns.setColorAt(i, crownColor.setHSL(0.24 + ((i * 0.137) % 0.08), 0.42, 0.33 + ((i * 0.311) % 0.1)));
  });
  trunks.castShadow = crowns.castShadow = true;
  group.add(trunks, crowns);

  return group;
}

// Gradient sky dome (not affected by fog).
export function buildSky() {
  const geo = new THREE.SphereGeometry(1500, 24, 12);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const top = new THREE.Color(0x4f8fd6), horizon = new THREE.Color(0xd4e6f5), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, pos.getY(i) / 1500);
    c.copy(horizon).lerp(top, Math.pow(t, 0.6));
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
}
