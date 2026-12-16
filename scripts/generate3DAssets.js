/**
 * High-Quality Procedural 3D Biological Asset Generator
 * Sculpts anatomically grounded 3D meshes (cortex gyri/sulci, 4-chamber heart & great vessels,
 * multi-lobed lungs & bronchial tree, axial skeleton, fetal & embryonic anatomy, cellular blastocyst)
 * and exports spec-compliant binary .glb files to public/assets/models/.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

// Minimal Node.js FileReader polyfill required by Three.js GLTFExporter binary output
if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class FileReader {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then(buf => {
        this.result = buf;
        if (this.onloadend) this.onloadend();
      });
    }
    readAsDataURL(blob) {
      blob.arrayBuffer().then(buf => {
        const mime = blob.type || 'application/octet-stream';
        this.result = `data:${mime};base64,${Buffer.from(buf).toString('base64')}`;
        if (this.onloadend) this.onloadend();
      });
    }
  };
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OUT_DIR = path.resolve(__dirname, '../public/assets/models');

// Deterministic smooth 3D trigonometric value noise for organic biological sculpting
function organicNoise3D(x, y, z) {
  return (
    Math.sin(x * 1.7 + Math.cos(y * 1.3 + z * 0.9)) * 0.45 +
    Math.sin(y * 2.3 - Math.sin(z * 1.9 + x * 1.1)) * 0.35 +
    Math.cos(z * 3.1 + Math.sin(x * 2.7 - y * 1.5)) * 0.20
  );
}

function fbm3D(x, y, z, octaves = 3) {
  let sum = 0;
  let amp = 0.55;
  let freq = 1.0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * organicNoise3D(x * freq, y * freq, z * freq);
    freq *= 2.07;
    amp *= 0.48;
  }
  return sum;
}

/**
 * Displace vertices smoothly along normals using multi-octave organic or ridged cortical noise.
 */
function sculptGeometry(geom, { amplitude = 0.04, freq = 6.0, ridged = false, octaves = 3, scaleFn = null } = {}) {
  const pos = geom.attributes.position;
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    if (scaleFn) {
      scaleFn(v);
    }
    n.copy(v).normalize();
    let d = fbm3D(v.x * freq, v.y * freq, v.z * freq, octaves);
    if (ridged) {
      // Sharp sulci grooves & rounded gyri ridges characteristic of cerebral cortex
      d = 1.0 - Math.abs(d) * 1.85;
      d = Math.pow(Math.max(0, d), 1.45) - 0.35;
    }
    v.addScaledVector(n, d * amplitude);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geom.computeVertexNormals();
  return geom;
}

/**
 * Create a smooth anatomically tapered tube along a 3D CatmullRom spline with variable radius.
 */
