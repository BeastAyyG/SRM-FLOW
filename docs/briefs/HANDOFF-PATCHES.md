# Handoff Patches — 7 files Worker 2 does not edit

These are the only locations in the whole build where the two workers would have collided. They
are listed here as before/after, not applied by Worker 2, because every one of them belongs to
a file on the fixes list.

**Owner: Worker 1.** Apply after `lib/campus.ts` exists on `main` (items 1–4 import it).

All seven are 1–3 lines and appendable. None requires a redesign.

---

## 1. `components/feed/new-report-modal.tsx:127` — campus categories

```diff
+ import { CAMPUS_CATEGORIES } from "@/lib/campus";
+
- const CATEGORIES = ["Fire / Explosion", "Gas Leak", "Accident", "Pothole", "Water Issue", "Garbage", "Street Light", "Traffic", "Violence", "Other"];
+ const CATEGORIES = CAMPUS_CATEGORIES;
```

## 2. `components/feed/new-report-modal.tsx:339` — silent Delhi fallback

```diff
+ import { CAMPUS_CENTER } from "@/lib/campus";
+
- const finalLocation = location || { lat: 28.6139, lng: 77.2090 }; // Default to New Delhi if GPS blocked
+ if (!location) {
+     // Never silently file a complaint in the wrong city.
+     setError("Location is required. Allow GPS access, or enter the location manually.");
+     setIsSubmitting(false);
+     return;
+ }
+ const finalLocation = location;
```

The current line silently files a complaint in **Delhi** when the user denies GPS. On a campus
system that is a data-integrity bug, not a cosmetic one.

## 3. `app/actions/analyze.ts:47-81` — the prompt is for a different product

The prompt asks Gemini to classify *stampedes, earthquakes, terror attacks, gas leaks* into
CRITICAL/HIGH/STANDARD tiers. Campus complaints — broken fan, hostel water, mess food, Wi-Fi,
projector, lift, parking — all land in `"Other"`.

Replace the category/tier block with the campus taxonomy from `lib/campus.ts`. Keep the JSON
contract exactly as-is — `analyze.ts:104-105` casts the result to `AnalysisResult` and
`lib/types.ts` depends on the shape:

```json
{
  "category": "string",
  "severityScore": 1,
  "description": "string",
  "priority": "CRITICAL|HIGH|NORMAL|LOW",
  "isEmergency": false
}
```

## 4. `app/client-home.tsx:50` — map opens on Bengaluru

```diff
+ import { CAMPUS_CENTER } from "@/lib/campus";
+
- const defaultCenter: [number, number] = [12.9716, 77.5946];
+ const defaultCenter: [number, number] = CAMPUS_CENTER;
```

## 5. `components/officer/work-console.tsx` — photo required to close

Three hunks. This is the core product rule: **a ticket closes only with proof.**

**Hunk A** — `:18`, reject a resolution with no photo:
```diff
- if (!description) return;
+ if (!description) return;
+ if (type === 'resolution' && !file) {
+     alert("A resolution photo is required to close this report.");
+     return;
+ }
```

**Hunk B** — `:22-26`, implement the discarded upload (this is F4, Worker 1's core fix):
```diff
- let imageUrl = undefined;
- if (file) {
-     // imageUrl = await uploadFile(file);
- }
+ let imageUrl: string | undefined = undefined;
+ if (file) {
+     const ext = file.name.split('.').pop() || 'jpg';
+     const path = `resolutions/${reportId}-${Date.now()}.${ext}`;
+     const { error: upErr } = await supabase.storage
+         .from("report-images")
+         .upload(path, file, { cacheControl: "3600", upsert: false });
+     if (upErr) {
+         alert("Photo upload failed. The ticket was not closed.");
+         setLoading(false);
+         return;
+     }
+     imageUrl = supabase.storage.from("report-images").getPublicUrl(path).data.publicUrl;
+ }
```

**Hunk C** — `:119`, make the control reflect it:
```diff
- disabled={loading || !description}
+ disabled={loading || !description || (type === 'resolution' && !file)}
```

## 6. `app/actions/officer.ts:90-94` — the completion write is silently dropped

```diff
- await supabase
-     .from('report_assignments')
-     .update({ status: 'COMPLETED' })
-     .eq('report_id', reportId)
-     .eq('officer_id', user.id);
+ const { error: assignErr } = await supabase
+     .from('report_assignments')
+     .update({ status: 'COMPLETED' })
+     .eq('report_id', reportId)
+     .eq('officer_id', user.id);
+ if (assignErr) {
+     // report_assignments has no UPDATE policy, so this always fails silently.
+     console.error("Failed to complete assignment:", assignErr.message);
+ }
```

`20240131_officer_schema.sql` creates only SELECT and INSERT policies on
`report_assignments` — no UPDATE. The write is rejected by RLS and the return is unchecked, so
a closed ticket stays in the officer's ACTIVE list forever. The **policy** belongs in Worker
1's `0001`–`0009` block:

```sql
drop policy if exists "Officials can complete own assignments" on report_assignments;
create policy "Officials can complete own assignments"
  on report_assignments for update
  using ( auth.uid() = officer_id )
  with check ( auth.uid() = officer_id );
```

## 7. `app/officer/layout.tsx:30-33` — the queue is unreachable from the nav

```diff
                         <Link href="/officer/nearby" className="flex items-center gap-2 hover:text-red-400 transition-colors">
                             <Map className="h-4 w-4" />
                             Nearby Reports
                         </Link>
+                        <Link href="/officer/queue" className="flex items-center gap-2 hover:text-red-400 transition-colors">
+                            <ListTodo className="h-4 w-4" />
+                            Queue
+                        </Link>
```

Add the same link to the mobile bottom nav at `:45-52`. `/officer/queue` is Worker 2's page —
all open complaints ordered by severity then age, with no geolocation gate. It replaces
`/officer/nearby`, which hides the rest of campus inside 5 km of wherever the officer is
standing and shows a dead-end permission prompt on denial.
