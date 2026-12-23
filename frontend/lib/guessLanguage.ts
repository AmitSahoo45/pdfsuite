/** Scripts that belong to one language here. Order matters: Japanese uses Chinese characters too. */
const SCRIPTS: [string, RegExp][] = [
    ['ja', /[\u3040-\u30ff]/g], ['ko', /[\uac00-\ud7af]/g], ['zh', /[\u4e00-\u9fff]/g], ['he', /[\u05d0-\u05ea]/g], ['ar', /[\u0620-\u06ff]/g],
    ['bn', /[\u0980-\u09ff]/g], ['pa', /[\u0a00-\u0a7f]/g], ['gu', /[\u0a80-\u0aff]/g], ['ta', /[\u0b80-\u0bff]/g], ['te', /[\u0c00-\u0c7f]/g],
    ['kn', /[\u0c80-\u0cff]/g], ['ml', /[\u0d00-\u0d7f]/g], ['th', /[\u0e00-\u0e7f]/g], ['el', /[\u0370-\u03ff]/g],
];

const WORDS: Record<string, string> = {
    en: 'the and of to in is that for with are this was be not by from have which',
    es: 'el la de que y en los las del por con una para como más pero sus es se',
    fr: 'le la les des et est une dans que pour qui pas sur avec sont au du ce plus',
    de: 'der die das und ist nicht mit von den ein eine auf für dem sich des auch werden',
    it: 'il di che la per una sono con non della del più nel anche gli alla dei è',
    pt: 'de que não uma os para com por mais dos das ao são foi como em seu pela',
    nl: 'de het een van en is dat niet op te zijn voor met aan worden door ook bij',
    sv: 'och att det som är en på för med av den till inte ett har om från kan',
    da: 'og at det er en på til af for med den ikke der som har et fra kan blev',
    no: 'og det er en på til av for med den ikke som har et fra kan ble også å',
    fi: 'ja on ei se että oli joka hän mutta kun myös ovat tai niin sen voi mukaan',
    pl: 'i w na z do nie że się to jest o jak przez od dla są oraz po może',
    cs: 'a v na je se že s z do to o jako pro nebo jsou není které být při',
    sk: 'a v na je sa že s z do to o ako pre alebo sú nie ktoré byť pri',
    sl: 'in v na je se da za z s so ki ne pa bi po ali tudi kot od',
    hr: 'i u na je se da za s su koji ne od kao ili što bi također nije',
    ro: 'și în de la cu pe nu este că din pentru care mai sunt sau prin fost un',
    hu: 'a az és hogy nem is egy ez van meg volt csak de vagy mint kell szerint',
    tr: 've bir bu için ile da de olarak daha olan çok gibi ne var kadar sonra',
    vi: 'và của là có được các trong cho không một với những này đã người để',
    id: 'dan yang di dengan untuk dari ini itu pada tidak adalah dalam akan atau juga',
    lt: 'ir yra kad į su iš tai kaip bet ar buvo nuo už apie taip pat gali',
};
const SETS = Object.entries(WORDS).map(([code, words]) => ({ code, words: new Set(words.split(' ')) }));

/** The most likely language of a text, or null when there is too little to go by. */
export const guessLanguage = (text: string): string | null => {
    const sample = text.slice(0, 20_000).toLowerCase();
    const letters = sample.match(/\p{L}/gu)?.length ?? 0;
    if (letters < 6) return null;
    for (const [code, pattern] of SCRIPTS) if ((sample.match(pattern)?.length ?? 0) > letters * (code === 'ja' ? 0.12 : 0.3)) return code;
    if ((sample.match(/[\u0900-\u097f]/g)?.length ?? 0) > letters * 0.3) return /(^|\s)(आहे|आणि|आहेत|नाही|होते)(\s|$|।|\.)/.test(sample) ? 'mr' : 'hi';
    if ((sample.match(/[\u0400-\u04ff]/g)?.length ?? 0) > letters * 0.3) return /[іїєґ]/.test(sample) ? 'uk' : /[ыэё]/.test(sample) ? 'ru' : /ъ/.test(sample) ? 'bg' : 'ru';
    const words = sample.match(/\p{L}+/gu) ?? [];
    const scores = SETS.map(({ code, words: known }) => ({ code, hits: words.filter((word) => known.has(word)).length })).sort((a, b) => b.hits - a.hits);
    return scores[0].hits >= Math.max(2, words.length * 0.06) ? scores[0].code : null;
};
