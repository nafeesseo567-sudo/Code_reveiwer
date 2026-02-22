/**
 * CAREEM PRE-PR CODE AUDITOR
 * Gemini AI Analysis Layer — Deep bug detection beyond static regex rules
 */

'use strict';

const GEMINI_STORAGE_KEY = 'careem_auditor_gemini_key';
const GEMINI_API_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent';

// Default API key (pre-configured)
const DEFAULT_GEMINI_KEY = 'AIzaSyAY7wE9yhw073OOZ7n_EBGrRg7TK3EpoCE';

/**
 * Save API key to localStorage
 */
function saveGeminiKey(key) {
    localStorage.setItem(GEMINI_STORAGE_KEY, key.trim());
}

/**
 * Load API key from localStorage, fall back to default
 */
function loadGeminiKey() {
    return localStorage.getItem(GEMINI_STORAGE_KEY) || DEFAULT_GEMINI_KEY;
}

/**
 * Build the Staff Engineer prompt for Gemini
 */
function buildPrompt(code, options) {
    const { service = '', scale = '', tech = '', language = 'auto' } = options;

    return `You are a Staff Software Engineer at Careem (ride-hailing at scale: millions of rides/day, 50K+ TPS, microservices).

Perform a deep code review on the following ${language !== 'auto' ? language : ''} code${service ? ` for the "${service}" service` : ''}${scale ? ` (expected scale: ${scale})` : ''}${tech ? ` using stack: ${tech}` : ''}.

Your job: find bugs, security issues, logic errors, and architectural problems that STATIC REGEX ANALYSIS cannot catch. Focus on:
1. Logic flaws (wrong conditions, edge cases, off-by-one errors)
2. Security vulnerabilities (injection, auth bypass, data exposure)
3. Null pointer / undefined dereference risks
4. Business logic errors (incorrect calculations, wrong state transitions)
5. Race conditions or deadlocks not obvious from patterns
6. Missing error handling for critical paths
7. Performance bottlenecks (N+1 queries, expensive operations in loops)
8. API design issues (missing validation, incorrect HTTP status codes)
9. Language-specific pitfalls (e.g., Java autoboxing, Python GIL, JS prototype issues)
10. Data integrity issues (missing transactions, partial updates)

IMPORTANT: Return ONLY valid JSON. No markdown fences, no explanation outside JSON.

Return a JSON array of issue objects. Each object must have exactly these fields:
{
  "id": "AI-001",  (increment: AI-001, AI-002, ...)
  "title": "Short title of the issue",
  "severity": "Critical" | "Major" | "Suggestion",
  "riskType": "one of: Logic Error | Security | Null Safety | Performance | Data Integrity | API Design | Error Handling | Language Pitfall | Business Logic",
  "description": "Clear explanation of the bug/issue (2-3 sentences)",
  "impact": "What breaks at production scale if not fixed",
  "strategy": "Concrete fix with code example if possible",
  "location": "Line X or function name or 'Multiple locations'"
}

If NO issues found beyond what a linter would catch, return an empty array: []

CODE TO REVIEW:
\`\`\`
${code}
\`\`\``;
}

/**
 * Parse Gemini response text into issue objects.
 * Handles malformed JSON gracefully.
 */
function parseGeminiResponse(text) {
    // Strip markdown code fences if present
    let clean = text.trim();
    clean = clean.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');

    // Find JSON array
    const start = clean.indexOf('[');
    const end = clean.lastIndexOf(']');
    if (start === -1 || end === -1) return [];

    try {
        const arr = JSON.parse(clean.slice(start, end + 1));
        if (!Array.isArray(arr)) return [];

        // Validate and normalise each issue
        return arr
            .filter(item => item && typeof item === 'object' && item.title)
            .map((item, idx) => ({
                id:          item.id          || `AI-${String(idx + 1).padStart(3, '0')}`,
                title:       item.title       || 'AI-Detected Issue',
                severity:    ['Critical', 'Major', 'Suggestion'].includes(item.severity) ? item.severity : 'Major',
                riskType:    item.riskType    || 'AI Analysis',
                description: item.description || '',
                impact:      item.impact      || '',
                strategy:    item.strategy    || '',
                location:    item.location    || 'See description',
                fromAI:      true,               // flag for UI badge
            }));
    } catch {
        return [];
    }
}

/**
 * Main Gemini analysis function.
 * Returns array of issues (same shape as static engine issues).
 * Throws an Error with a user-facing message on failure.
 */
async function runGeminiAnalysis(code, options = {}) {
    const apiKey = loadGeminiKey();
    if (!apiKey) {
        throw new Error('No Gemini API key. Enter your key in the AI Analysis section.');
    }

    const prompt = buildPrompt(code, options);

    const payload = {
        contents: [{
            parts: [{ text: prompt }]
        }],
        generationConfig: {
            temperature:     0.2,
            topK:            32,
            topP:            0.95,
            maxOutputTokens: 4096,
        },
        safetySettings: [
            { category: 'HARM_CATEGORY_HARASSMENT',        threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_HATE_SPEECH',       threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
        ],
    };

    const response = await fetch(`${GEMINI_API_URL}?key=${apiKey}`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(payload),
    });

    if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        if (response.status === 400) throw new Error('Gemini API: Invalid request. Check your API key.');
        if (response.status === 403) throw new Error('Gemini API: API key invalid or quota exceeded.');
        if (response.status === 429) throw new Error('Gemini API: Rate limit hit. Try again in a moment.');
        throw new Error(`Gemini API error ${response.status}: ${errBody.slice(0, 100)}`);
    }

    const data = await response.json();

    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return [];

    return parseGeminiResponse(text);
}

// Expose globals
window.runGeminiAnalysis = runGeminiAnalysis;
window.saveGeminiKey     = saveGeminiKey;
window.loadGeminiKey     = loadGeminiKey;
