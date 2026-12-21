'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Calc = require(path.join(__dirname, '..', 'engine.js'));

const COMMA = { decimalSeparator: ',' };
const lines = (text, o) => Calc.evaluate(text, o).lines;
const last = (text, o) => lines(text, o).at(-1);

// [note, expected display of the last line]
function shows(cases, o) {
  for (const [text, expected] of cases) {
    const r = last(text, o);
    assert.equal(r.kind, 'value', `${JSON.stringify(text)} -> ${r.kind} ${r.error}`);
    assert.equal(r.display, expected, JSON.stringify(text));
    assert.ok(Number.isFinite(r.value));
    assert.equal(r.error, null);
  }
}
function kinds(kind, texts, o) {
  for (const text of texts) {
    const r = last(text, o);
    assert.equal(r.kind, kind, `${JSON.stringify(text)} -> ${r.kind} ${r.error} ${r.display}`);
    assert.equal(r.value, null);
    assert.equal(r.display, '');
    if (kind === 'error') {
      assert.ok(r.error.length > 0 && r.error.length <= 40, `${text}: ${r.error}`);
    } else {
      assert.equal(r.error, null);
    }
  }
}
const errors = (texts, o) => kinds('error', texts, o);
const texts = (list, o) => kinds('text', list, o);
const message = (text, re, o) => {
  errors([text], o);
  assert.match(last(text, o).error, re);
};

test('exports', () => {
  assert.equal(globalThis.CalcEngine, Calc);
  assert.equal(typeof Calc.version, 'string');
  assert.deepEqual(Calc.defaultOptions,
    { decimalSeparator: '.', grouping: true, maxDecimals: 6, angleUnit: 'deg' });
  assert.equal(Calc.refToken(0), '$1');
  assert.equal(Calc.refToken(9), '$10');
});

test('result shape: one entry per line', () => {
  const r = lines('2+2\n\n// hi\nhello there\n$9');
  assert.deepEqual(r.map((l) => l.kind), ['value', 'empty', 'comment', 'text', 'error']);
  assert.deepEqual(r.map((l) => l.index), [0, 1, 2, 3, 4]);
  assert.deepEqual(r[0], { index: 0, kind: 'value', value: 4, display: '4', error: null, assigned: null, refs: [] });
  assert.equal(lines('').length, 1);
  assert.equal(lines('')[0].kind, 'empty');
  assert.equal(lines('   \t')[0].kind, 'empty');
  assert.equal(lines('1\r\n2\r\n').length, 3);
  assert.equal(lines('1\r\n$1+1')[1].value, 2);
  for (const odd of [undefined, null, 12]) assert.equal(lines(odd).length, 1);
});

test('numbers, point mode', () => {
  shows([['12', '12'], ['0.5', '0.5'], ['.5', '0.5'], ['5.', '5'], ['1e6', '1,000,000'], ['1.5e-3', '0.0015'], ['2E3', '2,000']]);
  errors(['1.2.3', '1,000', '1,5', '1 000', '1e999']);
});

test('numbers, comma mode', () => {
  shows([['1,5', '1,5'], ['1.5', '1,5'], [',5', '0,5'], ['.5', '0,5'], ['1,5 + 1.5', '3'], ['5,', '5'], ['1,5e3', '1.500'],
    ['1234,5 * 2', '2.469']], COMMA);
  errors(['1.234,56', '1,2,3'], COMMA);
});

test('function arguments per mode', () => {
  shows([['max(1, 2.5)', '2.5'], ['max(1; 2.5)', '2.5'], ['pow(2,3)', '8']]);
  shows([['max(1; 2,5)', '2,5'], ['pow(2;3)', '8'], ['round(2,345; 2)', '2,35']], COMMA);
  message('max(1, 2)', /';'/, COMMA);
});

test('trailing =', () => {
  shows([['2 + 3 =', '5'], ['2+3=', '5'], ['x = 4 =', '4'], ['3\n4\nsum =', '7']]);
  // A "=" in the middle compares, see 'comparisons'.
});

test('operators and precedence', () => {
  shows([['2 + 3 * 4', '14'], ['(2 + 3) * 4', '20'], ['10 - 4 - 3', '3'], ['100 / 10 / 2', '5'], ['2^3^2', '512'],
    ['-2^2', '-4'], ['2^-1', '0.5'], ['2 * -3', '-6'], ['5 - -3', '8'], ['+5', '5'], ['--5', '5'], ['2*3^2', '18'], ['-(2+3)', '-5']]);
});

test('implicit multiplication', () => {
  shows([['2(3+4)', '14'], ['2 (3+4)', '14'], ['(1+2)(3+4)', '21'], ['2pi', '6.283185'], ['2π', '6.283185'], ['2 pi', '6.283185'],
    ['2(3)^2', '18'], ['8/2(2+2)', '16'], ['x = 5\n2x', '10'], ['7\n$1(2)', '14'], ['2sqrt(9)', '6']]);
  errors(['(1+2)3', '2 3', '1\n2\n$1 $2']);
});

test('typographic variants', () => {
  shows([['3 × 4', '12'], ['3 · 4', '12'], ['3 ∙ 4', '12'], ['12 ÷ 4', '3'], ['5 − 3', '2'], ['5 – 3', '2'], ['5 — 3', '8'],
    ['5\u00a0+\u00a03', '8'], ['1e−3', '0.001']]);
});

test('percent', () => {
  shows([['200 + 10%', '220'], ['200 - 10%', '180'], ['200 * 10%', '20'], ['200 / 10%', '2,000'], ['10% of 200', '20'],
    ['10% van 200', '20'], ['10%', '0.1'], ['100 + 5% + 5%', '110.25'], ['50 + 10% of 200', '70'], ['10% of 200 + 5', '25'],
    ['200 + -10%', '180'], ['(100 + 100) + (5+5)%', '220'], ['1000 + 200 * 10%', '1,020'], ['10% of 50% of 200', '10'],
    ['2 * 100 + 10%', '220'], ['10% + 1', '1.1']]);
  errors(['5 + %', '10%%', '10% 5']);
});

test('percent with references and variables', () => {
  shows([['100\n$1 + 21%', '121'], ['100\n21\n$1 + $2%', '121'], ['price = 80\nprice - 25%', '60'],
    ['price = 80\nd = 25\nprice - d%', '60'], ['50\n10% of $1', '5'], ['50\nans + 10%', '55'], ['15\n$1% of 200', '30']]);
});

