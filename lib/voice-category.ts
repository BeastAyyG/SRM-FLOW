/**
 * F9 — keyword category detection for voice input, kept out of the component so it can be
 * unit-tested. Nothing here may reach lib/supabase.ts or lib/supabase-server.ts.
 *
 * `hi-IN` recognition returns Devanagari script. The keyword list this replaced held only the
 * romanised spellings ("aag", "pani", "gaddha"), so for a Hindi-speaking reporter it matched
 * nothing and every voice complaint fell through to whatever category the photo analysis or the
 * default had picked.
 */

/** Browser speech locales the recorder offers. */
export type SpeechLocale = "en-US" | "hi-IN";

/**
 * Values are the categories in components/feed/new-report-modal's CATEGORIES list, so a
 * detected category can be applied to the form directly. Swapping that list for the campus
 * taxonomy is a separate step and must update these strings with it.
 */
export const CATEGORY_KEYWORDS: Record<SpeechLocale, ReadonlyArray<{ category: string; words: ReadonlyArray<string> }>> = {
    "en-US": [
        { category: "Fire / Explosion", words: ["fire", "aag", "jal", "burn"] },
        { category: "Accident", words: ["accident", "crash", "takkar", "collision"] },
        { category: "Pothole", words: ["pothole", "gaddha", "road break"] },
        { category: "Water Issue", words: ["water", "pani", "leak", "pipe"] },
        { category: "Garbage", words: ["garbage", "kachra", "trash", "waste"] },
        { category: "Street Light", words: ["street light", "lamp post", "andhera", "electric", "dark"] },
    ],
    "hi-IN": [
        // "जल" is deliberately absent: it means both "water" and "to burn", and it is a
        // substring of "बिजली" (electricity), so keeping it turned every power complaint into a
        // fire alarm.
        { category: "Fire / Explosion", words: ["आग", "भड़क", "दहक", "धुआं"] },
        { category: "Accident", words: ["टक्कर", "दुर्घटना", "एक्सीडेंट"] },
        { category: "Pothole", words: ["गड्ढा", "सड़क"] },
        { category: "Water Issue", words: ["पानी", "लीक", "नल", "पाइप"] },
        { category: "Garbage", words: ["कचरा", "गंदगी", "रद्दी"] },
        { category: "Street Light", words: ["बिजली", "रोशनी", "लाइट", "अंधेरा", "बल्ब"] },
    ],
};

/**
 * First keyword group whose any word appears in the text wins, in table order.
 *
 * Case-folded because English recognition mixes cases at the start of an utterance; Devanagari
 * has no case, so `toLowerCase` is a no-op there.
 */
export function detectVoiceCategory(text: string, locale: SpeechLocale): string | null {
    const haystack = text.toLowerCase();

    for (const { category, words } of CATEGORY_KEYWORDS[locale]) {
        if (words.some((word) => haystack.includes(word))) return category;
    }

    return null;
}
