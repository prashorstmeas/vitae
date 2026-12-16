/**
 * Interactive UI Controller for VITAE Human Biology Lifecycle Simulator.
 */

import { HumanLifecycleSimulation, runCohortSimulation } from '../engine/biology.js';
import {
  DAYS_PER_YEAR,
  GENETIC_PRESETS,
  LIFE_STAGES,
  LIFESTYLE_PRESETS,
  ORGAN_SYSTEMS
} from '../engine/constants.js';
import { BodyRenderer } from './bodyRenderer.js';
import { Scene3DRenderer } from './scene3dRenderer.js';
import { EcgRenderer } from './ecgRenderer.js';
import { renderSurvivalChart, renderTrajectoryChart } from './chartsRenderer.js';

const CONDITION_LABELS = {
  immune_primed: 'Adaptive Immune Memory',
  hypertension: 'Hypertension',
  type2_diabetes: 'Type 2 Diabetes',
  atherosclerosis: 'Atherosclerosis',
  malignancy: 'Active Malignancy',
  neurodegeneration: 'Neurodegeneration'
};

class AppController {
  constructor() {
    this.running = true;
    this.speedMultiplier = 1;
    this.selectedSex = 'XX';
    this.selectedGeneticPreset = 'average';
    this.selectedLifestylePreset = 'balanced';
    this.chartMode = 'organs';
    this.activeTab = 'organs';
    this.renderMode = '3d'; // 3d | 2d
    this.lastEventCount = 0;
    this.deathModalShown = false;

    this.scene3d = new Scene3DRenderer(document.getElementById('scene-3d-container'));
    this.bodyRenderer = new BodyRenderer(document.getElementById('body-canvas'));
    this.ecgRenderer = new EcgRenderer(document.getElementById('ecg-canvas'));
    this.trajectoryCanvas = document.getElementById('trajectory-canvas');
    this.cohortCanvas = document.getElementById('cohort-canvas');

    if (this.scene3d.failed) {
      this._setRenderMode('2d');
    }

    this._buildStaticUI();
    this._bindEvents();
    this._createSimulation();

    this.lastFrameTime = performance.now();
    requestAnimationFrame(ts => this._tick(ts));
  }

  _buildStaticUI() {
    // Stage Ribbon
    const ribbon = document.getElementById('stage-ribbon');
    ribbon.innerHTML = LIFE_STAGES.map(
      s => `
      <button class="stage-pill" data-stage-id="${s.id}" style="--stage-color: ${s.color}" title="${s.name}: ${s.summary}">
        <span>${s.shortName}</span>
        <div class="stage-bar" style="width:0%"></div>
      </button>
    `
    ).join('');

    // Genetic Presets Dropdown
    const genSel = document.getElementById('select-genetics');
    genSel.innerHTML = Object.values(GENETIC_PRESETS)
      .map(g => `<option value="${g.id}">${g.label}</option>`)
      .join('');
    genSel.value = this.selectedGeneticPreset;
    document.getElementById('genetics-desc').textContent = GENETIC_PRESETS[this.selectedGeneticPreset].description;

    // Lifestyle Preset Pills
    const lpWrap = document.getElementById('lifestyle-presets');
    lpWrap.innerHTML = Object.values(LIFESTYLE_PRESETS)
      .map(
        lp =>
          `<button class="preset-pill ${lp.id === this.selectedLifestylePreset ? 'active' : ''}" data-lp="${lp.id}">${lp.label}</button>`
      )
      .join('');

    // Organ Bars container
    const organWrap = document.getElementById('organ-bars');
    organWrap.innerHTML = ORGAN_SYSTEMS.map(
      o => `
      <div class="organ-row">
        <div class="organ-top">
          <span class="organ-name"><span class="organ-dot" style="background:${o.color}"></span>${o.name}</span>
          <strong id="org-val-${o.key}" class="mono">0.0%</strong>
        </div>
        <div class="bar-track">
          <div id="org-bar-${o.key}" class="bar-fill" style="width:0%; background:${o.color}"></div>
        </div>
      </div>
    `
    ).join('');
  }

