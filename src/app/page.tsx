/**
 * @fileoverview Home route: renders the client dashboard with dynamic rendering so
 * the server-rendered "today" snapshot selection is never stale in an edge cache.
 */
import Dashboard from "@/components/Dashboard";

export const dynamic = "force-dynamic";

export default function Home() {
  return <Dashboard />;
}
