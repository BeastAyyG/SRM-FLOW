'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';

import {
    extractFromImageAction,
    extractFromTextAction,
    importFileAction,
    saveTermWindowAction,
    saveTimetableAction,
} from '@/app/actions/timetable';
import type { CapturePreview as CapturePreviewPayload, TimetableActionResult, TimetableSnapshot } from '@/app/actions/timetable';
import { DEMO_BANNER } from '@/lib/timetable/demo';
import type { CourseDraft, CourseSource } from '@/lib/timetable/types';

import { CapturePreview } from './capture-preview';
import { ActionButton, DemoNotice, FOCUS_CLASS, Field, PRESS_CLASS, ResultLine, SectionTitle, SURFACE_CLASS } from './shared';

/**
 * The capture surface: four ways in, one review step.
 *
 * Pasted text and a photo go to Gemini; a `.ics` or `.csv` is parsed here; the grid
 * editor is always available and needs no AI key. Every path returns rows that the
 * student edits and confirms — no path writes to the database without that press.
 */

type Path = 'paste' | 'photo' | 'file' | 'manual';

const PATHS: { id: Path; label: string; blurb: string }[] = [
    { id: 'paste', label: 'Paste text', blurb: 'Copy the week grid from the campus portal or a PDF and paste it here.' },
    { id: 'photo', label: 'Upload a photo', blurb: 'A clear photo of the printed grid works. JPG, PNG or WEBP, up to 8 MB.' },
    { id: 'file', label: 'Calendar or CSV file', blurb: 'An .ics you exported somewhere, or the campus spreadsheet export.' },
    { id: 'manual', label: 'Type it in', blurb: 'No AI, no file. Add each class yourself, as many rows as you need.' },
];

const BLANK_ROW = (term: { termStart: string; termEnd: string }): CourseDraft => ({
    code: '',
    name: '',
    room: '',
    faculty: '',
    weekdays: [1],
    start: '09:00',
    end: '10:00',
    kind: 'lecture',
    termStart: term.termStart,
    termEnd: term.termEnd,
});

interface CaptureScreenProps {
    initial: TimetableActionResult<TimetableSnapshot>;
    term: { termStart: string; termEnd: string };
}

