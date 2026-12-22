import { TOOL_LIST } from '@/constants/tools';
import type { ToolDefinition } from '@/types/tool';

/** Words that say nothing about which tool is meant. */
const FILLER = new Set([
    'a', 'an', 'the', 'my', 'me', 'i', 'to', 'into', 'from', 'of', 'in', 'on', 'for', 'and', 'or', 'with',
    'it', 'this', 'is', 'as', 'at', 'some', 'want', 'need', 'how', 'do', 'can', 'please', 'file', 'files',
    'pdf', 'pdfs', 'document', 'documents', 'convert', 'change', 'make', 'turn', 'tool', 'online', 'free',
]);

const normalize = (value: string): string =>
    value.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}/]+/gu, ' ').trim();

/** One insertion, deletion, replacement or swap apart. Enough to forgive a typo. */
const isOneEditAway = (a: string, b: string): boolean => {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;

    let start = 0;
    while (start < a.length && a[start] === b[start]) start += 1;
    let endA = a.length;
    let endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
        endA -= 1;
        endB -= 1;
    }

    const restA = a.slice(start, endA);
    const restB = b.slice(start, endB);
    if (restA.length <= 1 && restB.length <= 1) return true;
    return restA.length === 2 && restB.length === 2 && restA[0] === restB[1] && restA[1] === restB[0];
};

interface IndexedTool {
    tool: ToolDefinition;
    name: string;
    phrases: string[];
    words: Set<string>;
    description: string;
}

const INDEX: IndexedTool[] = TOOL_LIST.map((tool) => {
    const phrases = tool.keywords.map(normalize);
    return {
        tool,
        name: normalize(tool.name),
        phrases,
        words: new Set([normalize(tool.name), ...phrases].flatMap((phrase) => phrase.split(' '))),
        description: normalize(tool.short),
    };
});

const scoreTool = (entry: IndexedTool, query: string, words: string[]): number => {
    let score = 0;

    if (entry.name === query) score += 120;
    else if (entry.name.startsWith(query)) score += 80;
    else if (query.length > 2 && entry.name.includes(query)) score += 50;

    for (const phrase of entry.phrases) {
        if (phrase === query) score += 90;
        else if (query.length > 2 && phrase.startsWith(query)) score += 40;
        else if (phrase.includes(' ') && query.includes(phrase)) score += 45;
    }

    const meaningful = words.filter((word) => !FILLER.has(word));
    let matched = 0;
    for (const word of meaningful) {
        let best = 0;
        for (const known of entry.words) {
            if (FILLER.has(known)) continue;
            if (known === word) best = Math.max(best, 24);
            else if (word.length > 1 && known.startsWith(word)) best = Math.max(best, 16);
            else if (word.length > 4 && known.length > 3 && word.startsWith(known)) best = Math.max(best, 12);
            else if (word.length > 3 && isOneEditAway(word, known)) best = Math.max(best, 9);
        }
        if (best === 0 && word.length > 3 && entry.description.includes(word)) best = 5;
        if (best > 0) matched += 1;
        score += best;
    }

    // "rotate and merge" should still find both, but a tool that covers every word goes first.
    if (meaningful.length > 1 && matched === meaningful.length) score += 20;

    return score;
};

/** Best matches first. An empty query returns every tool in home page order. */
export const searchTools = (rawQuery: string): ToolDefinition[] => {
    const query = normalize(rawQuery);
    if (!query) return TOOL_LIST;

    const words = query.split(' ');
    return INDEX
        .map((entry, order) => ({ tool: entry.tool, order, score: scoreTool(entry, query, words) }))
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score || a.order - b.order)
        .map(({ tool }) => tool);
};
