// AudioWorklet globals are not part of the DOM typings.
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: unknown): void;

const CHUNK = 1024;

/** Forwards raw PCM of the first channel to the main thread, untouched. */
class Capture extends AudioWorkletProcessor {
  private chunk = new Float32Array(CHUNK);
  private filled = 0;

  process(inputs: Float32Array[][]) {
    const input = inputs[0]?.[0];
    if (input) {
      // Render quanta are 128 frames, which divides the chunk size; other sizes are still handled.
      for (let read = 0; read < input.length; ) {
        const n = Math.min(input.length - read, CHUNK - this.filled);
        this.chunk.set(input.subarray(read, read + n), this.filled);
        this.filled += n;
        read += n;
        if (this.filled === CHUNK) {
          this.port.postMessage(this.chunk, [this.chunk.buffer]);
          this.chunk = new Float32Array(CHUNK);
          this.filled = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('capture', Capture);