export function CaptureScreen({ initial, term }: CaptureScreenProps) {
    const [path, setPath] = useState<Path>('paste');
    const [busy, setBusy] = useState(false);
    const [preview, setPreview] = useState<CapturePreviewPayload | null>(null);
    const [error, setError] = useState<{ message: string; hint: string | null } | null>(
        initial.ok ? null : { message: initial.error ?? 'Could not load your timetable.', hint: initial.hint },
    );
    const [saved, setSaved] = useState<string | null>(null);
    const [termWindow, setTermWindow] = useState(term);

    const demo = Boolean(initial.data?.demo);

    const run = useCallback(
        async (source: CourseSource, call: () => Promise<TimetableActionResult<CapturePreviewPayload> | null>) => {
            setBusy(true);
            setError(null);
            setSaved(null);
            const result = await call();
            setBusy(false);
            if (!result) return;
            if (!result.ok || !result.data) {
                setError({ message: result.error ?? 'Nothing could be read from that.', hint: result.hint });
                return;
            }
            setPreview({ ...result.data, source });
        },
        [],
    );

    return (
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-6">
            <header className="flex flex-wrap items-end justify-between gap-3">
                <div>
                    <nav aria-label="Breadcrumb" className="text-[0.6875rem] uppercase tracking-[0.09em] text-[var(--text-subtle)]">
                        <Link href="/" className={`${FOCUS_CLASS} hover:text-[var(--text-muted)]`}>SRM FLOW</Link>
                        <span aria-hidden="true"> / </span>
                        <Link href="/timetable" className={`${FOCUS_CLASS} hover:text-[var(--text-muted)]`}>Timetable</Link>
                        <span aria-hidden="true"> / </span>
                        <span aria-current="page" className="text-[var(--text-muted)]">Capture</span>
                    </nav>
                    <h1 className="mt-1 text-[1.625rem] font-semibold leading-[1.12] tracking-[-0.03em] text-[var(--text-primary)]">
                        Add your timetable
                    </h1>
                    <p className="mt-1 max-w-[44rem] text-[0.8125rem] leading-[1.5] text-[var(--text-muted)]">
                        Whatever you give us is read as a draft. You will see every row, fix what is wrong, and press
                        Save yourself — nothing is stored before that.
                    </p>
                </div>
                <Link href="/timetable" className={`btn-secondary ${PRESS_CLASS} ${FOCUS_CLASS}`}>
                    Back to my week
                </Link>
            </header>

            {demo ? <DemoNotice text={DEMO_BANNER} /> : null}
            {saved ? <ResultLine tone="ok" message={saved} hint="Your week view now shows what you confirmed." /> : null}
            {error ? <ResultLine tone="error" message={error.message} hint={error.hint} /> : null}

            <TermWindowCard initialWindow={term} onChange={setTermWindow} demo={demo} />

            <section aria-labelledby="path-heading" className={`${SURFACE_CLASS}`}>
                <SectionTitle id="path-heading" hint="Pick whichever is easiest. They all end at the same review step.">
                    How do you want to give us your timetable?
                </SectionTitle>

                <div role="tablist" aria-label="Capture method" className="flex flex-wrap gap-1.5">
                    {PATHS.map((entry) => (
                        <button
                            key={entry.id}
                            role="tab"
                            id={`tab-${entry.id}`}
                            aria-selected={path === entry.id}
                            aria-controls={`panel-${entry.id}`}
                            onClick={() => {
                                setPath(entry.id);
                                setError(null);
                            }}
                            className={`${FOCUS_CLASS} ${PRESS_CLASS} rounded-[var(--radius-md)] border px-3 py-2 text-[0.8125rem] font-medium ${
                                path === entry.id
                                    ? 'border-[var(--brand)] bg-[var(--error-bg)] text-[var(--text-primary)]'
                                    : 'border-[var(--glass-border)] text-[var(--text-muted)] hover:border-[var(--glass-border-hover)]'
                            }`}
                        >
                            {entry.label}
                        </button>
                    ))}
                </div>

                <p className="mt-2 text-[0.8125rem] leading-[1.5] text-[var(--text-muted)]">
                    {PATHS.find((entry) => entry.id === path)?.blurb}
                </p>

                <div role="tabpanel" id={`panel-${path}`} aria-labelledby={`tab-${path}`} className="mt-3">
                    {path === 'paste' ? <PastePanel term={termWindow} busy={busy} onResult={run} /> : null}
                    {path === 'photo' ? <PhotoPanel term={termWindow} busy={busy} onResult={run} /> : null}
                    {path === 'file' ? <FilePanel busy={busy} onResult={run} /> : null}
                    {path === 'manual' ? <ManualPanel term={termWindow} onResult={setPreview} /> : null}
                </div>
            </section>

            {preview ? (
                <CapturePreview
                    source={preview.source}
                    drafts={preview.drafts}
                    warnings={preview.warnings}
                    conflicts={preview.conflicts}
                    conflictRows={preview.conflictRows}
                    notice={preview.notice}
                    busy={busy}
                    error={null}
                    hint={null}
                    onDiscard={() => setPreview(null)}
                    onSave={(drafts) => {
                        setBusy(true);
                        void saveTimetableAction(drafts, preview.source).then((result) => {
                            setBusy(false);
                            if (result.ok && result.data) {
                                setSaved(
                                    `Saved ${result.data.courses.length} course${result.data.courses.length === 1 ? '' : 'es'}.` +
                                        (demo ? ' In demo mode this is kept in the screen only.' : ''),
                                );
                                setPreview(null);
                            } else {
                                setError({ message: result.error ?? 'Could not save.', hint: result.hint });
                            }
                        });
                    }}
                />
            ) : null}
        </div>
    );
}

function TermWindowCard({
    initialWindow,
    onChange,
    demo,
}: {
    initialWindow: { termStart: string; termEnd: string };
    onChange: (value: { termStart: string; termEnd: string }) => void;
    demo: boolean;
}) {
    const [value, setValue] = useState(initialWindow);
    const [note, setNote] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    return (
        <section aria-labelledby="term-heading" className={`${SURFACE_CLASS} flex flex-col gap-3`}>
            <SectionTitle
                id="term-heading"
                hint="A campus grid almost never prints its dates, and the calendar events need them. Set the window once and every capture path fills it in."
            >
                Term window
            </SectionTitle>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[12rem_12rem_auto]">
                <Field id="term-start" label="First day of classes">
                    <input
                        id="term-start"
                        type="date"
                        className="input font-mono"
                        value={value.termStart}
                        onChange={(event) => setValue((current) => ({ ...current, termStart: event.target.value }))}
                    />
                </Field>
                <Field id="term-end" label="Last day of classes">
                    <input
                        id="term-end"
                        type="date"
                        className="input font-mono"
                        value={value.termEnd}
                        onChange={(event) => setValue((current) => ({ ...current, termEnd: event.target.value }))}
                    />
                </Field>
                <div className="flex items-end">
                    <ActionButton
                        busy={busy}
                        onClick={async () => {
                            setBusy(true);
                            onChange(value);
                            const result = await saveTermWindowAction(value.termStart, value.termEnd);
                            setBusy(false);
                            setNote(result.ok ? (demo ? 'Demo mode: the window is used for this screen only.' : 'Saved for future captures.') : result.error);
                        }}
                    >
                        Use these dates
                    </ActionButton>
                </div>
            </div>
            {note ? <p className="text-[0.75rem] text-[var(--text-muted)]">{note}</p> : null}
        </section>
    );
}

