/**
 * Share card — draws a report as a postable image.
 *
 * Why not html2canvas (which is installed, and was imported here): it clones the DOM into an
 * SVG foreignObject and rasterises that. This app's chrome is `backdrop-filter` glass over a
 * gradient, and foreignObject does not composite backdrop-filter — the capture comes out with
 * the blurred layers missing, so the card looks nothing like the app and the failure is only
 * visible after the user has posted it. Drawing the card directly is deterministic, has no
 * dependency on what the browser supports in a foreignObject, and is testable as pure layout.
 *
 * Everything that decides *where things go* is pure and returns numbers; `drawShareCard` is the
 * only place a canvas is touched. The tests assert the geometry, not the pixels.
 */

export const SHARE_CARD_WIDTH = 1080;
export const SHARE_CARD_HEIGHT = 1350;

/** Palette mirrors the CSS custom properties in app/globals.css (dark material). */
export const SHARE_CARD_COLORS = {
    background: "#18181B",
    surface: "#27272A",
    border: "#3F3F46",
    title: "#FAFAFA",
    body: "#E4E4E7",
    muted: "#A1A1AA",
    brand: "#DC2626",
    success: "#10B981",
    warning: "#F59E0B",
    info: "#3B82F6",
} as const;

export type ShareCardData = {
    category: string;
    description: string;
    location: string;
    status: string;
    severity: number;
    url: string;
    /** ISO timestamp of the report, not "now" — a card must not change between renders. */
    reportedAt: string;
};

/** Copy that must never appear on a card: these are live-data shapes, not display strings. */
const UNKNOWN_LOCATION = "Somewhere on campus";

export type ShareCardLayout = {
    canvasWidth: number;
    canvasHeight: number;
    padding: number;
    titleTop: number;
    titleSize: number;
    titleLines: string[];
    bodyTop: number;
    bodySize: number;
    bodyLines: string[];
    metaTop: number;
    metaSize: number;
    footerTop: number;
    urlSize: number;
};

/**
 * Greedy word wrap at a character budget. Character counts are a stand-in for measurement —
 * the card's text is rendered with a fixed font stack, and a budget of ~26 for a 96px title
 * and ~48 for a 40px body keeps every line inside the canvas with the padding either side.
 *
 * A single word longer than the budget is broken rather than allowed to run past the edge: a
 * category pasted as one long token, or a description with a URL in it, would otherwise be
 * drawn off-canvas and silently lose the tail of itself.
 */
export function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
    const words = text
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .flatMap((word) =>
            word.length <= maxChars ? [word] : word.match(new RegExp(`.{1,${maxChars}}`, "g")) ?? [word]
        );
    if (words.length === 0) return [];

    const lines: string[] = [];
    let current = "";

    for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (candidate.length > maxChars && current) {
            lines.push(current);
            current = word;
        } else {
            current = candidate;
        }
    }
    if (current) lines.push(current);

    if (lines.length <= maxLines) return lines;

    const kept = lines.slice(0, maxLines);
    const last = kept[maxLines - 1] ?? "";
    // Ellipsis, not a truncated mid-word fragment: a cut-off sentence reads as a bug.
    kept[maxLines - 1] = `${last.replace(/[,.;:]\s*$/, "")}…`;
    return kept;
}

/** How much room a line count needs, so the body never overlaps the meta row. */
export function layoutShareCard(data: ShareCardData): ShareCardLayout {
    const padding = 88;
    const titleSize = 96;
    const bodySize = 40;
    const metaSize = 34;

    const titleLines = wrapLines(data.category, 18, 2);
    const bodyLines = wrapLines(data.description || "", 52, 6);

    const titleTop = padding + titleSize;
    const bodyTop = titleTop + titleLines.length * (titleSize * 1.08) + 44;
    const metaTop = bodyTop + bodyLines.length * (bodySize * 1.45) + 60;
    const footerTop = SHARE_CARD_HEIGHT - padding - 24;

    return {
        canvasWidth: SHARE_CARD_WIDTH,
        canvasHeight: SHARE_CARD_HEIGHT,
        padding,
        titleTop,
        titleSize,
        titleLines,
        bodyTop,
        bodySize,
        bodyLines,
        metaTop,
        metaSize,
        footerTop,
        urlSize: 32,
    };
}

