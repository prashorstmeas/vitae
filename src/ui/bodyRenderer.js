/**
 * HTML5 Canvas Biological Renderer
 * Renders the human organism continuously from a 140µm single-cell zygote
 * through cleavage, embryogenesis, fetal gestation, infancy, childhood,
 * adolescence, peak adulthood, senescence, and biological death.
 */

import { clamp, lerp, smoothstep } from '../engine/prng.js';

function healthColor(reserve, alpha = 1) {
  const r = clamp(reserve, 0, 100);
  if (r >= 75) return `rgba(52, 211, 153, ${alpha})`;   // Emerald
  if (r >= 50) return `rgba(250, 204, 21, ${alpha})`;   // Amber
  if (r >= 28) return `rgba(251, 146, 60, ${alpha})`;   // Orange
  return `rgba(244, 63, 94, ${alpha})`;                 // Crimson
}

export class BodyRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.phase = 0;          // Continuous animation time (seconds)
    this.heartPhase = 0;     // Accumulates cardiac cycles
    this.breathPhase = 0;    // Accumulates respiratory cycles
    this.particles = this._initParticles(48);
  }

  _initParticles(count) {
    const arr = [];
    for (let i = 0; i < count; i++) {
      arr.push({
        angle: (i / count) * Math.PI * 2,
        radius: 0.25 + ((i * 37) % 100) / 140,
        speed: 0.15 + ((i * 19) % 100) / 280,
        yNorm: ((i * 53) % 100) / 100,
        size: 1.4 + ((i * 13) % 10) / 5
      });
    }
    return arr;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(300, Math.floor(rect.width * dpr));
    const h = Math.max(320, Math.floor(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { width: rect.width, height: rect.height };
  }

  render(snapshot, dtSec) {
    const { width: w, height: h } = this.resize();
    const ctx = this.ctx;

    this.phase += dtSec;
    if (snapshot.alive && snapshot.vitals.heartRateBpm > 0) {
      this.heartPhase += dtSec * (snapshot.vitals.heartRateBpm / 60) * Math.PI * 2;
    }
    if (snapshot.alive && snapshot.vitals.respiratoryRate > 0) {
      this.breathPhase += dtSec * (snapshot.vitals.respiratoryRate / 60) * Math.PI * 2;
    }

    // Background biomedical grid + radial glow
    ctx.clearRect(0, 0, w, h);
    this._drawBackdrop(ctx, w, h, snapshot);

    const cx = w * 0.5;
    const cy = h * 0.5;

    if (snapshot.ageYears < 0) {
      const gw = snapshot.gestationWeeks;
      if (gw < 2.2) {
        this._drawZygoteBlastocyst(ctx, cx, cy, Math.min(w, h) * 0.34, gw, snapshot);
      } else if (gw < 8.5) {
        this._drawEmbryo(ctx, cx, cy, Math.min(w, h) * 0.36, gw, snapshot);
      } else {
        this._drawFetus(ctx, cx, cy, Math.min(w, h) * 0.38, gw, snapshot);
      }
    } else {
      this._drawPostnatalHuman(ctx, cx, cy, w, h, snapshot);
    }

    this._drawScaleHUD(ctx, w, h, snapshot);
  }

  _drawBackdrop(ctx, w, h, snapshot) {
    const stageColor = snapshot.alive ? snapshot.stage.color : '#64748b';
    const grad = ctx.createRadialGradient(w * 0.5, h * 0.48, 12, w * 0.5, h * 0.5, Math.max(w, h) * 0.58);
    grad.addColorStop(0, snapshot.alive ? 'rgba(18, 34, 54, 0.72)' : 'rgba(20, 24, 34, 0.75)');
    grad.addColorStop(1, 'rgba(7, 11, 18, 0.96)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle diagnostic grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.055)';
    ctx.lineWidth = 1;
    const step = 32;
    ctx.beginPath();
    for (let x = step; x < w; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = step; y < h; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();

    // Soft ambient aura ring behind specimen
    ctx.save();
    ctx.strokeStyle = stageColor;
    ctx.globalAlpha = snapshot.alive ? 0.14 : 0.06;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 8]);
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.5, Math.min(w, h) * 0.41, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  _drawZygoteBlastocyst(ctx, cx, cy, r, gestWeeks, snapshot) {
    const days = snapshot.gestationDays;
    ctx.save();
    ctx.translate(cx, cy);

    // Zona pellucida outer glowing halo
    const glow = ctx.createRadialGradient(0, 0, r * 0.65, 0, 0, r * 1.25);
    glow.addColorStop(0, 'rgba(56, 189, 248, 0.08)');
    glow.addColorStop(0.75, 'rgba(56, 189, 248, 0.22)');
    glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.25, 0, Math.PI * 2);
    ctx.fill();

    // Zona membrane ring
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.65)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.92, 0, Math.PI * 2);
    ctx.stroke();

    if (days < 1.2) {
      // Fertilization: single diploid zygote + pronuclei merging + fading sperm tail
      const merge = smoothstep(0, 1.2, days);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
      ctx.fill();

      // Two pronuclei fusing into one
      const sep = lerp(r * 0.22, 0, merge);
      for (const side of [-1, 1]) {
        ctx.fillStyle = side < 0 ? 'rgba(129, 140, 248, 0.75)' : 'rgba(56, 189, 248, 0.8)';
        ctx.beginPath();
        ctx.arc(side * sep, Math.sin(this.phase * 2) * 3, r * 0.21, 0, Math.PI * 2);
        ctx.fill();
      }

      // Approaching sperm silhouettes at conception
      if (days < 0.6) {
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.55)';
        ctx.lineWidth = 1.6;
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + this.phase * 0.35;
          const dist = r * (0.98 + 0.22 * (1 - days));
          const sx = Math.cos(a) * dist;
          const sy = Math.sin(a) * dist;
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.quadraticCurveTo(
            sx + Math.cos(a) * 18 + Math.sin(this.phase * 9 + i) * 5,
            sy + Math.sin(a) * 18 + Math.cos(this.phase * 9 + i) * 5,
            sx + Math.cos(a) * 34,
            sy + Math.sin(a) * 34
          );
          ctx.stroke();
        }
      }
    } else if (days < 5.5) {
      // Mitotic cleavage: 2 -> 4 -> 8 -> 16 blastomeres (morula)
      const count = days < 2 ? 2 : days < 3 ? 4 : days < 4.2 ? 8 : 16;
      const cellR = count === 2 ? r * 0.42 : count === 4 ? r * 0.34 : count === 8 ? r * 0.26 : r * 0.19;
      for (let i = 0; i < count; i++) {
        const ring = count === 16 && i >= 10 ? 0.24 : count === 16 ? 0.56 : 0.36;
        const idx = count === 16 && i >= 10 ? i - 10 : i;
        const total = count === 16 && i >= 10 ? 6 : count === 16 ? 10 : count;
        const angle = (idx / total) * Math.PI * 2 + this.phase * 0.25;
        const bx = Math.cos(angle) * r * ring;
        const by = Math.sin(angle) * r * ring;

        const cg = ctx.createRadialGradient(bx - cellR * 0.25, by - cellR * 0.25, 2, bx, by, cellR);
        cg.addColorStop(0, 'rgba(186, 230, 253, 0.92)');
        cg.addColorStop(0.65, 'rgba(56, 189, 248, 0.55)');
        cg.addColorStop(1, 'rgba(99, 102, 241, 0.28)');
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(bx, by, cellR, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.45)';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Nucleus dot
        ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
        ctx.beginPath();
        ctx.arc(bx, by, cellR * 0.24, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Blastocyst: trophoblast outer ring, fluid-filled blastocoel, inner cell mass (embryoblast)
      ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.85, 0, Math.PI * 2);
      ctx.fill();

      // Trophoblast ring cells
      const nTroph = 24;
      for (let i = 0; i < nTroph; i++) {
        const a = (i / nTroph) * Math.PI * 2 + this.phase * 0.12;
        const tx = Math.cos(a) * r * 0.78;
        const ty = Math.sin(a) * r * 0.78;
        ctx.fillStyle = 'rgba(96, 165, 250, 0.65)';
        ctx.beginPath();
        ctx.arc(tx, ty, r * 0.085, 0, Math.PI * 2);
        ctx.fill();
      }

      // Inner cell mass cluster at upper-left pole
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        const rad = (i % 3) * r * 0.11;
        const ix = -r * 0.26 + Math.cos(a) * rad;
        const iy = -r * 0.24 + Math.sin(a) * rad * 0.75;
        ctx.fillStyle = 'rgba(167, 139, 250, 0.88)';
        ctx.beginPath();
        ctx.arc(ix, iy, r * 0.11, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  _drawEmbryo(ctx, cx, cy, r, gestWeeks, snapshot) {
    const t = smoothstep(2.2, 8.5, gestWeeks);
    const beat = snapshot.vitals.heartRateBpm > 0 ? Math.pow(Math.max(0, Math.sin(this.heartPhase)), 6) : 0;

    ctx.save();
    ctx.translate(cx, cy);

    // Amniotic sac glow
    const sacGrad = ctx.createRadialGradient(0, 0, r * 0.15, 0, 0, r * 1.15);
    sacGrad.addColorStop(0, 'rgba(129, 140, 248, 0.16)');
    sacGrad.addColorStop(0.85, 'rgba(56, 189, 248, 0.08)');
    sacGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = sacGrad;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.15, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(165, 180, 252, 0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.02, 0, Math.PI * 2);
    ctx.stroke();

    // C-shaped embryonic spine & body curve
    const scale = lerp(0.55, 0.96, t);
    ctx.scale(scale, scale);

    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(199, 210, 254, 0.26)';
    ctx.lineWidth = r * 0.42;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.44, -Math.PI * 0.65, Math.PI * 0.72);
    ctx.stroke();

    // Glowing neural tube along dorsal ridge
    ctx.strokeStyle = 'rgba(167, 139, 250, 0.82)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.56, -Math.PI * 0.65, Math.PI * 0.72);
    ctx.stroke();

    // Somites along dorsal curve
    const somites = Math.floor(lerp(6, 18, t));
    for (let i = 0; i < somites; i++) {
      const a = lerp(-Math.PI * 0.4, Math.PI * 0.62, i / Math.max(1, somites - 1));
      ctx.fillStyle = 'rgba(224, 231, 255, 0.55)';
      ctx.beginPath();
      ctx.arc(Math.cos(a) * r * 0.50, Math.sin(a) * r * 0.50, 4.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Cranial prominence (forebrain/midbrain)
    const hx = Math.cos(-Math.PI * 0.68) * r * 0.45;
    const hy = Math.sin(-Math.PI * 0.68) * r * 0.45;
    ctx.fillStyle = 'rgba(167, 139, 250, 0.48)';
    ctx.beginPath();
    ctx.arc(hx, hy, r * lerp(0.22, 0.34, t), 0, Math.PI * 2);
    ctx.fill();

    // Optic vesicle (eye spot) after week 5
    if (gestWeeks > 4.5) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.beginPath();
      ctx.arc(hx - r * 0.08, hy + r * 0.04, r * 0.055, 0, Math.PI * 2);
      ctx.fill();
    }

    // Primitive beating heart tube!
    const heartX = -r * 0.14;
    const heartY = -r * 0.04;
    const heartR = r * (0.13 + 0.055 * beat);
    const hg = ctx.createRadialGradient(heartX, heartY, 2, heartX, heartY, heartR * 2.2);
    hg.addColorStop(0, `rgba(244, 63, 94, ${0.9 + 0.1 * beat})`);
    hg.addColorStop(0.5, `rgba(244, 63, 94, ${0.42 + 0.25 * beat})`);
    hg.addColorStop(1, 'rgba(244, 63, 94, 0)');
    ctx.fillStyle = hg;
    ctx.beginPath();
    ctx.arc(heartX, heartY, heartR * 2.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#fb7185';
    ctx.beginPath();
    ctx.arc(heartX, heartY, heartR * 0.65, 0, Math.PI * 2);
    ctx.fill();

    // Umbilical stalk / yolk sac
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.55)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-r * 0.05, r * 0.22);
    ctx.quadraticCurveTo(-r * 0.45, r * 0.55, -r * 0.72, r * 0.45);
    ctx.stroke();

    ctx.restore();
  }

  _drawFetus(ctx, cx, cy, r, gestWeeks, snapshot) {
    const t = smoothstep(8.5, 40, gestWeeks);
    const beat = snapshot.alive ? Math.pow(Math.max(0, Math.sin(this.heartPhase)), 6) : 0;

    ctx.save();
    ctx.translate(cx, cy);

    // Uterine amniotic sac
    const sacR = r * 1.12;
    const sacGrad = ctx.createRadialGradient(0, 0, r * 0.15, 0, 0, sacR);
    sacGrad.addColorStop(0, 'rgba(167, 139, 250, 0.15)');
    sacGrad.addColorStop(0.8, 'rgba(99, 102, 241, 0.09)');
    sacGrad.addColorStop(1, 'rgba(56, 189, 248, 0.01)');
    ctx.fillStyle = sacGrad;
    ctx.beginPath();
    ctx.arc(0, 0, sacR, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(167, 139, 250, 0.36)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, sacR * 0.96, 0, Math.PI * 2);
    ctx.stroke();

    // Gentle floating motion in amniotic fluid
    const bob = Math.sin(this.phase * 1.1) * 4;
    const scale = lerp(0.58, 1.0, t);
    ctx.translate(0, bob);
    ctx.scale(scale, scale);

    // Pulsating umbilical cord
    ctx.strokeStyle = `rgba(244, 114, 182, ${0.45 + 0.35 * beat})`;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-r * 0.04, r * 0.25);
    ctx.bezierCurveTo(-r * 0.55, r * 0.45, -r * 0.75, -r * 0.15, -r * 0.92, -r * 0.28);
    ctx.stroke();

    // Curled fetal body silhouette
    ctx.fillStyle = 'rgba(196, 181, 253, 0.22)';
    ctx.strokeStyle = 'rgba(196, 181, 253, 0.65)';
    ctx.lineWidth = 2;

    // Head (large fetal cranial proportion)
    const headY = -r * 0.38;
    const headR = r * lerp(0.32, 0.29, t);
    ctx.beginPath();
    ctx.arc(r * 0.06, headY, headR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Glowing fetal brain inside cranium
    const brainG = ctx.createRadialGradient(r * 0.08, headY - 4, 2, r * 0.08, headY, headR * 0.82);
    brainG.addColorStop(0, `rgba(192, 132, 252, ${0.45 + 0.4 * (snapshot.organs.nervous / 100)})`);
    brainG.addColorStop(1, 'rgba(139, 92, 246, 0.05)');
    ctx.fillStyle = brainG;
    ctx.beginPath();
    ctx.arc(r * 0.08, headY - 2, headR * 0.78, 0, Math.PI * 2);
    ctx.fill();

    // Torso (curled oval)
    ctx.fillStyle = 'rgba(196, 181, 253, 0.22)';
    ctx.beginPath();
    ctx.ellipse(r * 0.12, r * 0.16, r * 0.26, r * 0.38, -0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Curled limbs (arms & knees tucked in)
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(216, 180, 254, 0.55)';
    ctx.lineWidth = r * 0.11;
    // Arm
    ctx.beginPath();
    ctx.moveTo(r * 0.06, -r * 0.02);
    ctx.quadraticCurveTo(-r * 0.20, r * 0.06, -r * 0.14, -r * 0.12);
    ctx.stroke();
    // Leg tucked
    ctx.beginPath();
    ctx.moveTo(r * 0.06, r * 0.44);
    ctx.quadraticCurveTo(-r * 0.28, r * 0.48, -r * 0.18, r * 0.24);
    ctx.stroke();

    // Fetal lungs maturing (glow brightens after week 24 surfactant onset!)
    const lungMat = snapshot.organs.respiratory / 100;
    ctx.fillStyle = `rgba(56, 189, 248, ${0.15 + 0.55 * lungMat})`;
    ctx.beginPath();
    ctx.ellipse(r * 0.16, r * 0.04, r * 0.11, r * 0.14, -0.1, 0, Math.PI * 2);
    ctx.fill();

    // Beating fetal heart + expanding pulse wave
    const hx = r * 0.04;
    const hy = r * 0.04;
    ctx.strokeStyle = `rgba(244, 63, 94, ${0.55 * (1 - beat)})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(hx, hy, r * (0.09 + 0.26 * beat), 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#f43f5e';
    ctx.beginPath();
    ctx.arc(hx, hy, r * (0.085 + 0.028 * beat), 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  _drawPostnatalHuman(ctx, cx, cy, w, h, snapshot) {
    const age = snapshot.ageYears;
    const alive = snapshot.alive;
    const sex = snapshot.genetics.sex;
    const organs = snapshot.organs;

    // Proportional stature scaling (infant appears visibly smaller & rounder, growing to adult, slightly stooping in elderly)
    const heightScale = clamp(lerp(0.56, 1.0, smoothstep(0, 19, age)), 0.54, 1.0);
    const totalH = Math.min(h * 0.78, 430) * heightScale;

    // Head-to-body ratio evolves biologically (1:4.2 infant → 1:7.2 adult)
    const headRatio = lerp(0.21, 0.135, smoothstep(0, 18, age));
    const headR = totalH * headRatio * 0.52;

    // Slight age-related kyphosis (forward/downward hunch) after 68
    const kyphosis = age > 68 ? smoothstep(68, 105, age) * 12 : 0;

    // Body width proportions by sex, muscle & adiposity
    const shoulderMult = (sex === 'XY' ? 0.24 : 0.20) * lerp(0.85, 1.04, smoothstep(0, 20, age));
    const hipMult = (sex === 'XX' ? 0.21 : 0.18) * lerp(0.85, 1.04, smoothstep(0, 20, age));
    const bmiAdjust = clamp(1 + (snapshot.body.bmi - 22) * 0.018, 0.82, 1.24);
    const shoulderW = totalH * shoulderMult * bmiAdjust;
    const hipW = totalH * hipMult * bmiAdjust;

    const topY = cy - totalH * 0.48 + kyphosis * 0.4;
    const headY = topY + headR;
    const neckY = headY + headR * 1.12;
    const shoulderY = neckY + totalH * 0.035;
    const chestY = shoulderY + totalH * 0.11;
    const waistY = shoulderY + totalH * 0.26;
    const hipY = shoulderY + totalH * 0.34;
    const kneeY = hipY + totalH * 0.23;
    const footY = topY + totalH;

    const beat = alive && snapshot.vitals.heartRateBpm > 0 ? Math.pow(Math.max(0, Math.sin(this.heartPhase)), 7) : 0;
    const breath = alive ? Math.sin(this.breathPhase) : 0;

    ctx.save();

    // 1. Cellular & Senescent Aura particles surrounding/within body
    this._drawCellularParticles(ctx, cx, cy, shoulderW * 2.1, totalH * 0.48, snapshot);

    // 2. Translucent anatomical silhouette
    const bodyFill = alive ? 'rgba(30, 41, 59, 0.52)' : 'rgba(30, 41, 59, 0.30)';
    const bodyStroke = alive
      ? healthColor(snapshot.systemicReserve, 0.55)
      : 'rgba(100, 116, 139, 0.45)';

    ctx.fillStyle = bodyFill;
    ctx.strokeStyle = bodyStroke;
    ctx.lineWidth = 2;

    // Head
    ctx.beginPath();
    ctx.arc(cx + kyphosis * 0.25, headY, headR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Torso path
    ctx.beginPath();
    ctx.moveTo(cx - headR * 0.38, neckY);
    ctx.lineTo(cx - shoulderW, shoulderY);
    ctx.quadraticCurveTo(cx - shoulderW * 0.92, waistY, cx - hipW, hipY);
    ctx.lineTo(cx + hipW, hipY);
    ctx.quadraticCurveTo(cx + shoulderW * 0.92, waistY, cx + shoulderW, shoulderY);
    ctx.lineTo(cx + headR * 0.38, neckY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Arms & Legs (clean anatomical limb capsules)
    const armW = Math.max(7, totalH * 0.044 * bmiAdjust);
    const legW = Math.max(9, totalH * 0.062 * bmiAdjust);
    ctx.lineCap = 'round';
    ctx.strokeStyle = bodyStroke;

    for (const side of [-1, 1]) {
      // Arm
      ctx.lineWidth = armW;
      ctx.strokeStyle = bodyFill;
      ctx.beginPath();
      ctx.moveTo(cx + side * (shoulderW * 0.92), shoulderY + 4);
      ctx.quadraticCurveTo(
        cx + side * (shoulderW * 1.18),
        waistY,
        cx + side * (hipW * 1.24),
        hipY + totalH * 0.11
      );
      ctx.stroke();

      ctx.lineWidth = 1.6;
      ctx.strokeStyle = bodyStroke;
      ctx.stroke();

      // Leg
      ctx.lineWidth = legW;
      ctx.strokeStyle = bodyFill;
      ctx.beginPath();
      ctx.moveTo(cx + side * (hipW * 0.52), hipY);
      ctx.lineTo(cx + side * (hipW * 0.56), kneeY);
      ctx.lineTo(cx + side * (hipW * 0.48), footY);
      ctx.stroke();

      ctx.lineWidth = 1.6;
      ctx.strokeStyle = bodyStroke;
      ctx.stroke();
    }

    // 3. INTERNAL SKELETAL SPINE (luminance reflects Bone Mineral Density T-score)
    const bmdAlpha = alive ? clamp(0.18 + (snapshot.body.bmdTScore + 3.5) * 0.11, 0.12, 0.65) : 0.12;
    ctx.strokeStyle = `rgba(226, 232, 240, ${bmdAlpha})`;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx, neckY);
    ctx.quadraticCurveTo(cx - kyphosis * 0.4, chestY, cx, hipY - 4);
    ctx.stroke();

    // 4. CENTRAL ARTERIAL VASCULAR TREE (pulsing with heartbeat)
    const vascAlpha = alive ? 0.25 + 0.45 * beat : 0.08;
    ctx.strokeStyle = `rgba(244, 63, 94, ${vascAlpha})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx + 3, chestY);
    ctx.lineTo(cx, neckY - 2);
    ctx.moveTo(cx + 2, chestY);
    ctx.lineTo(cx + 2, hipY);
    ctx.lineTo(cx - hipW * 0.45, kneeY);
    ctx.moveTo(cx + 2, hipY);
    ctx.lineTo(cx + hipW * 0.45, kneeY);
    ctx.stroke();

    // 5. BRAIN & SYNAPTIC ACTIVITY
    const brainX = cx + kyphosis * 0.25;
    const brainR = headR * 0.74;
    const neuroHealth = alive ? organs.nervous : 0;
    const brainGrad = ctx.createRadialGradient(brainX, headY - 2, 1, brainX, headY, brainR);
    brainGrad.addColorStop(0, alive ? `rgba(192, 132, 252, ${0.35 + 0.55 * (neuroHealth / 100)})` : 'rgba(100,116,139,0.2)');
    brainGrad.addColorStop(1, 'rgba(139, 92, 246, 0.04)');
    ctx.fillStyle = brainGrad;
    ctx.beginPath();
    ctx.arc(brainX, headY - 1, brainR, 0, Math.PI * 2);
    ctx.fill();

    // Firing synaptic sparks (higher in toddler synaptogenesis & healthy adult, dimmer in neurodegeneration)
    if (alive && neuroHealth > 15) {
      const sparkCount = Math.round(clamp(snapshot.body.synapticDensity / 22, 2, 8));
      ctx.fillStyle = '#e9d5ff';
      for (let i = 0; i < sparkCount; i++) {
        const a = this.phase * (1.8 + i * 0.4) + i * 1.9;
        const rad = brainR * (0.25 + 0.55 * ((i * 29) % 10) / 10);
        const pulse = Math.max(0, Math.sin(this.phase * 5 + i * 2.3));
        ctx.globalAlpha = pulse * (neuroHealth / 100);
        ctx.beginPath();
        ctx.arc(brainX + Math.cos(a) * rad, headY - 1 + Math.sin(a) * rad * 0.8, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // 6. LUNGS (expanding & contracting with live respiratoryRate)
    const lungScale = 1 + 0.075 * breath;
    const lungW = shoulderW * 0.36 * lungScale;
    const lungH = totalH * 0.095 * lungScale;
    const lungColor = alive
      ? `rgba(56, 189, 248, ${0.18 + 0.52 * (organs.respiratory / 100)})`
      : 'rgba(100, 116, 139, 0.16)';
    ctx.fillStyle = lungColor;
    ctx.strokeStyle = alive ? 'rgba(125, 211, 252, 0.55)' : 'rgba(100, 116, 139, 0.25)';
    ctx.lineWidth = 1.2;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(cx + side * shoulderW * 0.36, chestY + 2, lungW, lungH, side * 0.12, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 7. HEART (anatomically slightly left of midline, pulsing at real-time BPM)
    const heartX = cx + shoulderW * 0.12;
    const heartY = chestY + 5;
    const heartR = Math.max(6, shoulderW * 0.21) * (1 + 0.24 * beat);

    if (alive) {
      // Cardiac pulse shockwave ring
      ctx.strokeStyle = `rgba(244, 63, 94, ${0.55 * (1 - beat)})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(heartX, heartY, heartR * (1.1 + 1.4 * beat), 0, Math.PI * 2);
      ctx.stroke();
    }

    const heartGrad = ctx.createRadialGradient(heartX, heartY, 1, heartX, heartY, heartR * 1.4);
    heartGrad.addColorStop(0, alive ? '#fb7185' : '#64748b');
    heartGrad.addColorStop(0.6, alive ? healthColor(organs.cardiovascular, 0.85) : 'rgba(71,85,105,0.5)');
    heartGrad.addColorStop(1, 'rgba(244, 63, 94, 0)');
    ctx.fillStyle = heartGrad;
    ctx.beginPath();
    ctx.arc(heartX, heartY, heartR * 1.35, 0, Math.PI * 2);
    ctx.fill();

    // 8. LIVER & KIDNEYS (Renal / Hepatic reserve)
    const renalAlpha = alive ? 0.22 + 0.55 * (organs.renalHepatic / 100) : 0.15;
    ctx.fillStyle = `rgba(251, 146, 60, ${renalAlpha})`;
    // Liver (viewer's left / anatomical right upper abdomen)
    ctx.beginPath();
    ctx.ellipse(cx - shoulderW * 0.26, waistY - totalH * 0.035, shoulderW * 0.28, totalH * 0.032, -0.15, 0, Math.PI * 2);
    ctx.fill();
    // Paired kidneys
    ctx.fillStyle = `rgba(249, 115, 22, ${renalAlpha})`;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(cx + side * shoulderW * 0.24, waistY + totalH * 0.02, shoulderW * 0.11, totalH * 0.025, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 9. DEATH OVERLAY BANNER ON CANVAS
    if (!alive) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
      ctx.strokeStyle = 'rgba(244, 63, 94, 0.7)';
      ctx.lineWidth = 1.5;
      const bw = 240;
      const bh = 54;
      ctx.beginPath();
      ctx.roundRect(cx - bw / 2, cy - bh / 2, bw, bh, 10);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#fda4af';
      ctx.font = '700 13px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('BIOLOGICAL DEATH — ASYSTOLE', cx, cy - 6);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '500 11px system-ui, sans-serif';
      ctx.fillText(snapshot.causeOfDeath || 'Multi-Organ Failure', cx, cy + 14);
    }

    ctx.restore();
  }

  _drawCellularParticles(ctx, cx, cy, rx, ry, snapshot) {
    const alive = snapshot.alive;
    const senRatio = clamp(snapshot.cellular.senescentBurden / 16, 0, 1);
    const immuneActive = snapshot.organs.immune / 100;

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const a = p.angle + this.phase * p.speed * (alive ? 1 : 0.05);
      const px = cx + Math.cos(a) * rx * p.radius;
      const py = cy + (p.yNorm - 0.5) * ry * 1.9 + Math.sin(a * 1.5) * 8;

      const isSenescent = i / this.particles.length < senRatio;
      if (isSenescent) {
        ctx.fillStyle = alive ? 'rgba(251, 146, 60, 0.65)' : 'rgba(148, 163, 184, 0.2)';
      } else {
        ctx.fillStyle = alive ? `rgba(52, 211, 153, ${0.15 + 0.35 * immuneActive})` : 'rgba(100, 116, 139, 0.15)';
      }
      ctx.beginPath();
      ctx.arc(px, py, isSenescent ? p.size * 1.35 : p.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  _drawScaleHUD(ctx, w, h, snapshot) {
    ctx.save();
    // Bottom-left physical scale indicator
    const cm = snapshot.body.heightCm;
    const scaleText =
      cm < 0.1
        ? `Scale: ${(cm * 10000).toFixed(0)} µm`
        : cm < 10
        ? `Length: ${(cm * 10).toFixed(1)} mm`
        : `Stature: ${cm.toFixed(1)} cm`;

    const cellExp = Math.log10(Math.max(1, snapshot.cellular.cellCount));
    const cellText =
      snapshot.cellular.cellCount < 1000
        ? `Cells: ${Math.round(snapshot.cellular.cellCount)}`
        : `Cells: ~10^${cellExp.toFixed(1)}`;

    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
    ctx.textAlign = 'left';
    ctx.fillText(scaleText, 14, h - 28);
    ctx.fillText(cellText, 14, h - 12);

    // Bottom-right specimen status
    ctx.textAlign = 'right';
    ctx.fillStyle = snapshot.alive ? snapshot.stage.color : '#f43f5e';
    ctx.fillText(snapshot.alive ? snapshot.stage.name.toUpperCase() : 'DECEASED', w - 14, h - 28);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
    ctx.fillText(
      `Sex: ${snapshot.genetics.sex} · DNAm Age: ${snapshot.cellular.epigeneticAge.toFixed(1)}y`,
      w - 14,
      h - 12
    );
    ctx.restore();
  }
}
