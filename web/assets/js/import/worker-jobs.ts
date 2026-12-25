// Jobs for one decode worker: spawned on the first job and kept, many in flight,
// answered out of order by id. A job past `ms` ends the worker, since every
// later one queues behind it; the next job spawns a fresh one.

export type WorkerReply = {
  id: number, blob?: Blob, error?: string,
  w?: number, h?: number,
  /** Set instead of a blob when a TIFF page is past the decode ceiling. */
  pixels?: number,
};

export function workerJobs(url: string, ms: number) {
  let worker: Worker | null = null;
  let nextId = 1;
  const waiting = new Map<number, (msg: WorkerReply) => void>();

  /** End a worker that died or hung, and fail every job that was waiting on it. */
  function stop(w: Worker) {
    for (const [id, done] of waiting) { waiting.delete(id); done({ id, error: 'the decoder stopped' }); }
    if (worker === w) worker = null;
    w.terminate();
  }

  function ensureWorker(): Worker {
    if (worker) return worker;
    const w = new Worker(url);
    w.onmessage = (e: MessageEvent<WorkerReply>) => {
      const done = waiting.get(e.data?.id);
      if (!done) return;               // a job that timed out and gave up
      waiting.delete(e.data.id);
      done(e.data);
    };
    w.onerror = () => stop(w);
    worker = w;
    return w;
  }

  return (job: { bytes: ArrayBuffer, lift?: boolean }): Promise<WorkerReply> => {
    const w = ensureWorker();
    const id = nextId++;
    return new Promise<WorkerReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error('the decoder did not answer'));
        stop(w);
      }, ms);
      waiting.set(id, msg => {
        clearTimeout(timer);
        if (msg.error) reject(new Error(msg.error));
        else resolve(msg);
      });
      // Transferred, not copied: a scan can be hundreds of MB.
      w.postMessage({ id, ...job }, [job.bytes]);
    });
  };
}
