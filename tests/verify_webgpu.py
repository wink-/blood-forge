import asyncio
import functools
import http.server
import os
import socketserver
import threading
import time
from io import BytesIO
from pathlib import Path
from PIL import Image
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
DOCS_DIR = ROOT / "docs"
ASSETS_DIR = DOCS_DIR / "assets"
ARTIFACT_HTML = Path("/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/e17797b2-b6c9-4a94-8f77-d6aea7a730d0/blood_forge_studio.html")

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
    px = list(img.getdata())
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

    # Test all 5 visual modes on enclosure & trailer
    for rid in ["plastic_enclosure", "cement_water_feature", "trailer_frame"]:
        await page.evaluate(f"() => window.__BLOOD_FORGE_API__.selectRecipe('{rid}')")
        for m in MODES:
            await page.evaluate(f"() => window.__BLOOD_FORGE_API__.setMode('{m}')")
            await wait_frames(page, 4)
            shot = await canvas.screenshot()
            var = canvas_variance(shot)
            assert var > 50.0, f"Blank/flat canvas on {rid}/{m}: variance={var}"
    print("  all 15 recipe×mode WebGPU sweeps non-blank!")

    # Test live Codemode edit + Run in Blood WASM
    await page.evaluate("async () => { await window.__BLOOD_FORGE_API__.selectRecipe('trailer_frame', 'fea'); }")
    before_stress = await page.evaluate("() => window.__BLOOD_FORGE_STATE__.lastMetrics.maxVmStressMpa")
    await page.evaluate("() => { const el = document.getElementById('codeBox'); el.value = el.value.replace('payloadKg: 1134', 'payloadKg: 1600'); }")
    await page.click("#runBtn")
    await wait_frames(page, 5)
    # Also test parameter setter
    await page.evaluate("async () => { await window.__BLOOD_FORGE_API__.setParam('payloadKg', 1600); }")
    await wait_frames(page, 4)
    after_stress = await page.evaluate("() => window.__BLOOD_FORGE_STATE__.lastMetrics.maxVmStressMpa")
    print(f"  codemode live re-solve: stress {before_stress} MPa -> {after_stress} MPa")
    assert after_stress > before_stress * 1.15, f"Expected higher stress after payload bump: {before_stress} -> {after_stress}"

    gpu_errs = await page.evaluate("() => window.__BLOOD_FORGE_STATE__.gpuErrors")
    assert len(gpu_errs) == 0, f"GPU errors: {gpu_errs}"
    assert len(page_errors) == 0, f"Page errors: {page_errors}"
    assert len(console_errors) == 0, f"Console errors: {console_errors}"
    print(f"  0 console errors, 0 page errors, 0 GPU validation errors!")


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
            await run_suite(page, ARTIFACT_HTML.as_uri(), capture_heroes=False)
            await browser.close()
    finally:
        httpd.shutdown()
    print("\nREAL DAWN WEBGPU E2E PASSED (docs/index.html + standalone artifact)!")


if __name__ == "__main__":
    asyncio.run(main())
