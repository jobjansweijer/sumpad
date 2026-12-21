/*
 * Sumpad calculation engine: pure logic, no DOM, no dependencies.
 * Classic script; defines globalThis.CalcEngine (and module.exports in Node).
 *
 * TEXT OR ERROR? A line that yields no value is silent `text` or a visible `error`:
 *  1. It uses `$N` or `$?`: always `error`.
 *  2. It is a heading ("Costs 2026:") or contains a clock time ("Lunch 12:30"): `text`.
 *  3. It parses, but a name is unknown: `error` if something in it is clearly maths
 *     (number, root sign, function call, ans, pi, known variable, assignment), otherwise `text`.
 *     So "2 * foo" is an error; "foo", "well-known" and "- milk" are text.
 *  4. It does not parse and reads as prose, i.e. a word stands next to another
 *     word, a number or punctuation without an operator between them ("2 apples", "5kg",
 *     "Buy 3 eggs"): `text`. Exception: a line that does not start with a word and has a
 *     real sum in it ("2 + 3 apples") is an `error`. Unspaced - and / do not count as a
 *     sum there, because of dates and ranges ("10-12 holiday").
 *  5. Any other line that does not parse: `error` if it has something clearly maths in
 *     it, otherwise `text` ("---", "Hello!").
 *  The root signs count as clearly maths, so a lone one is an error, just like "2 +". The
 *  superscripts 2 and 3 do not: they also occur in units, so a line with only "20 m" plus a
 *  superscript 2 is text.
 *
 *  6. FORMULAS. A line starting with "=" is never prose. Nor is one that starts with a known
 *     function directly followed by "(", or that consists of one call. So "VLOOKUP(1;2)" and
 *     also "bottle(s)" are errors; "Call John (mobile)" and "Buy bottle(s) of milk" are text.
 *  7. COMPARISONS. "Weight < 80" and "love <3" are text: a comparison that starts with an
 *     unknown word is not taken for maths, unless it is inside a formula.
 *
 * This file is pure ASCII on purpose, so it survives being decoded with the wrong charset.
 * Write any other character as a \uNNNN escape.
 *
 * Unclosed "(" are closed at the end of the expression, so results show while typing.
 *
 * "=": one at the start or end of the expression is ignored. `name = ...` at the start is an
 * assignment, except after a leading "=". Every other "=" compares, so "(x = 5)", "2 = 3" and
 * "IF(x = 5; 1; 2)" do. "y = x = 5" stores the outcome of x = 5.
 *
 * ":": ends a label, except in a clock time and in a line range. It is a range between two
 * references without spaces ($2:$5), and after any reference inside brackets.
 */
