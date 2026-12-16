/**
 * Multi-scale Human Biology Lifecycle Simulation Engine
 * Models continuous human physiological development, homeostasis, aging,
 * stochastic clinical pathology, and mortality from conception (week 0) to death.
 */

import {
  BIOLOGICAL_MILESTONES,
  CONCEPTION_AGE_YEARS,
  DAYS_PER_YEAR,
  GENETIC_PRESETS,
  GESTATION_DAYS,
  LIFESTYLE_PRESETS,
  ORGAN_SYSTEMS,
  formatAge,
  getStageForAge
} from './constants.js';
import { clamp, createPRNG, lerp, smoothstep } from './prng.js';

export class HumanLifecycleSimulation {
  constructor(options = {}) {
    this.seed = options.seed ?? Math.floor(Math.random() * 1e7);
    this.rng = createPRNG(this.seed);

    const geneticPreset = GENETIC_PRESETS[options.geneticPreset] || GENETIC_PRESETS.average;
    const lifestylePreset = LIFESTYLE_PRESETS[options.lifestylePreset] || LIFESTYLE_PRESETS.balanced;

    this.genetics = {
      ...geneticPreset,
      ...(options.genetics || {})
    };
    if (options.sex === 'XX' || options.sex === 'XY') {
      this.genetics.sex = options.sex;
    }

    this.lifestyle = {
      ...lifestylePreset,
      ...(options.lifestyle || {})
    };

    // Individual stochastic biological variation around genetic baseline
    this.individual = {
      pubertyAge: (this.genetics.sex === 'XX' ? 11.4 : 12.6) + this.rng.gaussian(0, 0.7),
      menopauseAge: 50.8 + this.rng.gaussian(0, 2.4),
      adultHeightTargetCm:
        (this.genetics.sex === 'XX' ? 164.5 : 177.5) *
        (1 + this.genetics.heightPotentialBias + this.rng.gaussian(0, 0.032)),
      frailtyNoise: clamp(1 + this.rng.gaussian(0, 0.06), 0.85, 1.18)
    };

    this.resetState();
  }

  resetState() {
    this.ageYears = CONCEPTION_AGE_YEARS;
    this.alive = true;
    this.causeOfDeath = null;
    this.deathDetails = null;
    this.deathAgeYears = null;

    // Cellular & molecular hallmarks
    this.cellular = {
      cellCount: 1,
      telomereKb: this.genetics.telomereStartKb,
      epigeneticAge: 0,
      senescentBurden: 0.0,       // % of somatic cells (0–30%)
      inflammation: 4.0,          // Systemic IL-6 / hs-CRP proxy (0–100)
      mitochondrialEfficiency: 96, // % ATP synthesis efficiency
      stemCellPool: 100,          // % regenerative reserve
      dnaRepairCapacity: clamp(92 * this.genetics.dnaRepairEfficiency, 65, 100),
      somaticMutationLoad: 0.0,   // Cumulative coding/non-coding mutations per diploid cell
      autophagyIndex: 94          // Proteostasis & cellular clearance (0–100)
    };

    // 7 organ system reserves (0–100%; during prenatal phase represents organogenesis maturation)
    this.organs = {
      cardiovascular: 0,
      nervous: 0,
      respiratory: 0,
      musculoskeletal: 0,
      immune: 0,
      endocrine: 0,
      renalHepatic: 0
    };

    // Accumulated irreversible structural damage / scarring per organ
    this.organDamage = {
      cardiovascular: 0,
      nervous: 0,
      respiratory: 0,
      musculoskeletal: 0,
      immune: 0,
      endocrine: 0,
      renalHepatic: 0
    };

    // Somatic morphometrics
    this.body = {
      heightCm: 0.014,     // ~140 µm zygote
      weightKg: 1.5e-9,
      bmi: 0,
      brainMassG: 0,
      synapticDensity: 0,  // % of young-adult baseline (peaks ~150% in infancy)
      leanMusclePct: 0,
      bodyFatPct: 0,
      bmdTScore: 0.0
    };

    // Endocrine axes (0–100 normalized indices)
    this.endocrine = {
      sexHormones: 2,
      igf1: 35,
      cortisol: 18,
      insulinSensitivity: 95,
      hba1c: 4.9
    };

    // Live clinical vitals
    this.vitals = {
      heartRateBpm: 0,
      systolicBp: 0,
      diastolicBp: 0,
      respiratoryRate: 0,
      spo2: 65,
      vo2Max: 0,
      egfr: 0,
      bmrKcal: 0,
      cardiacOutputLMin: 0,
      rhythm: 'none' // none | fetal | sinus | tachy | arrhythmic | agonal | asystole
    };

    // Active chronic diagnoses & medical history
    this.conditions = new Set();
    this.triggeredMilestones = new Set();
    this.events = [];
    this.history = [];
    this.lastHistoryAge = -999;

    // Record conception event and initial snapshot
    this._checkMilestones();
    this._updateDerivedPhysiology(0);
    this._recordHistory(true);
  }

  /**
   * Update live lifestyle/intervention sliders mid-simulation.
   */
  setLifestyle(patch) {
    this.lifestyle = {
      ...this.lifestyle,
      ...patch
    };
  }

  /**
   * Advance the biological simulation by `dtYears` (positive float).
   * Large steps are automatically sub-stepped to keep differential updates stable.
   */
  step(dtYears) {
    if (!this.alive || !Number.isFinite(dtYears) || dtYears <= 0) return this.getSnapshot();

    let remaining = dtYears;

    while (remaining > 0 && this.alive) {
      const maxSubStep = this.ageYears < 0 ? Math.min(1 / DAYS_PER_YEAR, -this.ageYears) : 1 / 24;
      const dt = Math.min(remaining, maxSubStep);
      this._integrateStep(dt);
      remaining -= dt;
    }

    return this.getSnapshot();
  }

  /**
   * Run to completion (death) or an optional target age.
   */
  runUntil(targetAgeYears = 130) {
    while (this.alive && this.ageYears < targetAgeYears) {
      const dt = this.ageYears < 0 ? 2 / DAYS_PER_YEAR : 1 / 12;
      this.step(Math.min(dt, targetAgeYears - this.ageYears));
    }
    return this.getSnapshot();
  }

  _integrateStep(dt) {
    const prevAge = this.ageYears;
    this.ageYears += dt;

    // Ensure exact crossing of birth (t = 0) so birth transition is crisp
    if (prevAge < 0 && this.ageYears >= 0) {
      this.ageYears = 0;
    }

    if (this.ageYears < 0) {
      this._stepPrenatal(dt);
    } else {
      this._stepPostnatal(dt);
    }

    this._checkMilestones();
    this._updateDerivedPhysiology(dt);

    if (this.alive) {
      this._evaluateStochasticEvents(dt);
      this._evaluateMortality(dt);
    }

    // Record history periodically (finer prenatally, ~every 0.5 yr postnatally)
    const minInterval = this.ageYears < 0 ? 7 / DAYS_PER_YEAR : this.ageYears < 2 ? 0.15 : 0.5;
    if (!this.alive || this.ageYears - this.lastHistoryAge >= minInterval || (prevAge < 0 && this.ageYears === 0)) {
      this._recordHistory(false);
    }
  }

