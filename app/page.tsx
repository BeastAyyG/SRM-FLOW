import ClientHome from "./client-home";
import { createClient } from "@/lib/supabase-server";
import { DEMO_MODE } from "@/lib/demo/flags";
import { demoReports } from "@/lib/demo/store";
import type { Report } from "@/lib/types";

export const revalidate = 0; // Disable cache for real-time feel
export const dynamic = "force-dynamic";

// Demo mode: render the seeded in-memory store so the app is showable
// with no credentials at all.
export default async function Home() {
  if (DEMO_MODE) {
    const newest = [...demoReports()].sort(
      (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)
    );
    return <ClientHome reports={newest} />;
  }

  // Fetch Real Data from Supabase
  const supabase = createClient();
  let reports: Report[] = [];

  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("reports")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(50); // Reasonable limit for initial load

      if (error) {
        console.error("Error fetching reports:", error.message);
      } else if (data) {
        reports = data as Report[];
      }
    } catch (err) {
      console.error("Unexpected error:", err);
    }
  }

  return <ClientHome reports={reports} />;
}
