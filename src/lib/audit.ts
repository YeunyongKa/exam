import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/types/database";
import { getRequestInfo } from "@/lib/request";

/**
 * Writes an application-level audit entry (sign-ins, account creation...).
 * Row changes are audited automatically by database triggers.
 */
export async function writeAudit(entry: {
  actorId: string | null;
  action: string;
  tableName?: string;
  recordId?: string;
  details?: Json;
}) {
  const { ip, userAgent } = await getRequestInfo();
  const { error } = await createAdminClient().rpc("write_audit_log", {
    // NULL actor = anonymous (e.g. failed sign-in); the SQL function accepts it.
    p_actor_id: entry.actorId as string,
    p_action: entry.action,
    p_table_name: entry.tableName,
    p_record_id: entry.recordId,
    p_details: entry.details ?? undefined,
    p_ip_address: ip === "unknown" ? undefined : ip,
    p_user_agent: userAgent,
  });
  if (error) console.error("[audit] write failed", error.message);
}
