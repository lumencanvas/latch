import { defineComponent, h } from 'vue'
import DefaultTheme from 'vitepress/theme'
import { useEnlarge } from './enlarge'
import './latch.css'

export default {
  extends: DefaultTheme,
  Layout: defineComponent(() => {
    useEnlarge()
    return () => h(DefaultTheme.Layout)
  }),
}
