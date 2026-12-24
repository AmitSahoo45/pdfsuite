import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod';

import { PublicError } from './requests';

/** The cloud is off until the owner adds a key, because every request costs money. */
export const requireCloud = (): void => {
    if (!process.env.ANTHROPIC_API_KEY) throw new PublicError('The cloud is not set up on this site. Use a browser with its own AI.', 503);
};

interface Question<Schema extends z.ZodType> {
    instructions: string;
    prompt: string;
    answer: Schema;
    signal: AbortSignal;
    /** Most it may write, thinking included. A text that asks for a novel gets no novel. */
    maxTokens: number;
    /** Time for the whole answer. Less than the function has, so that the visitor gets a message. */
    seconds: number;
}

/** Asks Claude one question and returns the answer in the shape of `answer`. */
export const askClaude = async <Schema extends z.ZodType>({ instructions, prompt, answer, signal, maxTokens, seconds }: Question<Schema>): Promise<z.infer<Schema>> => {
    requireCloud();
    const client = new Anthropic({ maxRetries: 1 });
    const started = Date.now();
    const late = AbortSignal.timeout(seconds * 1000);
    const { type, schema } = betaZodOutputFormat(answer);
    const ask = () => client.beta.messages.stream({
        model: process.env.AI_MODEL || 'claude-opus-5-6',
        max_tokens: maxTokens,
        system: instructions,
        messages: [{ role: 'user', content: prompt }],
        output_config: { effort: 'low', format: { type, schema } },
        // The safety checks sometimes stop harmless documents, such as medical ones. Then another Claude model answers.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
    }, { signal: AbortSignal.any([signal, late]) }).finalMessage().catch((error) => {
        throw late.aborted && !signal.aborted ? new PublicError('The AI took too long for this text. Try again, or split the document first.', 504) : error;
    });

    let message = await ask();
    // The first answer is paid too, so a second one is only worth it when it can still arrive.
    if (message.stop_reason === 'schema_enforcement_failed' && Date.now() - started < seconds * 400) message = await ask();
    if (message.stop_reason === 'refusal') throw new PublicError('The AI declined to work on this text. Try fewer pages, or a browser with its own AI.', 422);
    const text = message.content.findLast((block) => block.type === 'text')?.text;
    try {
        if (message.stop_reason === 'end_turn' && text) return answer.parse(JSON.parse(text));
    } catch {
        // Not logged: the message would quote the document.
    }
    throw new PublicError('The AI gave no usable answer for this text. Try again.', 502);
};

/** Turns an error of the AI service into words for the visitor. The reason goes to the log, for the owner. */
export const explainCloud = (error: unknown): unknown => {
    // The visitor cancelled or left. Nobody reads this answer, and nothing went wrong.
    if (error instanceof Anthropic.APIUserAbortError) return new PublicError('Stopped.', 499);
    if (!(error instanceof Anthropic.APIError)) return error;
    console.error(error);
    // A wrong key, model or setting. Waiting does not help.
    if (error.status && [400, 401, 403, 404].includes(error.status)) return new PublicError('The cloud of this site does not work right now. Try again tomorrow, or use a browser with its own AI.', 503);
    return new PublicError('The AI is at its limit right now. Try again later.', 503);
};
