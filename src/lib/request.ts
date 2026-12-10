import "server-only";
import { headers } from "next/headers";

/** Client IP and user agent as seen by Vercel (x-forwarded-for is set by the platform). */
export async function getRequestInfo() {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || h.get("x-real-ip") || "unknown";
  const userAgent = h.get("user-agent")?.slice(0, 1000) ?? "";
  return { ip, userAgent };
}
