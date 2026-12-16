#!/usr/bin/env node
/**
 * CLI runner for the Human Biology Lifecycle Simulation.
 * Usage:
 *   node src/cli.js [--preset average|centenarian|highRisk|athletic]
 *                   [--lifestyle balanced|optimal|experimentalLongevity|westernSedentary|highStressSmoker]
 *                   [--sex XX|XY] [--seed 42] [--cohort 50]
 */

import { HumanLifecycleSimulation, runCohortSimulation } from './engine/biology.js';
import { formatAge } from './engine/constants.js';

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    }
  }
  return args;
}

const args = parseArgs(process.argv);
const geneticPreset = args.preset || 'average';
const lifestylePreset = args.lifestyle || 'balanced';
const sex = args.sex || 'XX';
const seed = args.seed ? Number(args.seed) : 2026;

if (args.cohort) {
  const count = Math.max(5, Math.min(500, Number(args.cohort) || 50));
  const res = runCohortSimulation({ count, baseSeed: seed, geneticPreset, lifestylePreset, sex: args.sex || null });
  console.log('\n=== HUMAN LIFECYCLE COHORT SIMULATION ===');
  console.log(`Cohort Size:      N = ${res.count}`);
  console.log(`Genetics:         ${geneticPreset}`);
  console.log(`Lifestyle:        ${lifestylePreset}`);
  console.log(`Mean Lifespan:    ${res.meanLifespan} yrs (Median: ${res.medianLifespan} yrs)`);
  console.log(`Range:            ${res.minLifespan} – ${res.maxLifespan} yrs`);
  console.log(`Mean Healthspan:  ${res.meanHealthspan} yrs`);
  console.log('\nLeading Causes of Death:');
  Object.entries(res.causes)
    .sort((a, b) => b[1] - a[1])
    .forEach(([cause, n]) => {
      console.log(`  - ${cause}: ${n} (${((n / res.count) * 100).toFixed(1)}%)`);
    });
  process.exit(0);
}

const sim = new HumanLifecycleSimulation({ seed, geneticPreset, lifestylePreset, sex });

console.log('\n==============================================================');
console.log('   HUMAN BIOLOGY LIFECYCLE SIMULATION — CONCEPTION TO DEATH');
console.log('==============================================================');
console.log(`Seed: ${sim.seed} | Sex: ${sim.genetics.sex} | Genetics: ${sim.genetics.label}`);
console.log(`Lifestyle: ${lifestylePreset}\n`);

const checkpoints = [
  { age: -280 / 365.25 + 7 / 365.25, label: 'Wk 1 (Blastocyst)' },
  { age: -280 / 365.25 + 42 / 365.25, label: 'Wk 6 (Embryo)' },
  { age: -280 / 365.25 + 168 / 365.25, label: 'Wk 24 (Fetus)' },
  { age: 0, label: 'Birth (0y)' },
  { age: 2, label: 'Toddler (2y)' },
  { age: 15, label: 'Puberty (15y)' },
  { age: 25, label: 'Peak Adult (25y)' },
  { age: 50, label: 'Midlife (50y)' },
  { age: 70, label: 'Senior (70y)' },
  { age: 85, label: 'Elderly (85y)' },
  { age: 130, label: 'Terminal' }
];

console.log('Stage                | Age         | Height  | Weight  | HR   | Reserve | Telomere | DNAm Age | Senescence');
console.log('---------------------|-------------|---------|---------|------|---------|----------|----------|-----------');

for (const cp of checkpoints) {
  if (!sim.alive) break;
  sim.runUntil(cp.age);
  const s = sim.getSnapshot();
  const label = (s.alive ? cp.label : 'DEATH').padEnd(20);
  const ageStr = formatAge(s.ageYears).padEnd(11);
  const ht = `${s.body.heightCm.toFixed(1)}cm`.padStart(7);
  const wt = `${s.body.weightKg < 1 ? (s.body.weightKg * 1000).toFixed(0) + 'g' : s.body.weightKg.toFixed(1) + 'kg'}`.padStart(7);
  const hr = `${s.vitals.heartRateBpm}`.padStart(4);
  const res = `${s.systemicReserve.toFixed(1)}%`.padStart(7);
  const tel = `${s.cellular.telomereKb.toFixed(2)}kb`.padStart(8);
  const bio = `${s.cellular.epigeneticAge.toFixed(1)}y`.padStart(8);
  const sen = `${s.cellular.senescentBurden.toFixed(2)}%`.padStart(9);
  console.log(`${label} | ${ageStr} | ${ht} | ${wt} | ${hr} | ${res} | ${tel} | ${bio} | ${sen}`);
}

const autopsy = sim.getAutopsyReport();
console.log('\n--- POST-MORTEM AUTOPSY REPORT ---');
console.log(`Chronological Lifespan: ${autopsy.chronologicalLifespanYears} years`);
console.log(`Final Epigenetic Age:   ${autopsy.finalEpigeneticAge} years`);
console.log(`Healthspan (Res >=65%): ${autopsy.healthspanYears} years`);
console.log(`Cause of Death:         ${autopsy.causeOfDeath}`);
console.log(`Pathophysiology:        ${autopsy.deathDetails}`);
console.log(`Acquired Conditions:    ${autopsy.conditionsAcquired.join(', ') || 'None'}`);
console.log(`Final Telomeres:        ${autopsy.finalTelomereKb} kb | Mutations/cell: ~${autopsy.cumulativeMutationsPerCell}`);
console.log('Weakest Organ Reserves: ' + autopsy.weakestOrgans.map(o => `${o.name} (${o.finalReserve}%)`).join(', '));
console.log('');