  _stepPrenatal(dt) {
    const gestDays = clamp((this.ageYears - CONCEPTION_AGE_YEARS) * DAYS_PER_YEAR, 0, GESTATION_DAYS);
    const gestWeeks = gestDays / 7;
    const progress = gestDays / GESTATION_DAYS; // 0 → 1

    const L = this.lifestyle;
    // Maternal environment quality (nutrition, toxins, stress) affects intrauterine development
    const maternalHealth = clamp(
      0.78 + 0.24 * L.nutrition - 0.32 * L.toxinExposure - 0.14 * L.stressLoad + 0.10 * L.medicalAccess,
      0.45,
      1.04
    );

    // Cell count exponential cleavage → fetal proliferation (1 → ~2.5e12 at birth)
    // Early cleavage ~1 division/day up to day 14, then sigmoid log10 growth to 12.4
    let log10Cells;
    if (gestDays <= 14) {
      log10Cells = Math.min(4.2, gestDays * 0.30);
    } else {
      const f = (gestDays - 14) / (GESTATION_DAYS - 14);
      log10Cells = 4.2 + 8.2 * Math.pow(f, 0.55);
    }
    this.cellular.cellCount = Math.pow(10, log10Cells);

    // Telomerase is active during embryogenesis, preserving telomere length until late gestation
    const lateFetalTrim = smoothstep(24, 40, gestWeeks) * 0.25;
    this.cellular.telomereKb = clamp(
      this.genetics.telomereStartKb - lateFetalTrim - (1 - maternalHealth) * 0.35 * progress,
      7.5,
      15.0
    );
    this.cellular.epigeneticAge = 0;
    this.cellular.senescentBurden = 0.05 * progress;
    this.cellular.inflammation = clamp(4 + (1 - maternalHealth) * 18, 3, 35);
    this.cellular.mitochondrialEfficiency = clamp(94 + 4 * maternalHealth, 80, 100);
    this.cellular.stemCellPool = 100;
    this.cellular.somaticMutationLoad += dt * (4 + 12 * L.toxinExposure) / this.genetics.dnaRepairEfficiency;

    // Organogenesis maturation schedules (realistic gestational onset weeks)
    // Heart tube starts week 3, matures rapidly
    this.organs.cardiovascular = clamp(
      smoothstep(2.8, 36, gestWeeks) * 96 * clamp(maternalHealth, 0.72, 1.04) - this.organDamage.cardiovascular,
      0,
      100
    );
    // Neural tube week 3, rapid cortical expansion through week 40
    this.organs.nervous = clamp(
      smoothstep(3.0, 39, gestWeeks) * 94 * clamp(maternalHealth, 0.70, 1.04) - this.organDamage.nervous,
      0,
      100
    );
    // Lungs bud week 4, but functional alveolar/surfactant maturity surges weeks 24–38!
    this.organs.respiratory = clamp(
      (smoothstep(4, 24, gestWeeks) * 30 + smoothstep(22, 38.5, gestWeeks) * 66) *
        clamp(maternalHealth, 0.72, 1.04) -
        this.organDamage.respiratory,
      0,
      100
    );
    // Musculoskeletal somites week 4 → ossification
    this.organs.musculoskeletal = clamp(
      smoothstep(4, 38, gestWeeks) * 92 * clamp(maternalHealth, 0.74, 1.03) - this.organDamage.musculoskeletal,
      0,
      100
    );
    // Immune: hematopoietic stem cells + maternal IgG transfer in 3rd trimester
    this.organs.immune = clamp(
      (smoothstep(6, 26, gestWeeks) * 45 + smoothstep(26, 40, gestWeeks) * 45) *
        clamp(maternalHealth, 0.75, 1.04) -
        this.organDamage.immune,
      0,
      100
    );
    // Endocrine: thyroid/pancreas/adrenal axis weeks 7–34
    this.organs.endocrine = clamp(
      smoothstep(6, 35, gestWeeks) * 94 * clamp(maternalHealth, 0.75, 1.03) - this.organDamage.endocrine,
      0,
      100
    );
    // Renal/Hepatic: fetal liver hematopoiesis & metanephric nephrogenesis weeks 5–36
    this.organs.renalHepatic = clamp(
      smoothstep(5, 36, gestWeeks) * 93 * clamp(maternalHealth, 0.75, 1.03) - this.organDamage.renalHepatic,
      0,
      100
    );

    // Fetal growth curves (cm & kg)
    const lengthScale = lerp(0.88, 1.04, clamp(maternalHealth, 0, 1));
    if (gestWeeks < 2) {
      this.body.heightCm = lerp(0.014, 0.025, gestWeeks / 2);
      this.body.weightKg = lerp(1.5e-9, 1e-6, gestWeeks / 2);
    } else if (gestWeeks < 8) {
      const f = (gestWeeks - 2) / 6;
      this.body.heightCm = lerp(0.025, 3.0, Math.pow(f, 1.7));
      this.body.weightKg = lerp(1e-6, 0.0025, Math.pow(f, 2.5));
    } else {
      const f = (gestWeeks - 8) / 32;
      this.body.heightCm = (3.0 + 47.0 * Math.pow(f, 1.08)) * lengthScale;
      this.body.weightKg = (0.0025 + 3.42 * Math.pow(f, 2.75)) * lengthScale;
    }

    this.body.brainMassG = 355 * Math.pow(smoothstep(3, 40, gestWeeks), 2.1) * lengthScale;
    this.body.synapticDensity = 35 * smoothstep(12, 40, gestWeeks);
  }

