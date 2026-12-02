'use client';

import React from 'react';
import { FileOutput } from 'lucide-react';

import ImageFileCard from '@/components/image-to-pdf/ImageFileCard';
import ImageToPdfSidebar from '@/components/image-to-pdf/ImageToPdfSidebar';
import PdfToolLayout from '@/components/layout/PdfToolLayout';
import { useImageFiles } from '@/hook/useImageFiles';
import { useImageToPdf } from '@/hook/useImageToPdf';

const ImageToPDF = () => {
    const images = useImageFiles();
    const converter = useImageToPdf({
        imageFiles: images.imageFiles,
        setIsLoading: images.setIsLoading,
    });

    const sidebar = (
        <ImageToPdfSidebar
            pageSize={converter.pageSize}
            onPageSizeChange={converter.setPageSize}
            orientation={converter.orientation}
            onOrientationChange={converter.setOrientation}
            margin={converter.margin}
            onMarginChange={converter.setMargin}
            fitMode={converter.fitMode}
            onFitModeChange={converter.setFitMode}
            mergeIntoSinglePdf={converter.mergeIntoSinglePdf}
            onMergeIntoSinglePdfChange={converter.setMergeIntoSinglePdf}
        />
    );

    return (
        <PdfToolLayout
            title="Image to PDF"
            description="Convert JPG, PNG, WebP, and other images into PDF in seconds. Reorder pages, rotate, and adjust page layout right in your browser."
            actionLabel="Convert to PDF"
            actionIcon={<FileOutput className="h-5 w-5" />}
            onAction={converter.handleConvertImages}
            actionDisabled={images.imageFiles.length === 0}
            dropzone={images.dropzone}
            files={images.imageFiles}
            isProcessing={images.isLoading}
            isGeneratingPreviews={images.isGeneratingPreviews}
            progressPercent={converter.progressPercent}
            progressLabel={converter.progressLabel}
            onCancelProcessing={converter.cancelProcessing}
            fileLimits={images.fileLimits}
            onRemoveFile={images.handleRemoveFile}
            onRotate={images.handleRotate}
            onClearFiles={images.handleClearFiles}
            onSortByName={images.handleSortByName}
            sortingOrder={images.sortingOrder}
            dndProps={{
                sensors: images.sensors,
                handleDragEnd: images.handleDragEnd,
            }}
            result={converter.result}
            summary={converter.summary}
            sidebar={sidebar}
            dropOverlayText="Drop images anywhere!"
            selectButtonLabel="Select images"
            dropHintText="or drop images here"
            acceptedFormatsHint="Supports JPG, PNG, WebP, GIF, BMP, and AVIF"
            fileCardRenderer={(file, index) => (
                <ImageFileCard
                    file={file}
                    pageNumber={index + 1}
                    onRotate={images.handleRotate}
                    onRemove={images.handleRemoveFile}
                />
            )}
        />
    );
};

export default ImageToPDF;
