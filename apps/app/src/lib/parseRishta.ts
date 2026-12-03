// Reads a rishta message as bureaus send it on WhatsApp (English, Roman Urdu or Urdu;
// "Label: value", "Label - value", "لیبل ۔ value" or "لیبل value") and turns it into
// profile fields. Pure rules, no AI and no network: anything it cannot place is kept
// as notes so the person reviewing loses nothing.
//
// Kept free of app imports so it can be tested with plain Node. Patterns that need look-behind
// are built with new RegExp inside functions, so very old browsers only lose this feature.

export type Height = { ft: string; inch: string };
export type ParsedPrefs = {
  age_min?: number; age_max?: number; height_min?: Height; height_max?: Height;
  education_min?: string; castes: string[]; sects: string[]; cities: string[]; marital_statuses: string[]; notes?: string;
};
export type ParsedRishta = {
  first_name?: string; gender?: 'male' | 'female'; marital_status?: string;
  dob?: { d: string; m: string; y: string }; dob_estimated?: boolean; age?: number; height?: Height;
  sect?: string; caste?: string; mother_tongue?: string; city?: string; country?: string;
  education_level?: string; degree_title?: string; institution?: string; profession?: string; monthly_income_pkr?: number;
  father_occupation?: string; mother_occupation?: string;
  brothers_count?: number; sisters_count?: number; married_siblings?: number;
  house_ownership?: string; house_size?: string; about?: string; family_about?: string;
  contact_phone?: string; address?: string; legacy_ref?: string; staff_notes?: string;
  pref: ParsedPrefs;
  missing: string[];
};

// ------------------------------------------------------------------ dictionaries --

const U = '\\u0600-\\u06FF';
const notU = (s: string) => `(?<![${U}a-z])(?:${s})(?![${U}a-z])`; // whole word, Latin or Urdu

// lookup value -> aliases (lowercase). Values that are not in the lookups table are free text.
const CASTES: [string, string[]][] = [
  ['arain', ['arain', 'araain', 'araein', 'arayin', 'araeen', 'arian', 'آرائیں', 'ارائیں', 'اراءییں', 'آرائین', 'ارائین', 'آراییں', 'ارایں']],
  ['jatt', ['jatt', 'jutt', 'jat', 'jaat', 'جٹ', 'جاٹ']],
  ['rajput', ['rajput', 'rajpoot', 'rajpot', 'راجپوت']],
  ['gujjar', ['gujjar', 'gujar', 'gujjer', 'گجر', 'گوجر']],
  ['awan', ['awan', 'اعوان']],
  ['syed', ['syed', 'sayed', 'sayyed', 'syyed', 'سید']],
  ['sheikh', ['sheikh', 'shaikh', 'shiekh', 'شیخ']],
  ['qureshi', ['qureshi', 'quraishi', 'qurashi', 'قریشی']],
  ['ansari', ['ansari', 'انصاری']],
  ['mughal', ['mughal', 'moghal', 'مغل']],
  ['malik', ['malik']],
  ['butt', ['butt', 'kashmiri', 'بٹ', 'کشمیری']],
  ['pathan', ['pathan', 'pashtun', 'pakhtun', 'پٹھان', 'پختون']],
  ['baloch', ['baloch', 'baluch', 'balouch', 'بلوچ']],
  ['chaudhry', ['chaudhry', 'chaudhary', 'choudhry', 'چوہدری', 'چودھری']],
  ['Bhatti', ['bhatti', 'بھٹی']], ['Khokhar', ['khokhar', 'کھوکھر']], ['Kamboh', ['kamboh', 'کمبوہ']],
  ['Abbasi', ['abbasi', 'عباسی']], ['Siddiqui', ['siddiqui', 'صدیقی']], ['Dogar', ['dogar', 'ڈوگر']],
  ['Hashmi', ['hashmi', 'ہاشمی']], ['Khan', ['khan']],
];
const CITIES: [string, string[]][] = [
  ['rahim_yar_khan', ['rahim yar khan', 'rahimyar khan', 'rahimyarkhan', 'r.y.khan', 'r.y. khan', 'r. y. khan', 'ry khan', 'ryk', 'رحیم یار خان', 'رحیم یارخان']],
  ['sadiqabad', ['sadiqabad', 'sadiq abad', 'صادق آباد', 'صادق اباد', 'صادقآباد']],
  ['khanpur', ['khanpur', 'khan pur', 'خانپور', 'خان پور']],
  ['liaquatpur', ['liaquatpur', 'liaqatpur', 'liaquat pur', 'liaqat pur', 'لیاقت پور', 'لیاقتپور']],
  ['ahmedpur_east', ['ahmedpur east', 'ahmadpur east', 'احمد پور شرقیہ', 'احمدپور شرقیہ']],
  ['Ahmedpur Lamma', ['ahmedpur lamma', 'ahmadpur lamma', 'احمد پور لمہ', 'احمدپور لمہ']],
  ['bahawalnagar', ['bahawalnagar', 'بہاولنگر']],
  ['bahawalpur', ['bahawalpur', 'bwp', 'بہاولپور']],
  ['dera_ghazi_khan', ['dera ghazi khan', 'd.g.khan', 'd.g. khan', 'dg khan', 'ڈیرہ غازی خان']],
  ['muzaffargarh', ['muzaffargarh', 'مظفرگڑھ', 'مظفر گڑھ']],
  ['lahore', ['lahore', 'لاہور']], ['karachi', ['karachi', 'کراچی']],
  ['islamabad', ['islamabad', 'islamabd', 'اسلام آباد', 'اسلام اباد']], ['rawalpindi', ['rawalpindi', 'pindi', 'راولپنڈی']],
  ['faisalabad', ['faisalabad', 'فیصل آباد', 'فیصل اباد']], ['multan', ['multan', 'ملتان']],
  ['peshawar', ['peshawar', 'پشاور']], ['quetta', ['quetta', 'کوئٹہ']], ['gujranwala', ['gujranwala', 'گوجرانوالہ']],
  ['sialkot', ['sialkot', 'سیالکوٹ']], ['hyderabad', ['hyderabad', 'حیدرآباد', 'حیدر آباد']], ['sargodha', ['sargodha', 'سرگودھا']],
  ['sahiwal', ['sahiwal', 'ساہیوال']], ['abbottabad', ['abbottabad', 'ایبٹ آباد']], ['gujrat', ['gujrat', 'گجرات']],
  ['sheikhupura', ['sheikhupura', 'شیخوپورہ']], ['jhelum', ['jhelum', 'جہلم']], ['mardan', ['mardan', 'مردان']],
  ['sukkur', ['sukkur', 'سکھر']], ['vehari', ['vehari', 'وہاڑی']], ['lodhran', ['lodhran', 'لودھراں']],
  ['okara', ['okara', 'اوکاڑہ']], ['kasur', ['kasur', 'قصور']], ['jhang', ['jhang', 'جھنگ']],
];
const COUNTRIES: [string, string[]][] = [
  ['pakistan', ['pakistan', 'پاکستان']],
  ['usa', ['usa', 'u.s.a', 'america', 'united states', 'امریکہ', 'new york', 'georgia', 'texas', 'california', 'new jersey']],
  ['uk', ['uk', 'u.k', 'united kingdom', 'england', 'london', 'برطانیہ', 'انگلینڈ']],
  ['uae', ['uae', 'dubai', 'abu dhabi', 'sharjah', 'دبئی']],
  ['saudi_arabia', ['saudi', 'ksa', 'riyadh', 'jeddah', 'سعودی', 'سعودیہ']],
  ['canada', ['canada', 'toronto', 'کینیڈا']], ['australia', ['australia', 'sydney', 'melbourne', 'آسٹریلیا']],
  ['qatar', ['qatar', 'doha', 'قطر']],
];
const SECTS: [string, string][] = [
  ['sunni_deobandi', 'deobandi|دیوبندی'],
  ['sunni_barelvi', 'barelvi|brelvi|بریلوی'],
  ['ahl_e_hadith', 'ahl[\\s-]*e[\\s-]*hadi(?:th|s|ss)|ahle?\\s*hadees|ahlehadith|wahabi|salafi|ا[ہھ]ل\\s*حدیث|ا[ہھ]لحدیث|اہلحدیث'],
  ['shia', 'shia|shiya|jafri|شیعہ|ا[ہھ]ل\\s*تشیع'],
  ['sunni', 'sunni|suni|hanafi|سنی|ا[ہھ]ل\\s*سنت|ا[ہھ]لسنت|حنفی'],
];
const TONGUES: [string, string][] = [
  ['punjabi', 'punjabi|پنجابی'], ['saraiki', 'saraiki|seraiki|siraiki|سرائیکی'], ['urdu', 'urdu|اردو'],
  ['sindhi', 'sindhi|سندھی'], ['pashto', 'pashto|pushto|پشتو'], ['balochi', 'balochi|بلوچی'],
  ['hindko', 'hindko|ہندکو'], ['english', 'english|انگریزی'],
];
const LOOKUP_CASTES = new Set(['arain', 'awan', 'baloch', 'butt', 'gujjar', 'jatt', 'malik', 'mughal', 'pathan', 'qureshi', 'rajput', 'sheikh', 'syed', 'ansari', 'chaudhry']);
const LOOKUP_CITY = (v: string) => /^[a-z_]+$/.test(v);

