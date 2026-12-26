// Zero-dependency pure-JS 3MF exporter (ZIP store + IEEE CRC-32 + 3MF XML).
// Compatible with PrusaSlicer, Bambu Studio, OrcaSlicer, Cura, and Windows 3D Builder.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function u16le(view, off, v) { view.setUint16(off, v & 0xffff, true); }
function u32le(view, off, v) { view.setUint32(off, v >>> 0, true); }

function zipStore(entries) {
  const enc = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBytes = enc.encode(name);
    const body = data instanceof Uint8Array ? data : enc.encode(data);
    const crc = crc32(body);

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    u32le(lv, 0, 0x04034b50);
    u16le(lv, 4, 20);
    u16le(lv, 6, 0);
    u16le(lv, 8, 0);
    u16le(lv, 10, 0);
    u16le(lv, 12, 0x21);
    u32le(lv, 14, crc);
    u32le(lv, 18, body.length);
    u32le(lv, 22, body.length);
    u16le(lv, 26, nameBytes.length);
    u16le(lv, 28, 0);
    lh.set(nameBytes, 30);
    localParts.push(lh, body);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    u32le(cv, 0, 0x02014b50);
    u16le(cv, 4, 20);
    u16le(cv, 6, 20);
    u16le(cv, 8, 0);
    u16le(cv, 10, 0);
    u16le(cv, 12, 0);
    u16le(cv, 14, 0x21);
    u32le(cv, 16, crc);
    u32le(cv, 20, body.length);
    u32le(cv, 24, body.length);
    u16le(cv, 28, nameBytes.length);
    u16le(cv, 30, 0);
    u16le(cv, 32, 0);
    u16le(cv, 34, 0);
    u16le(cv, 36, 0);
    u32le(cv, 38, 0);
    u32le(cv, 42, offset);
    ch.set(nameBytes, 46);
    centralParts.push(ch);

    offset += lh.length + body.length;
  }

  let centralSize = 0;
  for (const c of centralParts) centralSize += c.length;
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  u32le(ev, 0, 0x06054b50);
  u16le(ev, 4, 0);
  u16le(ev, 6, 0);
  u16le(ev, 8, entries.length);
  u16le(ev, 10, entries.length);
  u32le(ev, 12, centralSize);
  u32le(ev, 16, offset);
  u16le(ev, 20, 0);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of localParts) { out.set(p, pos); pos += p.length; }
  for (const c of centralParts) { out.set(c, pos); pos += c.length; }
  out.set(eocd, pos);
  return out;
}

function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function export3MF(parts, title = 'blood-forge model') {
  const list = Array.isArray(parts) ? parts : [parts];
  const objectsXml = [];
  const itemsXml = [];

  for (let idx = 0; idx < list.length; idx++) {
    const part = list[idx];
    const objId = idx + 1;
    const verts = part.verts;
    const tris = part.tris;
    const vLines = [];
    for (let i = 0; i < verts.length; i += 3) {
      // Convert Y-up (X, Y, Z) -> Z-up slicer convention (X, -Z, Y) cleanly while keeping right-handed winding!
      const x = verts[i].toFixed(4);
      const y = (-verts[i + 2]).toFixed(4);
      const z = verts[i + 1].toFixed(4);
      vLines.push(`          <vertex x="${x}" y="${y}" z="${z}" />`);
    }
    const tLines = [];
    for (let i = 0; i < tris.length; i += 3) {
      tLines.push(`          <triangle v1="${tris[i]}" v2="${tris[i + 1]}" v3="${tris[i + 2]}" />`);
    }
    objectsXml.push(
      `    <object id="${objId}" name="${escapeXml(part.name || `part_${objId}`)}" type="model">\n` +
      `      <mesh>\n` +
      `        <vertices>\n${vLines.join('\n')}\n        </vertices>\n` +
      `        <triangles>\n${tLines.join('\n')}\n        </triangles>\n` +
      `      </mesh>\n` +
      `    </object>`
    );
    itemsXml.push(`    <item objectid="${objId}" />`);
  }

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n` +
    `  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" />\n` +
    `  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml" />\n` +
    `</Types>\n`;

  const rels =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n` +
    `  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" />\n` +
    `</Relationships>\n`;

  const modelXml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n` +
    `  <metadata name="Title">${escapeXml(title)}</metadata>\n` +
    `  <metadata name="Application">blood-forge</metadata>\n` +
    `  <resources>\n${objectsXml.join('\n')}\n  </resources>\n` +
    `  <build>\n${itemsXml.join('\n')}\n  </build>\n` +
    `</model>\n`;

  return zipStore([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: '3D/3dmodel.model', data: modelXml },
  ]);
}
