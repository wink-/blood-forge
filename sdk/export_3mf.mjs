// 3MF exporter delegating IEEE CRC-32, RFC 1951 DEFLATE, and PKZIP packing to Blood `blood_render.wasm`.
// Compatible with PrusaSlicer, Bambu Studio, OrcaSlicer, Cura, and Windows 3D Builder.
// All private helpers use the `_mf` prefix for pack_studio.mjs concatenation safety.
import { getDefaultRenderApi } from './render.mjs';

function _mfEscapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function export3MF(parts, title = 'blood-forge model', renderApi = null) {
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
      `    <object id="${objId}" name="${_mfEscapeXml(part.name || `part_${objId}`)}" type="model">\n` +
      `      <mesh>\n` +
      `        <vertices>\n${vLines.join('\n')}\n        </vertices>\n` +
      `        <triangles>\n${tLines.join('\n')}\n        </triangles>\n` +
      `      </mesh>\n` +
      `    </object>`,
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
    `  <metadata name="Title">${_mfEscapeXml(title)}</metadata>\n` +
    `  <metadata name="Application">blood-forge</metadata>\n` +
    `  <resources>\n${objectsXml.join('\n')}\n  </resources>\n` +
    `  <build>\n${itemsXml.join('\n')}\n  </build>\n` +
    `</model>\n`;

  const r = renderApi || getDefaultRenderApi();
  return r.zipPack([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: '3D/3dmodel.model', data: modelXml },
  ]);
}
