"""Generate AMO store screenshots as HTML scenes, then capture with CDP.

Scenes are edge-to-edge browser windows (1280x800): a faithful mock of the
Gemini web UI next to the *real* extension side panel markup/CSS, filled
with real images downloaded from the author's Gemini Library. No marketing
text, no illustrated tiles.

Run: python gen_screenshots.py && python capture_scenes.py
"""
import os, shutil, glob

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
ASSETS = os.path.join(HERE, "assets")
SCENES = os.path.join(HERE, "scenes")
FONTS = os.path.join(HERE, "fonts")
os.makedirs(ASSETS, exist_ok=True)
os.makedirs(SCENES, exist_ok=True)
os.makedirs(FONTS, exist_ok=True)

# --- assets: generic placeholder photos (picsum.photos, seeded) ---
# Deliberately NOT the author's real Library images: store screenshots should
# use common placeholder imagery anyone can relate to, with no private content.
import urllib.request
SIZES = [(600, 900), (900, 650), (700, 700), (900, 650), (700, 700),
         (600, 900), (900, 650), (700, 700), (900, 650)]
for i, (pw, ph) in enumerate(SIZES):
    dst = os.path.join(ASSETS, f"ph{i}.jpg")
    if os.path.exists(dst) and os.path.getsize(dst) > 10000:
        continue
    url = f"https://picsum.photos/seed/gid{i}/{pw}/{ph}"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        open(dst, "wb").write(r.read())
    print("downloaded", dst)
for f in glob.glob(os.path.join(ROOT, "fonts", "*.woff2")):
    shutil.copy2(f, os.path.join(FONTS, os.path.basename(f)))
shutil.copy2(os.path.join(ROOT, "sidepanel.css"), os.path.join(HERE, "panel.css"))

PANEL_CSS = open(os.path.join(HERE, "panel.css"), encoding="utf-8").read()
# panel.css references fonts/... relative to itself; scenes live in scenes/, fonts in ../fonts
PANEL_CSS = PANEL_CSS.replace('url("fonts/', 'url("../fonts/')

ICON_REFRESH = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>'
ICON_DL = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/></svg>'

def tiles_html(items):
    """items: list of (asset, selected, pressed)"""
    out = []
    for asset, sel, pressed in items:
        cls = "tile" + (" selected" if sel else "")
        style = ' style="transform:scale(.98);border-color:var(--accent)"' if pressed else ""
        out.append(
            f'<div class="{cls}" role="checkbox" aria-checked="{"true" if sel else "false"}"{style}>'
            f'<img src="../assets/{asset}" alt=""><span class="tick" aria-hidden="true"></span></div>'
        )
    return "\n".join(out)

def panel_html(summary, tiles, select_all="off", status="", status_kind="", download_text="Select images to download", download_disabled=True, notice=None, indeterminate=False):
    if notice:
        notice_html = f'<div class="notice"><p>{notice}</p><button class="btn btn-secondary" type="button">Open Gemini</button></div>'
        grid = ""
    else:
        notice_html = ""
        grid = tiles_html(tiles)
    checked = ' checked' if select_all == "on" else ''
    ind = ' data-ind="1"' if indeterminate else ''
    scan_dis = ' disabled' if notice else ''
    return f"""
<aside class="panel">
  <div class="top">
    <div><h1>Images</h1><p class="sub">{summary}</p></div>
    <button class="icon-btn" type="button" title="Refresh">{ICON_REFRESH}</button>
  </div>
  {notice_html}
  <div class="toolbar">
    <label class="check-all" title="Select or clear every image"><input type="checkbox" disabled{checked}{ind}{'' if not notice else ''}>Select all</label>
    <button class="btn btn-ghost" type="button"{scan_dis}>Load all</button>
  </div>
  <div class="grid">{grid}</div>
  <footer>
    <p class="status{(" " + status_kind) if status_kind else ""}">{status}</p>
    <button class="btn btn-primary btn-block" type="button"{" disabled" if download_disabled else ""}>{download_text}</button>
  </footer>
</aside>
<script>document.querySelectorAll('input[data-ind]').forEach(e=>e.indeterminate=true)</script>
"""

