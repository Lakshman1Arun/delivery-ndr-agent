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

type Choice = 'yes' | 'no' | 'stop' | 'unknown' | 'denied' | 'unavailable' | 'missing';

export function listen(ready: () => void, done: (choice: Choice) => void) {
  let ended = false;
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
    await model.listen(async ({ scores }) => {
      if (ended) return;
      const probabilities = scores as Float32Array;
      const index = probabilities.indexOf(Math.max(...probabilities));
      const word = labels[index];
      if (probabilities[index] >= 0.68 && (word === 'yes' || word === 'no')) finish(word);
      if (word === 'stop' && probabilities[index] >= 0.78) finish('stop');
    }, { probabilityThreshold: 0.68, overlapFactor: 0.8, audioTrackConstraints: { echoCancellation: true } });
    if (ended) return stop();
    clearTimeout(timer);
    ready();
    timer = setTimeout(() => finish('unknown'), 10000);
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
