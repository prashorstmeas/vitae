/**
 * Biological constants, life-stage definitions, genetic & lifestyle presets,
 * and developmental milestone catalogs.
 */

export const GESTATION_DAYS = 280; // 40 gestational weeks (from conception/fertilization window)
export const DAYS_PER_YEAR = 365.25;
export const CONCEPTION_AGE_YEARS = -GESTATION_DAYS / DAYS_PER_YEAR; // ~ -0.7666 years

export const LIFE_STAGES = [
  {
    id: 'zygote_blastocyst',
    name: 'Zygote & Pre-Implantation',
    shortName: 'Zygote',
    minAge: CONCEPTION_AGE_YEARS,
    maxAge: CONCEPTION_AGE_YEARS + 14 / DAYS_PER_YEAR, // Weeks 0–2
    color: '#38bdf8',
    summary: 'Fertilization, pronuclear fusion, rapid mitotic cleavage (morula → blastocyst), and uterine implantation.'
  },
  {
    id: 'embryonic',
    name: 'Embryogenesis',
    shortName: 'Embryo',
    minAge: CONCEPTION_AGE_YEARS + 14 / DAYS_PER_YEAR,
    maxAge: CONCEPTION_AGE_YEARS + 56 / DAYS_PER_YEAR, // Weeks 2–8
    color: '#818cf8',
    summary: 'Gastrulation (3 germ layers), neurulation, primitive heart tube contractions, and rapid organogenesis.'
  },
  {
    id: 'fetal',
    name: 'Fetal Development',
    shortName: 'Fetus',
    minAge: CONCEPTION_AGE_YEARS + 56 / DAYS_PER_YEAR,
    maxAge: 0, // Weeks 8–40
    color: '#a78bfa',
    summary: 'Exponential somatic growth, cortical gyrification, hematopoiesis shift to bone marrow, and pulmonary surfactant maturation.'
  },
  {
    id: 'infancy',
    name: 'Infancy & Neonatal',
    shortName: 'Infancy',
    minAge: 0,
    maxAge: 2,
    color: '#34d399',
    summary: 'Cardiopulmonary transition to air breathing, explosive synaptogenesis (~1M synapses/sec), and adaptive immune priming.'
  },
  {
    id: 'childhood',
    name: 'Childhood',
    shortName: 'Childhood',
    minAge: 2,
    maxAge: 12,
    color: '#2dd4bf',
    summary: 'Steady skeletal elongation, peak thymic T-cell output, progressive axonal myelination, and metabolic plasticity.'
  },
  {
    id: 'adolescence',
    name: 'Adolescence & Puberty',
    shortName: 'Puberty',
    minAge: 12,
    maxAge: 19,
    color: '#22d3ee',
    summary: 'HPG-axis activation, gonadal steroid surge, peak height velocity, synaptic pruning, and epiphyseal plate fusion.'
  },
  {
    id: 'young_adulthood',
    name: 'Young Adulthood (Peak)',
    shortName: 'Peak Adult',
    minAge: 19,
    maxAge: 35,
    color: '#4ade80',
    summary: 'Peak bone mineral density, VO2 max, cardiac reserve, immune competence, and cellular proteostasis.'
  },
  {
    id: 'midlife',
    name: 'Midlife & Early Senescence',
    shortName: 'Midlife',
    minAge: 35,
    maxAge: 60,
    color: '#facc15',
    summary: 'Gradual sarcopenia, thymic involution, arterial stiffening, telomere attrition, and gonadal decline (menopause/andropause).'
  },
  {
    id: 'late_adulthood',
    name: 'Late Adulthood & Aging',
    shortName: 'Senior',
    minAge: 60,
    maxAge: 82,
    color: '#fb923c',
    summary: 'Rising senescent cell burden (SASP inflammaging), mitochondrial decline, reduced GFR, and narrowing homeostatic margins.'
  },
  {
    id: 'advanced_senescence',
    name: 'Advanced Senescence',
    shortName: 'Elderly',
    minAge: 82,
    maxAge: 130,
    color: '#f87171',
    summary: 'Severe stem cell exhaustion, multi-organ frailty, vascular rigidity, and exponentially rising Gompertz mortality hazard.'
  }
];

export const ORGAN_SYSTEMS = [
  { key: 'cardiovascular', name: 'Cardiovascular', short: 'Heart', color: '#f43f5e' },
  { key: 'nervous', name: 'Nervous & Brain', short: 'Brain', color: '#a78bfa' },
  { key: 'respiratory', name: 'Respiratory', short: 'Lungs', color: '#38bdf8' },
  { key: 'musculoskeletal', name: 'Musculoskeletal', short: 'MSK', color: '#fbbf24' },
  { key: 'immune', name: 'Immune System', short: 'Immune', color: '#34d399' },
  { key: 'endocrine', name: 'Endocrine & Metabolic', short: 'Endocrine', color: '#f472b6' },
  { key: 'renalHepatic', name: 'Renal & Hepatic', short: 'Renal/Liver', color: '#fb923c' }
];

