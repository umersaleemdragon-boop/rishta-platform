// Run: node --no-warnings apps/app/test/parseRishta.test.mjs
import assert from 'node:assert/strict';
import { parseRishtaMessage, splitRishtaMessages, toImportRow } from '../src/lib/parseRishta.ts';
import { SAMPLES as S } from './rishtaSamples.mjs';

const today = new Date('2026-12-03');
const P = (k) => parseRishtaMessage(S[k], { today });
let n = 0;
const check = (name, fn) => { fn(); n++; console.log('ok -', name); };

check('English, free-text education, ordinal siblings', () => {
  const r = P('englishDoctor');
  assert.equal(r.first_name, 'xyz'); assert.equal(r.age, 27); assert.deepEqual(r.height, { ft: '5', inch: '3' });
  assert.equal(r.caste, 'arain'); assert.equal(r.city, 'rahim_yar_khan'); assert.equal(r.house_ownership, 'owned');
  assert.equal(r.education_level, 'bachelors'); assert.match(r.degree_title, /MBBS/);
  assert.equal(r.brothers_count, 1); assert.equal(r.sisters_count, 2); assert.equal(r.married_siblings, 1);
  assert.equal(r.father_occupation, 'Private service'); assert.deepEqual(r.dob, { d: '1', m: '1', y: '1999' }); assert.ok(r.dob_estimated);
});

check('Urdu without separators, header lines, demand section', () => {
  const r = P('urduFile');
  assert.equal(r.first_name, 'الف ب'); assert.equal(r.gender, 'female'); assert.equal(r.marital_status, 'never_married');
  assert.equal(r.age, 25); assert.deepEqual(r.height, { ft: '5', inch: '4' }); assert.equal(r.sect, 'sunni');
  assert.equal(r.caste, 'arain'); assert.equal(r.city, 'sadiqabad'); assert.equal(r.education_level, 'masters');
  assert.equal(r.brothers_count, 1); assert.equal(r.sisters_count, 4); assert.equal(r.married_siblings, 4);
  assert.equal(r.house_size, '5 Marla'); assert.equal(r.legacy_ref, '519'); assert.equal(r.father_occupation, 'فلٹر پلانٹ بزنس');
  assert.equal(r.pref.age_min, 24); assert.equal(r.pref.age_max, 30);
  assert.deepEqual(r.pref.castes, ['arain']); assert.deepEqual(r.pref.sects, ['sunni']);
  assert.deepEqual(r.pref.cities, ['sadiqabad', 'rahim_yar_khan']);
  assert.ok(!(r.about ?? '').includes('لڑکی آرائیں'));
  assert.deepEqual(r.missing, []);
});

check('Urdu prose + numbered English sections + requirements', () => {
  const r = P('engineer');
  assert.equal(r.legacy_ref, 'Fmh1536'); assert.equal(r.gender, 'male'); assert.equal(r.first_name, 'Test Ahmed');
  assert.deepEqual(r.dob, { d: '1', m: '11', y: '1999' }); assert.deepEqual(r.height, { ft: '5', inch: '5' });
  assert.equal(r.caste, 'jatt'); assert.equal(r.sect, 'sunni'); assert.equal(r.mother_tongue, 'punjabi');
  assert.equal(r.degree_title, 'BSC ELECTRICAL ENGINEER'); assert.match(r.institution, /^khawaja Fareed University/);
  assert.ok(!r.institution.includes('Financial')); assert.equal(r.education_level, 'bachelors');
  assert.equal(r.city, 'rahim_yar_khan'); assert.equal(r.house_ownership, 'owned'); assert.equal(r.house_size, '7 Marla');
  assert.equal(r.father_occupation, 'Late');
  assert.equal(r.pref.age_max, 26); assert.equal(r.pref.age_min, undefined);
  assert.deepEqual(r.pref.height_min, { ft: '5', inch: '0' }); assert.deepEqual(r.pref.height_max, { ft: '5', inch: '4' });
  assert.deepEqual(r.pref.castes, ['jatt', 'arain', 'rajput']); assert.equal(r.pref.education_min, 'bachelors');
});