  _stepPostnatal(dt) {
    const age = this.ageYears;
    const L = this.lifestyle;
    const G = this.genetics;

    // Composite lifestyle protective vs damaging forces
    const healthyBehavior = clamp(
      0.30 * L.nutrition + 0.30 * L.exercise + 0.20 * L.sleepQuality + 0.20 * (1 - L.stressLoad),
      0,
      1
    );
    const damagePressure = clamp(
      0.42 * L.toxinExposure + 0.26 * L.stressLoad + 0.18 * (1 - L.nutrition) + 0.14 * (1 - L.sleepQuality),
      0,
      1
    );
    // Experimental geroprotectors activate strongly after age 35
    const geroActive = age > 32 ? L.geroprotectors * smoothstep(32, 45, age) : 0;

    // 1. ENDOCRINE AXES
    const pub = this.individual.pubertyAge;
    const pubRise = smoothstep(pub - 1.5, pub + 4.5, age);
    let sexHormoneDecline = 1.0;
    if (G.sex === 'XX') {
      // Menopause rapid decline centered around individual menopauseAge (~51)
      sexHormoneDecline = 1 - 0.84 * smoothstep(this.individual.menopauseAge - 3.5, this.individual.menopauseAge + 3.5, age);
    } else {
      // Gradual andropause decline (~0.9%/yr after 35)
      sexHormoneDecline = age > 35 ? clamp(1 - (age - 35) * 0.0085, 0.32, 1.0) : 1.0;
    }
    this.endocrine.sexHormones = clamp(
      (5 + 90 * pubRise * sexHormoneDecline) * (0.85 + 0.15 * healthyBehavior),
      3,
      100
    );

    // IGF-1 peaks in adolescence, steadily declines thereafter
    const igfGrowth = 42 + 54 * Math.exp(-Math.pow((age - (pub + 2)) / 7.5, 2));
    const igfAgeFactor = age > 22 ? Math.exp(-(age - 22) * 0.017) : 1.0;
    this.endocrine.igf1 = clamp(igfGrowth * igfAgeFactor * (0.85 + 0.15 * L.nutrition), 12, 100);

    // Cortisol / allostatic load
    const targetCortisol = clamp(
      18 + 52 * L.stressLoad + 16 * (1 - L.sleepQuality) + Math.max(0, age - 55) * 0.32 + (this.conditions.size * 3.5),
      10,
      98
    );
    this.endocrine.cortisol = lerp(this.endocrine.cortisol, targetCortisol, clamp(dt * 1.5, 0, 1));

    // Insulin sensitivity & HbA1c
    const diabetesPenalty = this.conditions.has('type2_diabetes') ? 32 : 0;
    const targetInsulinSens = clamp(
      98 * G.metabolicResilience -
        Math.max(0, age - 30) * 0.36 -
        (1 - L.exercise) * 18 -
        (1 - L.nutrition) * 20 -
        L.stressLoad * 8 -
        diabetesPenalty +
        geroActive * 10,
      18,
      100
    );
    this.endocrine.insulinSensitivity = lerp(this.endocrine.insulinSensitivity, targetInsulinSens, clamp(dt * 0.8, 0, 1));
    this.endocrine.hba1c = clamp(4.85 + (100 - this.endocrine.insulinSensitivity) * 0.042, 4.5, 11.5);

    // 2. CELLULAR & MOLECULAR HALLMARKS OF AGING
    const adultExposureFactor = 0.25 + 0.75 * smoothstep(14, 32, age);
    const effectiveToxin = L.toxinExposure * adultExposureFactor;
    const agingDrive = clamp(
      (1 / G.longevityFactor) * (1.14 - 0.28 * healthyBehavior + 0.32 * damagePressure) * (1 - 0.20 * geroActive),
      0.56,
      1.48
    );

    // Telomere attrition (~32–65 bp/yr, slightly faster in early childhood growth & inflamed aging)
    const growthDivisionWear = age < 16 ? 0.014 : 0;
    const inflammWear = (this.cellular.inflammation / 100) * 0.028;
    const telomereLossRate = (0.034 + growthDivisionWear + inflammWear) * agingDrive;
    this.cellular.telomereKb = clamp(
      this.cellular.telomereKb - telomereLossRate * dt + geroActive * 0.008 * dt,
      3.8,
      15.0
    );

    // DNA repair capacity declines with age & oxidative load
    const targetRepair = clamp(
      95 * G.dnaRepairEfficiency - Math.max(0, age - 25) * 0.45 * agingDrive + geroActive * 8,
      20,
      100
    );
    this.cellular.dnaRepairCapacity = lerp(this.cellular.dnaRepairCapacity, targetRepair, clamp(dt * 0.5, 0, 1));

    // Somatic mutation accumulation (~30 mutations/cell/yr baseline, higher with toxins)
    const mutationRate =
      (26 + 38 * effectiveToxin + 12 * (this.cellular.inflammation / 100)) *
      (100 / Math.max(25, this.cellular.dnaRepairCapacity));
    this.cellular.somaticMutationLoad += mutationRate * dt;

    // Senescent cell accumulation & SASP feedback loop
    const hayflickStress = this.cellular.telomereKb < 6.0 ? (6.0 - this.cellular.telomereKb) * 0.12 : 0;
    const immuneClearance = (this.organs.immune / 100) * 0.45 + geroActive * 0.42;
    const senescentCreation =
      (age > 24 ? 0.016 * Math.exp((age - 24) * 0.050) : 0.003) * agingDrive + hayflickStress;
    const senescentDelta = senescentCreation - this.cellular.senescentBurden * immuneClearance * 0.18;
    this.cellular.senescentBurden = clamp(this.cellular.senescentBurden + senescentDelta * dt, 0.05, 32.0);

    // Autophagy / proteostasis
    const targetAutophagy = clamp(
      96 - Math.max(0, age - 22) * 0.58 * agingDrive + L.exercise * 7 + L.nutrition * 6 + geroActive * 14,
      18,
      100
    );
    this.cellular.autophagyIndex = lerp(this.cellular.autophagyIndex, targetAutophagy, clamp(dt * 0.6, 0, 1));

    // Systemic chronic inflammation ("inflammaging" via SASP + toxins + stress)
    const targetInflammation = clamp(
      6 +
        this.cellular.senescentBurden * 2.3 +
        effectiveToxin * 18 +
        L.stressLoad * 12 +
        (1 - L.nutrition) * 8 -
        L.exercise * 7 -
        geroActive * 10 +
        (this.conditions.has('atherosclerosis') ? 7 : 0) +
        (this.conditions.has('malignancy') ? 14 : 0),
      3,
      98
    );
    this.cellular.inflammation = lerp(this.cellular.inflammation, targetInflammation, clamp(dt * 1.1, 0, 1));

    // Mitochondrial efficiency
    const targetMito = clamp(
      99 -
        Math.max(0, age - 25) * 0.52 * agingDrive -
        this.cellular.inflammation * 0.16 +
        L.exercise * 8 +
        geroActive * 8,
      20,
      100
    );
    this.cellular.mitochondrialEfficiency = lerp(this.cellular.mitochondrialEfficiency, targetMito, clamp(dt * 0.6, 0, 1));

    // Stem cell regenerative pool
    const stemDepletion = (0.40 + 0.014 * this.cellular.inflammation + 0.055 * this.cellular.senescentBurden) * agingDrive;
    this.cellular.stemCellPool = clamp(
      this.cellular.stemCellPool - stemDepletion * dt + geroActive * 0.18 * dt,
      8,
      100
    );

    // Epigenetic / Biological Age (DNAm clock)
    const bioRate = age < 18
      ? 1.0 // developmental clock closely tracks chronological growth
      : clamp(
          (0.95 + 0.24 * damagePressure - 0.18 * healthyBehavior + (this.cellular.inflammation - 15) * 0.0045) /
            Math.pow(G.longevityFactor, 0.65) *
            (1 - 0.16 * geroActive),
          0.66,
          1.42
        );
    this.cellular.epigeneticAge += dt * bioRate;

    // 3. SOMATIC GROWTH & MORPHOMETRICS
    this._updatePostnatalBody(age, L, G);

    // Cell count scales with lean body mass (~3.7e13 at 70 kg adult, slightly declining in late senescence)
    const senescentCellLoss = age > 65 ? 1 - 0.12 * smoothstep(65, 105, age) : 1;
    this.cellular.cellCount = clamp(
      2.5e12 + (this.body.weightKg / 70) * 3.48e13 * senescentCellLoss,
      2.2e12,
      5.5e13
    );

    // 4. COUPLED 7-ORGAN RESERVE DYNAMICS
    this._updatePostnatalOrgans(dt, age, L, G, agingDrive, geroActive);
  }

