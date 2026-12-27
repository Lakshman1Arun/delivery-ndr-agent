/* eslint-disable */
// Seed: brand configuration (G2) for the 10 pilot brands.
// Deterministic defaults; edit live from the Ops console -> Brands.
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const DEFAULT_ACTIONS = ['RESCHEDULE_DELIVERY', 'UPDATE_ADDRESS', 'SWITCH_TO_PREPAID', 'CONFIRM_RTO'];
const DEFAULT_LANGS = ['en', 'hi', 'hinglish', 'ta'];

const BRANDS = [
  'Wakefit',
  'Plum',
  'boAt',
  'Sugar Cosmetics',
  'Mamaearth',
  'Bewakoof',
  'Lenskart Lite',
  'Bombay Shaving Co',
  'Snitch',
  'The Souled Store',
];

function slug(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

async function main() {
  for (const name of BRANDS) {
    await prisma.brand.upsert({
      where: { name },
      update: {},
      create: {
        id: slug(name),
        name,
        tone: 'friendly_professional',
        languages: DEFAULT_LANGS,
        allowedActions: DEFAULT_ACTIONS,
        reminderDelayMinutes: 240,
        maxReminders: 1,
      },
    });
  }
  console.log(`Seeded ${BRANDS.length} brand configurations.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