test('mod', () => {
  shows([['7 mod 3', '1'], ['-7 mod 3', '2'], ['10 + 7 mod 4', '13'], ['7.5 mod 2', '1.5']]);
  message('7 mod 0', /Division by zero/);
  errors(['7 % 3']);
});

test('line references', () => {
  shows([['5\n$1 * 2', '10'], ['5\n6\n$1 + $2', '11'], ['5\n\nx\n$1', '5']]);
  assert.deepEqual(last('5\n6\n$2 + $1 + $2').refs, [1, 0]);
  assert.deepEqual(last('5\n$1: 3 // $1').refs, []);
  message('$1', /itself/);
  message('1\n2\n$9', /not exist/);
  message('$0', /not exist/);
  message('$99999999999999999999999999', /not exist/);
  message('hello\n$1', /no result/);
  message('1/0\n$1', /has an error/);
  message('5\n$?', /deleted/);
  message('5\nlunch $? + 2', /./);
  const forward = lines('$2 + 1\n5');
  assert.match(forward[0].error, /below/);
  assert.deepEqual(forward[0].refs, [1]);
});

test('ans and prev', () => {
  shows([['5\nans * 2', '10'], ['5\nprev * 2', '10'], ['5\n\nsome words\n1/0\nans', '5'], ['5\nAns + 1', '6']]);
  message('ans', /No previous/);
  errors(['ans = 5']);
});

test('variables', () => {
  shows([['price = 12\nprice * 2', '24'], ['x_1 = 3\nx_1', '3'], ['prijs_café = 3\nprijs_café + 1', '4'],
    ['x = 1\nx = x + 1\nx', '2'], ['e = 3\ne', '3'], ['min = 5\nmin + min(1;2)', '6'], ['a: x = 5\nx', '5']]);
  assert.equal(last('price = 12').assigned, 'price');
  assert.equal(last('price = 12 / 0').assigned, 'price');
  assert.equal(last('price').assigned, null);
  const order = lines('x * 2\nx = 5\nx * 2');
  assert.deepEqual(order.map((l) => l.kind), ['error', 'value', 'value']);
  message('Price = 1\nprice * 2', /Unknown variable 'price'/);
  message('x = 5\nx = 1/0\nx + 1', /has an error/);
  message('y = foo', /Unknown variable/);
  message('my rent = 500', /spaces/);
  message('2 * averyveryveryverylongvariablename', /Unknown/);
  shows([['pi', '3.141593'], ['π', '3.141593'], ['Pi', '3.141593'], ['e', '2.718282']]);
  for (const name of ['constructor', 'valueOf', 'toString', 'hasOwnProperty']) {
    assert.equal(last(`2 * ${name}`).kind, 'error');
    assert.equal(last(`${name}(2)`).kind, 'error');
  }
});

test('functions', () => {
  shows([['sqrt(16)', '4'], ['cbrt(27)', '3'], ['abs(-3)', '3'], ['round(2.5)', '3'], ['round(-2.5)', '-3'],
    ['round(1.005; 2)', '1.01'], ['round(1234; -2)', '1,200'], ['floor(2.7)', '2'], ['floor((0.1+0.7)*10)', '8'], ['ceil(2.1)', '3'],
    ['ceil(1.1*10)', '11'], ['trunc(-2.7)', '-2'], ['sign(-9)', '-1'], ['ln(e)', '1'], ['log(1000)', '3'], ['log2(8)', '3'],
    ['exp(0)', '1'], ['min(3;1;2)', '1'], ['max(3;1;2)', '3'], ['avg(1;2;6)', '3'], ['sum(1;2;3)', '6'],
    ['pow(2;10)', '1,024'], ['root(27;3)', '3'], ['root(-8;3)', '-2'], ['fact(5)', '120'], ['5!', '120'], ['3! + 1', '7'],
    ['2^3!', '64'], ['Sqrt(9)', '3'], ['sqrt (9)', '3'], ['sqrt(sqrt(16))', '2']]);
  errors(['sqrt(-1)', 'ln(0)', 'log(-1)', 'asin(2)', '(-1)!', '2.5!', '171!', 'pow(2)', 'sqrt()', 'sqrt(1;2)', 'foo(3)',
    'sqrt 9', 'max(1;)', 'root(4;0)', 'round(2;0.5)']);
});

test('root signs', () => {
  shows([['√16', '4'], ['√(9+16)', '5'], ['16\n√$1', '4'], ['x = 16\n√x', '4'], ['√√16', '2'], ['√16 + 9', '13'], ['√9^2', '9'],
    ['-√9', '-3'], ['2√9', '6'], ['5\n$1√4', '10'], ['√sqrt(16)', '2'], ['√ 16', '4'], ['(1+2)√4', '6'], ['3 * √4', '6'], ['2^√9', '8'],
    ['x = 5\nx√4', '10'], ['√16 =', '4'], ['Side: √16 // m', '4'], ['100 + √25%', '105'], ['∛27', '3'], ['∛(20+7)', '3'], ['∛-8', '-2'],
    ['2∛8', '4'], ['√π^2', '3.141593']]);
  message('√-9', /real number/);
  message('√(0-9)', /real number/);
  message('√', /Incomplete/);
  message('2 +', /Incomplete/);
  errors(['∛', '2√', '√ =', '√)', '√*3', '√foo', '5\n√$7', '√'.repeat(50000) + '1']);
});

test('superscript powers', () => {
  shows([['5²', '25'], ['2³', '8'], ['(1+2)²', '9'], ['4\n$1²', '16'], ['x = 2\nx³', '8'], ['2³²', '64'], ['-3²', '-9'], ['√16²', '16'],
    ['2^3²', '512'], ['2 * 3² + 1', '19'], ['3²(1+1)', '18'], ['3²√4', '18'], ['2²pi', '12.566371'], ['sqrt(16)²', '16']]);
  shows([['1,5²', '2,25']], COMMA);
  assert.equal(last('-3²').value, last('-3^2').value);
  errors(['² 5', '5 + ²', '2 * foo²', '5² 3', '10^200²']);
});

test('unclosed brackets close themselves', () => {
  shows([['sqrt(16', '4'], ['2 × (3 + 4', '14'], ['√(9+16', '5'], ['round(2.567; 1', '2.6'], ['Label: (1+2', '3'], ['(2 + 3 =', '5'],
    ['((1+2)*(3+4', '21'], ['x = (1+2 // c', '3'], ['200 + (5+5)%', '220'], ['max(1; (2+3', '5']]);
  message('2 + 3)', /Unexpected '\)'/);
  errors(['(1+2))', 'sqrt(', '2 * (', 'max(1;', '(2 +', 'foo(3']);
});

