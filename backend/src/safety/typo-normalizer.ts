// Explicit aliases only. Guessing an action or consent from edit distance can
// change a delivery decision or corrupt a customer-supplied street name.
const CURATED: Record<string, string> = {
  // Tanglish day/slot
  nalai: 'naalai', naale: 'naalai', naalay: 'naalai', naali: 'naalai',
  nalaiku: 'naalaiku', naalaikku: 'naalaiku', naleku: 'naalaiku', nalaikki: 'naalaiku',
  innaiku: 'innaiku', iniku: 'innaiku', innaikku: 'innaiku', innekku: 'innaiku',
  nalanniku: 'naalanniku', naalannikku: 'naalanniku',
  kaale: 'kaalai', kaalay: 'kaalai', kalai: 'kaalai', kalaila: 'kaalaila',
  madhyanam: 'madhiyanam', mathiyanam: 'madhiyanam', madhiyam: 'madhiyam',
  maale: 'maalai', maalay: 'maalai', malai: 'maalai',
  sayangalam: 'saayangalam', saayangaalam: 'saayangalam', sayam: 'saayangalam',
  rathri: 'rathri', ratri: 'rathri',
  // Tanglish confirm/refuse/actions
  sari: 'sari', sarri: 'sari', saari: 'sari', sarry: 'sari', seri: 'sari', sheri: 'sari',
  vendam: 'vendam', vendham: 'vendam', vendan: 'vendam', venam: 'vendam', vena: 'vendam', vendaam: 'vendam',
  anupunga: 'anuppunga', anupu: 'anuppu', panunga: 'pannunga', panu: 'pannu', mathunga: 'maathunga',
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
