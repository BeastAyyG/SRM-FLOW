import { describe, it, expect } from 'vitest';
import { detectVoiceCategory, CATEGORY_KEYWORDS } from '@/lib/voice-category';

/**
 * F9. A reporter who speaks Hindi and picks हिंदी gets Devanagari back from
 * SpeechRecognition. The keyword table this replaces held only romanised spellings, so the
 * transcription matched nothing, no category was ever detected, and the complaint was filed
 * under whatever the photo analysis or the "Other" default had chosen.
 */
describe('detectVoiceCategory — hi-IN', () => {
    it.each([
        ['सड़क पर गड्ढा है', 'Pothole'],
        ['पानी लीक हो रहा है', 'Water Issue'],
        ['कचरा बहुत है', 'Garbage'],
        ['बिजली का खंभा टूटा है', 'Street Light'],
        ['आग लग गई है', 'Fire / Explosion'],
        ['दुर्घटना हो गई', 'Accident'],
    ])('routes "%s"', (transcript, expected) => {
        expect(detectVoiceCategory(transcript, "hi-IN")).toBe(expected);
    });

    it('does not recognise a Hindi utterance when the session is listening in English', () => {
        // Why the reported locale has to be the locale the recogniser actually ran with.
        expect(detectVoiceCategory('सड़क पर गड्ढा है', 'en-US')).toBeNull();
    });
});

describe('detectVoiceCategory — en-US', () => {
    it.each([
        ['There is a pothole near the gate', 'Pothole'],
        ['water pipe is leaking in the hostel', 'Water Issue'],
        ['Garbage not collected for a week', 'Garbage'],
    ])('routes "%s"', (transcript, expected) => {
        expect(detectVoiceCategory(transcript, "en-US")).toBe(expected);
    });

    it('still routes romanised Hindi, which an en-US session does produce', () => {
        expect(detectVoiceCategory('paani leak ho raha hai', 'en-US')).toBe('Water Issue');
        expect(detectVoiceCategory('gaddha hai road pe', 'en-US')).toBe('Pothole');
    });
});

describe('detectVoiceCategory — the contract the form relies on', () => {
    it('returns null rather than guessing for unrelated speech', () => {
        expect(detectVoiceCategory('the projector is not working', 'en-US')).toBeNull();
        expect(detectVoiceCategory('', 'hi-IN')).toBeNull();
    });

    it('returns only categories the report form offers', () => {
        // components/feed/new-report-modal.tsx renders its CATEGORIES list into a <select>;
        // an unknown value would show as a blank option.
        const formCategories = [
            "Fire / Explosion", "Gas Leak", "Accident", "Pothole", "Water Issue",
            "Garbage", "Street Light", "Traffic", "Violence", "Other",
        ];
        for (const locale of Object.keys(CATEGORY_KEYWORDS) as Array<keyof typeof CATEGORY_KEYWORDS>) {
            for (const entry of CATEGORY_KEYWORDS[locale]) {
                expect(formCategories).toContain(entry.category);
            }
        }
    });
});