check('Bracketed sections, living abroad', () => {
  const r = P('abroad');
  assert.equal(r.first_name, 'Sana'); assert.equal(r.gender, 'female'); assert.deepEqual(r.dob, { d: '30', m: '3', y: '1998' });
  assert.equal(r.dob_estimated, false); assert.equal(r.marital_status, 'never_married');
  assert.equal(r.country, 'usa'); assert.equal(r.city, 'Atlanta'); assert.equal(r.house_ownership, undefined);
  assert.equal(r.sect, 'sunni'); assert.equal(r.caste, 'jatt'); assert.equal(r.mother_tongue, 'urdu');
  assert.equal(r.education_level, 'masters'); assert.match(r.profession, /^Training coordinator/);
  assert.equal(r.brothers_count, 2); assert.equal(r.sisters_count, 1);
  assert.equal(r.father_occupation, 'Self employed'); assert.equal(r.mother_occupation, 'Housewife');
  assert.equal(r.pref.age_min, 27); assert.equal(r.pref.age_max, 30);
  assert.deepEqual(r.pref.height_min, { ft: '5', inch: '9' }); assert.deepEqual(r.pref.height_max, { ft: '6', inch: '0' });
});

check('Emoji-numbered sections, name under the heading', () => {
  const r = P('emojiSections');
  assert.equal(r.first_name, 'Dr. Test Kamran'); assert.equal(r.age, 30); assert.deepEqual(r.height, { ft: '5', inch: '9' });
  assert.equal(r.degree_title, 'MBBS'); assert.match(r.institution, /^Rawal Institute/);
  assert.match(r.profession, /^Central Park Teaching Hospital/); assert.equal(r.mother_tongue, 'punjabi');
  assert.equal(r.sisters_count, 1); assert.equal(r.brothers_count, 1); assert.equal(r.married_siblings, 2);
  assert.equal(r.city, 'khanpur'); assert.equal(r.pref.education_min, 'bachelors');
});

check('Reference number, single/married siblings, phone kept private', () => {
  for (const k of ['reference', 'reference2']) {
    const r = P(k);
    assert.equal(r.legacy_ref, 'RGF-053'); assert.equal(r.gender, 'female'); assert.equal(r.caste, 'gujjar');
    assert.equal(r.city, 'lahore'); assert.equal(r.house_ownership, 'owned'); assert.equal(r.education_level, 'bachelors');
    assert.equal(r.brothers_count, 1); assert.equal(r.sisters_count, 2); assert.equal(r.married_siblings, 1);
    assert.equal(r.contact_phone, '03001234567');
    for (const t of [r.about, r.family_about, r.pref.notes]) assert.ok(!(t ?? '').includes('03001234567'));
    assert.deepEqual(r.missing, ['name']);
  }
  assert.equal(P('reference2').mother_occupation, '(BPS -17) Retired.');
});

check('FeMale spelling, "or above", number words, contact in requirements', () => {
  const r = P('noName');
  assert.equal(r.gender, 'female'); assert.deepEqual(r.height, { ft: '5', inch: '0' }); assert.equal(r.education_level, 'masters');
  assert.equal(r.sisters_count, 1); assert.equal(r.brothers_count, 2);
  assert.equal(r.father_occupation, 'Job in Private Textile Ind.'); assert.equal(r.mother_occupation, 'House Wife');
  assert.equal(r.contact_phone, '+923009876543'); assert.ok(!(r.pref.notes ?? '').includes('923009876543'));
  assert.equal(r.pref.age_min, 25); assert.equal(r.pref.age_max, 28); assert.deepEqual(r.pref.height_min, { ft: '5', inch: '5' });
  assert.deepEqual(r.pref.sects, ['sunni']); assert.deepEqual(r.pref.marital_statuses, ['never_married']);
});

check('PhD, job section, "No sister"', () => {
  const r = P('phd');
  assert.equal(r.education_level, 'doctorate'); assert.equal(r.institution, 'IUB'); assert.match(r.profession, /Zonal Trainer/);
  assert.equal(r.brothers_count, 3); assert.equal(r.sisters_count, 0); assert.equal(r.married_siblings, 1);
  assert.equal(r.city, 'rahim_yar_khan'); assert.equal(r.address, 'Shafi Town'); assert.equal(r.house_ownership, 'owned');
  assert.deepEqual(r.pref.castes, ['arain']); assert.deepEqual(r.pref.sects, ['sunni']);
  assert.equal(r.pref.age_min, 26); assert.equal(r.pref.age_max, 35);
});

check('Urdu with colons', () => {
  const r = P('urduColons');
  assert.equal(r.gender, 'male'); assert.equal(r.first_name, 'ٹیسٹ علی'); assert.equal(r.age, 26);
  assert.equal(r.sect, 'ahl_e_hadith'); assert.equal(r.caste, 'arain'); assert.equal(r.city, 'rahim_yar_khan');
  assert.equal(r.education_level, 'matric'); assert.equal(r.house_ownership, 'owned');
  assert.equal(r.brothers_count, 0); assert.equal(r.sisters_count, 1); assert.equal(r.married_siblings, undefined);
  assert.deepEqual(r.missing, ['height']);
});

