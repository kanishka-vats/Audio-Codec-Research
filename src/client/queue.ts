import type { CaptureSettings } from '../shared/types.ts';
import { api, ApiError } from './api.ts';

export interface QueuedClip {
  /** `${sessionId}:${item}`: queuing the same item again replaces the older entry. */
  id: string;
  sessionId: string;
  item: string;
  /** WAV bytes (ArrayBuffer rather than Blob: older iOS Safari loses Blobs in IndexedDB). */
  wav: ArrayBuffer;
  takeCount: number;
  capture: CaptureSettings;
}

const STORE = 'clips';
let opening: Promise<IDBDatabase> | null = null;

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(mode: IDBTransactionMode) {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('speech-upload-queue', 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return (await opening).transaction(STORE, mode).objectStore(STORE);
}

export class UploadQueue {
  /** Message about the last failed attempt, cleared on success. */
  problem = '';
  onChange: () => void = () => {};
  private pending = new Set<string>();
  private running = false;
  private wake: () => void = () => {};

  private constructor(private sessionId: string) {
    addEventListener('online', () => this.wake());
  }

  static async open(sessionId: string): Promise<UploadQueue> {
    const queue = new UploadQueue(sessionId);
    const clips: QueuedClip[] = await request((await store('readonly')).getAll());
    for (const clip of clips) if (clip.sessionId === sessionId) queue.pending.add(clip.item);
    void queue.run();
    return queue;
  }

  get items(): ReadonlySet<string> {
    return this.pending;
  }

  /** Resolves once the clip is durably stored in the browser. */
  async add(clip: Omit<QueuedClip, 'id' | 'sessionId'>) {
    const target = await store('readwrite');
    await request(target.put({ ...clip, id: `${this.sessionId}:${clip.item}`, sessionId: this.sessionId }));
    this.pending.add(clip.item);
    this.onChange();
    this.wake();
    void this.run();
  }

  private async send(item: string) {
    const clip: QueuedClip | undefined = await request((await store('readonly')).get(`${this.sessionId}:${item}`));
    if (clip) {
      const { saved, url } = await api<{ saved: boolean; url?: string }>('/api/p/uploads', { item });
      if (!saved) {
        const response = await fetch(url!, {
          method: 'PUT',
          headers: { 'content-type': 'audio/wav', 'x-upsert': 'true' },
          body: new Blob([clip.wav], { type: 'audio/wav' }),
        });
        if (!response.ok) throw new Error(`Upload failed (${response.status})`);
        await api('/api/p/recordings', { item, takeCount: clip.takeCount, capture: clip.capture });
      }
      await request((await store('readwrite')).delete(clip.id));
    }
    this.pending.delete(item);
  }

  /** One upload at a time, retrying with backoff. Nothing is dropped until the server confirms it. */
  private async run() {
    if (this.running) return;
    this.running = true;
    let delay = 1000;
    while (this.pending.size) {
      const [item] = this.pending;
      try {
        await this.send(item);
        this.problem = '';
        delay = 1000;
        this.onChange();
      } catch (error) {
        const status = error instanceof ApiError ? error.status : 0;
        this.problem = status === 401 || status === 403
          ? `${(error as Error).message}. Open your link again to finish uploading.`
          : 'Upload problem, retrying. Keep this page open.';
        this.onChange();
        // A failing clip goes to the back so it cannot block the others.
        this.pending.delete(item);
        this.pending.add(item);
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, delay);
          this.wake = () => { clearTimeout(timer); resolve(); };
        });
        delay = Math.min(delay * 2, 30_000);
      }
    }
    this.running = false;
  }
}