  _updatePostnatalBody(age, L, G) {
    const pub = this.individual.pubertyAge;
    const nutritionFactor = lerp(0.93, 1.02, L.nutrition);
    const adultTarget = this.individual.adultHeightTargetCm * nutritionFactor;

    // Height curve: 50 cm at birth → rapid infancy → childhood linear → puberty logistic → adult → late kyphosis
    let height;
    if (age <= 2) {
      height = 50 + 37 * Math.pow(age / 2, 0.72);
    } else if (age <= 20) {
      const baseChild = 87 + (adultTarget - 87) * (0.52 * smoothstep(2, 13.5, age) + 0.48 * smoothstep(pub - 1.5, pub + 5.0, age));
      height = baseChild;
    } else {
      const kyphosisLoss = age > 50 ? (age - 50) * 0.10 + Math.pow(Math.max(0, age - 72), 1.45) * 0.04 : 0;
      height = adultTarget - kyphosisLoss;
    }
    this.body.heightCm = clamp(height, 45, 220);

    // Body composition: lean muscle & fat %
    const sexMuscleBonus = G.sex === 'XY' ? 7 : 0;
    const muscleMaturation = smoothstep(0, 22, age);
    const sarcopenia = age > 35 ? Math.pow((age - 35) / 55, 1.45) * (16 - 6 * L.exercise) : 0;
    this.body.leanMusclePct = clamp(
      26 + (14 + sexMuscleBonus) * muscleMaturation + 6 * L.exercise - sarcopenia,
      18,
      54
    );

    const idealFat = G.sex === 'XX' ? 24 : 16;
    const dietFatShift = (0.65 - L.nutrition) * 14 + (0.5 - L.exercise) * 10;
    const frailtyWeightLoss = age > 82 ? (age - 82) * 0.25 : 0;
    this.body.bodyFatPct = clamp(
      (age < 1 ? 15 + 7 * age : idealFat + dietFatShift + smoothstep(25, 60, age) * 4) - frailtyWeightLoss,
      8,
      44
    );

    // Weight from height & body composition
    const heightM = this.body.heightCm / 100;
    if (age < 1.5) {
      this.body.weightKg = (3.4 + 7.2 * Math.pow(age / 1.5, 0.75)) * nutritionFactor;
    } else {
      const targetBmi = clamp(
        15.2 +
          6.8 * smoothstep(2, 22, age) +
          (this.body.bodyFatPct - idealFat) * 0.28 +
          (this.body.leanMusclePct - 35) * 0.12 -
          (age > 78 ? (age - 78) * 0.12 : 0),
        13.5,
        36.0
      );
      this.body.weightKg = clamp(targetBmi * heightM * heightM, 3.0, 145);
    }
    this.body.bmi = this.body.weightKg / (heightM * heightM);

    // Brain mass (g): 355g birth → 1120g at 2y → ~1380g peak at 20y → gradual atrophy after 50
    const peakBrain = G.sex === 'XY' ? 1400 : 1280;
    const brainGrowth = 355 + (peakBrain - 355) * (0.72 * smoothstep(0, 3.5, age) + 0.28 * smoothstep(3.5, 20, age));
    const brainAtrophy =
      age > 45
        ? Math.pow((age - 45) / 50, 1.55) * 195 * (1.25 - 0.25 * G.neuroResilience) +
          (this.conditions.has('neurodegeneration') ? 95 : 0)
        : 0;
    this.body.brainMassG = clamp(brainGrowth - brainAtrophy, 320, 1550);

    // Synaptic density (% of adult baseline): explosive rise to 150% at age 2–3, prunes to 100% by 18, declines in senescence
    if (age < 3) {
      this.body.synapticDensity = lerp(35, 150, smoothstep(0, 2.5, age));
    } else if (age < 20) {
      this.body.synapticDensity = lerp(150, 100, smoothstep(3, 19, age));
    } else {
      this.body.synapticDensity = clamp(
        100 - Math.max(0, age - 40) * 0.42 - this.organDamage.nervous * 0.5,
        28,
        105
      );
    }

    // Bone mineral density T-score
    const bmdPeak = 0.2 + 0.55 * L.exercise + 0.35 * L.nutrition;
    const postMenopauseAccel =
      G.sex === 'XX' && age > this.individual.menopauseAge
        ? (age - this.individual.menopauseAge) * 0.055
        : 0;
    const ageBmdLoss = age > 32 ? (age - 32) * (0.032 - 0.012 * L.exercise) + postMenopauseAccel : 0;
    this.body.bmdTScore =
      age < 22
        ? lerp(-1.2, bmdPeak, smoothstep(0, 22, age))
        : clamp(bmdPeak - ageBmdLoss - this.organDamage.musculoskeletal * 0.03, -4.2, 2.0);
  }

  _updatePostnatalOrgans(dt, age, L, G, agingDrive, geroActive) {
    const bioAge = this.cellular.epigeneticAge;
    const inflamm = this.cellular.inflammation;
    const mito = this.cellular.mitochondrialEfficiency;
    const stem = this.cellular.stemCellPool;
    const sen = this.cellular.senescentBurden;

    // Common senescence drag accelerating nonlinearly after bioAge 55
    const lateSenescence = bioAge > 45 ? Math.pow((bioAge - 45) / 48, 1.85) * 34 * agingDrive : 0;
    const cellularPenalty = (100 - mito) * 0.22 + inflamm * 0.16 + sen * 0.72;

    // Tissue repair factor partially heals acute organDamage when stem cells & sleep are high
    const repairRate = (stem / 100) * (0.4 + 0.6 * L.sleepQuality) * (0.6 + 0.4 * L.medicalAccess) * (1 + 0.4 * geroActive);
    for (const key of Object.keys(this.organDamage)) {
      if (this.organDamage[key] > 0) {
        // Only a portion of damage is reversible; chronic scarring persists via asymptotic floor
        this.organDamage[key] = Math.max(0, this.organDamage[key] - repairRate * 0.35 * dt);
      }
    }

    const targets = {};

    const adultExposureFactor = 0.20 + 0.80 * smoothstep(14, 34, age);
    const effectiveToxin = L.toxinExposure * adultExposureFactor;

    // 1. Cardiovascular reserve
    const cardioPeak = clamp(96 + 4 * L.exercise + 4 * (G.cardioResilience - 1) * 3, 86, 100);
    const cardioAgeLoss =
      (bioAge > 28 ? (bioAge - 28) * 0.42 * agingDrive : 0) +
      lateSenescence * (1.12 / G.cardioResilience) +
      effectiveToxin * 13 +
      (1 - L.exercise) * 9 +
      (1 - L.nutrition) * 6 +
      (this.conditions.has('hypertension') ? 6 : 0) +
      (this.conditions.has('atherosclerosis') ? 9 : 0);
    targets.cardiovascular = clamp(cardioPeak - cardioAgeLoss - cellularPenalty * 0.40 - this.organDamage.cardiovascular, 0, 100);

    // 2. Nervous system & brain reserve
    const neuroMaturation = age < 18 ? lerp(88, 99, smoothstep(0, 18, age)) : 99;
    const neuroAgeLoss =
      (bioAge > 35 ? (bioAge - 35) * 0.35 * agingDrive : 0) +
      lateSenescence * (1.02 / G.neuroResilience) +
      (1 - L.sleepQuality) * 9 +
      L.stressLoad * 7 +
      effectiveToxin * 7 +
      (this.conditions.has('neurodegeneration') ? 20 : 0);
    targets.nervous = clamp(neuroMaturation - neuroAgeLoss - cellularPenalty * 0.36 - this.organDamage.nervous, 0, 100);

    // 3. Respiratory reserve (FEV1 / alveolar gas exchange)
    const respPeak = clamp(96 + 4 * L.exercise, 88, 100);
    const respAgeLoss =
      (bioAge > 26 ? (bioAge - 26) * 0.46 * agingDrive : 0) +
      lateSenescence * 0.96 +
      effectiveToxin * 18 + // Smoking/air pollution hits lungs hardest in adulthood
      (1 - L.exercise) * 7;
    targets.respiratory = clamp(respPeak - respAgeLoss - cellularPenalty * 0.34 - this.organDamage.respiratory, 0, 100);

    // 4. Musculoskeletal reserve
    const mskMaturation = age < 22 ? lerp(84, 98, smoothstep(0, 22, age)) : 98;
    const mskAgeLoss =
      (bioAge > 32 ? (bioAge - 32) * 0.52 * agingDrive : 0) +
      lateSenescence * 1.02 +
      (1 - L.exercise) * 15 +
      (1 - L.nutrition) * 9 +
      (this.body.bmdTScore < -2.0 ? (-2.0 - this.body.bmdTScore) * 7 : 0);
    targets.musculoskeletal = clamp(mskMaturation - mskAgeLoss - cellularPenalty * 0.34 - this.organDamage.musculoskeletal, 0, 100);

    // 5. Immune system (peaks in childhood/young adulthood, thymic involution + immunosenescence)
    const immuneMaturation = age < 10 ? lerp(76, 98, smoothstep(0, 10, age)) : 98;
    const thymicInvolution = age > 18 ? (age - 18) * 0.40 * (1 / G.immuneResilience) : 0;
    const immuneAgeLoss =
      thymicInvolution +
      lateSenescence * 1.08 +
      L.stressLoad * 9 +
      (1 - L.sleepQuality) * 8 +
      effectiveToxin * 8;
    targets.immune = clamp(immuneMaturation - immuneAgeLoss - cellularPenalty * 0.40 - this.organDamage.immune, 0, 100);

    // 6. Endocrine & metabolic reserve
    const endoAgeLoss =
      (bioAge > 32 ? (bioAge - 32) * 0.42 * agingDrive : 0) +
      lateSenescence * 0.88 +
      (100 - this.endocrine.insulinSensitivity) * 0.30 +
      (this.endocrine.cortisol - 20) * 0.14;
    targets.endocrine = clamp(98 - endoAgeLoss - cellularPenalty * 0.28 - this.organDamage.endocrine, 0, 100);

    // 7. Renal & hepatic reserve (eGFR & detoxification)
    const renalMaturation = age < 4 ? lerp(78, 98, smoothstep(0, 4, age)) : 98;
    const renalAgeLoss =
      (bioAge > 34 ? (bioAge - 34) * 0.50 * agingDrive : 0) +
      lateSenescence * 1.00 +
      effectiveToxin * 12 +
      (this.conditions.has('hypertension') ? 7 : 0) +
      (this.conditions.has('type2_diabetes') ? 9 : 0);
    targets.renalHepatic = clamp(renalMaturation - renalAgeLoss - cellularPenalty * 0.34 - this.organDamage.renalHepatic, 0, 100);

    // Smooth relaxation toward physiological targets so sudden lifestyle changes evolve realistically
    const relax = clamp(dt * 1.25, 0, 1);
    for (const key of Object.keys(this.organs)) {
      this.organs[key] = clamp(lerp(this.organs[key], targets[key], relax), 0, 100);
    }
  }

