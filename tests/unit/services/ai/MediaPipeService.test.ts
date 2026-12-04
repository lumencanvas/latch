/**
 * Tests for MediaPipe Service helper functions
 *
 * Tests gesture recognition, face mesh helpers, and data extraction
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import * as THREE from 'three'
import {
  mediaPipeService,
  pickAudioChunk,
  extractFingerTips,
  recognizeGesture,
  extractHeadRotation,
  calculateFaceBox,
  extractBlendshapeValues,
  type Point3D,
} from '@/services/ai/MediaPipeService'

const DEG = Math.PI / 180

// Helper to create a Point3D
const point = (x: number, y: number, z: number = 0): Point3D => ({ x, y, z })

describe('MediaPipeService - extractFingerTips', () => {
  it('should return null for all tips when landmarks too short', () => {
    const result = extractFingerTips([point(0, 0), point(1, 1)])

    expect(result.thumb).toBeNull()
    expect(result.index).toBeNull()
    expect(result.middle).toBeNull()
    expect(result.ring).toBeNull()
    expect(result.pinky).toBeNull()
  })

  it('should extract finger tips from 21 landmarks', () => {
    // Create mock landmarks with 21 points
    const landmarks: Point3D[] = Array(21).fill(null).map((_, i) => point(i * 0.1, i * 0.05, 0))

    // Set specific values for finger tips
    landmarks[4] = point(0.1, 0.2, 0.01)  // Thumb tip (index 4)
    landmarks[8] = point(0.3, 0.4, 0.02)  // Index tip (index 8)
    landmarks[12] = point(0.5, 0.6, 0.03) // Middle tip (index 12)
    landmarks[16] = point(0.7, 0.8, 0.04) // Ring tip (index 16)
    landmarks[20] = point(0.9, 1.0, 0.05) // Pinky tip (index 20)

    const result = extractFingerTips(landmarks)

    expect(result.thumb).toEqual({ x: 0.1, y: 0.2, z: 0.01 })
    expect(result.index).toEqual({ x: 0.3, y: 0.4, z: 0.02 })
    expect(result.middle).toEqual({ x: 0.5, y: 0.6, z: 0.03 })
    expect(result.ring).toEqual({ x: 0.7, y: 0.8, z: 0.04 })
    expect(result.pinky).toEqual({ x: 0.9, y: 1.0, z: 0.05 })
  })
})

describe('MediaPipeService - recognizeGesture', () => {
  // Create a base hand with all fingers closed
  const createBaseHand = (): Point3D[] => {
    const landmarks: Point3D[] = []

    // Wrist at center
    landmarks[0] = point(0.5, 0.5, 0)

    // Thumb (indices 1-4)
    landmarks[1] = point(0.55, 0.5, 0)
    landmarks[2] = point(0.6, 0.5, 0)
    landmarks[3] = point(0.65, 0.5, 0)
    landmarks[4] = point(0.7, 0.5, 0)  // Thumb tip

    // Index (indices 5-8)
    landmarks[5] = point(0.55, 0.45, 0)  // MCP
    landmarks[6] = point(0.55, 0.5, 0)
    landmarks[7] = point(0.55, 0.52, 0)
    landmarks[8] = point(0.55, 0.55, 0)  // Index tip (below MCP = curled)

    // Middle (indices 9-12)
    landmarks[9] = point(0.5, 0.45, 0)   // MCP
    landmarks[10] = point(0.5, 0.5, 0)
    landmarks[11] = point(0.5, 0.52, 0)
    landmarks[12] = point(0.5, 0.55, 0)  // Middle tip (below MCP = curled)

    // Ring (indices 13-16)
    landmarks[13] = point(0.45, 0.45, 0)  // MCP
    landmarks[14] = point(0.45, 0.5, 0)
    landmarks[15] = point(0.45, 0.52, 0)
    landmarks[16] = point(0.45, 0.55, 0)  // Ring tip (below MCP = curled)

    // Pinky (indices 17-20)
    landmarks[17] = point(0.4, 0.45, 0)   // MCP
    landmarks[18] = point(0.4, 0.5, 0)
    landmarks[19] = point(0.4, 0.52, 0)
    landmarks[20] = point(0.4, 0.55, 0)   // Pinky tip (below MCP = curled)

    return landmarks
  }

  it('should return unknown for too few landmarks', () => {
    expect(recognizeGesture([point(0, 0)])).toBe('unknown')
    expect(recognizeGesture([])).toBe('unknown')
  })

  it('should recognize closed fist', () => {
    const hand = createBaseHand()
    // All fingers already curled in base hand
    const result = recognizeGesture(hand)
    expect(result).toBe('closed')
  })

  it('should recognize open hand', () => {
    const hand = createBaseHand()
    // Extend all fingers (tips above MCPs)
    hand[8] = point(0.55, 0.3, 0)   // Index extended
    hand[12] = point(0.5, 0.3, 0)   // Middle extended
    hand[16] = point(0.45, 0.3, 0)  // Ring extended
    hand[20] = point(0.4, 0.3, 0)   // Pinky extended

    const result = recognizeGesture(hand)
    expect(result).toBe('open')
  })

  it('should recognize pointing gesture', () => {
    const hand = createBaseHand()
    // Only index extended
    hand[8] = point(0.55, 0.3, 0)  // Index extended (tip above MCP)

    const result = recognizeGesture(hand)
    expect(result).toBe('pointing')
  })

  it('should recognize peace sign', () => {
    const hand = createBaseHand()
    // Index and middle extended
    hand[8] = point(0.55, 0.3, 0)   // Index extended
    hand[12] = point(0.5, 0.3, 0)   // Middle extended

    const result = recognizeGesture(hand)
    expect(result).toBe('peace')
  })

  it('should recognize pinch gesture', () => {
    const hand = createBaseHand()
    // Thumb and index very close together
    hand[4] = point(0.5, 0.4, 0)   // Thumb tip
    hand[8] = point(0.5, 0.4, 0)   // Index tip (same position = pinch)

    const result = recognizeGesture(hand)
    expect(result).toBe('pinch')
  })

  it('should recognize thumbs up', () => {
    const hand = createBaseHand()
    // Wrist at center, thumb extended up
    hand[0] = point(0.5, 0.5, 0)   // Wrist
    hand[4] = point(0.5, 0.3, 0)   // Thumb tip well above wrist
    // All other fingers remain curled (below their MCPs)

    const result = recognizeGesture(hand)
    expect(result).toBe('thumbs_up')
  })

  it('should recognize thumbs down', () => {
    const hand = createBaseHand()
    // Wrist at center, thumb extended down
    hand[0] = point(0.5, 0.5, 0)   // Wrist
    hand[4] = point(0.5, 0.7, 0)   // Thumb tip well below wrist
    // All other fingers remain curled

    const result = recognizeGesture(hand)
    expect(result).toBe('thumbs_down')
  })
})

describe('MediaPipeService - extractHeadRotation', () => {
  // MediaPipe's facial transformation matrix: 4×4, column-major (THREE.Matrix4.elements is too), with
  // the face's place in the camera frame as its translation.
  const faceMatrix = (pitch: number, yaw: number, roll: number) =>
    new THREE.Matrix4()
      .makeRotationFromEuler(new THREE.Euler(pitch * DEG, yaw * DEG, roll * DEG, 'YXZ'))
      .setPosition(1.2, -4.3, -23.1).elements

  it('returns zeros for anything that is not a finite 4×4 matrix', () => {
    expect(extractHeadRotation(new Float32Array([1, 2, 3]))).toEqual({ pitch: 0, yaw: 0, roll: 0 })
    expect(extractHeadRotation(faceMatrix(10, 20, 0).map((v, i) => (i === 9 ? NaN : v)))).toEqual({ pitch: 0, yaw: 0, roll: 0 })
  })

  it('reads the angles back from a column-major matrix, the translation ignored', () => {
    for (const [p, y, r] of [[0, 0, 0], [12, 0, 0], [0, -25, 0], [0, 0, 8], [-15, 30, -6]]) {
      const got = extractHeadRotation(faceMatrix(p, y, r))
      expect(got.pitch).toBeCloseTo(p, 4)
      expect(got.yaw).toBeCloseTo(y, 4)
      expect(got.roll).toBeCloseTo(r, 4)
    }
  })

  it('reads a matrix MediaPipe gave for a face looking a little down (rounded)', () => {
    const got = extractHeadRotation([1, 0.015, -0.017, 0, -0.012, 0.982, 0.188, 0, 0.02, -0.188, 0.982, 0, 1.242, -4.3, -23.119, 1])
    expect(got.pitch).toBeCloseTo(10.84, 1)
    expect(got.yaw).toBeCloseTo(1.17, 1)
    expect(got.roll).toBeCloseTo(0.88, 1)
  })
})

describe('MediaPipeService - results in the shapes tasks-vision and tasks-audio give them', () => {
  type Internals = { faceLandmarker: unknown; audioClassifier: unknown }
  const internals = mediaPipeService as unknown as Internals
  afterEach(() => {
    internals.faceLandmarker = null
    internals.audioClassifier = null
  })

  it("passes on each face's matrix data, so its head rotation is real, not NaN", async () => {
    const data = [1, 0.015, -0.017, 0, -0.012, 0.982, 0.188, 0, 0.02, -0.188, 0.982, 0, 1.242, -4.3, -23.119, 1]
    internals.faceLandmarker = {
      detectForVideo: () => ({ faceLandmarks: [[point(0.5, 0.5)]], faceBlendshapes: [], facialTransformationMatrixes: [{ rows: 4, columns: 4, data }] }),
    }
    const face = await mediaPipeService.detectFace({ readyState: 4 } as HTMLVideoElement, 1000)
    expect(face!.transformationMatrixes).toHaveLength(1)
    expect(extractHeadRotation(face!.transformationMatrixes[0]).pitch).toBeCloseTo(10.84, 1)
  })

  it('classifies audio at its own sample rate and reports the first chunk with categories', async () => {
    const classify = vi.fn(() => [
      { classifications: [{ categories: [{ categoryName: 'Speech', score: 0.9, index: 0, displayName: '' }], headIndex: 0, headName: '' }], timestampMs: 0 },
      { classifications: [{ categories: [], headIndex: 0, headName: '' }], timestampMs: 975 },
    ])
    internals.audioClassifier = { classify }
    const buffer = new Float32Array(16000)
    const result = await mediaPipeService.classifyAudio(buffer, 16000)
    expect(classify).toHaveBeenCalledWith(buffer, 16000)
    expect(result).toEqual({ categories: [{ categoryName: 'Speech', score: 0.9 }], timestampMs: 0 })
  })

  it('reports nothing when no chunk has categories', () => {
    expect(pickAudioChunk([{ classifications: [{ categories: [] }] }])).toBeNull()
    expect(pickAudioChunk([])).toBeNull()
  })
})

describe('MediaPipeService - calculateFaceBox', () => {
  it('should return zero box for empty landmarks', () => {
    const result = calculateFaceBox([])

    expect(result.x).toBe(0)
    expect(result.y).toBe(0)
    expect(result.width).toBe(0)
    expect(result.height).toBe(0)
  })

  it('should calculate bounding box from landmarks', () => {
    const landmarks: Point3D[] = [
      point(0.2, 0.3, 0),
      point(0.8, 0.3, 0),
      point(0.5, 0.1, 0),
      point(0.5, 0.9, 0),
    ]

    const result = calculateFaceBox(landmarks)

    expect(result.x).toBeCloseTo(0.2, 5)
    expect(result.y).toBeCloseTo(0.1, 5)
    expect(result.width).toBeCloseTo(0.6, 5)  // 0.8 - 0.2
    expect(result.height).toBeCloseTo(0.8, 5) // 0.9 - 0.1
  })

  it('should handle single point', () => {
    const result = calculateFaceBox([point(0.5, 0.5, 0)])

    expect(result.x).toBe(0.5)
    expect(result.y).toBe(0.5)
    expect(result.width).toBe(0)
    expect(result.height).toBe(0)
  })

  it('should correctly find min/max across many points', () => {
    const landmarks: Point3D[] = Array(100).fill(null).map((_, i) => {
      const angle = (i / 100) * Math.PI * 2
      return point(
        0.5 + Math.cos(angle) * 0.2,
        0.5 + Math.sin(angle) * 0.3,
        0
      )
    })

    const result = calculateFaceBox(landmarks)

    expect(result.x).toBeCloseTo(0.3, 1)     // 0.5 - 0.2
    expect(result.y).toBeCloseTo(0.2, 1)     // 0.5 - 0.3
    expect(result.width).toBeCloseTo(0.4, 1)  // 0.2 * 2
    expect(result.height).toBeCloseTo(0.6, 1) // 0.3 * 2
  })
})

describe('MediaPipeService - extractBlendshapeValues', () => {
  it('should convert blendshapes array to record', () => {
    const blendshapes = [
      { categoryName: 'mouthSmile', score: 0.8 },
      { categoryName: 'eyeBlinkLeft', score: 0.2 },
      { categoryName: 'eyeBlinkRight', score: 0.1 },
    ]

    const result = extractBlendshapeValues(blendshapes)

    expect(result.mouthSmile).toBe(0.8)
    expect(result.eyeBlinkLeft).toBe(0.2)
    expect(result.eyeBlinkRight).toBe(0.1)
  })

  it('should return empty record for empty array', () => {
    const result = extractBlendshapeValues([])
    expect(Object.keys(result)).toHaveLength(0)
  })

  it('should handle many blendshapes', () => {
    const blendshapes = Array(52).fill(null).map((_, i) => ({
      categoryName: `blendshape_${i}`,
      score: i / 52,
    }))

    const result = extractBlendshapeValues(blendshapes)

    expect(Object.keys(result)).toHaveLength(52)
    expect(result.blendshape_0).toBe(0)
    expect(result.blendshape_51).toBeCloseTo(51/52, 5)
  })
})

describe('MediaPipeService - gesture recognition edge cases', () => {
  it('should handle exactly 21 landmarks', () => {
    const landmarks = Array(21).fill(null).map(() => point(0.5, 0.5, 0))
    const result = recognizeGesture(landmarks)
    // With all points at same location, should return something (likely unknown)
    expect(['open', 'closed', 'pointing', 'peace', 'thumbs_up', 'thumbs_down', 'pinch', 'unknown']).toContain(result)
  })

  it('should handle landmarks with z values', () => {
    const landmarks = Array(21).fill(null).map((_, i) => point(i * 0.05, i * 0.05, i * 0.01))
    const result = recognizeGesture(landmarks)
    // Should not crash with z values
    expect(typeof result).toBe('string')
  })

  it('should handle negative coordinates', () => {
    const landmarks = Array(21).fill(null).map((_, i) => point(i * 0.1 - 1, i * 0.1 - 1, 0))
    const result = recognizeGesture(landmarks)
    // Should not crash with negative values
    expect(typeof result).toBe('string')
  })
})

// ============================================================================
// Audio Classification Tests
// ============================================================================

describe('MediaPipeService - Audio Classification Categories', () => {
  // Speech categories from YAMNet that should be detected as "speech"
  const SPEECH_CATEGORIES = [
    'Speech', 'Male speech, man speaking', 'Female speech, woman speaking',
    'Child speech, kid speaking', 'Conversation', 'Narration, monologue',
    'Speech synthesizer', 'Shout', 'Yell', 'Screaming', 'Whispering',
    'Laughter', 'Crying, sobbing', 'Sigh', 'Singing', 'Humming',
    'Groan', 'Grunt', 'Whistling', 'Breathing', 'Cough', 'Sneeze',
    'Gasp', 'Sniff', 'Throat clearing'
  ]

  // Music categories from YAMNet that should be detected as "music"
  const MUSIC_CATEGORIES = [
    'Music', 'Musical instrument', 'Plucked string instrument', 'Guitar',
    'Electric guitar', 'Bass guitar', 'Acoustic guitar', 'Steel guitar, slide guitar',
    'Tapping (guitar technique)', 'Strum', 'Banjo', 'Sitar', 'Mandolin',
    'Zither', 'Ukulele', 'Keyboard (musical)', 'Piano', 'Electric piano',
    'Organ', 'Electronic organ', 'Hammond organ', 'Synthesizer', 'Sampler',
    'Harpsichord', 'Percussion', 'Drum kit', 'Drum machine', 'Drum',
    'Snare drum', 'Rimshot', 'Drum roll', 'Bass drum', 'Timpani',
    'Tabla', 'Cymbal', 'Hi-hat', 'Wood block', 'Tambourine', 'Rattle',
    'Maraca', 'Gong', 'Tubular bells', 'Mallet percussion', 'Xylophone',
    'Glockenspiel', 'Vibraphone', 'Steelpan', 'Orchestra', 'Brass instrument',
    'French horn', 'Trumpet', 'Trombone', 'Bowed string instrument', 'Violin, fiddle',
    'Cello', 'Double bass', 'Wind instrument', 'Flute', 'Saxophone',
    'Clarinet', 'Harp', 'Bell', 'Church bell', 'Jingle bell', 'Bicycle bell',
    'Tuning fork', 'Chime', 'Wind chime', 'Change ringing (campanology)',
    'Harmonica', 'Accordion', 'Bagpipes', 'Didgeridoo', 'Theremin',
    'Electronic music', 'Dubstep', 'Disco', 'Funk', 'Hip hop music',
    'House music', 'Techno', 'Pop music', 'Rock music', 'Heavy metal',
    'Punk rock', 'Grunge', 'Progressive rock', 'Rock and roll', 'Reggae',
    'Country', 'Blues', 'Folk music', 'Middle Eastern music', 'Jazz',
    'Soul music', 'Classical music', 'Opera', 'Choir', 'A capella'
  ]

  describe('Speech Detection', () => {
    it('should detect speech categories correctly', () => {
      const speechTestCases = [
        'Speech',
        'Male speech, man speaking',
        'Female speech, woman speaking',
        'Conversation',
        'Singing',
        'Laughter',
      ]

      for (const category of speechTestCases) {
        const isSpeech = SPEECH_CATEGORIES.some(
          (sc) => category.toLowerCase().includes(sc.toLowerCase()) ||
                  sc.toLowerCase().includes(category.toLowerCase())
        )
        expect(isSpeech).toBe(true)
      }
    })

    it('should not detect non-speech as speech', () => {
      const nonSpeechCategories = ['Dog', 'Car', 'Explosion', 'Water']

      for (const category of nonSpeechCategories) {
        const isSpeech = SPEECH_CATEGORIES.some(
          (sc) => category.toLowerCase().includes(sc.toLowerCase()) ||
                  sc.toLowerCase().includes(category.toLowerCase())
        )
        expect(isSpeech).toBe(false)
      }
    })
  })

  describe('Music Detection', () => {
    it('should detect music categories correctly', () => {
      const musicTestCases = [
        'Music',
        'Guitar',
        'Piano',
        'Drum',
        'Jazz',
        'Rock music',
      ]

      for (const category of musicTestCases) {
        const isMusic = MUSIC_CATEGORIES.some(
          (mc) => category.toLowerCase().includes(mc.toLowerCase()) ||
                  mc.toLowerCase().includes(category.toLowerCase())
        )
        expect(isMusic).toBe(true)
      }
    })

    it('should not detect non-music as music', () => {
      // Use categories that don't have substring matches with any music category
      // Note: 'Wind' would match 'Wind instrument' and 'Wind chime', so we use other examples
      const nonMusicCategories = ['Dog', 'Explosion', 'Rain', 'Thunder', 'Siren']

      for (const category of nonMusicCategories) {
        const isMusic = MUSIC_CATEGORIES.some(
          (mc) => category.toLowerCase().includes(mc.toLowerCase()) ||
                  mc.toLowerCase().includes(category.toLowerCase())
        )
        expect(isMusic).toBe(false)
      }
    })
  })
})

describe('MediaPipeService - Audio Classification Result Processing', () => {
  interface AudioCategory {
    categoryName: string
    score: number
  }

  // Helper to simulate processing classification results
  function processClassificationResult(categories: AudioCategory[]): {
    category: string
    confidence: number
    isSpeech: boolean
    isMusic: boolean
  } {
    const SPEECH_CATEGORIES = [
      'Speech', 'Male speech, man speaking', 'Female speech, woman speaking',
      'Conversation', 'Singing', 'Laughter'
    ]

    const MUSIC_CATEGORIES = [
      'Music', 'Guitar', 'Piano', 'Drum', 'Jazz', 'Rock music'
    ]

    if (categories.length === 0) {
      return { category: '', confidence: 0, isSpeech: false, isMusic: false }
    }

    // Sort by score descending
    const sorted = [...categories].sort((a, b) => b.score - a.score)
    const topCategory = sorted[0]

    const isSpeech = sorted.some((cat) =>
      SPEECH_CATEGORIES.some((sc) =>
        cat.categoryName.toLowerCase().includes(sc.toLowerCase())
      )
    )

    const isMusic = sorted.some((cat) =>
      MUSIC_CATEGORIES.some((mc) =>
        cat.categoryName.toLowerCase().includes(mc.toLowerCase())
      )
    )

    return {
      category: topCategory.categoryName,
      confidence: topCategory.score,
      isSpeech,
      isMusic,
    }
  }

  it('should return empty result for empty categories', () => {
    const result = processClassificationResult([])

    expect(result.category).toBe('')
    expect(result.confidence).toBe(0)
    expect(result.isSpeech).toBe(false)
    expect(result.isMusic).toBe(false)
  })

  it('should identify top category correctly', () => {
    const categories: AudioCategory[] = [
      { categoryName: 'Dog', score: 0.3 },
      { categoryName: 'Speech', score: 0.8 },
      { categoryName: 'Music', score: 0.5 },
    ]

    const result = processClassificationResult(categories)

    expect(result.category).toBe('Speech')
    expect(result.confidence).toBe(0.8)
  })

  it('should detect speech in results', () => {
    const categories: AudioCategory[] = [
      { categoryName: 'Male speech, man speaking', score: 0.9 },
      { categoryName: 'Background noise', score: 0.1 },
    ]

    const result = processClassificationResult(categories)

    expect(result.isSpeech).toBe(true)
    expect(result.isMusic).toBe(false)
  })

  it('should detect music in results', () => {
    const categories: AudioCategory[] = [
      { categoryName: 'Piano', score: 0.85 },
      { categoryName: 'Music', score: 0.75 },
    ]

    const result = processClassificationResult(categories)

    expect(result.isSpeech).toBe(false)
    expect(result.isMusic).toBe(true)
  })

  it('should detect both speech and music when present', () => {
    const categories: AudioCategory[] = [
      { categoryName: 'Singing', score: 0.9 },
      { categoryName: 'Guitar', score: 0.8 },
    ]

    const result = processClassificationResult(categories)

    expect(result.isSpeech).toBe(true)
    expect(result.isMusic).toBe(true)
  })

  it('should handle low confidence scores', () => {
    const categories: AudioCategory[] = [
      { categoryName: 'Speech', score: 0.1 },
    ]

    const result = processClassificationResult(categories)

    expect(result.category).toBe('Speech')
    expect(result.confidence).toBe(0.1)
    // Still detected as speech despite low confidence
    expect(result.isSpeech).toBe(true)
  })

  it('should handle multiple similar categories', () => {
    const categories: AudioCategory[] = [
      { categoryName: 'Speech', score: 0.7 },
      { categoryName: 'Male speech, man speaking', score: 0.65 },
      { categoryName: 'Conversation', score: 0.6 },
    ]

    const result = processClassificationResult(categories)

    expect(result.category).toBe('Speech')
    expect(result.isSpeech).toBe(true)
  })

  it('should correctly process environmental sounds', () => {
    const categories: AudioCategory[] = [
      { categoryName: 'Rain', score: 0.9 },
      { categoryName: 'Thunder', score: 0.7 },
      { categoryName: 'Wind', score: 0.5 },
    ]

    const result = processClassificationResult(categories)

    expect(result.category).toBe('Rain')
    expect(result.isSpeech).toBe(false)
    expect(result.isMusic).toBe(false)
  })
})
