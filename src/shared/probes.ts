// Bound startup work and manual rescans without holding the DSH boot sequence.
export async function probeQueue<T>(items: T[], run: (item: T) => Promise<void>, active = () => true) {
  const queue = items.values()
  async function worker() {
    while (active()) {
      const item = queue.next()
      if (item.done) return
      await run(item.value)
    }
  }
  await Promise.all([worker(), worker()])
}
