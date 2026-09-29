import type { Metadata } from 'next';

import { getTimetableAction } from '@/app/actions/timetable';
import { CaptureScreen } from '@/components/timetable/capture-screen';
import { defaultTermWindow } from '@/lib/timetable/term';

export const metadata: Metadata = {
    title: 'Add your timetable',
    description:
        'Capture your SRM AP timetable by pasting it, photographing it, importing a file or typing it in — then confirm every class before it is saved.',
};

export const dynamic = 'force-dynamic';

/**
 * The capture surface, on its own address, because the review step is the part
 * that deserves the whole screen. Data comes from the module action, which
 * authorises its own request.
 */
export default async function TimetableCapturePage() {
    const result = await getTimetableAction();
    const snapshot = result.ok ? result.data : null;
    const fallback = defaultTermWindow();

    return (
        <CaptureScreen
            initial={result}
            term={{
                termStart: snapshot?.termStart ?? fallback.termStart,
                termEnd: snapshot?.termEnd ?? fallback.termEnd,
            }}
        />
    );
}
