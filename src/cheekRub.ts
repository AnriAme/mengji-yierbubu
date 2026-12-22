import {
  bearToScene, colors, drawSceneChair, drawWorkstation, ink as sceneInk, outlineWidth,
  type Character, type HeadHitArea, type Workstation,
} from './bearScene';
import { keyboardCenterX } from './keyboard';
import { clamp, clipAboveKeyboard, mix, oval, smoothStep } from './drawUtils';
import { idleRestSpec, type CheekRubFrameSpec, type CheekRubPose } from './cheekRubMotion';

const ink = '#4a251f';
const strokeW = 3.8;
const torsoBottomY = 264;
const pawTorsoSwitchLift = 0.72;
const palette: Record<Character, {
  fur: string;
  blush: string;
  tongue: string;
  shadow: string;
}> = {
  一二: {
    fur: colors.一二.fur,
    blush: colors.一二.blush,
    tongue: '#ff9797',
    shadow: '#d5ccc9',
  },
  布布: {
    fur: colors.布布.fur,
    blush: colors.布布.blush,
    tongue: '#fd7374',
    shadow: '#cf9579',
  },
};

function buildHeadOutline(s: CheekRubFrameSpec, includeChin: boolean, armLift: number): Path2D {
  const p = new Path2D();
  const k = 0.5523;
  const lRx = s.headTopX - s.lTempleX;
  const lRy = s.lTempleY - s.headTopY;
  const rRx = s.rTempleX - s.headTopX;
  const rRy = s.rTempleY - s.headTopY;

  const lSquish = clamp((s.lNotchX - s.lCheekX) / 12.5);
  const rSquish = clamp((s.rCheekX - s.rNotchX) / 14.0);

  p.moveTo(s.lChinX, s.lChinY);

  const lBotDx = s.lChinX - s.lCheekX;
  const lBotDy = s.lChinY - s.lCheekY;
  p.bezierCurveTo(
    s.lChinX - lBotDx * 0.54, s.lChinY - lBotDy * 0.04,
    s.lCheekX, s.lCheekY + lBotDy * 0.50,
    s.lCheekX, s.lCheekY,
  );

  const lUpDy = s.lCheekY - s.lNotchY;
  const lOutDx = Math.max(0, s.lNotchX - s.lCheekX);
  p.bezierCurveTo(
    s.lCheekX, s.lCheekY - lUpDy * 0.48,
    s.lNotchX - lOutDx * mix(0.08, 0.42, lSquish), s.lNotchY + lUpDy * mix(0.42, 0.20, lSquish),
    s.lNotchX, s.lNotchY,
  );

  const lMidDy = s.lNotchY - s.lTempleY;
  p.bezierCurveTo(
    s.lNotchX, s.lNotchY - lMidDy * 0.42,
    s.lTempleX, s.lTempleY + lMidDy * 0.42,
    s.lTempleX, s.lTempleY,
  );

  p.bezierCurveTo(
    s.lTempleX, s.lTempleY - lRy * k,
    s.headTopX - lRx * k, s.headTopY,
    s.headTopX, s.headTopY,
  );
  p.bezierCurveTo(
    s.headTopX + rRx * k, s.headTopY,
    s.rTempleX, s.rTempleY - rRy * k,
    s.rTempleX, s.rTempleY,
  );

  const rMidDy = s.rNotchY - s.rTempleY;
  p.bezierCurveTo(
    s.rTempleX, s.rTempleY + rMidDy * 0.42,
    s.rNotchX, s.rNotchY - rMidDy * 0.42,
    s.rNotchX, s.rNotchY,
  );

  const rUpDy = s.rCheekY - s.rNotchY;
  const rOutDx = Math.max(0, s.rCheekX - s.rNotchX);
  p.bezierCurveTo(
    s.rNotchX + rOutDx * mix(0.08, 0.42, rSquish), s.rNotchY + rUpDy * mix(0.42, 0.20, rSquish),
    s.rCheekX, s.rCheekY - rUpDy * 0.48,
    s.rCheekX, s.rCheekY,
  );

  const rBotDx = s.rCheekX - s.rChinX;
  const rBotDy = s.rChinY - s.rCheekY;
  p.bezierCurveTo(
    s.rCheekX, s.rCheekY + rBotDy * 0.50,
    s.rChinX + rBotDx * 0.54, s.rChinY - rBotDy * 0.04,
    s.rChinX, s.rChinY,
  );

  if (includeChin) {
    p.bezierCurveTo(
      s.rChinX - 24, s.chinMidY - 2,
      s.lChinX + 24, s.chinMidY + 1,
      s.lChinX, s.lChinY,
    );
    p.closePath();
  } else {
    // 布布开放下巴：抬臂揉脸时延伸进双圆柱手臂内部无缝闭合；双臂收回键盘后时收口在肩侧
    const reachIn = smoothStep((armLift - 0.35) / 0.45);
    if (reachIn > 0.01) {
      const rEndX = mix(s.rChinX, s.rCapX, reachIn);
      p.quadraticCurveTo(
        mix(s.rChinX, rEndX, 0.55), s.rChinY + 1.2 * reachIn,
        rEndX, s.rChinY + 2.0 * reachIn,
      );
      const lEndX = mix(s.lChinX, s.lCapX, reachIn);
      p.moveTo(lEndX, s.lChinY + 1.4 * reachIn);
      p.quadraticCurveTo(
        mix(lEndX, s.lChinX, 0.45), s.lChinY + 0.8 * reachIn,
        s.lChinX, s.lChinY,
      );
    }
  }
  return p;
}

