import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../core/rng.js';
import * as TX from './textures.js';

// Builds the static scene for a map layout. Geometry is merged per material and small repeated
// props are instanced, so the whole city costs ~20 draw calls.

function colorize(geo, color, intensity = 1) {
  const c = new THREE.Color(color).multiplyScalar(intensity);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

// Planar UVs in world units (call after positioning): tops use x/z, sides use the wall plane.
function worldUV(geo, su, sv = su) {
  const pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i));
    if (ny > 0.5) uv.setXY(i, x / su, z / su);
    else if (nx > 0.5) uv.setXY(i, z / su, y / sv);
    else uv.setXY(i, x / su, y / sv);
  }
  return geo;
}

// Facade box: UVs fit whole texture tiles (2 bays x 2 floors = 8 m x 7.2 m) onto each wall.
function facadeBox(w, h, d) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv;
  for (let face = 0; face < 6; face++) {
    for (let k = 0; k < 4; k++) {
      const i = face * 4 + k;
      if (face === 2 || face === 3) { uv.setXY(i, 0.01, 0.99); continue; }
      const span = face < 2 ? d : w;
      uv.setXY(i, uv.getX(i) * Math.max(1, Math.round(span / 8)), uv.getY(i) * (h / 7.2));
    }
  }
  return geo;
}

const STYLE_OF = { house: 'house', office: 'office', tower: 'tower', warehouse: 'warehouse' };

