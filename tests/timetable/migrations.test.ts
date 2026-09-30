import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * Migrations verified as text.
 *
 * There are no Supabase credentials in this environment, so no migration is ever
 * applied here. What can still be proved by reading the DDL is the part that
 * matters most for this module's security claims: the range is respected, the
 * transaction is closed, every policy is preceded by a drop, RLS is on, the
 * forbidden tables are never touched, and the credential table is unreachable
 * directly. This proves the policies are *present and not leaking*; it cannot
 * prove a policy behaves correctly against a live database. That limit is
 * stated rather than hidden.
 */

const MIGRATIONS_DIR = join(process.cwd(), 'supabase', 'migrations');

const OWNED = ['0200_timetable_courses.sql', '0201_timetable_google_connection.sql', '0202_timetable_oauth_state.sql'];

function read(name: string): string {
    return readFileSync(join(MIGRATIONS_DIR, name), 'utf8');
}

function lower(name: string): string {
    return read(name).toLowerCase();
}

describe('the migration set on disk', () => {
    it('exists with the exact filenames', () => {
        const files = readdirSync(MIGRATIONS_DIR);
        for (const name of OWNED) expect(files).toContain(name);
    });

    it('stays inside the 0200-0299 range reserved for this module', () => {
        const numbers = readdirSync(MIGRATIONS_DIR)
            .filter((f) => /^\d{4}_.*\.sql$/.test(f))
            .map((f) => Number(f.slice(0, 4)))
            .filter((n) => !Number.isNaN(n));
        for (const file of OWNED) {
            const n = Number(file.slice(0, 4));
            expect(n).toBeGreaterThanOrEqual(200);
            expect(n).toBeLessThanOrEqual(299);
        }
        // Other workers own 0001-0099 and 0100-0199; this module must not collide.
        expect(numbers.filter((n) => n >= 200 && n <= 299).every((n) => OWNED.some((f) => f.startsWith(String(n).padStart(4, '0'))))).toBe(true);
    });
});

describe('every owned migration', () => {
    for (const name of OWNED) {
        describe(name, () => {
            it('is one explicit transaction', () => {
                const sql = lower(name);
                expect(sql.trimStart().startsWith('begin;') || sql.includes('\nbegin;')).toBe(true);
                expect(sql.trimEnd().endsWith('commit;')).toBe(true);
                expect(sql.match(/^begin;/gm)?.length).toBe(1);
                expect(sql.match(/^commit;/gm)?.length).toBe(1);
                expect(sql).not.toMatch(/^rollback;/m);
            });

            it('creates nothing outside the timetable_ namespace', () => {
                const created = [...read(name).matchAll(/create table if not exists\s+([a-z0-9_.]+)/gi)].map((m) => m[1]);
                expect(created.length).toBeGreaterThanOrEqual(0);
                for (const table of created) expect(table).toMatch(/^timetable_/);
            });

            it('wraps every create policy in a drop policy if exists', () => {
                const lines = read(name).split('\n').map((l) => l.trim());
                const pendingDrops = new Set<string>();
                const violations: string[] = [];
                for (const line of lines) {
                    const drop = /^drop policy if exists "([^"]+)" on ([a-z0-9_.]+);/i.exec(line);
                    if (drop) pendingDrops.add(`${drop[2]}::${drop[1]}`);
                    const create = /^create policy "([^"]+)"\s*$/i.exec(line) ?? /^create policy "([^"]+)" on ([a-z0-9_.]+)/i.exec(line);
                    if (create) {
                        const policyName = create[1];
                        const onLine = lines[lines.indexOf(line) + 1] ?? '';
                        const table = /^on ([a-z0-9_.]+)/i.exec(onLine)?.[1];
                        if (!table || !pendingDrops.has(`${table}::${policyName}`)) violations.push(policyName);
                    }
                }
                expect(violations, `policies without a preceding drop: ${violations.join(', ')}`).toEqual([]);
            });

            it('contains no bare create policy in the same statement as a drop for a different table', () => {
                // Guards the check above against a copy-paste that drops the wrong table's policy.
                const sql = read(name);
                const drops = [...sql.matchAll(/drop policy if exists "([^"]+)" on ([a-z0-9_.]+)/gi)].map((m) => `${m[1]}@${m[2]}`);
                const creates = [...sql.matchAll(/create policy "([^"]+)"\s*\n\s*on ([a-z0-9_.]+)/gi)].map((m) => `${m[1]}@${m[2]}`);
                expect(creates).toEqual(drops);
            });

            it('never alters a table it does not own', () => {
                const sql = lower(name);
                for (const forbidden of ['reports', 'users', 'comments', 'report_updates', 'lf_', 'lost_found', 'storage.objects']) {
                    const alters = [...sql.matchAll(/alter table\s+(?:if exists\s+)?([a-z0-9_.]+)\s+(add|drop|alter|rename|enable|disable)/g)]
                        .map((m) => m[1]);
                    expect(alters.filter((t) => t === forbidden || t.startsWith(forbidden))).toEqual([]);
                }
                expect(sql).not.toMatch(/alter table\s+(?:if exists\s+)?(?:public\.)?users\b/);
                expect(sql).not.toMatch(/alter table\s+(?:if exists\s+)?reports\b/);
            });

            it('enables RLS on every table it creates', () => {
                const created = [...read(name).matchAll(/create table if not exists\s+(timetable_[a-z0-9_]+)/gi)].map((m) => m[1]);
                const sql = lower(name);
                for (const table of created) {
                    expect(sql, `${table} has no RLS`).toContain(`alter table ${table.toLowerCase()} enable row level security;`);
                }
            });

            it('revokes the default public execute grant from every function it defines', () => {
                const sql = read(name);
                const defined = [...sql.matchAll(/create or replace function ([a-z0-9_]+)/gi)].map((m) => m[1]);
                for (const fn of defined) {
                    expect(sql, `${fn} is left executable by PUBLIC`).toMatch(
                        new RegExp(`revoke all on function ${fn}\\(`, 'i'),
                    );
                }
            });

            it('grants function execute to authenticated (at most service_role too), never to anon', () => {
                const sql = read(name);
                let grants = 0;
                for (const rawLine of sql.split('\n')) {
                    const line = rawLine.trim();
                    if (/^grant execute on function/i.test(line)) {
                        grants += 1;
                        expect(line).toMatch(/to authenticated/);
                        expect(line).toMatch(/;\s*$/);
                        expect(line).not.toMatch(/\banon\b/);
                        expect(line).not.toMatch(/\bpublic\b/);
                    }
                }
                expect(grants).toBeGreaterThan(0);
            });
        });
    }
});

