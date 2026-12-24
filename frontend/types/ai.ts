/** What the pages, the workers and the server agree on for Summarize and Translate. */

export type Engine = 'device' | 'cloud';

export interface TextSegment {
    /** Place in the reading order of the whole document. */
    id: number;
    page: number;
    text: string;
}

export interface DocumentText {
    segments: TextSegment[];
    pageCount: number;
    characters: number;
}

export type SummaryLength = 'short' | 'medium' | 'long';

export interface SummaryPoint {
    text: string;
    /** Page numbers as people count them, from 1. */
    pages: number[];
}

export interface Summary {
    overview: string;
    points: SummaryPoint[];
}

export interface TranslationOptions {
    /** Translated text by segment id. Segments without one stay as they are. */
    texts: Record<number, string>;
    target: string;
    output: 'pdf' | 'both' | 'word';
}

/** Most text that is sent to the cloud for one document, in bytes: about 80 and 60 pages of English. The owner of the site pays for it. */
export const CLOUD_LIMIT = { summarize: 200_000, translate: 150_000 } as const;
/** Most text in one translate request, in bytes. */
export const TRANSLATE_BATCH = 7000;

const encoder = new TextEncoder();
/** What Claude costs follows the bytes of a text: a Hindi letter has three and costs about as much as three English ones. */
export const bytesOf = (text: string): number => encoder.encode(text).length;
