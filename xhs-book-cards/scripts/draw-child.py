"""画一张「内在小孩」单线稿：暖棕色、手绘抖动、低透明度，1080×1440 透明 PNG。"""
import math
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W, H = 1080, 1440
SS = 3  # 超采样倍数

# ---------------------------------------------------------------- 贝塞尔工具

def cubic(p0, p1, p2, p3, n=240):
    pts = []
    for i in range(n + 1):
        t = i / n
        m = 1 - t
        x = m**3 * p0[0] + 3 * m**2 * t * p1[0] + 3 * m * t**2 * p2[0] + t**3 * p3[0]
        y = m**3 * p0[1] + 3 * m**2 * t * p1[1] + 3 * m * t**2 * p2[1] + t**3 * p3[1]
        pts.append((x, y))
    return pts


def wobble(pts, amp=2.2, freq=3.0, phase=0.0):
    """沿路径加一点很轻的手抖，避免看起来像 CAD 图。"""
    out = []
    n = len(pts)
    for i, (x, y) in enumerate(pts):
        t = i / max(1, n - 1)
        dx = amp * math.sin(t * freq * math.tau + phase)
        dy = amp * math.sin(t * freq * math.tau * 0.7 + phase * 1.7)
        out.append((x + dx, y + dy))
    return out


def arc(cx, cy, rx, ry, a0, a1, n=200, start_phase=0.0):
    pts = []
    for i in range(n + 1):
        a = a0 + (a1 - a0) * i / n
        pts.append((cx + rx * math.cos(a), cy + ry * math.sin(a)))
    return pts


# ---------------------------------------------------------------- 造型
# 一个小孩：头、头发、连衣裙/身体、手臂、腿、脚，外加两颗小星星

CX = 520
strokes = []

# 头（略扁的圆，从左侧起笔绕一圈，留一个小缺口像手绘）
head = arc(CX, 520, 86, 92, math.radians(160), math.radians(160 + 340))
strokes.append((head, 5.0))

# 头发：头顶两撮
strokes.append((cubic((CX - 40, 440), (CX - 30, 400), (CX + 10, 392), (CX + 46, 430)), 4.4))
strokes.append((cubic((CX + 30, 432), (CX + 40, 398), (CX + 78, 402), (CX + 88, 440)), 4.0))

# 眼睛：两个小点（用很短的弧线，像笔尖顿了一下）
strokes.append((arc(CX - 32, 524, 8, 8, 0, math.tau), 8.0))
strokes.append((arc(CX + 30, 524, 8, 8, 0, math.tau), 8.0))

# 嘴：一个小小的上扬弧
strokes.append((arc(CX - 2, 566, 26, 16, math.radians(20), math.radians(160)), 4.2))

# 身体：从颈侧落笔，画一件宽大的小裙子 / 罩衫
body = []
body += cubic((CX - 34, 604), (CX - 96, 700), (CX - 150, 860), (CX - 168, 940), 200)
body += cubic((CX - 168, 940), (CX - 120, 986), (CX + 120, 986), (CX + 168, 940), 160)
body += cubic((CX + 168, 940), (CX + 150, 860), (CX + 96, 700), (CX + 34, 604), 200)
strokes.append((body, 5.2))

# 领口
strokes.append((cubic((CX - 34, 606), (CX - 10, 640), (CX + 12, 640), (CX + 34, 606)), 4.2))

# 手臂：往外张开一点点
left_arm = cubic((CX - 150, 760), (CX - 250, 800), (CX - 300, 880), (CX - 306, 946), 160)
right_arm = cubic((CX + 150, 760), (CX + 250, 800), (CX + 300, 880), (CX + 306, 946), 160)
strokes.append((left_arm, 5.0))
strokes.append((right_arm, 5.0))
# 手：两个小圈
strokes.append((arc(CX - 306, 958, 13, 13, math.radians(-60), math.radians(250)), 4.4))
strokes.append((arc(CX + 306, 958, 13, 13, math.radians(-70), math.radians(240)), 4.4))

# 腿
strokes.append((cubic((CX - 70, 986), (CX - 78, 1070), (CX - 86, 1140), (CX - 92, 1196), 140), 5.0))
strokes.append((cubic((CX + 70, 986), (CX + 78, 1070), (CX + 86, 1140), (CX + 92, 1196), 140), 5.0))
# 脚
strokes.append((cubic((CX - 92, 1206), (CX - 128, 1214), (CX - 150, 1210), (CX - 158, 1198)), 5.0))
strokes.append((cubic((CX + 92, 1206), (CX + 128, 1214), (CX + 150, 1210), (CX + 158, 1198)), 5.0))

# 两颗小星星（右上、左下），呼应「被看见」
def star(cx, cy, r, rot=-math.pi / 2):
    pts = []
    for k in range(5):
        a = rot + k * math.tau * 2 / 5
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    closed = pts + [pts[0]]
    out = []
    for i in range(len(closed) - 1):
        out += cubic(closed[i], closed[i], closed[i + 1], closed[i + 1], 40)
    return out

strokes.append((star(300, 380, 26), 4.0))
strokes.append((star(742, 1120, 20), 3.6))

# ---------------------------------------------------------------- 绘制

img = Image.new("RGBA", (W * SS, H * SS), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
INK = (150, 104, 70, 255)

for idx, (pts, width) in enumerate(strokes):
    pts = wobble([(x * SS, y * SS) for x, y in pts], amp=2.4 * SS, freq=2.6, phase=idx * 1.3)
    d.line(pts, fill=INK, width=int(width * SS), joint="curve")
    # 起收笔稍微点一下，像笔尖停留
    for p in (pts[0], pts[-1]):
        r = width * SS * 0.5
        d.ellipse([p[0] - r, p[1] - r, p[0] + r, p[1] + r], fill=INK)

img = img.resize((W, H), Image.LANCZOS).filter(ImageFilter.GaussianBlur(0.6))

# 统一压到很淡
arr = np.array(img)
arr[:, :, 3] = arr[:, :, 3]
OUT_PNG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "child-line.png")
Image.fromarray(arr).save(OUT_PNG)

# 预览：铺在奶油色纸上
paper = Image.new("RGB", (W, H), (247, 242, 232))
paper.paste(Image.fromarray(arr), (0, 0), Image.fromarray(arr))
PREVIEW = os.path.join(os.environ.get("TEMP", "."), "child-line-preview.png")
paper.save(PREVIEW)
print("preview:", PREVIEW)
print("ok")
