import { createGlobalStyle } from 'styled-components'
import PhotoPage from './pages/PhotoPage'
import VideoPage from './pages/VideoPage'
import AboutPage from './pages/AboutPage'
import Header from './components/Header'
import DclDevMark from './components/DclDevMark'
import BootScreen from './components/BootScreen'
import { preloadStationAssets } from './lib/preloadStation'
import { BOOT_CEREMONY_MS, BOOT_LIMIT_MS } from './lib/bootGate'
import { clearReplayPending, stationIntroPhase } from './lib/introReplay'
import { initSound, playBootChime } from './lib/sound'
import FlatHome from './components/FlatHome'
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import styled from 'styled-components'
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { font, station } from './styles/theme'
import usePageMeta from './hooks/usePageMeta'
import { KioskLeaveProvider } from './context/KioskLeaveContext'
import { GfxProvider } from './lib/gfxTier'
import { PresentationProvider } from './components/PresentationProvider'
import { usePresentation } from './lib/usePresentation'

const StationScene = lazy(() => import('./components/StationScene'))

const GlobalStyle = createGlobalStyle`
  * {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
  }

  html, body, #root {
    height: 100%;
    min-height: 100dvh;
  }

  html {
    min-height: 100%;
  }

  body {
    background: ${station};
    color: white;
    font-family: ${font};
    font-weight: 500;
    min-height: 100dvh;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
    letter-spacing: -0.02em;
  }

  #root {
    display: flex;
    flex-direction: column;
    background: ${station};
    min-height: 100dvh;
  }

  h1, h2, h3, h4, h5, h6 {
    font-family: ${font};
    font-weight: 600;
    letter-spacing: -0.02em;
  }

  p, span, a, button, input, textarea {
    font-family: ${font};
    font-weight: 500;
    letter-spacing: -0.02em;
  }

  a, button {
    cursor: pointer;
  }

  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
      scroll-behavior: auto !important;
    }
  }
`

const SkipLink = styled.a`
  position: absolute;
  left: 0.75rem;
  top: 0.75rem;
  z-index: 200;
  padding: 0.45rem 0.7rem;
  background: #fff;
  color: ${station};
  font-family: ${font};
  font-size: 0.85rem;
  font-weight: 600;
  letter-spacing: -0.02em;
  text-decoration: none;
  transform: translateY(-180%);

  &:focus {
    transform: none;
    outline: 2px solid #fff;
    outline-offset: 2px;
  }
`

const Layout = styled.div`
  padding-top: ${(p) => (p.$pad ? `${p.$header}px` : '0')};
  position: relative;
  overflow-x: hidden;
  overflow-y: visible;
  min-height: 100%;
`

const HeaderArea = styled.header`
  min-height: 64px;
  height: auto;
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 100;
  background: ${station};
`

const StationStage = styled.div`
  position: fixed;
  top: ${(p) => p.$header}px;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: ${(p) => (p.$front ? 5 : 0)};
  pointer-events: ${(p) => (p.$hit ? 'auto' : 'none')};
  transition: z-index 0s;
  /* The tracks shot pushes CSS-3D panels off the stage. If they enlarge
     the document, the scrollbar toggles and the canvas and header jump. */
  overflow: hidden;
`

const ContentArea = styled.main`
  width: 100%;
  min-height: calc(100% - ${(p) => p.$header}px);
  position: relative;
  z-index: 1;
  pointer-events: ${(p) => (p.$pass ? 'none' : 'auto')};

  &:focus {
    outline: none;
  }
`

const SHOT = {
  '/': 'kiosk',
  '/photo': 'photo',
  '/video': 'video',
  '/about': 'about',
}

