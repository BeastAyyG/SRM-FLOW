/**
 * F9 — keyword category detection for voice input, kept out of the component so it can be
 * unit-tested. Nothing here may reach lib/supabase.ts or lib/supabase-server.ts.
 *
 * `hi-IN` recognition returns Devanagari script. The keyword list this replaced held only the
 * romanised spellings ("aag", "pani", "gaddha"), so for a Hindi-speaking reporter it matched
 * nothing and every voice complaint fell through to whatever category the photo analysis or the
 * default had picked.
 */

import { type CampusCategory } from "@/lib/campus";

/** Browser speech locales the recorder offers. */
export type SpeechLocale = "en-US" | "hi-IN";

/**
 * Every target is a `CampusCategory`, so a keyword can no longer point at a category the
 * product does not offer. `lib/campus.ts` is the list the report picker renders, so this
 * table and the picker cannot drift: renaming a category is a compile error here, and
 * `tests/voice-category.test.ts` re-checks the targets against the taxonomy at runtime.
 *
 * The civic names this table used to return are gone with them. "Water Issue" conflated two
 * campus categories (a burst riser and a dry tank), and "Street Light" conflated an electrical
 * hazard with a tube light that has gone out, so both are split rather than renamed.
 *
 * Order matters: `detectVoiceCategory` takes the first group that matches, so the five
 * same-day categories come first and a "gas leak" is never read as a "leak".
 */
export const CATEGORY_KEYWORDS: Record<SpeechLocale, ReadonlyArray<{ category: CampusCategory; words: ReadonlyArray<string> }>> = {
    "en-US": [
        { category: "Fire", words: ["fire", "aag", "jal", "burn", "smoke", "explosion", "bhadak", "dahak"] },
        { category: "Gas Leak", words: ["gas leak", "gas smell", "lpg", "cylinder", "gas"] },
        { category: "Electricity", words: ["electric", "power cut", "no power", "spark", "wire", "current", "shock", "lightning"] },
        { category: "Medical", words: ["injured", "injury", "unconscious", "fainted", "bleeding", "ambulance", "vomit", "poisoned"] },
        { category: "Safety / Security", words: ["accident", "crash", "takkar", "collision", "fight", "theft", "stolen", "harassment", "robbery", "unsafe"] },
        { category: "Plumbing", words: ["leak", "pipe", "plumbing", "tap", "nal", "drip", "sewage", "drain", "toilet", "clogged"] },
        { category: "Hostel Water", words: ["water", "pani", "paani", "tank", "supply"] },
        { category: "Road / Paving", words: ["pothole", "gaddha", "road break", "road damage", "speed breaker", "paving"] },
        { category: "Fan / Lighting", words: ["fan", "ceiling fan", "tube light", "bulb", "light", "lighting", "dark", "andhera"] },
        { category: "Wi-Fi / Network", words: ["wifi", "wi-fi", "internet", "network", "no signal"] },
        { category: "Classroom Equipment", words: ["projector", "classroom", "lecture", "microphone", "whiteboard", "computer"] },
        { category: "Cleanliness", words: ["garbage", "kachra", "trash", "waste", "gandagi", "dirty", "not cleaned"] },
    ],
    "hi-IN": [
        // "जल" is deliberately absent: it means both "water" and "to burn", and it is a
        // substring of "बिजली" (electricity), so keeping it turned every power complaint into a
        // fire alarm.
        { category: "Fire", words: ["आग", "भड़क", "दहक", "धुआं", "विस्फोट"] },
        { category: "Gas Leak", words: ["गैस", "गैस लीक", "एलपीजी", "सिलेंडर"] },
        { category: "Electricity", words: ["बिजली", "तार", "खंभा", "स्पाक", "शॉक", "करंट", "पावर"] },
        { category: "Medical", words: ["घायल", "बेहोश", "खून", "उल्टी", "चक्कर", "एम्बुलेंस", "बीमार"] },
        { category: "Safety / Security", words: ["दुर्घटना", "टक्कर", "एक्सीडेंट", "लड़ाई", "चोरी", "छेड़छाड़", "खतरा"] },
        { category: "Plumbing", words: ["लीक", "पाइप", "नल", "सीवर", "नाली"] },
        { category: "Hostel Water", words: ["पानी", "टंकी", "सप्लाई"] },
        { category: "Road / Paving", words: ["गड्ढा", "सड़क", "पेच", "स्पीड ब्रेकर"] },
        { category: "Fan / Lighting", words: ["पंखा", "सीलिंग", "ट्यूबलाइट", "बल्ब", "रोशनी", "लाइट", "अंधेरा"] },
        { category: "Wi-Fi / Network", words: ["वाईफाई", "इंटरनेट", "नेटवर्क"] },
        { category: "Classroom Equipment", words: ["प्रोजेक्टर", "क्लासरूम", "लैब", "माइक", "कंप्यूटर"] },
        { category: "Cleanliness", words: ["कचरा", "गंदगी", "रद्दी", "सफाई"] },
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