test('prose with superscripts, roots and open brackets', () => {
  texts(['Meeting notes ² draft', 'm²', '20 m²', 'Living room 20 m²', 'm² draft', '²', '5² apples', '√ buy milk', 'Eggs (3', 'Lunch (with Bob', '(']);
  shows([['Living room 20 m²: 500', '500']]);
  errors(['5² + 3 apples', '√4 + √9 apples']);
});

test('trigonometry', () => {
  shows([['sin(30)', '0.5'], ['cos(60)', '0.5'], ['tan(45)', '1'], ['sin(180)', '0'], ['cos(90)', '0'], ['asin(1)', '90'],
    ['acos(0)', '90'], ['atan(1)', '45']]);
  shows([['sin(pi/2)', '1'], ['sin(pi)', '0'], ['cos(pi)', '-1'], ['atan(1)*4', '3.141593']], { angleUnit: 'rad' });
  errors(['tan(90)', 'tan(-90)']);
  errors(['tan(pi/2)'], { angleUnit: 'rad' });
});

test('aggregates', () => {
  for (const w of ['sum', 'total', 'som', 'totaal', 'Total', 'SUM']) shows([[`1\n2\n3\n${w}`, '6']]);
  for (const w of ['avg', 'average', 'gem', 'gemiddelde']) shows([[`1\n2\n6\n${w}`, '3']]);
  for (const w of ['count', 'aantal']) shows([[`1\n2\n6\n${w}`, '3']]);
  shows([['100\n\n1\n2\nsum', '3'], ['1\n// note\n2\nsum', '3'], ['1\nsome words\n2\nsum', '3'], ['1\n2\nsum\nsum', '6'],
    ['1\n  \n2\nsum', '2'], ['1\n2\nTotal: sum', '3'], ['1\n2\nt = sum\nt * 2', '6'], ['0.1\n0.2\nsum', '0.3'],
    ['1\n2\nsum // all', '3'], ['1\n2\nsum\n$3 + 10%', '3.3'], ['total = 9\n1\ntotal', '9']]);
  texts(['sum', '5\n\ntotal', 'Total 5', 'count']);
  errors(['x = sum']);
});

test('comments, labels, currency', () => {
  shows([['2+2 // four', '4'], ['2+2 # four', '4'], ['Rent: 1200', '1,200'], ['Rent 2024: 1200 + 50', '1,250'], ['a: b: 5', '5'],
    ['Buy 3 eggs: 2.50', '2.5'], ['Lunch 12:30: 15', '15'], ['€12.50', '12.5'], ['12.50€ * 2', '25'], ['€ 12', '12'], ['£5 + €5', '10'],
    ['-€5', '-5'], ['€-5', '-5'], ['12$', '12'], ['$.50', '0.5'], ['Rent: €1200', '1,200']]);
  shows([['12,50€', '12,5']], COMMA);
  kinds('comment', ['// x', '# 12', '  // 2+2']);
  shows([['7\n8\n9\n10\n11\n$5', '11']]);
  message('$5', /not exist/);
});

test('text versus error', () => {
  texts(['Groceries this week', 'Call the bank', 'Groceries', '2 apples', '5kg', 'Buy 3 eggs', 'Costs 2026:', 'Notes:', 'well-known',
    '- milk', '- 3 eggs', '1. Buy milk', 'Meeting at 10:30', '10:30', 'Hello!', 'Groceries, milk', "Bob's 3 cats", '---', '***', '===', '50% off',
    'Eggs (3)', 'Lunch (with Bob)', 'https://example.com', 'Note: call Bob', 'Dinner: 2 apples', '🛒 2', '10-12 holiday',
    'Meeting 10-12 in room 4', 'prev week', 'x =', '€', '(', 'Is 5 > 3?', 'eggs = 1\n3 eggs']);
  errors(['2 + * 3', '$9', '1/0', '0/0', '2 * foo', '2 +', '* 3', '2 + 3)', '2 & 3', '2 + 3 apples', 'Rent: 2 + * 3',
    'Rent: 1/0', '10^400', '1e308*10', '1/(1e308*10)', '0^-1', '(-8)^0.5', '()3', 'price = 3\nprice +', '1/(0.1+0.2-0.3)']);
  assert.match(last('1/0').error, /Division by zero/);
});

test('deep nesting does not blow the stack', () => {
  errors(['('.repeat(50000) + '1', '2^'.repeat(50000) + '1', '1' + '% of 1'.repeat(50000)]);
  shows([['('.repeat(50) + '1' + ')'.repeat(50), '1'], ['-'.repeat(50000) + '1', '1']]);
});

test('floating point noise stays out of display', () => {
  shows([['0.1 + 0.2', '0.3'], ['1.1 * 3', '3.3'], ['100 * 1.1', '110'], ['0.1 + 0.2 - 0.3', '0'], ['1.1 - 1', '0.1'], ['100 + 10%', '110']],
    { maxDecimals: 15 });
  assert.equal(last('0.1 + 0.2').value, 0.1 + 0.2);
  assert.ok(Object.is(last('0 * -1').value, 0));
});

test('format', () => {
  const cases = [
    [0.1 + 0.2, {}, '0.3'], [1234567.891, {}, '1,234,567.891'], [1234567.891, COMMA, '1.234.567,891'],
    [1234567.891, { grouping: false }, '1234567.891'], [-1234.5, {}, '-1,234.5'], [-0.5, {}, '-0.5'], [-0, {}, '0'], [100, {}, '100'],
    [-100, {}, '-100'], [999, {}, '999'], [1.005, { maxDecimals: 2 }, '1.01'], [2.5, { maxDecimals: 0 }, '3'], [0.4, { maxDecimals: 0 }, '0'],
    [0.5, { maxDecimals: 0 }, '1'], [-0.004, { maxDecimals: 2 }, '0'], [0.006, { maxDecimals: 2 }, '0.01'],
    [999.999, { maxDecimals: 2 }, '1,000'], [9.996, { maxDecimals: 2 }, '10'], [1 / 3, {}, '0.333333'], [2 / 3, {}, '0.666667'],
    [1.5e21, {}, '1.5e21'], [-1.5e21, {}, '-1.5e21'], [1.5e21, COMMA, '1,5e21'], [1.5e-10, {}, '1.5e-10'], [1e15, {}, '1e15'],
    [123456789012345, {}, '123,456,789,012,345'], [9.9999999e20, { maxDecimals: 2 }, '1e21'], [5e-324, {}, '4.940656e-324'],
    [NaN, {}, ''], [Infinity, {}, ''], [1.5, { maxDecimals: 'x' }, '1.5'], [1.5, { maxDecimals: -1 }, '1.5'], [1.23, { maxDecimals: 99 }, '1.23']
  ];
  for (const [v, o, expected] of cases) assert.equal(Calc.format(v, o), expected, `${v} ${JSON.stringify(o)}`);
  assert.equal(Calc.format(1234.5), '1,234.5');
  assert.equal(Calc.format(1234.5, null), '1,234.5');
});

