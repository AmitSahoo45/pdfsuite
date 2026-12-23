/** Turns printed text into numbers and dates that Excel can calculate with. */

const CURRENCY = '₹$€£¥₩₽฿₫₺₦₱';
const NUMBER = new RegExp(`^(\\(?)\\s*([-−+]?)\\s*([${CURRENCY}]|Rs\\.?|INR|USD|EUR|GBP)?\\s*([-−]?)\\s*(\\d[\\d.,  ’']*)\\s*(%|[${CURRENCY}])?\\s*(\\)?)$`, 'i');

export interface ParsedCell {
    value: number;
    format: string;
}

export const parseNumber = (text: string): ParsedCell | null => {
    const match = NUMBER.exec(text.trim());
    if (!match) return null;
    const [, open, sign, symbol, innerSign, digits, tail, close] = match;
    if (Boolean(open) !== Boolean(close)) return null;
    let body = digits.replace(/[  ’']/g, '');
    if (/[.,]$/.test(body)) return null;

    // The last separator is the decimal sign, unless it only groups thousands.
    const dot = body.lastIndexOf('.');
    const comma = body.lastIndexOf(',');
    let decimals = 0;
    if (dot >= 0 && comma >= 0) {
        const decimal = dot > comma ? '.' : ',';
        decimals = body.length - Math.max(dot, comma) - 1;
        body = body.split(decimal === '.' ? ',' : '.').join('').replace(decimal, '.');
    } else if (comma >= 0) {
        const groups = body.split(',');
        const grouped = groups.slice(1).every((group, index) => group.length === 3 || (group.length === 2 && index < groups.length - 2)) && groups[groups.length - 1].length === 3;
        if (!grouped && groups.length > 2) return null;
        decimals = grouped ? 0 : groups[1].length;
        body = grouped ? groups.join('') : body.replace(',', '.');
    } else if (dot >= 0) {
        const groups = body.split('.');
        if (groups.length > 2) {
            if (!groups.slice(1).every((group) => group.length === 3)) return null;
            body = groups.join('');
        } else {
            decimals = groups[1].length;
        }
    }
    const plain = body.replace('.', '');
    // Account numbers, phone numbers and codes with leading zeros must stay as they are printed.
    if (plain.length > 15 || (/^0\d/.test(body) && !symbol)) return null;
    if (!/[.,]/.test(digits) && plain.length > 9 && !symbol) return null;

    let value = Number(body);
    if (!Number.isFinite(value)) return null;
    if (open || /[-−]/.test(sign + innerSign)) value = -value;
    const zeros = decimals > 0 ? `.${'0'.repeat(Math.min(6, decimals))}` : '';
    if (tail === '%') return { value: value / 100, format: `0${zeros}%` };
    const grouped = /[.,  ’'].*\d{3}/.test(digits) && Math.abs(value) >= 1000;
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
