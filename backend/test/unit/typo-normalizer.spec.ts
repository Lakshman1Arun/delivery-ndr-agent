import { normalizeTypos } from '../../src/safety/typo-normalizer';

describe('normalizeTypos', () => {
  it('corrects curated misspellings', () => {
    expect(normalizeTypos('nalai maale')).toBe('naalai maalai');
    expect(normalizeTypos('sahii thik')).toBe('sahi thik');
    expect(normalizeTypos('tomorow delivry')).toBe('tomorrow delivery');
  });
  it('recognises day and refusal variants', () => {
    expect(normalizeTypos('naalay')).toBe('naalai');
    expect(normalizeTypos('vendham')).toBe('vendam');
  });
  it('leaves unknown/short words alone', () => {
    expect(normalizeTypos('xyz')).toBe('xyz');
    expect(normalizeTypos('ho')).toBe('ho'); // short, never corrected
  });
  it('preserves punctuation and case', () => {
    expect(normalizeTypos('Naalai Maalai!')).toBe('Naalai Maalai!');
  });
});
