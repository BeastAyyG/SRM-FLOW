import Link from "next/link";
import { NewItemForm } from "@/components/lost-found/new-item-form";

/**
 * Post a listing.
 *
 * Requires a session, but the requirement is enforced by createItem() and by
 * the RLS insert policy in 0102 rather than by hiding this page: a page that
 * silently redirects a signed-out visitor gives them no idea why, and the
 * insert policy is the thing that actually holds.
 */
export default function NewItemPage() {
    return (
        <div className="bg-[var(--bg-deep)] min-h-screen">
            <div className="max-w-2xl mx-auto px-4 py-8">
                <Link
                    href="/lost-found"
                    className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                    ← Back to listings
                </Link>

                <header className="mt-3 mb-6">
                    <h1 className="text-2xl font-semibold text-[var(--text-primary)]">
                        Post a listing
                    </h1>
                    <p className="text-sm text-[var(--text-muted)] mt-1">
                        A photo and a description are what get an item back to its owner. Add
                        anything distinctive — a scratch, a sticker, what else was on the
                        keyring.
                    </p>
                </header>

                <div className="glass-card-static p-5">
                    <NewItemForm />
                </div>
            </div>
        </div>
    );
}
