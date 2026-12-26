/**
 * AudioWorkletProcessor that downsamples incoming meeting audio to 16kHz mono PCM16
 * and posts low-latency binary chunks (~100ms) + RMS level back to the main thread.
 *
 * Does NOT route audio to destination (avoids feedback / double-playback echo).
 */
class Pcm16CaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.targetRate = (options && options.processorOptions && options.processorOptions.targetSampleRate) || 16000;
    this.chunkSamples = Math.round(this.targetRate * 0.12); // ~120ms per chunk
    this.buffer = [];
    this.ratio = sampleRate / this.targetRate;
    this.readIndex = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input.length || !input[0] || !input[0].length) {
      return true;
    }

    // Mix down multi-channel (e.g. stereo tab audio) to mono
    const channels = input.length;
    const frames = input[0].length;
    const mono = new Float32Array(frames);
    if (channels === 1) {
      mono.set(input[0]);
    } else {
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) {
          sum += input[c][i] || 0;
        }
        mono[i] = sum / channels;
      }
    }

    // Linear resampling from AudioContext sampleRate (e.g. 48kHz) -> 16kHz
    while (this.readIndex < frames) {
      const idx = Math.floor(this.readIndex);
      const frac = this.readIndex - idx;
      const s0 = mono[idx];
      const s1 = idx + 1 < frames ? mono[idx + 1] : s0;
      const sample = s0 + (s1 - s0) * frac;
      this.buffer.push(Math.max(-1, Math.min(1, sample)));
      this.readIndex += this.ratio;
    }
    this.readIndex -= frames;

    if (this.buffer.length >= this.chunkSamples) {
      const slice = this.buffer.splice(0, this.chunkSamples);
      const pcm16 = new Int16Array(slice.length);
      let sumSq = 0;
      let peak = 0;
      for (let i = 0; i < slice.length; i++) {
        const v = slice[i];
        sumSq += v * v;
        const absV = Math.abs(v);
        if (absV > peak) peak = absV;
        pcm16[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
      }
      const rms = Math.sqrt(sumSq / slice.length);
      this.port.postMessage(
        {
          pcmBuffer: pcm16.buffer,
          rms,
          peak,
          sampleRate: this.targetRate,
        },
        [pcm16.buffer]
      );
    }

    return true;
  }
}

registerProcessor('pcm16-capture-processor', Pcm16CaptureProcessor);