  _bindEvents() {
    // Play/Pause
    document.getElementById('btn-play').addEventListener('click', () => {
      if (!this.sim.alive) {
        this._createSimulation();
        this.running = true;
      } else {
        this.running = !this.running;
      }
      this._syncPlayButton();
    });

    // Step forward
    document.getElementById('btn-step').addEventListener('click', () => {
      if (!this.sim.alive) return;
      this.running = false;
      this._syncPlayButton();
      const dt = this.sim.ageYears < 0 ? 7 / DAYS_PER_YEAR : 1.0;
      this._updateUI(this.sim.step(dt));
      this._syncPlayButton();
    });

    // Run immediately to death
    document.getElementById('btn-finish').addEventListener('click', () => {
      this.sim.runUntil(130);
      this.running = false;
      this._syncPlayButton();
      this._updateUI(this.sim.getSnapshot());
      this._openAutopsyModal();
    });

    // Reset
    document.getElementById('btn-reset').addEventListener('click', () => {
      this._createSimulation();
      this.running = true;
      this._syncPlayButton();
    });

    // Speed buttons
    document.getElementById('speed-group').addEventListener('click', e => {
      const btn = e.target.closest('button[data-speed]');
      if (!btn) return;
      this.speedMultiplier = Number(btn.dataset.speed);
      document.querySelectorAll('#speed-group button').forEach(b => b.classList.toggle('active', b === btn));
    });

    // Sex segmented control — preserves postnatal age so XX vs XY high-fidelity skin can be compared instantly!
    document.getElementById('sex-group').addEventListener('click', e => {
      const btn = e.target.closest('button[data-sex]');
      if (!btn) return;
      const prevAge = this.sim ? this.sim.ageYears : -1;
      const wasAlive = this.sim ? this.sim.alive : true;
      this.selectedSex = btn.dataset.sex;
      document.querySelectorAll('#sex-group button').forEach(b => b.classList.toggle('active', b === btn));
      this._createSimulation();
      if (prevAge >= 0 && wasAlive) {
        this.sim.runUntil(prevAge);
        this._updateUI(this.sim.getSnapshot());
      }
    });

    // Genetic preset select
    document.getElementById('select-genetics').addEventListener('change', e => {
      this.selectedGeneticPreset = e.target.value;
      const preset = GENETIC_PRESETS[this.selectedGeneticPreset];
      document.getElementById('genetics-desc').textContent = preset.description;
      this._createSimulation();
    });

    // Seed controls
    document.getElementById('btn-rand-seed').addEventListener('click', () => {
      const rnd = Math.floor(1 + Math.random() * 999999);
      document.getElementById('input-seed').value = rnd;
      this._createSimulation();
    });
    document.getElementById('input-seed').addEventListener('change', () => this._createSimulation());

    // Lifestyle preset pills
    document.getElementById('lifestyle-presets').addEventListener('click', e => {
      const btn = e.target.closest('button[data-lp]');
      if (!btn) return;
      this.selectedLifestylePreset = btn.dataset.lp;
      document.querySelectorAll('#lifestyle-presets .preset-pill').forEach(b => b.classList.toggle('active', b === btn));
      const preset = LIFESTYLE_PRESETS[this.selectedLifestylePreset];
      this._applyLifestyleToSliders(preset);
      this.sim.setLifestyle(preset);
    });

    // Live lifestyle sliders
    const sliderKeys = [
      'nutrition',
      'exercise',
      'sleepQuality',
      'stressLoad',
      'toxinExposure',
      'medicalAccess',
      'geroprotectors'
    ];
    for (const key of sliderKeys) {
      const el = document.getElementById(`sl-${key}`);
      el.addEventListener('input', () => {
        const val = Number(el.value);
        document.getElementById(`val-${key}`).textContent = `${val}%`;
        this.sim.setLifestyle({ [key]: val / 100 });
        document.querySelectorAll('#lifestyle-presets .preset-pill').forEach(b => b.classList.remove('active'));
      });
    }

    // Stage ribbon jump buttons
    document.getElementById('stage-ribbon').addEventListener('click', e => {
      const btn = e.target.closest('button[data-stage-id]');
      if (!btn) return;
      const targetStage = LIFE_STAGES.find(s => s.id === btn.dataset.stageId);
      if (!targetStage) return;
      const targetAge = targetStage.minAge + 0.001;
      if (this.sim.ageYears > targetAge || !this.sim.alive) {
        this._createSimulation();
      }
      if (targetAge > this.sim.ageYears) {
        this.sim.runUntil(targetAge);
      }
      this._updateUI(this.sim.getSnapshot());
    });

    // Right panel tabs
    document.getElementById('telemetry-tabs').addEventListener('click', e => {
      const btn = e.target.closest('button[data-tab]');
      if (!btn) return;
      this.activeTab = btn.dataset.tab;
      document.querySelectorAll('#telemetry-tabs button').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('active', p.id === `tab-${this.activeTab}`));
      if (this.activeTab === 'charts') {
        renderTrajectoryChart(this.trajectoryCanvas, this.sim.history, this.chartMode);
      }
    });

