'use client';

import React from 'react';
import { FileOutput } from 'lucide-react';

import ImageFileCard from '@/components/image-to-pdf/ImageFileCard';
import ImageToPdfSidebar from '@/components/image-to-pdf/ImageToPdfSidebar';
import PdfToolLayout from '@/components/layout/PdfToolLayout';
import { useImageFiles } from '@/hook/useImageFiles';
import { useImageToPdf } from '@/hook/useImageToPdf';
import { ACCEPTED_IMAGE_FORMATS_LABEL } from '@/types/imageToPdf';

const ImageToPDF = () => {
    const images = useImageFiles();
    const converter = useImageToPdf({
        imageFiles: images.imageFiles,
        setIsLoading: images.setIsLoading,
    });

    const isBusy = images.isLoading;
    const layout = {
        pageSize: converter.pageSize,
        orientation: converter.orientation,
        margin: converter.margin,
        fitMode: converter.fitMode,
    };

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
            imageCount={images.imageFiles.length}
            disabled={isBusy}
        />
    );

    return (
        <PdfToolLayout
            title="JPG to PDF"
            description="Convert JPG, PNG, TIFF and other images to PDF in seconds. Reorder and rotate images, and adjust page size, orientation and margins right in your browser."
            actionLabel="Convert to PDF"
            actionIcon={<FileOutput className="h-5 w-5" />}
            onAction={converter.handleConvertImages}
            actionDisabled={images.imageFiles.length === 0 || images.isGeneratingPreviews}
            dropzone={images.dropzone}
            files={images.imageFiles}
            isProcessing={isBusy}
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
            acceptedFormatsHint={`Supports ${ACCEPTED_IMAGE_FORMATS_LABEL}`}
            allowGridTouchScroll
            fileCardRenderer={(file, index) => (
                <ImageFileCard
                    file={file}
                    pageNumber={index + 1}
                    layout={layout}
                    disabled={isBusy}
                    onRotate={images.handleRotate}
                    onRemove={images.handleRemoveFile}
                />
            )}
        />
    );
};

export default ImageToPDF;
