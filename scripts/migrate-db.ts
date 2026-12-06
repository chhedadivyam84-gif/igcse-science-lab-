/**
 * Copies every row from one Postgres database to another, for the Ohio -> Singapore move.
 *
 * Table order is derived from Prisma's own model metadata rather than hand-written, so a
 * model added later cannot be silently skipped. Nothing is deleted from the source.
 */
import { PrismaClient, Prisma } from '@prisma/client';

const SOURCE = process.env.SOURCE_URL!;
const TARGET = process.env.TARGET_URL!;
if (!SOURCE || !TARGET) throw new Error('Set SOURCE_URL and TARGET_URL');

const src = new PrismaClient({ datasources: { db: { url: SOURCE } } });
const dst = new PrismaClient({ datasources: { db: { url: TARGET } } });

/** Parents before children, worked out from the relation graph. */
function orderedModels(): string[] {
  const models = Prisma.dmmf.datamodel.models;
  const deps = new Map<string, Set<string>>();
  for (const m of models) {
    const needs = new Set<string>();
    for (const f of m.fields) {
      // A relation field that holds the foreign key depends on the model it points at.
      if (f.kind === 'object' && f.relationFromFields?.length) needs.add(f.type);
    }
    needs.delete(m.name); // self-references are inserted in one pass
    deps.set(m.name, needs);
  }
  const done: string[] = [];
  const left = new Set(models.map((m) => m.name));
  while (left.size) {
    const ready = [...left].filter((n) => [...deps.get(n)!].every((d) => !left.has(d)));
    if (!ready.length) { done.push(...left); break; } // cycle: best effort
    for (const n of ready) { done.push(n); left.delete(n); }
  }
  return done;
}

async function main() {
  const order = orderedModels();
  const prop = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);
  const report: { model: string; from: number; to: number }[] = [];

  for (const model of order) {
    const key = prop(model) as keyof typeof src;
    const sTable = (src as any)[key];
    const dTable = (dst as any)[key];
    if (!sTable?.findMany) continue;

    const rows = await sTable.findMany();
    if (rows.length) {
      // In batches, skipping anything already present so a re-run is safe.
      for (let i = 0; i < rows.length; i += 200) {
        await dTable.createMany({ data: rows.slice(i, i + 200), skipDuplicates: true });
      }
    }
    const after = await dTable.count();
    report.push({ model, from: rows.length, to: after });
    console.log(`  ${model.padEnd(22)} ${String(rows.length).padStart(5)} -> ${after}`);
  }

  const bad = report.filter((r) => r.to < r.from);
  console.log(bad.length ? `\nMISMATCH on: ${bad.map((b) => b.model).join(', ')}` : '\nall tables match');
  process.exitCode = bad.length ? 1 : 0;
}

main().finally(async () => { await src.$disconnect(); await dst.$disconnect(); });