function createTaperedTube(points, radiusFn, tubularSegments = 40, radialSegments = 16, closed = false) {
  const curve = new THREE.CatmullRomCurve3(points, closed);
  const frames = curve.computeFrenetFrames(tubularSegments, closed);

  const vertices = [];
  const uvs = [];
  const indices = [];
  const P = new THREE.Vector3();
  const N = new THREE.Vector3();
  const B = new THREE.Vector3();

  for (let i = 0; i <= tubularSegments; i++) {
    const u = i / tubularSegments;
    curve.getPointAt(u, P);
    N.copy(frames.normals[i]);
    B.copy(frames.binormals[i]);

    const r = radiusFn(u);
    const rx = typeof r === 'object' ? r.x : r;
    const rz = typeof r === 'object' ? r.z : r;

    for (let j = 0; j <= radialSegments; j++) {
      const v = (j / radialSegments) * Math.PI * 2;
      const sin = Math.sin(v);
      const cos = Math.cos(v);

      const vx = P.x + rx * cos * N.x + rz * sin * B.x;
      const vy = P.y + rx * cos * N.y + rz * sin * B.y;
      const vz = P.z + rx * cos * N.z + rz * sin * B.z;

      vertices.push(vx, vy, vz);
      uvs.push(j / radialSegments, u);
    }
  }

  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * (radialSegments + 1) + j;
      const b = (i + 1) * (radialSegments + 1) + j;
      const c = (i + 1) * (radialSegments + 1) + (j + 1);
      const d = i * (radialSegments + 1) + (j + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Export a Three.js Object3D hierarchy to binary .glb
 */
function exportGLB(root, filename) {
  return new Promise((resolve, reject) => {
    const exporter = new GLTFExporter();
    exporter.parse(
      root,
      buffer => {
        const outPath = path.join(OUT_DIR, filename);
        fs.writeFileSync(outPath, Buffer.from(buffer));
        resolve({ outPath, bytes: buffer.byteLength });
      },
      err => reject(err),
      { binary: true, onlyVisible: true }
    );
  });
}

/* ============================================================================
 * ASSET 1: ZYGOTE & BLASTOCYST (Weeks 0–2)
 * ============================================================================ */
function buildZygoteBlastocystAsset() {
  const root = new THREE.Group();
  root.name = 'ZygoteBlastocystAsset';

  // Translucent zona pellucida outer membrane
  const zonaGeom = sculptGeometry(new THREE.SphereGeometry(1.05, 48, 36), { amplitude: 0.015, freq: 5.0 });
  const zonaMat = new THREE.MeshStandardMaterial({
    color: 0x7dd3fc,
    emissive: 0x0c4a6e,
    emissiveIntensity: 0.35,
    roughness: 0.12,
    metalness: 0.05,
    transparent: true,
    opacity: 0.24
  });
  const zona = new THREE.Mesh(zonaGeom, zonaMat);
  zona.name = 'zona_pellucida';
  root.add(zona);

  // Pronuclei pair (visible during fertilization day 0–1)
  const pronucleiGroup = new THREE.Group();
  pronucleiGroup.name = 'pronuclei_group';

  const zygoteCyto = new THREE.Mesh(
    sculptGeometry(new THREE.SphereGeometry(0.86, 40, 32), { amplitude: 0.02, freq: 4 }),
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0369a1,
      emissiveIntensity: 0.3,
      roughness: 0.22,
      transparent: true,
      opacity: 0.45
    })
  );
  zygoteCyto.name = 'zygote_cytoplasm';
  pronucleiGroup.add(zygoteCyto);

  const matMaternal = new THREE.MeshStandardMaterial({
    color: 0xc084fc,
    emissive: 0x7e22ce,
    emissiveIntensity: 0.65,
    roughness: 0.2
  });
  const matPaternal = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0284c7,
    emissiveIntensity: 0.65,
    roughness: 0.2
  });

  const pn1 = new THREE.Mesh(sculptGeometry(new THREE.SphereGeometry(0.24, 28, 24), { amplitude: 0.018, freq: 9 }), matMaternal);
  pn1.name = 'pronucleus_maternal';
  pn1.position.set(-0.24, 0.04, 0.02);
  pronucleiGroup.add(pn1);

  const pn2 = new THREE.Mesh(sculptGeometry(new THREE.SphereGeometry(0.24, 28, 24), { amplitude: 0.018, freq: 9 }), matPaternal);
  pn2.name = 'pronucleus_paternal';
  pn2.position.set(0.24, -0.04, -0.02);
  pronucleiGroup.add(pn2);

  // Approaching 3D Spermatozoa (streamlined head + helical midpiece + undulating tail)
  const spermGroup = new THREE.Group();
  spermGroup.name = 'spermatozoa_group';
  const spermMat = new THREE.MeshStandardMaterial({
    color: 0xe0f2fe,
    emissive: 0x38bdf8,
    emissiveIntensity: 0.5,
    roughness: 0.18
  });

  for (let i = 0; i < 8; i++) {
    const sp = new THREE.Group();
    const headGeom = new THREE.SphereGeometry(0.065, 16, 12);
    headGeom.scale(1.45, 0.72, 0.55);
    const head = new THREE.Mesh(headGeom, spermMat);
    sp.add(head);

    const tailPts = [];
    for (let k = 0; k <= 12; k++) {
      const f = k / 12;
      tailPts.push(new THREE.Vector3(0.08 + f * 0.65, Math.sin(f * Math.PI * 3 + i) * 0.055 * f, Math.cos(f * Math.PI * 2 + i) * 0.03 * f));
    }
    const tailGeom = createTaperedTube(tailPts, u => 0.02 * (1 - u * 0.8), 18, 8);
    sp.add(new THREE.Mesh(tailGeom, spermMat));

    const theta = (i / 8) * Math.PI * 2;
    const phi = Math.PI * 0.32 + (i % 3) * 0.35;
    const dist = 1.18;
    sp.position.set(
      dist * Math.sin(phi) * Math.cos(theta),
      dist * Math.cos(phi),
      dist * Math.sin(phi) * Math.sin(theta)
    );
    sp.lookAt(0, 0, 0);
    sp.rotateY(Math.PI / 2);
    spermGroup.add(sp);
  }
  pronucleiGroup.add(spermGroup);
  root.add(pronucleiGroup);

  // Cleavage / Morula 16-cell cluster (days 1.5–5.5)
  const morulaGroup = new THREE.Group();
  morulaGroup.name = 'morula_group';
  const blastomereMat = new THREE.MeshStandardMaterial({
    color: 0x7dd3fc,
    emissive: 0x0284c7,
    emissiveIntensity: 0.35,
    roughness: 0.18,
    transparent: true,
    opacity: 0.82
  });
  const nucleusMat = new THREE.MeshStandardMaterial({
    color: 0xe9d5ff,
    emissive: 0x9333ea,
    emissiveIntensity: 0.8,
    roughness: 0.2
  });

  // Fibonacci sphere distribution for natural 3D packed blastomeres
  const nBlasto = 16;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < nBlasto; i++) {
    const y = 1 - (i / (nBlasto - 1)) * 2;
    const rad = Math.sqrt(1 - y * y);
    const theta = goldenAngle * i;
    const dist = i < 4 ? 0.25 : 0.52;
    const cell = new THREE.Group();
    cell.name = `blastomere_${i}`;
    cell.position.set(Math.cos(theta) * rad * dist, y * dist, Math.sin(theta) * rad * dist);

    const sphere = new THREE.Mesh(
      sculptGeometry(new THREE.SphereGeometry(0.28, 22, 18), { amplitude: 0.025, freq: 8 }),
      blastomereMat
    );
    const nuc = new THREE.Mesh(new THREE.SphereGeometry(0.095, 14, 12), nucleusMat);
    cell.add(sphere, nuc);
    morulaGroup.add(cell);
  }
  root.add(morulaGroup);

  // Blastocyst (days 5.5–14): Trophoblast outer cellular shell + polarized Inner Cell Mass (embryoblast)
  const blastocystGroup = new THREE.Group();
  blastocystGroup.name = 'blastocyst_group';

  const trophMat = new THREE.MeshStandardMaterial({
    color: 0x60a5fa,
    emissive: 0x1d4ed8,
    emissiveIntensity: 0.38,
    roughness: 0.22,
    transparent: true,
    opacity: 0.72
  });

  const nTroph = 42;
  for (let i = 0; i < nTroph; i++) {
    const y = 1 - (i / (nTroph - 1)) * 2;
    const rad = Math.sqrt(1 - y * y);
    const theta = goldenAngle * i;
    const tc = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 12), trophMat);
    tc.position.set(Math.cos(theta) * rad * 0.82, y * 0.82, Math.sin(theta) * rad * 0.82);
    tc.scale.set(1.15, 0.8, 1.15);
    tc.lookAt(0, 0, 0);
    blastocystGroup.add(tc);
  }

  // Inner cell mass (pluripotent embryoblast) clustered at dorsal pole
  const icmMat = new THREE.MeshStandardMaterial({
    color: 0xc084fc,
    emissive: 0x7c3aed,
    emissiveIntensity: 0.65,
    roughness: 0.16
  });
  for (let i = 0; i < 18; i++) {
    const a = goldenAngle * i;
    const rSpread = 0.08 + (i % 4) * 0.09;
    const icm = new THREE.Mesh(new THREE.SphereGeometry(0.135, 16, 14), icmMat);
    icm.position.set(
      -0.28 + Math.cos(a) * rSpread,
      0.26 + Math.sin(a) * rSpread * 0.75,
      Math.sin(a * 1.7) * rSpread * 0.8
    );
    blastocystGroup.add(icm);
  }
  root.add(blastocystGroup);

  return root;
}

/* ============================================================================
 * ASSET 2: CARNEGIE-STAGE EMBRYO (Weeks 2–8)
 * ============================================================================ */
