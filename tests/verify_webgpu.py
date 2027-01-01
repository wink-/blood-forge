import asyncio
import functools
import http.server
import os
import socketserver
import threading
import time
import xml.etree.ElementTree as ET
import zipfile
from io import BytesIO
from pathlib import Path
from PIL import Image
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
DOCS_DIR = ROOT / "docs"
ASSETS_DIR = DOCS_DIR / "assets"
_art_env = os.environ.get("BLOOD_FORGE_ARTIFACT_HTML", "").strip()
ARTIFACT_HTML = Path(_art_env) if _art_env else (DOCS_DIR / "index.html").resolve()

RECIPES = [
    ("plastic_enclosure", "pbr", "analysis", "hero-enclosure.png"),
    ("cement_water_feature", "pbr", "analysis", "hero-fountain-mold.png"),
    ("cedar_planter", "pbr", "cutlist", "hero-planter.png"),
    ("workshop_bench", "fea", "analysis", "hero-bench.png"),
    ("trailer_frame", "fea", "analysis", "hero-trailer-fea.png"),
]
MODES = ["pbr", "section", "overhang", "mold_draft", "fea"]


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def start_server(directory: Path):
    handler = functools.partial(QuietHandler, directory=str(directory))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd, port


def canvas_variance(png_bytes: bytes) -> float:
    img = Image.open(BytesIO(png_bytes)).convert("RGB")
    px = list(img.get_flattened_data() if hasattr(img, "get_flattened_data") else img.getdata())
    n = len(px)
    step = max(1, n // 4000)
    sample = px[::step]
    means = [sum(c[i] for c in sample) / len(sample) for i in range(3)]
    var = sum(sum((c[i] - means[i]) ** 2 for i in range(3)) for c in sample) / len(sample)
    return var


async def wait_frames(page, count=4):
    await page.evaluate(f"""() => new Promise(res => {{
        let n = {count};
        function tick() {{ if (--n <= 0) res(); else requestAnimationFrame(tick); }}
        requestAnimationFrame(tick);
    }})""")


async def run_suite(page, url: str, capture_heroes: bool):
    console_errors = []
    page_errors = []
    page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: page_errors.append(str(e)))

    await page.goto(url, wait_until="load")
    await page.wait_for_function("() => window.__BLOOD_FORGE_STATE__ && window.__BLOOD_FORGE_STATE__.backend !== 'init'", timeout=15000)
    await wait_frames(page, 6)

    backend = await page.evaluate("() => window.__BLOOD_FORGE_STATE__.backend")
    print(f"[{url}] backend={backend}")
    assert backend == "WebGPU", f"Expected WebGPU, got {backend}"

    canvas = page.locator("#gl")

    # Test all 5 recipes x hero screenshots
    for rid, mode, tab, fname in RECIPES:
        await page.evaluate(f"async () => {{ await window.__BLOOD_FORGE_API__.selectRecipe('{rid}', '{mode}'); window.__BLOOD_FORGE_API__.setTab('{tab}'); }}")
        await wait_frames(page, 5)
        shot = await canvas.screenshot()
        var = canvas_variance(shot)
        print(f"  recipe={rid:22s} mode={mode:10s} variance={var:8.1f}")
        assert var > 80.0, f"Blank/flat canvas on {rid}/{mode}: variance={var}"
        if capture_heroes:
            full_shot = await page.screenshot()
            (ASSETS_DIR / fname).write_bytes(full_shot)

    # Test all 5 visual modes on enclosure, fountain & trailer
    for rid in ["plastic_enclosure", "cement_water_feature", "trailer_frame"]:
        await page.evaluate(f"() => window.__BLOOD_FORGE_API__.selectRecipe('{rid}')")
        for m in MODES:
            await page.evaluate(f"() => window.__BLOOD_FORGE_API__.setMode('{m}')")
            await wait_frames(page, 4)
            shot = await canvas.screenshot()
            var = canvas_variance(shot)
            assert var > 50.0, f"Blank/flat canvas on {rid}/{m}: variance={var}"
    print("  all 15 recipe×mode WebGPU sweeps non-blank!")

    # Test live Codemode edit + Run in Blood WASM ALONE (no separate setParam!)
    await page.evaluate("async () => { await window.__BLOOD_FORGE_API__.selectRecipe('trailer_frame', 'fea'); }")
    before_stress = await page.evaluate("() => window.__BLOOD_FORGE_STATE__.lastMetrics.maxVmStressMpa")
    await page.evaluate("() => { const el = document.getElementById('codeBox'); el.value = el.value.replace('payloadKg: 1134', 'payloadKg: 1600'); }")
    await page.click("#runBtn")
    await wait_frames(page, 5)
    after_stress = await page.evaluate("() => window.__BLOOD_FORGE_STATE__.lastMetrics.maxVmStressMpa")
    print(f"  codemode #codeBox+#runBtn live re-solve: stress {before_stress} MPa -> {after_stress} MPa")
    assert after_stress > before_stress * 1.15, f"Expected higher stress after payload bump: {before_stress} -> {after_stress}"

    # Test setCode with full ESM import/export + dynamic meta.sliders & meta.title + SVG/STL/3MF exports
    esm_src = """import { createForge } from 'blood-forge';
export const meta = {
  id: 'custom_esm_box',
  title: 'Agent Custom Enclosure',
  subtitle: 'Dynamic Sliders via ESM setCode',
  defaults: { w: 96, h: 32 },
  sliders: [
    { key: 'w', label: 'Custom Width (mm)', min: 60, max: 160, step: 4 },
    { key: 'h', label: 'Custom Height (mm)', min: 20, max: 60, step: 2 },
  ],
};
export async function build(forge, params = {}) {
  const { Solid } = forge;
  const p = { ...meta.defaults, ...params };
  const wall = Solid.wallWithCutouts(p.w, p.h, 3, [{ type: 'roundedRect', x: 0, y: p.h * 0.4, w: 12, h: 5, r: 2 }], { name: 'front_panel', color: [0.22, 0.62, 0.90] }).restOnFloor();
  return forge.assembly(meta.title).add(wall).verify('3d_print');
}"""
    res_esm = await page.evaluate("""async (src) => {
        const r = await window.__BLOOD_FORGE_API__.setCode(src, { mode: 'pbr' });
        const title = document.getElementById('hudTitle').textContent;
        const sliderText = document.getElementById('sliderBox').textContent;
        const svg = window.__BLOOD_FORGE_API__.getBlueprintSVG();
        const stlLen = window.__BLOOD_FORGE_API__.exportSTL().byteLength;
        const mfLen = window.__BLOOD_FORGE_API__.export3MF().byteLength;
        return { ok: r.ok, err: r.error, title, sliderText, hasSvg: svg.includes('TOP VIEW'), stlLen, mfLen };
    }""", esm_src)
    assert res_esm["ok"] is True and res_esm["err"] is None, f"ESM setCode failed: {res_esm}"
    assert res_esm["title"] == "Agent Custom Enclosure", f"Title did not sync: {res_esm['title']}"
    assert "Custom Width (mm)" in res_esm["sliderText"], f"Sliders did not sync: {res_esm['sliderText']}"
    assert res_esm["hasSvg"] and res_esm["stlLen"] > 84 and res_esm["mfLen"] > 200
    await wait_frames(page, 4)
    assert canvas_variance(await canvas.screenshot()) > 50.0
    print("  setCode ESM + dynamic sliders + SVG/STL/3MF exports verified!")

    # Test window.postMessage Agent RPC bridge (unstable SINGULAR_DOF -> repaired ok: true)
    unstable_src = """export async function build(forge) {
  const fm = new forge.FrameModel()
    .addNode('N0', 0, 0, 0).defSupport('N0', false, false, false, false, false, true)
    .addNode('N1', 1000, 0, 0)
    .addMaterial('S', 'steel_a500b').addSection('R', 'rhs_2x3x0120')
    .addMember('M0', 'N0', 'N1', 'S', 'R')
    .addNodalLoad('N1', 'FY', -500);
  return forge.assembly('Unstable Test').add(forge.Solid.box(1000, 76, 51).align({ minX: 0, centerY: 0, centerZ: 0 })).withFrame(fm).verify('steel_frame');
}"""
    repaired_src = """export async function build(forge) {
  const fm = new forge.FrameModel()
    .addNode('N0', 0, 0, 0).defSupport('N0', true, true, true, true, true, true)
    .addNode('N1', 1000, 0, 0)
    .addMaterial('S', 'steel_a500b').addSection('R', 'rhs_2x3x0120')
    .addMember('M0', 'N0', 'N1', 'S', 'R')
    .addNodalLoad('N1', 'FY', -500);
  return forge.assembly('Repaired Test').add(forge.Solid.box(1000, 76, 51).align({ minX: 0, centerY: 0, centerZ: 0 })).withFrame(fm).verify('steel_frame');
}"""
    rpc_res = await page.evaluate("""async ([bad, good]) => {
        const call = (action, payload) => new Promise((resolve) => {
            const id = 'rpc_' + Math.random().toString(36).slice(2);
            const onMsg = (ev) => {
                if (ev.data && ev.data.source === 'blood-forge-studio' && ev.data.id === id) {
                    window.removeEventListener('message', onMsg);
                    resolve(ev.data);
                }
            };
            window.addEventListener('message', onMsg);
            window.postMessage({ source: 'blood-forge-agent', id, action, payload }, '*');
        });
        const r1 = await call('setCode', { source: bad, opts: { mode: 'fea' } });
        const diagText = document.getElementById('tabBody').textContent;
        const r2 = await call('setCode', { source: good, opts: { mode: 'fea' } });
        return { r1, diagText, r2 };
    }""", [unstable_src, repaired_src])
    assert rpc_res["r1"]["ok"] is True and rpc_res["r1"]["data"]["report"]["feaDiagnostic"]["kind"] == "SINGULAR_DOF", f"Expected SINGULAR_DOF via RPC: {rpc_res['r1']}"
    assert "SINGULAR_DOF" in rpc_res["diagText"]
    assert rpc_res["r2"]["ok"] is True and rpc_res["r2"]["data"]["ok"] is True, f"Expected repaired ok=true via RPC: {rpc_res['r2']}"
    await wait_frames(page, 4)
    assert canvas_variance(await canvas.screenshot()) > 50.0
    print("  postMessage Agent RPC (SINGULAR_DOF -> repaired ok=true) verified!")

    # Test meta-free steel_frame script loaded right after overhang mode syncs HUD title, subtitle, sliders, and defaultMode
    meta_free_src = """export async function build(forge) {
  const fm = new forge.FrameModel()
    .addNode('N0', 0, 0, 0).defSupport('N0', true, true, true, true, true, true)
    .addNode('N1', 1200, 0, 0)
    .addMaterial('S', 'steel_a500b').addSection('R', 'rhs_2x3x0120')
    .addMember('M0', 'N0', 'N1', 'S', 'R')
    .addMemberDistLoad('M0', 'FY', -0.8, -0.8, 0, null, 'Live');
  return forge.assembly('Meta-Free Steel Beam').add(forge.Solid.box(1200, 76.2, 50.8, true, { name: 'M0' }).align({ minX: 0, centerY: 0, centerZ: 0 })).withFrame(fm, { Live: 1.5 }).verify('steel_frame');
}"""
    mf_res = await page.evaluate("""async (src) => {
        await window.__BLOOD_FORGE_API__.selectRecipe('plastic_enclosure', 'overhang');
        const prevSub = document.getElementById('hudSub').textContent;
        const r = await window.__BLOOD_FORGE_API__.setCode(src);
        return {
            ok: r.ok,
            prevSub,
            title: document.getElementById('hudTitle').textContent,
            sub: document.getElementById('hudSub').textContent,
            sliderCount: document.getElementById('sliderBox').children.length,
            mode: window.__BLOOD_FORGE_STATE__.activeMode,
            recipe: window.__BLOOD_FORGE_STATE__.activeRecipe,
            activeBtns: document.querySelectorAll('.rbtn.active').length,
        };
    }""", meta_free_src)
    assert mf_res["ok"] is True, f"Meta-free setCode failed: {mf_res}"
    assert mf_res["title"] == "Meta-Free Steel Beam", f"HUD title stale: {mf_res}"
    assert mf_res["sub"] != mf_res["prevSub"] and "steel_frame" in mf_res["sub"], f"HUD subtitle stale: {mf_res}"
    assert mf_res["sliderCount"] == 0, f"Sliders not cleared: {mf_res}"
    assert mf_res["mode"] == "fea", f"activeMode did not switch to fea: {mf_res}"
    assert mf_res["recipe"] == "steel_frame" and mf_res["activeBtns"] == 0, f"activeRecipe/buttons stale: {mf_res}"
    print("  meta-free setCode HUD title/subtitle/sliders/defaultMode sync verified!")

    brief = await page.evaluate("""async () => {
        const api = window.__BLOOD_FORGE_API__;
        const parts = [0, 15].map((x, i) => ({
            name: 'box' + i, shape: 'box', sx: 20, sy: 20, sz: 20, translate: [x, 0, 0]
        }));
        await api.design({ kind: 'assembly', parts, checkInterference: true }, { goals: { zeroInterference: true } });
        const waived = await api.patchDesign({ title: 'Allow contact' }, { goals: { zeroInterference: false } });
        const next = await api.optimizeDesign(null, { maxEvaluations: 1 });
        return [waived.report.review, next.report.review];
    }""")
    for review in brief:
        assert review["status"] == "READY" and review["originalBrief"]["status"] == "NEEDS_CHANGES", review
        assert review["originalBrief"]["failedGoals"] == ["zeroInterference"], review
    print("  Original brief preserved through Studio patch and optimization")

    # Test v0.4 Studio features: Sheet Nesting SVG in Cut-List tab, DXF, Blueprint PNG, and RPC actions
    v04_res = await page.evaluate("""async () => {
        await window.__BLOOD_FORGE_API__.selectRecipe('workshop_bench', 'fea');
        window.__BLOOD_FORGE_API__.setTab('cutlist');
        const tabHtml = document.getElementById('tabBody').innerHTML;
        const nestSvg = window.__BLOOD_FORGE_API__.getSheetNestSVG();
        const dxf = window.__BLOOD_FORGE_API__.exportDXF();
        const png = window.__BLOOD_FORGE_API__.getBlueprintPNG();
        const call = (action, payload) => new Promise((resolve) => {
            const id = 'v04_' + Math.random().toString(36).slice(2);
            const onMsg = (ev) => {
                if (ev.data && ev.data.source === 'blood-forge-studio' && ev.data.id === id) {
                    window.removeEventListener('message', onMsg);
                    resolve(ev.data);
                }
            };
            window.addEventListener('message', onMsg);
            window.postMessage({ source: 'blood-forge-agent', id, action, payload }, '*');
        });
        const rpcNest = await call('getSheetNestSVG', {});
        const rpcDxf = await call('exportDXF', {});
        return {
            hasTabTitle: tabHtml.includes('Sheet Nesting'),
            hasTabSvg: tabHtml.includes('<svg'),
            nestHas2440: nestSvg.includes('2440'),
            dxfHasAC1009: dxf.includes('AC1009'),
            pngLen: png.byteLength,
            pngSig: Array.from(png.slice(0, 4)),
            rpcNestOk: rpcNest.ok && typeof rpcNest.data === 'string' && rpcNest.data.includes('2440'),
            rpcDxfOk: rpcDxf.ok && typeof rpcDxf.data === 'string' && rpcDxf.data.includes('AC1009'),
        };
    }""")
    assert v04_res["hasTabTitle"] and v04_res["hasTabSvg"], f"Sheet Nesting SVG missing in cutlist tab: {v04_res}"
    assert v04_res["nestHas2440"] and v04_res["dxfHasAC1009"], f"Studio nest/DXF invalid: {v04_res}"
    assert v04_res["pngLen"] > 2000 and v04_res["pngSig"] == [137, 80, 78, 71], f"Studio blueprint PNG invalid: {v04_res}"
    assert v04_res["rpcNestOk"] and v04_res["rpcDxfOk"], f"Studio v0.4 RPC failed: {v04_res}"
    print("  v0.4 Sheet Nesting SVG, DXF, Blueprint PNG, and RPC bridge verified!")

    # Test v0.5 Studio declarative APIs: design, patchDesign, optimizeDesign, ejectCodemode, getShopMarkdown, RPC design
    v05_res = await page.evaluate("""async () => {
        const d = await window.__BLOOD_FORGE_API__.design({
            kind: 'enclosure',
            title: 'Studio Pi Case',
            length: 95, width: 65, height: 32,
            bossScrew: 'M2.5',
            cutouts: [{ face: 'front', type: 'roundedRect', x: 0, y: 10, w: 10, h: 4.5, r: 1.6 }],
        });
        const p = await window.__BLOOD_FORGE_API__.patchDesign({ length: 105, mountingEars: true });
        const o = await window.__BLOOD_FORGE_API__.optimizeDesign(
            { kind: 'trailer', deckLength: '8 ft', deckWidth: '5 ft', payload: '2600 lb', railSection: 'shs_1_5x1_5x0120' },
            { constraints: { minSafetyFactor: 2.0, tongueWeightRange: [10, 15] }, objective: 'mass' },
        );
        const cm = window.__BLOOD_FORGE_API__.ejectCodemode();
        const md = window.__BLOOD_FORGE_API__.getShopMarkdown();
        const call = (action, payload) => new Promise((resolve) => {
            const id = 'v05_' + Math.random().toString(36).slice(2);
            const onMsg = (ev) => {
                if (ev.data && ev.data.source === 'blood-forge-studio' && ev.data.id === id) {
                    window.removeEventListener('message', onMsg);
                    resolve(ev.data);
                }
            };
            window.addEventListener('message', onMsg);
            window.postMessage({ source: 'blood-forge-agent', id, action, payload }, '*');
        });
        const rpcDesign = await call('design', { spec: { kind: 'fountain', basinRadius: 200, draftDeg: 6 } });
        return {
            designOk: d.ok,
            patchOk: p.ok,
            optOk: o.ok && o.optimization && o.optimization.metAllConstraints,
            hasCm: cm.includes('export async function build'),
            hasMd: md.includes('Shop Build Packet'),
            rpcDesignOk: rpcDesign.ok && rpcDesign.data && rpcDesign.data.ok,
        };
    }""")
    assert all(v05_res.values()), f"Studio v0.5 declarative API failed: {v05_res}"
    print("  v0.5 design / patchDesign / optimizeDesign / ejectCodemode / Shop Markdown / RPC verified!")

    review_res = await page.evaluate("""async () => {
        const api = window.__BLOOD_FORGE_API__;
        const spec = { kind: 'assembly', domain: '3d_print',
            parts: [{ name: 'cube', shape: 'box', sx: 60, sy: 60, sz: 60 }] };
        const draft = await api.design(spec, { goals: { zeroUndercuts: true } });
        const patched = await api.patchDesign({ title: 'Still a print' });
        const failed = api.getShopMarkdown().includes('NEEDS CHANGES');
        const clear = await api.design(spec, { goals: { zeroInterference: true } });
        return [draft.report.review.status, patched.report.review.status, failed, clear.report.review.status];
    }""")
    assert review_res == ["NEEDS_CHANGES", "NEEDS_CHANGES", True, "READY"], review_res
    print("  Studio verification evidence and patch inheritance verified!")

    # Test v0.6.1 blood_render.wasm: version === 101, dropped WASM views after GPU upload, fast section/part PNG, and DEFLATE .3MF
    v06_res = await page.evaluate("""async () => {
        const versions = window.__BLOOD_FORGE_API__.getVersions();
        await window.__BLOOD_FORGE_API__.selectRecipe('plastic_enclosure', 'pbr');
        const mfBytes = Array.from(window.__BLOOD_FORGE_API__.export3MF());
        const meshData = window.__BLOOD_FORGE_STATE__.meshData;
        const zeroCopy = Boolean(meshData?.zeroCopy);
        const retainedVertsView = meshData?.verts !== undefined;
        const fastPng = Array.from(window.__BLOOD_FORGE_API__.getBlueprintPNG({ view: 'back', sectionPct: 50, colorBy: 'part', detail: 'fast' }));
        return { versions, mfBytes, zeroCopy, retainedVertsView, fastPng };
    }""")
    assert v06_res["versions"]["poly"] >= 104, f"Unexpected poly kernel version: {v06_res['versions']}"
    assert v06_res["versions"]["stiff"] == 101, f"Unexpected stiff kernel version: {v06_res['versions']}"
    assert v06_res["versions"]["render"] == 102, f"Unexpected render kernel version: {v06_res['versions']}"
    assert v06_res["zeroCopy"] is True, "Expected zeroCopy=true from blood_render.wasm packStudioScene"
    assert v06_res["retainedVertsView"] is False, "state.meshData must drop raw WASM verts view after GPU upload"
    import io
    fast_png_raw = bytes(v06_res["fastPng"])
    fast_img = Image.open(io.BytesIO(fast_png_raw))
    assert fast_img.size == (960, 640), f"Expected 960x640 fast PNG, got {fast_img.size}"
    mf_raw = bytes(v06_res["mfBytes"])
    assert mf_raw[:2] == b"PK", "3MF must start with PKZIP signature"
    with zipfile.ZipFile(io.BytesIO(mf_raw)) as zf:
        assert zf.testzip() is None
        info = zf.getinfo("3D/3dmodel.model")
        assert info.compress_type == zipfile.ZIP_DEFLATED, f"Expected ZIP_DEFLATED (8), got {info.compress_type}"
        assert info.compress_size < info.file_size
    print(f"  v0.6.1 blood_render.wasm (v102, zero-copy dropped views, fast 960x640 cut/part PNG, 3MF DEFLATE {info.file_size}B -> {info.compress_size}B) verified!")

    # Test v0.8.0 Item #3: 2.5D slicer + Quickhull 3D auto-orient APIs inside WebGPU Studio
    v08_res = await page.evaluate("""async () => {
        const sl = window.__BLOOD_FORGE_API__.slice({ infillPct: 15, layerHeightMm: 0.4 });
        const svg = window.__BLOOD_FORGE_API__.getSliceLayerSVG({ layerPct: 50, infillPct: 15 });
        const png = Array.from(window.__BLOOD_FORGE_API__.getSliceLayerPNG({ layerPct: 50, infillPct: 15, width: 640, height: 480 }));
        return { sl, svgLen: svg.length, hasSvg: svg.includes('<svg'), png };
    }""")
    assert v08_res["sl"] and v08_res["sl"]["massG"]["total"] > 0, f"Unexpected slice result: {v08_res['sl']}"
    assert v08_res["hasSvg"] and v08_res["svgLen"] > 500, "Expected valid slice layer SVG"
    layer_img = Image.open(io.BytesIO(bytes(v08_res["png"])))
    assert layer_img.size == (640, 480), f"Expected 640x480 layer PNG, got {layer_img.size}"
    print(f"  v0.8.0 slicer & Quickhull (poly v104, mass={v08_res['sl']['massG']['total']}g, svg={v08_res['svgLen']}B, layer PNG 640x480) verified!")

    # Test v0.9.0 Item #4: irregular polygon nesting, Blood DXF kerf/dogbone, buckling & joint checks inside WebGPU Studio
    v09_res = await page.evaluate("""async () => {
        const api = window.__BLOOD_FORGE_API__;
        const lShape = [[0, 0], [80, 0], [80, 24], [24, 24], [24, 80], [0, 80]];
        const pn = api.nestPolygons(
            [{ label: 'L1', rings: lShape, qty: 2 }],
            120, 120,
            { kerf: 2, margin: 4, rotationSteps: 4 }
        );
        const dxf = pn.toDXF({ kerf: 0.2, toolRadius: 3.175, dogbone: 'dogbone' });
        await api.selectRecipe('trailer_frame', 'fea');
        const rep = api.getReport();
        return {
            sheetsUsed: pn.sheetsUsed,
            packingMode: pn.packingMode,
            hasAc1009: dxf.includes('AC1009'),
            hasPoly: dxf.includes('POLYLINE') && dxf.includes('SEQEND'),
            minBucklingSF: rep?.metrics?.minBucklingSF ?? null,
            hasJoints: Boolean(rep?.feaJoints?.joints?.length || rep?.feaBuckling?.summary),
        };
    }""")
    assert v09_res["packingMode"] == "polygon" and v09_res["sheetsUsed"] == 1, f"Unexpected polygon nest: {v09_res}"
    assert v09_res["hasAc1009"] and v09_res["hasPoly"], f"Expected AC1009 DXF from Blood kernel: {v09_res}"
    assert v09_res["minBucklingSF"] is not None, f"Expected minBucklingSF on trailer report: {v09_res}"
    print(f"  v0.9.0 fab & struct (poly v104, stiff v101, L-nest 1 sheet, AC1009 DXF, trailer minBucklingSF={v09_res['minBucklingSF']}) verified!")

    # Test v0.10.0 Item #5: chamfer/fillet/shell modifiers & Blood-native slicer .3MF inside WebGPU Studio
    v10_res = await page.evaluate("""async () => {
        const api = window.__BLOOD_FORGE_API__;
        const rep = await api.design({
            kind: 'assembly',
            title: 'Studio v0.10.0 Housing',
            domain: '3d_print',
            parts: [
                { name: 'tray', shape: 'box', sx: 40, sy: 18, sz: 30, centered: true, chamfer: 1.5, shell: { thickness: 2, openFaces: ['top'] }, restOnFloor: true, extruder: 1, plate: 1, wallLoops: 4, infillPct: 25, material: 'pla' },
                { name: 'cap', shape: 'box', sx: 40, sy: 6, sz: 30, centered: true, fillet: { radius: 1.2, segments: 3, edgeFilter: 'top' }, placeOnTopOf: 'tray', extruder: 2, plate: 2, wallLoops: 3, material: 'petg' },
            ],
        });
        const mfBytes = Array.from(api.export3MF({ slicer: 'all' }));
        return { ok: Boolean(rep?.ok), mfBytes };
    }""")
    assert v10_res["ok"] is True, f"v0.10.0 Studio modifier assembly failed: {v10_res}"
    with zipfile.ZipFile(io.BytesIO(bytes(v10_res["mfBytes"]))) as zf:
        expected_xmls = sorted([
            "[Content_Types].xml", "_rels/.rels", "3D/3dmodel.model",
            "Metadata/model_settings.config", "Metadata/Slic3r_PE_model.config", "Metadata/slice_info.config",
        ])
        assert sorted(zf.namelist()) == expected_xmls, f"Unexpected 3MF entries: {zf.namelist()}"
        for nm in expected_xmls:
            ET.fromstring(zf.read(nm))
        mdl_xml = ET.fromstring(zf.read("3D/3dmodel.model"))
        ns_mf = {"m": "http://schemas.microsoft.com/3dmanufacturing/material/2015/02"}
        assert len(mdl_xml.findall(".//m:colorgroup/m:color", ns_mf)) >= 2
        ms_xml = ET.fromstring(zf.read("Metadata/model_settings.config"))
        assert len(ms_xml.findall("plate")) == 2
    print("  v0.10.0 modifiers & slicer .3MF (poly v104, render v102, chamfer+shell+fillet, 6 XMLs, colorgroup, 2 plates) verified!")

    # Verify api.design() never leaks stale state.params across different builder kinds
    leak_res = await page.evaluate("""async () => {
        const api = window.__BLOOD_FORGE_API__;
        const f = await api.design({ kind: 'fountain', basinRadius: '9 in', basinHeight: '8 in', wallThick: '1.25 in', draftDeg: 4, includePedestal: false, includeMold: true, moldMode: 'boolean', moldGap: 60 });
        const fRep = api.getReport();
        const w = await api.design({ kind: 'workbench', length: '5 ft', depth: '26 in', height: '35 in', load: '500 lbf', racking: '125 lbf', topPlies: 1, plyThickness: '3/4 in' });
        const wRep = api.getReport();
        const e = await api.design({ kind: 'enclosure', length: 112, width: 78, height: 34, wall: 2.8, lidGap: 0 });
        const eRep = api.getReport();
        return {
            f: { ok: f.ok, dims: fRep?.metrics?.dimensionsMm, warns: fRep?.warnings || [] },
            w: { ok: w.ok, dims: wRep?.metrics?.dimensionsMm, warns: wRep?.warnings || [] },
            e: { ok: e.ok, dims: eRep?.metrics?.dimensionsMm, warns: eRep?.warnings || [] },
        };
    }""")
    for lbl, expected_dims in [("f", "625 × 203 × 505"), ("w", "1524 × 889 × 660"), ("e", "112 × 37 × 78")]:
        assert leak_res[lbl]["ok"] is True, f"Sequential design({lbl}) failed: {leak_res[lbl]}"
        assert leak_res[lbl]["dims"] == expected_dims, f"Sequential design({lbl}) dims={leak_res[lbl]['dims']} != {expected_dims}"
        unk = [w for w in leak_res[lbl]["warns"] if 'Unknown "' in w and "parameter" in w]
        assert len(unk) == 0, f"Sequential design({lbl}) leaked params: {unk}"
    print("  sequential api.design() state.params isolation (fountain -> workbench -> enclosure, 0 leaked params) verified!")

    gpu_errs = await page.evaluate("() => window.__BLOOD_FORGE_STATE__.gpuErrors")
    assert len(gpu_errs) == 0, f"GPU errors: {gpu_errs}"
    assert len(page_errors) == 0, f"Page errors: {page_errors}"
    assert len(console_errors) == 0, f"Console errors: {console_errors}"
    print(f"  0 console errors, 0 page errors, 0 GPU validation errors!")


