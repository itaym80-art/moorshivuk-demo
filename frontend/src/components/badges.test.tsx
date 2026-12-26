import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { serviceIntervalLabel, serviceIntervalOptions } from '../lib/labels'
import { ServiceCountdown } from './badges'

describe('ServiceCountdown', () => {
  it.each([
    [null, 'טרם טופל'],
    [3, 'בעוד 2 סבבים'],
    [2, 'בסבב הבא'],
    [1, 'בתורו עכשיו'],
    [0, 'באיחור סבב אחד'],
    [-1, 'באיחור 2 סבבים'],
  ])('rounds_until_service=%s reads "%s"', (rounds, text) => {
    render(<ServiceCountdown rounds={rounds} />)
    expect(screen.getByText(text)).toBeInTheDocument()
  })
})

describe('treatment frequency labels', () => {
  it('offers every round, every 2nd and every 3rd', () => {
    expect(serviceIntervalOptions.map((o) => o.label)).toEqual([
      serviceIntervalLabel[1],
      serviceIntervalLabel[2],
      serviceIntervalLabel[3],
    ])
    expect(serviceIntervalLabel[1]).toBe('כל סבב')
  })
})
