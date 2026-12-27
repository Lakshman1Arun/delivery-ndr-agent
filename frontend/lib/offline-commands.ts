import * as tf from '@tensorflow/tfjs';
import { create } from '@tensorflow-models/speech-commands';

async function load() {
  await tf.setBackend('cpu');
  await tf.ready();
  const base = location.origin + '/speech/';
  const model = create('BROWSER_FFT', undefined, base + 'model.json', base + 'metadata.json');
  await model.ensureModelLoaded();
  return model;
}
let pending: ReturnType<typeof load> | undefined;
export function prepare() {
  return pending ??= load().catch(error => { pending = undefined; throw error; });
}

type Choice = 'yes' | 'no' | 'stop' | 'unknown' | 'quiet' | 'denied' | 'unavailable' | 'missing';

export function listen(ready: () => void, done: (choice: Choice) => void, onLevel: (percent: number) => void) {
  let ended = false;
  let heardSound = false;
  let model: Awaited<ReturnType<typeof load>> | undefined;
  let timer: ReturnType<typeof setTimeout>;
  function stop() {
    if (model?.isListening()) void model.stopListening().catch(() => {});
  }
  function cancel() {
    ended = true;
    clearTimeout(timer);
    stop();
  }
  function finish(choice: Choice) {
    if (ended) return;
    cancel();
    done(choice);
  }
  async function start() {
    model = await prepare();
    if (ended) return;
    const labels = model.wordLabels();
    timer = setTimeout(() => finish('unavailable'), 25000);
    await model.listen(async ({ scores, spectrogram }) => {
      if (ended) return;
      // Reuse the recognizer's last four FFT frames, without opening a second mic.
      if (spectrogram) {
        const { data, frameSize } = spectrogram;
        let peak = -90;
        for (let i = Math.max(0, data.length - frameSize * 4); i < data.length; i++) {
          if (data[i] < 0) peak = Math.max(peak, data[i]);
        }
        if (peak > -65) heardSound = true;
        onLevel(Math.min(100, Math.round((peak + 90) * 1.5)));
      }
      const probabilities = scores as Float32Array;
      const index = probabilities.indexOf(Math.max(...probabilities));
      const word = labels[index];
      if (probabilities[index] >= 0.68 && (word === 'yes' || word === 'no')) finish(word);
      if (word === 'stop' && probabilities[index] >= 0.78) finish('stop');
    }, { includeSpectrogram: true, invokeCallbackOnNoiseAndUnknown: true,
      probabilityThreshold: 0, overlapFactor: 0.8, suppressionTimeMillis: 0,
      audioTrackConstraints: { echoCancellation: true } });
    if (ended) return stop();
    clearTimeout(timer);
    ready();
    timer = setTimeout(() => finish(heardSound ? 'unknown' : 'quiet'), 10000);
  }
  void start().catch(error => {
    const name = String(error?.name ?? '');
    const msg = String(error?.message ?? '');
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || /denied|permission/i.test(msg)) {
      return finish('denied');
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || /not found|no device/i.test(msg)) {
      return finish('missing');
    }
    return finish('unavailable');
  });
  return cancel;
}
