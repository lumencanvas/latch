// The entry of three_classes.js: three.js's own maths and the classes whose methods a script's
// scene objects have, bundled for three.js (three.rs) to run in QuickJS. A runtime takes it when
// its first three object arrives. tests/unit/native/bundles.test.ts builds the bundle
// (`npm run native:bundles`) and fails while the one checked in is out of date.
import { Object3D } from 'three/src/core/Object3D.js'
import { OrthographicCamera } from 'three/src/cameras/OrthographicCamera.js'
import { PerspectiveCamera } from 'three/src/cameras/PerspectiveCamera.js'
import { Color } from 'three/src/math/Color.js'
import { Euler } from 'three/src/math/Euler.js'
import { Matrix4 } from 'three/src/math/Matrix4.js'
import { Quaternion } from 'three/src/math/Quaternion.js'
import { Vector3 } from 'three/src/math/Vector3.js'

const classes = { Color, Euler, Matrix4, Object3D, OrthographicCamera, PerspectiveCamera, Quaternion, Vector3 }
// A bundler may rename a class; a value out of the runtime goes by its class's name.
for (const [name, c] of Object.entries(classes)) Object.defineProperty(c, 'name', { value: name, configurable: true })

globalThis.__latchThreeClasses = classes