// Education levels, highest first.
const EDU: [string, string][] = [
  ['doctorate', '\\bphd\\b|\\bph d\\b|doctorate|پی ایچ ڈی'],
  ['mphil', '\\bmphil\\b|\\bm phil\\b|\\bms\\b|ایم فل'],
  ['masters', '\\bmasters?\\b|\\bma\\b|\\bmsc\\b|\\bmba\\b|\\bmcom\\b|\\bmcs\\b|\\bmit\\b|\\bmed\\b|\\bfcps\\b(?!\\s*part)|\\bmd\\b|\\bllm\\b|ایم اے|ایم ایس سی|ماسٹر|ایم بی اے'],
  ['bachelors', '\\bbachelors?\\b|bachelor|\\bbs\\b|\\bbsc\\b|\\bba\\b|\\bbba\\b|\\bbcom\\b|\\bbcs\\b|\\bbe\\b|\\bbed\\b|\\bmbbs\\b|\\bbds\\b|\\bllb\\b|pharm\\s*d|\\bd\\s*pharmacy|engineer|\\bdpt\\b|graduat|بی اے|بی ایس سی|گریجویشن|ایم بی بی ایس'],
  ['diploma', 'diploma|\\bdae\\b|ڈپلومہ'],
  ['intermediate', 'intermediate|\\bfa\\b|\\bfsc\\b|\\bics\\b|\\bicom\\b|\\bhssc\\b|a\\s*levels?|انٹر|ایف اے|ایف ایس سی'],
  ['matric', 'matric|\\bssc\\b|o\\s*levels?|میٹرک'],
  ['primary', 'primary|\\bmiddle\\b|مڈل|پرائمری'],
];

