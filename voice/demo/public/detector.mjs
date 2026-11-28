const rate = 16_000;
const frameSize = 320; // 20 ms
const preRoll = 12;
const endSilence = 27;
const keepTail = 8;
const speechLimit = 15 * rate / frameSize;

export function wav(frames) {
  const samples = frames.reduce((n, frame) => n + frame.length, 0);
  const result = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(result);
  const tag = (offset, text) => [...text].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  tag(0, 'RIFF'); view.setUint32(4, result.byteLength - 8, true);
  tag(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  tag(36, 'data'); view.setUint32(40, samples * 2, true);
  let offset = 44;
  for (const frame of frames) for (const x of frame) {
    view.setInt16(offset, Math.max(-32768, Math.min(32767, Math.round(x * 32768))), true);
    offset += 2;
  }
  return result;
}

// Worklet-side detection: quiet-room noise floor, consecutive speech frames,
// and a small ring buffer to retain consonants before the speech threshold.
export class Detector {
  constructor(inputRate, emit) {
    this.emit = emit;
    this.step = inputRate / rate;
    this.reset();
  }

  reset() {
    this.phase = this.sum = this.count = this.offset = this.onset = this.quiet = 0;
    this.floor = 0.001;
    this.frame = new Float32Array(frameSize);
    this.ring = [];
    this.recording = null;
    this.waitForQuiet = false;
  }

  process(samples) {
    for (const sample of samples) {
      this.sum += sample;
      this.count++;
      this.phase++;
      if (this.phase < this.step) continue;
      this.phase -= this.step;
      this.frame[this.offset++] = this.sum / this.count;
      this.sum = this.count = 0;
      if (this.offset === frameSize) {
        this.analyze(this.frame);
        this.frame = new Float32Array(frameSize);
        this.offset = 0;
      }
    }
  }

  analyze(frame) {
    let squares = 0, avg = 0, crossings = 0;
    for (let i = 0; i < frame.length; i++) {
      squares += frame[i] ** 2;
      avg += frame[i];
      if (i && (frame[i] >= 0) !== (frame[i - 1] >= 0)) crossings++;
    }
    const rms = Math.sqrt(Math.max(0, squares / frame.length - (avg / frame.length) ** 2));
    const threshold = Math.max(this.recording ? 0.005 : 0.008, this.floor * (this.recording ? 2.5 : 4));
    const speech = rms > threshold && crossings >= 2 && crossings < frame.length / 2;
    this.quiet = speech ? 0 : this.quiet + 1;
    if (this.waitForQuiet) {
      if (this.quiet >= endSilence) this.waitForQuiet = false;
      return;
    }
    if (this.recording) {
      this.recording.push(frame);
      const capped = this.recording.length >= speechLimit;
      if (capped || this.quiet >= endSilence) {
        const frames = this.recording.slice(0, this.recording.length - Math.max(0, this.quiet - keepTail));
        this.recording = null;
        this.onset = 0;
        this.waitForQuiet = capped && this.quiet < endSilence;
        this.emit('utterance', wav(frames));
      }
      return;
    }
    if (!speech && rms < threshold) this.floor = this.floor * 0.97 + rms * 0.03;
    this.ring.push(frame);
    if (this.ring.length > preRoll) this.ring.shift();
    this.onset = speech ? this.onset + 1 : 0;
    if (this.onset >= 5) {
      this.recording = this.ring;
      this.ring = [];
      this.emit('speech');
    }
  }
}
