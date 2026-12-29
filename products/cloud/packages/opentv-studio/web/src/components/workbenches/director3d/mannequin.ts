import * as THREE from 'three';
import type { Stage3DActor, Stage3DPoseJoints, Stage3DPosePreset } from '@shared/types';

export interface PosePresetSpec {
  id: Stage3DPosePreset;
  labelZh: string;
  labelEn: string;
  pelvisYOffset: number;
  joints: Required<Stage3DPoseJoints>;
}

export const POSE_PRESETS: Record<Stage3DPosePreset, PosePresetSpec> = {
  idle: {
    id: 'idle',
    labelZh: '站立',
    labelEn: 'Idle',
    pelvisYOffset: 0,
    joints: {
      headYaw: 0,
      headPitch: 0,
      torsoLean: 0.02,
      leftArmRaise: 0.06,
      rightArmRaise: -0.04,
      leftElbow: 0.18,
      rightElbow: 0.16,
      leftLegSwing: 0.03,
      rightLegSwing: -0.04,
    },
  },
  walk: {
    id: 'walk',
    labelZh: '行走',
    labelEn: 'Walk',
    pelvisYOffset: -0.02,
    joints: {
      headYaw: 0,
      headPitch: -0.04,
      torsoLean: 0.08,
      leftArmRaise: -0.35,
      rightArmRaise: 0.42,
      leftElbow: 0.35,
      rightElbow: 0.45,
      leftLegSwing: 0.45,
      rightLegSwing: -0.38,
    },
  },
  run: {
    id: 'run',
    labelZh: '奔跑',
    labelEn: 'Run',
    pelvisYOffset: -0.07,
    joints: {
      headYaw: 0,
      headPitch: -0.08,
      torsoLean: 0.28,
      leftArmRaise: -0.75,
      rightArmRaise: 0.92,
      leftElbow: 1.25,
      rightElbow: 1.35,
      leftLegSwing: 0.85,
      rightLegSwing: -0.78,
    },
  },
  sit: {
    id: 'sit',
    labelZh: '坐姿',
    labelEn: 'Sit',
    pelvisYOffset: -0.36,
    joints: {
      headYaw: 0,
      headPitch: -0.03,
      torsoLean: -0.06,
      leftArmRaise: 0.35,
      rightArmRaise: 0.42,
      leftElbow: 0.85,
      rightElbow: 0.92,
      leftLegSwing: 1.48,
      rightLegSwing: 1.45,
    },
  },
  dialogue: {
    id: 'dialogue',
    labelZh: '对话',
    labelEn: 'Dialogue',
    pelvisYOffset: 0,
    joints: {
      headYaw: 0.12,
      headPitch: 0.03,
      torsoLean: 0.05,
      leftArmRaise: 0.24,
      rightArmRaise: 0.52,
      leftElbow: 0.65,
      rightElbow: 1.05,
      leftLegSwing: 0.06,
      rightLegSwing: -0.08,
    },
  },
  action: {
    id: 'action',
    labelZh: '动作',
    labelEn: 'Action',
    pelvisYOffset: -0.1,
    joints: {
      headYaw: -0.18,
      headPitch: -0.06,
      torsoLean: 0.22,
      leftArmRaise: 1.15,
      rightArmRaise: -0.45,
      leftElbow: 0.45,
      rightElbow: 1.15,
      leftLegSwing: 0.65,
      rightLegSwing: -0.58,
    },
  },
  crouch: {
    id: 'crouch',
    labelZh: '蹲伏',
    labelEn: 'Crouch',
    pelvisYOffset: -0.27,
    joints: {
      headYaw: 0,
      headPitch: 0.12,
      torsoLean: 0.36,
      leftArmRaise: 0.48,
      rightArmRaise: 0.62,
      leftElbow: 1.1,
      rightElbow: 0.95,
      leftLegSwing: 0.96,
      rightLegSwing: 0.68,
    },
  },
  point: {
    id: 'point',
    labelZh: '指引',
    labelEn: 'Point',
    pelvisYOffset: 0,
    joints: {
      headYaw: -0.08,
      headPitch: 0.02,
      torsoLean: 0.06,
      leftArmRaise: -0.05,
      rightArmRaise: 1.48,
      leftElbow: 0.2,
      rightElbow: 0.08,
      leftLegSwing: 0.12,
      rightLegSwing: -0.14,
    },
  },
};