// Labels. Longer spellings are tried first. "q" marks a sibling qualifier.
type Label = { key: string; syn: string; q?: string };
const LABEL_LIST: [string, string[], string?][] = [
  ['name', ['name', 'full name', 'candidate name', 'نام']],
  ['gender', ['gender', 'sex', 'جنس']],
  ['age', ['age', 'age limit', 'umar', 'umer', 'عمر']],
  ['dob', ['date of birth', 'dob', 'd.o.b', 'birth date', 'تاریخ پیدائش']],
  ['height', ['height', 'qad', 'قد']],
  ['marital', ['marital status', 'martial status', 'status', 'ازدواجی حیثیت', 'ازدواجی', 'کیفیت', 'حیثیت']],
  ['education', ['education', 'qualification', 'education details', 'educational details', 'degree', 'تعلیم', 'تعلیمی معلومات', 'تعلیمی قابلیت']],
  ['university', ['university', 'institute', 'college', 'institution', 'یونیورسٹی']],
  ['nature', ['nature of job', 'designation']],
  ['profession', ['job', 'jobs', 'job detail', 'job details', 'profession', 'occupation', 'business/job', 'job/business', 'business', 'work',
    'جاب', 'کام', 'پیشہ', 'ملازمت', 'کاروبار', 'معاشی ذریعہ', 'ذریعہ معاش']],
  ['income', ['income', 'monthly income', 'income monthly', 'lncome monthly', 'lncome', 'salary', 'سیلری', 'تنخواہ', 'آمدنی', 'آمدن', 'انکم']],
  ['religion', ['religion', 'religion details', 'مذہب', 'مذہبی معلومات']],
  ['sect', ['sect', 'maslak', 'religion/sect', 'مسلک', 'فرقہ']],
  ['caste', ['caste', 'cast', 'qoum', 'qaum', 'biradari', 'baradari', 'قوم', 'ذات', 'برادری']],
  ['language', ['language', 'languages', 'mother tongue', 'زبان', 'مادری زبان']],
  ['city', ['city', 'current city', 'current residence', 'current location', 'home location', 'living in', 'شہر', 'موجودہ شہر']],
  ['hometown', ['hometown', 'home town', 'native town', 'آبائی شہر']],
  ['country', ['country', 'ملک']],
  ['residence', ['residence', 'residence details', 'address', 'family home', 'رہائش', 'رہائیش', 'رہایش', 'رھائش', 'رہائشی معلومات', 'رہایشی معلومات', 'رہائیشی معلومات', 'ایڈریس', 'پتہ']],
  ['house', ['own home', 'home own', 'own house', 'house', 'home', 'گھر', 'مکان']],
  ['father', ['father', "father's occupation", 'fathers occupation', 'father occupation', 'father job', 'والد', 'والد صاحب']],
  ['father_name', ['s/o', 'd/o', 'son of', 'daughter of', 'father name', "father's name", 'ولد', 'بنت', 'والد کا نام']],
  ['mother', ['mother', "mother's occupation", 'mothers occupation', 'mother occupation', 'والدہ', 'والدہ صاحبہ']],
  ['parents', ['parents', 'والدین', 'والد والدہ']],
  ['brothers', ['brother', 'brothers', 'بھائی', 'بھائ', 'بھائیوں']],
  ['brothers', ['single brother', 'single brothers', 'unmarried brother', 'unmarried brothers'], 'single'],
  ['brothers', ['married brother', 'married brothers'], 'married'],
  ['sisters', ['sister', 'sisters', 'بہن', 'بہنیں', 'بہنوں']],
  ['sisters', ['single sister', 'single sisters', 'unmarried sister', 'unmarried sisters'], 'single'],
  ['sisters', ['married sister', 'married sisters'], 'married'],
  ['siblings', ['siblings', 'total siblings', 'family', 'فیملی', 'بہن بھائی']],
  ['disability', ['disability', 'معذوری', 'معزوری']],
  ['property', ['property', 'property details', 'other properties', 'other properties if any', 'رقبہ', 'زمین', 'جائیداد']],
  ['ref', ['reference number', 'reference no', 'ref no', 'ref', 'file no', 'file number', 'profile no', 'فائل نمبر']],
  ['contact', ['contact', 'contact number', 'contact no', 'phone', 'mobile', 'cell', 'whatsapp', 'رابطہ', 'فون', 'موبائل']],
  ['birthplace', ['birth place', 'place of birth', 'جائے پیدائش']],
];
const LABELS: Label[] = LABEL_LIST.flatMap(([key, syns, q]) => syns.map((syn) => ({ key, syn, q })))
  .sort((a, b) => b.syn.length - a.syn.length);

type Section = 'none' | 'personal' | 'education' | 'job' | 'about' | 'family' | 'religion' | 'req';
const HEADERS: [Section, string[]][] = [
  ['personal', ['personal information', 'personal info', 'personal details', 'general information', 'basic information', 'ذاتی معلومات']],
  ['education', ['education details', 'educational details', 'education', 'تعلیمی و فنی قابلیت', 'تعلیمی معلومات', 'تعلیم']],
  ['job', ['job detail', 'job details', 'profession details', 'financial status', 'موجودہ مصروفیت اور مستقبل کا ارادہ', 'موجودہ مصروفیت']],
  ['religion', ['religion details', 'religious details', 'مذہبی معلومات']],
  ['family', ['family details', 'family detail', 'family information', 'property details', 'address', 'residence',
    'خاندانی معلومات', 'رہائش و جائیداد']],
  ['req', ['requirements', 'requirement', 'your requirements', 'our requirements', 'partner requirements', 'demand', 'demands',
    'expectations', 'ڈیمانڈ', 'ہماری ڈیمانڈ', 'مطلوبہ رشتہ', 'مطلوبہ']],
];
const KEY_SECTION: Record<string, Section> = { education: 'education', profession: 'job', religion: 'religion', residence: 'family', property: 'family', siblings: 'family' };

// --------------------------------------------------------------------- helpers --

const URDU_NUM: [string, string][] = [
  ['ایک', '1'], ['دو', '2'], ['تین', '3'], ['چار', '4'], ['پانچ', '5'], ['پنج', '5'], ['چھے', '6'], ['چھ', '6'],
  ['سات', '7'], ['آٹھ', '8'], ['اٹھ', '8'], ['نو', '9'], ['دس', '10'], ['گیارہ', '11'],
];
const EN_NUM: [string, string][] = [
  ['one', '1'], ['two', '2'], ['three', '3'], ['four', '4'], ['five', '5'], ['six', '6'], ['seven', '7'], ['eight', '8'], ['nine', '9'], ['ten', '10'],
];
function wordsToDigits(s: string) {
  let out = s;
  for (const [w, d] of URDU_NUM) out = out.replace(new RegExp(notU(w), 'g'), d);
  for (const [w, d] of EN_NUM) out = out.replace(new RegExp(`\\b${w}\\b`, 'gi'), d);
  return out;
}

