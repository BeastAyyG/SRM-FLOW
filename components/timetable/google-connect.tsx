'use client';

import { useState } from 'react';

import { startGoogleConnectAction, disconnectGoogleAction } from '@/app/actions/timetable';
import { consentSummary } from '@/lib/timetable/google-auth';
import { CONSENT_PLAIN_LANGUAGE } from '@/lib/timetable/client-view';
import { weekdayChips } from '@/lib/timetable/week-view';
import type { ConnectionView, Weekday } from '@/lib/timetable/types';

import { ActionButton, FOCUS_CLASS, PRESS_CLASS, ResultLine, SectionTitle, SURFACE_CLASS } from './shared';

/**
 * Consent, as an interface.
 *
 * The control says which calendar gets written, what will be created, and that
 * disconnect is one action that removes exactly what was created — in the app's
 * words, before anything is asked of Google. Connection is only offered where it
 * is needed (the sync panel), never at sign-in, and the return path is our own
 * timetable route so the callback cannot be pointed elsewhere.
 */

interface GoogleConnectProps {
    connection: ConnectionView;
    courseCount: number;
    weekdays: readonly Weekday[];
    /** The sync records, so disconnect can promise a real number of removals. */
    eventCount: number;
    onResult: (message: string, hint: string | null) => void;
    onDisconnected: () => void;
}

export function GoogleConnect({
    connection,
    courseCount,
    weekdays,
    eventCount,
    onResult,
    onDisconnected,
}: GoogleConnectProps) {
    const [busy, setBusy] = useState(false);
    const [confirming, setConfirming] = useState(false);

    const lines = consentSummary({
        calendarLabel: connection.calendarLabel || connection.calendarId,
        courseCount,
        weekdays,
    });

    async function connect() {
        setBusy(true);
        const result = await startGoogleConnectAction('/timetable');
        setBusy(false);
        if (!result.ok || !result.data) {
            onResult(result.error ?? 'Could not start the Google connection.', result.hint);
            return;
        }
        if (result.demo || !result.data.url) {
            onResult(result.data.lines.join(' '), null);
            return;
        }
        // A full navigation, not a fetch: the consent screen must be Google's page.
        window.location.assign(result.data.url);
    }

    async function disconnect() {
        setBusy(true);
        const result = await disconnectGoogleAction();
        setBusy(false);
        setConfirming(false);
        if (!result.ok) {
            onResult(result.error ?? 'Disconnect did not finish.', result.hint);
            return;
        }
        onDisconnected();
        onResult(
            result.data
                ? `${result.data.removed} event${result.data.removed === 1 ? '' : 's'} removed from Google, and our access revoked.`
                : 'Disconnected.',
            result.data?.note ?? null,
        );
    }

    return (
        <section aria-labelledby="connect-heading" className={`${SURFACE_CLASS} flex flex-col gap-3`}>
            <SectionTitle
                id="connect-heading"
                hint={
                    connection.connected
                        ? 'SRM FLOW can put your classes on this Google Calendar and update them when the timetable changes.'
                        : 'Your timetable works without Google: it is saved here, and you can download it as a calendar file any time. Connecting only adds live events.'
                }
            >
                {connection.connected ? 'Connected to Google Calendar' : 'Connect Google Calendar'}
            </SectionTitle>

            <ul className="flex flex-col gap-1.5 rounded-[var(--radius-md)] bg-[var(--bg-surface)] p-3">
                {lines.map((line) => (
                    <li key={line} className="flex gap-2 text-[0.8125rem] leading-[1.5] text-[var(--text-secondary)]">
                        <span aria-hidden="true" className="text-[var(--info)]">•</span>
                        <span>{line}</span>
                    </li>
                ))}
            </ul>

            <div className="flex flex-col gap-1.5">
                <h3 className="text-[0.6875rem] font-semibold uppercase tracking-[0.09em] text-[var(--text-subtle)]">
                    What we ask Google for
                </h3>
                <ul className="flex flex-col gap-1">
                    {CONSENT_PLAIN_LANGUAGE.map((line) => (
                        <li key={line} className="text-[0.8125rem] leading-[1.45] text-[var(--text-muted)]">{line}</li>
                    ))}
                </ul>
            </div>

            {connection.connected ? (
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[0.8125rem]">
                    <dt className="text-[var(--text-subtle)]">Calendar</dt>
                    <dd className="text-[var(--text-primary)]">
                        {connection.calendarLabel || connection.calendarId}
                        <span className="ml-1 font-mono text-[0.6875rem] text-[var(--text-subtle)]">
                            ({connection.calendarId})
                        </span>
                    </dd>
                    <dt className="text-[var(--text-subtle)]">Since</dt>
                    <dd className="text-[var(--text-secondary)]">{connection.connectedAt?.slice(0, 10) ?? 'unknown'}</dd>
                    <dt className="text-[var(--text-subtle)]">SRM FLOW created</dt>
                    <dd className="text-[var(--text-secondary)]">
                        {eventCount} calendar event{eventCount === 1 ? '' : 's'}
                    </dd>
                </dl>
            ) : null}

            {connection.demo ? (
                <ResultLine
                    tone="info"
                    message="Demo mode: there is no Google connection here, and pressing Connect will not leave this page."
                    hint="The week view and the .ics download are real; only the calendar write is simulated."
                />
            ) : null}

            {connection.connected ? (
                <div className="flex flex-col gap-2 border-t border-[var(--glass-border)] pt-3">
                    <p className="text-[0.75rem] leading-[1.45] text-[var(--text-muted)]">
                        Disconnecting deletes the {eventCount} event{eventCount === 1 ? '' : 's'} SRM FLOW created, revokes
                        our access at Google and forgets the tokens. Events you made yourself are not touched.
                    </p>
                    {confirming ? (
                        <div className="flex flex-wrap items-center gap-2">
                            <ActionButton
                                variant="primary"
                                busy={busy}
                                onClick={() => void disconnect()}
                                ariaLabel="Confirm disconnect: remove the events SRM FLOW created and revoke access"
                            >
                                Yes, disconnect and remove them
                            </ActionButton>
                            <ActionButton onClick={() => setConfirming(false)} disabled={busy}>
                                Keep connected
                            </ActionButton>
                        </div>
                    ) : (
                        <ActionButton
                            busy={busy}
                            onClick={() => setConfirming(true)}
                            ariaLabel="Disconnect Google Calendar"
                            className="border-[var(--error)]"
                        >
                            Disconnect
                        </ActionButton>
                    )}
                </div>
            ) : (
                <div className="border-t border-[var(--glass-border)] pt-3">
                    <ActionButton variant="primary" busy={busy} onClick={() => void connect()}>
                        {connection.demo ? 'Connect (simulated in demo)' : 'Connect Google Calendar'}
                    </ActionButton>
                    <p className="mt-2 text-[0.75rem] leading-[1.45] text-[var(--text-subtle)]">
                        You will leave SRM FLOW for Google&apos;s consent screen, choose an account there, and come back to
                        this page. Nothing is written until the first sync.
                    </p>
                </div>
            )}

            <p className="text-[0.6875rem] leading-[1.45] text-[var(--text-subtle)]">
                {weekdays.length > 0
                    ? `Your classes cover ${weekdayChips(weekdays)} (${weekdays.length} day${weekdays.length === 1 ? '' : 's'}).`
                    : 'You have no classes saved yet, so there is nothing to create on Google.'}
            </p>

            <button type="button" className={`${FOCUS_CLASS} ${PRESS_CLASS} sr-only`}>
                Skip: use the .ics download instead
            </button>
        </section>
    );
}