function buildEmbryoAsset() {
  const root = new THREE.Group();
  root.name = 'EmbryoAsset';

  // Translucent amniotic chorion
  const sac = new THREE.Mesh(
    new THREE.SphereGeometry(1.38, 40, 32),
    new THREE.MeshStandardMaterial({
      color: 0x818cf8,
      emissive: 0x312e81,
      emissiveIntensity: 0.25,
      roughness: 0.12,
      transparent: true,
      opacity: 0.16
    })
  );
  sac.name = 'amniotic_sac';
  root.add(sac);

  // Curved C-shaped embryonic trunk along spline
  const spinePts = [
    new THREE.Vector3(-0.18, 0.56, 0.04),  // Forebrain/Prosencephalon
    new THREE.Vector3(0.24, 0.54, 0.02),   // Midbrain flexure
    new THREE.Vector3(0.48, 0.18, 0.0),    // Cervical / dorsal trunk
    new THREE.Vector3(0.42, -0.26, 0.0),   // Thoracic / lumbar curve
    new THREE.Vector3(0.14, -0.58, 0.02),  // Caudal curve
    new THREE.Vector3(-0.22, -0.48, 0.04)  // Tailbud
  ];
  const bodyGeom = createTaperedTube(
    spinePts,
    u => {
      // Swollen cephalic head tapering toward caudal tailbud
      const headBulge = 0.34 * Math.exp(-Math.pow((u - 0.12) / 0.18, 2));
      const trunk = 0.22 * Math.sin(u * Math.PI * 0.92 + 0.15);
      return Math.max(0.065, headBulge + trunk * 0.72);
    },
    48,
    24
  );
  sculptGeometry(bodyGeom, { amplitude: 0.015, freq: 7 });

  const embryoBody = new THREE.Mesh(
    bodyGeom,
    new THREE.MeshStandardMaterial({
      color: 0xddd6fe,
      emissive: 0x4c1d95,
      emissiveIntensity: 0.28,
      roughness: 0.28,
      transparent: true,
      opacity: 0.68
    })
  );
  embryoBody.name = 'embryo_body';
  root.add(embryoBody);

  // Glowing dorsal neural tube & paired somites
  const curve = new THREE.CatmullRomCurve3(spinePts);
  const neuralTube = new THREE.Mesh(
    createTaperedTube(spinePts.map(p => p.clone().add(new THREE.Vector3(0.08, 0.02, 0))), u => 0.055 * (1 - u * 0.45), 36, 12),
    new THREE.MeshStandardMaterial({
      color: 0xc084fc,
      emissive: 0x9333ea,
      emissiveIntensity: 0.75,
      roughness: 0.25
    })
  );
  neuralTube.name = 'neural_tube';
  root.add(neuralTube);

  const somiteMat = new THREE.MeshStandardMaterial({
    color: 0xe0e7ff,
    emissive: 0x6366f1,
    emissiveIntensity: 0.5,
    roughness: 0.25
  });
  for (let i = 0; i < 14; i++) {
    const u = 0.28 + (i / 13) * 0.60;
    const pt = curve.getPointAt(u);
    for (const side of [-1, 1]) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 10), somiteMat);
      s.position.set(pt.x + 0.06, pt.y, pt.z + side * 0.10);
      root.add(s);
    }
  }

  // Optic vesicles (dark pigmented eye cups)
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.15, metalness: 0.3 });
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.065, 16, 12), eyeMat);
    eye.position.set(-0.22, 0.56, side * 0.21);
    root.add(eye);
  }

  // Upper & lower paddle limb buds
  const limbMat = new THREE.MeshStandardMaterial({
    color: 0xc4b5fd,
    emissive: 0x5b21b6,
    emissiveIntensity: 0.25,
    roughness: 0.3,
    transparent: true,
    opacity: 0.78
  });
  for (const side of [-1, 1]) {
    const armBud = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.16, 8, 12), limbMat);
    armBud.position.set(0.14, 0.08, side * 0.23);
    armBud.rotation.set(side * 0.35, 0, 0.9);
    root.add(armBud);

    const legBud = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.15, 8, 12), limbMat);
    legBud.position.set(0.05, -0.34, side * 0.20);
    legBud.rotation.set(side * 0.3, 0, 1.1);
    root.add(legBud);
  }

  // Primitive Beating Heart Tube (cardiac prominence)
  const heartTube = new THREE.Mesh(
    sculptGeometry(new THREE.SphereGeometry(0.18, 26, 20), {
      amplitude: 0.02,
      freq: 8,
      scaleFn: v => v.set(v.x * 1.15, v.y * 0.95, v.z * 0.9)
    }),
    new THREE.MeshStandardMaterial({
      color: 0xf43f5e,
      emissive: 0xe11d48,
      emissiveIntensity: 0.85,
      roughness: 0.2
    })
  );
  heartTube.name = 'embryo_heart';
  heartTube.position.set(-0.08, 0.14, 0.0);
  root.add(heartTube);

  // Umbilical stalk & yolk sac
  const stalkPts = [
    new THREE.Vector3(-0.02, -0.18, 0),
    new THREE.Vector3(-0.36, -0.32, 0.08),
    new THREE.Vector3(-0.78, -0.18, 0.14),
    new THREE.Vector3(-1.12, -0.02, 0.06)
  ];
  const stalk = new THREE.Mesh(
    createTaperedTube(stalkPts, u => 0.065 * (1 - u * 0.25), 24, 12),
    new THREE.MeshStandardMaterial({ color: 0xfb7185, emissive: 0x9f1239, emissiveIntensity: 0.4, roughness: 0.3 })
  );
  stalk.name = 'umbilical_stalk';
  root.add(stalk);

  return root;
}

/* ============================================================================
 * ASSET 3: ANATOMICAL 3D FETUS IN AMNIOTIC SAC (Weeks 8–40)
 * ============================================================================ */