function drawEars(ctx: CanvasRenderingContext2D, character: Character, s: CheekRubFrameSpec): void {
  const rx = 19.2;
  const ry = 18.4;
  const ears: [number, number, number][] = [
    [s.lEarX, s.lEarY, -0.34],
    [s.rEarX, s.rEarY, 0.34],
  ];
  for (const [ex, ey, tilt] of ears) {
    ctx.fillStyle = ink;
    oval(ctx, ex, ey, rx, ry, tilt);
    if (character === '布布') {
      const rim = 3.5;
      const furBand = 3.6;
      ctx.fillStyle = palette.布布.fur;
      oval(ctx, ex, ey, rx - rim, ry - rim, tilt);
      ctx.fillStyle = ink;
      oval(ctx, ex, ey, rx - rim - furBand, ry - rim - furBand, tilt);
    }
  }
}

function drawEyes(ctx: CanvasRenderingContext2D, s: CheekRubFrameSpec): void {
  const r = 8.4;
  const eyes: [number, number, boolean][] = [
    [s.lEyeX, s.lEyeY, true],
    [s.rEyeX, s.rEyeY, false],
  ];

  for (const [ex, ey, isLeft] of eyes) {
    if (s.squint <= 0.03) {
      ctx.fillStyle = ink;
      oval(ctx, ex, ey, r, r);
      continue;
    }

    const q = clamp(s.squint);
    const cutY = ey + mix(7.2, -0.4, q);
    const slope = isLeft ? 3.2 : -3.6;
    const halfW = mix(11.4, 12.8, q);
    const archLift = mix(1.0, 2.6, q);

    const x0 = ex - halfW;
    const y0 = cutY - slope * 0.55;
    const x1 = ex + halfW;
    const y1 = cutY + slope * 0.55;
    const cx = ex + (isLeft ? 0.6 : -0.6);
    const cy = cutY - archLift;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x0 - 6, ey - 16);
    ctx.lineTo(x1 + 6, ey - 16);
    ctx.lineTo(x1 + 6, y1);
    ctx.lineTo(x1, y1);
    ctx.quadraticCurveTo(cx, cy, x0, y0);
    ctx.lineTo(x0 - 6, y0);
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = ink;
    oval(ctx, ex, ey, r, r);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
    ctx.strokeStyle = ink;
    ctx.lineWidth = mix(3.2, 3.6, q);
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }
}