describe('0200 — timetable storage', () => {
    const sql = () => read(OWNED[0]);
    const lc = () => lower(OWNED[0]);

    it('has the three tables the module needs', () => {
        for (const table of ['timetable_courses', 'timetable_course_sync', 'timetable_settings']) {
            expect(lc()).toContain(`create table if not exists ${table}`);
        }
    });

    it('stores every field the capture paths produce', () => {
        for (const column of ['code', 'name', 'room', 'faculty', 'weekdays', 'start_time', 'end_time', 'term_start_date', 'term_end_date', 'kind', 'source']) {
            expect(lc()).toMatch(new RegExp(`\\b${column}\\b`));
        }
    });

    it('restricts kind to lecture, lab and tutorial', () => {
        expect(lc()).toMatch(/\bkind\s+text[\s\S]*?check \(kind in \('lecture', 'lab', 'tutorial'\)\)/);
    });

    it('restricts source to the five capture paths', () => {
        expect(lc()).toMatch(/'gemini', 'ics', 'csv', 'manual', 'demo'/);
    });

    it('keys every table to the auth user, with cascade so a deleted account takes its timetable', () => {
        const matches = [...sql().matchAll(/owner_user_id\s+uuid[^,\n]*references auth\.users \(id\) on delete cascade/gi)];
        expect(matches.length).toBeGreaterThanOrEqual(2);
    });

    it('anchors idempotency on the provider event id, unique per provider', () => {
        expect(lc()).toContain('google_event_id');
        expect(lc()).toMatch(/create unique index if not exists uq_timetable_course_sync_event\s+on timetable_course_sync \(provider, google_event_id\)/);
    });

    it('cascades the sync record when a course goes, so no orphan can survive', () => {
        expect(lc()).toMatch(/course_id\s+uuid not null references timetable_courses \(id\) on delete cascade/);
    });

    it('scopes every policy to the owner, directly or through the definer helper', () => {
        const policies = [...sql().matchAll(/create policy "[^"]+"[\s\S]*?;/g)].map((m) => m[0]);
        expect(policies.length).toBeGreaterThanOrEqual(12);
        for (const policy of policies) {
            const ownerScoped = /auth\.uid\(\)/.test(policy) || /timetable_owns_course\(/.test(policy);
            expect(ownerScoped, `policy not owner-scoped: ${policy.slice(0, 60)}`).toBe(true);
        }
    });

    it('has no policy open to everyone', () => {
        expect(lc()).not.toMatch(/using \( ?true ?\)/);
        expect(lc()).not.toMatch(/with check \( ?true ?\)/);
    });
});

describe('0201 — connection and credentials', () => {
    const sql = () => read(OWNED[1]);
    const lc = () => lower(OWNED[1]);

    it('splits the readable status from the secret material', () => {
        expect(lc()).toContain('create table if not exists timetable_google_connections');
        expect(lc()).toContain('create table if not exists timetable_google_credentials');
    });

    it('denies every client role direct access to the credential table', () => {
        expect(lc()).toMatch(/revoke all on table timetable_google_credentials from public, anon, authenticated;/);
        // And crucially: no policy grants anything on that table.
        expect(lc()).not.toMatch(/create policy[^\n]*\n[^\n]*on timetable_google_credentials/i);
        expect(sql()).not.toMatch(/on timetable_google_credentials for (select|insert|update|delete)/i);
    });

    it('keeps RLS on for the credential table even with no policies', () => {
        expect(lc()).toContain('alter table timetable_google_credentials enable row level security;');
    });

    it('gives the credential table to service_role only, for definer access', () => {
        expect(lc()).toMatch(/grant select, insert, update, delete on table timetable_google_credentials to service_role;/);
    });

    it('reads credentials through a definer function that takes the capability nonce as an argument', () => {
        expect(sql()).toMatch(/create or replace function timetable_google_credential_reveal\(\s*p_owner uuid,\s*p_nonce text/);
        expect(lc()).toContain('security definer');
        expect(lc()).toContain("set search_path = public, pg_temp");
    });

    it('compares auth.uid() to the owner inside every credential function', () => {
        for (const fn of ['timetable_google_credential_store', 'timetable_google_credential_reveal', 'timetable_google_credential_forget', 'timetable_google_connection_touch']) {
            const body = new RegExp(`create or replace function ${fn}[\\s\\S]*?\\n\\$\\$;`, 'i').exec(sql());
            expect(body, `${fn} missing`).not.toBeNull();
            expect(body![0]).toMatch(/auth\.uid\(\)/);
        }
    });

    it('stores only the hash of the nonce', () => {
        expect(lc()).toMatch(/encode\(sha256\(convert_to\(/);
        expect(lc()).not.toMatch(/nonce\s+text not null,/);
        expect(lc()).toContain('nonce_hash');
    });

    it('never nulls out a refresh token on a plain access-token refresh', () => {
        expect(sql()).toMatch(/refresh_token = coalesce\(p_refresh_token, timetable_google_credentials.refresh_token\)/);
    });

    it('returns the created event ids when disconnecting, so cleanup can follow', () => {
        expect(sql()).toMatch(/'events', v_events/);
        expect(sql()).toMatch(/google_event_id is not null/i);
    });

    it('clears the sync records on disconnect so nothing is left pointing at a dead event', () => {
        expect(lc()).toMatch(/update timetable_course_sync s[\s\S]*?google_event_id = null/);
    });
});

describe('0202 — OAuth state', () => {
    const sql = () => read(OWNED[2]);
    const lc = () => lower(OWNED[2]);

    it('stores the state hashed and the verifier with it', () => {
        expect(lc()).toContain('state_hash');
        expect(lc()).toContain('code_verifier');
        expect(lc()).toMatch(/state_hash\s+text\s+not null\s+unique/);
    });

    it('enforces the PKCE verifier shape from RFC 7636', () => {
        expect(sql()).toMatch(/char_length\(code_verifier\) between 43 and 128/);
    });

    it('denies direct client access to the state table', () => {
        expect(lc()).toMatch(/revoke all on table timetable_oauth_states from public, anon, authenticated;/);
        expect(sql()).not.toMatch(/on timetable_oauth_states for (select|insert|update|delete)/i);
    });

    it('redeems by hash, expiry and single use, in one statement', () => {
        const redeem = /create or replace function timetable_oauth_state_redeem[\s\S]*?\n\$\$;/i.exec(sql());
        expect(redeem).not.toBeNull();
        const body = redeem![0].toLowerCase();
        expect(body).toContain('state_hash = v_hash');
        expect(body).toContain('consumed_at is null');
        expect(body).toContain('expires_at > ');
        expect(body).toContain('owner_user_id = auth.uid()');
        expect(body).toContain('consumed_at = timezone');
    });

    it('refuses to redeem without an auth.uid(), i.e. never to anon', () => {
        const redeem = /create or replace function timetable_oauth_state_redeem[\s\S]*?\n\$\$;/i.exec(sql());
        expect(redeem![0]).toMatch(/if auth\.uid\(\) is null then\s+return null;/i);
    });

    it('bounds state lifetime in the begin function, between a minute and an hour', () => {
        expect(lc()).toMatch(/p_ttl_seconds, 0\) < 60/);
        expect(lc()).toMatch(/p_ttl_seconds, 0\) > 3600/);
    });

    it('replaces an abandoned attempt so a stale link cannot be completed', () => {
        expect(lc()).toMatch(/delete from timetable_oauth_states[\s\S]*?owner_user_id = p_owner and consumed_at is null/);
    });

    it('sweeps its own expiry, because this app has no cron', () => {
        expect(lc()).toMatch(/delete from timetable_oauth_states[\s\S]*?expires_at </);
    });
});
