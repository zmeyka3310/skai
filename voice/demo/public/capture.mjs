import { Detector } from './detector.mjs';

class SkaiCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.enabled = false;
    this.detector = new Detector(sampleRate, (kind, audio) => {
      this.port.postMessage({ kind, audio }, audio ? [audio] : []);
    });
    this.port.onmessage = ({ data }) => {
      this.enabled = data === true;
      this.detector.reset();
    };
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (this.enabled && input) this.detector.process(input);
    return true;
  }
}

registerProcessor('skai-capture', SkaiCapture);
