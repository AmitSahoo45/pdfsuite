import React from 'react';

import { getOverlayBounds } from '@/lib/editOverlayUtils';
import { TEXT_LINE_HEIGHT, wrapOverlayContent } from '@/lib/editTextWrap';
import type { OverlayObject } from '@/types/editOverlay';

/** One thing drawn over a page, as SVG in page points. */
const OverlayShape: React.FC<{
    overlay: OverlayObject;
    imageUrls: Record<string, string>;
    selected?: boolean;
}> = ({ overlay, imageUrls, selected = false }) => {
    const common = {
        opacity: overlay.opacity,
        transform: overlay.rotation
            ? `rotate(${overlay.rotation} ${getOverlayBounds(overlay).x + (getOverlayBounds(overlay).width / 2)} ${getOverlayBounds(overlay).y + (getOverlayBounds(overlay).height / 2)})`
            : undefined,
    };

    if (overlay.kind === 'text') {
        return (
            <g {...common}>
                <rect
                    x={overlay.x}
                    y={overlay.y}
                    width={overlay.width}
                    height={overlay.height}
                    fill={selected ? 'rgba(31,73,255,0.07)' : 'transparent'}
                    stroke={selected ? '#1f49ff' : 'transparent'}
                />
                <text
                    fill={overlay.color}
                    fontSize={overlay.fontSize}
                    fontWeight={overlay.bold ? 700 : 400}
                    fontFamily="PDFSuite Notes, sans-serif"
                    textAnchor={overlay.align === 'center' ? 'middle' : overlay.align === 'right' ? 'end' : 'start'}
                >
                    {wrapOverlayContent(overlay.content, overlay.width, overlay.fontSize, overlay.bold).map((line, index) => {
                        const x = overlay.align === 'center'
                            ? overlay.x + overlay.width / 2
                            : overlay.align === 'right'
                                ? overlay.x + overlay.width
                                : overlay.x;
                        return (
                            <tspan
                                key={`${overlay.id}-${index}`}
                                x={x}
                                y={overlay.y + overlay.fontSize + (index * overlay.fontSize * TEXT_LINE_HEIGHT)}
                            >
                                {line}
                            </tspan>
                        );
                    })}
                </text>
            </g>
        );
    }

    if (overlay.kind === 'image') {
        const href = imageUrls[overlay.imageId];
        if (!href)
            return null;
        return (
            <image
                href={href}
                x={overlay.x}
                y={overlay.y}
                width={overlay.width}
                height={overlay.height}
                preserveAspectRatio="none"
                opacity={overlay.opacity}
                transform={common.transform}
            />
        );
    }

    if (overlay.kind === 'rect') {
        return (
            <rect
                x={overlay.x}
                y={overlay.y}
                width={overlay.width}
                height={overlay.height}
                fill={overlay.fill || 'none'}
                stroke={overlay.stroke}
                strokeWidth={overlay.strokeWidth}
                {...common}
            />
        );
    }

    if (overlay.kind === 'ellipse') {
        return (
            <ellipse
                cx={overlay.x + overlay.width / 2}
                cy={overlay.y + overlay.height / 2}
                rx={overlay.width / 2}
                ry={overlay.height / 2}
                fill={overlay.fill || 'none'}
                stroke={overlay.stroke}
                strokeWidth={overlay.strokeWidth}
                {...common}
            />
        );
    }

    if (overlay.kind === 'line' || overlay.kind === 'arrow') {
        const { x1, y1, x2, y2 } = overlay;
        // The same head as in the saved file.
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const head = Math.max(10, overlay.strokeWidth * 4);
        const barb = (turn: number) => `${x2 - (Math.cos(angle + turn) * head)} ${y2 - (Math.sin(angle + turn) * head)}`;
        return (
            <path
                d={`M${x1} ${y1}L${x2} ${y2}${overlay.kind === 'arrow' ? `M${barb(-0.4)}L${x2} ${y2}L${barb(0.4)}` : ''}`}
                fill="none"
                stroke={overlay.stroke}
                strokeWidth={overlay.strokeWidth}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={overlay.opacity}
            />
        );
    }

    if (overlay.kind === 'ink') {
        const d = overlay.points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x} ${point.y}`).join(' ');
        return (
            <path
                d={d}
                fill="none"
                stroke={overlay.stroke}
                strokeWidth={overlay.strokeWidth}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={overlay.opacity}
            />
        );
    }

    if (overlay.kind === 'highlight' || overlay.kind === 'whiteout') {
        return (
            <rect
                x={overlay.x}
                y={overlay.y}
                width={overlay.width}
                height={overlay.height}
                fill={overlay.color}
                opacity={overlay.opacity}
                transform={common.transform}
            />
        );
    }

    return null;
};

export default OverlayShape;
