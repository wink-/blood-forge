// Natural physical unit parser for blood-forge (mm, kg, N, deg).
// All private helpers use the `_un` prefix for pack_studio.mjs concatenation safety.

import { ForgeError } from './diagnostics.mjs';

// Keep the usual display precision unless it would hide a difference from the limit.
export function formatCompared(value, limit, decimals = 2) {
  if (!Number.isFinite(limit) || value === limit) return value.toFixed(decimals);
  for (let digits = decimals; digits <= 9; digits++) {
    const text = value.toFixed(digits);
    if (text !== limit.toFixed(digits)) return text;
  }
  return String(value);
}

function _unNum(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) throw new ForgeError('INPUT_UNIT_PARSE', `Invalid numeric value: ${raw}`);
    return raw;
  }
  return null;
}

function _unParseFractionOrFloat(str) {
  const s = str.trim();
  // Mixed fraction: "1 1/2", "-2 3/4", "1-1/2", or "-14-5/8"
  let m = s.match(/^([+-]?\d+)[\s-]+(\d+)\s*\/\s*(\d+)$/);
  if (m) {
    const whole = Number(m[1]);
    const num = Number(m[2]);
    const den = Number(m[3]);
    if (den === 0) throw new ForgeError('INPUT_UNIT_PARSE', `Division by zero in fraction "${str}"`);
    const sign = whole < 0 || m[1].startsWith('-') ? -1 : 1;
    return whole + sign * (num / den);
  }
  // Simple fraction: "3/4" or "-3/8"
  m = s.match(/^([+-]?\d+)\s*\/\s*(\d+)$/);
  if (m) {
    const den = Number(m[2]);
    if (den === 0) throw new ForgeError('INPUT_UNIT_PARSE', `Division by zero in fraction "${str}"`);
    return Number(m[1]) / den;
  }
  const v = Number(s);
  if (!Number.isFinite(v)) {
    throw new ForgeError('INPUT_UNIT_PARSE', `Cannot parse numeric value "${str}"`);
  }
  return v;
}

function _unClean(n) {
  return Number.isFinite(n) ? Number(n.toFixed(9)) : n;
}

function _unFmtVal(val) {
  if (val === null) return 'null';
  if (val === undefined) return 'undefined';
  if (typeof val === 'string') return JSON.stringify(val);
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    const j = JSON.stringify(val);
    return Array.isArray(val) ? `array ${j}` : `${typeof val} ${j}`;
  } catch {
    return String(val);
  }
}

const _UN_UNICODE_FRACS = {
  '¼': '1/4',
  '½': '1/2',
  '¾': '3/4',
  '⅛': '1/8',
  '⅜': '3/8',
  '⅝': '5/8',
  '⅞': '7/8',
  '⅓': '1/3',
  '⅔': '2/3',
  '⅕': '1/5',
  '⅖': '2/5',
  '⅗': '3/5',
  '⅘': '4/5',
  '⅙': '1/6',
  '⅚': '5/6',
};

function _unNormUnicodeFracs(str) {
  let out = String(str)
    .replace(/[″”]/g, '"')
    .replace(/[′’]/g, "'")
    .replace(/[–—]/g, '-');
  out = out.replace(/(\d)\s*([¼½¾⅛⅜⅝⅞⅓⅔⅕⅖⅗⅘⅙⅚])/g, (_, d, ch) => `${d} ${_UN_UNICODE_FRACS[ch]}`);
  out = out.replace(/([¼½¾⅛⅜⅝⅞⅓⅔⅕⅖⅗⅘⅙⅚])/g, (ch) => _UN_UNICODE_FRACS[ch]);
  return out;
}

