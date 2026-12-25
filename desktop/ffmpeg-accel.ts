// The hardware H.264 encoders and the rewrite that moves a software encode onto
// one. Pure (no Node, Electron or DOM import), so tests/ffmpeg-accel.test.js runs
// it with no install. The page never picks ffmpeg arguments: native/ffmpeg.ts
// builds each list from two clamped numbers.

export type Vendor = 'nvidia' | 'intel' | 'amd' | 'apple';

export interface Family {
  vendor: Vendor;
  label: string;
  /** The family's H.264 encoder. mbrd encodes nothing else. */
  h264: string;
  /** x264's `medium` preset in the family's own terms. Null: it takes none. */
  preset: string | null;
}

/** In preference order: NVENC first, the fastest and most predictable. */
export const FAMILIES: readonly Family[] = [
  { vendor: 'nvidia', label: 'NVIDIA NVENC', h264: 'h264_nvenc', preset: 'p4' },
  { vendor: 'intel', label: 'Intel Quick Sync', h264: 'h264_qsv', preset: 'medium' },
  { vendor: 'amd', label: 'AMD AMF', h264: 'h264_amf', preset: 'balanced' },
  { vendor: 'apple', label: 'Apple VideoToolbox', h264: 'h264_videotoolbox', preset: null },
];

export interface Accelerated {
  args: string[];
  changed: boolean;
  /** Which encoder, for the log. Empty when nothing changed. */
  note: string;
}

/** Move a libx264 encode onto `family`. A stream copy or another codec is left
 * alone, and the caller retries the original list when the hardware attempt
 * fails. The input is not changed. */
export function accelerate(args: readonly string[], family: Family | null): Accelerated {
  const unchanged: Accelerated = { args: [...args], changed: false, note: '' };
  if (!family) return unchanged;

  const out = [...args];
  const codecAt = out.findIndex(a => a === '-c:v' || a === '-vcodec');
  if (codecAt === -1 || out[codecAt + 1] !== 'libx264') return unchanged;
  out[codecAt + 1] = family.h264;

  // x264's preset names mean nothing to the hardware.
  const presetAt = out.indexOf('-preset');
  if (presetAt !== -1) {
    if (family.preset) out[presetAt + 1] = family.preset;
    else out.splice(presetAt, 2);
  }

  return { args: out, changed: true, note: `${family.label} ${family.h264}` };
}