function findAll(text: string, table: [string, string[]][]): string[] {
  const low = text.toLowerCase();
  const hits: { v: string; at: number }[] = [];
  for (const [v, aliases] of table) {
    for (const a of aliases) {
      const re = new RegExp(notU(a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\. ?/g, '\\.\\s?')), 'g');
      const m = re.exec(low);
      if (m) { hits.push({ v, at: m.index }); break; }
    }
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.v);
}
const findFirst = (text: string, table: [string, string[]][]) => findAll(text, table)[0];
function findRe(text: string, table: [string, string][]): string[] {
  const low = text.toLowerCase();
  const hits: { v: string; at: number }[] = [];
  for (const [v, re] of table) {
    const m = new RegExp(notU(re)).exec(low);
    if (m) hits.push({ v, at: m.index });
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.v);
}
const sectOf = (t: string) => findRe(t, SECTS)[0];
const tongueOf = (t: string) => {
  const all = findRe(t, TONGUES);
  return all.find((x) => x !== 'english') ?? all[0];
};
function eduLevels(t: string): string[] {
  const low = t.toLowerCase().replace(/[.']/g, '').replace(/\s+/g, ' ');
  return EDU.filter(([, re]) => new RegExp(re).test(low)).map(([v]) => v);
}

const PHONE_RE = /(?:\+?92|0092|\b0)[\s-]?3\d{2}[\s-]?\d{7}\b/g;
const scrubPhones = (s: string) => s.replace(PHONE_RE, '').replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').trim();

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// Heights inside a piece of text, in order: 5'3", 5.4, 5 فٹ 6 انچ, 5f, 5 feet 4 inches.
function heights(text: string): Height[] {
  const t = wordsToDigits(text.replace(/[’′‘`]/g, "'").replace(/[”″“]/g, '"'));
  const re = new RegExp(String.raw`(?<!\d)([4-7])\s*(?:(?:feet|foot|ft\.?|f|فٹ|فیٹ|')\s*(?:(\d{1,2})(?!\d)\s*(?:inches|inch|in\.?|انچ|"|'')?)?|[.,](\d{1,2})(?!\d))`, 'gi');
  const out: Height[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const inch = m[2] ?? m[3] ?? '0';
    if (+inch > 11) continue;
    out.push({ ft: m[1], inch: String(+inch) });
  }
  if (!out.length) {
    const bare = t.trim().match(/^([4-7])$/);
    if (bare) out.push({ ft: bare[1], inch: '0' });
  }
  return out;
}

function ages(text: string): number[] {
  const t = wordsToDigits(text);
  return [...t.matchAll(new RegExp(String.raw`(?<![\d.'])(\d{2})(?![\d.'])`, 'g'))].map((m) => +m[1]).filter((n) => n >= 16 && n <= 80);
}

function money(text: string): number | undefined {
  const t = text.toLowerCase().replace(/,/g, '');
  const m = t.match(/(\d+(?:\.\d+)?)\s*(k\b|lac|lakh|lacs|lakhs|لاکھ|thousand|ہزار)?/);
  if (!m) return undefined;
  const mult = !m[2] ? 1 : /k|thousand|ہزار/.test(m[2]) ? 1000 : 100000;
  const n = Math.round(parseFloat(m[1]) * mult);
  return n >= 1000 && n <= 100000000 ? n : undefined;
}

function cleanLine(raw: string): string {
  return raw
    .replace(/[​-‏‪-‮⁦-⁩]/g, '')
    .replace(/\d️?⃣/gu, ' ')                                  // 1⃣ 2️⃣ keycaps
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}️]/gu, ' ')
    .replace(/[*_~`]+/g, ' ')
    .replace(/^\s*#+\s*/, '')
    .replace(/^[\s:：.]+/, '')
    .replace(/^\s*[•●▪◦►>\-–]\s*/, '')
    .replace(/^\s*\d{1,2}\s*[:).\-]\s*(?=\D)/, '')                      // "1: " "2) " "3- " "2. "
    .replace(/^\s*[•●▪◦►\-–]\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeText(s: string): string {
  return s
    .replace(/\r/g, '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/ي|ى/g, 'ی').replace(/ك/g, 'ک').replace(/ة/g, 'ہ')
    .replace(/(\d)\s*۔\s*(\d)/g, '$1.$2')
    .replace(/[’‘]/g, "'")
    .replace(/یا\s+فتہ/g, 'یافتہ');
}

function headerOf(line: string): { section: Section; rest: string } | null {
  const s = line.replace(/^[[(]\s*/, '').replace(/\s*[\])]\s*$/, '').trim();
  const low = s.toLowerCase();
  for (const [section, names] of HEADERS) {
    for (const n of names) {
      if (!low.startsWith(n)) continue;
      const rest = s.slice(n.length);
      if (/^[\s:：۔.\-]*$/.test(rest)) return { section, rest: '' };
      if (section === 'req' && /^\s*[:：۔\-]/.test(rest)) return { section, rest: rest.replace(/^[\s:：۔\-]+/, '') };
      if (section === 'personal' && /^\s*[:：\-]/.test(rest)) return { section, rest: rest.replace(/^[\s:：\-]+/, '') };
    }
  }
  return null;
}

function matchLabel(line: string): { key: string; q?: string; value: string; label: string } | null {
  const low = line.toLowerCase();
  for (const l of LABELS) {
    if (!low.startsWith(l.syn)) continue;
    const rest = line.slice(l.syn.length);
    if (rest && new RegExp(`^[${U}a-z']`, 'i').test(rest)) continue; // part of a longer word
    const latin = /^[a-z]/.test(l.syn);
    const sep = rest.match(/^\s*(?:[:：=]|\s[-–—]\s|[-–—۔]|\s*\.(?=\d))/);
    if (latin && !sep && rest.trim() && !['ref', 'reference number', 'reference no', 'age', 'height'].includes(l.syn)) {
      // English label without ":" — only when the value clearly starts (a digit) to avoid prose like "Masters in ..."
      if (!/^\s+\d/.test(rest)) continue;
    }
    const value = rest.replace(/^\s*(?:[:：=\-–—۔]+|\.(?=\d))?\s*/, '').trim();
    return { key: l.key, q: l.q, value, label: line.slice(0, l.syn.length) };
  }
  return null;
}

// Splits "Religion: Islam, Caste: Jutt, Sect: Suni" and "•Father - x •Mother - y" into separate lines.
function splitInline(line: string): string[] {
  const parts = line.split(/\s*[•●;]\s*/).filter(Boolean);
  const out: string[] = [];
  const latinSyn = LABELS.filter((l) => /^[a-z]/.test(l.syn) && l.syn.length >= 3).map((l) => l.syn.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'));
  const re = new RegExp(`[,،]\\s*(?=(?:${latinSyn.join('|')})\\s*[:：])`, 'gi');
  for (const p of parts) out.push(...p.split(re).map((x) => x.trim()).filter(Boolean));
  return out;
}

const NOISE = /بسم\s*اللہ|میرج\s*بیورو|marriage\s*bureau|بائیو\s*ڈیٹا|bio\s*-?\s*data|^ethnicity\s*:\s*pakistani$/i;
const CODE_LINE = /^[A-Za-z]{2,6}[-\s]?\d{2,6}$/;
const REF_ANY = /(?:فائل\s*نمبر|file\s*(?:no\.?|number|#)|ref(?:erence)?\s*(?:no\.?|number|#)|profile\s*(?:no\.?|id))\s*[:.\-#]?\s*([A-Za-z]{0,6}[-\s]?\d[\w-]*)/i;

// "شادی شدہ" (married) but not "غیر شادی شدہ" (unmarried)
const MARRIED_URDU = { test: (t: string) => /شادی\s*شدہ/.test(t.replace(/غیر\s*شادی\s*شدہ/g, '')) };
const KIND = `(brothers?|sisters?|بھائی|بھائ|بھائیوں|بہنیں|بہنوں|بہن)`;
const kindOf = (w: string) => (/^b|بھائ/i.test(w) ? 'brothers' : 'sisters');

// ------------------------------------------------------------------- the reader --

export function parseRishtaMessage(input: string, opts: { today?: Date } = {}): ParsedRishta {
  const today = opts.today ?? new Date();
  type Slot<T> = { v: T; p: number };
  const f: Record<string, Slot<unknown>> = {};
  const put = (k: string, v: unknown, p: number) => {
    if (v === undefined || v === null || v === '') return;
    if (!f[k] || f[k].p < p) f[k] = { v, p };
  };
  const get = <T,>(k: string) => f[k]?.v as T | undefined;

  const about: string[] = [], family: string[] = [], staff: string[] = [], address: string[] = [], reqNotes: string[] = [];
  const education: string[] = [], profession: string[] = [];
  const pref: ParsedPrefs = { castes: [], sects: [], cities: [], marital_statuses: [] };
  type Mention = { kind: string; n: number; q: string; married: boolean };
  const sib: Mention[] = [];
  let explicitMarried = 0, ordinalMarried = 0;

  const text = normalizeText(input);
  const phones = [...text.matchAll(PHONE_RE)].map((m) => m[0].replace(/[\s-]/g, ''));
  if (phones[0]) put('contact_phone', phones[0], 3);

  let section: Section = 'none';
  let pending: { key: string; q?: string; label: string } | null = null;
  let seenLabel = false, afterPersonalHeader = false, reqGenderHint: 'male' | 'female' | undefined;

  const lines = text.split('\n').flatMap((l) => splitInline(cleanLine(l))).map(cleanLine).filter(Boolean);

  const noteFor = (line: string) => {
    const s = scrubPhones(line);
    if (!s) return;
    if (section === 'req') reqNotes.push(s);
    else if (section === 'family' || section === 'religion') family.push(s);
    else about.push(s);
  };

  const siblingsFrom = (raw: string, defaultKind?: string, q = 'none') => {
    const t = wordsToDigits(raw.toLowerCase()).replace(/\bno\s+(brothers?|sisters?)/g, '0 $1');
    const lineMarried = MARRIED_URDU.test(t);
    const ex = [...t.matchAll(/(\d{1,2})\s*(?:is|are)?\s*(?:married|شادی\s*شدہ)/g)].filter((m) => !/(?:un|غیر)\s*$/.test(t.slice(0, m.index)));
    let found = false;
    const re = new RegExp(`(\\d{1,2})\\s*\\(?\\s*(elder|younger|older|single|unmarried|married)?\\s*${KIND}([^,;.•\\d]*)`, 'gi');
    for (const m of t.matchAll(re)) {
      found = true;
      const after = m[4] ?? '';
      const married = (/\bmarried/.test(after) && !/unmarried/.test(after)) || m[2] === 'married' || (lineMarried && !ex.length);
      sib.push({ kind: kindOf(m[3]), n: +m[1], q: m[2] && m[2] !== 'married' ? m[2] : m[2] === 'married' ? 'married' : q, married });
    }
    if (!found && defaultKind) {
      const zero = /^\s*(no|none|nil|کوئی\s*نہیں|نہیں)\b/.test(t);
      const n = zero ? 0 : t.match(/(\d{1,2})/);
      if (n !== null) {
        let count = typeof n === 'number' ? n : +n[1];
        if (/\d\s*(خود|self)/.test(t)) count = Math.max(0, count - 1);
        sib.push({ kind: defaultKind, n: count, q, married: q === 'married' || (lineMarried && !ex.length) });
      }
    }
    for (const m of ex) {
      // "2 شادی شدہ" with no brother/sister word in between = explicit married count
      if (!new RegExp(`${KIND}`).test(m[0])) explicitMarried += +m[1];
    }
  };

  const ordinal = (line: string) => {
    const m = line.match(/^\d(?:st|nd|rd|th)\s*:\s*(daughter|son|brother|sister|self)\b(.*)/i);
    if (!m) return false;
    const w = m[1].toLowerCase();
    if (w !== 'self') {
      sib.push({ kind: w === 'son' || w === 'brother' ? 'brothers' : 'sisters', n: 1, q: `ord${sib.length}`, married: false });
      if (/\bmarried/i.test(m[2])) ordinalMarried++;
    }
    family.push(scrubPhones(line));
    return true;
  };

  const cityFrom = (value: string, p: number) => {
    const c = findFirst(value, CITIES);
    if (c) put('city', c, p);
    const country = findFirst(value, COUNTRIES);
    if (country) put('country', country, p);
    if (!c && p >= 3 && country && country !== 'pakistan') {
      // e.g. "Georgia (GA), Atlanta": keep the part that is not a country/state
      const parts = value.replace(/\([^)]*\)/g, '').split(/[,،]/).map((x) => x.trim()).filter(Boolean);
      const city = parts.find((x) => !findFirst(x, COUNTRIES));
      if (city) put('city', city.replace(/(^|\s)(\S)/g, (_m, s: string, ch: string) => s + ch.toUpperCase()), p);
    }
  };
  const houseFrom = (value: string, p: number, impliesOwn = false) => {
    const low = value.toLowerCase();
    if (/\b(?:rented|on rent|rent house)\b|^\s*rent\s*$|کرائے|کرایہ/.test(low)) put('house_ownership', 'rented', p);
    else if (impliesOwn ? !/^\s*(no|نہیں)\b/.test(low) : /own\s*(house|home)|اپنا\s*(گھر|مکان)|(گھر|مکان)\s*اپنا|ذاتی\s*(گھر|مکان)|^\s*(yes|own|اپنا|ذاتی)\b/.test(low)) put('house_ownership', 'owned', p);
    const size = wordsToDigits(value).match(/(\d+(?:\.\d+)?)\s*(marla|مرلہ|kanal|کنال)/i);
    if (size) put('house_size', `${size[1]} ${/kanal|کنال/i.test(size[2]) ? 'Kanal' : 'Marla'}`, p);
  };
  const genderOf = (v: string): 'male' | 'female' | undefined => {
    const low = v.toLowerCase();
    if (/female|fe\s*male|girl|لڑکی|خاتون|عورت|بیٹی|^\s*f\s*$/.test(low)) return 'female';
    if (/male|boy|\bman\b|مرد|لڑکا|لڑکے|بیٹا|^\s*m\s*$/.test(low)) return 'male';
    return undefined;
  };
  const maritalOf = (v: string) => {
    const low = v.toLowerCase();
    if (/divorc|طلاق|خلع|khula/.test(low)) return 'divorced';
    if (/widow|بیوہ|رنڈوا|رنڈوے/.test(low)) return 'widowed';
    if (/separat|علیحدگی/.test(low)) return 'separated';
    if (/single|unmarried|never\s*married|کنوار|غیر\s*شادی|بیچلر|bachelor/.test(low)) return 'never_married';
    return undefined;
  };
  const dobFrom = (v: string, p: number) => {
    const low = v.toLowerCase();
    let m = low.match(/(\d{1,2})[/\-. ](\d{1,2})[/\-. ](\d{4})/);
    if (m) { put('dob', { d: String(+m[1]), m: String(+m[2]), y: m[3] }, p); return true; }
    m = low.match(/(?:(\d{1,2})(?:st|nd|rd|th)?\s+)?([a-z]{3,9})\.?,?\s+(?:(\d{1,2}),?\s+)?(\d{4})/);
    if (m && MONTHS.includes(m[2].slice(0, 3))) {
      const d = m[1] ?? m[3];
      put('dob', { d: d ? String(+d) : '1', m: String(MONTHS.indexOf(m[2].slice(0, 3)) + 1), y: m[4] }, p);
      if (!d) put('dob_estimated', true, p);
      return true;
    }
    m = low.match(/\b(19[5-9]\d|200\d|201[0-2])\b/);
    if (m) { put('dob', { d: '1', m: '1', y: m[1] }, p); put('dob_estimated', true, p); return true; }
    return false;
  };

  function handleReq(line: string) {
    const stripped = line.replace(/^(?:لڑکے|لڑکی|لڑکا)\s+کی\s+/, '');
    const lab = matchLabel(stripped);
    const all = lab?.value ?? stripped;
    if (!reqGenderHint) {
      if (/لڑکے|لڑکا|\bboy\b|groom|دولہا/i.test(line)) reqGenderHint = 'female';
      else if (/لڑکی|بچی|بجی|\bgirl\b|bride|دلہن/i.test(line)) reqGenderHint = 'male';
    }
    if (lab?.key === 'contact') { if (lab.value && !PHONE_RE.test(lab.value)) staff.push(`Contact: ${lab.value}`); PHONE_RE.lastIndex = 0; return; }
    reqNotes.push(scrubPhones(line));
    if (lab?.key === 'age') {
      const a = ages(all);
      if (a.length >= 2) { pref.age_min = Math.min(a[0], a[1]); pref.age_max = Math.max(a[0], a[1]); }
      else if (a.length === 1) {
        if (/up\s*to|upto|till|until|max|below|less|under|تک|سے\s*کم/i.test(all)) pref.age_max = a[0];
        else pref.age_min = a[0];
      }
    } else if (lab?.key === 'height') {
      const h = heights(all);
      if (h.length >= 2) { pref.height_min = h[0]; pref.height_max = h[1]; }
      else if (h.length === 1) {
        if (/up\s*to|upto|till|max|below|less|under|تک|سے\s*کم/i.test(all)) pref.height_max = h[0];
        else pref.height_min = h[0];
      }
    } else if (lab?.key === 'education') {
      const lv = eduLevels(all);
      if (lv.length) pref.education_min = lv[lv.length - 1];
    }
    if (!lab || ['caste', 'sect', 'religion', 'city', 'marital', 'education'].includes(lab.key)) {
      for (const c of findAll(all, CASTES)) if (LOOKUP_CASTES.has(c) && !pref.castes.includes(c)) pref.castes.push(c);
      const s = sectOf(all); if (s && !pref.sects.includes(s)) pref.sects.push(s);
      for (const c of findAll(all, CITIES)) if (LOOKUP_CITY(c) && !pref.cities.includes(c)) pref.cities.push(c);
      const ms = maritalOf(all);
      if (ms && (lab?.key === 'marital' || /غیر\s*شادی|unmarried|never\s*married|کنوار/i.test(all)) && !pref.marital_statuses.includes(ms)) pref.marital_statuses.push(ms);
      if (!lab && !pref.education_min && /تعلیم|education|qualification/i.test(all)) {
        const lv = eduLevels(all); if (lv.length) pref.education_min = lv[lv.length - 1];
      }
    }
  }

  function handleLabel(key: string, q: string | undefined, value: string, label: string, line: string) {
    seenLabel = true;
    const P = 3;
    switch (key) {
      case 'name': {
        const n = scrubPhones(value).replace(/\s+/g, ' ').trim();
        if (n) put('first_name', n.slice(0, 60), P);
        return;
      }
      case 'gender': put('gender', genderOf(value), P); return;
      case 'age': {
        if (/\b(19|20)\d{2}\b/.test(value)) { dobFrom(value, 2); return; }
        const a = ages(value); if (a.length) put('age', a[0], P);
        return;
      }
      case 'dob': dobFrom(value, P); return;
      case 'height': { const h = heights(value); if (h.length) put('height', h[0], P); return; }
      case 'marital': {
        const ms = maritalOf(value); put('marital_status', ms, P);
        if (!ms) about.push(scrubPhones(line));
        return;
      }
      case 'education': education.push(value); return;
      case 'university': put('institution', value.slice(0, 120), P); return;
      case 'nature': profession.unshift(value); return;
      case 'profession': if (!/^(no|none|nil|نہیں)\b/i.test(value) || /job/i.test(value)) profession.push(value); return;
      case 'income': { const n = money(wordsToDigits(value)); if (n) put('monthly_income_pkr', n, P); else about.push(scrubPhones(line)); return; }
      case 'religion': case 'sect': {
        const s = sectOf(value); if (s) put('sect', s, key === 'sect' ? P : P - 1);
        if (/christ|hindu|sikh|عیسائی|ہندو/i.test(value)) about.push(scrubPhones(line));
        return;
      }
      case 'caste': {
        const c = findFirst(value, CASTES);
        put('caste', c ?? value.replace(/\(.*\)/, '').trim().slice(0, 40), c ? P : P - 1);
        const tg = tongueOf(value); if (tg) put('mother_tongue', tg, 1);
        if (c && value.trim().split(/\s+/).length > 1) family.push(`${label.trim()}: ${value}`);
        return;
      }
      case 'language': put('mother_tongue', tongueOf(value), P); return;
      case 'city': cityFrom(value, P); return;
      case 'hometown': cityFrom(value, 2); return;
      case 'country': put('country', findFirst(value, COUNTRIES), P); return;
      case 'residence': address.push(value); cityFrom(value, 2); houseFrom(value, 2); return;
      case 'house': houseFrom(value, P, /own/i.test(label) || /^\s*(اپنا|ذاتی)/.test(value)); cityFrom(value, 1);
        if (!/^\s*(yes|no|ہاں|نہیں|اپنا|own)\s*$/i.test(value)) family.push(scrubPhones(`${label.trim()}: ${value}`));
        return;
      case 'father': put('father_occupation', scrubPhones(value).slice(0, 120), P); return;
      case 'mother': put('mother_occupation', scrubPhones(value).slice(0, 120), P); return;
      case 'father_name':
        staff.push(`Father's name: ${scrubPhones(value)}`);
        put('gender', /^(ولد|s\/o|son)/i.test(label.trim()) ? 'male' : 'female', 1);
        return;
      case 'parents': family.push(scrubPhones(line)); return;
      case 'brothers': case 'sisters': siblingsFrom(value, key, q ?? 'none'); family.push(scrubPhones(line)); return;
      case 'siblings': if (!ordinal(value)) siblingsFrom(value); family.push(scrubPhones(line)); return;
      case 'disability': if (!/^(no|none|nil|کوئی\s*نہیں|نہیں)/i.test(value)) about.push(scrubPhones(line)); return;
      case 'property': family.push(scrubPhones(line)); return;
      case 'ref': { const r = value.match(/[A-Za-z]{0,6}[-\s]?\d[\w-]*/); put('legacy_ref', (r ? r[0] : value).trim().slice(0, 40), P); return; }
      case 'contact': if (value && !scrubPhones(value).match(/^\W*$/)) staff.push(`Contact: ${scrubPhones(value)}`); return;
      case 'birthplace': about.push(scrubPhones(line)); return;
    }
  }

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (NOISE.test(line)) {
      const r = line.match(REF_ANY); if (r) put('legacy_ref', r[1].trim(), 3);
      continue;
    }
    if (CODE_LINE.test(line) && !f.legacy_ref) { put('legacy_ref', line.replace(/\s/g, ''), 2); continue; }
    const refAny = line.match(REF_ANY);
    if (refAny && !matchLabel(line)) { put('legacy_ref', refAny[1].trim(), 3); continue; }

    const h = headerOf(line);
    if (h) {
      section = h.section; pending = null; afterPersonalHeader = h.section === 'personal';
      if (!h.rest) continue;
      line = h.rest;
    }

    if (section === 'req') { handleReq(line); continue; }

    if (ordinal(line)) { pending = null; continue; }

    const lab = matchLabel(line);
    if (lab) {
      pending = null;
      if (!lab.value) {
        if (KEY_SECTION[lab.key]) section = KEY_SECTION[lab.key];
        pending = { key: lab.key, q: lab.q, label: lab.label };
        continue;
      }
      handleLabel(lab.key, lab.q, lab.value, lab.label, line);
      continue;
    }
    if (pending) {
      const pk = pending; pending = null;
      handleLabel(pk.key, pk.q, line, pk.label, `${pk.label.trim()}: ${line}`);
      continue;
    }

    // ---- an unlabelled line: look for facts inside it, then keep it as a note
    if (PHONE_RE.test(line)) {
      PHONE_RE.lastIndex = 0;
      const who = scrubPhones(line).replace(/^(contact( number| no)?|phone|mobile|رابطہ)\s*[:\-۔]?\s*/i, '');
      if (who) staff.push(`Contact: ${who}`);
      continue;
    }
    const words = line.split(/\s+/).length;
    const early = !seenLabel || afterPersonalHeader;
    const nameLike = words <= 4 && !/\d|:|رشتہ|برادری|برادی|لڑک|شادی|طلاق|بیورو|حیات/.test(line) && !findFirst(line, CASTES) && !findFirst(line, CITIES) && !eduLevels(line).length;
    if (!get('first_name') && early && nameLike && (afterPersonalHeader || !seenLabel)) {
      put('first_name', line.slice(0, 60), 2);
      afterPersonalHeader = false;
      continue;
    }
    afterPersonalHeader = false;

    if (section === 'education') {
      if (/^(working|currently|job|work)\b/i.test(line)) profession.push(line.replace(/^(working|currently)\s*/i, ''));
      else education.push(line);
      continue;
    }

    const g = (() => { // first gender word in the line wins ("جٹ پنجابی لڑکا ... لڑکی")
      const m = line.match(/لڑکی|لڑکا|لڑکے/); return m ? (m[0] === 'لڑکی' ? 'female' : 'male') : undefined;
    })();
    if (g) put('gender', g, 1);
    const ms = maritalOf(line); if (ms && ms !== 'never_married' || /کنوار/.test(line)) put('marital_status', ms, 1);
    if (early || words <= 6 || /برادری|برادی|رشتہ/.test(line)) {
      const c = findFirst(line, CASTES); if (c) put('caste', c, 1);
      const tg = tongueOf(line); if (tg && c) put('mother_tongue', tg, 1);
    }
    const a = line.match(/(\d{2})\s*(?:سال|سالہ|years?|yrs?)/i); if (a && +a[1] >= 16 && +a[1] <= 80) put('age', +a[1], 1);
    cityFrom(line, 1);
    const s = sectOf(line); if (s) put('sect', s, 1);
    if (/(\d|ایک|دو|تین|چار|پانچ|one|two|three|four)\s*\(?\s*(elder|younger|older|single|married)?\s*(brothers?|sisters?|بھائی|بھائ|بہن)/i.test(line) || /(brothers?|sisters?|بھائی|بھائ|بہن)/i.test(line) && /\d/.test(line)) {
      siblingsFrom(line);
      family.push(scrubPhones(line));
      continue;
    }
    houseFrom(line, 1);
    if (MARRIED_URDU.test(line) && words <= 4) { family.push(scrubPhones(line)); continue; }
    if (words <= 6 && (g || findFirst(line, CASTES)) && /رشتہ|برادری|برادی|^\S+\s+\S+$/.test(line)) continue; // heading like "رشتہ لڑکے کا"
    noteFor(line);
  }

  // ---- siblings: per kind, add up distinct qualifiers ("elder"/"younger", "single"/"married", 1st/2nd…), else take the largest
  const count = (kind: string) => {
    const ms = sib.filter((m) => m.kind === kind);
    if (!ms.length) return undefined;
    const groups = new Map<string, number>();
    for (const m of ms) groups.set(m.q, Math.max(groups.get(m.q) ?? 0, m.n));
    const none = groups.get('none');
    groups.delete('none');
    const qsum = [...groups.values()].reduce((a, b) => a + b, 0);
    return groups.size ? Math.max(qsum, none ?? 0) : none;
  };
  const brothers = count('brothers'), sisters = count('sisters');
  const marriedFlag = sib.filter((m) => m.married).reduce((a, m) => a + m.n, 0);
  const married = explicitMarried || marriedFlag + ordinalMarried || undefined;

  // ---- education / job
  const eduText = education.map((e) => scrubPhones(e)).filter(Boolean).join('; ');
  const lv = eduLevels(eduText);
  let degree = eduText, institution = get<string>('institution');
  const from = eduText.match(/^(.*?)\s+from\s+(.+)$/i);
  if (from) { degree = from[1]; institution ??= from[2].replace(/[()]/g, '').trim(); }
  const paren = degree.match(/\(([^)]*(?:university|college|institute|school|یونیورسٹی|کالج)[^)]*)\)/i);
  if (paren) { institution ??= paren[1].trim(); degree = degree.replace(paren[0], '').trim(); }

  // ---- age / date of birth
  let dob = get<{ d: string; m: string; y: string }>('dob');
  let dobEstimated = !!get<boolean>('dob_estimated');
  const age = get<number>('age');
  if (!dob && age) { dob = { d: '1', m: '1', y: String(today.getFullYear() - age) }; dobEstimated = true; }

  const gender = get<'male' | 'female'>('gender') ?? reqGenderHint;
  const clip = (arr: string[], n: number) => {
    const s = arr.filter(Boolean).join('\n').trim();
    return s ? s.slice(0, n) : undefined;
  };

  const out: ParsedRishta = {
    first_name: get('first_name'), gender, marital_status: get('marital_status'),
    dob, dob_estimated: dob ? dobEstimated : undefined, age, height: get('height'),
    sect: get('sect'), caste: get('caste'), mother_tongue: get('mother_tongue'),
    city: get('city'), country: get('country'),
    education_level: lv[0], degree_title: degree ? degree.slice(0, 120) : undefined, institution: institution?.slice(0, 120),
    profession: profession.length ? scrubPhones(profession.join('; ')).slice(0, 120) : undefined,
    monthly_income_pkr: get('monthly_income_pkr'),
    father_occupation: get('father_occupation'), mother_occupation: get('mother_occupation'),
    brothers_count: brothers, sisters_count: sisters, married_siblings: married,
    house_ownership: get('house_ownership'), house_size: get('house_size'),
    about: clip(about, 2000), family_about: clip(family, 2000),
    contact_phone: get('contact_phone'), address: clip(address.map(scrubPhones), 300)?.replace(/\n/g, ', '),
    legacy_ref: get('legacy_ref'), staff_notes: clip(staff, 2000),
    pref: { ...pref, notes: clip(reqNotes, 1000) },
    missing: [],
  };
  if (!out.first_name) out.missing.push('name');
  if (!out.gender) out.missing.push('gender');
  if (!out.dob) out.missing.push('age');
  if (!out.height) out.missing.push('height');
  if (!out.sect) out.missing.push('sect');
  if (!out.education_level) out.missing.push('education');
  if (!out.city) out.missing.push('city');
  return out;
}

// Several messages pasted together: WhatsApp copy headers ("[3/12/26, 10:15 AM] Name: ") are used
// when present; otherwise blank-line separated blocks are joined until a new profile clearly starts.
export function splitRishtaMessages(input: string): string[] {
  const text = input.replace(/\r/g, '');
  const head = /^\[?\d{1,2}[/.]\d{1,2}[/.]\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:[AaPp]\.?\s?[Mm]\.?)?\]?\s*(?:-\s*)?[^:\n]{1,40}:\s?/gm;
  if ((text.match(head) ?? []).length >= 2) {
    return text.split(head).map((s) => s.trim()).filter((s) => s.length > 20);
  }
  const chunks = text.split(/\n\s*\n/).map((c) => c.trim()).filter(Boolean);
  const isStart = (c: string, inReq: boolean) => {
    const first = cleanLine(normalizeText(c.split('\n')[0]));
    if (headerOf(first)?.section === 'req') return false;
    if (NOISE.test(first) || CODE_LINE.test(first) || REF_ANY.test(first)) return true;
    if (headerOf(first)?.section === 'personal') return true;
    return c.split('\n').some((l) => {
      const lab = matchLabel(cleanLine(normalizeText(l)));
      if (!lab) return false;
      return ['gender', 'name'].includes(lab.key) || (!inReq && lab.key === 'age' && !/limit/i.test(l));
    });
  };
  const reachedReq = (m: string) => m.split('\n').some((l) => headerOf(cleanLine(normalizeText(l)))?.section === 'req');
  const hasCore = (m: string) => m.split('\n').some((l) => {
    const lab = matchLabel(cleanLine(normalizeText(l)));
    return !!lab && ['gender', 'age', 'name'].includes(lab.key) && !!lab.value;
  });
  const out: string[] = [];
  let cur = '';
  for (const c of chunks) {
    if (cur && hasCore(cur) && isStart(c, reachedReq(cur))) { out.push(cur); cur = c; } else cur = cur ? `${cur}\n\n${c}` : c;
  }
  if (cur) out.push(cur);
  return out;
}

// Row for admin_import_offline_profiles (same keys as the Excel template).
export function toImportRow(p: ParsedRishta, overrides: { first_name?: string; gender?: string; age?: string } = {}) {
  const s = (v: unknown) => (v === undefined || v === null ? '' : String(v));
  // a real date (or month + year) is sent as is; a date worked out from the age goes as age, so the import notes it
  const dob = p.dob && (!p.dob_estimated || p.age === undefined) ? `${p.dob.y}-${p.dob.m.padStart(2, '0')}-${p.dob.d.padStart(2, '0')}` : '';
  return {
    first_name: overrides.first_name ?? s(p.first_name), gender: overrides.gender ?? s(p.gender),
    date_of_birth: overrides.age ? '' : dob, age: overrides.age ?? (dob ? '' : s(p.age ?? (p.dob ? new Date().getFullYear() - +p.dob.y : ''))),
    height_feet: s(p.height?.ft), height_inches: s(p.height?.inch), marital_status: s(p.marital_status),
    sect: s(p.sect), caste: s(p.caste), mother_tongue: s(p.mother_tongue), city: s(p.city), country: s(p.country),
    education_level: s(p.education_level), degree_title: s(p.degree_title), profession: s(p.profession),
    monthly_income_pkr: s(p.monthly_income_pkr), father_occupation: s(p.father_occupation), mother_occupation: s(p.mother_occupation),
    brothers_count: s(p.brothers_count), sisters_count: s(p.sisters_count), married_siblings: s(p.married_siblings),
    house_ownership: s(p.house_ownership), house_size: s(p.house_size), about: s(p.about), family_about: s(p.family_about),
    legacy_ref: s(p.legacy_ref), contact_phone: s(p.contact_phone), address: s(p.address),
    pref_age_min: s(p.pref.age_min), pref_age_max: s(p.pref.age_max), pref_education_min: s(p.pref.education_min),
    pref_cities: p.pref.cities.join(','), pref_sects: p.pref.sects.join(','), pref_castes: p.pref.castes.join(','),
    pref_notes: s(p.pref.notes), staff_notes: ['Added from a pasted WhatsApp message.', p.staff_notes].filter(Boolean).join('\n'),
  };
}