export function parseLengthMm(val, fallback = 0) {
  const direct = _unNum(val, fallback);
  if (direct !== null) return direct;
  if (typeof val !== 'string') {
    throw new ForgeError('INPUT_UNIT_PARSE', `Invalid length ${_unFmtVal(val)}. Use a number (mm) or string like "60 in", "5' 6\\"", "3/4 in", "1524 mm".`);
  }
  const s = _unNormUnicodeFracs(val).trim();
  if (!s) return fallback;

  // Compound feet + inches: "5' 6\"", "5ft 6in", "5'6.5\"", "5 ft 6 1/2 in", "5' 6-1/2\""
  const ftIn = s.match(/^([+-]?\d+(?:\.\d+)?)\s*(?:'|ft|foot|feet)\s*[- ]?\s*(\d+(?:\.\d+)?|\d+[\s-]+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+)\s*(?:"|in|inch|inches)?$/i);
  if (ftIn) {
    const ft = Number(ftIn[1]);
    const inch = _unParseFractionOrFloat(ftIn[2]);
    const sign = ft < 0 || ftIn[1].startsWith('-') ? -1 : 1;
    return _unClean(ft * 304.8 + sign * inch * 25.4);
  }

  // Single value (possibly fractional or hyphenated mixed fraction) with optional unit
  const m = s.match(/^([+-]?(?:\d+[\s-]+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z"'°]+)?$/);
  if (!m) {
    throw new ForgeError('INPUT_UNIT_PARSE', `Invalid length ${_unFmtVal(val)}. Supported: mm, cm, m, in, ft, fractions ("3/4 in", "1 1/2\\"", "1-1/2 in"), feet+inches ("5' 6\\"").`);
  }
  const num = _unParseFractionOrFloat(m[1]);
  const unit = (m[2] || 'mm').toLowerCase();
  if (unit === 'mm') return num;
  if (unit === 'cm') return _unClean(num * 10);
  if (unit === 'm') return _unClean(num * 1000);
  if (unit === 'in' || unit === 'inch' || unit === 'inches' || unit === '"') return _unClean(num * 25.4);
  if (unit === 'ft' || unit === 'foot' || unit === 'feet' || unit === "'") return _unClean(num * 304.8);
  throw new ForgeError('INPUT_UNIT_PARSE', `Unknown length unit "${m[2]}" in ${_unFmtVal(val)}. Supported: mm, cm, m, in, ft, ', ".`);
}

export function parseLengthInches(val, defaultUnit = 'in') {
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) throw new ForgeError('INPUT_UNIT_PARSE', `Invalid numeric length: ${val}`);
    return val;
  }
  if (typeof val !== 'string') {
    throw new ForgeError('INPUT_UNIT_PARSE', `Invalid length ${_unFmtVal(val)}. Use fractions like 10 3/32", 23/32", 18 mm, or 5' 6-3/8".`);
  }
  const s = _unNormUnicodeFracs(val).trim();
  if (!s) {
    throw new ForgeError('INPUT_UNIT_PARSE', 'Enter a measurement (e.g., 10 1/4", 10 3/32", 23/32", or 18 mm).');
  }
  const hasFtIn = /^([+-]?\d+(?:\.\d+)?)\s*(?:'|ft|foot|feet)\s*[- ]?\s*(\d+(?:\.\d+)?|\d+[\s-]+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+)\s*(?:"|in|inch|inches)?$/i.test(s);
  const singleWithUnit = s.match(/^([+-]?(?:\d+[\s-]+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z"'°]+)$/);
  if (hasFtIn || singleWithUnit) {
    return _unClean(parseLengthMm(s) / 25.4);
  }
  const bareMatch = s.match(/^([+-]?(?:\d+[\s-]+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d+(?:\.\d+)?|\.\d+))$/);
  if (!bareMatch) {
    throw new ForgeError('INPUT_UNIT_PARSE', `Cannot parse ${_unFmtVal(val)}. Use e.g. 10 3/32", 10-1/4, 23/32", or 18 mm.`);
  }
  const num = _unParseFractionOrFloat(bareMatch[1]);
  if (!Number.isFinite(num)) {
    throw new ForgeError('INPUT_UNIT_PARSE', `Invalid numeric length ${_unFmtVal(val)}.`);
  }
  return defaultUnit === 'mm' ? _unClean(num / 25.4) : _unClean(num);
}

export function parseMassKg(val, fallback = 0) {
  const direct = _unNum(val, fallback);
  if (direct !== null) return direct;
  if (typeof val !== 'string') {
    throw new ForgeError('INPUT_UNIT_PARSE', `Invalid mass ${_unFmtVal(val)}. Use a number (kg) or string like "2500 lb", "500 g", "1.2 t".`);
  }
  const s = val.trim().replace(/,/g, '');
  if (!s) return fallback;
  const m = s.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z]+)?$/);
  if (!m) {
    throw new ForgeError('INPUT_UNIT_PARSE', `Invalid mass ${_unFmtVal(val)}. Supported: kg, g, lb/lbs, oz, ton/tons, t/tonne.`);
  }
  const num = Number(m[1]);
  const unit = (m[2] || 'kg').toLowerCase();
  if (unit === 'kg') return _unClean(num);
  if (unit === 'g') return _unClean(num * 0.001);
  if (unit === 'lb' || unit === 'lbs') return _unClean(num * 0.45359237);
  if (unit === 'oz') return _unClean(num * 0.028349523125);
  if (unit === 'ton' || unit === 'tons') return _unClean(num * 907.18474);
  if (unit === 't' || unit === 'tonne' || unit === 'tonnes') return _unClean(num * 1000);
  throw new ForgeError('INPUT_UNIT_PARSE', `Unknown mass unit "${m[2]}" in ${_unFmtVal(val)}. Supported: kg, g, lb/lbs, oz, ton/tons, t/tonne.`);
}

export function parseForceN(val, fallback = 0) {
  const direct = _unNum(val, fallback);
  if (direct !== null) return direct;
  if (typeof val !== 'string') {
    throw new ForgeError('INPUT_UNIT_PARSE', `Invalid force ${_unFmtVal(val)}. Use a number (N) or string like "400 lbf", "1.8 kN", "180 kgf".`);
  }
  const s = val.trim().replace(/,/g, '');
  if (!s) return fallback;
  const m = s.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z]+)?$/);
  if (!m) {
    throw new ForgeError('INPUT_UNIT_PARSE', `Invalid force ${_unFmtVal(val)}. Supported: N, kN, lbf/lb/lbs, kgf/kg.`);
  }
  const num = Number(m[1]);
  const unit = (m[2] || 'n').toLowerCase();
  if (unit === 'n') return _unClean(num);
  if (unit === 'kn') return _unClean(num * 1000);
  if (unit === 'lbf' || unit === 'lb' || unit === 'lbs') return _unClean(num * 4.4482216152605);
  if (unit === 'kgf' || unit === 'kg') return _unClean(num * 9.80665);
  throw new ForgeError('INPUT_UNIT_PARSE', `Unknown force unit "${m[2]}" in ${_unFmtVal(val)}. Supported: N, kN, lbf/lb/lbs, kgf/kg.`);
}

export function parseDistributedLoadNPerMm(val, fallback = 0) {
  if (val === undefined || val === '') return fallback;
  if (val === null) {
    throw new ForgeError('INPUT_UNIT_PARSE', 'Invalid distributed load null. Use a number (N/mm) or string like "-200 lbf/ft", "-1 lbf/in", "-2.5 kN/m".');
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) throw new ForgeError('INPUT_UNIT_PARSE', `Invalid numeric distributed load: ${val}`);
    return _unClean(val);
  }
  if (typeof val !== 'string') {
    throw new ForgeError('INPUT_UNIT_PARSE', `Invalid distributed load ${_unFmtVal(val)}. Use a number (N/mm) or string like "-200 lbf/ft", "-1 lbf/in", "-2.5 kN/m".`);
  }
  const s = val.trim().replace(/,/g, '');
  if (!s) return fallback;
  const m = s.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)\s*([a-zA-Z/·\s*-]+)?$/i);
  if (!m) {
    throw new ForgeError('INPUT_UNIT_PARSE', `Invalid distributed load ${_unFmtVal(val)}. Supported: N/mm, N/m, kN/m, kN/mm, lbf/in (pli), lbf/ft (plf), kgf/m, kgf/mm.`);
  }
  const num = Number(m[1]);
  if (!Number.isFinite(num)) {
    throw new ForgeError('INPUT_UNIT_PARSE', `Invalid numeric distributed load ${_unFmtVal(val)}.`);
  }
  const unit = (m[2] || 'n/mm').replace(/\s+/g, '').toLowerCase();
  if (unit === 'n/mm') return _unClean(num);
  if (unit === 'n/m') return _unClean(num * 1e-3);
  if (unit === 'kn/m') return _unClean(num);
  if (unit === 'kn/mm') return _unClean(num * 1000);
  if (unit === 'lbf/in' || unit === 'lb/in' || unit === 'lbs/in' || unit === 'pli') return _unClean((num * 4.4482216152605) / 25.4);
  if (unit === 'lbf/ft' || unit === 'lb/ft' || unit === 'lbs/ft' || unit === 'plf') return _unClean((num * 4.4482216152605) / 304.8);
  if (unit === 'kgf/m' || unit === 'kg/m') return _unClean((num * 9.80665) / 1000);
  if (unit === 'kgf/mm' || unit === 'kg/mm') return _unClean(num * 9.80665);
  throw new ForgeError('INPUT_UNIT_PARSE', `Unknown distributed load unit "${m[2]}" in ${_unFmtVal(val)}. Supported: N/mm, N/m, kN/m, kN/mm, lbf/in (pli), lbf/ft (plf), kgf/m, kgf/mm.`);
}

