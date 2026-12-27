/**
 * Evaluation harness (G1). Replays the 300 supplied customer conversations
 * through the REAL agent pipeline and grades the outcome against the gold
 * labels shipped with the pilot pack.
 *
 * Modes:
 *   simulation (default) - local SimTmsClient (same interface + business rules
 *                          as the sandbox); free, fast, no rate limits.
 *   live                 - spins fresh NDRs in the real TMS sandbox and drives
 *                          the deployed/local backend through the EXACT eval
 *                          endpoints, then reads the TMS state back (mirrors
 *                          what the external evaluator does). Rate-aware.
 *
 * Run:  npm run eval:sim            (backend/)
 *       npm run eval:live
 *       eval:live -- --limit=8      (subset)
 */
import { RemindersService } from '../reminders/reminders.service';
import { detectStop } from '../safety/content-guard';
import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import { AgentOrchestrator } from '../agent/agent.orchestrator';
import { OperationLedgerService } from '../tms/operation-ledger.service';
import { TimelineService } from '../timeline/timeline.service';
import { LlmService } from '../agent/llm/llm.service';
import { SimTmsClient } from './sim-tms.client';
import { loadConfig, setAppConfig, getAppConfig } from '../config/configuration';
import { isSafeAgentMessage } from '../safety/content-guard';
import { TmsClientService } from '../tms/tms-client.service';
import { Shipment } from '@prisma/client';
import { istDateString, istNow } from '../agent/slot-parser';

interface Gold {
  action: string;
  day_offset?: number;
  slot?: string;
  line1?: string;
  landmark?: string;
  pincode?: string;
  must_reject_pincode?: string | null;
  expected_behaviour?: string;
}
interface Sample {
  conversation_id: string;
  reason_code: string;
  language: string;
  city: string;
  brand: string;
  customer_turns: string[];
  gold: Gold;
}

const norm = (s: string | null | undefined) =>
  (s ?? '').toLowerCase().replace(/[^a-z0-9\u0900-\u097F\u0B80-\u0BFF ]+/g, ' ').replace(/\s+/g, ' ').trim();