export const GENETIC_PRESETS = {
  average: {
    id: 'average',
    label: 'Population Baseline (APOE ε3/ε3)',
    description: 'Typical human polygenic risk profile, baseline telomere endowment (~11.5 kb), standard DNA repair.',
    sex: 'XX',
    telomereStartKb: 11.5,
    dnaRepairEfficiency: 1.0,
    cardioResilience: 1.0,
    neuroResilience: 1.0,
    metabolicResilience: 1.0,
    immuneResilience: 1.0,
    heightPotentialBias: 0.0,
    longevityFactor: 1.0 // FOXO3 baseline
  },
  centenarian: {
    id: 'centenarian',
    label: 'Longevity Variant (FOXO3+ / APOE ε2)',
    description: 'Protective longevity alleles: elongated baseline telomeres, high proteostasis, enhanced cardiovascular & neural protection.',
    sex: 'XX',
    telomereStartKb: 13.0,
    dnaRepairEfficiency: 1.18,
    cardioResilience: 1.22,
    neuroResilience: 1.20,
    metabolicResilience: 1.15,
    immuneResilience: 1.15,
    heightPotentialBias: 0.0,
    longevityFactor: 1.24
  },
  highRisk: {
    id: 'highRisk',
    label: 'Elevated Risk (APOE ε4 / Lp(a)+)',
    description: 'Shorter telomere endowment, heightened atherosclerotic & neurodegenerative vulnerability, slightly impaired DNA repair.',
    sex: 'XY',
    telomereStartKb: 10.2,
    dnaRepairEfficiency: 0.85,
    cardioResilience: 0.78,
    neuroResilience: 0.76,
    metabolicResilience: 0.85,
    immuneResilience: 0.90,
    heightPotentialBias: 0.02,
    longevityFactor: 0.82
  },
  athletic: {
    id: 'athletic',
    label: 'High Reserve (ACTN3+ / High VO2)',
    description: 'Superior cardiopulmonary & musculoskeletal ceiling with robust metabolic flexibility.',
    sex: 'XY',
    telomereStartKb: 11.9,
    dnaRepairEfficiency: 1.05,
    cardioResilience: 1.16,
    neuroResilience: 1.02,
    metabolicResilience: 1.14,
    immuneResilience: 1.06,
    heightPotentialBias: 0.04,
    longevityFactor: 1.08
  }
};

export const LIFESTYLE_PRESETS = {
  balanced: {
    id: 'balanced',
    label: 'Modern Balanced',
    nutrition: 0.72,        // 0 = severe deficiency/ultra-processed, 1 = optimal nutrient-dense
    exercise: 0.58,         // 0 = sedentary, 1 = high regular aerobic+resistance
    sleepQuality: 0.70,     // 0 = chronic deprivation, 1 = optimal circadian sleep
    stressLoad: 0.35,       // 0 = calm low cortisol, 1 = severe chronic allostatic stress
    toxinExposure: 0.18,    // 0 = clean air/no smoke, 1 = heavy smoking/pollution/alcohol
    medicalAccess: 0.80,    // 0 = minimal care, 1 = preventative modern medicine
    geroprotectors: 0.0     // 0 = none, 1 = experimental senolytic/mTOR/epigenetic intervention
  },
  optimal: {
    id: 'optimal',
    label: 'Blue Zone / Optimal',
    nutrition: 0.94,
    exercise: 0.86,
    sleepQuality: 0.90,
    stressLoad: 0.15,
    toxinExposure: 0.04,
    medicalAccess: 0.92,
    geroprotectors: 0.0
  },
  experimentalLongevity: {
    id: 'experimentalLongevity',
    label: 'Optimal + Geroprotectors (Exp.)',
    nutrition: 0.95,
    exercise: 0.88,
    sleepQuality: 0.92,
    stressLoad: 0.14,
    toxinExposure: 0.03,
    medicalAccess: 0.98,
    geroprotectors: 0.85
  },
  westernSedentary: {
    id: 'westernSedentary',
    label: 'Sedentary Ultra-Processed',
    nutrition: 0.32,
    exercise: 0.18,
    sleepQuality: 0.48,
    stressLoad: 0.58,
    toxinExposure: 0.38,
    medicalAccess: 0.65,
    geroprotectors: 0.0
  },
  highStressSmoker: {
    id: 'highStressSmoker',
    label: 'Chronic Stress & Heavy Toxin',
    nutrition: 0.25,
    exercise: 0.15,
    sleepQuality: 0.30,
    stressLoad: 0.85,
    toxinExposure: 0.88,
    medicalAccess: 0.40,
    geroprotectors: 0.0
  }
};