function AppContent() {
  const location = useLocation()
  const navigate = useNavigate()
  const { station, setContextLost } = usePresentation()
  const shotFromRoute = SHOT[location.pathname]
  const atKiosk = location.pathname === '/'
  const skipIntro = useMemo(
    () => typeof window !== 'undefined'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    [],
  )
  // Intro is a first-load ceremony on `/` only. Wall pages (and reduced motion)
  // start already inside the station so going home is a camera move, not a replay.
  const [entered, setEntered] = useState(() => {
    if (typeof window === 'undefined') return false
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return true
    return window.location.pathname !== '/'
  })
  const [assetsReady, setAssetsReady] = useState(!station)
  const [sceneReady, setSceneReady] = useState(!station)
  const [pageReady, setPageReady] = useState(false)
  const [bootLeaving, setBootLeaving] = useState(false)
  const [bootGone, setBootGone] = useState(skipIntro || !station)
  const [replayPending, setReplayPending] = useState(false)
  const booted = assetsReady && sceneReady
  const { arriving, shot } = stationIntroPhase({
    atKiosk,
    entered,
    replayPending,
    shotFromRoute,
  })
  const showBoot = arriving && !bootGone
  const onPage = Boolean(shotFromRoute && shotFromRoute !== 'kiosk' && !replayPending)
  const showPage = onPage && pageReady
  const leaveRef = useRef({ tryLeave: () => false, goHome: null })
  const bootShownAt = useRef(0)
  const replayRef = useRef(() => {})
  replayRef.current = () => {
    navigate('/')
    if (typeof leaveRef.current.goHome === 'function') leaveRef.current.goHome()
    if (!station || skipIntro) return
    setReplayPending(true)
    bootShownAt.current = 0
    setBootLeaving(false)
    setBootGone(false)
    setEntered(false)
  }
  const kioskLeave = useMemo(() => ({
    tryLeave: (to) => leaveRef.current.tryLeave(to),
    goHome: () => {
      if (typeof leaveRef.current.goHome === 'function') {
        leaveRef.current.goHome()
        return true
      }
      return false
    },
    replay: () => replayRef.current(),
  }), [])
  const wallPages = useMemo(() => (
    station
      ? {
        photo: <PhotoPage />,
        video: <VideoPage />,
        about: <AboutPage />,
      }
      : null
  ), [station])
  const headerRef = useRef(null)
  const [headerH, setHeaderH] = useState(64)
  usePageMeta()

  useEffect(() => {
    initSound()
  }, [])

  useEffect(() => {
    const el = headerRef.current
    if (!el) return undefined
    const apply = () => {
      const h = Math.round(el.getBoundingClientRect().height)
      if (h > 0) setHeaderH(h)
    }
    apply()
    const ro = new ResizeObserver(apply)
    ro.observe(el)
    const vv = window.visualViewport
    window.addEventListener('resize', apply)
    vv?.addEventListener('resize', apply)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', apply)
      vv?.removeEventListener('resize', apply)
    }
  }, [])

  useEffect(() => {
    // New route → wait for camera to finish turning to the wall
    setPageReady(!onPage)
  }, [location.pathname, onPage])

  const enteredRef = useRef(entered)
  enteredRef.current = entered

  useEffect(() => {
    if (clearReplayPending({ replayPending, atKiosk, entered })) {
      setReplayPending(false)
    }
  }, [replayPending, atKiosk, entered])

  useEffect(() => {
    if (!station) {
      setAssetsReady(true)
      setSceneReady(true)
      setBootGone(true)
      setBootLeaving(false)
      return undefined
    }
    // First full-mode visit on home still plays the loader.
    if (!enteredRef.current && window.location.pathname === '/') {
      bootShownAt.current = 0
      setAssetsReady(false)
      setSceneReady(false)
      setBootGone(false)
      setBootLeaving(false)
    }
    let alive = true
    preloadStationAssets().then(() => {
      if (alive) setAssetsReady(true)
    })
    // ReadyPing lives inside the canvas. No WebGL, a lost context, or a
    // stalled texture must not leave the boot screen up.
    const timer = window.setTimeout(() => {
      if (!alive) return
      setAssetsReady(true)
      setSceneReady(true)
    }, BOOT_LIMIT_MS)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [station])

  // Loading keeps running underneath. The outline still gets one full lap
  // and a short lit hold before the fade, even when assets are already warm.
  useEffect(() => {
    if (!arriving) {
      setBootGone(true)
      setBootLeaving(false)
      return undefined
    }
    if (bootGone) return undefined
    if (!bootShownAt.current) bootShownAt.current = performance.now()
    if (!booted) {
      setBootLeaving(false)
      return undefined
    }
    const wait = skipIntro
      ? 0
      : Math.max(0, BOOT_CEREMONY_MS - (performance.now() - bootShownAt.current))
    let fadeTimer = 0
    const startTimer = window.setTimeout(() => {
      setBootLeaving(true)
      if (!skipIntro) playBootChime()
      fadeTimer = window.setTimeout(() => {
        bootShownAt.current = 0
        setBootGone(true)
      }, 560)
    }, wait)
    return () => {
      window.clearTimeout(startTimer)
      window.clearTimeout(fadeTimer)
    }
  }, [arriving, booted, bootGone, skipIntro])

  const handleArrive = (pov) => {
    if (pov === 'photo' || pov === 'video' || pov === 'about') {
      setPageReady(true)
    }
  }

  return (
    <KioskLeaveProvider value={kioskLeave}>
    <DclDevMark />
    <Layout $pad $header={headerH}>
      <SkipLink href="#content">Skip to content</SkipLink>
      <HeaderArea ref={headerRef}>
        <Header />
      </HeaderArea>
      {(station && (shotFromRoute || arriving || entered)) ? (
        <StationStage $header={headerH} $front={arriving} $hit={!arriving && (entered || !!shotFromRoute)}>
          <Suspense fallback={null}>
            <StationScene
              shot={shot}
              kioskLive={atKiosk && entered}
              dimmed={arriving}
              introReady={booted && (bootLeaving || bootGone)}
              trainRoll
              onIntroComplete={() => setEntered(true)}
              onReady={() => setSceneReady(true)}
              onFlat={() => {
                setContextLost(true)
                setAssetsReady(true)
                setSceneReady(true)
              }}
              onArrive={handleArrive}
              leaveRef={leaveRef}
              wallPages={wallPages}
              wallInteractive={showPage}
              headerH={headerH}
            />
          </Suspense>
        </StationStage>
      ) : null}
      {showBoot ? (
        <BootScreen leaving={bootLeaving} />
      ) : null}
      <ContentArea id="content" tabIndex={-1} $header={headerH} $pass={station && (atKiosk || onPage)}>
        <Routes>
          <Route path="/" element={station ? null : <FlatHome />} />
          <Route path="/photo" element={station ? null : <PhotoPage />} />
          <Route path="/video" element={station ? null : <VideoPage />} />
          <Route path="/about" element={station ? null : <AboutPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </ContentArea>
    </Layout>
    </KioskLeaveProvider>
  )
}

function App() {
  return (
    <BrowserRouter>
      <GlobalStyle />
      <GfxProvider>
        <PresentationProvider>
          <AppContent />
        </PresentationProvider>
      </GfxProvider>
    </BrowserRouter>
  )
}

export default App
