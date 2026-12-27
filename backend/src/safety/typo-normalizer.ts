// Explicit aliases only. Guessing an action or consent from edit distance can
// change a delivery decision or corrupt a customer-supplied street name.
const CURATED: Record<string, string> = {
  // Tanglish day/slot
  nalai: 'naalai', naale: 'naalai', naalay: 'naalai', naali: 'naalai',
  kaale: 'kaalai', kaalay: 'kaalai', kalai: 'kaalai',
  maale: 'maalai', maalay: 'maalai', malai: 'maalai',
  rathri: 'rathri', ratri: 'rathri',
  // Tanglish confirm/refuse
  sari: 'sari', sarri: 'sari', saari: 'sari', sarry: 'sari',
  vendam: 'vendam', vendham: 'vendam', vendan: 'vendam',
  // Hinglish
  nahi: 'nahi', nahin: 'nahin', nahii: 'nahi', nahiin: 'nahi',
  sahi: 'sahi', sahii: 'sahi', saahee: 'sahi',
  thik: 'thik', theek: 'theek', thek: 'theek',
  kal: 'kal', kall: 'kal',
  sham: 'shaam', shaam: 'shaam', shham: 'shaam',
  subah: 'subah', subha: 'subah',
  dopahar: 'dopahar', dopher: 'dopahar',
  confrom: 'confirm', confirmm: 'confirm', confimr: 'confirm', confrim: 'confirm', confim: 'confirm',
  // English delivery
  tomorow: 'tomorrow', tommorow: 'tomorrow', tommorrow: 'tomorrow',
  delivry: 'delivery', delivary: 'delivery',
};

export function normalizeTypos(text: string): string {
  return text.replace(/[A-Za-z]+/g, word => {
    const lower = word.toLowerCase();
    if (!Object.hasOwn(CURATED, lower)) return word;
    const corrected = CURATED[lower];
    if (corrected === lower) return word;
    return word[0] === lower[0] ? corrected : corrected[0].toUpperCase() + corrected.slice(1);
  });
}
