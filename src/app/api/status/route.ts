import { serverStatus } from "@/lib/server/live";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(await serverStatus(), { headers: { "cache-control": "no-store" } });
}