(function (root) {
  'use strict';

  var defaultOptions = { decimalSeparator: '.', grouping: true, maxDecimals: 6, angleUnit: 'deg' };

  function readOptions(o) {
    o = o || {};
    var d = o.maxDecimals === undefined || o.maxDecimals === null ? NaN : Math.floor(Number(o.maxDecimals));
    return {
      comma: o.decimalSeparator === ',',
      grouping: o.grouping === undefined ? defaultOptions.grouping : !!o.grouping,
      maxDecimals: d >= 0 ? Math.min(d, 15) : defaultOptions.maxDecimals,
      rad: o.angleUnit === 'rad'
    };
  }

  // ---------------------------------------------------------------- numbers

  // Multiply by 10^k through the decimal representation, so no binary noise is added.
  function shift10(n, k) {
    var parts = String(n).split('e');
    return Number(parts[0] + 'e' + (Number(parts[1] || 0) + k));
  }

  // Drop the noise in the last digits: 7.999999999999999 -> 8.
  function denoise(x) {
    return Number.isInteger(x) ? x : Number(x.toPrecision(15));
  }

  // Round on the decimal value people see (1.005 -> 1.01). `fn` rounds the absolute value:
  // Math.round (half away from zero), Math.ceil (away from zero) or Math.floor (to zero).
  function roundTo(x, digits, fn) {
    if (!isFinite(x) || digits > 15 || (digits >= 0 && Number.isInteger(x))) return x;
    var r = shift10((fn || Math.round)(shift10(denoise(Math.abs(x)), digits)), -digits);
    return x < 0 ? -r : r;
  }

  // Positive x -> { digits, exp }, meaning d.ddd * 10^exp, rounded to `count`
  // significant digits, or to `count` decimals when `decimals` is set. In that case the
  // result can be zero (digits === '').
  function decimal(x, count, decimals) {
    var parts = (Number.isInteger(x) ? x.toExponential() : x.toExponential(14)).split('e');
    var digits = parts[0].replace('.', '');
    var exp = Number(parts[1]);
    if (decimals) count += exp + 1;
    if (count < digits.length) {
      var up = count >= 0 && digits.charCodeAt(count) >= 53;
      var kept = count > 0 ? digits.slice(0, count) : '';
      if (up) {
        var i = kept.length - 1;
        while (i >= 0 && kept[i] === '9') i--;
        if (i < 0) {
          kept = '1';
          exp += 1;
        } else {
          kept = kept.slice(0, i) + String(Number(kept[i]) + 1);
        }
      }
      digits = kept;
    }
    return { digits: digits.replace(/0+$/, ''), exp: exp };
  }

  function positional(d) {
    if (!d.digits) return ['0', ''];
    if (d.exp < 0) return ['0', '0'.repeat(-d.exp - 1) + d.digits];
    var padded = d.digits.padEnd(d.exp + 1, '0');
    return [padded.slice(0, d.exp + 1), padded.slice(d.exp + 1)];
  }

  function exponential(x, count, point) {
    var d = decimal(x, count);
    return d.digits[0] + (d.digits.length > 1 ? point + d.digits.slice(1) : '') + 'e' + d.exp;
  }

  function group(digits, separator) {
    var out = digits.slice(-3);
    for (var i = digits.length - 3; i > 0; i -= 3) {
      out = digits.slice(Math.max(0, i - 3), i) + separator + out;
    }
    return out;
  }

  function formatWith(value, o) {
    if (typeof value !== 'number' || !isFinite(value)) return '';
    if (value === 0) return '0';
    var x = Math.abs(value);
    var point = o.comma ? ',' : '.';
    var sign = value < 0 ? '-' : '';
    if (x >= 1e15 || x < Math.pow(10, -Math.max(6, o.maxDecimals))) {
      return sign + exponential(x, o.maxDecimals + 1, point);
    }
    var parts = Number.isInteger(x) ? [String(x), ''] : positional(decimal(x, o.maxDecimals, true));
    if (parts[0] === '0' && !parts[1]) return '0';
    if (o.grouping) parts[0] = group(parts[0], o.comma ? '.' : ',');
    return sign + parts[0] + (parts[1] ? point + parts[1] : '');
  }

  function format(value, options) {
    return formatWith(value, readOptions(options));
  }

  function plain(value, options) {
    if (typeof value !== 'number' || !isFinite(value)) return '';
    if (value === 0) return '0';
    var point = readOptions(options).comma ? ',' : '.';
    var x = Math.abs(value);
    var sign = value < 0 ? '-' : '';
    if (Number.isSafeInteger(x)) return sign + x;
    if (x >= 1e15 || x < 1e-6) return sign + exponential(x, 12, point);
    // Never round away integer digits, even when there are more than 12 of them.
    var parts = positional(decimal(x, Math.max(12, Math.floor(Math.log10(x)) + 1)));
    return sign + parts[0] + (parts[1] ? point + parts[1] : '');
  }

  // ---------------------------------------------------------------- functions

  function Fail(message) {
    this.message = message;
  }

  function clip(s) {
    var chars = Array.from(s);
    return chars.length > 16 ? chars.slice(0, 15).join('') + '\u2026' : s;
  }

  function quote(s) {
    return "'" + clip(s) + "'";
  }

  function factorial(n) {
    if (isNaN(n)) return n;
    n = denoise(n);
    if (n < 0 || !Number.isInteger(n)) throw new Fail('Factorial needs a whole number \u2265 0');
    if (n > 170) return Infinity;
    var r = 1;
    for (var i = 2; i <= n; i++) r *= i;
    return r;
  }

  function power(a, b) {
    if (a === 0 && b < 0) throw new Fail('Division by zero');
    return Math.pow(a, b);
  }

  function nthRoot(x, n) {
    if (n === 0) throw new Fail('Division by zero');
    var odd = Number.isInteger(n) && n % 2 !== 0;
    var r = x < 0 && odd ? -power(-x, 1 / n) : power(x, 1 / n);
    var whole = Math.round(r);
    return Math.pow(whole, n) === x ? whole : r;
  }

  // sin(180 degrees) and sin(pi) are 0, not 1.2e-16.
  function trig(fn) {
    return function (x, o) {
      var r = fn(o.rad ? x : ((x % 360) * Math.PI) / 180);
      return Math.abs(r) < 1e-15 && Math.abs(x) > 1e-9 ? 0 : r;
    };
  }

  function arc(fn) {
    return function (x, o) {
      return o.rad ? fn(x) : (fn(x) * 180) / Math.PI;
    };
  }

  function add(a, b) {
    var r = a + b;
    // What is left after cancelling is only noise: 0.1 + 0.2 - 0.3 is 0.
    return Math.abs(r) < 1e-15 * Math.max(Math.abs(a), Math.abs(b)) ? 0 : r;
  }

  function total(args) {
    return args.reduce(add, 0);
  }

  function whole(x, name) {
    x = Math.trunc(denoise(x)); // Excel drops decimals here
    if (Math.abs(x) > Number.MAX_SAFE_INTEGER) throw new Fail('Number too large');
    if (x < 0) throw new Fail(name + ' needs numbers \u2265 0');
    return x;
  }

  function divide(a, b) {
    if (b === 0) throw new Fail('Division by zero');
    return a / b;
  }

  // The result takes the sign of the divisor, as in Excel.
  function modulo(n, d) {
    if (d === 0) throw new Fail('Division by zero');
    if (Number.isInteger(n) && Number.isInteger(d)) {
      var r = n % d;
      return r !== 0 && r < 0 !== d < 0 ? r + d : r;
    }
    return add(n, -d * Math.floor(denoise(n / d)));
  }

  function logBase(x, base) {
    if (x <= 0 || base <= 0) throw new Fail('Logarithm needs a number above 0');
    if (base === 1) throw new Fail('Division by zero');
    if (base === 10) return Math.log10(x);
    if (base === 2) return Math.log2(x);
    var r = Math.log(x) / Math.log(base);
    return Math.pow(base, Math.round(r)) === x ? Math.round(r) : r;
  }

  // CEILING and FLOOR: `fn` is applied to the number of steps.
  function toMultiple(x, step, fn) {
    if (step === 0) return 0;
    if (x > 0 && step < 0) throw new Fail('Signs do not match');
    return denoise(fn(denoise(x / step)) * step);
  }

  // Number of ways to pick k out of n, in order (PERMUT) or not (COMBIN).
  function choose(n, k, ordered, name) {
    n = whole(n, name);
    k = whole(k, name);
    if (k > n) throw new Fail('Cannot pick more than there are');
    if (!ordered) k = Math.min(k, n - k);
    var r = 1;
    for (var i = 1; i <= k && isFinite(r); i++) {
      r = ordered ? r * (n - i + 1) : (r * (n - k + i)) / i;
    }
    return Math.round(r);
  }

  function gcd(a, b) {
    while (b) {
      var rest = a % b;
      a = b;
      b = rest;
    }
    return a;
  }

  function mean(a) {
    if (!a.length) throw new Fail('No values');
    return total(a) / a.length;
  }

  function variance(a, sample) {
    if (a.length < (sample ? 2 : 1)) throw new Fail(sample ? 'Needs at least 2 values' : 'No values');
    var m = mean(a);
    var squares = a.reduce(function (sum, x) { return sum + (x - m) * (x - m); }, 0);
    return squares / (sample ? a.length - 1 : a.length);
  }

  function median(a) {
    if (!a.length) throw new Fail('No values');
    var sorted = a.slice().sort(function (x, y) { return x - y; });
    var mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  // Annuities. All four solve: pv*g + pmt*(1 + rate*type)*(g - 1)/rate + fv = 0, with
  // g = (1 + rate)^nper. Money received is positive, money paid is negative.
  function growth(rate, nper) { // g - 1, accurate for tiny rates too
    return rate > -1 ? Math.expm1(nper * Math.log1p(rate)) : Math.pow(1 + rate, nper) - 1;
  }

  function timing(rate, type) {
    return type ? 1 + rate : 1;
  }

  function pmt(a) {
    var rate = a[0], nper = a[1], pv = a[2], fv = a[3] || 0;
    if (rate === 0) return divide(-(pv + fv), nper);
    var g = growth(rate, nper);
    return divide(-(pv * (g + 1) + fv) * rate, timing(rate, a[4]) * g);
  }

  function futureValue(a) {
    var rate = a[0], nper = a[1], pay = a[2], pv = a[3] || 0;
    if (rate === 0) return -(pv + pay * nper);
    var g = growth(rate, nper);
    return -(pv * (g + 1) + (pay * timing(rate, a[4]) * g) / rate);
  }

  function presentValue(a) {
    var rate = a[0], nper = a[1], pay = a[2], fv = a[3] || 0;
    if (rate === 0) return -(fv + pay * nper);
    var g = growth(rate, nper);
    return divide(-(fv + (pay * timing(rate, a[4]) * g) / rate), g + 1);
  }

  function periods(a) {
    var rate = a[0], pay = a[1], pv = a[2], fv = a[3] || 0;
    if (rate === 0) return divide(-(pv + fv), pay);
    var flow = (pay * timing(rate, a[4])) / rate;
    var ratio = divide(flow - fv, flow + pv);
    if (ratio <= 0 || rate <= -1) throw new Fail('This is never paid off');
    return Math.log(ratio) / Math.log1p(rate);
  }

  // Lower-case name -> { min, max, fn(values, options), ranges, lazy }.
  // ranges: takes any number of values, and line ranges such as $2:$5.
  // lazy: fn gets the arguments as { value, error }, so it can ignore a failed one.
  var FUNCTIONS = new Map();

  function define(names, min, max, fn, extra) {
    names.split(' ').forEach(function (name) {
      FUNCTIONS.set(name, {
        min: min, max: max, fn: fn, ranges: extra === 'ranges', lazy: extra === 'lazy'
      });
    });
  }

  function unary(names, fn) {
    define(names, 1, 1, function (a, o) { return fn(a[0], o); });
  }

  function variadic(names, fn) {
    define(names, 1, Infinity, fn, 'ranges');
  }

  function rounding(names, fn) {
    define(names, 1, 2, function (a) {
      var digits = a.length > 1 ? a[1] : 0;
      if (!Number.isInteger(digits)) throw new Fail('Digits must be a whole number');
      return roundTo(a[0], digits, fn);
    });
  }

  function optional(a, i, fallback) {
    return a.length > i ? a[i] : fallback;
  }

  unary('sqrt wortel', Math.sqrt);
  unary('cbrt', Math.cbrt);
  unary('abs', Math.abs);
  unary('sign', Math.sign);
  unary('exp', Math.exp);
  unary('int geheel', function (x) { return Math.floor(denoise(x)); });
  unary('even', function (x) { return Math.sign(x) * 2 * Math.ceil(denoise(Math.abs(x) / 2)); });
  unary('odd', function (x) {
    var up = Math.ceil(denoise(Math.abs(x)));
    return (x < 0 ? -1 : 1) * (up % 2 ? up : up + 1);
  });
  unary('fact', function (x) { return factorial(Math.trunc(denoise(x))); });
  unary('ln', function (x) { return logBase(x, Math.E); });
  unary('log2', function (x) { return logBase(x, 2); });
  unary('log10', function (x) { return logBase(x, 10); });
  define('log', 1, 2, function (a) { return logBase(a[0], optional(a, 1, 10)); });
  define('pow power macht', 2, 2, function (a) { return power(a[0], a[1]); });
  define('root', 2, 2, function (a) { return nthRoot(a[0], a[1]); });
  define('mod rest', 2, 2, function (a) { return modulo(a[0], a[1]); });
  define('quotient', 2, 2, function (a) { return Math.trunc(denoise(divide(a[0], a[1]))); });
  define('combin', 2, 2, function (a) { return choose(a[0], a[1], false, 'COMBIN'); });
  define('permut', 2, 2, function (a) { return choose(a[0], a[1], true, 'PERMUT'); });

  rounding('round afronden', Math.round);
  rounding('roundup', Math.ceil);
  rounding('rounddown trunc', Math.floor);
  define('mround', 2, 2, function (a) {
    if (a[0] === 0 || a[1] === 0) return 0;
    if (a[0] < 0 !== a[1] < 0) throw new Fail('Signs do not match');
    return denoise(roundTo(a[0] / a[1], 0) * a[1]);
  });
  define('ceiling ceil', 1, 2, function (a) { return toMultiple(a[0], optional(a, 1, 1), Math.ceil); });
  define('floor', 1, 2, function (a) {
    if (a[1] === 0) throw new Fail('Division by zero');
    return toMultiple(a[0], optional(a, 1, 1), Math.floor);
  });
  // The .MATH versions ignore the sign of the step.
  define('ceiling.math', 1, 2, function (a) { return toMultiple(a[0], Math.abs(optional(a, 1, 1)), Math.ceil); });
  define('floor.math', 1, 2, function (a) { return toMultiple(a[0], Math.abs(optional(a, 1, 1)), Math.floor); });

  var sin = trig(Math.sin);
  var cos = trig(Math.cos);
  unary('sin', sin);
  unary('cos', cos);
  unary('tan', function (x, o) {
    var c = cos(x, o);
    if (c === 0) throw new Fail('Tangent is undefined here');
    return sin(x, o) / c;
  });
  unary('asin', arc(Math.asin));
  unary('acos', arc(Math.acos));
  unary('atan', arc(Math.atan));
  define('atan2', 2, 2, function (a, o) { // Excel's order: x first
    if (a[0] === 0 && a[1] === 0) throw new Fail('Division by zero');
    return arc(function (y) { return Math.atan2(y, a[0]); })(a[1], o);
  });
  unary('sinh', Math.sinh);
  unary('cosh', Math.cosh);
  unary('tanh', Math.tanh);
  unary('radians', function (x) { return (x * Math.PI) / 180; });
  unary('degrees', function (x) { return (x * 180) / Math.PI; });

  // A range can turn out to be empty; like Excel, most of these then give 0.
  variadic('sum som', total);
  variadic('avg average mean gemiddelde', mean);
  variadic('min', function (a) { return a.length ? a.reduce(function (x, y) { return Math.min(x, y); }) : 0; });
  variadic('max', function (a) { return a.length ? a.reduce(function (x, y) { return Math.max(x, y); }) : 0; });
  variadic('count aantal', function (a) { return a.length; });
  variadic('gcd', function (a) {
    return a.reduce(function (r, x) { return gcd(r, whole(x, 'GCD')); }, 0);
  });
  variadic('lcm', function (a) {
    return a.reduce(function (r, x) {
      x = whole(x, 'LCM');
      return r && x ? (r / gcd(r, x)) * x : 0;
    }, 1);
  });
  variadic('product', function (a) { return a.length ? a.reduce(function (x, y) { return x * y; }) : 0; });
  variadic('median mediaan', median);
  variadic('sumsq', function (a) { return a.reduce(function (sum, x) { return sum + x * x; }, 0); });
  variadic('var var.s', function (a) { return variance(a, true); });
  variadic('varp var.p', function (a) { return variance(a, false); });
  variadic('stdev stdev.s', function (a) { return Math.sqrt(variance(a, true)); });
  variadic('stdevp stdev.p', function (a) { return Math.sqrt(variance(a, false)); });

  function truth(x) {
    return x !== 0;
  }

  function need(arg) {
    if (arg.error !== null) throw new Fail(arg.error);
    return arg.value;
  }

  define('if als', 2, 3, function (a) {
    if (truth(need(a[0]))) return need(a[1]);
    return a.length > 2 ? need(a[2]) : 0;
  }, 'lazy');
  define('iferror', 2, 2, function (a) { return a[0].error === null ? a[0].value : need(a[1]); }, 'lazy');
  variadic('and', function (a) {
    if (!a.length) throw new Fail('No values');
    return a.every(truth) ? 1 : 0;
  });
  variadic('or', function (a) {
    if (!a.length) throw new Fail('No values');
    return a.some(truth) ? 1 : 0;
  });
  unary('not', function (x) { return truth(x) ? 0 : 1; });

  define('pmt', 3, 5, pmt);
  define('fv', 3, 5, futureValue);
  define('pv', 3, 5, presentValue);
  define('nper', 3, 5, periods);

  // The note is evaluated again on every keystroke, so these would never stand still.
  var VOLATILE = new Set(['rand', 'randbetween', 'today', 'now']);

  // Names that mean a function even without brackets: "sqrt 9" gets a hint. The others are
  // also ordinary words (if, and, not, rest, count) and are left to the prose rules.
  var UNMISTAKABLE = new Set(('sqrt cbrt abs round floor ceil trunc sign ln log log2 exp sin cos tan ' +
    'asin acos atan min max pow root fact mod').split(' '));

  // Is the name at toks[i] a call of a known function? "SUM(1;2)" is. With a space before
  // the bracket, everyday words need a formula in it: "IF ($1 > 3; 1; 2)", not "Rest (3)".
  function isCall(toks, i) {
    var next = toks[i + 1];
    if (next === undefined || next.t !== 'open' || toks[i].t !== 'name') return false;
    var lower = toks[i].v.toLowerCase();
    if (!FUNCTIONS.has(lower)) return false;
    if (next.start === toks[i].end || UNMISTAKABLE.has(lower) || lower === 'sum' || lower === 'avg') return true;
    for (var k = i + 2, depth = 1; k < toks.length && depth > 0; k++) {
      var t = toks[k].t;
      if (t === 'open') depth++;
      else if (t === 'close') depth--;
      else if (t === 'sep' || t === 'cmp' || t === 'ref' || t === 'badref') return true;
    }
    return false;
  }

  var AGGREGATES = new Map([
    ['sum', 'sum'], ['total', 'sum'], ['som', 'sum'], ['totaal', 'sum'],
    ['avg', 'avg'], ['average', 'avg'], ['gem', 'avg'], ['gemiddelde', 'avg'],
    ['count', 'count'], ['aantal', 'count']
  ]);

  // Built-in names ignore case, because the iOS keyboard capitalises the first letter.
  // `e` does not: a lone "E" is far more likely to be a letter than Euler's number.
  var CONSTANTS = new Map([['pi', Math.PI], ['\u03c0', Math.PI], ['true', 1], ['false', 0]]);

  function constant(name) {
    return name === 'e' ? Math.E : CONSTANTS.get(name.toLowerCase());
  }

  function isBoolean(name) {
    var lower = name.toLowerCase();
    return lower === 'true' || lower === 'false';
  }

  function isAns(name) {
    var n = name.toLowerCase();
    return n === 'ans' || n === 'prev';
  }

  // ---------------------------------------------------------------- lexer

  // Internal token: { t, start, end, v }. Types: num, op, eq, open, close, sep, colon,
  // ref, badref, range (the colon in $2:$5), cmp, name,
  // root (square or cube root sign), cur (ignored currency sign), bad. Offsets refer to the
  // original line.
  // Minus sign and en dash; multiplication sign, middle dot and bullet operator; division
  // sign; superscripts 2 and 3.
  var OPERATORS = {
    '+': '+', '-': '-', '\u2212': '-', '\u2013': '-', '*': '*', '\u00d7': '*', '\u00b7': '*', '\u2219': '*',
    '/': '/', '\u00f7': '/', '^': '^', '%': '%', '!': '!', '\u00b2': '\u00b2', '\u00b3': '\u00b3'
  };
  // Square root and cube root sign
  var ROOTS = { '\u221a': 'sqrt', '\u221b': 'cbrt' };
  var SPACE = /\s/;
  var WORD = /[A-Za-z][A-Za-z0-9_]*/y;
  var NAME = /\p{L}[\p{L}\p{M}0-9_]*/uy;
  var DOTTED = /[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]{1,16}){1,3}(?=\()/y; // bounded: "a.a.a.a..." must stay fast
  var COMPARE = /<=|>=|<>|[<>\u2260\u2264\u2265]/y;
  // Not equal, less or equal, greater or equal
  var COMPARISONS = { '\u2260': '<>', '\u2264': '<=', '\u2265': '>=' };
  var REF = /\$(\d+|\?)/y;
  var NUM_POINT = /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+\-\u2212\u2013]?\d+)?/y;
  var NUM_COMMA = /(?:\d+(?:[.,]\d+|\.)?|[.,]\d+)(?:[eE][+\-\u2212\u2013]?\d+)?/y;
  var JUNK_POINT = /(?:\.\d[\d.]*)/y;
  var JUNK_COMMA = /(?:[.,]\d[\d.,]*)/y;

  // Cheap tests that keep the regular expressions away from most characters: this code
  // runs for the whole note on every keystroke.
  function mayBeNumber(c) {
    return (c >= '0' && c <= '9') || c === '.' || c === ',';
  }

  function isAsciiLetter(c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
  }

  function matchAt(re, s, i) {
    re.lastIndex = i;
    return re.exec(s);
  }

  // Plain ASCII words skip the much slower Unicode expression. Names with dots exist only
  // as functions: STDEV.P(...).
  function matchName(s, i) {
    var m = isAsciiLetter(s[i]) ? matchAt(WORD, s, i) : null;
    if (m && s[i + m[0].length] === '.') return matchAt(DOTTED, s, i) || m;
    var after = m && s.charCodeAt(i + m[0].length);
    return m && !(after > 127) ? m : matchAt(NAME, s, i);
  }

  // Does an operand end here, so that an infix operator can follow?
  function endsOperand(t) {
    if (t === undefined) return false;
    if (t.t === 'op') return t.v === '%' || t.v === '!' || isSuperscript(t);
    return t.t === 'num' || t.t === 'close' || t.t === 'ref' || t.t === 'badref' || t.t === 'name';
  }

  function lex(s, end, o) {
    var out = [];
    var i = 0;
    var m;
    function push(t, stop, v) {
      out.push({ t: t, start: i, end: stop, v: v });
      i = stop;
    }
    while (i < end) {
      var c = s[i];
      if (c === ' ') {
        i++;
      } else if ((c < '!' || c > '~') && SPACE.test(c)) {
        i++;
      } else if (mayBeNumber(c) && (m = matchAt(o.comma ? NUM_COMMA : NUM_POINT, s, i))) {
        var stop = i + m[0].length;
        var value = Number(m[0].replace(',', '.').replace(/[\u2212\u2013]/, '-'));
        var junk = mayBeNumber(s[stop] || '') && matchAt(o.comma ? JUNK_COMMA : JUNK_POINT, s, stop);
        if (junk) {
          stop += junk[0].length;
          value = NaN; // 1.2.3
        } else if (o.comma && s[stop] === ',' && !s.slice(stop + 1, end).trim()) {
          stop++; // "5," while the decimals are still being typed
        }
        push('num', stop, value);
      } else if (c === '!' && s[i + 1] === '=' && s[i + 2] !== '=' && s.slice(i + 2, end).trim()) {
        push('cmp', i + 2, '<>'); // "5 != 3"; but "5! =" is a factorial
      } else if (OPERATORS[c]) {
        push('op', i + 1, OPERATORS[c]);
      } else if (ROOTS[c]) {
        push('root', i + 1, ROOTS[c]);
      } else if (c === '\u2014') { // em dash: iOS makes it out of --
        push('op', i + 1, '-');
        push('op', i, '-'); // zero width: tokenize() leaves it out
      } else if (c === '(') {
        push('open', i + 1);
      } else if (c === ')') {
        push('close', i + 1);
      } else if (c === ';' || c === ',') {
        push('sep', i + 1, c);
      } else if (c === '=') {
        push('eq', i + 1);
      } else if (c === ':') {
        push('colon', i + 1);
      } else if ((c === '<' || c === '>' || COMPARISONS[c]) && (m = matchAt(COMPARE, s, i))) {
        push('cmp', i + m[0].length, COMPARISONS[c] || m[0]);
      } else if (c === '$' && (m = matchAt(REF, s, i))) {
        push(m[1] === '?' ? 'badref' : 'ref', i + m[0].length, Number(m[1]));
      } else if ((m = matchName(s, i))) {
        var word = m[0].toLowerCase();
        var prev = out[out.length - 1];
        if (word === 'mod' && (endsOperand(prev) || !/^\s*\(/.test(s.slice(i + 3, end)))) {
          push('op', i + m[0].length, 'mod');
        } else if ((word === 'of' || word === 'van') && prev && prev.t === 'op' && prev.v === '%') {
          push('op', i + m[0].length, 'of');
        } else {
          push('name', i + m[0].length, m[0]);
        }
      } else {
        push('bad', i + (s.codePointAt(i) > 0xffff ? 2 : 1), c);
      }
    }
    // Currency signs next to a number are decoration.
    for (var k = 0; k < out.length; k++) {
      var tok = out[k];
      if (tok.t !== 'bad' || '\u20ac\u00a3$'.indexOf(tok.v) < 0) continue;
      var before = out[k - 1];
      var after = out[k + 1];
      if (after && after.t === 'op' && after.v === '-') after = out[k + 2];
      var loose = tok.v !== '$'; // a euro sign, a space and 12 is fine; "$ 5" is too close to a reference
      if ((before && before.t === 'num' && (loose || before.end === tok.start)) ||
          (after && after.t === 'num' && (loose || after.start === tok.end))) {
        tok.t = 'cur';
      }
    }
    return out;
  }

  var TIME = /\b\d{1,2}:\d{2}(?::\d{2})?\b/g;

  function isRef(t) {
    return t !== undefined && (t.t === 'ref' || t.t === 'badref');
  }

  // Tell the colon of a line range from the colon of a label.
  function markRanges(tokens) {
    var depth = 0;
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      if (t.t === 'open') depth++;
      else if (t.t === 'close') depth = Math.max(0, depth - 1);
      else if (t.t === 'colon' && isRef(tokens[i - 1])) {
        var next = tokens[i + 1];
        var tight = isRef(next) && tokens[i - 1].end === t.start && t.end === next.start;
        if (depth > 0 || tight) t.t = 'range';
      }
    }
  }

  function startsWithEquals(toks) {
    return toks.length > 1 && toks[0].t === 'eq' && toks[1].t !== 'eq' && toks[1].t !== 'cmp';
  }

  // Split a line into label, expression and comment.
  function split(line, o) {
    var slash = line.indexOf('//');
    var hash = line.indexOf('#');
    var end = slash < 0 ? hash : hash < 0 ? slash : Math.min(slash, hash);
    if (end < 0) end = line.length;
    var tokens = lex(line, end, o);
    markRanges(tokens);
    var times = [];
    if (tokens.some(function (t) { return t.t === 'colon'; })) {
      var code = line.slice(0, end);
      var m;
      TIME.lastIndex = 0;
      while ((m = TIME.exec(code))) times.push([m.index, m.index + m[0].length]);
    }
    // An expression cannot contain a colon, so only the last one can end a label.
    // The colon of a clock time (12:30) does not separate anything.
    var from = 0;
    var hasTime = false;
    for (var i = tokens.length - 1; i >= 0; i--) {
      if (tokens[i].t !== 'colon') continue;
      var at = tokens[i].start;
      if (times.some(function (r) { return at >= r[0] && at < r[1]; })) {
        hasTime = true;
      } else {
        from = i + 1;
        break;
      }
    }
    var body = tokens.slice(from).filter(function (t) { return t.t !== 'cur'; });
    if (body.length > 1 && body[body.length - 1].t === 'eq') body.pop();
    var formula = startsWithEquals(body);
    if (formula) body.shift();
    var assigned = null;
    if (!formula && body.length > 2 && body[0].t === 'name' && body[1].t === 'eq') assigned = body[0].v;
    var expr = assigned === null ? body : body.slice(2);
    if (startsWithEquals(expr)) expr.shift(); // x = =SUM(1;2)
    return {
      tokens: tokens,
      from: from, // index in tokens where the expression starts; > 0 means a label
      body: body,
      expr: expr,
      formula: formula, // typed with a leading "=", as in Excel
      assigned: assigned,
      hasTime: hasTime,
      codeEnd: end
    };
  }

  // ---------------------------------------------------------------- parser

  function isSuperscript(t) {
    return t.t === 'op' && (t.v === '\u00b2' || t.v === '\u00b3');
  }

  // 0.1 + 0.2 = 0.3 holds, so < and > do not see a difference there either.
  function compare(op, a, b) {
    if (isNaN(a) || isNaN(b)) return NaN;
    var equal = Math.abs(a - b) <= 1e-12 * Math.max(Math.abs(a), Math.abs(b));
    var yes = op === '=' ? equal
      : op === '<>' ? !equal
      : op === '<' ? a < b && !equal
      : op === '>' ? a > b && !equal
      : op === '<=' ? a < b || equal
      : a > b || equal;
    return yes ? 1 : 0;
  }

  var MAX_DEPTH = 100;

  // Recursive descent, evaluating as it goes. A syntax error is thrown as Fail; anything
  // else that goes wrong is kept in this.error, so callers can tell the two apart.
  // `scope` is null when only the syntax matters (tokenize): every name is then valid.
  // this.pct: the value just parsed is a bare percentage (10%), which + and - take
  // relative to their left operand.
  function Parser(line, toks, scope, o) {
    this.line = line;
    this.toks = toks;
    this.pos = 0;
    this.scope = scope;
    this.o = o;
    this.error = null;
    this.unknown = false;
    this.pct = false;
    this.depth = 0;
  }

  Parser.prototype = {
    fail: function (message) {
      if (this.error === null) this.error = message;
      return NaN;
    },

    // Overflow and domain errors become errors where they happen.
    check: function (v) {
      if (isNaN(v)) return this.fail('Not a real number');
      if (!isFinite(v)) return this.fail('Number too large');
      return v;
    },

    isOp: function (v) {
      var t = this.toks[this.pos];
      return t !== undefined && t.t === 'op' && t.v === v;
    },

    unexpected: function () {
      var t = this.toks[this.pos];
      if (!t) return new Fail('Incomplete expression');
      var prev = this.toks[this.pos - 1];
      if (t.t === 'range') return new Fail('A range only works inside a function');
      if (t.t === 'bad' && '"\u201c\u201d\u201e'.indexOf(t.v) >= 0) return new Fail('Text in quotes is not supported');
      if (t.t === 'sep' && t.v === ',') {
        return new Fail(this.o.comma ? "Use ';' between arguments" : "Unexpected ',' (decimals use '.')");
      }
      var operand = t.t === 'num' || t.t === 'ref' || t.t === 'badref' || t.t === 'open' || t.t === 'root';
      if (operand && endsOperand(prev) && prev.t !== 'op') return new Fail('Missing operator');
      if (t.t === 'close') return new Fail(this.pos ? "Unexpected ')'" : "Unmatched ')'");
      return new Fail('Unexpected ' + quote(this.line.slice(t.start, Math.max(t.end, t.start + 1))));
    },

    run: function () {
      var v = this.comparison();
      if (this.pos < this.toks.length) throw this.unexpected();
      return this.check(v);
    },

    enter: function () {
      if (++this.depth > MAX_DEPTH) throw new Fail('Too deeply nested');
    },

    comparison: function () {
      var left = this.expression();
      for (;;) {
        var t = this.toks[this.pos];
        if (!t || (t.t !== 'cmp' && t.t !== 'eq')) return left;
        this.pos++;
        var right = this.expression();
        this.pct = false;
        left = compare(t.t === 'eq' ? '=' : t.v, left, right);
      }
    },

    expression: function () {
      var left = this.term();
      while (this.isOp('+') || this.isOp('-')) {
        var minus = this.toks[this.pos++].v === '-';
        var right = this.term();
        if (this.pct) right = left * right;
        left = this.check(add(left, minus ? -right : right));
        this.pct = false;
      }
      return left;
    },

    term: function () {
      var left = this.portion();
      for (;;) {
        var op;
        if (this.isOp('*') || this.isOp('/') || this.isOp('mod')) op = this.toks[this.pos++].v;
        else if (this.implicit()) op = '*';
        else return left;
        var right = this.portion();
        this.pct = false;
        if (op === '*') left = this.check(left * right);
        else if (right === 0) left = this.fail('Division by zero');
        else if (op === 'mod') left = this.check(modulo(left, right));
        else left = this.check(left / right);
      }
    },

    // Does the next token multiply without an operator? 2(3+4), (1+2)(3+4), 2pi, 2x, or a root sign
    implicit: function () {
      var t = this.toks[this.pos];
      var prev = this.toks[this.pos - 1];
      if (!t) return false;
      var group = prev.t === 'num' || prev.t === 'close' || isSuperscript(prev);
      if (t.t === 'open' || t.t === 'root') return group || prev.t === 'ref' || prev.t === 'name';
      if (t.t !== 'name' || !group) return false;
      if (constant(t.v) === Math.PI) return true;
      if (prev.end !== t.start || isBoolean(t.v)) return false; // "3 eggs" is prose, even if eggs is a variable
      if (!this.scope || this.scope.vars.has(t.v) || constant(t.v) !== undefined) return true;
      return isCall(this.toks, this.pos);
    },

    // 10% of 200
    portion: function () {
      var left = this.signed();
      if (!this.isOp('of')) return left;
      this.pos++;
      this.enter();
      var right = this.portion();
      this.depth--;
      return this.check(left * right);
    },

    signed: function () {
      var negative = false;
      while (this.isOp('-') || this.isOp('+')) {
        if (this.toks[this.pos++].v === '-') negative = !negative;
      }
      var v = this.power();
      return negative ? -v : v;
    },

    power: function () {
      var base = this.postfix();
      if (!this.isOp('^')) return base;
      this.pos++;
      this.enter();
      var exponent = this.signed();
      this.depth--;
      this.pct = false;
      return this.attempt(function () { return power(base, exponent); });
    },

    postfix: function () {
      var v = this.primary();
      this.pct = false;
      while (this.isOp('!') || this.isOp('\u00b2') || this.isOp('\u00b3')) {
        v = this.applyPostfix(this.toks[this.pos++].v, v);
      }
      if (this.isOp('%')) {
        this.pos++;
        v = v / 100;
        this.pct = true;
      }
      return v;
    },

    applyPostfix: function (op, v) {
      return this.attempt(function () {
        return op === '!' ? factorial(v) : power(v, op === '\u00b2' ? 2 : 3);
      });
    },

    attempt: function (fn) {
      try {
        return this.check(fn());
      } catch (e) {
        if (e instanceof Fail) return this.fail(e.message);
        throw e;
      }
    },

    primary: function () {
      var t = this.toks[this.pos];
      if (!t) throw this.unexpected();
      if (t.t === 'num') {
        this.pos++;
        return isNaN(t.v) ? this.fail('Invalid number') : this.check(t.v);
      }
      if (t.t === 'ref') {
        this.pos++;
        return this.scope ? this.reference(t.v) : 1;
      }
      if (t.t === 'badref') {
        this.pos++;
        return this.fail('Referenced line was deleted');
      }
      if (t.t === 'root') {
        this.pos++;
        return this.radical(t.v);
      }
      if (t.t === 'open') {
        this.pos++;
        this.enter();
        var v = this.comparison();
        this.depth--;
        this.close();
        return v;
      }
      if (t.t === 'name') {
        this.pos++;
        return this.name(t.v);
      }
      throw this.unexpected();
    },

    // A root sign takes the next primary only: root 9^2 is (root 9)^2. A minus is let through,
    // so that the root of -9 explains itself and the cube root of -8 works.
    radical: function (name) {
      var negative = this.isOp('-');
      if (negative) this.pos++;
      this.enter();
      var v = this.primary();
      this.depth--;
      return this.attempt(function () { return FUNCTIONS.get(name).fn([negative ? -v : v]); });
    },

    close: function () {
      var t = this.toks[this.pos];
      if (!t) return; // closed automatically at the end of the expression
      if (t.t !== 'close') throw this.unexpected();
      this.pos++;
    },

    // Why line n cannot be referenced from here, or null.
    unreachable: function (n) {
      var scope = this.scope;
      if (n === scope.index + 1) return 'Line refers to itself';
      if (n < 1 || n > scope.count) return 'Line ' + clip(String(n)) + ' does not exist';
      if (n > scope.index) return 'Line ' + n + ' is below this line';
      return null;
    },

    reference: function (n) {
      var problem = this.unreachable(n);
      if (problem !== null) return this.fail(problem);
      var target = this.scope.lines[n - 1];
      if (target.kind === 'value') return target.value;
      return this.fail('Line ' + n + (target.kind === 'error' ? ' has an error' : ' has no result'));
    },

    // $2:$5 -> the values in those lines. Lines without a value do not count.
    range: function () {
      var ends = [this.toks[this.pos], this.toks[this.pos + 2]];
      if (ends[1] === undefined) throw new Fail('Incomplete expression');
      if (!isRef(ends[1])) throw new Fail('A range looks like $1:$3');
      this.pos += 3;
      if (!this.scope) return [1];
      if (has(ends, 'badref')) {
        this.fail('Referenced line was deleted');
        return [];
      }
      var from = Math.min(ends[0].v, ends[1].v);
      var to = Math.max(ends[0].v, ends[1].v);
      var self = this.scope.index + 1;
      var problem = from <= self && self <= to ? this.unreachable(self)
        : this.unreachable(from) || this.unreachable(to);
      if (problem !== null) {
        this.fail(problem);
        return [];
      }
      var values = [];
      for (var n = from; n <= to; n++) {
        var line = this.scope.lines[n - 1];
        if (line.kind === 'value') values.push(line.value);
        else if (line.kind === 'error') this.fail('Line ' + n + ' has an error');
      }
      return values;
    },

    name: function (name) {
      var lower = name.toLowerCase();
      var next = this.toks[this.pos];
      if (next && next.t === 'open') {
        var after = this.toks[this.pos + 1];
        if (CONSTANTS.has(lower) && (after === undefined || after.t === 'close')) { // PI()
          this.pos += 2;
          return constant(name);
        }
        if (constant(name) === undefined && !isAns(name)) {
          if (VOLATILE.has(lower)) throw new Fail('Not supported here');
          if (!isCall(this.toks, this.pos - 1)) throw new Fail('Unknown function ' + quote(name));
          return this.call(name);
        }
      }
      if (!this.scope) return 1;
      var vars = this.scope.vars;
      if (UNMISTAKABLE.has(lower) && !vars.has(name) && next && (next.t === 'num' || next.t === 'ref' || next.t === 'name' || next.t === 'root')) {
        throw new Fail(lower + ' needs ( )');
      }
      if (vars.has(name)) {
        var v = vars.get(name);
        return v === null ? this.fail(quote(name) + ' has an error') : v;
      }
      if (isAns(name)) {
        return this.scope.ans === null ? this.fail('No previous result') : this.scope.ans;
      }
      var c = constant(name);
      if (c !== undefined) return c;
      this.unknown = true;
      if (UNMISTAKABLE.has(lower)) return this.fail(lower + ' needs ( )');
      return this.fail('Unknown variable ' + quote(name));
    },

    // An error in an argument is kept with that argument: IF and IFERROR may not need it.
    argument: function () {
      var outer = this.error;
      this.error = null;
      var next = this.toks[this.pos + 1];
      var isRange = isRef(this.toks[this.pos]) && next !== undefined && next.t === 'range';
      var value = isRange ? this.range() : this.check(this.comparison());
      var arg = { value: value, isRange: isRange, error: this.error };
      this.error = outer;
      return arg;
    },

    call: function (typed) {
      var spec = FUNCTIONS.get(typed.toLowerCase());
      var name = clip(typed.toUpperCase());
      var args = [];
      this.pos++;
      this.enter();
      if (this.toks[this.pos] && this.toks[this.pos].t === 'close') {
        this.pos++;
      } else {
        for (;;) {
          args.push(this.argument());
          var t = this.toks[this.pos];
          if (t && t.t === 'sep' && (t.v === ';' || !this.o.comma)) {
            this.pos++;
          } else {
            this.close();
            break;
          }
        }
      }
      this.depth--;
      if (args.length < spec.min || args.length > spec.max) {
        var count = spec.max === Infinity ? 'at least ' + spec.min
          : spec.min === spec.max ? String(spec.min) : spec.min + '\u2013' + spec.max;
        return this.fail(name + ' needs ' + count + (spec.max === 1 || spec.max === Infinity ? ' value' : ' values'));
      }
      if (!spec.ranges && args.some(function (a) { return a.isRange; })) {
        return this.fail(name + ' does not take a range');
      }
      var o = this.o;
      return this.attempt(function () {
        if (spec.lazy) return spec.fn(args, o);
        var values = [];
        args.forEach(function (a) {
          var v = need(a);
          if (a.isRange) v.forEach(function (x) { values.push(x); });
          else values.push(v);
        });
        return spec.fn(values, o);
      });
    }
  };

  // ---------------------------------------------------------------- text or error

  function has(toks, type) {
    return toks.some(function (t) { return t.t === type; });
  }

  // A word that is not built in. Variables count too: "3 eggs" reads the same either way.
  function isWord(toks, i) {
    var t = toks[i];
    if (!t) return false;
    if (t.t === 'bad') return t.v.charCodeAt(0) > 127; // emoji and the like
    if (t.t !== 'name') return false;
    if (isAns(t.v) || (constant(t.v) !== undefined && !isBoolean(t.v))) return false;
    return !UNMISTAKABLE.has(t.v.toLowerCase()) && !isCall(toks, i);
  }

  // name(... without a space, whether the name is known or not
  function isTightCall(toks, i) {
    var next = toks[i + 1];
    return toks[i].t === 'name' && next !== undefined && next.t === 'open' && next.start === toks[i].end;
  }

  // Does the line start with a formula, as opposed to "Buy bottle(s) of milk"?
  function startsWithCall(toks) {
    if (!isTightCall(toks, 0)) return false;
    if (isCall(toks, 0)) return true;
    var depth = 0;
    for (var i = 1; i < toks.length - 1; i++) {
      if (toks[i].t === 'open') depth++;
      if (toks[i].t === 'close' && --depth === 0) return false; // something follows the call
    }
    return true;
  }

  // "Weight < 80", "love <3": a comparison sign outside brackets, after an unknown word.
  function isProseComparison(toks, vars) {
    if (!isWord(toks, 0) || (vars && vars.has(toks[0].v)) || isTightCall(toks, 0)) return false;
    if (toks.some(isRef)) return false;
    var depth = 0;
    return toks.some(function (t) {
      if (t.t === 'open') depth++;
      if (t.t === 'close') depth--;
      return t.t === 'cmp' && depth === 0;
    });
  }

  function isMaths(toks, vars) {
    return toks.some(function (t, i) {
      if (t.t === 'num' || t.t === 'ref' || t.t === 'badref' || t.t === 'root') return true;
      if (t.t !== 'name') return false;
      if ((vars && vars.has(t.v)) || isAns(t.v) || constant(t.v) === Math.PI) return true;
      return isCall(toks, i) || (constant(t.v) === undefined && isTightCall(toks, i));
    });
  }

  function hasSum(toks) {
    return toks.some(function (t, i) {
      var a = toks[i - 1];
      var b = toks[i + 1];
      if (t.t !== 'op' || !a || !b || t.v === '%' || t.v === '!' || isSuperscript(t)) return false;
      if ((t.v === '-' || t.v === '/') && a.end === t.start && t.end === b.start) return false;
      return (a.t === 'num' || a.t === 'close' || isSuperscript(a)) &&
        (b.t === 'num' || b.t === 'open' || b.t === 'root');
    });
  }

  function hasNamePair(toks) {
    for (var i = 1; i < toks.length; i++) {
      if (toks[i].t === 'eq') return false;
      if (toks[i].t === 'name' && toks[i - 1].t === 'name') {
        return !toks.some(function (t) { return t.t === 'eq'; });
      }
    }
    return false;
  }

  // Only for expressions that did not parse.
  function isProse(toks) {
    if (toks.some(isRef) || startsWithCall(toks)) return false;
    var depth = 0;
    var found = false;
    for (var i = 0; i < toks.length && !found; i++) {
      if (toks[i].t === 'open') depth++;
      if (toks[i].t === 'close') depth--;
      if (!isWord(toks, i)) continue;
      var a = toks[i - 1];
      var b = toks[i + 1];
      found = [a, b].some(function (n) {
        return n !== undefined && (n.t === 'num' || n.t === 'name' || n.t === 'bad' ||
          (n.t === 'sep' && depth === 0));
      }) || (a !== undefined && (a.t === 'close' || (a.t === 'op' && (a.v === '%' || a.v === '!' || isSuperscript(a))))) ||
        (b !== undefined && b.t === 'open' && b.start > toks[i].end);
    }
    return found && (isWord(toks, 0) || !hasSum(toks));
  }

  // "my rent = 500": worth an explanation instead of silence.
  function isSpacedName(line, body, o) {
    var eq = body.findIndex(function (t) { return t.t === 'eq'; });
    if (eq < 2 || !body.slice(0, eq).every(function (t) { return t.t === 'name'; })) return false;
    return parses(line, body.slice(eq + 1), o) && isMaths(body.slice(eq + 1), null);
  }

  function parses(line, toks, o) {
    try {
      new Parser(line, toks, null, o).run();
      return true;
    } catch (e) {
      if (e instanceof Fail) return false;
      throw e;
    }
  }

  // ---------------------------------------------------------------- evaluate

  function evaluateLine(line, scope, block, o) {
    var result = {
      index: scope.index, kind: 'text', value: null, display: '', error: null, assigned: null, refs: []
    };
    if (!line.trim()) {
      result.kind = 'empty';
      return result;
    }
    var parts = split(line, o);
    if (!parts.tokens.length) {
      result.kind = 'comment';
      return result;
    }
    var body = parts.body;
    var expr = parts.expr;
    if (!body.length) return result;

    var seen = new Set();
    body.forEach(function (t, i) {
      if (t.t !== 'ref') return;
      var end = body[i + 1] && body[i + 1].t === 'range' && body[i + 2] ? body[i + 2] : t;
      var to = end.t === 'ref' ? end.v : t.v;
      for (var n = Math.max(1, Math.min(t.v, to)); n <= Math.min(scope.count, Math.max(t.v, to)); n++) {
        seen.add(n - 1);
      }
    });
    result.refs = Array.from(seen);

    function error(message) {
      result.kind = 'error';
      result.error = message;
      result.assigned = parts.assigned;
      return result;
    }

    function value(v) {
      result.kind = 'value';
      result.value = v === 0 ? 0 : v; // no negative zero
      result.display = formatWith(v, o);
      result.assigned = parts.assigned;
      return result;
    }

    if (parts.assigned !== null && isAns(parts.assigned)) {
      parts.assigned = null;
      return error(quote(body[0].v) + ' is a reserved name');
    }

    if (expr.length === 1 && expr[0].t === 'name' && !scope.vars.has(expr[0].v)) {
      var aggregate = AGGREGATES.get(expr[0].v.toLowerCase());
      if (aggregate) {
        if (!block.count) return parts.assigned === null ? result : error('No values above');
        if (aggregate === 'count') return value(block.count);
        var sum = aggregate === 'sum' ? block.sum : block.sum / block.count;
        return isFinite(sum) ? value(sum) : error('Number too large');
      }
    }

    // Shortcut for the most common kind of prose. Two names in a row never parse, so this
    // only skips a detour (an exception), it does not change the outcome.
    if (!parts.formula && hasNamePair(body) && isProse(body)) return result;

    var parser = new Parser(line, expr, scope, o);
    try {
      var v = parser.run();
      if (parser.error === null) return value(v);
      if (parser.unknown && parts.assigned === null && !parts.formula &&
          (!isMaths(expr, scope.vars) || isProseComparison(expr, scope.vars))) return result;
      return error(parser.error);
    } catch (e) {
      if (!(e instanceof Fail)) throw e;
      if (parts.formula) return error(e.message);
      var refs = body.some(isRef);
      if (parts.hasTime && !refs) return result;
      if (isSpacedName(line, body, o)) return error('Names cannot contain spaces');
      if (isProse(expr) || !isMaths(expr, scope.vars) || isProseComparison(expr, scope.vars)) return result;
      return error(e.message);
    }
  }

  function evaluate(text, options) {
    var o = readOptions(options);
    var source = String(text === undefined || text === null ? '' : text).split('\n');
    var scope = { vars: new Map(), ans: null, lines: [], index: 0, count: source.length };
    var block = { sum: 0, count: 0 };
    for (var i = 0; i < source.length; i++) {
      scope.index = i;
      var r = evaluateLine(source[i], scope, block, o);
      scope.lines.push(r);
      if (r.kind === 'empty') {
        block.sum = 0;
        block.count = 0;
      } else if (r.kind === 'value') {
        block.sum = add(block.sum, r.value);
        block.count++;
        scope.ans = r.value;
      }
      // A failed assignment must not leave an older value in place.
      if (r.assigned !== null) scope.vars.set(r.assigned, r.value);
    }
    return { lines: scope.lines };
  }

  // ---------------------------------------------------------------- tokenize

  var TOKEN_TYPES = {
    num: 'number', cur: 'number', op: 'operator', eq: 'operator', cmp: 'operator', range: 'operator', sep: 'operator', colon: 'text',
    open: 'paren', close: 'paren', ref: 'ref', badref: 'badref', root: 'function', bad: 'text'
  };

  function nameType(parts, i) {
    var t = parts.tokens[i];
    var next = parts.tokens[i + 1];
    var after = parts.tokens[i + 2];
    var lower = t.v.toLowerCase();
    if (isCall(parts.tokens, i)) return 'function';
    if (parts.assigned !== null && t === parts.body[0]) return 'variable';
    if (isAns(t.v) || isBoolean(t.v)) return 'keyword';
    if (constant(t.v) === Math.PI && next && next.t === 'open' && (!after || after.t === 'close')) return 'function';
    if (AGGREGATES.has(lower) && parts.expr.length === 1 && parts.expr[0] === t) return 'keyword';
    return 'variable';
  }

  function tokenize(line, options) {
    var o = readOptions(options);
    line = String(line === undefined || line === null ? '' : line);
    var parts = split(line, o);
    var toks = parts.tokens;
    var out = [];
    if (toks.length) {
      var first = toks[0].start;
      var last = toks[toks.length - 1].end;
      var maths = parts.formula || parts.body.some(isRef);
      if (!parts.body.length || (!maths && (parts.hasTime ||
          (!parses(line, parts.expr, o) && !isSpacedName(line, parts.body, o) &&
            (isProse(parts.expr) || !isMaths(parts.expr, null)))))) {
        out.push({ type: 'text', start: first, end: last });
      } else {
        if (parts.from) out.push({ type: 'label', start: first, end: toks[parts.from - 1].end });
        for (var i = parts.from; i < toks.length; i++) {
          var t = toks[i];
          if (t.end === t.start) continue;
          var type = t.t === 'name' ? nameType(parts, i)
            : t.t === 'op' && (t.v === 'mod' || t.v === 'of') ? 'keyword'
            : TOKEN_TYPES[t.t];
          var prev = out[out.length - 1];
          if (prev && prev.end === t.start && (t.t === 'cur' || toks[i - 1].t === 'cur') &&
              type === 'number' && prev.type === 'number') {
            prev.end = t.end; // 12.50 with a euro sign is one token
          } else {
            out.push({ type: type, start: t.start, end: t.end });
          }
        }
      }
    }
    if (parts.codeEnd < line.length) out.push({ type: 'comment', start: parts.codeEnd, end: line.length });
    return out;
  }

  // ---------------------------------------------------------------- references

  function refToken(lineIndex) {
    return '$' + (lineIndex + 1);
  }

  // How many whole lines at the end are certainly untouched, given that everything after
  // the caret was already there before the edit?
  function linesAfterCaret(oldText, newText, caret) {
    if (typeof caret !== 'number' || !(caret >= 0 && caret <= newText.length)) return 0;
    var tail = newText.slice(caret);
    if (!oldText.endsWith(tail)) return 0; // e.g. undo; the caret says nothing then
    var oldStart = oldText.length - tail.length;
    var count = tail.split('\n').length - 1;
    var wholeLine = (caret === 0 || newText[caret - 1] === '\n') &&
      (oldStart === 0 || oldText[oldStart - 1] === '\n');
    return wholeLine ? count + 1 : count;
  }

  function adjustReferences(oldText, newText, caret) {
    if (oldText === newText) return newText;
    var a = oldText.split('\n');
    var b = newText.split('\n');
    var delta = b.length - a.length;
    if (delta === 0) return newText;

    var shortest = Math.min(a.length, b.length);
    var s = Math.min(linesAfterCaret(oldText, newText, caret), shortest);
    var p = 0;
    while (p < shortest - s && a[p] === b[p]) p++;
    while (s < shortest - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;

    var tailStart = a.length - s;
    var regionLines = b.length - s - p;
    var changed = false;
    function renumber(match, digits) {
      var index = Number(digits) - 1;
      if (index < p || index >= a.length) return match; // above the edit, or pointing nowhere
      var target;
      if (index >= tailStart) target = index + delta;
      else if (regionLines === 0) target = -1;
      else target = p + Math.min(index - p, regionLines - 1);
      if (target === index) return match;
      changed = true;
      return target < 0 ? '$?' : refToken(target);
    }
    for (var i = b.length - s; i < b.length; i++) {
      if (b[i].indexOf('$') >= 0) b[i] = b[i].replace(/\$(\d+)/g, renumber);
    }
    return changed ? b.join('\n') : newText;
  }

  var CalcEngine = {
    version: '1.2.0',
    defaultOptions: defaultOptions,
    evaluate: evaluate,
    format: format,
    plain: plain,
    tokenize: tokenize,
    adjustReferences: adjustReferences,
    refToken: refToken
  };

  root.CalcEngine = CalcEngine;
  if (typeof module !== 'undefined' && module.exports) module.exports = CalcEngine;
})(globalThis);
