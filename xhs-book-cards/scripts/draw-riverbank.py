"""画一张「河岸」单线稿：蹲坐的蛤蟆 + 芦苇 + 水波，墨绿单线，1080×1440 透明 PNG。

为《蛤蟆先生去看心理医生》这套卡片准备的主题线稿，笔触参数与 child-line.png 保持一致
（手绘抖动、线宽 4–5px、超采样 3× 再缩回），只换造型和颜色。
"""
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W, H = 1080, 1440
SS = 3  # 超采样倍数
INK = (36, 112, 78, 255)  # 青绿（对齐《蛤蟆先生》封面绿）

OUT_PNG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "riverbank-line.png")


# ---------------------------------------------------------------- 贝塞尔工具

def cubic(p0, p1, p2, p3, n=200):
    pts = []
    for i in range(n + 1):
        t = i / n
        m = 1 - t
        x = m**3 * p0[0] + 3 * m**2 * t * p1[0] + 3 * m * t**2 * p2[0] + t**3 * p3[0]
        y = m**3 * p0[1] + 3 * m**2 * t * p1[1] + 3 * m * t**2 * p2[1] + t**3 * p3[1]
        pts.append((x, y))
    return pts


def wobble(pts, amp=2.2, freq=3.0, phase=0.0):
    out = []
    n = len(pts)
    for i, (x, y) in enumerate(pts):
        t = i / max(1, n - 1)
        dx = amp * math.sin(t * freq * math.tau + phase)
        dy = amp * math.sin(t * freq * math.tau * 0.7 + phase * 1.7)
        out.append((x + dx, y + dy))
    return out


def arc(cx, cy, rx, ry, a0, a1, n=160):
    return [
        (cx + rx * math.cos(a0 + (a1 - a0) * i / n), cy + ry * math.sin(a0 + (a1 - a0) * i / n))
        for i in range(n + 1)
    ]


def chain(anchors, n=160):
    """把若干贝塞尔段首尾相连成一条路径。anchors 长度 = 3k+1。"""
    pts = []
    for i in range(0, len(anchors) - 1, 3):
        seg = cubic(anchors[i], anchors[i + 1], anchors[i + 2], anchors[i + 3], n)
        pts += seg if not pts else seg[1:]
    return pts


def wavy(x0, x1, y, amp=6.0, bumps=5.0, n=320):
    pts = []
    for i in range(n + 1):
        t = i / n
        x = x0 + (x1 - x0) * t
        pts.append((x, y + amp * math.sin(t * bumps * math.tau)))
    return pts


strokes = []

# ---------------------------------------------------------------- 蛤蟆（正面蹲坐）
# 轮廓：从左脚外侧起笔，绕背脊两个眼睛鼓包，再回到地面

body = chain([
    (352, 1006),
    (296, 956), (296, 872), (330, 828),          # 左侧身
    (358, 780), (388, 748), (408, 726),          # 左肩 → 左眼外侧
    (416, 668), (470, 654), (486, 710),          # 左眼鼓包
    (504, 742), (578, 742), (596, 710),          # 双眼之间的凹
    (612, 654), (666, 668), (674, 726),          # 右眼鼓包
    (694, 748), (722, 780), (750, 828),          # 右肩
    (784, 872), (784, 956), (728, 1006),         # 右侧身
    (652, 1026), (424, 1026), (352, 1006),       # 贴地
], n=180)
strokes.append((body, 5.0))

# 眼睛
strokes.append((arc(448, 692, 10, 10, 0, math.tau), 7.6))
strokes.append((arc(634, 692, 10, 10, 0, math.tau), 7.6))

# 嘴：一条很宽的下弯弧线，笑不笑由它
strokes.append((chain([
    (424, 792),
    (470, 866), (612, 866), (658, 792),
], n=160), 4.4))

# 鼻孔
strokes.append((arc(516, 756, 5, 5, 0, math.tau), 3.4))
strokes.append((arc(566, 756, 5, 5, 0, math.tau), 3.4))

# 背上的疙瘩（点）
for cx, cy, r in [
    (420, 892, 4.2), (470, 930, 3.8), (540, 948, 4.4), (612, 928, 3.8), (662, 888, 4.2),
    (498, 858, 3.2), (584, 856, 3.2),
]:
    strokes.append((arc(cx, cy, r, r, 0, math.tau), r * 1.6))

