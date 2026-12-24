import FILES from "./files.json";
import type { BenchApi, Progress } from "./protocol";

const TOTAL = FILES.reduce((a, f) => a + f.size, 0);

/** Talks to the bench worker. If a request runs too long, the worker is stopped and started again. */
export class Bench {
  private worker: Worker | null = null;
  private files: ArrayBuffer[] = [];
  private waiting = new Map<number, { ok: (v: never) => void; no: (e: Error) => void }>();
  private next = 1;
  onProgress: (p: Progress) => void = () => {};

  async start(onBytes: (done: number, total: number) => void) {
    if (!this.files.length) {
      let done = 0;
      this.files = await Promise.all(
        FILES.map(async (f) => {
          const res = await fetch(f.url);
          if (!res.ok || !res.body) throw new Error(`A database file did not download (${res.status}).`);
          const parts: Uint8Array[] = [];
          const reader = res.body.getReader();
          for (;;) {
            const { done: end, value } = await reader.read();
            if (end) break;
            parts.push(value);
            done += value.length;
            onBytes(done, TOTAL);
          }
          return new Response(
            new Blob(parts as BlobPart[]).stream().pipeThrough(new DecompressionStream("gzip")),
          ).arrayBuffer();
        }),
      );
    }
    return this.boot();
  }
  private boot() {
    this.worker?.terminate();
    const worker = new Worker("/bench/worker.js", { type: "module" });
    this.worker = worker;
    worker.onmessage = (e) => {
      if (e.data.progress) return this.onProgress(e.data.progress);
      const w = this.waiting.get(e.data.id);
      this.waiting.delete(e.data.id);
      if (e.data.error) w?.no(new Error(e.data.error));
      else w?.ok(e.data.ok as never);
    };
    worker.onerror = (e) => {
      for (const w of this.waiting.values()) w.no(new Error(e.message || "The demo database stopped."));
      this.waiting.clear();
    };
    const [wasm, data, initdb] = this.files;
    return this.ask("open", { wasm, data, initdb }, 60_000);
  }
  ask<K extends keyof BenchApi>(name: K, arg: Parameters<BenchApi[K]>[0], limit = 20_000): ReturnType<BenchApi[K]> {
    const id = this.next++;
    const answer = new Promise((ok, no) => {
      const timer = setTimeout(async () => {
        this.waiting.delete(id);
        await this.boot().catch(() => {});
        no(new Error("That code did not finish in time, so it was stopped and the database was started again."));
      }, limit);
      this.waiting.set(id, {
        ok: (v) => {
          clearTimeout(timer);
          ok(v);
        },
        no: (e) => {
          clearTimeout(timer);
          no(e);
        },
      });
      this.worker!.postMessage({ id, name, arg });
    });
    return answer as ReturnType<BenchApi[K]>;
  }
  stop() {
    this.worker?.terminate();
    this.worker = null;
  }
}
