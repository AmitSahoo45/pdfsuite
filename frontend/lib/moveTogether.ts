/** Moves a group to the place of another item and keeps its order. `id` is the one that is dragged. Over one of the group nothing moves. */
export const moveTogether = <Item extends { id: string }>(items: Item[], group: Set<string>, id: string, over: string): Item[] => {
    if (group.has(over)) return items;
    const forward = items.findIndex((item) => item.id === id) < items.findIndex((item) => item.id === over);
    const rest = items.filter((item) => !group.has(item.id));
    rest.splice(rest.findIndex((item) => item.id === over) + (forward ? 1 : 0), 0, ...items.filter((item) => group.has(item.id)));
    return rest;
};