# 前脚：贴地上两个小鼓包
strokes.append((chain([(372, 1012), (378, 1046), (426, 1046), (438, 1012)], n=80), 4.6))
strokes.append((chain([(708, 1012), (702, 1046), (654, 1046), (642, 1012)], n=80), 4.6))

# 后腿折叠的弧（两侧各一道，很轻）
strokes.append((chain([(318, 934), (340, 972), (366, 996), (388, 1010)], n=90), 3.8))
strokes.append((chain([(762, 934), (740, 972), (714, 996), (692, 1010)], n=90), 3.8))

# ---------------------------------------------------------------- 地面 + 水波

strokes.append((chain([(210, 1032), (380, 1052), (700, 1052), (890, 1032)], n=160), 3.6))
for k, y in enumerate((1100, 1136, 1172)):
    strokes.append((wavy(96 + k * 26, 1000 - k * 26, y, amp=5.0 - k, bumps=4.0 + k), 3.2))

# ---------------------------------------------------------------- 芦苇

def reed(x0, y0, x1, y1, head=True, w=4.2):
    pts = chain([(x0, y0), (x0 - (x0 - x1) * 0.45, y0 - (y0 - y1) * 0.55), (x1 + 18, y1 + (y0 - y1) * 0.12), (x1, y1)], n=140)
    strokes.append((pts, w))
    if head:  # 穗子：一枚细长的椭圆
        strokes.append((arc(x1 + 4, y1 - 34, 11, 40, math.radians(-96), math.radians(96)), 3.4))

# 左侧三根
reed(120, 1076, 96, 720)
reed(168, 1080, 176, 640)
reed(210, 1078, 236, 792)
# 右侧一根
reed(966, 1064, 986, 740)

# 芦苇叶：几道细长弧
for a, b, c, d in [
    ((128, 1020), (86, 940), (74, 900), (86, 876)),
    ((176, 1010), (206, 930), (232, 892), (238, 868)),
    ((956, 1010), (922, 936), (912, 900), (920, 876)),
]:
    strokes.append((chain([a, b, c, d], n=110), 3.4))

# ---------------------------------------------------------------- 蜻蜓（右上）

strokes.append((chain([(806, 522), (812, 548), (806, 576), (808, 600)], n=80), 3.4))   # 身体
strokes.append((arc(806, 518, 7, 7, 0, math.tau), 3.6))                               # 头
# 四片翅：每片一条细长的叶形弧线
for wing in [
    [(800, 536), (742, 504), (692, 508), (664, 524)],   # 左上
    [(800, 548), (738, 534), (692, 546), (670, 566)],   # 左下
    [(812, 536), (870, 504), (920, 508), (948, 524)],   # 右上
    [(812, 548), (874, 534), (920, 546), (942, 566)],   # 右下
]:
    strokes.append((chain(wing, n=110), 2.6))

# ---------------------------------------------------------------- 绘制

img = Image.new("RGBA", (W * SS, H * SS), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

for idx, (pts, width) in enumerate(strokes):
    pts = wobble([(x * SS, y * SS) for x, y in pts], amp=2.0 * SS, freq=2.4, phase=idx * 1.1)
    d.line(pts, fill=INK, width=max(1, int(width * SS)), joint="curve")
    for p in (pts[0], pts[-1]):
        r = width * SS * 0.5
        d.ellipse([p[0] - r, p[1] - r, p[0] + r, p[1] + r], fill=INK)

img = img.resize((W, H), Image.LANCZOS).filter(ImageFilter.GaussianBlur(0.6))
Image.fromarray(np.array(img)).save(OUT_PNG)

# 预览：铺在奶油色纸上，方便一眼看效果
paper = Image.new("RGB", (W, H), (247, 242, 232))
paper.paste(img, (0, 0), img)
PREVIEW = os.path.join(os.environ.get("TEMP", "."), "riverbank-line-preview.png")
paper.save(PREVIEW)
print("preview:", PREVIEW)
print("ok ->", OUT_PNG)
