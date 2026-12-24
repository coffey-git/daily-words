// 美式发音 TTS、录音与本机语音识别（Web/PWA 用浏览器本机能力）
export function utteranceRate(speed = 1) {
  const v = Math.max(0.5, Math.min(1.25, Number(speed) || 1));
  return v;
}
export function speak(text, speed = 1) {
  return new Promise(resolve => {
    const rate = utteranceRate(speed);
    if (typeof window !== 'undefined' && window.__TEST_SPEECH__) {
      window.__lastSpoken = { text, speed, rate, at: Date.now() };
      (window.__spokenLog ||= []).push(text);
      setTimeout(resolve, 5);
      return;
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setTimeout(resolve, Math.max(350, text.length * 80));
      return;
    }
    try { window.speechSynthesis.cancel(); } catch (_) {}
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US';
    u.rate = rate;
    u.pitch = 1;
    const voices = window.speechSynthesis.getVoices?.() || [];
    const voice = voices.find(v => v.lang === 'en-US' && /Samantha|Alex|Ava|Allison|Susan/i.test(v.name)) || voices.find(v => v.lang === 'en-US') || null;
    if (voice) u.voice = voice;
    let done = false;
    const finish = () => { if (done) return; done = true; clearTimeout(timer); resolve(); };
    u.onend = finish; u.onerror = finish;
    const timer = setTimeout(finish, Math.max(900, text.length * 90 / Math.max(0.5, rate) + 600));
    try { window.speechSynthesis.speak(u); } catch (_) { finish(); }
  });
}
export function stopSpeak() {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try { window.speechSynthesis.cancel(); } catch (_) {}
  }
}
export function isRecognitionSupported() {
  return typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}
function norm(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9'\s]/g, '').replace(/\s+/g, ' ').trim();
}
export function recognizeWord(expected) {
  return new Promise(resolve => {
    if (typeof window !== 'undefined' && typeof window.__mockSpeechResult === 'string') {
      const r = window.__mockSpeechResult;
      setTimeout(() => resolve(r === 'unsupported' ? 'unsupported' : (r === 'pass' ? 'pass' : 'fail')), 10);
      return;
    }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { resolve('unsupported'); return; }
    let rec;
    try { rec = new SR(); } catch (_) { resolve('unsupported'); return; }
    rec.lang = 'en-US'; rec.interimResults = false; rec.maxAlternatives = 3; rec.continuous = false;
    let done = false;
    const finish = res => { if (done) return; done = true; clearTimeout(timer); try { rec.stop(); } catch (_) {} resolve(res); };
    rec.onresult = e => {
      const target = norm(expected);
      const heard = [];
      for (let i = 0; i < e.results.length; i++) {
        const result = e.results[i];
        for (let j = 0; j < result.length; j++) heard.push(result[j].transcript);
      }
      const ok = heard.some(h => norm(h) === target || norm(h).split(' ').includes(target));
      finish(ok ? 'pass' : 'fail');
    };
    rec.onerror = ev => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') finish('denied');
      else if (ev.error === 'network') finish('unsupported');
      else finish('fail');
    };
    rec.onend = () => { if (!done) finish('fail'); };
    const timer = setTimeout(() => finish('fail'), 7000);
    try { rec.start(); } catch (_) { finish('unsupported'); }
  });
}

export class AudioRecorder {
  constructor() { this.media = null; this.chunks = []; this.url = null; this.recording = false; }
  async start() {
    if (typeof window !== 'undefined' && window.__TEST_RECORDER__) {
      this.recording = true; this.url = 'mock-audio'; return true;
    }
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前浏览器不支持录音');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.chunks = [];
    this.media = new MediaRecorder(stream);
    this.media.ondataavailable = e => { if (e.data?.size) this.chunks.push(e.data); };
    await new Promise((resolve, reject) => {
      this.media.onstart = resolve; this.media.onerror = () => reject(new Error('录音失败'));
      this.media.start();
    });
    this.recording = true;
    return true;
  }
  async stop() {
    if (!this.recording) return null;
    if (typeof window !== 'undefined' && window.__TEST_RECORDER__) {
      this.recording = false; this.url = 'mock-audio'; return this.url;
    }
    await new Promise(resolve => {
      const onStop = () => { this.media.stream.getTracks().forEach(t => t.stop()); resolve(); };
      this.media.onstop = onStop; this.media.stop();
    });
    this.recording = false;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(new Blob(this.chunks, { type: this.media.mimeType || 'audio/webm' }));
    return this.url;
  }
}
