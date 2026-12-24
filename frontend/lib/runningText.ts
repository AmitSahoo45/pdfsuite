import { LARGER, PAGE_NUMBER_LINE, blocksOf, edgeParagraphs, joinRuns, rankHeadings, textOfRuns } from '@/lib/pdfLayout';
import type { LayoutBlock, PageContent, ParagraphBlock, TextRun } from '@/types/pdfLayout';

/*
 * The headers and footers of a PDF, for a Word file.
 *
 * A number is the page number only when it counts on: the same line on the page before or behind has a number that
 * differs by as many pages. A year or the number of a form stays the same, so it is plain text.
 */

/** Where something begins and ends in the text of a line. */
export type Span = [number, number];

type Area = 'header' | 'footer';

export interface RunningLine {
    block: ParagraphBlock;
    area: Area;
    /** Width of its page. */
    width: number;
    /** Where the page number stands. "Page 3 / Seite 3" has it twice. */
    numbers: Span[];
    /** Area and text with a mark in place of the page number, so it is the same on all pages that share the line. */
    key: string;
}

// ---------------------------------------------------------------------------------------------
// Lines and their numbers

const NUMBER_MARK = '\u0001';
const DATE_OR_TIME = /\d+([/.:-])\d+\1\d+|\d+:\d+/g;
/** Signs that set a part of a line apart, as a wide gap does. */
const SEPARATOR = /\s*[|·•–—]\s*|\s+-\s+/g;

const keyOf = (area: Area, text: string, numbers: Span[]): string =>
    `${area}|${numbers.reduceRight((rest, [from, to]) => `${rest.slice(0, from)}${NUMBER_MARK}${rest.slice(to)}`, text)}`;

/** The headers and footers of a page with the numbers in them, without dates and times. */
const readLines = (page: Pick<PageContent, Area | 'width'>) => (['header', 'footer'] as const).flatMap((area) => page[area].map((source) => {
    // "- 7 -" looks like a list item, but it is a line of text.
    const block: ParagraphBlock = { ...source, list: null };
    let text = '';
    const starts: number[] = [];
    const sizes: { from: number; size: number }[] = [];
    let last: TextRun | null = null;
    for (const { text: piece, run } of joinRuns(block.runs)) {
        if (!last || Math.abs(run.left - last.right) > run.style.size * 1.5) starts.push(text.length);
        sizes.push({ from: text.length, size: run.style.size });
        text += piece;
        last = run;
    }
    const plain = text.replace(DATE_OR_TIME, (date) => '#'.repeat(date.length));
    /** The parts of the line that stand apart, such as a number in the corner. */
    const parts = starts.flatMap((start, index) => {
        const end = starts[index + 1] ?? plain.length;
        const signs = [...plain.slice(start, end).matchAll(SEPARATOR)].map(({ 0: sign, index: at }): Span => [start + at, start + at + sign.length]);
        return [...signs, [end, end]].map(([to], at): Span => [signs[at - 1]?.[1] ?? start, to]);
    });
    const numbers = [...plain.matchAll(/\d+/g)].flatMap(({ 0: digits, index }, at) => {
        // The number of an account or a parcel has more digits than any page number.
        if (digits.length > 6) return [];
        const value = Number(digits);
        const part = parts.find(([from, to]) => from <= index && index < to)!;
        const own = plain.slice(...part);
        return [{
            /** Which number of the line it is. */
            at, value, part, from: index,
            // Zeros in front stay as they are printed.
            span: [index + digits.length - String(value).length, index + digits.length] as Span,
            size: sizes.findLast(({ from }) => from <= index)!.size,
            alone: PAGE_NUMBER_LINE.test(own.trim()) && part[0] + own.search(/\d/) === index,
        }];
    });
    return { source, block, area, width: page.width, text, plain, shape: plain.replace(/\d+/g, '#'), numbers };
}));

type ReadLine = ReturnType<typeof readLines>[number];

// ---------------------------------------------------------------------------------------------
// Every page with its own header and footer

export interface RunningText {
    lines: RunningLine[];
    /** The number of the page. It can differ from its place in the file, such as after a cover. */
    number: number;
}

