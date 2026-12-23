import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod';

import { PublicError } from './requests';

/** The cloud is off until the owner adds a key, because every request costs money. */
export const requireCloud = (): void => {
    if (!process.env.ANTHROPIC_API_KEY) throw new PublicError('The cloud is not set up on this site.', 503);
};

interface Question<Schema extends z.ZodType> {
    instructions: string;
    prompt: string;
    answer: Schema;
    signal: AbortSignal;
}

/** Asks Claude one question and returns the answer in the shape of `answer`. */
export const askClaude = async <Schema extends z.ZodType>({ instructions, prompt, answer, signal }: Question<Schema>): Promise<z.infer<Schema>> => {
    requireCloud();
    const client = new Anthropic();
    const { type, schema } = betaZodOutputFormat(answer);
    const ask = () => client.beta.messages.stream({
        model: process.env.AI_MODEL || 'claude-opus-5-6',
        // Room for the thinking too, and for scripts that need several tokens per letter.
        max_tokens: 32_000,
        system: instructions,
        messages: [{ role: 'user', content: prompt }],
        output_config: { effort: 'low', format: { type, schema } },
        // The safety checks sometimes stop harmless documents, such as medical ones. Then another Claude model answers.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
    }, { signal }).finalMessage();

    let message = await ask();
    if (message.stop_reason === 'schema_enforcement_failed') message = await ask();
    if (message.stop_reason === 'refusal') throw new PublicError('The AI declined to work on this text.', 422);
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
    if (error.status && [400, 401, 403, 404].includes(error.status)) return new PublicError('The cloud of this site does not work right now.', 503);
    return new PublicError('The AI is at its limit right now. Try again later.', 503);
};