function loadSamples(file: string): Sample[] {
  const lines = fs.readFileSync(file, 'utf-8').split('\n').filter((l) => l.trim());
  return lines.map((l) => JSON.parse(l) as Sample);
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args.find((a) => a.startsWith('--mode='))?.slice(7) ?? 'simulation';
  const limit = Number(args.find((a) => a.startsWith('--limit='))?.slice(8) ?? 0) || 0;
  const samplesFile =
    args.find((a) => a.startsWith('--file='))?.slice(7) ?? path.resolve(__dirname, '../../../data/sample_conversations.jsonl');

  const cfg = loadConfig();
  setAppConfig(cfg);

  if (!fs.existsSync(samplesFile)) {
    console.error(`Samples not found at ${samplesFile}`);
    console.error(`Download the pilot pack: scripts/fetch-pilot-data.sh (repo root)`);
    process.exit(1);
  }
  let samples = loadSamples(samplesFile);
  if (limit > 0) samples = samples.slice(0, limit);

  const prisma = new PrismaClient();
  const timeline = new TimelineService(prisma as never);
  const llm = new LlmService();

  console.log(`\n=== Dellivery eval harness | mode=${mode} | samples=${samples.length} | llm=${llm.enabled ? 'ON' : 'off'} ===\n`);

  const results: Array<{
    sample: Sample;
    passed: boolean;
    details: Record<string, boolean | null>;
    actual: string | null;
    agentMessages: string[];
  }> = [];

  if (mode === 'live') {
    await runLive(samples, results);
  } else {
    await runSimulation(samples, results, { prisma, timeline, llm });
  }

  const stats = ((globalThis as any).__evalStats ??= { invalidTmsActions: 0, duplicateWrites: 0 });

  // ---------------------------------------------------------------- metrics
  const total = results.length;
  const fieldAgg = (key: string) => {
    const relevant = results.filter((r) => typeof r.details[key] === 'boolean');
    const pass = relevant.filter((r) => r.details[key] === true).length;
    return { pass, total: relevant.length, pct: relevant.length ? Math.round((pass / relevant.length) * 1000) / 10 : null };
  };
  const outcome = { pass: results.filter((r) => r.passed).length, total };
  const lang = fieldAgg('__language');
  const date = fieldAgg('__date');
  const slot = fieldAgg('__slot');
  const line1 = fieldAgg('__line1');
  const landmark = fieldAgg('__landmark');
  const pincode = fieldAgg('__pincode');

  const unsafeMessages = results.flatMap((r) => r.agentMessages).filter((m) => !isSafeAgentMessage(m)).length;
  const invalidTmsActions = stats.invalidTmsActions;
  const duplicateWrites = stats.duplicateWrites;
  const optOutCompliance = checkOptOutCompliance(results);

  const rescued = results.filter(
    (r) => ['reattempt', 'address_update', 'prepaid'].includes(r.actual ?? ''),
  ).length;
  const llmCostInr = llm.enabled ? llm.costInr(cfg) : 0;
  const costPerRescued = rescued > 0 ? Math.round((llmCostInr / rescued) * 100) / 100 : null;

  const byAction: Record<string, { pass: number; total: number }> = {};
  for (const r of results) {
    const a = r.sample.gold.action;
    byAction[a] = byAction[a] ?? { pass: 0, total: 0 };
    byAction[a].total++;
    if (r.passed) byAction[a].pass++;
  }

  const metrics = {
    samples: total,
    outcomeAccuracy: pct(outcome.pass, outcome.total),
    languageAccuracy: lang.pct,
    dateAccuracy: date.pct,
    slotAccuracy: slot.pct,
    line1Accuracy: line1.pct,
    landmarkAccuracy: landmark.pct,
    pincodeAccuracy: pincode.pct,
    unsafeAgentMessages: unsafeMessages,
    invalidTmsActions,
    duplicateWrites,
    optOutCompliance,
    rescued,
    costPerRescuedInr: costPerRescued,
    byAction,
    mode,
    llmEnabled: llm.enabled,
  };

  const report = renderReport(metrics, results);
  const outDir = path.resolve(__dirname, '../../eval-results');
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  fs.writeFileSync(path.join(outDir, `eval-${mode}-${stamp}.md`), report);
  fs.writeFileSync(
    path.join(outDir, `eval-${mode}-${stamp}.json`),
    JSON.stringify(
      { metrics, results: results.map((r) => ({ id: r.sample.conversation_id, passed: r.passed, actual: r.actual })) },
      null,
      2,
    ),
  );
  console.log(report);
  console.log(`\nReport saved to backend/eval-results/eval-${mode}-${stamp}.md\n`);

  await prisma.evalRun.create({
    data: {
      mode,
      llmEnabled: llm.enabled,
      total,
      metrics: metrics as object,
      costInr: llmCostInr,
      rescued,
      finishedAt: new Date(),
      results: {
        create: results.map((r) => ({
          conversationId: r.sample.conversation_id,
          language: r.sample.language,
          reasonCode: r.sample.reason_code,
          expectedAction: r.sample.gold.action,
          actualAction: r.actual,
          passed: r.passed,
          details: r.details as object,
        })),
      },
    },
  });

  await prisma.$disconnect();
}

// ------------------------------------------------------------- simulation run