test('plain', () => {
  assert.equal(Calc.plain(1234567.891), '1234567.891');
  assert.equal(Calc.plain(1234567.891, COMMA), '1234567,891');
  assert.equal(Calc.plain(1 / 3), '0.333333333333');
  assert.equal(Calc.plain(1 / 3, { maxDecimals: 2 }), '0.333333333333');
  assert.equal(Calc.plain(0.1 + 0.2), '0.3');
  assert.equal(Calc.plain(-0), '0');
  assert.equal(Calc.plain(-2.5), '-2.5');
  assert.equal(Calc.plain(123456789012345), '123456789012345');
  assert.equal(Calc.plain(1.5e21), '1.5e21');
  assert.equal(Calc.plain(NaN), '');
});

test('format and plain can be read back', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const o of [{}, COMMA]) {
    for (let i = 0; i < 3000; i++) {
      const v = (random() - 0.5) * Math.pow(10, Math.floor(random() * 50) - 20);
      const back = last(Calc.plain(v, o), o).value;
      assert.ok(Math.abs(back - v) <= Math.abs(v) * 1e-11, `${v} -> ${Calc.plain(v, o)} -> ${back}`);
      const shown = last(Calc.format(v, { ...o, grouping: false }), o).value;
      assert.ok(Math.abs(shown - v) <= Math.max(5.1e-7, Math.abs(v) * 1e-6), `${v} -> ${Calc.format(v, o)}`);
    }
  }
});

const TYPES = new Set(['number', 'operator', 'paren', 'ref', 'badref', 'variable', 'function', 'keyword', 'label', 'comment', 'text']);
function checkTokens(line, o) {
  const tokens = Calc.tokenize(line, o);
  let at = 0;
  let joined = '';
  for (const t of tokens) {
    assert.ok(TYPES.has(t.type), t.type);
    assert.ok(t.start >= at && t.end > t.start && t.end <= line.length, `${JSON.stringify(line)} ${JSON.stringify(tokens)}`);
    assert.equal(line.slice(at, t.start).trim(), '', `gap in ${JSON.stringify(line)}`);
    joined += line.slice(t.start, t.end);
    at = t.end;
  }
  assert.equal(joined.replace(/\s/g, ''), line.replace(/\s/g, ''));
  return tokens.map((t) => [t.type, line.slice(t.start, t.end)]);
}

test('tokenize: offsets', () => {
  for (const line of ['', '   ', '2 + 3', ' Rent : €1200 + 10% // note $1', '5 — 3', '5——3', '$1 + $? × $22', '1.2.3', '€ 12,50€', '👍 2 + 3', '2 + 👍',
    'a\u00a0= 5 − 2', 'max(1; 2, 3)', '10% van $1', 'foo # bar', ':::', '10:30', 'https://x.y', '$', '$$1', '€$1', '((', '5 mod 3 =', 'é = 2', '\ud800 2', '2√9² + ∛8³', '√', '√√', '²³', 'x² (1', 'Meeting notes ² draft']) {
    checkTokens(line);
    checkTokens(line, COMMA);
  }
});

test('tokenize: types', () => {
  const cases = [
    ['Rent: €12.50 + $1', [['label', 'Rent:'], ['number', '€12.50'], ['operator', '+'], ['ref', '$1']]],
    ['x = sqrt(9) # c', [['variable', 'x'], ['operator', '='], ['function', 'sqrt'], ['paren', '('], ['number', '9'], ['paren', ')'], ['comment', '# c']]],
    ['10% of $?', [['number', '10'], ['operator', '%'], ['keyword', 'of'], ['badref', '$?']]],
    ['7 mod ans', [['number', '7'], ['keyword', 'mod'], ['keyword', 'ans']]],
    ['2√9² + ∛8³', [['number', '2'], ['function', '√'], ['number', '9'], ['operator', '²'], ['operator', '+'], ['function', '∛'], ['number', '8'], ['operator', '³']]],
    ['Meeting notes ² draft', [['text', 'Meeting notes ² draft']]],
    ['Total', [['keyword', 'Total']]],
    ['5 — 3', [['number', '5'], ['operator', '—'], ['number', '3']]],
    ['Call the bank // now', [['text', 'Call the bank'], ['comment', '// now']]],
    ['2 apples', [['text', '2 apples']]],
    ['2 + foo', [['number', '2'], ['operator', '+'], ['variable', 'foo']]]
  ];
  for (const [line, expected] of cases) assert.deepEqual(checkTokens(line), expected, line);
  assert.deepEqual(Calc.tokenize(undefined), []);
});

// [formula, value], compared to 6 significant decimals
function near(cases, o) {
  for (const [text, expected] of cases) {
    const r = last(text, o);
    assert.equal(r.kind, 'value', `${JSON.stringify(text)} -> ${r.kind} ${r.error}`);
    assert.ok(Math.abs(r.value - expected) <= 1e-6 * Math.max(1, Math.abs(expected)), `${text} -> ${r.value}, not ${expected}`);
  }
}

