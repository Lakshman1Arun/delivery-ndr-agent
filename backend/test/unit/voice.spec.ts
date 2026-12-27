import { greetingAudio, offerCall, ringing } from '../../src/conversations/voice';

const original = process.env;
const conversation = {
  id: 'conv', source: 'REVIEW', status: 'AWAITING_CUSTOMER', shipmentId: 'shipment',
  shipment: { awb: 'SAMPLE', tmsStatus: 'NDR', optedOut: false, customerPhone: 'private-phone' },
  reminderSentAt: new Date(), handoffAt: new Date(Date.now() + 3600000),
};
beforeEach(() => { process.env = { ...original, VOICE_ENABLED: 'true', VOICE_TEST_AWB: 'SAMPLE' }; });
afterEach(() => { process.env = original; jest.restoreAllMocks(); });

test('Gemini gets only a fixed script and the WAV is cached', async () => {
  process.env.GEMINI_API_KEY = 'test-only';
  const call = jest.spyOn(global, 'fetch').mockResolvedValue(Response.json({
    candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;rate=24000', data: 'AAAAAA==' } }] } }],
  }));
  const clip = await greetingAudio('en');
  expect(Buffer.from(clip!, 'base64').toString('ascii', 0, 4)).toBe('RIFF');
  expect(await greetingAudio('en')).toBe(clip);
  expect(call).toHaveBeenCalledTimes(1);
  expect(call.mock.calls[0][1]?.body).not.toContain('private-phone');
  call.mockResolvedValue(Response.json({}, { status: 429 }));
  expect(await greetingAudio('ta')).toBeNull();
});

test.each([{status:'OPTED_OUT'}, {takenOverBy:'ops'}, {source:'EVAL'}, {source:'EVAL_SIM'},
  {shipment:{optedOut:true, tmsStatus:'NDR'}}, {status:'RESOLVED'}, {handoffAt:null},
  {reminderSentAt:new Date(Date.now()-123000)}])('suppresses ineligible calls %j', async change => {
  expect(await ringing(null!, { ...conversation, ...change } as never)).toBeNull();
});

test('only a configured test AWB may dial and a lost response is never retried', async () => {
  Object.assign(process.env, { TWILIO_ACCOUNT_SID: 'AC'+'a'.repeat(32), TWILIO_AUTH_TOKEN: 'test',
    TWILIO_FROM: '+12025550122', VOICE_TEST_TO: '+12025550123' });
  const fetchCall = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('timeout'));
  const events = { createMany: jest.fn().mockResolvedValueOnce({count:1}).mockResolvedValue({count:0}), create: jest.fn() };
  const db = { conversation: { findFirst: async () => conversation }, timelineEvent: events };
  await offerCall(db as never, 'conv');
  await offerCall(db as never, 'conv');
  expect(fetchCall).toHaveBeenCalledTimes(1);
  expect((fetchCall.mock.calls[0][1]?.body as URLSearchParams).get('To')).toBe('+12025550123');
  expect(events.create.mock.calls[0][0].data.type).toBe('PHONE_UNVERIFIED');
  events.createMany.mockResolvedValue({count:1});
  process.env.VOICE_TEST_AWB = 'other';
  await offerCall(db as never, 'conv');
  expect(fetchCall).toHaveBeenCalledTimes(1);
});
