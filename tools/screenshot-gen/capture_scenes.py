"""Capture the HTML scenes at exactly 1280x800 via CDP Page.captureScreenshot."""
import json, os, base64, time
import websocket

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
SCENES = os.path.join(HERE, "scenes")
OUTDIR = os.path.join(ROOT, "images")

PORTFILE = os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\User Data\DevToolsActivePort")
port, wspath = open(PORTFILE).read().strip().splitlines()[:2]
ws = websocket.create_connection(f"ws://127.0.0.1:{port}{wspath}", timeout=60)
_id = 0
def send(method, params=None, session=None):
    global _id
    _id += 1
    msg = {"id": _id, "method": method, "params": params or {}}
    if session: msg["sessionId"] = session
    ws.send(json.dumps(msg))
    while True:
        d = json.loads(ws.recv())
        if d.get("id") == _id:
            if "error" in d: raise RuntimeError(f"{method}: {d['error']}")
            return d.get("result", {})

NAMES = ["screenshot-1-hero.png", "screenshot-2-how-it-works.png", "screenshot-3-full-size.png",
         "screenshot-4-hold-to-copy.png", "screenshot-5-privacy.png"]
for name in NAMES:
    html = os.path.join(SCENES, name.replace(".png", ".html"))
    url = "file:///" + html.replace("\\", "/")
    tid = send("Target.createTarget", {"url": url})["targetId"]
    sess = send("Target.attachToTarget", {"targetId": tid, "flatten": True})["sessionId"]
    send("Page.enable", session=sess)
    send("Emulation.setDeviceMetricsOverride",
         {"width": 1280, "height": 800, "deviceScaleFactor": 1, "mobile": False}, session=sess)
    time.sleep(1.2)
    send("Runtime.evaluate",
         {"expression": "Promise.all([...document.images].map(i=>i.decode?i.decode().catch(()=>{}):Promise.resolve()))",
          "awaitPromise": True}, session=sess)
    time.sleep(0.4)
    shot = send("Page.captureScreenshot", {"format": "png"}, session=sess)
    out = os.path.join(OUTDIR, name)
    open(out, "wb").write(base64.b64decode(shot["data"]))
    print("wrote", out, os.path.getsize(out))
    send("Target.closeTarget", {"targetId": tid})
print("done")
