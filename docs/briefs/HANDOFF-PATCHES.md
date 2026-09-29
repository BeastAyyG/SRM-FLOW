# Handoff Patches — 8 files Worker 2 does not edit

These are the only locations in the whole build where the two workers would have collided. They
are listed here as before/after, not applied by Worker 2, because every one of them belongs to
a file on the fixes list.

**Owner: Worker 1.** Apply after `lib/campus.ts` exists on `main` (items 1–4 import it).

All eight are 1–3 lines and appendable. None requires a redesign. Item 8 was added after the
second session, which found that `/officer/nearby` and `/officer/queue` now cover the same ground.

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

## 8. `app/officer/nearby/page.tsx` — replace the geolocation gate with a redirect

Added in the second session. The whole file is a `'use client'` component that calls
`navigator.geolocation.getCurrentPosition` on mount and, on denial, sets `permissionDenied` and
renders a dead end — so an officer indoors, or on a desktop, gets **no queue at all**. Now that
`/officer/queue` (patch 7) shows the same data with no location requirement, this page should
stop existing as a page.

```diff
- 'use client';
-
- import { useEffect, useState } from "react";
- import { getNearbyReportsForOfficer, claimReport } from "@/app/actions/officer";
- import { Report } from "@/lib/types";
- import { Loader2, MapPin, Navigation, Locate } from "lucide-react";
- import Link from "next/link";
- import { useRouter } from "next/navigation";
-
- export default function NearbyReportsPage() {
+ import { redirect } from "next/navigation";
+
+ // Deprecated: the queue no longer depends on where the officer is standing.
+ // Kept as a redirect so bookmarks and the existing nav item still resolve.
+ export default function NearbyReportsPage() {
+     redirect("/officer/queue");
+ }
```

Deleting the file outright is equally correct. A redirect is preferred only because it preserves
any link already pointing here — including the mobile bottom-nav entry that patches 7's sibling
hunk adds.


## 9. `app/actions/submit-report.ts` — nobody can hand the reporter their tracking link

Added in the reconciliation session. This is the one gap in the live tracking path that
Worker 2 **cannot** close alone, and it must not be quietly left out.

`supabase/migrations/0100_report_tracking_tokens.sql` mints a token per report from an
`after insert` trigger, and `app/actions/track-report.ts` reads a status by that token. What
does not exist is the moment in between: the instant a complaint is filed, when the reporter
has to be *given* the code. `components/track/report-link-card.tsx` is built and ready — it
takes a token and renders the link, the copy button and the plain warning that anyone holding
the link can see this report's status. Nothing renders it, because nothing has the token.

Why the obvious fixes are all wrong:

| Attempt | Why it fails |
|---|---|
| Grant `anon` select on `report_status_public` and let the caller filter by token | A view with no row predicate that anon can select **is** a list of every complaint on campus. The token stops being the capability. This is what the original brief asked for; 0100 §4 revokes it and `tests/features/tracking.test.ts` asserts the revocation. |
| A definer `report_token_for_report(uuid)` the action calls after inserting | Any anon caller can invoke it with any report id and harvest that report's link. It converts a 160-bit secret into an unauthenticated dump. |
| Register a caller-minted token over the trigger's | DoS on a just-filed report, and the reporter's link silently dies. |

The change belongs to `submit-report.ts`, so it is a patch and not an edit. It needs the insert
to come back with an id, and it needs the whole filing to be one definer call so the token can
be returned only to the transaction that created it:

```diff
-    const { error } = await supabase
-        .from("reports")
-        .insert({ user_id: finalUserId, category, description, severity, lat, lng,
-                  image_url: imageUrl, image_hash: imageHash, status: "OPEN" });
+    // One definer call, so `xmin = pg_current_xact_id()` can prove the caller
+    // is the session that created the row. A second, unauthenticated call
+    // cannot — it is a different transaction, and gets nothing back.
+    const { data, error } = await supabase.rpc("report_file_and_token", {
+        p_category: category,
+        p_description: description,
+        p_severity: severity,
+        p_lat: lat,
+        p_lng: lng,
+        p_image_url: imageUrl,
+        p_image_hash: imageHash,
+        p_user_id: finalUserId,
+    });
```

```ts
// proposed, in a 01xx migration owned by whoever files reports:
create or replace function public.report_file_and_token(...) returns text
language plpgsql security definer set search_path = public as $$
declare v_report uuid; v_token text;
begin
    insert into reports (...) values (...) returning id into v_report;
    select token into v_token from report_tokens
      where report_id = v_report and xmin = pg_current_xact_id()::xid;
    return v_token;   -- the trigger already minted it, in this same transaction
end; $$;
```

Then the caller renders `<ReportLinkCard token={token} origin={...} />`. **Until this lands, the
live tracking path is complete on the read side and unreachable on the issue side**: filing a
complaint gives the citizen nothing to keep. Demo mode is unaffected — its codes are seeded.

## 10. `app/actions/get-updates.ts:29-36` — the public report page still publishes internal notes

`20240131_officer_schema.sql:62-64` is `for select using (true)` on `report_updates`,
`get-updates.ts` applies no `type` filter, and `work-console.tsx` lets an officer file
`type='note'`. 0100 fixes the *tracking* page by projecting a view that excludes notes. The
report page this action feeds is a different surface and is still leaking. One line:

```diff
         .from('report_updates')
         .select(`
             *,
             users:officer_id (name, avatar_url)
         `)
+        // Internal notes are for the officer console, which reads them through
+        // officer_case_timeline (0106). This is the citizen-facing fetch.
+        .neq('type', 'note')
         .eq('report_id', reportId)
```

Note that `avatar_url` is named here and defined in no SQL file (brief defect #5) — that join is
a separate failure on the same line, and `users` has no read policy for anyone but the owner, so
the join returns nothing today.