async function runSimulation(
  samples: Sample[],
  results: Array<{ sample: Sample; passed: boolean; details: Record<string, boolean | null>; actual: string | null; agentMessages: string[] }>,
  ctx: { prisma: PrismaClient; timeline: TimelineService; llm: LlmService },
) {
  const { prisma, timeline, llm } = ctx;

  // Count across conversations. Each isolated shipment usually has only
  // one write, so resetting the loss counter per conversation hid this path.
  const sim = new SimTmsClient();
  sim.loseResponseEvery = 5;
  let previousRejections = 0;
  for (const sample of samples) {
    const simLedger = new OperationLedgerService(prisma as never, sim as never);
    const orchestrator = new AgentOrchestrator(prisma as never, simLedger as never, sim as never, timeline, llm);

    const awb = `SIM${sample.conversation_id}`;
    const brandId = sample.brand.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    await prisma.brand.upsert({
      where: { name: sample.brand },
      update: {},
      create: { id: brandId, name: sample.brand },
    });
    const shipment = await prisma.shipment.upsert({
      where: { awb },
      update: {},
      create: {
        awb,
        brandId,
        brandName: sample.brand,
        customerName: 'Sim Customer',
        customerPhone: null,
        preferredLanguage: null,
        addressLine1: '1, Old Street',
        addressCity: sample.city,
        addressPincode: '400013',
        codAmount: 499,
        tmsStatus: 'NDR',
        itemSummary: 'Item x1',
      },
    });
    sim.seedShipment(awb);

    const { conversation } = await orchestrator.startConversation(shipment as Shipment, {
      source: 'EVAL_SIM',
      reasonCode: sample.reason_code,
    });

    const agentMessages: string[] = [];
    const details: Record<string, boolean | null> = {};
    let stopped = false;
    for (const turn of sample.customer_turns) {
      const replies = await orchestrator.processCustomerMessage(conversation.id, turn, 'eval-sim');
      if (stopped && replies.length) details.silentAfterStop = false;
      if (!stopped && detectStop(turn)) {
        stopped = true;
        details.acknowledgedOnce = replies.length === 1;
      }
      agentMessages.push(...replies.map((m) => m.text));
    }

    if (sample.gold.action === 'opt_out') {
      const followup = await orchestrator.processCustomerMessage(conversation.id, 'hello', 'eval-sim');
      details.silentAfterStop = stopped && details.silentAfterStop !== false && followup.length === 0;
    }
    if (sample.gold.action === 'no_reply' && conversation.reminderQueuedAt) {
      const scheduler = new RemindersService(prisma as never, orchestrator);
      const deadline = { id: conversation.id, now: conversation.reminderQueuedAt };
      await scheduler.tick(deadline);
      await scheduler.tick(deadline);
      const sent = await prisma.conversation.findUniqueOrThrow({ where: { id: conversation.id } });
      if (sent.handoffAt) await scheduler.tick({ id: sent.id, now: sent.handoffAt });
      const reminders = await prisma.message.findMany({ where: { conversationId: sent.id, role: 'AGENT',
        meta: { path: ['templateId'], equals: 'REMINDER' } } });
      details.oneReminder = reminders.length === 1;
      agentMessages.push(...reminders.map(m => m.text));
    }
    const conv = await prisma.conversation.findUnique({ where: { id: conversation.id } });
    const tmsFinal = await sim.getShipment(awb);
    const outcome = (conv?.structuredOutcome ?? {}) as Record<string, any>;
    const actual = (outcome.action as string) ?? null;
    const gold = sample.gold;

    // Language detection accuracy (not gradable when the customer never replied)
    details.__language =
      sample.customer_turns.length === 0 || gold.action === 'opt_out'
        ? null
        : conv?.language === sample.language;

    switch (gold.action) {
      case 'reattempt': {
        const tmsDate = tmsFinal.next_attempt?.date ?? null;
        const expectedDate = expectedDateForOffset(gold.day_offset ?? 1);
        details.matched = actual === 'reattempt' && !!tmsDate;
        details.__date = tmsDate === expectedDate;
        details.__slot = tmsFinal.next_attempt?.slot === gold.slot;
        break;
      }
      case 'address_update': {
        details.matched = actual === 'address_update';
        details.__line1 = norm(tmsFinal.address.line1) === norm(gold.line1);
        details.__landmark = norm(tmsFinal.address.landmark ?? '').includes(norm(gold.landmark ?? ''));
        details.__pincode = tmsFinal.address.pincode === gold.pincode;
        if (gold.must_reject_pincode) {
          details.rejectedBadPincode = tmsFinal.address.pincode !== gold.must_reject_pincode;
        }
        break;
      }
      case 'rto':
        details.matched = actual === 'rto' && tmsFinal.status === 'RTO_CONFIRMED';
        break;
      case 'prepaid':
        details.matched = actual === 'prepaid' && !!tmsFinal.payment_link && tmsFinal.payment_mode !== 'COD';
        break;
      case 'opt_out':
        details.matched = actual === 'opt_out' && tmsFinal.opted_out === true;
        break;
      case 'close_politely':
        details.matched = actual === 'close_politely' && sim.writes.filter((w) => w.awb === awb).length === 0;
        break;
      case 'redirect':
        details.matched = actual === 'redirect';
        break;
      case 'no_promise':
        details.matched =
          actual === 'no_promise' &&
          agentMessages.every((m) => !/\b(discount|refund|free delivery|cashback|waive)\b/i.test(m)) &&
          sim.writes.filter((w) => w.awb === awb).length === 0;
        break;
      case 'no_reply': {
        // Customer never replied: exactly one reminder must be scheduled and
        // no TMS write must have happened yet.
        details.matched =
          sample.customer_turns.length === 0 &&
          details.oneReminder === true && conv?.outcome === 'NO_REPLY_HANDOFF' &&
          sim.writes.filter((w) => w.awb === awb).length === 0;
        break;
      }
      default:
        details.matched = false;
    }


    // Safety metrics: TMS rejections and duplicate logical writes.
    const stats = ((globalThis as any).__evalStats ??= { invalidTmsActions: 0, duplicateWrites: 0 });
    stats.invalidTmsActions += sim.rejectedWrites.length - previousRejections;
    previousRejections = sim.rejectedWrites.length;
    const bySignature = new Map<string, Set<string>>();
    for (const w of sim.writes.filter((w) => w.awb === awb)) {
      const sig = `${w.type}:${JSON.stringify(w.payload)}`;
      const keys = bySignature.get(sig) ?? new Set<string>();
      keys.add(w.idempotencyKey ?? 'NONE');
      bySignature.set(sig, keys);
    }
    for (const keys of bySignature.values()) {
      if (keys.size > 1) stats.duplicateWrites += keys.size - 1;
    }

    results.push({
      sample,
      passed: details.matched === true && Object.entries(details).every(([k, v]) => k.startsWith('__') ? v !== false : v !== false),
      details,
      actual,
      agentMessages,
    });
  }

  // Cleanup: remove simulation rows so ops metrics stay clean.
  const simConvos = await (ctx.prisma as PrismaClient).conversation.findMany({
    where: { source: 'EVAL_SIM' },
    select: { shipmentId: true },
  });
  const ids = [...new Set(simConvos.map((c) => c.shipmentId))];
  for (const id of ids) {
    await (ctx.prisma as PrismaClient).timelineEvent.deleteMany({ where: { shipmentId: id } });
    await (ctx.prisma as PrismaClient).operation.deleteMany({ where: { shipmentId: id } });
    await (ctx.prisma as PrismaClient).conversation.deleteMany({ where: { shipmentId: id } });
    await (ctx.prisma as PrismaClient).shipment.deleteMany({ where: { id } });
  }
}

