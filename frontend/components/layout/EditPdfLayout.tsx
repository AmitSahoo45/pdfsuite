'use client';

import React, { useRef } from 'react';
import { Download } from 'lucide-react';

import EditCanvas from '@/components/edit/EditCanvas';
import EditPageStrip from '@/components/edit/EditPageStrip';
import EditPropertiesPanel from '@/components/edit/EditPropertiesPanel';
import EditToolbar from '@/components/edit/EditToolbar';
import BottomActionBar from '@/components/layout/BottomActionBar';
import UploadPhase from '@/components/layout/UploadPhase';
import type { FileMeta } from '@/hook/fileMeta';
import type { PdfDropzone } from '@/hook/usePdfFiles';
import type { useEditPdf } from '@/hook/useEditPdf';
import type { ToolResult, ToolSummary } from '@/types/toolResult';

interface EditPdfLayoutProps {
    title: string;
    description: string;
    dropzone: PdfDropzone;
    file: FileMeta | null;
    isProcessing: boolean;
    isGeneratingPreviews: boolean;
    isLoadingDocument: boolean;
    fileLimits: {
        maxFiles: number;
        maxFileSizeMB: number;
    };
    result?: ToolResult | null;
    summary?: ToolSummary | null;
    onReplaceFile: (file: File) => void;
    editor: ReturnType<typeof useEditPdf>;
}

const EditPdfLayout: React.FC<EditPdfLayoutProps> = ({
    title,
    description,
    dropzone,
    file,
    isProcessing,
    isGeneratingPreviews,
    isLoadingDocument,
    fileLimits,
    result,
    onReplaceFile,
    editor,
}) => {
    const { getRootProps, getInputProps, open, isDragActive } = dropzone;
    const imageInputRef = useRef<HTMLInputElement | null>(null);
    const replacePdfInputRef = useRef<HTMLInputElement | null>(null);
    const canvasWrapRef = useRef<HTMLDivElement | null>(null);
    const isDisabled = isProcessing || isGeneratingPreviews || isLoadingDocument;

    const handleReplaceClick = () => {
        if (editor.hasUnsavedOverlays) {
            const confirmed = window.confirm('Replace this PDF and discard current overlays?');
            if (!confirmed)
                return;
        }
        replacePdfInputRef.current?.click();
    };

    if (!file) {
        return (
            <div
                {...getRootProps()}
                className={`relative flex min-h-screen flex-col select-none ${isDragActive ? 'ring-4 ring-inset ring-indigo-400' : ''}`}
            >
                <input {...getInputProps()} disabled={isDisabled} />
                <div
                    className={`pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-white/80 backdrop-blur-sm transition-opacity duration-300 ease-in-out ${isDragActive ? 'opacity-100' : 'opacity-0'}`}
                >
                    <div className="rounded-xl border-4 border-dashed border-indigo-500 bg-white p-10 text-2xl font-semibold text-indigo-700 shadow-2xl">
                        Drop a PDF to edit
                    </div>
                </div>
                <UploadPhase
                    title={title}
                    description={description}
                    onSelectFiles={open}
                    isDisabled={isDisabled}
                    maxFiles={fileLimits.maxFiles}
                    maxFileSizeMB={fileLimits.maxFileSizeMB}
                />
            </div>
        );
    }

    return (
        <div className="relative flex min-h-[calc(100vh-4rem)] flex-col pb-28">
            <input {...getInputProps()} disabled={isDisabled} />
            <input
                ref={replacePdfInputRef}
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(event) => {
                    const nextFile = event.target.files?.[0];
                    event.target.value = '';
                    if (nextFile)
                        onReplaceFile(nextFile);
                }}
            />
            <input
                ref={imageInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(event) => {
                    const image = event.target.files?.[0];
                    event.target.value = '';
                    if (image)
                        void editor.addImageOverlay(image, editor.currentPageIndex);
                }}
            />

            <EditToolbar
                tool={editor.tool}
                onToolChange={editor.setTool}
                zoom={editor.zoom}
                onZoomIn={() => editor.setZoom((value) => value + 0.1)}
                onZoomOut={() => editor.setZoom((value) => value - 0.1)}
                onFitWidth={() => {
                    const width = canvasWrapRef.current?.clientWidth ?? 800;
                    editor.fitWidth(Math.max(320, width - 48));
                }}
                canUndo={editor.canUndo}
                canRedo={editor.canRedo}
                onUndo={editor.undo}
                onRedo={editor.redo}
                onReplace={handleReplaceClick}
                onPickImage={() => imageInputRef.current?.click()}
                disabled={isDisabled || !editor.isDocumentReady}
            />

            <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
                <EditPageStrip
                    pageCount={editor.pageLayouts.length}
                    currentPageIndex={editor.currentPageIndex}
                    thumbnails={editor.thumbnails}
                    onSelectPage={editor.setCurrentPageIndex}
                    onRequestThumbnail={editor.requestThumbnail}
                />

                <div ref={canvasWrapRef} className="flex min-h-[50vh] min-w-0 flex-1">
                    {isLoadingDocument || !editor.isDocumentReady ? (
                        <div className="flex flex-1 items-center justify-center text-sm text-gray-500">
                            Opening PDF...
                        </div>
                    ) : (
                        <EditCanvas
                            layout={editor.currentLayout}
                            overlays={editor.pageOverlays}
                            imageUrls={editor.imageUrls}
                            tool={editor.tool}
                            zoom={editor.zoom}
                            selectedId={editor.selectedId}
                            editingTextId={editor.editingTextId}
                            disabled={isDisabled}
                            onSelect={editor.setSelectedId}
                            onEditingText={editor.setEditingTextId}
                            onAddOverlay={editor.addOverlay}
                            onLiveUpdate={editor.liveUpdateOverlay}
                            onCaptureHistory={editor.captureHistory}
                            setOverlays={(next) => {
                                editor.setOverlays((prev) => [
                                    ...prev.filter((overlay) => overlay.pageIndex !== editor.currentPageIndex),
                                    ...next,
                                ]);
                            }}
                            onUpdateOverlay={editor.updateOverlay}
                            renderPage={editor.renderPage}
                        />
                    )}
                </div>

                <EditPropertiesPanel
                    selected={editor.selected}
                    onChange={editor.updateOverlay}
                    onDelete={editor.removeSelected}
                />
            </div>

            <BottomActionBar
                actionLabel="Download"
                actionIcon={<Download className="h-5 w-5" />}
                onAction={editor.handleDownload}
                actionDisabled={!editor.isDocumentReady}
                isProcessing={isProcessing}
                result={result}
                progressPercent={editor.progressPercent}
                progressLabel={editor.progressLabel}
                onCancelProcessing={editor.cancelProcessing}
            />
        </div>
    );
};

export default EditPdfLayout;
