# VITAE — Human Biology Lifecycle Simulation

**Author:** Prashorst (Eric) Meas

An interactive, multi-scale simulation of human biology from **conception (1-cell zygote)** through **embryogenesis, fetal development, infancy, childhood, puberty, peak adulthood, senescence, and biological death**.

## Biological Model

- **Prenatal Development (`-40 weeks` → `0`)**: Exponential mitotic cleavage (`1` → `~2.5 × 10¹²` cells), embryonic telomerase preservation, staged organogenesis schedules (cardiac contractions at week 3, neural tube & cortical growth, pulmonary surfactant maturation at weeks 24–38), fetal circulation & placental oxygenation.
- **Somatic Growth & Endocrine Axes**: Sex-differentiated (`XX`/`XY`) stature, body mass, brain mass (`355g` → `~1380g` → late atrophy), synaptogenesis surge (`150%` peak in infancy followed by pruning), HPG-axis puberty surge, bone mineral density (`BMD T-score`), and menopause/andropause endocrine transitions.
- **Cellular Hallmarks of Aging**: Telomere attrition toward Hayflick threshold, epigenetic (DNAm) biological clock, senescent cell accumulation & SASP-driven inflammaging, mitochondrial ATP efficiency, autophagy/proteostasis, stem cell pool exhaustion, DNA repair capacity, and cumulative somatic mutations.
- **7 Coupled Organ Systems**: Cardiovascular, Nervous & Brain, Respiratory, Musculoskeletal, Immune, Endocrine/Metabolic, and Renal/Hepatic reserves driving live clinical vitals (`HR`, `BP`, `SpO2`, `RR`, `VO2 max`, `eGFR`, `HbA1c`, `BMR`, live Lead-II ECG).
- **Stochastic Pathology & Mortality**: Deterministic seeded PRNG (`Mulberry32`) evaluating state-dependent clinical events (hypertension, type 2 diabetes, atherosclerosis, myocardial infarction, stroke, malignancy, neurodegeneration, pneumonia, osteoporotic fracture) coupled with a Gompertz-Makeham + physiological reserve collapse mortality engine and full post-mortem autopsy report.

## Blender 5.0 3D Asset Pipeline & WebGL Observatory

- **Blender (`bpy`) Sculpted Assets** ([blender/build_human_assets.py](blender/build_human_assets.py), [blender/build_outer_organs.py](blender/build_outer_organs.py)): Uses Blender 5.0.1 native **Metaballs + Voxel Remesh + Smooth**, **NumPy Precision Anatomical Sculpting & Dermal Cavity/Vascular Color Baking**, **NURBS Beveled Curves**, and **Principled BSDF** shaders to export both:
  - Binary glTF 2.0 assets in `public/assets/models/`:
    - `zygote-blastocyst.glb`, `embryo.glb`, `fetus.glb`, `human-anatomy.glb`
    - **Sex-Differentiated High-Fidelity Human Skin & Outer Organs**: `human-skin-female.glb` (`XX`) and `human-skin-male.glb` (`XY`) featuring seamless sculpted anatomy (face, nose/nostrils, Cupid's bow lips, neck/Adam's apple, female breasts vs male pectorals & athletic musculature, umbilicus, articulated 5-finger hands & 5-toe feet) plus dedicated outer organs (`outer_eyes` with sclera/radial iris/pupil/cornea/eyelids, `outer_ears` pinnae, `outer_brows_lashes`, `outer_hair`, and 20 keratin `outer_nails`).
  - Editable native Blender source files in `blender/sources/` (`*.blend`)
  - Cycles CPU studio inspection renders via `npm run assets:preview` ([blender/render_previews.py](blender/render_previews.py))
- **Interactive Three.js PBR Viewport** (`src/ui/scene3dRenderer.js`): `OrbitControls` drag/zoom, `RoomEnvironment` IBL + `ACESFilmic` lighting, `MeshPhysicalMaterial` subsurface skin sheen + procedural micro-skin bump map, 6 Fitzpatrick phototype swatches, live skin cutaway transparency slider, biological skin aging, hair graying (canities), hypoxia perfusion & eyelid blinking, live 3D internal organ animation synced to BPM/respiration/reserve/BMD, `Skin` / `X-Ray` / `Organs` / `Skeleton` modes, `Full` / `Face` / `Brain` / `Heart` / `Renal` camera presets, and instant `3D GLB` ↔ `2D` toggle.

## Running the Simulator

### 1. Interactive Web Observatory
```bash
npm start
```
Then open `http://127.0.0.1:4173` in your browser.

### 2. Rebuild 3D Assets & Render Cycles Previews with Blender
```bash
npm run assets:build
npm run assets:preview
```

### 3. Terminal CLI Simulation
```bash
# Single human lifecycle report
npm run cli

# Custom genetic/lifestyle/cohort run
node src/cli.js --preset centenarian --lifestyle optimal --sex XX --seed 42
node src/cli.js --cohort 100 --preset average --lifestyle balanced
```

### 4. Automated Test Suite
```bash
npm test
```

## Methods and the Monash Master of Health Data Analytics

| Method in this project | Unit |
|---|---|
| Hallmarks of aging (telomere attrition, epigenetic clock, SASP inflammaging), multi-organ physiological reserve, clinical vitals, and Gompertz-Makeham mortality hazards | EPM5030 Human Health and Disease Processes |
| Multi-modal clinical telemetry, deterministic cohort lifespan simulation (`Mulberry32` seeded PRNG), and interactive physiological diagnostics | EPM5029 Health Data Analytics, ETC5510 Data Analysis |
| Procedural Blender (`bpy`) + NumPy anatomical geometry pipeline and automated test suite | FIT9136 Python, ETC5513 Collaborative and Reproducible Practices |