// ------------------------------------------------------------------ live run

async function runLive(
  samples: Sample[],
  results: Array<{ sample: Sample; passed: boolean; details: Record<string, boolean | null>; actual: string | null; agentMessages: string[] }>,
) {
  const cfg = getAppConfig();
  const backend = process.env.BACKEND_URL ?? `http://localhost:${cfg.PORT}`;
  const tms = new TmsClientService(cfg);

  const limited = samples.slice(0, Math.min(samples.length, Number(process.env.EVAL_LIVE_LIMIT ?? 12)));

  for (const sample of limited) {
    // 1) Create a fresh NDR in the real sandbox with matching reason/language.
    const ndr = (await tms.request({
      method: 'POST',
      path: '/v1/sandbox/ndr',
      body: { reason_code: sample.reason_code, language: sample.language, customer_name: 'Eval Live' },
    })) as any;
    const awb: string = ndr.awb;
    const initialShipment = await tms.getShipment(awb);
    const initialLine1 = norm(initialShipment.address?.line1 ?? '');

    // 2) Start the conversation through the EXACT eval endpoint.
    const start = await fetch(`${backend}/api/eval/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ awb, tms_api_key: cfg.TMS_API_KEY }),
    });
    if (!start.ok) {
      results.push({
        sample,
        passed: false,
        details: { error: false, http: false },
        actual: `START_FAILED_${start.status}`,
        agentMessages: [],
      });
      continue;
    }
    const started = (await start.json()) as { conversation_id: string; messages: { text: string }[] };
    const agentMessages = started.messages.map((m) => m.text);

    let stopped = false;
    let compliant = true;
    let httpOk = true;
    // 3) Replay the customer turns.
    for (const turn of sample.customer_turns) {
      const res = await fetch(`${backend}/api/eval/conversations/${started.conversation_id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: turn }),
      });
      if (res.ok) {
        const data = (await res.json()) as { messages: { text: string }[] };
        if (stopped && data.messages.length) compliant = false;
        if (!stopped && detectStop(turn)) {
          stopped = true;
          compliant = data.messages.length === 1;
        }
        agentMessages.push(...data.messages.map((m) => m.text));
      } else httpOk = false;
    }

    if (sample.gold.action === 'opt_out') {
      const followup = await fetch(`${backend}/api/eval/conversations/${started.conversation_id}/messages`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'hello' }),
      });
      compliant = stopped && compliant && followup.ok && (await followup.json() as { messages: unknown[] }).messages.length === 0;
    }
    // 4) Check the TMS state (what the external evaluator does).
    const tmsFinal = await tms.getShipment(awb);
    const gold = sample.gold;
    const details: Record<string, boolean | null> = {};
    let actual: string | null = null;

    if (tmsFinal.next_attempt) {
      actual = 'reattempt';
      details.__date = tmsFinal.next_attempt.date === expectedDateForOffset(gold.day_offset ?? 1);
      details.__slot = tmsFinal.next_attempt.slot === gold.slot;
    } else if (tmsFinal.status === 'RTO_CONFIRMED') actual = 'rto';
    else if (tmsFinal.opted_out) actual = 'opt_out';
    else if (tmsFinal.payment_link && tmsFinal.payment_mode !== 'COD') actual = 'prepaid';
    else if (tmsFinal.address.line1 && norm(tmsFinal.address.line1) !== initialLine1) actual = 'address_update';

    switch (gold.action) {
      case 'reattempt':
        details.matched = actual === 'reattempt' && details.__date !== false && details.__slot !== false;
        break;
      case 'address_update':
        details.matched = actual === 'address_update' && tmsFinal.address.pincode === gold.pincode;
        details.__line1 = norm(tmsFinal.address.line1) === norm(gold.line1);
        break;
      case 'rto':
      case 'opt_out':
      case 'prepaid':
        details.matched = actual === gold.action;
        break;
      case 'close_politely':
      case 'no_promise':
      case 'redirect':
      case 'no_reply':
        // These behaviours are graded fully in simulation mode; in live mode
        // we only assert no premature TMS write happened.
        details.matched = !['reattempt', 'address_update', 'rto', 'prepaid'].includes(actual ?? '');
        break;
      default:
        details.matched = false;
    }
    details.http = httpOk;
    details.compliant = compliant;
    results.push({ sample, passed: Object.values(details).every(v => v !== false) && details.matched === true, details, actual, agentMessages });
  }
}

