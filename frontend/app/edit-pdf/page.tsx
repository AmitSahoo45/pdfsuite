'use client';

import React, { useCallback } from 'react';
import toast from 'react-hot-toast';

import EditPdfLayout from '@/components/layout/EditPdfLayout';
import { useEditPdf } from '@/hook/useEditPdf';
import { usePdfFiles } from '@/hook/usePdfFiles';
import {
    EDIT_MAX_FILES,
    EDIT_MAX_FILE_SIZE_MB,
} from '@/types/editOverlay';

const EditPDF = () => {
    const pdf = usePdfFiles({
        maxFiles: EDIT_MAX_FILES,
        maxFileSizeMB: EDIT_MAX_FILE_SIZE_MB,
        multiple: false,
        rejectProtected: true,
    });

    const clearFiles = pdf.handleClearFiles;
    const replaceFiles = pdf.replaceFiles;

    const handleInvalidDocument = useCallback(() => {
        clearFiles();
    }, [clearFiles]);

    const file = pdf.pdfFiles[0] ?? null;
    const editor = useEditPdf({
        pdfFile: file,
        setIsLoading: pdf.setIsLoading,
        onInvalidDocument: handleInvalidDocument,
    });

    const handleReplaceFile = useCallback((nextFile: File) => {
        const maxBytes = EDIT_MAX_FILE_SIZE_MB * 1024 * 1024;
        if (nextFile.size > maxBytes) {
            toast.error(`${nextFile.name} is too large. Maximum size is ${EDIT_MAX_FILE_SIZE_MB}MB.`);
            return;
        }
        const isPdf = nextFile.type === 'application/pdf' || nextFile.name.toLowerCase().endsWith('.pdf');
        if (!isPdf) {
            toast.error(`${nextFile.name} is not a valid PDF file.`);
            return;
        }
        void replaceFiles([nextFile]);
    }, [replaceFiles]);

    return (
        <EditPdfLayout
            title="Edit PDF"
            description="Add text, images, shapes, highlights, and drawings on top of your PDF. Everything stays in your browser until you download."
            dropzone={pdf.dropzone}
            file={file}
            isProcessing={pdf.isLoading}
            isGeneratingPreviews={pdf.isGeneratingPreviews}
            isLoadingDocument={editor.isLoadingDocument}
            fileLimits={pdf.fileLimits}
            result={editor.result}
            summary={editor.summary}
            onReplaceFile={handleReplaceFile}
            editor={editor}
        />
    );
};

export default EditPDF;