/** Headers and footers when every page keeps its own, with the page number found in each. */
export const readRunningText = (pages: PageContent[]): RunningText[] => {
    const drafts = pages.map((page) => readLines(page).map((line) => {
        // In "Page 3 of 12", only the 3 can be the page number.
        const clear = line.numbers.filter(({ alone }) => alone);
        return { ...line, numbers: clear.length > 0 ? clear : line.numbers };
    }));
    const seen = new Map<string, Set<PageContent>>();
    const note = (key: string, page: PageContent) => seen.set(key, (seen.get(key) ?? new Set()).add(page));
    drafts.forEach((lines, index) => lines.forEach(({ area, shape, numbers }) => {
        note(`${area}|${shape}`, pages[index]);
        numbers.forEach(({ value, alone, at }) => {
            const ahead = value - pages[index].pageIndex;
            note(`${area}|${shape}|${at}|${ahead}`, pages[index]);
            if (alone) note(`alone|${ahead}`, pages[index]);
        });
    }));
    const onOthers = (key: string) => seen.get(key)!.size > 1;

    return drafts.map((lines, index) => {
        const page = pages[index];
        const place = page.pageIndex + 1;
        const counting = lines.map(({ area, shape, numbers }) => numbers.filter(({ value, alone, at }) => {
            const ahead = value - page.pageIndex;
            if (onOthers(`${area}|${shape}`)) return onOthers(`${area}|${shape}|${at}|${ahead}`) && (alone || value <= place);
            // The first page often has its number at the bottom and the others at the top. In a letter, maybe only the second page has one.
            return alone && (onOthers(`alone|${ahead}`) || (pages.length < 3 && value === place));
        }));
        const found = counting.flat();
        const number = found.some(({ value }) => value === place) ? place : (found.find(({ alone }) => alone) ?? found[0])?.value ?? place;
        return {
            number,
            lines: lines.map(({ block, area, width, text }, at) => {
                const numbers = counting[at].filter(({ value }) => value === number).map(({ span }) => span);
                return { block, area, width, numbers, key: keyOf(area, text, numbers) };
            }),
        };
    });
};

// ---------------------------------------------------------------------------------------------
// One header and one footer for the whole file

