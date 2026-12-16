/**
 * Real-time scrolling ECG (P-QRS-T complex) Canvas Monitor.
 * Responds dynamically to heartRateBpm, cardiac rhythm state, and biological death.
 */

export class EcgRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.bufferLen = 260;
    this.samples = new Float32Array(this.bufferLen);
    this.cursor = 0;
    this.cyclePhase = 0;
    this.sampleAccum = 0;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(200, Math.floor(rect.width * dpr));
    const h = Math.max(60, Math.floor(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { width: rect.width, height: rect.height };
  }

  _pqrstValue(p, rhythm) {
    // p in [0, 1) representing one cardiac cycle
    if (rhythm === 'none' || rhythm === 'asystole') return 0;

    if (rhythm === 'agonal') {
      // Wide irregular agonal escape complex
      if (p > 0.15 && p < 0.45) {
        return Math.sin(((p - 0.15) / 0.3) * Math.PI) * 0.55 - 0.15 * Math.sin(p * 30);
      }
      return 0.03 * Math.sin(p * 40);
    }

    // Standard P-QRS-T Gaussian morphology
    const gauss = (x, mu, sigma, amp) => amp * Math.exp(-0.5 * Math.pow((x - mu) / sigma, 2));
    let v = 0;
    v += gauss(p, 0.16, 0.025, 0.14);   // P wave
    v += gauss(p, 0.25, 0.009, -0.14);  // Q dip
    v += gauss(p, 0.28, 0.011, 0.96);   // R peak
    v += gauss(p, 0.31, 0.010, -0.26);  // S dip
    v += gauss(p, 0.48, 0.042, 0.26);   // T wave

    if (rhythm === 'arrhythmic') {
      v += 0.035 * Math.sin(p * Math.PI * 14);
    }
    return v;
  }

  render(snapshot, dtSec) {
    const { width: w, height: h } = this.resize();
    const ctx = this.ctx;

    const hr = snapshot.alive ? snapshot.vitals.heartRateBpm : 0;
    const rhythm = snapshot.alive ? snapshot.vitals.rhythm : 'asystole';

    // Advance samples at 75 samples/sec
    this.sampleAccum += dtSec * 75;
    const steps = Math.min(8, Math.floor(this.sampleAccum));
    this.sampleAccum -= steps;

    for (let i = 0; i < steps; i++) {
      if (hr > 0) {
        const jitter = rhythm === 'arrhythmic' ? 1 + 0.14 * Math.sin(this.cursor * 0.21) : 1;
        this.cyclePhase = (this.cyclePhase + (hr / 60) * (1 / 75) * jitter) % 1;
      } else {
        this.cyclePhase = 0;
      }
      this.samples[this.cursor] = this._pqrstValue(this.cyclePhase, rhythm);
      this.cursor = (this.cursor + 1) % this.bufferLen;
    }

    // Draw background & medical ECG grid
    ctx.fillStyle = '#070b12';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(52, 211, 153, 0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x < w; x += 18) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = 0; y < h; y += 18) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();

    // Waveform color
    const lineColor = !snapshot.alive
      ? '#f43f5e'
      : rhythm === 'agonal'
      ? '#fb923c'
      : rhythm === 'fetal'
      ? '#a78bfa'
      : '#34d399';

    const midY = h * 0.62;
    const amp = h * 0.44;
    const dx = w / (this.bufferLen - 1);

    // Draw trace with sweep gap after cursor
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = lineColor;
    ctx.shadowColor = lineColor;
    ctx.shadowBlur = 6;

    ctx.beginPath();
    let started = false;
    for (let i = 0; i < this.bufferLen; i++) {
      const distAhead = (i - this.cursor + this.bufferLen) % this.bufferLen;
      if (distAhead < 10) {
        started = false;
        continue;
      }
      const x = i * dx;
      const y = midY - this.samples[i] * amp;
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Bright leading sweep dot
    const leadIdx = (this.cursor - 1 + this.bufferLen) % this.bufferLen;
    const lx = leadIdx * dx;
    const ly = midY - this.samples[leadIdx] * amp;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(lx, ly, 2.6, 0, Math.PI * 2);
    ctx.fill();

    // Label overlay
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
    ctx.textAlign = 'left';
    const rhythmLabel =
      rhythm === 'none'
        ? 'LEAD II · PRE-CARDIAC'
        : rhythm === 'fetal'
        ? 'FETAL DOPPLER · SINUS'
        : `LEAD II · ${rhythm.toUpperCase()}`;
    ctx.fillText(rhythmLabel, 8, 14);

    ctx.textAlign = 'right';
    ctx.fillStyle = lineColor;
    ctx.fillText(`${hr} BPM`, w - 8, 14);
  }
}
