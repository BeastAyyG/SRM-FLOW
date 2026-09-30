'use client';

import { useCallback, useMemo, useState } from 'react';

import { validateCourseFieldAction } from '@/app/actions/timetable';
import { COURSE_KINDS, TEACHING_WEEKDAYS, WEEKDAY_LABELS } from '@/lib/timetable/constants';
import { timeRangeLabel, weekdayChips } from '@/lib/timetable/week-view';
import { normalizeWeekdays, validateDraft } from '@/lib/timetable/validate';
import type { CourseDraft, CourseKind, CourseSource, Weekday } from '@/lib/timetable/types';

import { WarningList } from './conflicts-banner';
import { ActionButton, Field, FOCUS_CLASS, PRESS_CLASS, ResultLine, SectionTitle, SURFACE_CLASS } from './shared';

/**
 * The review step every capture path must pass through.
 *
 * Nothing here is a done deal: an extraction (Gemini, .ics, CSV) arrives as rows
 * the student edits, and Save is the only thing that writes. The copy says so, the
 * header names the source, and a row that cannot be validated is blocked inline
 * rather than silently dropped at submit.
 */

const SOURCE_LABEL: Record<CourseSource, string> = {
    gemini: 'read from your timetable by Gemini',
    ics: 'read from a calendar file',
    csv: 'read from a spreadsheet export',
    manual: 'typed in by you',
    demo: 'demo data, seeded for this screen',
};

type RowErrors = Record<string, string | null>;

interface CapturePreviewProps {
    source: CourseSource;
    drafts: CourseDraft[];
    warnings: readonly string[];
    conflicts: readonly string[];
    /** Which rows those overlaps are about, so the marker sits on the row itself. */
    conflictRows: readonly number[];
    notice: string;
    busy: boolean;
    onDiscard: () => void;
    onSave: (drafts: CourseDraft[]) => void;
    error: string | null;
    hint: string | null;
}

