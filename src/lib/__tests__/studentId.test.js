import assert from 'node:assert/strict';
import {
    normalizePhoneDigits,
    isValidMobileNumber,
    normalizeTargetWpm,
    isValidTargetWpm,
    generateCandidateStudentId,
    sanitizeStudentId,
} from '../studentId.js';

let passed = 0;
function check(name, fn) {
    fn();
    passed++;
    console.log(`✅ PASS: ${name}`);
}

console.log('\n--- Running Student ID & Enrollment Validation Tests ---\n');

check('Normalizes +91 and spaces from mobile number', () => {
    assert.equal(normalizePhoneDigits('+91 98765-43210'), '9876543210');
});

check('Normalizes leading 0 from 11-digit mobile number', () => {
    assert.equal(normalizePhoneDigits('09876543210'), '9876543210');
});

check('Accepts valid Indian mobile numbers', () => {
    assert.equal(isValidMobileNumber('9876543210'), true);
    assert.equal(isValidMobileNumber('+91 6123456789'), true);
});

check('Rejects invalid mobile numbers', () => {
    assert.equal(isValidMobileNumber('12345'), false);
    assert.equal(isValidMobileNumber('5123456789'), false);
    assert.equal(isValidMobileNumber(''), false);
});

check('Target WPM is optional and allows blank', () => {
    assert.equal(isValidTargetWpm(''), true);
    assert.equal(isValidTargetWpm(null), true);
    assert.equal(normalizeTargetWpm(''), null);
});

check('Target WPM validates range 10-250', () => {
    assert.equal(isValidTargetWpm(45), true);
    assert.equal(normalizeTargetWpm('45.6'), 46);
    assert.equal(isValidTargetWpm(5), false);
    assert.equal(isValidTargetWpm(300), false);
});

check('Generated Student ID matches STUYYXXXXX format', () => {
    const id = generateCandidateStudentId(2026);
    assert.match(id, /^STU26\d{5}$/);
});

check('Generated Student IDs are randomized across calls', () => {
    const set = new Set(Array.from({ length: 50 }, () => generateCandidateStudentId(2026)));
    assert.ok(set.size >= 45, `Expected high uniqueness, got ${set.size}/50`);
});

check('Sanitizes custom Student ID', () => {
    assert.equal(sanitizeStudentId('  stu26 001! '), 'STU26001');
});

console.log(`\n🎉 ALL ${passed}/${passed} STUDENT ID TESTS PASSED!\n`);
