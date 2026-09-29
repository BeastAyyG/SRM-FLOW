import type { Part } from '@google/generative-ai';
import { genAI } from '@/lib/gemini';

import { buildExtractionPrompt, parseTimetableExtraction, TimetableExtractionError, type ExtractionResult } from '../gemini-parse';
import { safeErrorMessage } from '../client-view';
import { redactForLog } from '../redact';

/**
 * IO SHELL — the only Gemini call in this module.
 *
 * Follows the pattern already in `app/actions/analyze.ts`: `@google/generative-ai`,
 * `responseMimeType: application/json`, a base64 inline image for the photo path,
 * and bounded retries with backoff. What that file does not do and this one must:
 * the reply is *parsed by the pure module*, never trusted as an answer.
 */

const EXTRACTION_MODEL = 'gemini-2.5-flash';
const MAX_ATTEMPTS = 2;
const BASE_DELAY_MS = 1_500;
/** A pasted grid is small; a photo is not. Both are bounded well under the 10 MB action limit. */
const MAX_TEXT_LENGTH = 20_000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'] as const;

export class ExtractionUnavailableError extends Error {
    readonly hint: string;

    constructor(message: string, hint: string) {
        super(message);
        this.name = 'ExtractionUnavailableError';
        this.hint = hint;
    }
}

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callModel(parts: string | (string | Part)[]): Promise<string> {
    if (!process.env.GEMINI_API_KEY) {
        throw new ExtractionUnavailableError(
            'AI extraction is not configured on this deployment.',
            'Use the CSV/.ics import or the grid editor — both need no AI key.',
        );
    }

    const model = genAI.getGenerativeModel({
        model: EXTRACTION_MODEL,
        generationConfig: { responseMimeType: 'application/json', temperature: 0 },
    });

    let lastError: Error | null = null;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
        try {
            const result = await model.generateContent(parts as string | Part[]);
            return (await result.response).text();
        } catch (error) {
            lastError = error instanceof Error ? error : new Error(String(error));
            if (attempt < MAX_ATTEMPTS) await delay(BASE_DELAY_MS * attempt);
        }
    }
    throw new ExtractionUnavailableError(
        'The AI could not read that timetable just now.',
        `${redactForLog(lastError?.message ?? '').slice(0, 120) || 'No detail available.'} Try again, or use the grid editor.`,
    );
}

export async function extractFromText(pasted: string, term?: { termStart: string; termEnd: string }): Promise<ExtractionResult> {
    const text = pasted.trim();
    if (text.length < 10) {
        throw new ExtractionUnavailableError('That is too little text to read a timetable from.', 'Paste the whole week grid, or use the editor.');
    }

    const raw = await callModel(`${buildExtractionPrompt('text')}\n\n---\n${text.slice(0, MAX_TEXT_LENGTH)}`);
    return parseTimetableExtraction(raw, term);
}

export async function extractFromImage(file: File, term?: { termStart: string; termEnd: string }): Promise<ExtractionResult> {
    if (!ACCEPTED_IMAGE_TYPES.includes(file.type as (typeof ACCEPTED_IMAGE_TYPES)[number])) {
        throw new ExtractionUnavailableError(
            'That is not a supported image.',
            'Send a JPG, PNG or WEBP photo of the timetable grid.',
        );
    }
    if (file.size > MAX_IMAGE_BYTES) {
        throw new ExtractionUnavailableError('That photo is too large to read.', 'Take it closer, or send a smaller export.');
    }

    const bytes = Buffer.from(await file.arrayBuffer()).toString('base64');
    const raw = await callModel([
        buildExtractionPrompt('image'),
        { inlineData: { data: bytes, mimeType: file.type } },
    ]);
    return parseTimetableExtraction(raw, term);
}

/** Actions translate both error kinds into one recoverable shape for the UI. */
export function describeExtractionFailure(error: unknown): { message: string; hint: string; code: string } {
    if (error instanceof TimetableExtractionError) {
        return { message: error.message, hint: error.hint, code: error.code };
    }
    if (error instanceof ExtractionUnavailableError) {
        return { message: error.message, hint: error.hint, code: 'unavailable' };
    }
    return {
        message: 'Extraction failed.',
        hint: safeErrorMessage(error, 'Try again, or enter the timetable with the grid editor.'),
        code: 'unknown',
    };
}
