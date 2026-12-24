import * as THREE from 'three';
import { buildCharacterGeometry, kitMaterial, kitProp, restArmAngle, type Detail } from './CharacterKit';

// Stylised street character: sculpted pieces (CharacterKit) merged into one skinned mesh, with a
// procedural walk/run/jump cycle. The bones are plain pivot groups at the joints.

export interface CharacterColors {
  skin: number;
  hair: number;
  hat: number;
  top: number;
  bottoms: number;
  shoes: number;
}

export const DEFAULT_COLORS: CharacterColors = {
  skin: 0xe0b48f,
  hair: 0x4a3426,
  hat: 0xb33a2e, // beanie
  top: 0x4f6b45, // army-green parka
  bottoms: 0x3d4a66, // jeans
  shoes: 0x2a2522,
};

export type HatKind = 'none' | 'beanie' | 'flatcap' | 'bucket' | 'cap';
export type HairKind = 'short' | 'long' | 'mohawk' | 'bald';
export type FaceKind = 'none' | 'beard' | 'moustache' | 'stubble';
export type TopKind = 'parka' | 'leather' | 'tweed' | 'coat' | 'tee' | 'hoodie';
export type BottomsKind = 'jeans' | 'ripped' | 'shorts' | 'trousers' | 'tracksuit';
export type ShoesKind = 'boots' | 'sandals' | 'sneakers' | 'slippers';
export type AccessoryKind = 'none' | 'sunglasses' | 'earring' | 'chain' | 'backpack' | 'dog';

/** Pieces of a character. Every field is optional; NPCs use a few, the creator sets all. */
export interface CharacterOptions {
  hat?: HatKind;
  hairStyle?: HairKind;
  face?: FaceKind;
  top?: TopKind;
  bottomsStyle?: BottomsKind;
  shoesStyle?: ShoesKind;
  accessory?: AccessoryKind;
  /** Carried in the right hand (NPCs). */
  prop?: 'broom' | 'bag';
  /** Body width multiplier (stocky házmester). */
  width?: number;
  /** Overall scale. */
  scale?: number;
  /** 'low' for people in the street (about 5k triangles instead of 30k). */
  detail?: Detail;
}

const HIP_Y = 0.92;
const SHOULDER = new THREE.Vector3(0.195, 0.462, 0.01);
const UPPER_ARM = 0.27;
/** Elbow to the middle of the closed hand. */
const GRIP_Y = -0.35;
/** The arms hang this far out so the sleeves clear the jacket. */
const ARM_OUT = 0.13;

function at<T extends THREE.Object3D>(o: T, x: number, y: number, z: number) { o.position.set(x, y, z); return o; }

/** A limb: pivot group at the joint and a second pivot for the lower part. */
function limb(upperLen: number) {
  const pivot = new THREE.Group(), knee = new THREE.Group();
  knee.position.y = -upperLen;
  pivot.add(knee);
  return { pivot, knee };
}

let bandTex: THREE.Texture | null = null;
function bandTexture() {
  if (bandTex) return bandTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(240,232,210,0.85)';
  g.beginPath(); g.arc(64, 58, 34, 0, Math.PI * 2); g.fill();
  g.fillStyle = 'rgba(40,30,50,0.9)';
  g.beginPath(); g.moveTo(40, 74); g.lineTo(64, 30); g.lineTo(88, 74); g.fill();
  g.fillStyle = 'rgba(240,232,210,0.9)';
  g.font = 'bold 22px system-ui, sans-serif';
  g.textAlign = 'center';
  g.fillText('ZÚZMARA', 64, 116);
  bandTex = new THREE.CanvasTexture(c);
  bandTex.colorSpace = THREE.SRGBColorSpace;
  return bandTex;
}

/** A small dog on a string that trots beside its owner. */
function dog(detail: Detail) {
  const g = new THREE.Group();
  const tail = at(kitProp('dogtail', detail), 0, 0.4, 0.21);
  const legs = [[-0.05, -0.17], [0.05, -0.17], [-0.045, 0.15], [0.045, 0.15]].map(([x, z]) => at(kitProp('dogleg', detail), x, 0.27, z));
  g.add(kitProp('dog', detail), tail, ...legs);
  g.userData.legs = legs;
  g.userData.tail = tail;
  return g;
}

