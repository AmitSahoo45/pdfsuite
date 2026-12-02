'use client';

import React, { useId } from 'react';

import type {
    ImageFitMode,
    ImagePageMargin,
    ImagePageOrientation,
    ImagePageSize,
} from '@/types/imageToPdf';
import { MARGIN_PT } from '@/types/imageToPdf';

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
    imageCount: number;
    disabled?: boolean;
}

// iLovePDF wording first; Legal, Auto and "Fill page" are extra, non-default choices.
const PAGE_SIZE_OPTIONS: Array<{ value: ImagePageSize; label: string }> = [
    { value: 'fit', label: 'Fit (Same page size as image)' },
    { value: 'a4', label: 'A4 (297x210 mm)' },
    { value: 'letter', label: 'US Letter (215x279.4 mm)' },
    { value: 'legal', label: 'US Legal (215.9x355.6 mm)' },
];

const ORIENTATION_OPTIONS: Array<{ value: ImagePageOrientation; label: string }> = [
    { value: 'portrait', label: 'Portrait' },
    { value: 'landscape', label: 'Landscape' },
    { value: 'auto', label: 'Auto' },
];

const MARGIN_OPTIONS: Array<{ value: ImagePageMargin; label: string }> = [
    { value: 'none', label: 'No margin' },
    { value: 'small', label: 'Small' },
    { value: 'big', label: 'Big' },
];

const FIT_MODE_OPTIONS: Array<{ value: ImageFitMode; label: string; hint: string }> = [
    { value: 'contain', label: 'Fit inside page', hint: 'Shows the full image' },
    { value: 'cover', label: 'Fill page', hint: 'Crops edges to fill' },
];

const optionClass = (active: boolean) => (
    `rounded-lg border transition disabled:cursor-not-allowed disabled:opacity-45 ${active
        ? 'border-red-300 bg-red-50/70 text-red-700'
        : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
    }`
);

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
    imageCount,
    disabled = false,
}) => {
    // The sidebar renders twice (mobile sheet + desktop aside), so ids must be unique per copy.
    const idPrefix = useId();
    const isFitPageSize = pageSize === 'fit';
    const canMerge = imageCount >= 2;

    return (
        <div className="space-y-5">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-gray-500">
                Image to PDF options
            </h3>

            <div className="space-y-2">
                <p id={`${idPrefix}-size`} className="text-xs font-medium uppercase tracking-wide text-gray-500">
                    Page size
                </p>
                <div role="group" aria-labelledby={`${idPrefix}-size`} className="grid grid-cols-1 gap-2">
                    {PAGE_SIZE_OPTIONS.map((option) => {
                        const active = pageSize === option.value;
                        return (
                            <button
                                key={option.value}
                                type="button"
                                aria-pressed={active}
                                disabled={disabled}
                                onClick={() => onPageSizeChange(option.value)}
                                className={`${optionClass(active)} px-3 py-2 text-left text-sm font-medium`}
                            >
                                {option.label}
                            </button>
                        );
                    })}
                </div>
            </div>

            <div className="space-y-2">
                <p id={`${idPrefix}-orientation`} className="text-xs font-medium uppercase tracking-wide text-gray-500">
                    Page orientation
                </p>
                <div role="group" aria-labelledby={`${idPrefix}-orientation`} className="grid grid-cols-3 gap-2">
                    {ORIENTATION_OPTIONS.map((option) => {
                        const active = orientation === option.value && !isFitPageSize;
                        return (
                            <button
                                key={option.value}
                                type="button"
                                aria-pressed={active}
                                disabled={disabled || isFitPageSize}
                                onClick={() => onOrientationChange(option.value)}
                                className={`${optionClass(active)} px-2 py-2 text-center text-xs font-medium`}
                            >
                                {option.label}
                            </button>
                        );
                    })}
                </div>
                {isFitPageSize && (
                    <p className="text-xs text-gray-400">
                        With Fit, each page takes the image&apos;s own size and shape.
                    </p>
                )}
            </div>

            <div className="space-y-2">
                <p id={`${idPrefix}-margin`} className="text-xs font-medium uppercase tracking-wide text-gray-500">
                    Margin
                </p>
                <div role="group" aria-labelledby={`${idPrefix}-margin`} className="grid grid-cols-3 gap-2">
                    {MARGIN_OPTIONS.map((option) => {
                        const active = margin === option.value;
                        return (
                            <button
                                key={option.value}
                                type="button"
                                aria-pressed={active}
                                disabled={disabled}
                                onClick={() => onMarginChange(option.value)}
                                className={`${optionClass(active)} p-2 text-center`}
                            >
                                <span className="block text-xs font-medium">{option.label}</span>
                                <span className="block text-[11px] text-gray-500">{MARGIN_PT[option.value]} pt</span>
                            </button>
                        );
                    })}
                </div>
            </div>

            {!isFitPageSize && (
                <div className="space-y-2">
                    <p id={`${idPrefix}-scaling`} className="text-xs font-medium uppercase tracking-wide text-gray-500">
                        Image scaling
                    </p>
                    <div role="group" aria-labelledby={`${idPrefix}-scaling`} className="space-y-2">
                        {FIT_MODE_OPTIONS.map((option) => {
                            const active = fitMode === option.value;
                            return (
                                <button
                                    key={option.value}
                                    type="button"
                                    aria-pressed={active}
                                    disabled={disabled}
                                    onClick={() => onFitModeChange(option.value)}
                                    className={`${optionClass(active)} block w-full p-2.5 text-left`}
                                >
                                    <span className="block text-sm font-medium">{option.label}</span>
                                    <span className="block text-xs text-gray-500">{option.hint}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}

            <label
                className={`flex items-start gap-3 rounded-lg border border-gray-200 bg-white p-3 transition ${canMerge && !disabled
                    ? 'cursor-pointer hover:border-gray-300'
                    : 'cursor-not-allowed opacity-60'
                    }`}
            >
                <input
                    type="checkbox"
                    checked={mergeIntoSinglePdf}
                    disabled={disabled || !canMerge}
                    onChange={(event) => onMergeIntoSinglePdfChange(event.target.checked)}
                    className="mt-0.5 accent-red-500"
                />
                <span>
                    <span className="block text-sm font-medium text-gray-800">
                        Merge all images in one PDF file
                    </span>
                    <span className="block text-xs text-gray-500">
                        {canMerge
                            ? 'Uncheck to get one PDF per image (with a ZIP download).'
                            : 'Add at least 2 images to choose between one or several PDFs.'}
                    </span>
                </span>
            </label>
        </div>
    );
};

export default ImageToPdfSidebar;
