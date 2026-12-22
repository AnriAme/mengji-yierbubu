import { clamp, easeInOutCubic, mix, smoothStep } from './drawUtils';

export interface CheekRubFrameSpec {
  // 头部圆穹参数（240×240 原画坐标系）
  headTopX: number;
  headTopY: number;
  lTempleX: number;
  lTempleY: number;
  rTempleX: number;
  rTempleY: number;

  // 腮帮子圆弧参数
  lNotchX: number;
  lNotchY: number;
  lCheekX: number;
  lCheekY: number;
  lChinX: number;
  lChinY: number;
  chinMidX: number;
  chinMidY: number;
  rChinX: number;
  rChinY: number;
  rCheekX: number;
  rCheekY: number;
  rNotchX: number;
  rNotchY: number;

  // 双耳
  lEarX: number;
  lEarY: number;
  rEarX: number;
  rEarY: number;

  // 双眼（圆眼中心 + 下睑挤眼程度 0..1）
  lEyeX: number;
  lEyeY: number;
  rEyeX: number;
  rEyeY: number;
  squint: number;

  // 腮红
  lBlushX: number;
  lBlushY: number;
  rBlushX: number;
  rBlushY: number;
  blushRx: number;
  blushRy: number;

  // 嘴巴（w 中心 + 张口露舌程度 0..1）
  mouthX: number;
  mouthY: number;
  mouthOpen: number;

  // 左圆柱形手臂（顶部正半圆圆心、半径、倾角、内腕长度、躯干底 X）
  lTorsoX: number;
  lCapX: number;
  lCapY: number;
  lCapR: number;
  lArmTilt: number;
  lInnerLen: number;

  // 右圆柱形手臂
  rTorsoX: number;
  rCapX: number;
  rCapY: number;
  rCapR: number;
  rArmTilt: number;
  rInnerLen: number;

  // 向上搓脸时脸颊上缘探进头部的折弧强度（F0 最强，F4–F6 严格为 0）
  cheekFold: number;
}

export interface CheekRubPose {
  spec: CheekRubFrameSpec;
  armLift: number;     // 0 = 双爪完全藏在键盘后，1 = 抬起到脸颊揉脸位
  shadowAlpha: number; // 0 = 无爪尖阴影，1 = 完整爪尖接触阴影
  originY: number;     // 角色垂直偏移：静息对齐 -11，揉脸微抬 -15
}

export const cheekRubEnterMs = 740;
const cheekRubCycleMs = 760;
const cheekRubCycles = 6;
const cheekRubExitMs = 640;
export const cheekRubDurationMs = cheekRubEnterMs + cheekRubCycleMs * cheekRubCycles;

// 对齐 drawBearScene 日常坐姿（facing='left'）的 240×240 静息基准姿态（身体稳坐转椅，仅转头与抬爪）
export const idleRestSpec: CheekRubFrameSpec = {
  headTopX: 121.5, headTopY: 46.8,
  lTempleX: 35.5, lTempleY: 128.0, rTempleX: 214.0, rTempleY: 128.0,
  lNotchX: 35.8, lNotchY: 150.0, lCheekX: 34.8, lCheekY: 169.0, lChinX: 68.0, lChinY: 195.5,
  chinMidX: 118.5, chinMidY: 197.6,
  rChinX: 184.0, rChinY: 194.5, rCheekX: 214.5, rCheekY: 169.0, rNotchX: 214.0, rNotchY: 150.0,
  lEarX: 59.5, lEarY: 63.0, rEarX: 187.0, rEarY: 63.0,
  lEyeX: 82.0, lEyeY: 147.6, rEyeX: 146.0, rEyeY: 148.8, squint: 0,
  lBlushX: 49.5, lBlushY: 171.0, rBlushX: 167.0, rBlushY: 174.0, blushRx: 17.2, blushRy: 17.6,
  mouthX: 114.0, mouthY: 155.0, mouthOpen: 0,
  lTorsoX: 75.5, lCapX: 84.0, lCapY: 194.0, lCapR: 15.4, lArmTilt: 0.02, lInnerLen: 22.0,
  rTorsoX: 175.5, rCapX: 167.0, rCapY: 190.0, rCapR: 15.4, rArmTilt: -0.02, rInnerLen: 25.0,
  cheekFold: 0,
};

