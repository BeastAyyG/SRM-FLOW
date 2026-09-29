import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

const MIGRATIONS_DIR = join(process.cwd(), 'supabase', 'migrations');
const OWNED_RANGE = ['0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008', '0009', '0010', '0011'];

const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql'));
// Only this branch's files: 20240131_officer_schema.sql is superseded legacy, has no
// transaction wrapper and is not re-runnable, so the invariants below must not be applied
// to it.
const ownedFiles = files.filter((f) => OWNED_RANGE.includes(f.slice(0, 4)));
const read = (f: string) => readFileSync(join(MIGRATIONS_DIR, f), 'utf8');

const policyNames = (sql: string, verb: 'create' | 'drop') => {
    const re =
        verb === 'create'
            ? /create\s+policy\s+(?:if\s+not\s+exists\s+)?"([^"]+)"/gi
            : /drop\s+policy\s+if\s+exists\s+"([^"]+)"/gi;
    return [...sql.matchAll(re)].map((m) => m[1]);
};

/**
 * This repo has no migration runner, so the SQL is pasted into the Supabase editor by
 * hand. These tests read the files as text and assert the DDL is present, re-runnable and
 * not leaking. That proves a policy exists and is not permissive; it cannot prove a
 * policy is semantically correct — supabase/verify_fixes.sql covers the live database.
 */