export const BIOLOGICAL_MILESTONES = [
  { id: 'conception', age: CONCEPTION_AGE_YEARS, title: 'Fertilization & Zygote Formation', detail: 'Sperm and oocyte fuse to form a diploid 46-chromosome zygote; totipotent mitotic program initiates.' },
  { id: 'implantation', age: CONCEPTION_AGE_YEARS + 9 / DAYS_PER_YEAR, title: 'Blastocyst Implantation', detail: 'Trophoblast invades endometrium; inner cell mass establishes epiblast and hypoblast.' },
  { id: 'gastrulation', age: CONCEPTION_AGE_YEARS + 17 / DAYS_PER_YEAR, title: 'Gastrulation & Primitive Streak', detail: 'Three primary germ layers (ectoderm, mesoderm, endoderm) specify the human body plan.' },
  { id: 'first_heartbeat', age: CONCEPTION_AGE_YEARS + 22 / DAYS_PER_YEAR, title: 'First Cardiac Contractions', detail: 'Primitive heart tube initiates rhythmic electromechanical beating (~105–115 bpm).' },
  { id: 'organogenesis_complete', age: CONCEPTION_AGE_YEARS + 56 / DAYS_PER_YEAR, title: 'Embryo → Fetus Transition (Week 8)', detail: 'All major organ primordia established; transition from morphogenesis to exponential fetal growth.' },
  { id: 'fetal_viability', age: CONCEPTION_AGE_YEARS + 168 / DAYS_PER_YEAR, title: 'Pulmonary Surfactant & Viability (Week 24)', detail: 'Type II pneumocytes begin secreting surfactant; thalamocortical connections form.' },
  { id: 'birth', age: 0.0, title: 'Parturition (Birth)', detail: 'First breath expands alveoli, pulmonary vascular resistance drops, foramen ovale functionally closes.' },
  { id: 'synapse_peak', age: 2.0, title: 'Synaptogenesis Peak', detail: 'Cerebral cortex reaches ~10^15 synapses (~150% of adult density) prior to experience-dependent pruning.' },
  { id: 'thymus_peak', age: 10.0, title: 'Peak Thymic Output', detail: 'Naive T-cell repertoire maximizes before progressive age-related thymic involution begins.' },
  { id: 'puberty_onset', age: 12.2, title: 'Puberty & HPG-Axis Surge', detail: 'Pulsatile GnRH drives LH/FSH, gonadal steroid surge, rapid skeletal velocity, and secondary maturation.' },
  { id: 'epiphyseal_fusion', age: 17.5, title: 'Epiphyseal Plate Fusion', detail: 'Long bone growth plates ossify, establishing adult stature; prefrontal myelination continues.' },
  { id: 'peak_physiology', age: 25.0, title: 'Peak Physiological Reserve', detail: 'Prefrontal cortex fully myelinated; peak VO2 max, muscular power, and bone mineral density achieved.' },
  { id: 'early_senescence', age: 40.0, title: 'Subclinical Senescence Onset', detail: 'Sarcopenia (~0.5–1%/yr), declining arterial elastin, and measurable epigenetic drift begin.' },
  { id: 'gonadal_transition', age: 51.0, title: 'Endocrine Transition', detail: 'Significant drop in ovarian estrogen (menopause in XX) or gradual free testosterone decline (andropause in XY).' },
  { id: 'inflammaging', age: 65.0, title: 'Inflammaging Threshold', detail: 'Senescent cell accumulation elevates systemic SASP cytokines (IL-6, TNF-α), accelerating tissue decline.' },
  { id: 'frailty_zone', age: 80.0, title: 'Advanced Senescence & Frailty Zone', detail: 'Stem cell exhaustion and narrowing organ homeostatic reserve increase vulnerability to acute perturbations.' }
];

export function getStageForAge(ageYears) {
  for (let i = 0; i < LIFE_STAGES.length; i++) {
    const stage = LIFE_STAGES[i];
    if (ageYears < stage.maxAge || i === LIFE_STAGES.length - 1) {
      return stage;
    }
  }
  return LIFE_STAGES[LIFE_STAGES.length - 1];
}

export function formatAge(ageYears) {
  if (ageYears < 0) {
    const daysFromConception = Math.max(0, Math.round((ageYears - CONCEPTION_AGE_YEARS) * DAYS_PER_YEAR));
    const weeks = Math.floor(daysFromConception / 7);
    const days = daysFromConception % 7;
    return `Prenatal Wk ${weeks}d${days}`;
  }
  if (ageYears < 2) {
    const months = Math.floor(ageYears * 12);
    const remDays = Math.floor((ageYears * 12 - months) * 30.4);
    return months === 0 ? `${remDays} days` : `${months}m ${remDays}d`;
  }
  const yrs = Math.floor(ageYears);
  const months = Math.floor((ageYears - yrs) * 12);
  return `${yrs}y ${months}m`;
}