const cheekRubFrames: readonly CheekRubFrameSpec[] = [
  // F0: 最强上推挤脸、双眼挤弯、w 闭口
  {
    headTopX: 120.5, headTopY: 42.0,
    lTempleX: 31.5, lTempleY: 116.0, rTempleX: 208.5, rTempleY: 110.0,
    lNotchX: 32.0, lNotchY: 134.0, lCheekX: 23.0, lCheekY: 158.0, lChinX: 56.0, lChinY: 190.5,
    chinMidX: 124.0, chinMidY: 193.5,
    rChinX: 191.0, rChinY: 183.0, rCheekX: 223.0, rCheekY: 147.5, rNotchX: 210.0, rNotchY: 121.0,
    lEarX: 50.5, lEarY: 64.5, rEarX: 180.5, rEarY: 54.5,
    lEyeX: 81.5, lEyeY: 136.5, rEyeX: 161.5, rEyeY: 130.0, squint: 1.0,
    lBlushX: 59.5, lBlushY: 147.5, rBlushX: 185.5, rBlushY: 137.0, blushRx: 18.0, blushRy: 13.5,
    mouthX: 121.5, mouthY: 135.5, mouthOpen: 0,
    lTorsoX: 65.0, lCapX: 78.5, lCapY: 176.5, lCapR: 16.2, lArmTilt: -0.05, lInnerLen: 26.0,
    rTorsoX: 194.0, rCapX: 170.5, rCapY: 170.5, rCapR: 16.2, rArmTilt: 0.05, rInnerLen: 31.0,
    cheekFold: 1.0,
  },
  // F1: 双爪向外滑、脸颊更圆更宽、半眯眼
  {
    headTopX: 120.5, headTopY: 44.0,
    lTempleX: 30.5, lTempleY: 116.0, rTempleX: 210.0, rTempleY: 111.0,
    lNotchX: 30.8, lNotchY: 134.5, lCheekX: 20.5, lCheekY: 161.0, lChinX: 48.5, lChinY: 192.0,
    chinMidX: 124.0, chinMidY: 194.5,
    rChinX: 196.5, rChinY: 184.0, rCheekX: 224.5, rCheekY: 150.0, rNotchX: 211.5, rNotchY: 123.0,
    lEarX: 51.0, lEarY: 66.5, rEarX: 180.5, rEarY: 56.5,
    lEyeX: 80.5, lEyeY: 141.5, rEyeX: 162.0, rEyeY: 135.0, squint: 0.66,
    lBlushX: 56.0, lBlushY: 151.5, rBlushX: 188.0, rBlushY: 141.0, blushRx: 18.0, blushRy: 13.5,
    mouthX: 121.0, mouthY: 139.0, mouthOpen: 0,
    lTorsoX: 63.0, lCapX: 69.0, lCapY: 183.0, lCapR: 16.0, lArmTilt: -0.32, lInnerLen: 26.0,
    rTorsoX: 195.0, rCapX: 179.5, rCapY: 175.5, rCapR: 16.0, rArmTilt: 0.30, rInnerLen: 30.0,
    cheekFold: 0.72,
  },
  // F2: 脸颊最宽、双爪滑到最外侧、将睁未睁
  {
    headTopX: 120.5, headTopY: 46.5,
    lTempleX: 29.5, lTempleY: 118.0, rTempleX: 211.5, rTempleY: 113.0,
    lNotchX: 29.4, lNotchY: 136.5, lCheekX: 17.5, lCheekY: 164.5, lChinX: 44.0, lChinY: 194.0,
    chinMidX: 124.0, chinMidY: 197.0,
    rChinX: 201.0, rChinY: 186.0, rCheekX: 227.0, rCheekY: 153.5, rNotchX: 213.5, rNotchY: 125.5,
    lEarX: 51.5, lEarY: 69.0, rEarX: 179.5, rEarY: 59.0,
    lEyeX: 80.5, lEyeY: 145.5, rEyeX: 162.5, rEyeY: 139.0, squint: 0.42,
    lBlushX: 52.5, lBlushY: 155.5, rBlushX: 191.0, rBlushY: 145.0, blushRx: 18.0, blushRy: 13.8,
    mouthX: 121.5, mouthY: 143.0, mouthOpen: 0,
    lTorsoX: 61.5, lCapX: 62.5, lCapY: 190.5, lCapR: 15.8, lArmTilt: -0.44, lInnerLen: 24.0,
    rTorsoX: 195.5, rCapX: 185.5, rCapY: 181.5, rCapR: 15.8, rArmTilt: 0.42, rInnerLen: 29.0,
    cheekFold: 0.48,
  },
  // F3: 双眼全睁圆点、张开小口露舌、双爪落低托腮
  {
    headTopX: 121.0, headTopY: 49.5,
    lTempleX: 30.5, lTempleY: 126.0, rTempleX: 212.0, rTempleY: 120.0,
    lNotchX: 31.0, lNotchY: 147.0, lCheekX: 25.0, lCheekY: 170.0, lChinX: 48.0, lChinY: 196.0,
    chinMidX: 124.0, chinMidY: 200.5,
    rChinX: 198.5, rChinY: 187.5, rCheekX: 223.0, rCheekY: 161.5, rNotchX: 213.0, rNotchY: 137.0,
    lEarX: 52.0, lEarY: 71.5, rEarX: 179.5, rEarY: 62.0,
    lEyeX: 83.5, lEyeY: 148.0, rEyeX: 160.5, rEyeY: 142.0, squint: 0,
    lBlushX: 56.5, lBlushY: 168.0, rBlushX: 190.5, rBlushY: 157.5, blushRx: 17.5, blushRy: 14.8,
    mouthX: 122.5, mouthY: 149.0, mouthOpen: 0.50,
    lTorsoX: 64.0, lCapX: 67.0, lCapY: 197.5, lCapR: 15.8, lArmTilt: -0.36, lInnerLen: 21.0,
    rTorsoX: 195.0, rCapX: 183.0, rCapY: 189.0, rCapR: 15.8, rArmTilt: 0.34, rInnerLen: 26.0,
    cheekFold: 0.16,
  },
  // F4: 头最低、脸圆润收窄、大开口露舌卖萌、双爪收进开始托起
  {
    headTopX: 121.5, headTopY: 51.5,
    lTempleX: 32.5, lTempleY: 134.0, rTempleX: 211.5, rTempleY: 128.0,
    lNotchX: 33.5, lNotchY: 156.0, lCheekX: 31.8, lCheekY: 175.0, lChinX: 56.0, lChinY: 201.0,
    chinMidX: 124.5, chinMidY: 204.5,
    rChinX: 194.0, rChinY: 193.0, rCheekX: 217.0, rCheekY: 166.5, rNotchX: 212.5, rNotchY: 145.0,
    lEarX: 53.0, lEarY: 73.0, rEarX: 179.0, rEarY: 63.0,
    lEyeX: 85.0, lEyeY: 153.5, rEyeX: 161.0, rEyeY: 147.5, squint: 0,
    lBlushX: 60.5, lBlushY: 172.0, rBlushX: 189.5, rBlushY: 166.5, blushRx: 17.5, blushRy: 14.5,
    mouthX: 123.5, mouthY: 154.0, mouthOpen: 1.0,
    lTorsoX: 66.0, lCapX: 74.0, lCapY: 202.5, lCapR: 15.6, lArmTilt: -0.22, lInnerLen: 19.5,
    rTorsoX: 194.0, rCapX: 178.0, rCapY: 194.5, rCapR: 15.6, rArmTilt: 0.20, rInnerLen: 24.5,
    cheekFold: 0,
  },
  // F5: 头部回升、大笑露舌、双爪往中间收拢
  {
    headTopX: 121.5, headTopY: 48.5,
    lTempleX: 34.0, lTempleY: 132.0, rTempleX: 210.5, rTempleY: 126.0,
    lNotchX: 35.0, lNotchY: 154.0, lCheekX: 33.5, lCheekY: 173.5, lChinX: 62.0, lChinY: 201.0,
    chinMidX: 124.5, chinMidY: 204.0,
    rChinX: 189.0, rChinY: 192.0, rCheekX: 216.0, rCheekY: 163.5, rNotchX: 211.0, rNotchY: 142.0,
    lEarX: 53.5, lEarY: 70.5, rEarX: 178.5, rEarY: 60.5,
    lEyeX: 86.0, lEyeY: 152.0, rEyeX: 160.0, rEyeY: 146.0, squint: 0,
    lBlushX: 63.0, lBlushY: 171.5, rBlushX: 186.5, rBlushY: 165.0, blushRx: 17.2, blushRy: 14.5,
    mouthX: 123.0, mouthY: 151.5, mouthOpen: 0.85,
    lTorsoX: 67.0, lCapX: 79.5, lCapY: 196.5, lCapR: 15.6, lArmTilt: -0.10, lInnerLen: 21.0,
    rTorsoX: 193.0, rCapX: 173.0, rCapY: 189.5, rCapR: 15.6, rArmTilt: 0.10, rInnerLen: 25.5,
    cheekFold: 0,
  },
  // F6: 脸最圆润窄小、双爪靠得最拢并向上蓄力
  {
    headTopX: 121.5, headTopY: 46.5,
    lTempleX: 35.0, lTempleY: 128.0, rTempleX: 210.0, rTempleY: 122.0,
    lNotchX: 35.8, lNotchY: 150.0, lCheekX: 34.8, lCheekY: 170.5, lChinX: 68.0, lChinY: 200.0,
    chinMidX: 124.5, chinMidY: 202.5,
    rChinX: 184.5, rChinY: 191.5, rCheekX: 215.0, rCheekY: 161.0, rNotchX: 210.5, rNotchY: 140.0,
    lEarX: 54.0, lEarY: 68.5, rEarX: 178.5, rEarY: 58.5,
    lEyeX: 86.5, lEyeY: 149.0, rEyeX: 159.5, rEyeY: 143.5, squint: 0,
    lBlushX: 64.5, lBlushY: 169.0, rBlushX: 184.0, rBlushY: 160.0, blushRx: 17.2, blushRy: 14.5,
    mouthX: 122.5, mouthY: 148.0, mouthOpen: 0.65,
    lTorsoX: 68.0, lCapX: 85.5, lCapY: 192.0, lCapR: 15.4, lArmTilt: 0.03, lInnerLen: 22.0,
    rTorsoX: 192.0, rCapX: 166.5, rCapY: 186.0, rCapR: 15.4, rArmTilt: -0.03, rInnerLen: 26.0,
    cheekFold: 0,
  },
  // F7: 双爪猛地顶起脸颊、脸圆鼓变宽、眼开始半挤、小嘴快闭拢
  {
    headTopX: 121.0, headTopY: 44.0,
    lTempleX: 33.5, lTempleY: 122.0, rTempleX: 210.0, rTempleY: 116.0,
    lNotchX: 35.0, lNotchY: 144.0, lCheekX: 28.5, lCheekY: 164.5, lChinX: 60.0, lChinY: 194.5,
    chinMidX: 124.0, chinMidY: 197.5,
    rChinX: 188.5, rChinY: 186.5, rCheekX: 219.5, rCheekY: 155.0, rNotchX: 210.5, rNotchY: 133.0,
    lEarX: 52.5, lEarY: 66.0, rEarX: 179.0, rEarY: 56.0,
    lEyeX: 85.0, lEyeY: 144.5, rEyeX: 161.0, rEyeY: 138.5, squint: 0.44,
    lBlushX: 63.0, lBlushY: 159.0, rBlushX: 184.5, rBlushY: 150.0, blushRx: 17.5, blushRy: 14.0,
    mouthX: 122.0, mouthY: 143.5, mouthOpen: 0.30,
    lTorsoX: 66.0, lCapX: 82.5, lCapY: 184.0, lCapR: 15.8, lArmTilt: -0.02, lInnerLen: 24.0,
    rTorsoX: 193.0, rCapX: 167.5, rCapY: 178.0, rCapR: 15.8, rArmTilt: 0.02, rInnerLen: 29.0,
    cheekFold: 0.48,
  },
];

