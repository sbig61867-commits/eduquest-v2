'use client'

import { createContext, useContext, useState, type ReactElement, type ReactNode } from 'react'

// Keep the same canvas alive across the login → dashboard transition. Only
// the login page supplies the element, so public pages don't load the renderer.
type Intro = ReactElement | null
const Start = createContext<(intro: Intro) => void>(() => {})
const Active = createContext(false)

export function LoginIntroProvider({ children }: { children: ReactNode }) {
  const [intro, setIntro] = useState<Intro>(null)
  return (
    <Start.Provider value={setIntro}>
      <Active.Provider value={intro !== null}>
        {children}
        {intro}
      </Active.Provider>
    </Start.Provider>
  )
}

export const useLoginIntro = () => useContext(Start)
export const useHasLoginIntro = () => useContext(Active)
