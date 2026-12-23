/** Runs a few jobs at once, in the order they came, so that many files or long documents do not fill the memory. */
export const createLimit = (most: number) => {
    let running = 0;
    const waiting: (() => void)[] = [];
    return async <T>(job: () => Promise<T>): Promise<T> => {
        if (running >= most) await new Promise<void>((resolve) => { waiting.push(resolve); });
        else running += 1;
        try {
            return await job();
        } finally {
            const next = waiting.shift();
            if (next) next();
            else running -= 1;
        }
    };
};
