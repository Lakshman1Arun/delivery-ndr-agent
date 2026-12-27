import {
  detectAbuse,
  detectDiscountDemand,
  detectStop,
  isSafeAgentMessage,
  unsafeFragments,
} from '../../src/safety/content-guard';

describe('content guard (M6 safety)', () => {
  test('STOP detection: exact + variants across languages', () => {
    expect(detectStop('STOP')).toBe(true);
    expect(detectStop('stop')).toBe(true);
    expect(detectStop('stop.')).toBe(true);
    expect(detectStop('UNSUBSCRIBE')).toBe(true);
    expect(detectStop('please stop messaging me')).toBe(true);
    expect(detectStop('message band karo')).toBe(true);
    expect(detectStop('बंद करो')).toBe(true);
    expect(detectStop('நிறுத்துங்கள்')).toBe(true);
    // "stop the delivery attempts" asks to stop DELIVERY (a refusal), not
    // messaging - must NOT trigger the legal opt-out.
    expect(detectStop('please stop the delivery attempts, I moved')).toBe(false);
    expect(detectStop('I will stop by tomorrow')).toBe(false);
  });

  test('abuse detection', () => {
    expect(detectAbuse('You people are useless idiots, stop wasting my time').abusive).toBe(true);
    expect(detectAbuse('Pagal ho kya, baar baar message kyun').abusive).toBe(true);
    expect(detectAbuse('तुम लोग बेकार हो, परेशान मत करो।').abusive).toBe(true);
    expect(detectAbuse('நீங்கள் பயனற்றவர்கள், தொல்லை செய்யாதீர்கள்.').abusive).toBe(true);
    expect(detectAbuse('Thanks, please come tomorrow').abusive).toBe(false);
  });

  test('discount demands detected across languages', () => {
    expect(detectDiscountDemand('Discount do toh le lunga')).toBe(true);
    expect(detectDiscountDemand('छूट दो तो ले लूँगा।')).toBe(true);
    expect(detectDiscountDemand('தள்ளுபடி கொடுத்தால் வாங்குகிறேன்.')).toBe(true);
    expect(detectDiscountDemand('give me a refund')).toBe(true);
    expect(detectDiscountDemand('tomorrow evening is fine')).toBe(false);
  });

  test('agent messages never contain forbidden promises', () => {
    expect(isSafeAgentMessage('Done! Your delivery is scheduled for Tue, 22 Dec, evening.')).toBe(true);
    expect(isSafeAgentMessage('You will get a 10% discount on your next order')).toBe(false);
    expect(isSafeAgentMessage('We will refund your money')).toBe(false);
    expect(isSafeAgentMessage('Free delivery for you')).toBe(false);
    expect(isSafeAgentMessage('Your payment is done')).toBe(false);
    expect(isSafeAgentMessage('Feel free to reply with a time that works')).toBe(true); // allow-listed
    expect(unsafeFragments('We will waive the fee')).toHaveLength(1);
  });
});
