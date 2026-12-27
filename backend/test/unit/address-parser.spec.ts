import { parseAddressText, isValidPincode, looksLikeAddressChange } from '../../src/agent/address-parser';

describe('address parser', () => {
  test('gold example: full address with near-landmark + pincode', () => {
    const r = parseAddressText(
      'The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038',
    );
    expect(r.line1).toBe('Flat 302, Shanti Apartments, Sector 21');
    expect(r.landmark).toBe('SBI ATM');
    expect(r.pincode).toBe('560038');
  });

  test('hinglish with landmark label', () => {
    const r = parseAddressText(
      'Ghar ka number missing tha. House 14, 2nd Cross, Kamaraj Nagar, landmark Hanuman temple, pin 411021',
    );
    expect(r.line1).toBe('House 14, 2nd Cross, Kamaraj Nagar');
    expect(r.landmark).toBe('Hanuman temple');
    expect(r.pincode).toBe('411021');
  });

  test('hinglish with ke paas', () => {
    const r = parseAddressText(
      'Address galat hai. Flat 302, Shanti Apartments, Sector 21, Reliance Fresh ke paas, pincode 226010',
    );
    expect(r.line1).toBe('Flat 302, Shanti Apartments, Sector 21');
    expect(r.landmark).toBe('Reliance Fresh');
    expect(r.pincode).toBe('226010');
  });

  test('tamil with அருகில் + பின்கோடு', () => {
    const r = parseAddressText('முகவரி தவறு. B-17, Green Park Extension, Hanuman temple அருகில், பின்கோடு 600020');
    expect(r.line1).toBe('B-17, Green Park Extension');
    expect(r.landmark).toBe('Hanuman temple');
    expect(r.pincode).toBe('600020');
  });

  test('malformed 5-digit pincode is flagged, never accepted', () => {
    const r = parseAddressText('முகவரி தவறு. Plot 9, Lane 4, Shivaji Colony, Government school அருகில், பின்கோடு 64101');
    expect(r.invalidPincode).toBe('64101');
    expect(r.pincode).toBeUndefined();
  });

  test('pincode validation', () => {
    expect(isValidPincode('560038')).toBe(true);
    expect(isValidPincode('40002')).toBe(false);
    expect(isValidPincode('060038')).toBe(false);
    expect(isValidPincode('5600')).toBe(false);
  });

  test('address change detection across languages', () => {
    expect(looksLikeAddressChange('The address is wrong, I moved')).toBe(true);
    expect(looksLikeAddressChange('नई पता है: फ्लैट 402')).toBe(true);
    expect(looksLikeAddressChange('முகவரி தவறு')).toBe(true);
    expect(looksLikeAddressChange('pincode 560038')).toBe(true);
    expect(looksLikeAddressChange('tomorrow evening please')).toBe(false);
  });
});