/** The band print, curved to the chest of the T-shirt. */
let printGeometry: THREE.BufferGeometry | null = null;
function bandPrint() {
  if (!printGeometry) {
    printGeometry = new THREE.PlaneGeometry(0.25, 0.25, 12, 6).rotateY(Math.PI);
    const p = printGeometry.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, -0.158 * (1 - Math.abs(p.getX(i) / 0.215) ** 2.5) ** 0.4);
    printGeometry.computeVertexNormals();
  }
  const m = new THREE.Mesh(printGeometry, new THREE.MeshStandardMaterial({ map: bandTexture(), transparent: true, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 }));
  m.receiveShadow = true;
  return at(m, 0, 0.33, 0);
}

export interface CharacterPose {
  time: number; speed: number;
  /** Height of the body, torso lean and head turn. */
  y: number; lean: number; look: number;
  /** Shoulder swing, distance out from the body, elbow bend. */
  armL: [number, number, number]; armR: [number, number, number];
  /** Hip swing, knee bend. */
  legL: [number, number]; legR: [number, number];
}

export class CharacterModel {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private torso = new THREE.Group();
  private head = new THREE.Group();
  private legL = limb(0.44); private legR = limb(0.44);
  private armL = limb(UPPER_ARM); private armR = limb(UPPER_ARM);
  private mesh: THREE.SkinnedMesh;
  private phase = 0;
  private airBlend = 0;
  private time = 0;
  private pet: THREE.Group | null = null;
  private leash: THREE.Mesh | null = null;
  private carried: THREE.Object3D[] = [];
  private bags = 0;
  private detail: Detail;
  /** Things that hang from a hand and stay upright while the arm swings. */
  private hanging: { arm: 'L' | 'R'; o: THREE.Object3D }[] = [];

  constructor(c: CharacterColors = DEFAULT_COLORS, opts: CharacterOptions = {}) {
    this.detail = opts.detail ?? 'high';
    this.root.add(this.body);
    this.body.scale.set((opts.width ?? 1) * (opts.scale ?? 1), opts.scale ?? 1, (opts.width ?? 1) * (opts.scale ?? 1));

    // Joints. The model's right hand is +x (it faces −z).
    this.torso.position.y = HIP_Y;
    this.head.position.y = 0.6;
    const shoulderL = new THREE.Group(), shoulderR = new THREE.Group();
    shoulderL.position.set(-SHOULDER.x, SHOULDER.y, SHOULDER.z);
    shoulderR.position.copy(SHOULDER);
    shoulderL.rotation.z = -ARM_OUT;
    shoulderR.rotation.z = ARM_OUT;
    shoulderL.add(this.armL.pivot);
    shoulderR.add(this.armR.pivot);
    this.torso.add(this.head, shoulderL, shoulderR);
    this.legL.pivot.position.set(-0.1, HIP_Y, 0);
    this.legR.pivot.position.set(0.1, HIP_Y, 0);
    const hips = new THREE.Group();
    this.body.add(hips, this.torso, this.legL.pivot, this.legR.pivot);

    // Bind in the sculpted rest pose, relative to the body.
    this.armL.pivot.rotation.z = -(restArmAngle() - ARM_OUT);
    this.armR.pivot.rotation.z = restArmAngle() - ARM_OUT;
    const bones = [hips, this.torso, this.head, this.armR.pivot, this.armR.knee, this.armL.pivot, this.armL.knee,
      this.legR.pivot, this.legR.knee, this.legL.pivot, this.legL.knee];
    this.body.updateMatrixWorld(true);
    const inv = this.body.matrixWorld.clone().invert();
    const inverses = bones.map((b) => inv.clone().multiply(b.matrixWorld).invert());
    this.mesh = new THREE.SkinnedMesh(this.geometry(c, opts), kitMaterial);
    this.mesh.bind(new THREE.Skeleton(bones as unknown as THREE.Bone[], inverses), new THREE.Matrix4());
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.35);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.body.add(this.mesh);