function buildFetusAsset() {
  const root = new THREE.Group();
  root.name = 'FetusAsset';

  // Translucent amniotic sphere
  const sac = new THREE.Mesh(
    new THREE.SphereGeometry(1.52, 48, 36),
    new THREE.MeshStandardMaterial({
      color: 0xa78bfa,
      emissive: 0x3b0764,
      emissiveIntensity: 0.2,
      roughness: 0.1,
      transparent: true,
      opacity: 0.14
    })
  );
  sac.name = 'fetal_amniotic_sac';
  root.add(sac);

  const fetusBodyGroup = new THREE.Group();
  fetusBodyGroup.name = 'fetus_figure';

  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    emissive: 0x6d28d9,
    emissiveIntensity: 0.18,
    roughness: 0.26,
    transparent: true,
    opacity: 0.42
  });

  // Sculpted fetal head (proportionally large cranium + delicate chin/brow)
  const headGeom = sculptGeometry(new THREE.SphereGeometry(0.42, 36, 28), {
    amplitude: 0.014,
    freq: 5,
    scaleFn: v => {
      v.y *= 1.08;
      v.z *= 0.96;
      if (v.x < -0.12 && v.y < 0.05) v.x *= 1.08; // gentle facial/chin profile facing -X
    }
  });
  const head = new THREE.Mesh(headGeom, skinMat);
  head.position.set(-0.04, 0.56, 0);
  fetusBodyGroup.add(head);

  // Curled fetal torso along spine spline
  const torsoPts = [
    new THREE.Vector3(0.06, 0.24, 0),
    new THREE.Vector3(0.24, -0.02, 0),
    new THREE.Vector3(0.26, -0.34, 0),
    new THREE.Vector3(0.10, -0.62, 0)
  ];
  const torsoGeom = createTaperedTube(
    torsoPts,
    u => ({ x: 0.28 + 0.08 * Math.sin(u * Math.PI), z: 0.26 + 0.06 * Math.sin(u * Math.PI) }),
    32,
    24
  );
  const torso = new THREE.Mesh(torsoGeom, skinMat);
  fetusBodyGroup.add(torso);

  // Folded fetal arms & legs
  for (const side of [-1, 1]) {
    const armPts = [
      new THREE.Vector3(0.12, 0.14, side * 0.26),
      new THREE.Vector3(-0.08, -0.08, side * 0.30),
      new THREE.Vector3(-0.26, 0.08, side * 0.18)
    ];
    fetusBodyGroup.add(new THREE.Mesh(createTaperedTube(armPts, u => 0.085 - 0.02 * u, 20, 12), skinMat));

    const legPts = [
      new THREE.Vector3(0.12, -0.56, side * 0.22),
      new THREE.Vector3(-0.22, -0.46, side * 0.26),
      new THREE.Vector3(-0.18, -0.78, side * 0.14)
    ];
    fetusBodyGroup.add(new THREE.Mesh(createTaperedTube(legPts, u => 0.11 - 0.03 * u, 20, 12), skinMat));
  }

  // Internal Glowing Fetal Brain (with subtle early cortical folding)
  const fetalBrain = new THREE.Mesh(
    sculptGeometry(new THREE.SphereGeometry(0.32, 32, 24), { amplitude: 0.022, freq: 9, ridged: true }),
    new THREE.MeshStandardMaterial({
      color: 0xc084fc,
      emissive: 0x7c3aed,
      emissiveIntensity: 0.65,
      roughness: 0.3
    })
  );
  fetalBrain.name = 'fetal_brain';
  fetalBrain.position.set(0.0, 0.60, 0);
  fetusBodyGroup.add(fetalBrain);

  // Internal Fetal Lungs (pair)
  const fetalLungs = new THREE.Group();
  fetalLungs.name = 'fetal_lungs';
  const lungMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0284c7,
    emissiveIntensity: 0.5,
    roughness: 0.25,
    transparent: true,
    opacity: 0.8
  });
  for (const side of [-1, 1]) {
    const lobe = new THREE.Mesh(new THREE.SphereGeometry(0.14, 20, 16), lungMat);
    lobe.scale.set(0.85, 1.25, 0.85);
    lobe.position.set(0.14, 0.0, side * 0.13);
    fetalLungs.add(lobe);
  }
  fetusBodyGroup.add(fetalLungs);

  // Internal Beating Fetal Heart
  const fetalHeart = new THREE.Mesh(
    sculptGeometry(new THREE.SphereGeometry(0.12, 24, 18), {
      amplitude: 0.015,
      freq: 9,
      scaleFn: v => v.set(v.x * 1.05, v.y * 1.18, v.z * 0.9)
    }),
    new THREE.MeshStandardMaterial({
      color: 0xf43f5e,
      emissive: 0xe11d48,
      emissiveIntensity: 0.85,
      roughness: 0.18
    })
  );
  fetalHeart.name = 'fetal_heart';
  fetalHeart.position.set(0.02, -0.02, 0.04);
  fetusBodyGroup.add(fetalHeart);

  // Helical 3-vessel umbilical cord (artery + vein helix!)
  const cordGroup = new THREE.Group();
  cordGroup.name = 'umbilical_cord';
  const cordCurvePts = [
    new THREE.Vector3(-0.02, -0.34, 0.0),
    new THREE.Vector3(-0.42, -0.26, 0.22),
    new THREE.Vector3(-0.78, -0.02, -0.14),
    new THREE.Vector3(-1.12, 0.24, 0.18),
    new THREE.Vector3(-1.38, 0.36, 0.0)
  ];
  const cordMatOuter = new THREE.MeshStandardMaterial({
    color: 0xf9a8d4,
    emissive: 0xbe185d,
    emissiveIntensity: 0.32,
    roughness: 0.22,
    transparent: true,
    opacity: 0.62
  });
  cordGroup.add(new THREE.Mesh(createTaperedTube(cordCurvePts, () => 0.068, 36, 12), cordMatOuter));

  // Inner helical arterial spiral inside Wharton's jelly
  const baseCord = new THREE.CatmullRomCurve3(cordCurvePts);
  const spiralPts = [];
  for (let i = 0; i <= 48; i++) {
    const u = i / 48;
    const p = baseCord.getPointAt(u);
    const a = u * Math.PI * 10;
    spiralPts.push(new THREE.Vector3(p.x + Math.cos(a) * 0.028, p.y + Math.sin(a) * 0.028, p.z + Math.cos(a + 1.2) * 0.028));
  }
  cordGroup.add(
    new THREE.Mesh(
      createTaperedTube(spiralPts, () => 0.018, 48, 8),
      new THREE.MeshStandardMaterial({ color: 0xf43f5e, emissive: 0xe11d48, emissiveIntensity: 0.65, roughness: 0.2 })
    )
  );
  fetusBodyGroup.add(cordGroup);

  root.add(fetusBodyGroup);
  return root;
}

/* ============================================================================
 * ASSET 4: HIGH-RES SCULPTED 3D HUMAN ANATOMY & ALL INTERNAL ORGAN SYSTEMS
 * Coordinate space: Feet at y = -1.75, Crown at y = +1.75 (Total height = 3.50 units)
 * ============================================================================ */