const PAGE = [
    'pages?', 'pgs?', 'p[áa]ginas?', 'p[áa]gs?', 'seiten?', 'blatt', 'folie', 'sheet', 'slide', 'sid[ae]', 'side', 'sivu', 'oldal', 'stron[ay]', 'strana', 'str', 'страница', 'стр', 'сторінка',
    'стор', 'σελίδα', 'σελ', 'sayfa', 'trang', 'halaman', 'hal', 'עמוד', 'الصفحة', 'صفحة', 'صفحه', 'صفحہ', 'पृष्ठ', 'पेज', 'পৃষ্ঠা', 'பக்கம்', 'పేజీ', 'ಪುಟ', 'പേജ്', 'પૃષ્ઠ', 'ਪੰਨਾ', 'หน้า',
].join('|');
/** The word for a page before a number, such as "Page 3", "Page No. 3", "S. 3" and "P3". */
const PAGE_BEFORE = new RegExp(`(?:(?<![\\p{L}\\p{M}])(?:(?:${PAGE})(?![\\p{L}\\p{M}])\\.?|[ps]\\.)(?:\\s*(?:no|nr|n[°º]|#)\\.?)?|第|頁|页|^\\s*p)\\s*[.:#-]?\\s*$`, 'iu');
const PAGE_BEHIND = new RegExp(`^\\s*(?:页|頁|쪽|페이지|ページ|\\.?\\s*(?:${PAGE})\\s*$)`, 'iu');
/** "of 40" behind a page number. A year there belongs to the number of a document, such as 17/2024. */
const TOTAL = /^\s*(?:(?:of|von|de|di|do|da|sur|van|av|af|z|ze|od|из|із|από|trên|dari|su|ng|מתוך|من)\s+|[/(]\s*|共\s*)(?!(?:19|20)\d\d(?!\d))(\d+)\)?(?:\s*[页頁])?/iu;
/** What makes a number a part of a code, such as INV-301 or 2.5, or the number of something, such as No. 31. */
const CODE_BEFORE = /(?:[\p{L}\d][-/.]?|#|(?<!\p{L})n\.?[ro°º]\.?\s*)$/iu;
const CODE_BEHIND = /^(?:[-/.]?\d|\p{L})/u;
const CONTENT = /[\p{L}\d#]/u;
const SIGNS_BEFORE = /^[\s|·•,;:)\]–—-]*/;
const SIGNS_BEHIND = /[\s|·•,;:([–—-]*$/;

/** How clear it is that a number that counts on is the page number. */
const CLEAR = { amongWords: 0, withTotal: 1, setApart: 2, pageWord: 3 };

/** The parts of a line that are left without some others, and without the signs that stood between them. */
const without = (plain: string, cuts: Span[]): Span[] => {
    const pieces = [...cuts, [plain.length, plain.length]].map(([to], index): Span => [cuts[index - 1]?.[1] ?? 0, to]).filter((piece) => CONTENT.test(plain.slice(...piece)));
    return pieces.map(([from, to], index) => {
        const piece = plain.slice(from, to);
        return [from + (index === 0 ? SIGNS_BEFORE.exec(piece)![0].length : 0), to - SIGNS_BEHIND.exec(piece)![0].length];
    });
};

/** The numbers of a line with what stands around them. */
const numbersOf = ({ plain, numbers }: ReadLine) => numbers.map(({ at, value, from, span, part, size, alone }) => {
    const [before, behind] = [plain.slice(part[0], from), plain.slice(span[1], part[1])];
    const word = PAGE_BEFORE.exec(before);
    const wordBehind = PAGE_BEHIND.exec(behind)?.[0] ?? '';
    const total = TOTAL.exec(behind.slice(wordBehind.length));
    const hasTotal = total !== null && Number(total[1]) >= value;
    const own = plain.slice(...part);
    /** The number with what belongs to it, such as "Page 3 of 12" or "- 3 -". */
    const phrase: Span = alone ? [part[1] - own.trimStart().length, part[0] + own.trimEnd().length]
        : [part[0] + (word?.index ?? before.length), span[1] + wordBehind.length + (hasTotal ? total[0].length : 0)];
    return {
        at, value, span, size, phrase,
        clear: word || wordBehind ? CLEAR.pageWord : alone ? CLEAR.setApart : hasTotal ? CLEAR.withTotal : CLEAR.amongWords,
        bare: without(plain, [phrase]).length === 0,
        code: CODE_BEFORE.test(before) || CODE_BEHIND.test(behind),
    };
});

/** On which pages a line is common: on most of them, or on every other one as in a book. */
const commonSides = (odd: boolean[]) => {
    const all = odd.filter(Boolean).length;
    return (on: Set<number>) => {
        const onOdd = [...on].filter((index) => odd[index]).length;
        const onEven = on.size - onOdd;
        const most = { odd: all === 0 || onOdd * 2 > all, even: all === odd.length || onEven * 2 > odd.length - all };
        if (most.odd && most.even) return most;
        return on.size > 2 && ((most.odd && onEven === 0) || (most.even && onOdd === 0)) ? most : null;
    };
};

interface EdgeLine extends ReadLine {
    /** It stands at the edge of too few pages to be a header for sure, so it is still a part of the text. */
    loose: boolean;
}

type LineNumber = ReturnType<typeof numbersOf>[number];

interface Found extends LineNumber {
    line: EdgeLine;
    page: number;
    large: boolean;
    /** How far the number is ahead of the place of the page in the file: 1 when they agree. */
    ahead: number;
    /** Left and right pages have different lines around it, as in a book or a journal. */
    differs: boolean;
}

/**
 * Finds the numbers that count the pages, and which of them is the page number. `isLarge` tells the type of headings,
 * which is much larger than the text.
 */
const findPageNumbers = (pages: PageContent[], edges: EdgeLine[][], isLarge: (area: Area, size: number) => boolean) => {
    const isLeft = pages.map((page) => page.pageIndex % 2 !== 0);
    const sidesOf = commonSides(isLeft);
    const groups = new Map<string, Found[]>();
    /** The pages and lines that have a number so far ahead at the same height. */
    const heights = new Map<string, { on: Set<number>; shapes: Set<string> }>();
    const heightOf = ({ line, ahead }: Found) => `${line.area}|${Math.round(line.block.box.top)}|${ahead}`;
    edges.forEach((lines, page) => lines.forEach((line) => numbersOf(line).forEach((number) => {
        const found: Found = { ...number, line, page, large: isLarge(line.area, number.size), ahead: number.value - pages[page].pageIndex, differs: false };
        const key = `${line.area}|${line.shape}|${number.at}`;
        groups.set(key, [...(groups.get(key) ?? []), found]);
        const height = heights.get(heightOf(found)) ?? { on: new Set(), shapes: new Set() };
        height.on.add(page);
        height.shapes.add(line.shape);
        heights.set(heightOf(found), height);
    })));

    /** Those of one line and its likes on other pages that count the pages. */
    const countingIn = (group: Found[]): Found[] => {
        const byPage = new Map<number, Found[]>();
        for (const found of group) byPage.set(found.page, [...(byPage.get(found.page) ?? []), found]);
        const on = [...byPage.keys()];
        const counting = new Set<Found>();
        let repeats = false;
        on.slice(1).forEach((page, index) => byPage.get(page)!.forEach((found) => byPage.get(on[index])!.forEach((other) => {
            if (found.ahead === other.ahead) counting.add(found).add(other);
            repeats ||= found.value === other.value;
        })));

        const [{ line, large, clear, bare, code }] = group;
        const { value } = group[group.length - 1];
        const above = group.every(({ ahead }) => ahead > 1);
        const differs = group.every(({ page }) => isLeft[page] === isLeft[group[0].page]) || group.some((found) => heights.get(heightOf(found))!.shapes.size > 1);
        group.forEach((found) => { found.differs = differs; });

        // "Day 2" or the year 2024 in large type is a heading.
        if (large && clear < CLEAR.pageWord && (!bare || above)) return [];
        // Up to its place in the file, a number that counts on is the page number whatever stands around it. Above that,
        // it can also be the number of a document such as "Invoice 1001", which looks alike on left and right pages.
        if (above && clear === CLEAR.amongWords && code) return [];
        if (above && !differs) {
            const year = value >= 1900 && value < 2100;
            if (clear === CLEAR.amongWords && (line.area === 'header' || value >= 1000)) return [];
            if (clear === CLEAR.setApart && (bare ? year && line.area === 'header' : value >= 1000)) return [];
        }
        if (line.loose) {
            // The title of a chapter is on few pages, but its number goes on at the same height through the whole file.
            const { lines, size } = line.block;
            return lines.some(({ baseline }) => Math.abs(baseline - lines[0].baseline) > size * 0.5) ? [] : group.filter((found) => {
                const { on: pagesAt } = heights.get(heightOf(found))!;
                const enough = pages.length > 3 ? clear >= CLEAR.setApart || pagesAt.size >= 10 : clear === CLEAR.pageWord && pagesAt.size > 1;
                return enough && sidesOf(pagesAt) !== null;
            });
        }
        const pagesWith = new Set([...counting].map(({ page }) => page)).size;
        if (pagesWith < on.length * (clear === CLEAR.amongWords ? 2 / 3 : 1 / 2) || (clear === CLEAR.amongWords && repeats)) return [];
        // In joined files, the numbers begin again.
        return group.filter((found) => counting.has(found) || (found.ahead <= 1 && byPage.get(found.page)!.length === 1));
    };

    const counting = [...groups.values()].map(countingIn).filter((group) => group.length > 0);
    const rank = ([{ line, large, clear, ahead }]: Found[]) => [large ? 0 : 1, clear > CLEAR.amongWords ? 1 : 0, clear > CLEAR.amongWords && ahead <= 1 ? 1 : 0, clear, line.area === 'footer' ? 1 : 0];
    counting.sort((a, b) => {
        const [ranks, others] = [rank(a), rank(b)];
        const at = ranks.findIndex((value, index) => value !== others[index]);
        return at < 0 ? b.length - a.length : others[at] - ranks[at];
    });
    const numbers = new Map<number, Found>();
    for (const found of counting.flat()) if (!numbers.has(found.page)) numbers.set(found.page, found);
    // The first page often has its number at the bottom and the others at the top. In a letter, maybe only the second page has one.
    const known = new Set(counting.flat().map(({ ahead }) => ahead));
    const single = [...groups.values()].flat().filter(({ page, line, large, bare, clear, ahead }) => !numbers.has(page) && !line.loose && !large && bare && clear >= CLEAR.setApart && (known.has(ahead) || (pages.length < 3 && ahead === 1)));
    for (const found of single) numbers.set(found.page, found);

    const byLine = new Map<ReadLine, Found[]>();
    for (const found of [...counting.flat(), ...single]) byLine.set(found.line, [...(byLine.get(found.line) ?? []), found]);
    return {
        numbers, byLine,
        /** It is on most pages or on every other one. */
        isSteady: (found: Found) => sidesOf(heights.get(heightOf(found))!.on) !== null || sidesOf(new Set(groups.get(`${found.line.area}|${found.line.shape}|${found.at}`)!.map(({ page }) => page))) !== null,
    };
};

/** The block with only some parts of its text. */
const partOf = (block: ParagraphBlock, parts: Span[]): ParagraphBlock => {
    let end = 0;
    const runs = joinRuns(block.runs).flatMap(({ text, run }) => {
        const begin = end;
        end += text.length;
        const cuts = parts.map((part) => part.map((at) => Math.min(text.length, Math.max(0, at - begin)))).filter(([from, to]) => to > from);
        const kept = cuts.map(([from, to]) => text.slice(from, to)).join('');
        if (!kept.trim()) return [];
        const letter = (run.right - run.left) / text.length;
        return [{ ...run, text: kept, left: run.left + (letter * cuts[0][0]), right: run.left + (letter * cuts[cuts.length - 1][1]) }];
    });
    return { ...block, runs: runs.map((run, index) => (index === 0 ? { ...run, text: run.text.trimStart() } : run)) };
};

/** The size that most of the text has. */
const textSize = (pages: PageContent[]): number => {
    const runs = pages.flatMap(blocksOf).flatMap((block) => (block.kind === 'paragraph' ? block.runs : block.kind === 'table' ? block.rows.flat().flatMap((cell) => cell?.runs ?? []) : []))
        .sort((a, b) => a.style.size - b.style.size);
    let half = runs.reduce((sum, run) => sum + run.text.length, 0) / 2;
    return runs.find((run) => (half -= run.text.length) <= 0)?.style.size ?? Infinity;
};

interface FlowLine extends RunningLine {
    source: ParagraphBlock;
    large: boolean;
    loose: boolean;
    /** The line without its page number, for the text. */
    rest: ParagraphBlock;
    words: string;
    /** Nothing but the page number, for pages that have no words in common. */
    bare: RunningLine | null;
}

const readFlow = (pages: PageContent[], size: number): { running: FlowLine[][]; numbers: (number | undefined)[] } => {
    const isLarge = (area: Area, own: number) => area === 'header' && own > size * 1.3;
    const edges = pages.map((page) => {
        const loose = new Set(edgeParagraphs(page));
        const isTop = (block: ParagraphBlock) => block.box.top < page.height / 2;
        const all = { width: page.width, header: [...page.header, ...[...loose].filter(isTop)], footer: [...page.footer, ...[...loose].filter((block) => !isTop(block))] };
        return readLines(all).map((line): EdgeLine => ({ ...line, loose: loose.has(line.source) }));
    });
    const { numbers, byLine, isSteady } = findPageNumbers(pages, edges, isLarge);
    const running = edges.map((lines, page) => lines.flatMap((line): FlowLine[] => {
        const { source, block, area, width, text, plain, loose } = line;
        const number = numbers.get(page);
        const found = [...(byLine.get(line) ?? [])].sort((a, b) => a.at - b.at);
        const isMain = number !== undefined && found.includes(number);
        // "Day 2" and "Exercise 2" say what is on the page, also when the number is that of the page.
        const others = isMain ? found : found.filter(({ large, clear, differs }) => !large && (clear > CLEAR.amongWords || differs));
        const own = others.filter(({ value }) => value === number?.value);
        // "Continued on page 3" makes no sense in text that runs on.
        if (!isMain && others.some(({ value, clear }) => clear === CLEAR.pageWord && value === number!.value + 1)) return [];
        // A second number that counts the pages is left out, but not when the line would then lack the number of its document.
        const cuts = own.length > 0 ? own : others.filter((other) => (other.bare || other.clear !== CLEAR.setApart || other.differs) && isSteady(other));
        const rest = cuts.length > 0 ? partOf(block, without(plain, cuts.map(({ phrase }) => phrase))) : block;
        const shared = { source, large: isLarge(area, block.size), loose, area, width, rest, words: textOfRuns(rest.runs) };
        if (own.length === 0) return shared.words ? [{ ...shared, block: rest, numbers: [], key: keyOf(area, shared.words, []), bare: null }] : [];

        const whole: RunningLine = { block, area, width, numbers: own.map(({ span }) => span), key: keyOf(area, text, found.map(({ span }) => span)) };
        if (!shared.words) return [{ ...shared, ...whole, bare: whole }];
        const [{ phrase: [from, to], span }] = own;
        const alone = partOf(block, [[from, to]]);
        const middle = (alone.runs[0].left + alone.runs[alone.runs.length - 1].right) / 2 / width;
        const align = middle < 1 / 3 ? 'left' : middle > 2 / 3 ? 'right' : 'center';
        const spans: Span[] = [[span[0] - from, span[1] - from]];
        return [{
            ...shared, ...whole,
            // It stands at the edge of the text, so its paragraph needs no indent.
            bare: { block: { ...alone, align, box: { ...block.box, left: 0, right: 0 } }, area, width, numbers: spans, key: `${align}|${keyOf(area, text.slice(from, to), spans)}` },
        }];
    }));
    return { running, numbers: pages.map((_, index) => numbers.get(index)?.value) };
};

export interface SectionLines {
    /** On every page, or on odd pages when there are other lines for even ones. */
    main: RunningLine[];
    even?: RunningLine[];
    first?: RunningLine[];
}

const wordsOf = (text: string): string => text.toLowerCase().match(/[\p{L}\p{M}\d]+/gu)?.join(' ') ?? '';

/**
 * Running text has no fixed pages, so one header has to do for the whole file: the lines on most pages, or on every
 * other page as in a book. Other lines go into the text of their page, so that nothing gets lost.
 */
export const shareRunningText = (pages: PageContent[]): { lines: SectionLines; start: number; blocks: LayoutBlock[][] } => {
    const size = textSize(pages);
    const { running, numbers } = readFlow(pages, size);
    const places = pages.map((page) => page.pageIndex - pages[0].pageIndex);
    const numbered = numbers.findIndex((number) => number !== undefined);
    const counted = numbered < 0 ? 1 : numbers[numbered]! - places[numbered];
    // Word does not count below zero. Odd pages have to stay odd.
    const start = counted < 0 ? Math.abs(counted % 2) : counted;
    const odd = places.map((place) => (start + place) % 2 !== 0);

    const collect = (linesOf: (line: FlowLine) => RunningLine | null) => {
        const found = new Map<string, { line: RunningLine; on: Set<number>; large: boolean }>();
        running.forEach((lines, index) => lines.forEach((source) => {
            const line = linesOf(source);
            if (!line) return;
            const entry = found.get(line.key) ?? { line, on: new Set(), large: source.large };
            entry.on.add(index);
            found.set(line.key, entry);
        }));
        return [...found.values()];
    };
    const sidesOf = commonSides(odd);
    const shared = collect((line) => (line.loose && line.numbers.length === 0 ? null : line)).flatMap(({ line, on, large }) => {
        const sides = sidesOf(on);
        // Large type is a heading, which belongs to its page unless all pages have it.
        return sides && (!large || (sides.odd && sides.even)) ? [{ line, ...sides }] : [];
    });

    // Pages without a common line still get their number, also when some of them went without one.
    const bare = collect((line) => line.bare);
    const [oddNumber, evenNumber] = [true, false].map((isOdd) => {
        if (shared.some((entry) => (isOdd ? entry.odd : entry.even) && entry.line.numbers.length > 0)) return null;
        const here = (on: Set<number>) => [...on].filter((index) => odd[index] === isOdd).length;
        return bare.filter(({ on }) => here(on) > 0).sort((a, b) => here(b.on) - here(a.on) || b.on.size - a.on.size)[0]?.line;
    });
    // Null stands for a side that has its number already, undefined for one without any.
    if (oddNumber) shared.push({ line: oddNumber, odd: true, even: evenNumber === undefined || evenNumber === oddNumber });
    if (evenNumber && evenNumber !== oddNumber) shared.push({ line: evenNumber, odd: oddNumber === undefined, even: true });

    const kept = new Set(shared.map(({ line }) => line.key));
    const side = (isOdd: boolean) => shared.filter((entry) => (isOdd ? entry.odd : entry.even)).map(({ line }) => line)
        .sort((a, b) => a.block.box.top - b.block.box.top || a.block.box.left - b.block.box.left);
    const first = running[0].flatMap((line) => (kept.has(line.key) ? [line] : line.bare ?? []));

    /** The pages that have a line with these words, and how high it stands there. */
    const linesWith = new Map<string, { on: number; top: number }[]>();
    running.forEach((lines, on) => lines.forEach(({ words, source }) => linesWith.set(wordsOf(words), [...(linesWith.get(wordsOf(words)) ?? []), { on, top: source.box.top }])));
    /** What the last left and the last right page with a header or footer had there. */
    const before = new Map<string, string[]>();
    /** The headings in the text of each page. */
    const headings = pages.map((page, index) => blocksOf(page)
        .map((block) => (block.kind === 'paragraph' && block.heading > 0 && !running[index].some(({ source }) => source === block) ? `${wordsOf(textOfRuns(block.runs))} ` : '')).join(''));
    const allHeadings = ` ${headings.join('')}`;
    const blocks = pages.map((page, index) => {
        const lines = running[index];
        const headingsSoFar = ` ${headings.slice(0, index + 1).join('')}`;
        /** The title of a chapter often stands in the text and in the header of the pages behind it. */
        const isTitle = ({ words, source }: FlowLine) => {
            const title = ` ${wordsOf(words)} `;
            if (!headingsSoFar.includes(title)) return false;
            const near = linesWith.get(wordsOf(words))!.filter(({ on, top }) => on !== index && Math.abs(on - index) < 5 && Math.abs(top - source.box.top) < 3).map(({ on }) => on);
            if (allHeadings.indexOf(title) === allHeadings.lastIndexOf(title)) return near.some((on) => Math.abs(on - index) < 3);
            // "Solution" or "[2 marks]" stands in many places of the text, so at the edge of a page it is one more of them.
            return near.length > 1 && [index, ...near].filter((on) => ` ${headings[on]}`.includes(title)).length < 2;
        };
        const back = new Set((['header', 'footer'] as const).flatMap((area) => {
            const here = lines.filter((line) => line.area === area);
            const own = here.filter((line) => !line.loose || line.numbers.length > 0);
            const known = [true, false].flatMap((isOdd) => before.get(`${area}|${isOdd}`) ?? []);
            if (own.length > 0) before.set(`${area}|${odd[index]}`, own.map(({ words }) => words));
            return here.filter((line) => {
                if (kept.has(line.key) || (line.numbers.length > 0 && !/\p{L}/u.test(line.words))) return false;
                return line.large || (!isTitle(line) && (!own.includes(line) || !known.includes(line.words)));
            });
        }));
        const textOf = (line: FlowLine): LayoutBlock[] => {
            if (!back.has(line)) return [];
            if (line.loose && line.numbers.length === 0) return [line.source];
            return [{ ...line.rest, heading: line.source.heading || (line.area === 'header' && line.block.size > size * LARGER ? 1 : 0) }];
        };
        const atEdge = (area: Area) => lines.filter((line) => line.area === area && !line.loose).flatMap(textOf);
        const loose = new Map<LayoutBlock, FlowLine>(lines.filter((line) => line.loose).map((line) => [line.source, line]));
        return [...atEdge('header'), ...blocksOf(page).flatMap((block) => (loose.has(block) ? textOf(loose.get(block)!) : [block])), ...atEdge('footer')];
    });
    rankHeadings(blocks.flat());
    return {
        start, blocks,
        lines: {
            main: side(true),
            even: shared.some((entry) => entry.odd !== entry.even) ? side(false) : undefined,
            first: side(odd[0]).every((line) => first.some(({ key }) => key === line.key)) ? undefined : first,
        },
    };
};
