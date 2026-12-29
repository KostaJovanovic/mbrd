// A voice note: the microphone recorded into a sound card. The box is the app's
// one dialog (ui/dialog.ts) with the time as its text. A browser's own recording
// carries no length, so it is written again as Ogg Opus where that can be done.

import { toast } from '../notify.ts';
import { ask } from './dialog.ts';
import { toOpus } from '../optimize/opus.ts';
import { onThisBoard } from '../storage/storage.ts';

/** What to record in, best first, and the extension that makes it a sound. */
const TYPES = [
  ['audio/webm;codecs=opus', 'weba'],
  ['audio/ogg;codecs=opus', 'ogg'],
  ['audio/mp4', 'm4a'],
] as const;

/** Speech, one voice: clear at half of what music is given. */
const KBPS = 48;

export const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** "Voice note 28 Dec 14.32": no colon, which Windows refuses in a file name. */
export const voiceName = (at: Date) =>
  `Voice note ${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} `
  + `${String(at.getHours()).padStart(2, '0')}.${String(at.getMinutes()).padStart(2, '0')}`;

function refusal(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotFoundError') return 'No microphone was found';
  if (name === 'NotAllowedError') return 'mbrd is not allowed to use the microphone. Allow it in the settings of this device or browser';
  return 'The microphone could not be started';
}

/** Record until it is stopped, then hand the sound to `land`. */
export async function recordVoiceNote(land: (file: File) => void): Promise<void> {
  if (typeof MediaRecorder !== 'function' || !navigator.mediaDevices?.getUserMedia) {
    toast('This browser cannot record here', 'error');
    return;
  }
  let stream: MediaStream;
  let rec: MediaRecorder;
  const [type, ext] = TYPES.find(([t]) => MediaRecorder.isTypeSupported(t)) ?? ['', 'weba'];
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    toast(refusal(err), 'error');
    return;
  }
  const letGo = () => { for (const track of stream.getTracks()) track.stop(); };
  const parts: Blob[] = [];
  const began = new Date();
  const ended = new AbortController();
  let stopped: Promise<void>;
  try {
    rec = new MediaRecorder(stream, type ? { mimeType: type } : {});
    rec.addEventListener('dataavailable', e => { if (e.data.size) parts.push(e.data); });
    stopped = new Promise(done => rec.addEventListener('stop', () => { ended.abort(); done(); }, { once: true }));
    // A piece a second, so a recording cut short keeps what it had.
    rec.start(1000);
  } catch (err) {
    letGo();
    toast(refusal(err), 'error');
    return;
  }
  // A phone whose screen goes dark stops hearing.
  const awake = await navigator.wakeLock?.request('screen').catch(() => null);

  const from = performance.now();
  const answered = ask({
    title: 'Recording', body: clock(0), go: 'Stop and add', cancel: 'Discard', danger: false, signal: ended.signal,
  });
  const timer = setInterval(() => {
    const line = document.getElementById('ask-body');
    if (line) line.textContent = clock(performance.now() - from);
  }, 250);
  const answer = await answered;
  clearInterval(timer);
  // Already stopped: the microphone went away, and what it heard is kept.
  const keep = answer === 'go' || rec.state === 'inactive';
  if (rec.state !== 'inactive') rec.stop();
  await stopped;
  letGo();
  void awake?.release();

  if (!parts.length) { toast('Nothing was recorded', 'error'); return; }
  const add = async () => {
    const same = onThisBoard();
    const raw = new Blob(parts, { type: type.split(';')[0] || parts[0].type });
    const ogg = await toOpus(raw, { kbps: KBPS, tags: [], always: true });
    const name = voiceName(began);
    if (!await same()) {
      // It cannot be recorded again, so it is not dropped.
      toast('Another board was opened, so the voice note was not added', '', { label: 'Add it here', run: () => { void add(); } });
      return;
    }
    land(ogg ? new File([ogg.blob], `${name}.ogg`, { type: 'audio/ogg' })
      : new File([raw], `${name}.${ext}`, { type: raw.type }));
  };
  if (keep) await add();
  // Escape and a press beside the box are easy to do by accident.
  else toast('Voice note discarded', '', { label: 'Keep it', run: () => { void add(); } });
}