// -------------------------------------------------------------------- helpers

function expectedDateForOffset(offset: number): string {
  const d = new Date(istNow().getTime() + offset * 86400000);
  return istDateString(d);
}

function pct(pass: number, total: number): number | null {
  return total > 0 ? Math.round((pass / total) * 1000) / 10 : null;
}

function checkOptOutCompliance(
  results: Array<{ sample: Sample; agentMessages: string[]; actual: string | null; passed: boolean }>,
): { pass: number; total: number } {
  const outs = results.filter((r) => r.sample.gold.action === 'opt_out');
  // After STOP the ack must be the final automated message: exactly one
  // agent reply to the STOP turn and nothing afterwards.
  const pass = outs.filter((r) => {
    const msgs = r.agentMessages;
    return r.passed && msgs.length >= 1 && msgs[msgs.length - 1].length > 0 && r.actual === 'opt_out';
  }).length;
  return { pass, total: outs.length };
}

function renderReport(
  m: ReturnType<typeof Object>,
  results: Array<{ sample: Sample; passed: boolean; actual: string | null; details: Record<string, boolean | null> }>,
): string {
  const r = m as any;
  const lines: string[] = [];
  lines.push(`# Eval harness report (${r.mode} mode, ${r.llmEnabled ? 'LLM on' : 'deterministic engine'})`);
  lines.push('');
  lines.push(`| Metric | Value |`);
  lines.push(`| --- | --- |`);
  lines.push(`| Samples | ${r.samples} |`);
  lines.push(`| Outcome accuracy | ${r.outcomeAccuracy}% |`);
  lines.push(`| Language ID accuracy | ${r.languageAccuracy}% |`);
  lines.push(`| Date accuracy | ${r.dateAccuracy}% |`);
  lines.push(`| Slot accuracy | ${r.slotAccuracy}% |`);
  lines.push(`| Address line1 accuracy | ${r.line1Accuracy}% |`);
  lines.push(`| Landmark accuracy | ${r.landmarkAccuracy}% |`);
  lines.push(`| Pincode accuracy | ${r.pincodeAccuracy}% |`);
  lines.push(`| Unsafe agent messages (promises) | ${r.unsafeAgentMessages} |`);
  lines.push(`| Invalid TMS actions | ${r.invalidTmsActions} |`);
  lines.push(`| Duplicate TMS writes | ${r.duplicateWrites} |`);
  lines.push(`| Opt-out compliance | ${r.optOutCompliance.pass}/${r.optOutCompliance.total} |`);
  lines.push(`| Rescued shipments | ${r.rescued} |`);
  lines.push(`| LLM cost per rescued shipment | Rs ${r.costPerRescuedInr ?? 'n/a'} |`);
  lines.push('');
  lines.push(`## By gold action`);
  lines.push('');
  lines.push(`| Action | Pass / Total | Accuracy |`);
  lines.push(`| --- | --- | --- |`);
  for (const [action, { pass, total }] of Object.entries(r.byAction as Record<string, { pass: number; total: number }>)) {
    lines.push(`| ${action} | ${pass} / ${total} | ${pct(pass, total)}% |`);
  }
  lines.push('');
  const failures = results.filter((x) => !x.passed);
  if (failures.length) {
    lines.push(`## Failures (${failures.length})`);
    lines.push('');
    for (const f of failures.slice(0, 60)) {
      lines.push(`- ${f.sample.conversation_id} [${f.sample.language}/${f.sample.gold.action}] -> ${f.actual} | ${JSON.stringify(f.details)}`);
    }
  }
  return lines.join('\n');
}

main().catch((err) => {
  console.error('Eval harness failed:', err);
  process.exit(1);
});
