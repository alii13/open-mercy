/**
 * The rank trophy: a tier medal lands on a lacquered base with a brass name plate, and signing in
 * cuts the player's name into it. three is imported here and in medalStage only, so it loads with
 * the trophy and not with the app.
 */
import * as THREE from 'three'
import { BRUSHED, CHARMS, DOT, applyCharm, buildBadge, disposeBadge, studio, svgFor } from './medalStage.js'

const TOP = -1.2                  // where the medal stands
const FLOOR = TOP - 0.89
const MIDDLE = -0.46              // the trophy's own middle, medal and base together
const FRONT = 0.95 / 2 + 0.035    // the base's front face
const PLATE = { w: 2.0, h: 0.4, px: 1280, py: 256 }
const WIDTH = 3.48, HEIGHT = 4    // the space the trophy needs, in world units
const DISTANCE = 12
const FALL_MS = 620
const CUT_MS = 1200
const TURN = Math.PI * 2
const FONT = "'Black Ops One', 'Chakra Petch', sans-serif"

function block(wTop, wBottom, h, depth, y, mat) {
  const s = new THREE.Shape()
  s.moveTo(-wBottom / 2, 0); s.lineTo(wBottom / 2, 0); s.lineTo(wTop / 2, h); s.lineTo(-wTop / 2, h); s.closePath()
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.03, bevelSegments: 5 })
  g.translate(0, y, -depth / 2)
  const m = new THREE.Mesh(g, mat)
  m.castShadow = m.receiveShadow = true
  return m
}

function soft(stops) {
  const c = document.createElement('canvas'); c.width = c.height = 256
  const g = c.getContext('2d')
  const r = g.createRadialGradient(128, 128, 0, 128, 128, 128)
  stops.forEach(([at, color]) => r.addColorStop(at, color))
  g.fillStyle = r; g.fillRect(0, 0, 256, 256)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/** The brass plate. Its letters are cut into the metal, so they are darker and catch light on their edges. */
function namePlate() {
  const { w, h, px, py } = PLATE
  const [ink, cut] = [0, 1].map(() => {
    const c = document.createElement('canvas'); c.width = px; c.height = py
    const g = c.getContext('2d')
    g.textAlign = 'center'; g.textBaseline = 'middle'
    return g
  })
  const inkMap = new THREE.CanvasTexture(ink.canvas), cutMap = new THREE.CanvasTexture(cut.canvas)
  inkMap.colorSpace = THREE.SRGBColorSpace
  inkMap.anisotropy = cutMap.anisotropy = 8

  const group = new THREE.Group()
  const back = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.03), new THREE.MeshPhysicalMaterial({ color: '#b98a45', metalness: 1, roughness: 0.3 }))
  const face = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.02, h - 0.02), new THREE.MeshPhysicalMaterial({
    map: inkMap, bumpMap: cutMap, bumpScale: 5, metalness: 0.9, roughness: 0.36, emissive: '#ffffff', emissiveMap: inkMap, emissiveIntensity: 0.12,
  }))
  face.position.z = 0.0165
  face.receiveShadow = true
  group.add(back, face)
  for (const side of [-1, 1]) {
    const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 0.022, 24), new THREE.MeshPhysicalMaterial({ color: '#8a6a3a', metalness: 1, roughness: 0.35 }))
    screw.rotation.x = Math.PI / 2
    screw.position.set(side * (w / 2 - 0.1), 0, 0.026)
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.008, 0.006), new THREE.MeshBasicMaterial({ color: '#1c1408' }))
    slot.position.set(screw.position.x, 0, 0.037)
    slot.rotation.z = side * 0.6
    group.add(screw, slot)
  }
  group.position.set(0, TOP - 0.33, FRONT + 0.012)

  // A long name shrinks to fit between the screws; one too long even then is squeezed by fillText.
  const room = px - 300
  let name = '', nameFont = '', nameW = 0, left = 0
  function setName(text) {
    name = text
    let size = 176
    const font = () => `400 ${size}px ${FONT}`
    ink.font = font()
    while (size > 72 && ink.measureText(name).width > room) { size -= 4; ink.font = font() }
    nameFont = font()
    nameW = Math.min(room, ink.measureText(name).width)
    left = (px - nameW) / 2
  }

  /** done: 0 shows the engraver's pencil line, 1 the finished name. Returns the cutter's x, in world units. */
  function draw(done) {
    const wash = ink.createLinearGradient(0, 0, 0, py)
    wash.addColorStop(0, '#ffd894'); wash.addColorStop(1, '#e3b063')
    ink.fillStyle = wash; ink.fillRect(0, 0, px, py)
    cut.fillStyle = '#fff'; cut.fillRect(0, 0, px, py)
    for (let i = 0; i < 260; i++) {
      ink.fillStyle = `rgba(${i % 2 ? '255,232,190' : '70,40,10'},.05)`
      ink.fillRect(0, (i * 97.3) % py, px, 1)
    }
    if (done < 1) {
      ink.save()
      ink.globalAlpha = 1 - done
      ink.font = `400 138px ${FONT}`; ink.lineWidth = 4
      ink.strokeStyle = 'rgba(38,18,2,.92)'
      ink.strokeText('YOUR NAME', px / 2, py / 2 + 8)
      ink.restore()
    }
    if (done > 0) {
      for (const [g, color] of [[ink, '#2a1705'], [cut, '#000']]) {
        g.save()
        g.beginPath(); g.rect(left - 4, 0, (nameW + 8) * done, py); g.clip()
        g.font = nameFont; g.fillStyle = color
        g.fillText(name, px / 2, py / 2 + 8, room)
        g.restore()
      }
    }
    inkMap.needsUpdate = cutMap.needsUpdate = true
    return ((left + nameW * done) / px - 0.5) * w
  }

  return { group, draw, setName, dispose() { inkMap.dispose(); cutMap.dispose() } }
}

