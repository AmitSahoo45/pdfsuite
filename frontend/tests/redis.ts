import { LuaFactory } from 'wasmoon';

/** What the store does for one command. A list has `false` where the store has nothing. */
type Command = (name: string, ...values: string[]) => number | (string | false)[];

const lua = await new LuaFactory().createEngine();

/** Runs `EVAL` with these values in a real interpreter, as Redis does. */
export const runScript = (command: Command, [script, count, ...values]: (string | number)[]): number => {
    const texts = values.map(String);
    lua.global.set('redis', { call: command });
    lua.global.set('KEYS', texts.slice(0, Number(count)));
    lua.global.set('ARGV', texts.slice(Number(count)));
    return lua.doStringSync(String(script)) as number;
};
