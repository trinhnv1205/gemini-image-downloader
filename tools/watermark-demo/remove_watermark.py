"""Visible-watermark (Gemini sparkle) removal demo.

Pipeline:
 1. Search only in the bottom-right ROI (where Gemini puts the sparkle).
 2. Detect: pixels much lighter than a large median-blur background estimate
    AND desaturated (the sparkle is white alpha-blended over the artwork).
    Morphological opening drops thin wood-grain highlights; the sparkle is a
    compact blob, so the largest well-shaped component in the ROI wins.
 3. Remove: cv2.inpaint Telea over the dilated mask.

Note: this removes only the *visible* sparkle. Gemini's invisible SynthID
provenance watermark is spread-spectrum, survives this, and is out of scope.
"""
import cv2
import numpy as np
import sys

src = sys.argv[1] if len(sys.argv) > 1 else r"C:\Users\black\AppData\Local\Temp\opencode\wm_test\chat.png"
out = sys.argv[2] if len(sys.argv) > 2 else r"C:\Users\black\AppData\Local\Temp\opencode\wm_test\chat_clean.png"

img = cv2.imread(src)
h, w = img.shape[:2]
gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
sat = hsv[:, :, 1]

# Region of interest: bottom-right 32% x 32% (huge margin around the sparkle)
x0, y0 = int(w * 0.68), int(h * 0.68)
roi_gray = gray[y0:, x0:]
roi_sat = sat[y0:, x0:]

# Local background estimate; sparkle is brighter than its surroundings.
bg = cv2.medianBlur(roi_gray, 51)
diff = cv2.subtract(roi_gray, bg)  # saturating: negative -> 0
cand = ((diff > 14) & (roi_sat < 180)).astype(np.uint8) * 255

# Drop thin grain highlights, then close small gaps inside the star.
cand = cv2.morphologyEx(cand, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
cand = cv2.morphologyEx(cand, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11)))

n, labels, stats, cent = cv2.connectedComponentsWithStats(cand, 8)
best = None
for i in range(1, n):
    x, y, cw, ch, area = stats[i]
    if not (80 <= area <= 8000):
        continue
    aspect = cw / max(ch, 1)
    solidity = area / max(cw * ch, 1)
    if not (0.35 <= aspect <= 2.8 and solidity >= 0.3):
        continue
    cx, cy = cent[i]
    print(f"candidate {i}: area={area} bbox=({x},{y},{cw}x{ch}) centroid=({cx:.0f},{cy:.0f}) aspect={aspect:.2f} solidity={solidity:.2f}")
    if best is None or area > stats[best, cv2.CC_STAT_AREA]:
        best = i

mask = np.zeros((h, w), np.uint8)
if best is not None:
    comp = (labels == best).astype(np.uint8) * 255
    mask[y0:, x0:] = comp
    print("detected component", best, "area", int(stats[best, cv2.CC_STAT_AREA]),
          "abs bbox", (int(stats[best, cv2.CC_STAT_LEFT] + x0), int(stats[best, cv2.CC_STAT_TOP] + y0),
                       int(stats[best, cv2.CC_STAT_WIDTH]), int(stats[best, cv2.CC_STAT_HEIGHT])))
else:
    # Fallback: expected sparkle position prior (measured on Gemini downloads)
    cx, cy = int(w * 0.880), int(h * 0.888)
    cv2.circle(mask, (cx, cy), int(w * 0.035), 255, -1)
    print("fallback ellipse at", cx, cy)

mask = cv2.dilate(mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11)))
clean = cv2.inpaint(img, mask, 6, cv2.INPAINT_TELEA)
cv2.imwrite(out, clean)
cv2.imwrite(out.replace(".png", "_mask.png"), mask)

# Before/after comparison of the corner, enlarged
ys, xs = np.where(mask > 0)
cy, cx = int(ys.mean()), int(xs.mean())
half = 110
y1, y2 = max(0, cy - half), min(h, cy + half)
x1, x2 = max(0, cx - half), min(w, cx + half)
before = cv2.resize(img[y1:y2, x1:x2], (440, 440), interpolation=cv2.INTER_NEAREST)
after = cv2.resize(clean[y1:y2, x1:x2], (440, 440), interpolation=cv2.INTER_NEAREST)
label_h = 36
canvas = np.full((440 + label_h, 884), 255, np.uint8)
canvas[label_h:, :440] = cv2.cvtColor(before, cv2.COLOR_BGR2GRAY)
canvas[label_h:, 444:] = cv2.cvtColor(after, cv2.COLOR_BGR2GRAY)
cv2.putText(canvas, "BEFORE", (12, 26), cv2.FONT_HERSHEY_SIMPLEX, 0.8, 0, 2)
cv2.putText(canvas, "AFTER", (456, 26), cv2.FONT_HERSHEY_SIMPLEX, 0.8, 0, 2)
cv2.imwrite(out.replace(".png", "_compare.png"), canvas)
print("mask centroid (abs):", cx, cy)
print("center pixel before BGR:", img[cy, cx].tolist(), "after:", clean[cy, cx].tolist())
print("wrote", out)
