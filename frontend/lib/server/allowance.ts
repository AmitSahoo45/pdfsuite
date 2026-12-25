import { createHmac } from 'node:crypto';
import { isIPv6 } from 'node:net';

import { PublicError, addressOf } from './requests';

/**
 * What the cloud may cost. Before Claude is asked, the highest possible price is taken out of three shares; what was
 * not used is put back afterwards. While the store that counts gives no answer, Claude is not asked.
 * A share can also be full for a minute, when many ask at once. The messages leave both open.
 */

/** Amounts are billionths of a dollar, because the store adds whole numbers. */
const DOLLAR = 1_000_000_000;
const SHARES = [
    { most: 5 * DOLLAR, full: 'The cloud has reached its limit for this month. Use a browser with its own AI.' },
    { most: 0.5 * DOLLAR, full: 'The cloud is busy, or has reached its limit for today. Try again in a few minutes or tomorrow, or use a browser with its own AI.' },
    { most: 0.2 * DOLLAR, full: 'Your internet connection has reached its daily limit for the cloud. Try again in a few minutes or tomorrow, or use a browser with its own AI.' },
];
const DAY = 86_400;

export const OUT_OF_ORDER = 'The cloud of this site does not work right now. Try again in a few minutes or tomorrow, or use a browser with its own AI.';

type Command = ['INCRBY' | 'EXPIRE', string, number];

/** Runs all commands in one go, in Upstash Redis. */
const tell = async (commands: Command[]): Promise<number[]> => {
    const response = await fetch(`${process.env.KV_REST_API_URL}/multi-exec`, {
        method: 'POST', headers: { Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}` }, body: JSON.stringify(commands), signal: AbortSignal.timeout(3000),
    });
    const answers = await response.json() as { result?: number }[];
    const totals = Array.isArray(answers) ? answers.map(({ result }) => result).filter(Number.isInteger) : [];
    if (totals.length !== commands.length) throw new Error(`The store of the cloud did not count: ${JSON.stringify(answers)}`);
    return totals as number[];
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

/** Which shares ran out less than a minute ago. The free store takes half a million commands a month, and refusals should not use them up. */
const full = new Map<string, number>();

interface Reserved {
    /** Name of the visitor, for today. */
    visitor: string;
    /** Puts the real cost in the place of what was held back. */
    settle: (cost: number) => Promise<void>;
}

/** Holds back `most` for a request, or refuses it. */
export const reserve = async (request: Request, most: number): Promise<Reserved> => {
    if (most > SHARES[2].most) throw new PublicError('This text is too long for the cloud. Split the document first.', 413);
    const day = new Date().toISOString().slice(0, 10);
    const visitor = nameOf(request, day);
    const names = [`cloud:${day.slice(0, 7)}`, `cloud:${day}`, `cloud:${day}:${visitor}`];
    const known = names.findIndex((name) => (full.get(name) ?? 0) > Date.now());
    if (known !== -1) throw new PublicError(SHARES[known].full, 429);

    const add = (amount: number) => names.map((name): Command => ['INCRBY', name, amount]);
    const totals = await tell([...add(most), ['EXPIRE', names[0], 40 * DAY], ['EXPIRE', names[1], DAY], ['EXPIRE', names[2], DAY]]).catch((error) => {
        console.error(error);
        throw new PublicError(OUT_OF_ORDER, 503);
    });
    // When this fails, the highest price stays counted.
    const settle = (cost: number) => tell(add(cost - most)).then(() => { }, console.error);
    const over = SHARES.findIndex((share, index) => totals[index] > share.most);
    if (over === -1) return { visitor, settle };
    await settle(0);
    if (full.size > 1000) full.clear();
    full.set(names[over], Date.now() + 60_000);
    throw new PublicError(SHARES[over].full, 429);
};
