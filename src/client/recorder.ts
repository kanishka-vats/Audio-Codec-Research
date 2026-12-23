import { PAD_MS, type CaptureSettings } from '../shared/types.ts';

export type CaptureMethod = 'audioworklet' | 'scriptprocessor';

export const CONSTRAINTS = {
  audio: {
    echoCancellation: false, noiseSuppression: false, autoGainControl: false,
    channelCount: 1, sampleRate: { ideal: 48000 },
  },
};

interface Take {
  chunks: Float32Array[];
  length: number;
  /** Set once Stop is pressed: finish when `length` reaches this. */
  target: number;
  done?: (samples: Float32Array) => void;
}

/** Raw PCM capture with a rolling pre-roll buffer. One instance owns the open microphone. */
export class Recorder {
  /** Called with the peak (0-1) of every chunk, for the level meter. */
  onLevel: (peak: number) => void = () => {};
  private ring: Float32Array[] = [];
  private ringLength = 0;
  private take: Take | null = null;

  private constructor(
    private context: AudioContext,
    private stream: MediaStream,
    readonly settings: CaptureSettings,
    readonly method: CaptureMethod,
    private nodes: AudioNode[],
  ) {}

  get sampleRate() {
    return this.context.sampleRate;
  }

  get alive() {
    return this.stream.getAudioTracks()[0].readyState === 'live' && this.context.state !== 'closed';
  }

  /** Must be called from a click or tap: iOS only starts audio on a user gesture. */
  static async open(): Promise<Recorder> {
    // Created before any await so it is still inside the gesture.
    let context: AudioContext;
    try {
      context = new AudioContext({ sampleRate: 48000 });
    } catch {
      context = new AudioContext();
    }
    void context.resume();
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia(CONSTRAINTS);
      let source: MediaStreamAudioSourceNode;
      try {
        source = context.createMediaStreamSource(stream);
      } catch {
        // Firefox refuses to connect a microphone to a context running at another rate.
        await context.close();
        context = new AudioContext();
        void context.resume();
        source = context.createMediaStreamSource(stream);
      }
      return await Recorder.build(context, stream, source);
    } catch (error) {
      stream?.getTracks().forEach((t) => t.stop());
      await context.close();
      throw error;
    }
  }

  private static async build(context: AudioContext, stream: MediaStream, source: MediaStreamAudioSourceNode) {
    const s = stream.getAudioTracks()[0].getSettings();
    let deviceIdHash: string | null = null;
    if (s.deviceId) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s.deviceId));
      deviceIdHash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    }
    const settings: CaptureSettings = {
      echoCancellation: s.echoCancellation ?? null,
      noiseSuppression: s.noiseSuppression ?? null,
      autoGainControl: s.autoGainControl ?? null,
      trackSampleRate: s.sampleRate ?? null,
      channelCount: s.channelCount ?? null,
      deviceIdHash,
    };
    // A silent sink keeps the graph pulling audio in every browser.
    const sink = context.createGain();
    sink.gain.value = 0;
    sink.connect(context.destination);

    let recorder: Recorder;
    let node: AudioNode;
    if (context.audioWorklet) {
      await context.audioWorklet.addModule('/assets/worklet.js');
      const worklet = new AudioWorkletNode(context, 'capture');
      worklet.port.onmessage = (event) => recorder.push(event.data);
      node = worklet;
      recorder = new Recorder(context, stream, settings, 'audioworklet', [source, node, sink]);
    } else {
      console.warn('AudioWorklet unavailable: using ScriptProcessorNode');
      const processor = context.createScriptProcessor(2048, 1, 1);
      processor.onaudioprocess = (event) => recorder.push(event.inputBuffer.getChannelData(0).slice());
      node = processor;
      recorder = new Recorder(context, stream, settings, 'scriptprocessor', [source, node, sink]);
    }
    source.connect(node);
    node.connect(sink);
    return recorder;
  }

  private push(chunk: Float32Array) {
    let peak = 0;
    for (const s of chunk) peak = Math.max(peak, Math.abs(s));
    this.onLevel(peak);

    const take = this.take;
    if (take) {
      take.chunks.push(chunk);
      take.length += chunk.length;
      if (take.done && take.length >= take.target) this.finish(take);
    }
    this.ring.push(chunk);
    this.ringLength += chunk.length;
    while (this.ringLength - this.ring[0].length >= this.padSamples) this.ringLength -= this.ring.shift()!.length;
  }

  private get padSamples() {
    return Math.round((PAD_MS / 1000) * this.sampleRate);
  }

  /** Starts a take that already contains the last 300 ms. Call from a user gesture. */
  async start() {
    const skip = Math.max(0, this.ringLength - this.padSamples);
    const chunks = [...this.ring];
    if (skip) chunks[0] = chunks[0].subarray(skip);
    this.take = { chunks, length: this.ringLength - skip, target: Infinity };
    if (this.context.state !== 'running') await this.context.resume();
  }

  /** Resolves with the take once 300 ms more audio has arrived. */
  stop(): Promise<Float32Array> {
    const take = this.take;
    if (!take) return Promise.reject(new Error('Not recording'));
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.take = null;
        reject(new Error('Recording was interrupted. Please try again.'));
      }, PAD_MS + 2000);
      take.target = take.length + this.padSamples;
      take.done = (samples) => {
        clearTimeout(timeout);
        resolve(samples);
      };
    });
  }

  private finish(take: Take) {
    const samples = new Float32Array(Math.min(take.length, take.target));
    let offset = 0;
    for (const chunk of take.chunks) {
      samples.set(chunk.subarray(0, samples.length - offset), offset);
      offset += Math.min(chunk.length, samples.length - offset);
    }
    this.take = null;
    take.done!(samples);
  }

  async close() {
    for (const node of this.nodes) node.disconnect();
    for (const track of this.stream.getTracks()) track.stop();
    if (this.context.state !== 'closed') await this.context.close();
  }
}
