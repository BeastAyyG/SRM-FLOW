import type { Metadata } from 'next';

import { getTimetableAction } from '@/app/actions/timetable';
import { TimetableScreen } from '@/components/timetable/timetable-screen';
import { campusClock } from '@/lib/timetable/week-view';

export const metadata: Metadata = {
    title: 'Timetable',
    description:
        'Your SRM AP week in SRM FLOW: classes by day with rooms and faculty, clash warnings, a .ics download, and live events on your Google Calendar.',
};

/**
 * The screen reads its own data on the server, through the module action, so the
 * week is in the first HTML rather than after a spinner. `requireSession()` runs
 * inside that action (server actions bypass middleware, so nothing above it has
 * authorised the request), and `cookies()` makes this route dynamic: a timetable
 * must never be cached for the wrong student.
 */
export const dynamic = 'force-dynamic';

export default async function TimetablePage({
    searchParams,
}: {
    /** Next 16: `searchParams` is a Promise. `tsc` does not check this shape; the build does. */
    searchParams: Promise<{ tt?: string; status?: string }>;
}) {
    const [result, params] = await Promise.all([getTimetableAction(), searchParams]);
    const clock = campusClock();

    return (
        <TimetableScreen
            initial={result}
            callback={params.tt ?? params.status ?? null}
            today={clock.date}
            nowTime={clock.time}
        />
    );
}