  _updateDerivedPhysiology(dt) {
    if (!this.alive) {
      this.vitals.heartRateBpm = 0;
      this.vitals.systolicBp = 0;
      this.vitals.diastolicBp = 0;
      this.vitals.respiratoryRate = 0;
      this.vitals.spo2 = 0;
      this.vitals.cardiacOutputLMin = 0;
      this.vitals.rhythm = 'asystole';
      return;
    }

    const age = this.ageYears;
    const L = this.lifestyle;

    if (age < 0) {
      const gestWeeks = clamp((age - CONCEPTION_AGE_YEARS) * DAYS_PER_YEAR / 7, 0, 40);
      if (gestWeeks < 3.1) {
        this.vitals.heartRateBpm = 0;
        this.vitals.rhythm = 'none';
      } else if (gestWeeks < 9.5) {
        this.vitals.heartRateBpm = Math.round(lerp(105, 174, smoothstep(3.1, 9.5, gestWeeks)));
        this.vitals.rhythm = 'fetal';
      } else {
        this.vitals.heartRateBpm = Math.round(lerp(174, 140, smoothstep(9.5, 40, gestWeeks)));
        this.vitals.rhythm = 'fetal';
      }
      this.vitals.systolicBp = Math.round(lerp(0, 65, smoothstep(4, 40, gestWeeks)));
      this.vitals.diastolicBp = Math.round(lerp(0, 40, smoothstep(4, 40, gestWeeks)));
      this.vitals.respiratoryRate = 0; // Fluid-filled lungs, placental gas exchange
      this.vitals.spo2 = Math.round(lerp(55, 68, smoothstep(8, 40, gestWeeks))); // Umbilical venous SpO2
      this.vitals.vo2Max = 0;
      this.vitals.egfr = Math.round(lerp(0, 32, smoothstep(12, 40, gestWeeks)));
      this.vitals.bmrKcal = Math.round(this.body.weightKg * 55);
      this.vitals.cardiacOutputLMin = Number((this.body.weightKg * 0.25).toFixed(2));
      return;
    }

    // Postnatal clinical vitals
    const cardio = this.organs.cardiovascular;
    const resp = this.organs.respiratory;
    const renal = this.organs.renalHepatic;

    // Heart rate: 138 newborn → 95 child → 64 adult (athletic ~52, stressed/failing higher)
    let baseHr;
    if (age < 1) baseHr = lerp(138, 118, age);
    else if (age < 14) baseHr = lerp(118, 72, smoothstep(1, 14, age));
    else baseHr = 70 - L.exercise * 15 + L.stressLoad * 10 + Math.max(0, 70 - cardio) * 0.42;

    this.vitals.heartRateBpm = Math.round(clamp(baseHr, 44, 175));

    // Blood pressure: rises with age-driven arterial stiffening & low cardio reserve
    const arterialStiffness = Math.max(0, age - 30) * 0.48 + Math.max(0, 85 - cardio) * 0.46 + (this.conditions.has('hypertension') ? 14 : 0);
    const baseSys = age < 16 ? lerp(68, 112, smoothstep(0, 16, age)) : 114 + arterialStiffness - L.exercise * 7 - L.medicalAccess * (this.conditions.has('hypertension') ? 10 : 0);
    const baseDia = age < 16 ? lerp(42, 70, smoothstep(0, 16, age)) : 72 + arterialStiffness * 0.36 - Math.max(0, age - 65) * 0.22; // Widening pulse pressure in elderly
    this.vitals.systolicBp = Math.round(clamp(baseSys, 58, 195));
    this.vitals.diastolicBp = Math.round(clamp(baseDia, 36, 115));

    // Respiratory rate & SpO2
    const baseRr = age < 1 ? lerp(42, 30, age) : age < 14 ? lerp(30, 15, smoothstep(1, 14, age)) : 14.5 + Math.max(0, 75 - resp) * 0.22;
    this.vitals.respiratoryRate = Math.round(clamp(baseRr, 10, 48));
    this.vitals.spo2 = Number(clamp(99.2 - Math.pow(Math.max(0, 75 - resp) / 75, 1.65) * 28 - Math.max(0, 40 - cardio) * 0.18, 65, 99.8).toFixed(1));

    // VO2 max (mL/kg/min)
    const sexVo2 = this.genetics.sex === 'XY' ? 46 : 39;
    const peakVo2 = sexVo2 + L.exercise * 18;
    const vo2Scale = age < 18 ? lerp(0.6, 1.0, smoothstep(0, 18, age)) : clamp((cardio * 0.55 + resp * 0.45) / 100, 0.18, 1.05);
    this.vitals.vo2Max = Number(clamp(peakVo2 * vo2Scale, 8, 76).toFixed(1));

    // Renal eGFR (mL/min/1.73m²)
    const maxGfr = age < 2 ? lerp(35, 110, smoothstep(0, 2, age)) : 122;
    this.vitals.egfr = Math.round(clamp(maxGfr * (renal / 98), 8, 130));

    // BMR (Mifflin-St Jeor approximation scaled by mitochondrial efficiency)
    const sexOffset = this.genetics.sex === 'XY' ? 5 : -161;
    const rawBmr = 10 * this.body.weightKg + 6.25 * this.body.heightCm - 5 * age + sexOffset;
    this.vitals.bmrKcal = Math.round(clamp(rawBmr * (0.85 + 0.15 * this.cellular.mitochondrialEfficiency / 100), 220, 3200));

    // Cardiac output (L/min)
    const baseCO = age < 16 ? lerp(0.8, 5.2, smoothstep(0, 16, age)) : 5.4 * (0.55 + 0.45 * cardio / 100);
    this.vitals.cardiacOutputLMin = Number(clamp(baseCO, 0.5, 7.2).toFixed(2));

    // Cardiac rhythm status
    if (cardio < 25 || this.vitals.spo2 < 82) {
      this.vitals.rhythm = 'agonal';
    } else if (cardio < 52 || age > 78) {
      this.vitals.rhythm = 'arrhythmic';
    } else if (this.vitals.heartRateBpm > 105) {
      this.vitals.rhythm = 'tachy';
    } else {
      this.vitals.rhythm = 'sinus';
    }
  }