export const POSE_ORDER: Stage3DPosePreset[] = [
  'idle',
  'dialogue',
  'walk',
  'run',
  'sit',
  'action',
  'crouch',
  'point',
];

export interface MannequinRig {
  root: THREE.Group;
  bodyScaleGroup: THREE.Group;
  selectionRing: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  bodyMat: THREE.MeshStandardMaterial;
  jointMat: THREE.MeshStandardMaterial;
  accentMat: THREE.MeshStandardMaterial;
  labelSprite: THREE.Sprite;
  labelText: string;
  accentColor: string;
  pelvisPivot: THREE.Group;
  spinePivot: THREE.Group;
  headPivot: THREE.Group;
  leftShoulderPivot: THREE.Group;
  leftElbowPivot: THREE.Group;
  rightShoulderPivot: THREE.Group;
  rightElbowPivot: THREE.Group;
  leftHipPivot: THREE.Group;
  leftKneePivot: THREE.Group;
  rightHipPivot: THREE.Group;
  rightKneePivot: THREE.Group;
}

const BASE_PELVIS_Y = 0.9;

function parseColorSafe(hex: string): THREE.Color {
  try {
    return new THREE.Color(hex || '#22d3ee');
  } catch {
    return new THREE.Color('#22d3ee');
  }
}

function createLabelTexture(text: string, colorHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Pill background
    const padX = 14;
    ctx.font = '600 24px "Albert Sans", "PingFang SC", "Microsoft YaHei", sans-serif';
    const metrics = ctx.measureText(text);
    const pillW = Math.min(244, Math.max(76, metrics.width + padX * 2 + 18));
    const pillH = 42;
    const x = (canvas.width - pillW) / 2;
    const y = (canvas.height - pillH) / 2;
    const r = 21;

    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + pillW - r, y);
    ctx.quadraticCurveTo(x + pillW, y, x + pillW, y + r);
    ctx.lineTo(x + pillW, y + pillH - r);
    ctx.quadraticCurveTo(x + pillW, y + pillH, x + pillW - r, y + pillH);
    ctx.lineTo(x + r, y + pillH);
    ctx.quadraticCurveTo(x, y + pillH, x, y + pillH - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();

    ctx.fillStyle = 'rgba(14, 16, 24, 0.84)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = colorHex || '#22d3ee';
    ctx.stroke();

    // Accent dot
    ctx.beginPath();
    ctx.arc(x + 18, y + pillH / 2, 5, 0, Math.PI * 2);
    ctx.fillStyle = colorHex || '#22d3ee';
    ctx.fill();

    // Label text
    ctx.fillStyle = '#f8fafc';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(text, x + 30, y + pillH / 2 + 1, pillW - 42);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function enableShadows(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
  });
}

function tagEntity(obj: THREE.Object3D, actorId: string): void {
  obj.userData = { entityKind: 'actor', entityId: actorId };
  obj.traverse((child) => {
    child.userData = { entityKind: 'actor', entityId: actorId };
  });
}

/**
 * Resolves effective joints by combining the base pose preset with per-joint overrides.
 */
export function resolveActorJoints(
  posePreset?: Stage3DPosePreset,
  poseJoints?: Stage3DPoseJoints,
): { pelvisYOffset: number; joints: Required<Stage3DPoseJoints> } {
  const spec = POSE_PRESETS[posePreset ?? 'idle'] ?? POSE_PRESETS.idle;
  return {
    pelvisYOffset: spec.pelvisYOffset,
    joints: {
      headYaw: poseJoints?.headYaw ?? spec.joints.headYaw,
      headPitch: poseJoints?.headPitch ?? spec.joints.headPitch,
      torsoLean: poseJoints?.torsoLean ?? spec.joints.torsoLean,
      leftArmRaise: poseJoints?.leftArmRaise ?? spec.joints.leftArmRaise,
      rightArmRaise: poseJoints?.rightArmRaise ?? spec.joints.rightArmRaise,
      leftElbow: poseJoints?.leftElbow ?? spec.joints.leftElbow,
      rightElbow: poseJoints?.rightElbow ?? spec.joints.rightElbow,
      leftLegSwing: poseJoints?.leftLegSwing ?? spec.joints.leftLegSwing,
      rightLegSwing: poseJoints?.rightLegSwing ?? spec.joints.rightLegSwing,
    },
  };
}

