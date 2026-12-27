// Run with Node 22.18+ using node --test test/call-speech.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { voiceChoice, listenForChoice, speakLocal } from '../lib/call-speech.ts';

test('only complete yes, no and opt-out phrases are acted on', () => {
  for (const phrase of ['YES.', 'Yes please!', 'हाँ', 'हां', 'ஆமாம்', 'ஆம்']) assert.equal(voiceChoice(phrase), 'yes');
  for (const phrase of ['No', 'no thanks.', 'नहीं', 'இல்லை']) assert.equal(voiceChoice(phrase), 'no');
  for (const phrase of ['Stop!', 'स्टॉप', 'ஸ்டாப்']) assert.equal(voiceChoice(phrase), 'stop');
  for (const phrase of ['yes but morning', 'no, yes', 'yesterday', '', 'not sure']) assert.equal(voiceChoice(phrase), 'unknown');
});

test('local voice succeeds without fallback and a failure falls back just once', () => {
  const engine = new EventTarget();
  let last;
  Object.assign(engine, {
    getVoices: () => [{ lang: 'en-IN', localService: true }, { lang: 'hi-IN', localService: false }],
    speak: s => { last = s; s.onstart(); },
    cancel: () => last?.onerror(),
  });
  globalThis.window = { speechSynthesis: engine, SpeechSynthesisUtterance: class {} };
  globalThis.SpeechSynthesisUtterance = window.SpeechSynthesisUtterance;
  let calls = 0;
  const fallback = () => calls++;
  speakLocal('Hi', 'en', fallback);
  assert.equal(last.voice.lang, 'en-IN');
  last.onend();
  assert.equal(calls, 0);
  speakLocal('Hi', 'en', fallback);
  last.onerror();
  last.onerror();
  assert.equal(calls, 1);
  speakLocal('Hi', 'hi', fallback);
  assert.equal(calls, 2);
  const stop = speakLocal('Hi', 'en', fallback);
  stop();
  assert.equal(calls, 2);
});

test('mic denial and browser absence leave choices available, and interim text is ignored', () => {
  let mic;
  globalThis.window = {};
  const seen = [];
  const listen = () => listenForChoice('en-IN', v => seen.push(v));
  listen();
  window.webkitSpeechRecognition = class {
    start() { mic = this; }
    abort() { this.onend(); }
  };
  listen();
  mic.onerror();
  listen();
  const phrase = isFinal => ({ results: [{ isFinal, 0: { transcript: 'yes' } }] });
  mic.onresult(phrase(false));
  assert.deepEqual(seen, ['unavailable', 'unavailable']);
  mic.onresult(phrase(true));
  mic.onend();
  const cancel = listen();
  cancel();
  mic.onresult(phrase(true));
  assert.deepEqual(seen, ['unavailable', 'unavailable', 'yes']);
});