export function parseMomentNmm(val, fallback = 0) {
  if (val === undefined || val === '') return fallback;
  if (val === null) {
    throw new ForgeError('INPUT_UNIT_PARSE', 'Invalid moment null. Use a number (N·mm) or string like "500 lbf·in", "100 N·m", "50 ft-lb".');
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) throw new ForgeError('INPUT_UNIT_PARSE', `Invalid numeric moment: ${val}`);
    return _unClean(val);
  }
  if (typeof val !== 'string') {
    throw new ForgeError('INPUT_UNIT_PARSE', `Invalid moment ${_unFmtVal(val)}. Use a number (N·mm) or string like "500 lbf·in", "100 N·m", "50 ft-lb".`);
  }
  const s = val.trim().replace(/,/g, '');
  if (!s) return fallback;
  const m = s.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)\s*([a-zA-Z·.*\- ]+)?$/i);
  if (!m) {
    throw new ForgeError('INPUT_UNIT_PARSE', `Invalid moment ${_unFmtVal(val)}. Supported: N·mm, N·m, kN·m, lbf·in, in-lb, lbf·ft, ft-lb, kgf·m.`);
  }
  const num = Number(m[1]);
  if (!Number.isFinite(num)) {
    throw new ForgeError('INPUT_UNIT_PARSE', `Invalid numeric moment ${_unFmtVal(val)}.`);
  }
  const unit = (m[2] || 'nmm').replace(/[·.*\s-]+/g, '').toLowerCase();
  if (unit === 'nmm') return _unClean(num);
  if (unit === 'nm') return _unClean(num * 1000);
  if (unit === 'knm') return _unClean(num * 1e6);
  if (unit === 'lbfin' || unit === 'lbin' || unit === 'lbsin' || unit === 'inlbf' || unit === 'inlb' || unit === 'inlbs') {
    return _unClean(num * 4.4482216152605 * 25.4);
  }
  if (unit === 'lbfft' || unit === 'lbft' || unit === 'lbsft' || unit === 'ftlbf' || unit === 'ftlb' || unit === 'ftlbs') {
    return _unClean(num * 4.4482216152605 * 304.8);
  }
  if (unit === 'kgfm' || unit === 'kgm') return _unClean(num * 9806.65);
  if (unit === 'kgfmm' || unit === 'kgmm') return _unClean(num * 9.80665);
  throw new ForgeError('INPUT_UNIT_PARSE', `Unknown moment unit "${m[2]}" in ${_unFmtVal(val)}. Supported: N·mm, N·m, kN·m, lbf·in, in-lb, lbf·ft, ft-lb, kgf·m.`);
}