function buildHumanAnatomyAsset() {
  const root = new THREE.Group();
  root.name = 'HumanAnatomyAsset';

  // --------------------------------------------------------------------------
  // 1. TRANSLUCENT ANATOMICAL BODY SHELL (Sculpted Head, Torso, Limbs)
  // --------------------------------------------------------------------------
  const bodyShell = new THREE.Group();
  bodyShell.name = 'body_shell';

  const shellMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    emissive: 0x0f2942,
    emissiveIntensity: 0.35,
    roughness: 0.18,
    metalness: 0.12,
    transparent: true,
    opacity: 0.22
  });

  // Sculpted Cranium & Jaw
  const headGeom = sculptGeometry(new THREE.SphereGeometry(0.24, 36, 28), {
    amplitude: 0.008,
    freq: 5,
    scaleFn: v => {
      v.y *= 1.18;
      v.x *= 0.88;
      v.z *= 1.02;
      // Subtle jaw taper at bottom & brow contour in front (+Z)
      if (v.y < -0.05) {
        const taper = 1 - Math.abs(v.y + 0.05) * 1.15;
        v.x *= Math.max(0.58, taper);
        if (v.z > 0) v.z *= Math.max(0.75, taper + 0.12);
      }
    }
  });
  const headMesh = new THREE.Mesh(headGeom, shellMat);
  headMesh.name = 'shell_head';
  headMesh.position.set(0, 1.46, 0.01);
  bodyShell.add(headMesh);

  // Neck
  const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.125, 0.22, 24), shellMat);
  neckMesh.position.set(0, 1.14, 0);
  bodyShell.add(neckMesh);

  // Sculpted Anatomical Torso (smooth lofted cross-sections from shoulders → chest → waist → pelvis)
  const torsoProfile = [
    { y: 1.08, rx: 0.14, rz: 0.11, zOff: 0.0 },    // Base of neck
    { y: 1.00, rx: 0.44, rz: 0.18, zOff: -0.01 },  // Shoulders / Clavicles
    { y: 0.82, rx: 0.40, rz: 0.24, zOff: 0.02 },   // Upper Chest / Pectorals
    { y: 0.60, rx: 0.34, rz: 0.22, zOff: 0.01 },   // Lower Ribcage
    { y: 0.36, rx: 0.29, rz: 0.19, zOff: 0.0 },    // Waist
    { y: 0.14, rx: 0.34, rz: 0.22, zOff: -0.01 },  // Iliac Crest / Hips
    { y: -0.08, rx: 0.33, rz: 0.21, zOff: -0.01 }, // Pelvis
    { y: -0.22, rx: 0.16, rz: 0.14, zOff: 0.0 }    // Perineal taper
  ];
  const torsoGeom = buildLoftedSurface(torsoProfile, 40);
  const torsoMesh = new THREE.Mesh(torsoGeom, shellMat);
  torsoMesh.name = 'shell_torso';
  bodyShell.add(torsoMesh);

  // Sculpted Arms & Legs (symmetric left/right splines with natural anatomical taper)
  for (const side of [-1, 1]) {
    const armPts = [
      new THREE.Vector3(side * 0.43, 0.96, 0.0),
      new THREE.Vector3(side * 0.51, 0.62, -0.02),
      new THREE.Vector3(side * 0.56, 0.28, 0.03),
      new THREE.Vector3(side * 0.59, -0.04, 0.07)
    ];
    const armGeom = createTaperedTube(
      armPts,
      u => {
        const deltoid = 0.045 * Math.exp(-Math.pow(u / 0.16, 2));
        const elbowDip = -0.014 * Math.exp(-Math.pow((u - 0.48) / 0.1, 2));
        const wrist = -0.035 * Math.pow(u, 1.5);
        return Math.max(0.055, 0.115 + deltoid + elbowDip + wrist);
      },
      32,
      18
    );
    bodyShell.add(new THREE.Mesh(armGeom, shellMat));

    // Hand sphere-capsule
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 12), shellMat);
    hand.scale.set(0.7, 1.35, 0.55);
    hand.position.set(side * 0.60, -0.12, 0.08);
    bodyShell.add(hand);

    // Legs (thigh → knee → calf → ankle)
    const legPts = [
      new THREE.Vector3(side * 0.19, -0.08, 0.0),
      new THREE.Vector3(side * 0.20, -0.58, 0.02),
      new THREE.Vector3(side * 0.19, -0.94, 0.0),
      new THREE.Vector3(side * 0.18, -1.36, -0.02),
      new THREE.Vector3(side * 0.18, -1.68, 0.0)
    ];
    const legGeom = createTaperedTube(
      legPts,
      u => {
        const thigh = 0.175 * (1 - u * 0.52);
        const calf = 0.035 * Math.exp(-Math.pow((u - 0.72) / 0.12, 2));
        return Math.max(0.068, thigh + calf);
      },
      36,
      18
    );
    bodyShell.add(new THREE.Mesh(legGeom, shellMat));

    // Foot
    const foot = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.14, 8, 12), shellMat);
    foot.rotation.x = Math.PI / 2;
    foot.position.set(side * 0.18, -1.72, 0.07);
    bodyShell.add(foot);
  }
  root.add(bodyShell);

  // --------------------------------------------------------------------------
  // 2. HIGH-DETAIL 3D CEREBRAL CORTEX (GYRI & SULCI), CEREBELLUM & BRAINSTEM
  // --------------------------------------------------------------------------
  const brainGroup = new THREE.Group();
  brainGroup.name = 'organ_brain';
  brainGroup.position.set(0, 1.50, -0.01);

  const cortexMat = new THREE.MeshStandardMaterial({
    color: 0xc084fc,
    emissive: 0x6d28d9,
    emissiveIntensity: 0.45,
    roughness: 0.34,
    metalness: 0.06
  });

  // Left & Right Cerebral Hemispheres with realistic ridged cortical gyri/sulci!
  for (const side of [-1, 1]) {
    const hemiGeom = sculptGeometry(new THREE.SphereGeometry(0.145, 48, 36), {
      amplitude: 0.016,
      freq: 22.0,
      ridged: true,
      octaves: 3,
      scaleFn: v => {
        v.x *= 0.68;  // Narrow medio-laterally
        v.y *= 0.92;
        v.z *= 1.24;  // Elongated frontal-occipital axis
        // Flatten medial longitudinal fissure surface
        if (side * v.x < -0.01) v.x *= 0.32;
        // Subtle temporal lobe ventral bulge
        if (v.y < -0.02 && v.z > -0.04 && v.z < 0.08) v.x += side * 0.018;
      }
    });
    const hemi = new THREE.Mesh(hemiGeom, cortexMat);
    hemi.position.set(side * 0.058, 0.03, 0.005);
    brainGroup.add(hemi);
  }

  // Cerebellum (posterior inferior fossa with fine folia ridges)
  const cerebellumMat = new THREE.MeshStandardMaterial({
    color: 0xa78bfa,
    emissive: 0x5b21b6,
    emissiveIntensity: 0.38,
    roughness: 0.38
  });
  for (const side of [-1, 1]) {
    const cbGeom = sculptGeometry(new THREE.SphereGeometry(0.058, 24, 18), {
      amplitude: 0.006,
      freq: 36,
      ridged: true,
      scaleFn: v => v.set(v.x * 1.1, v.y * 0.78, v.z * 0.95)
    });
    const cb = new THREE.Mesh(cbGeom, cerebellumMat);
    cb.position.set(side * 0.045, -0.09, -0.095);
    brainGroup.add(cb);
  }

  // Brainstem (pons + medulla + cervical spinal cord)
  const stemPts = [
    new THREE.Vector3(0, -0.03, -0.01),
    new THREE.Vector3(0, -0.14, -0.035),
    new THREE.Vector3(0, -0.34, -0.045)
  ];
  const brainstem = new THREE.Mesh(
    createTaperedTube(stemPts, u => 0.038 * (1 - u * 0.45), 18, 14),
    cerebellumMat
  );
  brainGroup.add(brainstem);
  root.add(brainGroup);

  // --------------------------------------------------------------------------
  // 3. HIGH-DETAIL 4-CHAMBER HUMAN HEART, AORTIC ARCH & CORONARY ARTERIES
  // --------------------------------------------------------------------------
  const heartGroup = new THREE.Group();
  heartGroup.name = 'organ_heart';
  heartGroup.position.set(0.055, 0.72, 0.045); // Anatomically left of midline (+X is viewer's right / anatomical left)

  const myocardiumMat = new THREE.MeshStandardMaterial({
    color: 0xe11d48,
    emissive: 0x9f1239,
    emissiveIntensity: 0.55,
    roughness: 0.24,
    metalness: 0.08
  });

  // Left & Right Ventricular Mass (sculpted anatomical apex pointing inferiorly & left)
  const ventGeom = sculptGeometry(new THREE.SphereGeometry(0.115, 36, 28), {
    amplitude: 0.009,
    freq: 14,
    scaleFn: v => {
      v.y *= 1.32;
      v.x *= 0.95;
      v.z *= 0.88;
      // Taper apex toward bottom-left (+X, -Y)
      if (v.y < 0) {
        const f = Math.abs(v.y) / 0.15;
        v.x = v.x * (1 - f * 0.48) + f * 0.045;
        v.z *= 1 - f * 0.4;
      }
    }
  });
  const ventricles = new THREE.Mesh(ventGeom, myocardiumMat);
  ventricles.position.set(0.01, -0.02, 0);
  ventricles.rotation.z = 0.28;
  heartGroup.add(ventricles);

  // Right & Left Atria
  const atriumMat = new THREE.MeshStandardMaterial({
    color: 0xf43f5e,
    emissive: 0x881337,
    emissiveIntensity: 0.42,
    roughness: 0.28
  });
  const rightAtrium = new THREE.Mesh(new THREE.SphereGeometry(0.068, 22, 18), atriumMat);
  rightAtrium.position.set(-0.072, 0.065, 0.005);
  heartGroup.add(rightAtrium);

  const leftAtrium = new THREE.Mesh(new THREE.SphereGeometry(0.062, 22, 18), atriumMat);
  leftAtrium.position.set(0.045, 0.075, -0.025);
  heartGroup.add(leftAtrium);

  // Arching Aorta + Brachiocephalic, Carotid & Subclavian branches
  const aortaMat = new THREE.MeshStandardMaterial({
    color: 0xfb7185,
    emissive: 0xbe123c,
    emissiveIntensity: 0.5,
    roughness: 0.22
  });
  const aortaPts = [
    new THREE.Vector3(-0.01, 0.06, 0.01),
    new THREE.Vector3(-0.02, 0.16, 0.01),
    new THREE.Vector3(0.03, 0.21, -0.02),
    new THREE.Vector3(0.05, 0.14, -0.07),
    new THREE.Vector3(0.01, -0.10, -0.075)
  ];
  heartGroup.add(new THREE.Mesh(createTaperedTube(aortaPts, () => 0.027, 28, 12), aortaMat));

  // Three superior aortic arch branches
  const archOffsets = [-0.015, 0.012, 0.036];
  for (const ox of archOffsets) {
    const brPts = [
      new THREE.Vector3(ox, 0.195, -0.01),
      new THREE.Vector3(ox * 1.3, 0.275, -0.015)
    ];
    heartGroup.add(new THREE.Mesh(createTaperedTube(brPts, () => 0.011, 8, 8), aortaMat));
  }

  // Superior Vena Cava & Pulmonary Trunk (deoxygenated venous/pulmonary blue-violet tint)
  const venaMat = new THREE.MeshStandardMaterial({
    color: 0x60a5fa,
    emissive: 0x1e40af,
    emissiveIntensity: 0.35,
    roughness: 0.28
  });
  const svcPts = [
    new THREE.Vector3(-0.078, 0.08, -0.01),
    new THREE.Vector3(-0.082, 0.24, -0.015)
  ];
  heartGroup.add(new THREE.Mesh(createTaperedTube(svcPts, () => 0.024, 12, 10), venaMat));

  const pulmPts = [
    new THREE.Vector3(0.0, 0.05, 0.045),
    new THREE.Vector3(0.02, 0.135, 0.03),
    new THREE.Vector3(0.085, 0.145, -0.01)
  ];
  heartGroup.add(new THREE.Mesh(createTaperedTube(pulmPts, () => 0.022, 16, 10), venaMat));

  // Surface LAD Coronary Artery wrapping anterior interventricular sulcus
  const corMat = new THREE.MeshStandardMaterial({
    color: 0xfda4af,
    emissive: 0xf43f5e,
    emissiveIntensity: 0.8,
    roughness: 0.18
  });
  const ladPts = [
    new THREE.Vector3(0.01, 0.07, 0.085),
    new THREE.Vector3(0.025, 0.0, 0.105),
    new THREE.Vector3(0.04, -0.085, 0.082),
    new THREE.Vector3(0.035, -0.145, 0.03)
  ];
  heartGroup.add(new THREE.Mesh(createTaperedTube(ladPts, u => 0.008 * (1 - u * 0.55), 18, 8), corMat));
  root.add(heartGroup);

  // --------------------------------------------------------------------------
  // 4. HIGH-DETAIL MULTI-LOBED LUNGS & TRACHEOBRONCHIAL TREE
  // --------------------------------------------------------------------------
  const lungsGroup = new THREE.Group();
  lungsGroup.name = 'organ_lungs';
  lungsGroup.position.set(0, 0.77, 0.01);

  const lungMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0369a1,
    emissiveIntensity: 0.35,
    roughness: 0.28,
    transparent: true,
    opacity: 0.62
  });

  // Right lung (viewer's left, -X: slightly larger, 3 lobes) & Left lung (+X: cardiac notch)
  for (const side of [-1, 1]) {
    const isLeftLung = side > 0;
    const lungGeom = sculptGeometry(new THREE.SphereGeometry(0.165, 36, 28), {
      amplitude: 0.010,
      freq: 11,
      scaleFn: v => {
        v.y *= 1.58;
        v.x *= isLeftLung ? 0.78 : 0.88;
        v.z *= 0.88;
        // Narrow superior apex, broad concave diaphragmatic base
        if (v.y > 0) {
          const f = v.y / 0.26;
          v.x *= 1 - f * 0.42;
          v.z *= 1 - f * 0.32;
        } else {
          // Subtle concave diaphragmatic arch underneath
          if (v.y < -0.18) v.y += 0.04 * (1 - Math.min(1, Math.hypot(v.x, v.z) / 0.16));
        }
        // Cardiac notch carved out of medial left lung
        if (isLeftLung && v.x < 0 && v.y < 0.02 && v.y > -0.18) {
          v.x *= 0.52;
        }
      }
    });
    const lungMesh = new THREE.Mesh(lungGeom, lungMat);
    lungMesh.name = isLeftLung ? 'lung_left' : 'lung_right';
    lungMesh.position.set(side * 0.175, 0.0, -0.01);
    lungsGroup.add(lungMesh);
  }

  // Ringed Cartilaginous Trachea & Main Bronchi
  const tracheaMat = new THREE.MeshStandardMaterial({
    color: 0xbae6fd,
    emissive: 0x0284c7,
    emissiveIntensity: 0.4,
    roughness: 0.26
  });
  const trachea = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.027, 0.34, 16), tracheaMat);
  trachea.position.set(0, 0.26, -0.01);
  lungsGroup.add(trachea);

  // Tracheal C-rings
  for (let r = 0; r < 8; r++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.027, 0.0045, 8, 16), tracheaMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, 0.14 + r * 0.032, -0.01);
    lungsGroup.add(ring);
  }

  // Left & right main bronchi
  for (const side of [-1, 1]) {
    const bPts = [
      new THREE.Vector3(0, 0.11, -0.01),
      new THREE.Vector3(side * 0.10, 0.05, -0.01),
      new THREE.Vector3(side * 0.18, -0.04, -0.01)
    ];
    lungsGroup.add(new THREE.Mesh(createTaperedTube(bPts, u => 0.021 * (1 - u * 0.45), 14, 10), tracheaMat));
  }
  root.add(lungsGroup);

  // --------------------------------------------------------------------------
  // 5. SCULPTED LIVER & PAIRED KIDNEYS (Renal / Hepatic System)
  // --------------------------------------------------------------------------
  const renalHepaticGroup = new THREE.Group();
  renalHepaticGroup.name = 'organ_renal_hepatic';

  const liverMat = new THREE.MeshStandardMaterial({
    color: 0xea580c,
    emissive: 0x7c2d12,
    emissiveIntensity: 0.42,
    roughness: 0.25
  });
  const liverGeom = sculptGeometry(new THREE.SphereGeometry(0.135, 32, 24), {
    amplitude: 0.011,
    freq: 9,
    scaleFn: v => {
      v.x *= 1.38;
      v.y *= 0.68;
      v.z *= 0.85;
      // Classic triangular wedge taper toward anatomical left (+X)
      if (v.x > 0) {
        v.y *= Math.max(0.28, 1 - v.x * 3.2);
        v.z *= Math.max(0.45, 1 - v.x * 2.0);
      }
    }
  });
  const liver = new THREE.Mesh(liverGeom, liverMat);
  liver.name = 'organ_liver';
  liver.position.set(-0.105, 0.45, 0.045);
  liver.rotation.z = 0.16;
  renalHepaticGroup.add(liver);

  // Paired Bean-Shaped Kidneys + Ureters
  const kidneyMat = new THREE.MeshStandardMaterial({
    color: 0xfb923c,
    emissive: 0x9a3412,
    emissiveIntensity: 0.45,
    roughness: 0.24
  });
  for (const side of [-1, 1]) {
    const kGeom = sculptGeometry(new THREE.SphereGeometry(0.062, 24, 18), {
      amplitude: 0.005,
      freq: 14,
      scaleFn: v => {
        v.y *= 1.48;
        v.x *= 0.78;
        v.z *= 0.68;
        // Hilum indentation on medial side
        if (side * v.x < 0) v.x *= 0.55;
      }
    });
    const kidney = new THREE.Mesh(kGeom, kidneyMat);
    kidney.position.set(side * 0.135, side < 0 ? 0.30 : 0.33, -0.075);
    kidney.rotation.z = -side * 0.18;
    renalHepaticGroup.add(kidney);

    // Ureter descending to pelvis
    const uPts = [
      new THREE.Vector3(side * 0.10, 0.29, -0.065),
      new THREE.Vector3(side * 0.085, 0.12, -0.055),
      new THREE.Vector3(side * 0.045, -0.06, 0.02)
    ];
    renalHepaticGroup.add(new THREE.Mesh(createTaperedTube(uPts, () => 0.0085, 16, 8), kidneyMat));
  }
  root.add(renalHepaticGroup);

  // --------------------------------------------------------------------------
  // 6. HIGH-DETAIL AXIAL SKELETON (Spine, Ribcage, Sternum, Pelvis)
  // --------------------------------------------------------------------------
  const skeletonGroup = new THREE.Group();
  skeletonGroup.name = 'organ_skeleton';

  const boneMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    emissive: 0x475569,
    emissiveIntensity: 0.22,
    roughness: 0.42,
    metalness: 0.06,
    transparent: true,
    opacity: 0.55
  });

  // 18 Articulated Vertebrae (Cervical → Thoracic → Lumbar with natural S-curve!)
  for (let i = 0; i < 18; i++) {
    const t = i / 17;
    const y = 1.16 - t * 1.18;
    const zCurve = -0.085 + Math.sin(t * Math.PI * 2.1) * 0.028;
    const radius = 0.032 + t * 0.018;

    const vert = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.04, 0.042, 12), boneMat);
    vert.position.set(0, y, zCurve);
    skeletonGroup.add(vert);

    // Posterior spinous process
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.022, 0.048), boneMat);
    sp.position.set(0, y - 0.008, zCurve - radius - 0.018);
    sp.rotation.x = 0.35;
    skeletonGroup.add(sp);
  }

  // Sternum (Manubrium + Body)
  const sternum = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.28, 6, 12), boneMat);
  sternum.scale.set(1.2, 1.0, 0.42);
  sternum.position.set(0, 0.80, 0.185);
  skeletonGroup.add(sternum);

  // 9 Pairs of Curved Anatomical Ribs wrapping thoracic cavity
  for (let r = 0; r < 9; r++) {
    const f = r / 8;
    const yBack = 1.00 - f * 0.44;
    const yFront = yBack - 0.055;
    const widthX = 0.20 + Math.sin(f * Math.PI * 0.88 + 0.25) * 0.145;
    const depthZ = 0.14 + Math.sin(f * Math.PI * 0.85 + 0.2) * 0.055;
    const isFloating = r >= 7;

    for (const side of [-1, 1]) {
      const ribPts = [
        new THREE.Vector3(side * 0.035, yBack, -0.09),
        new THREE.Vector3(side * widthX * 0.78, yBack - 0.015, -0.08),
        new THREE.Vector3(side * widthX, (yBack + yFront) * 0.5, 0.03),
        isFloating
          ? new THREE.Vector3(side * widthX * 0.72, yFront - 0.02, depthZ * 0.65)
          : new THREE.Vector3(side * 0.035, yFront, depthZ)
      ];
      const rib = new THREE.Mesh(createTaperedTube(ribPts, () => 0.0115, 22, 8), boneMat);
      skeletonGroup.add(rib);
    }
  }

  // Clavicles
  for (const side of [-1, 1]) {
    const clavPts = [
      new THREE.Vector3(side * 0.03, 0.99, 0.16),
      new THREE.Vector3(side * 0.20, 1.02, 0.14),
      new THREE.Vector3(side * 0.39, 1.01, 0.02)
    ];
    skeletonGroup.add(new THREE.Mesh(createTaperedTube(clavPts, () => 0.014, 14, 8), boneMat));
  }

  // Sculpted Pelvic Girdle (Iliac crests)
  for (const side of [-1, 1]) {
    const iliumPts = [
      new THREE.Vector3(side * 0.05, 0.0, -0.08),
      new THREE.Vector3(side * 0.26, 0.08, -0.02),
      new THREE.Vector3(side * 0.28, -0.06, 0.08),
      new THREE.Vector3(side * 0.05, -0.14, 0.12)
    ];
    skeletonGroup.add(new THREE.Mesh(createTaperedTube(iliumPts, u => 0.032 + 0.018 * Math.sin(u * Math.PI), 20, 10), boneMat));
  }
  root.add(skeletonGroup);

  // --------------------------------------------------------------------------
  // 7. SYSTEMIC ARTERIAL VASCULAR TREE
  // --------------------------------------------------------------------------
  const vascGroup = new THREE.Group();
  vascGroup.name = 'organ_vasculature';

  const arteryMat = new THREE.MeshStandardMaterial({
    color: 0xf43f5e,
    emissive: 0xbe123c,
    emissiveIntensity: 0.62,
    roughness: 0.25,
    transparent: true,
    opacity: 0.78
  });

  // Descending thoracic & abdominal aorta
  const descAortaPts = [
    new THREE.Vector3(0.05, 0.78, -0.03),
    new THREE.Vector3(0.02, 0.45, -0.045),
    new THREE.Vector3(0.01, 0.08, -0.03)
  ];
  vascGroup.add(new THREE.Mesh(createTaperedTube(descAortaPts, u => 0.022 * (1 - u * 0.22), 20, 10), arteryMat));

  // Bilateral Carotid, Subclavian-Brachial, and Iliac-Femoral Arterial Trees
  for (const side of [-1, 1]) {
    // Carotid ascending to brain
    const carPts = [
      new THREE.Vector3(side * 0.03, 0.94, 0.02),
      new THREE.Vector3(side * 0.055, 1.18, 0.01),
      new THREE.Vector3(side * 0.05, 1.42, 0.0)
    ];
    vascGroup.add(new THREE.Mesh(createTaperedTube(carPts, u => 0.011 * (1 - u * 0.35), 16, 8), arteryMat));

    // Subclavian → Brachial arm artery
    const armArtPts = [
      new THREE.Vector3(side * 0.06, 0.94, 0.01),
      new THREE.Vector3(side * 0.36, 0.96, 0.0),
      new THREE.Vector3(side * 0.50, 0.58, -0.01),
      new THREE.Vector3(side * 0.56, 0.16, 0.04)
    ];
    vascGroup.add(new THREE.Mesh(createTaperedTube(armArtPts, u => 0.012 * (1 - u * 0.45), 20, 8), arteryMat));

    // Iliac → Femoral → Tibial leg artery
    const legArtPts = [
      new THREE.Vector3(0.01, 0.08, -0.03),
      new THREE.Vector3(side * 0.16, -0.10, 0.01),
      new THREE.Vector3(side * 0.18, -0.78, 0.01),
      new THREE.Vector3(side * 0.17, -1.52, 0.0)
    ];
    vascGroup.add(new THREE.Mesh(createTaperedTube(legArtPts, u => 0.015 * (1 - u * 0.5), 24, 8), arteryMat));
  }
  root.add(vascGroup);

  return root;
}

