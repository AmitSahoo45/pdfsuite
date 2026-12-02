'use client';

import { useEffect, useRef } from 'react';

interface EditPageStripProps {
    pageCount: number;
    currentPageIndex: number;
    thumbnails: Record<number, string>;
    onSelectPage: (index: number) => void;
    onRequestThumbnail: (index: number) => void;
}

const EditPageStrip: React.FC<EditPageStripProps> = ({
    pageCount,
    currentPageIndex,
    thumbnails,
    onSelectPage,
    onRequestThumbnail,
}) => {
    const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

    useEffect(() => {
        const nodes = itemRefs.current.filter((node): node is HTMLButtonElement => Boolean(node));
        if (nodes.length === 0 || typeof IntersectionObserver === 'undefined')
            return;

        const observer = new IntersectionObserver((entries) => {
            for (const entry of entries) {
                if (!entry.isIntersecting)
                    continue;
                const index = Number((entry.target as HTMLElement).dataset.pageIndex);
                if (Number.isFinite(index))
                    onRequestThumbnail(index);
            }
        }, { root: null, rootMargin: '80px', threshold: 0.1 });

        nodes.forEach((node) => observer.observe(node));
        return () => observer.disconnect();
    }, [pageCount, onRequestThumbnail]);

    return (
        <aside className="flex max-h-[40vh] w-full shrink-0 gap-2 overflow-x-auto border-b bg-stone-50 p-2 lg:max-h-none lg:w-28 lg:flex-col lg:overflow-y-auto lg:border-b-0 lg:border-r">
            {Array.from({ length: pageCount }, (_, index) => {
                const active = index === currentPageIndex;
                return (
                    <button
                        key={index}
                        type="button"
                        data-page-index={index}
                        ref={(node) => {
                            itemRefs.current[index] = node;
                        }}
                        onClick={() => onSelectPage(index)}
                        className={`flex w-20 shrink-0 flex-col items-center gap-1 rounded-md border p-1 text-[10px] ${active ? 'border-red-400 bg-white ring-1 ring-red-200' : 'border-transparent bg-white/70 hover:border-gray-200'}`}
                    >
                        {thumbnails[index] ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={thumbnails[index]} alt="" className="h-24 w-full rounded-sm object-contain bg-white" />
                        ) : (
                            <div className="flex h-24 w-full items-center justify-center rounded-sm bg-white text-gray-300">
                                {index + 1}
                            </div>
                        )}
                        <span className="text-gray-500">{index + 1}</span>
                    </button>
                );
            })}
        </aside>
    );
};

export default EditPageStrip;
