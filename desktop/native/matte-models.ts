// The cut-out models the shell downloads on first use, and which one a machine
// gets. Both read a 1024 square and are MIT. BEN2 needs a real graphics card
// (about 5 GB of its memory at work, unusable on a processor); BiRefNet lite
// takes about ten seconds and 2 GB on a processor. No imports, so
// tests/matte-models.test.js can load it without Electron.

export type FineModel = {
  id: string;
  /** Pinned to one revision, and `digest` is what a download has to match. */
  url: string;
  digest: string;
  bytes: number;
  provider: 'dml' | 'cpu';
  /** Whether its output is logits still to go through a sigmoid. */
  logits: boolean;
};

/** The square both models read. The same constant is in canvas/matte.ts. */
export const FINE_SIDE = 1024;

export const BEN2: FineModel = {
  id: 'ben2',
  url: 'https://huggingface.co/onnx-community/BEN2-ONNX/resolve/c552aa82688edce09f0ac9d2e31ad53d9d629010/onnx/model_fp16.onnx',
  digest: 'sha256:dfdc25f421f32a0d1268e0f2ff2153d340e8f1d52d3dd16f5dc33c1ce85cedf1',
  bytes: 219_121_675,
  provider: 'dml',
  logits: false,
};

export const LITE: FineModel = {
  id: 'birefnet-lite',
  url: 'https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/de15b22ba131738a16dff04aab8bdf8dc32e3ac1/onnx/model.onnx',
  digest: 'sha256:5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333',
  bytes: 224_005_088,
  provider: 'cpu',
  logits: true,
};

/** NVIDIA and AMD. Intel's are nearly all built into the processor. */
const CARD_VENDORS = [0x10de, 0x1002];
/** The least memory a machine needs for LITE's 2 GB beside everything else. */
const LITE_RAM = 7e9;

/** The model for a machine, or null to stay with the small one. `cardFailed`: BEN2 has already not worked here. */
export function pickModel(m: { platform: string, vendors: readonly number[], ram: number, cardFailed: boolean }): FineModel | null {
  if (m.platform === 'win32' && !m.cardFailed && m.vendors.some(v => CARD_VENDORS.includes(v))) return BEN2;
  return m.ram >= LITE_RAM ? LITE : null;
}
