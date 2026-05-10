import { AABB, PlayerInput, PlayerState, Vector2 } from './types';
import { PHYSICS, PLAYER_SIZE, TILE_SIZE } from './constants';
import { getLevelSurfaceZones, getMapData } from './map';
import type { LevelAuthoring, SurfaceZoneSpec } from './levelAuthoring';

export interface MovingPlatformSurface extends AABB {
  velocity: Vector2;
}

export function checkCollision(rect1: AABB, rect2: AABB): boolean {
  return (
    rect1.x < rect2.x + rect2.width &&
    rect1.x + rect1.width > rect2.x &&
    rect1.y < rect2.y + rect2.height &&
    rect1.y + rect1.height > rect2.y
  );
}

export function getMapColliders(mapIndex: number = 0, customLayout?: number[][], levelAuthoring?: LevelAuthoring): AABB[] {
  const colliders: AABB[] = [];
  const mapData = getMapData(mapIndex, customLayout, levelAuthoring);
  for (let y = 0; y < mapData.length; y++) {
    for (let x = 0; x < mapData[y].length; x++) {
      if (mapData[y][x] === 1) {
        colliders.push({
          x: x * TILE_SIZE,
          y: y * TILE_SIZE,
          width: TILE_SIZE,
          height: TILE_SIZE,
        });
      }
    }
  }
  return colliders;
}

export function getSpawnPoints(mapIndex: number = 0, customLayout?: number[][], levelAuthoring?: LevelAuthoring): Vector2[] {
  const spawns: Vector2[] = [];
  const mapData = getMapData(mapIndex, customLayout, levelAuthoring);
  for (let y = 0; y < mapData.length; y++) {
    for (let x = 0; x < mapData[y].length; x++) {
      if (mapData[y][x] === 2) {
        spawns.push({ x: x * TILE_SIZE, y: y * TILE_SIZE });
      }
    }
  }
  return spawns;
}

