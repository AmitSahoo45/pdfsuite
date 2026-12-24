/** Turns printed text into numbers and dates that Excel can calculate with. */

const CURRENCY = '₹$€£¥₩₽฿₫₺₦₱';
const NUMBER = new RegExp(`^(\\(?)\\s*([-−+]?)\\s*([${CURRENCY}]|Rs\\.?|INR|USD|EUR|GBP)?\\s*([-−]?)\\s*(\\d[\\d.,  ’']*)\\s*(%|[${CURRENCY}])?\\s*(\\)?)$`, 'i');

export interface ParsedCell {
    value: number;
    format: string;
}

/** Digits in groups of three, or the Indian way with groups of two before the last. Crores can have any number of digits in front. */
const GROUPED = /^\d{1,3}([., ’'])\d{3}(\1\d{3})*$|^\d{1,2}(,\d{2})+,\d{3}$|^(\d{3,}|\d{1,3}(,\d{3})+)(,\d{2}){2},\d{3}$/;

export type DecimalSign = '.' | ',' | null;

/** The decimal sign that a number shows by itself. 1.234 shows none: the dot can also group thousands. */
const ownSign = (digits: string): DecimalSign => {
    const [dot, comma] = [digits.lastIndexOf('.'), digits.lastIndexOf(',')];
    if (dot >= 0 && comma >= 0) return dot > comma ? '.' : ',';
    if ((dot < 0 && comma < 0) || /^[1-9]\d{0,2}[.,]\d{3}$/.test(digits)) return null;
    const sign = dot >= 0 ? '.' : ',';
    if (digits.split(sign).length === 2) return sign;
    // A sign that comes twice groups thousands, so the other one is left for decimals.
    return !GROUPED.test(digits) ? null : sign === '.' ? ',' : '.';
};

/** 192.168.100.101 looks like thousands in groups. No part of an address is above 255 or has zeros in front, as in 1.200.000.000. */
const isAddress = (digits: string): boolean => /^\d{1,3}(\.[12]\d\d){3}$/.test(digits) && digits.split('.').every((part) => Number(part) < 256);

/** The digits and signs of a printed number, without its currency, minus or percent sign. */
const digitsOf = (text: string): string => NUMBER.exec(text.trim())?.[5].trim() ?? '';

/** 5,6 and 12,13 can be decimal numbers, but also lists of notes or rooms, which count up. This is by how much, or 0. */
const stepOf = (text: string): number => {
    const [, first, second] = /^\(?([1-9]\d?),([1-9]\d?)\)?$/.exec(text.trim()) ?? [];
    return Math.max(0, Number(second) - Number(first)) || 0;
};

const COMMA_AND_THREE = /^[1-9]\d{0,2},\d{3}$/;
const DOT_GROUPS = /^\d{1,3}(\.\d{3}){2,}$/;

/** The one decimal sign that these texts show, or null when they show none or both. */
const signIn = (texts: string[]): DecimalSign => {
    const numbers = texts.filter((text) => parseNumber(text)).map(digitsOf);
    const hasGroups = numbers.some((digits) => DOT_GROUPS.test(digits));
    const signs = new Set(numbers.filter((digits) => !DOT_GROUPS.test(digits)).map(ownSign));
    if (signs.has(',')) return signs.has('.') ? null : ',';
    if (signs.has('.')) return hasGroups ? null : '.';
    // The dots of 1.234.567 group thousands. That says nothing about the comma in 12,500, which must not become 12.5.
    return hasGroups && !numbers.some((digits) => COMMA_AND_THREE.test(digits)) ? ',' : null;
};

/**
 * 1.234 can be two numbers. The others of its column show which it is when one of them has a clear decimal sign.
 * `commas` tells that the comma marks decimals elsewhere in the table for sure.
 */
export const decimalSign = (texts: string[], commas = false): DecimalSign => {
    // The comma cannot mark thousands in 12,500 and decimals in 3,14, and 6.875% has a decimal dot. So next to them that is a list.
    const isList = texts.some((text) => /^[1-9][\d,]*,\d{3}(\.|$)/.test(digitsOf(text)) || /\d\.\d+\s*%/.test(text));
    const sign = signIn(texts.filter((text) => stepOf(text) === 0 || (!isList && stepOf(text) > 5)));
    if (sign || !commas) return sign;
    // 1,000 pieces at 1.250,00 each are one piece. Money has no third decimal, and thousands stand next to smaller numbers such as 950.
    const numbers = texts.map(digitsOf).filter(Boolean);
    return numbers.length > 0 && numbers.every((digits) => COMMA_AND_THREE.test(digits)) && !texts.some((text) => CURRENCY_NAME.test(text)) ? ',' : null;
};

const CURRENCY_NAME = new RegExp(`[${CURRENCY}]|\\b(?:Rs|INR|USD|EUR|GBP)\\b`, 'i');
const MONEY = new RegExp(`[${CURRENCY}a-z]`, 'i');

/**
 * The decimal sign that a table or a file proves for the columns that show none. 5,6 or 1.1 in another column can be
 * notes or chapters. So only numbers count that also group thousands, have two decimals or name a currency, and no lists.
 */
export const provenSign = (texts: string[]): DecimalSign =>
    signIn(texts.filter((text) => (/[.,].*[.,]|[.,]\d\d$/.test(digitsOf(text)) || COMMA_AND_THREE.test(digitsOf(text)) || MONEY.test(text)) && stepOf(text) === 0));

/** Whether these texts have a number such as 1.250,00 or 49,90 €, in which the comma can only mark decimals, and none that speaks against it. */
export const hasDecimalCommas = (texts: string[]): boolean => provenSign(texts) === ',' && texts.some((text) => {
    const digits = digitsOf(text);
    return /^\d{1,3}([. ’'])\d{3}(\1\d{3})*,\d+$/.test(digits) || (/,\d\d$/.test(digits) && MONEY.test(text));
});

/** `column` is the decimal sign that the column shows, `others` the one that the table or the file proves. */
export const parseNumber = (text: string, column: DecimalSign = null, others: DecimalSign = null): ParsedCell | null => {
    const match = NUMBER.exec(text.trim());
    if (!match) return null;
    const [, open, sign, symbol, innerSign, printed, tail, close] = match;
    if (Boolean(open) !== Boolean(close)) return null;
    const digits = printed.trim();
    // An address or a range such as (0,255), unless its column writes amounts that way.
    if (column !== ',' && ((isAddress(digits) && !symbol && !tail) || (open && /^0,\d{3}$/.test(digits)))) return null;
    // Rates such as 6.875% are common, and thousands of percent are not. What the comma of 43,000 means, only its own
    // column can tell: a list of notes or a page from another country would make the amount a thousand times smaller.
    const decimal = ownSign(digits) ?? column ?? (!digits.includes('.') ? null : tail === '%' ? '.' : others);
    if (!decimal && digits.includes('.')) return null;

    const at = decimal ? digits.lastIndexOf(decimal) : -1;
    const whole = at < 0 ? digits : digits.slice(0, at);
    const fraction = at < 0 ? '' : digits.slice(at + 1);
    const grouped = GROUPED.test(whole) && !(decimal && whole.includes(decimal));
    if ((!grouped && !/^\d+$/.test(whole)) || (at >= 0 && !/^\d+$/.test(fraction))) return null;
    const units = whole.replace(/\D/g, '');
    const plain = units + fraction;
    // Account numbers, phone numbers and codes with leading zeros must stay as they are printed.
    if (plain.length > 15 || (/^0\d/.test(units) && !symbol)) return null;
    if (!/[.,]/.test(digits) && plain.length > 9 && !symbol) return null;

    let value = Number(`${units}.${fraction}`);
    if (open || /[-−]/.test(sign + innerSign)) value = -value;
    const zeros = fraction ? `.${'0'.repeat(Math.min(6, fraction.length))}` : '';
    if (tail === '%') return { value: value / 100, format: `0${zeros}%` };
    const number = `${grouped || symbol ? '#,##0' : '0'}${zeros}`;
    if (symbol) return { value, format: `"${symbol}"${/[a-z]/i.test(symbol) ? ' ' : ''}${number}` };
    if (tail) return { value, format: `${number} "${tail}"` };
    return { value, format: number };
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NUMERIC_DATE = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})$/;

export type DateOrder = 'day-first' | 'month-first' | null;

/** 03/04/2026 can be two dates. A column shows which it is when one of its days is above 12. */
export const dateOrder = (texts: string[]): DateOrder => {
    const parts = texts.map((text) => NUMERIC_DATE.exec(text.trim())).filter((match): match is RegExpExecArray => Boolean(match));
    const first = parts.some((match) => Number(match[1]) > 12);
    const second = parts.some((match) => Number(match[3]) > 12);
    return first === second ? null : first ? 'day-first' : 'month-first';
};

const serial = (year: number, month: number, day: number): number | null => {
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || year < 1901 || year > 2200) return null;
    return (date.getTime() / 86_400_000) + 25_569;
};

export const parseDate = (text: string, order: DateOrder): ParsedCell | null => {
    const trimmed = text.trim();
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (iso) {
        const value = serial(Number(iso[1]), Number(iso[2]), Number(iso[3]));
        return value === null ? null : { value, format: 'yyyy-mm-dd' };
    }
    const named = /^(\d{1,2})[ -]([A-Za-z]{3,9})\.?,?[ -](\d{4})$/.exec(trimmed);
    if (named) {
        const month = MONTHS.indexOf(named[2].slice(0, 3).toLowerCase()) + 1;
        const value = month > 0 ? serial(Number(named[3]), month, Number(named[1])) : null;
        return value === null ? null : { value, format: 'd mmm yyyy' };
    }
    const numeric = NUMERIC_DATE.exec(trimmed);
    if (!numeric || !order) return null;
    const year = numeric[4].length === 2 ? 2000 + Number(numeric[4]) : Number(numeric[4]);
    const [day, month] = order === 'day-first' ? [Number(numeric[1]), Number(numeric[3])] : [Number(numeric[3]), Number(numeric[1])];
    const value = serial(year, month, day);
    const separator = numeric[2] === '/' ? '\\/' : numeric[2];
    return value === null ? null : { value, format: (order === 'day-first' ? ['dd', 'mm', 'yyyy'] : ['mm', 'dd', 'yyyy']).join(separator) };
};
