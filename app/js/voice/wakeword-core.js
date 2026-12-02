// Wake word ("Hey Cal") detection with openWakeWord models, run on this device (nothing is sent online).
// Team decision, Nov 2026: openWakeWord (open source, Apache 2.0), in the planner only (the reminder device's
// chip is too small to listen for a wake word).
//
// openWakeWord is three small neural networks in a row, run every 80 ms on the microphone sound:
//   1. melspectrogram.onnx  sound (16 kHz)            → 32 frequency bands every 10 ms
//   2. embedding_model.onnx the last 76 band frames   → 96 numbers describing the last ~0.8 s of sound
//   3. <word>.onnx           the last 16 descriptions  → a score from 0 to 1: "did someone just say the word?"
// Models 1 and 2 are shared by every wake word; only model 3 is trained for "Hey Cal" (docs/hey-cal-training.md).
// This file follows openWakeWord's own Python streaming code (openwakeword/utils.py, AudioFeatures) step by step.
// Pure: no page, no microphone. `ort` (onnxruntime-web) is passed in. Used by wakeword.js and app/tests.
//
// Track: C - Rules + voice

export const SAMPLE_RATE = 16000;
export const CHUNK = 1280;            // 80 ms of sound per step
const MEL_CONTEXT = 160 * 3;          // extra samples so the band frames join up between steps
const EMB_WINDOW = 76;                // band frames per description
const EMB_STEP = 8;                   // band frames per 80 ms step
const WORD_INPUT = 16;                // descriptions the word model looks at (~1.3 s)
const MEL_KEEP = 970, EMB_KEEP = 120; // how much history is kept

export class WakeWordDetector {
  // urls: { mel, embedding, word }; ort: the onnxruntime-web module
  constructor(ort, urls, { threshold = 0.5 } = {}) {
    this.ort = ort;
    this.urls = urls;
    this.threshold = threshold;
  }

  async load() {
    const opts = { executionProviders: ['wasm'] };
    [this.mel, this.emb, this.word] = await Promise.all([
      this.ort.InferenceSession.create(this.urls.mel, opts),
      this.ort.InferenceSession.create(this.urls.embedding, opts),
      this.ort.InferenceSession.create(this.urls.word, opts),
    ]);
    await this.reset();
  }

  // Start fresh (e.g. after a voice note): the history is filled like openWakeWord does, so the first
  // second of sound cannot trigger by itself.
  async reset() {
    this.raw = new Float32Array(0);
    this.melFrames = Array.from({ length: EMB_WINDOW }, () => new Float32Array(32).fill(1));
    this.features = [];
    this.steps = 0;
    // openWakeWord starts its description history from 4 s of quiet noise.
    const noise = new Float32Array(SAMPLE_RATE * 4);
    for (let i = 0; i < noise.length; i++) noise[i] = Math.round((Math.random() * 2 - 1) * 1000);
    for (let o = 0; o + CHUNK <= noise.length; o += CHUNK) await this.features_(noise.subarray(o, o + CHUNK));
    this.steps = 0;
  }

  async run_(session, data, dims) {
    const out = await session.run({ [session.inputNames[0]]: new this.ort.Tensor('float32', data, dims) });
    return out[session.outputNames[0]];
  }

  // One 80 ms step: new band frames and one new description.
  async features_(chunk) {
    const raw = new Float32Array(this.raw.length + chunk.length);
    raw.set(this.raw);
    raw.set(chunk, this.raw.length);
    this.raw = raw.subarray(Math.max(0, raw.length - (CHUNK + MEL_CONTEXT)));
    const melIn = this.raw.slice(Math.max(0, this.raw.length - CHUNK - MEL_CONTEXT));
    const mel = await this.run_(this.mel, melIn, [1, melIn.length]);
    const frames = mel.dims[mel.dims.length - 2];
    for (let f = 0; f < frames; f++) {
      const row = new Float32Array(32);
      for (let b = 0; b < 32; b++) row[b] = mel.data[f * 32 + b] / 10 + 2; // same scaling as openWakeWord
      this.melFrames.push(row);
    }
    if (this.melFrames.length > MEL_KEEP) this.melFrames.splice(0, this.melFrames.length - MEL_KEEP);
    if (this.melFrames.length < EMB_WINDOW) return;
    const win = new Float32Array(EMB_WINDOW * 32);
    this.melFrames.slice(-EMB_WINDOW).forEach((row, i) => win.set(row, i * 32));
    const emb = await this.run_(this.emb, win, [1, EMB_WINDOW, 32, 1]);
    this.features.push(Float32Array.from(emb.data));
    if (this.features.length > EMB_KEEP) this.features.splice(0, this.features.length - EMB_KEEP);
  }

