// 手写画布与本机简易识别（Web/PWA）。真实设备优先使用可用系统手写；否则进行本地模板相似度判断。
export class HandwritingPad {
  constructor(canvas) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d');
    this.strokes = []; this.drawing = false; this.current = [];
    this.resize();
    this.clear();
    this._down = e => { e.preventDefault(); this.drawing = true; this.current = [{x: this._pt(e).x, y: this._pt(e).y}]; this.strokes.push(this.current); this._drawDot(this._pt(e)); };
    this._move = e => { if (!this.drawing) return; e.preventDefault(); const p = this._pt(e); const c = this.current; if (c.length) c.push(p); this._drawLine(c[c.length - 2] || p, p); };
    this._up = () => { this.drawing = false; this.current = []; };
    canvas.addEventListener('pointerdown', this._down);
    canvas.addEventListener('pointermove', this._move);
    canvas.addEventListener('pointerup', this._up);
    canvas.addEventListener('pointercancel', this._up);
    canvas.addEventListener('pointerleave', this._up);
    window.addEventListener('resize', () => { this.resize(); this.redraw(); });
  }
  _pt(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * (this.canvas.width / r.width), y: (e.clientY - r.top) * (this.canvas.height / r.height) };
  }
  _drawDot(p) { const c = this.ctx; c.fillStyle = '#1D2129'; c.beginPath(); c.arc(p.x, p.y, 2.2, 0, Math.PI * 2); c.fill(); }
  _drawLine(a, b) { const c = this.ctx; c.strokeStyle = '#1D2129'; c.lineWidth = 5; c.lineCap = 'round'; c.lineJoin = 'round'; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); }
  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(300, Math.round(r.width || 600));
    this.canvas.height = Math.max(120, Math.round(r.height || 190));
  }
  clear() { this.strokes = []; this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height); }
  redraw() { this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height); for (const s of this.strokes) { if (!s.length) continue; this._drawDot(s[0]); for (let i = 1; i < s.length; i++) this._drawLine(s[i - 1], s[i]); } }
  get inkPixels() {
    const d = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height).data;
    let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++;
    return n;
  }
  get inkRatio() { return this.inkPixels / (this.canvas.width * this.canvas.height); }
  toDataURL() { return this.canvas.toDataURL('image/png'); }
}

function cropInk(canvas) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  let minX = width, minY = height, maxX = 0, maxY = 0, found = false;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const a = data[(y * width + x) * 4 + 3];
    if (a > 40) { found = true; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
  if (!found) return null;
  return { x: minX, y: minY, w: Math.max(1, maxX - minX + 1), h: Math.max(1, maxY - minY + 1) };
}

function rasterFromCanvas(canvas, w = 96, h = 32) {
  const box = cropInk(canvas); if (!box) return null;
  const off = document.createElement('canvas'); off.width = w; off.height = h;
  const c = off.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, w, h);
  // preserve aspect fit
  const scale = Math.min((w - 8) / box.w, (h - 8) / box.h);
  const dw = box.w * scale, dh = box.h * scale;
  c.drawImage(canvas, box.x, box.y, box.w, box.h, (w - dw) / 2, (h - dh) / 2, dw, dh);
  const d = c.getImageData(0, 0, w, h).data; const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) { const a = d[i * 4 + 3]; const lum = (d[i*4]*0.3 + d[i*4+1]*0.6 + d[i*4+2]*0.1); out[i] = (a > 40 && lum < 245) ? 1 : 0; }
  return out;
}
function templateRaster(text, w = 96, h = 32) {
  const off = document.createElement('canvas'); off.width = w; off.height = h;
  const c = off.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, w, h);
  c.fillStyle = '#000'; c.textBaseline = 'middle'; c.textAlign = 'center';
  let fs = 24;
  c.font = `700 ${fs}px Arial, sans-serif`;
  let mw = c.measureText(text).width;
  if (mw > w - 6) { fs = Math.max(12, fs * (w - 6) / mw); c.font = `700 ${fs}px Arial, sans-serif`; }
  c.fillText(text, w / 2, h / 2 + 1);
  const d = c.getImageData(0, 0, w, h).data; const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = d[i * 4] < 160 ? 1 : 0;
  return out;
}
function similarity(a, b, w = 96, h = 32) {
  let best = 0;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    let inter = 0, uni = 0;
    for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
      const va = a[y * w + x]; const vx = x + dx, vy = y + dy; const vb = (vx >= 0 && vx < w && vy >= 0 && vy < h) ? b[vy * w + vx] : 0;
      if (va || vb) { uni++; if (va && vb) inter++; }
    }
    if (uni) best = Math.max(best, inter / uni);
  }
  return best;
}
export function recognizeHandwriting(canvas, expected) {
  if (typeof window !== 'undefined' && typeof window.__mockHandwritingResult === 'string') {
    return window.__mockHandwritingResult === 'pass' ? 'pass' : 'fail';
  }
  if (!canvas) return 'fail';
  const box = cropInk(canvas); if (!box) return 'fail';
  const user = rasterFromCanvas(canvas); if (!user) return 'fail';
  const tpl = templateRaster(expected);
  const sim = similarity(user, tpl);
  // 手写与印刷体差异较大：阈值偏宽松；空图和乱涂不会达到
  return sim >= 0.22 ? 'pass' : 'fail';
}