export function CapturePreview({
    source,
    drafts,
    warnings,
    conflicts,
    conflictRows,
    notice,
    busy,
    onDiscard,
    onSave,
    error,
    hint,
}: CapturePreviewProps) {
    const [rows, setRows] = useState<CourseDraft[]>(drafts);
    const [dropped, setDropped] = useState<number[]>([]);

    const update = useCallback((index: number, patch: Partial<CourseDraft>) => {
        setRows((current) => current.map((row, position) => (position === index ? { ...row, ...patch } : row)));
    }, []);

    const live = rows.map((row, index) => ({ row, index })).filter((entry) => !dropped.includes(entry.index));
    const blocking = live.filter((entry) => !validateDraft(entry.row).ok).length;
    const addedManually = rows.length - drafts.length;

    return (
        <section aria-labelledby="review-heading" className={`${SURFACE_CLASS} flex flex-col gap-3`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
                <SectionTitle id="review-heading" hint={`These rows came from ${SOURCE_LABEL[source]}${addedManually > 0 ? `, plus ${addedManually} you added here` : ''}.`}>
                    Check them before saving
                </SectionTitle>
                <span className="rounded-full border border-[var(--warning)] px-2.5 py-1 text-[0.6875rem] uppercase tracking-[0.08em] text-[var(--warning)]">
                    not saved yet
                </span>
            </div>

            <ResultLine tone="info" message={notice} />
            {error ? <ResultLine tone="error" message={error} hint={hint} /> : null}
            <WarningList warnings={warnings} label="What the reader was unsure about" />
            <WarningList warnings={conflicts} label="Overlaps in this batch" />

            <ul className="flex flex-col gap-3">
                {live.map((entry) => (
                    <RowEditor
                        key={`${entry.index}-${entry.row.code}-${entry.row.start}`}
                        index={entry.index}
                        row={entry.row}
                        conflicted={conflictRows.includes(entry.index)}
                        busy={busy}
                        onChange={(patch) => update(entry.index, patch)}
                        onDrop={() => setDropped((current) => [...current, entry.index])}
                    />
                ))}
            </ul>

            {dropped.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[0.75rem] uppercase tracking-[0.06em] text-[var(--text-subtle)]">
                        Removed from this capture
                    </span>
                    {dropped.map((index) => (
                        <DroppedRowChip
                            key={`dropped-${index}`}
                            index={index}
                            onRestore={() => setDropped((current) => current.filter((value) => value !== index))}
                        />
                    ))}
                </div>
            ) : null}

            {live.length === 0 ? (
                <p className="text-[0.8125rem] text-[var(--text-muted)]">
                    You removed every row. Discard this capture and start again, or add a class below.
                </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-2 border-t border-[var(--glass-border)] pt-3">
                <ActionButton
                    variant="primary"
                    busy={busy}
                    disabled={live.length === 0 || blocking > 0}
                    onClick={() => onSave(live.map((entry) => entry.row))}
                >
                    Save {live.length} class{live.length === 1 ? '' : 'es'}
                </ActionButton>
                <ActionButton onClick={onDiscard} disabled={busy}>
                    Discard
                </ActionButton>
                <p className="text-[0.75rem] leading-[1.45] text-[var(--text-muted)]">
                    {blocking > 0
                        ? `${blocking} row${blocking === 1 ? '' : 's'} still need${blocking === 1 ? 's' : ''} fixing — the field says what is missing.`
                        : `Nothing is written until you press Save. Your existing timetable is untouched.`}
                </p>
            </div>
        </section>
    );
}

function RowEditor({
    index,
    row,
    conflicted,
    busy,
    onChange,
    onDrop,
}: {
    index: number;
    row: CourseDraft;
    conflicted: boolean;
    busy: boolean;
    onChange: (patch: Partial<CourseDraft>) => void;
    onDrop: () => void;
}) {
    // A row that arrives incomplete — the blank row of the manual path, or one the
    // reader could not fill in — shows its reason straight away. Without this the
    // only signal is a disabled Save button, which is a dead end rather than a
    // correction: the student has to be told *which* field and *why*.
    const [errors, setErrors] = useState<RowErrors>(() =>
        Object.fromEntries(validateDraft(row).issues.map((issue) => [issue.field, issue.message])),
    );
    const [days, setDays] = useState<Weekday[]>(row.weekdays);

    const check = useCallback((field: keyof CourseDraft | 'weekdays', candidate: Partial<CourseDraft>) => {
        const message = validateDraft(candidate).issues.find((issue) => issue.field === field)?.message ?? null;
        setErrors((current) => ({ ...current, [field]: message }));
    }, []);

    // The server owns the rules; a blur asks it, so what the student sees is the
    // same verdict that Save would give. The keystroke check above is the pure
    // twin of the same validator, so feedback is instant and not one round trip.
    const askServer = useCallback(async (field: keyof CourseDraft | 'weekdays', candidate: Partial<CourseDraft>) => {
        const issue = await validateCourseFieldAction(field, candidate);
        setErrors((current) => ({ ...current, [field]: issue ? issue.message : null }));
    }, []);

    const toggleDay = (day: Weekday) => {
        const next = normalizeWeekdays(days.includes(day) ? days.filter((value) => value !== day) : [...days, day]);
        setDays(next);
        onChange({ weekdays: next });
        check('weekdays', { ...row, weekdays: next });
    };

    const valid = useMemo(() => validateDraft(row).ok, [row]);

    return (
        <li
            className={`rounded-[var(--radius-lg)] border p-3 bg-[var(--bg-surface)] ${
                !valid ? 'border-[var(--error)]' : conflicted ? 'border-[var(--warning)]' : 'border-[var(--glass-border)]'
            }`}
        >
            <div className="mb-2 flex items-center justify-between gap-2">
                <h4 className="text-[0.8125rem] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                    Row {index + 1}
                    <span className="ml-2 font-normal text-[var(--text-subtle)]">
                        {row.code ? row.code : 'no code'} · {timeRangeLabel(row.start, row.end)} · {weekdayChips(days)}
                    </span>
                </h4>
                <button
                    type="button"
                    onClick={onDrop}
                    disabled={busy}
                    aria-label={`Remove row ${index + 1}, ${row.code || row.name || 'unnamed class'}, from this capture`}
                    className={`${FOCUS_CLASS} ${PRESS_CLASS} btn-icon text-[var(--text-subtle)] hover:text-[var(--error)]`}
                >
                    ✕
                </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {conflicted && valid ? (
                    <p className="text-[0.75rem] leading-[1.45] text-[var(--warning)]">
                        This row overlaps another one in the batch. Back-to-back slots are fine; the banner says which
                        two classes collide and for how long.
                    </p>
                ) : null}

                <Field id={`code-${index}`} label="Course code" error={errors.code}>
                    <input
                        id={`code-${index}`}
                        className="input"
                        value={row.code}
                        onChange={(event) => {
                            onChange({ code: event.target.value });
                            check('code', { ...row, code: event.target.value });
                        }}
                        onBlur={(event) => void askServer('code', { ...row, code: event.target.value })}
                        placeholder="21BCS301"
                        autoComplete="off"
                        spellCheck={false}
                    />
                </Field>

                <Field id={`name-${index}`} label="Course name" error={errors.name}>
                    <input
                        id={`name-${index}`}
                        className="input"
                        value={row.name}
                        onChange={(event) => {
                            onChange({ name: event.target.value });
                            check('name', { ...row, name: event.target.value });
                        }}
                        onBlur={(event) => void askServer('name', { ...row, name: event.target.value })}
                        placeholder="Design and Analysis of Algorithms"
                    />
                </Field>

                <Field id={`room-${index}`} label="Room" hint="Leave blank if your grid has no room.">
                    <input
                        id={`room-${index}`}
                        className="input"
                        value={row.room}
                        onChange={(event) => onChange({ room: event.target.value })}
                        placeholder="RH-204"
                    />
                </Field>

                <Field id={`faculty-${index}`} label="Faculty">
                    <input
                        id={`faculty-${index}`}
                        className="input"
                        value={row.faculty}
                        onChange={(event) => onChange({ faculty: event.target.value })}
                        placeholder="Dr. A. Lalitha Devi"
                    />
                </Field>

                <Field id={`start-${index}`} label="Starts" error={errors.start} hint="24-hour, HH:MM">
                    <input
                        id={`start-${index}`}
                        className="input font-mono"
                        inputMode="numeric"
                        value={row.start}
                        onChange={(event) => {
                            onChange({ start: event.target.value });
                            check('start', { ...row, start: event.target.value });
                        }}
                        onBlur={(event) => void askServer('start', { ...row, start: event.target.value })}
                        placeholder="09:00"
                    />
                </Field>

                <Field id={`end-${index}`} label="Ends" error={errors.end}>
                    <input
                        id={`end-${index}`}
                        className="input font-mono"
                        inputMode="numeric"
                        value={row.end}
                        onChange={(event) => {
                            onChange({ end: event.target.value });
                            check('end', { ...row, end: event.target.value });
                        }}
                        onBlur={(event) => void askServer('end', { ...row, end: event.target.value })}
                        placeholder="10:00"
                    />
                </Field>

                <Field id={`kind-${index}`} label="Type of class">
                    <select
                        id={`kind-${index}`}
                        className="input"
                        value={row.kind}
                        onChange={(event) => onChange({ kind: event.target.value as CourseKind })}
                    >
                        {COURSE_KINDS.map((kind) => (
                            <option key={kind.value} value={kind.value}>
                                {kind.label}
                            </option>
                        ))}
                    </select>
                </Field>

                <Field id={`term-start-${index}`} label="Meets from" error={errors.termStart}>
                    <input
                        id={`term-start-${index}`}
                        type="date"
                        className="input font-mono"
                        value={row.termStart}
                        onChange={(event) => {
                            onChange({ termStart: event.target.value });
                            check('termStart', { ...row, termStart: event.target.value });
                        }}
                        onBlur={(event) => void askServer('termStart', { ...row, termStart: event.target.value })}
                    />
                </Field>

                <Field
                    id={`term-end-${index}`}
                    label="Meets until"
                    error={errors.termEnd}
                    className="sm:col-span-2 lg:col-span-1"
                >
                    <input
                        id={`term-end-${index}`}
                        type="date"
                        className="input font-mono"
                        value={row.termEnd}
                        onChange={(event) => {
                            onChange({ termEnd: event.target.value });
                            check('termEnd', { ...row, termEnd: event.target.value });
                        }}
                        onBlur={(event) => void askServer('termEnd', { ...row, termEnd: event.target.value })}
                    />
                </Field>

                <fieldset className="sm:col-span-2 lg:col-span-3">
                    <legend className="mb-1 text-[0.75rem] font-medium uppercase tracking-[0.06em] text-[var(--text-muted)]">
                        Meets on
                    </legend>
                    <div className="flex flex-wrap gap-1.5">
                        {TEACHING_WEEKDAYS.map((day) => {
                            const pressed = days.includes(day);
                            return (
                                <button
                                    key={day}
                                    type="button"
                                    disabled={busy}
                                    aria-pressed={pressed}
                                    onClick={() => toggleDay(day)}
                                    className={`${FOCUS_CLASS} ${PRESS_CLASS} h-9 min-w-[3rem] rounded-[var(--radius-md)] border px-2 text-[0.75rem] font-medium ${
                                        pressed
                                            ? 'border-[var(--brand)] bg-[var(--error-bg)] text-[var(--text-primary)]'
                                            : 'border-[var(--glass-border)] text-[var(--text-muted)] hover:border-[var(--glass-border-hover)]'
                                    }`}
                                >
                                    {WEEKDAY_LABELS[day]}
                                </button>
                            );
                        })}
                    </div>
                    {errors.weekdays ? (
                        <p className="mt-1 text-[0.75rem] text-[var(--error)]">{errors.weekdays}</p>
                    ) : null}
                </fieldset>
            </div>
        </li>
    );
}

/** A dropped row is one click from coming back, so a slip is not a lost capture. */
export function DroppedRowChip({ index, onRestore }: { index: number; onRestore: () => void }) {
    return (
        <button type="button" onClick={onRestore} className={`${FOCUS_CLASS} ${PRESS_CLASS} btn-ghost text-[0.75rem]`}>
            Restore row {index + 1}
        </button>
    );
}
