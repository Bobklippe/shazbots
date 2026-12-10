import * as THREE from 'three';

// Procedural daylight sky: gradient, sun disc with halo, drifting fbm clouds.
// Rendered as a dome around the camera; also baked once into an environment map for reflections.
export const SKY_HORIZON = new THREE.Color(0xc8dcee);

const vert = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww; // always at the far plane
  }
`;

const frag = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  uniform float uTime;
  uniform float uClouds;
  varying vec3 vDir;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * vnoise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
    return v;
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.55));
    col = mix(col, uGround, smoothstep(0.0, -0.08, h));

    float sd = max(dot(d, uSunDir), 0.0);
    // warm haze around the sun + bright disc (HDR > 1 so bloom catches it)
    col += vec3(1.0, 0.85, 0.6) * pow(sd, 8.0) * 0.35;
    col += vec3(1.0, 0.95, 0.85) * pow(sd, 400.0) * 1.2;
    col += vec3(1.0, 0.97, 0.9) * smoothstep(0.9993, 0.9997, sd) * 18.0;

    // clouds on a virtual plane above
    if (h > 0.0 && uClouds > 0.0) {
      vec2 uv = d.xz / (h + 0.08) * 1.4 + vec2(uTime * 0.006, uTime * 0.002);
      float n = fbm(uv);
      float c = smoothstep(0.48, 0.78, n) * uClouds;
      float shade = fbm(uv + uSunDir.xz * 0.06);
      vec3 cloudCol = mix(vec3(1.0, 0.99, 0.97), vec3(0.72, 0.77, 0.84), smoothstep(0.45, 0.85, shade));
      cloudCol += vec3(1.0, 0.9, 0.75) * pow(sd, 6.0) * 0.4; // silver lining towards the sun
      col = mix(col, cloudCol, c * smoothstep(0.0, 0.12, h));
    }
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function buildSky(sunDir) {
  const mat = new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
      uZenith: { value: new THREE.Color(0x3f7fd0) },
      uHorizon: { value: SKY_HORIZON.clone() },
      uGround: { value: new THREE.Color(0x8d8f8c) },
      uTime: { value: 0 },
      uClouds: { value: 1 },
    },
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(100, 48, 24), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}

// Bakes the sky into a prefiltered environment map (for metal / glass reflections).
export function bakeEnvironment(renderer, sunDir) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const scene = new THREE.Scene();
  const sky = buildSky(sunDir);
  scene.add(sky);
  // A darker "ground" disc so reflections are not sky-coloured from below
  const ground = new THREE.Mesh(new THREE.CircleGeometry(400, 32), new THREE.MeshBasicMaterial({ color: 0x6f716f }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -20;
  scene.add(ground);
  const rt = pmrem.fromScene(scene, 0.02, 0.1, 1000);
  pmrem.dispose();
  return rt.texture;
}
