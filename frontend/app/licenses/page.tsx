import type { Metadata } from 'next';

import { Prose, ProseSection } from '@/components/site/Prose';
import { SITE_CARD } from '@/lib/site';

const title = 'Open source licences';
const description = 'The open source software that PDFSuite is built on, with its licences and sources.';

export const metadata: Metadata = {
    title, description,
    alternates: { canonical: '/licenses' },
    openGraph: { type: 'website', url: '/licenses', title, description, images: [SITE_CARD] },
};

interface Part { name: string; license: string; url: string; use: string }

const ENGINES: Part[] = [
    { name: 'LibreOffice', license: 'MPL 2.0', url: 'https://www.libreoffice.org/about-us/source-code/', use: 'Turns Word, Excel and PowerPoint files into PDF' },
    { name: 'libreoffice-converter', license: 'MPL 2.0', url: 'https://www.npmjs.com/package/@matbee/libreoffice-converter', use: 'LibreOffice for the browser' },
    { name: 'PDF.js', license: 'Apache 2.0', url: 'https://github.com/mozilla/pdf.js', use: 'Draws pages and reads their text' },
    { name: 'pdf-lib', license: 'MIT', url: 'https://github.com/Hopding/pdf-lib', use: 'Changes and writes PDF files' },
    { name: '@cantoo/pdf-lib', license: 'MIT', url: 'https://github.com/cantoo-scribe/pdf-lib', use: 'Opens some locked PDF files' },
    { name: 'qpdf', license: 'Apache 2.0', url: 'https://github.com/qpdf/qpdf', use: 'Encrypts, unlocks, repairs and packs PDF files' },
    { name: 'qpdf-wasm', license: 'ISC', url: 'https://github.com/neslinesli93/qpdf-wasm', use: 'qpdf for the browser' },
    { name: 'Tesseract', license: 'Apache 2.0', url: 'https://github.com/tesseract-ocr/tesseract', use: 'Reads text in scans' },
    { name: 'Tesseract.js', license: 'Apache 2.0', url: 'https://github.com/naptha/tesseract.js', use: 'Tesseract for the browser' },
    { name: 'Chromium', license: 'BSD 3-Clause', url: 'https://www.chromium.org/', use: 'Saves web pages as PDF on our server' },
];

const LIBRARIES: Part[] = [
    { name: 'Next.js and React', license: 'MIT', url: 'https://nextjs.org/', use: 'The website itself' },
    { name: 'Anthropic SDK', license: 'Apache 2.0', url: 'https://github.com/anthropics/anthropic-sdk-typescript', use: 'Summaries and translations in the cloud' },
    { name: 'BotID', license: 'Vercel’s own, not open source', url: 'https://vercel.com/docs/botid', use: 'Keeps robots away from the cloud' },
    { name: 'docx', license: 'MIT', url: 'https://github.com/dolanmiu/docx', use: 'Writes Word files' },
    { name: 'PptxGenJS', license: 'MIT', url: 'https://github.com/gitbrent/PptxGenJS', use: 'Writes PowerPoint files' },
    { name: 'JSZip', license: 'MIT', url: 'https://github.com/Stuk/jszip', use: 'Writes ZIP and Excel files' },
    { name: 'jsdiff', license: 'BSD 3-Clause', url: 'https://github.com/kpdecker/jsdiff', use: 'Finds changes between two texts' },
    { name: 'UTIF', license: 'MIT', url: 'https://github.com/photopea/UTIF.js', use: 'Opens TIFF images' },
    { name: 'fontkit', license: 'MIT', url: 'https://github.com/Hopding/fontkit', use: 'Puts fonts into PDF files' },
    { name: 'dnd kit', license: 'MIT', url: 'https://dndkit.com/', use: 'Dragging pages and files' },
    { name: 'Lucide', license: 'ISC', url: 'https://lucide.dev/', use: 'Small icons' },
];

const FONTS: Part[] = [
    { name: 'Noto Sans', license: 'SIL OFL 1.1', url: 'https://fonts.google.com/noto', use: 'Text in PDFs, in many scripts' },
    { name: 'Arimo, Tinos and Cousine', license: 'SIL OFL 1.1', url: 'https://fonts.google.com/specimen/Arimo', use: 'Take the place of Arial, Times New Roman and Courier New in saved web pages' },
    { name: 'Noto Color Emoji', license: 'SIL OFL 1.1', url: 'https://fonts.google.com/noto/specimen/Noto+Color+Emoji', use: 'Emoji in saved web pages' },
    { name: 'Liberation Sans', license: 'SIL OFL 1.1', url: 'https://github.com/liberationfonts/liberation-fonts', use: 'Takes the place of Helvetica and Arial' },
    { name: 'Anek Latin', license: 'SIL OFL 1.1', url: 'https://github.com/EkType/Anek', use: 'Headings on this site' },
    { name: 'Atkinson Hyperlegible Next', license: 'SIL OFL 1.1', url: 'https://www.brailleinstitute.org/freefont/', use: 'Text on this site' },
];

const List = ({ parts }: { parts: Part[] }) => (
    <ul className="space-y-3">
        {parts.map(({ name, license, url, use }) => (
            <li key={name}><a href={url} rel="noreferrer" className="font-semibold">{name}</a>, {license}<span className="block text-ink-soft">{use}</span></li>
        ))}
    </ul>
);

const Licenses = () => (
    <Prose title={title} lead="PDFSuite stands on the work of many people who share theirs. Thank you.">
        <ProseSection title="Engines"><List parts={ENGINES} /></ProseSection>
        <ProseSection title="Libraries"><List parts={LIBRARIES} /></ProseSection>
        <ProseSection title="Fonts"><List parts={FONTS} /></ProseSection>
    </Prose>
);

export default Licenses;
