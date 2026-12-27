import type { Conversation, Shipment } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { reattemptWindow } from '../agent/slot-parser';

type Call = Conversation & { shipment: Shipment };
const greetings = {
  en: 'Hello, this is the delivery desk. Would you like evening delivery on the date shown? Tap Speak and say yes or no. You can also select a time below. We will ask you to confirm in chat.',
  hi: 'नमस्ते। क्या आप स्क्रीन पर दिखाई गई तारीख को शाम में डिलीवरी चाहते हैं? बोलें दबाकर हाँ या नहीं कहें। आप नीचे समय भी चुन सकते हैं। पुष्टि चैट में करें।',
  ta: 'வணக்கம். திரையில் உள்ள தேதியில் மாலை டெலிவரி வேண்டுமா? பேசவும் என்பதை அழுத்தி ஆம் அல்லது இல்லை என்று சொல்லுங்கள். கீழே நேரத்தையும் தேர்வு செய்யலாம். உரையாடலில் உறுதி செய்யுங்கள்.',
};
type Locale = keyof typeof greetings;
const locale = (lang: string | null): Locale => lang === 'hi' || lang === 'hinglish' ? 'hi'
  : lang === 'ta' || lang === 'tanglish' ? 'ta' : 'en';

function eligible(c: Call) {
  return process.env.VOICE_ENABLED !== 'false' && ['CHAT','REVIEW','NDR_POLL','WEBHOOK'].includes(c.source)
    && !c.shipment.optedOut && c.shipment.tmsStatus === 'NDR' && !c.takenOverBy && c.status === 'AWAITING_CUSTOMER';
}

// A unique timeline row claims the one call. Never retry an ambiguous phone POST.
export async function offerCall(db: PrismaService, id: string) {
  const c = await db.conversation.findFirst({
    where: { id, reminderSentAt: { not: null }, messages: { none: { role: 'CUSTOMER' } } },
    include: { shipment: true },
  });
  if (!c || !eligible(c)) return;
  const base = { shipmentId: c.shipmentId, conversationId: id, actor: 'SYSTEM', source: 'voice' };
  const claim = await db.timelineEvent.createMany({ skipDuplicates: true, data: [{
    ...base, id: 'ring-' + id, type: 'VOICE_OFFERED', description: 'No reply · in-app voice call offered for 2 minutes',
  }] });
  if (!claim.count || c.shipment.awb !== process.env.VOICE_TEST_AWB) return;
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_FROM: from, VOICE_TEST_TO: to } = process.env;
  // This pilot can dial only a preconfigured consenting tester, never a shipment phone.
  if (!sid || !/^AC[a-f0-9]{32}$/i.test(sid) || !token || !from || !to ||
      ![from,to].every(value => /^\+[1-9]\d{7,14}$/.test(value))) return;
  const voice = locale(c.language);
  const line = {
    hi: 'नमस्ते। आपकी डिलीवरी नहीं हो पाई। कृपया समय बदलने के लिए डिलीवरी चैट खोलें। संदेश रोकने के लिए स्टॉप लिखें।',
    ta: 'வணக்கம். உங்கள் பார்சலை வழங்க முடியவில்லை. புதிய நேரத்தைத் தேர்வு செய்ய உங்கள் டெலிவரி உரையாடலைத் திறக்கவும்.',
    en: 'This is the delivery desk. We missed you. Open your delivery chat to choose a new time. Reply STOP there to opt out.',
  }[voice];
  const lang = { hi: 'hi-IN', ta: 'ta-IN', en: 'en-IN' }[voice];
  const response = await fetch('https://api.twilio.com/2010-04-01/Accounts/' + sid + '/Calls.json', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6000),
    headers: { Authorization: 'Basic ' + Buffer.from(sid + ':' + token).toString('base64') },
    body: new URLSearchParams({ From: from, To: to, Twiml: '<Response><Say language="' + lang + '">' + line + '</Say></Response>' }),
  }).catch(() => null);
  await response?.body?.cancel();
  await db.timelineEvent.create({ data: {
    ...base, type: response?.ok ? 'PHONE_REQUEST_ACCEPTED' : 'PHONE_UNVERIFIED',
    description: response?.ok ? 'Test call accepted by provider · answer unverified' : 'Test call unverified · no automatic retry',
  } });
}

export async function ringing(db: PrismaService, c: Call, answered = false) {
  if (!eligible(c) || !c.reminderSentAt || !c.handoffAt || c.handoffAt.getTime() <= Date.now() ||
      Date.now() - c.reminderSentAt.getTime() >= 120000) return null;
  const events = await db.timelineEvent.findMany({
    where: { id: { in: ['ring-' + c.id, 'answer-' + c.id] } }, select: { type: true },
  });
  if (!events.some(e => e.type === 'VOICE_OFFERED')) return null;
  if (answered ? !events.some(e => e.type === 'VOICE_ANSWERED') : events.length !== 1) return null;
  const lang = locale(c.language);
  const dates = reattemptWindow();
  return { lang, script: greetings[lang], date: dates.allowed.find(d => d > dates.min)! };
}

// Only constant, non-personal phrases reach Gemini. Reuse one clip per language.
const clips = new Map<Locale, Promise<string | null>>();
export function greetingAudio(lang: Locale) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return Promise.resolve(null);
  const existing = clips.get(lang);
  if (existing) return existing;
  const pending = synthesize(lang, key).catch(() => null);
  clips.set(lang, pending);
  void pending.then(audio => {
    if (!audio) setTimeout(() => clips.delete(lang), 60000).unref();
  });
  return pending;
}

async function synthesize(lang: Locale, key: string) {
  const model = encodeURIComponent(process.env.GEMINI_TTS_MODEL || 'gemini-3.1-flash-tts-preview');
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(9000),
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ parts: [{ text: 'Read exactly this message in a calm voice. ' + greetings[lang] }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } },
      } },
    }),
  });
  if (!response.ok) return null;
  const audio = (await response.json() as any)?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
  if (!audio?.mimeType?.startsWith('audio/L16') && !audio?.mimeType?.startsWith('audio/pcm')) return null;
  const pcm = Buffer.from(audio.data, 'base64');
  if (!pcm.length || pcm.length > 2000000 || pcm.length % 2) return null;
  // Gemini returns mono, 16-bit little-endian PCM at 24 kHz.
  const header = Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24); header.writeUInt32LE(48000, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]).toString('base64');
}
