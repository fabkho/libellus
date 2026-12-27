/** Position is continuous, selection is discrete. Only Depth with two distinct neighbours can wrap. */
export function galleryOffset(index: number, position: number, count: number, loop: boolean) {
  const distance = index - position
  return loop ? distance - count * Math.round(distance / count) : distance
}

/** A direct tap shares one card's width between source and destination, never opening books in between. */
export function unfold(widths: number[], target: number, amount: number) {
  return widths.map((width, i) => width * (1 - amount) + (i === target ? amount : 0))
}

/** Project a flick in books/second. Reversing towards the starting point cancels instead of skipping past it. */
export function releaseStep(dx: number, stride: number, velocity: number) {
  const projected = dx / stride + velocity * 0.13
  return Math.abs(dx) >= 14 && projected * Math.sign(dx) > 0.3 ? Math.sign(dx) : 0
}