test('Excel: maths functions', () => {
  near([['SQRT(16)', 4], ['POWER(2;10)', 1024], ['EXP(1)', Math.E], ['LN(EXP(3))', 3], ['LOG(100)', 2], ['LOG(8;2)', 3], ['LOG(125;5)', 3],
    ['LOG10(1000)', 3], ['ABS(-2)', 2], ['SIGN(-2)', -1], ['INT(-2.5)', -3], ['INT(8.9)', 8], ['TRUNC(-2.57;1)', -2.5], ['TRUNC(8.9)', 8],
    ['TRUNC(1289;-2)', 1200], ['ROUND(1.005;2)', 1.01], ['ROUND(-2.5;0)', -3], ['ROUND(2.675;2)', 2.68], ['ROUND(21.5;-1)', 20], ['ROUND(-1.475;2)', -1.48],
    ['ROUNDUP(3.14159;2)', 3.15], ['ROUNDUP(3.2;0)', 4], ['ROUNDUP(-3.14159;1)', -3.2], ['ROUNDUP(31415.92654;-2)', 31500], ['ROUNDUP(1.1;1)', 1.1],
    ['ROUNDDOWN(-3.999;0)', -3], ['ROUNDDOWN(3.14159;3)', 3.141], ['ROUNDDOWN(31415.92654;-2)', 31400],
    ['MROUND(10;3)', 9], ['MROUND(-10;-3)', -9], ['MROUND(1.3;0.2)', 1.4], ['MROUND(5;0)', 0],
    ['CEILING(2.1;0.5)', 2.5], ['CEILING(2.1)', 3], ['CEILING(-2.5;-2)', -4], ['CEILING(-2.5;2)', -2], ['CEILING(0.234;0.01)', 0.24], ['CEILING(3;0)', 0],
    ['FLOOR(-2.5;1)', -3], ['FLOOR(3.7;2)', 2], ['FLOOR(-2.5;-2)', -2], ['FLOOR(0.234;0.01)', 0.23], ['FLOOR(2.9)', 2],
    ['CEILING.MATH(24.3;5)', 25], ['CEILING.MATH(-8.1;2)', -8], ['FLOOR.MATH(24.3;5)', 20], ['FLOOR.MATH(-8.1;2)', -10], ['FLOOR.MATH(-8.1;-2)', -10],
    ['EVEN(1.5)', 2], ['EVEN(3)', 4], ['EVEN(2)', 2], ['EVEN(-1)', -2], ['EVEN(0)', 0], ['ODD(1.5)', 3], ['ODD(3)', 3], ['ODD(2)', 3], ['ODD(-2)', -3], ['ODD(0)', 1],
    ['MOD(-7;3)', 2], ['MOD(3;-2)', -1], ['MOD(-3;-2)', -1], ['MOD(3;2)', 1], ['MOD(5.5;0.1)', 0], ['QUOTIENT(5;2)', 2], ['QUOTIENT(-10;3)', -3],
    ['FACT(5)', 120], ['FACT(1.9)', 1], ['FACT(0)', 1], ['COMBIN(5;2)', 10], ['COMBIN(8;2)', 28], ['COMBIN(5;0)', 1], ['PERMUT(100;3)', 970200], ['PERMUT(3;2)', 6],
    ['GCD(24;36)', 12], ['GCD(5;0)', 5], ['GCD(7;1;3)', 1], ['LCM(5;2)', 10], ['LCM(24;36)', 72], ['LCM(5;0)', 0]]);
  errors(['SQRT(-1)', 'LOG(8;1)', 'LOG(8;-2)', 'LOG(0)', 'MOD(1;0)', 'QUOTIENT(1;0)', 'FLOOR(2;0)', 'CEILING(2.5;-2)', 'FLOOR(2.5;-2)', 'MROUND(5;-2)', 'COMBIN(2;3)',
    'COMBIN(-1;1)', 'GCD(-1;2)', 'FACT(-1)', 'COMBIN(1e9;5e8)', 'POWER(0;-1)', 'LCM(9007199254740991; 9007199254740990; 1e300)']);
});

test('Excel: trigonometry', () => {
  near([['SIN(30)', 0.5], ['COS(60)', 0.5], ['TAN(45)', 1], ['ASIN(0.5)', 30], ['ACOS(0.5)', 60], ['ATAN(1)', 45], ['ATAN2(1;1)', 45], ['ATAN2(-1;-1)', -135],
    ['ATAN2(0;2)', 90], ['SINH(1)', 1.1752012], ['COSH(4)', 27.308233], ['TANH(0.5)', 0.4621172], ['RADIANS(270)', 4.712389], ['DEGREES(PI())', 180]]);
  near([['SIN(PI()/2)', 1], ['ATAN2(1;1)', 0.785398163], ['RADIANS(270)', 4.712389], ['DEGREES(PI())', 180], ['SINH(1)', 1.1752012]], { angleUnit: 'rad' });
  errors(['ATAN2(0;0)', 'TAN(90)']);
});

test('Excel: statistics', () => {
  const set = '2;4;4;4;5;5;7;9';
  near([['SUM(1;2;3)', 6], ['AVERAGE(1;2;6)', 3], ['mean(1;2;6)', 3], ['MIN(3;1;2)', 1], ['MAX(3;1;2)', 3], ['COUNT(5;6;7)', 3], ['PRODUCT(5;15;30)', 2250],
    ['MEDIAN(1;3;2;4)', 2.5], ['MEDIAN(5;1;3)', 3], ['SUMSQ(3;4)', 25], [`STDEV(${set})`, 2.13809], [`STDEV.S(${set})`, 2.13809], [`STDEV.P(${set})`, 2],
    [`STDEVP(${set})`, 2], [`VAR(${set})`, 4.571429], [`VAR.S(${set})`, 4.571429], [`VAR.P(${set})`, 4], [`VARP(${set})`, 4]]);
  errors(['STDEV(1)', 'VAR.S(1)', 'SUM()', 'SUM(1;1/0)']);
});

test('Excel: logic, evaluated lazily', () => {
  shows([['IF(1; 2; 3)', '2'], ['IF(0; 2; 3)', '3'], ['IF(0; 2)', '0'], ['IF(5 > 3; 10%; 0)', '0.1'], ['0\nIF($1=0; 0; 100/$1)', '0'], ['4\nIF($1=0; 0; 100/$1)', '25'],
    ['IF(1; 2; foo)', '2'], ['IFERROR(1/0; 7)', '7'], ['IFERROR(8/2; 7)', '4'], ['IFERROR($9; 0)', '0'], ['1/0\nIFERROR($1; 0)', '0'], ['IFERROR(ROUND(); 3)', '3'],
    ['1/0\n2\nIFERROR(SUM($1:$2); 5)', '5'], ['IF(1; IF(0; 1/0; 4); 1/0) + 1', '5'], ['AND(1;1)', '1'], ['AND(1;0)', '0'], ['OR(0;1)', '1'], ['OR(0;0)', '0'],
    ['NOT(0)', '1'], ['NOT(5)', '0'], ['x = 12\nIF(AND(x > 10; x < 20); 1; 2)', '1'], ['TRUE', '1'], ['false', '0'], ['TRUE()', '1'], ['FALSE()', '0'],
    ['TRUE + TRUE', '2'], ['true = 7\ntrue', '7']]);
  message('IF(1/0; 1; 2)', /Division by zero/);
  message('IF(0; 2; 1/0)', /Division by zero/);
  message('IFERROR(1/0; 1/0)', /Division by zero/);
  message('1/0 + IFERROR(1/0; 7)', /Division by zero/);
  message('IF(1; "yes"; "no")', /quotes/);
});