CHROME_CSS = """
* { box-sizing: border-box; }
html,body { margin:0; height:100%; overflow:hidden; }
body { font-family:"Inter","Segoe UI",system-ui,sans-serif; background:#131314; color:#e3e3e3; display:flex; flex-direction:column; }
.bar { height:48px; flex:none; background:#202124; display:flex; align-items:center; gap:10px; padding:0 14px; }
.dot { width:12px;height:12px;border-radius:50%;flex:none; }
.urlpill { flex:1; max-width:640px; height:32px; border-radius:16px; background:#303134; color:#e8eaed; display:flex; align-items:center; gap:8px; padding:0 14px; font-size:13px; }
.urlpill svg { flex:none; opacity:.75; }
.winbtns { margin-left:auto; display:flex; gap:18px; color:#bdc1c6; font-size:13px; }
.body { flex:1; display:flex; min-height:0; }
.main { flex:1; min-width:0; display:flex; }
.panel { width:380px; flex:none; display:flex; flex-direction:column; background:var(--bg); color:var(--text); border-left:1px solid var(--border); font-size:14px; line-height:1.45; }
"""

def chrome_bar(url, lock=True, placeholder=False):
    lock_html = '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z"/></svg>' if lock else ''
    span_style = ' style="color:#9aa0a6"' if placeholder else ''
    return f"""<div class="bar">
  <span class="dot" style="background:#ff5f57"></span><span class="dot" style="background:#febc2e"></span><span class="dot" style="background:#28c840"></span>
  <div class="urlpill">{lock_html}<span{span_style}>{url}</span></div>
  <div class="winbtns"><span>—</span><span>▢</span><span>✕</span></div>
</div>"""

def gemini_nav(active=None):
    def item(label, svg, key):
        if active == key:
            return f'<div style="height:36px;border-radius:18px;background:#004a77;display:flex;align-items:center;gap:10px;padding:0 14px;font-size:13.5px;color:#d3e3fd">{svg}{label}</div>'
        return f'<div style="height:36px;border-radius:18px;display:flex;align-items:center;gap:10px;padding:0 14px;font-size:13.5px;color:#c4c7c5">{svg}{label}</div>'
    grid_svg = '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor"><path d="M4 4h4v4H4zM4 10h4v4H4zM4 16h4v4H4zM10 4h4v4h-4zM10 10h4v4h-4zM10 16h4v4h-4zM16 4h4v4h-4zM16 10h4v4h-4zM16 16h4v4h-4z"/></svg>'
    img_svg = '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor"><path d="M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z"/></svg>'
    clock_svg = '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor"><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10 10-4.5 10-10S17.5 2 12 2zm4.2 14.2L11 13V7h1.5v5.2l4.5 2.7-.8 1.3z"/></svg>'
    return f"""
<nav style="width:190px;flex:none;background:#1e1f20;padding:14px 10px;display:flex;flex-direction:column;gap:4px">
  <div style="height:36px;border-radius:18px;background:#282a2c;display:flex;align-items:center;padding:0 14px;font-size:13.5px;color:#e3e3e3">＋ New chat</div>
  {item("Library", grid_svg, "library")}
  {item("Images", img_svg, "images")}
  {item("Scheduled", clock_svg, "scheduled")}
</nav>
"""

def scene_doc(title, url, main_html, panel=None, extra_css="", lock=True, placeholder=False):
    panel_part = panel if panel is not None else ""
    return f"""<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>{title}</title>
<style>{PANEL_CSS}
{CHROME_CSS}
{extra_css}
</style></head><body>
{chrome_bar(url, lock=lock, placeholder=placeholder)}
<div class="body"><div class="main">{main_html}</div>{panel_part}</div>
</body></html>"""

def dl_chip():
    return f'<span style="position:absolute;right:10px;bottom:10px;width:34px;height:34px;border-radius:50%;background:rgba(20,20,20,.55);color:#fff;display:flex;align-items:center;justify-content:center">{ICON_DL}</span>'

