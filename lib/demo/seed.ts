import type { Report, ReportPriority, ReportStatus, ReportUpdate } from "@/lib/types";
import { CAMPUS_CENTER } from "@/lib/campus";

const HOUR = 60 * 60 * 1000;

/**
 * The officer the demo signs in as. One persona for a walkthrough, not a claim
 * about the establishment: complaints route to whoever is responsible for their
 * category or venue, and a demo with one name on every row is a demo of one queue.
 */
export const DEMO_OFFICER = {
    id: "3f2f6a1c-9a41-4b0e-8f2d-0c1b7e5a9d34",
    name: "Warden R. Iyer",
    role: "official" as const,
};

type SeedReport = {
    id: string;
    token: string;
    category: string;
    severity: number;
    description: string;
    location: string;
    image_url: string;
    status: ReportStatus;
    upvotes: number;
    hoursAgo: number;
    /** Set when the case is claimed or closed. */
    officer_id?: string;
};

type SeedUpdate = {
    reportId: string;
    type: ReportUpdate["type"];
    description: string;
    hoursAgo: number;
    image_url?: string;
};

/**
 * Twelve campus complaints spanning the full severity range and every status,
 * so the queue, the filters and the stats cards all have something to show.
 * Ages are relative to load time, so the demo always looks "today".
 */
const SEED_REPORTS: SeedReport[] = [
    {
        id: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d01",
        token: "TRK-8F2K-3QZ1",
        category: "Gas Leak",
        severity: 10,
        description:
            "Strong LPG smell near the Chemistry store on the ground floor of the Innovation Centre. Two students felt dizzy. Ventilation fans are off.",
        location: "Innovation Centre",
        image_url: "/seed/gas_leak.png",
        status: "OPEN",
        upvotes: 34,
        hoursAgo: 2,
    },
    {
        id: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d02",
        token: "TRK-2M7P-9XL4",
        category: "Electricity",
        severity: 9,
        description:
            "Burning smell and visible sparks from the distribution box outside AB1 lecture hall 204. The panel is warm to touch.",
        location: "AB1",
        image_url: "/seed/building_fire.png",
        status: "IN_PROGRESS",
        upvotes: 21,
        hoursAgo: 5,
        officer_id: DEMO_OFFICER.id,
    },
    {
        id: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d03",
        token: "TRK-5QW8-1RT6",
        category: "Hostel Water",
        severity: 7,
        description:
            "No water on the second floor of Boys Hostel Block C since last night. Washrooms are unusable before classes.",
        location: "Hostels - Boys",
        image_url: "",
        status: "IN_PROGRESS",
        upvotes: 48,
        hoursAgo: 20,
        officer_id: DEMO_OFFICER.id,
    },
    {
        id: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d04",
        token: "TRK-9HZ3-4VK2",
        category: "Wi-Fi / Network",
        severity: 6,
        description:
            "Campus Wi-Fi drops every few minutes inside the Library reading hall. Submission deadlines are being missed.",
        location: "Library",
        image_url: "",
        status: "OPEN",
        upvotes: 62,
        hoursAgo: 9,
    },
    {
        id: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d05",
        token: "TRK-4JD6-7YB9",
        category: "Mess Food",
        severity: 5,
        description:
            "Dinner served today had an off smell. Several students reported stomach discomfort afterwards.",
        location: "Mess",
        image_url: "",
        status: "RESOLVED",
        upvotes: 29,
        hoursAgo: 52,
        officer_id: DEMO_OFFICER.id,
    },
    {
        id: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d06",
        token: "TRK-6SN1-8MC5",
        category: "Classroom Equipment",
        severity: 4,
        description:
            "Projector in AB1 room 112 is dead. Three faculty members have reported it this week.",
        location: "Academic Block",
        image_url: "",
        status: "OPEN",
        upvotes: 12,
        hoursAgo: 30,
    },
    {
        id: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d07",
        token: "TRK-3TV5-2NP8",
        category: "Cleanliness",
        severity: 6,
        description:
            "Overflowing bins behind the canteen for three days. The area smells and has attracted stray dogs.",
        location: "Canteen",
        image_url: "",
        status: "OPEN",
        upvotes: 41,
        hoursAgo: 14,
    },
    {
        id: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d08",
        token: "TRK-7RG4-6DF3",
        category: "Plumbing",
        severity: 7,
        description:
            "Water leaking continuously from the riser on the Girls Hostel stairwell. The floor is permanently wet and slippery.",
        location: "Hostels - Girls",
        image_url: "",
        status: "IN_PROGRESS",
        upvotes: 33,
        hoursAgo: 26,
        officer_id: DEMO_OFFICER.id,
    },
    {
        id: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d09",
        token: "TRK-1BL9-5WS7",
        category: "Medical",
        severity: 8,
        description:
            "Student collapsed during sports practice at the ground. Health Centre stock had no ORS left.",
        location: "Sports Complex",
        image_url: "",
        status: "RESOLVED",
        upvotes: 55,
        hoursAgo: 74,
        officer_id: DEMO_OFFICER.id,
    },
    {
        id: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d10",
        token: "TRK-8CK2-3HJ6",
        category: "Parking",
        severity: 3,
        description:
            "Two-wheelers are parked across the ramp at the main gate, blocking the exit during peak hours.",
        location: "Main Gate",
        image_url: "",
        status: "OPEN",
        upvotes: 8,
        hoursAgo: 40,
    },
    {
        id: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d11",
        token: "TRK-2XP7-9QN4",
        category: "Drinking Water",
        severity: 7,
        description:
            "Cooler on the Academic Block first floor has been dry since morning. Filter status light is red.",
        location: "Academic Block",
        image_url: "",
        status: "OPEN",
        upvotes: 27,
        hoursAgo: 7,
    },
    {
        id: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d12",
        token: "TRK-5DM3-1ZF8",
        category: "Pest Control",
        severity: 4,
        description:
            "Cockroaches in the Hostel Block A pantry. Visible in the daytime, which means the infestation is large.",
        location: "Hostels - Boys",
        image_url: "",
        status: "RESOLVED",
        upvotes: 16,
        hoursAgo: 96,
        officer_id: DEMO_OFFICER.id,
    },
];