check('Urdu with "۔" separator', () => {
  const r = P('owaisia');
  assert.equal(r.first_name, 'ٹیسٹ ریحان'); assert.equal(r.gender, 'male'); assert.equal(r.caste, 'jatt');
  assert.deepEqual(r.height, { ft: '5', inch: '6' }); assert.equal(r.monthly_income_pkr, 100000); assert.equal(r.education_level, 'masters');
  assert.equal(r.brothers_count, 3); assert.equal(r.sisters_count, 3); assert.equal(r.married_siblings, 2);
  assert.equal(r.house_size, '10 Marla'); assert.equal(r.city, 'Ahmedpur Lamma');
  assert.match(r.staff_notes, /Father's name/); assert.ok(!(r.about ?? '').includes('ٹیسٹ ایوب'));
});

check('Urdu numbers written as words', () => {
  const r = P('rajput');
  assert.equal(r.gender, 'male'); assert.equal(r.caste, 'rajput'); assert.equal(r.mother_tongue, 'punjabi');
  assert.deepEqual(r.height, { ft: '5', inch: '6' }); assert.equal(r.education_level, 'matric');
  assert.equal(r.sisters_count, 4); assert.equal(r.brothers_count, 2); assert.equal(r.married_siblings, 4);
  assert.equal(r.pref.education_min, 'matric'); assert.equal(r.first_name, undefined);
});

check('Divorced, name on its own line', () => {
  const r = P('divorced');
  assert.equal(r.marital_status, 'divorced'); assert.equal(r.gender, 'male'); assert.equal(r.first_name, 'ٹیسٹ شہزاد');
  assert.equal(r.caste, 'jatt'); assert.deepEqual(r.height, { ft: '5', inch: '7' }); assert.equal(r.age, 25);
  assert.equal(r.brothers_count, 1); assert.equal(r.sisters_count, 4); assert.equal(r.monthly_income_pkr, undefined);
});

check('Markdown bio-data, birth year as age', () => {
  const r = P('markdown');
  assert.equal(r.gender, 'female'); assert.deepEqual(r.dob, { d: '1', m: '1', y: '2002' }); assert.equal(r.caste, 'awan');
  assert.deepEqual(r.height, { ft: '5', inch: '3' }); assert.equal(r.marital_status, 'never_married');
  assert.equal(r.education_level, 'intermediate'); assert.equal(r.house_ownership, 'owned');
  assert.equal(r.brothers_count, 4); assert.equal(r.sisters_count, 4); assert.equal(r.married_siblings, 2);
  assert.equal(r.pref.age_min, 24); assert.equal(r.pref.age_max, 26); assert.deepEqual(r.pref.castes, ['awan']);
  assert.deepEqual(r.pref.marital_statuses, ['never_married']);
});

check('Splitting the whole pasted batch', () => {
  const sep = (b) => '\n' + '\n'.repeat(b + 1);
  const order = [['englishDoctor', 8], ['urduFile', 5], ['engineer', 6], ['abroad', 7], ['abroad', 2], ['emojiSections', 1],
    ['reference', 3], ['reference2', 3], ['noName', 2], ['noName', 4], ['phd', 9], ['urduColons', 3], ['owaisia', 4],
    ['owaisia', 3], ['rajput', 3], ['urduFile', 3], ['divorced', 3], ['markdown', 0]];
  const all = order.map(([k, b]) => S[k] + sep(b)).join('');
  const msgs = splitRishtaMessages(all);
  assert.equal(msgs.length, order.length);
  const ws = (x) => x.replace(/\s+/g, ' ').trim();
  msgs.forEach((m, i) => assert.equal(ws(m), ws(S[order[i][0]]), `message ${i + 1}`));
});

check('WhatsApp chat-copy headers split messages', () => {
  const t = `[03/12/26, 10:15 AM] Bureau A: ${S.urduColons}\n[03/12/26, 10:16 AM] Bureau A: ${S.phd}`;
  const msgs = splitRishtaMessages(t);
  assert.equal(msgs.length, 2); assert.ok(msgs[0].startsWith('جنس'));
});

check('Import row', () => {
  const row = toImportRow(P('abroad'));
  assert.equal(row.date_of_birth, '1998-03-30'); assert.equal(row.age, ''); assert.equal(row.height_feet, '5');
  const row2 = toImportRow(P('urduFile'));
  assert.equal(row2.date_of_birth, ''); assert.equal(row2.age, '25'); assert.equal(row2.pref_cities, 'sadiqabad,rahim_yar_khan');
});

console.log(`${n} checks passed`);
