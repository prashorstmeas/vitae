import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MODELS_DIR = path.resolve(__dirname, '../public/assets/models');

function parseGlbJson(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.ok(buf.byteLength > 20, `${path.basename(filePath)} is unexpectedly tiny`);
  assert.equal(buf.subarray(0, 4).toString('ascii'), 'glTF', 'GLB must start with glTF magic header');
  const version = buf.readUInt32LE(4);
  assert.equal(version, 2, 'GLB must be glTF version 2');
  const chunkLength = buf.readUInt32LE(12);
  const chunkType = buf.subarray(16, 20).toString('ascii');
  assert.equal(chunkType, 'JSON', 'First GLB chunk must be JSON');
  return JSON.parse(buf.subarray(20, 20 + chunkLength).toString('utf8'));
}

test('All 6 binary .glb 3D biological assets (including sex-differentiated skin & outer organs) are valid glTF 2.0 with required nodes', () => {
  const expected = {
    'zygote-blastocyst.glb': ['zona_pellucida', 'pronuclei_group', 'morula_group', 'blastocyst_group', 'spermatozoa_group'],
    'embryo.glb': ['amniotic_sac', 'embryo_body', 'neural_tube', 'embryo_heart', 'umbilical_stalk'],
    'fetus.glb': ['fetal_amniotic_sac', 'fetus_figure', 'fetal_brain', 'fetal_lungs', 'fetal_heart', 'umbilical_cord'],
    'human-anatomy.glb': [
      'body_shell',
      'organ_brain',
      'organ_heart',
      'organ_lungs',
      'organ_renal_hepatic',
      'organ_skeleton',
      'organ_vasculature'
    ],
    'human-skin-female.glb': [
      'outer_organs',
      'skin_body',
      'outer_eyes',
      'outer_ears',
      'outer_brows_lashes',
      'outer_hair',
      'outer_nails'
    ],
    'human-skin-male.glb': [
      'outer_organs',
      'skin_body',
      'outer_eyes',
      'outer_ears',
      'outer_brows_lashes',
      'outer_hair',
      'outer_nails'
    ]
  };

  for (const [filename, requiredNodes] of Object.entries(expected)) {
    const fullPath = path.join(MODELS_DIR, filename);
    assert.ok(fs.existsSync(fullPath), `Missing 3D asset: ${filename}`);

    const gltf = parseGlbJson(fullPath);
    assert.ok(Array.isArray(gltf.meshes) && gltf.meshes.length > 0, `${filename} must contain 3D meshes`);
    assert.ok(Array.isArray(gltf.nodes) && gltf.nodes.length > 0, `${filename} must contain scene nodes`);

    const nodeNames = new Set(gltf.nodes.map(n => n.name));
    for (const req of requiredNodes) {
      assert.ok(nodeNames.has(req), `${filename} missing required 3D node: ${req}`);
    }
  }
});

test('Sex-differentiated skin GLBs export baked COLOR_0 dermal vertex colors and distinct XX/XY geometry', () => {
  const female = parseGlbJson(path.join(MODELS_DIR, 'human-skin-female.glb'));
  const male = parseGlbJson(path.join(MODELS_DIR, 'human-skin-male.glb'));

  for (const [label, gltf] of [['female', female], ['male', male]]) {
    const skinNode = gltf.nodes.find(n => n.name === 'skin_body');
    assert.ok(skinNode && typeof skinNode.mesh === 'number', `${label} skin_body must reference a mesh`);
    const prim = gltf.meshes[skinNode.mesh].primitives[0];
    assert.ok(prim.attributes.POSITION !== undefined, `${label} skin_body missing POSITION`);
    assert.ok(prim.attributes.NORMAL !== undefined, `${label} skin_body missing NORMAL`);
    assert.ok(prim.attributes.COLOR_0 !== undefined, `${label} skin_body missing baked dermal COLOR_0 vertex colors`);
  }

  // Verify XX and XY skin_body meshes have distinct anatomical bounding boxes (shoulder width / morphology)
  const getSkinBounds = gltf => {
    const skinNode = gltf.nodes.find(n => n.name === 'skin_body');
    const posAcc = gltf.accessors[gltf.meshes[skinNode.mesh].primitives[0].attributes.POSITION];
    return { min: posAcc.min, max: posAcc.max };
  };
  const fBounds = getSkinBounds(female);
  const mBounds = getSkinBounds(male);
  const fWidth = fBounds.max[0] - fBounds.min[0];
  const mWidth = mBounds.max[0] - mBounds.min[0];
  assert.ok(mWidth > fWidth, `Expected XY male width (${mWidth.toFixed(3)}) to exceed XX female width (${fWidth.toFixed(3)})`);
});
