import test from 'node:test';
import assert from 'node:assert/strict';

import { HumanLifecycleSimulation, runCohortSimulation } from '../src/engine/biology.js';
import { CONCEPTION_AGE_YEARS } from '../src/engine/constants.js';

test('Prenatal development progresses from 1-cell zygote to viable newborn', () => {
  const sim = new HumanLifecycleSimulation({ seed: 101, geneticPreset: 'average', lifestylePreset: 'balanced', sex: 'XX' });

  const start = sim.getSnapshot();
  assert.equal(start.ageYears, CONCEPTION_AGE_YEARS);
  assert.equal(start.cellular.cellCount, 1);
  assert.equal(start.stage.id, 'zygote_blastocyst');
  assert.equal(start.vitals.heartRateBpm, 0);

  // Advance to week 6 (embryonic stage — heart should be beating!)
  sim.runUntil(CONCEPTION_AGE_YEARS + 42 / 365.25);
  const embryo = sim.getSnapshot();
  assert.equal(embryo.stage.id, 'embryonic');
  assert.ok(embryo.vitals.heartRateBpm > 100, `Expected beating embryonic heart, got ${embryo.vitals.heartRateBpm}`);
  assert.ok(embryo.cellular.cellCount > 1e5, 'Expected substantial embryonic cell proliferation');

  // Advance to birth (t = 0)
  sim.runUntil(0);
  const newborn = sim.getSnapshot();
  assert.equal(newborn.alive, true);
  assert.ok(Math.abs(newborn.ageYears) < 0.02, `Expected near birth, got ${newborn.ageYears}`);
  assert.ok(newborn.body.heightCm >= 44 && newborn.body.heightCm <= 56, `Newborn length out of range: ${newborn.body.heightCm}`);
  assert.ok(newborn.body.weightKg >= 2.5 && newborn.body.weightKg <= 4.5, `Newborn weight out of range: ${newborn.body.weightKg}`);
  assert.ok(newborn.organs.cardiovascular > 75, 'Cardiovascular organogenesis should be mature at birth');
  assert.ok(newborn.organs.respiratory > 75, 'Pulmonary surfactant maturation should be complete at birth');
  assert.ok(newborn.vitals.spo2 >= 95, `Postnatal newborn SpO2 should jump above 95%, got ${newborn.vitals.spo2}`);
});

test('Growth, puberty, peak adulthood, menopause, and hallmarks of aging behave realistically', () => {
  const sim = new HumanLifecycleSimulation({ seed: 202, geneticPreset: 'average', lifestylePreset: 'optimal', sex: 'XX' });

  // Infancy synapse peak (~2.5 yrs)
  sim.runUntil(2.5);
  const toddler = sim.getSnapshot();
  assert.ok(toddler.body.synapticDensity > 125, `Expected toddler synaptogenesis peak >125%, got ${toddler.body.synapticDensity}`);

  // Young adulthood peak (~25 yrs)
  sim.runUntil(25);
  const peak = sim.getSnapshot();
  assert.equal(peak.alive, true);
  assert.ok(peak.body.heightCm >= 150 && peak.body.heightCm <= 185, `Adult XX height realistic: ${peak.body.heightCm}`);
  assert.ok(peak.endocrine.sexHormones > 70, `Expected high young adult sex hormones, got ${peak.endocrine.sexHormones}`);
  assert.ok(peak.systemicReserve > 82, `Expected high peak systemic reserve, got ${peak.systemicReserve}`);
  assert.ok(peak.cellular.cellCount > 2.5e13, `Expected ~3e13+ adult cells, got ${peak.cellular.cellCount}`);

  // Post-menopause (~62 yrs)
  sim.runUntil(62);
  const senior = sim.getSnapshot();
  assert.ok(senior.endocrine.sexHormones < 30, `Expected post-menopausal estradiol drop in XX, got ${senior.endocrine.sexHormones}`);
  assert.ok(senior.cellular.telomereKb < peak.cellular.telomereKb, 'Telomeres must shorten with age');
  assert.ok(senior.cellular.senescentBurden > peak.cellular.senescentBurden, 'Senescent cell burden must rise with age');
  assert.ok(senior.cellular.stemCellPool < peak.cellular.stemCellPool, 'Stem cell pool must decline with age');
  assert.ok(senior.systemicReserve < peak.systemicReserve, 'Systemic reserve must decline in late life');
});

