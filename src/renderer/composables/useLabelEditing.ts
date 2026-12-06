import { nextTick, ref, useTemplateRef, type Ref } from 'vue'

/**
 * Editing a node's name in place: `start` opens the field with the name shown, focused and selected;
 * Enter or leaving the field saves the trimmed name if it changed and isn't empty; Escape leaves it.
 * `save` writes it (the canvas and the Properties panel record it differently).
 */
export function useLabelEditing(shown: Ref<string>, save: (label: string) => void) {
  const isEditingLabel = ref(false)
  const editedLabel = ref('')
  // The component's `<input ref="labelInputRef">`, bound by key (call this during setup).
  const labelInputRef = useTemplateRef<HTMLInputElement>('labelInputRef')

  function startEditingLabel() {
    editedLabel.value = shown.value
    isEditingLabel.value = true
    nextTick(() => {
      labelInputRef.value?.focus()
      labelInputRef.value?.select()
    })
  }

  function saveLabel() {
    if (!isEditingLabel.value) return
    const trimmed = editedLabel.value.trim()
    if (trimmed && trimmed !== shown.value) save(trimmed)
    isEditingLabel.value = false
  }

  function cancelEditingLabel() {
    isEditingLabel.value = false
    editedLabel.value = ''
  }

  function onLabelKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault()
      saveLabel()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      cancelEditingLabel()
    }
  }

  return { isEditingLabel, editedLabel, labelInputRef, startEditingLabel, saveLabel, cancelEditingLabel, onLabelKeydown }
}