const SEED_UPDATES: SeedUpdate[] = [
    {
        reportId: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d02",
        type: "progress",
        description: "Area cordoned off. Maintenance team dispatched with the panel shut down.",
        hoursAgo: 4,
    },
    {
        reportId: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d02",
        type: "note",
        description: "Vendor says the panel is out of warranty. Needs a purchase requisition.",
        hoursAgo: 3,
    },
    {
        reportId: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d03",
        type: "progress",
        description: "Tank level confirmed empty. Tanker ordered, expected within two hours.",
        hoursAgo: 16,
    },
    {
        reportId: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d05",
        type: "progress",
        description: "Sample of the evening meal sent for testing. Vendor asked to stand down.",
        hoursAgo: 44,
    },
    {
        reportId: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d05",
        type: "resolution",
        description: "Mess menu corrected and the batch discarded. Water tested clean.",
        hoursAgo: 40,
    },
    {
        reportId: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d08",
        type: "progress",
        description: "Riser valve isolated. Replacement gasket is being fitted this afternoon.",
        hoursAgo: 22,
    },
    {
        reportId: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d09",
        type: "resolution",
        description: "Student treated and resting. ORS and glucose restocked at the Health Centre.",
        hoursAgo: 70,
    },
    {
        reportId: "b1f0c2a4-1f4e-4a7c-9d12-6a0f8b2c5d12",
        type: "resolution",
        description: "Pantry fumigated and sealed. Follow-up visit scheduled for next week.",
        hoursAgo: 90,
    },
];

/** Severity drives priority, kept to one place so the two never drift. */
export function priorityFor(severity: number): ReportPriority {
    if (severity >= 9) return "URGENT";
    if (severity >= 7) return "HIGH";
    return "NORMAL";
}

/** Small deterministic offsets around the campus centre so the map spreads out. */
function coordsFor(index: number): { lat: number; lng: number } {
    const [lat, lng] = CAMPUS_CENTER;
    const step = 0.0022;
    return {
        lat: Number((lat + ((index % 5) - 2) * step).toFixed(6)),
        lng: Number((lng + (Math.floor(index / 5) - 1) * step).toFixed(6)),
    };
}

export function buildSeed(now = Date.now()): { reports: Report[]; updates: ReportUpdate[] } {
    const reports: Report[] = SEED_REPORTS.map((seed, index) => {
        const { hoursAgo, location, ...rest } = seed;
        return {
            ...rest,
            ...coordsFor(index),
            location,
            user_id: "anonymous",
            priority: priorityFor(seed.severity),
            created_at: new Date(now - hoursAgo * HOUR).toISOString(),
        } satisfies Report;
    });

    const updates: ReportUpdate[] = SEED_UPDATES.map((seed, index) => ({
        id: `upd-${String(index + 1).padStart(3, "0")}`,
        report_id: seed.reportId,
        officer_id: DEMO_OFFICER.id,
        officer_name: DEMO_OFFICER.name,
        type: seed.type,
        description: seed.description,
        image_url: seed.image_url,
        created_at: new Date(now - seed.hoursAgo * HOUR).toISOString(),
    }));

    return { reports, updates };
}

/** token -> report id. The demo equivalent of the tracking-token table. */
export function buildTokenMap(): Record<string, string> {
    return Object.fromEntries(SEED_REPORTS.map((r) => [r.token, r.id]));
}

/** Three codes surfaced on /track as clickable samples. */
export const SAMPLE_TOKENS = SEED_REPORTS.slice(0, 3).map((r) => r.token);
