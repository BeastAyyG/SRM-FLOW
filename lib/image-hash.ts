/**
 * F13 — the one image fingerprint used by both duplicate-detection call sites.
 *
 * This used to exist twice, with different bodies: app/actions/check-duplicate.ts hashed
 * `size.toString(16)` over the first 2000 bytes at step 20 with `padStart(2, '0')`, while
 * app/actions/submit-report.ts hashed `size.toString(10)` over the first 1000 bytes at step
 * 10 with no padding. The stored hash and the looked-up hash therefore never matched for any
 * input, so the "Exact image match found" fraud alert could not fire even for a byte-identical
 * re-upload of the same photo.
 *
 * Deliberately dependency-free: `app/actions/*` files import the Supabase client graph, so a
 * test that wants to prove the two call sites agree cannot import them. Nothing here may reach
 * lib/supabase.ts or lib/supabase-server.ts.
 */

/** Bytes of the file sampled. Large enough to separate distinct photos, small enough to hash inline. */
const SAMPLE_BYTES = 2048;

/** Sampling stride: one byte in SAMPLE_STEP. */
const SAMPLE_STEP = 16;

/** Fixed width so that a 1-byte and a 100MB file cannot produce a colliding prefix. */
const SIZE_WIDTH = 8;

/**
 * The minimum shape of a browser `File`, declared structurally so a unit test can pass a
 * plain object instead of constructing a File.
 */
export type HashableFile = {
    readonly size: number;
    arrayBuffer(): Promise<ArrayBuffer>;
};

/**
 * Fingerprint of already-read bytes. Pure and synchronous so it can be asserted on directly.
 *
 * Not a perceptual hash: it is sensitive to re-encoding, which is why both call sites must
 * sample the same bytes. new-report-modal.tsx compresses once and passes that one
 * `compressedFile` to check-duplicate and to submit, so the two do agree.
 */
export function hashImageBytes(bytes: Uint8Array, size: number): string {
    const sampleLength = Math.min(bytes.length, SAMPLE_BYTES);
    let hash = size.toString(16).padStart(SIZE_WIDTH, "0");

    for (let i = 0; i < sampleLength; i += SAMPLE_STEP) {
        hash += bytes[i].toString(16).padStart(2, "0");
    }

    return hash;
}

/** Reads the file and fingerprints it. Both call sites go through here, never through their own copy. */
export async function hashImageFile(file: HashableFile): Promise<string> {
    return hashImageBytes(new Uint8Array(await file.arrayBuffer()), file.size);
}