export function buildMapVisual(map) {
  const group = new THREE.Group();
  const rnd = mulberry32(4242);
  const facades = { house: [], office: [], tower: [], warehouse: [] };
  const roofs = [], concrete = [], metal = [], containers = [], tanks = [], neon = [];
  const sidewalks = [], plazas = [], lawns = [], trees = [], beacons = [], roadDecks = [];
  const white = new THREE.Color(0xffffff);

  for (const o of map.objects) {
    switch (o.kind) {
      case 'building': {
        const style = STYLE_OF[o.style] || 'office';
        let tint = new THREE.Color(o.color);
        if (style === 'tower') tint.lerp(white, 0.45);
        const g = colorize(facadeBox(o.w, o.h, o.d), tint);
        g.translate(o.x, o.h / 2, o.z);
        facades[style].push(g);

        // Roof: gravel slab, parapet, rooftop machinery
        const roof = new THREE.BoxGeometry(o.w - 0.5, 0.2, o.d - 0.5).translate(o.x, o.h + 0.05, o.z);
        roofs.push(worldUV(roof, 6));
        const ph = style === 'house' ? 0.5 : 1.0;
        for (const [w, d, dx, dz] of [[o.w + 0.3, 0.5, 0, (o.d + 0.3) / 2 - 0.25], [o.w + 0.3, 0.5, 0, -(o.d + 0.3) / 2 + 0.25],
          [0.5, o.d + 0.3, (o.w + 0.3) / 2 - 0.25, 0], [0.5, o.d + 0.3, -(o.w + 0.3) / 2 + 0.25, 0]]) {
          concrete.push(worldUV(new THREE.BoxGeometry(w, ph, d).translate(o.x + dx, o.h + ph / 2, o.z + dz), 4));
        }
        if (o.h > 14) {
          const units = 1 + Math.floor(rnd() * 3);
          for (let i = 0; i < units; i++) {
            const uw = 2 + rnd() * 3, ud = 2 + rnd() * 2.5, uh = 1.2 + rnd() * 1.6;
            const ux = o.x + (rnd() - 0.5) * (o.w - uw - 2), uz = o.z + (rnd() - 0.5) * (o.d - ud - 2);
            metal.push(worldUV(new THREE.BoxGeometry(uw, uh, ud).translate(ux, o.h + uh / 2, uz), 4));
          }
        }
        if (style === 'tower' || o.h > 45) {
          // Elevator housing, antenna, warning beacon, glowing roof edge
          const hx = o.x - o.w * 0.18, hz = o.z + o.d * 0.15;
          concrete.push(worldUV(new THREE.BoxGeometry(o.w * 0.3, 3.2, o.d * 0.3).translate(hx, o.h + 1.6, hz), 4));
          const ah = 6 + rnd() * 8;
          metal.push(new THREE.CylinderGeometry(0.12, 0.2, ah, 6).translate(hx, o.h + 3.2 + ah / 2, hz));
          beacons.push(new THREE.Vector3(hx, o.h + 3.3 + ah, hz));
          if (rnd() < 0.6) {
            const c = [0x7fe8ff, 0xffffff, 0xffb35c, 0x9d8bff][Math.floor(rnd() * 4)];
            for (const [w, d, dx, dz] of [[o.w + 0.4, 0.25, 0, (o.d + 0.4) / 2], [o.w + 0.4, 0.25, 0, -(o.d + 0.4) / 2],
              [0.25, o.d + 0.4, (o.w + 0.4) / 2, 0], [0.25, o.d + 0.4, -(o.w + 0.4) / 2, 0]]) {
              neon.push(colorize(new THREE.BoxGeometry(w, 0.3, d).translate(o.x + dx, o.h - 1.2, o.z + dz), c, 2.5));
            }
          }
        }
        break;
      }
      case 'box': {
        const g = new THREE.BoxGeometry(o.w, o.h, o.d).translate(o.x, o.y + o.h / 2, o.z);
        if (o.style === 'container') {
          containers.push(colorize(worldUV(g, 2.5), o.color));
          // door frame strip on the ends
        } else {
          concrete.push(worldUV(g, 4));
        }
        break;
      }
      case 'deck': {
        const g = new THREE.BoxGeometry(o.w, o.h, o.d).translate(o.x, o.y + o.h / 2, o.z);
        if (o.style === 'rail') metal.push(worldUV(g, 4));
        else {
          concrete.push(worldUV(g, 6));
          roadDecks.push(o);
        }
        break;
      }
      case 'tank': {
        const g = new THREE.CylinderGeometry(o.r, o.r, o.h, 28).translate(o.x, o.h / 2, o.z);
        const uv = g.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (o.r * 2 * Math.PI / 4), uv.getY(i) * (o.h / 4));
        tanks.push(g);
        tanks.push(new THREE.CylinderGeometry(o.r * 0.55, o.r, 1.4, 28).translate(o.x, o.h + 0.7, o.z));
        // ladder-ish ring and pipe
        metal.push(new THREE.TorusGeometry(o.r + 0.1, 0.12, 6, 28).rotateX(Math.PI / 2).translate(o.x, o.h * 0.5, o.z));
        metal.push(new THREE.CylinderGeometry(0.35, 0.35, o.h + 1.5, 8).translate(o.x + o.r + 0.5, (o.h + 1.5) / 2, o.z));
        break;
      }
      case 'plinth': {
        const g = new THREE.BoxGeometry(o.w, 0.3, o.d).translate(o.x, 0.15, o.z);
        if (o.style === 'plaza') plazas.push(worldUV(g, 6));
        else {
          sidewalks.push(worldUV(g, 8));
          lawns.push(worldUV(new THREE.BoxGeometry(o.w - 8, 0.1, o.d - 8).translate(o.x, 0.33, o.z), 6));
        }
        break;
      }
      case 'tree':
        trees.push(o);
        break;
    }
  }

  const add = (geos, mat, cast = true, receive = true) => {
    if (!geos.length) return null;
    const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    group.add(mesh);
    return mesh;
  };

  const fs = TX.facadeSets();
  const mats = (group.userData.mats = {
    house: TX.pbr(fs.house, { vertexColors: true, bumpScale: 1.5 }),
    office: TX.pbr(fs.office, { vertexColors: true, bumpScale: 1.2 }),
    tower: TX.pbr(fs.tower, { vertexColors: true, bumpScale: 0.8, env: 1.3 }),
    warehouse: TX.pbr(fs.warehouse, { vertexColors: true, bumpScale: 2 }),
    roofs: TX.pbr(TX.roofGravel(), { bumpScale: 2 }),
    concrete: TX.pbr(TX.concrete(), { bumpScale: 1 }),
    metal: TX.pbr(TX.brushedMetal(), { color: 0xb9bdc2 }),
    containers: TX.pbr(TX.corrugated(), { vertexColors: true, bumpScale: 3 }),
    tanks: TX.pbr(TX.brushedMetal(), { color: 0xf2f3f4, env: 1.2 }),
    sidewalks: TX.pbr(TX.sidewalk(), { bumpScale: 1.5 }),
    plazas: TX.pbr(TX.pavers(), { bumpScale: 2 }),
    lawns: TX.pbr(TX.grass(), { bumpScale: 2 }),
  });
  add(facades.house, mats.house);
  add(facades.office, mats.office);
  add(facades.tower, mats.tower);
  add(facades.warehouse, mats.warehouse);
  add(roofs, mats.roofs, false, true);
  add(concrete, mats.concrete);
  add(metal, mats.metal);
  const cont = add(containers, mats.containers);
  if (cont) cont.userData.smallCaster = true; // casts shadows only at higher shadow levels
  add(tanks, mats.tanks);
  add(sidewalks, mats.sidewalks, false, true);
  add(plazas, mats.plazas, false, true);
  add(lawns, mats.lawns, false, true);
  add(neon, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }), false, false);

  // Ground (asphalt)
  const asphaltSet = TX.asphalt();
  const groundGeo = worldUV(new THREE.PlaneGeometry(1400, 1400).rotateX(-Math.PI / 2), 16);
  const asphaltMat = (mats.asphalt = TX.pbr(asphaltSet, { bumpScale: 1.5 }));
  const ground = new THREE.Mesh(groundGeo, asphaltMat);
  ground.receiveShadow = true;
  group.add(ground);

  // Road surface on the elevated highways
  for (const o of roadDecks) {
    const top = worldUV(new THREE.BoxGeometry(o.w - 1.6, 0.06, o.d).translate(o.x, o.y + o.h + 0.03, o.z), 16);
    const mesh = new THREE.Mesh(top, asphaltMat);
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // Lane markings + crosswalks (instanced)
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const lines = [-200, -120, -40, 40, 120, 200];
  const dashes = [];
  for (const l of lines) {
    for (let t = -236; t <= 236; t += 10) {
      if (lines.some((c) => Math.abs(t - c) < 13)) continue;
      dashes.push([l, 0.03, t, true]);
      if (Math.abs(l) <= 200) dashes.push([t, 0.03, l, false]);
    }
  }
  for (const o of roadDecks) for (let t = -236; t <= 236; t += 10) dashes.push([o.x, o.y + o.h + 0.07, t, true]);
  const stripes = [];
  for (const a of lines) {
    for (const b of lines) {
      for (const sgn of [-1, 1]) {
        for (let k = -6; k <= 6; k += 1.5) {
          stripes.push([a + k, b + sgn * 10.5, true]); // crossing the road along z
          stripes.push([a + sgn * 10.5, b + k, false]); // crossing the road along x
        }
      }
    }
  }
  const markMat = new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.6 });
  const dashMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.35, 0.05, 4), markMat, dashes.length);
  dashes.forEach(([x, y, z, alongZ], i) => {
    q.setFromAxisAngle(up, alongZ ? 0 : Math.PI / 2);
    dashMesh.setMatrixAt(i, m4.compose(p.set(x, y, z), q, s));
  });
  const stripeMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.7, 0.05, 3.2), markMat, stripes.length);
  stripes.forEach(([x, z, alongZ], i) => {
    q.setFromAxisAngle(up, alongZ ? 0 : Math.PI / 2);
    stripeMesh.setMatrixAt(i, m4.compose(p.set(x, 0.035, z), q, s));
  });
  dashMesh.receiveShadow = stripeMesh.receiveShadow = true;
  group.add(dashMesh, stripeMesh);

  // Street lights along the block edges, facing the street
  const lampSpots = [];
  for (const o of map.objects) {
    if (o.kind !== 'plinth') continue;
    const e = o.w / 2 - 1.2;
    for (const t of [-22, 0, 22]) {
      lampSpots.push([o.x + t, o.z + e, 0], [o.x + t, o.z - e, Math.PI], [o.x + e, o.z + t, Math.PI / 2], [o.x - e, o.z + t, -Math.PI / 2]);
    }
  }
  const poleGeo = mergeGeometries([
    new THREE.CylinderGeometry(0.12, 0.18, 8, 8).translate(0, 4, 0),
    new THREE.BoxGeometry(0.16, 0.16, 2.4).translate(0, 7.9, 1.1),
  ]);
  const headGeo = new THREE.BoxGeometry(0.5, 0.18, 0.9).translate(0, 7.78, 2.1);
  const poles = new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ color: 0x3b4047, roughness: 0.5, metalness: 0.6 }), lampSpots.length);
  const heads = new THREE.InstancedMesh(headGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.45, 1.15), toneMapped: false }), lampSpots.length);
  lampSpots.forEach(([x, z, rot], i) => {
    q.setFromAxisAngle(up, rot);
    m4.compose(p.set(x, 0.3, z), q, s);
    poles.setMatrixAt(i, m4);
    heads.setMatrixAt(i, m4);
  });
  poles.castShadow = true;
  poles.userData.smallCaster = true;
  group.add(poles, heads);

  // Trees: trunk + clustered crown, colour varied per instance
  const trunkGeo = new THREE.CylinderGeometry(0.3, 0.5, 4.5, 7).translate(0, 2.25, 0);
  const crownGeo = mergeGeometries([
    new THREE.IcosahedronGeometry(2.9, 1).translate(0, 6.4, 0),
    new THREE.IcosahedronGeometry(2.2, 1).translate(1.6, 5.4, 0.6),
    new THREE.IcosahedronGeometry(2.1, 1).translate(-1.4, 5.6, -0.8),
    new THREE.IcosahedronGeometry(1.8, 1).translate(0.2, 8.2, -0.3),
  ]);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x5e4530, roughness: 0.95 }), trees.length);
  const crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, flatShading: true }), trees.length);
  const crownColor = new THREE.Color();
  trees.forEach((t, i) => {
    q.setFromAxisAngle(up, (t.x * 13.1 + t.z * 7.7) % 6.28);
    m4.compose(p.set(t.x, 0, t.z), q, s.set(t.s, t.s, t.s));
    trunks.setMatrixAt(i, m4);
    crowns.setMatrixAt(i, m4);
    crowns.setColorAt(i, crownColor.setHSL(0.22 + ((i * 0.137) % 0.09), 0.5, 0.3 + ((i * 0.311) % 0.12)));
  });
  s.set(1, 1, 1);
  trunks.castShadow = crowns.castShadow = true;
  trunks.userData.smallCaster = crowns.userData.smallCaster = true;
  crowns.receiveShadow = true;
  group.add(trunks, crowns);

  // Red aircraft warning beacons on tall buildings (blink, see update)
  let beaconMat = null;
  if (beacons.length) {
    beaconMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.4, 0.3), toneMapped: false });
    const bm = new THREE.InstancedMesh(new THREE.SphereGeometry(0.45, 8, 6), beaconMat, beacons.length);
    beacons.forEach((v, i) => bm.setMatrixAt(i, m4.compose(v, q.identity(), s)));
    group.add(bm);
  }

  group.userData.update = (time) => {
    if (beaconMat) beaconMat.color.setRGB(1, 0.1, 0.08).multiplyScalar((time % 1.6) < 0.25 ? 4.5 : 0.35);
  };
  return group;
}
