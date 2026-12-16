/**
 * Zero-dependency HTML5 Canvas chart renderers for lifespan trajectories
 * and Kaplan-Meier cohort survival comparisons.
 */

import { ORGAN_SYSTEMS } from '../engine/constants.js';

function prepCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(240, Math.floor(rect.width * dpr));
  const h = Math.max(150, Math.floor(rect.height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w: rect.width, h: rect.height };
}

export function renderTrajectoryChart(canvas, history, mode = 'organs') {
  const { ctx, w, h } = prepCanvas(canvas);
  ctx.clearRect(0, 0, w, h);

  ctx.fillStyle = '#090e17';
  ctx.fillRect(0, 0, w, h);

  const pad = { top: 24, right: 16, bottom: 26, left: 38 };
  const plotW = Math.max(40, w - pad.left - pad.right);
  const plotH = Math.max(40, h - pad.top - pad.bottom);

  // Horizontal grid lines (0–100%)
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
  ctx.lineWidth = 1;
  ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = 'rgba(148, 163, 184, 0.75)';
  ctx.textAlign = 'right';

  const yMax = mode === 'growth' ? 200 : 100;
  for (let i = 0; i <= 4; i++) {
    const val = (yMax / 4) * i;
    const y = pad.top + plotH - (val / yMax) * plotH;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.fillText(mode === 'growth' ? `${val}` : `${val}%`, pad.left - 5, y + 3);
  }

  const maxAge = Math.max(20, history.length ? Math.ceil(history[history.length - 1].ageYears / 10) * 10 : 20);
  const minAge = -0.8;

  // X-axis ticks
  ctx.textAlign = 'center';
  const stepX = maxAge > 60 ? 20 : maxAge > 30 ? 10 : 5;
  for (let a = 0; a <= maxAge; a += stepX) {
    const x = pad.left + ((a - minAge) / (maxAge - minAge)) * plotW;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.beginPath();
    ctx.moveTo(x, pad.top);
    ctx.lineTo(x, pad.top + plotH);
    ctx.stroke();
    ctx.fillStyle = 'rgba(148, 163, 184, 0.75)';
    ctx.fillText(`${a}y`, x, h - 8);
  }

  // Birth vertical marker line (t = 0)
  const birthX = pad.left + ((0 - minAge) / (maxAge - minAge)) * plotW;
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(birthX, pad.top);
  ctx.lineTo(birthX, pad.top + plotH);
  ctx.stroke();
  ctx.setLineDash([]);

  if (!history || history.length < 2) {
    ctx.fillStyle = 'rgba(148, 163, 184, 0.6)';
    ctx.textAlign = 'center';
    ctx.fillText('Advance simulation to plot biological trajectory', w / 2, h / 2);
    return;
  }

  let series = [];
  if (mode === 'organs') {
    series = ORGAN_SYSTEMS.map(o => ({
      label: o.short,
      color: o.color,
      getVal: pt => pt.organs[o.key]
    }));
  } else if (mode === 'cellular') {
    series = [
      { label: 'Telomere (×8)', color: '#38bdf8', getVal: pt => (pt.telomereKb / 14) * 100 },
      { label: 'Mitochondria', color: '#34d399', getVal: pt => pt.mitochondrialEfficiency },
      { label: 'Stem Cells', color: '#a78bfa', getVal: pt => pt.stemCellPool },
      { label: 'Inflammaging', color: '#fb923c', getVal: pt => pt.inflammation },
      { label: 'Senescence×4', color: '#f43f5e', getVal: pt => Math.min(100, pt.senescentBurden * 4) }
    ];
  } else {
    series = [
      { label: 'Height (cm)', color: '#38bdf8', getVal: pt => pt.heightCm },
      { label: 'Weight (kg)', color: '#34d399', getVal: pt => pt.weightKg },
      { label: 'Systolic BP', color: '#f43f5e', getVal: pt => pt.systolicBp },
      { label: 'eGFR', color: '#fbbf24', getVal: pt => pt.egfr }
    ];
  }

  // Draw curves
  for (const s of series) {
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let i = 0; i < history.length; i++) {
      const pt = history[i];
      const x = pad.left + ((pt.ageYears - minAge) / (maxAge - minAge)) * plotW;
      const v = Math.max(0, Math.min(yMax, s.getVal(pt)));
      const y = pad.top + plotH - (v / yMax) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Compact top legend
  let lx = pad.left;
  ctx.font = '600 9.5px system-ui, sans-serif';
  ctx.textAlign = 'left';
  for (const s of series) {
    ctx.fillStyle = s.color;
    ctx.fillRect(lx, 7, 8, 8);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(s.label, lx + 11, 14);
    lx += ctx.measureText(s.label).width + 20;
    if (lx > w - 50) break;
  }
}

export function renderSurvivalChart(canvas, cohorts) {
  const { ctx, w, h } = prepCanvas(canvas);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#090e17';
  ctx.fillRect(0, 0, w, h);

  const pad = { top: 28, right: 18, bottom: 28, left: 42 };
  const plotW = Math.max(60, w - pad.left - pad.right);
  const plotH = Math.max(60, h - pad.top - pad.bottom);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = 'rgba(148, 163, 184, 0.8)';
  ctx.textAlign = 'right';

  for (let p = 0; p <= 100; p += 25) {
    const y = pad.top + plotH - (p / 100) * plotH;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.fillText(`${p}%`, pad.left - 6, y + 3);
  }

  ctx.textAlign = 'center';
  for (let a = 0; a <= 120; a += 20) {
    const x = pad.left + (a / 120) * plotW;
    ctx.beginPath();
    ctx.moveTo(x, pad.top);
    ctx.lineTo(x, pad.top + plotH);
    ctx.stroke();
    ctx.fillText(`${a}y`, x, h - 8);
  }

  // Median survival 50% dashed reference line
  const y50 = pad.top + plotH * 0.5;
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.25)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(pad.left, y50);
  ctx.lineTo(pad.left + plotW, y50);
  ctx.stroke();
  ctx.setLineDash([]);

  let lx = pad.left;
  for (const c of cohorts) {
    ctx.strokeStyle = c.color;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    c.data.survivalCurve.forEach((pt, idx) => {
      const x = pad.left + (pt.age / 120) * plotW;
      const y = pad.top + plotH - (pt.alivePct / 100) * plotH;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Legend item
    ctx.fillStyle = c.color;
    ctx.fillRect(lx, 8, 10, 10);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 10.5px system-ui, sans-serif';
    ctx.textAlign = 'left';
    const text = `${c.name} (Med ${c.data.medianLifespan}y)`;
    ctx.fillText(text, lx + 14, 16);
    lx += ctx.measureText(text).width + 24;
  }
}
