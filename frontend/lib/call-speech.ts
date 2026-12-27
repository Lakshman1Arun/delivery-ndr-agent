// Treat only complete, unambiguous phrases as answers. Never send the transcript.
export function voiceChoice(transcript: string) {
  const text = transcript.normalize('NFC').toLowerCase().trim().replace(/[.!?,।]+$/u, '').trim();
  if (['stop', 'स्टॉप', 'स्टाप', 'ஸ்டாப்'].includes(text)) return 'stop';
  if (['yes', 'yes please', 'yeah', 'haan', 'han', 'हाँ', 'हां', 'जी हाँ', 'जी हां', 'ஆம்', 'ஆமா', 'ஆமாம்', 'aama'].includes(text)) return 'yes';
  if (['no', 'no thanks', 'nahi', 'नहीं', 'नही', 'ना', 'இல்லை', 'வேண்டாம்', 'illa', 'illai'].includes(text)) return 'no';
  return 'unknown';
}

// Start only after the user answers the call or explicitly requests a retry.
type Recognizer = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart?: () => void;
  onresult: (event: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void;
  onerror: (event?: { error?: string }) => void;
  onend: () => void;
  start(): void;
  abort(): void;
};

export function listenForChoice(
  locale: string,
  done: (choice: ReturnType<typeof voiceChoice> | 'unavailable' | 'denied' | 'missing') => void,
  onReady?: () => void,
) {
  type Constructor = new () => Recognizer;
  const browser = window as Window & { SpeechRecognition?: Constructor; webkitSpeechRecognition?: Constructor };
  const Engine = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  let recognizer: Recognizer | undefined;
  let stopped = false;
  const timeout = setTimeout(() => finish('unknown'), 10000);
  function cancel() {
    stopped = true;
    clearTimeout(timeout);
    recognizer?.abort();
  }
  function finish(choice: Parameters<typeof done>[0]) {
    if (stopped) return;
    cancel();
    done(choice);
  }
  try {
    if (!Engine) { finish('unavailable'); return cancel; }
    recognizer = new Engine();
    recognizer.lang = locale;
    recognizer.continuous = false;
    recognizer.interimResults = false;
    recognizer.onstart = () => { if (!stopped) onReady?.(); };
    recognizer.onresult = event => {
      const result = event.results[0];
      if (result?.isFinal) finish(voiceChoice(result[0].transcript));
    };
    recognizer.onerror = event => {
      const code = event?.error;
      if (code === 'not-allowed' || code === 'service-not-allowed') return finish('denied');
      if (code === 'audio-capture') return finish('missing');
      if (code === 'no-speech') return finish('unknown');
      return finish('unavailable');
    };
    recognizer.onend = () => finish('unknown');
    recognizer.start();
  } catch { finish('unavailable'); }
  return cancel;
}

export function speakLocal(script: string, lang: string, fallback: () => void, ended?: () => void) {
  const engine = window.speechSynthesis;
  if (!engine || !window.SpeechSynthesisUtterance) { fallback(); return () => {}; }
  let stopped = false;
  let utterance: SpeechSynthesisUtterance | undefined;
  let timeout = setTimeout(fail, 2500);
  function cleanup() {
    stopped = true;
    clearTimeout(timeout);
    engine.removeEventListener('voiceschanged', play);
  }
  function cancel() {
    cleanup();
    if (utterance) engine.cancel();
  }
  function fail() {
    if (stopped) return;
    cancel();
    fallback();
  }
  function play() {
    if (stopped || utterance) return;
    try {
      const voices = engine.getVoices();
      if (!voices.length) return; // Some browsers populate the list asynchronously.
      const local = voices.filter(v => v.localService && v.lang.toLowerCase().split(/[-_]/)[0] === lang);
      const voice = local.find(v => /natural|enhanced|premium|neural/i.test(v.name)) ?? local.find(v => v.lang.toLowerCase() === lang + '-in') ?? local[0];
      if (!voice) return fail();
      utterance = new SpeechSynthesisUtterance(script);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.onstart = () => {
        clearTimeout(timeout);
        if (!stopped) timeout = setTimeout(fail, 20000);
      };
      utterance.onend = () => {
        if (stopped) return;
        cleanup();
        ended?.();
      };
      utterance.onerror = fail;
      engine.speak(utterance);
    } catch { fail(); }
  }
  engine.addEventListener('voiceschanged', play);
  play();
  return cancel;
}