// 进入准备帧（基于 F6 贴脸姿态，但闭口微笑等待初次上推挤脸）
const readyToRubSpec: CheekRubFrameSpec = {
  ...cheekRubFrames[6],
  mouthOpen: 0,
  mouthY: 146.5,
};

const f7ClosedSpec: CheekRubFrameSpec = {
  ...cheekRubFrames[7],
  mouthOpen: 0,
};

const specKeys = Object.keys(idleRestSpec) as (keyof CheekRubFrameSpec)[];

function lerpSpec(a: CheekRubFrameSpec, b: CheekRubFrameSpec, t: number): CheekRubFrameSpec {
  const out = {} as Record<string, number>;
  for (const key of specKeys) {
    out[key] = mix(a[key], b[key], t);
  }
  return out as unknown as CheekRubFrameSpec;
}

function sampleCheekRubSpec(frameFloat: number): CheekRubFrameSpec {
  const n = cheekRubFrames.length;
  const wrapped = ((frameFloat % n) + n) % n;
  const i0 = Math.floor(wrapped);
  const i1 = (i0 + 1) % n;
  const frac = wrapped - i0;
  if (frac <= 0.0001) return cheekRubFrames[i0];
  return lerpSpec(cheekRubFrames[i0], cheekRubFrames[i1], frac);
}