# ---------- Scene 1: Library + panel, 3 selected ----------
lib_cards = ""
for a in ["ph0.jpg", "ph3.jpg", "ph5.jpg", "ph6.jpg", "ph7.jpg", "ph8.jpg", "ph1.jpg", "ph2.jpg", "ph4.jpg"]:
    lib_cards += f'<div style="position:relative;border-radius:18px;overflow:hidden;aspect-ratio:4/3;background:#1e1f20"><img src="../assets/{a}" style="width:100%;height:100%;object-fit:cover;display:block">{dl_chip()}</div>'
main1 = f"""{gemini_nav("library")}
<section style="flex:1;padding:26px 30px;overflow:hidden">
  <div style="font-size:26px;font-weight:600;color:#e3e3e3;margin-bottom:6px">Library</div>
  <div style="font-size:17px;color:#c4c7c5;margin:18px 0 14px">Media</div>
  <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:16px">{lib_cards}</div>
</section>"""
panel1 = panel_html(
    "32 images · 6 selected",
    [("ph0.jpg", True, False), ("ph3.jpg", True, False), ("ph5.jpg", True, False),
     ("ph7.jpg", True, False), ("ph8.jpg", True, False), ("ph2.jpg", True, False)],
    select_all="on",
    download_text="Download 6 images", download_disabled=False)

# ---------- Scene 2: Chat + panel ----------
main2 = f"""{gemini_nav(None)}
<section style="flex:1;display:flex;flex-direction:column;align-items:center;padding:30px 30px 22px">
  <img src="../assets/ph2.jpg" style="max-height:560px;max-width:100%;border-radius:20px;object-fit:cover">
  <div style="margin-top:auto;width:100%;max-width:640px;height:52px;border-radius:26px;background:#1e1f20;border:1px solid #333;display:flex;align-items:center;padding:0 18px;color:#8e918f;font-size:14px">Ask Gemini</div>
</section>"""
panel2 = panel_html(
    "2 images · 1 selected",
    [("ph2.jpg", True, False), ("ph5.jpg", False, False)],
    download_text="Download 1 image", download_disabled=False)

# ---------- Scene 3: Explorer files (no panel) ----------
rows = ""
files = [
    ("ph0.jpg", "gemini_20261216-142103_001.png", "807 KB"),
    ("ph3.jpg", "gemini_20261216-142103_002.png", "977 KB"),
    ("ph5.jpg", "gemini_20261216-142103_003.png", "1.15 MB"),
    ("ph1.jpg", "gemini_20261216-142104_004.png", "844 KB"),
    ("ph2.jpg", "gemini_20261216-142104_005.png", "902 KB"),
    ("ph6.jpg", "gemini_20261216-142104_006.png", "689 KB"),
]
for i, (a, name, size) in enumerate(files):
    sel = "background:#cfe8fc" if i == 0 else ""
    rows += f"""<div style="display:flex;align-items:center;gap:12px;padding:7px 14px;font-size:13px;color:#1b1b1b;{sel}">
      <img src="../assets/{a}" style="width:38px;height:38px;object-fit:cover;border-radius:5px">
      <span style="width:300px">{name}</span><span style="width:170px;color:#444">12/16/2026 2:21 PM</span>
      <span style="width:110px;color:#444">PNG image</span><span style="color:#444">{size}</span></div>"""
explorer = f"""
<div style="flex:1;background:#f3f3f3;display:flex;flex-direction:column;color:#1b1b1b">
  <div style="height:44px;background:#ececec;display:flex;align-items:center;padding:0 14px;gap:12px;border-bottom:1px solid #d8d8d8">
    <span style="font-size:13px">← → ↓</span>
    <div style="flex:1;height:30px;background:#fff;border:1px solid #c9c9c9;border-radius:4px;display:flex;align-items:center;padding:0 10px;font-size:12.5px;color:#333">Downloads &nbsp;›&nbsp; <b>gemini-images</b></div>
    <div style="width:200px;height:30px;background:#fff;border:1px solid #c9c9c9;border-radius:4px;display:flex;align-items:center;padding:0 10px;font-size:12.5px;color:#777">Search gemini-images</div>
  </div>
  <div style="display:flex;gap:8px;padding:10px 14px;font-size:12.5px;color:#333;border-bottom:1px solid #ddd">
    <span>✂ Cut</span><span>⧉ Copy</span><span>↪ Paste</span><span>🗑 Delete</span><span>⬇ Download</span>
  </div>
  <div style="display:flex;padding:8px 14px;font-size:12px;color:#555;border-bottom:1px solid #ddd;background:#fafafa">
    <span style="width:50px"></span><span style="width:300px">Name</span><span style="width:170px">Date modified</span><span style="width:110px">Type</span><span>Size</span>
  </div>
  {rows}
  <div style="margin-top:auto;padding:8px 14px;font-size:12px;color:#555;border-top:1px solid #ddd">6 items</div>
</div>"""