  _checkMilestones() {
    for (const m of BIOLOGICAL_MILESTONES) {
      let triggerAge = m.age;
      if (m.id === 'puberty_onset') triggerAge = this.individual.pubertyAge;
      if (m.id === 'gonadal_transition') triggerAge = this.genetics.sex === 'XX' ? this.individual.menopauseAge : 55;

      if (!this.triggeredMilestones.has(m.id) && this.ageYears >= triggerAge) {
        this.triggeredMilestones.add(m.id);
        let title = m.title;
        let detail = m.detail;
        if (m.id === 'gonadal_transition') {
          title = this.genetics.sex === 'XX' ? 'Menopause Transition' : 'Gradual Andropause Shift';
          detail =
            this.genetics.sex === 'XX'
              ? 'Ovarian follicular depletion causes sharp estradiol drop, shifting cardiovascular & bone remodeling trajectories.'
              : 'Progressive decline in bioavailable testosterone and Leydig cell output subtly reduces anabolic drive.';
        }
        this._logEvent('milestone', title, detail);
      }
    }
  }

  _evaluateStochasticEvents(dt) {
    const age = this.ageYears;
    const L = this.lifestyle;
    const G = this.genetics;

    // 1. Prenatal teratogenic/placental stress event (rare unless maternal stress & toxins are extreme)
    if (age < -0.1) {
      const risk = Math.max(0, L.toxinExposure - 0.55) * 0.25 + Math.max(0, L.stressLoad - 0.7) * 0.12;
      if (risk > 0 && this.rng.chance(risk * dt)) {
        this.organDamage.cardiovascular += 4;
        this.organDamage.respiratory += 5;
        this._logEvent('clinical', 'Intrauterine Hypoxic Stress', 'Elevated maternal toxins/cortisol transiently impaired placental perfusion.');
      }
      return;
    }

    if (age <= 0) return;

    // 2. Childhood immune priming infection
    if (age > 0.8 && age < 12 && !this.conditions.has('immune_primed')) {
      if (this.rng.chance(0.28 * dt)) {
        this.conditions.add('immune_primed');
        this._logEvent('clinical', 'Pediatric Viral Immune Priming', 'Acute respiratory viral encounter cleared cleanly, diversifying memory B/T-cell repertoire.');
      }
    }

    // 3. Hypertension onset
    if (age > 30 && !this.conditions.has('hypertension')) {
      const bpExcess = Math.max(0, this.vitals.systolicBp - 134) / 30;
      const hazard = (0.008 + 0.055 * bpExcess + 0.02 * L.stressLoad + 0.02 * (1 - L.nutrition)) / G.cardioResilience;
      if (this.rng.chance(hazard * dt)) {
        this.conditions.add('hypertension');
        this._logEvent('clinical', 'Essential Hypertension Onset', `Sustained arterial stiffening (${this.vitals.systolicBp}/${this.vitals.diastolicBp} mmHg) increases cardiac and renal workload.`);
      }
    }

    // 4. Type 2 Diabetes / Insulin Resistance
    if (age > 28 && !this.conditions.has('type2_diabetes')) {
      const metabRisk = Math.max(0, this.endocrine.hba1c - 5.9) * 0.045 + (1 - L.nutrition) * 0.015 + (1 - L.exercise) * 0.015;
      if (metabRisk > 0.012 && this.rng.chance((metabRisk / G.metabolicResilience) * dt)) {
        this.conditions.add('type2_diabetes');
        this.organDamage.endocrine += 6;
        this._logEvent('clinical', 'Insulin Resistance / Type 2 Diabetes', `Elevated HbA1c (${this.endocrine.hba1c.toFixed(1)}%) accelerates microvascular glycation.`);
      }
    }

    // 5. Subclinical Atherosclerosis
    if (age > 38 && !this.conditions.has('atherosclerosis')) {
      const atheroRisk =
        (0.005 + 0.025 * L.toxinExposure + 0.015 * (this.cellular.inflammation / 100) + (this.conditions.has('hypertension') ? 0.015 : 0)) /
        G.cardioResilience;
      if (this.rng.chance(atheroRisk * dt)) {
        this.conditions.add('atherosclerosis');
        this.organDamage.cardiovascular += 5;
        this._logEvent('clinical', 'Coronary Atherosclerotic Plaque', 'Lipid-rich intimal plaques detected; arterial compliance reduced.');
      }
    }

    // 6. Acute Cardiovascular Event (Myocardial Infarction)
    if (age > 42) {
      const miRisk =
        ((this.conditions.has('atherosclerosis') ? 0.014 : 0.002) +
          Math.max(0, 72 - this.organs.cardiovascular) * 0.0008 +
          L.toxinExposure * 0.009) *
        (1 - 0.38 * L.medicalAccess) /
        G.cardioResilience;
      if (this.rng.chance(miRisk * dt)) {
        const severity = this.rng.range(10, 26) * (1 - 0.35 * L.medicalAccess);
        this.organDamage.cardiovascular += severity;
        this.organs.cardiovascular = Math.max(0, this.organs.cardiovascular - severity);
        this._logEvent('critical', 'Acute Myocardial Infarction', `Coronary occlusion caused localized myocardial ischemia (-${Math.round(severity)}% cardiac reserve).`);
        if (this.organs.cardiovascular < 16) {
          this._die('Acute Myocardial Infarction & Cardiac Arrest', 'Massive coronary ischemia overwhelmed remaining myocardial reserve, leading to ventricular fibrillation and asystole.');
          return;
        }
      }
    }

    // 7. Cerebrovascular Event (Stroke)
    if (age > 50) {
      const strokeRisk =
        ((this.conditions.has('hypertension') ? 0.008 : 0.0015) +
          Math.max(0, 68 - this.organs.cardiovascular) * 0.0006 +
          Math.max(0, 68 - this.organs.nervous) * 0.0005) *
        (1 - 0.32 * L.medicalAccess);
      if (this.rng.chance(strokeRisk * dt)) {
        const severity = this.rng.range(10, 24) * (1 - 0.32 * L.medicalAccess);
        this.organDamage.nervous += severity;
        this.organs.nervous = Math.max(0, this.organs.nervous - severity);
        this._logEvent('critical', 'Ischemic Cerebrovascular Event (Stroke)', `Focal cerebral hypoperfusion damaged neural circuitry (-${Math.round(severity)}% neural reserve).`);
        if (this.organs.nervous < 16) {
          this._die('Massive Cerebrovascular Accident (Stroke)', 'Severe cerebral ischemia caused brainstem failure and irreversible loss of autonomic drive.');
          return;
        }
      }
    }

    // 8. Malignancy / Oncogenesis (driven by somatic mutation load & immunosenescence)
    if (age > 35 && !this.conditions.has('malignancy')) {
      const mutFactor = Math.max(0, this.cellular.somaticMutationLoad - 900) / 3500;
      const immuneGap = Math.max(0, 82 - this.organs.immune) / 82;
      const cancerRisk = (0.0015 + 0.022 * mutFactor * (0.5 + immuneGap) + 0.012 * L.toxinExposure) / G.dnaRepairEfficiency;
      if (this.rng.chance(cancerRisk * dt)) {
        this.conditions.add('malignancy');
        this._logEvent('critical', 'Oncogenic Transformation (Malignancy)', `Accumulated somatic mutations (~${Math.round(this.cellular.somaticMutationLoad)}/cell) evaded declining T-cell surveillance.`);
      }
    }
    if (this.conditions.has('malignancy')) {
      // Ongoing progression vs medical remission
      const remissionChance = (0.14 * L.medicalAccess + 0.06 * (this.organs.immune / 100)) * dt;
      if (this.rng.chance(remissionChance)) {
        this.conditions.delete('malignancy');
        this.organDamage.immune += 5;
        this._logEvent('clinical', 'Oncologic Remission Achieved', 'Targeted therapy and immune clearance achieved clinical remission.');
      } else {
        const drain = (3.8 - 1.8 * L.medicalAccess) * dt;
        this.organDamage.immune += drain * 0.7;
        this.organDamage.renalHepatic += drain * 0.6;
        this.organDamage.respiratory += drain * 0.5;
      }
    }

    // 9. Neurodegenerative Decline (Alzheimer's / vascular dementia proxy)
    if (age > 64 && !this.conditions.has('neurodegeneration')) {
      const neuroRisk = (0.004 + Math.max(0, age - 68) * 0.0014 + (1 - L.sleepQuality) * 0.006) / (G.neuroResilience * G.neuroResilience);
      if (this.rng.chance(neuroRisk * dt)) {
        this.conditions.add('neurodegeneration');
        this._logEvent('clinical', 'Progressive Neurodegenerative Decline', 'Amyloid/tau proteostasis failure and synaptic loss accelerate cortical atrophy.');
      }
    }

    // 10. Severe Respiratory Infection / Pneumonia in late life
    if (age > 62) {
      const pneuRisk = (0.005 + Math.max(0, 68 - this.organs.respiratory) * 0.001 + Math.max(0, 65 - this.organs.immune) * 0.0008) * (1 - 0.35 * L.medicalAccess);
      if (this.rng.chance(pneuRisk * dt)) {
        const dmg = this.rng.range(8, 18) * (1 - 0.38 * L.medicalAccess);
        this.organDamage.respiratory += dmg;
        this.organs.respiratory = Math.max(0, this.organs.respiratory - dmg);
        this._logEvent('critical', 'Severe Bacterial Pneumonia', `Alveolar consolidation transiently depressed SpO2 (-${Math.round(dmg)}% pulmonary reserve).`);
        if (this.organs.respiratory < 16) {
          this._die('Acute Respiratory Failure & Sepsis', 'Severe bilateral pneumonia overwhelmed depleted pulmonary reserve, causing refractory hypoxemia.');
          return;
        }
      }
    }

    // 11. Osteoporotic Fragility Fracture
    if (age > 62 && this.body.bmdTScore < -2.1) {
      const fracRisk = (0.012 + (-2.1 - this.body.bmdTScore) * 0.025) * (1 - 0.35 * L.exercise);
      if (this.rng.chance(fracRisk * dt)) {
        this.organDamage.musculoskeletal += 11;
        this._logEvent('clinical', 'Osteoporotic Fragility Fracture', `Low bone mineral density (T-score ${this.body.bmdTScore.toFixed(1)}) led to skeletal fracture and reduced mobility.`);
      }
    }
  }