test('Excel: finance', () => {
  near([['ROUND(PMT(5%/12;360;200000);2)', -1073.64], ['PMT(5%/12; 360; 200000)', -1073.643246], ['PMT(8%/12;10;10000;0;1)', -1030.164327], ['PMT(6%/12;216;0;50000)', -129.0811609],
    ['PMT(0;10;1000)', -100], ['FV(6%/12;120;-100)', 16387.93468], ['FV(6%/12;10;-200;-500;1)', 2581.403374], ['FV(0;10;-100)', 1000], ['PV(8%/12;240;-500)', 59777.14585],
    ['PV(0;10;-100)', 1000], ['NPER(1%;-100;1000)', 10.5886445], ['NPER(12%/12;-100;-1000;10000;1)', 59.6738657], ['NPER(0;-100;1000)', 10],
    ['PV(7%;10;PMT(7%;10;5000))', 5000], ['FV(7%;10;PMT(7%;10;5000);5000) + 1', 1]]);
  shows([['5%\n200000\nPMT($1/12; 360; $2)', '-1,073.643246'], ['rate = 5%\nPMT(rate/12; 30*12; 200000)', '-1,073.643246']]);
  errors(['PMT(1%;0;100)', 'NPER(1%;-1;1000)', 'NPER(0;0;1000)', 'PMT(1;2)', 'PMT(1;2;3;4;5;6)']);
});

test('Excel: calling conventions', () => {
  shows([['sqrt(16)', '4'], ['Sqrt(16)', '4'], ['SqRt(16)', '4'], ['PI()', '3.141593'], ['pi()*2', '6.283185'], ['2pi()', '6.283185'], ['2*PI(', '6.283185'], ['pi = 3\nPI()', '3.141593'],
    ['=SUM(1;2;3)', '6'], ['=2+3', '5'], ['= 2 + 3 =', '5'], ['Total: =SUM(1;2)', '3'], ['x = =SUM(1;2)', '3'], ['=SUM(1,2,3)', '6'], ['stdev.p(1;3)', '1'],
    ['1.5*STDEV.P(1;3)', '1.5'], ['IF (1 > 2; 3; 4)', '4']]);
  shows([['=ROUND(2,345; 2)', '2,35'], ['ROUND(2.345; 2)', '2,35'], ['SUM(1,5; 2,5)', '4'], ['STDEV.P(1,5;2,5)', '0,5'], ['MAX(1,5;IF(1>0;2,5;0))', '2,5']], COMMA);
  assert.equal(last('=x = 5').assigned, null);
  assert.equal(last('x = =SUM(1;2)').assigned, 'x');
  message('ROUND(1;2;3)', /^ROUND needs 1–2 values$/);
  message('SQRT()', /^SQRT needs 1 value$/);
  message('IF(1)', /^IF needs 2–3 values$/);
  message('Mod(1)', /^MOD needs 2 values$/);
  message('SUM()', /^SUM needs at least 1 value$/);
  for (const f of ['VLOOKUP(1;2)', 'VLOOKUP(a)', 'HLOOKUP("a"; 3)', 'NORM.DIST(1;2;3;1)', 'T.DIST.2T(1;2)', '=VLOOKUP(1;2)', '2 * foo()', 'bottle(s)']) message(f, /Unknown function/);
  for (const f of ['RAND()', 'RANDBETWEEN(1;6)', 'TODAY()', 'NOW()', '=now() + 1']) message(f, /Not supported here/);
  errors(['=foo', '=foo bar', '=Buy milk', 'SUM(1;2) apples']);
});

test('Excel: Dutch names', () => {
  shows([['SOM(1;2)', '3'], ['GEMIDDELDE(1;3)', '2'], ['WORTEL(16)', '4'], ['MACHT(2;3)', '8'], ['AFRONDEN(2,345;2)', '2,35'], ['ALS(1>2;3;4)', '4'], ['AANTAL(1;2)', '2'],
    ['MEDIAAN(1;2;6)', '2'], ['REST(-7;3)', '2'], ['GEHEEL(-2,5)', '-3'], ['1\n2\n=Som($1:$2)', '3']], COMMA);
  texts(['als het regent', 'Rest 5', 'Rest (3)', 'Geheel nieuw', 'macht', 'Als']);
});

test('function names stay usable as words and variables', () => {
  texts(['if 3 people come', 'and', 'Not now', 'Even 5', 'Count 3', 'Call John (mobile)', 'Not (3)', 'Salt and pepper', 'Today (3 things)', 'True story', 'Buy bottle(s) of milk',
    'mod podge 3', 'Rand', 'e.g. 3 eggs', '3true', 'a.'.repeat(30000)]);
  errors(['mod (3/']);
  shows([['rest = 5\nrest * 2', '10'], ['pv = 100\npv + PV(0;1;-1)', '101'], ['count = 4\ncount', '4'], ['7 mod(3)', '1'], ['2*MOD(7;4)', '6'], ['MOD(7;4) mod 2', '1'], ['7 mod MOD(7;4)', '1'],
    ['1\n2\ncount', '2'], ['1\n3\naverage', '2']]);
});