describe('fixes migrations 0001-0011', () => {
    it('ships every file in the owned range and leaves no number undeclared', () => {
        const prefixes = files.map((f) => f.slice(0, 4));
        for (const owned of OWNED_RANGE) {
            expect(prefixes, `missing ${owned}`).toContain(owned);
        }
        // The branches are merged, so 0100-0199 legitimately exists too. What still has to
        // hold is that no file lands in an undeclared gap: 0001-0011 is the schema layer,
        // 0100-0199 is the feature modules, 20240131_ is superseded legacy. A number in the
        // 0012-0099 space has no owner and no apply order, which is how a hand-pasted
        // migration gets missed.
        for (const f of files) {
            const prefix = f.slice(0, 4);
            const declared =
                OWNED_RANGE.includes(prefix) ||
                /^01\d\d$/.test(prefix) ||
                f.startsWith('20240131');
            expect(declared, `${f} is in no declared migration block`).toBe(true);
        }
    });

    it('wraps each file in a single transaction', () => {
        for (const f of ownedFiles) {
            const sql = read(f);
            expect(sql.match(/^\s*begin;/im), `${f} opens a transaction`).toBeTruthy();
            expect(sql.match(/^\s*commit;/im), `${f} commits`).toBeTruthy();
        }
    });

    it('drops every policy before recreating it, so files stay re-runnable', () => {
        for (const f of ownedFiles) {
            const sql = read(f);
            const dropped = new Set(policyNames(sql, 'drop'));
            for (const name of policyNames(sql, 'create')) {
                expect(dropped.has(name), `${f} creates "${name}" without dropping it first`).toBe(true);
            }
        }
    });

    it('never leaves a permissive UPDATE policy behind (F5)', () => {
        const permissive = /create\s+policy[^;]*?for\s+update[^;]*?using\s*\(\s*true\s*\)/gi;

        // Falsify the detector first: the legacy policy this supersedes must trip it,
        // otherwise every assertion below is vacuously true.
        const legacy = readFileSync(join(process.cwd(), 'supabase_schema.sql'), 'utf8');
        expect(legacy.match(permissive), 'detector did not fire on the known-bad legacy policy').not.toBeNull();

        for (const f of ownedFiles) {
            const sql = read(f);
            expect(sql.match(permissive), `${f} creates an UPDATE ... using (true) policy`).toBeNull();
        }
    });

    it('F11: mints a public.users row for every auth user, and backfills existing ones', () => {
        const sql = read('0004_new_user_trigger.sql');
        expect(sql).toMatch(/create trigger on_auth_user_created\s+after insert on auth\.users/i);
        expect(sql).toMatch(/security definer/i);
        expect(sql).toMatch(/set search_path\s*=\s*public/i);
        // The trigger only fires on future inserts; accounts that already exist need this.
        expect(sql).toMatch(/from auth\.users/i);
        expect(sql).toMatch(/on conflict \(id\) do nothing/i);
        // A definer function defaults to EXECUTE for PUBLIC.
        expect(sql).toMatch(/revoke all on function public\.handle_new_user\(\) from authenticated/i);
    });

    it('F5: replaces the table-wide reports update with an officer-scoped one and a narrow upvote RPC', () => {
        const sql = read('0006_reports_write_policies.sql');
        expect(sql).toMatch(/drop policy if exists "Public can update upvotes" on reports/i);
        expect(policyNames(sql, 'create')).not.toContain('Public can update upvotes');
        expect(sql).toMatch(/create policy "Officers update reports"[\s\S]*?for update[\s\S]*?role in \('official', 'admin'\)/i);
        expect(sql).toMatch(/revoke update on public\.reports from anon/i);
        expect(sql).toMatch(/create or replace function public\.upvote_report\(p_report_id uuid\)/i);
        expect(sql).toMatch(/grant execute on function public\.upvote_report\(uuid\) to anon, authenticated/i);
    });

    it('F5: an anonymous reporter cannot file under someone else\'s id', () => {
        const sql = read('0006_reports_write_policies.sql');
        expect(sql).toMatch(/with check \(\s*user_id is null or user_id = auth\.uid\(\)\s*\)/i);
    });

    it('F2: a vote is per user, authenticated, and cannot be counted twice', () => {
        const sql = read('0011_per_user_upvotes.sql');
        // The dedupe key.
        expect(sql).toMatch(/create table if not exists report_upvotes/i);
        expect(sql).toMatch(/primary key \(report_id, user_id\)/i);
        expect(sql).toMatch(/on conflict \(report_id, user_id\) do nothing/i);
        // Only a new row may move the counter.
        expect(sql).toMatch(/get diagnostics v_rows = row_count/i);
        expect(sql).toMatch(/if v_rows > 0 then[\s\S]*?upvotes = coalesce\(upvotes, 0\) \+ 1/i);
        // 0006 granted the counter to anon; F2 takes that back.
        expect(sql).toMatch(/revoke all on function public\.upvote_report\(uuid\) from anon/i);
        expect(sql).toMatch(/grant execute on function public\.upvote_report\(uuid\) to authenticated/i);
        expect(sql).toMatch(/raise exception 'authentication required/i);
        // Writes go through the definer function only, so no client INSERT policy exists.
        expect(sql).not.toMatch(/create policy[\s\S]*?for insert/i);
        expect(sql).toMatch(/revoke all on public\.report_upvotes from authenticated|revoke all on public\.report_upvotes from public/i);
    });

    it('F1: a comment may only be inserted as its own author, and removed by author or officer', () => {
        const sql = read('0007_comments_policies.sql');
        expect(sql).toMatch(/drop policy if exists "Anyone can insert comments" on comments/i);
        expect(policyNames(sql, 'create')).not.toContain('Anyone can insert comments');
        expect(sql).toMatch(/create policy "Comments are insertable"[\s\S]*?for insert[\s\S]*?to authenticated[\s\S]*?user_id = auth\.uid\(\)/i);
        // No null-author escape, and nothing wider than the author plus officer moderation.
        expect(sql).not.toMatch(/user_id is null/i);
        expect(sql).toMatch(/create policy "Authors can delete own comments"[\s\S]*?for delete[\s\S]*?user_id = auth\.uid\(\)/i);
        expect(sql).not.toMatch(/for update\s+using\s*\(\s*true\s*\)/i);
    });

    it('F12: internal notes stop reaching the public timeline', () => {
        const sql = read('0008_updates_visibility.sql');
        expect(sql).toMatch(/drop policy if exists "Public can read report updates" on report_updates/i);
        expect(sql).toMatch(/type is distinct from 'note'/i);
    });

    it('adds the report_assignments UPDATE policy officer.ts:90-94 needs', () => {
        const sql = read('0008_updates_visibility.sql');
        expect(sql).toMatch(/create policy "Officers can complete own assignments"[\s\S]*?for update/i);
    });

    it('adds users.avatar_url, which code has always selected but no file defined', () => {
        expect(read('0003_identity_columns.sql')).toMatch(
            /alter table users add column if not exists avatar_url text/i
        );
    });

    it('exposes officer identity through a view that selects exactly three columns', () => {
        const sql = read('0003_identity_columns.sql');
        const view = sql.match(/create or replace view public\.users_public as\s+select([\s\S]*?)from users/i);
        expect(view, 'users_public view').toBeTruthy();
        const columns = (view![1] as string)
            .split(',')
            .map((c) => c.trim())
            .filter(Boolean);
        expect(columns).toEqual(['id', 'name', 'avatar_url']);
    });

    it('blocks a user from escalating their own role', () => {
        const sql = read('0005_role_integrity.sql');
        expect(sql).toMatch(/before update on public\.users/i);
        expect(sql).toMatch(/new\.role is distinct from old\.role/i);
        expect(sql).toMatch(/auth\.uid\(\) is not null/i);
    });

    it('F4: proof-photo storage is no longer freely replaceable by anon', () => {
        const sql = read('0009_storage_policies.sql');
        expect(sql).toMatch(/drop policy if exists "Anyone can update report images" on storage\.objects/i);
        expect(sql).toMatch(/create policy "Anyone can upload report images"[\s\S]*?to anon, authenticated/i);
    });

    it('0010: the public timeline view filters notes itself, because a definer view reads past RLS', () => {
        const sql = read('0010_public_updates_view.sql');
        expect(sql).toMatch(/create or replace view public\.report_updates_public/i);
        // The 0008 policy does not protect this path: the view runs as its owner.
        expect(sql).toMatch(/where u\.type <> 'note'/i);
        expect(sql).toMatch(/left join users p on p\.id = u\.officer_id/i);
    });

    it('no owned migration recreates a policy it named "Public can update upvotes"', () => {
        for (const f of ownedFiles) {
            expect(policyNames(read(f), 'create')).not.toContain('Public can update upvotes');
        }
    });
});