  _evaluateMortality(dt) {
    if (!this.alive) return;

    // 1. Direct critical organ reserve collapse
    if (this.ageYears >= 0) {
      if (this.organs.cardiovascular <= 13) {
        this._die('End-Stage Heart Failure', 'Progressive myocardial exhaustion and vascular rigidity led to terminal pump failure.');
        return;
      }
      if (this.organs.respiratory <= 13) {
        this._die('Terminal Respiratory Failure', 'Loss of alveolar surface area and ventilatory reserve resulted in fatal hypercapnic hypoxemia.');
        return;
      }
      if (this.organs.nervous <= 13) {
        this._die('Neurological & Autonomic Failure', 'Severe cortical and brainstem functional depletion halted central homeostatic regulation.');
        return;
      }
      if (this.organs.renalHepatic <= 12) {
        this._die('Hepatorenal Multi-Organ Failure', 'Failure of renal filtration and hepatic detoxification caused fatal metabolic acidosis.');
        return;
      }
      const meanReserve = this.getSystemicReserve();
      if (meanReserve <= 18) {
        this._die('Multi-Organ Senescent Collapse', 'Systemic loss of cellular homeostasis across all major organ systems.');
        return;
      }
    }

    // 2. Gompertz-Makeham + Physiological Frailty Hazard Model
    if (this.ageYears < 0) {
      // Very rare spontaneous embryonic loss if maternal toxins are extreme
      const prenatalRisk = Math.max(0, this.lifestyle.toxinExposure - 0.85) * 0.12;
      if (prenatalRisk > 0 && this.rng.chance(prenatalRisk * dt)) {
        this._die('Prenatal Developmental Arrest', 'Severe teratogenic burden disrupted critical organogenesis.');
      }
      return;
    }

    const bioAge = this.cellular.epigeneticAge;
    const meanReserve = this.getSystemicReserve();
    const frailty = clamp((100 - meanReserve) / 100, 0, 1);

    // Calibrated human Gompertz curve (doubling time ~8 years after 35)
    // Makeham extrinsic baseline is very small (~0.00025/yr)
    const makeham = 0.00022 * (1.2 - 0.5 * this.lifestyle.medicalAccess);
    const gompertz = 0.000042 * Math.exp(0.092 * bioAge) * this.individual.frailtyNoise;
    const frailtyMultiplier = 0.55 + 2.8 * Math.pow(frailty, 2.2);
    const malignancyBoost = this.conditions.has('malignancy') ? 0.065 * (1.25 - 0.55 * this.lifestyle.medicalAccess) : 0;

    // Hard physiological ceiling near 122 years (Hayflick / Jeanne Calment frontier)
    const supercentenarianWall = this.ageYears > 112 ? Math.pow(this.ageYears - 112, 2.2) * 0.06 : 0;

    const annualHazard = makeham + gompertz * frailtyMultiplier + malignancyBoost + supercentenarianWall;
    const stepProb = 1 - Math.exp(-annualHazard * dt);

    if (this.rng.chance(stepProb)) {
      this._triggerCauseSpecificDeath();
    }
  }

  _triggerCauseSpecificDeath() {
    // Attribute death to the most compromised biological system or active lethal condition
    if (this.conditions.has('malignancy') && this.rng.chance(0.55)) {
      this._die('Metastatic Malignancy & Cachexia', 'Unchecked neoplastic proliferation overwhelmed metabolic and immune homeostasis.');
      return;
    }

    const organEntries = [
      { key: 'cardiovascular', val: this.organs.cardiovascular },
      { key: 'respiratory', val: this.organs.respiratory },
      { key: 'nervous', val: this.organs.nervous },
      { key: 'renalHepatic', val: this.organs.renalHepatic },
      { key: 'immune', val: this.organs.immune }
    ].sort((a, b) => a.val - b.val);

    const weakest = organEntries[0].key;
    switch (weakest) {
      case 'cardiovascular':
        this._die('Cardiovascular Arrest (Ischemic Heart Failure)', 'Age-weakened myocardium and stiffened vasculature succumbed to fatal arrhythmia and circulatory arrest.');
        break;
      case 'respiratory':
        this._die('Cardiopulmonary & Respiratory Failure', 'Depleted ventilatory mechanics and impaired alveolar diffusion caused terminal hypoxemia.');
        break;
      case 'nervous':
        this._die('Cerebrovascular / Neurodegenerative Failure', 'Progressive neurovascular compromise and cortical atrophy led to terminal autonomic cessation.');
        break;
      case 'renalHepatic':
        this._die('Multi-Organ Renal/Metabolic Failure', 'Exhaustion of renal filtration (low eGFR) and hepatic proteostasis precipitated uremic collapse.');
        break;
      default:
        this._die('Immunosenescence & Septic Multi-Organ Failure', 'Exhausted adaptive immunity failed to contain systemic inflammatory cascade.');
        break;
    }
  }