    if ((opts.top ?? 'parka') === 'tee') this.torso.add(bandPrint());
    if (opts.prop === 'broom') {
      const b = at(kitProp('broom', this.detail), 0, GRIP_Y, -0.02);
      this.armR.knee.add(b);
      this.hanging.push({ arm: 'R', o: b });
    }
    if (opts.prop === 'bag') {
      const b = at(kitProp('paperbag', this.detail), 0, GRIP_Y, 0);
      this.armR.knee.add(b);
      this.hanging.push({ arm: 'R', o: b });
    }
    if (opts.accessory === 'dog') {
      this.pet = dog(this.detail);
      this.pet.position.set(-0.75, 0, -0.35);
      this.leash = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1, 5).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0xd8d2c4, roughness: 0.9 }));
      this.root.add(this.pet, this.leash);
    }
    this.animate(0, 0, false, false, 0);
  }

  /** Picks the kit pieces for a look and merges them. */
  private geometry(c: CharacterColors, opts: CharacterOptions) {
    const top = opts.top ?? 'parka', acc = opts.accessory ?? 'none', hair = opts.hairStyle ?? 'short', face = opts.face ?? 'none';
    const hat = opts.hat ?? (opts.hairStyle ? 'none' : 'beanie');
    const parts: string[] = [top, opts.bottomsStyle ?? 'jeans', opts.shoesStyle ?? 'sneakers', 'head', 'hands'];
    // Under a hat only the hair below its edge shows; a mohawk is tucked in.
    if (hair === 'short' || hair === 'long') parts.push(hat === 'none' ? hair : `${hair}_hat`);
    if (hair === 'mohawk' && hat === 'none') parts.push('mohawk');
    if (hat !== 'none') parts.push(hat);
    if (face === 'beard' || face === 'moustache') parts.push(face);
    if (acc === 'sunglasses' || acc === 'earring' || acc === 'chain' || acc === 'backpack') parts.push(acc);
    return buildCharacterGeometry(parts, c, this.detail, {
      shaved: hair === 'mohawk' ? 1 : 0,
      stubble: face === 'stubble' ? 0.85 : face === 'beard' ? 1 : 0,
    });
  }

  /** Frees the merged geometry (people who walk out of sight). */
  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.skeleton.dispose();
  }

  /**
   * speed: horizontal m/s. running: sprinting (more lean, bigger stride).
   * airborne: off the ground. vy: vertical velocity, to pick a rising or falling pose.
   */
  animate(dt: number, speed: number, running: boolean, airborne: boolean, vy: number, pose: 'normal' | 'ride' | 'fallen' | 'pee' | 'warm' = 'normal') {
    this.pose(dt, speed, running, airborne, vy, pose);
    this.settle(dt, speed);
  }

  private pose(dt: number, speed: number, running: boolean, airborne: boolean, vy: number, pose: 'normal' | 'ride' | 'fallen' | 'pee' | 'warm') {
    if (pose === 'pee') return this.pee(dt);
    if (pose === 'warm') return this.warm(dt);
    this.time += dt;
    this.body.rotation.z = 0;
    this.body.position.x = 0;
    if (pose === 'ride') return this.ride(dt, speed);
    if (pose === 'fallen') return this.fallen();
    // Stride length grows with speed, so the cycle rate stays believable.
    const stride = running ? 1.7 : 1.25;
    this.phase += (speed / stride) * Math.PI * dt;
    const move = Math.min(1, speed / 2.5);
    this.airBlend = THREE.MathUtils.lerp(this.airBlend, airborne ? 1 : 0, 1 - Math.exp(-14 * dt));
    const a = this.airBlend;

    const s = Math.sin(this.phase);
    const swing = (running ? 0.85 : 0.55) * move;
    const lean = (running ? 0.22 : 0.06) * move;

    // Legs: positive x swings a limb forward (the model faces -z). Thigh swings,
    // knee bends backward on the back-swing; in the air one knee tucks up.
    const legL = s * swing, legR = -s * swing;
    this.legL.pivot.rotation.x = THREE.MathUtils.lerp(legL, 0.9, a);
    this.legR.pivot.rotation.x = THREE.MathUtils.lerp(legR, 0.2, a);
    this.legL.knee.rotation.x = THREE.MathUtils.lerp(-Math.max(0, -Math.cos(this.phase)) * swing * 1.3, -1.3, a);
    this.legR.knee.rotation.x = THREE.MathUtils.lerp(-Math.max(0, Math.cos(this.phase)) * swing * 1.3, -0.5, a);

    // Arms counter-swing; elbows bend more when running. In the air they go up and out.
    const armUp = vy > 0 ? 2.2 : 1.6;
    this.armL.pivot.rotation.x = THREE.MathUtils.lerp(-legL * 0.9, armUp, a);
    this.armR.pivot.rotation.x = THREE.MathUtils.lerp(-legR * 0.9, armUp, a);
    this.armL.pivot.rotation.z = THREE.MathUtils.lerp(-0.06, -0.5, a);
    this.armR.pivot.rotation.z = THREE.MathUtils.lerp(0.06, 0.5, a);
    const elbow = running ? 1.2 * move : 0.25 + 0.2 * move;
    this.armL.knee.rotation.x = this.armR.knee.rotation.x = THREE.MathUtils.lerp(elbow, 0.3, a);

    // A hand with a bag swings less, stays straighter and is held away from the leg.
    for (const [arm, side, n] of [[this.armR, 1, 1], [this.armL, -1, 2]] as const) {
      if (this.bags < n) continue;
      arm.pivot.rotation.x *= THREE.MathUtils.lerp(0.4, 1, a);
      arm.knee.rotation.x *= 0.45;
      arm.pivot.rotation.z += side * 0.12 * (1 - a);
    }

    // Body: bob twice per cycle, lean forward with speed, idle breathing.
    const bob = Math.abs(Math.cos(this.phase)) * 0.05 * move * (1 - a);
    const breathe = Math.sin(this.time * 2.2) * 0.008 * (1 - move);
    this.body.position.y = bob;
    this.torso.rotation.x = -lean - breathe * 2;
    this.torso.rotation.y = s * 0.08 * move;
    this.head.rotation.x = lean * 0.6;
    this.head.rotation.y = -s * 0.06 * move;
  }

  /** Sets the joints directly (the crowd has its own poses). Angles as in `animate`. */
  setPose(p: CharacterPose) {
    this.time = p.time;
    this.body.position.y = p.y;
    this.torso.rotation.set(p.lean, 0, 0);
    this.head.rotation.set(0, p.look, 0);
    for (const [arm, a, side] of [[this.armL, p.armL, -1], [this.armR, p.armR, 1]] as const) {
      arm.pivot.rotation.set(a[0], 0, side * a[1]);
      arm.knee.rotation.x = a[2];
    }
    for (const [leg, a] of [[this.legL, p.legL], [this.legR, p.legR]] as const) {
      leg.pivot.rotation.x = a[0];
      leg.knee.rotation.x = a[1];
    }
    this.settle(0, p.speed);
  }

  /** Puts something in the right hand; `upright` keeps it vertical. */
  giveRight(o: THREE.Object3D, upright: boolean) {
    this.armR.knee.add(o);
    if (upright) this.hanging.push({ arm: 'R', o });
  }

  set shadows(on: boolean) { this.mesh.castShadow = on; }

  /** Warming the hands over the fire barrel (M13), swaying a little. */
  private warm(dt: number) {
    this.pose(dt, 0, false, false, 0, 'normal');
    const t = this.time;
    this.armL.pivot.rotation.x = 1.0 + Math.sin(t * 1.3) * 0.08;
    this.armR.pivot.rotation.x = 1.0 + Math.sin(t * 1.3 + 1) * 0.08;
    this.armL.pivot.rotation.z = 0.25;
    this.armR.pivot.rotation.z = -0.25;
    this.armL.knee.rotation.x = this.armR.knee.rotation.x = 0.7;
    this.body.rotation.z = Math.sin(t * 0.9) * 0.05;
  }

  /** Standing at a wall (tipsy): hands to the front, leaning back a little, head up. */
  private pee(dt: number) {
    this.pose(dt, 0, false, false, 0, 'normal');
    const sway = Math.sin(this.time * 1.7) * 0.04;
    this.armL.pivot.rotation.x = this.armR.pivot.rotation.x = 0.5;
    this.armL.pivot.rotation.z = 0.32;
    this.armR.pivot.rotation.z = -0.32;
    this.armL.knee.rotation.x = this.armR.knee.rotation.x = 0.9;
    this.torso.rotation.x = 0.1;
    this.body.rotation.z = sway;
    this.head.rotation.x = -0.3;
  }

  /** Shows 0–3 carried bags: right hand, left hand, then over the shoulder. */
  setBags(n: number) {
    if (this.carried.length === 0 && n > 0) {
      const hold = (arm: 'L' | 'R') => {
        // The bag hangs from its straps: the grip is the pivot.
        const g = at(new THREE.Group(), arm === 'R' ? 0.035 : -0.035, GRIP_Y, 0);
        g.add(at(kitProp('bluebag', this.detail), 0, -0.315, 0));
        (arm === 'R' ? this.armR : this.armL).knee.add(g);
        this.hanging.push({ arm, o: g });
        return g;
      };
      const back = at(kitProp('bluebig', this.detail), -0.04, 0.25, 0.285);
      back.rotation.set(0.12, Math.PI / 2, 0.12);
      this.torso.add(back);
      this.carried = [hold('R'), hold('L'), back];
    }
    this.bags = n;
    this.carried.forEach((b, i) => { b.visible = i < n; });
  }

  /** After posing: hanging things turn upright and the pet follows. */
  private settle(dt: number, speed: number) {
    for (const { arm, o } of this.hanging) {
      const a = arm === 'R' ? this.armR : this.armL, side = arm === 'R' ? 1 : -1;
      o.rotation.x = -(a.pivot.rotation.x + a.knee.rotation.x + this.torso.rotation.x) * 0.9;
      o.rotation.z = -(a.pivot.rotation.z + side * ARM_OUT);
    }
    this.animatePet(dt, speed);
  }

  private animatePet(dt: number, speed: number) {
    const pet = this.pet;
    if (!pet) return;
    void dt;
    const t = this.time * (4 + speed * 3);
    const legs = pet.userData.legs as THREE.Mesh[];
    legs.forEach((l, i) => { l.rotation.x = speed > 0.2 ? Math.sin(t + (i % 2 ? Math.PI : 0) + (i > 1 ? Math.PI / 2 : 0)) * 0.6 : 0; });
    (pet.userData.tail as THREE.Mesh).rotation.z = Math.sin(this.time * 9) * 0.5;
    pet.position.y = speed > 0.2 ? Math.abs(Math.sin(t)) * 0.03 : 0;
    // The string runs from the left hand to the collar.
    this.root.updateWorldMatrix(true, true);
    const from = this.root.worldToLocal(this.armL.knee.localToWorld(new THREE.Vector3(0, GRIP_Y, 0)));
    const to = pet.position.clone().add(new THREE.Vector3(0, 0.47, -0.22)).sub(from);
    this.leash!.position.copy(from);
    this.leash!.scale.set(1, to.length(), 1);
    this.leash!.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.normalize());
  }

  /** On a bike: seated, leaning on the handlebar, pedalling. */
  private ride(dt: number, speed: number) {
    this.phase += speed * 1.1 * dt;
    const p = this.phase;
    this.body.position.y = 0.08;
    this.torso.rotation.x = -0.45;
    this.torso.rotation.y = 0;
    this.head.rotation.x = 0.35;
    for (const [leg, off] of [[this.legL, 0], [this.legR, Math.PI]] as const) {
      leg.pivot.rotation.x = 1.15 + Math.sin(p + off) * 0.35;
      leg.knee.rotation.x = -1.35 + Math.cos(p + off) * 0.35;
    }
    for (const arm of [this.armL, this.armR]) {
      arm.pivot.rotation.x = 1.05;
      arm.knee.rotation.x = 0.35;
    }
    this.armL.pivot.rotation.z = -0.1;
    this.armR.pivot.rotation.z = 0.1;
  }

  /** Thrown off the bike: lying on the side. */
  private fallen() {
    this.body.rotation.z = 1.4;
    this.body.position.y = 0.25;
    this.body.position.x = 0.6;
    this.torso.rotation.set(0, 0, 0);
    this.legL.pivot.rotation.x = 0.3;
    this.legR.pivot.rotation.x = -0.2;
    this.legL.knee.rotation.x = -0.4;
    this.legR.knee.rotation.x = -0.2;
    this.armL.pivot.rotation.x = 1.4;
    this.armR.pivot.rotation.x = 0.4;
  }
}
