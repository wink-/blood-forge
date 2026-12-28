// Natural physical unit parser for blood-forge (mm, kg, N, deg).
// All private helpers use the `_un` prefix for pack_studio.mjs concatenation safety.

function _unNum(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) throw new Error(`Invalid numeric value: ${raw}`);
    return raw;
  }
  return null;
}

function _unParseFractionOrFloat(str) {
  const s = str.trim();
  // Mixed fraction: "1 1/2" or "-2 3/4"
  let m = s.match(/^([+-]?\d+)\s+(\d+)\s*\/\s*(\d+)$/);
  if (m) {
    const whole = Number(m[1]);
    const num = Number(m[2]);
    const den = Number(m[3]);
    if (den === 0) throw new Error(`Division by zero in fraction "${str}"`);
    const sign = whole < 0 || m[1].startsWith('-') ? -1 : 1;
    return whole + sign * (num / den);
  }
  // Simple fraction: "3/4" or "-3/8"
  m = s.match(/^([+-]?\d+)\s*\/\s*(\d+)$/);
  if (m) {
    const den = Number(m[2]);
    if (den === 0) throw new Error(`Division by zero in fraction "${str}"`);
    return Number(m[1]) / den;
  }
  const v = Number(s);
  if (!Number.isFinite(v)) {
    throw new Error(`Cannot parse numeric value "${str}"`);
  }
  return v;
}

function _unClean(n) {
  return Number.isFinite(n) ? Number(n.toFixed(9)) : n;
}

export function parseLengthMm(val, fallback = 0) {
  const direct = _unNum(val, fallback);
  if (direct !== null) return direct;
  if (typeof val !== 'string') {
    throw new Error(`Invalid length "${val}". Use a number (mm) or string like "60 in", "5' 6\\"", "3/4 in", "1524 mm".`);
  }
  const s = val.trim();
  if (!s) return fallback;

  // Compound feet + inches: "5' 6\"", "5ft 6in", "5'6.5\"", "5 ft 6 1/2 in"
  const ftIn = s.match(/^([+-]?\d+(?:\.\d+)?)\s*(?:'|ft|foot|feet)\s*[- ]?\s*(\d+(?:\.\d+)?|\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+)\s*(?:"|in|inch|inches)?$/i);
  if (ftIn) {
    const ft = Number(ftIn[1]);
    const inch = _unParseFractionOrFloat(ftIn[2]);
    const sign = ft < 0 || ftIn[1].startsWith('-') ? -1 : 1;
    return _unClean(ft * 304.8 + sign * inch * 25.4);
  }

  // Single value (possibly fractional) with optional unit
  const m = s.match(/^([+-]?(?:\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z"'°]+)?$/);
  if (!m) {
    throw new Error(`Invalid length "${val}". Supported: mm, cm, m, in, ft, fractions ("3/4 in", "1 1/2\\""), feet+inches ("5' 6\\"").`);
  }
  const num = _unParseFractionOrFloat(m[1]);
  const unit = (m[2] || 'mm').toLowerCase();
  if (unit === 'mm') return num;
  if (unit === 'cm') return _unClean(num * 10);
  if (unit === 'm') return _unClean(num * 1000);
  if (unit === 'in' || unit === 'inch' || unit === 'inches' || unit === '"') return _unClean(num * 25.4);
  if (unit === 'ft' || unit === 'foot' || unit === 'feet' || unit === "'") return _unClean(num * 304.8);
  throw new Error(`Unknown length unit "${m[2]}" in "${val}". Supported: mm, cm, m, in, ft, ', ".`);
}

export function parseMassKg(val, fallback = 0) {
  const direct = _unNum(val, fallback);
  if (direct !== null) return direct;
  if (typeof val !== 'string') {
    throw new Error(`Invalid mass "${val}". Use a number (kg) or string like "2500 lb", "500 g", "1.2 t".`);
  }
  const s = val.trim().replace(/,/g, '');
  if (!s) return fallback;
  const m = s.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z]+)?$/);
  if (!m) {
    throw new Error(`Invalid mass "${val}". Supported: kg, g, lb/lbs, oz, ton/tons, t/tonne.`);
  }
  const num = Number(m[1]);
  const unit = (m[2] || 'kg').toLowerCase();
  if (unit === 'kg') return num;
  if (unit === 'g') return num * 0.001;
  if (unit === 'lb' || unit === 'lbs') return num * 0.45359237;
  if (unit === 'oz') return num * 0.028349523125;
  if (unit === 'ton' || unit === 'tons') return num * 907.18474;
  if (unit === 't' || unit === 'tonne' || unit === 'tonnes') return num * 1000;
  throw new Error(`Unknown mass unit "${m[2]}" in "${val}". Supported: kg, g, lb/lbs, oz, ton/tons, t/tonne.`);
}

export function parseForceN(val, fallback = 0) {
  const direct = _unNum(val, fallback);
  if (direct !== null) return direct;
  if (typeof val !== 'string') {
    throw new Error(`Invalid force "${val}". Use a number (N) or string like "400 lbf", "1.8 kN", "180 kgf".`);
  }
  const s = val.trim().replace(/,/g, '');
  if (!s) return fallback;
  const m = s.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z]+)?$/);
  if (!m) {
    throw new Error(`Invalid force "${val}". Supported: N, kN, lbf/lb/lbs, kgf/kg.`);
  }
  const num = Number(m[1]);
  const unit = (m[2] || 'n').toLowerCase();
  if (unit === 'n') return num;
  if (unit === 'kn') return num * 1000;
  if (unit === 'lbf' || unit === 'lb' || unit === 'lbs') return num * 4.4482216152605;
  if (unit === 'kgf' || unit === 'kg') return num * 9.80665;
  throw new Error(`Unknown force unit "${m[2]}" in "${val}". Supported: N, kN, lbf/lb/lbs, kgf/kg.`);
}

export function parseAngleDeg(val, fallback = 0) {
  const direct = _unNum(val, fallback);
  if (direct !== null) return direct;
  if (typeof val !== 'string') {
    throw new Error(`Invalid angle "${val}". Use a number (deg) or string like "45 deg", "0.785 rad".`);
  }
  const s = val.trim();
  if (!s) return fallback;
  const m = s.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(deg|degrees|°|rad|radians)?$/i);
  if (!m) {
    throw new Error(`Invalid angle "${val}". Supported: deg/°, rad.`);
  }
  const num = Number(m[1]);
  const unit = (m[2] || 'deg').toLowerCase();
  if (unit === 'rad' || unit === 'radians') return (num * 180) / Math.PI;
  return num;
}

export function formatMmImperial(mm) {
  const v = Number.isFinite(mm) ? mm : 0;
  const inches = v / 25.4;
  return `${Math.round(v)} mm (${inches.toFixed(1)} in)`;
}

export const units = {
  parseLengthMm,
  parseMassKg,
  parseForceN,
  parseAngleDeg,
  formatMmImperial,
};