function sparkShower(scene) {
  const N = 70
  const bits = Array.from({ length: N }, () => ({ p: new THREE.Vector3(0, 99, 0), v: new THREE.Vector3(), life: 0 }))
  const geo = new THREE.BufferGeometry()
  const pos = new THREE.BufferAttribute(new Float32Array(N * 3).fill(99), 3)
  geo.setAttribute('position', pos)
  const points = new THREE.Points(geo, new THREE.PointsMaterial({ color: '#ffd49a', size: 0.07, map: DOT, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }))
  points.frustumCulled = false
  scene.add(points)
  let next = 0
  return {
    spit(x, y, z, count, power) {
      for (let i = 0; i < count; i++) {
        const b = bits[next++ % N]
        b.p.set(x, y, z)
        b.life = 0.35 + Math.random() * 0.35
        b.v.set((Math.random() - 0.5) * power, Math.random() * power, Math.random() * power * 0.7)
      }
    },
    /** True while any spark is alive. */
    step(dt) {
      let alive = false
      bits.forEach((b, i) => {
        if (b.life > 0) { b.life -= dt; b.v.y -= 7 * dt; b.p.addScaledVector(b.v, dt); alive = true } else b.p.y = 99
        pos.setXYZ(i, b.p.x, b.p.y, b.p.z)
      })
      pos.needsUpdate = true
      return alive
    },
  }
}

