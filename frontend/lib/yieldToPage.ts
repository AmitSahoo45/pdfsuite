/** Lets the browser paint and answer clicks before the work goes on. A timer would do it once a second in a tab that is not in front. */
export const yieldToPage = (goOn: () => void): void => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
        port1.close();
        goOn();
    };
    port2.postMessage(null);
};