/** Status colour, by the same mapping the badge components use. */
export function statusColor(status: string): string {
    switch (status) {
        case "RESOLVED":
            return SHARE_CARD_COLORS.success;
        case "IN_PROGRESS":
            return SHARE_CARD_COLORS.info;
        default:
            return SHARE_CARD_COLORS.warning;
    }
}

/**
 * Severity is the one number a reader of a shared card needs to judge urgency, so it is stated
 * in words as well as digits — "9 · urgent" reads on a screenshot, "9" does not.
 */
export function severityLabel(severity: number): string {
    if (severity >= 9) return "urgent";
    if (severity >= 7) return "high";
    if (severity >= 4) return "medium";
    return "low";
}

function roundedRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

export function formatReportedDate(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/**
 * Draw into any 2D context. The line budgets in `layoutShareCard` are what keep the body off
 * the footer, so a long description is ellipsised rather than overlapped — the reader follows
 * the link for the rest, which is the point of putting a link on the card.
 */
export function drawShareCard(ctx: CanvasRenderingContext2D, data: ShareCardData): ShareCardLayout {
    const layout = layoutShareCard(data);

    ctx.fillStyle = SHARE_CARD_COLORS.background;
    ctx.fillRect(0, 0, layout.canvasWidth, layout.canvasHeight);

    // Brand rule at the top — the card has to be attributable at a glance in a feed.
    ctx.fillStyle = SHARE_CARD_COLORS.brand;
    ctx.fillRect(0, 0, layout.canvasWidth, 10);

    ctx.textBaseline = "alphabetic";

    ctx.fillStyle = SHARE_CARD_COLORS.muted;
    ctx.font = `600 30px "Fira Sans", sans-serif`;
    ctx.fillText("SRM AP · CAMPUS REPORT", layout.padding, layout.padding - 24);

    ctx.fillStyle = SHARE_CARD_COLORS.title;
    ctx.font = `700 ${layout.titleSize}px "Fira Sans", sans-serif`;
    layout.titleLines.forEach((line, i) => {
        ctx.fillText(line, layout.padding, layout.titleTop + i * (layout.titleSize * 1.08));
    });

    ctx.fillStyle = SHARE_CARD_COLORS.body;
    ctx.font = `400 ${layout.bodySize}px "Fira Sans", sans-serif`;
    layout.bodyLines.forEach((line, i) => {
        ctx.fillText(line, layout.padding, layout.bodyTop + i * (layout.bodySize * 1.45));
    });

    // Meta chips: status, severity, place, date. Chips because four bare values in a row read
    // as a table, and a shared card is not a table.
    const chips = [
        { label: data.status.replace(/_/g, " ").toLowerCase(), color: statusColor(data.status) },
        { label: `${data.severity} · ${severityLabel(data.severity)}`, color: SHARE_CARD_COLORS.brand },
        { label: data.location || UNKNOWN_LOCATION, color: SHARE_CARD_COLORS.border },
    ];
    const reported = formatReportedDate(data.reportedAt);
    if (reported) chips.push({ label: reported, color: SHARE_CARD_COLORS.border });

    let chipX = layout.padding;
    ctx.font = `600 ${layout.metaSize}px "Fira Sans", sans-serif`;
    for (const chip of chips) {
        const textWidth = ctx.measureText(chip.label).width;
        const chipWidth = textWidth + 44;
        ctx.fillStyle = SHARE_CARD_COLORS.surface;
        roundedRect(ctx, chipX, layout.metaTop - layout.metaSize, chipWidth, layout.metaSize + 28, 8);
        ctx.fill();
        ctx.fillStyle = chip.color;
        ctx.fillText(chip.label, chipX + 22, layout.metaTop);
        chipX += chipWidth + 16;
    }

    // Footer: the link is the point of the card — it is how a reader gets to the live case.
    ctx.fillStyle = SHARE_CARD_COLORS.border;
    ctx.fillRect(layout.padding, layout.footerTop - 70, layout.canvasWidth - layout.padding * 2, 2);

    ctx.fillStyle = SHARE_CARD_COLORS.muted;
    ctx.font = `400 ${layout.urlSize}px "Fira Code", monospace`;
    ctx.fillText(data.url, layout.padding, layout.footerTop);

    return layout;
}
