import type { Conversation, Shipment } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { reattemptWindow } from '../agent/slot-parser';

type Call = Conversation & { shipment: Shipment };
export type Locale = 'en' | 'hi' | 'ta';
export type CallSlot = 'morning' | 'afternoon' | 'evening';
export function callLines(lang: Locale, date: string) {
  const day = new Date(date + 'T12:00:00+05:30').toLocaleDateString(lang + '-IN', {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata',
  });
  if (lang === 'hi') return {
    evening: `नमस्ते, मैं आपकी डिलीवरी की ऑटोमेटेड असिस्टेंट हूँ। पिछली बार डिलीवरी नहीं हो पाई। क्या ${day} की शाम ठीक रहेगी?`,
    morning: 'अच्छा, तो उसी दिन सुबह कैसा रहेगा?', afternoon: 'क्या दोपहर में आ सकते हैं?',
    confirm_evening: `तो क्या मैं ${day} की शाम की डिलीवरी पक्की कर दूँ?`,
    confirm_morning: `तो क्या मैं ${day} की सुबह की डिलीवरी पक्की कर दूँ?`,
    confirm_afternoon: `तो क्या मैं ${day} की दोपहर की डिलीवरी पक्की कर दूँ?`,
    retry: 'माफ़ कीजिए, सुनाई नहीं दिया। हाँ या नहीं कहेंगे?', waiting: 'एक पल, मैं कूरियर से पूछ रही हूँ।',
    booked: 'जी, आपकी डिलीवरी का समय बदल गया है। धन्यवाद।', declined: 'ठीक है, मैंने समय नहीं बदला है। धन्यवाद।',
    uncertain: 'अभी बुकिंग की पुष्टि नहीं हो पाई। कृपया डिलीवरी टीम से संपर्क करें।', stopped: 'ठीक है, इस डिलीवरी के संदेश बंद कर दिए हैं।',
  };
  if (lang === 'ta') return {
    evening: `வணக்கம், நான் உங்கள் தானியங்கி டெலிவரி உதவியாளர். போன முறை பார்சலைக் கொடுக்க முடியவில்லை. ${day} மாலை வரலாமா?`,
    morning: 'சரி, அன்றைக்குக் காலையில் வரலாமா?', afternoon: 'மதியம் உங்களுக்கு வசதியாக இருக்குமா?',
    confirm_evening: `அப்படியென்றால் ${day} மாலை டெலிவரியை உறுதி செய்யலாமா?`,
    confirm_morning: `அப்படியென்றால் ${day} காலை டெலிவரியை உறுதி செய்யலாமா?`,
    confirm_afternoon: `அப்படியென்றால் ${day} மதியம் டெலிவரியை உறுதி செய்யலாமா?`,
    retry: 'மன்னிக்கவும், சரியாகக் கேட்கவில்லை. ஆம் அல்லது இல்லை என்று சொல்ல முடியுமா?', waiting: 'ஒரு நிமிடம், சரிபார்க்கிறேன்.',
    booked: 'உங்கள் டெலிவரி நேரம் மாற்றப்பட்டது. நன்றி.', declined: 'சரி, நேரத்தை மாற்றவில்லை. நன்றி.',
    uncertain: 'முன்பதிவை உறுதி செய்ய முடியவில்லை. டெலிவரி குழுவைத் தொடர்பு கொள்ளவும்.', stopped: 'இந்த டெலிவரிக்கான செய்திகள் நிறுத்தப்பட்டன.',
  };
  return {
    evening: `Hi, I'm the automated delivery assistant. Sorry we missed you. Could we try again on ${day} in the evening?`,
    morning: 'Okay, how about the morning instead?', afternoon: 'Would the afternoon work any better?',
    confirm_evening: `Just to double check, should I book the evening of ${day} for you?`,
    confirm_morning: `Just to double check, should I book the morning of ${day} for you?`,
    confirm_afternoon: `Just to double check, should I book the afternoon of ${day} for you?`,
    retry: 'Sorry, I missed that. Could you say yes or no?', waiting: 'Give me a moment while I check with the courier.',
    booked: "You're all set. Your delivery's been rescheduled. Thanks, and have a good day!",
    declined: "No problem. I haven't booked anything. Thanks for your time.",
    uncertain: "Sorry, I couldn't verify that with the courier. Please check with the delivery team before trying again.",
    stopped: "Okay, we've stopped messages for this delivery.",
  };
}
export type Line = keyof ReturnType<typeof callLines>;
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

export async function ringing(db: PrismaService, c: Call) {
  if (!eligible(c) || !c.reminderSentAt || !c.handoffAt || c.handoffAt.getTime() <= Date.now() ||
      Date.now() - c.reminderSentAt.getTime() >= 120000) return null;
  const events = await db.timelineEvent.findMany({
    where: { id: { in: ['ring-' + c.id, 'answer-' + c.id] } }, select: { type: true },
  });
  if (!events.some(e => e.type === 'VOICE_OFFERED')) return null;
  if (events.length !== 1) return null;
  const lang = locale(c.language);
  const dates = reattemptWindow();
  const date = dates.allowed.find(d => d > dates.min)!;
  return { lang, date, script: callLines(lang, date).evening };
}

// Cache only server-authored lines. Never accept customer text for synthesis.
const clips = new Map<string, Promise<string | null>>();
export function greetingAudio(lang: Locale, date = reattemptWindow().allowed[0], line: Line = 'evening') {
  const script = callLines(lang, date)[line];
  const key = process.env.GEMINI_API_KEY;
  if (!key) return Promise.resolve(null);
  const existing = clips.get(script);
  if (existing) return existing;
  const pending = synthesize(script, key).catch(() => null);
  if (clips.size >= 48) clips.delete(clips.keys().next().value!);
  clips.set(script, pending);
  void pending.then(audio => {
    if (!audio) setTimeout(() => clips.delete(script), 60000).unref();
  });
  return pending;
}

async function synthesize(script: string, key: string) {
  const model = encodeURIComponent(process.env.GEMINI_TTS_MODEL || 'gemini-3.1-flash-tts-preview');
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(9000),
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ parts: [{ text: 'Speak warmly, like a friendly Indian delivery assistant on a phone call. Use natural conversational pacing. Say exactly this, in the original language: ' + script }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } },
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
