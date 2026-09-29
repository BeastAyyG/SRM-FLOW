import { describe, it, expect } from 'vitest';
import { detectVoiceCategory, CATEGORY_KEYWORDS } from '@/lib/voice-category';
import { CAMPUS_CATEGORIES } from '@/lib/campus';

/**
 * F9. A reporter who speaks Hindi and picks हिंदी gets Devanagari back from
 * SpeechRecognition. The keyword table this replaces held only romanised spellings, so the
 * transcription matched nothing, no category was ever detected, and the complaint was filed
 * under whatever the photo analysis or the "Other" default had chosen.
 *
 * The targets are campus categories now. The civic names this file used to return ("Water
 * Issue", "Street Light", "Pothole", "Fire / Explosion") were never in the taxonomy, so a
 * detected category could be a value the form's own <select> could not display.
 */
describe('detectVoiceCategory — hi-IN', () => {
    it.each([
        ['सड़क पर गड्ढा है', 'Road / Paving'],
        ['पानी लीक हो रहा है', 'Plumbing'],
        ['कचरा बहुत है', 'Cleanliness'],
        ['बिजली का खंभा टूटा है', 'Electricity'],
        ['आग लग गई है', 'Fire'],
        ['दुर्घटना हो गई', 'Safety / Security'],
        ['गैस लीक हो रहा है', 'Gas Leak'],
        ['कोई बेहोश हो गया है', 'Medical'],
        ['पंखा नहीं चल रहा है', 'Fan / Lighting'],
        ['वाईफाई काम नहीं कर रहा', 'Wi-Fi / Network'],
        ['प्रोजेक्टर खराब है', 'Classroom Equipment'],
        ['हॉस्टल में पानी नहीं आ रहा', 'Hostel Water'],
    ])('routes "%s"', (transcript, expected) => {
        expect(detectVoiceCategory(transcript, "hi-IN")).toBe(expected);
    });

    it('does not recognise a Hindi utterance when the session is listening in English', () => {
        // Why the reported locale has to be the locale the recogniser actually ran with.
        expect(detectVoiceCategory('सड़क पर गड्ढा है', 'en-US')).toBeNull();
    });

    it('hears a gas leak as gas, not as a water leak', () => {
        // "गैस लीक" contains "लीक", whose own group is Plumbing. Group order is what keeps a
        // mess-kitchen LPG leak on the same-day path instead of the maintenance one.
        expect(detectVoiceCategory('गैस लीक हो रहा है', 'hi-IN')).toBe('Gas Leak');
    });

    it('still refuses to read "जल" as fire, even though it means both water and burn', () => {
        // "जल" is a substring of "बिजली" (electricity). It is absent from the hi-IN table on
        // purpose; this is the assertion that keeps it absent.
        expect(detectVoiceCategory('बिजली गई है', 'hi-IN')).toBe('Electricity');
        for (const entry of CATEGORY_KEYWORDS['hi-IN']) {
            expect(entry.words).not.toContain('जल');
        }
    });
});

describe('detectVoiceCategory — en-US', () => {
    it.each([
        ['There is a pothole near the gate', 'Road / Paving'],
        ['water pipe is leaking in the hostel', 'Plumbing'],
        ['Garbage not collected for a week', 'Cleanliness'],
        ['the ceiling fan is not working in room 12', 'Fan / Lighting'],
        ['wifi is down in the library', 'Wi-Fi / Network'],
        ['there is a gas smell in the chemistry lab', 'Gas Leak'],
        ['a student fainted at the sports ground', 'Medical'],
        ['there is a fire in the mess kitchen', 'Fire'],
    ])('routes "%s"', (transcript, expected) => {
        expect(detectVoiceCategory(transcript, "en-US")).toBe(expected);
    });

    it('still routes romanised Hindi, which an en-US session does produce', () => {
        expect(detectVoiceCategory('paani leak ho raha hai', 'en-US')).toBe('Plumbing');
        expect(detectVoiceCategory('gaddha hai road pe', 'en-US')).toBe('Road / Paving');
    });

    it('reads a hostel with no water as a water supply failure, not as a burst pipe', () => {
        expect(detectVoiceCategory('there is no water in boys hostel block c', 'en-US')).toBe('Hostel Water');
    });
});

describe('detectVoiceCategory — the contract the form relies on', () => {
    it('returns null rather than guessing for unrelated speech', () => {
        expect(detectVoiceCategory('my brother is visiting tomorrow', 'en-US')).toBeNull();
        expect(detectVoiceCategory('', 'hi-IN')).toBeNull();
    });

    it('routes a projector failure to classroom equipment, not to "Other"', () => {
        // The brief's example of a real campus complaint the civic taxonomy had no home for.
        expect(detectVoiceCategory('the projector is not working', 'en-US')).toBe('Classroom Equipment');
    });

    /**
     * THE PIN. `components/feed/new-report-modal.tsx` renders `CAMPUS_CATEGORIES` into the
     * category <select>, so a detected string outside that list would show as a blank option
     * and the complaint would be filed under a name nothing downstream recognises.
     *
     * This used to assert against a literal copy of the modal's array pasted into this file —
     * which is exactly how the two drifted apart before. Both sides now read the taxonomy:
     * `lib/voice-category.ts` types its targets as `CampusCategory` (so the compiler refuses a
     * name the list does not have) and this asserts the same membership at runtime, so the
     * guarantee survives someone widening that type back to `string`. The assertion that the
     * modal really does render `CAMPUS_CATEGORIES` lives in tests/campus-taxonomy.test.ts.
     */
    it('returns only categories the report form offers', () => {
        for (const locale of Object.keys(CATEGORY_KEYWORDS) as Array<keyof typeof CATEGORY_KEYWORDS>) {
            for (const entry of CATEGORY_KEYWORDS[locale]) {
                expect(CAMPUS_CATEGORIES).toContain(entry.category);
            }
        }
    });

    it('keeps both scripts pointing at the same set of categories', () => {
        // A Hindi reporter must not get a narrower picker than an English one.
        const en = CATEGORY_KEYWORDS['en-US'].map((e) => e.category).sort();
        const hi = CATEGORY_KEYWORDS['hi-IN'].map((e) => e.category).sort();
        expect(hi).toEqual(en);
    });
});