  // chunk: CHUNK samples at 16 kHz, in the int16 range (-32768 … 32767). Returns the word's score (0–1).
  async process(chunk) {
    await this.features_(chunk);
    this.steps++;
    if (this.features.length < WORD_INPUT) return 0;
    const input = new Float32Array(WORD_INPUT * 96);
    this.features.slice(-WORD_INPUT).forEach((f, i) => input.set(f, i * 96));
    const out = await this.run_(this.word, input, [1, WORD_INPUT, 96]);
    // Like openWakeWord, the first 5 steps never count (the history is still settling).
    return this.steps < 5 ? 0 : out.data[0];
  }
}

// Float sound (-1 … 1) at the iPad's rate (usually 48 kHz) → int16-range samples at 16 kHz, smoothed first.
// Dec 2 2026: the old way only picked every 3rd sample. Hiss above 8 kHz then folded back into the voice range
// and blurred the word. With a quiet voice and faint hiss "Hey Cal" was caught 4 times in 7; smoothed, 6 in 7
// (quieter voice, more hiss: 1 in 7 → 3 in 7). Same for clear speech, and no new false starts.
// The smoothing is a standard low-pass filter (windowed sinc, Blackman window) that keeps 0–7.6 kHz, where
// speech is. It keeps the end of each sound block, so blocks join without clicks. Cost: ~0.4 ms per block.
const CUTOFF = 7600;
const clip = (v) => Math.max(-32768, Math.min(32767, v * 32767));

function lowPass(rate) {
  const n = 2 * Math.round((rate / SAMPLE_RATE) * 16) + 1; // ~97 points at 48 kHz
  const fc = CUTOFF / rate, mid = (n - 1) / 2, h = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const k = i - mid;
    const sinc = k === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * k) / (Math.PI * k);
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (n - 1));
    h[i] = sinc * w;
    sum += h[i];
  }
  for (let i = 0; i < n; i++) h[i] /= sum; // speech keeps its loudness
  return h;
}

// For a stream of sound blocks (the microphone): one per microphone, push() each block as it comes.
export class To16k {
  constructor(rate) {
    this.rate = rate;
    this.ratio = rate / SAMPLE_RATE;
    if (rate === SAMPLE_RATE) return;
    this.h = lowPass(rate);
    this.half = (this.h.length - 1) / 2;
    this.buf = new Float32Array(this.half); // quiet before the first block
    this.pos = this.half;                   // where the next 16 kHz sample is taken, in buf
  }

  at_(i) { // the smoothed sound at sample i of buf
    const { h, half, buf } = this;
    let v = 0;
    for (let j = 0; j < h.length; j++) v += h[j] * (buf[i + j - half] || 0);
    return v;
  }

  // last: no more sound after this block (a whole recording), so the end is not held back.
  push(samples, last = false) {
    if (this.rate === SAMPLE_RATE) return Float32Array.from(samples, clip);
    const buf = new Float32Array(this.buf.length + samples.length);
    buf.set(this.buf);
    buf.set(samples, this.buf.length);
    this.buf = buf;
    const end = last ? buf.length : buf.length - this.half - 1; // needs half a filter of sound after each point
    const out = [];
    while (this.pos < end) {
      const i0 = Math.floor(this.pos), t = this.pos - i0;
      out.push(clip(t ? this.at_(i0) * (1 - t) + this.at_(i0 + 1) * t : this.at_(i0)));
      this.pos += this.ratio;
    }
    const keep = Math.max(0, Math.floor(this.pos) - this.half); // drop what is no longer needed
    this.buf = buf.subarray(keep);
    this.pos -= keep;
    return Float32Array.from(out);
  }
}

// A whole recording at once (tests, files).
export const to16k = (samples, rate) => new To16k(rate).push(samples, true);