function drawMouth(ctx: CanvasRenderingContext2D, character: Character, s: CheekRubFrameSpec): void {
  const pal = palette[character];
  const mx = s.mouthX;
  const my = s.mouthY;

  ctx.save();
  ctx.strokeStyle = ink;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (s.mouthOpen > 0.06) {
    const open = clamp(s.mouthOpen);
    // 上窄下宽的小梨形/铃铛状软萌张口
    const topRx = mix(4.2, 4.9, open);
    const botRx = mix(5.2, 9.2, open);
    const depth = mix(4.2, 16.0, open);
    ctx.beginPath();
    ctx.moveTo(mx - topRx, my + 0.4);
    ctx.quadraticCurveTo(mx - topRx * 0.45, my + 2.8, mx, my - 0.6);
    ctx.quadraticCurveTo(mx + topRx * 0.45, my + 2.8, mx + topRx, my + 0.4);
    ctx.bezierCurveTo(
      mx + botRx * 1.12, my + depth * 0.56,
      mx + botRx * 0.92, my + depth * 1.05,
      mx, my + depth,
    );
    ctx.bezierCurveTo(
      mx - botRx * 0.92, my + depth * 1.05,
      mx - botRx * 1.12, my + depth * 0.56,
      mx - topRx, my + 0.4,
    );
    ctx.closePath();
    ctx.fillStyle = pal.tongue;
    ctx.fill();
    ctx.lineWidth = 3.2;
    ctx.stroke();
  }

  const hw = s.mouthOpen > 0.06 ? mix(7.4, 8.2, s.mouthOpen) : 8.6;
  ctx.beginPath();
  ctx.moveTo(mx - hw, my - 0.8);
  ctx.quadraticCurveTo(mx - hw * 0.5, my + 5.2, mx, my - 0.6);
  ctx.quadraticCurveTo(mx + hw * 0.5, my + 4.8, mx + hw, my - 1.4);
  ctx.lineWidth = 3.4;
  ctx.stroke();
  ctx.restore();
}

