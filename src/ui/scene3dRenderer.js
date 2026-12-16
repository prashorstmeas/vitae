/**
 * Studio-Grade Three.js WebGL PBR + Subsurface Skin + Fresnel Glass + UnrealBloom 3D Renderer
 * Renders Blender 5.0 sculpted & cavity-baked glTF 2.0 (.glb) assets including:
 *   - Prenatal micro-biology (zygote/blastocyst, Carnegie embryo, anatomical fetus)
 *   - High-fidelity sex-differentiated human skin & outer organs (XX Female & XY Male:
 *     sculpted face, eyes/eyelids, ears, lips, brows/lashes, scalp hair, breasts/pectorals,
 *     umbilicus, 5-finger hands, 5-toe feet, and 20 keratin nails)
 *   - Internal organ systems (brain, beating 4-chamber heart, breathing lungs, liver,
 *     kidneys, axial skeleton, systemic arterial vasculature)
 *   - Live biological coupling: Fitzpatrick phototypes, skin cutaway transparency,
 *     epigenetic skin aging, hair graying (canities), hypoxia perfusion, and eyelid blinking.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { clamp, lerp, smoothstep } from '../engine/prng.js';

const ASSET_VERSION = 'blender5-v4';
const MODEL_PATHS = {
  zygote: `/assets/models/zygote-blastocyst.glb?v=${ASSET_VERSION}`,
  embryo: `/assets/models/embryo.glb?v=${ASSET_VERSION}`,
  fetus: `/assets/models/fetus.glb?v=${ASSET_VERSION}`,
  human: `/assets/models/human-anatomy.glb?v=${ASSET_VERSION}`,
  skinFemale: `/assets/models/human-skin-female.glb?v=${ASSET_VERSION}`,
  skinMale: `/assets/models/human-skin-male.glb?v=${ASSET_VERSION}`
};

const CAMERA_PRESETS = {
  full: { pos: new THREE.Vector3(0.46, 0.08, 6.05), target: new THREE.Vector3(0, 0.02, 0) },
  face: { pos: new THREE.Vector3(0.24, 1.50, 0.90), target: new THREE.Vector3(0, 1.46, 0.02) },
  brain: { pos: new THREE.Vector3(0.42, 1.58, 0.92), target: new THREE.Vector3(0, 1.52, 0) },
  thorax: { pos: new THREE.Vector3(0.36, 0.80, 1.48), target: new THREE.Vector3(0.02, 0.70, 0.02) },
  abdomen: { pos: new THREE.Vector3(-0.34, 0.42, 1.32), target: new THREE.Vector3(0, 0.34, 0) },
  prenatal: { pos: new THREE.Vector3(0.55, 0.25, 3.85), target: new THREE.Vector3(0, 0, 0) }
};

// Calibrated multipliers over baked warm dermal vertex colors (Fitzpatrick Phototypes I–VI)
const SKIN_TONE_TINTS = {
  fair: new THREE.Color(0xfff4ec),
  light: new THREE.Color(0xfce6d8),
  medium: new THREE.Color(0xe0baa0),
  olive: new THREE.Color(0xc49776),
  brown: new THREE.Color(0x916144),
  deep: new THREE.Color(0x5e3a28)
};

function createFresnelGlassMaterial({
  rimColor = 0x38bdf8,
  baseColor = 0x0c243d,
  power = 2.4,
  baseOpacity = 0.055,
  rimOpacity = 0.68,
  intensity = 1.15
} = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uRimColor: { value: new THREE.Color(rimColor) },
      uBaseColor: { value: new THREE.Color(baseColor) },
      uPower: { value: power },
      uBaseOpacity: { value: baseOpacity },
      uRimOpacity: { value: rimOpacity },
      uIntensity: { value: intensity }
    },
    vertexShader: `
      varying vec3 vNormalW;
      varying vec3 vViewDirW;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDirW = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uRimColor;
      uniform vec3 uBaseColor;
      uniform float uPower;
      uniform float uBaseOpacity;
      uniform float uRimOpacity;
      uniform float uIntensity;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;
      void main() {
        float ndotv = clamp(abs(dot(normalize(vNormalW), normalize(vViewDirW))), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, uPower);
        vec3 col = mix(uBaseColor, uRimColor * uIntensity, fresnel);
        float alpha = mix(uBaseOpacity, uRimOpacity, fresnel);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide
  });
}

function createSkinMicroBumpTexture() {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Deterministic organic dermal pore + micro-grain pattern
      const h1 = Math.sin(x * 0.42 + Math.cos(y * 0.37) * 2.1) * Math.cos(y * 0.48 - Math.sin(x * 0.29) * 1.8);
      const h2 = Math.sin((x + y) * 0.85) * Math.cos((x - y) * 0.73) * 0.45;
      const hash = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
      const fine = (hash - Math.floor(hash)) * 2 - 1;
      const v = clamp(Math.round(128 + (h1 * 28 + h2 * 18 + fine * 16)), 0, 255);
      const idx = (y * size + x) * 4;
      d[idx] = v;
      d[idx + 1] = v;
      d[idx + 2] = v;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  return tex;
}

function reserveToThreeColor(reserve, healthyHex, outColor) {
  const r = clamp(reserve, 0, 100);
  if (r >= 72) {
    outColor.setHex(healthyHex);
  } else if (r >= 45) {
    outColor.setHex(healthyHex).lerp(new THREE.Color(0xfacc15), (72 - r) / 27);
  } else {
    outColor.setHex(0xfacc15).lerp(new THREE.Color(0xf43f5e), clamp((45 - r) / 30, 0, 1));
  }
  return outColor;
}

export class Scene3DRenderer {
  constructor(container) {
    this.container = container;
    this.ready = false;
    this.failed = false;
    this.viewMode = 'skin';     // skin | xray | organs | skeletal
    this.skinTone = 'light';    // fair | light | medium | olive | brown | deep
    this.skinOpacity = 1.0;     // 0.15 .. 1.0
    this.autoRotate = true;
    this.activePreset = 'full';
    this.lastStageBucket = null;

    this.phase = 0;
    this.heartPhase = 0;
    this.breathPhase = 0;

    this.models = {};
    this.humanParts = {};
    this.skinRigs = { XX: null, XY: null };
    this.shellMaterials = [];
    this.tmpColor = new THREE.Color();
    this.tmpColor2 = new THREE.Color();
    this.camLerpTargetPos = null;
    this.camLerpTargetLook = null;

    this._initWebGL();
  }

  _initWebGL() {
    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance'
      });
    } catch (err) {
      console.warn('WebGL unavailable, falling back to 2D schematic:', err);
      this.failed = true;
      return;
    }

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.96;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.domElement = this.renderer.domElement;
    this.domElement.style.width = '100%';
    this.domElement.style.height = '100%';
    this.domElement.style.display = 'block';
    this.container.appendChild(this.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x04070e);
    this.scene.fog = new THREE.FogExp2(0x04070e, 0.055);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.scene.environment = pmrem.fromScene(roomEnv, 0.04).texture;
    if ('environmentIntensity' in this.scene) {
      this.scene.environmentIntensity = 0.48;
    }
    roomEnv.dispose();
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(36, 1.2, 0.08, 40);
    this.camera.position.copy(CAMERA_PRESETS.prenatal.pos);

    this.controls = new OrbitControls(this.camera, this.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.55;
    this.controls.maxDistance = 8.5;
    this.controls.autoRotate = this.autoRotate;
    this.controls.autoRotateSpeed = 0.68;
    this.controls.addEventListener('start', () => {
      this.camLerpTargetPos = null;
      this.camLerpTargetLook = null;
    });

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(640, 480), 0.18, 0.34, 0.90);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.skinBumpTex = createSkinMicroBumpTexture();

    this._setupLighting();
    this._setupStagePedestal();
    this._setupCellularParticles();
    this._setupNeuralSparks();
    this._loadAllModels();
  }

  _setupLighting() {
    this.hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x090d1a, 0.52);
    this.scene.add(this.hemiLight);

    // Warm studio key light flattering both human skin & internal organs
    this.keyLight = new THREE.DirectionalLight(0xfff7ed, 1.85);
    this.keyLight.position.set(3.2, 4.2, 4.0);
    this.scene.add(this.keyLight);

    // Soft cool fill light from opposite side for realistic skin subsurface depth
    this.fillLight = new THREE.DirectionalLight(0xbfd8ff, 0.72);
    this.fillLight.position.set(-3.4, 1.8, 2.6);
    this.scene.add(this.fillLight);

    // Crisp rim backlight defining silhouette cleanly against obsidian observatory backdrop
    this.rimLight = new THREE.DirectionalLight(0x38bdf8, 1.35);
    this.rimLight.position.set(-2.8, 2.6, -3.8);
    this.scene.add(this.rimLight);

    // Warm internal cardiopulmonary accent light synced to heartbeat
    this.warmFill = new THREE.PointLight(0xf43f5e, 0.55, 6.0);
    this.warmFill.position.set(0.45, 0.65, 1.35);
    this.scene.add(this.warmFill);
  }

  _setupStagePedestal() {
    this.pedestal = new THREE.Group();
    this.pedestal.position.y = -1.78;

    const ringOuter = new THREE.Mesh(
      new THREE.RingGeometry(1.16, 1.20, 72),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.38, side: THREE.DoubleSide })
    );
    ringOuter.rotation.x = -Math.PI / 2;
    this.pedestal.add(ringOuter);

    const ringInner = new THREE.Mesh(
      new THREE.RingGeometry(0.68, 0.70, 56),
      new THREE.MeshBasicMaterial({ color: 0x818cf8, transparent: true, opacity: 0.28, side: THREE.DoubleSide })
    );
    ringInner.rotation.x = -Math.PI / 2;
    this.pedestal.add(ringInner);

    const grid = new THREE.PolarGridHelper(1.42, 12, 5, 64, 0x163254, 0x0b1a30);
    grid.position.y = -0.01;
    this.pedestal.add(grid);

    this.scene.add(this.pedestal);
  }

  _setupCellularParticles() {
    this.cellCount = 72;
    const cellGeom = new THREE.SphereGeometry(0.0095, 8, 6);
    const cellMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.52
    });
    this.cellMesh = new THREE.InstancedMesh(cellGeom, cellMat, this.cellCount);
    this.cellData = [];
    const dummy = new THREE.Object3D();

    for (let i = 0; i < this.cellCount; i++) {
      const item = {
        angle: (i / this.cellCount) * Math.PI * 2,
        radius: 0.90 + ((i * 37) % 100) / 115,
        yBase: (((i * 53) % 100) / 100 - 0.5) * 3.1,
        speed: 0.16 + ((i * 19) % 100) / 340,
        scale: 0.6 + ((i * 29) % 10) / 14
      };
      this.cellData.push(item);
      dummy.position.set(Math.cos(item.angle) * item.radius, item.yBase, Math.sin(item.angle) * item.radius);
      dummy.scale.setScalar(item.scale);
      dummy.updateMatrix();
      this.cellMesh.setMatrixAt(i, dummy.matrix);
      this.cellMesh.setColorAt(i, new THREE.Color(0x34d399));
    }
    this.cellMesh.instanceMatrix.needsUpdate = true;
    this.cellMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.cellMesh);
    this.cellDummy = dummy;
  }

  _setupNeuralSparks() {
    const count = 32;
    const positions = new Float32Array(count * 3);
    this.sparkBase = [];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const r = 0.035 + ((i * 17) % 10) * 0.0085;
      const x = Math.cos(a) * r;
      const y = 1.55 + (((i * 23) % 10) / 10 - 0.5) * 0.11;
      const z = Math.sin(a) * r * 1.15;
      this.sparkBase.push({ x, y, z, freq: 2.8 + (i % 5) * 0.9, offset: i * 0.7 });
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xf5d0fe,
      size: 0.032,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.neuralSparks = new THREE.Points(geom, mat);
    this.neuralSparks.visible = false;
    this.scene.add(this.neuralSparks);
  }

  async _loadAllModels() {
    const loader = new GLTFLoader();
    this.specimenRoot = new THREE.Group();
    this.scene.add(this.specimenRoot);

    try {
      const entries = await Promise.all(
        Object.entries(MODEL_PATHS).map(async ([key, url]) => {
          const gltf = await loader.loadAsync(url);
          return [key, gltf.scene];
        })
      );

      for (const [key, model] of entries) {
        model.visible = false;
        if (key === 'skinFemale' || key === 'skinMale') {
          const sexKey = key === 'skinFemale' ? 'XX' : 'XY';
          this.skinRigs[sexKey] = this._setupSexSkinRig(sexKey, model);
        } else {
          this._enhanceMaterials(key, model);
        }
        this.models[key] = model;
        this.specimenRoot.add(model);
      }

      this._indexHumanParts(this.models.human);
      // Hide legacy generic body_shell since we now use authentic sex-differentiated skin/Fresnel silhouettes!
      if (this.humanParts.body_shell) {
        this.humanParts.body_shell.visible = false;
      }
      this.ready = true;
      this.setViewMode(this.viewMode);
    } catch (err) {
      console.error('Failed to load Blender .glb 3D assets:', err);
      this.failed = true;
    }
  }

  _setupSexSkinRig(sexKey, model) {
    const rig = {
      sexKey,
      root: model,
      skinBodyMesh: null,
      skinMeshes: [],
      skinMaterials: [],
      hairMaterials: [],
      upperEyelids: [],
      outerDetailNodes: [],
      fresnelMat: createFresnelGlassMaterial({
        rimColor: 0x38bdf8,
        baseColor: 0x081a2e,
        power: 2.25,
        baseOpacity: 0.055,
        rimOpacity: 0.68,
        intensity: 1.22
      })
    };
    this.shellMaterials.push(rig.fresnelMat);

    model.traverse(node => {
      if (!node.isMesh || !node.material) return;
      const name = node.name || '';
      const hasVertexColors = Boolean(node.geometry?.attributes?.color);

      // 1. Skin Body, External Ears & Eyelids -> Upgraded to MeshPhysicalMaterial with Subsurface Sheen + Micro-Bump!
      if (name === 'skin_body' || name.startsWith('ear_') || name.startsWith('eyelid_')) {
        const skinMat = new THREE.MeshPhysicalMaterial({
          color: SKIN_TONE_TINTS[this.skinTone].clone(),
          vertexColors: hasVertexColors,
          roughness: 0.50,
          metalness: 0.0,
          sheen: 0.36,
          sheenRoughness: 0.72,
          sheenColor: new THREE.Color(0xffd2ba),
          clearcoat: 0.08,
          clearcoatRoughness: 0.52,
          bumpMap: this.skinBumpTex,
          bumpScale: 0.0022,
          transparent: false,
          opacity: 1.0,
          depthWrite: true
        });
        node.material = skinMat;
        node.userData.skinMat = skinMat;
        rig.skinMeshes.push(node);
        rig.skinMaterials.push(skinMat);
        if (name === 'skin_body') {
          rig.skinBodyMesh = node;
        } else {
          rig.outerDetailNodes.push(node);
        }
        if (name.startsWith('eyelid_upper_')) {
          rig.upperEyelids.push({ node, baseY: node.position.y, baseScaleY: node.scale.y });
        }
        return;
      }

      // 2. Scalp Hair & Eyebrows -> Natural sheen + live age graying (canities)
      if (name === 'scalp_hair' || name.startsWith('eyebrow_')) {
        const hairMat = new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(0xffffff),
          vertexColors: hasVertexColors,
          roughness: 0.44,
          metalness: 0.02,
          sheen: 0.45,
          sheenRoughness: 0.48,
          sheenColor: new THREE.Color(0x9a8878),
          clearcoat: 0.16,
          clearcoatRoughness: 0.34
        });
        node.material = hairMat;
        rig.hairMaterials.push(hairMat);
        rig.outerDetailNodes.push(node);
        return;
      }

      // 3. Cornea wet specular glass dome
      if (name.startsWith('eye_cornea_')) {
        node.material = new THREE.MeshPhysicalMaterial({
          color: 0xffffff,
          roughness: 0.02,
          metalness: 0.0,
          clearcoat: 1.0,
          clearcoatRoughness: 0.02,
          transparent: true,
          opacity: 0.10,
          depthWrite: false
        });
        node.renderOrder = 4;
        rig.outerDetailNodes.push(node);
        return;
      }

      // 4. Eyes (sclera, iris, pupil), Eyelashes, Keratin Nails
      const mat = node.material.clone();
      if (hasVertexColors) {
        mat.vertexColors = true;
        mat.color.setHex(0xffffff);
      }
      if (name.startsWith('eye_sclera_') || name.startsWith('eye_iris_')) {
        mat.roughness = 0.14;
      }
      node.material = mat;
      rig.outerDetailNodes.push(node);
    });

    return rig;
  }

  _enhanceMaterials(assetKey, model) {
    model.traverse(node => {
      if (!node.isMesh || !node.material) return;
      const old = node.material;
      const hasVertexColors = Boolean(node.geometry?.attributes?.color);

      if (node.name.includes('zona') || node.name.includes('sac')) {
        const isZona = node.name.includes('zona');
        node.material = createFresnelGlassMaterial({
          rimColor: isZona ? 0x38bdf8 : 0xa78bfa,
          baseColor: isZona ? 0x051c33 : 0x160a33,
          power: 2.3,
          baseOpacity: 0.035,
          rimOpacity: isZona ? 0.62 : 0.45,
          intensity: 1.25
        });
        node.renderOrder = 3;
        return;
      }

      if (assetKey === 'human' && (node.name.startsWith('shell_') || node.parent?.name === 'body_shell')) {
        const glass = createFresnelGlassMaterial({
          rimColor: 0x38bdf8,
          baseColor: 0x081a2e,
          power: 2.25,
          baseOpacity: 0.055,
          rimOpacity: 0.68,
          intensity: 1.2
        });
        node.material = glass;
        node.renderOrder = 3;
        this.shellMaterials.push(glass);
        return;
      }

      if (node.name === 'zygote_cytoplasm') {
        node.material = createFresnelGlassMaterial({
          rimColor: 0x7dd3fc,
          baseColor: 0x0a2540,
          power: 1.9,
          baseOpacity: 0.14,
          rimOpacity: 0.52,
          intensity: 1.05
        });
        node.renderOrder = 2;
        return;
      }

      const mat = old.clone();
      if (hasVertexColors) {
        mat.vertexColors = true;
        mat.color.setHex(0xffffff);
      }
      if (mat.transparent) {
        mat.depthWrite = false;
        node.renderOrder = 1;
      }
      node.material = mat;
    });
  }

  _indexHumanParts(humanModel) {
    const names = [
      'body_shell',
      'organ_brain',
      'organ_heart',
      'organ_lungs',
      'organ_renal_hepatic',
      'organ_skeleton',
      'organ_vasculature'
    ];
    for (const name of names) {
      const found = humanModel.getObjectByName(name);
      if (found) this.humanParts[name] = found;
    }
  }

  setSkinTone(toneKey) {
    if (!SKIN_TONE_TINTS[toneKey]) return;
    this.skinTone = toneKey;
  }

  setSkinOpacity(opacity) {
    this.skinOpacity = clamp(opacity, 0.15, 1.0);
    if (this.ready) {
      this._applyViewModeToRigs();
    }
  }

  setViewMode(mode) {
    this.viewMode = mode;
    if (!this.ready) return;
    this._applyViewModeToRigs();
  }

  _applyViewModeToRigs() {
    const mode = this.viewMode;
    const isSkin = mode === 'skin';
    const isXray = mode === 'xray';
    const isSkeletal = mode === 'skeletal';
    const showTranslucentSkin = isSkin && this.skinOpacity < 0.96;

    // Configure both sex skin rigs (active sex visibility is enforced in _animateHuman)
    for (const rig of Object.values(this.skinRigs)) {
      if (!rig) continue;

      if (isSkin) {
        for (const mesh of rig.skinMeshes) {
          const mat = mesh.userData.skinMat;
          mesh.material = mat;
          mat.transparent = showTranslucentSkin;
          mat.opacity = showTranslucentSkin ? this.skinOpacity : 1.0;
          mat.depthWrite = !showTranslucentSkin;
          mesh.renderOrder = showTranslucentSkin ? 3 : 0;
        }
        for (const n of rig.outerDetailNodes) {
          n.visible = true;
          if (n.material && !n.name.startsWith('eye_cornea_') && !n.name.startsWith('ear_') && !n.name.startsWith('eyelid_')) {
            n.material.transparent = showTranslucentSkin;
            n.material.opacity = showTranslucentSkin ? Math.max(0.35, this.skinOpacity) : 1.0;
            n.material.depthWrite = !showTranslucentSkin;
          }
        }
      } else if (isXray || isSkeletal) {
        // Use the sex-differentiated sculpted silhouette as a sleek holographic Fresnel glass shell!
        if (rig.skinBodyMesh) {
          rig.skinBodyMesh.material = rig.fresnelMat;
          rig.skinBodyMesh.renderOrder = 3;
        }
        rig.fresnelMat.uniforms.uBaseOpacity.value = isXray ? 0.052 : 0.024;
        rig.fresnelMat.uniforms.uRimOpacity.value = isXray ? 0.68 : 0.42;
        for (const n of rig.outerDetailNodes) {
          n.visible = false;
        }
      } else {
        // Organs-only mode hides skin rigs entirely (handled via visibility)
        for (const n of rig.outerDetailNodes) {
          n.visible = false;
        }
      }
    }

    if (this.humanParts.body_shell) {
      this.humanParts.body_shell.visible = false;
    }
    if (this.humanParts.organ_skeleton) {
      this.humanParts.organ_skeleton.visible = mode !== 'organs';
    }
    if (this.humanParts.organ_lungs) {
      this.humanParts.organ_lungs.traverse(n => {
        if (n.isMesh && n.material && n.name.startsWith('lung_')) {
          n.material.opacity = isSkeletal ? 0.22 : 0.54;
        }
      });
    }
  }

  setAutoRotate(enabled) {
    this.autoRotate = enabled;
    if (this.controls) this.controls.autoRotate = enabled;
  }

  setCameraPreset(presetName) {
    const preset = CAMERA_PRESETS[presetName];
    if (!preset) return;
    this.activePreset = presetName;
    this.camLerpTargetPos = preset.pos.clone();
    this.camLerpTargetLook = preset.target.clone();
  }

  resize() {
    if (!this.renderer) return;
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(200, Math.floor(rect.width));
    const h = Math.max(240, Math.floor(rect.height));
    if (this.lastW !== w || this.lastH !== h) {
      this.lastW = w;
      this.lastH = h;
      this.renderer.setSize(w, h, false);
      this.composer.setSize(w, h);
      this.bloomPass.setSize(w, h);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
  }

  render(snapshot, dtSec) {
    if (this.failed || !this.renderer) return;
    this.resize();

    this.phase += dtSec;
    if (snapshot.alive && snapshot.vitals.heartRateBpm > 0) {
      this.heartPhase += dtSec * (snapshot.vitals.heartRateBpm / 60) * Math.PI * 2;
    }
    if (snapshot.alive && snapshot.vitals.respiratoryRate > 0) {
      this.breathPhase += dtSec * (snapshot.vitals.respiratoryRate / 60) * Math.PI * 2;
    }

    if (this.camLerpTargetPos && this.camLerpTargetLook) {
      const k = clamp(dtSec * 4.5, 0, 1);
      this.camera.position.lerp(this.camLerpTargetPos, k);
      this.controls.target.lerp(this.camLerpTargetLook, k);
      if (this.camera.position.distanceTo(this.camLerpTargetPos) < 0.02) {
        this.camLerpTargetPos = null;
        this.camLerpTargetLook = null;
      }
    }

    this.controls.update();

    if (this.ready) {
      this._updateLightingForState(snapshot);
      this._updateActiveAsset(snapshot);
      this._updateCellularAura(snapshot);
    }

    this.composer.render();
  }

  _updateLightingForState(snapshot) {
    const isSkinView = snapshot.ageYears >= 0 && this.viewMode === 'skin' && this.skinOpacity >= 0.96;
    if (!snapshot.alive) {
      this.keyLight.color.setHex(0x94a3b8);
      this.keyLight.intensity = 1.25;
      this.rimLight.color.setHex(0x475569);
      this.warmFill.intensity = 0.12;
      this.bloomPass.strength = 0.12;
      this.controls.autoRotate = false;
      for (const m of this.shellMaterials) {
        if (m.uniforms) m.uniforms.uRimColor.value.setHex(0x64748b);
      }
    } else {
      this.keyLight.color.setHex(isSkinView ? 0xfff5eb : 0xeef6ff);
      this.keyLight.intensity = isSkinView ? 2.05 : 1.75;
      this.fillLight.intensity = isSkinView ? 0.88 : 0.62;
      this.rimLight.color.setHex(snapshot.ageYears < 0 ? 0x818cf8 : isSkinView ? 0x93c5fd : 0x38bdf8);
      this.warmFill.intensity = isSkinView
        ? 0.28
        : 0.55 + 0.40 * Math.pow(Math.max(0, Math.sin(this.heartPhase)), 6);
      this.bloomPass.strength = isSkinView ? 0.10 : 0.22;
      this.controls.autoRotate = this.autoRotate;
      const rimHex = snapshot.systemicReserve > 65 ? 0x38bdf8 : snapshot.systemicReserve > 38 ? 0xfbbf24 : 0xfb7185;
      for (const m of this.shellMaterials) {
        if (m.uniforms) m.uniforms.uRimColor.value.setHex(rimHex);
      }
    }
  }

  _updateActiveAsset(snapshot) {
    const { zygote, embryo, fetus, human, skinFemale, skinMale } = this.models;
    const isPrenatal = snapshot.ageYears < 0;
    const gw = snapshot.gestationWeeks;

    let bucket = 'human';
    if (isPrenatal) {
      bucket = gw < 2.2 ? 'zygote' : gw < 8.5 ? 'embryo' : 'fetus';
    }

    if (this.lastStageBucket !== bucket) {
      if (bucket === 'human' && this.activePreset === 'full') {
        this.setCameraPreset('full');
      } else if (bucket !== 'human' && this.lastStageBucket === 'human') {
        this.setCameraPreset('prenatal');
      }
      this.lastStageBucket = bucket;
    }

    const isFemale = snapshot.genetics.sex !== 'XY';
    const isOpaqueSkin = this.viewMode === 'skin' && this.skinOpacity >= 0.96;

    zygote.visible = bucket === 'zygote';
    embryo.visible = bucket === 'embryo';
    fetus.visible = bucket === 'fetus';
    human.visible = bucket === 'human' && !isOpaqueSkin;

    if (skinFemale) skinFemale.visible = bucket === 'human' && isFemale && this.viewMode !== 'organs';
    if (skinMale) skinMale.visible = bucket === 'human' && !isFemale && this.viewMode !== 'organs';

    this.pedestal.visible = bucket === 'human';
    this.cellMesh.visible = bucket === 'human';
    this.neuralSparks.visible =
      bucket === 'human' && !isOpaqueSkin && snapshot.alive && snapshot.organs.nervous > 18;

    const beat = snapshot.alive && snapshot.vitals.heartRateBpm > 0
      ? Math.pow(Math.max(0, Math.sin(this.heartPhase)), 6)
      : 0;
    const breath = snapshot.alive ? Math.sin(this.breathPhase) : 0;

    if (bucket === 'zygote') {
      this._animateZygote(zygote, snapshot);
    } else if (bucket === 'embryo') {
      this._animateEmbryo(embryo, snapshot, beat);
    } else if (bucket === 'fetus') {
      this._animateFetus(fetus, snapshot, beat);
    } else {
      this._animateHuman(human, snapshot, beat, breath);
    }
  }

  _animateZygote(model, snapshot) {
    const days = snapshot.gestationDays;
    model.rotation.y = this.phase * 0.25;
    model.position.y = Math.sin(this.phase * 1.2) * 0.04;

    const pn = model.getObjectByName('pronuclei_group');
    const morula = model.getObjectByName('morula_group');
    const blast = model.getObjectByName('blastocyst_group');

    if (pn) {
      pn.visible = days < 1.3;
      if (pn.visible) {
        const merge = smoothstep(0, 1.2, days);
        const m = pn.getObjectByName('pronucleus_maternal');
        const p = pn.getObjectByName('pronucleus_paternal');
        if (m) m.position.x = lerp(-0.27, -0.02, merge);
        if (p) p.position.x = lerp(0.27, 0.02, merge);
        const sperm = pn.getObjectByName('spermatozoa_group');
        if (sperm) {
          sperm.visible = days < 0.85;
          sperm.rotation.y = this.phase * 0.75;
        }
      }
    }

    if (morula) {
      morula.visible = days >= 1.3 && days < 5.5;
      if (morula.visible) {
        const visibleCount = days < 2.1 ? 2 : days < 3.1 ? 4 : days < 4.2 ? 8 : 16;
        for (let i = 0; i < 16; i++) {
          const cell = morula.getObjectByName(`blastomere_${i}`);
          if (cell) {
            cell.visible = i < visibleCount;
            const pulse = 1 + 0.04 * Math.sin(this.phase * 3 + i);
            cell.scale.setScalar(visibleCount <= 4 ? 1.25 * pulse : pulse);
          }
        }
      }
    }

    if (blast) {
      blast.visible = days >= 5.5;
      if (blast.visible) {
        blast.scale.setScalar(1 + 0.03 * Math.sin(this.phase * 2.2));
      }
    }
  }

  _animateEmbryo(model, snapshot, beat) {
    const t = smoothstep(2.2, 8.5, snapshot.gestationWeeks);
    model.scale.setScalar(lerp(0.68, 1.05, t));
    model.position.y = Math.sin(this.phase * 1.1) * 0.05;

    const heart = model.getObjectByName('embryo_heart');
    if (heart) {
      heart.scale.setScalar(1 + 0.22 * beat);
      if (heart.material) {
        heart.material.emissiveIntensity = snapshot.vitals.heartRateBpm > 0 ? 0.65 + 1.1 * beat : 0.15;
      }
    }
  }

  _animateFetus(model, snapshot, beat) {
    const t = smoothstep(8.5, 40, snapshot.gestationWeeks);
    model.scale.setScalar(lerp(0.65, 1.05, t));
    model.position.y = Math.sin(this.phase * 0.9) * 0.05;
    model.rotation.z = Math.sin(this.phase * 0.5) * 0.045;

    const heart = model.getObjectByName('fetal_heart');
    if (heart) {
      heart.scale.setScalar(1 + 0.20 * beat);
      if (heart.material) heart.material.emissiveIntensity = 0.65 + 1.1 * beat;
    }

    const lungs = model.getObjectByName('fetal_lungs');
    if (lungs) {
      const lungMat = snapshot.organs.respiratory / 100;
      lungs.traverse(n => {
        if (n.isMesh && n.material) {
          n.material.opacity = 0.22 + 0.64 * lungMat;
          n.material.emissiveIntensity = 0.18 + 0.65 * lungMat;
        }
      });
    }

    const brain = model.getObjectByName('fetal_brain');
    if (brain && brain.material) {
      brain.material.emissiveIntensity = 0.25 + 0.65 * (snapshot.organs.nervous / 100);
    }
  }

  _animateHuman(model, snapshot, beat, breath) {
    const age = snapshot.ageYears;
    const bioAge = snapshot.cellular.epigeneticAge;
    const alive = snapshot.alive;
    const organs = snapshot.organs;
    const isFemale = snapshot.genetics.sex !== 'XY';

    const statureScale = clamp(lerp(0.60, 1.0, smoothstep(0, 19, age)), 0.58, 1.02);
    // Subtle height dimorphism (XY slightly taller average stature than XX)
    const sexHeight = isFemale ? 0.96 : 1.02;
    const bmiWidth = clamp(1 + (snapshot.body.bmi - 22) * 0.014, 0.87, 1.18);
    const kyphosisTilt = age > 68 ? smoothstep(68, 105, age) * 0.085 : 0;
    const breathScaleZ = 1 + 0.012 * breath;

    // Active Sex-Specific High-Fidelity Outer Organ & Skin Rig
    const activeRig = isFemale ? this.skinRigs.XX : this.skinRigs.XY;
    if (activeRig && activeRig.root.visible) {
      const sx = statureScale * sexHeight * bmiWidth;
      const sy = statureScale * sexHeight;
      const sz = statureScale * sexHeight * bmiWidth * breathScaleZ;
      activeRig.root.scale.set(sx, sy, sz);
      activeRig.root.position.y = -1.75 * (1 - sy);
      activeRig.root.rotation.x = kyphosisTilt;

      if (this.viewMode === 'skin') {
        this._updateBiologicalSkinState(activeRig, snapshot, bioAge, alive);
      }
    }

    // Internal Organ Rig — scaled cleanly inside active sex silhouette with zero clipping!
    const internalFitX = isFemale ? 0.80 : 0.90;
    const internalFitZ = isFemale ? 0.84 : 0.92;
    const sy = statureScale * sexHeight;
    model.scale.set(sy * internalFitX * bmiWidth, sy, sy * internalFitZ * bmiWidth);
    model.position.y = -1.75 * (1 - sy);
    model.rotation.x = kyphosisTilt;

    if (!model.visible) return;

    // 1. Heart — real-time 3D systolic contraction & reserve emissive
    const heart = this.humanParts.organ_heart;
    if (heart) {
      const s = 1 + 0.14 * beat;
      heart.scale.set(s, 1 + 0.10 * beat, s);
      const col = alive
        ? reserveToThreeColor(organs.cardiovascular, 0xffffff, this.tmpColor)
        : this.tmpColor.setHex(0x64748b);
      heart.traverse(n => {
        if (n.isMesh && n.material) {
          if (n.material.vertexColors) n.material.color.lerp(col, 0.12);
          n.material.emissiveIntensity = alive ? 0.38 + 0.95 * beat : 0.04;
        }
      });
    }

    // 2. Lungs — 3D respiratory inflation & SpO2 luminance
    const lungs = this.humanParts.organ_lungs;
    if (lungs) {
      const expand = 1 + 0.065 * breath;
      lungs.scale.set(expand, 1 + 0.03 * breath, expand);
      const col = alive
        ? reserveToThreeColor(organs.respiratory, 0xffffff, this.tmpColor)
        : this.tmpColor.setHex(0x64748b);
      lungs.traverse(n => {
        if (n.isMesh && n.material && n.name.startsWith('lung_')) {
          n.material.color.lerp(col, 0.12);
          n.material.emissiveIntensity = alive
            ? 0.22 + 0.42 * (organs.respiratory / 100) + 0.14 * Math.max(0, breath)
            : 0.04;
        }
      });
    }

    // 3. Brain — cortical glow, atrophy scaling, and 3D synaptic sparks
    const brain = this.humanParts.organ_brain;
    if (brain) {
      const atrophyScale =
        age > 55
          ? clamp(
              1 - (age - 55) * 0.0018 - (snapshot.conditions.includes('neurodegeneration') ? 0.06 : 0),
              0.86,
              1.0
            )
          : 1.0;
      brain.scale.setScalar(atrophyScale);
      const col = alive
        ? reserveToThreeColor(organs.nervous, 0xffffff, this.tmpColor)
        : this.tmpColor.setHex(0x64748b);
      brain.traverse(n => {
        if (n.isMesh && n.material) {
          if (n.material.vertexColors) n.material.color.lerp(col, 0.12);
          n.material.emissiveIntensity = alive ? 0.20 + 0.58 * (organs.nervous / 100) : 0.04;
        }
      });
    }

    if (this.neuralSparks.visible) {
      const posAttr = this.neuralSparks.geometry.attributes.position;
      const yShift = model.position.y;
      for (let i = 0; i < this.sparkBase.length; i++) {
        const b = this.sparkBase[i];
        const j = Math.sin(this.phase * b.freq + b.offset) * 0.014;
        posAttr.setXYZ(i, (b.x + j) * sy * internalFitX, b.y * sy + yShift, (b.z + j) * sy * internalFitZ);
      }
      posAttr.needsUpdate = true;
      this.neuralSparks.material.opacity = clamp((snapshot.body.synapticDensity / 130) * (organs.nervous / 100), 0.15, 0.95);
    }

    // 4. Liver & Kidneys
    const renal = this.humanParts.organ_renal_hepatic;
    if (renal) {
      const col = alive
        ? reserveToThreeColor(organs.renalHepatic, 0xffffff, this.tmpColor)
        : this.tmpColor.setHex(0x64748b);
      renal.traverse(n => {
        if (n.isMesh && n.material) {
          if (n.material.vertexColors) n.material.color.lerp(col, 0.12);
          n.material.emissiveIntensity = alive ? 0.22 + 0.42 * (organs.renalHepatic / 100) : 0.04;
        }
      });
    }

    // 5. Axial Skeleton — Bone Mineral Density opacity
    const skel = this.humanParts.organ_skeleton;
    if (skel && skel.visible) {
      const bmdFactor = clamp(0.42 + (snapshot.body.bmdTScore + 2.5) * 0.16, 0.22, 0.85);
      const targetOp = this.viewMode === 'skeletal' ? Math.min(0.95, bmdFactor + 0.25) : bmdFactor * 0.65;
      skel.traverse(n => {
        if (n.isMesh && n.material) {
          n.material.opacity = alive ? targetOp : 0.25;
        }
      });
    }

    // 6. Systemic Vasculature — systolic pulse glow
    const vasc = this.humanParts.organ_vasculature;
    if (vasc) {
      vasc.traverse(n => {
        if (n.isMesh && n.material) {
          n.material.emissiveIntensity = alive ? 0.34 + 0.85 * beat : 0.04;
          n.material.opacity = alive ? 0.48 + 0.45 * (organs.cardiovascular / 100) : 0.16;
        }
      });
    }
  }

  _updateBiologicalSkinState(rig, snapshot, bioAge, alive) {
    // 1. Dermal tone + perfusion (SpO2 hypoxia cooling + post-mortem pallor) + epigenetic skin aging
    const baseTint = SKIN_TONE_TINTS[this.skinTone] || SKIN_TONE_TINTS.light;
    this.tmpColor.copy(baseTint);

    const agingT = smoothstep(32, 92, bioAge);
    const hypoxiaT = alive ? clamp((94 - snapshot.vitals.spo2) / 24, 0, 1) : 0;

    if (!alive) {
      // Clinical post-mortem pallor
      this.tmpColor.lerp(this.tmpColor2.setHex(0xb8c0cc), 0.48);
    } else {
      if (hypoxiaT > 0.02) {
        this.tmpColor.lerp(this.tmpColor2.setHex(0x9fb5d1), hypoxiaT * 0.35);
      }
      if (agingT > 0.02) {
        // Subtle dermal pallor/loss of rosy microvascular density in late senescence
        this.tmpColor.lerp(this.tmpColor2.setHex(0xdfd3c7), agingT * 0.14);
      }
    }

    const roughness = lerp(0.47, 0.64, agingT);
    const bumpScale = lerp(0.0018, 0.0072, agingT);

    for (const mat of rig.skinMaterials) {
      mat.color.copy(this.tmpColor);
      mat.roughness = roughness;
      mat.bumpScale = bumpScale;
    }

    // 2. Hair Graying (Canities) smoothly coupled to epigenetic age (42 -> 78 yrs)
    const grayT = smoothstep(42, 78, bioAge);
    const hairTint = this.tmpColor.setHex(0xffffff).lerp(this.tmpColor2.setHex(0xd4dce6), grayT * 0.72);
    for (const hMat of rig.hairMaterials) {
      // Brighten dark vertex-colored hair into realistic silver-gray via color + slight sheen lift
      const lift = 1.0 + grayT * 2.1;
      hMat.color.setRGB(
        Math.min(3.2, hairTint.r * lift),
        Math.min(3.2, hairTint.g * lift),
        Math.min(3.2, hairTint.b * lift)
      );
    }

    // 3. Natural periodic eyelid blink while alive (closed softly upon death)
    let blinkAmt = 0;
    if (!alive) {
      blinkAmt = 1.0;
    } else {
      const cycle = this.phase % 4.3;
      if (cycle > 4.12) {
        const u = (cycle - 4.12) / 0.18;
        blinkAmt = Math.sin(u * Math.PI);
      }
    }
    for (const lid of rig.upperEyelids) {
      lid.node.position.y = lid.baseY - blinkAmt * 0.015;
    }
  }

  _updateCellularAura(snapshot) {
    if (!this.cellMesh.visible) return;
    const alive = snapshot.alive;
    const senRatio = clamp(snapshot.cellular.senescentBurden / 16, 0, 1);

    const healthyCol = new THREE.Color(0x34d399);
    const senescentCol = new THREE.Color(0xfb923c);
    const deadCol = new THREE.Color(0x475569);

    for (let i = 0; i < this.cellCount; i++) {
      const p = this.cellData[i];
      const a = p.angle + this.phase * p.speed * (alive ? 1 : 0.05);
      const y = p.yBase + Math.sin(a * 1.5) * 0.08;

      this.cellDummy.position.set(Math.cos(a) * p.radius, y, Math.sin(a) * p.radius);
      const isSenescent = i / this.cellCount < senRatio;
      this.cellDummy.scale.setScalar(p.scale * (isSenescent ? 1.5 : 0.85));
      this.cellDummy.updateMatrix();
      this.cellMesh.setMatrixAt(i, this.cellDummy.matrix);
      this.cellMesh.setColorAt(i, !alive ? deadCol : isSenescent ? senescentCol : healthyCol);
    }
    this.cellMesh.instanceMatrix.needsUpdate = true;
    this.cellMesh.instanceColor.needsUpdate = true;
  }
}
