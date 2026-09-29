"use server";

import { genAI } from "@/lib/gemini";
import {
    CAMPUS_CATEGORIES,
    EMERGENCY_CATEGORIES,
    isCampusCategory,
    type CampusCategory,
} from "@/lib/campus";
import { type AnalysisResult } from "@/lib/types";

// MOCK MODE: Set to true during network outage to bypass API calls
const MOCK_MODE = false;
const MAX_RETRIES = 3;

/**
 * The category this action returns when it cannot land on a real one — the mock branch and an
 * off-taxonomy model answer. Typed as `CampusCategory`, so deleting "Other" from the taxonomy
 * stops this compiling instead of quietly returning a name the picker has no option for.
 */
const FALLBACK_CATEGORY: CampusCategory = "Other";

// Helper to clean JSON string
function cleanJsonString(text: string): string {
    return text.replace(/```json\n?|\n?```/g, "").trim();
}

// Helper for delay
function delay(ms: number) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * The model is told to use the taxonomy, but it is a model, and it can still answer with a
 * plausible-sounding city name. Everything downstream keys off that string — the picker in the
 * report modal, the officer queue filter, and any routing built on this taxonomy — so an
 * unknown category is resolved to one the product offers before it leaves this file.
 *
 * Only `category` is touched. `severityScore`, `description`, `priority` and `isEmergency`
 * pass through exactly as returned, because `data as AnalysisResult` and lib/types.ts depend
 * on that shape.
 */
function toCampusCategory(value: unknown): CampusCategory {
    if (typeof value === "string" && isCampusCategory(value)) return value;
    console.warn(`AI returned the off-taxonomy category ${String(value)}; filing as ${FALLBACK_CATEGORY}`);
    return FALLBACK_CATEGORY;
}

export async function analyzeImageAction(formData: FormData): Promise<AnalysisResult> {
    // Return mock data during outage
    if (MOCK_MODE) {
        console.log("🔧 MOCK MODE: Returning simulated analysis");
        await delay(1500);
        return {
            category: FALLBACK_CATEGORY,
            severityScore: 7,
            description: "[MOCK] This is simulated analysis."
        };
    }

    const file = formData.get("image") as File;
    if (!file) {
        throw new Error("No image provided");
    }

    const arrayBuffer = await file.arrayBuffer();
    const base64Data = Buffer.from(arrayBuffer).toString("base64");

    const model = genAI.getGenerativeModel({
        model: "gemini-2.5-flash", // Newest model with better rate limits
        generationConfig: {
            responseMimeType: "application/json"
        }
    });

    const prompt = `You are an expert Campus Facilities and Safety Analyst for an Indian
    university campus — SRM Institute of Science and Technology, Kattankulathur (Chennai):
    hostels, a mess, chemistry and engineering laboratories, classrooms, a library, sports
    grounds, internal roads. There is no municipal authority here. Everything in this image is
    fixed by campus operations, so classify the CAMPUS issue, not a city one.

    "category" MUST be exactly one of these names, copied verbatim, spelled as written:
    ${CAMPUS_CATEGORIES.join(", ")}
    Never invent a category name and never return a city-civic one. Use "Other" only when
    nothing above fits — it is the last resort, not a default.

    SEVERITY 9-10 — same-day response, someone must act today. The emergency categories are:
    ${EMERGENCY_CATEGORIES.join(", ")}.
    - Fire or smoke in a laboratory, a mess kitchen, a hostel room, the library, the auditorium.
    - Gas leak: LPG or chemical smell by the kitchen or the chemistry store, a weeping
      cylinder, students reporting headache or dizziness. Loss of ventilation counts.
    - Electricity: a sparking or burning distribution panel, a snapped pole or live wire, an
      entire block without supply.
    - Medical: a person unconscious, bleeding or visibly in distress; a lab or sports injury.
    - Safety / Security: violence or harassment in progress, a collision on an internal campus
      road, a structure or stairway giving way, someone trapped in a lift.

    SEVERITY 7-8 — high. A building or a batch of students is affected, nobody is in danger.
    - Hostel Water: a block with no supply, an empty tank.
    - Plumbing: a burst riser or a pipe flooding a stairwell. A burst pipe inside a hostel is
      this — it is NOT a municipal water main break, and the campus technician is the one who
      has to be called. Standing water that people must walk through outranks a dripping tap.
    - Drinking Water: a dry cooler or failed purifier in an academic block.
    - Lift / Elevator: a lift out of service in a multi-storey block.
    - Mess Food: food that looks or smells spoiled, several students unwell after one meal.
    - Fan / Lighting: a whole floor or reading hall without light or working fans in Chennai heat.

    SEVERITY 1-6 — standard. One room, one fixture, cosmetic, or an inconvenience to a schedule.
    - Classroom Equipment: a dead projector, a failed microphone, a broken desk. A projector
      that will not turn on is a facility fault affecting one class — it is not an incident and
      must never be scored like an emergency.
    - Fan / Lighting: a single ceiling fan or tube light out in a room. A fan that will not
      spin is this, not a power failure, unless the whole block is dark.
    - Wi-Fi / Network: drops or dead zones in the reading hall or a hostel.
    - Road / Paving: broken paving slabs, a damaged internal road surface, a cracked or
      missing speed breaker, a pothole-like depression in a campus lane.
    - Parking, Cleanliness, Pest Control, Library, Sports / Grounds, Transport: the ordinary
      maintenance range.
    - Other: anything the list above does not cover.
    
    Return strictly JSON:
    {
       "category": "One of the campus categories above, copied verbatim",
       "severityScore": number (1-10, use 9-10 for CRITICAL emergencies),
       "description": "Technical description of the situation and recommended action",
       "priority": "CRITICAL" | "HIGH" | "NORMAL" | "LOW",
       "isEmergency": boolean (true for severity >= 9)
    }`;

    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        try {
            console.log(`Gemini API attempt ${attempt}/${MAX_RETRIES}...`);

            const result = await model.generateContent([
                prompt,
                {
                    inlineData: {
                        data: base64Data,
                        mimeType: file.type
                    }
                }
            ]);

            const response = await result.response;
            let text = response.text();
            console.log("Gemini Success:", text.substring(0, 100) + "...");

            text = cleanJsonString(text);
            const data = JSON.parse(text);
            return { ...data, category: toCampusCategory(data.category) } as AnalysisResult;

        } catch (error: unknown) {
            lastError = error as Error;
            const is429 = lastError.message?.includes("429") || lastError.message?.includes("Resource exhausted");
            console.error(`Attempt ${attempt} failed:`, lastError.message);

            if (attempt < MAX_RETRIES) {
                // Longer delay for rate limits (429), shorter for other errors
                const waitTime = is429 ? attempt * 15000 : attempt * 3000; // 15s/30s/45s for 429
                console.log(`${is429 ? "⚠️ Rate limited! " : ""}Retrying in ${waitTime / 1000}s...`);
                await delay(waitTime);
            }
        }
    }

    throw new Error(`AI Analysis Failed after ${MAX_RETRIES} attempts: ${lastError?.message}`);
}