function drawYierCollar(ctx: CanvasRenderingContext2D, s: CheekRubFrameSpec, armLift: number): void {
  const cx = s.chinMidX + 1.5;
  const lift = clamp(armLift);
  // 中间宽、两边收尖的月牙丝带，与日常 bearScene 领结呼应
  const midBandH = mix(7.2, 8.6, lift);
  const sideBandH = mix(0.2, 3.0, lift);
  const lX = Math.min(s.lChinX - 6, s.lTorsoX - 6);
  const rX = Math.max(s.rChinX + 6, s.rTorsoX + 6);
  const lBotY = s.lChinY + sideBandH;
  const midBotY = s.chinMidY + midBandH;
  const rBotY = s.rChinY + sideBandH;
  const sidePull = mix(0.56, 0.35, lift);
  const sideDrop = mix(0.38, 0.72, lift);

  ctx.save();
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.moveTo(lX, s.lChinY - 14);
  ctx.lineTo(rX, s.rChinY - 14);
  ctx.lineTo(rX, rBotY);
  ctx.bezierCurveTo(
    mix(rX, cx, sidePull), mix(rBotY, midBotY, sideDrop),
    cx + 18, midBotY + 0.4,
    cx, midBotY,
  );
  ctx.bezierCurveTo(
    cx - 18, midBotY + 0.4,
    mix(lX, cx, sidePull), mix(lBotY, midBotY, sideDrop),
    lX, lBotY,
  );
  ctx.closePath();
  ctx.fill();

  ctx.translate(cx + 0.5, midBotY - 3.2);
  ctx.rotate(-0.06 * lift);
  ctx.beginPath();
  ctx.moveTo(-12.0, -1.5);
  ctx.bezierCurveTo(-17.0, 4.4, -15.4, 13.6, -8.0, 15.0);
  ctx.bezierCurveTo(-2.9, 15.8, -0.5, 11.4, 0.3, 8.0);
  ctx.bezierCurveTo(1.2, 11.4, 4.3, 15.2, 9.6, 14.2);
  ctx.bezierCurveTo(16.8, 12.6, 17.2, 3.6, 11.8, -2.0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawCheekFoldOverlap(ctx: CanvasRenderingContext2D, s: CheekRubFrameSpec): void {
  const fold = clamp(s.cheekFold);
  if (fold <= 0.02) return;

  const len = fold * 5.8;
  ctx.save();
  ctx.strokeStyle = ink;
  ctx.lineWidth = strokeW * 0.94;
  ctx.lineCap = 'round';

  ctx.beginPath();
  ctx.moveTo(s.lNotchX - 0.8, s.lNotchY + 0.6);
  ctx.quadraticCurveTo(
    s.lNotchX + len * 0.52, s.lNotchY - len * 0.22,
    s.lNotchX + len, s.lNotchY - len * 0.16,
  );
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(s.rNotchX + 0.8, s.rNotchY + 0.6);
  ctx.quadraticCurveTo(
    s.rNotchX - len * 0.52, s.rNotchY - len * 0.22,
    s.rNotchX - len, s.rNotchY - len * 0.16,
  );
  ctx.stroke();

  ctx.restore();
}

interface CylinderPaw {
  strokePath: Path2D;
  fillPath: Path2D;
  shadowArc: Path2D;
  baseX: number;
  outerCapX: number;
  outerCapY: number;
  outerC1X: number;
  outerC1Y: number;
  outerC2X: number;
  outerC2Y: number;
  capX: number;
  capY: number;
  innerEndX: number;
}

function buildCylinderPaw(
  torsoX: number,
  capX: number,
  capY: number,
  r: number,
  tilt: number,
  innerLen: number,
  isLeft: boolean,
): CylinderPaw {
  const ux = Math.sin(tilt);
  const uy = -Math.cos(tilt);
  const nx = Math.cos(tilt);
  const ny = Math.sin(tilt);

  const outSign = isLeft ? -1 : 1;
  const inSign = -outSign;

  const outerCapX = capX + outSign * nx * r;
  const outerCapY = capY + outSign * ny * r;
  const innerCapX = capX + inSign * nx * r;
  const innerCapY = capY + inSign * ny * r;

  const innerEndX = innerCapX - ux * innerLen;
  const innerEndY = innerCapY - uy * innerLen;

  const dyBase = Math.max(18, torsoBottomY - outerCapY);
  const outerC1X = torsoX;
  const outerC1Y = torsoBottomY - dyBase * 0.42;
  const outerC2X = outerCapX - ux * (dyBase * 0.44);
  const outerC2Y = outerCapY - uy * (dyBase * 0.44);

  const startAngle = Math.atan2(outerCapY - capY, outerCapX - capX);
  const endAngle = Math.atan2(innerCapY - capY, innerCapX - capX);
  const anticlockwise = !isLeft;

  const strokePath = new Path2D();
  strokePath.moveTo(torsoX, torsoBottomY);
  strokePath.bezierCurveTo(outerC1X, outerC1Y, outerC2X, outerC2Y, outerCapX, outerCapY);
  strokePath.arc(capX, capY, r, startAngle, endAngle, anticlockwise);
  strokePath.lineTo(innerEndX, innerEndY);

  const innerBaseX = isLeft
    ? Math.min(innerEndX - 1.5, Math.max(torsoX + 26, innerEndX - 2))
    : Math.max(innerEndX + 1.5, Math.min(torsoX - 26, innerEndX + 2));
  const fillPath = new Path2D(strokePath);
  fillPath.lineTo(innerBaseX, torsoBottomY);
  fillPath.closePath();

  const topAngle = tilt - Math.PI / 2;
  const shadowArc = new Path2D();
  shadowArc.arc(capX, capY, r + 3.6, topAngle - 0.88, topAngle + 0.88, false);

  return {
    strokePath,
    fillPath,
    shadowArc,
    baseX: torsoX,
    outerCapX,
    outerCapY,
    outerC1X,
    outerC1Y,
    outerC2X,
    outerC2Y,
    capX,
    capY,
    innerEndX,
  };
}

function buildIdleCollarClip(s: CheekRubFrameSpec): Path2D {
  const lTopX = idleRestSpec.lTorsoX + 2.5;
  const rTopX = idleRestSpec.rTorsoX - 2.0;
  const lMidX = idleRestSpec.lTorsoX;
  const rMidX = idleRestSpec.rTorsoX;
  const lBotX = idleRestSpec.lTorsoX + 1.0;
  const rBotX = idleRestSpec.rTorsoX - 1.0;

  const fill = new Path2D();
  fill.moveTo(lBotX, torsoBottomY);
  fill.bezierCurveTo(lMidX, 236, lMidX, 212, lTopX, s.lChinY - 12);
  fill.lineTo(rTopX, s.rChinY - 12);
  fill.bezierCurveTo(rMidX, 212, rMidX, 236, rBotX, torsoBottomY);
  fill.closePath();
  return fill;
}

function buildUnifiedTorsoSilhouette(l: CylinderPaw, r: CylinderPaw, s: CheekRubFrameSpec): Path2D {
  const p = new Path2D();
  p.moveTo(l.baseX, torsoBottomY);
  p.bezierCurveTo(l.outerC1X, l.outerC1Y, l.outerC2X, l.outerC2Y, l.outerCapX, l.outerCapY);
  p.lineTo(l.capX, s.chinMidY - 18);
  p.lineTo(r.capX, s.chinMidY - 18);
  p.lineTo(r.outerCapX, r.outerCapY);
  p.bezierCurveTo(r.outerC2X, r.outerC2Y, r.outerC1X, r.outerC1Y, r.baseX, torsoBottomY);
  p.closePath();
  return p;
}

function buildChestCorePath(l: CylinderPaw, r: CylinderPaw, s: CheekRubFrameSpec): Path2D {
  const p = new Path2D();
  p.moveTo(l.baseX + 2, torsoBottomY);
  p.bezierCurveTo(l.outerC1X + 2, l.outerC1Y, l.outerC2X + 4, l.outerC2Y, l.capX, l.capY);
  p.lineTo(l.innerEndX, s.chinMidY - 14);
  p.lineTo(r.innerEndX, s.chinMidY - 16);
  p.lineTo(r.capX, r.capY);
  p.bezierCurveTo(r.outerC2X - 4, r.outerC2Y, r.outerC1X - 2, r.outerC1Y, r.baseX - 2, torsoBottomY);
  p.closePath();
  return p;
}

function drawCheekRubArtwork240(
  ctx: CanvasRenderingContext2D,
  character: Character,
  pose: CheekRubPose,
): HeadHitArea {
  const { spec: s, armLift, shadowAlpha } = pose;
  const pal = palette[character];

  ctx.save();
  ctx.translate(0.5, 0.5);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. 双耳（在头后）
  drawEars(ctx, character, s);

  // 入/退场期间双爪垂直滑落距离（armLift=0 藏在键盘后，armLift=1 贴脸揉动）
  const dropY = (1 - clamp(armLift)) * 66;
  const pawTiltScale = smoothStep((armLift - 0.15) / 0.85);
  const leftPaw = buildCylinderPaw(
    s.lTorsoX, s.lCapX, s.lCapY + dropY, s.lCapR, s.lArmTilt * pawTiltScale, s.lInnerLen, true,
  );
  const rightPaw = buildCylinderPaw(
    s.rTorsoX, s.rCapX, s.rCapY + dropY, s.rCapR, s.rArmTilt * pawTiltScale, s.rInnerLen, false,
  );

  // 2. 躯干底层：低抬臂期间由外层 drawExactIdleTorso 原地托底，高抬臂切换至双圆柱手臂统一剪影
  if (armLift >= pawTorsoSwitchLift) {
    ctx.fillStyle = pal.fur;
    ctx.fill(buildChestCorePath(leftPaw, rightPaw, s));
  }

  // 3. 一二颈带与双瓣领结（按当前有效躯干裁切，杜绝手臂外缘漏出领结）
  if (character === '一二') {
    ctx.save();
    ctx.clip(
      armLift >= pawTorsoSwitchLift
        ? buildUnifiedTorsoSilhouette(leftPaw, rightPaw, s)
        : buildIdleCollarClip(s),
    );
    drawYierCollar(ctx, s, armLift);
    ctx.restore();
  }

  // 4. 头部底色 + 腮红
  const headFillPath = buildHeadOutline(s, true, armLift);
  ctx.fillStyle = pal.fur;
  ctx.fill(headFillPath);

  ctx.save();
  ctx.clip(headFillPath);
  ctx.fillStyle = pal.blush;
  oval(ctx, s.lBlushX, s.lBlushY, s.blushRx, s.blushRy, -0.08);
  oval(ctx, s.rBlushX, s.rBlushY, s.blushRx, s.blushRy, -0.08);
  ctx.restore();

  // 5. 头部外轮廓描边 + 向上搓脸折弧
  ctx.strokeStyle = ink;
  ctx.lineWidth = strokeW;
  if (character === '一二') {
    ctx.stroke(headFillPath);
  } else {
    ctx.stroke(buildHeadOutline(s, false, armLift));
  }
  drawCheekFoldOverlap(ctx, s);

  // 6. 五官
  drawEyes(ctx, s);
  drawMouth(ctx, character, s);

  // 7. 爪顶正半圆压进脸颊的接触阴影弧
  if (shadowAlpha > 0.01) {
    ctx.save();
    ctx.globalAlpha *= shadowAlpha;
    ctx.strokeStyle = pal.shadow;
    ctx.lineWidth = 3.0;
    ctx.stroke(leftPaw.shadowArc);
    ctx.stroke(rightPaw.shadowArc);
    ctx.restore();
  }

  // 8. 双圆柱手臂
  if (armLift > 0.04) {
    ctx.fillStyle = pal.fur;
    ctx.fill(leftPaw.fillPath);
    ctx.fill(rightPaw.fillPath);

    ctx.strokeStyle = ink;
    ctx.lineWidth = strokeW;
    ctx.stroke(leftPaw.strokePath);
    ctx.stroke(rightPaw.strokePath);
  }

  const hit: HeadHitArea = { path: headFillPath, transform: ctx.getTransform() };
  ctx.restore();
  return hit;
}

// 与 bearScene.ts 静息态（reach=0）一致的躯干 + 静息左爪路径（保证入退场过渡期间身体稳坐原地）
const exactIdleTorsoEdge = new Path2D(
  'M 86 171 C 85 178 75 196 80 201 L 148 201 '
  + 'C 155 191 150 186 147 180 C 152 187 171 187 171 177 '
  + 'C 172 165 167 150 157 145',
);
const exactIdleTorsoFill = (() => {
  const p = new Path2D(exactIdleTorsoEdge);
  p.bezierCurveTo(134, 139, 104, 139, 82, 145);
  p.bezierCurveTo(78, 153, 88, 166, 86, 171);
  p.closePath();
  return p;
})();
const exactIdleLeftPawEdge = (() => {
  const p = new Path2D();
  p.moveTo(73, 141);
  p.bezierCurveTo(61, 148, 66.3, 188.9, 73.3, 192.9);
  p.arc(79, 183, 11.5, -1.05 - Math.PI, -1.05, true);
  p.bezierCurveTo(77.8, 169.1, 83, 168, 86, 171);
  return p;
})();
const exactIdleLeftPawFill = (() => {
  const p = new Path2D(exactIdleLeftPawEdge);
  p.lineTo(100, 146);
  p.closePath();
  return p;
})();

function drawExactIdleTorso(ctx: CanvasRenderingContext2D, character: Character): void {
  ctx.save();
  ctx.transform(bearToScene.a, bearToScene.b, bearToScene.c, bearToScene.d, bearToScene.e, bearToScene.f);
  ctx.fillStyle = colors[character].fur;
  ctx.strokeStyle = sceneInk;
  ctx.lineWidth = outlineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.fill(exactIdleTorsoFill);
  ctx.stroke(exactIdleTorsoEdge);
  ctx.fill(exactIdleLeftPawFill);
  ctx.stroke(exactIdleLeftPawEdge);
  ctx.restore();
}

export function drawCheekRubFrame(
  ctx: CanvasRenderingContext2D,
  workstation: Workstation,
  character: Character,
  pose: CheekRubPose,
): HeadHitArea {
  drawSceneChair(ctx, character);

  const scale = 1.66;
  const centerX = keyboardCenterX - 10;
  ctx.save();
  clipAboveKeyboard(ctx, 20);
  if (pose.armLift < pawTorsoSwitchLift) {
    drawExactIdleTorso(ctx, character);
  }
  ctx.translate(centerX - 123.5 * scale, pose.originY);
  ctx.scale(scale, scale);
  const hit = drawCheekRubArtwork240(ctx, character, pose);
  ctx.restore();

  drawWorkstation(ctx, workstation, character);
  return hit;
}
