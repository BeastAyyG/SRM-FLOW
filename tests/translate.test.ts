import { describe, it, expect, vi, beforeEach } from 'vitest';

// `vi.mock` factories are hoisted above the imports, so anything they close
// over has to be created inside the factory (or via `vi.hoisted`) - referring
// to a top-level const throws "Cannot access ... before initialization".
const { mockGenerateContent, mockGetGenerativeModel } = vi.hoisted(() => {
    const generateContent = vi.fn();
    return {
        mockGenerateContent: generateContent,
        // Fake the property chain the action walks:
        //   model.generateContent() -> result.response.text()
        mockGetGenerativeModel: vi.fn(() => ({ generateContent })),
    };
});

vi.mock('@google/generative-ai', () => ({
    GoogleGenerativeAI: vi.fn(() => ({
        getGenerativeModel: mockGetGenerativeModel
    }))
}));

import { translateAction } from '../app/actions/translate';

beforeEach(() => {
    mockGenerateContent.mockReset();
});

describe('translateAction', () => {
    it('returns empty string for empty input', async () => {
        const result = await translateAction('');
        expect(result).toBe('');
    });

    it('returns translated text on success', async () => {
        // Setup mock response
        mockGenerateContent.mockResolvedValueOnce({
            response: {
                text: () => 'My name is SRM FLOW'
            }
        });

        const result = await translateAction('Mera naam SRM FLOW hai');
        expect(mockGenerateContent).toHaveBeenCalled();
        expect(result).toBe('My name is SRM FLOW');
    });

    it('returns original text on error', async () => {
        // Mock a failure
        mockGenerateContent.mockRejectedValueOnce(new Error('API Failure'));

        const originalInfo = console.error;
        console.error = vi.fn(); // Suppress error logging

        const result = await translateAction('Hello');
        expect(result).toBe('Hello');

        console.error = originalInfo;
    });
});
