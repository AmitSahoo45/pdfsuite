import { PDFCheckBox, PDFDict, PDFDropdown, PDFName, PDFOptionList, PDFRadioGroup, PDFTextField, StandardFonts, rgb, type PDFDocument, type PDFFont } from 'pdf-lib';

import { viewportRectToPdfDraw } from '@/lib/editCoords';
import { loadAsset } from '@/lib/engineAssets';
import { fontkit } from '@/lib/fontkit';
import type { FieldValue } from '@/lib/formFields';
import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { scriptFontPath, scriptsIn } from '@/lib/scriptFonts';
import type { Operation } from '@/types/operation';

import { eachFile, pageLayoutsOf, pdfOutput, readBytes } from './shared';

export interface NewField {
    kind: 'text' | 'checkbox' | 'dropdown' | 'radio';
    name: string;
    page: number;
    /** Fractions of the displayed page, from the top left. */
    x: number;
    y: number;
    width: number;
    height: number;
    options?: string[];
    multiline?: boolean;
    required?: boolean;
    value?: FieldValue;
}

export interface FormsOptions {
    values: Record<string, FieldValue>;
    add: NewField[];
    /** Turn the form into normal page content that nobody can change. */
    flatten: boolean;
}

export const DEFAULT_FORMS_OPTIONS: FormsOptions = { values: {}, add: [], flatten: false };

/** Helvetica when it has every letter, otherwise a font for the script that is used. */
const fontPicker = (doc: PDFDocument) => {
    const cache = new Map<string, Promise<PDFFont>>();
    const get = (key: string, make: () => Promise<PDFFont>) => {
        if (!cache.has(key)) cache.set(key, make());
        return cache.get(key)!;
    };
    return async (text: string): Promise<PDFFont> => {
        const plain = await get('plain', () => doc.embedFont(StandardFonts.Helvetica));
        try {
            plain.encodeText(text.replace(/\s/g, ' '));
            return plain;
        } catch {
            doc.registerFontkit(fontkit);
            const path = scriptsIn(text).map(scriptFontPath)[0] ?? '/fonts/NotoSans-Regular.ttf';
            return get(path, async () => doc.embedFont(await loadAsset(path), { subset: true }));
        }
    };
};

export const run: Operation<FormsOptions> = async (files, options, context) => {
    let filled = 0;
    const result = await eachFile(files, context, 'Filling in', async (file, _index, report) => {
        const doc = await loadUnprotectedPdf(await readBytes(file));
        const layouts = pageLayoutsOf(doc);
        const pages = doc.getPages();
        const form = doc.getForm();
        const fontFor = fontPicker(doc);
        const taken = new Set(form.getFields().map((field) => field.getName()));

        for (const item of options.add) {
            const page = pages[item.page];
            if (!page) continue;
            const layout = layouts[item.page];
            let name = item.name.replace(/\./g, ' ').trim() || 'Field';
            for (let copy = 2; taken.has(name); copy += 1) name = `${item.name.replace(/\./g, ' ').trim() || 'Field'} ${copy}`;
            taken.add(name);
            const box = viewportRectToPdfDraw(layout, { x: item.x * layout.width, y: item.y * layout.height, width: item.width * layout.width, height: item.height * layout.height });
            const look = { x: box.x, y: box.y, width: box.width, height: box.height, rotate: { type: 'degrees', angle: Math.round(box.rotateDeg) } as never, borderWidth: 1, borderColor: rgb(0.45, 0.5, 0.65), backgroundColor: rgb(1, 1, 1) };
            if (item.kind === 'text') {
                const field = form.createTextField(name);
                if (item.multiline) field.enableMultiline();
                if (item.required) field.enableRequired();
                field.addToPage(page, look);
                field.setFontSize(Math.min(12, Math.max(6, box.height * (item.multiline ? 1 : 0.6))));
            } else if (item.kind === 'checkbox') {
                const field = form.createCheckBox(name);
                field.addToPage(page, look);
                if (item.required) field.enableRequired();
            } else if (item.kind === 'dropdown') {
                const field = form.createDropdown(name);
                field.addOptions(item.options?.length ? item.options : ['Option 1', 'Option 2']);
                field.addToPage(page, look);
                field.setFontSize(Math.min(12, Math.max(6, box.height * 0.6)));
                if (item.required) field.enableRequired();
            } else {
                const field = form.createRadioGroup(name);
                const choices = item.options?.length ? item.options : ['Option 1', 'Option 2'];
                const font = await fontFor(choices.join(''));
                const step = item.height / choices.length;
                for (let index = 0; index < choices.length; index += 1) {
                    const size = Math.min(step * layout.height * 0.7, 16);
                    const top = ((item.y + (step * index)) * layout.height) + (((step * layout.height) - size) / 2);
                    const place = viewportRectToPdfDraw(layout, { x: item.x * layout.width, y: top, width: size, height: size });
                    field.addOptionToPage(choices[index], page, { ...look, x: place.x, y: place.y, width: place.width, height: place.height });
                    const text = viewportRectToPdfDraw(layout, { x: (item.x * layout.width) + size + 6, y: top, width: 10, height: size * 0.85 });
                    page.drawText(choices[index], { x: text.x, y: text.y, size: size * 0.8, font, rotate: { type: 'degrees', angle: text.rotateDeg } as never });
                }
                if (item.required) field.enableRequired();
            }
            if (item.value !== undefined) options = { ...options, values: { ...options.values, [name]: item.value } };
        }

        const fields = form.getFields();
        if (fields.length === 0) {
            if (doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict)?.has(PDFName.of('XFA'))) throw new Error(`${file.name} is an Adobe LiveCycle form. Only Adobe Acrobat can fill that kind in.`);
            throw new Error(`${file.name} has no form fields. Add some, or use Edit PDF to write on the page.`);
        }
        for (let index = 0; index < fields.length; index += 1) {
            const field = fields[index];
            report(index / fields.length);
            const value = options.values[field.getName()];
            if (value === undefined) continue;
            filled += 1;
            if (field instanceof PDFTextField) {
                const limit = field.getMaxLength();
                const text = String(value).slice(0, limit ?? undefined);
                // Rich text would win over the new value in some viewers.
                field.acroField.dict.delete(PDFName.of('RV'));
                if (field.isRichFormatted()) field.disableRichFormatting();
                field.setText(text);
                field.updateAppearances(await fontFor(text));
            } else if (field instanceof PDFCheckBox) {
                if (value) field.check(); else field.uncheck();
            } else if (field instanceof PDFRadioGroup) {
                if (value) field.select(String(value)); else field.clear();
            } else if (field instanceof PDFDropdown) {
                if (!value) field.clear();
                else {
                    if (!field.getOptions().includes(String(value))) field.enableEditing();
                    field.select(String(value));
                }
                field.updateAppearances(await fontFor([...field.getOptions(), String(value)].join('')));
            } else if (field instanceof PDFOptionList) {
                field.select(Array.isArray(value) ? value : [String(value)]);
                field.updateAppearances(await fontFor(field.getOptions().join('')));
            }
        }
        if (options.flatten) form.flatten({ updateFieldAppearances: false });
        return pdfOutput(file.name, options.flatten ? 'final' : 'filled', await doc.save({ updateFieldAppearances: false }));
    });
    return { ...result, facts: [{ label: 'Fields filled in', value: String(filled) }] };
};
