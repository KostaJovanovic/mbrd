// The downloaded cut-out model, in a process of its own (native/matte.ts forks
// it): opening it blocks for seconds and holds gigabytes, and a graphics
// driver that falls over takes this down and not the app. The first message
// names the model, each one after it is a picture, answered in order.

import type { InferenceSession } from 'onnxruntime-node';
import { FINE_SIDE } from './matte-models.ts';

export type ChildJob = { path: string, provider: string, logits: boolean, input: Float32Array };
export type ChildAnswer = { mask: Float32Array } | { error: string };

let session: Promise<InferenceSession> | null = null;

async function cut({ path, provider, logits, input }: ChildJob): Promise<Float32Array> {
  const ort = await import('onnxruntime-node');
  session ??= ort.InferenceSession.create(path, { executionProviders: [provider], graphOptimizationLevel: 'all', logSeverityLevel: 3 });
  const made = await session;
  const out = await made.run({ [made.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, FINE_SIDE, FINE_SIDE]) });
  const { data } = out[made.outputNames[0]];
  if (!(data instanceof Float32Array) || data.length !== FINE_SIDE * FINE_SIDE) throw new Error('the model answered in another shape');
  // Copied: the runtime owns the buffer.
  return logits ? data.map(v => 1 / (1 + Math.exp(-v))) : Float32Array.from(data);
}

process.parentPort.on('message', ({ data }: { data: ChildJob }) => {
  cut(data).then(
    mask => process.parentPort.postMessage({ mask } satisfies ChildAnswer),
    err => process.parentPort.postMessage({ error: String(err) } satisfies ChildAnswer),
  );
});
