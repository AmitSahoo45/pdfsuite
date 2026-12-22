/** Two files with the same name would overwrite each other in a ZIP or a download folder. */
export const uniqueNames = <Item extends { filename: string }>(outputs: Item[]): Item[] => {
    const taken = new Set<string>();
    return outputs.map((output) => {
        const dot = output.filename.lastIndexOf('.');
        const stem = dot > 0 ? output.filename.slice(0, dot) : output.filename;
        const extension = dot > 0 ? output.filename.slice(dot) : '';
        let filename = output.filename;
        for (let copy = 2; taken.has(filename.toLowerCase()); copy += 1) filename = `${stem} (${copy})${extension}`;
        taken.add(filename.toLowerCase());
        return filename === output.filename ? output : { ...output, filename };
    });
};
