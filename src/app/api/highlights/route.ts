import { z } from 'zod';

import { db } from '@/lib/db';
import { handleRoute, ok } from '@/lib/api';
import { requireUser } from '@/lib/auth';

export const dynamic = 'force-dynamic';

const COLOURS = ['yellow', 'green', 'blue', 'pink'] as const;

const createSchema = z.object({
  subtopicId: z.string().min(1),
  region: z.string().min(1).max(40).default('lesson'),
  start: z.number().int().min(0),
  end: z.number().int().min(1),
  quote: z.string().min(1).max(2000),
  colour: z.enum(COLOURS).default('yellow'),
});

/** The signed-in student's own highlights for one subtopic. */
export const GET = handleRoute('highlights', async (request) => {
  const user = await requireUser();
  const subtopicId = new URL(request.url).searchParams.get('subtopicId');
  if (!subtopicId) return ok({ highlights: [] });

  const rows = await db.highlight.findMany({
    where: { userId: user.id, subtopicId },
    orderBy: { start: 'asc' },
    select: { id: true, region: true, start: true, end: true, quote: true, colour: true },
  });
  return ok({ highlights: rows });
});

export const POST = handleRoute('highlights', async (request) => {
  const user = await requireUser();
  const body = createSchema.parse(await request.json());
  if (body.end <= body.start) return ok({ highlight: null });

  const row = await db.highlight.create({
    // Scoped to the signed-in user, so a crafted request cannot write to
    // somebody else's account.
    data: { ...body, userId: user.id },
    select: { id: true, region: true, start: true, end: true, quote: true, colour: true },
  });
  return ok({ highlight: row });
});

export const DELETE = handleRoute('highlights', async (request) => {
  const user = await requireUser();
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return ok({ deleted: 0 });

  // deleteMany with the user id in the filter: a wrong id deletes nothing
  // rather than someone else's highlight.
  const result = await db.highlight.deleteMany({ where: { id, userId: user.id } });
  return ok({ deleted: result.count });
});