/**
 * Applies a pose preset + joint overrides directly to a live MannequinRig.
 * Local forward is +X, up is +Y, left is -Z, right is +Z.
 */
export function applyActorPose(
  rig: MannequinRig,
  posePreset?: Stage3DPosePreset,
  poseJoints?: Stage3DPoseJoints,
): void {
  const { pelvisYOffset, joints } = resolveActorJoints(posePreset, poseJoints);

  rig.pelvisPivot.position.y = BASE_PELVIS_Y + pelvisYOffset;

  // Spine leans forward around -Z
  rig.spinePivot.rotation.set(0, 0, -joints.torsoLean);

  // Head yaw around Y, pitch around -Z (positive pitch tilts up)
  rig.headPivot.rotation.set(0, joints.headYaw, joints.headPitch);

  // Arms hang down (-Y): positive Z rotation raises arm forward (+X)
  rig.leftShoulderPivot.rotation.set(-0.08, 0, joints.leftArmRaise);
  rig.rightShoulderPivot.rotation.set(0.08, 0, joints.rightArmRaise);
  rig.leftElbowPivot.rotation.set(0, 0, Math.max(0, joints.leftElbow));
  rig.rightElbowPivot.rotation.set(0, 0, Math.max(0, joints.rightElbow));

  // Legs hang down (-Y): positive Z swings leg forward (+X), knee bends backward (-Z)
  rig.leftHipPivot.rotation.set(0, 0, joints.leftLegSwing);
  rig.rightHipPivot.rotation.set(0, 0, joints.rightLegSwing);

  const isSit = posePreset === 'sit';
  const isCrouch = posePreset === 'crouch';
  const leftKneeBend = isSit
    ? -1.48
    : isCrouch
      ? -1.55
      : joints.leftLegSwing < 0
        ? -0.32
        : -0.14;
  const rightKneeBend = isSit
    ? -1.45
    : isCrouch
      ? -1.42
      : joints.rightLegSwing < 0
        ? -0.32
        : -0.14;

  rig.leftKneePivot.rotation.set(0, 0, leftKneeBend);
  rig.rightKneePivot.rotation.set(0, 0, rightKneeBend);

  rig.root.updateMatrixWorld(true);
}

/**
 * Creates an articulated 3D sculptural human mannequin rig grounded at y = 0,
 * facing local +X so it matches OpenTV's Stage3DActor rotationY convention.
 */