  _die(cause, details) {
    this.alive = false;
    this.causeOfDeath = cause;
    this.deathDetails = details;
    this.deathAgeYears = this.ageYears;
    this.vitals.heartRateBpm = 0;
    this.vitals.systolicBp = 0;
    this.vitals.diastolicBp = 0;
    this.vitals.respiratoryRate = 0;
    this.vitals.spo2 = 0;
    this.vitals.cardiacOutputLMin = 0;
    this.vitals.rhythm = 'asystole';
    this._logEvent('death', `Biological Death — ${cause}`, details);
  }

  _logEvent(type, title, detail) {
    this.events.push({
      ageYears: this.ageYears,
      ageLabel: formatAge(this.ageYears),
      type, // milestone | clinical | critical | death
      title,
      detail
    });
  }

  getSystemicReserve() {
    const vals = Object.values(this.organs);
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  }

  _recordHistory(force) {
    if (!force && this.history.length > 0 && Math.abs(this.ageYears - this.lastHistoryAge) < 1e-6) {
      return;
    }
    this.lastHistoryAge = this.ageYears;
    this.history.push({
      ageYears: Number(this.ageYears.toFixed(4)),
      systemicReserve: Number(this.getSystemicReserve().toFixed(1)),
      organs: {
        cardiovascular: Number(this.organs.cardiovascular.toFixed(1)),
        nervous: Number(this.organs.nervous.toFixed(1)),
        respiratory: Number(this.organs.respiratory.toFixed(1)),
        musculoskeletal: Number(this.organs.musculoskeletal.toFixed(1)),
        immune: Number(this.organs.immune.toFixed(1)),
        endocrine: Number(this.organs.endocrine.toFixed(1)),
        renalHepatic: Number(this.organs.renalHepatic.toFixed(1))
      },
      telomereKb: Number(this.cellular.telomereKb.toFixed(2)),
      epigeneticAge: Number(this.cellular.epigeneticAge.toFixed(1)),
      senescentBurden: Number(this.cellular.senescentBurden.toFixed(2)),
      inflammation: Number(this.cellular.inflammation.toFixed(1)),
      mitochondrialEfficiency: Number(this.cellular.mitochondrialEfficiency.toFixed(1)),
      stemCellPool: Number(this.cellular.stemCellPool.toFixed(1)),
      heightCm: Number(this.body.heightCm.toFixed(1)),
      weightKg: Number(this.body.weightKg.toFixed(2)),
      heartRateBpm: this.vitals.heartRateBpm,
      systolicBp: this.vitals.systolicBp,
      egfr: this.vitals.egfr
    });
  }

  getAutopsyReport() {
    const peakHistory = this.history.filter(h => h.ageYears >= 15 && h.ageYears <= 35);
    const peakReserve = peakHistory.length
      ? Math.max(...peakHistory.map(h => h.systemicReserve))
      : this.getSystemicReserve();

    // Healthspan: age at which systemic reserve first falls below 65% after age 30
    const healthspanPoint = this.history.find(h => h.ageYears > 30 && h.systemicReserve < 65);
    const healthspanYears = healthspanPoint
      ? healthspanPoint.ageYears
      : Math.max(0, this.ageYears);

    const weakestOrgans = ORGAN_SYSTEMS.map(o => ({
      name: o.name,
      key: o.key,
      finalReserve: Number(this.organs[o.key].toFixed(1))
    })).sort((a, b) => a.finalReserve - b.finalReserve);

    return {
      seed: this.seed,
      sex: this.genetics.sex,
      geneticProfile: this.genetics.label,
      chronologicalLifespanYears: Number(Math.max(0, this.ageYears).toFixed(2)),
      finalEpigeneticAge: Number(this.cellular.epigeneticAge.toFixed(1)),
      healthspanYears: Number(healthspanYears.toFixed(1)),
      peakSystemicReserve: Number(peakReserve.toFixed(1)),
      causeOfDeath: this.causeOfDeath || 'Living',
      deathDetails: this.deathDetails || '',
      finalTelomereKb: Number(this.cellular.telomereKb.toFixed(2)),
      finalSenescentBurdenPct: Number(this.cellular.senescentBurden.toFixed(2)),
      cumulativeMutationsPerCell: Math.round(this.cellular.somaticMutationLoad),
      conditionsAcquired: Array.from(this.conditions),
      weakestOrgans: weakestOrgans.slice(0, 3),
      totalMilestonesAndEvents: this.events.length
    };
  }

  getSnapshot() {
    const stage = getStageForAge(this.ageYears);
    const gestDays = this.ageYears < 0 ? clamp((this.ageYears - CONCEPTION_AGE_YEARS) * DAYS_PER_YEAR, 0, GESTATION_DAYS) : GESTATION_DAYS;
    return {
      seed: this.seed,
      alive: this.alive,
      ageYears: this.ageYears,
      ageLabel: formatAge(this.ageYears),
      gestationDays: gestDays,
      gestationWeeks: gestDays / 7,
      stage,
      systemicReserve: this.getSystemicReserve(),
      genetics: { ...this.genetics },
      lifestyle: { ...this.lifestyle },
      cellular: { ...this.cellular },
      organs: { ...this.organs },
      body: { ...this.body },
      endocrine: { ...this.endocrine },
      vitals: { ...this.vitals },
      conditions: Array.from(this.conditions),
      causeOfDeath: this.causeOfDeath,
      deathDetails: this.deathDetails,
      events: this.events,
      history: this.history
    };
  }
}

/**
 * Run a fast Monte Carlo cohort simulation to compute survival curves,
 * mean/median lifespan, healthspan, and leading causes of death.
 */
export function runCohortSimulation({ count = 40, baseSeed = 1000, geneticPreset = 'average', lifestylePreset = 'balanced', sex = null } = {}) {
  const lifespans = [];
  const healthspans = [];
  const causes = {};

  for (let i = 0; i < count; i++) {
    const sim = new HumanLifecycleSimulation({
      seed: baseSeed + i * 97,
      geneticPreset,
      lifestylePreset,
      sex: sex || (i % 2 === 0 ? 'XX' : 'XY')
    });
    sim.runUntil(130);
    const report = sim.getAutopsyReport();
    lifespans.push(report.chronologicalLifespanYears);
    healthspans.push(report.healthspanYears);
    causes[report.causeOfDeath] = (causes[report.causeOfDeath] || 0) + 1;
  }

  lifespans.sort((a, b) => a - b);
  healthspans.sort((a, b) => a - b);

  const mean = arr => arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length);
  const median = arr => arr[Math.floor(arr.length / 2)] ?? 0;

  // Survival curve at 5-year intervals (0 to 120)
  const survivalCurve = [];
  for (let age = 0; age <= 120; age += 5) {
    const alivePct = (lifespans.filter(l => l >= age).length / count) * 100;
    survivalCurve.push({ age, alivePct: Number(alivePct.toFixed(1)) });
  }

  return {
    count,
    geneticPreset,
    lifestylePreset,
    meanLifespan: Number(mean(lifespans).toFixed(1)),
    medianLifespan: Number(median(lifespans).toFixed(1)),
    minLifespan: Number((lifespans[0] ?? 0).toFixed(1)),
    maxLifespan: Number((lifespans[lifespans.length - 1] ?? 0).toFixed(1)),
    meanHealthspan: Number(mean(healthspans).toFixed(1)),
    survivalCurve,
    causes
  };
}
