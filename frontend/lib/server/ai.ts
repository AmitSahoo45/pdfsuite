import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { after } from 'next/server';
import type { z } from 'zod';

import { CLOUD_SETTINGS } from '@/constants/cloud';

import { OUT_OF_ORDER, reserve } from './allowance';
import { PublicError } from './requests';

/** Places that https://www.anthropic.com/legal/supported-regions leaves out. The account of the owner can be closed for visitors from there. */
const CLOSED = new Set(['AF', 'BY', 'CN', 'CU', 'HK', 'IR', 'KP', 'MM', 'MO', 'RU', 'SY', 'VE', 'XK', 'YE', 'UA-09', 'UA-14', 'UA-23', 'UA-40', 'UA-43', 'UA-65']);

/** The cloud is off until the owner adds a key and the store that counts what it costs. */
export const requireCloud = ({ headers }: Request): void => {
    if (!CLOUD_SETTINGS.every((name) => process.env[name])) throw new PublicError('The cloud is not set up on this site. Use a browser with its own AI.', 503);
    // Vercel writes these two headers itself.
    const country = headers.get('x-vercel-ip-country') ?? '';
    if (CLOSED.has(country) || CLOSED.has(`${country}-${headers.get('x-vercel-ip-country-region')}`)) throw new PublicError('Claude is not offered in the country you are in. Use a browser with its own AI.', 451);
};

const MODEL = 'claude-haiku-5-5';
/** In billionths of a dollar. A question of more than 100,000 tokens costs five times as much, and so does its answer. A new model needs new prices. */
const priceOf = (input: number, output: number): number => (input * 100 + output * 500) * (input > 100_000 ? 5 : 1);

interface Question<Schema extends z.ZodType> {
    /** Whose share pays. Claude stops when this visitor leaves. */
    request: Request;
    instructions: string;
    prompt: string;
    answer: Schema;
    /** Most it may write, thinking included. A text that asks for a novel gets no novel. */
    maxTokens: number;
    /** Time for the whole answer. Less than the function has, so that the visitor gets a message. */
    seconds: number;
}

const ask = async <Schema extends z.ZodType>({ request, instructions, prompt, answer, maxTokens, seconds }: Question<Schema>): Promise<z.infer<Schema>> => {
    requireCloud(request);
    const late = AbortSignal.timeout(seconds * 1000);
    const signal = AbortSignal.any([request.signal, late]);
    /** How often Claude may have worked on this. More than once when the line broke and the question was sent again. */
    let paid = 0;
    const client = new Anthropic({
        apiKey: process.env.CLAUDE_API_KEY,
        maxRetries: 1,
        fetch: async (...call) => {
            paid += 1;
            const response = await fetch(...call);
            // Turned away, so it costs nothing.
            if (!response.ok) paid -= 1;
            return response;
        },
    });
    const question = { model: MODEL, system: instructions, messages: [{ role: 'user' as const, content: prompt }] };
    const { input_tokens } = await client.messages.countTokens(question, { signal });
    // The count can be a little off, and the shape of the answer is part of the question too.
    const input = Math.ceil(input_tokens * 1.05) + 1000;
    const { visitor, settle } = await reserve(request, priceOf(input, maxTokens));

    paid = 0;
    const started = Date.now();
    const { type, schema } = zodOutputFormat(answer);
    let message: Anthropic.Message | undefined;
    try {
        message = await client.messages.stream({
            ...question, max_tokens: maxTokens, output_config: { effort: 'low', format: { type, schema } },
            // Lets Anthropic tell visitors apart when one of them misuses Claude.
            metadata: { user_id: visitor },
        }, { signal }).finalMessage();
    } catch (error) {
        throw late.aborted && !request.signal.aborted ? new PublicError('The AI took too long for this text. Try again, or split the document first.', 504) : error;
    } finally {
        // Without an answer nobody says what it cost. Claude writes less than one token in a millisecond.
        await settle(paid * (message ? priceOf(message.usage.input_tokens, message.usage.output_tokens) : priceOf(input, Math.min(maxTokens, Date.now() - started))));
    }

    if (message.stop_reason === 'refusal') throw new PublicError('The AI declined to work on this text. Try fewer pages, or a browser with its own AI.', 422);
    const text = message.content.findLast((block) => block.type === 'text')?.text;
    try {
        if (message.stop_reason === 'end_turn' && text) return answer.parse(JSON.parse(text));
    } catch {
        // Not logged: the message would quote the document.
    }
    throw new PublicError('The AI gave no usable answer for this text. Try again.', 502);
};

/** Asks Claude one question and returns the answer in the shape of `answer`. Every request that costs money goes through here. */
export const askClaude = <Schema extends z.ZodType>(question: Question<Schema>): Promise<z.infer<Schema>> => {
    const work = ask(question);
    // The visitor may leave before the end. This keeps the function alive until the real cost is written down.
    after(work.catch(() => { }));
    return work;
};

/** Turns an error of the AI service into words for the visitor. The reason goes to the log, for the owner. */
export const explainCloud = (error: unknown): unknown => {
    // The visitor cancelled or left. Nobody reads this answer, and nothing went wrong.
    if (error instanceof Anthropic.APIUserAbortError) return new PublicError('Stopped.', 499);
    if (!(error instanceof Anthropic.APIError)) return error;
    console.error(error);
    // A wrong key, model or setting, or a limit that the owner set in the Claude Console. Waiting does not help.
    if (error.status && [400, 401, 403, 404].includes(error.status)) return new PublicError(OUT_OF_ORDER, 503);
    return new PublicError('The AI is at its limit right now. Try again later.', 503);
};