export function createArticulatedMannequin(
  actor: Stage3DActor,
  options?: { selected?: boolean; showLabel?: boolean },
): MannequinRig {
  const root = new THREE.Group();
  root.name = `stage-actor-${actor.id}`;

  const baseColor = parseColorSafe(actor.color);
  const jointTint = baseColor.clone().multiplyScalar(0.38);
  const accentTint = baseColor.clone().lerp(new THREE.Color(0xffffff), 0.35);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: baseColor,
    roughness: 0.42,
    metalness: 0.14,
    emissive: baseColor,
    emissiveIntensity: 0.1,
  });

  const jointMat = new THREE.MeshStandardMaterial({
    color: jointTint,
    roughness: 0.55,
    metalness: 0.22,
  });

  const accentMat = new THREE.MeshStandardMaterial({
    color: accentTint,
    emissive: baseColor,
    emissiveIntensity: 0.55,
    roughness: 0.25,
    metalness: 0.12,
  });

  const ringMat = new THREE.MeshBasicMaterial({
    color: baseColor,
    transparent: true,
    opacity: options?.selected ? 0.95 : 0.48,
    side: THREE.DoubleSide,
  });

  // Ground selection ring + forward chevron
  const selectionRing = new THREE.Mesh(
    new THREE.RingGeometry(0.28, options?.selected ? 0.39 : 0.34, 36),
    ringMat,
  );
  selectionRing.rotation.x = -Math.PI / 2;
  selectionRing.position.y = 0.012;
  root.add(selectionRing);

  const dirArrow = new THREE.Mesh(
    new THREE.ConeGeometry(0.065, 0.15, 4),
    accentMat,
  );
  dirArrow.rotation.z = -Math.PI / 2;
  dirArrow.scale.set(1, 1, 0.35);
  dirArrow.position.set(0.42, 0.024, 0);
  root.add(dirArrow);

  // Body scale container (1.72m standard height * heightRatio * uniformScale * scale)
  const bodyScaleGroup = new THREE.Group();
  root.add(bodyScaleGroup);

  // Pelvis pivot (y = 0.90 in 1.72m standard rig)
  const pelvisPivot = new THREE.Group();
  pelvisPivot.position.set(0, BASE_PELVIS_Y, 0);
  bodyScaleGroup.add(pelvisPivot);

  const pelvisMesh = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.115, 0.12, 6, 12),
    jointMat,
  );
  pelvisMesh.rotation.x = Math.PI / 2;
  pelvisMesh.scale.set(0.85, 1, 0.95);
  pelvisPivot.add(pelvisMesh);

  // Spine -> Chest -> Neck -> Head
  const spinePivot = new THREE.Group();
  spinePivot.position.set(0, 0.06, 0);
  pelvisPivot.add(spinePivot);

  const waistMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.105, 0.098, 0.18, 14),
    jointMat,
  );
  waistMesh.position.set(0, 0.09, 0);
  spinePivot.add(waistMesh);

  const chestMesh = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.145, 0.24, 8, 16),
    bodyMat,
  );
  chestMesh.scale.set(0.74, 1, 1.24);
  chestMesh.position.set(0, 0.31, 0);
  spinePivot.add(chestMesh);

  // Shoulder bar ridge
  const collarMesh = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.055, 0.28, 6, 10),
    jointMat,
  );
  collarMesh.rotation.x = Math.PI / 2;
  collarMesh.position.set(0, 0.44, 0);
  spinePivot.add(collarMesh);

  // Neck + Head
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.50, 0);
  spinePivot.add(headPivot);

  const neckMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.048, 0.054, 0.09, 12),
    jointMat,
  );
  neckMesh.position.set(0, 0.04, 0);
  headPivot.add(neckMesh);

  const headMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.118, 18, 14),
    bodyMat,
  );
  headMesh.scale.set(1.06, 1.14, 0.96);
  headMesh.position.set(0, 0.175, 0);
  headPivot.add(headMesh);

  // Face visor + sculpted nose ridge pointing along +X
  const visorMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.042, 0.036, 0.14),
    accentMat,
  );
  visorMesh.position.set(0.108, 0.185, 0);
  headPivot.add(visorMesh);

  const noseMesh = new THREE.Mesh(
    new THREE.ConeGeometry(0.036, 0.085, 10),
    accentMat,
  );
  noseMesh.rotation.z = -Math.PI / 2;
  noseMesh.position.set(0.148, 0.17, 0);
  headPivot.add(noseMesh);

  // Arm builder (side = -1 for left / -Z, +1 for right / +Z)
  const buildArm = (side: -1 | 1) => {
    const shoulderPivot = new THREE.Group();
    shoulderPivot.position.set(0, 0.43, side * 0.215);
    spinePivot.add(shoulderPivot);

    const shoulderJoint = new THREE.Mesh(
      new THREE.SphereGeometry(0.056, 12, 10),
      jointMat,
    );
    shoulderPivot.add(shoulderJoint);

    const upperArm = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.046, 0.20, 6, 10),
      bodyMat,
    );
    upperArm.position.set(0, -0.145, 0);
    shoulderPivot.add(upperArm);

    const elbowPivot = new THREE.Group();
    elbowPivot.position.set(0, -0.29, 0);
    shoulderPivot.add(elbowPivot);

    const elbowJoint = new THREE.Mesh(
      new THREE.SphereGeometry(0.044, 10, 8),
      jointMat,
    );
    elbowPivot.add(elbowJoint);

    const forearm = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.04, 0.19, 6, 10),
      bodyMat,
    );
    forearm.position.set(0, -0.135, 0);
    elbowPivot.add(forearm);

    const hand = new THREE.Mesh(
      new THREE.BoxGeometry(0.058, 0.082, 0.042),
      jointMat,
    );
    hand.position.set(0.008, -0.28, 0);
    elbowPivot.add(hand);

    return { shoulderPivot, elbowPivot };
  };

  const leftArm = buildArm(-1);
  const rightArm = buildArm(1);

  // Leg builder (side = -1 for left / -Z, +1 for right / +Z)
  const buildLeg = (side: -1 | 1) => {
    const hipPivot = new THREE.Group();
    hipPivot.position.set(0, -0.02, side * 0.105);
    pelvisPivot.add(hipPivot);

    const hipJoint = new THREE.Mesh(
      new THREE.SphereGeometry(0.06, 12, 10),
      jointMat,
    );
    hipPivot.add(hipJoint);

    const thigh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.058, 0.28, 6, 12),
      bodyMat,
    );
    thigh.position.set(0, -0.21, 0);
    hipPivot.add(thigh);

    const kneePivot = new THREE.Group();
    kneePivot.position.set(0, -0.42, 0);
    hipPivot.add(kneePivot);

    const kneeJoint = new THREE.Mesh(
      new THREE.SphereGeometry(0.05, 10, 8),
      jointMat,
    );
    kneePivot.add(kneeJoint);

    const shin = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.048, 0.28, 6, 12),
      jointMat,
    );
    shin.position.set(0, -0.205, 0);
    kneePivot.add(shin);

    const foot = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.058, 0.088),
      bodyMat,
    );
    foot.position.set(0.045, -0.431, 0);
    kneePivot.add(foot);

    return { hipPivot, kneePivot };
  };

  const leftLeg = buildLeg(-1);
  const rightLeg = buildLeg(1);

  // Floating name tag sprite
  const labelTex = createLabelTexture(actor.label || 'Actor', actor.color);
  const labelMat = new THREE.SpriteMaterial({
    map: labelTex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const labelSprite = new THREE.Sprite(labelMat);
  labelSprite.scale.set(0.95, 0.24, 1);
  labelSprite.position.set(0, 2.04, 0);
  labelSprite.visible = options?.showLabel !== false;
  labelSprite.renderOrder = 10;
  bodyScaleGroup.add(labelSprite);

  enableShadows(bodyScaleGroup);
  tagEntity(root, actor.id);

  const rig: MannequinRig = {
    root,
    bodyScaleGroup,
    selectionRing,
    ringMat,
    bodyMat,
    jointMat,
    accentMat,
    labelSprite,
    labelText: actor.label || 'Actor',
    accentColor: actor.color || '#22d3ee',
    pelvisPivot,
    spinePivot,
    headPivot,
    leftShoulderPivot: leftArm.shoulderPivot,
    leftElbowPivot: leftArm.elbowPivot,
    rightShoulderPivot: rightArm.shoulderPivot,
    rightElbowPivot: rightArm.elbowPivot,
    leftHipPivot: leftLeg.hipPivot,
    leftKneePivot: leftLeg.kneePivot,
    rightHipPivot: rightLeg.hipPivot,
    rightKneePivot: rightLeg.kneePivot,
  };

  updateMannequinTransform(rig, actor);
  applyActorPose(rig, actor.posePreset, actor.poseJoints);

  return rig;
}

/**
 * Updates transform, height/scale, visibility, color, and selection state on an existing rig.
 */
export function updateMannequinTransform(
  rig: MannequinRig,
  actor: Stage3DActor,
  options?: { selected?: boolean; showLabel?: boolean },
): void {
  const heightRatio = Math.max(0.5, Math.min(1.6, (actor.height ?? 1.72) / 1.72));
  const uniform = Math.max(0.4, Math.min(2.5, actor.uniformScale ?? 1));
  const [sx, sy, sz] = actor.scale ?? [1, 1, 1];

  rig.bodyScaleGroup.scale.set(
    heightRatio * uniform * sx,
    heightRatio * uniform * sy,
    heightRatio * uniform * sz,
  );

  const [px, py, pz] = actor.position;
  rig.root.position.set(px, py, pz);
  if (actor.rotation) {
    rig.root.rotation.set(actor.rotation[0], actor.rotation[1], actor.rotation[2]);
  } else {
    rig.root.rotation.set(0, actor.rotationY ?? 0, 0);
  }
  rig.root.visible = actor.visible !== false;

  if (options?.selected !== undefined) {
    rig.ringMat.opacity = options.selected ? 0.96 : 0.44;
    rig.selectionRing.scale.setScalar(options.selected ? 1.12 : 1.0);
  }
  if (options?.showLabel !== undefined) {
    rig.labelSprite.visible = options.showLabel;
  }
}
