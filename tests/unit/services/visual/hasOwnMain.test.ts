import { describe, it, expect } from 'vitest'
import { hasOwnMain } from '@/services/visual/ThreeShaderRenderer'

describe('hasOwnMain', () => {
  it('a mainImage shader has no main of its own (it gets the Shadertoy wrapper)', () => {
    expect(hasOwnMain('void mainImage(out vec4 c, in vec2 p) { c = vec4(1.0); }')).toBe(false)
  })
  it('a raw shader does', () => {
    expect(hasOwnMain('void main() { gl_FragColor = vec4(1.0); }')).toBe(true)
    expect(hasOwnMain('void  main (void) {}')).toBe(true)
  })
  it('a main in a comment doesn’t count', () => {
    expect(hasOwnMain('// void main() {}\nvoid mainImage(out vec4 c, in vec2 p) {}')).toBe(false)
    expect(hasOwnMain('/* void main() */ void mainImage(out vec4 c, in vec2 p) {}')).toBe(false)
  })
})
