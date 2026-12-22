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
                    {wrapOverlayContent(overlay.content || 'Text', overlay.width, overlay.fontSize, overlay.bold).map((line, index) => {
                        const x = overlay.align === 'center'
                            ? overlay.x + overlay.width / 2
                            : overlay.align === 'right'
                                ? overlay.x + overlay.width - 4
                                : overlay.x + 4;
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
        const markerId = `arrow-${overlay.id}`;
        return (
            <g opacity={overlay.opacity}>
                {overlay.kind === 'arrow' && (
                    <defs>
                        <marker id={markerId} markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
                            <polygon points="0 0, 8 3, 0 6" fill={overlay.stroke} />
                        </marker>
                    </defs>
                )}
                <line
                    x1={overlay.x1}
                    y1={overlay.y1}
                    x2={overlay.x2}
                    y2={overlay.y2}
                    stroke={overlay.stroke}
                    strokeWidth={overlay.strokeWidth}
                    strokeLinecap="round"
                    markerEnd={overlay.kind === 'arrow' ? `url(#${markerId})` : undefined}
                />
            </g>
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