/**
 * Helper: Build a smooth closed organic loft from elliptical cross-sections.
 */
function buildLoftedSurface(sections, radialSegs = 36) {
  const vertices = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i < sections.length; i++) {
    const s = sections[i];
    const vNorm = i / (sections.length - 1);
    for (let j = 0; j <= radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      // Slight anatomical chest/back flattening and scapular contour
      const backFlat = sin < 0 ? 0.88 : 1.0;
      const x = s.rx * cos;
      const z = s.zOff + s.rz * sin * backFlat;
      vertices.push(x, s.y, z);
      uvs.push(j / radialSegs, vNorm);
    }
  }

  const ring = radialSegs + 1;
  for (let i = 0; i < sections.length - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * ring + j;
      const b = (i + 1) * ring + j;
      const c = (i + 1) * ring + (j + 1);
      const d = i * ring + (j + 1);
      indices.push(a, d, b);
      indices.push(b, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  console.log('Generating high-resolution binary .glb 3D biological assets...\n');

  const assets = [
    { name: 'zygote-blastocyst.glb', builder: buildZygoteBlastocystAsset },
    { name: 'embryo.glb', builder: buildEmbryoAsset },
    { name: 'fetus.glb', builder: buildFetusAsset },
    { name: 'human-anatomy.glb', builder: buildHumanAnatomyAsset }
  ];

  for (const a of assets) {
    const root = a.builder();
    const { outPath, bytes } = await exportGLB(root, a.name);
    console.log(`  ✓ ${a.name.padEnd(26)} ${(bytes / 1024).toFixed(1).padStart(7)} KB  -> ${path.relative(process.cwd(), outPath)}`);
  }
  console.log('\nAll 3D .glb assets generated successfully.');
}

main().catch(err => {
  console.error('Failed to generate 3D assets:', err);
  process.exit(1);
});