test('ranges', () => {
  const top = '1\n2\nwords\n\n6\n';
  shows([[top + 'SUM($1:$5)', '9'], [top + 'SUM($5:$1)', '9'], [top + 'AVERAGE($1:$2; 9)', '4'], [top + 'MAX($2:$5)', '6'], [top + 'COUNT($1:$5)', '3'], [top + 'COUNT($3:$4)', '0'],
    [top + 'SUM($3:$4)', '0'], [top + 'SUM($1 : $2)', '3'], [top + 'SUM($1:$2', '3'], [top + 'SUM($2:$2)', '2'], [top + 'Total: SUM($1:$5) + 1', '10'], [top + 'AND($1:$5)', '1'],
    [top + '=SUM($1:$2;$5) * 2', '18']]);
  assert.deepEqual(last(top + 'SUM($5:$2; $1; $3)').refs, [1, 2, 3, 4, 0]);
  message('1\n1/0\nSUM($1:$2)', /Line 2 has an error/);
  message('1\nSUM($1:$2)', /itself/);
  message('1\nSUM($1:$3)', /itself|not exist/);
  assert.match(lines('1\nSUM($3:$4)\n4\n5')[1].error, /below/);
  message('1\nSUM($1:$99999999999)', /./);
  message('1\nSUM($0:$1)', /not exist/);
  message('1\nSUM($1:$?)', /deleted/);
  message('1\n2\n$1:$2', /inside a function/);
  message('1\n2\n3 + $1:$2', /inside a function/);
  message('1\n2\nMAX(1 + $1:$2)', /inside a function/);
  message('1\n2\nROUND($1:$2)', /does not take a range/);
  errors(['1\nSUM($1:', '1\nSUM($1:5)', 'x\nAVERAGE($1:$1)']);
  shows([['5\n$1: 3', '3'], ['5\n$1: $1', '5'], ['Rent: 1200', '1,200']]);
  texts(['Lunch 12:30']);
});

test('ranges follow edits', () => {
  const old = '1\n2\n3\n4\nSUM($2:$4)';
  const after = (next, caret) => Calc.adjustReferences(old, next, caret).split('\n').at(-1);
  assert.equal(after('0\n' + old, 2), 'SUM($3:$5)');
  assert.equal(after('1\n2\n2.5\n3\n4\nSUM($2:$4)', 8), 'SUM($2:$5)');
  assert.equal(after('1\n2\n4\nSUM($2:$4)', 4), 'SUM($2:$3)');
  const cut = Calc.adjustReferences(old, '1\n3\n4\nSUM($2:$4)', 2);
  assert.equal(cut.split('\n').at(-1), 'SUM($?:$3)');
  message(cut, /deleted/);
});

test('comparisons', () => {
  shows([['5 > 3', '1'], ['5 < 3', '0'], ['3 <= 3', '1'], ['3 >= 4', '0'], ['3 <> 4', '1'], ['3 ≠ 3', '0'], ['3 ≤ 4', '1'], ['3 ≥ 4', '0'], ['3 != 3', '0'], ['3! =', '6'],
    ['0.1+0.2 = 0.3', '1'], ['0.1+0.2 > 0.3', '0'], ['0.1+0.2 <= 0.3', '1'], ['2+3 = 5', '1'], ['2 = 3', '0'], ['5\n$1 = 5', '1'], ['1 + 1 > 1', '1'], ['(5 > 3) + 1', '2'],
    ['3 > 2 > 1', '0'], ['100 + 10% = 110', '1'], ['x = 5\n(x = 5)', '1'], ['x = 5\nIF(x = 5; 1; 2)', '1'], ['x = 5\n=x = 6', '0'], ['x = 5\nx > 3', '1'], ['Check: 2 = 2', '1']]);
  const r = lines('x = 5\ny = x = 5\nx = 6\nx');
  assert.deepEqual(r.map((l) => [l.assigned, l.value]), [['x', 5], ['y', 1], ['x', 6], [null, 6]]);
  texts(['Weight < 80', 'love <3', 'I <3 you', '5 > 3 apples', '-> milk', '=> buy milk', '> quoted text', 'a <-> b', '<b>bold</b> text', 'Stock > 5 items', 'foo < bar', 'v2 <-> 3', '<', '=']);
  errors(['5 >', '> 5', '5 > foo', '3 < * 2', 'x = 5\nx >', '1/0 > 2', 'IF(foo > 3; 1; 2)']);
});

test('tokenize: formulas', () => {
  const cases = [
    ['=Sum($1:$?; TRUE)', [['operator', '='], ['function', 'Sum'], ['paren', '('], ['ref', '$1'], ['operator', ':'], ['badref', '$?'], ['operator', ';'], ['keyword', 'TRUE'], ['paren', ')']]],
    ['STDEV.P(1)', [['function', 'STDEV.P'], ['paren', '('], ['number', '1'], ['paren', ')']]],
    ['1 <= 2', [['number', '1'], ['operator', '<='], ['number', '2']]],
    ['som = WORTEL(4)', [['variable', 'som'], ['operator', '='], ['function', 'WORTEL'], ['paren', '('], ['number', '4'], ['paren', ')']]],
    ['PI() ≥ rest', [['function', 'PI'], ['paren', '('], ['paren', ')'], ['operator', '≥'], ['variable', 'rest']]],
    ['Rent: $1', [['label', 'Rent:'], ['ref', '$1']]],
    ['als het regent', [['text', 'als het regent']]]
  ];
  for (const [line, expected] of cases) assert.deepEqual(checkTokens(line), expected, line);
});

test('fuzz', () => {
  let seed = 42;
  const random = (n) => (seed = (seed * 16807) % 2147483647) % n;
  const atoms = ['0', '1', '2', '9', '10', '.', ',', ';', ':', '+', '-', '*', '/', '^', '%', '!', '(', ')', '=', '$', '$1', '$2', '$?', ' ', ' ', '\n',
    '\n', 'e', 'x', 'pi', 'ans', 'sum', '√', '∛', '²', '³', 'max(', 'sqrt(', 'fact(', 'round(', 'mod', ' of ', '—', '×', '€', '#', '//', '1e9', '👍', '\ud83d', 'foo', 'x = ',
    '<', '>', '=', ':', '<=', '<>', '≠', '$1:$2', 'SUM(', 'IF(', 'IFERROR(', 'STDEV.P(', 'AND(', 'PMT(', 'COMBIN(', 'MOD(', 'PI()', 'TRUE', 'NOW()', 'ZZ(', 'als', 'a', 'B', '"'];
  for (let i = 0; i < 15000; i++) {
    let text = '';
    for (let n = random(25); n >= 0; n--) text += atoms[random(atoms.length)];
    const o = { decimalSeparator: i % 2 ? ',' : '.', angleUnit: i % 3 ? 'deg' : 'rad' };
    const result = lines(text, o);
    const source = text.split('\n');
    assert.equal(result.length, source.length);
    result.forEach((r, index) => {
      assert.equal(r.index, index);
      assert.equal(r.kind === 'value', Number.isFinite(r.value) && r.display !== '', JSON.stringify(text));
      assert.equal(r.kind === 'error', r.error !== null);
      if (r.error) assert.ok(r.error.length <= 40, r.error);
      checkTokens(source[index], o);
    });
    const next = text.slice(random(text.length));
    const adjusted = Calc.adjustReferences(text, next, random(next.length + 1));
    assert.equal(adjusted.split('\n').length, next.split('\n').length);
  }
});