type PanelProps = {
    busy: boolean;
    onResult: (source: CourseSource, call: () => Promise<TimetableActionResult<CapturePreviewPayload> | null>) => void;
};

function PastePanel({ term, busy, onResult }: PanelProps & { term: { termStart: string; termEnd: string } }) {
    const [text, setText] = useState('');
    return (
        <div className="flex flex-col gap-3">
            <Field id="paste" label="Your timetable, as text" hint="Any shape works: rows, columns, tabs. The reader is told to ask you about anything it guesses.">
                <textarea
                    id="paste"
                    className="input min-h-[10rem] font-mono text-[0.8125rem]"
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                    placeholder={'Mon 09:00-10:00 21BCS301 DAA RH-204\nTue 10:00-11:00 21BCS302 OS RH-108'}
                />
            </Field>
            <ActionButton
                variant="primary"
                busy={busy}
                disabled={text.trim().length < 10}
                onClick={() =>
                    onResult('gemini', () => extractFromTextAction(text, term).catch(() => null))
                }
            >
                Read it with Gemini
            </ActionButton>
        </div>
    );
}

function PhotoPanel({ term, busy, onResult }: PanelProps & { term: { termStart: string; termEnd: string } }) {
    const [file, setFile] = useState<File | null>(null);
    return (
        <div className="flex flex-col gap-3">
            <Field id="photo" label="Photo of the grid" hint="Send it straight from a phone camera if that is what you have.">
                <input
                    id="photo"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="input file:mr-3 file:rounded-[var(--radius-sm)] file:border-0 file:bg-[var(--bg-elevated)] file:px-3 file:py-1 file:text-[var(--text-primary)]"
                    onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                />
            </Field>
            {file ? <p className="text-[0.75rem] text-[var(--text-muted)]">{file.name} · {(file.size / 1024).toFixed(0)} KB</p> : null}
            <ActionButton
                variant="primary"
                busy={busy}
                disabled={!file}
                onClick={() => {
                    if (!file) return;
                    const form = new FormData();
                    form.append('image', file);
                    form.append('term', JSON.stringify(term));
                    return onResult('gemini', () => extractFromImageAction(form).catch(() => null));
                }}
            >
                Read the photo with Gemini
            </ActionButton>
        </div>
    );
}

function FilePanel({ busy, onResult }: PanelProps) {
    const [file, setFile] = useState<File | null>(null);
    return (
        <div className="flex flex-col gap-3">
            <Field id="file" label=".ics or .csv file" hint="The file is read in your browser and only its text is sent to us. Nothing is uploaded to storage.">
                <input
                    id="file"
                    type="file"
                    accept=".ics,.csv,.txt,text/calendar,text/csv"
                    className="input file:mr-3 file:rounded-[var(--radius-sm)] file:border-0 file:bg-[var(--bg-elevated)] file:px-3 file:py-1 file:text-[var(--text-primary)]"
                    onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                />
            </Field>
            {file ? <p className="text-[0.75rem] text-[var(--text-muted)]">{file.name} · {(file.size / 1024).toFixed(0)} KB</p> : null}
            <ActionButton
                variant="primary"
                busy={busy}
                disabled={!file}
                onClick={async () => {
                    if (!file) return null;
                    const content = await file.text();
                    return onResult(/\.csv$/i.test(file.name) ? 'csv' : 'ics', () => importFileAction(content, file.name).catch(() => null));
                }}
            >
                Read the file
            </ActionButton>
        </div>
    );
}

function ManualPanel({
    term,
    onResult,
}: {
    term: { termStart: string; termEnd: string };
    onResult: (preview: CapturePreviewPayload) => void;
}) {
    return (
        <div className="flex flex-col gap-3">
            <p className="text-[0.8125rem] leading-[1.5] text-[var(--text-muted)]">
                This opens the same review step with one empty row. Add as many rows as you need there, then Save once.
            </p>
            <ActionButton
                variant="primary"
                onClick={() =>
                    onResult({
                        source: 'manual',
                        drafts: [BLANK_ROW(term)],
                        warnings: [],
                        conflicts: [],
                        conflictRows: [],
                        notice: 'Fill each row in, then save. Nothing is stored until you do.',
                    })
                }
            >
                Start with an empty row
            </ActionButton>
        </div>
    );
}
