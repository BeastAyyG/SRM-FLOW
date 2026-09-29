/// <reference types="@testing-library/jest-dom" />
import { expect, afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import * as matchers from '@testing-library/jest-dom/matchers';

// Extends Vitest's expect method with methods from react-testing-library
expect.extend(matchers);

// Cleanup after each test case (e.g. clearing jsdom)
afterEach(() => {
    cleanup();
});

// Env stubs for tests. Vitest executes this file before importing a test module, so
// these land before anything touches the Supabase client graph — and lib/supabase.ts
// throws at module import when they are absent.
// Kept below the matcher reference above: a /// <reference> directive is only honoured
// before any other code in the file.
process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://test.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'test-anon-key';
process.env.GEMINI_API_KEY ??= 'test-gemini-key';
