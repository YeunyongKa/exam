import { z } from "zod";
import { CLIENT_EVENT_TYPES, MAX_BATCH } from "@/lib/exam/proctoring";

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

const details = z
  .object({
    blocked: z.boolean().optional(),
    away_ms: z.number().int().min(0).max(604_800_000).optional(),
    with_tab_switch: z.boolean().optional(),
    chars: z.number().int().min(0).max(10_000_000).optional(),
    unsupported: z.boolean().optional(),
    in_editor: z.boolean().optional(),
  })
  .strict();

export const activityEventSchema = z.object({
  type: z.enum(CLIENT_EVENT_TYPES),
  at: z.iso.datetime({ offset: true }),
  question_id: uuid.nullish(),
  details: details.optional(),
});

/** Body of POST /api/exam/activity. */
export const activityBatchSchema = z.object({
  sessionId: uuid,
  events: z.array(activityEventSchema).min(1).max(MAX_BATCH),
});