test('performance: 2000 lines under 50 ms', () => {
  const block = ['Rent: 1200 + 21%', 'price = 12.5 * 3', '$1 + price - 10%', 'some words here', 'sqrt(16) + max(1; 2; 3)', '2 * foo', 'sum', ''];
  const text = Array.from({ length: 2000 }, (_, i) => block[i % block.length]).join('\n');
  let best = Infinity;
  for (let i = 0; i < 8; i++) {
    const start = performance.now();
    Calc.evaluate(text);
    best = Math.min(best, performance.now() - start);
  }
  assert.ok(best < 50, `${best} ms`);
});

// '|' marks the caret in the new text.
function edit(oldText, marked, expected) {
  const caret = marked.indexOf('|');
  const newText = marked.replace('|', '');
  const result = Calc.adjustReferences(oldText, newText, caret);
  assert.equal(result, expected, JSON.stringify([oldText, marked]));
  return result;
}

test('adjustReferences: Enter', () => {
  edit('5\n6\n$1 + $2', '\n|5\n6\n$1 + $2', '\n5\n6\n$2 + $3'); // start of line
  edit('5\n67\n$1 + $2', '5\n6\n|7\n$1 + $2', '5\n6\n7\n$1 + $2'); // middle: the first half keeps the reference
  edit('5\n6\n$1 + $2', '5\n\n|6\n$1 + $2', '5\n\n6\n$1 + $3'); // end of line 1
  edit('5\n6\n$1 + $2', '5\n6\n|\n$1 + $2', '5\n6\n\n$1 + $2'); // end of line 2
  edit('5\n$1', '5\n\n|$1', '5\n\n$1'); // start of the referencing line
  edit('5\n6\n$2\n$3', '5\n\n|6\n$2\n$3', '5\n\n6\n$3\n$4'); // chained
});

test('adjustReferences: Backspace joining lines', () => {
  edit('5\n6\n7\n$1 + $2 + $3', '5|6\n7\n$1 + $2 + $3', '56\n7\n$1 + $1 + $2');
  edit('\n5\n$2', '|5\n$2', '5\n$1');
  edit('5\n\n6\n$1 + $3', '5|\n6\n$1 + $3', '5\n6\n$1 + $2');
});

test('adjustReferences: deleting lines', () => {
  edit('5\n6\n7\n$1 + $2 + $3', '5\n|7\n$1 + $2 + $3', '5\n7\n$1 + $? + $2');
  edit('5\n6\n$1', '|6\n$1', '6\n$?');
  edit('5\n$? + $1', '|\n5\n$? + $1', '\n5\n$? + $2');
});

test('adjustReferences: pasting and replacing', () => {
  edit('5\n6\n$1 + $2', '5\n1\n2\n3\n|6\n$1 + $2', '5\n1\n2\n3\n6\n$1 + $5');
  edit('5\n67\n$1 + $2', '5\n61\n2\n3|7\n$1 + $2', '5\n61\n2\n37\n$1 + $2');
  edit('1\n2\n3\n4\n$1+$2+$3+$4', '1\n9|\n4\n$1+$2+$3+$4', '1\n9\n4\n$1+$2+$2+$3');
  // References inside the pasted text are left alone.
  edit('5\n6\n$2', '5\n$1\n$2\n|6\n$2', '5\n$1\n$2\n6\n$4');
});

test('adjustReferences: nothing to change returns the input', () => {
  for (const [a, b] of [['5\n$1', '55\n$1'], ['5\n$1', '5\n$1'], ['5\n$1\n', '5\n$1\n\n7'], ['1\n2', '1\n\n2'], ['5\n$9', '\n5\n$9']]) {
    assert.equal(Calc.adjustReferences(a, b), b);
    assert.equal(Calc.adjustReferences(a, b, b.length), b);
  }
});

test('adjustReferences: digit growth', () => {
  const head = Array.from({ length: 10 }, (_, i) => String(i + 1));
  const old = [...head, '$9 + $10 + $1'].join('\n');
  assert.equal(Calc.adjustReferences(old, '0\n' + old, 2), ['0', ...head, '$10 + $11 + $2'].join('\n'));
  assert.equal(Calc.adjustReferences('0\n' + old.replace('$9 + $10 + $1', '$10 + $11'), old.replace('$9 + $10 + $1', '$10 + $11'), 0),
    [...head, '$9 + $10'].join('\n'));
});

test('adjustReferences: identical lines, with and without caret', () => {
  const old = '5\n5\n$2';
  const pasted = '5\n5\n5\n$2';
  edit(old, '5\n|5\n5\n$2', '5\n5\n5\n$3'); // pasted "5\n" at the very start
  edit(old, '5\n5\n5|\n$2', pasted); // pasted "\n5" after line 2
  assert.equal(Calc.adjustReferences(old, pasted), pasted); // no caret: assumed at the end of the run
  edit('5\n5\n5\n$3', '5\n|5\n$3', '5\n5\n$2'); // deleted the middle one
  edit('5\n5\n5\n$2', '5\n|5\n$2', '5\n5\n$?');
  edit('\n\n\n5\n$4', '\n|\n\n\n5\n$4', '\n\n\n\n5\n$5');
  // A caret that does not fit the edit (undo, odd values) is ignored.
  for (const caret of [0, -1, 999, NaN, null, '2']) assert.equal(Calc.adjustReferences('5\n6\n$2', '5\n1\n6\n$2', caret), '5\n1\n6\n$3');
});

test('adjustReferences: results survive an edit', () => {
  const old = '10\n20\n$1 + $2\n$3 * 2';
  const next = Calc.adjustReferences(old, 'Budget\n' + old, 7);
  assert.equal(last(next).value, last(old).value);
});

test('engine.js is pure ASCII, so a wrong charset cannot break it', () => {
  const source = require('node:fs').readFileSync(path.join(__dirname, '..', 'engine.js'), 'latin1');
  assert.doesNotMatch(source, /[^\x00-\x7f]/);
});