test('Simulation is deterministic for identical seeds and reaches biological death with autopsy report', () => {
  const simA = new HumanLifecycleSimulation({ seed: 7777, geneticPreset: 'average', lifestylePreset: 'balanced', sex: 'XY' });
  const simB = new HumanLifecycleSimulation({ seed: 7777, geneticPreset: 'average', lifestylePreset: 'balanced', sex: 'XY' });

  simA.runUntil(130);
  simB.runUntil(130);

  assert.equal(simA.alive, false, 'Human organism must eventually die');
  assert.equal(simA.ageYears, simB.ageYears, 'Identical seeds must yield identical lifespan');
  assert.equal(simA.causeOfDeath, simB.causeOfDeath, 'Identical seeds must yield identical cause of death');
  assert.equal(simA.vitals.heartRateBpm, 0);
  assert.equal(simA.vitals.rhythm, 'asystole');

  const autopsy = simA.getAutopsyReport();
  assert.ok(autopsy.chronologicalLifespanYears > 40 && autopsy.chronologicalLifespanYears < 122);
  assert.ok(autopsy.causeOfDeath && autopsy.causeOfDeath !== 'Living');
  assert.equal(autopsy.weakestOrgans.length, 3);
  assert.ok(simA.history.length > 50, 'History trajectory should be recorded across the lifespan');
});

test('Cohort calibration: lifestyle & genetics produce scientifically plausible lifespan separation', () => {
  const baseline = runCohortSimulation({ count: 40, baseSeed: 5000, geneticPreset: 'average', lifestylePreset: 'balanced' });
  const optimal = runCohortSimulation({ count: 40, baseSeed: 5000, geneticPreset: 'average', lifestylePreset: 'optimal' });
  const highRisk = runCohortSimulation({ count: 40, baseSeed: 5000, geneticPreset: 'highRisk', lifestylePreset: 'highStressSmoker' });
  const centenarian = runCohortSimulation({ count: 40, baseSeed: 5000, geneticPreset: 'centenarian', lifestylePreset: 'experimentalLongevity' });

  console.log('Cohort Calibration Summary:', {
    highRisk: { mean: highRisk.meanLifespan, median: highRisk.medianLifespan, healthspan: highRisk.meanHealthspan },
    baseline: { mean: baseline.meanLifespan, median: baseline.medianLifespan, healthspan: baseline.meanHealthspan },
    optimal: { mean: optimal.meanLifespan, median: optimal.medianLifespan, healthspan: optimal.meanHealthspan },
    centenarianGero: { mean: centenarian.meanLifespan, median: centenarian.medianLifespan, healthspan: centenarian.meanHealthspan }
  });

  assert.ok(baseline.meanLifespan >= 72 && baseline.meanLifespan <= 88, `Baseline mean lifespan (${baseline.meanLifespan}) should be realistic human range (72–88)`);
  assert.ok(optimal.meanLifespan > baseline.meanLifespan + 4, `Optimal lifestyle (${optimal.meanLifespan}) should outlive baseline (${baseline.meanLifespan})`);
  assert.ok(highRisk.meanLifespan < baseline.meanLifespan - 8, `High-risk smoker (${highRisk.meanLifespan}) should have substantially shorter lifespan than baseline (${baseline.meanLifespan})`);
  assert.ok(centenarian.meanLifespan > optimal.meanLifespan + 5, `Longevity genetics + geroprotectors (${centenarian.meanLifespan}) should extend lifespan beyond optimal (${optimal.meanLifespan})`);
});

test('advance to a sub-day target and preserve elapsed time across birth', () => {
  const sim = new HumanLifecycleSimulation({ seed: 101 });
  const target = -0.25 / 365.25;
  sim.runUntil(target);
  assert.ok(Math.abs(sim.ageYears - target) < 1e-12);
  sim.step(1 / 365.25);
  assert.ok(Math.abs(sim.ageYears - 0.75 / 365.25) < 1e-12);
});
