/**
 * Keeps marks that never stop moving in step: two sessions that started working at different times turn together, as
 * the Copilot app's spinners do. Put it on `animationstart`, which a looping animation reports from any depth. Setting
 * the start to the page's own beginning gives every loop of the same length the same phase.
 */
export function inStep(event: AnimationEvent) {
  const element = event.target
  if (!(element instanceof Element) || !element.getAnimations) return
  for (const animation of element.getAnimations({ subtree: true }))
    if (animation.effect?.getTiming().iterations === Infinity) animation.startTime = 0
}
