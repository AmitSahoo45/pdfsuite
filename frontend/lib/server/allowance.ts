import { createHmac } from 'node:crypto';
import { isIPv6 } from 'node:net';

import { PublicError, addressOf } from './requests';

/**
 * What the cloud may cost. Before Claude is asked, the highest possible price is taken out of three shares; what was
 * not used is put back afterwards. While the store that counts gives no answer, Claude is not asked.
 */

/** Amounts are billionths of a dollar, because the store adds whole numbers. */
const DOLLAR = 1_000_000_000;
const DAY = 86_400;
/** Of the visitor, the day and the month. A share can also be full for a minute, when many ask at once. The messages leave both open. */
const SHARES = [
    { most: 0.2 * DOLLAR, seconds: DAY, full: 'Your internet connection has reached its daily limit for the cloud. Try again in a few minutes or tomorrow, or use a browser with its own AI.' },
    { most: 0.5 * DOLLAR, seconds: DAY, full: 'The cloud is busy, or has reached its limit for today. Try again in a few minutes or tomorrow, or use a browser with its own AI.' },
    { most: 5 * DOLLAR, seconds: 40 * DAY, full: 'The cloud has reached its limit for this month. Use a browser with its own AI.' },
];

/**
 * Adds an amount to all three counters when it fits into every share. Otherwise it adds nothing and says which share is
 * full. The store runs it in one go, so requests that come at the same moment cannot spend the same money.
 */
const HOLD = `
local held = redis.call('MGET', KEYS[1], KEYS[2], KEYS[3])
for i = 1, 3 do
    if tonumber(held[i] or 0) + tonumber(ARGV[1]) > tonumber(ARGV[i + 1]) then return i end
end
for i = 1, 3 do
    redis.call('INCRBY', KEYS[i], ARGV[1])
    redis.call('EXPIRE', KEYS[i], ARGV[i + 4])
end
return 0`;

export const OUT_OF_ORDER = 'The cloud of this site does not work right now. Try again in a few minutes or tomorrow, or use a browser with its own AI.';

/** Runs commands in Upstash Redis. */
const tell = async (commands: (string | number)[][]): Promise<number[]> => {
    const response = await fetch(`${process.env.KV_REST_API_URL}/pipeline`, {
        method: 'POST', headers: { Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}` }, body: JSON.stringify(commands), signal: AbortSignal.timeout(8000),
    });
    const answers = await response.json() as { result?: number }[];
    const results = Array.isArray(answers) ? answers.map(({ result }) => result).filter(Number.isInteger) : [];
    if (results.length !== commands.length) throw new Error(`The store of the cloud did not count: ${JSON.stringify(answers)}`);
    return results as number[];
};

/** Homes and rented servers get a whole block of IPv6 addresses, so a block counts as one visitor. */
const blockOf = (address: string): string => {
    const old = /:(\d+\.\d+\.\d+\.\d+)$/.exec(address);
    if (old) return old[1];
    if (!isIPv6(address)) return address;
    const [start, end] = address.split('::').map((part) => part.split(':').filter(Boolean));
    const groups = end ? [...start, ...Array<string>(8 - start.length - end.length).fill('0'), ...end] : start;
    return groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(':');
};

/**
 * The same visitor has another name each day. Only someone with both keys could find the address behind it: Anthropic
 * knows one of them, and Upstash the other.
 */
const nameOf = (request: Request, day: string): string =>
    createHmac('sha256', `${process.env.CLAUDE_API_KEY} ${process.env.KV_REST_API_TOKEN}`).update(`${day} ${blockOf(addressOf(request))}`).digest('hex').slice(0, 32);

/** Who was refused less than a minute ago, and why. The free store takes half a million commands a month, and refusals should not use them up. */
const refused = new Map<string, { until: number; reason: string }>();

interface Reserved {
    /** Name of the visitor, for today. */
    visitor: string;
    /** Puts the real cost in the place of what was held back. */
    settle: (cost: number) => Promise<void>;
}

/** Holds back `most` for a request, or refuses it. */
export const reserve = async (request: Request, most: number): Promise<Reserved> => {
    if (most > SHARES[0].most) throw new PublicError('This text is too long for the cloud. Split the document first.', 413);
    const day = new Date().toISOString().slice(0, 10);
    const visitor = nameOf(request, day);
    const names = [`cloud:${day}:${visitor}`, `cloud:${day}`, `cloud:${day.slice(0, 7)}`];
    const before = refused.get(visitor);
    if (before && before.until > Date.now()) throw new PublicError(before.reason, 429);

    const [full] = await tell([['EVAL', HOLD, 3, ...names, most, ...SHARES.map((share) => share.most), ...SHARES.map((share) => share.seconds)]]).catch((error) => {
        console.error(error);
        throw new PublicError(OUT_OF_ORDER, 503);
    });
    // When this fails, the highest price stays counted.
    if (full === 0) return { visitor, settle: (cost) => tell(names.map((name) => ['INCRBY', name, cost - most])).then(() => { }, console.error) };
    const reason = SHARES[full - 1].full;
    if (refused.size > 1000) refused.clear();
    refused.set(visitor, { until: Date.now() + 60_000, reason });
    throw new PublicError(reason, 429);
};