export function getGoalArea(mapIndex: number = 0, customLayout?: number[][], levelAuthoring?: LevelAuthoring): AABB {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const mapData = getMapData(mapIndex, customLayout, levelAuthoring);
  for (let y = 0; y < mapData.length; y++) {
    for (let x = 0; x < mapData[y].length; x++) {
      if (mapData[y][x] === 3) {
        minX = Math.min(minX, x * TILE_SIZE);
        minY = Math.min(minY, y * TILE_SIZE);
        maxX = Math.max(maxX, x * TILE_SIZE + TILE_SIZE);
        maxY = Math.max(maxY, y * TILE_SIZE + TILE_SIZE);
      }
    }
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function getLevelSurfaceZoneSpecs(mapIndex: number = 0, customLayout?: number[][], levelAuthoring?: LevelAuthoring) {
  return getLevelSurfaceZones(mapIndex, customLayout, levelAuthoring);
}

function getSurfaceZoneAtFeet(player: PlayerState, surfaceZones: SurfaceZoneSpec[]) {
  if (!player.isGrounded || surfaceZones.length === 0) {
    return null;
  }

  const feetX = player.position.x + PLAYER_SIZE.width / 2;
  const feetY = player.position.y + PLAYER_SIZE.height + 2;
  return surfaceZones.find((zone) =>
    feetX >= zone.x &&
    feetX <= zone.x + zone.width &&
    feetY >= zone.y &&
    feetY <= zone.y + zone.height,
  ) ?? null;
}

export function simulatePlayer(
  player: PlayerState,
  input: PlayerInput,
  dt: number,
  colliders: AABB[],
  surfaceZones: SurfaceZoneSpec[] = []
) {
  if (player.finished) return;
  if (player.freezeTimer > 0) {
    player.velocity.x = 0;
    player.velocity.y = 0;
    player.dashTimer = 0;
    player.lastJumpInput = input.jump;
    player.lastDashInput = input.dash;
    player.lastAirstrikeInput = input.useAirstrike;
    return;
  }

  const moveSpeed = PHYSICS.MOVE_SPEED * Math.max(0.25, player.moveSpeedMultiplier || 1);
  const acceleration = PHYSICS.ACCELERATION * Math.max(0.25, player.moveSpeedMultiplier || 1);
  const jumpForce = PHYSICS.JUMP_FORCE * Math.max(0.35, player.jumpForceMultiplier || 1);
  const wallJumpForceY = PHYSICS.WALL_JUMP_FORCE_Y * Math.max(0.35, player.jumpForceMultiplier || 1);
  const dashCooldown = PHYSICS.DASH_COOLDOWN * Math.max(0.2, player.dashCooldownMultiplier || 1);

  if (player.weaponType === 'aircraft' && player.aircraftTimer > 0) {
    simulateAircraftPlayer(player, input, dt, colliders);
    return;
  }

  const dashPressed = input.dash && !player.lastDashInput;
  const isAirborne = !player.isGrounded;
  const canGroundDash = player.dashTimer <= 0 && player.isGrounded && player.dashCooldown <= 0;
  const canAirDash = player.dashTimer <= 0 && isAirborne && player.airDashesLeft > 0;

  // Dash logic
  if (dashPressed && (canGroundDash || canAirDash)) {
    const isAirDash = !player.isGrounded;
    player.dashTimer = PHYSICS.DASH_DURATION;
    player.dashCooldown = isAirDash ? 0 : dashCooldown;
    if (isAirDash) {
      player.airDashesLeft = Math.max(0, player.airDashesLeft - 1);
      if (player.airComboPrimed && !player.airComboGranted) {
        player.jumpsLeft = Math.max(player.jumpsLeft, 0) + 1;
        player.airDashesLeft = Math.max(player.airDashesLeft, 0) + 1;
        player.airComboPrimed = false;
        player.airComboGranted = true;
      }
    }
    // Dash in direction of movement or facing
    const dashDir = input.left ? -1 : input.right ? 1 : (player.velocity.x < 0 ? -1 : 1);
    player.velocity.x = dashDir * PHYSICS.DASH_SPEED;
    player.velocity.y = 0; // Cancel vertical velocity
  }

  if (player.dashCooldown > 0) {
    player.dashCooldown -= dt;
  }

  if (player.dashTimer > 0) {
    player.dashTimer -= dt;
    // During dash, ignore gravity and normal movement
    player.position.x += player.velocity.x * dt;
    resolveCollisions(player, colliders, true);
    player.lastDashInput = input.dash;
    return;
  }

  const activeSurfaceZone = getSurfaceZoneAtFeet(player, surfaceZones);
  const accelerationMultiplier = activeSurfaceZone?.accelerationMultiplier ?? 1;
  const frictionMultiplier = activeSurfaceZone?.frictionMultiplier ?? 1;

  // Horizontal movement
  let targetSpeed = 0;
  if (input.left) {
    targetSpeed -= moveSpeed;
    player.facingRight = false;
  }
  if (input.right) {
    targetSpeed += moveSpeed;
    player.facingRight = true;
  }

  if (targetSpeed !== 0) {
    player.velocity.x += Math.sign(targetSpeed) * acceleration * accelerationMultiplier * dt;
    if (Math.abs(player.velocity.x) > moveSpeed) {
      player.velocity.x = Math.sign(player.velocity.x) * moveSpeed;
    }
  } else {
    // Friction
    if (player.velocity.x > 0) {
      player.velocity.x = Math.max(0, player.velocity.x - PHYSICS.FRICTION * frictionMultiplier * dt);
    } else if (player.velocity.x < 0) {
      player.velocity.x = Math.min(0, player.velocity.x + PHYSICS.FRICTION * frictionMultiplier * dt);
    }
  }

  if (player.shootCooldown > 0) {
    player.shootCooldown -= dt;
  }

  // Gravity
  player.velocity.y += PHYSICS.GRAVITY * dt;
  if (player.velocity.y > PHYSICS.MAX_FALL_SPEED) {
    player.velocity.y = PHYSICS.MAX_FALL_SPEED;
  }

  // Wall slide
  if (player.isWallSliding && player.velocity.y > PHYSICS.WALL_SLIDE_SPEED) {
    player.velocity.y = PHYSICS.WALL_SLIDE_SPEED;
  }

  // Jumping
  if (player.isGrounded) {
    player.jumpsLeft = Math.max(0, player.extraJumpCount);
    player.airDashesLeft = 1;
    player.airComboPrimed = false;
    player.airComboGranted = false;
  }

  if (input.jump && !player.lastJumpInput) {
    if (player.debug.unlimitedJump) {
      player.velocity.y = -jumpForce;
      player.isGrounded = false;
      player.isWallSliding = false;
      player.wallDirection = 0;
    } else if (player.isGrounded) {
      player.velocity.y = -jumpForce;
      player.isGrounded = false;
    } else if (player.isWallSliding) {
      // Wall jump
      player.velocity.y = -wallJumpForceY;
      player.velocity.x = -player.wallDirection * PHYSICS.WALL_JUMP_FORCE_X;
      player.isWallSliding = false;
    } else if (player.jumpsLeft > 0) {
      // Double jump
      player.velocity.y = -jumpForce;
      player.jumpsLeft--;
      if (!player.isGrounded && player.jumpsLeft === 0 && !player.airComboGranted) {
        player.airComboPrimed = true;
      }
    }
  }
  player.lastJumpInput = input.jump;
  player.lastDashInput = input.dash;

  // Apply velocity
  player.position.x += player.velocity.x * dt;
  resolveCollisions(player, colliders, true);

  player.position.y += player.velocity.y * dt;
  resolveCollisions(player, colliders, false);
}

function simulateAircraftPlayer(
  player: PlayerState,
  input: PlayerInput,
  dt: number,
  colliders: AABB[]
) {
  player.dashTimer = 0;
  if (player.dashCooldown > 0) {
    player.dashCooldown = Math.max(0, player.dashCooldown - dt);
  }

  if (player.shootCooldown > 0) {
    player.shootCooldown = Math.max(0, player.shootCooldown - dt);
  }

  if (input.left) {
    player.velocity.x -= PHYSICS.AIRCRAFT_HORIZONTAL_THRUST * dt;
    player.facingRight = false;
  }
  if (input.right) {
    player.velocity.x += PHYSICS.AIRCRAFT_HORIZONTAL_THRUST * dt;
    player.facingRight = true;
  }
  if (input.up) {
    player.velocity.y -= PHYSICS.AIRCRAFT_VERTICAL_THRUST * dt;
  }
  if (input.down) {
    player.velocity.y += PHYSICS.AIRCRAFT_VERTICAL_THRUST * dt;
  }

  player.velocity.y += PHYSICS.AIRCRAFT_GRAVITY * dt;

  const horizontalDamping = Math.exp(-PHYSICS.AIRCRAFT_HORIZONTAL_DAMPING * dt);
  const verticalDamping = Math.exp(-PHYSICS.AIRCRAFT_VERTICAL_DAMPING * dt);
  player.velocity.x *= horizontalDamping;
  player.velocity.y *= verticalDamping;

  player.velocity.x = Math.max(
    -PHYSICS.AIRCRAFT_MAX_HORIZONTAL_SPEED,
    Math.min(PHYSICS.AIRCRAFT_MAX_HORIZONTAL_SPEED, player.velocity.x)
  );
  player.velocity.y = Math.max(
    -PHYSICS.AIRCRAFT_MAX_VERTICAL_SPEED,
    Math.min(PHYSICS.AIRCRAFT_MAX_VERTICAL_SPEED, player.velocity.y)
  );

  player.lastJumpInput = input.jump;
  player.lastDashInput = input.dash;
  player.isWallSliding = false;
  player.wallDirection = 0;

  player.position.x += player.velocity.x * dt;
  resolveCollisions(player, colliders, true);

  player.position.y += player.velocity.y * dt;
  resolveCollisions(player, colliders, false);
}

export function applyMovingPlatformSupport(
  player: PlayerState,
  platforms: MovingPlatformSurface[],
  dt: number,
) {
  if (platforms.length === 0 || player.velocity.y < -60) {
    return false;
  }

  const playerLeft = player.position.x + 8;
  const playerRight = player.position.x + PLAYER_SIZE.width - 8;
  const playerBottom = player.position.y + PLAYER_SIZE.height;
  const landingTolerance = Math.max(14, Math.abs(player.velocity.y) * dt + 8);
  let supportedPlatform: MovingPlatformSurface | null = null;
  let bestGap = Infinity;

  for (const platform of platforms) {
    const horizontalOverlap = Math.min(playerRight, platform.x + platform.width) - Math.max(playerLeft, platform.x);
    if (horizontalOverlap <= 0) {
      continue;
    }

    if (player.position.y + PLAYER_SIZE.height * 0.45 > platform.y) {
      continue;
    }

    const topGap = Math.abs(playerBottom - platform.y);
    const verticalReach = Math.max(18, platform.height + landingTolerance);
    if (playerBottom < platform.y - landingTolerance || playerBottom > platform.y + verticalReach) {
      continue;
    }

    if (topGap < bestGap) {
      bestGap = topGap;
      supportedPlatform = platform;
    }
  }

  if (!supportedPlatform) {
    return false;
  }

  player.position.y = supportedPlatform.y - PLAYER_SIZE.height;
  player.position.x += supportedPlatform.velocity.x * dt;
  player.isGrounded = true;
  player.isWallSliding = false;
  player.wallDirection = 0;
  player.velocity.y = Math.min(0, player.velocity.y);
  return true;
}

function resolveCollisions(player: PlayerState, colliders: AABB[], isHorizontal: boolean) {
  const playerAABB: AABB = {
    x: player.position.x,
    y: player.position.y,
    width: PLAYER_SIZE.width,
    height: PLAYER_SIZE.height,
  };

  if (!isHorizontal) {
    player.isGrounded = false;
  }
  player.isWallSliding = false;
  player.wallDirection = 0;

  for (const collider of colliders) {
    if (checkCollision(playerAABB, collider)) {
      if (isHorizontal) {
        if (player.velocity.x > 0) {
          player.position.x = collider.x - playerAABB.width;
          player.isWallSliding = true;
          player.wallDirection = 1;
        } else if (player.velocity.x < 0) {
          player.position.x = collider.x + collider.width;
          player.isWallSliding = true;
          player.wallDirection = -1;
        }
        player.velocity.x = 0;
      } else {
        if (player.velocity.y > 0) {
          player.position.y = collider.y - playerAABB.height;
          player.isGrounded = true;
        } else if (player.velocity.y < 0) {
          player.position.y = collider.y + collider.height;
        }
        player.velocity.y = 0;
      }
      
      // Update AABB for next checks
      playerAABB.x = player.position.x;
      playerAABB.y = player.position.y;
    }
  }
}
