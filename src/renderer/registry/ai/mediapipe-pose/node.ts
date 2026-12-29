import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { markRaw } from 'vue'
import MediaPipePoseNode from './MediaPipePoseNode.vue'

const definition: NodeDefinition = {
  id: 'mediapipe-pose',
  component: markRaw(MediaPipePoseNode),
  name: 'Pose Estimation',
  version: '1.0.0',
  category: 'ai',
  description: 'Detect body pose landmarks using MediaPipe',
  icon: 'accessibility',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'video', type: 'video', label: 'Video' },
  ],
  outputs: [
    { id: 'landmarks', type: 'data', label: 'Landmarks (33 pts)' },
    { id: 'worldLandmarks', type: 'data', label: 'World Landmarks' },
    { id: 'visibility', type: 'data', label: 'Visibility' },
    // Key body points for easy access
    { id: 'nose', type: 'data', label: 'Nose' },
    { id: 'leftShoulder', type: 'data', label: 'Left Shoulder' },
    { id: 'rightShoulder', type: 'data', label: 'Right Shoulder' },
    { id: 'leftElbow', type: 'data', label: 'Left Elbow' },
    { id: 'rightElbow', type: 'data', label: 'Right Elbow' },
    { id: 'leftWrist', type: 'data', label: 'Left Wrist' },
    { id: 'rightWrist', type: 'data', label: 'Right Wrist' },
    { id: 'leftHip', type: 'data', label: 'Left Hip' },
    { id: 'rightHip', type: 'data', label: 'Right Hip' },
    { id: 'detected', type: 'boolean', label: 'Detected' },
    { id: 'loading', type: 'boolean', label: 'Loading' },
    { id: 'people', type: 'data', label: 'People', description: 'Everyone in view, up to Max people: a list of { id, landmarks, worldLandmarks, x, y, size }. An id stays with its person' },
    { id: 'count', type: 'number', label: 'Count', description: 'How many people are in view' },
  ],
  controls: [
    {
      id: 'enabled',
      type: 'toggle',
      label: 'Enabled',
      default: true,
    },
    {
      id: 'maxPeople',
      type: 'slider',
      label: 'Max People',
      default: 1,
      description: 'How many bodies to follow; each one more costs frame time. The People output lists them all, the other outputs follow one',
      props: { min: 1, max: 6, step: 1 },
    },
    {
      id: 'showOverlay',
      type: 'toggle',
      label: 'Overlay',
      default: true,
    },
    {
      id: 'vizMode',
      type: 'select',
      label: 'Style',
      default: 'skeleton',
      props: {
        options: [
          { value: 'skeleton', label: 'Skeleton' },
          { value: 'points', label: 'Points' },
          { value: 'bbox', label: 'Bounding Box' },
        ],
      },
    },
    {
      id: 'overlayColor',
      type: 'color',
      label: 'Color',
      default: '#00ff00',
    },
    {
      id: 'lineWidth',
      type: 'slider',
      label: 'Line Width',
      default: 2,
      props: { min: 1, max: 5, step: 0.5 },
    },
    {
      id: 'pointSize',
      type: 'slider',
      label: 'Point Size',
      default: 4,
      props: { min: 2, max: 10, step: 1 },
    },
    {
      id: 'showVisibility',
      type: 'toggle',
      label: 'Fade by Visibility',
      default: true,
    },
  ],
  tags: ['pose estimation', 'mediapipe', 'pose', 'body', 'skeleton', 'landmarks', 'ai'],
  info: {
    overview: 'Detects 33 body pose landmarks from a video feed using MediaPipe Pose. Provides both normalized and world-space coordinates, per-landmark visibility scores, and convenient outputs for key body points like shoulders, elbows, and hips.',
    tips: [
      'Enable "Fade by Visibility" to make occluded or low-confidence landmarks less prominent in the overlay.',
      'Use the individual joint outputs like leftWrist directly instead of parsing the full landmarks array.',
      'For several people, raise Max People and read the People output: Object Get with the path "[0].worldLandmarks" is the first person in view, ready for Body → Avatar.',
    ],
    pairsWith: ['webcam', 'mediapipe-hand', 'mediapipe-face', 'shader'],
  },
}

export default defineNode({ definition })