# ---------- Scene 4: Hold to copy ----------
main4 = f"""{gemini_nav(None)}
<section style="flex:1;display:flex;flex-direction:column;align-items:center;padding:30px 30px 22px">
  <img src="../assets/ph6.jpg" style="max-height:560px;max-width:100%;border-radius:20px;object-fit:cover">
  <div style="margin-top:auto;width:100%;max-width:640px;height:52px;border-radius:26px;background:#1e1f20;border:1px solid #333;display:flex;align-items:center;padding:0 18px;color:#8e918f;font-size:14px">Ask Gemini</div>
</section>"""
panel4 = panel_html(
    "2 images · 0 selected",
    [("ph6.jpg", False, True), ("ph7.jpg", False, False)],
    status="Image copied to clipboard. Paste it anywhere.", status_kind="ok")

# ---------- Scene 5: Not on Gemini (new tab) ----------
shortcuts = "".join(
    f'<div style="display:flex;flex-direction:column;align-items:center;gap:8px"><div style="width:52px;height:52px;border-radius:50%;background:#e8eaed;color:#5f6368;display:flex;align-items:center;justify-content:center;font-size:20px">{c}</div><span style="font-size:12px;color:#3c4043">{n}</span></div>'
    for c, n in [("G", "Google"), ("Y", "YouTube"), ("F", "Facebook"), ("A", "Amazon"), ("W", "Wikipedia")])
main5 = f"""
<section style="flex:1;background:linear-gradient(180deg,#f8f9fa,#eef1f6);display:flex;flex-direction:column;align-items:center;padding-top:120px">
  <div style="font-size:64px;font-weight:600;letter-spacing:-2px"><span style="color:#4285f4">G</span><span style="color:#ea4335">o</span><span style="color:#fbbc05">o</span><span style="color:#4285f4">g</span><span style="color:#34a853">l</span><span style="color:#ea4335">e</span></div>
  <div style="margin-top:26px;width:560px;height:48px;border-radius:24px;background:#fff;box-shadow:0 1px 6px rgba(32,33,36,.28);display:flex;align-items:center;padding:0 18px;color:#70757a;font-size:15px">Search Google or type a URL</div>
  <div style="margin-top:34px;display:flex;gap:34px">{shortcuts}</div>
</section>"""
panel5 = panel_html(
    "Not on Gemini", [], notice="Open Gemini in this window to see its images.")

scenes = [
    ("screenshot-1-hero.png", scene_doc("Library", "gemini.google.com/library", main1, panel1)),
    ("screenshot-2-how-it-works.png", scene_doc("Chat", "gemini.google.com/app", main2, panel2)),
    ("screenshot-3-full-size.png", None),  # explorer special (no browser bar/panel)
    ("screenshot-4-hold-to-copy.png", scene_doc("Chat", "gemini.google.com/app", main4, panel4)),
    ("screenshot-5-privacy.png", scene_doc("New Tab", "Search Google or type a URL", main5, panel5, lock=False, placeholder=True)),
]
explorer_doc = f"""<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>gemini-images</title>
<style>html,body{{margin:0;height:100%;overflow:hidden}}body{{font-family:"Inter","Segoe UI",system-ui,sans-serif;display:flex}}</style></head>
<body>{explorer}</body></html>"""
scenes[2] = ("screenshot-3-full-size.png", explorer_doc)

for name, doc in scenes:
    with open(os.path.join(SCENES, name.replace(".png", ".html")), "w", encoding="utf-8") as f:
        f.write(doc)
    print("scene", name)
print("assets:", sorted(os.listdir(ASSETS)))
