/** Mono 16-bit PCM WAV. No resampling: `sampleRate` is written as given. */
export function encodeWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  writeHeader(view, sampleRate, 1, 16, samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32768))), true);
  }
  return buffer;
}

function writeHeader(view: DataView, sampleRate: number, channels: number, bitDepth: number, dataBytes: number) {
  const tag = (offset: number, text: string) => {
    for (let i = 0; i < 4; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  const blockAlign = channels * (bitDepth / 8);
  tag(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  tag(36, 'data');
  view.setUint32(40, dataBytes, true);
}

export interface Wav {
  sampleRate: number;
  channels: number;
  bitDepth: number;
  /** Raw little-endian sample bytes (a view into the input). */
  data: Uint8Array;
}

/** Reads an integer-PCM WAV. Throws on anything else or on a truncated file. */
export function parseWav(bytes: Uint8Array): Wav {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (bytes.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a WAV file');
  let fmt: Omit<Wav, 'data'> | undefined;
  for (let offset = 12; offset + 8 <= bytes.length; ) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (body + size > bytes.length) throw new Error('Truncated WAV file');
    if (id === 'fmt ') {
      const format = view.getUint16(body, true);
      // 0xFFFE = WAVE_FORMAT_EXTENSIBLE; its sub-format starts at byte 24.
      const pcm = format === 1 || (format === 0xfffe && view.getUint16(body + 24, true) === 1);
      if (!pcm) throw new Error('WAV must be uncompressed integer PCM');
      fmt = {
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bitDepth: view.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      if (!fmt) throw new Error('WAV data before fmt chunk');
      return { ...fmt, data: bytes.subarray(body, body + size) };
    }
    offset = body + size + (size % 2);
  }
  throw new Error('WAV has no data chunk');
}

/** Rewrites a WAV with only fmt and data chunks (drops tags that could name the codec). */
export function canonicalWav(wav: Wav): Uint8Array {
  const out = new Uint8Array(44 + wav.data.length + (wav.data.length % 2));
  writeHeader(new DataView(out.buffer), wav.sampleRate, wav.channels, wav.bitDepth, wav.data.length);
  out.set(wav.data, 44);
  return out;
}

export function samples16(wav: Wav): Float32Array {
  if (wav.bitDepth !== 16 || wav.channels !== 1) throw new Error('Expected mono 16-bit WAV');
  const view = new DataView(wav.data.buffer, wav.data.byteOffset, wav.data.byteLength);
  const out = new Float32Array(wav.data.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = view.getInt16(i * 2, true) / 32768;
  return out;
}