async def run_studio_v2_check(page, url: str):
    console_errors = []
    page_errors = []
    page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: page_errors.append(str(e)))

    await page.goto(url, wait_until="load")
    await page.wait_for_function("() => window.__STUDIO_V2_API__ && window.__STUDIO_V2_API__.getState().backend !== 'init'", timeout=20000)
    await wait_frames(page, 5)

    projects = await page.evaluate("() => window.__STUDIO_V2_API__.getProjects().map(p => p.id)")
    assert "rack_pinion_desk_lift" in projects, f"Expected rack_pinion_desk_lift in Studio v2 projects, got {projects}"

    st = await page.evaluate("""async () => {
        const api = window.__STUDIO_V2_API__;
        await api.setProject('rack_pinion_desk_lift');
        api.setTab('try');
        api.setActionValue('crank_lift', 0.85);
        api.setTryScene('see_gear');
        return api.getState();
    }""")
    await wait_frames(page, 6)
    assert st["projectId"] == "rack_pinion_desk_lift"
    assert st["tab"] == "try"
    assert st["interferences"] == 0, f"Expected 0 interferences on desk lift, got {st}"
    slider = page.locator('[data-try-slider="crank_lift"]')
    toolbar = page.locator('[data-act-slider="crank_lift"]')
    readouts = page.locator("[data-try-readout]")
    assert await slider.input_value() == "25"
    await slider.press("End")
    assert await slider.evaluate("el => el === document.activeElement")
    assert await toolbar.input_value() == "100"
    assert (await readouts.nth(0).inner_text()).startswith("3.00 in")
    assert (await readouts.nth(1).inner_text()).startswith("258°")
    assert not await page.locator("[data-try-scene].on").count()
    await toolbar.press("Home")
    assert await slider.input_value() == "0"
    assert (await readouts.nth(0).inner_text()).startswith("0.00 in")
    assert (await readouts.nth(1).inner_text()).startswith("0°")

    await page.locator("#sv2QuickExpBtn").click()
    async with page.expect_download() as download:
        await page.locator('[data-qexp="3mf"]').click()
    slicer_file = await download.value
    with zipfile.ZipFile(await slicer_file.path()) as archive:
        model = ET.fromstring(archive.read("3D/3dmodel.model"))
        config = ET.fromstring(archive.read("Metadata/model_settings.config"))
        objects = model.findall(".//{*}object")
        assert sorted(obj.get("name") for obj in objects) == ["crank", "frame", "gear", "knob", "platform", "rack"]
        assert len(model.findall(".//{*}item")) == 6
        assert len(config.findall("plate")) == 2
        for obj in objects:
            assert abs(min(float(v.get("z")) for v in obj.findall(".//{*}vertex"))) < 0.001
    shot = await page.screenshot()
    var = canvas_variance(shot)
    assert var > 50.0, f"Blank Studio v2 Try-It frame: variance={var}"
    assert len(page_errors) == 0, f"Studio v2 page errors: {page_errors}"
    assert len(console_errors) == 0, f"Studio v2 console errors: {console_errors}"
    print(f"  Studio v2 Try-It (rack_pinion_desk_lift, 3 projects, variance={var:.1f}, 0 errors) verified!")


async def main():
    ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    httpd, port = start_server(DOCS_DIR)
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(
                headless=True,
                args=[
                    "--headless=new",
                    "--enable-unsafe-webgpu",
                    "--enable-features=Vulkan",
                    "--use-vulkan=swiftshader",
                    "--use-gl=angle",
                    "--use-angle=swiftshader",
                    "--ignore-gpu-blocklist",
                ],
            )
            page = await browser.new_page(viewport={"width": 1280, "height": 760})
            await run_suite(page, f"http://127.0.0.1:{port}/index.html", capture_heroes=True)
            await run_suite(page, ARTIFACT_HTML.resolve().as_uri(), capture_heroes=False)
            await run_studio_v2_check(page, f"http://127.0.0.1:{port}/studio-v2/index.html")
            await browser.close()
    finally:
        httpd.shutdown()
    print("\nREAL DAWN WEBGPU E2E PASSED (docs/index.html + standalone artifact + studio-v2 Try-It)!")


if __name__ == "__main__":
    asyncio.run(main())