    // Chart mode buttons
    document.getElementById('chart-mode-group').addEventListener('click', e => {
      const btn = e.target.closest('button[data-mode]');
      if (!btn) return;
      this.chartMode = btn.dataset.mode;
      document.querySelectorAll('#chart-mode-group button').forEach(b => b.classList.toggle('active', b === btn));
      renderTrajectoryChart(this.trajectoryCanvas, this.sim.history, this.chartMode);
    });

    // Header actions & Modals
    document.getElementById('btn-autopsy').addEventListener('click', () => this._openAutopsyModal());
    document.getElementById('btn-cohort').addEventListener('click', () => this._openCohortModal());
    document.getElementById('btn-rerun-cohort').addEventListener('click', () => this._runAndRenderCohorts(Math.floor(Math.random() * 90000)));
    document.getElementById('btn-export').addEventListener('click', () => this._exportJSON());
    document.getElementById('btn-autopsy-export').addEventListener('click', () => this._exportJSON());
    document.getElementById('btn-autopsy-restart').addEventListener('click', () => {
      document.getElementById('modal-autopsy').classList.add('hidden');
      const nextSeed = Math.floor(1 + Math.random() * 999999);
      document.getElementById('input-seed').value = nextSeed;
      this._createSimulation();
      this.running = true;
      this._syncPlayButton();
    });

    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.getElementById(btn.dataset.close).classList.add('hidden');
      });
    });

    document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
      backdrop.addEventListener('click', e => {
        if (e.target === backdrop) backdrop.classList.add('hidden');
      });
    });

    // 3D / 2D Renderer Toggle
    document.getElementById('render-mode-group').addEventListener('click', e => {
      const btn = e.target.closest('button[data-render]');
      if (!btn) return;
      this._setRenderMode(btn.dataset.render);
    });

    // 3D View Mode (Skin, X-Ray, Organs Isolation, Skeleton)
    document.getElementById('view-mode-group').addEventListener('click', e => {
      const btn = e.target.closest('button[data-view]');
      if (!btn) return;
      document.querySelectorAll('#view-mode-group button').forEach(b => b.classList.toggle('active', b === btn));
      this.scene3d.setViewMode(btn.dataset.view);
      this._syncSkinControlsBar();
    });

    // Skin Phototype Swatches (Fitzpatrick I–VI)
    document.getElementById('skin-tone-group').addEventListener('click', e => {
      const btn = e.target.closest('button[data-tone]');
      if (!btn) return;
      document.querySelectorAll('#skin-tone-group button').forEach(b => b.classList.toggle('active', b === btn));
      this.scene3d.setSkinTone(btn.dataset.tone);
    });

    // Skin Cutaway Opacity Slider
    const skinOpSlider = document.getElementById('sl-skin-opacity');
    skinOpSlider.addEventListener('input', () => {
      const pct = Number(skinOpSlider.value);
      document.getElementById('val-skin-opacity').textContent = `${pct}%`;
      this.scene3d.setSkinOpacity(pct / 100);
    });

    // 3D Camera Focus Presets
    document.getElementById('cam-preset-group').addEventListener('click', e => {
      const btn = e.target.closest('button[data-cam]');
      if (!btn) return;
      document.querySelectorAll('#cam-preset-group button').forEach(b => b.classList.toggle('active', b === btn));
      this.scene3d.setCameraPreset(btn.dataset.cam);
    });

    // Auto-Orbit Toggle
    const autoBtn = document.getElementById('btn-autorotate');
    autoBtn.addEventListener('click', () => {
      const next = !this.scene3d.autoRotate;
      this.scene3d.setAutoRotate(next);
      autoBtn.classList.toggle('active', next);
    });
  }

  _setRenderMode(mode) {
    if (mode === '3d' && this.scene3d.failed) mode = '2d';
    this.renderMode = mode;
    const is3d = mode === '3d';
    document.getElementById('scene-3d-container').classList.toggle('hidden', !is3d);
    document.getElementById('body-canvas').classList.toggle('hidden', is3d);
    document.getElementById('view-mode-group').classList.toggle('hidden', !is3d);
    document.getElementById('camera-controls-group').classList.toggle('hidden', !is3d);
    document.getElementById('viewport-hud-3d').classList.toggle('hidden', !is3d);
    document.querySelectorAll('#render-mode-group button').forEach(b =>
      b.classList.toggle('active', b.dataset.render === mode)
    );
    this._syncSkinControlsBar();
  }

  _syncSkinControlsBar() {
    const bar = document.getElementById('skin-controls-bar');
    if (!bar) return;
    const show = this.renderMode === '3d' && this.scene3d.viewMode === 'skin' && this.sim && this.sim.ageYears >= 0;
    bar.classList.toggle('hidden', !show);
  }

  _applyLifestyleToSliders(preset) {
    for (const [k, v] of Object.entries(preset)) {
      const el = document.getElementById(`sl-${k}`);
      if (el) {
        const pct = Math.round(v * 100);
        el.value = pct;
        document.getElementById(`val-${k}`).textContent = `${pct}%`;
      }
    }
  }

  _readLifestyleFromSliders() {
    const keys = [
      'nutrition',
      'exercise',
      'sleepQuality',
      'stressLoad',
      'toxinExposure',
      'medicalAccess',
      'geroprotectors'
    ];
    const obj = {};
    for (const k of keys) {
      obj[k] = Number(document.getElementById(`sl-${k}`).value) / 100;
    }
    return obj;
  }

  _createSimulation() {
    const seed = Number(document.getElementById('input-seed').value) || 2026;
    this.sim = new HumanLifecycleSimulation({
      seed,
      sex: this.selectedSex,
      geneticPreset: this.selectedGeneticPreset,
      lifestyle: this._readLifestyleFromSliders()
    });
    this.lastEventCount = 0;
    this.deathModalShown = false;
    document.getElementById('event-log').innerHTML = '';
    this._updateUI(this.sim.getSnapshot());
  }

  _syncPlayButton() {
    const btn = document.getElementById('btn-play');
    if (!this.sim.alive) {
      btn.textContent = 'Restart';
    } else {
      btn.textContent = this.running ? 'Pause' : 'Resume';
    }
  }

  /**
   * Adaptive simulation speed (years per real-world second at 1x)
   * so prenatal embryogenesis is clearly observable while a full 80-year life
   * flows gracefully in ~45 seconds at 1x.
   */
  _yearsPerSecond(ageYears) {
    if (ageYears < -266 / DAYS_PER_YEAR) return 2.8 / DAYS_PER_YEAR;  // Zygote/Blastocyst (~5 sec)
    if (ageYears < -224 / DAYS_PER_YEAR) return 8.0 / DAYS_PER_YEAR;  // Embryogenesis (~5 sec)
    if (ageYears < 0) return 32.0 / DAYS_PER_YEAR;                     // Fetal (~7 sec)
    if (ageYears < 2) return 0.45;                                     // Infancy (~4.5 sec)
    if (ageYears < 19) return 1.65;                                    // Childhood & Puberty
    return 2.1;                                                        // Adulthood & Aging
  }

  _tick(now) {
    const dtSec = Math.min(0.08, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    if (this.running && this.sim.alive) {
      const dtYears = dtSec * this._yearsPerSecond(this.sim.ageYears) * this.speedMultiplier;
      this.sim.step(dtYears);
      if (!this.sim.alive) {
        this.running = false;
        this._syncPlayButton();
        if (!this.deathModalShown) {
          this.deathModalShown = true;
          setTimeout(() => this._openAutopsyModal(), 650);
        }
      }
    }

    const snap = this.sim.getSnapshot();
    if (this.renderMode === '3d' && this.scene3d.failed) {
      this._setRenderMode('2d');
    }
    if (this.renderMode === '3d' && !this.scene3d.failed) {
      this.scene3d.render(snap, dtSec);
    } else {
      this.bodyRenderer.render(snap, dtSec);
    }
    this.ecgRenderer.render(snap, dtSec);
    this._updateUI(snap);

    requestAnimationFrame(ts => this._tick(ts));
  }

  _updateUI(s) {
    const stepButton = document.getElementById('btn-step');
    stepButton.textContent = s.ageYears < 0 ? '+1 week' : '+1 year';
    stepButton.disabled = !s.alive;
    // 3D Viewport HUD & Death Banner
    if (this.renderMode === '3d') {
      const cm = s.body.heightCm;
      const scaleText =
        cm < 0.1
          ? `Scale: ${(cm * 10000).toFixed(0)} µm`
          : cm < 10
          ? `Length: ${(cm * 10).toFixed(1)} mm`
          : `Stature: ${cm.toFixed(1)} cm`;
      const cellExp = Math.log10(Math.max(1, s.cellular.cellCount));
      const cellText =
        s.cellular.cellCount < 1000
          ? `Cells: ${Math.round(s.cellular.cellCount)}`
          : `Cells: ~10^${cellExp.toFixed(1)}`;
      document.getElementById('hud3d-scale').textContent = scaleText;
      document.getElementById('hud3d-cells').textContent = cellText;
      const stEl = document.getElementById('hud3d-stage');
      stEl.textContent = s.alive ? s.stage.name.toUpperCase() : 'DECEASED';
      stEl.style.color = s.alive ? s.stage.color : '#f43f5e';
      document.getElementById('hud3d-meta').textContent = `Sex: ${s.genetics.sex} · DNAm: ${s.cellular.epigeneticAge.toFixed(1)}y`;

      const deathOverlay = document.getElementById('death-overlay-3d');
      deathOverlay.classList.toggle('hidden', s.alive);
      if (!s.alive) {
        document.getElementById('death-overlay-cause').textContent = s.causeOfDeath || 'Multi-Organ Failure';
      }
      this._syncSkinControlsBar();
    } else {
      document.getElementById('death-overlay-3d').classList.add('hidden');
      this._syncSkinControlsBar();
    }

    // Top hero HUD
    document.getElementById('hud-age').textContent = s.ageLabel;
    document.getElementById('hud-bio-age').textContent = `${s.cellular.epigeneticAge.toFixed(1)} yrs`;
    document.getElementById('hud-reserve').textContent = `${s.systemicReserve.toFixed(1)}%`;
    const hudStage = document.getElementById('hud-stage');
    hudStage.textContent = s.alive ? s.stage.shortName : 'Deceased';
    hudStage.style.color = s.alive ? s.stage.color : '#f43f5e';

    const statusBadge = document.getElementById('status-badge');
    statusBadge.textContent = s.alive ? 'ALIVE' : 'DECEASED';
    statusBadge.className = `badge ${s.alive ? 'badge-live' : 'badge-dead'}`;

    document.getElementById('stage-summary').textContent = s.alive
      ? s.stage.summary
      : `${s.causeOfDeath}: ${s.deathDetails}`;

    // Stage ribbon progress
    document.querySelectorAll('#stage-ribbon .stage-pill').forEach(btn => {
      const stage = LIFE_STAGES.find(st => st.id === btn.dataset.stageId);
      const isActive = stage.id === s.stage.id;
      const isPassed = s.ageYears >= stage.maxAge;
      btn.classList.toggle('active', isActive);
      btn.classList.toggle('passed', isPassed && !isActive);
      const pct = isPassed
        ? 100
        : isActive
        ? Math.max(4, Math.min(100, ((s.ageYears - stage.minAge) / Math.max(0.01, stage.maxAge - stage.minAge)) * 100))
        : 0;
      btn.querySelector('.stage-bar').style.width = `${pct}%`;
    });

    // Clinical Vital Cards
    document.getElementById('v-hr').textContent = s.vitals.heartRateBpm;
    document.getElementById('v-co').textContent = `CO ${s.vitals.cardiacOutputLMin.toFixed(2)} L/min`;
    document.getElementById('v-bp').textContent = `${s.vitals.systolicBp}/${s.vitals.diastolicBp}`;
    document.getElementById('v-vo2').textContent = `VO2max ${s.vitals.vo2Max.toFixed(1)}`;
    document.getElementById('v-spo2').textContent = s.vitals.spo2;
    document.getElementById('v-rr').textContent = s.ageYears < 0 ? 'Placental O2' : `RR ${s.vitals.respiratoryRate} /min`;

    const htStr = s.body.heightCm < 1 ? (s.body.heightCm * 10).toFixed(2) : s.body.heightCm.toFixed(1);
    document.getElementById('v-height').textContent = htStr;
    document.getElementById('v-height').nextElementSibling.textContent = s.body.heightCm < 1 ? 'mm' : 'cm';
    const wtStr =
      s.body.weightKg < 0.01
        ? `${(s.body.weightKg * 1e6).toFixed(0)} mg`
        : s.body.weightKg < 1
        ? `${(s.body.weightKg * 1000).toFixed(0)} g`
        : `${s.body.weightKg.toFixed(1)} kg`;
    document.getElementById('v-weight').textContent =
      s.ageYears < 0 ? wtStr : `${wtStr} · BMI ${s.body.bmi.toFixed(1)}`;

    document.getElementById('v-brain').textContent = Math.round(s.body.brainMassG);
    document.getElementById('v-syn').textContent = `Synapses ${Math.round(s.body.synapticDensity)}%`;
    document.getElementById('v-egfr').textContent = s.vitals.egfr;
    document.getElementById('v-hba1c').textContent = `HbA1c ${s.endocrine.hba1c.toFixed(1)}%`;

    // Conditions bar
    const condWrap = document.getElementById('conditions-list');
    if (s.conditions.length === 0) {
      condWrap.innerHTML = '<span class="cond-pill cond-clear">No chronic pathology</span>';
    } else {
      condWrap.innerHTML = s.conditions
        .map(c => {
          const isCrit = c === 'malignancy' || c === 'neurodegeneration' || c === 'atherosclerosis';
          const cls = c === 'immune_primed' ? 'cond-clear' : isCrit ? 'cond-critical' : '';
          return `<span class="cond-pill ${cls}">${CONDITION_LABELS[c] || c}</span>`;
        })
        .join('');
    }

    // Organs Tab
    for (const o of ORGAN_SYSTEMS) {
      const val = s.organs[o.key];
      document.getElementById(`org-val-${o.key}`).textContent = `${val.toFixed(1)}%`;
      const bar = document.getElementById(`org-bar-${o.key}`);
      bar.style.width = `${Math.max(0, Math.min(100, val))}%`;
    }
    document.getElementById('e-sex').textContent = `${Math.round(s.endocrine.sexHormones)}%`;
    document.getElementById('e-igf1').textContent = `${Math.round(s.endocrine.igf1)}%`;
    document.getElementById('e-cortisol').textContent = `${Math.round(s.endocrine.cortisol)}%`;
    document.getElementById('e-bmd').textContent = `${s.body.bmdTScore >= 0 ? '+' : ''}${s.body.bmdTScore.toFixed(2)}`;
    document.getElementById('e-muscle').textContent = `${s.body.leanMusclePct.toFixed(1)}%`;
    document.getElementById('e-bmr').textContent = `${s.vitals.bmrKcal} kcal`;

    // Cellular Hallmarks Tab
    document.getElementById('c-telomere').textContent = `${s.cellular.telomereKb.toFixed(2)} kb`;
    document.getElementById('bar-telomere').style.width = `${Math.min(100, (s.cellular.telomereKb / 14) * 100)}%`;

    document.getElementById('c-senescent').textContent = `${s.cellular.senescentBurden.toFixed(2)}%`;
    document.getElementById('bar-senescent').style.width = `${Math.min(100, s.cellular.senescentBurden * 4)}%`;

    document.getElementById('c-inflamm').textContent = s.cellular.inflammation.toFixed(1);
    document.getElementById('bar-inflamm').style.width = `${Math.min(100, s.cellular.inflammation)}%`;

    document.getElementById('c-mito').textContent = `${s.cellular.mitochondrialEfficiency.toFixed(1)}%`;
    document.getElementById('bar-mito').style.width = `${s.cellular.mitochondrialEfficiency}%`;

    document.getElementById('c-stem').textContent = `${s.cellular.stemCellPool.toFixed(1)}%`;
    document.getElementById('bar-stem').style.width = `${s.cellular.stemCellPool}%`;

    document.getElementById('c-autophagy').textContent = `${s.cellular.autophagyIndex.toFixed(1)}%`;
    document.getElementById('bar-autophagy').style.width = `${s.cellular.autophagyIndex}%`;

    document.getElementById('c-repair').textContent = `${s.cellular.dnaRepairCapacity.toFixed(1)}%`;
    document.getElementById('bar-repair').style.width = `${s.cellular.dnaRepairCapacity}%`;
    document.getElementById('c-mutations').textContent = `Cumulative mutations: ~${Math.round(s.cellular.somaticMutationLoad).toLocaleString()} / diploid cell`;

    const cellFormatted =
      s.cellular.cellCount < 1e4
        ? Math.round(s.cellular.cellCount).toLocaleString()
        : `${(s.cellular.cellCount / Math.pow(10, Math.floor(Math.log10(s.cellular.cellCount)))).toFixed(2)} × 10^${Math.floor(Math.log10(s.cellular.cellCount))}`;
    document.getElementById('c-cells').textContent = cellFormatted;
    const epiDelta = s.ageYears > 0 ? s.cellular.epigeneticAge - s.ageYears : 0;
    document.getElementById('c-epidelta').textContent = `Epigenetic clock delta: ${epiDelta >= 0 ? '+' : ''}${epiDelta.toFixed(1)} yrs vs chronological`;

    // Charts Tab (only redraw when visible)
    if (this.activeTab === 'charts') {
      renderTrajectoryChart(this.trajectoryCanvas, s.history, this.chartMode);
    }

    // Event Log (append new events only)
    if (s.events.length !== this.lastEventCount) {
      const log = document.getElementById('event-log');
      for (let i = this.lastEventCount; i < s.events.length; i++) {
        const ev = s.events[i];
        const div = document.createElement('div');
        div.className = `event-item type-${ev.type}`;
        div.innerHTML = `
          <div class="event-head">
            <strong>${ev.title}</strong>
            <span class="event-age">${ev.ageLabel}</span>
          </div>
          <p>${ev.detail}</p>
        `;
        log.prepend(div);
      }
      this.lastEventCount = s.events.length;
    }
  }

  _openAutopsyModal() {
    const r = this.sim.getAutopsyReport();
    const body = document.getElementById('autopsy-body');
    const conds = r.conditionsAcquired.length
      ? r.conditionsAcquired.map(c => CONDITION_LABELS[c] || c).join(', ')
      : 'None recorded';

    body.innerHTML = `
      ${
        !this.sim.alive
          ? `<div class="autopsy-cause">
              <strong style="color:#fda4af; display:block; margin-bottom:4px;">CAUSE OF DEATH: ${r.causeOfDeath}</strong>
              <span style="color:#e2e8f0; font-size:12px;">${r.deathDetails}</span>
            </div>`
          : `<div class="autopsy-cause" style="background:rgba(52,211,153,0.12); border-color:rgba(52,211,153,0.4);">
              <strong style="color:#6ee7b7;">STATUS: LIVING (${this.sim.getSnapshot().ageLabel})</strong>
              <span style="color:#cbd5e1; display:block; font-size:12px;">Interim physiological snapshot — organism has not reached mortality yet.</span>
            </div>`
      }
      <div class="autopsy-grid">
        <div class="autopsy-stat"><span>Chronological Lifespan</span><strong class="mono">${r.chronologicalLifespanYears} yrs</strong></div>
        <div class="autopsy-stat"><span>Epigenetic (DNAm) Age</span><strong class="mono">${r.finalEpigeneticAge} yrs</strong></div>
        <div class="autopsy-stat"><span>Healthspan (Reserve ≥65%)</span><strong class="mono">${r.healthspanYears} yrs</strong></div>
        <div class="autopsy-stat"><span>Peak Systemic Reserve</span><strong class="mono">${r.peakSystemicReserve}%</strong></div>
        <div class="autopsy-stat"><span>Final Telomere Length</span><strong class="mono">${r.finalTelomereKb} kb</strong></div>
        <div class="autopsy-stat"><span>Senescent Burden / Mutations</span><strong class="mono">${r.finalSenescentBurdenPct}% · ${r.cumulativeMutationsPerCell}</strong></div>
      </div>
      <p style="margin:6px 0; font-size:12px;"><strong>Genome:</strong> ${r.geneticProfile} (${r.sex}, Seed #${r.seed})</p>
      <p style="margin:6px 0; font-size:12px;"><strong>Most Compromised Systems:</strong> ${r.weakestOrgans.map(o => `${o.name} (${o.finalReserve}%)`).join(' · ')}</p>
      <p style="margin:6px 0; font-size:12px;"><strong>Clinical History:</strong> ${conds}</p>
    `;
    document.getElementById('modal-autopsy').classList.remove('hidden');
  }

  _openCohortModal() {
    document.getElementById('modal-cohort').classList.remove('hidden');
    // Wait one tick so canvas layout dimensions are computed
    requestAnimationFrame(() => this._runAndRenderCohorts(4200));
  }

  _runAndRenderCohorts(baseSeed) {
    const arms = [
      { name: 'High-Risk Smoker', color: '#f43f5e', geneticPreset: 'highRisk', lifestylePreset: 'highStressSmoker' },
      { name: 'Modern Baseline', color: '#38bdf8', geneticPreset: 'average', lifestylePreset: 'balanced' },
      { name: 'Blue Zone Optimal', color: '#34d399', geneticPreset: 'average', lifestylePreset: 'optimal' },
      { name: 'Longevity + Gero', color: '#a78bfa', geneticPreset: 'centenarian', lifestylePreset: 'experimentalLongevity' }
    ];

    const results = arms.map(a => ({
      ...a,
      data: runCohortSimulation({
        count: 40,
        baseSeed,
        geneticPreset: a.geneticPreset,
        lifestylePreset: a.lifestylePreset
      })
    }));

    renderSurvivalChart(this.cohortCanvas, results);

    const wrap = document.getElementById('cohort-table-wrap');
    wrap.innerHTML = `
      <table class="cohort-table">
        <thead>
          <tr>
            <th>Cohort Arm (N=40)</th>
            <th>Mean Lifespan</th>
            <th>Median</th>
            <th>Mean Healthspan</th>
            <th>Range</th>
            <th>Top Cause of Death</th>
          </tr>
        </thead>
        <tbody>
          ${results
            .map(r => {
              const topCause = Object.entries(r.data.causes).sort((a, b) => b[1] - a[1])[0]?.[0] || '—';
              return `
                <tr>
                  <td><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${r.color};margin-right:6px;"></span><strong>${r.name}</strong></td>
                  <td class="mono">${r.data.meanLifespan} yrs</td>
                  <td class="mono">${r.data.medianLifespan} yrs</td>
                  <td class="mono">${r.data.meanHealthspan} yrs</td>
                  <td class="mono">${r.data.minLifespan}–${r.data.maxLifespan}y</td>
                  <td style="font-size:11px; color:#cbd5e1;">${topCause}</td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    `;
  }

  _exportJSON() {
    const payload = {
      autopsy: this.sim.getAutopsyReport(),
      finalSnapshot: {
        ...this.sim.getSnapshot(),
        history: undefined
      },
      history: this.sim.history
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `human-lifecycle-seed-${this.sim.seed}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
}

function boot() {
  const app = new AppController();
  const params = new URLSearchParams(window.location.search);
  const sexParam = params.get('sex');
  if (sexParam === 'XX' || sexParam === 'XY') {
    app.selectedSex = sexParam;
    document.querySelectorAll('#sex-group button').forEach(b => b.classList.toggle('active', b.dataset.sex === sexParam));
    app._createSimulation();
  }
  const stageParam = params.get('stage');
  if (stageParam) {
    const st = LIFE_STAGES.find(s => s.id === stageParam);
    if (st) {
      app.sim.runUntil(st.minAge + Math.min(2, (st.maxAge - st.minAge) * 0.25));
      app._updateUI(app.sim.getSnapshot());
    }
  }
  const viewParam = params.get('view');
  if (viewParam) {
    app.scene3d.setViewMode(viewParam);
    document.querySelectorAll('#view-mode-group button').forEach(b => b.classList.toggle('active', b.dataset.view === viewParam));
    app._syncSkinControlsBar();
  }
  const toneParam = params.get('tone');
  if (toneParam) {
    app.scene3d.setSkinTone(toneParam);
    document.querySelectorAll('#skin-tone-group button').forEach(b => b.classList.toggle('active', b.dataset.tone === toneParam));
  }
  const camParam = params.get('cam');
  if (camParam) {
    app.scene3d.setCameraPreset(camParam);
    document.querySelectorAll('#cam-preset-group button').forEach(b => b.classList.toggle('active', b.dataset.cam === camParam));
  }
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