/**
 * 完整进入 + 循环姿态曲线：
 * - 0..459ms: 身体稳坐原地，头部由日常朝左转正微歪，双圆柱爪从键盘后柔和抬起贴脸；
 * - 459..740ms: 双爪顺势上推（ready → F7 → F0），脸颊鼓起、折弧与挤眼同步浮现；
 * - 740ms+: 连续循环 8 帧双手揉脸动作。
 */
export function cheekRubPoseAt(elapsedMs: number): CheekRubPose {
  if (elapsedMs < cheekRubEnterMs) {
    const p = clamp(elapsedMs / cheekRubEnterMs, 0, 1);
    const turn = easeInOutCubic(p / 0.56);
    const armLift = easeInOutCubic((p - 0.08) / 0.56);
    const originY = mix(-11.0, -15.0, easeInOutCubic((p - 0.16) / 0.52));
    const shadowAlpha = smoothStep((p - 0.54) / 0.20);

    if (p <= 0.62) {
      return {
        spec: lerpSpec(idleRestSpec, readyToRubSpec, turn),
        armLift,
        shadowAlpha,
        originY,
      };
    }

    const push = easeInOutCubic((p - 0.62) / 0.38);
    const spec = push < 0.5
      ? lerpSpec(readyToRubSpec, f7ClosedSpec, push * 2)
      : lerpSpec(f7ClosedSpec, cheekRubFrames[0], (push - 0.5) * 2);

    return {
      spec,
      armLift: 1,
      shadowAlpha: Math.max(shadowAlpha, smoothStep(push * 1.4)),
      originY,
    };
  }

  const activeMs = elapsedMs - cheekRubEnterMs;
  const frameFloat = ((activeMs % cheekRubCycleMs) / cheekRubCycleMs) * cheekRubFrames.length;
  return {
    spec: sampleCheekRubSpec(frameFloat),
    armLift: 1,
    shadowAlpha: 1,
    originY: -15.0,
  };
}

export function cheekRubExitDuration(from: CheekRubPose): number {
  return from.armLift > 0.15 ? cheekRubExitMs : 260;
}

export function cheekRubExitPoseAt(exitElapsedMs: number, from: CheekRubPose): CheekRubPose | null {
  const duration = cheekRubExitDuration(from);
  if (exitElapsedMs >= duration) return null;

  const p = clamp(exitElapsedMs / duration, 0, 1);
  // 0..0.34 先松脸收嘴、双爪保持贴脸；0.28..0.88 双爪柔和落回键盘后，同时头部转回日常坐姿。
  const relax = smoothStep(p / 0.36);
  const armDrop = easeInOutCubic((p - 0.28) / 0.60);
  const returnHead = easeInOutCubic((p - 0.34) / 0.66);

  const relaxedSpec = lerpSpec(from.spec, readyToRubSpec, relax);
  const spec = lerpSpec(relaxedSpec, idleRestSpec, returnHead);

  return {
    spec,
    armLift: from.armLift * (1 - armDrop),
    shadowAlpha: from.shadowAlpha * (1 - smoothStep(p / 0.28)),
    originY: mix(from.originY, -11.0, easeInOutCubic((p - 0.28) / 0.62)),
  };
}
