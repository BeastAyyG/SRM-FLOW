import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The app is for one campus: SRM AP, Kattankulathur, Chennai. It shipped as a fork of a
 * city-civic demo, and the framing outlived the fork — a citizen tagline about "better
 * cities", an analytics screen ranking five Bengaluru neighbourhoods, metadata selling a
 * "smart city" product. Each one reads as an app that has never heard of this campus.
 *
 * These are text assertions over source, so they catch the copy regressing without needing
 * a browser. They cannot prove the remaining wording is good, only that the wrong city is
 * gone.
 */

const read = (...parts: string[]) => readFileSync(join(process.cwd(), ...parts), 'utf8');

const CITY_COPY = [
    'Koramangala',
    'Indiranagar',
    'Whitefield',
    'HSR Layout',
    'MG Road',
    'better cities',
    'smart city',
    'Civic Shield',
];

describe('campus identity', () => {
    it.each([
        ['app/analytics/page.tsx'],
        ['app/client-home.tsx'],
        ['app/layout.tsx'],
        ['components/ui/header.tsx'],
        ['components/ui/whatsapp-button.tsx'],
        ['lib/i18n/en.json'],
        ['lib/i18n/hi.json'],
    ])('leaves no other-city copy in %s', (file) => {
        const source = read(file);
        for (const phrase of CITY_COPY) {
            expect(source, `${file} still says "${phrase}"`).not.toContain(phrase);
        }
    });

    // The categories were the first symptom; the places are the second. If analytics ranks
    // areas that are not on this campus, the screen is decoration rather than information.
    it('areas on the analytics screen come from the campus location list', () => {
        const source = read('app/analytics/page.tsx');
        expect(source).toContain('CAMPUS_LOCATIONS');
    });

    it('says what the product actually does in the citizen tagline', () => {
        expect(read('app/client-home.tsx')).toContain('routed to whoever can fix it');
    });
});