export function parseAngleDeg(val, fallback = 0) {
  const direct = _unNum(val, fallback);
  if (direct !== null) return direct;
  if (typeof val !== 'string') {
    throw new ForgeError('INPUT_UNIT_PARSE', `Invalid angle ${_unFmtVal(val)}. Use a number (deg) or string like "45 deg", "0.785 rad".`);
  }
  const s = val.trim();
  if (!s) return fallback;
  const m = s.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(deg|degrees|°|rad|radians)?$/i);
  if (!m) {
    throw new ForgeError('INPUT_UNIT_PARSE', `Invalid angle ${_unFmtVal(val)}. Supported: deg/°, rad.`);
  }
  const num = Number(m[1]);
  const unit = (m[2] || 'deg').toLowerCase();
  if (unit === 'rad' || unit === 'radians') return (num * 180) / Math.PI;
  return num;
}

function _unGcd(a, b) {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

function _unFmtMmNum(mm, decimalsMm = 0) {
  const v = Number(mm);
  const n = Number.isFinite(v) ? v : 0;
  const d = Number.isFinite(Number(decimalsMm)) && Number(decimalsMm) >= 0
    ? Math.min(6, Math.round(Number(decimalsMm)))
    : 0;
  const rounded = d === 0 ? Math.round(n) : Number(n.toFixed(d));
  return String(Object.is(rounded, -0) || rounded === 0 ? 0 : rounded);
}

export function formatInchesFrac(mm, denom = 16) {
  const v = Number(mm);
  if (!Number.isFinite(v) || Math.abs(v) < 1e-9) return '0"';
  const d = Number.isFinite(Number(denom)) && Number(denom) >= 1 ? Math.round(Number(denom)) : 16;
  const absInches = Math.abs(v) / 25.4;
  const totalTicks = Math.round(absInches * d);
  if (totalTicks === 0) return '0"';
  const sign = v < 0 ? '-' : '';
  const whole = Math.floor(totalTicks / d);
  const rem = totalTicks % d;
  if (rem === 0) return `${sign}${whole}"`;
  const g = _unGcd(rem, d);
  const num = rem / g;
  const den = d / g;
  if (whole === 0) return `${sign}${num}/${den}"`;
  return `${sign}${whole}-${num}/${den}"`;
}

export function formatLength(mm, opts = {}) {
  const unitMode = opts?.units || 'mm';
  const fractionDenom = opts?.fractionDenom ?? 16;
  const decimalsMm = opts?.decimalsMm ?? 0;
  const compact = Boolean(opts?.compact);
  if (unitMode === 'in_frac') {
    return formatInchesFrac(mm, fractionDenom);
  }
  const mmStr = `${_unFmtMmNum(mm, decimalsMm)}${compact ? 'mm' : ' mm'}`;
  if (unitMode === 'both') {
    return `${mmStr} (${formatInchesFrac(mm, fractionDenom)})`;
  }
  return mmStr;
}

export function formatDimPair(w, h, opts = {}) {
  const unitMode = opts?.units || 'mm';
  const fractionDenom = opts?.fractionDenom ?? 16;
  const decimalsMm = opts?.decimalsMm ?? 0;
  const compact = Boolean(opts?.compact);
  const sep = compact ? '×' : ' × ';
  if (unitMode === 'in_frac') {
    return `${formatInchesFrac(w, fractionDenom)}${sep}${formatInchesFrac(h, fractionDenom)}`;
  }
  const mmPair = `${_unFmtMmNum(w, decimalsMm)}${sep}${_unFmtMmNum(h, decimalsMm)}${compact ? 'mm' : ' mm'}`;
  if (unitMode === 'both') {
    const inPair = `${formatInchesFrac(w, fractionDenom)}${sep}${formatInchesFrac(h, fractionDenom)}`;
    return `${mmPair} (${inPair})`;
  }
  return mmPair;
}

export function formatMmImperial(mm) {
  const v = Number.isFinite(mm) ? mm : 0;
  const inches = v / 25.4;
  return `${Math.round(v)} mm (${inches.toFixed(1)} in)`;
}

export const units = {
  parseLengthMm,
  parseLengthInches,
  parseMassKg,
  parseForceN,
  parseDistributedLoadNPerMm,
  parseMomentNmm,
  parseAngleDeg,
  formatInchesFrac,
  formatLength,
  formatDimPair,
  formatMmImperial,
};