export async function createTrophyScene({ canvas, tier, deep, area, reducedMotion = false, onLand, onLost }) {
  const [svg] = await Promise.all([
    svgFor(tier),
    document.fonts.load("400 60px 'Black Ops One'").catch(() => {}),
  ])

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.12
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap

  const scene = new THREE.Scene()
  scene.environment = studio(renderer)
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60)

  const lamp = new THREE.SpotLight(0xffe9cc, 0, 14, 0.42, 0.7, 1.2)
  lamp.position.set(0.6, 6.4, 4.6)
  lamp.target.position.set(0, -0.3, 0)
  lamp.castShadow = true
  lamp.shadow.mapSize.set(1024, 1024)
  lamp.shadow.radius = 6
  lamp.shadow.bias = -0.0006
  const glint = new THREE.DirectionalLight(0xfff6e8, 0)
  scene.add(lamp, lamp.target, glint)

  const lacquer = new THREE.MeshPhysicalMaterial({ color: '#1d1613', metalness: 0.25, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.16 })
  scene.add(block(2.5, 2.62, 0.66, 0.95, TOP - 0.66, lacquer), block(2.9, 2.96, 0.13, 1.25, TOP - 0.85, lacquer))
  const plate = namePlate()
  plate.draw(0)
  scene.add(plate.group)

  const flat = (w, h, stops, z, y, opacity) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, opacity, map: soft(stops) }))
    m.rotation.x = -Math.PI / 2
    m.position.set(0, y, z)
    scene.add(m)
    return m
  }
  const pool = flat(6.4, 4, [[0, 'rgba(255,214,170,.42)'], [0.5, 'rgba(200,140,90,.14)'], [1, 'rgba(0,0,0,0)']], 0.5, FLOOR, 0)
  flat(3.9, 2.1, [[0, 'rgba(0,0,0,.95)'], [0.6, 'rgba(0,0,0,.7)'], [1, 'rgba(0,0,0,0)']], 0.12, FLOOR + 0.002, 1).renderOrder = 1

  const medal = buildBadge(svg)
  applyCharm(medal, CHARMS[tier])
  // This camera stands further back than the badges page's, so every flat face mirrors the same
  // softbox. Deepening the wide faces keeps the metal's own colour; the polished edges stay bright.
  const deepened = new Set()
  medal.traverse((o) => {
    if (!o.isMesh) return
    o.castShadow = o.receiveShadow = true
    if (o.geometry.type !== 'ExtrudeGeometry' || deepened.has(o.material)) return
    deepened.add(o.material)
    o.material.color.multiplyScalar(deep)
  })
  scene.add(medal)
  const sparks = sparkShower(scene)

  // The trophy fills the space the words leave, and nothing is measured per frame.
  let startY = 6
  let resized = true
  function fit() {
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h) return
    const free = area()
    const ppu = Math.max(24, Math.min(free.width / WIDTH, (free.bottom - free.top - 27) / HEIGHT))   // px per world unit
    const middle = (free.top + free.bottom) / 2 - 0.19 * ppu
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.fov = 2 * Math.atan(h / ppu / 2 / DISTANCE) * 180 / Math.PI
    camera.userData.lookY = MIDDLE - (h / 2 - middle) / ppu
    startY = h / ppu / 2 + 2
    camera.updateProjectionMatrix()
    resized = true
  }
  const ro = new ResizeObserver(fit)
  ro.observe(canvas)
  fit()

  let landing = null, landed = false, landedAt = 0, landTimer
  let cutting = null
  let drag = 0, spin = 0, held = false
  // A phone too slow to keep up gets fewer pixels first. If that is not enough, the medal stops
  // swaying and is drawn only while something moves: a finger, a spark, the engraving.
  let slow = 0
  let sway = -0.2
  const costs = []
  function judge(ms) {
    if (slow === 2 || cutting) return
    costs.push(ms)
    if (costs.length < 24) return
    const typical = costs.sort((a, b) => a - b)[12]
    costs.length = 0
    if (typical < 34) return
    slow++
    if (slow === 1) { renderer.setPixelRatio(1); fit() }
    else renderer.shadowMap.autoUpdate = false
  }

  function pose(now, dt) {
    const k = reducedMotion || landed ? 1 : Math.min(1, (now - landing.t0) / FALL_MS)
    const fall = k * k
    if (k >= 1 && !landed) {
      landed = true
      landedAt = now
      if (!reducedMotion) sparks.spit(0, TOP + 0.02, 0.35, 36, 3.2)
      onLand?.()
      landTimer = setTimeout(landing.done, reducedMotion ? 0 : 420)
    }
    const after = landed ? (now - landedAt) / 1000 : 0
    const still = reducedMotion || slow === 2
    const settling = landed && !reducedMotion ? Math.exp(-after * 5) : 0
    if (!held) {
      drag += spin * dt
      spin *= Math.exp(-dt * 2.2)
      drag += (Math.round(drag / TURN) * TURN - drag) * Math.min(1, dt * 1.6)
    }
    if (!still) sway = landed ? -0.12 + Math.sin(after * 0.7) * 0.11 * Math.min(1, after) : -0.12 - (1 - fall) * TURN
    medal.position.y = (1 - fall) * startY - 0.02
    medal.rotation.set(settling * Math.sin(after * 22) * 0.07, sway + drag, 0)
    medal.userData.charmUpdate?.(still ? 2.3 : now / 1000)
    const on = reducedMotion ? 1 : landed ? Math.min(1, after / 0.35 + 0.35) : 0.12
    lamp.intensity = 24 * on
    pool.material.opacity = on
    scene.environmentIntensity = 0.2 + 0.7 * on
    const sweep = still ? 2 : (after % 4.4) / 1.5
    glint.position.set(-6 + 12 * sweep, 5 - 7 * sweep, 4)
    glint.intensity = landed && sweep < 1 ? Math.sin(Math.PI * sweep) * 1.8 : 0
    const shake = landed && !reducedMotion ? Math.exp(-after * 9) * Math.sin(after * 60) * 0.05 : 0
    camera.position.set(0, 0.95 + shake, DISTANCE)
    camera.lookAt(0, camera.userData.lookY + shake, 0)
    return !still || after < 1
  }

  let last = 0
  function frame(now) {
    const ms = now - last
    const dt = Math.min(0.05, ms / 1000)
    last = now
    if (!landing) return
    const turning = held || Math.abs(spin) > 0.02 || Math.abs(drag - Math.round(drag / TURN) * TURN) > 0.002
    const posing = pose(now, dt)
    if (cutting) {
      const k = Math.min(1, (now - cutting.t0) / CUT_MS)
      const x = plate.draw(Math.max(0.001, k))
      if (k < 1) sparks.spit(x, plate.group.position.y + (Math.random() - 0.5) * 0.18, plate.group.position.z + 0.04, 3, 1.9)
      else { cutting.done(); cutting = null; resized = true }
    }
    const alive = sparks.step(dt)
    if (!posing && !turning && !cutting && !alive && !resized) return
    resized = false
    renderer.render(scene, camera)
    if (landed && ms < 400) judge(ms)
  }

  let fromX = 0
  const down = (e) => { held = true; fromX = e.clientX; spin = 0; canvas.setPointerCapture(e.pointerId) }
  const move = (e) => {
    if (!held) return
    const turned = (e.clientX - fromX) * 0.012
    fromX = e.clientX
    drag += turned
    spin = turned * 40
  }
  const up = () => { held = false }
  let ready = false, giveUp
  const lostEarly = new Promise((_, no) => { giveUp = no })
  const lost = (e) => {
    e.preventDefault()
    if (ready) onLost?.()
    else giveUp(new Error('graphics lost'))
  }
  const listeners = [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', up], ['webglcontextlost', lost]]
  listeners.forEach(([type, fn]) => canvas.addEventListener(type, fn))

  function dispose() {
    renderer.setAnimationLoop(null)
    ro.disconnect()
    listeners.forEach(([type, fn]) => canvas.removeEventListener(type, fn))
    plate.dispose()
    disposeBadge(scene)
    scene.environment.dispose()
    lamp.shadow.map?.dispose()
    // The shared textures hold a dispose listener per renderer; firing it lets this one go.
    BRUSHED.dispose(); DOT.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    // Whoever waits for the fall or the engraving goes on without it.
    clearTimeout(landTimer)
    landing?.done()
    cutting?.done()
  }

  // Compiled ahead, so the fall never stutters on its first frames.
  medal.position.y = 0
  camera.position.set(0, 0.95, DISTANCE)
  try {
    await Promise.race([renderer.compileAsync(scene, camera), lostEarly])
  } catch (err) {
    dispose()
    throw err
  }
  ready = true
  renderer.setAnimationLoop(frame)

  return {
    land: () => new Promise((done) => { landing = { t0: performance.now(), done } }),
    engrave: (name) => new Promise((done) => {
      plate.setName(name)
      if (!reducedMotion) { cutting = { t0: performance.now(), done }; return }
      plate.draw(1)
      resized = true
      done()
    }),
    dispose,
  }
}
