/**
 * Audio Classifier: what one classification becomes. The model scores every YAMNet class; the node
 * keeps its own top few (Max Results above Min Score, which used to do nothing) and gives every
 * score by name, so one sound can be listened for when it isn't the loudest.
 */
import { describe, it, expect } from 'vitest'
import { summarizeAudio } from '@latch/engine-ts/nodes/ai/mediapipe-audio'
import { getByPath } from '@latch/engine-ts/shared/data/pathHelpers'

const all = [
  { categoryName: 'Speech', score: 0.62 },
  { categoryName: 'Finger snapping', score: 0.21 },
  { categoryName: 'Music', score: 0.4 },
  { categoryName: 'Whistling', score: 0.05 },
  { categoryName: 'Silence', score: 0.01 },
]

describe('Audio Classifier outputs', () => {
  it('keeps the top Max Results above Min Score, highest first', () => {
    const r = summarizeAudio(all, 2, 0.1)
    expect(r.categories.map((c) => c.categoryName)).toEqual(['Speech', 'Music'])
    expect(r.category).toBe('Speech')
    expect(r.confidence).toBe(0.62)
    expect(r.detected).toBe(true)
    expect(summarizeAudio(all, 5, 0.3).categories.map((c) => c.categoryName)).toEqual(['Speech', 'Music'])
    expect(summarizeAudio(all, 5, 0).categories).toHaveLength(5)
  })

  it('Scores holds every class by name, under Min Score too; Object Get reads one', () => {
    const r = summarizeAudio(all, 1, 0.5)
    expect(r.scores).toEqual({ Speech: 0.62, 'Finger snapping': 0.21, Music: 0.4, Whistling: 0.05, Silence: 0.01 })
    expect(getByPath(r.scores, 'Finger snapping')).toEqual({ value: 0.21, found: true })
  })

  it('nothing above Min Score: nothing detected, but the scores are still there', () => {
    const r = summarizeAudio(all, 5, 0.9)
    expect(r).toMatchObject({ category: '', confidence: 0, categories: [], detected: false, isSpeech: false, isMusic: false })
    expect(r.scores.Speech).toBe(0.62)
  })

  it('speech and music come from the kept classes', () => {
    expect(summarizeAudio(all, 5, 0.3)).toMatchObject({ isSpeech: true, isMusic: true })
    expect(summarizeAudio(all, 1, 0.3)).toMatchObject({ isSpeech: true, isMusic: false })
  })

  it('YAMNet\'s A capella is music (its list entry had a typo, so it never matched)', () => {
    expect(summarizeAudio([{ categoryName: 'A capella', score: 0.8 }], 1, 0.3).isMusic).toBe(true)
  })
})
