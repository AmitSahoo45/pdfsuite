'use client';

import React from 'react';

import type {
    ImageFitMode,
    ImagePageMargin,
    ImagePageOrientation,
    ImagePageSize,
} from '@/types/imageToPdf';

interface ImageToPdfSidebarProps {
    pageSize: ImagePageSize;
    onPageSizeChange: (value: ImagePageSize) => void;
    orientation: ImagePageOrientation;
    onOrientationChange: (value: ImagePageOrientation) => void;
    margin: ImagePageMargin;
    onMarginChange: (value: ImagePageMargin) => void;
    fitMode: ImageFitMode;
    onFitModeChange: (value: ImageFitMode) => void;
    mergeIntoSinglePdf: boolean;
    onMergeIntoSinglePdfChange: (value: boolean) => void;
}

const PAGE_SIZE_OPTIONS: Array<{ value: ImagePageSize; label: string; hint: string }> = [
    { value: 'a4', label: 'A4', hint: '210 × 297 mm' },
    { value: 'letter', label: 'US Letter', hint: '8.5 × 11 in' },
    { value: 'legal', label: 'US Legal', hint: '8.5 × 14 in' },
    { value: 'fit', label: 'Fit to image', hint: 'Matches image aspect' },
];

const ORIENTATION_OPTIONS: Array<{ value: ImagePageOrientation; label: string }> = [
    { value: 'auto', label: 'Auto' },
    { value: 'portrait', label: 'Portrait' },
    { value: 'landscape', label: 'Landscape' },
];

const MARGIN_OPTIONS: Array<{ value: ImagePageMargin; label: string; hint: string }> = [
    { value: 'none', label: 'None', hint: '0 pt' },
    { value: 'small', label: 'Small', hint: '20 pt' },
    { value: 'big', label: 'Big', hint: '48 pt' },
];

const FIT_MODE_OPTIONS: Array<{ value: ImageFitMode; label: string; hint: string }> = [
    { value: 'contain', label: 'Fit inside page', hint: 'Shows the full image' },
    { value: 'cover', label: 'Fill page', hint: 'Crops edges to fill' },
];

const ImageToPdfSidebar: React.FC<ImageToPdfSidebarProps> = ({
    pageSize,
    onPageSizeChange,
    orientation,
    onOrientationChange,
    margin,
    onMarginChange,
    fitMode,
    onFitModeChange,
    mergeIntoSinglePdf,
    onMergeIntoSinglePdfChange,
}) => {
    const isFitPageSize = pageSize === 'fit';

    return (
        <div className="space-y-5">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-gray-500">
                PDF options
            </h3>

            <div className="space-y-2">
                <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
                    Page size
                </p>
                <div className="grid grid-cols-2 gap-2">
                    {PAGE_SIZE_OPTIONS.map((option) => {
                        const active = pageSize === option.value;
                        return (
                            <button
                                key={option.value}
                                type="button"
                                onClick={() => onPageSizeChange(option.value)}
                                className={`rounded-lg border p-2.5 text-left transition ${active
                                    ? 'border-red-300 bg-red-50/70 text-red-700'
                                    : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                                    }`}
                            >
                                <p className="text-sm font-medium">{option.label}</p>
                                <p className="text-[11px] text-gray-500">{option.hint}</p>
                            </button>
                        );
                    })}
                </div>
            </div>

            <div className="space-y-2">
                <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
                    Orientation
                </p>
                <div className="grid grid-cols-3 gap-2">
                    {ORIENTATION_OPTIONS.map((option) => {
                        const active = orientation === option.value;
                        return (
                            <button
                                key={option.value}
                                type="button"
                                disabled={isFitPageSize}
                                onClick={() => onOrientationChange(option.value)}
                                className={`rounded-lg border px-2 py-2 text-center text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-45 ${active && !isFitPageSize
                                    ? 'border-red-300 bg-red-50/70 text-red-700'
                                    : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                                    }`}
                            >
                                {option.label}
                            </button>
                        );
                    })}
                </div>
                {isFitPageSize && (
                    <p className="text-xs text-gray-400">
                        Page size follows each image&apos;s dimensions automatically.
                    </p>
                )}
            </div>

            <div className="space-y-2">
                <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
                    Margins
                </p>
                <div className="grid grid-cols-3 gap-2">
                    {MARGIN_OPTIONS.map((option) => {
                        const active = margin === option.value;
                        return (
                            <button
                                key={option.value}
                                type="button"
                                onClick={() => onMarginChange(option.value)}
                                className={`rounded-lg border p-2 text-center transition ${active
                                    ? 'border-red-300 bg-red-50/70 text-red-700'
                                    : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                                    }`}
                            >
                                <p className="text-xs font-medium">{option.label}</p>
                                <p className="text-[11px] text-gray-500">{option.hint}</p>
                            </button>
                        );
                    })}
                </div>
            </div>

            {!isFitPageSize && (
                <div className="space-y-2">
                    <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
                        Image scaling
                    </p>
                    <div className="space-y-2">
                        {FIT_MODE_OPTIONS.map((option) => {
                            const active = fitMode === option.value;
                            return (
                                <label
                                    key={option.value}
                                    className={`flex cursor-pointer items-start gap-3 rounded-lg border p-2.5 transition ${active
                                        ? 'border-red-200 bg-red-50/50'
                                        : 'border-gray-200 bg-white hover:border-gray-300'
                                        }`}
                                >
                                    <input
                                        type="radio"
                                        name="imageFitMode"
                                        checked={active}
                                        onChange={() => onFitModeChange(option.value)}
                                        className="mt-0.5 accent-red-500"
                                    />
                                    <div>
                                        <p className="text-sm font-medium text-gray-800">{option.label}</p>
                                        <p className="text-xs text-gray-500">{option.hint}</p>
                                    </div>
                                </label>
                            );
                        })}
                    </div>
                </div>
            )}

            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-gray-200 bg-white p-3 transition hover:border-gray-300">
                <input
                    type="checkbox"
                    checked={mergeIntoSinglePdf}
                    onChange={(event) => onMergeIntoSinglePdfChange(event.target.checked)}
                    className="mt-0.5 accent-red-500"
                />
                <div>
                    <p className="text-sm font-medium text-gray-800">
                        Merge all images into one PDF
                    </p>
                    <p className="text-xs text-gray-500">
                        Uncheck to create separate PDF files (with ZIP download for multiple images).
                    </p>
                </div>
            </label>
        </div>
    );
};

export default ImageToPdfSidebar;
