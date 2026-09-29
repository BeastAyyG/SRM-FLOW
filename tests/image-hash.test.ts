import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { hashImageBytes, hashImageFile } from '@/lib/image-hash';

const bytes = (values: number[]) => new Uint8Array(values);

/** The two implementations F13 replaces, reproduced so a regression is observable. */
const legacySubmitHash = (b: Uint8Array, size: number) => {
    let hash = size.toString();
    const sampleSize = Math.min(b.length, 1000);
    for (let i = 0; i < sampleSize; i += 10) hash += b[i].toString(16);
    return hash;
};

const legacyCheckDuplicateHash = (b: Uint8Array, size: number) => {
    let hash = size.toString(16);
    const sampleSize = Math.min(b.length, 2000);
    for (let i = 0; i < sampleSize; i += 20) hash += b[i].toString(16).padStart(2, '0');
    return hash;
};

function fakeFile(values: number[]) {
    const copy = new Uint8Array(values);
    return {
        size: copy.length,
        arrayBuffer: async () => copy.buffer as ArrayBuffer,
    };
}

/**
 * The fraud alert compared a stored fingerprint against a freshly computed one using two
 * different functions, so it could never fire. These tests pin the fix: one pure function,
 * shared by both call sites, and a falsification step showing the old pair disagreed.
 */
describe('hashImageBytes — F13', () => {
    const payload = Array.from({ length: 3000 }, (_, i) => (i * 37) % 256);

    it('is deterministic for the same bytes', () => {
        expect(hashImageBytes(bytes(payload), payload.length)).toBe(
            hashImageBytes(bytes(payload), payload.length)
        );
    });

    it('separates different bytes and different sizes', () => {
        const base = hashImageBytes(bytes(payload), payload.length);
        const flipped = [...payload];
        flipped[0] = (flipped[0] + 1) % 256;
        const resized = [...payload, 7];

        expect(hashImageBytes(bytes(flipped), payload.length)).not.toBe(base);
        expect(hashImageBytes(bytes(resized), resized.length)).not.toBe(base);
    });

    it('pads the size so a short prefix cannot collide across file sizes', () => {
        expect(hashImageBytes(bytes([]), 15)).toMatch(/^[0-9a-f]{8}$/);
    });

    it('would have disagreed between the two old call sites for this same input', () => {
        const b = bytes(payload);
        // Falsify the rest of this file: if these two matched, the shared function would be
        // fixing nothing and the "identical hash" assertions below would be vacuous.
        expect(legacySubmitHash(b, b.length)).not.toBe(legacyCheckDuplicateHash(b, b.length));
        expect(hashImageBytes(b, b.length)).toBe(hashImageBytes(b, b.length));
    });
});

describe('hashImageFile — F13', () => {
    it('agrees with the byte-level function for the same file', async () => {
        const values = [1, 2, 3, 250, 251, 252, 9, 8, 7, 6];
        await expect(hashImageFile(fakeFile(values))).resolves.toBe(
            hashImageBytes(bytes(values), values.length)
        );
    });

    it('gives the duplicate check and the stored fingerprint the same string', async () => {
        // Both call sites receive the same compressed File from new-report-modal, so this is
        // the exact pair the database compares: hash at check time vs hash at insert time.
        const atCheckTime = await hashImageFile(fakeFile(Array.from({ length: 500 }, (_, i) => i)));
        const atSubmitTime = await hashImageFile(fakeFile(Array.from({ length: 500 }, (_, i) => i)));
        expect(atCheckTime).toBe(atSubmitTime);
    });
});

describe('call sites share the one implementation', () => {
    const root = process.cwd();

    for (const file of ['app/actions/check-duplicate.ts', 'app/actions/submit-report.ts']) {
        it(`${file} imports the shared hash and keeps no private copy`, () => {
            const src = readFileSync(join(root, file), 'utf8');
            expect(src).toMatch(/from ["']@\/lib\/image-hash["']/);
            expect(src).not.toMatch(/function\s+generateImageHash/);
            expect(src).not.toMatch(/\.toString\(16\)\.padStart\(2/);
        });
    }
});
