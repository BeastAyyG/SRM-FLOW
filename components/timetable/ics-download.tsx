'use client';

import { useCallback, useState } from 'react';

import { buildIcsForDownloadAction } from '@/app/actions/timetable';

import { ActionButton, ResultLine, SectionTitle, SURFACE_CLASS } from './shared';

/**
 * The calendar file, for the student who never touches Google.
 *
 * Built by the same pure generator the sync uses, so the file and the live events
 * cannot disagree: same `UID`, same `RRULE`, same term window. The download is
 * assembled in the browser from the action&apos;s text, so no calendar data is ever
 * put into a URL.
 */
export function IcsDownload({ courseCount, demo }: { courseCount: number; demo: boolean }) {
    const [busy, setBusy] = useState(false);
    const [state, setState] = useState<{ tone: 'ok' | 'error'; message: string; hint: string | null } | null>(null);

    const download = useCallback(async () => {
        setBusy(true);
        setState(null);
        const result = await buildIcsForDownloadAction();
        setBusy(false);
        if (!result.ok || !result.data) {
            setState({ tone: 'error', message: result.error ?? 'Could not build the file.', hint: result.hint });
            return;
        }
        const blob = new Blob([result.data.text], { type: 'text/calendar;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = result.data.fileName;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
        setState({
            tone: 'ok',
            message: `Downloaded ${result.data.fileName} with ${result.data.events} recurring event${result.data.events === 1 ? '' : 's'}.`,
            hint: demo ? 'Demo mode: this file really was built, from the seeded classes.' : 'Open it in your calendar app and choose Import or Add to calendar.',
        });
    }, [demo]);

    return (
        <section aria-labelledby="ics-heading" className={`${SURFACE_CLASS} flex flex-col gap-3`}>
            <SectionTitle
                id="ics-heading"
                hint="One file with every class as a recurring event. Import it into Google Calendar, Apple Calendar, Outlook or a phone calendar app — it needs no account with us and no connection to Google."
            >
                Download as .ics
            </SectionTitle>

            {state ? <ResultLine tone={state.tone} message={state.message} hint={state.hint} /> : null}

            <div className="flex flex-wrap items-center gap-2">
                <ActionButton variant="primary" busy={busy} disabled={courseCount === 0} onClick={() => void download()}>
                    Download .ics
                </ActionButton>
                <p className="text-[0.75rem] leading-[1.45] text-[var(--text-muted)]">
                    {courseCount === 0
                        ? 'Nothing to export yet — save at least one class first.'
                        : `${courseCount} saved course${courseCount === 1 ? '' : 's'} would go into the file. Re-download after any change: the events keep the same identity, so an import updates rather than duplicates.`}
                </p>
            </div>
        </section>
    );
}
