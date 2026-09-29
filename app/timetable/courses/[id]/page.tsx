import type { Metadata } from 'next';

import { getTimetableAction } from '@/app/actions/timetable';
import { CourseDetail } from '@/components/timetable/course-detail';

export const metadata: Metadata = {
    title: 'Class details',
    description: 'One class from your timetable: its room, faculty, slot, and what is on your calendar for it.',
};

export const dynamic = 'force-dynamic';

/**
 * One course, addressed by its id.
 *
 * Next 16 hands `params` as a Promise, and `tsc` cannot see that contract — the
 * build can — so it is awaited here rather than read as a property. The row is
 * then looked up through the module action, which filters by the session owner;
 * an id from somebody else simply is not in the list, and this page says so
 * instead of showing their class.
 */
export default async function TimetableCoursePage({ params }: { params: Promise<{ id: string }> }) {
    const [{ id }, result] = await Promise.all([params, getTimetableAction()]);

    const snapshot = result.ok ? result.data : null;
    const course = snapshot?.courses.find((entry) => entry.id === id) ?? null;
    const record = snapshot?.records.find((entry) => entry.courseId === id) ?? null;

    return (
        <CourseDetail
            course={course}
            record={record}
            connected={snapshot?.connection.connected ?? false}
            demo={snapshot?.demo ?? false}
        />
    );
}
