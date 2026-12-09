import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DrawReveal } from '../../components/DrawReveal'

/* Il biglietto estratto viene rivelato lettera per lettera davanti al
   pubblico: qui si verifica la progressione, che il caret sparisca a codice
   completo e che il pannello chiuso non animi nulla. */

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function current(container: HTMLElement) {
  return container.querySelector('span')
}

describe('DrawReveal', () => {
  it('rivela il codice una lettera alla volta', () => {
    const { container } = render(<DrawReveal code="AB12" active speedMs={100} />)
    const span = current(container)!
    expect(span.textContent).toBe(' ')
    expect(span.dataset.typing).toBe('true')

    act(() => { vi.advanceTimersByTime(100) })
    expect(span.textContent).toBe('A')

    act(() => { vi.advanceTimersByTime(200) })
    expect(span.textContent).toBe('AB1')

    act(() => { vi.advanceTimersByTime(100) })
    expect(span.textContent).toBe('AB12')
    expect(span.dataset.typing).toBe('false')

    /* Nessun timer residuo: avanzare ancora non cambia il testo. */
    act(() => { vi.advanceTimersByTime(1000) })
    expect(span.textContent).toBe('AB12')
  })

  it('riparte da capo quando cambia il codice estratto', () => {
    const { container, rerender } = render(<DrawReveal code="A1" active speedMs={100} />)
    act(() => { vi.advanceTimersByTime(200) })
    expect(current(container)!.textContent).toBe('A1')

    rerender(<DrawReveal code="B2" active speedMs={100} />)
    expect(current(container)!.textContent).toBe(' ')
    act(() => { vi.advanceTimersByTime(100) })
    expect(current(container)!.textContent).toBe('B')
  })

  it('non rivela nulla con il pannello chiuso', () => {
    const { container } = render(<DrawReveal code="A1" active={false} speedMs={100} />)
    act(() => { vi.advanceTimersByTime(1000) })
    expect(current(container)!.textContent).toBe(' ')
    expect(current(container)!.dataset.typing).toBe('false')
  })

  it('resta vuoto quando non c e un biglietto estratto', () => {
    const { container } = render(<DrawReveal code={null} active speedMs={100} />)
    act(() => { vi.advanceTimersByTime(1000) })
    expect(current(container)!.textContent).toBe(' ')
    expect(screen.queryByText(/A/)).toBeNull()
  })
})
